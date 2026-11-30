<script lang="ts">
  import { untrack } from 'svelte';
  import { ChevronDown, ChevronUp, QrCode, Search, Trash2 } from 'lucide-svelte';
  import { getTodayISO, isDateInRolling365 } from '../lib/arca/fiscal-engine';
  import {
    formatARS,
    formatCUIT,
    formatDateAR,
    formatVoucherNumber,
    getCurrencyLabel,
    getTipoComprobanteInfo,
  } from '../lib/arca/format';
  import type { BookAuditIssue, InvoiceRecord, InvoiceRole } from '../lib/arca/types';

  let {
    invoices,
    auditIssues = [],
    initialOnlyAlerts = false,
    masked,
    onOpenScanner,
    onToggleRole,
    onToggleUnitWarning,
    onDeleteInvoice,
  }: {
    invoices: InvoiceRecord[];
    auditIssues?: BookAuditIssue[];
    initialOnlyAlerts?: boolean;
    masked: boolean;
    onOpenScanner: () => void;
    onToggleRole: (id: number, nextRole: InvoiceRole) => Promise<void>;
    onToggleUnitWarning: (id: number, nextVal: boolean) => Promise<void>;
    onDeleteInvoice: (id: number) => Promise<void>;
  } = $props();

  const issueByDedupKey = $derived.by(() => {
    const map = new Map<string, { title: string; detail: string }>();
    for (const issue of auditIssues) {
      for (const k of issue.relatedDedupKeys ?? []) {
        if (!map.has(k)) {
          map.set(k, { title: issue.title, detail: issue.detail });
        }
      }
    }
    return map;
  });

  let roleFilter = $state<'all' | 'emitted' | 'received'>('emitted');
  let periodFilter = $state<'all' | 'window365' | 'outside365' | 'credit_notes' | 'alerts'>(
    untrack(() => (initialOnlyAlerts ? 'alerts' : 'all'))
  );
  let searchQuery = $state('');
  let expandedKey = $state<string | null>(null);
  let confirmDeleteId = $state<number | null>(null);

  const todayISO = getTodayISO();

  const flaggedInvoiceCount = $derived(
    invoices.filter((inv) => inv.exceedsUnitPriceWarning || issueByDedupKey.has(inv.dedupKey)).length
  );

  const filtered = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (roleFilter !== 'all' && inv.role !== roleFilter) return false;
      const in365 = isDateInRolling365(inv.fecha, todayISO);
      if (periodFilter === 'window365' && !in365) return false;
      if (periodFilter === 'outside365' && in365) return false;
      if (periodFilter === 'credit_notes' && inv.sign !== -1) return false;
      if (periodFilter === 'alerts' && !inv.exceedsUnitPriceWarning && !issueByDedupKey.has(inv.dedupKey)) {
        return false;
      }
      if (!q) return true;
      const info = getTipoComprobanteInfo(inv.tipoCmp);
      const voucher = formatVoucherNumber(inv.ptoVta, inv.nroCmp);
      return (
        voucher.includes(q) ||
        inv.fecha.includes(q) ||
        formatDateAR(inv.fecha).includes(q) ||
        inv.cuit.includes(q) ||
        (inv.codAut ?? '').includes(q) ||
        info.label.toLowerCase().includes(q)
      );
    });
  });

  const filteredNetARS = $derived(
    filtered.reduce((acc, inv) => acc + (inv.role === 'emitted' ? inv.importeARS : 0), 0)
  );
</script>

