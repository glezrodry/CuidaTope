import { addDaysISO, getTodayISO } from './fiscal-engine';
import type { InvoiceRecord } from './types';

export const DEMO_NOTE_MARKER = 'DEMO';

/**
 * Generates a realistic 12-month sample set of Argentine Monotributo vouchers
 * (including Factura C, Nota de Crédito C, Factura E in USD, and an excluded supplier bill)
 * relative to `referenceDate`, marked with `notes: 'DEMO'` for 1-click removal.
 */
export function buildDemoInvoices(
  referenceDate: string = getTodayISO()
): Array<Omit<InvoiceRecord, 'id' | 'createdAt'>> {
  const demoCuit = '20301234563';
  const supplierCuit = '30712345671';

  const specs: Array<{
    daysAgo: number;
    tipoCmp: number;
    nroCmp: number;
    importeOriginal: number;
    moneda: string;
    ctz: number;
    role: 'emitted' | 'received';
    sign: 1 | -1;
  }> = [
    { daysAgo: 356, tipoCmp: 11, nroCmp: 101, importeOriginal: 980_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 342, tipoCmp: 11, nroCmp: 102, importeOriginal: 1_120_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 318, tipoCmp: 11, nroCmp: 103, importeOriginal: 1_050_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 285, tipoCmp: 11, nroCmp: 104, importeOriginal: 1_290_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 254, tipoCmp: 11, nroCmp: 105, importeOriginal: 1_450_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 249, tipoCmp: 13, nroCmp: 12, importeOriginal: 250_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: -1 },
    { daysAgo: 215, tipoCmp: 11, nroCmp: 106, importeOriginal: 1_380_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 180, tipoCmp: 19, nroCmp: 7, importeOriginal: 1_200, moneda: 'DOL', ctz: 1180, role: 'emitted', sign: 1 },
    { daysAgo: 145, tipoCmp: 11, nroCmp: 107, importeOriginal: 1_520_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 108, tipoCmp: 11, nroCmp: 108, importeOriginal: 1_640_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 74, tipoCmp: 11, nroCmp: 109, importeOriginal: 1_710_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 39, tipoCmp: 11, nroCmp: 110, importeOriginal: 1_850_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 12, tipoCmp: 11, nroCmp: 111, importeOriginal: 1_690_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
    { daysAgo: 8, tipoCmp: 6, nroCmp: 4412, importeOriginal: 145_000, moneda: 'PES', ctz: 1, role: 'received', sign: 1 },
    // One invoice outside the 365-day rolling window to show historical filtering
    { daysAgo: 382, tipoCmp: 11, nroCmp: 99, importeOriginal: 890_000, moneda: 'PES', ctz: 1, role: 'emitted', sign: 1 },
  ];

  return specs.map((s) => {
    const cuit = s.role === 'received' ? supplierCuit : demoCuit;
    const ptoVta = s.role === 'received' ? 4 : 1;
    const importeARS = Math.round(s.importeOriginal * s.ctz * 100) / 100 * s.sign;

    return {
      dedupKey: `${cuit}-${ptoVta}-${s.tipoCmp}-${s.nroCmp}`,
      source: 'manual',
      role: s.role,
      fecha: addDaysISO(referenceDate, -s.daysAgo),
      cuit,
      ptoVta,
      tipoCmp: s.tipoCmp,
      nroCmp: s.nroCmp,
      sign: s.sign,
      importeOriginal: s.importeOriginal,
      moneda: s.moneda,
      ctz: s.ctz,
      importeARS,
      tipoDocRec: 80,
      nroDocRec: '30711111118',
      tipoCodAut: 'E',
      codAut: `76450000${String(s.nroCmp).padStart(6, '0')}`,
      exceedsUnitPriceWarning: false,
      notes: DEMO_NOTE_MARKER,
    };
  });
}
