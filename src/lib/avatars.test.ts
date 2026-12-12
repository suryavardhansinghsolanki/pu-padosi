import { describe, expect, it } from 'vitest';
import { compressAvatarImage, hasValidJpgOrPngMagicBytes, validateAvatarFile } from './avatars';
import { readFileBytes } from './imageMetadata';

describe('avatar file security validation', () => {
  it('validates real JPEG and PNG magic bytes and rejects spoofed headers', () => {
    const jpgHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const svgHeader = new TextEncoder().encode('<svg onload="alert(1)">');

    expect(hasValidJpgOrPngMagicBytes(jpgHeader, 'image/jpeg')).toBe(true);
    expect(hasValidJpgOrPngMagicBytes(pngHeader, 'image/png')).toBe(true);
    expect(hasValidJpgOrPngMagicBytes(svgHeader, 'image/jpeg')).toBe(false);
    expect(hasValidJpgOrPngMagicBytes(svgHeader, 'image/png')).toBe(false);
    expect(hasValidJpgOrPngMagicBytes(jpgHeader, 'image/webp')).toBe(false);
  });

  it('rejects non-JPG/PNG MIME types and disguised files', async () => {
    const webp = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], 'pic.webp', {
      type: 'image/webp',
    });
    await expect(validateAvatarFile(webp)).rejects.toThrow(/Only JPG and PNG/i);

    const disguised = new File(['<script>alert(1)</script>'], 'evil.jpg', {
      type: 'image/jpeg',
    });
    await expect(validateAvatarFile(disguised)).rejects.toThrow(/Invalid or corrupted/i);
  });

  it('strips EXIF/GPS metadata even on small <=250 KB avatars', async () => {
    const exif = new TextEncoder().encode('Exif\0\0HostelGPS');
    const app1Len = exif.length + 2;
    const raw = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...exif,
      0xff, 0xda, 0x00, 0x02,
      0xff, 0xd9,
    ]);
    const smallAvatar = new File([raw], 'avatar.jpg', { type: 'image/jpeg' });
    const sanitized = await compressAvatarImage(smallAvatar);
    const outText = new TextDecoder().decode(await readFileBytes(sanitized));
    expect(outText).not.toContain('HostelGPS');
  });
});
