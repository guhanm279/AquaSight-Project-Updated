import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import type { VisionDiagnostics } from '../../src/types.ts';

interface DecodedRgb {
  width: number;
  height: number;
  rgba: Uint8Array;
}

const TARGET = 112;

function decodeImageBuffer(buf: Buffer): DecodedRgb | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    try {
      const decoded = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, tolerantDecoding: true });
      if (decoded.width > 0 && decoded.height > 0) {
        return { width: decoded.width, height: decoded.height, rgba: decoded.data };
      }
    } catch {
      return null;
    }
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    try {
      const parsed = PNG.sync.read(buf);
      if (parsed.width > 0 && parsed.height > 0) {
        return {
          width: parsed.width,
          height: parsed.height,
          rgba: new Uint8Array(parsed.data),
        };
      }
    } catch {
      return null;
    }
  }
  return null;
}

function downsampleToGrid(img: DecodedRgb, size: number): {
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  lum: Float32Array;
  sat: Float32Array;
  hue: Float32Array;
} {
  const n = size * size;
  const r = new Float32Array(n);
  const g = new Float32Array(n);
  const b = new Float32Array(n);
  const lum = new Float32Array(n);
  const sat = new Float32Array(n);
  const hue = new Float32Array(n);

  // Average a 2x2 neighborhood per cell when source image is larger than grid to reduce aliasing
  const stepY = Math.max(1, Math.floor(img.height / size));
  const stepX = Math.max(1, Math.floor(img.width / size));
  const sampleOffsets =
    stepX >= 2 && stepY >= 2
      ? [
          [0.25, 0.25],
          [0.75, 0.25],
          [0.25, 0.75],
          [0.75, 0.75],
        ]
      : [[0.5, 0.5]];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rv = 0;
      let gv = 0;
      let bv = 0;
      for (const [ox, oy] of sampleOffsets) {
        const sy = Math.min(img.height - 1, Math.floor(((y + oy) * img.height) / size));
        const sx = Math.min(img.width - 1, Math.floor(((x + ox) * img.width) / size));
        const srcIdx = (sy * img.width + sx) * 4;
        rv += img.rgba[srcIdx];
        gv += img.rgba[srcIdx + 1];
        bv += img.rgba[srcIdx + 2];
      }
      rv /= sampleOffsets.length;
      gv /= sampleOffsets.length;
      bv /= sampleOffsets.length;

      const dstIdx = y * size + x;
      r[dstIdx] = rv;
      g[dstIdx] = gv;
      b[dstIdx] = bv;
      lum[dstIdx] = 0.299 * rv + 0.587 * gv + 0.114 * bv;

      const rn = rv / 255;
      const gn = gv / 255;
      const bn = bv / 255;
      const max = Math.max(rn, gn, bn);
      const min = Math.min(rn, gn, bn);
      const d = max - min;
      sat[dstIdx] = max === 0 ? 0 : d / max;

      let h = 0;
      if (d > 1e-5) {
        if (max === rn) h = ((gn - bn) / d) % 6;
        else if (max === gn) h = (bn - rn) / d + 2;
        else h = (rn - gn) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
      }
      hue[dstIdx] = h;
    }
  }
  return { r, g, b, lum, sat, hue };
}

function isWaterCandidatePixel(
  rv: number,
  gv: number,
  bv: number,
  l: number,
  s: number,
  h: number,
): boolean {
  // 1. Muddy / silty / ochre-brown / olive urban street floodwater
  const isMuddy =
    l >= 42 &&
    l <= 205 &&
    s >= 0.09 &&
    s <= 0.56 &&
    ((h >= 18 && h <= 68 && rv >= bv + 4) || (h >= 165 && h <= 235 && bv >= rv - 4));

  // 2. Overcast sky-reflecting sheet water (cool-grey / bright slate / cyan sheen)
  const isSheetReflection =
    l >= 122 &&
    l <= 242 &&
    s <= 0.25 &&
    bv >= rv - 6 &&
    Math.abs(rv - gv) <= 24;

  // 3. Dark turbid puddle / deep urban water with noticeable cool or olive cast (excludes achromatic dry asphalt)
  const isDeepWater =
    l >= 34 &&
    l <= 118 &&
    s >= 0.08 &&
    s <= 0.42 &&
    (bv - rv >= 6 || (gv - rv >= 4 && gv >= bv - 4));

  return isMuddy || isSheetReflection || isDeepWater;
}

