import * as v from 'valibot';
import { addDaysISO, getTodayISO } from './fiscal-engine';
import { formatARS, formatCUIT, formatDateAR, formatVoucherNumber, getTipoComprobanteInfo } from './format';
import type { BookAuditIssue, FiscalProfile, FiscalSummary, InvoiceRecord, MonotributoScale } from './types';

const ScaleCategorySchema = v.object({
  code: v.picklist(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K']),
  annualRevenueCap: v.pipe(v.number(), v.minValue(1)),
  maxSurfaceM2: v.pipe(v.number(), v.minValue(0)),
  maxEnergyKwh: v.pipe(v.number(), v.minValue(0)),
  maxAnnualRent: v.pipe(v.number(), v.minValue(0)),
  monthlyFeeServices: v.pipe(v.number(), v.minValue(0)),
  monthlyFeeGoods: v.pipe(v.number(), v.minValue(0)),
});

const MonotributoScaleSchema = v.object({
  version: v.pipe(v.string(), v.minLength(1)),
  resolution: v.pipe(v.string(), v.minLength(1)),
  validFrom: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/)),
  validTo: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/)),
  nextRecategorizationDeadline: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/)),
  unitPriceCapARS: v.pipe(v.number(), v.minValue(1)),
  categories: v.pipe(v.array(ScaleCategorySchema), v.minLength(11), v.maxLength(11)),
});

export function parseCustomScaleJson(
  raw: string
): { ok: true; scale: MonotributoScale } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'El JSON de escala no es válido.' };
  }
  const res = v.safeParse(MonotributoScaleSchema, parsed);
  if (!res.success) {
    const issue = res.issues[0]?.message ?? 'estructura incompatible';
    return { ok: false, error: `Tabla de escala inválida (${issue}).` };
  }
  return { ok: true, scale: res.output as MonotributoScale };
}

/**
 * Audits local emitted invoices for real-world ARCA pitfalls:
 * 1. Small sequence gaps inside the 365-day window (missing QR / forgotten voucher).
 * 2. Two identical-amount emitted invoices on the same date without an offsetting credit note
 *    (common when Comprobantes en Línea lags and the user clicks confirm twice).
 * 3. Foreign-currency Credit Notes (reminder that ARCA requires the exact original invoice FX rate).
 */
export function auditInvoices(
  invoices: InvoiceRecord[],
  referenceDate: string = getTodayISO()
): BookAuditIssue[] {
  const windowStartISO = addDaysISO(referenceDate, -364);
  const inWindowEmitted = invoices.filter(
    (inv) => inv.role === 'emitted' && inv.fecha >= windowStartISO && inv.fecha <= referenceDate
  );

  const issues: BookAuditIssue[] = [];

  // 1. Sequence gaps by (cuit, ptoVta, tipoCmp)
  const seqGroups = new Map<string, InvoiceRecord[]>();
  for (const inv of inWindowEmitted) {
    const key = `${inv.cuit}-${inv.ptoVta}-${inv.tipoCmp}`;
    const list = seqGroups.get(key) ?? [];
    list.push(inv);
    seqGroups.set(key, list);
  }

  for (const [, group] of seqGroups) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => a.nroCmp - b.nroCmp);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      const gap = curr.nroCmp - prev.nroCmp - 1;
      if (gap >= 1 && gap <= 3) {
        const info = getTipoComprobanteInfo(curr.tipoCmp);
        const missingList: string[] = [];
        for (let n = prev.nroCmp + 1; n < curr.nroCmp; n++) {
          missingList.push(formatVoucherNumber(curr.ptoVta, n));
        }
        issues.push({
          id: `gap-${curr.cuit}-${curr.ptoVta}-${curr.tipoCmp}-${prev.nroCmp}-${curr.nroCmp}`,
          kind: 'sequence_gap',
          severity: 'warning',
          title: `Falta correlatividad en ${info.short}`,
          detail: `Entre ${formatVoucherNumber(prev.ptoVta, prev.nroCmp)} y ${formatVoucherNumber(curr.ptoVta, curr.nroCmp)} falta cargar: ${missingList.join(', ')}.`,
          relatedDedupKeys: [prev.dedupKey, curr.dedupKey],
        });
      }
    }
  }

  // 2. Same-day identical positive emitted amount (potential accidental double CAE)
  const dayAmountMap = new Map<string, InvoiceRecord[]>();
  const creditNotesByAmount = new Map<string, string[]>();

  for (const inv of inWindowEmitted) {
    if (inv.sign === -1) {
      const amtKey = `${inv.tipoCmp === 13 ? 11 : inv.tipoCmp}-${Math.abs(inv.importeARS).toFixed(2)}`;
      const dates = creditNotesByAmount.get(amtKey) ?? [];
      dates.push(inv.fecha);
      creditNotesByAmount.set(amtKey, dates);
      continue;
    }
    if (inv.importeARS <= 0) continue;
    const key = `${inv.fecha}|${inv.tipoCmp}|${inv.importeARS.toFixed(2)}`;
    const list = dayAmountMap.get(key) ?? [];
    list.push(inv);
    dayAmountMap.set(key, list);
  }

  for (const [, list] of dayAmountMap) {
    if (list.length < 2) continue;
    const sample = list[0];
    const ncKey = `${sample.tipoCmp}-${sample.importeARS.toFixed(2)}`;
    const ncDates = creditNotesByAmount.get(ncKey) ?? [];
    const hasOffsettingNc = ncDates.some((d) => d >= sample.fecha);
    if (hasOffsettingNc) continue;

    const info = getTipoComprobanteInfo(sample.tipoCmp);
    issues.push({
      id: `dup-day-${sample.fecha}-${sample.tipoCmp}-${sample.importeARS.toFixed(2)}`,
      kind: 'same_day_duplicate_amount',
      severity: 'warning',
      title: `Posible doble emisión el ${formatDateAR(sample.fecha)}`,
      detail: `Tenés ${list.length} comprobantes ${info.short} por exactamente ${formatARS(sample.importeARS)} en la misma fecha sin Nota de Crédito asociada.`,
      relatedDedupKeys: list.map((x) => x.dedupKey),
    });
  }

  // 3. Foreign-currency Credit Notes reminder
  const foreignNCs = inWindowEmitted.filter(
    (inv) => inv.sign === -1 && inv.moneda !== 'PES' && inv.moneda !== 'ARS'
  );
  if (foreignNCs.length > 0) {
    issues.push({
      id: `fx-nc-${foreignNCs.length}`,
      kind: 'foreign_credit_note',
      severity: 'info',
      title: `${foreignNCs.length} Nota(s) de Crédito en moneda extranjera`,
      detail:
        'Verificá que la cotización (ctz) de cada NC coincida exactamente con la factura original anulada, como exige ARCA.',
      relatedDedupKeys: foreignNCs.map((x) => x.dedupKey),
    });
  }

  return issues;
}

