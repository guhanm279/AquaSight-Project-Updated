import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(ROOT, '.env') });

function envFloat(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const DEFAULT_LAT = envFloat('PILOT_LAT', 12.9716);
export const DEFAULT_LON = envFloat('PILOT_LON', 77.5946);
export const PILOT_NAME = (process.env.PILOT_NAME || 'Bengaluru City').trim() || 'Bengaluru City';
export const PILOT_RADIUS_KM = envFloat('PILOT_RADIUS_KM', 30);
export const APP_TIMEZONE = (process.env.APP_TIMEZONE || 'Asia/Kolkata').trim() || 'Asia/Kolkata';
const rawCartoKey = (process.env.CARTO_API_KEY || '').trim();
export const CARTO_API_KEY =
  rawCartoKey && !rawCartoKey.toUpperCase().includes('YOUR_') ? rawCartoKey : '';
export const LOCATIONIQ_API_KEY = (process.env.LOCATIONIQ_API_KEY || '').trim();
export const MAPILLARY_ACCESS_TOKEN = (process.env.MAPILLARY_ACCESS_TOKEN || '').trim();

export const VERIFY_THRESHOLD = 0.70;
export const REVIEW_THRESHOLD = 0.50;
export const PHOTO_FRESHNESS_MINUTES = 525600;
export const DUPLICATE_PHOTO_HAMMING = 4;
export const DUPLICATE_PHOTO_LOOKBACK_H = 48;
export const MAX_UPLOAD_MB = 10;
export const GEO_TOLERANCE_M = 1000;
export const MIN_EVIDENCE_PHOTOS = 3;
export const MAX_EVIDENCE_PHOTOS = 4;
export const MAX_DESCRIPTION_CHARS = 500;
export const MAX_LANDMARK_CHARS = 120;

export const HOTSPOT_RADIUS_M = 1000;
export const HOTSPOT_WINDOW_MIN = 60;
export const SEVERITY_SCORE: Record<string, number> = { Low: 2, Medium: 5, High: 8 };
export const MODERATE_SCORE = 4.0;
export const ALERT_SCORE = 7.0;
export const ALERT_HIGH_REPORTS = 3;
export const ACTIVE_WINDOW_HOURS = envFloat('ACTIVE_WINDOW_HOURS', 6);

export const RAIN_PRESETS: Record<string, number> = {
  'No rain': 0.0,
  'Light rain': 1.0,
  'Moderate rain': 5.0,
  'Heavy rain': 10.0,
};

export function adminCredentials(): [string, string] {
  return [
    (process.env.ADMIN_USERNAME || '').trim(),
    process.env.ADMIN_PASSWORD || '',
  ];
}

export function adminCredentialsConfigured(): boolean {
  const [username, password] = adminCredentials();
  return Boolean(username && password && password !== 'change_this_password');
}

export function adminPasswordIsDefault(): boolean {
  return adminCredentials()[1] === 'change_this_password';
}

export function telegramCredentials(): [string, string] {
  return [
    (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
    (process.env.TELEGRAM_CHAT_ID || '').trim(),
  ];
}

export const BREVO_API_KEY = (process.env.BREVO_API_KEY || '').trim();
export const EMAIL_SENDER_NAME = (process.env.EMAIL_SENDER_NAME || 'AquaSight').trim();
export const EMAIL_SENDER_ADDRESS = (process.env.EMAIL_SENDER_ADDRESS || '').trim();
export const CORRECTION_DEPARTMENT_EMAIL = (
  process.env.CORRECTION_DEPARTMENT_EMAIL || 'kempking579@gmail.com'
).trim();

export const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';
export const BREVO_API_TIMEOUT_MS = 25000;

export function brevoEmailConfigured(): boolean {
  return Boolean(BREVO_API_KEY && EMAIL_SENDER_ADDRESS);
}
