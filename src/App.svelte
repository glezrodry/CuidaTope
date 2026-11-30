<script lang="ts">
  import {
    Calculator,
    Download,
    Eye,
    EyeOff,
    LayoutDashboard,
    Lock,
    Moon,
    QrCode,
    ReceiptText,
    RefreshCw,
    Settings2,
    Sun,
    WifiOff,
  } from 'lucide-svelte';
  import { onMount } from 'svelte';
  import Dashboard from './components/Dashboard.svelte';
  import InvoiceList from './components/InvoiceList.svelte';
  import Recategorizer from './components/Recategorizer.svelte';
  import ScannerModal from './components/ScannerModal.svelte';
  import SettingsBackup from './components/SettingsBackup.svelte';
  import { auditInvoices } from './lib/arca/audit';
  import { buildDemoInvoices, DEMO_NOTE_MARKER } from './lib/arca/demo-data';
  import { evaluateFiscalStatus } from './lib/arca/fiscal-engine';
  import type { FiscalProfile, InvoiceRecord, InvoiceRole } from './lib/arca/types';
  import { createPwaController } from './lib/pwa/state.svelte';
  import { verifyPin } from './lib/storage/crypto';
  import {
    DEFAULT_PROFILE,
    bulkInsertInvoicesWithDedup,
    checkIndexedDbAvailable,
    clearAllLocalData,
    deleteInvoiceById,
    getStoragePersistenceStatus,
    insertInvoiceWithDedup,
    loadAllInvoices,
    loadProfile,
    removeDemoInvoices,
    saveProfile,
    updateInvoiceRole,
    updateInvoiceUnitPriceWarning,
  } from './lib/storage/db';

  type ViewTab = 'dashboard' | 'invoices' | 'simulator' | 'backup';

  const pwa = createPwaController();
  const needRefresh = pwa.needRefresh;

  let activeView = $state<ViewTab>('dashboard');
  let invoiceAlertsOnly = $state(false);
  let scannerOpen = $state(false);
  let loading = $state(true);
  let dbUnavailable = $state(false);

  let profile = $state<FiscalProfile>({ ...DEFAULT_PROFILE });
  let invoices = $state<InvoiceRecord[]>([]);
  let storagePersisted = $state(false);
  let storageSupported = $state(false);

  // PIN Lock Gate
  let unlocked = $state(true);
  let pinAttempt = $state('');
  let pinError = $state(false);

  const existingDedupKeys = $derived(new Set(invoices.map((i) => i.dedupKey)));
  const hasDemoData = $derived(invoices.some((i) => i.notes === DEMO_NOTE_MARKER));
  const summary = $derived(evaluateFiscalStatus(invoices, profile));
  const auditIssues = $derived(auditInvoices(invoices));

  function applyTheme(theme: 'light' | 'dark') {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }

  async function refreshPersistence() {
    const status = await getStoragePersistenceStatus();
    storageSupported = status.supported;
    storagePersisted = status.persisted;
  }

  async function reloadData() {
    const [loadedProfile, loadedInvoices] = await Promise.all([
      loadProfile(),
      loadAllInvoices(),
    ]);
    profile = loadedProfile;
    invoices = loadedInvoices;
    applyTheme(loadedProfile.theme);
    if (loadedProfile.pinEnabled && loadedProfile.pinHash && loadedProfile.pinSalt) {
      unlocked = false;
    }
  }

  onMount(() => {
    const cleanupPwa = pwa.init();

    void (async () => {
      const ok = await checkIndexedDbAvailable();
      if (!ok) {
        dbUnavailable = true;
        loading = false;
        return;
      }
      await reloadData();
      await refreshPersistence();
      loading = false;
    })();

    return () => {
      cleanupPwa();
    };
  });

  async function handleUpdateProfile(patch: Partial<FiscalProfile>) {
    const next = { ...profile, ...patch, id: 'default' as const };
    profile = next;
    applyTheme(next.theme);
    await saveProfile(next);
  }

  async function handleSaveInvoice(draft: Omit<InvoiceRecord, 'id' | 'createdAt'>) {
    const res = await insertInvoiceWithDedup(draft);
    if (res.status === 'added') {
      invoices = await loadAllInvoices();
      await refreshPersistence();
    }
    return res.status;
  }

  async function handleBulkImport(drafts: Array<Omit<InvoiceRecord, 'id' | 'createdAt'>>) {
    const res = await bulkInsertInvoicesWithDedup(drafts);
    if (res.added > 0) {
      invoices = await loadAllInvoices();
      await refreshPersistence();
    }
    return res;
  }

  async function handleToggleRole(id: number, nextRole: InvoiceRole) {
    await updateInvoiceRole(id, nextRole);
    invoices = await loadAllInvoices();
  }

  async function handleToggleUnitWarning(id: number, nextVal: boolean) {
    await updateInvoiceUnitPriceWarning(id, nextVal);
    invoices = await loadAllInvoices();
  }

  async function handleDeleteInvoice(id: number) {
    await deleteInvoiceById(id);
    invoices = await loadAllInvoices();
  }

  async function handleClearAll() {
    await clearAllLocalData();
    await reloadData();
    unlocked = true;
  }

  async function handleLoadDemoData() {
    const demoDrafts = buildDemoInvoices();
    await bulkInsertInvoicesWithDedup(demoDrafts);
    if (profile.currentCategory === 'A') {
      await handleUpdateProfile({ currentCategory: 'B', activityType: 'services' });
    }
    invoices = await loadAllInvoices();
  }

  async function handleClearDemoData() {
    await removeDemoInvoices(DEMO_NOTE_MARKER);
    invoices = await loadAllInvoices();
  }

  async function handlePinSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (!profile.pinSalt || !profile.pinHash) {
      unlocked = true;
      return;
    }
    const valid = await verifyPin(pinAttempt.trim(), profile.pinSalt, profile.pinHash);
    if (valid) {
      unlocked = true;
      pinAttempt = '';
      pinError = false;
    } else {
      pinError = true;
    }
  }
