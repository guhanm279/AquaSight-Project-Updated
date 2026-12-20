import type {
  AlertLogEntry,
  AppConfig,
  AuthorityEmailEntry,
  FloodReport,
  GeocodePlace,
  Hotspot,
  MapData,
  OverviewData,
  PilotWeather,
  ReportStatus,
  Severity,
  SubmitReportResult,
} from './types.ts';

const TOKEN_KEY = 'aquasight_admin_token';

export function getAdminToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAdminToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getAdminToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    if (contentType.includes('application/json')) {
      const body = (await res.json()) as { error?: string; lockRemainingSec?: number };
      errMsg = body.error || errMsg;
    }
    throw new Error(errMsg);
  }
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export const api = {
  getConfig: () =>
    apiFetch<{ config: AppConfig; clock: string; totalReports: number }>('/api/config'),

  getOverview: () => apiFetch<OverviewData>('/api/overview'),

  getMap: (hours: number | 'all') =>
    apiFetch<MapData>(`/api/map?hours=${hours === 'all' ? 'all' : hours}`),

  getAlerts: () =>
    apiFetch<{
      hotspots: Hotspot[];
      alerts: Hotspot[];
      demoCount: number;
      telegramConfigured: boolean;
      clock: string;
    }>('/api/alerts'),

  getWeather: (lat: number, lon: number) =>
    apiFetch<{ weather: PilotWeather }>(`/api/weather?lat=${lat}&lon=${lon}`),

  reverseGeocode: (lat: number, lon: number) =>
    apiFetch<{ place: GeocodePlace | null }>(`/api/geocode/reverse?lat=${lat}&lon=${lon}`),

  mapillaryNearby: (lat: number, lon: number) =>
    apiFetch<{ available: boolean; imageUrl: string | null; capturedAt: string | null }>(
      `/api/mapillary/nearby?lat=${lat}&lon=${lon}`,
    ),

  searchGeocode: (q: string) =>
    apiFetch<{ results: GeocodePlace[] }>(`/api/geocode/search?q=${encodeURIComponent(q)}`),

  submitReport: (payload: {
    photosBase64: string[];
    photoMetadata: Array<{
      source: 'camera' | 'gallery';
      latitude: number;
      longitude: number;
      takenAt: string;
      heading: number | null;
    }>;
    liveLatitude: number;
    liveLongitude: number;
    liveAccuracyM: number | null;
    latitude: number;
    longitude: number;
    severity: Severity;
    description: string;
    landmark: string;
    rainfallChoice: string;
    rainfallOverrideMm: number | null;
    requestCorrection: boolean;
    correctionNote: string;
  }) =>
    apiFetch<SubmitReportResult>('/api/reports', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminSession: () =>
    apiFetch<{
      authenticated: boolean;
      username: string | null;
      configured: boolean;
      lockRemainingSec: number;
    }>('/api/admin/session'),

  adminLogin: (username: string, password: string) =>
    apiFetch<{ authenticated: boolean; username: string; token: string }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  adminLogout: () =>
    apiFetch<{ authenticated: boolean }>('/api/admin/logout', { method: 'POST' }),

  adminReports: () =>
    apiFetch<{
      reports: FloodReport[];
      statusCounts: Record<ReportStatus, number>;
      alertLog: AlertLogEntry[];
    }>('/api/admin/reports'),

  adminUpdateStatus: (
    id: number,
    status: ReportStatus,
    note?: string,
    duplicateOf?: number,
  ) =>
    apiFetch<{ message: string }>(`/api/admin/reports/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, note, duplicateOf }),
    }),

  adminSetRainfall: (id: number, preset: string) =>
    apiFetch<{ message: string }>(`/api/admin/reports/${id}/rainfall`, {
      method: 'POST',
      body: JSON.stringify({ preset }),
    }),

  adminDeleteReport: (id: number) =>
    apiFetch<{ message: string }>(`/api/admin/reports/${id}`, {
      method: 'DELETE',
    }),

  adminDownloadCsv: async () => {
    const token = getAdminToken();
    const res = await fetch('/api/admin/reports/csv', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Failed to download CSV');
    return res.blob();
  },

  adminDownloadPdf: async (id: number) => {
    const token = getAdminToken();
    const res = await fetch(`/api/admin/reports/${id}/pdf`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Failed to download report PDF');
    return res.blob();
  },

  adminLoadDemo: () =>
    apiFetch<{ message: string }>('/api/admin/ops/demo/load', { method: 'POST' }),

  adminClearDemo: () =>
    apiFetch<{ message: string }>('/api/admin/ops/demo/clear', { method: 'POST' }),

  adminRecompute: () =>
    apiFetch<{ message: string }>('/api/admin/ops/recompute', { method: 'POST' }),

  adminTelegramTest: () =>
    apiFetch<{ ok: boolean; message: string }>('/api/admin/ops/telegram-test', {
      method: 'POST',
    }),

  adminEmails: () =>
    apiFetch<{
      pendingCorrections: Array<AuthorityEmailEntry & { report: FloodReport | null }>;
      history: AuthorityEmailEntry[];
      verifiedReports: FloodReport[];
      alertLog: AlertLogEntry[];
    }>('/api/admin/emails'),

  adminCreateDraft: (payload: {
    reportId: number;
    recipient: string;
    subject: string;
    body: string;
  }) =>
    apiFetch<{ emailId: number; message: string }>('/api/admin/emails/draft', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminCorrectionDecision: (emailId: number, action: 'approve_send' | 'reject') =>
    apiFetch<{ message: string }>(`/api/admin/emails/correction/${emailId}/decision`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  adminSendEmail: (emailId: number) =>
    apiFetch<{ success: boolean; message: string }>(`/api/admin/emails/${emailId}/send`, {
      method: 'POST',
    }),
};
