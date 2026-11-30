import * as v from 'valibot';
import { formatVoucherNumber, getTipoComprobanteInfo } from '../arca/format';
import type { FiscalProfile, InvoiceRecord } from '../arca/types';

const BackupSchema = v.object({
  app: v.literal('cuidatope'),
  schemaVersion: v.number(),
  exportedAt: v.string(),
  profile: v.optional(v.record(v.string(), v.unknown())),
  invoices: v.array(
    v.object({
      dedupKey: v.string(),
      source: v.picklist(['qr_camera', 'qr_image', 'qr_pdf', 'csv_arca', 'manual']),
      role: v.picklist(['emitted', 'received']),
      fecha: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/)),
      cuit: v.string(),
      ptoVta: v.number(),
      tipoCmp: v.number(),
      nroCmp: v.number(),
      sign: v.picklist([1, -1]),
      importeOriginal: v.number(),
      moneda: v.string(),
      ctz: v.number(),
      importeARS: v.number(),
      tipoDocRec: v.nullable(v.number()),
      nroDocRec: v.nullable(v.string()),
      tipoCodAut: v.nullable(v.picklist(['E', 'A'])),
      codAut: v.nullable(v.string()),
      exceedsUnitPriceWarning: v.optional(v.boolean(), false),
      notes: v.optional(v.string()),
    })
  ),
});

export function buildJsonBackup(profile: FiscalProfile, invoices: InvoiceRecord[]): string {
  // Never export raw PIN hashes inside portable JSON backup
  const sanitizedProfile = {
    ...profile,
    pinEnabled: false,
    pinHash: null,
    pinSalt: null,
  };
  return JSON.stringify(
    {
      app: 'cuidatope',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      profile: sanitizedProfile,
      invoices: invoices.map(({ id: _id, createdAt: _created, ...rest }) => rest),
    },
    null,
    2
  );
}

export function parseJsonBackup(raw: string): {
  ok: true;
  invoices: Array<Omit<InvoiceRecord, 'id' | 'createdAt'>>;
  profilePatch?: Partial<FiscalProfile>;
} | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'El archivo seleccionado no es un JSON válido.' };
  }

  const res = v.safeParse(BackupSchema, parsed);
  if (!res.success) {
    return { ok: false, error: 'El respaldo no coincide con el formato de CuidaTope.' };
  }

  return {
    ok: true,
    invoices: res.output.invoices,
    profilePatch: res.output.profile as Partial<FiscalProfile> | undefined,
  };
}

export function buildCsvExport(invoices: InvoiceRecord[]): string {
  const headers = [
    'Fecha',
    'Rol',
    'Tipo Comprobante',
    'Número',
    'CUIT Emisor',
    'Moneda',
    'Cotización',
    'Importe Original',
    'Importe ARS Neto',
    'CAE/CAEA',
    'Doc Receptor',
    'Alerta Precio Unitario',
    'Origen',
  ];

  const rows = invoices.map((inv) => {
    const info = getTipoComprobanteInfo(inv.tipoCmp);
    return [
      inv.fecha,
      inv.role === 'emitted' ? 'Emitida' : 'Recibida',
      info.label,
      formatVoucherNumber(inv.ptoVta, inv.nroCmp),
      inv.cuit,
      inv.moneda,
      String(inv.ctz).replace('.', ','),
      String(inv.importeOriginal).replace('.', ','),
      String(inv.importeARS).replace('.', ','),
      inv.codAut ?? '',
      inv.nroDocRec ?? '',
      inv.exceedsUnitPriceWarning ? 'SI' : 'NO',
      inv.source,
    ]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(';');
  });

  // UTF-8 BOM for direct opening in Microsoft Excel (Argentina locale)
  return '\uFEFF' + [headers.join(';'), ...rows].join('\r\n');
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
