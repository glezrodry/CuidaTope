import { detectQrFromImage } from './qr-detector';

let workerConfigured = false;

async function getPdfJs() {
  const pdfjsLib = await import('pdfjs-dist');
  if (!workerConfigured) {
    const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
    workerConfigured = true;
  }
  return pdfjsLib;
}

/**
 * Rasterizes local PDF pages onto offscreen canvas and extracts any QR code payloads.
 * Checks both the full page and the bottom-half region (standard ARCA QR placement).
 */
export async function extractQrPayloadsFromPdf(file: File): Promise<string[]> {
  const pdfjsLib = await getPdfJs();
  const data = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdfDoc = await loadingTask.promise;

  const foundPayloads = new Set<string>();
  const maxPages = Math.min(pdfDoc.numPages, 3);

  try {
    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 2.2 });

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);

      await page.render({ canvas, viewport }).promise;

      const fullHits = await detectQrFromImage(canvas);
      for (const hit of fullHits) foundPayloads.add(hit);

      // If full page missed small ARCA QR in footer, crop bottom-left quadrant at higher effective density
      if (fullHits.length === 0) {
        const cropCanvas = document.createElement('canvas');
        const cropW = Math.floor(canvas.width * 0.55);
        const cropH = Math.floor(canvas.height * 0.4);
        cropCanvas.width = cropW;
        cropCanvas.height = cropH;
        const cropCtx = cropCanvas.getContext('2d');
        if (cropCtx) {
          cropCtx.drawImage(
            canvas,
            0,
            canvas.height - cropH,
            cropW,
            cropH,
            0,
            0,
            cropW,
            cropH
          );
          const cropHits = await detectQrFromImage(cropCanvas);
          for (const hit of cropHits) foundPayloads.add(hit);
        }
      }

      if (foundPayloads.size > 0) break;
    }
  } finally {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
  }

  return Array.from(foundPayloads);
}

export async function extractQrPayloadsFromImageFile(file: File): Promise<string[]> {
  const bitmap = await createImageBitmap(file);
  try {
    return await detectQrFromImage(bitmap);
  } finally {
    bitmap.close();
  }
}
