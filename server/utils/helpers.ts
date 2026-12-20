import type { FloodReport, GeocodePlace, HourlyBucket, PilotWeather, ReportStatus } from '../../src/types.ts';
import * as config from '../config.ts';

const EARTH_RADIUS_METERS = 6_371_000;
const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const LOCATIONIQ_REVERSE_URL = 'https://us1.locationiq.com/v1/reverse';

const weatherCache = new Map<string, { expiresAt: number; data: PilotWeather }>();
const geocodeCache = new Map<string, { expiresAt: number; data: unknown }>();

// ------------------------------------------------------------------ time
export function nowUtc(): Date {
  return new Date();
}

export function toIso(dt: Date): string {
  return dt.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function parseTs(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const s = String(value).trim();
  if (!s) return null;
  // Normalize naive timestamps as UTC
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(s) ? s : `${s}Z`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fmtLocal(value: string | Date | null | undefined): string {
  const dt = parseTs(value);
  if (!dt) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: config.APP_TIMEZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZoneName: 'short',
    }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

export function fmtClock(value?: string | Date | null): string {
  const dt = value ? parseTs(value) : nowUtc();
  if (!dt) return '—';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: config.APP_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZoneName: 'short',
    }).formatToParts(dt);
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
    const tz = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    return tz ? `${hh}:${mm} ${tz}` : `${hh}:${mm}`;
  } catch {
    return dt.toISOString().slice(11, 16) + ' UTC';
  }
}

export function timeAgo(value: string | Date | null | undefined, now?: Date): string {
  const dt = parseTs(value);
  if (!dt) return '—';
  const ref = now || nowUtc();
  const secs = Math.max(0, Math.floor((ref.getTime() - dt.getTime()) / 1000));
  if (secs < 60) return 'just now';
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86400)}d ago`;
}

// ------------------------------------------------------------------ location
export function haversineDistanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dlat = toRad(lat2 - lat1);
  const dlon = toRad(lon2 - lon1);
  const a =
    Math.sin(dlat / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dlon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1.0, Math.sqrt(a)));
}

export function validCoordinates(lat: unknown, lon: unknown): boolean {
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
  if (la < -90 || la > 90 || lo < -180 || lo > 180) return false;
  return !(la === 0 && lo === 0);
}

export function centroid(points: Array<[number, number]>): [number, number] {
  const sumLat = points.reduce((acc, p) => acc + p[0], 0);
  const sumLon = points.reduce((acc, p) => acc + p[1], 0);
  return [sumLat / points.length, sumLon / points.length];
}

export function distanceFromPilotKm(lat: number, lon: number): number {
  return haversineDistanceM(lat, lon, config.DEFAULT_LAT, config.DEFAULT_LON) / 1000.0;
}

export function outsidePilotArea(lat: number, lon: number): boolean {
  return Boolean(config.PILOT_RADIUS_KM) && distanceFromPilotKm(lat, lon) > config.PILOT_RADIUS_KM;
}

export function fmtCoords(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(3)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(3)}° ${lon >= 0 ? 'E' : 'W'}`;
}

