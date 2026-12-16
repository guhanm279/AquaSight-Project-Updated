import React, { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { AppConfig, Hotspot } from '../types.ts';
import {
  ADVICE,
  fmtCoords,
  parseTs,
  rainText,
  rptId,
  scoreText,
  timeAgo,
} from '../utils/format.ts';
import { Icon } from '../components/Icon.tsx';
import {
  AlertCard,
  Badge,
  DemoTag,
  Disclaimer,
  EmptyState,
  LevelBadge,
  type LightboxPhoto,
  PageHeader,
  PhotoLightbox,
  ReportRow,
  SectionTitle,
  Tag,
} from '../components/UiPrimitives.tsx';

export function AlertsPage({
  appConfig,
  onLocate,
  tutorialSample,
}: {
  appConfig: AppConfig;
  onLocate: (hotspot: Hotspot) => void;
  tutorialSample?: { hotspots: Hotspot[]; alerts: Hotspot[] } | null;
}) {
  const [liveHotspots, setLiveHotspots] = useState<Hotspot[]>([]);
  const [liveAlerts, setLiveAlerts] = useState<Hotspot[]>([]);
  const [demoCount, setDemoCount] = useState(0);
  const [tgConnected, setTgConnected] = useState(appConfig.telegramConfigured);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<LightboxPhoto | null>(null);

  const load = async () => {
    try {
      const res = await api.getAlerts();
      setLiveHotspots(res.hotspots);
      setLiveAlerts(res.alerts);
      setDemoCount(res.demoCount);
      setTgConnected(res.telegramConfigured);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load alerts');
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);

  const hotspots = tutorialSample ? tutorialSample.hotspots : liveHotspots;
  const alerts = tutorialSample ? tutorialSample.alerts : liveAlerts;

  const handleCopyAdvisory = async (a: Hotspot) => {
    const place = a.landmark || a.label;
    const osm = `https://www.openstreetmap.org/?mlat=${a.latitude.toFixed(5)}&mlon=${a.longitude.toFixed(5)}#map=17/${a.latitude.toFixed(5)}/${a.longitude.toFixed(5)}`;
    const text =
      `AquaSight ${a.level === 'High' ? 'HIGH FLOOD RISK' : 'FLOOD WARNING'}: ${place} (${a.label})\n` +
      `Hazard Score: ${scoreText(a.hazard_score)} · Rainfall: ${rainText(a.rainfall_mm)}\n` +
      `Verified Reports: ${a.report_count} · Trigger: ${a.trigger}\n` +
      `Advice: ${(ADVICE[a.level] || []).join(' ')}\n` +
      `Map: ${osm}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(a.hotspot_id);
      setTimeout(() => setCopiedId((prev) => (prev === a.hotspot_id ? null : prev)), 2500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const high = alerts.filter((a) => a.level === 'High');
  const mod = alerts.filter((a) => a.level === 'Moderate');
  const lowActive = hotspots.filter((h) => h.active && h.level === 'Low').length;
  const past = hotspots
    .filter((h) => !(h.active && (h.level === 'High' || h.level === 'Moderate')))
    .sort(
      (a, b) =>
        (parseTs(b.last_time)?.getTime() ?? 0) - (parseTs(a.last_time)?.getTime() ?? 0),
    )
    .slice(0, 15);

  const renderGrid = (items: Hotspot[]) => (
    <div className="aq-grid2">
      {items.map((a) => (
        <div key={a.hotspot_id}>
          <AlertCard
            alert={a}
            onZoomPhoto={(rep) =>
              setLightbox({
                src: rep.photo_path,
                title: `${rptId(rep)} · ${rep.landmark || fmtCoords(rep.latitude, rep.longitude)}`,
                subtitle: `${timeAgo(rep.timestamp)} · ${rainText(rep.rainfall_mm)} · ${fmtCoords(rep.latitude, rep.longitude)}`,
                badge: rep.severity.toUpperCase(),
              })
            }
          />
          <details className="aq-expander">
            <summary>Reports behind {a.label}</summary>
            <div className="aq-expander-body">
              <div className="aq-rows">
                {a.reports.map((r) => (
                  <ReportRow
                    key={r.report_id}
                    report={r}
                    onZoomPhoto={(rep) =>
                      setLightbox({
                        src: rep.photo_path,
                        title: `${rptId(rep)} · ${rep.landmark || fmtCoords(rep.latitude, rep.longitude)}`,
                        subtitle: `${timeAgo(rep.timestamp)} · ${rainText(rep.rainfall_mm)}`,
                        badge: rep.severity.toUpperCase(),
                      })
                    }
                  />
                ))}
              </div>
            </div>
          </details>
          <div className="aq-grid2" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="aq-btn"
              onClick={() => onLocate(a)}
            >
              <Icon name="map-pin" size={14} /> Locate on map
            </button>
            <button
              type="button"
              className="aq-btn"
              onClick={() => handleCopyAdvisory(a)}
            >
              <Icon name={copiedId === a.hotspot_id ? 'check' : 'copy'} size={14} />
              {copiedId === a.hotspot_id ? 'Advisory copied' : 'Copy safety advisory'}
            </button>
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div>
      <PageHeader
        title="Alerts & Warnings"
        subtitle="Emergency flood intelligence, trigger diagnostics and public safety advisories."
        right={
          tgConnected ? (
            <Tag text="Telegram broadcast: connected" kind="teal" ico="send" />
          ) : (
            <Tag text="Telegram broadcast: not configured" kind="neutral" ico="send" />
          )
        }
      />

      {error && !tutorialSample ? <div className="aq-msg error">{error}</div> : null}

      <div data-tutorial-id="alerts-feed">
        <div className="aq-statline">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            {high.length > 0 ? (
              <span className="aq-live-dot" />
            ) : (
              <span className="aq-dot" style={{ background: '#22C55E' }} />
            )}
            <b style={{ font: '600 13px var(--f-body)' }}>
              {alerts.length > 0
                ? 'Live alert feed active'
                : 'Live alert feed active — no active alerts'}
            </b>
            <span style={{ color: '#94A3B8', font: '400 13px var(--f-body)' }}>
              · {high.length} High-risk · {mod.length} Moderate · {lowActive} Lower-risk zone
              {lowActive !== 1 ? 's' : ''}
            </span>
          </div>
          {tutorialSample ? (
            <Tag text="TUTORIAL SAMPLE" kind="demo" ico="flask" />
          ) : demoCount > 0 ? (
            <DemoTag />
          ) : null}
        </div>

        <SectionTitle text="Active high-risk alerts" ico="alert-octagon" color="#EF4444" />
        {high.length > 0 ? (
          renderGrid(high)
        ) : (
          <EmptyState
            ico="check-circle"
            title="No high-risk alerts"
            text={`A hotspot becomes high risk at a hazard score of ${appConfig.alertScore} or more, or with ${appConfig.alertHighReports}+ High-severity reports within ${appConfig.hotspotWindowMin} minutes.`}
          />
        )}

        <SectionTitle text="Moderate warnings" ico="alert-triangle" color="#F59E0B" />
        {mod.length > 0 ? (
          renderGrid(mod)
        ) : (
          <EmptyState
            ico="check-circle"
            title="No moderate warnings"
            text="Nothing in the moderate band right now."
          />
        )}
      </div>

      <SectionTitle text="Earlier / lower-risk hotspots" ico="check-circle" color="#22C55E" />
      {past.length > 0 ? (
        <section className="aq-card">
          <div className="aq-rows">
            {past.map((h) => {
              const state = h.level !== 'Low' && !h.active ? 'Expired' : 'Monitoring';
              return (
                <article key={h.hotspot_id}>
                  <div className="aq-row-l">
                    <div className="aq-thumb ph" style={{ width: 56, height: 40 }}>
                      <Icon name="map-pin" size={18} />
                    </div>
                    <div className="b">
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <span className="aq-id">{h.label}</span>
                        <Badge text={state} kind="review" />
                      </div>
                      <h3>{h.landmark || h.label}</h3>
                      <p>
                        {h.report_count} report{h.report_count !== 1 ? 's' : ''} · last{' '}
                        {timeAgo(h.last_timestamp)} · {scoreText(h.hazard_score)}
                      </p>
                    </div>
                  </div>
                  <div className="aq-row-r">
                    <LevelBadge level={h.level} />
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : (
        <EmptyState
          ico="map-pin"
          title="Nothing earlier"
          text="Past and lower-risk hotspots are listed here."
        />
      )}

      <p className="aq-caption">
        Alerts clear automatically {appConfig.activeWindowHours} hours after their newest report.
      </p>
      <PhotoLightbox photo={lightbox} onClose={() => setLightbox(null)} />
      <Disclaimer />
    </div>
  );
}
