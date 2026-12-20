import type {
  EvidencePhoto,
  AlertLogEntry,
  AuthorityEmailEntry,
  FloodReport,
  ReportStatus,
} from '../src/types.ts';
import * as config from './config.ts';
import { nowUtc, toIso } from './utils/helpers.ts';

export const STATUSES: ReportStatus[] = ['Verified', 'Needs Review', 'Rejected', 'Duplicate'];
export const CORRECTION_REQUEST_STATUSES = ['Pending Review', 'Approved', 'Rejected'] as const;

interface StoredPhoto {
  buffer: Buffer;
  mimeType: string;
}

const reports: FloodReport[] = [];
let nextReportId = 1;

const alertLog: AlertLogEntry[] = [];
let nextAlertId = 1;

const emailLog: AuthorityEmailEntry[] = [];
let nextEmailId = 1;

const photoStore = new Map<string, StoredPhoto>();

export function savePhotoBuffer(filename: string, buffer: Buffer, mimeType: string): string {
  photoStore.set(filename, { buffer, mimeType });
  return `/api/photos/${filename}`;
}

export function getPhotoBuffer(filename: string): StoredPhoto | undefined {
  return photoStore.get(filename);
}

export function removePhotoBuffer(photoPath: string | null | undefined): void {
  if (!photoPath) return;
  const filename = photoPath.split('/').pop();
  if (filename) {
    photoStore.delete(filename);
  }
}

export interface InsertReportInput {
  photo_path: string;
  photo_hash: string | null;
  latitude: number;
  longitude: number;
  severity: 'Low' | 'Medium' | 'High';
  description: string;
  landmark: string;
  timestamp: string;
  ai_prediction: string | null;
  ai_confidence: number | null;
  ai_backend: string | null;
  report_status: ReportStatus;
  review_note: string | null;
  duplicate_of?: number | null;
  rainfall_mm: number | null;
  rainfall_source: string | null;
  is_demo: number;
  evidence?: EvidencePhoto[];
}

export interface CorrectionRequestInput {
  recipient: string;
  subject: string;
  body: string;
  request_note?: string;
  created_at: string;
}

export function insertReport(
  report: InsertReportInput,
  correctionRequest?: CorrectionRequestInput | null,
): number {
  if (correctionRequest) {
    const recipient = (correctionRequest.recipient || '').trim();
    const subject = (correctionRequest.subject || '').trim();
    const body = (correctionRequest.body || '').trim();
    const createdAt = correctionRequest.created_at;
    if (!recipient || !subject || !body || !createdAt) {
      throw new Error('Correction email request details are incomplete.');
    }
    if (recipient !== config.CORRECTION_DEPARTMENT_EMAIL) {
      throw new Error('Correction email requests must use the configured department address.');
    }
  }

  const reportId = nextReportId++;
  const row: FloodReport = {
    report_id: reportId,
    photo_path: report.photo_path || '',
    photo_hash: report.photo_hash ?? null,
    latitude: report.latitude,
    longitude: report.longitude,
    severity: report.severity,
    description: report.description || '',
    landmark: report.landmark || '',
    timestamp: report.timestamp,
    ai_prediction: report.ai_prediction ?? null,
    ai_confidence: report.ai_confidence ?? null,
    ai_backend: report.ai_backend ?? null,
    report_status: report.report_status,
    review_note: report.review_note ?? null,
    duplicate_of: report.duplicate_of ?? null,
    hotspot_id: null,
    rainfall_mm: report.rainfall_mm ?? null,
    rainfall_source: report.rainfall_source ?? null,
    hazard_score: null,
    alert_sent: 0,
    is_demo: report.is_demo ? 1 : 0,
    ...(report.evidence ? { evidence: report.evidence } : {}),
  };
  reports.push(row);

  if (correctionRequest) {
    emailLog.push({
      email_id: nextEmailId++,
      report_id: reportId,
      recipient: correctionRequest.recipient.trim(),
      subject: correctionRequest.subject.trim(),
      body: correctionRequest.body.trim(),
      status: 'Draft',
      provider_message_id: null,
      error_message: null,
      created_at: correctionRequest.created_at,
      updated_at: correctionRequest.created_at,
      sent_at: null,
      request_type: 'correction',
      request_status: 'Pending Review',
      request_note: correctionRequest.request_note || '',
    });
  }

  return reportId;
}

