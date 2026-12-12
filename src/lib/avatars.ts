import imageCompression from 'browser-image-compression';
import { hasValidImageMagicBytes, readFileBytes, stripImageMetadata } from './imageMetadata';
import { requireSupabase, supabase } from './supabase';

export const ALLOWED_AVATAR_MIME_TYPES = ['image/jpeg', 'image/png'] as const;
const ALLOWED_AVATAR_EXTENSIONS = /\.(jpe?g|png)$/i;

/**
 * Verifies magic bytes so disguised files (e.g. SVG/HTML renamed to .jpg/.png) are rejected.
 */
export function hasValidJpgOrPngMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType !== 'image/jpeg' && mimeType !== 'image/png') return false;
  return hasValidImageMagicBytes(bytes, mimeType);
}

export async function validateAvatarFile(file: File): Promise<'image/jpeg' | 'image/png'> {
  if (!(ALLOWED_AVATAR_MIME_TYPES as readonly string[]).includes(file.type)) {
    throw new Error('Only JPG and PNG profile pictures are allowed.');
  }
  if (!ALLOWED_AVATAR_EXTENSIONS.test(file.name)) {
    throw new Error('File must have a .jpg, .jpeg, or .png extension.');
  }

  const bytes = await readFileBytes(file, 8);
  if (!hasValidJpgOrPngMagicBytes(bytes, file.type)) {
    throw new Error('Invalid or corrupted JPG/PNG image file.');
  }

  return file.type as 'image/jpeg' | 'image/png';
}

export async function compressAvatarImage(file: File): Promise<File> {
  const verifiedMime = await validateAvatarFile(file);
  const metadataStripped = await stripImageMetadata(file, verifiedMime, 512);
  if (metadataStripped.size <= 250 * 1024) {
    return metadataStripped;
  }

  return imageCompression(metadataStripped, {
    maxSizeMB: 0.25,
    maxWidthOrHeight: 512,
    useWebWorker: true,
    preserveExif: false,
    fileType: verifiedMime,
  });
}

export async function resolveAvatarUrl(
  avatarPath: string | null | undefined,
): Promise<string | null> {
  if (!supabase || !avatarPath) return null;
  const { data, error } = await supabase.storage
    .from('avatar-photos')
    .createSignedUrl(avatarPath, 3600);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function uploadMyAvatar(
  userId: string,
  rawFile: File,
  previousPath?: string | null,
): Promise<{ avatarPath: string; signedUrl: string | null }> {
  const client = requireSupabase();
  const compressed = await compressAvatarImage(rawFile);
  const ext = compressed.type === 'image/png' ? 'png' : 'jpg';
  const newPath = `${userId}/avatar-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

  const { error: uploadErr } = await client.storage
    .from('avatar-photos')
    .upload(newPath, compressed, {
      contentType: compressed.type,
      upsert: false,
    });
  if (uploadErr) throw new Error(uploadErr.message);

  try {
    const { error: rpcErr } = await client.rpc('update_my_avatar', {
      p_avatar_path: newPath,
    });
    if (rpcErr) throw new Error(rpcErr.message);

    if (previousPath && previousPath !== newPath) {
      await client.storage.from('avatar-photos').remove([previousPath]);
    }

    const signedUrl = await resolveAvatarUrl(newPath);
    return { avatarPath: newPath, signedUrl };
  } catch (err) {
    await client.storage.from('avatar-photos').remove([newPath]);
    throw err;
  }
}

export async function removeMyAvatar(previousPath?: string | null): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('update_my_avatar', { p_avatar_path: null });
  if (error) throw new Error(error.message);
  if (previousPath) {
    await client.storage.from('avatar-photos').remove([previousPath]);
  }
}
