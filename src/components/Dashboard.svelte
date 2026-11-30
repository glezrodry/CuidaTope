<script lang="ts">
  import {
    AlertTriangle,
    ArrowDownRight,
    CalendarClock,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    FileUp,
    HelpCircle,
    Info,
    Play,
    QrCode,
    ShieldAlert,
    ShieldCheck,
    TrendingUp,
  } from 'lucide-svelte';
  import { simulateNextInvoice } from '../lib/arca/fiscal-engine';
  import {
    formatARS,
    formatARSCompact,
    formatDateAR,
    formatVoucherNumber,
    getTipoComprobanteInfo,
  } from '../lib/arca/format';
  import type { BookAuditIssue, FiscalProfile, FiscalSummary, InvoiceRecord } from '../lib/arca/types';

  import { untrack } from 'svelte';

  let {
    summary,
    profile,
    invoices,
    auditIssues = [],
    hasDemoData = false,
    onOpenScanner,
    onGoToInvoices,
    onGoToAlerts,
    onGoToSimulator,
    onGoToBackup,
    onUpdateProfile,
    onLoadDemoData,
    onClearDemoData,
  }: {
    summary: FiscalSummary;
    profile: FiscalProfile;
    invoices: InvoiceRecord[];
    auditIssues?: BookAuditIssue[];
    hasDemoData?: boolean;
    onOpenScanner: () => void;
    onGoToInvoices: () => void;
    onGoToAlerts: () => void;
    onGoToSimulator: () => void;
    onGoToBackup: () => void;
    onUpdateProfile: (patch: Partial<FiscalProfile>) => Promise<void>;
    onLoadDemoData: () => Promise<void>;
    onClearDemoData: () => Promise<void>;
  } = $props();

  const masked = $derived(profile.privacyMasked);

  const recentEmitted = $derived(
    invoices.filter((i) => i.role === 'emitted').slice(0, 5)
  );

  const latestInvoiceDate = $derived(
    invoices.length > 0 ? invoices[0].fecha : null
  );

  // Progressive disclosure toggles
  let showFormulaHelp = $state(false);
  let showReliefDates = $state(false);
  let showArcaRules = $state(false);
  let chartView = $state<'chart' | 'table'>('chart');

  // Local cross-check inputs (synced from profile, saved locally on submit)
  let walletCreditsInput = $state(untrack(() => profile.walletCreditsAnnualARS ?? 0));
  let walletOwnTransfersInput = $state(untrack(() => profile.walletOwnTransfersAnnualARS ?? 0));
  let personalExpensesInput = $state(untrack(() => profile.annualPersonalExpensesARS ?? 0));
  let shieldSavedFeedback = $state(false);

  $effect(() => {
    walletCreditsInput = profile.walletCreditsAnnualARS ?? 0;
    walletOwnTransfersInput = profile.walletOwnTransfersAnnualARS ?? 0;
    personalExpensesInput = profile.annualPersonalExpensesARS ?? 0;
  });

  async function saveCrossCheckShield() {
    await onUpdateProfile({
      walletCreditsAnnualARS: Math.max(0, Number(walletCreditsInput) || 0),
      walletOwnTransfersAnnualARS: Math.max(0, Number(walletOwnTransfersInput) || 0),
      annualPersonalExpensesARS: Math.max(0, Number(personalExpensesInput) || 0),
    });
    shieldSavedFeedback = true;
    setTimeout(() => {
      shieldSavedFeedback = false;
    }, 2200);
  }

  const shieldHasRisk = $derived(
    summary.expenseRatioPercent >= 85 || summary.walletUninvoicedGapARS > 50_000
  );

  // Interactive SVG bar selection (default: latest month)
  let selectedMonthKey = $state<string | null>(null);
  const activeBucket = $derived.by(() => {
    if (summary.monthlySeries.length === 0) return null;
    if (selectedMonthKey) {
      const hit = summary.monthlySeries.find((b) => b.monthKey === selectedMonthKey);
      if (hit) return hit;
    }
    return summary.monthlySeries[summary.monthlySeries.length - 1];
  });

  // Pre-flight "¿Puedo emitir esta factura hoy?" calculator
  let simAmountInput = $state('');
  let simCurrency = $state<'PES' | 'DOL'>('PES');
  let simCtzInput = $state(1180);

  const simAmountARS = $derived.by(() => {
    const raw = Number(String(simAmountInput).replace(',', '.'));
    if (Number.isNaN(raw) || raw <= 0) return 0;
    const rate = simCurrency === 'PES' ? 1 : Math.max(0.01, Number(simCtzInput) || 1);
    return Math.round(raw * rate * 100) / 100;
  });

  const nextInvoiceCheck = $derived.by(() => {
    if (simAmountARS <= 0) return null;
    return simulateNextInvoice(invoices, profile, simAmountARS, summary.referenceDate);
  });

  const chartMaxY = $derived.by(() => {
    const monthlyAvgCap = summary.currentCategorySpec.annualRevenueCap / 12;
    const peak = Math.max(
      monthlyAvgCap * 1.15,
      ...summary.monthlySeries.map((b) => b.grossARS),
      100_000
    );
    return peak;
  });

  const monthlyAvgCapLine = $derived(summary.currentCategorySpec.annualRevenueCap / 12);

  const statusMeta = $derived.by(() => {
    if (summary.statusLevel === 'danger') {
      return {
        label: 'Riesgo de salto o exclusión',
        badgeClass: 'text-red-700 dark:text-red-400',
        barClass: 'bg-red-600 dark:bg-red-500',
        surfaceClass: 'border-red-200 bg-red-50/60 dark:border-red-900/60 dark:bg-red-950/25',
      };
    }
    if (summary.statusLevel === 'warning') {
      return {
        label: 'Precaución — cerca del límite',
        badgeClass: 'text-amber-700 dark:text-amber-400',
        barClass: 'bg-amber-500',
        surfaceClass: 'border-amber-200 bg-amber-50/60 dark:border-amber-900/60 dark:bg-amber-950/25',
      };
    }
    return {
      label: 'Dentro de margen seguro',
      badgeClass: 'text-emerald-700 dark:text-emerald-400',
      barClass: 'bg-emerald-600 dark:bg-emerald-500',
      surfaceClass: 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/20',
    };
  });

  const progressWidthPct = $derived(Math.min(100, Math.max(0, summary.currentCapPercent)));
  const catKWidthPct = $derived(Math.min(100, Math.max(0, summary.catKCapPercent)));

  let loadingDemo = $state(false);
  async function triggerDemo() {
    loadingDemo = true;
    try {
      await onLoadDemoData();
    } finally {
      loadingDemo = false;
    }
  }
