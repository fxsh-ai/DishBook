export interface GpsCoords {
  lat: number;
  lng: number;
}

function readRational(view: DataView, offset: number, littleEndian: boolean): number {
  if (offset + 8 > view.byteLength) return NaN;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  return den === 0 ? NaN : num / den;
}

function readDms(view: DataView, offset: number, littleEndian: boolean): number {
  const deg = readRational(view, offset, littleEndian);
  const min = readRational(view, offset + 8, littleEndian);
  const sec = readRational(view, offset + 16, littleEndian);
  if (!Number.isFinite(deg) || !Number.isFinite(min) || !Number.isFinite(sec)) return NaN;
  return deg + min / 60 + sec / 3600;
}

/**
 * Extracts GPS coordinates from a JPEG EXIF APP1 block so camera-roll photos can auto-suggest
 * the restaurant where the photo was taken. Returns null if absent or non-JPEG.
 */
export function extractExifGpsFromJpeg(buffer: ArrayBuffer): GpsCoords | null {
  const view = new DataView(buffer);
  if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
    return null;
  }

  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset, false);
    offset += 2;

    if (marker === 0xffda || marker === 0xffd9) break;
    if (offset + 2 > view.byteLength) break;
    const length = view.getUint16(offset, false);
    if (length < 2 || offset + length > view.byteLength) break;

    if (marker === 0xffe1 && length >= 16) {
      // Check "Exif\0\0"
      if (
        view.getUint32(offset + 2, false) === 0x45786966 &&
        view.getUint16(offset + 6, false) === 0x0000
      ) {
        const tiffStart = offset + 8;
        const endianMark = view.getUint16(tiffStart, false);
        const littleEndian = endianMark === 0x4949;
        if (!littleEndian && endianMark !== 0x4d4d) return null;

        const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const ifd0 = tiffStart + firstIfdOffset;
        if (ifd0 + 2 > view.byteLength) return null;

        const entries = view.getUint16(ifd0, littleEndian);
        let gpsIfdOffset: number | null = null;

        for (let i = 0; i < entries; i += 1) {
          const entry = ifd0 + 2 + i * 12;
          if (entry + 12 > view.byteLength) break;
          const tag = view.getUint16(entry, littleEndian);
          if (tag === 0x8825) {
            gpsIfdOffset = tiffStart + view.getUint32(entry + 8, littleEndian);
            break;
          }
        }

        if (gpsIfdOffset === null || gpsIfdOffset + 2 > view.byteLength) return null;

        const gpsEntries = view.getUint16(gpsIfdOffset, littleEndian);
        let latRef = '';
        let lngRef = '';
        let latVal = NaN;
        let lngVal = NaN;

        for (let i = 0; i < gpsEntries; i += 1) {
          const entry = gpsIfdOffset + 2 + i * 12;
          if (entry + 12 > view.byteLength) break;
          const tag = view.getUint16(entry, littleEndian);
          if (tag === 0x0001) {
            latRef = String.fromCharCode(view.getUint8(entry + 8));
          } else if (tag === 0x0002) {
            const valOffset = tiffStart + view.getUint32(entry + 8, littleEndian);
            latVal = readDms(view, valOffset, littleEndian);
          } else if (tag === 0x0003) {
            lngRef = String.fromCharCode(view.getUint8(entry + 8));
          } else if (tag === 0x0004) {
            const valOffset = tiffStart + view.getUint32(entry + 8, littleEndian);
            lngVal = readDms(view, valOffset, littleEndian);
          }
        }

        if (Number.isFinite(latVal) && Number.isFinite(lngVal)) {
          const lat = latRef === 'S' ? -latVal : latVal;
          const lng = lngRef === 'W' ? -lngVal : lngVal;
          if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
            return { lat, lng };
          }
        }
        return null;
      }
    }

    offset += length;
  }

  return null;
}

const EXIF_HEADER_BYTES = 128 * 1024;
const MAX_PHOTO_DIMENSION = 1200;
const FALLBACK_PHOTO_DIMENSION = 900;
const PRIMARY_QUALITY = 0.76;
const COMPACT_QUALITY = 0.6;
const FALLBACK_QUALITY = 0.55;
const TARGET_PHOTO_BYTES = 220 * 1024;
const SAFE_MAX_PHOTO_BYTES = 650 * 1024;

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, 5000);
    try {
      canvas.toBlob(
        (result) => {
          if (settled) return;
          settled = true;
          globalThis.clearTimeout(timer);
          resolve(result);
        },
        mime,
        quality,
      );
    } catch {
      if (!settled) {
        settled = true;
        globalThis.clearTimeout(timer);
        resolve(null);
      }
    }
  });
}

