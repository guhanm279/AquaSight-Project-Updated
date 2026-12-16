import type { FloodReport, Hotspot, RiskLevel, Severity } from '../../src/types.ts';
import * as config from '../config.ts';
import * as store from '../store.ts';
import {
  centroid,
  haversineDistanceM,
  nowUtc,
  parseTs,
  rainCategory,
  toIso,
} from './helpers.ts';

export const SEVERITY_SCORE = config.SEVERITY_SCORE;

export function reportDensityScore(count: number): number {
  if (count <= 1) return 2;
  if (count === 2) return 5;
  return 8;
}

export function rainfallScore(rainfallMm: number | null | undefined): number {
  if (rainfallMm === null || rainfallMm === undefined) return 2;
  if (rainfallMm < 2.5) return 2;
  return rainfallMm <= 7.5 ? 5 : 8;
}

export function calculateHazardScore(
  severity: string,
  reportCount: number,
  rainfallMm: number | null | undefined,
): number {
  const s = SEVERITY_SCORE[severity] ?? 2;
  const score = 0.4 * s + 0.3 * reportDensityScore(reportCount) + 0.3 * rainfallScore(rainfallMm);
  return Math.round(score * 10) / 10;
}

export function riskLevel(score: number, highInWindow = 0): RiskLevel {
  if (score >= config.ALERT_SCORE || highInWindow >= config.ALERT_HIGH_REPORTS) {
    return 'High';
  }
  return score >= config.MODERATE_SCORE ? 'Moderate' : 'Low';
}

function maxHighInWindow(members: Array<[Date, Severity]>, windowMin: number): number {
  const times = members
    .filter(([, sev]) => sev === 'High')
    .map(([t]) => t.getTime())
    .sort((a, b) => a - b);
  let best = 0;
  let lo = 0;
  for (let hi = 0; hi < times.length; hi++) {
    while ((times[hi] - times[lo]) / 60000 > windowMin) {
      lo++;
    }
    best = Math.max(best, hi - lo + 1);
  }
  return best;
}