// ------------------------------------------------------------------ format
export function rptId(report: Pick<FloodReport, 'report_id' | 'timestamp'>): string {
  const dt = parseTs(report.timestamp);
  let year = 0;
  if (dt) {
    try {
      year = Number(
        new Intl.DateTimeFormat('en-US', {
          timeZone: config.APP_TIMEZONE,
          year: 'numeric',
        }).format(dt),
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

// ------------------------------------------------------------------ weather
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

export function parseOpenMeteo(data: Record<string, unknown>): {
  rainfall_mm: number | null;
  current_precipitation_mm: number | null;
  last_1h_mm: number | null;
  last_3h_mm: number | null;
  source: string;
} {
  const cur = (data?.current as Record<string, unknown>) || {};
  const current = cur.precipitation as number | undefined;
  const hourly = (data?.hourly as Record<string, unknown>) || {};
  const times = (hourly.time as string[]) || [];
  const values = (hourly.precipitation as Array<number | null>) || [];
  let last1h: number | null = null;
  let last3h: number | null = null;
  const stamp = String(cur.time || '').slice(0, 13);
  if (stamp && times.length > 0) {
    const key = `${stamp}:00`;
    const idx = times.indexOf(key);
    if (idx !== -1) {
      const windowVals = values
        .slice(Math.max(0, idx - 2), idx + 1)
        .filter((v): v is number => v !== null && v !== undefined);
      if (idx < values.length && values[idx] !== null && values[idx] !== undefined) {
        last1h = Number(values[idx]);
      }
      if (windowVals.length > 0) {
        last3h = windowVals.reduce((a, b) => a + Number(b), 0);
      }
    }
  }
  const candidates = [last1h, current].filter((v): v is number => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
  const rainfall = candidates.length > 0 ? Math.max(...candidates) : null;
  return {
    rainfall_mm: rainfall,
    current_precipitation_mm: current === null || current === undefined ? null : Number(current),
    last_1h_mm: last1h,
    last_3h_mm: last3h,
    source: rainfall !== null ? 'open-meteo' : 'unavailable',
  };
}

export async function getRainfall(latitude: number, longitude: number, timeoutMs = 8000) {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'precipitation',
    hourly: 'precipitation',
    past_days: '1',
    forecast_days: '1',
    timezone: 'auto',
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${OPEN_METEO_URL}?${params.toString()}`, {
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as Record<string, unknown>;
    return parseOpenMeteo(json);
  } catch {
    return {
      rainfall_mm: null,
      current_precipitation_mm: null,
      last_1h_mm: null,
      last_3h_mm: null,
      source: 'unavailable',
    };
  } finally {
    clearTimeout(timer);
  }
}

export function manualRainfall(label: string): number | null {
  return label in config.RAIN_PRESETS ? config.RAIN_PRESETS[label] : null;
}

export async function getPilotWeather(
  latitude: number,
  longitude: number,
  timeoutMs = 7000,
): Promise<PilotWeather> {
  const key = `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
  const cached = weatherCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'precipitation,temperature_2m,relative_humidity_2m,wind_speed_10m',
    hourly: 'precipitation',
    forecast_days: '1',
    timezone: 'auto',
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${OPEN_METEO_URL}?${params.toString()}`, {
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as Record<string, unknown>;
    const parsed = parseOpenMeteo(json);
    const cur = (json?.current as Record<string, unknown>) || {};
    const hourly = (json?.hourly as Record<string, unknown>) || {};
    const times = (hourly.time as string[]) || [];
    const values = (hourly.precipitation as Array<number | null>) || [];

    let next3h: number | null = null;
    const stamp = String(cur.time || '').slice(0, 13);
    if (stamp && times.length > 0) {
      const idx = times.indexOf(`${stamp}:00`);
      if (idx !== -1) {
        const upcoming = values
          .slice(idx + 1, idx + 4)
          .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(Number(v)));
        if (upcoming.length > 0) {
          next3h = Math.round(upcoming.reduce((a, b) => a + Number(b), 0) * 10) / 10;
        }
      }
    }

    const data: PilotWeather = {
      rainfall_mm: parsed.rainfall_mm,
      temperature_c:
        cur.temperature_2m !== undefined && cur.temperature_2m !== null
          ? Number(cur.temperature_2m)
          : null,
      humidity_pct:
        cur.relative_humidity_2m !== undefined && cur.relative_humidity_2m !== null
          ? Number(cur.relative_humidity_2m)
          : null,
      wind_kmh:
        cur.wind_speed_10m !== undefined && cur.wind_speed_10m !== null
          ? Number(cur.wind_speed_10m)
          : null,
      next_3h_rain_mm: next3h,
      source: 'open-meteo',
      updated_at: toIso(nowUtc()),
    };
    weatherCache.set(key, { expiresAt: Date.now() + 5 * 60_000, data });
    return data;
  } catch {
    const unavailable: PilotWeather = {
      rainfall_mm: null,
      temperature_c: null,
      humidity_pct: null,
      wind_kmh: null,
      next_3h_rain_mm: null,
      source: 'unavailable',
      updated_at: toIso(nowUtc()),
    };
    weatherCache.set(key, { expiresAt: Date.now() + 30_000, data: unavailable });
    return unavailable;
  } finally {
    clearTimeout(timer);
  }
}

export async function reverseGeocode(
  latitude: number,
  longitude: number,
  timeoutMs = 6000,
): Promise<GeocodePlace | null> {
  if (!validCoordinates(latitude, longitude)) return null;
  const key = `rev:${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  const cached = geocodeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data as GeocodePlace | null;
  }

  if (config.LOCATIONIQ_API_KEY) {
    const params = new URLSearchParams({
      key: config.LOCATIONIQ_API_KEY,
      lat: String(latitude),
      lon: String(longitude),
      format: 'json',
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(
        `${LOCATIONIQ_REVERSE_URL}?${params.toString()}`,
        { signal: controller.signal },
      );
      if (!response.ok) {
        throw new Error(`LocationIQ reverse geocoding returned HTTP ${response.status}.`);
      }
      const payload = (await response.json()) as Record<string, unknown>;
      const displayName = String(payload.display_name || '');
      if (displayName) {
        const place: GeocodePlace = {
          name:
            String(payload.name || '').trim().slice(0, 120) ||
            displayName.split(',').slice(0, 2).join(',').trim().slice(0, 120),
          displayName,
          lat: latitude,
          lon: longitude,
        };
        geocodeCache.set(key, { expiresAt: Date.now() + 10 * 60_000, data: place });
        return place;
      }
      throw new Error('LocationIQ reverse geocoding returned no address.');
    } catch (error) {
      console.error(
        'LocationIQ reverse geocoding failed; falling back to OpenStreetMap Nominatim.',
        error instanceof Error ? error.message : error,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  const params = new URLSearchParams({
    format: 'jsonv2',
    lat: String(latitude),
    lon: String(longitude),
    zoom: '17',
    addressdetails: '1',
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${NOMINATIM_BASE}/reverse?${params.toString()}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'AquaSight-FloodMonitor/1.0' },
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as Record<string, unknown>;
    const addr = (raw.address as Record<string, string>) || {};
    const parts = [
      addr.road || addr.pedestrian || addr.suburb || addr.neighbourhood || addr.village,
      addr.neighbourhood && addr.road ? addr.neighbourhood : addr.city_district || addr.town || addr.city,
    ].filter(Boolean);
    const shortName =
      parts.length > 0
        ? parts.slice(0, 2).join(', ')
        : String(raw.name || raw.display_name || '').split(',').slice(0, 2).join(',').trim();
    if (!shortName) return null;
    const place: GeocodePlace = {
      name: shortName.slice(0, 120),
      displayName: String(raw.display_name || shortName),
      lat: latitude,
      lon: longitude,
    };
    geocodeCache.set(key, { expiresAt: Date.now() + 10 * 60_000, data: place });
    return place;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchGeocode(
  query: string,
  nearLat?: number,
  nearLon?: number,
  timeoutMs = 6000,
): Promise<GeocodePlace[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const key = `q:${q.toLowerCase()}:${nearLat?.toFixed(2) ?? ''}:${nearLon?.toFixed(2) ?? ''}`;
  const cached = geocodeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data as GeocodePlace[];
  }

  const params = new URLSearchParams({
    format: 'jsonv2',
    q,
    limit: '5',
    addressdetails: '1',
  });
  if (nearLat !== undefined && nearLon !== undefined && validCoordinates(nearLat, nearLon)) {
    const dLon = 0.35;
    const dLat = 0.35;
    params.set('viewbox', `${nearLon - dLon},${nearLat + dLat},${nearLon + dLon},${nearLat - dLat}`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${NOMINATIM_BASE}/search?${params.toString()}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'AquaSight-FloodMonitor/1.0' },
    });
    if (!res.ok) return [];
    const list = (await res.json()) as Array<Record<string, unknown>>;
    const results: GeocodePlace[] = [];
    for (const item of list) {
      const lat = Number(item.lat);
      const lon = Number(item.lon);
      if (!validCoordinates(lat, lon)) continue;
      const displayName = String(item.display_name || '');
      const shortName =
        String(item.name || '').trim() ||
        displayName.split(',').slice(0, 2).join(',').trim();
      results.push({
        name: shortName.slice(0, 120),
        displayName,
        lat,
        lon,
      });
    }
    geocodeCache.set(key, { expiresAt: Date.now() + 10 * 60_000, data: results });
    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------ verification
export function decideStatus(
  prediction: string,
  confidence: number,
  flags: string[] = [],
): [ReportStatus, string[]] {
  const reasons: string[] = [];
  const conf = Number(confidence || 0);
  if (prediction !== 'Flood' && prediction !== 'Non-Flood') {
    return ['Needs Review', ['AI model unavailable — manual review required.', ...flags]];
  }
  let status: ReportStatus;
  if (prediction === 'Flood') {
    if (conf >= config.VERIFY_THRESHOLD) {
      status = 'Verified';
      reasons.push(`AI is ${Math.round(conf * 100)}% sure the photo shows flooding.`);
    } else if (conf >= config.REVIEW_THRESHOLD) {
      status = 'Needs Review';
      reasons.push(`AI is only ${Math.round(conf * 100)}% sure — a human should check.`);
    } else {
      status = 'Rejected';
      reasons.push(`Flood confidence ${Math.round(conf * 100)}% is below ${Math.round(config.REVIEW_THRESHOLD * 100)}%.`);
    }
  } else {
    if (conf >= config.VERIFY_THRESHOLD) {
      status = 'Rejected';
      reasons.push(`AI is ${Math.round(conf * 100)}% sure the photo does NOT show flooding.`);
    } else {
      status = 'Needs Review';
      reasons.push(`AI leans Non-Flood but only at ${Math.round(conf * 100)}% — a human should check.`);
    }
  }
  if (flags.length > 0 && status === 'Verified') {
    status = 'Needs Review';
  }
  return [status, [...reasons, ...flags]];
}

// ------------------------------------------------------------------ stats
function localHourKey(dt: Date): { key: string; hourLabel: string } {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: config.APP_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const y = parts.find((p) => p.type === 'year')?.value ?? '0000';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    const h = parts.find((p) => p.type === 'hour')?.value ?? '00';
    return { key: `${y}-${m}-${d}T${h}:00`, hourLabel: `${h}:00` };
  } catch {
    const iso = dt.toISOString();
    return { key: iso.slice(0, 13) + ':00', hourLabel: iso.slice(11, 13) + ':00' };
  }
}

export function hourlyCounts(reports: FloodReport[], now?: Date, hours = 24): HourlyBucket[] {
  const ref = now || nowUtc();
  const buckets: HourlyBucket[] = [];
  const counts = new Map<string, number>();

  for (let i = hours - 1; i >= 0; i--) {
    const bucketDate = new Date(ref.getTime() - i * 3600_000);
    const { key, hourLabel } = localHourKey(bucketDate);
    counts.set(key, 0);
    buckets.push({
      hourLabel,
      iso: toIso(bucketDate),
      count: 0,
    });
  }

  for (const r of reports) {
    const t = parseTs(r.timestamp);
    if (!t) continue;
    const { key } = localHourKey(t);
    if (counts.has(key)) {
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }

  // Re-map counts back onto buckets in chronological order
  return Array.from({ length: hours }, (_, idx) => {
    const bucketDate = new Date(ref.getTime() - (hours - 1 - idx) * 3600_000);
    const { key, hourLabel } = localHourKey(bucketDate);
    return {
      hourLabel,
      iso: toIso(bucketDate),
      count: counts.get(key) || 0,
    };
  });
}
