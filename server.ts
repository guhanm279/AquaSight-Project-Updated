import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import type { Hotspot, ReportStatus, Severity } from './src/types.ts';
import * as config from './server/config.ts';
import * as store from './server/store.ts';
import {
  dispatchNotifications,
  getActiveAlerts,
  sendTelegramAlert,
  telegramConfigured,
} from './server/utils/alertUtils.ts';
import * as demoUtils from './server/utils/demoUtils.ts';
import { brevoConfigured, EmailError, sendAuthorityEmail } from './server/utils/emailService.ts';
import {
  fmtClock,
  fmtCoords,
  getPilotWeather,
  haversineDistanceM,
  hourlyCounts,
  nowUtc,
  parseTs,
  reverseGeocode,
  rptId,
  searchGeocode,
  timeAgo,
  toIso,
  validCoordinates,
} from './server/utils/helpers.ts';
import { computeHotspots, refreshHotspotsAndScores } from './server/utils/hotspotUtils.ts';
import { removePhoto } from './server/utils/imageUtils.ts';
import { generateComplaintPdfBuffer } from './server/utils/pdfService.ts';
import { getModelStatus, ReportError, submitReport } from './server/utils/reportService.ts';
import { warmMobileNetWorker } from './server/utils/modelWorker.ts';

const PORT = Number(process.env.PORT || 3000);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}
const HOST = '0.0.0.0';
const MAX_FAILS = 5;
const LOCK_MS = 60_000;

const adminSessions = new Map<string, { username: string; createdAt: number }>();
let failedAttempts = 0;
let lockUntilMs = 0;

function extractToken(req: express.Request): string | null {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const custom = req.headers['x-admin-token'];
  return typeof custom === 'string' && custom.trim() ? custom.trim() : null;
}

function getSessionUser(req: express.Request): string | null {
  const token = extractToken(req);
  if (!token) return null;
  return adminSessions.get(token)?.username ?? null;
}

