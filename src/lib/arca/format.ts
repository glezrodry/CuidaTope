import tipoComprobanteRaw from '../../data/tipo-comprobante.json';

interface TipoComprobanteEntry {
  label: string;
  short: string;
  sign: 1 | -1;
  letter: string;
}

const TIPO_COMPROBANTE = tipoComprobanteRaw as Record<string, TipoComprobanteEntry>;

const arsFormatter = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const arsNoCentsFormatter = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function formatARS(amount: number, masked = false): string {
  if (masked) return '$ •••••••';
  return arsFormatter.format(amount);
}

export function formatARSCompact(amount: number, masked = false): string {
  if (masked) return '$ ••••';
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${sign}$ ${(abs / 1_000_000).toFixed(2).replace('.', ',')} M`;
  }
  if (abs >= 1_000) {
    return `${sign}${arsNoCentsFormatter.format(abs)}`;
  }
  return arsFormatter.format(amount);
}

export function formatCUIT(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 11) return raw || 'Sin configurar';
  return `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits.slice(10)}`;
}

export function formatVoucherNumber(ptoVta: number, nroCmp: number): string {
  const pv = String(ptoVta).padStart(4, '0');
  const nro = String(nroCmp).padStart(8, '0');
  return `${pv}-${nro}`;
}

export function formatDateAR(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function getTipoComprobanteInfo(tipoCmp: number): TipoComprobanteEntry {
  return (
    TIPO_COMPROBANTE[String(tipoCmp)] ?? {
      label: `Comprobante ${tipoCmp}`,
      short: `CMP ${tipoCmp}`,
      sign: 1,
      letter: '-',
    }
  );
}

export function getCurrencyLabel(code: string): string {
  switch (code.toUpperCase()) {
    case 'PES':
    case 'ARS':
      return 'ARS';
    case 'DOL':
    case 'USD':
      return 'USD';
    case '060':
    case 'EUR':
      return 'EUR';
    default:
      return code.toUpperCase();
  }
}