export function computeHotspots(
  reportsInput?: FloodReport[],
  now?: Date,
  radiusM?: number,
  windowMin?: number,
): Hotspot[] {
  const rM = radiusM || config.HOTSPOT_RADIUS_M;
  const wMin = windowMin || config.HOTSPOT_WINDOW_MIN;
  const refNow = now || nowUtc();
  const reports = reportsInput ?? store.fetchReports({ statuses: ['Verified', 'Duplicate'] });

  const verified: Array<[Date, FloodReport]> = [];
  for (const r of reports) {
    const t = parseTs(r.timestamp);
    if (r.report_status === 'Verified' && t !== null) {
      verified.push([t, r]);
    }
  }
  verified.sort((a, b) => a[0].getTime() - b[0].getTime());

  const n = verified.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  const degLimit = (rM / 111_000) * 1.2;
  for (let i = 0; i < n; i++) {
    const [ti, ri] = verified[i];
    for (let j = i + 1; j < n; j++) {
      const [tj, rj] = verified[j];
      if ((tj.getTime() - ti.getTime()) / 60000 > wMin) break;
      if (Math.abs(ri.latitude - rj.latitude) > degLimit) continue;
      if (haversineDistanceM(ri.latitude, ri.longitude, rj.latitude, rj.longitude) <= rM) {
        const a = find(i);
        const b = find(j);
        if (a !== b) parent[b] = a;
      }
    }
  }

  const groups = new Map<number, number[]>();
  for (let idx = 0; idx < n; idx++) {
    const root = find(idx);
    const arr = groups.get(root) || [];
    arr.push(idx);
    groups.set(root, arr);
  }

  const byReport = new Map<number, Hotspot>();
  const hotspots: Hotspot[] = [];

  for (const idxs of groups.values()) {
    const members = idxs.map((i) => verified[i][1]);
    const times = idxs.map((i) => verified[i][0]);
    const hid = Math.min(...members.map((m) => m.report_id));
    const [lat, lon] = centroid(members.map((m) => [m.latitude, m.longitude]));
    const spread = Math.max(...members.map((m) => haversineDistanceM(lat, lon, m.latitude, m.longitude)));
    const rains = members.map((m) => m.rainfall_mm).filter((v): v is number => v !== null && v !== undefined);
    const rain = rains.length > 0 ? Math.max(...rains) : null;
    const highest = members.reduce((best, cur) =>
      (SEVERITY_SCORE[cur.severity] ?? 2) > (SEVERITY_SCORE[best.severity] ?? 2) ? cur : best,
    ).severity;
    const highWin = maxHighInWindow(
      times.map((t, i) => [t, members[i].severity]),
      wMin,
    );
    const score = calculateHazardScore(highest, members.length, rain);
    const level = riskLevel(score, highWin);

    let trigger: string;
    if (score >= config.ALERT_SCORE) {
      trigger = `Hazard score ${score.toFixed(1)} is at or above ${config.ALERT_SCORE}`;
    } else if (highWin >= config.ALERT_HIGH_REPORTS) {
      trigger = `${highWin} High-severity reports within ${wMin} minutes`;
    } else if (level === 'Moderate') {
      trigger = `Hazard score ${score.toFixed(1)} is in the moderate band (${config.MODERATE_SCORE}–${(config.ALERT_SCORE - 0.1).toFixed(1)})`;
    } else {
      trigger = 'Below alert thresholds';
    }

    const lastDate = new Date(Math.max(...times.map((t) => t.getTime())));
    const firstDate = new Date(Math.min(...times.map((t) => t.getTime())));
    const sortedMembersDesc = [...members].sort((a, b) => b.report_id - a.report_id);
    const landmark = sortedMembersDesc.find((m) => m.landmark)?.landmark || null;
    const confs = members.map((m) => m.ai_confidence).filter((v): v is number => v !== null && v !== undefined);
    const latestMember = members.reduce((best, cur) => {
      const bt = parseTs(best.timestamp)?.getTime() ?? 0;
      const ct = parseTs(cur.timestamp)?.getTime() ?? 0;
      return ct > bt ? cur : best;
    });

    const hs: Hotspot = {
      hotspot_id: hid,
      label: `H-${String(hid).padStart(3, '0')}`,
      reports: sortedMembersDesc,
      report_ids: [...members.map((m) => m.report_id)].sort((a, b) => a - b),
      report_count: members.length,
      duplicate_count: 0,
      highest_severity: highest,
      high_in_window: highWin,
      avg_confidence: confs.length > 0 ? confs.reduce((a, b) => a + b, 0) / confs.length : null,
      rainfall_mm: rain,
      rainfall_known: rain !== null,
      rain_label: rainCategory(rain),
      density_score: reportDensityScore(members.length),
      severity_score: SEVERITY_SCORE[highest] ?? 2,
      rain_score: rainfallScore(rain),
      hazard_score: score,
      level,
      trigger,
      latitude: lat,
      longitude: lon,
      radius_m: Math.max(60.0, spread + 35.0),
      first_time: toIso(firstDate),
      last_time: toIso(lastDate),
      last_timestamp: latestMember.timestamp,
      landmark,
      active: refNow.getTime() - lastDate.getTime() <= config.ACTIVE_WINDOW_HOURS * 3600_000,
    };
    hotspots.push(hs);
    for (const m of members) {
      byReport.set(m.report_id, hs);
    }
  }

  for (const r of reports) {
    if (r.report_status === 'Duplicate' && r.duplicate_of && byReport.has(r.duplicate_of)) {
      const hs = byReport.get(r.duplicate_of)!;
      hs.duplicate_count += 1;
      byReport.set(r.report_id, hs);
    }
  }

  hotspots.sort((a, b) => a.hotspot_id - b.hotspot_id);
  return hotspots;
}

export function hotspotForReport(hotspots: Hotspot[], reportId: number): Hotspot | null {
  return hotspots.find((h) => h.report_ids.includes(reportId)) || null;
}

export function refreshHotspotsAndScores(now?: Date): Hotspot[] {
  const reports = store.fetchReports({ statuses: ['Verified', 'Duplicate'] });
  const hotspots = computeHotspots(reports, now);
  const byMember = new Map<number, Hotspot>();
  for (const h of hotspots) {
    for (const rid of h.report_ids) {
      byMember.set(rid, h);
    }
  }
  const rows: Array<[number, number, number, number]> = [];
  for (const r of reports) {
    let h = byMember.get(r.report_id);
    if (!h && r.report_status === 'Duplicate' && r.duplicate_of) {
      h = byMember.get(r.duplicate_of);
    }
    if (h) {
      const alerting = h.active && (h.level === 'High' || h.level === 'Moderate') ? 1 : 0;
      rows.push([r.report_id, h.hotspot_id, h.hazard_score, alerting]);
    }
  }
  store.applyAnalysis(rows);
  return hotspots;
}