</script>

{#if loading}
  <div class="flex min-h-dvh items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
    <p class="text-sm font-medium text-slate-600 dark:text-slate-300">Cargando libreta local...</p>
  </div>
{:else if dbUnavailable}
  <div class="flex min-h-dvh items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
    <div class="max-w-md rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <h1 class="text-lg font-bold text-slate-900 dark:text-slate-50">Almacenamiento local bloqueado</h1>
      <p class="mt-2 text-sm text-slate-600 dark:text-slate-300">
        No pudimos abrir IndexedDB (frecuente en modo incógnito estricto de Safari). Abrí la aplicación en una pestaña normal para guardar tus facturas offline.
      </p>
    </div>
  </div>
{:else if !unlocked}
  <div class="flex min-h-dvh items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
    <form
      onsubmit={handlePinSubmit}
      class="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
    >
      <div class="flex items-center gap-2 text-slate-900 dark:text-slate-50">
        <Lock class="h-5 w-5 text-blue-700 dark:text-blue-400" />
        <h1 class="text-base font-bold">Desbloquear CuidaTope</h1>
      </div>
      <p class="text-xs text-slate-500 dark:text-slate-400">
        Ingresá tu PIN local para acceder a tus comprobantes guardados en este dispositivo.
      </p>
      <input
        type="password"
        inputmode="numeric"
        maxlength="6"
        bind:value={pinAttempt}
        placeholder="••••"
        class="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-4 text-center font-mono text-lg tracking-widest dark:border-slate-700 dark:bg-slate-800"
      />
      {#if pinError}
        <p class="text-xs font-medium text-red-600 dark:text-red-400">PIN incorrecto. Intentá nuevamente.</p>
      {/if}
      <button
        type="submit"
        class="min-h-[46px] w-full rounded-xl bg-blue-800 text-sm font-semibold text-white hover:bg-blue-700"
      >
        Entrar
      </button>
    </form>
  </div>
{:else}
  <div class="min-h-dvh bg-slate-50 text-slate-900 md:flex dark:bg-slate-950 dark:text-slate-100">
    <!-- Desktop Sidebar (240px) -->
    <aside class="hidden w-60 shrink-0 flex-col justify-between border-r border-slate-200 bg-white p-5 md:sticky md:top-0 md:flex md:h-dvh dark:border-slate-800 dark:bg-slate-900">
      <div class="space-y-6">
        <a
          href="/"
          onclick={(e) => {
            e.preventDefault();
            activeView = 'dashboard';
          }}
          class="block"
        >
          <span class="block font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap dark:text-slate-50">
            CuidaTope
          </span>
          <span class="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Control QR ARCA · Offline
          </span>
        </a>

        <button
          type="button"
          onclick={() => { scannerOpen = true; }}
          class="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-blue-800 px-4 text-sm font-semibold text-white transition hover:bg-blue-700 whitespace-nowrap"
        >
          <QrCode class="h-4 w-4" />
          Escanear QR / PDF
        </button>

        <nav class="space-y-1" aria-label="Navegación principal">
          <button
            type="button"
            onclick={() => { activeView = 'dashboard'; }}
            class={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition whitespace-nowrap ${
              activeView === 'dashboard'
                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-50'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/50 dark:hover:text-slate-100'
            }`}
          >
            <LayoutDashboard class="h-4 w-4 shrink-0" />
            Resumen 365d
          </button>

          <button
            type="button"
            onclick={() => {
              invoiceAlertsOnly = false;
              activeView = 'invoices';
            }}
            class={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition whitespace-nowrap ${
              activeView === 'invoices'
                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-50'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/50 dark:hover:text-slate-100'
            }`}
          >
            <ReceiptText class="h-4 w-4 shrink-0" />
            Comprobantes
          </button>

          <button
            type="button"
            onclick={() => { activeView = 'simulator'; }}
            class={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition whitespace-nowrap ${
              activeView === 'simulator'
                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-50'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/50 dark:hover:text-slate-100'
            }`}
          >
            <Calculator class="h-4 w-4 shrink-0" />
            Simulador
          </button>

          <button
            type="button"
            onclick={() => { activeView = 'backup'; }}
            class={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition whitespace-nowrap ${
              activeView === 'backup'
                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-50'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/50 dark:hover:text-slate-100'
            }`}
          >
            <Settings2 class="h-4 w-4 shrink-0" />
            Perfil y Respaldo
          </button>
        </nav>
      </div>

      <div class="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
        {#if pwa.canInstall}
          <button
            type="button"
            onclick={() => pwa.install()}
            class="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
          >
            <Download class="h-3.5 w-3.5" />
            Instalar app offline
          </button>
        {/if}

        <div class="flex items-center gap-2">
          <button
            type="button"
            onclick={() => handleUpdateProfile({ privacyMasked: !profile.privacyMasked })}
            class="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Ocultar o mostrar montos"
          >
            {#if profile.privacyMasked}
              <Eye class="h-3.5 w-3.5" />
              Mostrar
            {:else}
              <EyeOff class="h-3.5 w-3.5" />
              Ocultar
            {/if}
          </button>
          <button
            type="button"
            onclick={() => handleUpdateProfile({ theme: profile.theme === 'dark' ? 'light' : 'dark' })}
            aria-label="Cambiar tema claro u oscuro"
            class="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {#if profile.theme === 'dark'}
              <Sun class="h-4 w-4" />
            {:else}
              <Moon class="h-4 w-4" />
            {/if}
          </button>
        </div>

        <p class="text-[11px] leading-snug text-slate-400 dark:text-slate-500">
          Uso informativo local (Ley 20.488). Tus datos nunca salen de este navegador.
        </p>
      </div>
    </aside>

    <!-- Main Viewport Column -->
    <div class="flex min-w-0 flex-1 flex-col">
      <!-- Mobile Compact Top Bar (48px, 3-zone contract) -->
      <header class="sticky top-0 z-30 flex h-12 items-center justify-between gap-4 border-b border-slate-200 bg-white/90 px-4 backdrop-blur-md md:hidden dark:border-slate-800 dark:bg-slate-900/90">
        <span class="truncate font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-50">
          CuidaTope
        </span>

        <div class="flex items-center gap-1">
          {#if pwa.canInstall}
            <button
              type="button"
              onclick={() => pwa.install()}
              aria-label="Instalar aplicación"
              class="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-blue-700 dark:text-blue-400"
            >
              <Download class="h-4 w-4" />
            </button>
          {/if}
          <button
            type="button"
            onclick={() => handleUpdateProfile({ privacyMasked: !profile.privacyMasked })}
            aria-label="Ocultar o mostrar montos"
            class="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-600 dark:text-slate-300"
          >
            {#if profile.privacyMasked}
              <Eye class="h-4 w-4" />
            {:else}
              <EyeOff class="h-4 w-4" />
            {/if}
          </button>
          <button
            type="button"
            onclick={() => handleUpdateProfile({ theme: profile.theme === 'dark' ? 'light' : 'dark' })}
            aria-label="Cambiar tema"
            class="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-600 dark:text-slate-300"
          >
            {#if profile.theme === 'dark'}
              <Sun class="h-4 w-4" />
            {:else}
              <Moon class="h-4 w-4" />
            {/if}
          </button>
        </div>
      </header>

      <!-- Main Content -->
      <main class="mx-auto w-full max-w-6xl flex-1 px-4 py-5 pb-24 md:px-8 md:py-8 md:pb-10">
        {#if activeView === 'dashboard'}
          <Dashboard
            {summary}
            {profile}
            {invoices}
            {auditIssues}
            {hasDemoData}
            onOpenScanner={() => { scannerOpen = true; }}
            onGoToInvoices={() => {
              invoiceAlertsOnly = false;
              activeView = 'invoices';
            }}
            onGoToAlerts={() => {
              invoiceAlertsOnly = true;
              activeView = 'invoices';
            }}
            onGoToSimulator={() => { activeView = 'simulator'; }}
            onGoToBackup={() => { activeView = 'backup'; }}
            onUpdateProfile={handleUpdateProfile}
            onLoadDemoData={handleLoadDemoData}
            onClearDemoData={handleClearDemoData}
          />
        {:else if activeView === 'invoices'}
          <InvoiceList
            {invoices}
            {auditIssues}
            initialOnlyAlerts={invoiceAlertsOnly}
            masked={profile.privacyMasked}
            onOpenScanner={() => { scannerOpen = true; }}
            onToggleRole={handleToggleRole}
            onToggleUnitWarning={handleToggleUnitWarning}
            onDeleteInvoice={handleDeleteInvoice}
          />
        {:else if activeView === 'simulator'}
          <Recategorizer
            {profile}
            {summary}
            onUpdatePhysicalParams={handleUpdateProfile}
          />
        {:else}
          <SettingsBackup
            {profile}
            {summary}
            {invoices}
            {auditIssues}
            {storagePersisted}
            {storageSupported}
            onUpdateProfile={handleUpdateProfile}
            onBulkImport={handleBulkImport}
            onClearAll={handleClearAll}
            onRefreshPersistence={refreshPersistence}
          />
        {/if}
      </main>
    </div>

    <!-- Mobile Fixed Bottom Thumb-Zone Bar (60px) -->
    <nav
      aria-label="Navegación inferior"
      class="fixed right-0 bottom-0 left-0 z-40 grid h-[60px] grid-cols-5 items-center border-t border-slate-200 bg-white/95 px-1 backdrop-blur-md md:hidden dark:border-slate-800 dark:bg-slate-900/95"
    >
      <button
        type="button"
        onclick={() => { activeView = 'dashboard'; }}
        class={`flex min-h-[48px] flex-col items-center justify-center text-[10px] font-medium ${
          activeView === 'dashboard'
            ? 'text-blue-700 dark:text-blue-400'
            : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        <LayoutDashboard class="h-5 w-5" />
        <span class="mt-0.5 whitespace-nowrap">Resumen</span>
      </button>

      <button
        type="button"
        onclick={() => {
          invoiceAlertsOnly = false;
          activeView = 'invoices';
        }}
        class={`flex min-h-[48px] flex-col items-center justify-center text-[10px] font-medium ${
          activeView === 'invoices'
            ? 'text-blue-700 dark:text-blue-400'
            : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        <ReceiptText class="h-5 w-5" />
        <span class="mt-0.5 whitespace-nowrap">Facturas</span>
      </button>

      <button
        type="button"
        onclick={() => { scannerOpen = true; }}
        aria-label="Escanear código QR"
        class="mx-auto flex h-11 w-12 items-center justify-center rounded-xl bg-blue-800 text-white shadow-sm active:scale-95"
      >
        <QrCode class="h-5 w-5" />
      </button>

      <button
        type="button"
        onclick={() => { activeView = 'simulator'; }}
        class={`flex min-h-[48px] flex-col items-center justify-center text-[10px] font-medium ${
          activeView === 'simulator'
            ? 'text-blue-700 dark:text-blue-400'
            : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        <Calculator class="h-5 w-5" />
        <span class="mt-0.5 whitespace-nowrap">Simular</span>
      </button>

      <button
        type="button"
        onclick={() => { activeView = 'backup'; }}
        class={`flex min-h-[48px] flex-col items-center justify-center text-[10px] font-medium ${
          activeView === 'backup'
            ? 'text-blue-700 dark:text-blue-400'
            : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        <Settings2 class="h-5 w-5" />
        <span class="mt-0.5 whitespace-nowrap">Respaldo</span>
      </button>
    </nav>
  </div>
{/if}

{#if scannerOpen}
  <ScannerModal
    ownCuit={profile.cuitPropio}
    activityType={profile.activityType}
    unitPriceCapARS={summary.activeScale.unitPriceCapARS}
    {existingDedupKeys}
    onSaveInvoice={handleSaveInvoice}
    onClose={() => { scannerOpen = false; }}
  />
{/if}

{#if !pwa.isOnline}
  <div
    role="status"
    class="fixed bottom-20 left-4 z-40 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 shadow-md md:bottom-4 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
  >
    <WifiOff class="h-3.5 w-3.5 shrink-0" />
    <span>Sin conexión — operando 100% offline</span>
  </div>
{/if}

{#if $needRefresh}
  <div class="fixed right-4 bottom-20 z-50 flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-lg md:bottom-4 dark:border-slate-700 dark:bg-slate-800">
    <span class="font-medium text-slate-800 dark:text-slate-100">Nueva versión disponible</span>
    <button
      type="button"
      onclick={() => pwa.updateServiceWorker(true)}
      class="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-blue-800 px-3 font-semibold text-white"
    >
      <RefreshCw class="h-3.5 w-3.5" />
      Actualizar
    </button>
  </div>
{/if}

{#if pwa.showIOSGuide}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
    role="dialog"
    aria-modal="true"
    aria-labelledby="ios-install-title"
  >
    <div class="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
      <h2 id="ios-install-title" class="text-base font-bold text-slate-900 dark:text-slate-50">
        Instalar en iPhone / iPad
      </h2>
      <p class="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        1. Tocá el botón <strong>Compartir</strong> en la barra de Safari.<br />
        2. Deslizá y elegí <strong>Agregar a inicio</strong> para evitar que Safari borre tus datos locales tras 7 días sin uso.
      </p>
      <button
        type="button"
        onclick={() => { pwa.showIOSGuide = false; }}
        class="mt-4 min-h-[44px] w-full rounded-xl bg-slate-900 text-xs font-semibold text-white dark:bg-blue-700"
      >
        Entendido
      </button>
    </div>
  </div>
{/if}