</script>

<div class="space-y-6">
  {#if summary.isScaleExpired}
    <div
      class="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
      role="status"
    >
      <p class="font-medium">Tabla semestral ARCA vencida ({formatDateAR(summary.activeScale.validTo)})</p>
      <p class="mt-0.5 text-xs opacity-90">
        Las escalas se actualizan en febrero y agosto. Podés proyectar el ajuste por IPC en el Simulador o cargar una escala actualizada en Perfil y Respaldo.
      </p>
    </div>
  {/if}

  {#if hasDemoData}
    <div
      class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/35 dark:text-blue-200"
      role="status"
    >
      <div class="flex items-center gap-2">
        <Info class="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
        <span>
          Estás viendo <strong>facturas de ejemplo</strong> para explorar el tablero. Cuando cargues las tuyas podés quitarlas con un clic.
        </span>
      </div>
      <button
        type="button"
        onclick={onClearDemoData}
        class="min-h-[36px] rounded-lg border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-900 transition hover:bg-blue-100 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
      >
        Quitar datos de ejemplo
      </button>
    </div>
  {/if}

  {#if invoices.length === 0}
    <!-- Calm, Proof-First Onboarding Empty State (Progressive Disclosure) -->
    <section
      class="rounded-2xl border border-slate-200 bg-white p-6 md:p-8 dark:border-slate-800 dark:bg-slate-900"
    >
      <div class="max-w-2xl space-y-3">
        <p class="text-xs font-medium text-blue-700 dark:text-blue-400">
          Autocontrol personal · Cero Clave Fiscal · 100% en tu dispositivo
        </p>
        <h1 class="text-2xl font-bold tracking-tight text-slate-900 text-balance md:text-3xl dark:text-slate-50">
          Sabé exactamente cuánto podés facturar hoy sin saltar de categoría ni quedar excluido
        </h1>
        <p class="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          A diferencia de otras apps, CuidaTope <strong>nunca te pide tu Clave Fiscal</strong> ni sube facturas a servidores externos. Escaneá el código QR de tus comprobantes (papel, foto o PDF) o importá el CSV de <em>Mis Comprobantes Emitidos</em>.
        </p>
      </div>

      <div class="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onclick={onOpenScanner}
          class="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-blue-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
        >
          <QrCode class="h-4 w-4" />
          Escanear primer QR o PDF
        </button>

        <button
          type="button"
          onclick={onGoToBackup}
          class="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700/70 whitespace-nowrap shrink-0"
        >
          <FileUp class="h-4 w-4" />
          Importar CSV de ARCA
        </button>

        <button
          type="button"
          onclick={triggerDemo}
          disabled={loadingDemo}
          class="inline-flex min-h-[48px] items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium text-blue-700 transition hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 whitespace-nowrap shrink-0"
        >
          <Play class="h-4 w-4" />
          {loadingDemo ? 'Cargando ejemplo...' : 'Probar con datos de ejemplo'}
        </button>
      </div>

      <div class="mt-8 grid gap-6 border-t border-slate-100 pt-6 sm:grid-cols-3 dark:border-slate-800">
        <div>
          <p class="text-xs font-semibold text-slate-900 dark:text-slate-100">1. Ventana real de 365 días</p>
          <p class="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            ARCA no evalúa de enero a diciembre: suma los últimos 365 días corridos en cada factura nueva y resta Notas de Crédito.
          </p>
        </div>
        <div>
          <p class="text-xs font-semibold text-slate-900 dark:text-slate-100">2. ¿Puedo facturar hoy?</p>
          <p class="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Simulá tu próxima factura antes de emitirla en Comprobantes en Línea y mirá qué día se libera margen viejo.
          </p>
        </div>
        <div>
          <p class="text-xs font-semibold text-slate-900 dark:text-slate-100">3. Privacidad verificable</p>
          <p class="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Todo corre en tu navegador (IndexedDB + WebAssembly local). Sin cuentas, sin suscripciones y apto sin internet.
          </p>
        </div>
      </div>
    </section>
  {:else}
    <!-- Focal Anchor: Semáforo Fiscal 365 Días + 4 Tactical KPIs -->
    <section class="grid gap-6 lg:grid-cols-12">
      <div
        class="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900"
      >
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div class="flex items-center gap-2">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                Acumulado móvil neto · últimos 365 días
              </p>
              <button
                type="button"
                onclick={() => { showFormulaHelp = !showFormulaHelp; }}
                aria-expanded={showFormulaHelp}
                aria-label="Explicar cómo se calcula el acumulado de 365 días"
                class="-m-1.5 inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <HelpCircle class="h-3.5 w-3.5" />
              </button>
            </div>
            <p class="mt-1 font-mono text-3xl font-semibold tracking-tight text-slate-900 tabular-nums md:text-4xl dark:text-slate-50">
              {formatARS(summary.rolling365NetARS, masked)}
            </p>
            <p class="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {summary.invoiceCount365d} factura(s) · {summary.creditNoteCount365d} nota(s) de crédito descontadas
              {#if summary.receivedCount365d > 0}
                · {summary.receivedCount365d} de proveedor excluidas
              {/if}
              {#if latestInvoiceDate}
                · Último comp.: {formatDateAR(latestInvoiceDate)}
              {/if}
            </p>
          </div>

          <div class={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${statusMeta.surfaceClass} ${statusMeta.badgeClass}`}>
            {#if summary.statusLevel === 'danger'}
              <ShieldAlert class="h-4 w-4 shrink-0" />
            {:else if summary.statusLevel === 'warning'}
              <AlertTriangle class="h-4 w-4 shrink-0" />
            {:else}
              <CheckCircle2 class="h-4 w-4 shrink-0" />
            {/if}
            <span>{statusMeta.label}</span>
          </div>
        </div>

        <p class="mt-4 text-sm text-slate-700 dark:text-slate-300">
          {summary.statusReason}
        </p>

        {#if showFormulaHelp}
          <div class="mt-4 border-t border-slate-100 pt-3.5 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-300">
            <p>
              <strong>¿Cómo funciona?</strong> Sumamos todas tus facturas emitidas entre el
              <span class="font-mono tabular-nums">{formatDateAR(summary.windowStartISO)}</span> y hoy
              (<span class="font-mono tabular-nums">{formatDateAR(summary.referenceDate)}</span>), restamos las Notas de Crédito y convertimos monedas extranjeras usando la cotización del comprobante. Las facturas de hace más de 365 días salen automáticamente de la cuenta.
            </p>
          </div>
        {/if}

        {#if summary.isAnnualizedApplicable}
          <div class="mt-4 border-t border-slate-100 pt-3.5 text-xs dark:border-slate-800">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-semibold text-slate-800 dark:text-slate-100">
                Anualización por inicio reciente ({summary.elapsedDaysSinceStart} días de actividad)
              </span>
              <span class="font-mono font-semibold text-blue-700 tabular-nums dark:text-blue-400">
                {formatARS(summary.annualizedRevenueARS, masked)} / año
              </span>
            </div>
            <p class="mt-1 text-slate-600 dark:text-slate-400">
              Como tenés menos de 12 meses desde tu inicio de actividad, ARCA proyecta tu ritmo diario a 365 días para ubicar tu categoría.
            </p>
          </div>
        {/if}

        <!-- Progress vs Current Category & Cat K -->
        <div class="mt-6 space-y-4">
          <div>
            <div class="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
              <span class="font-medium text-slate-700 dark:text-slate-300">
                Categoría actual <strong class="font-semibold">{profile.currentCategory}</strong> (tope {formatARSCompact(summary.currentCategorySpec.annualRevenueCap)})
              </span>
              <span class="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                {summary.currentCapPercent.toFixed(1)}%
              </span>
            </div>
            <div class="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                class={`h-full rounded-full transition-all duration-300 ${statusMeta.barClass}`}
                style={`width: ${progressWidthPct}%`}
              ></div>
            </div>
            <div class="mt-1.5 flex flex-wrap justify-between gap-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              <span>
                {#if summary.remainingToCurrentCapARS >= 0}
                  Margen disponible: <strong class="font-mono text-slate-700 dark:text-slate-200">{formatARS(summary.remainingToCurrentCapARS, masked)}</strong>
                {:else}
                  Excedido por: <strong class="font-mono text-red-600 dark:text-red-400">{formatARS(Math.abs(summary.remainingToCurrentCapARS), masked)}</strong>
                {/if}
              </span>
              <span>Cat. sugerida: <strong class="text-slate-800 dark:text-slate-200">{summary.suggestedCategory}</strong></span>
            </div>
          </div>

          <div>
            <div class="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
              <span class="font-medium text-slate-600 dark:text-slate-400">
                Tope máximo exclusión Categoría K ({formatARSCompact(summary.catKSpec.annualRevenueCap)})
              </span>
              <span class="font-mono font-medium text-slate-700 tabular-nums dark:text-slate-300">
                {summary.catKCapPercent.toFixed(1)}%
              </span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                class="h-full rounded-full bg-slate-500 transition-all duration-300 dark:bg-slate-400"
                style={`width: ${catKWidthPct}%`}
              ></div>
            </div>
          </div>
        </div>

        <div class="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <button
            type="button"
            onclick={onOpenScanner}
            class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <QrCode class="h-4 w-4" />
            Escanear factura
          </button>
          <button
            type="button"
            onclick={onGoToSimulator}
            class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            Simular recategorización
          </button>
        </div>
      </div>

      <!-- Right Column: 4 Actionable Tactical Metrics -->
      <div class="grid gap-4 sm:grid-cols-2 lg:col-span-5">
        <div class="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Disponible hoy (Cat. {profile.currentCategory})</span>
            <ShieldCheck class="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <p class="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
            {formatARSCompact(summary.maxSafeInvoiceCurrentCatARS, masked)}
          </p>
          <p class="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            Cupo seguro ~90d: <strong class="font-mono text-slate-700 dark:text-slate-200">{formatARSCompact(summary.safeMonthlyBudgetCurrentCatARS, masked)}/mes</strong> · Tope K: {formatARSCompact(summary.maxSafeInvoiceCatKARS, masked)}.
          </p>
        </div>

        <div class="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Alivio de ventana (30 días)</span>
            <ArrowDownRight class="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p class="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
            {formatARSCompact(summary.reliefNext30DaysARS, masked)}
          </p>
          <p class="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            En 60d salen {formatARSCompact(summary.reliefNext60DaysARS, masked)} · en 90d {formatARSCompact(summary.reliefNext90DaysARS, masked)}.
          </p>
          {#if summary.nextReliefEvents.length > 0}
            <button
              type="button"
              onclick={() => { showReliefDates = !showReliefDates; }}
              class="mt-1.5 inline-flex min-h-[36px] items-center gap-1 py-1 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
            >
              {showReliefDates ? 'Ocultar fechas' : 'Ver fechas de alivio'}
              {#if showReliefDates}
                <ChevronUp class="h-3.5 w-3.5" />
              {:else}
                <ChevronDown class="h-3.5 w-3.5" />
              {/if}
            </button>
          {/if}
        </div>

        <div class="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Ritmo proyectado (60 días)</span>
            <TrendingUp class="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <p class="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
            {formatARSCompact(summary.projected60dNetARS, masked)}
          </p>
          <p class="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {#if summary.daysToCurrentCap !== null}
              Cruce Cat. {profile.currentCategory} estimado en ~{summary.daysToCurrentCap} días.
            {:else}
              Basado en tu promedio diario de los últimos 90 días.
            {/if}
          </p>
        </div>

        <div class="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Próxima recategorización</span>
            <CalendarClock class="h-4 w-4 text-slate-500 dark:text-slate-400" />
          </div>
          <p class="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
            {formatDateAR(summary.activeScale.nextRecategorizationDeadline)}
          </p>
          <p class="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {#if summary.daysToRecategorization >= 0}
              Faltan {summary.daysToRecategorization} días · Período {summary.recatPeriodLabel}: <strong class="font-mono text-slate-700 dark:text-slate-200">{formatARSCompact(summary.recatPeriodNetARS, masked)}</strong> (Cat. {summary.recatSuggestedCategory}).
            {:else}
              Vencida · Tope unitario {formatARSCompact(summary.activeScale.unitPriceCapARS)}.
            {/if}
          </p>
        </div>
      </div>
    </section>

    {#if auditIssues.length > 0}
      <!-- Silent Book Integrity Audit (only visible when real anomalies are detected) -->
      <section class="rounded-2xl border border-amber-200 bg-amber-50/50 p-5 dark:border-amber-900/60 dark:bg-amber-950/20">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <AlertTriangle class="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Revisión automática de comprobantes ({auditIssues.length})
            </h2>
          </div>
          <button
            type="button"
            onclick={onGoToAlerts}
            class="min-h-[36px] text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
          >
            Revisar en libro
          </button>
        </div>
        <div class="mt-3 divide-y divide-amber-200/70 dark:divide-amber-900/50">
          {#each auditIssues.slice(0, 4) as issue (issue.id)}
            <div class="py-2 text-xs">
              <span class="font-semibold text-slate-900 dark:text-slate-100">{issue.title}:</span>
              <span class="ml-1 text-slate-700 dark:text-slate-300">{issue.detail}</span>
            </div>
          {/each}
        </div>
      </section>
    {/if}

    <!-- Expandable Relief Dates Schedule -->
    {#if showReliefDates && summary.nextReliefEvents.length > 0}
      <section class="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Calendario de liberación de margen (próximos 90 días)
            </h2>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              Fechas exactas en las que tus comprobantes de hace 1 año dejan de sumar en tu ventana móvil de 365 días.
            </p>
          </div>
        </div>
        <div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {#each summary.nextReliefEvents as ev}
            <div class="flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs tabular-nums dark:border-slate-800">
              <div>
                <p class="font-mono font-semibold text-slate-900 dark:text-slate-100">{formatDateAR(ev.dropDate)}</p>
                <p class="text-slate-500 dark:text-slate-400">{ev.count} comprobante(s)</p>
              </div>
              <span class="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                +{formatARS(ev.amountARS, masked)} libre
              </span>
            </div>
          {/each}
        </div>
      </section>
    {/if}

    <!-- Pre-Flight Check: "¿Puedo emitir esta factura hoy?" -->
    <section class="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 dark:border-slate-800 dark:bg-slate-900">
      <div class="grid gap-5 lg:grid-cols-12 lg:items-center">
        <div class="space-y-1 lg:col-span-5">
          <h2 class="text-base font-semibold text-slate-900 dark:text-slate-50">
            ¿Puedo emitir esta factura hoy?
          </h2>
          <p class="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Probá el importe antes de entrar a Comprobantes en Línea para saber si seguís dentro de tu Categoría {profile.currentCategory} o si conviene esperar.
          </p>
        </div>

        <div class="flex flex-wrap items-end gap-3 lg:col-span-7">
          <div class="min-w-[160px] flex-1">
            <label for="preflight-amt" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Importe a facturar
            </label>
            <input
              id="preflight-amt"
              type="number"
              min="0"
              step="1000"
              placeholder="Ej: 850000"
              bind:value={simAmountInput}
              class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div class="w-28">
            <label for="preflight-cur" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Moneda
            </label>
            <select
              id="preflight-cur"
              bind:value={simCurrency}
              class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="PES">ARS</option>
              <option value="DOL">USD</option>
            </select>
          </div>

          {#if simCurrency === 'DOL'}
            <div class="w-32">
              <label for="preflight-ctz" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Tipo cambio
              </label>
              <input
                id="preflight-ctz"
                type="number"
                min="1"
                step="1"
                bind:value={simCtzInput}
                class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
          {/if}
        </div>
      </div>

      {#if nextInvoiceCheck}
        <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
          <div class="flex items-start gap-2.5">
            {#if nextInvoiceCheck.exceedsCatK}
              <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <div class="space-y-0.5">
                <p class="font-semibold text-red-700 dark:text-red-400">
                  Alerta crítica: esta factura de {formatARS(nextInvoiceCheck.amountARS, masked)} te saca de Categoría K (exclusión).
                </p>
                <p class="text-slate-600 tabular-nums dark:text-slate-300">
                  Tu acumulado pasaría a {formatARS(nextInvoiceCheck.projectedSummary.effectiveRevenueForCategoryARS, masked)}.
                </p>
              </div>
            {:else if nextInvoiceCheck.exceedsCurrentCategory}
              <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div class="space-y-0.5">
                <p class="font-semibold text-amber-800 dark:text-amber-300">
                  Supera tu Categoría {profile.currentCategory}: pasarías a Categoría {nextInvoiceCheck.resultingCategory} ({nextInvoiceCheck.projectedSummary.currentCapPercent.toFixed(1)}% de tu tope actual).
                </p>
                <p class="text-slate-600 tabular-nums dark:text-slate-300">
                  {#if nextInvoiceCheck.earliestReliefDateForFit}
                    Si podés esperar al <strong class="font-mono text-slate-900 dark:text-slate-100">{formatDateAR(nextInvoiceCheck.earliestReliefDateForFit)}</strong>, salen comprobantes viejos y vuelve a entrar en Categoría {profile.currentCategory}.
                  {:else}
                    Tu acumulado quedaría en {formatARS(nextInvoiceCheck.projectedSummary.effectiveRevenueForCategoryARS, masked)}.
                  {/if}
                </p>
              </div>
            {:else}
              <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div class="space-y-0.5">
                <p class="font-semibold text-emerald-700 dark:text-emerald-400">
                  Podés emitirla sin cambiar de categoría (quedarías al {nextInvoiceCheck.projectedSummary.currentCapPercent.toFixed(1)}% de Cat. {profile.currentCategory}).
                </p>
                <p class="text-slate-600 tabular-nums dark:text-slate-300">
                  Nuevo acumulado: {formatARS(nextInvoiceCheck.projectedSummary.effectiveRevenueForCategoryARS, masked)} · Margen restante: {formatARS(nextInvoiceCheck.projectedSummary.remainingToCurrentCapARS, masked)}.
                </p>
              </div>
            {/if}
          </div>

          {#if (profile.activityType === 'goods' || profile.activityType === 'mixed') && nextInvoiceCheck.amountARS > summary.activeScale.unitPriceCapARS}
            <span class="text-xs font-medium text-amber-700 dark:text-amber-400">
              Recordá: ningún bien unitario puede superar {formatARS(summary.activeScale.unitPriceCapARS)}
            </span>
          {/if}
        </div>
      {/if}
    </section>

    <!-- Bottom Row: Interactive 12-Month SVG Bar Chart + Recent Activity -->
    <section class="grid gap-6 lg:grid-cols-12">
      <div
        class="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900"
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 class="text-base font-semibold text-slate-900 dark:text-slate-50">
              Evolución mensual (últimos 12 meses)
            </h2>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              Línea punteada: promedio mensual Cat. {profile.currentCategory} ({formatARSCompact(monthlyAvgCapLine)}) · Tocá un mes para ver el detalle
            </p>
          </div>
          <div class="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onclick={() => { chartView = 'chart'; }}
              class={`min-h-[34px] rounded-md px-2.5 font-medium transition whitespace-nowrap ${
                chartView === 'chart'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Gráfico
            </button>
            <button
              type="button"
              onclick={() => { chartView = 'table'; }}
              class={`min-h-[34px] rounded-md px-2.5 font-medium transition whitespace-nowrap ${
                chartView === 'table'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Tabla
            </button>
          </div>
        </div>

        {#if chartView === 'chart'}
          <div class="mt-5">
            <svg
              viewBox="0 0 640 210"
              class="h-52 w-full overflow-visible"
              role="group"
              aria-label="Gráfico interactivo de barras de facturación mensual de los últimos 12 meses"
            >
              {#if chartMaxY > 0}
                {@const lineY = 172 - (monthlyAvgCapLine / chartMaxY) * 148}
                <line
                  x1="0"
                  y1={lineY}
                  x2="640"
                  y2={lineY}
                  stroke="currentColor"
                  class="text-amber-500/75"
                  stroke-width="1.5"
                  stroke-dasharray="5 4"
                />
              {/if}

              <line
                x1="0"
                y1="172"
                x2="640"
                y2="172"
                stroke="currentColor"
                class="text-slate-200 dark:text-slate-800"
                stroke-width="1"
              />

              {#each summary.monthlySeries as bucket, i}
                {@const slotW = 640 / 12}
                {@const barW = 28}
                {@const x = i * slotW + (slotW - barW) / 2}
                {@const clampedNet = Math.max(0, bucket.netARS)}
                {@const barH = Math.max(clampedNet > 0 ? 4 : 0, (clampedNet / chartMaxY) * 148)}
                {@const y = 172 - barH}
                {@const isAboveAvg = clampedNet > monthlyAvgCapLine}
                {@const isSelected = activeBucket?.monthKey === bucket.monthKey}
                <g
                  class="cursor-pointer"
                  role="button"
                  tabindex="0"
                  aria-label={`${bucket.label} 20${bucket.yearShort}: ${formatARS(bucket.netARS, masked)} (${isAboveAvg ? 'sobre promedio mensual' : 'dentro del promedio'})`}
                  onclick={() => { selectedMonthKey = bucket.monthKey; }}
                  onkeydown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      selectedMonthKey = bucket.monthKey;
                    }
                  }}
                >
                  <rect
                    x={i * slotW}
                    y="0"
                    width={slotW}
                    height="205"
                    fill="transparent"
                  />
                  <rect
                    {x}
                    {y}
                    width={barW}
                    height={barH}
                    rx="5"
                    class={`${
                      isAboveAvg
                        ? 'fill-amber-500 dark:fill-amber-400'
                        : 'fill-blue-700 dark:fill-blue-500'
                    } ${isSelected ? 'opacity-100' : 'opacity-80 hover:opacity-100'}`}
                  />
                  {#if bucket.creditNotesARS > 0}
                    {@const ncH = Math.min(18, Math.max(3, (bucket.creditNotesARS / chartMaxY) * 148))}
                    <rect
                      {x}
                      y={174}
                      width={barW}
                      height={ncH}
                      rx="3"
                      class="fill-red-500/75 dark:fill-red-400/75"
                    />
                  {/if}
                  <text
                    x={x + barW / 2}
                    y="198"
                    text-anchor="middle"
                    class={`text-[11px] ${
                      isSelected
                        ? 'fill-slate-900 font-semibold dark:fill-slate-100'
                        : 'fill-slate-500 dark:fill-slate-400'
                    }`}
                  >
                    {bucket.label}
                  </text>
                </g>
              {/each}
            </svg>
          </div>

          {#if activeBucket}
            <div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs tabular-nums dark:border-slate-800">
              <span class="font-semibold text-slate-800 dark:text-slate-100">
                {activeBucket.label} 20{activeBucket.yearShort} · {activeBucket.netARS > monthlyAvgCapLine ? 'Sobre promedio' : 'Dentro del promedio'}
              </span>
              <div class="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
                <span>Neto: <strong class="font-mono text-slate-900 dark:text-slate-100">{formatARS(activeBucket.netARS, masked)}</strong></span>
                {#if activeBucket.creditNotesARS > 0}
                  <span>· NC: <strong class="font-mono text-red-600 dark:text-red-400">-{formatARS(activeBucket.creditNotesARS, masked)}</strong></span>
                {/if}
              </div>
            </div>
          {/if}
        {:else}
          <div class="mt-4 overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="border-b border-slate-100 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <tr>
                  <th class="py-2 pr-3 font-semibold">Mes</th>
                  <th class="py-2 px-3 text-right font-semibold">Facturado</th>
                  <th class="py-2 px-3 text-right font-semibold">NC</th>
                  <th class="py-2 px-3 text-right font-semibold">Neto</th>
                  <th class="py-2 pl-3 text-right font-semibold">Estado</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {#each summary.monthlySeries as bucket}
                  {@const overAvg = bucket.netARS > monthlyAvgCapLine}
                  <tr>
                    <td class="py-2 pr-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {bucket.label} 20{bucket.yearShort}
                    </td>
                    <td class="py-2 px-3 text-right font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatARS(bucket.grossARS, masked)}
                    </td>
                    <td class="py-2 px-3 text-right font-mono text-red-600 dark:text-red-400 whitespace-nowrap">
                      {bucket.creditNotesARS > 0 ? `-${formatARS(bucket.creditNotesARS, masked)}` : '—'}
                    </td>
                    <td class="py-2 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatARS(bucket.netARS, masked)}
                    </td>
                    <td class={`py-2 pl-3 text-right font-medium whitespace-nowrap ${overAvg ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      {overAvg ? 'Sobre promedio' : 'En promedio'}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </div>

      <!-- Recent Emitted Invoices -->
      <div
        class="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
      >
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-semibold text-slate-900 dark:text-slate-50">
            Últimos comprobantes
          </h2>
          <button
            type="button"
            onclick={onGoToInvoices}
            class="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
          >
            Ver todos ({invoices.length})
          </button>
        </div>

        {#if recentEmitted.length === 0}
          <p class="mt-6 text-sm text-slate-500 dark:text-slate-400">
            Todavía no hay comprobantes emitidos registrados.
          </p>
        {:else}
          <div class="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {#each recentEmitted as inv (inv.dedupKey)}
              {@const info = getTipoComprobanteInfo(inv.tipoCmp)}
              <div class="flex items-center justify-between gap-3 py-3">
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                    {info.short} {formatVoucherNumber(inv.ptoVta, inv.nroCmp)}
                  </p>
                  <p class="mt-0.5 truncate text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    {formatDateAR(inv.fecha)}
                    {#if inv.moneda !== 'PES' && inv.moneda !== 'ARS'}
                      · {inv.moneda} (ctz {inv.ctz})
                    {/if}
                    {#if inv.exceedsUnitPriceWarning}
                      · <span class="text-red-600 dark:text-red-400">Alerta unitario</span>
                    {/if}
                  </p>
                </div>
                <p
                  class={`shrink-0 font-mono text-sm font-semibold tabular-nums ${
                    inv.sign === -1
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {formatARS(inv.importeARS, masked)}
                </p>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </section>

    <!-- Interactive Anti-Auto-Recategorization Shield: Wallets + 40%/80% Expenses -->
    <section class="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <button
        type="button"
        onclick={() => { showArcaRules = !showArcaRules; }}
        aria-expanded={showArcaRules}
        class="flex min-h-[56px] w-full items-center justify-between gap-4 px-5 py-3.5 text-left"
      >
        <div class="min-w-0">
          <span class="block text-sm font-semibold text-slate-900 dark:text-slate-100">
            Escudo anti-recategorización de oficio (billeteras y gastos {profile.activityType === 'goods' ? '80%' : '40%'})
          </span>
          <span class="block text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {#if (profile.walletCreditsAnnualARS ?? 0) > 0 || summary.trackedExpensesAnnualARS > 0}
              Gastos registrados: {summary.expenseRatioPercent.toFixed(1)}% del tope ({formatARSCompact(summary.trackedExpensesAnnualARS, masked)} / {formatARSCompact(summary.expenseExclusionRatioCapARS, masked)})
              {#if (profile.walletCreditsAnnualARS ?? 0) > 0}
                · Brecha billeteras: <strong class={shieldHasRisk ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}>{summary.walletUninvoicedGapARS >= 0 ? '+' : ''}{formatARSCompact(summary.walletUninvoicedGapARS, masked)}</strong>
              {/if}
            {:else}
              Conciliá acreditaciones de Mercado Pago/Ualá/bancos y compras con tarjeta antes de que ARCA cruce tus datos.
            {/if}
          </span>
        </div>
        {#if showArcaRules}
          <ChevronUp class="h-4 w-4 shrink-0 text-slate-400" />
        {:else}
          <ChevronDown class="h-4 w-4 shrink-0 text-slate-400" />
        {/if}
      </button>

      {#if showArcaRules}
        <div class="space-y-6 border-t border-slate-100 px-5 py-5 dark:border-slate-800">
          <div class="grid gap-6 lg:grid-cols-2">
            <!-- Wallet & Bank Cross-Check -->
            <div class="space-y-3">
              <div>
                <h3 class="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  1. Conciliación de billeteras virtuales y bancos (últimos 12 meses)
                </h3>
                <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  ARCA suma lo acreditado en Mercado Pago, Ualá, Naranja X y bancos. Descontá tus transferencias entre cuentas propias o préstamos ("trampa Título I").
                </p>
              </div>
              <div class="grid gap-3 sm:grid-cols-2">
                <div>
                  <label for="shield-wallet-in" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Total acreditado en billeteras/bancos
                  </label>
                  <input
                    id="shield-wallet-in"
                    type="number"
                    min="0"
                    step="10000"
                    bind:value={walletCreditsInput}
                    class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label for="shield-wallet-own" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Cuentas propias / préstamos / reintegros
                  </label>
                  <input
                    id="shield-wallet-own"
                    type="number"
                    min="0"
                    step="10000"
                    bind:value={walletOwnTransfersInput}
                    class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>
              {#if (profile.walletCreditsAnnualARS ?? 0) > 0}
                <p class={`text-xs tabular-nums ${summary.walletUninvoicedGapARS > 50_000 ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                  {#if summary.walletUninvoicedGapARS > 50_000}
                    Atención: tenés {formatARS(summary.walletUninvoicedGapARS, masked)} acreditados por encima de lo facturado en 365d. Verificá si faltó facturar cobros comerciales o guardá comprobantes de origen.
                  {:else}
                    Conciliado: tus acreditaciones comerciales netas ({formatARS(summary.netCommercialWalletCreditsARS, masked)}) están cubiertas por tu facturación.
                  {/if}
                </p>
              {/if}
            </div>

            <!-- 40% / 80% Purchases & Expenses Meter -->
            <div class="space-y-3">
              <div>
                <h3 class="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  2. Control de compras y gastos personales ({profile.activityType === 'goods' ? 'tope 80%' : 'tope 40%'})
                </h3>
                <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Tope legal Cat. {profile.currentCategory}: <strong class="font-mono text-slate-800 dark:text-slate-200">{formatARS(summary.expenseExclusionRatioCapARS, masked)}</strong>/año. Sumamos automáticamente tus facturas recibidas ({formatARS(summary.receivedExpenses365ARS, masked)}).
                </p>
              </div>
              <div>
                <label for="shield-expenses" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Gastos anuales con tarjetas / comprobantes a tu DNI (adicionales)
                </label>
                <input
                  id="shield-expenses"
                  type="number"
                  min="0"
                  step="10000"
                  bind:value={personalExpensesInput}
                  class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <div class="mb-1 flex justify-between text-xs tabular-nums">
                  <span class="text-slate-600 dark:text-slate-300">
                    Total controlado: <strong class="font-mono">{formatARS(summary.trackedExpensesAnnualARS, masked)}</strong>
                  </span>
                  <span class={`font-mono font-semibold ${summary.expenseRatioPercent >= 85 ? 'text-red-600 dark:text-red-400' : 'text-slate-800 dark:text-slate-200'}`}>
                    {summary.expenseRatioPercent.toFixed(1)}% del límite
                  </span>
                </div>
                <div class="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    class={`h-full rounded-full transition-all duration-300 ${summary.expenseRatioPercent >= 95 ? 'bg-red-600' : summary.expenseRatioPercent >= 75 ? 'bg-amber-500' : 'bg-emerald-600'}`}
                    style={`width: ${Math.min(100, summary.expenseRatioPercent)}%`}
                  ></div>
                </div>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div class="flex items-center gap-3">
              <button
                type="button"
                onclick={saveCrossCheckShield}
                class="min-h-[42px] rounded-xl bg-blue-800 px-4 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
              >
                Guardar control local
              </button>
              {#if shieldSavedFeedback}
                <span class="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  Datos guardados solo en este dispositivo
                </span>
              {/if}
            </div>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              Recordá: el tope suma por <strong>fecha de emisión</strong> (criterio devengado), aunque la factura aún no esté cobrada.
            </p>
          </div>
        </div>
      {/if}
    </section>
  {/if}
</div>