export function fetchReports(opts?: {
  status?: ReportStatus;
  statuses?: ReportStatus[];
  sinceIso?: string;
  limit?: number;
}): FloodReport[] {
  let out = reports.slice();
  if (opts?.status) {
    out = out.filter((r) => r.report_status === opts.status);
  }
  if (opts?.statuses && opts.statuses.length > 0) {
    const allowed = new Set(opts.statuses);
    out = out.filter((r) => allowed.has(r.report_status));
  }
  if (opts?.sinceIso) {
    const since = opts.sinceIso;
    out = out.filter((r) => r.timestamp >= since);
  }
  out.sort((a, b) => {
    if (b.timestamp !== a.timestamp) return b.timestamp.localeCompare(a.timestamp);
    return b.report_id - a.report_id;
  });
  if (opts?.limit && opts.limit > 0) {
    out = out.slice(0, opts.limit);
  }
  return out.map((r) => ({ ...r }));
}

export function getReport(reportId: number): FloodReport | null {
  const found = reports.find((r) => r.report_id === reportId);
  return found ? { ...found } : null;
}

export function countByStatus(): Record<ReportStatus, number> {
  const out: Record<ReportStatus, number> = {
    Verified: 0,
    'Needs Review': 0,
    Rejected: 0,
    Duplicate: 0,
  };
  for (const r of reports) {
    out[r.report_status] = (out[r.report_status] || 0) + 1;
  }
  return out;
}

export function countDemo(): number {
  return reports.filter((r) => r.is_demo === 1).length;
}

export function updateReportStatus(
  reportId: number,
  status: ReportStatus,
  note?: string | null,
  duplicateOf?: number | null,
): void {
  if (!STATUSES.includes(status)) {
    throw new Error('Invalid report status');
  }
  const rep = reports.find((r) => r.report_id === reportId);
  if (!rep) return;
  rep.report_status = status;
  if (note !== undefined && note !== null) {
    rep.review_note = note;
  }
  rep.duplicate_of = status === 'Duplicate' ? (duplicateOf ?? null) : null;
}

export function setRainfall(reportId: number, rainfallMm: number, source = 'manual'): void {
  const rep = reports.find((r) => r.report_id === reportId);
  if (!rep) return;
  rep.rainfall_mm = rainfallMm;
  rep.rainfall_source = source;
}

export function deleteReport(reportId: number): string | null {
  const idx = reports.findIndex((r) => r.report_id === reportId);
  if (idx === -1) return null;
  const [removed] = reports.splice(idx, 1);
  for (const r of reports) {
    if (r.duplicate_of === reportId) {
      r.duplicate_of = null;
    }
  }
  for (const extra of removed.evidence || []) {
    if (extra.photo_path !== removed.photo_path) removePhotoBuffer(extra.photo_path);
  }
  return removed.photo_path;
}

export function deleteDemoReports(): string[] {
  const paths: string[] = [];
  for (let i = reports.length - 1; i >= 0; i--) {
    if (reports[i].is_demo === 1) {
      paths.push(reports[i].photo_path);
      reports.splice(i, 1);
    }
  }
  alertLog.length = 0;
  return paths;
}

export function applyAnalysis(rows: Array<[number, number, number, number]>): void {
  for (const r of reports) {
    r.hotspot_id = null;
    r.hazard_score = null;
  }
  const byId = new Map<number, [number, number, number]>();
  for (const [rid, hid, score, alertFlag] of rows) {
    byId.set(rid, [hid, score, alertFlag]);
  }
  for (const r of reports) {
    const match = byId.get(r.report_id);
    if (match) {
      r.hotspot_id = match[0];
      r.hazard_score = match[1];
      r.alert_sent = Math.max(r.alert_sent || 0, match[2]);
    }
  }
}

