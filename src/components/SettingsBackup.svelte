<script lang="ts">
  import { Check, Copy, Download, FileSpreadsheet, Lock, RotateCcw, ShieldCheck, TableProperties, Trash2, Upload } from 'lucide-svelte';
  import { untrack } from 'svelte';
  import { buildAccountantSummaryText, parseCustomScaleJson } from '../lib/arca/audit';
  import { parseArcaMisComprobantesCsv } from '../lib/arca/csv-importer';
  import { CURRENT_SCALE } from '../lib/arca/fiscal-engine';
  import { formatDateAR } from '../lib/arca/format';
  import { isValidCUIT, normalizeCuit } from '../lib/arca/qr-parser';
  import type { BookAuditIssue, CategoryCode, FiscalProfile, FiscalSummary, InvoiceRecord } from '../lib/arca/types';
  import {
    buildCsvExport,
    buildJsonBackup,
    parseJsonBackup,
    triggerFileDownload,
  } from '../lib/storage/backup';
  import { generatePinSalt, hashPin } from '../lib/storage/crypto';
  import { requestPersistentStorage } from '../lib/storage/db';

  let {
    profile,
    summary,
    invoices,
    auditIssues = [],
    storagePersisted,
    storageSupported,
    onUpdateProfile,
    onBulkImport,
    onClearAll,
    onRefreshPersistence,
  }: {
    profile: FiscalProfile;
    summary: FiscalSummary;
    invoices: InvoiceRecord[];
    auditIssues?: BookAuditIssue[];
    storagePersisted: boolean;
    storageSupported: boolean;
    onUpdateProfile: (patch: Partial<FiscalProfile>) => Promise<void>;
    onBulkImport: (drafts: Array<Omit<InvoiceRecord, 'id' | 'createdAt'>>) => Promise<{ added: number; duplicates: number }>;
    onClearAll: () => Promise<void>;
    onRefreshPersistence: () => Promise<void>;
  } = $props();

  let cuitInput = $state(untrack(() => profile.cuitPropio));
  let currentCategory = $state<CategoryCode>(untrack(() => profile.currentCategory));
  let activityType = $state(untrack(() => profile.activityType));
  let activityStartDate = $state(untrack(() => profile.activityStartDate ?? ''));

  let statusBanner = $state<{ type: 'ok' | 'err'; text: string } | null>(null);
  let newPin = $state('');
  let confirmClear = $state(false);
  let copiedAccountant = $state(false);
  let showScaleEditor = $state(false);
  let customScaleText = $state('');

  const cuitValid = $derived(
    cuitInput.trim() === '' || isValidCUIT(cuitInput)
  );

  async function saveGeneralProfile(e: SubmitEvent) {
    e.preventDefault();
    const cleaned = cuitInput.replace(/\D/g, '');
    if (cleaned.length > 0 && !isValidCUIT(cleaned)) {
      statusBanner = { type: 'err', text: 'El CUIT ingresado no tiene dígito verificador válido.' };
      return;
    }
    await onUpdateProfile({
      cuitPropio: cleaned ? normalizeCuit(cleaned) : '',
      currentCategory,
      activityType,
      activityStartDate: activityStartDate || null,
    });
    statusBanner = { type: 'ok', text: 'Perfil fiscal guardado en este dispositivo.' };
  }

  async function handleCsvUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    const text = await file.text();
    const parsed = parseArcaMisComprobantesCsv(text, profile.cuitPropio);
    if (parsed.error) {
      statusBanner = { type: 'err', text: parsed.error };
      input.value = '';
      return;
    }

    const res = await onBulkImport(parsed.invoices);
    const receivedNote =
      parsed.detectedReceivedCount > 0
        ? ` (${parsed.detectedReceivedCount} detectados como recibidos/proveedores, excluidos del tope)`
        : '';
    statusBanner = {
      type: 'ok',
      text: `Importación CSV completada: ${res.added} agregados, ${res.duplicates} duplicados omitidos${parsed.skippedRows ? `, ${parsed.skippedRows} filas ignoradas` : ''}${receivedNote}.`,
    };
    input.value = '';
  }

  function exportJson() {
    const content = buildJsonBackup(profile, invoices);
    const today = new Date().toISOString().slice(0, 10);
    triggerFileDownload(`respaldo-cuidatope-${today}.json`, content, 'application/json');
  }

  function exportCsv() {
    const content = buildCsvExport(invoices);
    const today = new Date().toISOString().slice(0, 10);
    triggerFileDownload(`comprobantes-cuidatope-${today}.csv`, content, 'text/csv;charset=utf-8');
  }

  async function copyAccountantSummary() {
    const text = buildAccountantSummaryText(summary, profile, auditIssues);
    try {
      await navigator.clipboard.writeText(text);
      copiedAccountant = true;
      setTimeout(() => {
        copiedAccountant = false;
      }, 2500);
    } catch {
      triggerFileDownload(
        `resumen-contador-${summary.referenceDate}.txt`,
        text,
        'text/plain;charset=utf-8'
      );
      statusBanner = { type: 'ok', text: 'Resumen descargado en archivo de texto para tu contador.' };
    }
  }

  async function applyCustomScale() {
    const res = parseCustomScaleJson(customScaleText);
    if (!res.ok) {
      statusBanner = { type: 'err', text: res.error };
      return;
    }
    await onUpdateProfile({ customScale: res.scale });
    showScaleEditor = false;
    customScaleText = '';
    statusBanner = {
      type: 'ok',
      text: `Escala personalizada ${res.scale.version} aplicada correctamente.`,
    };
  }

  async function resetToBuiltInScale() {
    await onUpdateProfile({ customScale: null });
    statusBanner = {
      type: 'ok',
      text: `Restaurada la escala oficial incorporada (${CURRENT_SCALE.version}).`,
    };
  }

  function downloadActiveScaleTemplate() {
    triggerFileDownload(
      `escala-arca-${summary.activeScale.version}.json`,
      JSON.stringify(summary.activeScale, null, 2),
      'application/json'
    );
  }

  async function importJsonBackup(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseJsonBackup(text);
    if (!parsed.ok) {
      statusBanner = { type: 'err', text: parsed.error };
      input.value = '';
      return;
    }
    const res = await onBulkImport(parsed.invoices);
    if (parsed.profilePatch) {
      const nextCuit =
        typeof parsed.profilePatch.cuitPropio === 'string'
          ? parsed.profilePatch.cuitPropio
          : profile.cuitPropio;
      const nextCategory =
        (parsed.profilePatch.currentCategory as CategoryCode) ?? profile.currentCategory;
      const nextActivity = parsed.profilePatch.activityType ?? profile.activityType;
      const nextStartDate =
        parsed.profilePatch.activityStartDate !== undefined
          ? parsed.profilePatch.activityStartDate
          : profile.activityStartDate;

      let nextCustomScale = profile.customScale ?? null;
      if (parsed.profilePatch.customScale) {
        const parsedScale = parseCustomScaleJson(JSON.stringify(parsed.profilePatch.customScale));
        if (parsedScale.ok) {
          nextCustomScale = parsedScale.scale;
        }
      }

      await onUpdateProfile({
        cuitPropio: nextCuit,
        currentCategory: nextCategory,
        activityType: nextActivity,
        activityStartDate: nextStartDate,
        worksFromHomeNoLocal: parsed.profilePatch.worksFromHomeNoLocal ?? profile.worksFromHomeNoLocal,
        surfaceM2: parsed.profilePatch.surfaceM2 ?? profile.surfaceM2,
        annualKwh: parsed.profilePatch.annualKwh ?? profile.annualKwh,
        annualRentARS: parsed.profilePatch.annualRentARS ?? profile.annualRentARS,
        iibbRatePct: parsed.profilePatch.iibbRatePct ?? profile.iibbRatePct ?? 0,
        walletCreditsAnnualARS:
          parsed.profilePatch.walletCreditsAnnualARS ?? profile.walletCreditsAnnualARS ?? 0,
        walletOwnTransfersAnnualARS:
          parsed.profilePatch.walletOwnTransfersAnnualARS ?? profile.walletOwnTransfersAnnualARS ?? 0,
        annualPersonalExpensesARS:
          parsed.profilePatch.annualPersonalExpensesARS ?? profile.annualPersonalExpensesARS ?? 0,
        customScale: nextCustomScale,
      });

      cuitInput = nextCuit;
      currentCategory = nextCategory;
      activityType = nextActivity;
      activityStartDate = nextStartDate ?? '';
    }
    statusBanner = {
      type: 'ok',
      text: `Respaldo restaurado: ${res.added} comprobante(s) nuevos (${res.duplicates} ya existían).`,
    };
    input.value = '';
  }

  async function enablePin() {
    const trimmed = newPin.trim();
    if (!/^\d{4,6}$/.test(trimmed)) {
      statusBanner = { type: 'err', text: 'El PIN debe tener entre 4 y 6 dígitos numéricos.' };
      return;
    }
    const salt = await generatePinSalt();
    const hash = await hashPin(trimmed, salt);
    await onUpdateProfile({ pinEnabled: true, pinSalt: salt, pinHash: hash });
    newPin = '';
    statusBanner = { type: 'ok', text: 'Bloqueo por PIN local activado.' };
  }

  async function disablePin() {
    await onUpdateProfile({ pinEnabled: false, pinSalt: null, pinHash: null });
    statusBanner = { type: 'ok', text: 'Bloqueo por PIN desactivado.' };
  }

  async function handleRequestPersist() {
    const granted = await requestPersistentStorage();
    await onRefreshPersistence();
    statusBanner = granted
      ? { type: 'ok', text: 'Almacenamiento persistente concedido por el navegador.' }
      : {
          type: 'err',
          text: 'El navegador aún no otorgó persistencia automática. Instalá la app en tu pantalla de inicio y guardá respaldos periódicos.',
        };
  }