export interface VisionPrediction {
  label: 'Flood' | 'Non-Flood' | 'Unknown';
  confidence: number;
  flood_probability: number;
  backend: 'keras' | 'ensemble' | 'hydro-vision' | 'none';
  message: string;
  diagnostics?: VisionDiagnostics;
}

export function classifyFloodImage(buf: Buffer): VisionPrediction {
  const decoded = decodeImageBuffer(buf);
  if (!decoded) {
    return {
      label: 'Unknown',
      confidence: 0,
      flood_probability: 0,
      backend: 'none',
      message: 'Image format could not be decoded for pixel analysis — routed to manual review.',
    };
  }

  const S = TARGET;
  const { r, g, b, lum, sat, hue } = downsampleToGrid(decoded, S);

  // Per-pixel local gradient magnitude + micro-grain sign reversals
  const grad = new Float32Array(S * S);
  let lowerDxSum = 0;
  let lowerDySum = 0;
  let lowerGradCount = 0;
  let lowerSignReversals = 0;
  let lowerSeqPairs = 0;

  for (let y = 1; y < S - 1; y++) {
    let prevDiff = 0;
    for (let x = 1; x < S - 1; x++) {
      const idx = y * S + x;
      const dxSigned = (lum[idx + 1] - lum[idx - 1]) * 0.5;
      const dx = Math.abs(dxSigned);
      const dy = Math.abs(lum[idx + S] - lum[idx - S]) * 0.5;
      grad[idx] = Math.hypot(dx, dy);
      if (y >= Math.floor(S * 0.44)) {
        lowerDxSum += dx;
        lowerDySum += dy;
        lowerGradCount++;
        if (Math.abs(dxSigned) > 2.2) {
          if (prevDiff !== 0 && prevDiff * dxSigned < 0) {
            lowerSignReversals++;
          }
          lowerSeqPairs++;
          prevDiff = dxSigned;
        }
      }
    }
  }

  // Water candidate coverage across top vs lower frame + dry matte pavement detection
  let topWater = 0;
  let topCount = 0;
  let topBrightUniform = 0;
  let lowerWater = 0;
  let lowerMuddy = 0;
  let lowerCount = 0;
  let lowerGreen = 0;
  let lowerWarmBright = 0;
  let lowerMatteGrey = 0;
  let lowerSpecular = 0;
  let lowerDarkRefl = 0;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = y * S + x;
      const isCand =
        isWaterCandidatePixel(r[idx], g[idx], b[idx], lum[idx], sat[idx], hue[idx]) &&
        grad[idx] < 22;

      if (y < Math.floor(S * 0.32)) {
        topCount++;
        if (isCand) topWater++;
        if (lum[idx] > 175 && sat[idx] < 0.22 && grad[idx] < 10) topBrightUniform++;
      } else if (y >= Math.floor(S * 0.45)) {
        lowerCount++;
        if (isCand) lowerWater++;
        if (
          lum[idx] >= 42 &&
          lum[idx] <= 200 &&
          sat[idx] >= 0.1 &&
          hue[idx] >= 18 &&
          hue[idx] <= 68
        ) {
          lowerMuddy++;
        }
        if (hue[idx] >= 75 && hue[idx] <= 162 && sat[idx] > 0.26 && lum[idx] > 38) {
          lowerGreen++;
        }
        if ((hue[idx] < 18 || hue[idx] > 330) && sat[idx] > 0.4 && lum[idx] > 65) {
          lowerWarmBright++;
        }
        if (lum[idx] >= 45 && lum[idx] <= 135 && sat[idx] < 0.08 && Math.abs(b[idx] - r[idx]) <= 6) {
          lowerMatteGrey++;
        }
        if (lum[idx] >= 185 && sat[idx] <= 0.2) lowerSpecular++;
        if (lum[idx] <= 80) lowerDarkRefl++;
      }
    }
  }

  const topWaterFrac = topWater / Math.max(1, topCount);
  const topSkyFrac = topBrightUniform / Math.max(1, topCount);
  const lowerWaterFrac = lowerWater / Math.max(1, lowerCount);
  const lowerMuddyFrac = lowerMuddy / Math.max(1, lowerCount);
  const lowerGreenFrac = lowerGreen / Math.max(1, lowerCount);
  const lowerWarmFrac = lowerWarmBright / Math.max(1, lowerCount);
  const lowerMatteGreyFrac = lowerMatteGrey / Math.max(1, lowerCount);
  const grainRate = lowerSignReversals / Math.max(12, lowerSeqPairs);
  const hasSpecularContrast =
    lowerSpecular / Math.max(1, lowerCount) > 0.04 &&
    lowerDarkRefl / Math.max(1, lowerCount) > 0.08;

  // 8x8 block smoothness analysis
  const blockSize = 8;
  const blocksPerSide = Math.floor(S / blockSize);
  let lowerFlatBlocks = 0;
  let lowerBlocksTotal = 0;
  let lowerRoughBlocks = 0;
  let upperStdSum = 0;
  let upperBlocksTotal = 0;

  for (let by = 0; by < blocksPerSide; by++) {
    for (let bx = 0; bx < blocksPerSide; bx++) {
      let sum = 0;
      let sumSq = 0;
      const count = blockSize * blockSize;
      for (let py = 0; py < blockSize; py++) {
        for (let px = 0; px < blockSize; px++) {
          const v = lum[(by * blockSize + py) * S + (bx * blockSize + px)];
          sum += v;
          sumSq += v * v;
        }
      }
      const mean = sum / count;
      const variance = Math.max(0, sumSq / count - mean * mean);
      const std = Math.sqrt(variance);

      if (by >= Math.floor(blocksPerSide * 0.48)) {
        lowerBlocksTotal++;
        if (std < 11.5) lowerFlatBlocks++;
        if (std >= 14 && std <= 42) lowerRoughBlocks++;
      } else if (by < Math.floor(blocksPerSide * 0.38)) {
        upperBlocksTotal++;
        upperStdSum += std;
      }
    }
  }

  const lowerSmoothRatio = lowerFlatBlocks / Math.max(1, lowerBlocksTotal);
  const lowerRoughRatio = lowerRoughBlocks / Math.max(1, lowerBlocksTotal);
  const upperDetail = upperStdSum / Math.max(1, upperBlocksTotal);

  // Horizontal ripple anisotropy (>1 means horizontal ripples/lines dominate vertical edges)
  const anisotropy =
    (lowerDySum / Math.max(1, lowerGradCount)) /
    Math.max(0.4, lowerDxSum / Math.max(1, lowerGradCount));

  // Vertical mirror reflection correlation across horizon
  const bandRows = Math.floor(S * 0.24);
  const cols = 16;
  const upperVec: number[] = [];
  const lowerVec: number[] = [];
  const colW = Math.floor(S / cols);
  for (let row = 0; row < bandRows; row++) {
    const uy = Math.floor(S * 0.48) - row;
    const ly = Math.floor(S * 0.52) + row;
    for (let c = 0; c < cols; c++) {
      let us = 0;
      let ls = 0;
      for (let x = 0; x < colW; x++) {
        us += lum[uy * S + c * colW + x];
        ls += lum[ly * S + c * colW + x];
      }
      upperVec.push(us / colW);
      lowerVec.push(ls / colW);
    }
  }
  const uMean = upperVec.reduce((a, c) => a + c, 0) / Math.max(1, upperVec.length);
  const lMean = lowerVec.reduce((a, c) => a + c, 0) / Math.max(1, lowerVec.length);
  let num = 0;
  let denU = 0;
  let denL = 0;
  for (let i = 0; i < upperVec.length; i++) {
    const du = upperVec[i] - uMean;
    const dl = lowerVec[i] - lMean;
    num += du * dl;
    denU += du * du;
    denL += dl * dl;
  }
  const reflectionCorr =
    denU > 1 && denL > 1 ? Math.max(0, num / Math.sqrt(denU * denL)) : 0;

  // Bottom vs top water contrast (avoid penalizing tilted-down muddy closeups)
  const bottomConcentration =
    lowerMuddyFrac > 0.35
      ? Math.max(0.25, lowerWaterFrac - topSkyFrac * 0.45)
      : Math.max(0, lowerWaterFrac - topWaterFrac * 0.55);

  // Calibrated hydro-vision scoring logit
  let z = -1.75;
  z += 3.2 * lowerWaterFrac;
  z += 1.35 * bottomConcentration;
  z += 1.3 * lowerSmoothRatio;
  z += 1.2 * Math.min(1, reflectionCorr);
  z += 0.7 * Math.max(0, Math.min(1.5, anisotropy - 0.92));
  if (hasSpecularContrast && lowerWaterFrac > 0.28) z += 0.42;

  // Outdoor scene context reward (sky/buildings above + calm water below)
  if (upperDetail > 8 && lowerSmoothRatio > 0.25) {
    z += 0.45;
  }

  // Hard-negative penalties
  if (lowerGreenFrac > 0.24) z -= 2.35 * lowerGreenFrac; // grassy field / park / foliage
  if (lowerWarmFrac > 0.24) z -= 2.1 * lowerWarmFrac; // warm indoor / brick / skin
  if (lowerMatteGreyFrac > 0.42 && reflectionCorr < 0.28) z -= 1.65; // dry matte grey asphalt/concrete
  if (grainRate > 0.48 && lowerWaterFrac < 0.45) z -= 1.15 * grainRate; // grainy gravel / dry tarmac
  if (lowerRoughRatio > 0.52 && lowerWaterFrac < 0.25) z -= 1.35; // dry textured surface
  if (upperDetail < 3.5 && lowerSmoothRatio > 0.85) z -= 1.85; // blank / uniform wall or screen

  const pFlood = Math.min(0.96, Math.max(0.04, 1 / (1 + Math.exp(-z))));
  const label: 'Flood' | 'Non-Flood' = pFlood >= 0.5 ? 'Flood' : 'Non-Flood';
  const confidence = label === 'Flood' ? pFlood : 1 - pFlood;

  let signatureLabel = 'Dry / textured non-water surface';
  if (label === 'Flood') {
    if (reflectionCorr >= 0.45) signatureLabel = 'Standing sheet water with surface reflections';
    else if (anisotropy >= 1.15) signatureLabel = 'Rippled floodwater surface detected';
    else if (lowerMuddyFrac >= 0.25) signatureLabel = 'Silty / muddy street floodwater signature';
    else signatureLabel = 'Submerged / waterlogged urban surface';
  } else if (lowerGreenFrac > 0.24) {
    signatureLabel = 'Vegetated / non-flood terrain';
  } else if (lowerMatteGreyFrac > 0.42 || lowerRoughRatio > 0.48) {
    signatureLabel = 'Dry rough pavement / asphalt texture';
  } else if (lowerWarmFrac > 0.24) {
    signatureLabel = 'Indoor / non-water warm scene';
  }

  return {
    label,
    confidence: Math.round(confidence * 10000) / 10000,
    flood_probability: Math.round(pFlood * 10000) / 10000,
    backend: 'hydro-vision',
    message: `Hydro-Vision CV: ${signatureLabel} (${Math.round(lowerWaterFrac * 100)}% lower-frame water coverage).`,
    diagnostics: {
      waterCoveragePct: Math.round(lowerWaterFrac * 100),
      smoothnessPct: Math.round(lowerSmoothRatio * 100),
      reflectionScore: Math.round(reflectionCorr * 100),
      anisotropyRatio: Math.round(anisotropy * 100) / 100,
      signatureLabel,
    },
  };
}
