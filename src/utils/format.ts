import type { FloodReport, RiskLevel } from '../types.ts';

export const LEVEL_KIND: Record<string, string> = {
  High: 'high',
  Moderate: 'mod',
  Low: 'low',
};

export const LEVEL_COLOR: Record<string, string> = {
  High: '#EF4444',
  Moderate: '#F59E0B',
  Low: '#22C55E',
  Review: '#94A3B8',
};

export const LEVEL_LABEL: Record<string, string> = {
  High: 'HIGH RISK',
  Moderate: 'MODERATE',
  Low: 'LOW',
};

export const SEV_KIND: Record<string, string> = {
  High: 'high',
  Medium: 'mod',
  Low: 'low',
};

export const STATUS_KIND: Record<string, string> = {
  Verified: 'low',
  'Needs Review': 'mod',
  Rejected: 'high',
  Duplicate: 'review',
};

export const ADVICE: Record<RiskLevel, string[]> = {
  High: ['Avoid this route if possible.', 'Maintenance team may need to check drainage.'],
  Moderate: ['Use caution and expect slow traffic.', 'Keep an eye on this location; conditions may worsen.'],
  Low: ['No action needed.'],
};

export function parseTs(value: string | null | undefined): Date | null {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(s) ? s : `${s}Z`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function rptId(
  report: Pick<FloodReport, 'report_id' | 'timestamp'>,
  tz = 'Asia/Kolkata',
): string {
  const dt = parseTs(report.timestamp);
  let year = 0;
  if (dt) {
    try {
      year = Number(
        new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric' }).format(dt),
      );
    } catch {
      year = dt.getUTCFullYear();
    }
  }
  return `RPT-${year}-${String(report.report_id).padStart(4, '0')}`;
}

export function scoreText(score: number | null | undefined): string {
  return score === null || score === undefined ? '—' : `${score.toFixed(1)} / 10`;
}

export function fmtCoords(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(3)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(3)}° ${lon >= 0 ? 'E' : 'W'}`;
}

export function rainCategory(mm: number | null | undefined): string {
  if (mm === null || mm === undefined) return 'Unavailable';
  if (mm < 0.1) return 'No rain';
  if (mm < 2.5) return 'Light';
  if (mm <= 7.5) return 'Moderate';
  return 'Heavy';
}

export function rainText(mm: number | null | undefined): string {
  return mm === null || mm === undefined ? 'Unavailable' : `${rainCategory(mm)} (${mm.toFixed(1)} mm/hr)`;
}

export function fmtClock(value?: string | null, tz = 'Asia/Kolkata'): string {
  const dt = value ? parseTs(value) : new Date();
  if (!dt) return '—';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZoneName: 'short',
    }).formatToParts(dt);
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
    const zn = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    return zn ? `${hh}:${mm} ${zn}` : `${hh}:${mm}`;
  } catch {
    return dt.toISOString().slice(11, 16) + ' UTC';
  }
}

export function timeAgo(value: string | null | undefined): string {
  const dt = parseTs(value);
  if (!dt) return '—';
  const secs = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  if (secs < 60) return 'just now';
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86400)}d ago`;
}

export function haversineDistanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dlat = toRad(lat2 - lat1);
  const dlon = toRad(lon2 - lon1);
  const a = Math.sin(dlat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dlon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1.0, Math.sqrt(a)));
}

export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
}
