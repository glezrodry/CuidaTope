export type CategoryCode = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J' | 'K';

export type ActivityType = 'services' | 'goods' | 'mixed';

export type InvoiceSource = 'qr_camera' | 'qr_image' | 'qr_pdf' | 'csv_arca' | 'manual';

export type InvoiceRole = 'emitted' | 'received';

export type FiscalStatusLevel = 'safe' | 'warning' | 'danger';

export type DrivingParameter = 'revenue' | 'surface' | 'energy' | 'rent';

export interface ScaleCategory {
  code: CategoryCode;
  annualRevenueCap: number;
  maxSurfaceM2: number;
  maxEnergyKwh: number;
  maxAnnualRent: number;
  monthlyFeeServices: number;
  monthlyFeeGoods: number;
}

export interface MonotributoScale {
  version: string;
  resolution: string;
  validFrom: string;
  validTo: string;
  nextRecategorizationDeadline: string;
  unitPriceCapARS: number;
  categories: ScaleCategory[];
}

export interface InvoiceRecord {
  id?: number;
  dedupKey: string;
  source: InvoiceSource;
  role: InvoiceRole;
  fecha: string; // YYYY-MM-DD
  cuit: string; // 11 digits
  ptoVta: number;
  tipoCmp: number;
  nroCmp: number;
  sign: 1 | -1;
  importeOriginal: number;
  moneda: string;
  ctz: number;
  importeARS: number; // signed ARS amount (importeOriginal * ctz * sign)
  tipoDocRec: number | null;
  nroDocRec: string | null;
  tipoCodAut: 'E' | 'A' | null;
  codAut: string | null;
  exceedsUnitPriceWarning: boolean;
  notes?: string;
  createdAt: number;
}

export interface FiscalProfile {
  id: 'default';
  cuitPropio: string;
  currentCategory: CategoryCode;
  activityType: ActivityType;
  activityStartDate: string | null; // YYYY-MM-DD
  worksFromHomeNoLocal: boolean;
  surfaceM2: number;
  annualKwh: number;
  annualRentARS: number;
  iibbRatePct?: number;
  walletCreditsAnnualARS?: number;
  walletOwnTransfersAnnualARS?: number;
  annualPersonalExpensesARS?: number;
  customScale?: MonotributoScale | null;
  pinEnabled: boolean;
  pinHash: string | null;
  pinSalt: string | null;
  privacyMasked: boolean;
  theme: 'light' | 'dark';
}

export interface BookAuditIssue {
  id: string;
  kind: 'sequence_gap' | 'same_day_duplicate_amount' | 'foreign_credit_note';
  severity: 'warning' | 'info';
  title: string;
  detail: string;
  relatedDedupKeys?: string[];
}

export interface MonthlyBucket {
  monthKey: string; // YYYY-MM
  label: string; // Ene, Feb...
  yearShort: string; // 26
  grossARS: number;
  creditNotesARS: number;
  netARS: number;
}

export interface ReliefEvent {
  dropDate: string; // YYYY-MM-DD when invoice exits 365d window
  amountARS: number;
  count: number;
}

export interface FiscalSummary {
  referenceDate: string;
  windowStartISO: string;
  rolling365NetARS: number;
  rolling365GrossARS: number;
  rolling365CreditNotesARS: number;
  invoiceCount365d: number;
  creditNoteCount365d: number;
  receivedCount365d: number;
  reliefNext30DaysARS: number;
  reliefNext60DaysARS: number;
  reliefNext90DaysARS: number;
  nextReliefEvents: ReliefEvent[];
  dailyPace90dARS: number;
  projected60dNetARS: number;
  isAnnualizedApplicable: boolean;
  elapsedDaysSinceStart: number;
  annualizedRevenueARS: number;
  effectiveRevenueForCategoryARS: number;
  recatPeriodStartISO: string;
  recatPeriodEndISO: string;
  recatPeriodLabel: string;
  recatPeriodNetARS: number;
  recatSuggestedCategory: CategoryCode | 'EXCLUSION';
  activeScale: MonotributoScale;
  currentCategorySpec: ScaleCategory;
  catKSpec: ScaleCategory;
  currentCapPercent: number;
  catKCapPercent: number;
  remainingToCurrentCapARS: number;
  remainingToCatKARS: number;
  maxSafeInvoiceCurrentCatARS: number;
  maxSafeInvoiceCatKARS: number;
  safeMonthlyBudgetCurrentCatARS: number;
  expenseExclusionRatioCapARS: number;
  receivedExpenses365ARS: number;
  trackedExpensesAnnualARS: number;
  expenseRatioPercent: number;
  netCommercialWalletCreditsARS: number;
  walletUninvoicedGapARS: number;
  daysToCurrentCap: number | null;
  daysToCatKCap: number | null;
  daysToRecategorization: number;
  suggestedCategory: CategoryCode | 'EXCLUSION';
  revenueCategory: CategoryCode | 'EXCLUSION';
  drivingParameter: DrivingParameter;
  statusLevel: FiscalStatusLevel;
  statusReason: string;
  unitPriceWarningsCount: number;
  isScaleExpired: boolean;
  monthlySeries: MonthlyBucket[];
}
