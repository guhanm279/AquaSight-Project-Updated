import type { AppConfig, FloodReport, Hotspot, MapData, OverviewData } from '../types.ts';

export function buildTutorialSampleData(appConfig: AppConfig): {
  overview: OverviewData;
  map: MapData;
  alerts: Hotspot[];
  hotspots: Hotspot[];
} {
  const now = Date.now();
  const isoMinsAgo = (mins: number) =>
    new Date(now - mins * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const lat0 = appConfig.defaultLat;
  const lon0 = appConfig.defaultLon;

  const r1: FloodReport = {
    report_id: 9001,
    photo_path: '',
    photo_hash: null,
    latitude: lat0 + 0.0012,
    longitude: lon0 + 0.0008,
    severity: 'High',
    description: '[TUTORIAL SAMPLE] Knee-deep water blocking main junction.',
    landmark: 'Main Campus Gate Crossing',
    timestamp: isoMinsAgo(14),
    ai_prediction: 'Flood',
    ai_confidence: 0.94,
    ai_backend: 'hydro-vision',
    report_status: 'Verified',
    review_note: 'Guided tutorial sample report.',
    duplicate_of: null,
    hotspot_id: 9001,
    rainfall_mm: 11.2,
    rainfall_source: 'open-meteo',
    hazard_score: 8.6,
    alert_sent: 1,
    is_demo: 1,
  };

  const r2: FloodReport = {
    report_id: 9002,
    photo_path: '',
    photo_hash: null,
    latitude: lat0 - 0.0021,
    longitude: lon0 + 0.0024,
    severity: 'Medium',
    description: '[TUTORIAL SAMPLE] Kerbside storm drain overflow.',
    landmark: 'Underpass Service Road',
    timestamp: isoMinsAgo(28),
    ai_prediction: 'Flood',
    ai_confidence: 0.85,
    ai_backend: 'hydro-vision',
    report_status: 'Verified',
    review_note: 'Guided tutorial sample report.',
    duplicate_of: null,
    hotspot_id: 9002,
    rainfall_mm: 6.4,
    rainfall_source: 'open-meteo',
    hazard_score: 5.8,
    alert_sent: 0,
    is_demo: 1,
  };

  const r3: FloodReport = {
    report_id: 9003,
    photo_path: '',
    photo_hash: null,
    latitude: lat0 + 0.0025,
    longitude: lon0 - 0.0019,
    severity: 'Medium',
    description: '[TUTORIAL SAMPLE] Standing puddle awaiting admin check.',
    landmark: 'North Transit Stop',
    timestamp: isoMinsAgo(7),
    ai_prediction: 'Flood',
    ai_confidence: 0.62,
    ai_backend: 'hydro-vision',
    report_status: 'Needs Review',
    review_note: 'Confidence 62% — queued for human check.',
    duplicate_of: null,
    hotspot_id: null,
    rainfall_mm: 4.0,
    rainfall_source: 'open-meteo',
    hazard_score: null,
    alert_sent: 0,
    is_demo: 1,
  };

  const h1: Hotspot = {
    hotspot_id: 9001,
    label: 'H-901',
    reports: [r1],
    report_ids: [9001],
    report_count: 3,
    duplicate_count: 1,
    highest_severity: 'High',
    high_in_window: 3,
    avg_confidence: 0.94,
    rainfall_mm: 11.2,
    rainfall_known: true,
    rain_label: 'Heavy (11.2 mm/hr)',
    density_score: 7.5,
    severity_score: 8.5,
    rain_score: 9.8,
    hazard_score: 8.6,
    level: 'High',
    trigger: '3 High-severity verified reports in 60 min & composite hazard score 8.6',
    latitude: r1.latitude,
    longitude: r1.longitude,
    radius_m: appConfig.hotspotRadiusM,
    first_time: isoMinsAgo(36),
    last_time: r1.timestamp,
    last_timestamp: r1.timestamp,
    landmark: 'Main Campus Gate Crossing',
    active: true,
    telegram_sent: true,
  };

  const h2: Hotspot = {
    hotspot_id: 9002,
    label: 'H-902',
    reports: [r2],
    report_ids: [9002],
    report_count: 2,
    duplicate_count: 0,
    highest_severity: 'Medium',
    high_in_window: 0,
    avg_confidence: 0.85,
    rainfall_mm: 6.4,
    rainfall_known: true,
    rain_label: 'Moderate (6.4 mm/hr)',
    density_score: 5.0,
    severity_score: 5.5,
    rain_score: 6.8,
    hazard_score: 5.8,
    level: 'Moderate',
    trigger: 'Composite hazard score 5.8 crossed moderate threshold',
    latitude: r2.latitude,
    longitude: r2.longitude,
    radius_m: appConfig.hotspotRadiusM,
    first_time: isoMinsAgo(42),
    last_time: r2.timestamp,
    last_timestamp: r2.timestamp,
    landmark: 'Underpass Service Road',
    active: true,
    telegram_sent: false,
  };

  const hourlyCounts = Array.from({ length: 24 }, (_, idx) => {
    const dt = new Date(now - (23 - idx) * 3600_000);
    const hh = String(dt.getHours()).padStart(2, '0');
    const sample = idx > 19 ? (idx - 19) * 2 : idx > 14 ? 1 : 0;
    return {
      hourLabel: `${hh}:00`,
      iso: dt.toISOString(),
      count: sample,
    };
  });

  const overview: OverviewData = {
    hotspots: [h1, h2],
    alerts: [h1, h2],
    statusCounts: {
      Verified: 5,
      'Needs Review': 1,
      Rejected: 1,
      Duplicate: 1,
    },
    totalReports: 8,
    demoCount: 8,
    dayCount: 8,
    hourlyCounts,
    latestVerified: [r1, r2],
    weather: {
      rainfall_mm: 11.2,
      temperature_c: 23.4,
      humidity_pct: 89,
      wind_kmh: 18.5,
      next_3h_rain_mm: 14.6,
      source: 'tutorial-sample',
      updated_at: isoMinsAgo(1),
    },
    clock: 'Guided Tour',
  };

  const map: MapData = {
    reports: [r1, r2, r3],
    hotspots: [h1, h2],
    visibleHotspots: [h1, h2],
    demoCount: 8,
    clock: 'Guided Tour',
  };

  return { overview, map, alerts: [h1, h2], hotspots: [h1, h2] };
}