export function logAlert(
  hotspotKey: number,
  level: string,
  channel: string,
  ok: boolean,
  message: string,
  sentAt: string,
): void {
  alertLog.push({
    id: nextAlertId++,
    hotspot_key: hotspotKey,
    level,
    channel,
    sent_at: sentAt,
    ok: ok ? 1 : 0,
    message,
  });
}

export function alertAlreadySent(hotspotKey: number, level: string, channel: string): boolean {
  return alertLog.some(
    (entry) =>
      entry.hotspot_key === hotspotKey &&
      entry.level === level &&
      entry.channel === channel &&
      entry.ok === 1,
  );
}

export function recentAlertLog(limit = 20): AlertLogEntry[] {
  return alertLog.slice(-limit).reverse().map((e) => ({ ...e }));
}

export function createEmailDraft(
  reportId: number,
  recipient: string,
  subject: string,
  body: string,
  createdAt: string,
): number {
  if (!recipient || !recipient.trim()) {
    throw new Error('An email recipient is required.');
  }
  if (!getReport(reportId)) {
    throw new Error(`Report ${reportId} does not exist.`);
  }
  const emailId = nextEmailId++;
  emailLog.push({
    email_id: emailId,
    report_id: reportId,
    recipient: recipient.trim(),
    subject: subject || '',
    body: body || '',
    status: 'Draft',
    provider_message_id: null,
    error_message: null,
    created_at: createdAt,
    updated_at: createdAt,
    sent_at: null,
    request_type: 'manual',
    request_status: 'Not Required',
    request_note: null,
  });
  return emailId;
}

export function correctionEmailRequests(
  status: 'Pending Review' | 'Approved' | 'Rejected' = 'Pending Review',
): AuthorityEmailEntry[] {
  return emailLog
    .filter((e) => e.request_type === 'correction' && e.request_status === status)
    .sort((a, b) => a.email_id - b.email_id)
    .map((e) => ({ ...e }));
}

export function updateCorrectionRequestStatus(
  emailId: number,
  status: 'Approved' | 'Rejected',
): void {
  const entry = emailLog.find(
    (e) =>
      e.email_id === emailId &&
      e.request_type === 'correction' &&
      e.request_status === 'Pending Review',
  );
  if (!entry) {
    throw new Error('Correction request not found or already reviewed.');
  }
  entry.request_status = status;
  entry.updated_at = toIso(nowUtc());
}

export function getEmailDraft(emailId: number): AuthorityEmailEntry | null {
  const found = emailLog.find((e) => e.email_id === emailId);
  return found ? { ...found } : null;
}

export function markEmailSent(
  emailId: number,
  sentAt: string,
  providerMessageId: string | null = null,
): void {
  const entry = emailLog.find(
    (e) => e.email_id === emailId && (e.status === 'Draft' || e.status === 'Failed'),
  );
  if (!entry) {
    throw new Error('Email record not found or it has already been marked as sent.');
  }
  entry.status = 'Sent';
  entry.sent_at = sentAt;
  entry.updated_at = sentAt;
  entry.provider_message_id = providerMessageId;
  entry.error_message = null;
}

export function markEmailFailed(emailId: number, updatedAt: string, errorMessage: string): void {
  const entry = emailLog.find(
    (e) => e.email_id === emailId && (e.status === 'Draft' || e.status === 'Failed'),
  );
  if (!entry) {
    throw new Error('Email record not found or it has already been marked as sent.');
  }
  entry.status = 'Failed';
  entry.updated_at = updatedAt;
  entry.error_message = String(errorMessage).slice(0, 2000);
}

export function recentEmailLog(limit = 20): AuthorityEmailEntry[] {
  return emailLog.slice(-limit).reverse().map((e) => ({ ...e }));
}

export function emailLogForReport(reportId: number): AuthorityEmailEntry[] {
  return emailLog
    .filter((e) => e.report_id === reportId)
    .sort((a, b) => b.email_id - a.email_id)
    .map((e) => ({ ...e }));
}
