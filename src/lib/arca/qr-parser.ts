import * as v from 'valibot';
import { getTipoComprobanteInfo } from './format';
import type { InvoiceRecord, InvoiceSource } from './types';

const ArcaQrSchema = v.object({
  ver: v.pipe(v.number(), v.integer(), v.minValue(1)),
  fecha: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (AAAA-MM-DD)')),
  cuit: v.union([v.number(), v.string()]),
  ptoVta: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(99999)),
  tipoCmp: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(999)),
  nroCmp: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(99999999)),
  importe: v.pipe(v.number(), v.minValue(0)),
  moneda: v.pipe(v.string(), v.minLength(1), v.maxLength(5)),
  ctz: v.pipe(v.number(), v.minValue(0.0001)),
  tipoDocRec: v.optional(v.nullable(v.number())),
  nroDocRec: v.optional(v.nullable(v.union([v.number(), v.string()]))),
  tipoCodAut: v.optional(v.nullable(v.picklist(['E', 'A']))),
  codAut: v.optional(v.nullable(v.union([v.number(), v.string()]))),
});

export function isValidCUIT(raw: string | number): boolean {
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length !== 11) return false;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * weights[i];
  }
  const mod = 11 - (sum % 11);
  const expected = mod === 11 ? 0 : mod === 10 ? 9 : mod;
  return Number(digits[10]) === expected;
}

export function normalizeCuit(raw: string | number): string {
  return String(raw).replace(/\D/g, '').padStart(11, '0');
}

function decodeBase64UrlToUtf8(input: string): string {
  const clean = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (clean.length % 4)) % 4;
  const padded = clean + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

export type QrParseResult =
  | { ok: true; invoice: Omit<InvoiceRecord, 'id' | 'createdAt'>; rawJson: string }
  | { ok: false; error: string };

export function parseArcaQrPayload(
  rawText: string,
  ownCuit?: string | null,
  source: InvoiceSource = 'qr_camera'
): QrParseResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: 'El contenido del código QR está vacío.' };
  }

  let jsonText: string | null = null;

  if (trimmed.startsWith('{')) {
    jsonText = trimmed;
  } else {
    try {
      const normalizedUrl = trimmed.startsWith('http') ? trimmed : `https://${trimmed}`;
      const url = new URL(normalizedUrl);
      const host = url.hostname.toLowerCase();
      const isArcaOrAfip =
        host === 'arca.gob.ar' ||
        host === 'www.arca.gob.ar' ||
        host === 'afip.gob.ar' ||
        host === 'www.afip.gob.ar';

      const pParam = url.searchParams.get('p');
      if (!isArcaOrAfip && !pParam) {
        return {
          ok: false,
          error: 'Este QR no pertenece a una factura electrónica de ARCA / AFIP.',
        };
      }
      if (!pParam) {
        return {
          ok: false,
          error: 'La URL de ARCA no incluye el parámetro "?p=" con los datos fiscales.',
        };
      }
      jsonText = decodeBase64UrlToUtf8(pParam);
    } catch {
      // Fallback: maybe user pasted raw Base64 directly
      try {
        const candidate = decodeBase64UrlToUtf8(trimmed);
        if (candidate.trim().startsWith('{')) {
          jsonText = candidate;
        }
      } catch {
        return {
          ok: false,
          error: 'No se pudo interpretar el QR. Verificá que sea un QR oficial de factura ARCA.',
        };
      }
    }
  }

  if (!jsonText) {
    return { ok: false, error: 'Formato de QR no reconocido como comprobante ARCA RG 4892.' };
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'El JSON interno del QR está corrupto o incompleto.' };
  }

  const validated = v.safeParse(ArcaQrSchema, parsedRaw);
  if (!validated.success) {
    const firstIssue = validated.issues[0]?.message ?? 'Campos fiscales inválidos';
    return { ok: false, error: `QR RG 4892 inválido: ${firstIssue}.` };
  }

  const d = validated.output;
  const cuitDigits = normalizeCuit(d.cuit);
  if (!isValidCUIT(cuitDigits)) {
    return {
      ok: false,
      error: `El CUIT emisor (${cuitDigits}) no supera la validación dígito verificador.`,
    };
  }

  const tipoInfo = getTipoComprobanteInfo(d.tipoCmp);
  const sign = tipoInfo.sign;
  const importeARS = Math.round(d.importe * d.ctz * 100) / 100 * sign;
  const dedupKey = `${cuitDigits}-${d.ptoVta}-${d.tipoCmp}-${d.nroCmp}`;

  const cleanOwn = ownCuit ? ownCuit.replace(/\D/g, '') : '';
  const role = cleanOwn.length === 11 && cuitDigits !== cleanOwn ? 'received' : 'emitted';

  return {
    ok: true,
    rawJson: jsonText,
    invoice: {
      dedupKey,
      source,
      role,
      fecha: d.fecha,
      cuit: cuitDigits,
      ptoVta: d.ptoVta,
      tipoCmp: d.tipoCmp,
      nroCmp: d.nroCmp,
      sign,
      importeOriginal: d.importe,
      moneda: d.moneda.toUpperCase(),
      ctz: d.ctz,
      importeARS,
      tipoDocRec: d.tipoDocRec ?? null,
      nroDocRec: d.nroDocRec != null ? String(d.nroDocRec) : null,
      tipoCodAut: d.tipoCodAut ?? null,
      codAut: d.codAut != null ? String(d.codAut) : null,
      exceedsUnitPriceWarning: false,
    },
  };
}