function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  if (!config.adminCredentialsConfigured()) {
    res.status(403).json({
      error:
        'Admin sign-in is disabled until ADMIN_USERNAME and a non-default ADMIN_PASSWORD are configured.',
    });
    return;
  }
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }
  next();
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) {
    // Burn comparable time
    crypto.timingSafeEqual(ba, ba);
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

function buildPublicConfig() {
  return {
    pilotName: config.PILOT_NAME,
    defaultLat: config.DEFAULT_LAT,
    defaultLon: config.DEFAULT_LON,
    pilotRadiusKm: config.PILOT_RADIUS_KM,
    appTimezone: config.APP_TIMEZONE,
    activeWindowHours: config.ACTIVE_WINDOW_HOURS,
    alertScore: config.ALERT_SCORE,
    moderateScore: config.MODERATE_SCORE,
    alertHighReports: config.ALERT_HIGH_REPORTS,
    hotspotRadiusM: config.HOTSPOT_RADIUS_M,
    hotspotWindowMin: config.HOTSPOT_WINDOW_MIN,
    rainPresets: config.RAIN_PRESETS,
    correctionDepartmentEmail: config.CORRECTION_DEPARTMENT_EMAIL,
    telegramConfigured: telegramConfigured(),
    brevoConfigured: brevoConfigured(),
    adminConfigured: config.adminCredentialsConfigured(),
    cartoApiKey: config.CARTO_API_KEY,
    mapillaryConfigured: Boolean(config.MAPILLARY_ACCESS_TOKEN),
    geoToleranceM: config.GEO_TOLERANCE_M,
    photoFreshnessMinutes: config.PHOTO_FRESHNESS_MINUTES,
    modelStatus: getModelStatus(),
  };
}

async function addLiveWeather(hotspots: Hotspot[]): Promise<Hotspot[]> {
  return Promise.all(
    hotspots.map(async (hotspot) => {
      if (!hotspot.active || hotspot.level === 'Low') return hotspot;
      const weather = await getPilotWeather(hotspot.latitude, hotspot.longitude);
      return {
        ...hotspot,
        current_rainfall_mm: weather.rainfall_mm,
        current_weather_source: weather.source,
        current_weather_updated_at: weather.updated_at,
      };
    }),
  );
}

async function afterAdminChange(msg: string) {
  const hotspots = refreshHotspotsAndScores();
  const note = await dispatchNotifications(getActiveAlerts(hotspots));
  return {
    message: note.length > 0 ? `${msg}  ${note.join(' ')}` : msg,
    hotspots,
  };
}

interface MapillaryNearbyImage {
  available: boolean;
  imageUrl: string | null;
  capturedAt: string | null;
}

async function findNearbyMapillaryImage(lat: number, lon: number): Promise<MapillaryNearbyImage> {
  if (!config.MAPILLARY_ACCESS_TOKEN) {
    return { available: false, imageUrl: null, capturedAt: null };
  }
  const latDelta = 0.0015;
  const lonDelta = latDelta / Math.max(Math.cos((lat * Math.PI) / 180), 0.01);
  const west = Math.max(-180, lon - lonDelta);
  const south = Math.max(-90, lat - latDelta);
  const east = Math.min(180, lon + lonDelta);
  const north = Math.min(90, lat + latDelta);
  const params = new URLSearchParams({
    access_token: config.MAPILLARY_ACCESS_TOKEN,
    fields: 'id,thumb_1024_url,computed_geometry,captured_at',
    bbox: `${west},${south},${east},${north}`,
    limit: '20',
  });
  try {
    const response = await fetch(`https://graph.mapillary.com/images?${params.toString()}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      console.error('Mapillary nearby imagery request returned HTTP', response.status);
      return { available: false, imageUrl: null, capturedAt: null };
    }
    const result = (await response.json()) as {
      data?: Array<{
        thumb_1024_url?: string;
        captured_at?: string | number;
        computed_geometry?: { coordinates?: [number, number] };
      }>;
    };
    const nearest = (result.data || [])
      .map((image) => {
        const [imageLon, imageLat] = image.computed_geometry?.coordinates || [];
        return {
          image,
          distance:
            imageLat !== undefined &&
            imageLon !== undefined &&
            Number.isFinite(imageLat) &&
            Number.isFinite(imageLon)
              ? haversineDistanceM(lat, lon, imageLat, imageLon)
              : Infinity,
        };
      })
      .filter(
        (entry) =>
          entry.distance <= 200 &&
          typeof entry.image.thumb_1024_url === 'string' &&
          entry.image.thumb_1024_url.startsWith('https://'),
      )
      .sort((a, b) => a.distance - b.distance)[0]?.image;
    return {
      available: Boolean(nearest),
      imageUrl: nearest?.thumb_1024_url || null,
      capturedAt: nearest?.captured_at ? String(nearest.captured_at) : null,
    };
  } catch (error) {
    console.error(
      'Mapillary nearby imagery request failed; the Leaflet map remains available.',
      error instanceof Error ? error.message : error,
    );
    return { available: false, imageUrl: null, capturedAt: null };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '60mb' }));

  // ------------------------------------------------------------------ public API
  app.get('/api/config', (_req, res) => {
    res.json({
      config: buildPublicConfig(),
      clock: fmtClock(),
      totalReports: Object.values(store.countByStatus()).reduce((a, b) => a + b, 0),
    });
  });

  app.get('/api/overview', async (_req, res) => {
    const hotspots = await addLiveWeather(computeHotspots());
    const alerts = getActiveAlerts(hotspots).map((a) => ({
      ...a,
      telegram_sent: store.alertAlreadySent(a.hotspot_id, 'High', 'telegram'),
    }));
    const statusCounts = store.countByStatus();
    const totalReports = Object.values(statusCounts).reduce((a, b) => a + b, 0);
    const demoCount = store.countDemo();
    const since24h = toIso(new Date(nowUtc().getTime() - 24 * 3600_000));
    const dayReports = store.fetchReports({ sinceIso: since24h });
    const latestVerified = store.fetchReports({ status: 'Verified', limit: 5 });
    const weather = await getPilotWeather(config.DEFAULT_LAT, config.DEFAULT_LON);

    res.json({
      hotspots,
      alerts,
      statusCounts,
      totalReports,
      demoCount,
      dayCount: dayReports.length,
      hourlyCounts: hourlyCounts(dayReports),
      latestVerified,
      weather,
      clock: fmtClock(),
    });
  });

  app.get('/api/weather', async (req, res) => {
    const lat = Number(req.query.lat ?? config.DEFAULT_LAT);
    const lon = Number(req.query.lon ?? config.DEFAULT_LON);
    if (!validCoordinates(lat, lon)) {
      res.status(400).json({ error: 'Invalid coordinates.' });
      return;
    }
    const weather = await getPilotWeather(lat, lon);
    res.json({ weather });
  });

  app.get('/api/geocode/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!validCoordinates(lat, lon)) {
      res.status(400).json({ error: 'Invalid coordinates.' });
      return;
    }
    const place = await reverseGeocode(lat, lon);
    res.json({ place });
  });

  app.get('/api/geocode/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    if (q.trim().length < 2) {
      res.json({ results: [] });
      return;
    }
    const results = await searchGeocode(q, config.DEFAULT_LAT, config.DEFAULT_LON);
    res.json({ results });
  });

  app.get('/api/mapillary/nearby', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!validCoordinates(lat, lon)) {
      res.status(400).json({ error: 'Invalid Mapillary coordinates.' });
      return;
    }
    res.json(await findNearbyMapillaryImage(lat, lon));
  });

  app.get('/api/streetview/metadata', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!validCoordinates(lat, lon)) {
      res.status(400).json({ error: 'Invalid Street View coordinates.' });
      return;
    }
    const imagery = await findNearbyMapillaryImage(lat, lon);
    res.json({ available: imagery.available, date: imagery.capturedAt });
  });

  app.get('/api/map', async (req, res) => {
    const hoursRaw = req.query.hours;
    const hours = hoursRaw && hoursRaw !== 'all' ? Number(hoursRaw) : null;
    let reports = store.fetchReports({ statuses: ['Verified', 'Needs Review'] });
    if (hours && Number.isFinite(hours) && hours > 0) {
      const sinceMs = nowUtc().getTime() - hours * 3600_000;
      reports = reports.filter((r) => {
        const dt = parseTs(r.timestamp);
        return (dt ? dt.getTime() : sinceMs) >= sinceMs;
      });
    }
    const hotspots = await addLiveWeather(computeHotspots());
    const ridSet = new Set(reports.map((r) => r.report_id));
    const visibleHotspots = hotspots.filter((h) => h.report_ids.some((id) => ridSet.has(id)));
    res.json({
      reports,
      hotspots,
      visibleHotspots,
      demoCount: store.countDemo(),
      clock: fmtClock(),
    });
  });

  app.get('/api/alerts', async (_req, res) => {
    const hotspots = await addLiveWeather(computeHotspots());
    const alerts = getActiveAlerts(hotspots).map((a) => ({
      ...a,
      telegram_sent: store.alertAlreadySent(a.hotspot_id, 'High', 'telegram'),
    }));
    res.json({
      hotspots,
      alerts,
      demoCount: store.countDemo(),
      telegramConfigured: telegramConfigured(),
      clock: fmtClock(),
    });
  });

  app.get('/api/photos/:filename', (req, res) => {
    const filename = path.basename(req.params.filename || '');
    const stored = store.getPhotoBuffer(filename);
    if (!stored) {
      res.status(404).json({ error: 'Photo not found.' });
      return;
    }
    res.setHeader('Content-Type', stored.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(stored.buffer);
  });

  app.post('/api/reports', async (req, res) => {
    try {
      const {
        photosBase64,
        photoMetadata: rawPhotoMetadata,
        liveLatitude,
        liveLongitude,
        liveAccuracyM,
        latitude,
        longitude,
        severity,
        description,
        landmark,
        rainfallChoice,
        rainfallOverrideMm,
        requestCorrection,
        correctionNote,
      } = req.body || {};

      if (
        !Array.isArray(photosBase64) ||
        photosBase64.some((p) => typeof p !== 'string') ||
        !Array.isArray(rawPhotoMetadata)
      ) {
        throw new ReportError('Please attach photographs and their capture details.');
      }
      const photos = photosBase64.map((p: string) =>
        Buffer.from(p.includes(',') ? p.split(',', 2)[1] : p, 'base64'),
      );
      const photoMetadata = rawPhotoMetadata.map((entry: unknown, i: number) => {
        if (typeof entry !== 'object' || entry === null) {
          throw new ReportError(`Photo ${i + 1} has invalid capture details.`);
        }
        const metadata = entry as Record<string, unknown>;
        if (metadata.source !== 'camera' && metadata.source !== 'gallery') {
          throw new ReportError(`Photo ${i + 1} has invalid capture details.`);
        }
        const source: 'camera' | 'gallery' = metadata.source;
        return {
          source,
          latitude: Number(metadata.latitude),
          longitude: Number(metadata.longitude),
          takenAt: typeof metadata.takenAt === 'string' ? metadata.takenAt : '',
          heading:
            metadata.heading === null || metadata.heading === undefined
              ? null
              : Number(metadata.heading),
        };
      });

      const result = await submitReport({
        photos,
        photoMetadata,
        liveLatitude: Number(liveLatitude),
        liveLongitude: Number(liveLongitude),
        liveAccuracyM:
          liveAccuracyM === null || liveAccuracyM === undefined || liveAccuracyM === ''
            ? null
            : Number(liveAccuracyM),
        latitude: Number(latitude),
        longitude: Number(longitude),
        severity: severity as Severity,
        description: typeof description === 'string' ? description : '',
        landmark: typeof landmark === 'string' ? landmark : '',
        rainfallChoice: typeof rainfallChoice === 'string' ? rainfallChoice : undefined,
        rainfallOverrideMm:
          rainfallOverrideMm === '' || rainfallOverrideMm === null || rainfallOverrideMm === undefined
            ? null
            : Number(rainfallOverrideMm),
        requestCorrection: Boolean(requestCorrection),
        correctionNote: typeof correctionNote === 'string' ? correctionNote : '',
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof ReportError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to submit report.' });
    }
  });

  // ------------------------------------------------------------------ admin auth
  app.get('/api/admin/session', (req, res) => {
    const username = getSessionUser(req);
    const lockRemainingSec = Math.max(0, Math.ceil((lockUntilMs - Date.now()) / 1000));
    res.json({
      authenticated: Boolean(username),
      username,
      configured: config.adminCredentialsConfigured(),
      lockRemainingSec,
    });
  });

  app.post('/api/admin/login', (req, res) => {
    if (!config.adminCredentialsConfigured()) {
      res.status(403).json({
        error:
          'Admin sign-in is disabled until ADMIN_USERNAME and a non-default ADMIN_PASSWORD are configured.',
      });
      return;
    }
    const now = Date.now();
    if (lockUntilMs > now) {
      const secs = Math.ceil((lockUntilMs - now) / 1000);
      res.status(429).json({ error: `Too many failed attempts. Try again in ${secs} s.`, lockRemainingSec: secs });
      return;
    }

    const { username = '', password = '' } = req.body || {};
    const [u, p] = config.adminCredentials();
    if (safeEqual(String(username), u) && safeEqual(String(password), p)) {
      failedAttempts = 0;
      lockUntilMs = 0;
      const token = crypto.randomBytes(24).toString('hex');
      adminSessions.set(token, { username: u, createdAt: now });
      res.json({ authenticated: true, username: u, token });
      return;
    }

    failedAttempts += 1;
    if (failedAttempts >= MAX_FAILS) {
      lockUntilMs = now + LOCK_MS;
      failedAttempts = 0;
    }
    const lockRemainingSec = Math.max(0, Math.ceil((lockUntilMs - Date.now()) / 1000));
    res.status(401).json({ error: 'Incorrect username or password.', lockRemainingSec });
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = extractToken(req);
    if (token) adminSessions.delete(token);
    res.json({ authenticated: false });
  });

  // ------------------------------------------------------------------ admin operations
  app.get('/api/admin/reports', requireAdmin, (_req, res) => {
    res.json({
      reports: store.fetchReports(),
      statusCounts: store.countByStatus(),
      alertLog: store.recentAlertLog(6),
    });
  });

  app.post('/api/admin/reports/:id/status', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const { status, note, duplicateOf } = req.body || {};
    const rep = store.getReport(id);
    if (!rep) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    try {
      store.updateReportStatus(
        id,
        status as ReportStatus,
        note ?? undefined,
        duplicateOf ? Number(duplicateOf) : undefined,
      );
      let msg = `${rptId(rep)} updated.`;
      if (status === 'Verified') msg = `${rptId(rep)} approved and added to the map.`;
      else if (status === 'Rejected') msg = `${rptId(rep)} rejected and removed from the public map.`;
      else if (status === 'Duplicate') msg = `${rptId(rep)} merged as duplicate.`;
      const out = await afterAdminChange(msg);
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Status update failed.' });
    }
  });

  app.post('/api/admin/reports/:id/rainfall', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const { preset } = req.body || {};
    const rep = store.getReport(id);
    if (!rep) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    const mm = config.RAIN_PRESETS[String(preset)];
    if (mm === undefined) {
      res.status(400).json({ error: 'Invalid rainfall preset.' });
      return;
    }
    store.setRainfall(id, mm, 'manual');
    const out = await afterAdminChange(`Rainfall for ${rptId(rep)} set to ${String(preset).toLowerCase()}.`);
    res.json(out);
  });

  app.delete('/api/admin/reports/:id', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const rep = store.getReport(id);
    if (!rep) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    const photoPath = store.deleteReport(id);
    removePhoto(photoPath);
    const out = await afterAdminChange(`${rptId(rep)} deleted.`);
    res.json(out);
  });

  app.get('/api/admin/reports/:id/pdf', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const rep = store.getReport(id);
    if (!rep) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    try {
      const pdf = await generateComplaintPdfBuffer(rep);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${pdf.filename}"`);
      res.send(pdf.buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'PDF generation failed.' });
    }
  });

  app.get('/api/admin/reports/csv', requireAdmin, (_req, res) => {
    const rows = store.fetchReports();
    const escCsv = (val: unknown) => {
      const s = val === null || val === undefined ? '' : String(val);
      return `"${s.replace(/"/g, '""')}"`;
    };
    const header = [
      'Report ID',
      'Location',
      'Severity',
      'AI prediction',
      'Status',
      'Rainfall (mm/hr)',
      'Hazard score',
      'Timestamp',
      'Latitude',
      'Longitude',
    ];
    const lines = [header.map(escCsv).join(',')];
    for (const r of rows) {
      const loc = r.landmark || fmtCoords(r.latitude, r.longitude);
      const ai =
        r.ai_prediction && r.ai_confidence !== null && r.ai_confidence !== undefined
          ? `${r.ai_prediction} (${Math.round(r.ai_confidence * 100)}%)`
          : '—';
      const ts = `${fmtClock(r.timestamp)} · ${timeAgo(r.timestamp)}`;
      lines.push(
        [
          rptId(r),
          loc,
          r.severity.toUpperCase(),
          ai,
          r.report_status,
          r.rainfall_mm ?? '',
          r.hazard_score ?? '',
          ts,
          r.latitude,
          r.longitude,
        ]
          .map(escCsv)
          .join(','),
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="aquasight_reports.csv"');
    res.send(lines.join('\n'));
  });

  app.post('/api/admin/ops/demo/load', requireAdmin, async (_req, res) => {
    const count = demoUtils.loadDemoScenario();
    const out = await afterAdminChange(`Loaded ${count} demonstration reports.`);
    res.json(out);
  });

  app.post('/api/admin/ops/demo/clear', requireAdmin, async (_req, res) => {
    demoUtils.clearDemoData();
    const out = await afterAdminChange('Demonstration data removed.');
    res.json(out);
  });

  app.post('/api/admin/ops/recompute', requireAdmin, async (_req, res) => {
    const out = await afterAdminChange('Hotspots and hazard scores recomputed.');
    res.json(out);
  });

  app.post('/api/admin/ops/telegram-test', requireAdmin, async (_req, res) => {
    const [ok, msg] = await sendTelegramAlert(
      { label: 'TEST' },
      'AquaSight test message — Telegram is connected.',
    );
    res.status(ok ? 200 : 400).json({ ok, message: msg });
  });

  // ------------------------------------------------------------------ admin authority emails
  app.get('/api/admin/emails', requireAdmin, (_req, res) => {
    const pending = store.correctionEmailRequests('Pending Review').map((reqItem) => ({
      ...reqItem,
      report: store.getReport(reqItem.report_id),
    }));
    res.json({
      pendingCorrections: pending,
      history: store.recentEmailLog(20),
      verifiedReports: store.fetchReports({ status: 'Verified' }),
      alertLog: store.recentAlertLog(6),
    });
  });

  app.post('/api/admin/emails/draft', requireAdmin, (req, res) => {
    const { reportId, recipient, subject, body } = req.body || {};
    try {
      const emailId = store.createEmailDraft(
        Number(reportId),
        String(recipient || ''),
        String(subject || ''),
        String(body || ''),
        toIso(nowUtc()),
      );
      res.status(201).json({
        emailId,
        message: `Email draft #${emailId} saved successfully.`,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not save draft.' });
    }
  });

  app.post('/api/admin/emails/correction/:emailId/decision', requireAdmin, async (req, res) => {
    const emailId = Number(req.params.emailId);
    const { action } = req.body || {};
    try {
      if (action === 'reject') {
        store.updateCorrectionRequestStatus(emailId, 'Rejected');
        res.json({ message: 'Correction email request rejected.' });
        return;
      }
      if (action === 'approve_send') {
        const draft = store.getEmailDraft(emailId);
        if (!draft) throw new Error('Correction request not found.');
        const report = store.getReport(draft.report_id);
        if (!report || report.report_status !== 'Verified') {
          throw new Error('Approve the linked report in the review queue before sending an email.');
        }
        const pdf = await generateComplaintPdfBuffer(report);
        store.updateCorrectionRequestStatus(emailId, 'Approved');
        const result = await sendAuthorityEmail(emailId, [
          { name: pdf.filename, buffer: pdf.buffer },
        ]);
        res.json(result);
        return;
      }
      res.status(400).json({ error: 'Invalid decision action.' });
    } catch (err) {
      if (err instanceof EmailError) {
        res.status(400).json({ error: `Correction email was not sent: ${err.message}` });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Action failed.' });
    }
  });

  app.post('/api/admin/emails/:emailId/send', requireAdmin, async (req, res) => {
    const emailId = Number(req.params.emailId);
    try {
      const email = store.getEmailDraft(emailId);
      if (!email) throw new EmailError('Email draft not found.');
      const report = store.getReport(email.report_id);
      if (!report || report.report_status !== 'Verified') {
        throw new EmailError('Only existing verified reports can be forwarded.');
      }
      const pdf = await generateComplaintPdfBuffer(report);
      const result = await sendAuthorityEmail(emailId, [
        { name: pdf.filename, buffer: pdf.buffer },
      ]);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: `Email sending failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
    }
  });

  // ------------------------------------------------------------------ Vite / static SPA
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(config.ROOT, 'dist');
    app.use(express.static(distDir));
    app.get('/{*path}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`AquaSight server running at http://${HOST}:${PORT}`);
    if ((process.env.AQUASIGHT_BACKEND || '').trim().toLowerCase() !== 'none') {
      void warmMobileNetWorker().catch((error: unknown) => {
        console.error(
          'MobileNetV2 initialization failed; Hydro-Vision fallback remains active.',
          error instanceof Error ? error.message : error,
        );
      });
    }
  });
}

startServer();
