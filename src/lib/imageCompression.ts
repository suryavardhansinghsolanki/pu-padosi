import imageCompression from 'browser-image-compression';
import {
  hasValidImageMagicBytes,
  readFileBytes,
  stripImageMetadata,
  type SupportedImageMime,
} from './imageMetadata';

export const MAX_LISTING_PHOTOS = 3;
export const TARGET_MAX_PHOTO_MB = 0.29; // ~297 KB to stay safely under 300 KB
export const FULL_HD_MAX_DIMENSION = 1920; // Full HD 1080p max edge for crisp item photos
export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export function isSupportedImageFile(file: File): boolean {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(file.type);
}

export function formatFileSizeKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Validates, strips EXIF/GPS metadata from EVERY image (including <300 KB files),
 * and compresses an uploaded item or handover photo on the client to <= ~300 KB
 * while keeping Full HD (up to 1920px) clarity.
 */
export async function compressListingPhoto(file: File): Promise<File> {
  if (!isSupportedImageFile(file)) {
    throw new Error('Only JPG, PNG, or WebP images are supported.');
  }

  const headerBytes = await readFileBytes(file, 12);
  if (!hasValidImageMagicBytes(headerBytes, file.type)) {
    throw new Error('Invalid or corrupted JPG, PNG, or WebP image file.');
  }

  const targetMime: SupportedImageMime =
    file.type === 'image/png' ? 'image/webp' : (file.type as SupportedImageMime);

  // Always re-encode / scrub metadata segments so GPS & device EXIF never leak on small files
  const metadataStripped = await stripImageMetadata(file, targetMime, FULL_HD_MAX_DIMENSION);

  if (metadataStripped.size <= TARGET_MAX_PHOTO_MB * 1024 * 1024) {
    return metadataStripped;
  }

  const compressed = await imageCompression(metadataStripped, {
    maxSizeMB: TARGET_MAX_PHOTO_MB,
    maxWidthOrHeight: FULL_HD_MAX_DIMENSION,
    initialQuality: 0.9,
    useWebWorker: true,
    preserveExif: false,
    fileType: targetMime,
  });

  return compressed;
}
