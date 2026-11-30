<script lang="ts">
  import {
    AlertTriangle,
    Camera,
    CheckCircle2,
    FileUp,
    Flashlight,
    Keyboard,
    X,
  } from 'lucide-svelte';
  import { getTodayISO } from '../lib/arca/fiscal-engine';
  import {
    formatARS,
    formatCUIT,
    formatDateAR,
    formatVoucherNumber,
    getCurrencyLabel,
    getTipoComprobanteInfo,
  } from '../lib/arca/format';
  import { normalizeCuit, parseArcaQrPayload } from '../lib/arca/qr-parser';
  import type { InvoiceRecord, InvoiceRole } from '../lib/arca/types';
  import {
    extractQrPayloadsFromImageFile,
    extractQrPayloadsFromPdf,
  } from '../lib/scanner/pdf-qr-reader';
  import { detectQrFromVideoFrame } from '../lib/scanner/qr-detector';

  let {
    ownCuit,
    activityType,
    unitPriceCapARS,
    existingDedupKeys,
    onSaveInvoice,
    onClose,
  }: {
    ownCuit: string;
    activityType: 'services' | 'goods' | 'mixed';
    unitPriceCapARS: number;
    existingDedupKeys: Set<string>;
    onSaveInvoice: (invoice: Omit<InvoiceRecord, 'id' | 'createdAt'>) => Promise<'added' | 'duplicate'>;
    onClose: () => void;
  } = $props();

  type TabMode = 'camera' | 'file' | 'manual';
  let activeTab = $state<TabMode>('camera');

  // Camera state
  let videoEl = $state<HTMLVideoElement | null>(null);
  let mediaStream: MediaStream | null = null;
  let rafId: number | null = null;
  let cameraError = $state<string | null>(null);
  let cameraActive = $state(false);
  let torchSupported = $state(false);
  let torchEnabled = $state(false);
  let lastFrameScanAt = 0;

  // Candidate preview before saving
  let pendingDraft = $state<Omit<InvoiceRecord, 'id' | 'createdAt'> | null>(null);
  let pendingIsDuplicate = $state(false);
  let feedbackMsg = $state<{ type: 'ok' | 'err' | 'warn'; text: string } | null>(null);

  // File import state
  let processingFiles = $state(false);
  let fileResults = $state<Array<{ name: string; status: 'added' | 'duplicate' | 'error'; detail: string }>>([]);

  // Manual / URL paste state
  let pastedQrUrl = $state('');
  let manualFecha = $state(getTodayISO());
  let manualTipoCmp = $state(11);
  let manualPtoVta = $state(1);
  let manualNroCmp = $state(1);
  let manualMoneda = $state('PES');
  let manualCtz = $state(1);
  let manualImporte = $state('');
  let manualUnitWarning = $state(false);

  const shouldCheckUnitPrice = $derived(activityType === 'goods' || activityType === 'mixed');

  function stopCamera() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        track.stop();
      }
      mediaStream = null;
    }
    cameraActive = false;
    torchEnabled = false;
    torchSupported = false;
  }

  async function startCamera() {
    stopCamera();
    cameraError = null;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      cameraError = 'Este navegador no soporta acceso a cámara WebRTC. Usá "PDF / Imagen" o "Manual".';
      return;
    }

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      if (videoEl) {
        videoEl.srcObject = mediaStream;
        await videoEl.play();
      }

      const [track] = mediaStream.getVideoTracks();
      const caps = track?.getCapabilities ? (track.getCapabilities() as { torch?: boolean }) : {};
      torchSupported = Boolean(caps.torch);
      cameraActive = true;
      scheduleScanLoop();
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        cameraError = 'Permiso de cámara denegado. Habilitalo en el navegador o subí la factura en PDF/imagen.';
      } else {
        cameraError = 'No pudimos iniciar la cámara trasera. Podés subir una foto o PDF de la factura.';
      }
    }
  }

  async function toggleTorch() {
    if (!mediaStream || !torchSupported) return;
    const [track] = mediaStream.getVideoTracks();
    const next = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      torchEnabled = next;
    } catch {
      torchSupported = false;
    }
  }

  function scheduleScanLoop() {
    const tick = async (ts: number) => {
      if (!cameraActive || !videoEl || pendingDraft) {
        return;
      }
      if (ts - lastFrameScanAt >= 130 && videoEl.readyState >= 2) {
        lastFrameScanAt = ts;
        const hits = await detectQrFromVideoFrame(videoEl);
        if (hits.length > 0) {
          handleRawQrDetected(hits[0], 'qr_camera');
          return;
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function handleRawQrDetected(raw: string, source: InvoiceRecord['source']) {
    const parsed = parseArcaQrPayload(raw, ownCuit, source);
    if (!parsed.ok) {
      feedbackMsg = { type: 'err', text: parsed.error };
      if (activeTab === 'camera' && cameraActive) {
        scheduleScanLoop();
      }
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(45);
    }

    feedbackMsg = null;
    pendingDraft = parsed.invoice;
    pendingIsDuplicate = existingDedupKeys.has(parsed.invoice.dedupKey);
  }

  async function confirmPendingDraft() {
    if (!pendingDraft) return;
    const result = await onSaveInvoice({ ...pendingDraft });
    if (result === 'duplicate') {
      feedbackMsg = { type: 'warn', text: 'Este comprobante ya estaba guardado (sin duplicar).' };
    } else {
      const info = getTipoComprobanteInfo(pendingDraft.tipoCmp);
      feedbackMsg = {
        type: 'ok',
        text: `Guardado: ${info.short} ${formatVoucherNumber(pendingDraft.ptoVta, pendingDraft.nroCmp)} (${formatARS(pendingDraft.importeARS)})`,
      };
    }
    pendingDraft = null;
    pendingIsDuplicate = false;
    if (activeTab === 'camera' && cameraActive) {
      scheduleScanLoop();
    }
  }

  function discardPendingDraft() {
    pendingDraft = null;
    pendingIsDuplicate = false;
    if (activeTab === 'camera' && cameraActive) {
      scheduleScanLoop();
    }
  }

  function setPendingRole(role: InvoiceRole) {
    if (!pendingDraft) return;
    pendingDraft = { ...pendingDraft, role };
  }

  function togglePendingUnitWarning() {
    if (!pendingDraft) return;
    pendingDraft = {
      ...pendingDraft,
      exceedsUnitPriceWarning: !pendingDraft.exceedsUnitPriceWarning,
    };
  }

  async function handleFilesSelected(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return;

    processingFiles = true;
    fileResults = [];
    feedbackMsg = null;

    for (const file of files) {
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      try {
        const payloads = isPdf
          ? await extractQrPayloadsFromPdf(file)
          : await extractQrPayloadsFromImageFile(file);

        if (payloads.length === 0) {
          fileResults = [
            ...fileResults,
            {
              name: file.name,
              status: 'error',
              detail: 'No se detectó ningún código QR legible en el archivo.',
            },
          ];
          continue;
        }

        const parsed = parseArcaQrPayload(
          payloads[0],
          ownCuit,
          isPdf ? 'qr_pdf' : 'qr_image'
        );

        if (!parsed.ok) {
          fileResults = [
            ...fileResults,
            { name: file.name, status: 'error', detail: parsed.error },
          ];
          continue;
        }

        const res = await onSaveInvoice(parsed.invoice);
        const info = getTipoComprobanteInfo(parsed.invoice.tipoCmp);
        fileResults = [
          ...fileResults,
          {
            name: file.name,
            status: res,
            detail:
              res === 'duplicate'
                ? `Ya registrado (${info.short} ${formatVoucherNumber(parsed.invoice.ptoVta, parsed.invoice.nroCmp)})`
                : `${info.short} ${formatVoucherNumber(parsed.invoice.ptoVta, parsed.invoice.nroCmp)} · ${formatARS(parsed.invoice.importeARS)}`,
          },
        ];
      } catch {
        fileResults = [
          ...fileResults,
          {
            name: file.name,
            status: 'error',
            detail: 'Error al procesar el archivo localmente.',
          },
        ];
      }
    }

    processingFiles = false;
    input.value = '';
  }

  function submitPastedQr() {
    if (!pastedQrUrl.trim()) return;
    handleRawQrDetected(pastedQrUrl, 'manual');
    pastedQrUrl = '';
  }

  async function submitManualInvoice(e: SubmitEvent) {
    e.preventDefault();
    const numericImporte = Number(String(manualImporte).replace(',', '.'));
    if (!manualFecha || Number.isNaN(numericImporte) || numericImporte <= 0) {
      feedbackMsg = { type: 'err', text: 'Ingresá una fecha e importe válidos mayores a cero.' };
      return;
    }

    const info = getTipoComprobanteInfo(manualTipoCmp);
    const cuit = ownCuit && ownCuit.replace(/\D/g, '').length === 11
      ? normalizeCuit(ownCuit)
      : '00000000000';
    const ctz = manualMoneda === 'PES' ? 1 : Math.max(0.01, Number(manualCtz) || 1);
    const importeARS = Math.round(numericImporte * ctz * 100) / 100 * info.sign;

    const draft: Omit<InvoiceRecord, 'id' | 'createdAt'> = {
      dedupKey: `${cuit}-${manualPtoVta}-${manualTipoCmp}-${manualNroCmp}`,
      source: 'manual',
      role: 'emitted',
      fecha: manualFecha,
      cuit,
      ptoVta: manualPtoVta,
      tipoCmp: manualTipoCmp,
      nroCmp: manualNroCmp,
      sign: info.sign,
      importeOriginal: numericImporte,
      moneda: manualMoneda,
      ctz,
      importeARS,
      tipoDocRec: null,
      nroDocRec: null,
      tipoCodAut: null,
      codAut: null,
      exceedsUnitPriceWarning: manualUnitWarning,
    };

    const res = await onSaveInvoice(draft);
    if (res === 'duplicate') {
      feedbackMsg = {
        type: 'warn',
        text: `Ya existe el comprobante ${info.short} ${formatVoucherNumber(manualPtoVta, manualNroCmp)}.`,
      };
    } else {
      feedbackMsg = {
        type: 'ok',
        text: `Comprobante manual guardado (${formatARS(importeARS)}).`,
      };
      manualNroCmp += 1;
      manualImporte = '';
      manualUnitWarning = false;
    }
  }

  $effect(() => {
    if (activeTab === 'camera') {
      void startCamera();
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  });
</script>

<div
  class="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 backdrop-blur-xs sm:items-center sm:p-4"
  role="dialog"
  aria-modal="true"
  aria-labelledby="scanner-modal-title"
>
  <div
    class="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900"
  >
    <!-- Header -->
    <div class="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
      <h2 id="scanner-modal-title" class="text-base font-semibold text-slate-900 dark:text-slate-50">
        Cargar comprobante ARCA
      </h2>
      <button
        type="button"
        onclick={onClose}
        aria-label="Cerrar escáner"
        class="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
      >
        <X class="h-5 w-5" />
      </button>
    </div>

    <!-- Mode Switcher (Interactive Segmented Tabs) -->
    <div class="grid grid-cols-3 gap-1 border-b border-slate-100 bg-slate-50 p-1.5 dark:border-slate-800 dark:bg-slate-950/60">
      <button
        type="button"
        onclick={() => { activeTab = 'camera'; }}
        class={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition whitespace-nowrap ${
          activeTab === 'camera'
            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-50'
            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
        }`}
      >
        <Camera class="h-4 w-4 shrink-0" />
        <span>Cámara QR</span>
      </button>
      <button
        type="button"
        onclick={() => { activeTab = 'file'; }}
        class={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition whitespace-nowrap ${
          activeTab === 'file'
            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-50'
            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
        }`}
      >
        <FileUp class="h-4 w-4 shrink-0" />
        <span>PDF / Foto</span>
      </button>
      <button
        type="button"
        onclick={() => { activeTab = 'manual'; }}
        class={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition whitespace-nowrap ${
          activeTab === 'manual'
            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-50'
            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
        }`}
      >
        <Keyboard class="h-4 w-4 shrink-0" />
        <span>URL / Manual</span>
      </button>
    </div>

    <!-- Scrollable Body -->
    <div class="flex-1 space-y-4 overflow-y-auto p-5">
      {#if feedbackMsg}
        <div
          class={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
            feedbackMsg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
              : feedbackMsg.type === 'warn'
                ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
                : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
          }`}
        >
          {#if feedbackMsg.type === 'ok'}
            <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0" />
          {:else}
            <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
          {/if}
          <span>{feedbackMsg.text}</span>
        </div>
      {/if}

      {#if pendingDraft}
        {@const info = getTipoComprobanteInfo(pendingDraft.tipoCmp)}
        <div class="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60">
          <div class="flex items-start justify-between gap-3">
            <div>
              <p class="text-xs font-medium text-blue-700 dark:text-blue-400">
                QR RG 4892 detectado
              </p>
              <h3 class="mt-0.5 text-base font-semibold text-slate-900 dark:text-slate-50">
                {info.label} {formatVoucherNumber(pendingDraft.ptoVta, pendingDraft.nroCmp)}
              </h3>
              <p class="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                Fecha: {formatDateAR(pendingDraft.fecha)} · CUIT Emisor: {formatCUIT(pendingDraft.cuit)}
              </p>
            </div>
            <p
              class={`font-mono text-lg font-semibold tabular-nums ${
                pendingDraft.sign === -1
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-slate-900 dark:text-slate-50'
              }`}
            >
              {formatARS(pendingDraft.importeARS)}
            </p>
          </div>

          {#if pendingDraft.moneda !== 'PES' && pendingDraft.moneda !== 'ARS'}
            <p class="text-xs text-slate-600 tabular-nums dark:text-slate-300">
              Moneda original: {pendingDraft.importeOriginal} {getCurrencyLabel(pendingDraft.moneda)} · Cotización QR: {pendingDraft.ctz}
            </p>
          {/if}

          {#if pendingIsDuplicate}
            <div class="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              Este comprobante ya existe en tu libreta local. Si confirmás, se ignorará para evitar doble conteo.
            </div>
          {/if}

          <!-- Role Selector (Emitted vs Received) -->
          <div class="space-y-1.5">
            <p class="text-xs font-medium text-slate-700 dark:text-slate-300">Clasificación en tu tablero</p>
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                onclick={() => setPendingRole('emitted')}
                class={`min-h-[42px] rounded-xl border px-3 py-2 text-xs font-medium transition ${
                  pendingDraft.role === 'emitted'
                    ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                Emitida por mí (suma al tope)
              </button>
              <button
                type="button"
                onclick={() => setPendingRole('received')}
                class={`min-h-[42px] rounded-xl border px-3 py-2 text-xs font-medium transition ${
                  pendingDraft.role === 'received'
                    ? 'border-slate-800 bg-slate-200 text-slate-900 dark:border-slate-400 dark:bg-slate-700 dark:text-white'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                Recibida / Proveedor (no suma)
              </button>
            </div>
          </div>

          {#if shouldCheckUnitPrice && pendingDraft.role === 'emitted' && Math.abs(pendingDraft.importeARS) > unitPriceCapARS}
            <label class="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <input
                type="checkbox"
                checked={pendingDraft.exceedsUnitPriceWarning}
                onchange={togglePendingUnitWarning}
                class="mt-0.5 h-4 w-4 rounded border-amber-400"
              />
              <span>
                El total supera {formatARS(unitPriceCapARS)}. Marcá esta casilla si algún <strong>producto individual</strong> supera ese precio unitario máximo (causal de exclusión).
              </span>
            </label>
          {/if}

          <div class="flex gap-2 pt-1">
            <button
              type="button"
              onclick={confirmPendingDraft}
              class="min-h-[46px] flex-1 rounded-xl bg-blue-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
            >
              {pendingIsDuplicate ? 'Entendido' : 'Confirmar y guardar'}
            </button>
            <button
              type="button"
              onclick={discardPendingDraft}
              class="min-h-[46px] rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Descartar
            </button>
          </div>
        </div>
      {/if}

      {#if activeTab === 'camera'}
        <div class="space-y-3">
          {#if cameraError}
            <div class="rounded-2xl border border-slate-200 bg-slate-50 p-5 text-center dark:border-slate-800 dark:bg-slate-800/50">
              <p class="text-sm text-slate-700 dark:text-slate-200">{cameraError}</p>
              <button
                type="button"
                onclick={() => { activeTab = 'file'; }}
                class="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-800 px-4 py-2 text-xs font-semibold text-white"
              >
                <FileUp class="h-4 w-4" />
                Ir a subir PDF o Foto
              </button>
            </div>
          {:else}
            <div class="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-slate-950">
              <video
                bind:this={videoEl}
                playsinline
                muted
                class="h-full w-full object-cover"
              ></video>
              <!-- Subtle targeting reticle -->
              <div class="pointer-events-none absolute inset-0 flex items-center justify-center p-10">
                <div class="h-44 w-44 rounded-2xl border-2 border-white/85 shadow-[0_0_0_9999px_rgba(2,6,23,0.45)]"></div>
              </div>
              {#if torchSupported}
                <button
                  type="button"
                  onclick={toggleTorch}
                  class="absolute right-3 bottom-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900/80 px-3 py-2 text-xs font-medium text-white backdrop-blur-xs"
                >
                  <Flashlight class="h-4 w-4" />
                  {torchEnabled ? 'Apagar luz' : 'Linterna'}
                </button>
              {/if}
            </div>
            <p class="text-center text-xs text-slate-500 dark:text-slate-400">
              Apuntá al código QR de la factura electrónica ARCA. Procesamiento 100% local sin subir imágenes.
            </p>
          {/if}
        </div>
      {:else if activeTab === 'file'}
        <div class="space-y-4">
          <label
            class="flex min-h-[150px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-6 text-center transition hover:border-blue-500 hover:bg-blue-50/40 dark:border-slate-700 dark:bg-slate-800/40 dark:hover:border-blue-500"
          >
            <FileUp class="h-7 w-7 text-blue-700 dark:text-blue-400" />
            <span class="mt-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              {processingFiles ? 'Analizando archivos localmente...' : 'Elegí uno o varios PDFs / fotos'}
            </span>
            <span class="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Soporta facturas PDF de ARCA, capturas PNG/JPG y fotos de tickets térmicos.
            </span>
            <input
              type="file"
              accept=".pdf,image/*"
              multiple
              disabled={processingFiles}
              onchange={handleFilesSelected}
              class="sr-only"
            />
          </label>

          {#if fileResults.length > 0}
            <div class="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {#each fileResults as item}
                <div class="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                  <div class="min-w-0">
                    <p class="truncate font-medium text-slate-900 dark:text-slate-100">{item.name}</p>
                    <p class="truncate text-slate-500 dark:text-slate-400">{item.detail}</p>
                  </div>
                  <span
                    class={`shrink-0 font-semibold ${
                      item.status === 'added'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : item.status === 'duplicate'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {item.status === 'added' ? 'Guardada' : item.status === 'duplicate' ? 'Duplicada' : 'Sin QR'}
                  </span>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {:else}
        <div class="space-y-5">
          <!-- Quick URL Paste -->
          <div class="space-y-2 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
            <label for="paste-qr-url" class="block text-xs font-semibold text-slate-900 dark:text-slate-100">
              Pegar enlace o contenido de QR ARCA
            </label>
            <div class="flex gap-2">
              <input
                id="paste-qr-url"
                type="text"
                bind:value={pastedQrUrl}
                placeholder="https://www.arca.gob.ar/fe/qr/?p=eyJ..."
                class="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
              <button
                type="button"
                onclick={submitPastedQr}
                class="min-h-[44px] rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-700 dark:hover:bg-blue-600 whitespace-nowrap"
              >
                Decodificar
              </button>
            </div>
          </div>

          <!-- Manual Entry Form -->
          <form onsubmit={submitManualInvoice} class="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
            <p class="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Carga manual (tickets dañados o sin QR)
            </p>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label for="m-fecha" class="mb-1 block text-xs text-slate-600 dark:text-slate-400">Fecha</label>
                <input
                  id="m-fecha"
                  type="date"
                  bind:value={manualFecha}
                  required
                  class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label for="m-tipo" class="mb-1 block text-xs text-slate-600 dark:text-slate-400">Tipo</label>
                <select
                  id="m-tipo"
                  bind:value={manualTipoCmp}
                  class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value={11}>Factura C (011)</option>
                  <option value={13}>Nota de Crédito C (013)</option>
                  <option value={12}>Nota de Débito C (012)</option>
                  <option value={19}>Factura Exportación E (019)</option>
                  <option value={21}>Nota de Crédito E (021)</option>
                  <option value={6}>Factura B (006)</option>
                  <option value={8}>Nota de Crédito B (008)</option>
                  <option value={1}>Factura A (001)</option>
                  <option value={3}>Nota de Crédito A (003)</option>
                </select>
              </div>
              <div>
                <label for="m-pv" class="mb-1 block text-xs text-slate-600 dark:text-slate-400">Punto de venta</label>
                <input
                  id="m-pv"
                  type="number"
                  min="1"
                  max="99999"
                  bind:value={manualPtoVta}
                  required
                  class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label for="m-nro" class="mb-1 block text-xs text-slate-600 dark:text-slate-400">Número</label>
                <input
                  id="m-nro"
                  type="number"
                  min="1"
                  max="99999999"
                  bind:value={manualNroCmp}
                  required
                  class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label for="m-moneda" class="mb-1 block text-xs text-slate-600 dark:text-slate-400">Moneda</label>
                <select
                  id="m-moneda"
                  bind:value={manualMoneda}
                  class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="PES">ARS (PES)</option>
                  <option value="DOL">USD (DOL)</option>
                </select>
              </div>
              {#if manualMoneda !== 'PES'}
                <div>
                  <label for="m-ctz" class="mb-1 block text-xs text-slate-600 dark:text-slate-400">Cotización ARS</label>
                  <input
                    id="m-ctz"
                    type="number"
                    step="0.01"
                    min="0.01"
                    bind:value={manualCtz}
                    required
                    class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              {/if}
              <div class={manualMoneda === 'PES' ? 'col-span-1' : 'col-span-2'}>
                <label for="m-imp" class="mb-1 block text-xs text-slate-600 dark:text-slate-400">Importe total</label>
                <input
                  id="m-imp"
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="150000.00"
                  bind:value={manualImporte}
                  required
                  class="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            </div>

            {#if shouldCheckUnitPrice}
              <label class="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input type="checkbox" bind:checked={manualUnitWarning} class="h-4 w-4 rounded" />
                <span>Un ítem individual supera {formatARS(unitPriceCapARS)}</span>
              </label>
            {/if}

            <button
              type="submit"
              class="min-h-[46px] w-full rounded-xl bg-blue-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Guardar comprobante manual
            </button>
          </form>
        </div>
      {/if}
    </div>
  </div>
</div>
