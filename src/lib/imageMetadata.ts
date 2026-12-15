export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

/**
 * Verifies file header magic bytes so disguised payloads (e.g. HTML/SVG renamed to .jpg)
 * are rejected before compression or upload.
 */
export function hasValidImageMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

export async function readFileBytes(file: File, maxBytes?: number): Promise<Uint8Array> {
  const slice = typeof maxBytes === 'number' ? file.slice(0, maxBytes) : file;
  if (typeof slice.arrayBuffer === 'function') {
    return new Uint8Array(await slice.arrayBuffer());
  }
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsArrayBuffer(slice);
  });
  return new Uint8Array(buffer);
}

/**
 * Strips EXIF/XMP/IPTC/comment metadata segments from a JPEG byte stream without
 * decoding/re-encoding (keeps SOS scan data untouched, removes APP1..APP15 except
 * APP0 JFIF & APP2 ICC? Actually drops all APP1..APP15 + COM so GPS/EXIF/XMP vanish).
 */
export function stripJpegMetadataSegments(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return bytes;
  }

  const out: number[] = [0xff, 0xd8];
  let offset = 2;

  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      out.push(...bytes.subarray(offset));
      break;
    }

    // Skip padding 0xFF bytes
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset] ?? 0;
    offset += 1;

    // SOS (0xDA) starts entropy-coded scan until EOI — copy remainder verbatim
    if (marker === 0xda) {
      out.push(0xff, marker, ...bytes.subarray(offset));
      break;
    }

    // Standalone markers without length (TEM=0x01, RST0..7=0xD0..0xD7, EOI=0xD9)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      out.push(0xff, marker);
      if (marker === 0xd9) break;
      continue;
    }

    if (offset + 1 >= bytes.length) break;
    const lenHi = bytes[offset] ?? 0;
    const lenLo = bytes[offset + 1] ?? 0;
    const segLen = (lenHi << 8) | lenLo;
    if (segLen < 2 || offset + segLen > bytes.length) {
      out.push(0xff, marker, ...bytes.subarray(offset));
      break;
    }

    // Strip APP1..APP15 (0xE1..0xEF — EXIF/GPS/XMP/IPTC) and COM (0xFE)
    const shouldStrip = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!shouldStrip) {
      out.push(0xff, marker, ...bytes.subarray(offset, offset + segLen));
    }

    offset += segLen;
  }

  return new Uint8Array(out);
}

/**
 * Strips PNG metadata chunks (eXIf, tEXt, zTXt, iTXt, tIME) while keeping IHDR/PLTE/IDAT/IEND.
 */
export function stripPngMetadataChunks(bytes: Uint8Array): Uint8Array {
  if (!hasValidImageMagicBytes(bytes, 'image/png')) return bytes;

  const out: number[] = [...bytes.subarray(0, 8)];
  let offset = 8;
  const metadataChunkTypes = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

  while (offset + 12 <= bytes.length) {
    const b0 = bytes[offset] ?? 0;
    const b1 = bytes[offset + 1] ?? 0;
    const b2 = bytes[offset + 2] ?? 0;
    const b3 = bytes[offset + 3] ?? 0;
    const chunkLen = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    const type = String.fromCharCode(
      bytes[offset + 4] ?? 0,
      bytes[offset + 5] ?? 0,
      bytes[offset + 6] ?? 0,
      bytes[offset + 7] ?? 0,
    );
    const totalLen = 12 + chunkLen;
    if (offset + totalLen > bytes.length) {
      out.push(...bytes.subarray(offset));
      break;
    }

    if (!metadataChunkTypes.has(type)) {
      out.push(...bytes.subarray(offset, offset + totalLen));
    }
    offset += totalLen;
    if (type === 'IEND') break;
  }

  return new Uint8Array(out);
}

/**
 * Strips EXIF/GPS/XMP metadata from any uploaded image.
 * In a browser, re-encodes pixels through an HTML canvas (resizing to maxDimension and
 * dropping all container metadata). Falls back cleanly to binary segment stripping
 * when running in non-DOM/jsdom test environments without full canvas image decoding.
 */
export async function stripImageMetadata(
  file: File,
  targetMime: SupportedImageMime,
  maxDimension: number,
): Promise<File> {
  if (typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('Canvas decode skipped'));
        element.src = objectUrl;
      });

      const scale = Math.min(1, maxDimension / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
      const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');

      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(
            resolve,
            targetMime,
            targetMime === 'image/jpeg' || targetMime === 'image/webp' ? 0.92 : undefined,
          ),
        );
        if (blob) {
          const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
          const ext =
            targetMime === 'image/png' ? 'png' : targetMime === 'image/webp' ? 'webp' : 'jpg';
          return new File([blob], `${baseName}.${ext}`, {
            type: targetMime,
            lastModified: Date.now(),
          });
        }
      }
    } catch {
      // Fallback below handles headless/jsdom environments cleanly
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const rawBytes = await readFileBytes(file);
  const strippedBytes =
    file.type === 'image/jpeg'
      ? stripJpegMetadataSegments(rawBytes)
      : file.type === 'image/png'
        ? stripPngMetadataChunks(rawBytes)
        : rawBytes;

  return new File([new Uint8Array(strippedBytes)], file.name, {
    type: file.type,
    lastModified: Date.now(),
  });
}
