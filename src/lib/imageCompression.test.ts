import { describe, expect, it } from 'vitest';
import { compressListingPhoto, FULL_HD_MAX_DIMENSION } from './imageCompression';
import { readFileBytes, stripJpegMetadataSegments } from './imageMetadata';

function buildMinimalJpegWithExif(): Uint8Array {
  // SOI + APP0 (JFIF) + APP1 (EXIF/GPS payload) + SOS + payload + EOI
  const exifPayload = new TextEncoder().encode('Exif\0\0GPSLat26.77N');
  const app1Length = exifPayload.length + 2;
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46, // APP0 JFIF
    0xff, 0xe1, (app1Length >> 8) & 0xff, app1Length & 0xff, ...exifPayload, // APP1 EXIF/GPS
    0xff, 0xda, 0x00, 0x04, 0x01, 0x02, // SOS
    0xff, 0xd9, // EOI
  ]);
}

describe('compressListingPhoto metadata & MIME security', () => {
  it('strips APP1 EXIF/GPS segments even on small <300 KB JPEGs', async () => {
    const rawBytes = buildMinimalJpegWithExif();
    const smallPhoto = new File([new Uint8Array(rawBytes)], 'calculator.jpg', {
      type: 'image/jpeg',
    });

    const sanitized = await compressListingPhoto(smallPhoto);
    const outBytes = await readFileBytes(sanitized);
    const outText = new TextDecoder().decode(outBytes);

    expect(outText).not.toContain('Exif');
    expect(outText).not.toContain('GPSLat26.77N');
    expect(outBytes[0]).toBe(0xff);
    expect(outBytes[1]).toBe(0xd8);
  });

  it('rejects disguised non-image payloads even when extension/type says JPEG', async () => {
    const fakeJpg = new File(['<html><script>alert(1)</script></html>'], 'hack.jpg', {
      type: 'image/jpeg',
    });

    await expect(compressListingPhoto(fakeJpg)).rejects.toThrow(/Invalid or corrupted/i);
  });

  it('stripJpegMetadataSegments removes APP1..APP15 and COM while preserving SOS scan', () => {
    const clean = stripJpegMetadataSegments(buildMinimalJpegWithExif());
    expect(Array.from(clean)).not.toContain(0xe1);
    expect(clean[clean.length - 2]).toBe(0xff);
    expect(clean[clean.length - 1]).toBe(0xd9);
    expect(FULL_HD_MAX_DIMENSION).toBe(1920);
  });
});
