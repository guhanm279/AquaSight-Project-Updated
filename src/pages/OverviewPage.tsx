import React, { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { AppConfig, OverviewData, PageSlug } from '../types.ts';
import { fmtCoords, rainText, rptId, timeAgo } from '../utils/format.ts';
import { Icon } from '../components/Icon.tsx';
import {
  Badge,
  DemoTag,
  Disclaimer,
  EmptyState,
  HotspotCard,
  KpiCard,
  type LightboxPhoto,
  PhotoLightbox,
  ReportRow,
  SkeletonDashboard,
  StatusBanner,
  Tag,
  WaveDivider,
} from '../components/UiPrimitives.tsx';

export function OverviewPage({
  appConfig,
  onNavigate,
  onStartTutorial,
  tutorialSample,
}: {
  appConfig: AppConfig;
  onNavigate: (page: PageSlug) => void;
  onStartTutorial: () => void;
  tutorialSample?: OverviewData | null;
}) {
  const [liveData, setLiveData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<LightboxPhoto | null>(null);

  const load = async () => {
    try {
      const res = await api.getOverview();
      setLiveData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load overview');
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);

  if (error && !tutorialSample) {
    return <div className="aq-msg error">{error}</div>;
  }

  const data = tutorialSample || liveData;

  if (!data) {
    return (
      <div>
        <section className="aq-cmd-hero">
          <div>
            <h1 className="aq-h1">Smart City Flood Command Centre</h1>
            <p className="aq-sub">
              Monitor street-level waterlogging, AI verification, and emerging hotspots in real time.
            </p>
          </div>
        </section>
        <SkeletonDashboard />
      </div>
    );
  }

  const hotspots = data.hotspots || [];
  const alerts = data.alerts || [];
  const counts = data.statusCounts || {
    Verified: 0,
    'Needs Review': 0,
    Rejected: 0,
    Duplicate: 0,
  };
  const total = data.totalReports || 0;
  const highN = alerts.filter((a) => a.level === 'High').length;
  const modN = alerts.length - highN;
  const liveHs = hotspots.filter((h) => h.active);
  const peak = liveHs.reduce<(typeof liveHs)[0] | null>(
    (best, h) => (!best || h.hazard_score > best.hazard_score ? h : best),
    null,
  );
  const shown = [...liveHs].sort((a, b) => b.hazard_score - a.hazard_score).slice(0, 6);
  const hourly = data.hourlyCounts || [];
  const peakHourCount = hourly.reduce((m, b) => Math.max(m, b.count), 0);
  const peakBucket = [...hourly].reverse().find((b) => b.count === peakHourCount);
  const chartChip =
    peakHourCount > 0 && peakBucket
      ? `Peak: ${peakHourCount} report${peakHourCount !== 1 ? 's' : ''} @ ${peakBucket.hourLabel}`
      : 'No reports in the last 24 h';

  const m = appConfig.modelStatus;
  const met = m.metrics || {};
  const w = data.weather;

  return (
    <div>
      <section className="aq-cmd-hero" data-tutorial-id="command-hero">
        <div style={{ maxWidth: 680 }}>
          <div className="aq-cmd-kicker">
            <Icon name="waves" size={15} />
            <span>LIVING OCEAN · {appConfig.pilotName}</span>
          </div>
          <h1 className="aq-h1" style={{ textWrap: 'balance' }}>
            Smart City Flood Command Centre
          </h1>
          <p className="aq-sub">
            Monitor citizen waterlogging reports, vision-verified hotspots, and live rainfall telemetry.
          </p>
        </div>

        <div className="aq-cmd-actions">
          {tutorialSample ? (
            <Tag text="TUTORIAL SAMPLE" kind="demo" ico="flask" />
          ) : data.demoCount > 0 ? (
            <DemoTag />
          ) : null}
          <button
            type="button"
            className="aq-btn aq-btn-explore"
            onClick={onStartTutorial}
          >
            <Icon name="compass" size={16} /> Explore AquaSight
          </button>
          <button
            type="button"
            className="aq-btn primary"
            onClick={() => onNavigate('report')}
          >
            <Icon name="camera" size={16} /> Report a flood
          </button>
        </div>
      </section>

      <StatusBanner alerts={alerts} pilotName={appConfig.pilotName} />

      {alerts.length > 0 ? (
        <div style={{ marginBottom: 14 }}>
          <button
            type="button"
            className="aq-btn"
            onClick={() => onNavigate('alerts')}
          >
            Inspect active alerts →
          </button>
        </div>
      ) : null}

      {/* Live Local Pilot Weather Telemetry (Open-Meteo) */}
      {w && w.source !== 'unavailable' ? (
        <section className="aq-weather-strip" aria-label="Live pilot zone weather">
          <div className="aq-weather-cell">
            <div className="ic">
              <Icon name="cloud-rain" size={16} />
            </div>
            <div>
              <div className="k">Live rainfall</div>
              <div className="v">{rainText(w.rainfall_mm)}</div>
            </div>
          </div>
          <div className="aq-weather-cell">
            <div className="ic">
              <Icon name="droplet" size={16} />
            </div>
            <div>
              <div className="k">Next 3h forecast</div>
              <div className="v">
                {w.next_3h_rain_mm !== null ? `${w.next_3h_rain_mm.toFixed(1)} mm` : '—'}
              </div>
            </div>
          </div>
          <div className="aq-weather-cell">
            <div className="ic">
              <Icon name="thermometer" size={16} />
            </div>
            <div>
              <div className="k">Temperature</div>
              <div className="v">
                {w.temperature_c !== null ? `${w.temperature_c.toFixed(1)} °C` : '—'}
              </div>
            </div>
          </div>
          <div className="aq-weather-cell">
            <div className="ic">
              <Icon name="activity" size={16} />
            </div>
            <div>
              <div className="k">Humidity</div>
              <div className="v">
                {w.humidity_pct !== null ? `${Math.round(w.humidity_pct)}%` : '—'}
              </div>
            </div>
          </div>
          <div className="aq-weather-cell">
            <div className="ic">
              <Icon name="wind" size={16} />
            </div>
            <div>
              <div className="k">Wind speed</div>
              <div className="v">
                {w.wind_kmh !== null ? `${w.wind_kmh.toFixed(1)} km/h` : '—'}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <div className="aq-kpi-grid">
        <KpiCard
          label="Total reports"
          value={data.dayCount ?? 0}
          sub="Last 24 hours"
          ico="file-text"
        />
        <KpiCard
          label="Verified reports"
          value={counts.Verified || 0}
          sub={total ? `${(((counts.Verified || 0) / total) * 100).toFixed(1)}% AI + admin verified` : '—'}
          ico="check-circle"
          icoColor="#22C55E"
          subColor="#C5FFC9"
        />
        <KpiCard
          label="Needs review"
          value={counts['Needs Review'] || 0}
          sub="In admin triage queue"
          ico="eye"
          icoColor="#F59E0B"
          subColor="#FFDDB8"
        />
        <KpiCard
          label="Active alerts"
          value={alerts.length}
          sub={alerts.length ? `${highN} High · ${modN} Moderate` : 'None active'}
          ico="siren"
          icoColor="#EF4444"
          subColor={alerts.length ? '#FFDAD7' : undefined}
        />
        <KpiCard
          label="Peak hazard score"
          value={peak ? peak.hazard_score : '—'}
          decimals={1}
          sub={peak ? peak.landmark || peak.label : 'No active hotspots'}
          ico="gauge"
          icoColor={peak && peak.level === 'High' ? '#EF4444' : '#22D3EE'}
          unit={peak ? '/ 10' : undefined}
        />
      </div>

      <WaveDivider />

      <div className="aq-split-2-1">
        <div>
          <section className="aq-card">
            <div className="hd">
              <div>
                <h2>Active flood alerts &amp; hotspots</h2>
                <p className="d">
                  Real-time clustered waterlogging zones ranked by composite hazard score.
                </p>
              </div>
            </div>
            {shown.length > 0 ? (
              <div className="aq-grid2">
                {shown.map((h) => (
                  <HotspotCard key={h.hotspot_id} hotspot={h} />
                ))}
              </div>
            ) : (
              <EmptyState
                ico="check-circle"
                title="All clear"
                text="No active hotspots. When verified reports cluster, they appear here ranked by hazard score."
                action={
                  <button
                    type="button"
                    className="aq-btn aq-btn-sm primary"
                    onClick={() => onNavigate('report')}
                  >
                    Submit first report
                  </button>
                }
              />
            )}
            <div style={{ display: 'flex', gap: 12, marginTop: 16, flexWrap: 'wrap' }}>
              <button type="button" className="aq-btn" onClick={() => onNavigate('map')}>
                View on map
              </button>
              <button type="button" className="aq-btn" onClick={() => onNavigate('alerts')}>
                Open all alerts
              </button>
            </div>
          </section>

          <section className="aq-card">
            <div className="hd">
              <div>
                <h2>Reports per hour (last 24 hours)</h2>
                <p className="d">All submitted reports, by hour of submission — hover a bar for counts</p>
              </div>
              <span className="aq-pill">{chartChip}</span>
            </div>
            <div className="aq-chart">
              <div
                className="aq-bars"
                role="img"
                aria-label="Bar chart of flood reports per hour over the last 24 hours"
              >
                {hourly.map((b, idx) => {
                  const r = peakHourCount ? b.count / peakHourCount : 0;
                  const style: React.CSSProperties =
                    b.count === 0
                      ? { height: '3px', background: '#143044', animationDelay: `${idx * 18}ms` }
                      : {
                          height: `${Math.max(10, r * 100).toFixed(0)}%`,
                          background:
                            r < 0.34
                              ? 'rgba(20,184,166,.5)'
                              : r < 0.67
                                ? 'rgba(20,184,166,.88)'
                                : '#22D3EE',
                          animationDelay: `${idx * 18}ms`,
                        };
                  return (
                    <div
                      key={idx}
                      tabIndex={0}
                      aria-label={`${b.hourLabel}: ${b.count} reports`}
                    >
                      <span className="aq-bar-tip">
                        {b.hourLabel} · {b.count}
                      </span>
                      <i style={style} />
                    </div>
                  );
                })}
              </div>
              <div className="aq-axis">
                <span>-24h</span>
                <span>-18h</span>
                <span>-12h</span>
                <span>-6h</span>
                <span>Now ({data.clock || '—'})</span>
              </div>
            </div>
          </section>

          <section className="aq-card">
            <div className="hd">
              <div>
                <h2>Latest verified reports</h2>
                <p className="d">Click any thumbnail to inspect photo evidence</p>
              </div>
            </div>
            {data.latestVerified.length > 0 ? (
              <div className="aq-rows">
                {data.latestVerified.map((r) => (
                  <ReportRow
                    key={r.report_id}
                    report={r}
                    onZoomPhoto={(rep) =>
                      setLightbox({
                        src: rep.photo_path,
                        title: `${rptId(rep)} · ${rep.landmark || fmtCoords(rep.latitude, rep.longitude)}`,
                        subtitle: `${timeAgo(rep.timestamp)} · ${rainText(rep.rainfall_mm)} · ${fmtCoords(rep.latitude, rep.longitude)}`,
                        badge: rep.severity.toUpperCase(),
                      })
                    }
                  />
                ))}
              </div>
            ) : (
              <EmptyState
                ico="camera"
                title="No reports yet"
                text="Reports appear here as soon as they are verified."
                action={
                  <button
                    type="button"
                    className="aq-btn aq-btn-sm"
                    onClick={() => onNavigate('map')}
                  >
                    Explore live map
                  </button>
                }
              />
            )}
          </section>
        </div>

        <div>
          <section className="aq-card">
            <div className="hd">
              <div>
                <h2>How AquaSight works</h2>
              </div>
            </div>
            {[
              ['camera', 't', '1. Citizen report', 'Photo, GPS pin and severity logged in under 60 seconds.'],
              ['cpu', 'c', '2. Hydro-Vision AI', 'Pixel-level water, reflection, and texture CV verifies flood scenes instantly.'],
              ['map-pin', 't', '3. Live mapping', 'Reports cluster spatially into dynamic hazard hotspots.'],
              ['bell-ring', 'c', '4. Early alerts', 'Website and optional Telegram warnings trigger at threshold.'],
            ].map(([ico, tone, title, desc]) => (
              <div key={title} className="aq-how">
                <div className={`ic ${tone}`}>
                  <Icon name={ico} size={16} />
                </div>
                <div>
                  <b>{title}</b>
                  <span>{desc}</span>
                </div>
              </div>
            ))}
          </section>

          <section className="aq-card" data-tutorial-id="ai-engine-panel">
            <div className="hd">
              <div>
                <h2>AI model &amp; system status</h2>
              </div>
            </div>
            <div className="aq-stat">
              <span>Flood vision classifier</span>
              <Badge text={m.ready ? 'OPERATIONAL' : 'MANUAL'} kind={m.ready ? 'low' : 'mod'} />
            </div>
            <div style={{ margin: '-2px 0 8px', fontSize: 12, color: '#94A3B8' }}>
              {m.name}
              {met.f1 !== undefined && met.false_alert_rate !== undefined
                ? ` · test F1 ${met.f1.toFixed(2)}, false-alert rate ${Math.round(met.false_alert_rate * 100)}%`
                : ''}
            </div>
            <div className="aq-stat">
              <span>Spatial clustering engine</span>
              <Badge text="ACTIVE" kind="low" />
            </div>
            <div className="aq-stat">
              <span>Telegram alert bot</span>
              <Badge
                text={appConfig.telegramConfigured ? 'CONNECTED' : 'NOT CONFIGURED'}
                kind={appConfig.telegramConfigured ? 'low' : 'review'}
              />
            </div>
          </section>

          <section className="aq-card">
            <div className="hd">
              <div>
                <h2>Alert thresholds</h2>
                <p className="d">
                  Composite score = severity (40%) + verified report density (30%) + rainfall (30%).
                </p>
              </div>
            </div>
            <div className="aq-stat">
              <span>High risk alert</span>
              <span className="aq-score high">Score ≥ {appConfig.alertScore} / 10</span>
            </div>
            <div className="aq-stat">
              <span>Moderate warning</span>
              <span className="aq-score mod">
                Score {appConfig.moderateScore} – {(appConfig.alertScore - 0.1).toFixed(1)}
              </span>
            </div>
            <div className="aq-stat">
              <span>Low / monitoring</span>
              <span className="aq-score low">Score &lt; {appConfig.moderateScore}</span>
            </div>
            <p className="d" style={{ marginTop: 10 }}>
              A hotspot also becomes high risk when {appConfig.alertHighReports}+ High-severity
              verified reports arrive within {appConfig.hotspotWindowMin} minutes. Verified reports
              within {appConfig.hotspotRadiusM} m group into one hotspot.
            </p>
          </section>
        </div>
      </div>

      <PhotoLightbox photo={lightbox} onClose={() => setLightbox(null)} />
      <Disclaimer />
    </div>
  );
}
