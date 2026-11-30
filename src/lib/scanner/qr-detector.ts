type DetectSource = HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | ImageBitmap | Blob;

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorLike {
  detect(source: DetectSource): Promise<DetectedBarcode[]>;
}

let nativeDetector: BarcodeDetectorLike | null = null;
let wasmDetector: BarcodeDetectorLike | null = null;
let initialized = false;

async function ensureDetectors(): Promise<void> {
  if (initialized) return;
  initialized = true;

  // 1. Try native hardware-accelerated BarcodeDetector (Android Chrome / Edge)
  const NativeCtor = (
    globalThis as unknown as {
      BarcodeDetector?: {
        new (opts?: { formats?: string[] }): BarcodeDetectorLike;
        getSupportedFormats?: () => Promise<string[]>;
      };
    }
  ).BarcodeDetector;

  if (NativeCtor) {
    try {
      const supported = NativeCtor.getSupportedFormats
        ? await NativeCtor.getSupportedFormats()
        : ['qr_code'];
      if (supported.includes('qr_code')) {
        nativeDetector = new NativeCtor({ formats: ['qr_code'] });
      }
    } catch {
      nativeDetector = null;
    }
  }

  // 2. Always prepare self-hosted zxing-wasm ponyfill (for iOS Safari / Firefox / difficult thermal QRs)
  const { BarcodeDetector: PonyfillDetector, prepareZXingModule } = await import(
    'barcode-detector/ponyfill'
  );
  prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) =>
        path.endsWith('.wasm') ? '/wasm/zxing_reader.wasm' : prefix + path,
    },
  });
  wasmDetector = new PonyfillDetector({ formats: ['qr_code'] });
}

/**
 * Detects QR codes from live video frames (fast path: prefers native HW API when available).
 */
export async function detectQrFromVideoFrame(video: HTMLVideoElement): Promise<string[]> {
  await ensureDetectors();
  const detector = nativeDetector ?? wasmDetector;
  if (!detector) return [];

  try {
    const results = await detector.detect(video);
    return results.map((r) => r.rawValue).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Detects QR codes from static images/canvases (double-pass: native first, then ZXing WASM C++ for crumpled/angled QRs).
 */
export async function detectQrFromImage(source: DetectSource): Promise<string[]> {
  await ensureDetectors();

  if (nativeDetector) {
    try {
      const nativeHits = await nativeDetector.detect(source);
      const values = nativeHits.map((r) => r.rawValue).filter(Boolean);
      if (values.length > 0) return values;
    } catch {
      // Fall through to WASM detector
    }
  }

  if (wasmDetector) {
    try {
      const wasmHits = await wasmDetector.detect(source);
      return wasmHits.map((r) => r.rawValue).filter(Boolean);
    } catch {
      return [];
    }
  }

  return [];
}
