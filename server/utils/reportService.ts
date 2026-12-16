import type { ModelStatus, ReportStatus, Severity, SubmitReportResult } from '../../src/types.ts';
import * as config from '../config.ts';
import * as store from '../store.ts';
import { dispatchNotifications, getActiveAlerts } from './alertUtils.ts';
import {
  decideStatus,
  distanceFromPilotKm,
  fmtCoords,
  fmtLocal,
  getRainfall,
  manualRainfall,
  nowUtc,
  outsidePilotArea,
  parseTs,
  toIso,
  validCoordinates,
} from './helpers.ts';
import { hotspotForReport, refreshHotspotsAndScores } from './hotspotUtils.ts';
import * as imageUtils from './imageUtils.ts';
import { classifyWithMobileNet, getMobileNetWorkerStatus } from './modelWorker.ts';
import { classifyFloodImage, type VisionPrediction } from './visionClassifier.ts';

export const AUTO_RAIN = 'Auto (live from Open-Meteo)';

export class ReportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReportError';
  }
}

export function getModelStatus(): ModelStatus {
  const configured = (process.env.AQUASIGHT_BACKEND || '').trim().toLowerCase();
  if (configured === 'none') {
    return {
      backend: 'none',
      name: 'Manual verification mode',
      ready: false,
      metrics: {},
    };
  }
  const model = getMobileNetWorkerStatus();
  if (model.ready) {
    return {
      backend: 'ensemble',
      name: 'MobileNetV2 + Hydro-Vision Ensemble',
      ready: true,
      metrics: {},
    };
  }
  return {
    backend: 'hydro-vision',
    name: model.loading
      ? 'Hydro-Vision (MobileNetV2 loading)'
      : model.unavailableReason
        ? 'Hydro-Vision (MobileNetV2 unavailable)'
        : 'Hydro-Vision Pixel CV Engine',
    ready: true,
    metrics: {},
  };
}

function combinePredictions(
  hydro: VisionPrediction,
  mobileNet: Awaited<ReturnType<typeof classifyWithMobileNet>>,
): VisionPrediction {
  const floodProbability = (hydro.flood_probability + mobileNet.flood_probability) / 2;
  if (hydro.label !== mobileNet.label) {
    return {
      label: 'Unknown',
      confidence: 0,
      flood_probability: floodProbability,
      backend: 'ensemble',
      message:
        `MobileNetV2 and Hydro-Vision disagree ` +
        `(MobileNetV2 ${Math.round(mobileNet.flood_probability * 100)}%, ` +
        `Hydro-Vision ${Math.round(hydro.flood_probability * 100)}%); routed to manual review.`,
      diagnostics: hydro.diagnostics,
    };
  }

  const confidence = hydro.label === 'Flood' ? floodProbability : 1 - floodProbability;
  return {
    label: hydro.label,
    confidence: Math.round(confidence * 10000) / 10000,
    flood_probability: Math.round(floodProbability * 10000) / 10000,
    backend: 'ensemble',
    message:
      `MobileNetV2 + Hydro-Vision agree: ${hydro.label} ` +
      `(MobileNetV2 ${Math.round(mobileNet.flood_probability * 100)}%, ` +
      `Hydro-Vision ${Math.round(hydro.flood_probability * 100)}%).`,
    diagnostics: hydro.diagnostics,
  };
}

