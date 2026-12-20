export type Severity = 'Low' | 'Medium' | 'High';
export type ReportStatus = 'Verified' | 'Needs Review' | 'Rejected' | 'Duplicate';
export type RiskLevel = 'High' | 'Moderate' | 'Low';
export type PageSlug = 'overview' | 'report' | 'map' | 'alerts' | 'admin';

export interface FloodReport {
  report_id: number;
  photo_path: string;
  photo_hash: string | null;
  latitude: number;
  longitude: number;
  severity: Severity;
  description: string;
  landmark: string;
  timestamp: string;
  ai_prediction: string | null;
  ai_confidence: number | null;
  ai_backend: string | null;
  report_status: ReportStatus;
  review_note: string | null;
  duplicate_of: number | null;
  hotspot_id: number | null;
  rainfall_mm: number | null;
  rainfall_source: string | null;
  hazard_score: number | null;
  alert_sent: number;
  is_demo: number;
  evidence?: EvidencePhoto[];
}

export interface EvidencePhoto {
  photo_path: string;
  photo_hash: string | null;
  capture_source: 'camera' | 'gallery';
  taken_at: string;
  heading: number | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  distance_m: number | null;
  geo_status: 'pass' | 'fail' | 'missing';
}

export interface GeoPhotoResult {
  index: number;
  capture_source: 'camera' | 'gallery';
  taken_at: string;
  heading: number | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  distance_m: number | null;
  status: 'pass' | 'fail' | 'missing';
}

export interface GeoVerification {
  tolerance_m: number;
  live: { latitude: number; longitude: number; accuracy_m: number | null };
  photos: GeoPhotoResult[];
  all_passed: boolean;
}

export interface Hotspot {
  hotspot_id: number;
  label: string;
  reports: FloodReport[];
  report_ids: number[];
  report_count: number;
  duplicate_count: number;
  highest_severity: Severity;
  high_in_window: number;
  avg_confidence: number | null;
  rainfall_mm: number | null;
  rainfall_known: boolean;
  rain_label: string;
  current_rainfall_mm?: number | null;
  current_weather_source?: string;
  current_weather_updated_at?: string;
  density_score: number;
  severity_score: number;
  rain_score: number;
  hazard_score: number;
  level: RiskLevel;
  trigger: string;
  latitude: number;
  longitude: number;
  radius_m: number;
  first_time: string;
  last_time: string;
  last_timestamp: string;
  landmark: string | null;
  active: boolean;
  telegram_sent?: boolean;
}

export interface AlertLogEntry {
  id: number;
  hotspot_key: number;
  level: string;
  channel: string;
  sent_at: string;
  ok: number;
  message: string | null;
}

export interface AuthorityEmailEntry {
  email_id: number;
  report_id: number;
  recipient: string;
  subject: string;
  body: string;
  status: 'Draft' | 'Sent' | 'Failed';
  provider_message_id: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
  request_type: 'manual' | 'correction';
  request_status: 'Not Required' | 'Pending Review' | 'Approved' | 'Rejected';
  request_note: string | null;
}

export interface VisionDiagnostics {
  waterCoveragePct: number;
  smoothnessPct: number;
  reflectionScore: number;
  anisotropyRatio: number;
  signatureLabel: string;
}

export interface ModelStatus {
  backend: 'keras' | 'lite' | 'ensemble' | 'hydro-vision' | 'none';
  name: string;
  ready: boolean;
  metrics: {
    accuracy?: number;
    precision?: number;
    recall?: number;
    f1?: number;
    false_alert_rate?: number;
    test_images?: number;
  };
}

export interface PilotWeather {
  rainfall_mm: number | null;
  temperature_c: number | null;
  humidity_pct: number | null;
  wind_kmh: number | null;
  next_3h_rain_mm: number | null;
  source: string;
  updated_at: string;
}

export interface GeocodePlace {
  name: string;
  displayName: string;
  lat: number;
  lon: number;
}

export interface AppConfig {
  pilotName: string;
  defaultLat: number;
  defaultLon: number;
  pilotRadiusKm: number;
  appTimezone: string;
  activeWindowHours: number;
  alertScore: number;
  moderateScore: number;
  alertHighReports: number;
  hotspotRadiusM: number;
  hotspotWindowMin: number;
  rainPresets: Record<string, number>;
  correctionDepartmentEmail: string;
  telegramConfigured: boolean;
  brevoConfigured: boolean;
  adminConfigured: boolean;
  cartoApiKey: string;
  mapillaryConfigured: boolean;
  geoToleranceM: number;
  photoFreshnessMinutes: number;
  modelStatus: ModelStatus;
}

export interface HourlyBucket {
  hourLabel: string;
  iso: string;
  count: number;
}

export interface OverviewData {
  hotspots: Hotspot[];
  alerts: Hotspot[];
  statusCounts: Record<ReportStatus, number>;
  totalReports: number;
  demoCount: number;
  dayCount: number;
  hourlyCounts: HourlyBucket[];
  latestVerified: FloodReport[];
  weather: PilotWeather;
  clock: string;
}

export interface MapData {
  reports: FloodReport[];
  hotspots: Hotspot[];
  visibleHotspots: Hotspot[];
  demoCount: number;
  clock: string;
}

export interface SubmitReportResult {
  report: FloodReport;
  prediction: {
    label: string;
    confidence: number;
    flood_probability: number;
    backend: string;
    message: string;
    diagnostics?: VisionDiagnostics;
  };
  status: ReportStatus;
  reasons: string[];
  hotspot: Hotspot | null;
  alerts: Hotspot[];
  notifications: string[];
  email_request: {
    email_id: number;
    status: string;
  } | null;
  geo?: GeoVerification;
}