</script>

<div class="space-y-6">
  <div>
    <h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
      Perfil, importación y respaldo local
    </h1>
    <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
      Configuración personal almacenada exclusivamente en tu navegador (IndexedDB).
    </p>
  </div>

  {#if statusBanner}
    <div
      class={`rounded-xl border px-4 py-3 text-xs font-medium ${
        statusBanner.type === 'ok'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
          : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
      }`}
    >
      {statusBanner.text}
    </div>
  {/if}

  <div class="grid gap-6 lg:grid-cols-2">
    <!-- Fiscal Profile Form -->
    <form
      onsubmit={saveGeneralProfile}
      class="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 md:p-6 dark:border-slate-800 dark:bg-slate-900"
    >
      <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">Datos del contribuyente</h2>

      <div>
        <label for="cfg-cuit" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
          Tu CUIT (opcional — permite filtrar facturas de proveedores automáticamente)
        </label>
        <input
          id="cfg-cuit"
          type="text"
          inputmode="numeric"
          placeholder="20301234563"
          bind:value={cuitInput}
          class={`min-h-[44px] w-full rounded-xl border bg-white px-3 font-mono text-xs dark:bg-slate-800 ${
            cuitValid ? 'border-slate-300 dark:border-slate-700' : 'border-red-500'
          }`}
        />
        {#if !cuitValid}
          <p class="mt-1 text-xs text-red-600 dark:text-red-400">CUIT inválido según dígito verificador.</p>
        {/if}
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <label for="cfg-cat" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Categoría actual
          </label>
          <select
            id="cfg-cat"
            bind:value={currentCategory}
            class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            {#each summary.activeScale.categories as cat}
              <option value={cat.code}>Categoría {cat.code}</option>
            {/each}
          </select>
        </div>

        <div>
          <label for="cfg-act" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Actividad principal
          </label>
          <select
            id="cfg-act"
            bind:value={activityType}
            class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="services">Servicios</option>
            <option value="goods">Venta de bienes</option>
            <option value="mixed">Mixta</option>
          </select>
        </div>
      </div>

      <div>
        <label for="cfg-start" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
          Fecha de inicio de actividad (opcional, si tenés menos de 12 meses)
        </label>
        <input
          id="cfg-start"
          type="date"
          bind:value={activityStartDate}
          class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
      </div>

      <button
        type="submit"
        class="min-h-[44px] rounded-xl bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
      >
        Guardar perfil fiscal
      </button>
    </form>

    <!-- CSV Import + Portable Backup + Accountant Summary -->
    <div class="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 md:p-6 dark:border-slate-800 dark:bg-slate-900">
      <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
        Importar historial, respaldos y reporte contador
      </h2>

      <label class="flex min-h-[56px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:bg-slate-800">
        <div class="min-w-0">
          <p class="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Importar CSV "Mis Comprobantes Emitidos" (ARCA)
          </p>
          <p class="text-xs text-slate-500 dark:text-slate-400">
            En ARCA: Mis Comprobantes → Emitidos → Exportar CSV. Se procesa 100% en tu navegador.
          </p>
        </div>
        <Upload class="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
        <input type="file" accept=".csv,text/csv" onchange={handleCsvUpload} class="sr-only" />
      </label>

      <div class="grid gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          onclick={exportJson}
          class="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
        >
          <Download class="h-4 w-4" />
          Exportar backup JSON
        </button>

        <button
          type="button"
          onclick={exportCsv}
          class="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
        >
          <FileSpreadsheet class="h-4 w-4" />
          Exportar planilla CSV
        </button>
      </div>

      <button
        type="button"
        onclick={copyAccountantSummary}
        class="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3 text-xs font-semibold text-blue-900 transition hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/35 dark:text-blue-200 dark:hover:bg-blue-950/60 whitespace-nowrap"
      >
        {#if copiedAccountant}
          <Check class="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          Resumen copiado al portapapeles
        {:else}
          <Copy class="h-4 w-4" />
          Copiar resumen para mi contador
        {/if}
      </button>

      <label class="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
        <Upload class="h-4 w-4" />
        Restaurar backup JSON previo
        <input type="file" accept=".json,application/json" onchange={importJsonBackup} class="sr-only" />
      </label>
    </div>

    <!-- Custom ARCA Scale Table Manager -->
    <div class="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 md:p-6 dark:border-slate-800 dark:bg-slate-900">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <TableProperties class="h-4 w-4 text-slate-500" />
            Tabla de escalas vigente ({summary.activeScale.version})
          </h2>
          <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summary.activeScale.resolution} · Vigencia: {formatDateAR(summary.activeScale.validFrom)} al {formatDateAR(summary.activeScale.validTo)}
            {#if profile.customScale}
              · <strong class="text-blue-700 dark:text-blue-400">Personalizada localmente</strong>
            {/if}
          </p>
        </div>
      </div>

      <p class="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        Cuando ARCA publique una nueva actualización semestral en febrero o agosto, podés descargar la plantilla actual, ajustarla y cargarla al instante sin esperar una actualización de la aplicación.
      </p>

      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          onclick={downloadActiveScaleTemplate}
          class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
        >
          <Download class="h-3.5 w-3.5" />
          Descargar JSON escala
        </button>
        <button
          type="button"
          onclick={() => { showScaleEditor = !showScaleEditor; }}
          class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
        >
          {showScaleEditor ? 'Cerrar editor' : 'Pegar nueva escala JSON'}
        </button>
        {#if profile.customScale}
          <button
            type="button"
            onclick={resetToBuiltInScale}
            class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-amber-700 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/30 whitespace-nowrap"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            Restaurar oficial
          </button>
        {/if}
      </div>

      {#if showScaleEditor}
        <div class="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <textarea
            rows="5"
            bind:value={customScaleText}
            placeholder="Pegá acá el JSON completo con las 11 categorías (A–K)..."
            class="w-full rounded-xl border border-slate-300 bg-white p-3 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          ></textarea>
          <button
            type="button"
            onclick={applyCustomScale}
            class="min-h-[40px] rounded-lg bg-blue-800 px-4 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            Aplicar escala personalizada
          </button>
        </div>
      {/if}
    </div>

    <!-- Security, Persistence & PIN Lock -->
    <div class="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 md:p-6 dark:border-slate-800 dark:bg-slate-900">
      <h2 class="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        <Lock class="h-4 w-4 text-slate-500" />
        Privacidad y retención de datos
      </h2>

      <div class="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-800/50">
        <div class="flex items-center justify-between gap-2">
          <span class="font-medium text-slate-800 dark:text-slate-200">
            Protección anti-borrado (Storage Persist)
          </span>
          <span class={storagePersisted ? 'font-semibold text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
            {storagePersisted ? 'Activa' : storageSupported ? 'Estándar' : 'No soportada'}
          </span>
        </div>
        {#if storageSupported && !storagePersisted}
          <button
            type="button"
            onclick={handleRequestPersist}
            class="mt-2 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
          >
            Solicitar almacenamiento persistente
          </button>
        {/if}
      </div>

      {#if profile.pinEnabled}
        <div class="flex items-center justify-between rounded-xl border border-slate-200 p-3.5 text-xs dark:border-slate-800">
          <span class="font-medium text-slate-800 dark:text-slate-200">Bloqueo por PIN local activo</span>
          <button
            type="button"
            onclick={disablePin}
            class="min-h-[38px] rounded-lg border border-slate-300 px-3 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
          >
            Desactivar PIN
          </button>
        </div>
      {:else}
        <div class="flex gap-2">
          <input
            type="password"
            inputmode="numeric"
            maxlength="6"
            placeholder="PIN local (4-6 dígitos)"
            bind:value={newPin}
            class="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="button"
            onclick={enablePin}
            class="min-h-[44px] rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-700 whitespace-nowrap"
          >
            Activar PIN
          </button>
        </div>
      {/if}

      <div class="border-t border-slate-100 pt-3 dark:border-slate-800">
        {#if confirmClear}
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-medium text-red-600 dark:text-red-400">
              ¿Borrar todas las facturas de este dispositivo?
            </span>
            <div class="flex gap-2">
              <button
                type="button"
                onclick={async () => {
                  await onClearAll();
                  cuitInput = '';
                  currentCategory = 'A';
                  activityType = 'services';
                  activityStartDate = '';
                  confirmClear = false;
                  statusBanner = { type: 'ok', text: 'Todos los datos locales fueron eliminados.' };
                }}
                class="min-h-[38px] rounded-lg bg-red-600 px-3 text-xs font-semibold text-white"
              >
                Sí, borrar todo
              </button>
              <button
                type="button"
                onclick={() => { confirmClear = false; }}
                class="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                Cancelar
              </button>
            </div>
          </div>
        {:else}
          <button
            type="button"
            onclick={() => { confirmClear = true; }}
            class="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-red-600 hover:underline dark:text-red-400"
          >
            <Trash2 class="h-3.5 w-3.5" />
            Borrar todos los datos locales
          </button>
        {/if}
      </div>
    </div>

    <!-- Legal Notice (Full-width bottom row on desktop) -->
    <div class="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 md:p-6 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
      <h2 class="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        <ShieldCheck class="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
        Marco legal y privacidad (Argentina)
      </h2>
      <div class="grid gap-4 sm:grid-cols-2">
        <p class="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          <strong>Herramienta de autocontrol personal (Ley 20.488):</strong> Esta aplicación ofrece cálculos orientativos basados en escalas públicas de ARCA y el estándar QR RG 4892. No sustituye el asesoramiento de un Contador Público matriculado ni realiza liquidaciones o presentaciones impositivas.
        </p>
        <p class="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          <strong>Privacidad por diseño (Ley 25.326):</strong> Todos tus comprobantes y montos permanecen exclusivamente en el almacenamiento local de tu navegador. No hay servidores externos, analíticas ni transmisión de datos fiscales.
        </p>
      </div>
    </div>
  </div>
</div>
