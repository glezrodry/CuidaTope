import scalesData from '../../data/scales-2026-08.json';
import type {
  CategoryCode,
  DrivingParameter,
  FiscalProfile,
  FiscalStatusLevel,
  FiscalSummary,
  InvoiceRecord,
  MonotributoScale,
  MonthlyBucket,
  ReliefEvent,
  ScaleCategory,
} from './types';

export const CURRENT_SCALE = scalesData as MonotributoScale;

const MONTH_ABBR = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseISODateUTC(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function addDaysISO(iso: string, deltaDays: number): string {
  const ms = parseISODateUTC(iso) + deltaDays * 86_400_000;
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffDaysISO(fromISO: string, toISO: string): number {
  return Math.round((parseISODateUTC(toISO) - parseISODateUTC(fromISO)) / 86_400_000);
}

export function isDateInRolling365(fecha: string, referenceDate: string = getTodayISO()): boolean {
  const windowStartISO = addDaysISO(referenceDate, -364);
  return fecha >= windowStartISO && fecha <= referenceDate;
}

export function buildScaledMonotributoTable(
  ipcAdjustmentPct: number,
  baseScale: MonotributoScale = CURRENT_SCALE
): MonotributoScale {
  const factor = 1 + Math.max(-50, Math.min(200, ipcAdjustmentPct)) / 100;
  if (factor === 1) return baseScale;
  return {
    ...baseScale,
    unitPriceCapARS: Math.round(baseScale.unitPriceCapARS * factor * 100) / 100,
    categories: baseScale.categories.map((c) => ({
      ...c,
      annualRevenueCap: Math.round(c.annualRevenueCap * factor * 100) / 100,
      maxAnnualRent: Math.round(c.maxAnnualRent * factor * 100) / 100,
      monthlyFeeServices: Math.round(c.monthlyFeeServices * factor * 100) / 100,
      monthlyFeeGoods: Math.round(c.monthlyFeeGoods * factor * 100) / 100,
    })),
  };
}

export function findCategoryForRevenue(revenueARS: number, scale: MonotributoScale = CURRENT_SCALE): CategoryCode | 'EXCLUSION' {
  for (const cat of scale.categories) {
    if (revenueARS <= cat.annualRevenueCap) {
      return cat.code;
    }
  }
  return 'EXCLUSION';
}

export function evaluateFourParameters(
  params: {
    revenueARS: number;
    surfaceM2: number;
    annualKwh: number;
    annualRentARS: number;
    worksFromHomeNoLocal: boolean;
  },
  scale: MonotributoScale = CURRENT_SCALE
): { suggestedCategory: CategoryCode | 'EXCLUSION'; drivingParameter: DrivingParameter } {
  const cats = scale.categories;

  const revIdx = cats.findIndex((c) => params.revenueARS <= c.annualRevenueCap);
  const surfIdx = params.worksFromHomeNoLocal
    ? 0
    : cats.findIndex((c) => params.surfaceM2 <= c.maxSurfaceM2);
  const kwhIdx = cats.findIndex((c) => params.annualKwh <= c.maxEnergyKwh);
  const rentIdx = params.worksFromHomeNoLocal
    ? 0
    : cats.findIndex((c) => params.annualRentARS <= c.maxAnnualRent);

  const pairs: Array<{ idx: number; param: DrivingParameter }> = [
    { idx: revIdx === -1 ? 99 : revIdx, param: 'revenue' },
    { idx: surfIdx === -1 ? 99 : surfIdx, param: 'surface' },
    { idx: kwhIdx === -1 ? 99 : kwhIdx, param: 'energy' },
    { idx: rentIdx === -1 ? 99 : rentIdx, param: 'rent' },
  ];

  let maxPair = pairs[0];
  for (const p of pairs) {
    if (p.idx > maxPair.idx) {
      maxPair = p;
    }
  }

  if (maxPair.idx >= cats.length) {
    return { suggestedCategory: 'EXCLUSION', drivingParameter: maxPair.param };
  }

  return {
    suggestedCategory: cats[maxPair.idx].code,
    drivingParameter: maxPair.param,
  };
}

export function getMonthlyFee(cat: ScaleCategory, activityType: FiscalProfile['activityType']): number {
  return activityType === 'goods' ? cat.monthlyFeeGoods : cat.monthlyFeeServices;
}

export function getUpcomingRecategorizationPeriod(referenceDate: string = getTodayISO()): {
  startISO: string;
  endISO: string;
  label: string;
} {
  const [year, month] = referenceDate.split('-').map(Number);
  // Jan–Jun => upcoming August recategorization evaluates Jul 1 (year-1) to Jun 30 (year)
  if (month <= 6) {
    return {
      startISO: `${year - 1}-07-01`,
      endISO: `${year}-06-30`,
      label: `Ago ${year} (Jul ${String(year - 1).slice(-2)}–Jun ${String(year).slice(-2)})`,
    };
  }
  // Jul–Dec => upcoming February recategorization evaluates Jan 1 (year) to Dec 31 (year)
  return {
    startISO: `${year}-01-01`,
    endISO: `${year}-12-31`,
    label: `Feb ${year + 1} (Ene–Dic ${year})`,
  };
}

export function evaluateFiscalStatus(
  invoices: InvoiceRecord[],
  profile: FiscalProfile,
  referenceDate: string = getTodayISO(),
  overrideScale?: MonotributoScale
): FiscalSummary {
  const scale = overrideScale ?? profile.customScale ?? CURRENT_SCALE;
  const catKSpec = scale.categories[scale.categories.length - 1];
  const currentCategorySpec =
    scale.categories.find((c) => c.code === profile.currentCategory) ?? scale.categories[0];

  const windowStartISO = addDaysISO(referenceDate, -364); // 365 days inclusive
  const relief30CutoffISO = addDaysISO(referenceDate, -335); // Invoices dropping out in next 30 days
  const relief60CutoffISO = addDaysISO(referenceDate, -305); // Invoices dropping out in next 60 days
  const relief90CutoffISO = addDaysISO(referenceDate, -275); // Invoices dropping out in next 90 days
  const paceStartISO = addDaysISO(referenceDate, -89); // Last 90 days pace
  const recatPeriod = getUpcomingRecategorizationPeriod(referenceDate);

  let rolling365NetARS = 0;
  let rolling365GrossARS = 0;
  let rolling365CreditNotesARS = 0;
  let invoiceCount365d = 0;
  let creditNoteCount365d = 0;
  let receivedCount365d = 0;
  let receivedExpenses365ARS = 0;
  let reliefNext30DaysARS = 0;
  let reliefNext60DaysARS = 0;
  let reliefNext90DaysARS = 0;
  let pace90dNetARS = 0;
  let recatPeriodNetARS = 0;
  let unitPriceWarningsCount = 0;
  const reliefByDropDate = new Map<string, { amountARS: number; count: number }>();

  for (const inv of invoices) {
    if (
      inv.role === 'emitted' &&
      inv.fecha >= recatPeriod.startISO &&
      inv.fecha <= recatPeriod.endISO
    ) {
      recatPeriodNetARS += inv.importeARS;
    }

    const inWindow = inv.fecha >= windowStartISO && inv.fecha <= referenceDate;
    if (!inWindow) continue;

    if (inv.role === 'received') {
      receivedCount365d++;
      receivedExpenses365ARS += inv.importeARS;
      continue;
    }

    if (inv.sign === 1) {
      invoiceCount365d++;
      rolling365GrossARS += inv.importeARS;
    } else {
      creditNoteCount365d++;
      rolling365CreditNotesARS += Math.abs(inv.importeARS);
    }

    rolling365NetARS += inv.importeARS;

    if (inv.fecha <= relief30CutoffISO) {
      reliefNext30DaysARS += inv.importeARS;
    }
    if (inv.fecha <= relief60CutoffISO) {
      reliefNext60DaysARS += inv.importeARS;
    }
    if (inv.fecha <= relief90CutoffISO) {
      reliefNext90DaysARS += inv.importeARS;
      const dropDate = addDaysISO(inv.fecha, 365);
      const prev = reliefByDropDate.get(dropDate) ?? { amountARS: 0, count: 0 };
      reliefByDropDate.set(dropDate, {
        amountARS: prev.amountARS + inv.importeARS,
        count: prev.count + 1,
      });
    }

    if (inv.fecha >= paceStartISO) {
      pace90dNetARS += inv.importeARS;
    }

    if (inv.exceedsUnitPriceWarning) {
      unitPriceWarningsCount++;
    }
  }

  rolling365NetARS = Math.max(0, Math.round(rolling365NetARS * 100) / 100);
  rolling365GrossARS = Math.round(rolling365GrossARS * 100) / 100;
  rolling365CreditNotesARS = Math.round(rolling365CreditNotesARS * 100) / 100;
  reliefNext30DaysARS = Math.max(0, Math.round(reliefNext30DaysARS * 100) / 100);
  reliefNext60DaysARS = Math.max(0, Math.round(reliefNext60DaysARS * 100) / 100);
  reliefNext90DaysARS = Math.max(0, Math.round(reliefNext90DaysARS * 100) / 100);
  recatPeriodNetARS = Math.max(0, Math.round(recatPeriodNetARS * 100) / 100);

  const nextReliefEvents: ReliefEvent[] = Array.from(reliefByDropDate.entries())
    .map(([dropDate, info]) => ({
      dropDate,
      amountARS: Math.round(info.amountARS * 100) / 100,
      count: info.count,
    }))
    .filter((ev) => ev.amountARS > 0)
    .sort((a, b) => a.dropDate.localeCompare(b.dropDate))
    .slice(0, 6);

  // Annualization for new monotributistas (< 365 days since activityStartDate)
  let isAnnualizedApplicable = false;
  let elapsedDaysSinceStart = 365;
  let sinceStartSafeSum = rolling365NetARS;
  let annualizedRevenueARS = rolling365NetARS;

  if (profile.activityStartDate && profile.activityStartDate <= referenceDate) {
    const diff = diffDaysISO(profile.activityStartDate, referenceDate) + 1;
    if (diff > 0 && diff < 365) {
      isAnnualizedApplicable = true;
      elapsedDaysSinceStart = diff;
      const sinceStartSum = invoices
        .filter(
          (inv) =>
            inv.role === 'emitted' &&
            inv.fecha >= profile.activityStartDate! &&
            inv.fecha <= referenceDate
        )
        .reduce((acc, inv) => acc + inv.importeARS, 0);
      sinceStartSafeSum = Math.max(0, sinceStartSum);
      annualizedRevenueARS = Math.round((sinceStartSafeSum / Math.max(diff, 1)) * 365 * 100) / 100;
    }
  }

  const effectiveRevenueForCategoryARS = isAnnualizedApplicable
    ? annualizedRevenueARS
    : rolling365NetARS;

  const paceDivisor = isAnnualizedApplicable ? Math.min(90, elapsedDaysSinceStart) : 90;
  const dailyPace90dARS = Math.max(0, pace90dNetARS / Math.max(1, paceDivisor));
  const projected60dNetARS = Math.round((rolling365NetARS + dailyPace90dARS * 60) * 100) / 100;

  const currentCapPercent = Math.min(
    999,
    Math.round((effectiveRevenueForCategoryARS / currentCategorySpec.annualRevenueCap) * 1000) / 10
  );
  const catKCapPercent = Math.min(
    999,
    Math.round((effectiveRevenueForCategoryARS / catKSpec.annualRevenueCap) * 1000) / 10
  );

  const remainingToCurrentCapARS =
    Math.round((currentCategorySpec.annualRevenueCap - effectiveRevenueForCategoryARS) * 100) / 100;
  const remainingToCatKARS =
    Math.round((catKSpec.annualRevenueCap - effectiveRevenueForCategoryARS) * 100) / 100;

  // Max single invoice emitted today without exceeding current category / Cat K
  const maxSafeInvoiceCurrentCatARS = isAnnualizedApplicable
    ? Math.max(
        0,
        Math.floor(((currentCategorySpec.annualRevenueCap * elapsedDaysSinceStart) / 365 - sinceStartSafeSum) * 100) / 100
      )
    : Math.max(0, Math.floor((currentCategorySpec.annualRevenueCap - rolling365NetARS) * 100) / 100);

  const maxSafeInvoiceCatKARS = isAnnualizedApplicable
    ? Math.max(
        0,
        Math.floor(((catKSpec.annualRevenueCap * elapsedDaysSinceStart) / 365 - sinceStartSafeSum) * 100) / 100
      )
    : Math.max(0, Math.floor((catKSpec.annualRevenueCap - rolling365NetARS) * 100) / 100);

  // Art. 20 inc. j/k ARCA rule: purchases + expenses exclusion ratio (80% goods, 40% services/mixed)
  const expenseRatio = profile.activityType === 'goods' ? 0.8 : 0.4;
  const expenseExclusionRatioCapARS =
    Math.round(currentCategorySpec.annualRevenueCap * expenseRatio * 100) / 100;

  receivedExpenses365ARS = Math.max(0, Math.round(receivedExpenses365ARS * 100) / 100);
  const manualExpensesARS = Math.max(0, Number(profile.annualPersonalExpensesARS) || 0);
  const trackedExpensesAnnualARS = Math.round((receivedExpenses365ARS + manualExpensesARS) * 100) / 100;
  const expenseRatioPercent =
    expenseExclusionRatioCapARS > 0
      ? Math.round((trackedExpensesAnnualARS / expenseExclusionRatioCapARS) * 1000) / 10
      : 0;

  const grossWalletCredits = Math.max(0, Number(profile.walletCreditsAnnualARS) || 0);
  const ownTransfers = Math.max(0, Number(profile.walletOwnTransfersAnnualARS) || 0);
  const netCommercialWalletCreditsARS = Math.max(
    0,
    Math.round((grossWalletCredits - ownTransfers) * 100) / 100
  );
  const walletUninvoicedGapARS =
    grossWalletCredits > 0
      ? Math.round((netCommercialWalletCreditsARS - rolling365NetARS) * 100) / 100
      : 0;

  // Practical monthly safe billing pace over the upcoming 90-day horizon
  const safeMonthlyBudgetCurrentCatARS = isAnnualizedApplicable
    ? Math.round((currentCategorySpec.annualRevenueCap / 12) * 100) / 100
    : Math.round(((maxSafeInvoiceCurrentCatARS + reliefNext90DaysARS) / 3) * 100) / 100;

  const daysToCurrentCap =
    dailyPace90dARS > 0 && remainingToCurrentCapARS > 0
      ? Math.ceil(remainingToCurrentCapARS / dailyPace90dARS)
      : null;
  const daysToCatKCap =
    dailyPace90dARS > 0 && remainingToCatKARS > 0
      ? Math.ceil(remainingToCatKARS / dailyPace90dARS)
      : null;

  const daysToRecategorization = diffDaysISO(referenceDate, scale.nextRecategorizationDeadline);

  const revenueCategory = findCategoryForRevenue(effectiveRevenueForCategoryARS, scale);
  const { suggestedCategory, drivingParameter } = evaluateFourParameters(
    {
      revenueARS: effectiveRevenueForCategoryARS,
      surfaceM2: profile.surfaceM2,
      annualKwh: profile.annualKwh,
      annualRentARS: profile.annualRentARS,
      worksFromHomeNoLocal: profile.worksFromHomeNoLocal,
    },
    scale
  );

  const recatEval = evaluateFourParameters(
    {
      revenueARS: recatPeriodNetARS,
      surfaceM2: profile.surfaceM2,
      annualKwh: profile.annualKwh,
      annualRentARS: profile.annualRentARS,
      worksFromHomeNoLocal: profile.worksFromHomeNoLocal,
    },
    scale
  );

  // Determine Traffic-Light Status & Explicit Reason
  let statusLevel: FiscalStatusLevel = 'safe';
  let statusReason = 'Dentro del margen seguro de tu categoría actual.';

  if (suggestedCategory === 'EXCLUSION' || unitPriceWarningsCount > 0) {
    statusLevel = 'danger';
    statusReason =
      unitPriceWarningsCount > 0
        ? `Alerta crítica: registraste comprobante(s) con posible ítem superior al precio unitario máximo.`
        : 'Superaste el tope máximo de Categoría K. Riesgo inmediato de exclusión al Régimen General.';
  } else if (remainingToCurrentCapARS < 0) {
    statusLevel = 'danger';
    statusReason = `Superaste el tope de la Categoría ${profile.currentCategory}. Tu parámetro proyectado te ubica en Categoría ${suggestedCategory}.`;
  } else if (
    currentCapPercent >= 90 ||
    (daysToCurrentCap !== null && daysToCurrentCap <= 60) ||
    catKCapPercent >= 90
  ) {
    statusLevel = 'danger';
    statusReason =
      daysToCurrentCap !== null && daysToCurrentCap <= 60
        ? `Al ritmo de los últimos 90 días cruzarías el tope de Categoría ${profile.currentCategory} en ~${daysToCurrentCap} días.`
        : `Estás por encima del 90% del límite de Categoría ${profile.currentCategory}.`;
  } else if (currentCapPercent >= 75 || suggestedCategory !== profile.currentCategory) {
    statusLevel = 'warning';
    statusReason =
      suggestedCategory !== profile.currentCategory
        ? `Uno de tus parámetros físicos (${drivingParameter === 'surface' ? 'superficie' : drivingParameter === 'energy' ? 'energía' : 'alquiler'}) sugiere Categoría ${suggestedCategory}.`
        : `Superaste el 75% de tu límite en Categoría ${profile.currentCategory}. Conviene monitorear las próximas facturas.`;
  }

  // Build 12-month bar chart buckets ending in referenceDate's month
  const [refY, refM] = referenceDate.split('-').map(Number);
  const bucketMap = new Map<string, MonthlyBucket>();
  const orderedKeys: string[] = [];

  for (let offset = 11; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(refY, refM - 1 - offset, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth(); // 0..11
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    orderedKeys.push(key);
    bucketMap.set(key, {
      monthKey: key,
      label: MONTH_ABBR[m],
      yearShort: String(y).slice(-2),
      grossARS: 0,
      creditNotesARS: 0,
      netARS: 0,
    });
  }

  for (const inv of invoices) {
    if (inv.role !== 'emitted' || inv.fecha > referenceDate) continue;
    const key = inv.fecha.slice(0, 7);
    const bucket = bucketMap.get(key);
    if (!bucket) continue;
    if (inv.sign === 1) {
      bucket.grossARS += inv.importeARS;
    } else {
      bucket.creditNotesARS += Math.abs(inv.importeARS);
    }
    bucket.netARS += inv.importeARS;
  }

  const monthlySeries = orderedKeys.map((k) => bucketMap.get(k)!);

  return {
    referenceDate,
    windowStartISO,
    rolling365NetARS,
    rolling365GrossARS,
    rolling365CreditNotesARS,
    invoiceCount365d,
    creditNoteCount365d,
    receivedCount365d,
    reliefNext30DaysARS,
    reliefNext60DaysARS,
    reliefNext90DaysARS,
    nextReliefEvents,
    dailyPace90dARS,
    projected60dNetARS,
    isAnnualizedApplicable,
    elapsedDaysSinceStart,
    annualizedRevenueARS,
    effectiveRevenueForCategoryARS,
    recatPeriodStartISO: recatPeriod.startISO,
    recatPeriodEndISO: recatPeriod.endISO,
    recatPeriodLabel: recatPeriod.label,
    recatPeriodNetARS,
    recatSuggestedCategory: recatEval.suggestedCategory,
    activeScale: scale,
    currentCategorySpec,
    catKSpec,
    currentCapPercent,
    catKCapPercent,
    remainingToCurrentCapARS,
    remainingToCatKARS,
    maxSafeInvoiceCurrentCatARS,
    maxSafeInvoiceCatKARS,
    safeMonthlyBudgetCurrentCatARS,
    expenseExclusionRatioCapARS,
    receivedExpenses365ARS,
    trackedExpensesAnnualARS,
    expenseRatioPercent,
    netCommercialWalletCreditsARS,
    walletUninvoicedGapARS,
    daysToCurrentCap,
    daysToCatKCap,
    daysToRecategorization,
    suggestedCategory,
    revenueCategory,
    drivingParameter,
    statusLevel,
    statusReason,
    unitPriceWarningsCount,
    isScaleExpired: referenceDate > scale.validTo,
    monthlySeries,
  };
}

export interface NextInvoiceSimulation {
  amountARS: number;
  projectedSummary: FiscalSummary;
  exceedsCurrentCategory: boolean;
  exceedsCatK: boolean;
  resultingCategory: CategoryCode | 'EXCLUSION';
  earliestReliefDateForFit: string | null;
}

/**
 * Simulates emitting a prospective invoice on `targetDate` to check if it stays within
 * current category and Cat K bounds.
 */
export function simulateNextInvoice(
  invoices: InvoiceRecord[],
  profile: FiscalProfile,
  amountARS: number,
  targetDate: string = getTodayISO()
): NextInvoiceSimulation {
  const safeAmount = Math.max(0, Math.round(amountARS * 100) / 100);
  const scale = profile.customScale ?? CURRENT_SCALE;
  const virtualRecord: InvoiceRecord = {
    dedupKey: '__sim_next__',
    source: 'manual',
    role: 'emitted',
    fecha: targetDate,
    cuit: profile.cuitPropio || '00000000000',
    ptoVta: 1,
    tipoCmp: 11,
    nroCmp: 99999999,
    sign: 1,
    importeOriginal: safeAmount,
    moneda: 'PES',
    ctz: 1,
    importeARS: safeAmount,
    tipoDocRec: null,
    nroDocRec: null,
    tipoCodAut: null,
    codAut: null,
    exceedsUnitPriceWarning: false,
    createdAt: Date.now(),
  };

  const projectedSummary = evaluateFiscalStatus([...invoices, virtualRecord], profile, targetDate, scale);
  const currentSpec =
    scale.categories.find((c) => c.code === profile.currentCategory) ??
    scale.categories[0];
  const exceedsCurrentCategory =
    projectedSummary.effectiveRevenueForCategoryARS > currentSpec.annualRevenueCap;
  const exceedsCatK = projectedSummary.suggestedCategory === 'EXCLUSION';

  // Find earliest date within next 90 days when dropping invoices bring rolling total under current category cap
  let earliestReliefDateForFit: string | null = null;
  if (exceedsCurrentCategory && !projectedSummary.isAnnualizedApplicable) {
    const baseSummary = evaluateFiscalStatus(invoices, profile, targetDate, scale);
    const excess = baseSummary.rolling365NetARS + safeAmount - currentSpec.annualRevenueCap;
    if (excess > 0) {
      let freed = 0;
      for (const ev of baseSummary.nextReliefEvents) {
        freed += ev.amountARS;
        if (freed >= excess) {
          earliestReliefDateForFit = ev.dropDate;
          break;
        }
      }
    }
  }

  return {
    amountARS: safeAmount,
    projectedSummary,
    exceedsCurrentCategory,
    exceedsCatK,
    resultingCategory: projectedSummary.suggestedCategory,
    earliestReliefDateForFit,
  };
}
