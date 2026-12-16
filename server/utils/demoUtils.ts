import zlib from 'node:zlib';
import type { ReportStatus, Severity } from '../../src/types.ts';
import * as config from '../config.ts';
import * as store from '../store.ts';
import { nowUtc, toIso } from './helpers.ts';
import { refreshHotspotsAndScores } from './hotspotUtils.ts';
import { computeFingerprint } from './imageUtils.ts';

const M_PER_DEG_LAT = 111_320.0;

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function makeDemoPng(seed: number, flooded: boolean): Buffer {
  const width = 320;
  const height = 200;
  const raw = Buffer.alloc(height * (1 + width * 3));

  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0; // filter type 0
    const t = y / height;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3;
      let r: number;
      let g: number;
      let b: number;
      if (t < 0.38) {
        r = Math.round(135 + 50 * t);
        g = Math.round(175 + 40 * t);
        b = Math.round(215 - 20 * t);
        // simple building blocks
        const blk = Math.floor((x + seed * 17) / 48);
        const bh = 0.16 + ((blk * 37 + seed * 13) % 18) / 100;
        if (t > 0.38 - bh && (x + seed * 11) % 48 < 34) {
          r = 55;
          g = 70;
          b = 85;
        }
      } else if (flooded) {
        const ripple = Math.sin((x + seed * 29) * 0.09 + y * 0.35) > 0.72 ? 25 : 0;
        r = Math.min(255, Math.round(70 + 40 * t) + ripple);
        g = Math.min(255, Math.round(105 + 35 * t) + ripple);
        b = Math.min(255, Math.round(125 + 15 * t) + ripple);
      } else {
        const val = Math.round(80 + 30 * t);
        r = val;
        g = val;
        b = val;
      }
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

type DemoTuple = [number, number, Severity, number, number, ReportStatus, string, number, string | null];

export function loadDemoScenario(now?: Date): number {
  const refNow = now || nowUtc();
  const lat0 = config.DEFAULT_LAT;
  const lon0 = config.DEFAULT_LON;
  const off = (northM: number, eastM: number): [number, number] => [
    lat0 + northM / M_PER_DEG_LAT,
    lon0 + eastM / (M_PER_DEG_LAT * 0.974),
  ];

  const plan: DemoTuple[] = [
    [0, 0, 'High', 38, 10.0, 'Verified', 'Flood', 0.93, 'Near the main gate'],
    [22, 18, 'High', 29, 10.0, 'Verified', 'Flood', 0.88, null],
    [-30, 25, 'Medium', 21, 10.0, 'Verified', 'Flood', 0.81, null],
    [35, -20, 'High', 12, 10.0, 'Verified', 'Flood', 0.90, null],
    [420, 310, 'Medium', 25, 5.0, 'Verified', 'Flood', 0.84, 'Library road junction'],
    [445, 335, 'Medium', 14, 5.0, 'Verified', 'Flood', 0.76, null],
    [-520, -380, 'Low', 17, 1.0, 'Verified', 'Flood', 0.79, 'Hostel lane'],
    [230, -540, 'Medium', 9, 5.0, 'Needs Review', 'Flood', 0.58, 'Canteen back road'],
    [-210, 520, 'Low', 6, 1.0, 'Rejected', 'Non-Flood', 0.91, 'Sports ground'],
  ];

  let created = 0;
  for (let i = 0; i < plan.length; i++) {
    const [n, e, sev, mins, rain, status, pred, conf, lm] = plan[i];
    const [lat, lon] = off(n, e);
    const png = makeDemoPng(i + 1, pred === 'Flood');
    const filename = `demo_${Date.now()}_${i}.png`;
    const photoPath = store.savePhotoBuffer(filename, png, 'image/png');
    const photoHash = computeFingerprint(png);
    const ts = new Date(refNow.getTime() - mins * 60_000);
    store.insertReport({
      photo_path: photoPath,
      photo_hash: photoHash,
      latitude: lat,
      longitude: lon,
      severity: sev,
      description: '[DEMO] sample report',
      landmark: lm || '',
      timestamp: toIso(ts),
      ai_prediction: pred,
      ai_confidence: conf,
      ai_backend: 'demo-seed',
      report_status: status,
      review_note: 'Demo data.',
      rainfall_mm: rain,
      rainfall_source: 'manual',
      is_demo: 1,
    });
    created++;
  }
  refreshHotspotsAndScores(refNow);
  return created;
}

export function clearDemoData(): void {
  const paths = store.deleteDemoReports();
  for (const p of paths) {
    store.removePhotoBuffer(p);
  }
  refreshHotspotsAndScores();
}
