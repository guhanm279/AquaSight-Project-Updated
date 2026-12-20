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
  reverseGeocode,
  toIso,
  validCoordinates,
} from './helpers.ts';
import { hotspotForReport, refreshHotspotsAndScores } from './hotspotUtils.ts';
import * as imageUtils from './imageUtils.ts';
import { classifyWithMobileNet, getMobileNetWorkerStatus } from './modelWorker.ts';
import { verifyPhotoGeo } from './geoVerification.ts';
import { classifyFloodImage, type VisionPrediction } from './visionClassifier.ts';
import type { EvidencePhoto, GeoVerification } from '../../src/types.ts';

export const AUTO_RAIN = 'Auto (live from Open-Meteo)';

interface PhotoCaptureMetadata {
  source: 'camera' | 'gallery';
  latitude: number;
  longitude: number;
  takenAt: string;
  heading: number | null;
}

async function getStaticMapThumbnail(latitude: number, longitude: number): Promise<Buffer | null> {
  if (!config.LOCATIONIQ_API_KEY) return null;
  const params = new URLSearchParams({
    key: config.LOCATIONIQ_API_KEY,
    center: `${latitude},${longitude}`,
    zoom: '16',
    size: '320x200',
    markers: `icon:large-red-cutout|${latitude},${longitude}`,
  });
  try {
    const response = await fetch(
      `https://maps.locationiq.com/v3/staticmap?${params.toString()}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok || !(response.headers.get('content-type') || '').startsWith('image/')) {
      throw new Error(`LocationIQ static map returned HTTP ${response.status}.`);
    }
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    console.error(
      'LocationIQ static map is unavailable; saving the photo with its coordinate badge only.',
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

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

async function classifyOne(bytes: Buffer): Promise<VisionPrediction> {
  if ((process.env.AQUASIGHT_BACKEND || '').trim().toLowerCase() === 'none') {
    return {
      label: 'Unknown',
      confidence: 0,
      flood_probability: 0,
      backend: 'none',
      message: 'Automatic classifier disabled — routed to manual review.',
    };
  }
  const hydro = classifyFloodImage(bytes);
  try {
    return combinePredictions(hydro, await classifyWithMobileNet(bytes));
  } catch (error) {
    console.error(
      'MobileNetV2 inference failed; continuing with Hydro-Vision.',
      error instanceof Error ? error.message : error,
    );
    return {
      ...hydro,
      message: `${hydro.message} MobileNetV2 unavailable for this report; Hydro-Vision fallback used.`,
    };
  }
}

/** Combine per-photo predictions. Mixed or unknown results force manual review. */
function aggregatePredictions(preds: VisionPrediction[]): { pred: VisionPrediction; forceReview: boolean } {
  const first = preds[0];
  const floodCount = preds.filter((p) => p.label === 'Flood').length;
  const nonFloodCount = preds.filter((p) => p.label === 'Non-Flood').length;
  const meanProb = preds.reduce((a, p) => a + p.flood_probability, 0) / preds.length;
  if (floodCount === preds.length || nonFloodCount === preds.length) {
    const label = floodCount === preds.length ? 'Flood' : 'Non-Flood';
    const confidence = label === 'Flood' ? meanProb : 1 - meanProb;
    return {
      forceReview: false,
      pred: {
        ...first,
        label,
        confidence: Math.round(confidence * 10000) / 10000,
        flood_probability: Math.round(meanProb * 10000) / 10000,
        message: `All ${preds.length} photos classified ${label}. ${first.message}`,
      },
    };
  }
  return {
    forceReview: true,
    pred: {
      ...first,
      label: 'Unknown',
      confidence: 0,
      flood_probability: Math.round(meanProb * 10000) / 10000,
      message: `Photos disagree or could not all be classified (${floodCount} of ${preds.length} show flooding); routed to manual review.`,
    },
  };
}

export async function submitReport(params: {
  photos: Buffer[];
  photoMetadata: PhotoCaptureMetadata[];
  liveLatitude: number;
  liveLongitude: number;
  liveAccuracyM?: number | null;
  latitude: number;
  longitude: number;
  severity: Severity;
  description?: string;
  landmark?: string;
  rainfallChoice?: string;
  rainfallOverrideMm?: number | null;
  requestCorrection?: boolean;
  correctionNote?: string;
  now?: Date;
  isDemo?: boolean;
}): Promise<SubmitReportResult> {
  const now = params.now || nowUtc();
  const photos = (params.photos || []).filter((b) => b && b.length > 0);
  if (photos.length < config.MIN_EVIDENCE_PHOTOS || photos.length > config.MAX_EVIDENCE_PHOTOS) {
    throw new ReportError(
      `Please upload ${config.MIN_EVIDENCE_PHOTOS}–${config.MAX_EVIDENCE_PHOTOS} photographs of the same flood location.`,
    );
  }
  if (params.photoMetadata.length !== photos.length) {
    throw new ReportError('Photo details are missing. Please add your photographs again.');
  }
  for (let i = 0; i < photos.length; i++) {
    try {
      imageUtils.validateUpload(photos[i]);
    } catch (error) {
      throw new ReportError(
        `Photo ${i + 1}: ${error instanceof Error ? error.message : 'invalid photo upload.'}`,
      );
    }
  }
  if (!validCoordinates(params.liveLatitude, params.liveLongitude)) {
    throw new ReportError(
      'Live device GPS is required to verify the photographs. Allow location access and try again.',
    );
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

  const liveLat = Number(params.liveLatitude);
  const liveLon = Number(params.liveLongitude);
  const liveAccuracy =
    params.liveAccuracyM !== undefined && params.liveAccuracyM !== null && Number.isFinite(Number(params.liveAccuracyM))
      ? Number(params.liveAccuracyM)
      : null;

  const exifGps = await Promise.all(photos.map((b) => imageUtils.extractGps(b)));
  const takenList = await Promise.all(photos.map((b) => imageUtils.extractTakenAt(b)));
  const photoLocations = params.photoMetadata.map((metadata, i) => {
    if (
      !metadata ||
      !['camera', 'gallery'].includes(metadata.source) ||
      !validCoordinates(metadata.latitude, metadata.longitude) ||
      (metadata.heading !== null &&
        (!Number.isFinite(metadata.heading) || metadata.heading < 0 || metadata.heading >= 360))
    ) {
      throw new ReportError(`Photo ${i + 1} has invalid capture details. Please add it again.`);
    }
    if (metadata.source === 'gallery') {
      if (!exifGps[i]) {
        throw new ReportError(
          `Photo ${i + 1} has no location data. Please upload the original photo or take a live photo.`,
        );
      }
      if (!takenList[i]) {
        throw new ReportError(
          `Photo ${i + 1} has no capture time. Please upload the original photo or take a live photo.`,
        );
      }
      return exifGps[i];
    }
    return { latitude: metadata.latitude, longitude: metadata.longitude };
  });

  const freshnessMs = config.PHOTO_FRESHNESS_MINUTES * 60_000;
  const verifiedTakenAt = params.photoMetadata.map((metadata, i) => {
    const taken =
      metadata.source === 'gallery'
        ? takenList[i]
        : takenList[i] || parseTs(metadata.takenAt);
    if (!taken) {
      throw new ReportError(`Photo ${i + 1} has no valid capture time. Please take it again.`);
    }
    const ageMs = now.getTime() - taken.getTime();
    if (ageMs < -120_000 || ageMs > freshnessMs) {
      throw new ReportError(
        `Photo ${i + 1} must be taken within the last ${config.PHOTO_FRESHNESS_MINUTES} minutes. Please take a fresh photo.`,
      );
    }
    return taken;
  });

  const staticMap = await getStaticMapThumbnail(
    photoLocations[0].latitude,
    photoLocations[0].longitude,
  );
  const resolvedAddresses = await Promise.all(
    photoLocations.map(async (location) => {
      const place = await reverseGeocode(location.latitude, location.longitude);
      return place?.displayName || fmtCoords(location.latitude, location.longitude);
    }),
  );
  const saved: Array<{ relPath: string; photoHash: string; mime: string }> = [];
  try {
    for (let i = 0; i < photos.length; i++) {
      const stamped = await imageUtils.stampPhoto(photos[i], {
        address: resolvedAddresses[i],
        latitude: photoLocations[i].latitude,
        longitude: photoLocations[i].longitude,
        takenAt: fmtLocal(verifiedTakenAt[i]),
        heading: params.photoMetadata[i].heading,
        mapImage: staticMap,
      });
      saved.push(imageUtils.saveUpload(stamped));
    }
  } catch (err) {
    for (const s of saved) imageUtils.removePhoto(s.relPath);
    throw new ReportError(err instanceof Error ? err.message : 'Invalid photo upload.');
  }

  const flags: string[] = [];
  if (outsidePilotArea(latitude, longitude)) {
    flags.push(
      `Location is ${distanceFromPilotKm(latitude, longitude).toFixed(0)} km from the pilot area (${config.PILOT_NAME}).`,
    );
  }

  // --- Photo location verification: every capture location is checked against live GPS.
  const geoResults = photos.map((_, i) =>
    verifyPhotoGeo(
      i,
      photoLocations[i],
      { latitude: liveLat, longitude: liveLon },
      config.GEO_TOLERANCE_M,
      { ...params.photoMetadata[i], takenAt: verifiedTakenAt[i].toISOString() },
      resolvedAddresses[i],
    ),
  );
  for (const g of geoResults) {
    if (g.status === 'missing') {
      flags.push(`Photo ${g.index + 1} has no captured GPS location.`);
    } else if (g.status === 'fail') {
      flags.push(
        `Photo ${g.index + 1} location is ${Math.round(g.distance_m!)} m from live GPS (limit ${config.GEO_TOLERANCE_M} m).`,
      );
    }
  }
  if (liveAccuracy !== null && liveAccuracy > config.GEO_TOLERANCE_M) {
    flags.push(
      `Live GPS accuracy is only ±${Math.round(liveAccuracy)} m, too coarse for a ${config.GEO_TOLERANCE_M} m check.`,
    );
  }

  // --- Duplicates: within this submission and against recent reports
  const seen = new Map<string, number>();
  saved.forEach((s, i) => {
    const prev = seen.get(s.photoHash);
    if (prev !== undefined) flags.push(`Photo ${i + 1} is identical to photo ${prev + 1} in this submission.`);
    else seen.set(s.photoHash, i);
  });
  const since = toIso(new Date(now.getTime() - config.DUPLICATE_PHOTO_LOOKBACK_H * 3600_000));
  const recent = store.fetchReports({ sinceIso: since });
  for (let i = 0; i < saved.length; i++) {
    const hit = recent.find(
      (old) =>
        old.photo_hash &&
        imageUtils.hamming(old.photo_hash, saved[i].photoHash) <= config.DUPLICATE_PHOTO_HAMMING,
    );
    if (hit) {
      flags.push(`Photo ${i + 1} looks identical to report #${hit.report_id}.`);
      break;
    }
  }

  // --- Flood classification on every photo
  const perPhoto = [];
  for (const bytes of photos) perPhoto.push(await classifyOne(bytes));
  const { pred, forceReview } = aggregatePredictions(perPhoto);

  let status: ReportStatus;
  let reasons: string[];
  if (forceReview) {
    status = 'Needs Review';
    reasons = [pred.message, ...flags];
  } else {
    [status, reasons] = decideStatus(pred.label, pred.confidence, flags);
    if (pred.message) reasons.push(pred.message);
  }
  const allGeoPassed =
    geoResults.every((g) => g.status === 'pass') &&
    (liveAccuracy === null || liveAccuracy <= config.GEO_TOLERANCE_M);
  if (allGeoPassed) {
    reasons.push(
      `All ${photos.length} photo capture locations are within ${config.GEO_TOLERANCE_M} m of live GPS.`,
    );
  }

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
    photo_path: saved[0].relPath,
    photo_hash: saved[0].photoHash,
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
    evidence: saved.map(
      (sv, i): EvidencePhoto => ({
        photo_path: sv.relPath,
        photo_hash: sv.photoHash,
        capture_source: params.photoMetadata[i].source,
        taken_at: verifiedTakenAt[i].toISOString(),
        heading: params.photoMetadata[i].heading,
        address: resolvedAddresses[i],
        latitude: geoResults[i].latitude,
        longitude: geoResults[i].longitude,
        distance_m: geoResults[i].distance_m,
        geo_status: geoResults[i].status,
      }),
    ),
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
  const geo: GeoVerification = {
    tolerance_m: config.GEO_TOLERANCE_M,
    live: { latitude: liveLat, longitude: liveLon, accuracy_m: liveAccuracy },
    photos: geoResults,
    all_passed: allGeoPassed,
  };

  return {
    report,
    prediction: pred,
    status,
    reasons,
    hotspot: hotspotForReport(hotspots, reportId),
    alerts,
    notifications,
    geo,
    email_request: emailRecord
      ? { email_id: emailRecord.email_id, status: emailRecord.request_status }
      : null,
  };
}