/**
 * Generates a plain-text fiscal snapshot to copy and share with an accountant (Contador Público).
 */
export function buildAccountantSummaryText(
  summary: FiscalSummary,
  profile: FiscalProfile,
  auditIssues: BookAuditIssue[]
): string {
  const actLabel =
    profile.activityType === 'goods'
      ? 'Venta de bienes'
      : profile.activityType === 'mixed'
        ? 'Mixta'
        : 'Servicios';

  const lines = [
    `Resumen Monotributo (CuidaTope - Control local al ${formatDateAR(summary.referenceDate)})`,
    `CUIT: ${profile.cuitPropio ? formatCUIT(profile.cuitPropio) : 'No configurado'}`,
    `Categoría declarada: ${profile.currentCategory} · Actividad: ${actLabel}`,
    `Escala aplicada: ${summary.activeScale.version} (${summary.activeScale.resolution})`,
    ``,
    `1) Ventana móvil 365 días (${formatDateAR(summary.windowStartISO)} al ${formatDateAR(summary.referenceDate)}):`,
    `- Facturación bruta: ${formatARS(summary.rolling365GrossARS)} (${summary.invoiceCount365d} comp.)`,
    `- Notas de crédito: -${formatARS(summary.rolling365CreditNotesARS)} (${summary.creditNoteCount365d} comp.)`,
    `- Neto acumulado 365d: ${formatARS(summary.rolling365NetARS)} (${summary.currentCapPercent.toFixed(1)}% de Cat. ${profile.currentCategory})`,
    `- Margen disponible Cat. ${profile.currentCategory}: ${formatARS(summary.remainingToCurrentCapARS)}`,
    `- Margen hasta tope Cat. K: ${formatARS(summary.remainingToCatKARS)}`,
    `- Alivio próximo (30d / 60d): ${formatARS(summary.reliefNext30DaysARS)} / ${formatARS(summary.reliefNext60DaysARS)}`,
    ``,
    `2) Próxima recategorización (${summary.recatPeriodLabel}):`,
    `- Neto acumulado del período cerrado: ${formatARS(summary.recatPeriodNetARS)}`,
    `- Categoría proyectada 4 parámetros (hoy): ${summary.suggestedCategory}`,
    `- Parámetros físicos: ${profile.worksFromHomeNoLocal ? 'Sin local (hogar/domicilio)' : `${profile.surfaceM2} m² · Alquiler ${formatARS(profile.annualRentARS)}`} · Energía ${profile.annualKwh} kWh`,
  ];

  if (
    summary.trackedExpensesAnnualARS > 0 ||
    (profile.walletCreditsAnnualARS ?? 0) > 0
  ) {
    lines.push(``, `3) Control cruzado preventivo (gastos y billeteras):`);
    if (summary.trackedExpensesAnnualARS > 0) {
      lines.push(
        `- Compras/gastos declarados + recibidas: ${formatARS(summary.trackedExpensesAnnualARS)} (${summary.expenseRatioPercent.toFixed(1)}% del tope ${profile.activityType === 'goods' ? '80%' : '40%'} de ${formatARS(summary.expenseExclusionRatioCapARS)})`
      );
    }
    if ((profile.walletCreditsAnnualARS ?? 0) > 0) {
      lines.push(
        `- Créditos comerciales en billeteras/bancos (netos de propias): ${formatARS(summary.netCommercialWalletCreditsARS)} (diferencia vs facturado: ${summary.walletUninvoicedGapARS >= 0 ? '+' : ''}${formatARS(summary.walletUninvoicedGapARS)})`
      );
    }
  }

  if (auditIssues.length > 0) {
    const sectionNum =
      summary.trackedExpensesAnnualARS > 0 || (profile.walletCreditsAnnualARS ?? 0) > 0 ? 4 : 3;
    lines.push(``, `${sectionNum}) Observaciones detectadas en comprobantes:`);
    for (const issue of auditIssues.slice(0, 5)) {
      lines.push(`- ${issue.title}: ${issue.detail}`);
    }
  }

  lines.push(``, `Nota: Datos orientativos de autocontrol personal (Ley 20.488).`);
  return lines.join('\n');
}
