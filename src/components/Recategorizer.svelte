<script lang="ts">
  import { untrack } from 'svelte';
  import {
    buildScaledMonotributoTable,
    evaluateFourParameters,
    getMonthlyFee,
  } from '../lib/arca/fiscal-engine';
  import { formatARS, formatARSCompact, formatDateAR } from '../lib/arca/format';
  import type { FiscalProfile, FiscalSummary } from '../lib/arca/types';

  let {
    profile,
    summary,
    onUpdatePhysicalParams,
  }: {
    profile: FiscalProfile;
    summary: FiscalSummary;
    onUpdatePhysicalParams: (patch: Partial<FiscalProfile>) => Promise<void>;
  } = $props();

  type RevenueSourceMode = 'rolling365' | 'semestral' | 'custom';
  let revenueMode = $state<RevenueSourceMode>('rolling365');
  let customRevenue = $state(0);
  let ipcAdjustmentPct = $state(0);

  const simulatedRevenue = $derived.by(() => {
    if (revenueMode === 'semestral') return summary.recatPeriodNetARS;
    if (revenueMode === 'custom') return customRevenue;
    return summary.effectiveRevenueForCategoryARS;
  });

  const activeScale = $derived(
    buildScaledMonotributoTable(ipcAdjustmentPct, summary.activeScale)
  );

  let surfaceM2 = $state(untrack(() => profile.surfaceM2));
  let annualKwh = $state(untrack(() => profile.annualKwh));
  let annualRentARS = $state(untrack(() => profile.annualRentARS));
  let worksFromHomeNoLocal = $state(untrack(() => profile.worksFromHomeNoLocal));
  let activityType = $state(untrack(() => profile.activityType));
  let iibbRatePct = $state(untrack(() => profile.iibbRatePct ?? 0));

  const simResult = $derived(
    evaluateFourParameters(
      {
        revenueARS: simulatedRevenue,
        surfaceM2,
        annualKwh,
        annualRentARS,
        worksFromHomeNoLocal,
      },
      activeScale
    )
  );

  const currentCatSpec = $derived(
    activeScale.categories.find((c) => c.code === profile.currentCategory) ??
      activeScale.categories[0]
  );

  const suggestedCatSpec = $derived(
    simResult.suggestedCategory === 'EXCLUSION'
      ? null
      : activeScale.categories.find((c) => c.code === simResult.suggestedCategory) ?? null
  );

  const currentFee = $derived(getMonthlyFee(currentCatSpec, activityType));
  const suggestedFee = $derived(
    suggestedCatSpec ? getMonthlyFee(suggestedCatSpec, activityType) : null
  );

  const monthlyEstimatedIibbARS = $derived(
    Math.round(((simulatedRevenue / 12) * Math.max(0, Number(iibbRatePct) || 0)) / 100 * 100) / 100
  );

  const driverLabel = $derived.by(() => {
    switch (simResult.drivingParameter) {
      case 'revenue':
        return 'Ingresos brutos acumulados (12 meses)';
      case 'surface':
        return 'Superficie afectada (m²)';
      case 'energy':
        return 'Energía eléctrica anual (kWh)';
      case 'rent':
        return 'Alquileres devengados anuales';
    }
  });

  let savedFeedback = $state(false);

  async function saveParamsToProfile() {
    await onUpdatePhysicalParams({
      surfaceM2,
      annualKwh,
      annualRentARS,
      worksFromHomeNoLocal,
      activityType,
      iibbRatePct: Math.max(0, Math.min(20, Number(iibbRatePct) || 0)),
    });
    savedFeedback = true;
    setTimeout(() => {
      savedFeedback = false;
    }, 2200);
  }
</script>