export async function submitReport(params: {
  photoBytes: Buffer;
  latitude: number;
  longitude: number;
  severity: Severity;
  description?: string;
  landmark?: string;
  rainfallChoice?: string;
  rainfallOverrideMm?: number | null;
  requestCorrection?: boolean;
  correctionNote?: string;
  exifTakenAtIso?: string | null;
  now?: Date;
  isDemo?: boolean;
}): Promise<SubmitReportResult> {
  const now = params.now || nowUtc();
  if (!params.photoBytes || params.photoBytes.length === 0) {
    throw new ReportError('Please upload a photo of the flooding — it is required.');
  }
  if (
    params.latitude === undefined ||
    params.latitude === null ||
    params.longitude === undefined ||
    params.longitude === null ||
    !validCoordinates(params.latitude, params.longitude)
  ) {
    throw new ReportError(
      'Please set a valid location (latitude/longitude). Tap the map or enter coordinates.',
    );
  }
  if (!(params.severity in config.SEVERITY_SCORE)) {
    throw new ReportError('Please choose a severity: Low, Medium or High.');
  }

  const description = (params.description || '').trim().slice(0, config.MAX_DESCRIPTION_CHARS);
  const landmark = (params.landmark || '').trim().slice(0, config.MAX_LANDMARK_CHARS);
  const correctionNote = (params.correctionNote || '').trim().slice(0, config.MAX_DESCRIPTION_CHARS);
  const latitude = Number(params.latitude);
  const longitude = Number(params.longitude);

  let rainfallOverrideMm: number | null = null;
  if (params.rainfallOverrideMm !== undefined && params.rainfallOverrideMm !== null) {
    rainfallOverrideMm = Number(params.rainfallOverrideMm);
    if (!Number.isFinite(rainfallOverrideMm)) {
      throw new ReportError('Manual rainfall must be a number in mm/hr.');
    }
    if (rainfallOverrideMm < 0 || rainfallOverrideMm > 300) {
      throw new ReportError('Manual rainfall must be between 0 and 300 mm/hr.');
    }
  }

  let saved: { relPath: string; photoHash: string; mime: string };
  try {
    saved = imageUtils.saveUpload(params.photoBytes);
  } catch (err) {
    throw new ReportError(err instanceof Error ? err.message : 'Invalid photo upload.');
  }

  const flags: string[] = [];
  if (outsidePilotArea(latitude, longitude)) {
    flags.push(
      `Location is ${distanceFromPilotKm(latitude, longitude).toFixed(0)} km from the pilot area (${config.PILOT_NAME}).`,
    );
  }
  const taken =
    (await imageUtils.extractTakenAt(params.photoBytes)) ||
    (params.exifTakenAtIso ? parseTs(params.exifTakenAtIso) : null);
  if (taken && now.getTime() - taken.getTime() > config.STALE_PHOTO_HOURS * 3600_000) {
    const hrs = Math.round((now.getTime() - taken.getTime()) / 3600_000);
    flags.push(`Photo was taken ${hrs} h ago, not just now.`);
  }
  const since = toIso(new Date(now.getTime() - config.DUPLICATE_PHOTO_LOOKBACK_H * 3600_000));
  for (const old of store.fetchReports({ sinceIso: since })) {
    if (
      old.photo_hash &&
      imageUtils.hamming(old.photo_hash, saved.photoHash) <= config.DUPLICATE_PHOTO_HAMMING
    ) {
      flags.push(`This photo looks identical to report #${old.report_id}.`);
      break;
    }
  }

  let pred: VisionPrediction;
  if ((process.env.AQUASIGHT_BACKEND || '').trim().toLowerCase() === 'none') {
    pred = {
      label: 'Unknown',
      confidence: 0,
      flood_probability: 0,
      backend: 'none',
      message: 'Automatic classifier disabled — routed to manual review.',
    };
  } else {
    const hydro = classifyFloodImage(params.photoBytes);
    try {
      pred = combinePredictions(hydro, await classifyWithMobileNet(params.photoBytes));
    } catch (error) {
      console.error(
        'MobileNetV2 inference failed; continuing with Hydro-Vision.',
        error instanceof Error ? error.message : error,
      );
      pred = {
        ...hydro,
        message: `${hydro.message} MobileNetV2 unavailable for this report; Hydro-Vision fallback used.`,
      };
    }
  }
  let status: ReportStatus;
  let reasons: string[];
  if (pred.backend === 'ensemble' && pred.label === 'Unknown') {
    status = 'Needs Review';
    reasons = ['MobileNetV2 and Hydro-Vision disagree — manual review required.', ...flags];
  } else {
    [status, reasons] = decideStatus(pred.label, pred.confidence, flags);
  }
  if (pred.message) reasons.push(pred.message);

  let rainMm: number | null;
  let rainSrc: string;
  if (rainfallOverrideMm !== null) {
    rainMm = rainfallOverrideMm;
    rainSrc = 'manual';
  } else if (params.rainfallChoice && params.rainfallChoice !== AUTO_RAIN) {
    rainMm = manualRainfall(params.rainfallChoice);
    rainSrc = 'manual';
  } else {
    const w = await getRainfall(latitude, longitude);
    rainMm = w.rainfall_mm;
    rainSrc = w.source;
  }

  const reportData: store.InsertReportInput = {
    photo_path: saved.relPath,
    photo_hash: saved.photoHash,
    latitude,
    longitude,
    severity: params.severity,
    description,
    landmark,
    timestamp: toIso(now),
    ai_prediction: pred.label,
    ai_confidence: Math.round(pred.confidence * 10000) / 10000,
    ai_backend: pred.backend,
    report_status: status,
    review_note: reasons.join(' '),
    rainfall_mm: rainMm,
    rainfall_source: rainSrc,
    is_demo: params.isDemo ? 1 : 0,
  };

  let correctionRequest: store.CorrectionRequestInput | null = null;
  if (params.requestCorrection) {
    const location = landmark || fmtCoords(latitude, longitude);
    correctionRequest = {
      recipient: config.CORRECTION_DEPARTMENT_EMAIL,
      subject: 'AquaSight correction review request',
      body:
        'A citizen requested a correction review for this flood report.\n\n' +
        `Location: ${location}\n` +
        `Coordinates: ${fmtCoords(latitude, longitude)}\n` +
        `Submitted: ${fmtLocal(toIso(now))}\n` +
        `Severity: ${params.severity}\n` +
        `Description: ${description || 'No description provided.'}\n\n` +
        `Correction request: ${correctionNote || 'Please review the attached report and correct the relevant record if appropriate.'}\n\n` +
        'The attached PDF contains the submitted photograph and full report details.',
      request_note: correctionNote,
      created_at: toIso(now),
    };
  }

  const reportId = store.insertReport(reportData, correctionRequest);
  const emailRecord = store
    .emailLogForReport(reportId)
    .find((entry) => entry.request_type === 'correction');
  const hotspots = refreshHotspotsAndScores(now);
  const alerts = getActiveAlerts(hotspots);
  const notifications = await dispatchNotifications(alerts);
  const report = store.getReport(reportId)!;

  return {
    report,
    prediction: pred,
    status,
    reasons,
    hotspot: hotspotForReport(hotspots, reportId),
    alerts,
    notifications,
    email_request: emailRecord
      ? { email_id: emailRecord.email_id, status: emailRecord.request_status }
      : null,
  };
}
