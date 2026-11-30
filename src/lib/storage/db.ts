import Dexie, { type Table } from 'dexie';
import type { FiscalProfile, InvoiceRecord } from '../arca/types';

export const DEFAULT_PROFILE: FiscalProfile = {
  id: 'default',
  cuitPropio: '',
  currentCategory: 'A',
  activityType: 'services',
  activityStartDate: null,
  worksFromHomeNoLocal: true,
  surfaceM2: 0,
  annualKwh: 0,
  annualRentARS: 0,
  iibbRatePct: 0,
  walletCreditsAnnualARS: 0,
  walletOwnTransfersAnnualARS: 0,
  annualPersonalExpensesARS: 0,
  customScale: null,
  pinEnabled: false,
  pinHash: null,
  pinSalt: null,
  privacyMasked: false,
  theme: 'light',
};

class CuidaTopeDatabase extends Dexie {
  invoices!: Table<InvoiceRecord, number>;
  profile!: Table<FiscalProfile, string>;

  constructor() {
    super('CuidaTopeDB');
    this.version(1).stores({
      invoices: '++id, &dedupKey, fecha, role, cuit, tipoCmp, createdAt',
      profile: 'id',
    });
  }
}

export const db = new CuidaTopeDatabase();

export async function checkIndexedDbAvailable(): Promise<boolean> {
  try {
    await db.open();
    return true;
  } catch {
    return false;
  }
}

export async function getStoragePersistenceStatus(): Promise<{
  supported: boolean;
  persisted: boolean;
}> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persisted) {
    return { supported: false, persisted: false };
  }
  try {
    const persisted = await navigator.storage.persisted();
    return { supported: true, persisted };
  } catch {
    return { supported: false, persisted: false };
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return false;
  }
  try {
    const already = await navigator.storage.persisted();
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function loadProfile(): Promise<FiscalProfile> {
  const existing = await db.profile.get('default');
  if (existing) return { ...DEFAULT_PROFILE, ...existing };
  await db.profile.put(DEFAULT_PROFILE);
  return { ...DEFAULT_PROFILE };
}

export async function saveProfile(profile: FiscalProfile): Promise<void> {
  await db.profile.put({ ...profile, id: 'default' });
}

export async function loadAllInvoices(): Promise<InvoiceRecord[]> {
  return db.invoices.orderBy('fecha').reverse().toArray();
}

export async function insertInvoiceWithDedup(
  draft: Omit<InvoiceRecord, 'id' | 'createdAt'>
): Promise<{ status: 'added' | 'duplicate'; record?: InvoiceRecord }> {
  const existing = await db.invoices.where('dedupKey').equals(draft.dedupKey).first();
  if (existing) {
    return { status: 'duplicate', record: existing };
  }
  const now = Date.now();
  const id = await db.invoices.add({ ...draft, createdAt: now });
  void requestPersistentStorage();
  return { status: 'added', record: { ...draft, id, createdAt: now } };
}

export async function bulkInsertInvoicesWithDedup(
  drafts: Array<Omit<InvoiceRecord, 'id' | 'createdAt'>>
): Promise<{ added: number; duplicates: number }> {
  let added = 0;
  let duplicates = 0;
  const now = Date.now();

  await db.transaction('rw', db.invoices, async () => {
    for (const draft of drafts) {
      const exists = await db.invoices.where('dedupKey').equals(draft.dedupKey).first();
      if (exists) {
        duplicates++;
      } else {
        await db.invoices.add({ ...draft, createdAt: now });
        added++;
      }
    }
  });

  if (added > 0) {
    void requestPersistentStorage();
  }

  return { added, duplicates };
}

export async function updateInvoiceRole(id: number, role: InvoiceRecord['role']): Promise<void> {
  await db.invoices.update(id, { role });
}

export async function updateInvoiceUnitPriceWarning(
  id: number,
  exceedsUnitPriceWarning: boolean
): Promise<void> {
  await db.invoices.update(id, { exceedsUnitPriceWarning });
}

export async function deleteInvoiceById(id: number): Promise<void> {
  await db.invoices.delete(id);
}

export async function removeDemoInvoices(marker = 'DEMO'): Promise<number> {
  const demoIds = await db.invoices
    .filter((inv) => inv.notes === marker)
    .primaryKeys();
  if (demoIds.length === 0) return 0;
  await db.invoices.bulkDelete(demoIds);
  return demoIds.length;
}

export async function clearAllLocalData(): Promise<void> {
  await db.transaction('rw', db.invoices, db.profile, async () => {
    await db.invoices.clear();
    await db.profile.put(DEFAULT_PROFILE);
  });
}