<div class="space-y-6">
  <div>
    <h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
      Simulador de recategorización (4 parámetros)
    </h1>
    <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
      Compará tu control diario (365 días móviles) contra el período cerrado de la próxima recategorización ({summary.recatPeriodLabel}) y proyectá ajustes por IPC o Ingresos Brutos.
    </p>
  </div>

  <!-- Result Banner & Parameters Form -->
  <section class="grid gap-6 lg:grid-cols-12">
    <div class="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
      <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
        Categoría resultante {ipcAdjustmentPct > 0 ? `(con +${ipcAdjustmentPct}% IPC)` : `(escala ${activeScale.version})`}
      </p>
      <div class="mt-2 flex items-baseline gap-3">
        <span
          class={`font-display text-4xl font-bold ${
            simResult.suggestedCategory === 'EXCLUSION'
              ? 'text-red-600 dark:text-red-400'
              : simResult.suggestedCategory !== profile.currentCategory
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400'
          }`}
        >
          {simResult.suggestedCategory === 'EXCLUSION'
            ? 'Exclusión'
            : `Categoría ${simResult.suggestedCategory}`}
        </span>
      </div>
      <p class="mt-2 text-xs text-slate-600 dark:text-slate-300">
        Parámetro determinante: <strong>{driverLabel}</strong>
      </p>

      <div class="mt-5 space-y-2 border-t border-slate-100 pt-4 text-xs tabular-nums dark:border-slate-800">
        <div class="flex justify-between">
          <span class="text-slate-500 dark:text-slate-400">Cuota ARCA actual (Cat. {profile.currentCategory}):</span>
          <span class="font-mono font-semibold text-slate-900 dark:text-slate-100">{formatARS(currentFee)}/mes</span>
        </div>
        {#if suggestedFee !== null && suggestedCatSpec}
          <div class="flex justify-between">
            <span class="text-slate-500 dark:text-slate-400">Cuota ARCA simulada (Cat. {suggestedCatSpec.code}):</span>
            <span class="font-mono font-semibold text-slate-900 dark:text-slate-100">{formatARS(suggestedFee)}/mes</span>
          </div>
          <div class="flex justify-between">
            <span class="text-slate-500 dark:text-slate-400">Diferencia mensual cuota:</span>
            <span
              class={`font-mono font-semibold ${
                suggestedFee - currentFee > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {suggestedFee - currentFee >= 0 ? '+' : ''}{formatARS(suggestedFee - currentFee)}
            </span>
          </div>
          {#if monthlyEstimatedIibbARS > 0}
            <div class="flex justify-between border-t border-slate-100 pt-2 dark:border-slate-800">
              <span class="text-slate-500 dark:text-slate-400">IIBB provincial estimado ({iibbRatePct}%):</span>
              <span class="font-mono font-medium text-slate-800 dark:text-slate-200">{formatARS(monthlyEstimatedIibbARS)}/mes</span>
            </div>
            <div class="flex justify-between">
              <span class="font-semibold text-slate-700 dark:text-slate-200">Carga mensual total estimada:</span>
              <span class="font-mono font-semibold text-slate-900 dark:text-slate-50">
                {formatARS(suggestedFee + monthlyEstimatedIibbARS)}/mes
              </span>
            </div>
          {/if}
        {:else}
          <p class="text-red-600 dark:text-red-400">
            Superás los topes máximos de Categoría K. Corresponde evaluar pase a Responsable Inscripto con un contador matriculado.
          </p>
        {/if}
      </div>

      <!-- IPC Future Scale Adjustment Simulator -->
      <div class="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
        <div class="flex items-center justify-between gap-2 text-xs">
          <label for="ipc-slider" class="font-medium text-slate-700 dark:text-slate-300">
            Proyectar ajuste semestral IPC
          </label>
          <span class="font-mono font-semibold text-blue-700 tabular-nums dark:text-blue-400">
            +{ipcAdjustmentPct}%
          </span>
        </div>
        <input
          id="ipc-slider"
          type="range"
          min="0"
          max="40"
          step="1"
          bind:value={ipcAdjustmentPct}
          class="mt-2 w-full accent-blue-700"
        />
        <div class="mt-1 flex justify-between text-[11px] text-slate-400 dark:text-slate-500">
          <span>0% (hoy)</span>
          <span>Simula suba de topes en Feb/Ago</span>
          <span>+40%</span>
        </div>
      </div>
    </div>

    <!-- Interactive Parameters Form -->
    <div class="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 md:p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
      <div class="space-y-2">
        <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">Base de ingresos a evaluar</h2>
        <div class="grid gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs sm:grid-cols-3 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onclick={() => {
              revenueMode = 'rolling365';
            }}
            class={`min-h-[38px] rounded-lg px-2.5 py-1.5 font-medium transition whitespace-nowrap ${
              revenueMode === 'rolling365'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Hoy 365d ({formatARSCompact(summary.effectiveRevenueForCategoryARS, profile.privacyMasked)})
          </button>
          <button
            type="button"
            onclick={() => {
              revenueMode = 'semestral';
            }}
            class={`min-h-[38px] rounded-lg px-2.5 py-1.5 font-medium transition whitespace-nowrap ${
              revenueMode === 'semestral'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {summary.recatPeriodLabel.split(' ')[0]} {summary.recatPeriodLabel.split(' ')[1]} ({formatARSCompact(summary.recatPeriodNetARS, profile.privacyMasked)})
          </button>
          <button
            type="button"
            onclick={() => {
              customRevenue = Math.round(summary.effectiveRevenueForCategoryARS);
              revenueMode = 'custom';
            }}
            class={`min-h-[38px] rounded-lg px-2.5 py-1.5 font-medium transition whitespace-nowrap ${
              revenueMode === 'custom'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Monto hipotético
          </button>
        </div>
        {#if revenueMode === 'semestral'}
          <p class="text-[11px] text-slate-500 dark:text-slate-400">
            Evalúa las facturas emitidas entre el {formatDateAR(summary.recatPeriodStartISO)} y el {formatDateAR(summary.recatPeriodEndISO)} (corte cerrado para la recategorización {summary.recatPeriodLabel}).
          </p>
        {/if}
      </div>

      <div class="grid gap-4 sm:grid-cols-2">
        {#if revenueMode === 'custom'}
          <div class="sm:col-span-2">
            <label for="sim-rev" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Facturación anual simulada (ARS)
            </label>
            <input
              id="sim-rev"
              type="number"
              min="0"
              step="10000"
              bind:value={customRevenue}
              class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        {/if}

        <div>
          <label for="sim-act" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Tipo de actividad principal
          </label>
          <select
            id="sim-act"
            bind:value={activityType}
            class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="services">Locación / Prestación de servicios</option>
            <option value="goods">Venta de cosas muebles (bienes)</option>
            <option value="mixed">Mixta (aplica cuota servicios)</option>
          </select>
        </div>

        <div>
          <label for="sim-kwh" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Energía eléctrica anual (kWh)
          </label>
          <input
            id="sim-kwh"
            type="number"
            min="0"
            bind:value={annualKwh}
            class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <p class="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
            Suma de los últimos 12 meses de luz del local u oficina.
          </p>
        </div>

        <div class="sm:col-span-2">
          <label class="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
            <input type="checkbox" bind:checked={worksFromHomeNoLocal} class="h-4 w-4 rounded" />
            <span>Trabajo desde mi hogar / a domicilio sin local ni atención al público (no computa m² ni alquiler)</span>
          </label>
        </div>

        {#if !worksFromHomeNoLocal}
          <div>
            <label for="sim-m2" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Superficie afectada (m²)
            </label>
            <input
              id="sim-m2"
              type="number"
              min="0"
              bind:value={surfaceM2}
              class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div>
            <label for="sim-rent" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Alquileres devengados anuales (ARS)
            </label>
            <input
              id="sim-rent"
              type="number"
              min="0"
              step="10000"
              bind:value={annualRentARS}
              class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        {/if}

        <div class="sm:col-span-2">
          <label for="sim-iibb" class="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Alícuota estimada de Ingresos Brutos provincial (%) — opcional
          </label>
          <input
            id="sim-iibb"
            type="number"
            min="0"
            max="20"
            step="0.1"
            bind:value={iibbRatePct}
            class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs sm:max-w-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <p class="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
            Dejalo en 0% si estás exento (ej. profesional universitario en CABA) o ingresá tu % provincial (ej. 3.0) para estimar tu carga mensual real.
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          onclick={saveParamsToProfile}
          class="min-h-[44px] rounded-xl bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
        >
          Guardar parámetros en mi perfil
        </button>
        {#if savedFeedback}
          <span class="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Parámetros actualizados
          </span>
        {/if}
      </div>
    </div>
  </section>

  <!-- Official Scale Table -->
  <section class="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
    <div class="border-b border-slate-100 px-5 py-4 dark:border-slate-800">
      <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-50">
        {ipcAdjustmentPct > 0
          ? `Tabla proyectada con +${ipcAdjustmentPct}% IPC (simulación sobre escala ${activeScale.version})`
          : `Escala oficial ARCA (${formatDateAR(activeScale.validFrom)} al ${formatDateAR(activeScale.validTo)})`}
      </h2>
      <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
        Precio unitario máximo para venta de cosas muebles: <strong class="font-mono">{formatARS(activeScale.unitPriceCapARS)}</strong>
      </p>
    </div>

    <div class="overflow-x-auto">
      <table class="w-full text-left text-xs">
        <thead class="border-b border-slate-100 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
          <tr>
            <th class="px-4 py-3 font-semibold">Cat.</th>
            <th class="px-4 py-3 text-right font-semibold">Tope Anual</th>
            <th class="px-4 py-3 text-right font-semibold">Sup.</th>
            <th class="px-4 py-3 text-right font-semibold">Energía</th>
            <th class="px-4 py-3 text-right font-semibold">Alquiler Anual</th>
            <th class="px-4 py-3 text-right font-semibold">Cuota Servicios</th>
            <th class="px-4 py-3 text-right font-semibold">Cuota Bienes</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
          {#each activeScale.categories as cat}
            {@const isCurrent = cat.code === profile.currentCategory}
            {@const isSuggested = cat.code === simResult.suggestedCategory}
            <tr
              class={isSuggested
                ? 'bg-blue-50/70 dark:bg-blue-950/35'
                : isCurrent
                  ? 'bg-slate-50/70 dark:bg-slate-800/40'
                  : ''}
            >
              <td class="px-4 py-2.5 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {cat.code}
                {#if isSuggested}
                  <span class="ml-1 text-[11px] font-medium text-blue-700 dark:text-blue-400">· Simulada</span>
                {:else if isCurrent}
                  <span class="ml-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">· Actual</span>
                {/if}
              </td>
              <td class="px-4 py-2.5 text-right font-mono text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {formatARS(cat.annualRevenueCap)}
              </td>
              <td class="px-4 py-2.5 text-right font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                {cat.maxSurfaceM2} m²
              </td>
              <td class="px-4 py-2.5 text-right font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                {cat.maxEnergyKwh.toLocaleString('es-AR')} kWh
              </td>
              <td class="px-4 py-2.5 text-right font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                {formatARS(cat.maxAnnualRent)}
              </td>
              <td class="px-4 py-2.5 text-right font-mono text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {formatARS(cat.monthlyFeeServices)}
              </td>
              <td class="px-4 py-2.5 text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                {formatARS(cat.monthlyFeeGoods)}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </section>
</div>
