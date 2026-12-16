import type { Hotspot } from '../../src/types.ts';
import * as config from '../config.ts';
import * as store from '../store.ts';
import { fmtLocal, nowUtc, rainText, toIso } from './helpers.ts';
import { computeHotspots } from './hotspotUtils.ts';

const LEVEL_RANK: Record<string, number> = { High: 0, Moderate: 1, Low: 2 };

export const ADVICE: Record<string, string[]> = {
  High: ['Avoid this route if possible.', 'Maintenance team may need to check drainage.'],
  Moderate: ['Use caution and expect slow traffic.', 'Keep an eye on this location; conditions may worsen.'],
  Low: ['No action needed.'],
};

export function getActiveAlerts(hotspotsInput?: Hotspot[]): Hotspot[] {
  const hs = hotspotsInput ?? computeHotspots();
  const alerts = hs.filter((h) => h.active && (h.level === 'High' || h.level === 'Moderate' || h.level === 'Low'));
  return alerts.sort((a, b) => {
    const rankDiff = (LEVEL_RANK[a.level] ?? 9) - (LEVEL_RANK[b.level] ?? 9);
    if (rankDiff !== 0) return rankDiff;
    if (b.hazard_score !== a.hazard_score) return b.hazard_score - a.hazard_score;
    return b.report_count - a.report_count;
  });
}

export function alertTitle(alert: Partial<Hotspot>): string {
  return alert.landmark || `Hotspot ${alert.label || ''}`.trim();
}

export function telegramConfigured(): boolean {
  const [token, chat] = config.telegramCredentials();
  return Boolean(token && chat);
}

export function buildTelegramText(alert: Hotspot): string {
  return (
    '🚨 AquaSight High Flood Alert\n\n' +
    `Location: ${alertTitle(alert)}\n` +
    `Verified reports: ${alert.report_count ?? 1}\n` +
    `Severity: ${alert.highest_severity || 'Unknown'}\n` +
    `Rainfall: ${rainText(alert.rainfall_mm)}\n` +
    `Hazard Score: ${(alert.hazard_score ?? 0).toFixed(1)} / 10\n` +
    `Time: ${fmtLocal(alert.last_timestamp)}\n\n` +
    'Please inspect drainage and avoid unnecessary travel.\n' +
    `Map: https://www.openstreetmap.org/?mlat=${alert.latitude.toFixed(5)}&mlon=${alert.longitude.toFixed(5)}#map=18/${alert.latitude.toFixed(5)}/${alert.longitude.toFixed(5)}`
  );
}

export async function sendTelegramAlert(
  alert: Partial<Hotspot>,
  text?: string,
): Promise<[boolean, string]> {
  const [token, chatId] = config.telegramCredentials();
  if (!token || !chatId) {
    return [false, 'Telegram credentials are not configured.'];
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const body = new URLSearchParams({
      chat_id: chatId,
      text: text || buildTelegramText(alert as Hotspot),
    });
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      body,
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text();
      return [false, `Telegram HTTP ${res.status}: ${errText.slice(0, 500)}`];
    }
    return [true, 'Telegram alert sent.'];
  } catch (err) {
    const name = err instanceof Error ? err.name : 'RequestError';
    return [false, `Telegram delivery failed (${name}).`];
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchNotifications(alerts: Hotspot[]): Promise<string[]> {
  const results: string[] = [];
  if (!telegramConfigured()) {
    return results;
  }
  for (const a of alerts) {
    const level = a.level;
    if (level !== 'High' && level !== 'Moderate' && level !== 'Low') continue;
    if (store.alertAlreadySent(a.hotspot_id, level, 'telegram')) continue;
    const [ok, msg] = await sendTelegramAlert(a);
    store.logAlert(a.hotspot_id, level, 'telegram', ok, msg, toIso(nowUtc()));
    results.push(`${a.label} (${level}): ${msg}`);
  }
  return results;
}
