import crypto from 'node:crypto';
import exifr from 'exifr';
import sharp, { type OverlayOptions } from 'sharp';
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

export async function extractGps(buf: Buffer): Promise<{ latitude: number; longitude: number } | null> {
  try {
    const gps = await exifr.gps(buf);
    if (!gps) return null;
    const { latitude, longitude } = gps;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    if (latitude === 0 && longitude === 0) return null;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    return { latitude, longitude };
  } catch {
    return null;
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function stampPhoto(
  data: Buffer,
  details: {
    address: string;
    latitude: number;
    longitude: number;
    takenAt: string;
    heading: number | null;
    mapImage: Buffer | null;
  },
): Promise<Buffer> {
  const image = sharp(data).rotate();
  const inputMetadata = await image.metadata();
  if (!inputMetadata.width || !inputMetadata.height) {
    throw new ImageError('The photo dimensions could not be read.');
  }
  if (
    inputMetadata.width > 20_000 ||
    inputMetadata.height > 20_000 ||
    inputMetadata.width * inputMetadata.height > 40_000_000
  ) {
    throw new ImageError('The photo dimensions are too large to process safely.');
  }
  const { data: oriented, info } = await image.toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const scale = Math.max(1, width / 1000);
  const padding = Math.round(12 * scale);
  const lineHeight = Math.round(18 * scale);
  const mapWidth = details.mapImage ? Math.min(Math.round(150 * scale), Math.floor(width * 0.24)) : 0;
  const mapHeight = details.mapImage ? Math.round(mapWidth * 0.64) : 0;
  const panelHeight = Math.max(lineHeight * 3 + padding * 2, mapHeight + padding * 2);
  const address = escapeXml(details.address.slice(0, Math.max(24, Math.floor(width / (8 * scale)))));
  const coords = `${details.latitude.toFixed(6)}, ${details.longitude.toFixed(6)}`;
  const time = escapeXml(
    `${details.takenAt}${details.heading === null ? '' : ` · heading ${details.heading}°`}`,
  );
  const textWidth = width - mapWidth - padding * (mapWidth ? 3 : 2);
  const svg = Buffer.from(
    `<svg width="${width}" height="${panelHeight}" xmlns="http://www.w3.org/2000/svg">` +
      `<rect width="100%" height="100%" fill="rgba(2,12,22,0.82)"/>` +
      `<g fill="#fff" font-family="Arial,sans-serif">` +
      `<text x="${padding}" y="${padding + lineHeight}" font-size="${14 * scale}" font-weight="600" textLength="${textWidth}" lengthAdjust="spacingAndGlyphs">${address}</text>` +
      `<text x="${padding}" y="${padding + lineHeight * 2}" font-size="${12 * scale}">${escapeXml(coords)}</text>` +
      `<text x="${padding}" y="${padding + lineHeight * 3}" font-size="${12 * scale}">${time}</text>` +
      `</g></svg>`,
  );
  const overlays: OverlayOptions[] = [
    { input: svg, left: 0, top: height - panelHeight },
  ];
  if (details.mapImage && mapWidth > 0) {
    const map = await sharp(details.mapImage).resize(mapWidth, mapHeight).png().toBuffer();
    overlays.push({
      input: map,
      left: width - mapWidth - padding,
      top: height - panelHeight + Math.floor((panelHeight - mapHeight) / 2),
    });
  }
  return sharp(oriented).composite(overlays).jpeg({ quality: 90 }).toBuffer();
}

export function validateUpload(data: Buffer): void {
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
}

export function saveUpload(data: Buffer): { relPath: string; photoHash: string; mime: string } {
  validateUpload(data);
  const detected = detectImageType(data)!;
  const cleaned = detected.ext === 'jpg' ? stripJpegExif(data) : data;
  const photoHash = computeFingerprint(cleaned);
  const filename = `report_${crypto.randomBytes(6).toString('hex')}.${detected.ext}`;
  const relPath = store.savePhotoBuffer(filename, cleaned, detected.mime);
  return { relPath, photoHash, mime: detected.mime };
}

export function removePhoto(photoPath: string | null | undefined): void {
  store.removePhotoBuffer(photoPath);
}
