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

const MAX_PHOTO_DIMENSION = 1400;
const JPEG_QUALITY = 0.82;

/**
 * Compresses a camera/library image client-side so uploads complete quickly on weak restaurant cell signal.
 */
export async function compressDishPhoto(file: File): Promise<{ blob: Blob; gps: GpsCoords | null }> {
  let gps: GpsCoords | null;
  try {
    const buf = await file.arrayBuffer();
    gps = extractExifGpsFromJpeg(buf);
  } catch {
    gps = null;
  }

  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return { blob: file, gps };
  }

  try {
    const bitmap = await createImageBitmap(file);
    try {
      const { width, height } = bitmap;
      const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(width, height));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { blob: file, gps };

      ctx.drawImage(bitmap, 0, 0, targetW, targetH);

      const compressed = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/jpeg', JPEG_QUALITY);
      });

      if (compressed && compressed.size > 0 && compressed.size < file.size) {
        return { blob: compressed, gps };
      }
      return { blob: compressed ?? file, gps };
    } finally {
      bitmap.close();
    }
  } catch {
    return { blob: file, gps };
  }
}
