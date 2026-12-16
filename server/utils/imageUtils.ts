import crypto from 'node:crypto';
import exifr from 'exifr';
import * as config from '../config.ts';
import * as store from '../store.ts';

export class ImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageError';
  }
}

function detectImageType(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

/**
 * Strip APP1 (EXIF/XMP) and APP2/APP13 metadata segments from a JPEG buffer
 * for privacy while preserving the compressed image payload intact.
 */
function stripJpegExif(buf: Buffer): Buffer {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return buf;
  const chunks: Buffer[] = [buf.subarray(0, 2)];
  let pos = 2;
  while (pos + 4 <= buf.length) {
    if (buf[pos] !== 0xff) {
      chunks.push(buf.subarray(pos));
      break;
    }
    const marker = buf[pos + 1];
    // Start of Scan (0xDA) or EOI (0xD9): copy remainder as-is
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(buf.subarray(pos));
      break;
    }
    // Standalone markers without length
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
      chunks.push(buf.subarray(pos, pos + 2));
      pos += 2;
      continue;
    }
    const segLen = buf.readUInt16BE(pos + 2);
    if (segLen < 2 || pos + 2 + segLen > buf.length) {
      chunks.push(buf.subarray(pos));
      break;
    }
    // Drop APP1 (EXIF/XMP: 0xE1) and COM (0xFE)
    if (marker !== 0xe1 && marker !== 0xfe) {
      chunks.push(buf.subarray(pos, pos + 2 + segLen));
    }
    pos += 2 + segLen;
  }
  return Buffer.concat(chunks);
}

/**
 * Compute a compact 64-bit hex fingerprint from the image payload for duplicate checks.
 */
export function computeFingerprint(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

export function hamming(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b) return 64;
  try {
    let x = BigInt('0x' + a) ^ BigInt('0x' + b);
    let count = 0;
    while (x > 0n) {
      count += Number(x & 1n);
      x >>= 1n;
    }
    return count;
  } catch {
    return 64;
  }
}

export async function extractTakenAt(buf: Buffer): Promise<Date | null> {
  try {
    const data = await exifr.parse(buf, ['DateTimeOriginal', 'CreateDate', 'ModifyDate']);
    if (!data) return null;
    const raw = data.DateTimeOriginal || data.CreateDate || data.ModifyDate;
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveUpload(data: Buffer): { relPath: string; photoHash: string; mime: string } {
  if (!data || data.length === 0) {
    throw new ImageError('The uploaded file is empty.');
  }
  if (data.length > config.MAX_UPLOAD_MB * 1024 * 1024) {
    throw new ImageError(`Photo is larger than ${config.MAX_UPLOAD_MB} MB. Please upload a smaller image.`);
  }
  const detected = detectImageType(data);
  if (!detected) {
    throw new ImageError("That file isn't a readable JPG/PNG/WEBP photo.");
  }
  if (data.length < 128) {
    throw new ImageError('The photo is too small to analyse. Please upload a clearer image.');
  }
  const cleaned = detected.ext === 'jpg' ? stripJpegExif(data) : data;
  const photoHash = computeFingerprint(cleaned);
  const filename = `report_${crypto.randomBytes(6).toString('hex')}.${detected.ext}`;
  const relPath = store.savePhotoBuffer(filename, cleaned, detected.mime);
  return { relPath, photoHash, mime: detected.mime };
}

export function removePhoto(photoPath: string | null | undefined): void {
  store.removePhotoBuffer(photoPath);
}