<div class="space-y-5">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div>
      <h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
        Libro de comprobantes
      </h1>
      <p class="text-xs text-slate-500 tabular-nums dark:text-slate-400">
        {filtered.length} registro(s) mostrados · Total neto emitido filtrado: <strong class="font-mono text-slate-800 dark:text-slate-200">{formatARS(filteredNetARS, masked)}</strong>
      </p>
    </div>
    <button
      type="button"
      onclick={onOpenScanner}
      class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
    >
      <QrCode class="h-4 w-4" />
      Agregar comprobante
    </button>
  </div>

  <!-- Filters Toolbar -->
  <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
    <div class="flex flex-wrap items-center gap-2">
      <div class="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onclick={() => { roleFilter = 'emitted'; }}
          class={`min-h-[38px] rounded-lg px-3 text-xs font-medium transition whitespace-nowrap ${
            roleFilter === 'emitted'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-50'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          Emitidas
        </button>
        <button
          type="button"
          onclick={() => { roleFilter = 'received'; }}
          class={`min-h-[38px] rounded-lg px-3 text-xs font-medium transition whitespace-nowrap ${
            roleFilter === 'received'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-50'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          Recibidas
        </button>
        <button
          type="button"
          onclick={() => { roleFilter = 'all'; }}
          class={`min-h-[38px] rounded-lg px-3 text-xs font-medium transition whitespace-nowrap ${
            roleFilter === 'all'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-50'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          Todas
        </button>
      </div>

      <div class="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onclick={() => { periodFilter = 'all'; }}
          class={`min-h-[38px] rounded-lg px-2.5 text-xs font-medium transition whitespace-nowrap ${
            periodFilter === 'all'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-50'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          Todo
        </button>
        <button
          type="button"
          onclick={() => { periodFilter = 'window365'; }}
          class={`min-h-[38px] rounded-lg px-2.5 text-xs font-medium transition whitespace-nowrap ${
            periodFilter === 'window365'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-50'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          Últimos 365d
        </button>
        <button
          type="button"
          onclick={() => { periodFilter = 'outside365'; }}
          class={`min-h-[38px] rounded-lg px-2.5 text-xs font-medium transition whitespace-nowrap ${
            periodFilter === 'outside365'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-50'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          Fuera 365d
        </button>
        <button
          type="button"
          onclick={() => { periodFilter = 'credit_notes'; }}
          class={`min-h-[38px] rounded-lg px-2.5 text-xs font-medium transition whitespace-nowrap ${
            periodFilter === 'credit_notes'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-50'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          Notas Créd.
        </button>
        {#if flaggedInvoiceCount > 0 || periodFilter === 'alerts'}
          <button
            type="button"
            onclick={() => { periodFilter = 'alerts'; }}
            class={`min-h-[38px] rounded-lg px-2.5 text-xs font-medium transition whitespace-nowrap ${
              periodFilter === 'alerts'
                ? 'bg-amber-100 text-amber-950 shadow-xs dark:bg-amber-900/60 dark:text-amber-100'
                : 'text-amber-700 hover:text-amber-900 dark:text-amber-400 dark:hover:text-amber-200'
            }`}
          >
            Con alertas ({flaggedInvoiceCount})
          </button>
        {/if}
      </div>
    </div>

    <div class="relative flex-1 lg:max-w-xs">
      <Search class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        type="search"
        bind:value={searchQuery}
        placeholder="Buscar por número, fecha, CUIT o CAE"
        class="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      />
    </div>
  </div>

  {#if filtered.length === 0}
    <div class="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
      <p class="text-sm font-medium text-slate-800 dark:text-slate-200">
        No hay comprobantes para mostrar con este filtro.
      </p>
      <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Probá cambiando el filtro de rol/período o escaneando una nueva factura ARCA.
      </p>
    </div>
  {:else}
    <div class="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
      {#each filtered as inv (inv.dedupKey)}
        {@const info = getTipoComprobanteInfo(inv.tipoCmp)}
        {@const isExpanded = expandedKey === inv.dedupKey}
        {@const in365 = isDateInRolling365(inv.fecha, todayISO)}
        <div>
          <button
            type="button"
            onclick={() => {
              expandedKey = isExpanded ? null : inv.dedupKey;
              confirmDeleteId = null;
            }}
            class="flex min-h-[64px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
          >
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2">
                <span class="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {info.label} {formatVoucherNumber(inv.ptoVta, inv.nroCmp)}
                </span>
              </div>
              <p class="mt-0.5 truncate text-xs text-slate-500 tabular-nums dark:text-slate-400">
                {formatDateAR(inv.fecha)} · {inv.role === 'emitted' ? 'Emitida' : 'Recibida'}
                {#if inv.role === 'emitted'}
                  · {in365 ? 'En ventana 365d' : 'Fuera de 365d (no suma)'}
                {/if}
                {#if inv.moneda !== 'PES' && inv.moneda !== 'ARS'}
                  · {inv.importeOriginal} {getCurrencyLabel(inv.moneda)} (ctz {inv.ctz})
                {/if}
                {#if inv.exceedsUnitPriceWarning}
                  · <span class="font-medium text-red-600 dark:text-red-400">Alerta unitario</span>
                {/if}
                {#if issueByDedupKey.has(inv.dedupKey)}
                  · <span class="font-medium text-amber-700 dark:text-amber-400">{issueByDedupKey.get(inv.dedupKey)?.title}</span>
                {/if}
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-2.5">
              <span
                class={`font-mono text-sm font-semibold tabular-nums ${
                  inv.role === 'received' || !in365
                    ? 'text-slate-400 line-through dark:text-slate-500'
                    : inv.sign === -1
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {formatARS(inv.importeARS, masked)}
              </span>
              {#if isExpanded}
                <ChevronUp class="h-4 w-4 text-slate-400" />
              {:else}
                <ChevronDown class="h-4 w-4 text-slate-400" />
              {/if}
            </div>
          </button>

          {#if isExpanded && inv.id !== undefined}
            {@const rowId = inv.id}
            {@const issueInfo = issueByDedupKey.get(inv.dedupKey)}
            <div class="border-t border-slate-100 bg-slate-50/70 px-4 py-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/40">
              {#if issueInfo}
                <p class="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <strong>{issueInfo.title}:</strong> {issueInfo.detail}
                </p>
              {/if}
              <div class="grid gap-2 sm:grid-cols-3">
                <div>
                  <span class="text-slate-500 dark:text-slate-400">CUIT Emisor:</span>
                  <span class="ml-1 font-mono text-slate-800 dark:text-slate-200">
                    {masked ? '••-••••••••-•' : formatCUIT(inv.cuit)}
                  </span>
                </div>
                <div>
                  <span class="text-slate-500 dark:text-slate-400">Autorización:</span>
                  <span class="ml-1 font-mono text-slate-800 dark:text-slate-200">
                    {inv.codAut ? `${inv.tipoCodAut ?? 'E'} ${inv.codAut}` : 'Sin CAE'}
                  </span>
                </div>
                <div>
                  <span class="text-slate-500 dark:text-slate-400">Origen:</span>
                  <span class="ml-1 text-slate-800 dark:text-slate-200">{inv.source}</span>
                </div>
              </div>

              <div class="mt-3 flex flex-wrap items-center justify-between gap-2 pt-2">
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onclick={() => onToggleRole(rowId, inv.role === 'emitted' ? 'received' : 'emitted')}
                    class="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {inv.role === 'emitted' ? 'Marcar como recibida (no suma)' : 'Marcar como emitida (suma)'}
                  </button>

                  {#if inv.role === 'emitted'}
                    <button
                      type="button"
                      onclick={() => onToggleUnitWarning(rowId, !inv.exceedsUnitPriceWarning)}
                      class="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {inv.exceedsUnitPriceWarning ? 'Quitar alerta unitario' : 'Marcar alerta unitario'}
                    </button>
                  {/if}
                </div>

                {#if confirmDeleteId === rowId}
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      onclick={() => onDeleteInvoice(rowId)}
                      class="min-h-[38px] rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      Confirmar borrado
                    </button>
                    <button
                      type="button"
                      onclick={() => { confirmDeleteId = null; }}
                      class="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                    >
                      Cancelar
                    </button>
                  </div>
                {:else}
                  <button
                    type="button"
                    onclick={() => { confirmDeleteId = rowId; }}
                    class="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                    Eliminar
                  </button>
                {/if}
              </div>
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>
