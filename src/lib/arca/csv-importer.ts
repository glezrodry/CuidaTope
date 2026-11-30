import { getTipoComprobanteInfo } from './format';
import { isValidCUIT, normalizeCuit } from './qr-parser';
import type { InvoiceRecord } from './types';

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseLocaleNumber(raw: string): number {
  const cleaned = raw.replace(/[$"\s]/g, '');
  if (!cleaned) return 0;
  // Detect Argentine format: 1.234.567,89 vs US 1234567.89
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      return Number(cleaned.replace(/\./g, '').replace(',', '.'));
    }
    return Number(cleaned.replace(/,/g, ''));
  }
  if (cleaned.includes(',')) {
    return Number(cleaned.replace(',', '.'));
  }
  return Number(cleaned);
}

function normalizeDateToISO(raw: string): string | null {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  return null;
}

function extractTipoCmpCode(rawTipo: string): number {
  const numMatch = rawTipo.match(/^(\d+)/);
  if (numMatch) return Number(numMatch[1]);
  const upper = rawTipo.toUpperCase();
  if (upper.includes('NOTA DE CREDITO C') || upper.includes('NOTA DE CRÉDITO C')) return 13;
  if (upper.includes('NOTA DE CREDITO B') || upper.includes('NOTA DE CRÉDITO B')) return 8;
  if (upper.includes('NOTA DE CREDITO A') || upper.includes('NOTA DE CRÉDITO A')) return 3;
  if (upper.includes('NOTA DE CREDITO E') || upper.includes('NOTA DE CRÉDITO E')) return 21;
  if (upper.includes('NOTA DE DEBITO C') || upper.includes('NOTA DE DÉBITO C')) return 12;
  if (upper.includes('FACTURA C')) return 11;
  if (upper.includes('FACTURA B')) return 6;
  if (upper.includes('FACTURA A')) return 1;
  if (upper.includes('FACTURA E') || upper.includes('EXPORTACION')) return 19;
  return 11;
}

export interface CsvImportResult {
  invoices: Omit<InvoiceRecord, 'id' | 'createdAt'>[];
  skippedRows: number;
  detectedReceivedCount: number;
  error?: string;
}

/**
 * Parses official ARCA "Mis Comprobantes Emitidos" (and safely detects "Recibidos") CSV exports locally.
 */
export function parseArcaMisComprobantesCsv(
  csvText: string,
  ownCuit?: string | null
): CsvImportResult {
  const cleanText = csvText.replace(/^\uFEFF/, '').trim();
  const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return {
      invoices: [],
      skippedRows: 0,
      detectedReceivedCount: 0,
      error: 'El archivo CSV no contiene filas de datos.',
    };
  }

  const headerLine = lines[0];
  const delimiter = headerLine.split(';').length >= headerLine.split(',').length ? ';' : ',';
  const headers = splitCsvLine(headerLine, delimiter).map((h) => h.toLowerCase());

  const findCol = (patterns: string[]) =>
    headers.findIndex((h) => patterns.some((p) => h.includes(p)));

  const colFecha = findCol(['fecha']);
  const colTipo = findCol(['tipo']);
  const colPtoVta = findCol(['punto de venta', 'pto']);
  const colNro = findCol(['número desde', 'numero desde', 'nro. comp', 'nro']);
  const colCodAut = findCol(['autorización', 'autorizacion', 'cae']);
  const colIssuerDoc = findCol(['nro. doc. emisor', 'nro doc emisor', 'cuit emisor']);
  const colNroDoc = findCol(['nro. doc. receptor', 'nro doc receptor', 'documento receptor', 'nro. doc']);
  const colMoneda = findCol(['moneda']);
  const colCtz = findCol(['cambio', 'cotiz']);
  const colImporte = findCol(['imp. total', 'importe total', 'total']);

  if (colFecha === -1 || colImporte === -1) {
    return {
      invoices: [],
      skippedRows: 0,
      detectedReceivedCount: 0,
      error:
        'No se detectaron columnas mínimas de "Fecha" e "Imp. Total". Verificá que sea un CSV de Mis Comprobantes ARCA.',
    };
  }

  const cleanOwnCuit =
    ownCuit && ownCuit.replace(/\D/g, '').length === 11 ? normalizeCuit(ownCuit) : '';
  const defaultCuit = cleanOwnCuit || '00000000000';
  const looksLikeReceivedExport =
    colIssuerDoc !== -1 || headers.some((h) => h.includes('denominación emisor') || h.includes('denominacion emisor'));

  const invoices: Omit<InvoiceRecord, 'id' | 'createdAt'>[] = [];
  let skippedRows = 0;
  let detectedReceivedCount = 0;

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    const fecha = normalizeDateToISO(cols[colFecha] ?? '');
    const rawImporte = parseLocaleNumber(cols[colImporte] ?? '');

    if (!fecha || Number.isNaN(rawImporte)) {
      skippedRows++;
      continue;
    }

    const tipoCmp = colTipo !== -1 ? extractTipoCmpCode(cols[colTipo] ?? '') : 11;
    const ptoVta = colPtoVta !== -1 ? Math.max(1, parseInt(cols[colPtoVta] ?? '1', 10) || 1) : 1;
    const nroCmp = colNro !== -1 ? Math.max(1, parseInt(cols[colNro] ?? String(i), 10) || i) : i;
    const ctz = colCtz !== -1 ? Math.max(0.0001, parseLocaleNumber(cols[colCtz] ?? '1') || 1) : 1;
    const moneda = colMoneda !== -1 ? (cols[colMoneda] || 'PES').toUpperCase() : 'PES';
    const codAut = colCodAut !== -1 ? (cols[colCodAut] || null) : null;
    const nroDocRec = colNroDoc !== -1 ? (cols[colNroDoc] || null) : null;

    let rowCuit = defaultCuit;
    let role: InvoiceRecord['role'] = 'emitted';
    if (colIssuerDoc !== -1) {
      const candidateIssuer = (cols[colIssuerDoc] ?? '').replace(/\D/g, '');
      if (candidateIssuer.length === 11 && isValidCUIT(candidateIssuer)) {
        rowCuit = normalizeCuit(candidateIssuer);
        if (cleanOwnCuit && rowCuit !== cleanOwnCuit) {
          role = 'received';
        } else if (!cleanOwnCuit && looksLikeReceivedExport) {
          role = 'received';
        }
      } else if (looksLikeReceivedExport) {
        role = 'received';
      }
    } else if (looksLikeReceivedExport) {
      role = 'received';
    }

    if (role === 'received') {
      detectedReceivedCount++;
    }

    const info = getTipoComprobanteInfo(tipoCmp);
    // Some third-party CSVs represent Credit Notes with a negative total amount; never drop them or double-negate
    const effectiveSign: 1 | -1 = rawImporte < 0 ? -1 : info.sign;
    const absOriginal = Math.abs(rawImporte);
    const importeARS = Math.round(absOriginal * ctz * 100) / 100 * effectiveSign;

    invoices.push({
      dedupKey: `${rowCuit}-${ptoVta}-${tipoCmp}-${nroCmp}`,
      source: 'csv_arca',
      role,
      fecha,
      cuit: rowCuit,
      ptoVta,
      tipoCmp,
      nroCmp,
      sign: effectiveSign,
      importeOriginal: absOriginal,
      moneda,
      ctz,
      importeARS,
      tipoDocRec: null,
      nroDocRec,
      tipoCodAut: codAut ? 'E' : null,
      codAut,
      exceedsUnitPriceWarning: false,
    });
  }

  return { invoices, skippedRows, detectedReceivedCount };
}