async function encodePreferred(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  const webp = await canvasToBlob(canvas, 'image/webp', quality);
  // Browsers without WebP canvas encoding silently fall back to PNG; only accept genuine WebP.
  if (webp && webp.type === 'image/webp' && webp.size > 0) {
    return webp;
  }
  return canvasToBlob(canvas, 'image/jpeg', quality);
}

function drawResized(
  source: ImageBitmap | HTMLImageElement,
  width: number,
  height: number,
  maxDimension: number,
): HTMLCanvasElement | null {
  if (width <= 0 || height <= 0) return null;
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return canvas;
}

const IMAGE_DECODE_TIMEOUT_MS = 5000;

function loadImageElement(file: File): Promise<{ img: HTMLImageElement; cleanup: () => void }> {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      reject(new Error('Image decoding unavailable'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    let settled = false;
    const cleanup = () => URL.revokeObjectURL(url);
    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Timed out decoding image'));
    }, IMAGE_DECODE_TIMEOUT_MS);
    img.onload = () => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      resolve({ img, cleanup });
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      cleanup();
      reject(new Error('Failed to decode image'));
    };
    img.src = url;
  });
}

async function decodeDrawable(
  file: File,
): Promise<{ source: ImageBitmap | HTMLImageElement; width: number; height: number; cleanup: () => void } | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      let timerId: ReturnType<typeof setTimeout> | null = null;
      const bitmap = await Promise.race([
        createImageBitmap(file),
        new Promise<never>((_, reject) => {
          timerId = globalThis.setTimeout(() => reject(new Error('Timed out decoding bitmap')), IMAGE_DECODE_TIMEOUT_MS);
        }),
      ]).finally(() => {
        if (timerId !== null) globalThis.clearTimeout(timerId);
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement, which decodes HEIC/HEIF on iOS Safari.
    }
  }
  try {
    const { img, cleanup } = await loadImageElement(file);
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup,
    };
  } catch {
    return null;
  }
}

/**
 * Compresses a camera/library image client-side so uploads complete quickly on weak restaurant cell signal.
 */
export async function compressDishPhoto(file: File): Promise<{ blob: Blob; gps: GpsCoords | null }> {
  let gps: GpsCoords | null;
  try {
    const headerSlice = typeof file.slice === 'function' ? file.slice(0, EXIF_HEADER_BYTES) : file;
    const buf = await headerSlice.arrayBuffer();
    gps = extractExifGpsFromJpeg(buf);
  } catch {
    gps = null;
  }

  if (typeof document === 'undefined') {
    return { blob: file, gps };
  }

  const decoded = await decodeDrawable(file);
  if (!decoded) {
    return { blob: file, gps };
  }

  try {
    const canvas = drawResized(decoded.source, decoded.width, decoded.height, MAX_PHOTO_DIMENSION);
    if (!canvas) return { blob: file, gps };

    let best = await encodePreferred(canvas, PRIMARY_QUALITY);
    if (best && best.size > TARGET_PHOTO_BYTES) {
      const compact = await encodePreferred(canvas, COMPACT_QUALITY);
      if (compact && compact.size > 0 && compact.size < best.size) {
        best = compact;
      }
    }
    const fallbackPasses: ReadonlyArray<readonly [number, number]> = [
      [FALLBACK_PHOTO_DIMENSION, FALLBACK_QUALITY],
      [640, 0.45],
      [512, 0.35],
    ];
    for (const [dim, quality] of fallbackPasses) {
      if (!best || best.size <= SAFE_MAX_PHOTO_BYTES) break;
      const smallerCanvas = drawResized(decoded.source, decoded.width, decoded.height, dim);
      if (!smallerCanvas) break;
      const candidate = await encodePreferred(smallerCanvas, quality);
      if (candidate && candidate.size > 0 && candidate.size < best.size) {
        best = candidate;
      }
    }

    if (best && best.size > 0 && best.size < file.size) {
      return { blob: best, gps };
    }
    return { blob: best ?? file, gps };
  } catch {
    return { blob: file, gps };
  } finally {
    decoded.cleanup();
  }
}
