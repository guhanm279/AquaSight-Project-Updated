import React, { useEffect, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api, setAdminToken } from '../api.ts';
import type {
  AlertLogEntry,
  AppConfig,
  AuthorityEmailEntry,
  FloodReport,
  ReportStatus,
} from '../types.ts';
import {
  fmtClock,
  fmtCoords,
  haversineDistanceM,
  rainText,
  rptId,
  timeAgo,
} from '../utils/format.ts';
import { Icon } from '../components/Icon.tsx';
import {
  Badge,
  EmptyState,
  type LightboxPhoto,
  PageHeader,
  PhotoLightbox,
  SevBadge,
  StatusBadge,
  Tag,
} from '../components/UiPrimitives.tsx';

type AdminTab = 'queue' | 'table' | 'ops' | 'emails';
const PAGE_SIZE = 8;

function LocationReviewPanel({
  mapillaryConfigured,
  latitude,
  longitude,
}: {
  mapillaryConfigured: boolean;
  latitude: number;
  longitude: number;
}) {
  const mapContainerRef = React.useRef<HTMLDivElement | null>(null);
  const [mapillaryImage, setMapillaryImage] = useState<{
    imageUrl: string;
    capturedAt: string | null;
  } | null>(null);

  useEffect(() => {
    if (!mapContainerRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [latitude, longitude],
      zoom: 17,
      zoomControl: true,
    });
    const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 20,
    });
    const satellite = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution:
          'Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
        maxZoom: 19,
      },
    ).addTo(map);
    L.control.layers({ Street: street, Satellite: satellite }).addTo(map);
    L.marker([latitude, longitude]).addTo(map).bindTooltip('Report location').openTooltip();
    L.control.scale({ imperial: false }).addTo(map);
    return () => {
      map.remove();
    };
  }, [latitude, longitude]);

  useEffect(() => {
    let active = true;
    setMapillaryImage(null);
    if (!mapillaryConfigured) {
      return () => {
        active = false;
      };
    }
    void api
      .mapillaryNearby(latitude, longitude)
      .then((result) => {
        if (active && result.available && result.imageUrl) {
          setMapillaryImage({ imageUrl: result.imageUrl, capturedAt: result.capturedAt });
        }
      })
      .catch(() => {
        if (active) setMapillaryImage(null);
      });
    return () => {
      active = false;
    };
  }, [mapillaryConfigured, latitude, longitude]);

  const streetViewUrl =
    `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${latitude},${longitude}`;

  return (
    <div>
      <div
        ref={mapContainerRef}
        aria-label="Interactive report location map"
        style={{
          width: '100%',
          height: 240,
          borderRadius: 8,
          border: '1px solid var(--outline)',
          background: 'var(--mn)',
        }}
      />
      {mapillaryImage ? (
        <div style={{ marginTop: 8 }}>
          <img
            src={mapillaryImage.imageUrl}
            alt="Nearby Mapillary street-level imagery"
            style={{
              width: '100%',
              height: 180,
              objectFit: 'cover',
              borderRadius: 8,
              border: '1px solid var(--outline)',
            }}
          />
          <p className="aq-caption">
            © Mapillary
            {mapillaryImage.capturedAt ? ` · ${mapillaryImage.capturedAt}` : ''}
          </p>
        </div>
      ) : null}
      <a
        className="aq-btn aq-btn-sm"
        href={streetViewUrl}
        target="_blank"
        rel="noopener noreferrer"
        style={{ display: 'inline-flex', marginTop: 8, textDecoration: 'none' }}
      >
        Open in Google Street View
      </a>
    </div>
  );
}

function AdminReportCard({
  report,
  appConfig,
  verified,
  rainPresets,
  onChanged,
  onError,
  onZoom,
}: {
  report: FloodReport;
  appConfig: AppConfig;
  verified: FloodReport[];
  rainPresets: Record<string, number>;
  onChanged: (msg: string) => void;
  onError: (err: string) => void;
  onZoom: (photo: LightboxPhoto) => void;
}) {
  const rid = report.report_id;
  const where = report.landmark || fmtCoords(report.latitude, report.longitude);
  const near = verified
    .filter((v) => v.report_id !== rid)
    .sort(
      (a, b) =>
        haversineDistanceM(report.latitude, report.longitude, a.latitude, a.longitude) -
        haversineDistanceM(report.latitude, report.longitude, b.latitude, b.longitude),
    )
    .slice(0, 10);

  const [dupTarget, setDupTarget] = useState<number>(near[0]?.report_id || 0);
  const [rainPreset, setRainPreset] = useState<string>(Object.keys(rainPresets)[0] || 'No rain');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const conf =
    report.ai_confidence !== null && report.ai_confidence !== undefined
      ? `${Math.round(report.ai_confidence * 100)}%`
      : '—';
  const pred = `${report.ai_prediction || '—'} (${conf})`;

  const run = async (fn: () => Promise<{ message: string }>) => {
    setBusy(true);
    try {
      const res = await fn();
      onChanged(res.message);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="aq-card-panel">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 8,
          marginBottom: 10,
        }}
      >
        <div>
          <span className="aq-id">{rptId(report)}</span>
          <div style={{ font: '600 18px/24px var(--f-head)', marginTop: 2 }}>{where}</div>
          <div className="aq-time">
            {timeAgo(report.timestamp)} · {fmtCoords(report.latitude, report.longitude)}
          </div>
        </div>
        <StatusBadge status={report.report_status} />
      </div>

      {report.photo_path ? (
        <div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: 12,
            }}
          >
            <div>
              <div className="aq-caption">Citizen photo</div>
              <button
                type="button"
                className="aq-thumb-btn"
                style={{ width: '100%', display: 'block' }}
                onClick={() =>
                  onZoom({
                    src: report.photo_path,
                    title: `${rptId(report)} · ${where}`,
                    subtitle: `${timeAgo(report.timestamp)} · ${rainText(report.rainfall_mm)} · ${fmtCoords(report.latitude, report.longitude)}`,
                    badge: report.severity.toUpperCase(),
                  })
                }
                aria-label={`Inspect photo for ${rptId(report)}`}
              >
                <img
                  src={report.photo_path}
                  alt={rptId(report)}
                  style={{
                    width: '100%',
                    height: 240,
                    objectFit: 'cover',
                    borderRadius: 8,
                    border: '1px solid var(--outline)',
                    display: 'block',
                  }}
                />
                <span className="aq-thumb-zoom" aria-hidden="true">
                  <Icon name="maximize" size={12} />
                </span>
              </button>
            </div>
            <div>
              <div className="aq-caption">Interactive location map · toggle street or satellite</div>
              <LocationReviewPanel
                mapillaryConfigured={appConfig.mapillaryConfigured}
                latitude={report.evidence?.[0]?.latitude ?? report.latitude}
                longitude={report.evidence?.[0]?.longitude ?? report.longitude}
              />
            </div>
          </div>
          {(report.evidence?.length ?? 0) > 1 ? (
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', marginTop: 10 }}>
              {report.evidence!.slice(1).map((photo, index) => (
                <button
                  key={photo.photo_path}
                  type="button"
                  className="aq-thumb-btn"
                  onClick={() =>
                    onZoom({
                      src: photo.photo_path,
                      title: `${rptId(report)} · evidence ${index + 2}`,
                      subtitle: `${photo.capture_source} · ${photo.taken_at} · ${photo.geo_status}`,
                      badge: report.severity.toUpperCase(),
                    })
                  }
                  aria-label={`Inspect evidence photo ${index + 2}`}
                >
                  <img
                    src={photo.photo_path}
                    alt={`Evidence ${index + 2}`}
                    style={{ width: 120, height: 80, objectFit: 'cover', borderRadius: 6 }}
                  />
                </button>
              ))}
            </div>
          ) : null}
          {report.evidence?.length ? (
            <div style={{ marginTop: 12 }}>
              <div className="aq-caption">
                Photo location checks · {appConfig.geoToleranceM} m from live GPS
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                  gap: 8,
                  marginTop: 6,
                }}
              >
                {report.evidence.map((photo, index) => {
                  const color =
                    photo.geo_status === 'pass'
                      ? '#22C55E'
                      : photo.geo_status === 'fail'
                        ? '#EF4444'
                        : '#F59E0B';
                  const status =
                    photo.geo_status === 'pass'
                      ? `Matched live GPS${photo.distance_m === null ? '' : ` · ${Math.round(photo.distance_m)} m`}`
                      : photo.geo_status === 'fail'
                        ? `Outside limit${photo.distance_m === null ? '' : ` · ${Math.round(photo.distance_m)} m`}`
                        : photo.capture_source === 'gallery'
                          ? 'Original photo has no GPS data'
                          : 'GPS comparison unavailable';
                  const coordinates =
                    photo.latitude !== null && photo.longitude !== null
                      ? `${photo.latitude.toFixed(6)}, ${photo.longitude.toFixed(6)}`
                      : 'Coordinates unavailable';
                  return (
                    <div
                      key={photo.photo_path}
                      style={{
                        border: `1px solid ${color}66`,
                        borderRadius: 8,
                        padding: '8px 10px',
                        background: 'var(--mn)',
                      }}
                    >
                      <div style={{ font: '600 11px/16px var(--f-body)', color: 'var(--white)' }}>
                        Photo {index + 1} · {photo.capture_source}
                      </div>
                      <div style={{ font: '600 12px/18px var(--f-body)', color }}>{status}</div>
                      <div style={{ font: '400 10px/15px var(--f-mono)', color: 'var(--slate)' }}>
                        {coordinates}
                        {photo.address ? ` · ${photo.address}` : ''}
                        {' · '}
                        {fmtClock(photo.taken_at)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : report.photo_path ? (
            <div className="aq-msg info" style={{ marginTop: 10 }}>
              Per-photo GPS verification details were not saved for this report.
            </div>
          ) : null}
        </div>
      ) : (
        <EmptyState
          ico="image"
          title="Photo file missing"
          text="The image was removed from disk."
        />
      )}

      <div
        className="aq-metrics"
        style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', margin: '12px 0' }}
      >
        <div className="aq-metric">
          <div className="k">AI prediction</div>
          <div className="v" style={{ fontSize: 14 }}>
            {pred}
          </div>
        </div>
        <div className="aq-metric">
          <div className="k">Severity</div>
          <div className="v" style={{ fontSize: 14 }}>
            <SevBadge severity={report.severity} />
          </div>
        </div>
        <div className="aq-metric">
          <div className="k">Rainfall</div>
          <div className="v" style={{ fontSize: 14 }}>
            {rainText(report.rainfall_mm)}
          </div>
        </div>
      </div>

      {report.description ? (
        <div className="aq-tile" style={{ marginBottom: 8 }}>
          <div className="k">Citizen description</div>
          <p>{report.description}</p>
        </div>
      ) : null}

      {report.review_note ? (
        <div className="aq-time" style={{ marginBottom: 10 }}>
          Why: {report.review_note}
        </div>
      ) : null}

      <div className="aq-grid2">
        <button
          type="button"
          className="aq-btn primary"
          disabled={busy || report.report_status === 'Verified'}
          onClick={() =>
            run(() => api.adminUpdateStatus(rid, 'Verified', 'Approved by admin.'))
          }
        >
          Approve Report
        </button>
        <button
          type="button"
          className="aq-btn danger"
          disabled={busy || report.report_status === 'Rejected'}
          onClick={() =>
            run(() => api.adminUpdateStatus(rid, 'Rejected', 'Rejected by admin.'))
          }
        >
          Reject Report
        </button>
      </div>

      <details className="aq-expander">
        <summary>More actions</summary>
        <div className="aq-expander-body">
          {near.length > 0 ? (
            <div style={{ marginBottom: 14 }}>
              <div className="aq-field">
                <label className="aq-label">Duplicate of</label>
                <select
                  className="aq-select"
                  value={dupTarget || near[0].report_id}
                  onChange={(e) => setDupTarget(Number(e.target.value))}
                >
                  {near.map((v) => {
                    const dist = Math.round(
                      haversineDistanceM(
                        report.latitude,
                        report.longitude,
                        v.latitude,
                        v.longitude,
                      ),
                    );
                    return (
                      <option key={v.report_id} value={v.report_id}>
                        {rptId(v)} · {dist} m · {v.severity} · {timeAgo(v.timestamp)}
                      </option>
                    );
                  })}
                </select>
              </div>
              <button
                type="button"
                className="aq-btn full"
                disabled={busy}
                onClick={() => {
                  const target = verified.find((v) => v.report_id === (dupTarget || near[0].report_id));
                  run(() =>
                    api.adminUpdateStatus(
                      rid,
                      'Duplicate',
                      `Duplicate of ${target ? rptId(target) : dupTarget} (admin).`,
                      dupTarget || near[0].report_id,
                    ),
                  );
                }}
              >
                Mark Duplicate
              </button>
            </div>
          ) : (
            <p className="aq-caption" style={{ marginBottom: 12 }}>
              No verified reports nearby to merge into.
            </p>
          )}

          <div style={{ marginBottom: 14 }}>
            <div className="aq-field">
              <label className="aq-label">Set rainfall</label>
              <select
                className="aq-select"
                value={rainPreset}
                onChange={(e) => setRainPreset(e.target.value)}
              >
                {Object.keys(rainPresets).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="aq-btn full"
              disabled={busy}
              onClick={() => run(() => api.adminSetRainfall(rid, rainPreset))}
            >
              Apply Rainfall
            </button>
          </div>

          <button
            type="button"
            className="aq-btn full"
            style={{ marginBottom: 12 }}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const blob = await api.adminDownloadPdf(rid);
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `aquasight_report_${rid}.pdf`;
                a.click();
                URL.revokeObjectURL(url);
              } catch (err) {
                onError(err instanceof Error ? err.message : 'PDF download failed');
              } finally {
                setBusy(false);
              }
            }}
          >
            <Icon name="download" size={14} /> Download Complaint PDF
          </button>

          <label className="aq-toggle" style={{ marginBottom: 8 }}>
            <input
              type="checkbox"
              checked={confirmDelete}
              onChange={(e) => setConfirmDelete(e.target.checked)}
            />
            I&apos;m sure — delete permanently
          </label>
          <button
            type="button"
            className="aq-btn danger full"
            disabled={busy || !confirmDelete}
            onClick={() => run(() => api.adminDeleteReport(rid))}
          >
            Delete Report
          </button>
        </div>
      </details>
    </div>
  );
}

export function AdminPage({
  appConfig,
  adminUser,
  onAuthChange,
  onDataChange,
}: {
  appConfig: AppConfig;
  adminUser: string | null;
  onAuthChange: (user: string | null) => void;
  onDataChange: () => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [lockRemaining, setLockRemaining] = useState(0);

  const [tab, setTab] = useState<AdminTab>('queue');
  const [filterStatus, setFilterStatus] = useState<'All' | ReportStatus>('Needs Review');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [tableQuery, setTableQuery] = useState('');
  const [tableStatus, setTableStatus] = useState('All statuses');

  const [reports, setReports] = useState<FloodReport[]>([]);
  const [counts, setCounts] = useState<Record<ReportStatus, number>>({
    Verified: 0,
    'Needs Review': 0,
    Rejected: 0,
    Duplicate: 0,
  });
  const [alertLog, setAlertLog] = useState<AlertLogEntry[]>([]);

  const [pendingCorrections, setPendingCorrections] = useState<
    Array<AuthorityEmailEntry & { report: FloodReport | null }>
  >([]);
  const [emailHistory, setEmailHistory] = useState<AuthorityEmailEntry[]>([]);
  const [verifiedReports, setVerifiedReports] = useState<FloodReport[]>([]);
  const [reviewedIds, setReviewedIds] = useState<Record<number, boolean>>({});

  const [draftReportId, setDraftReportId] = useState<number>(0);
  const [draftRecipient, setDraftRecipient] = useState('');
  const [draftSubject, setDraftSubject] = useState('AquaSight - Verified Flood Report');
  const [draftBody, setDraftBody] = useState(
    'Dear Sir/Madam,\n\n' +
      'A flood report has been verified by the AquaSight administrator.\n\n' +
      'Please find the attached complaint report containing the location, incident details and supporting photograph.\n\n' +
      'Kindly inspect the location and take necessary action.\n\n' +
      'Regards,\nAquaSight Team',
  );
  const [selectedEmailId, setSelectedEmailId] = useState<number>(0);
  const [confirmSend, setConfirmSend] = useState(false);

  const [flash, setFlash] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [tgNotice, setTgNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [lightbox, setLightbox] = useState<LightboxPhoto | null>(null);

  const loadAdminData = async () => {
    try {
      const [repRes, mailRes] = await Promise.all([api.adminReports(), api.adminEmails()]);
      setReports(repRes.reports);
      setCounts(repRes.statusCounts);
      setAlertLog(repRes.alertLog);
      setPendingCorrections(mailRes.pendingCorrections);
      setEmailHistory(mailRes.history);
      setVerifiedReports(mailRes.verifiedReports);
      if (mailRes.verifiedReports.length > 0 && !draftReportId) {
        setDraftReportId(mailRes.verifiedReports[0].report_id);
      }
      const sendable = mailRes.history.filter(
        (e) =>
          (e.status === 'Draft' || e.status === 'Failed') &&
          (e.request_type !== 'correction' || e.request_status === 'Approved'),
      );
      if (sendable.length > 0 && !selectedEmailId) {
        setSelectedEmailId(sendable[0].email_id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load admin data.');
    }
  };

  useEffect(() => {
    api.adminSession().then((s) => {
      setLockRemaining(s.lockRemainingSec);
      if (s.authenticated && s.username) {
        onAuthChange(s.username);
      }
    });
  }, []);

  useEffect(() => {
    if (adminUser) {
      loadAdminData();
    }
  }, [adminUser]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      const res = await api.adminLogin(username, password);
      setAdminToken(res.token);
      onAuthChange(res.username);
      setPassword('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Sign-in failed.');
      api.adminSession().then((s) => setLockRemaining(s.lockRemainingSec));
    }
  };

  const handleLogout = async () => {
    await api.adminLogout().catch(() => {});
    setAdminToken(null);
    onAuthChange(null);
  };

  const handleChanged = async (msg: string) => {
    setErrorMsg(null);
    setFlash(msg);
    await loadAdminData();
    onDataChange();
  };

  if (!adminUser) {
    return (
      <div className="aq-login" data-tutorial-id="admin-portal">
        <div className="aq-login-head">
          <div className="aq-brand" style={{ justifyContent: 'center', border: 0, margin: '0 0 4px', height: 'auto' }}>
            <div className="mark">
              <Icon name="lock" size={20} />
            </div>
          </div>
          <h2>Operator sign-in</h2>
          <p>Administrators review citizen reports and manage alerts.</p>
        </div>

        {!appConfig.adminConfigured ? (
          <div className="aq-msg error">
            Admin sign-in is disabled until ADMIN_USERNAME and a non-default ADMIN_PASSWORD are
            configured.
          </div>
        ) : lockRemaining > 0 ? (
          <div className="aq-msg error">
            Too many failed attempts. Try again in {lockRemaining} s.
          </div>
        ) : (
          <form onSubmit={handleLogin}>
            <div className="aq-field">
              <label className="aq-label">Username</label>
              <input
                className="aq-input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
              />
            </div>
            <div className="aq-field">
              <label className="aq-label">Password</label>
              <input
                className="aq-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>
            {loginError ? <div className="aq-msg error">{loginError}</div> : null}
            <button type="submit" className="aq-btn primary full">
              Sign in
            </button>
          </form>
        )}
      </div>
    );
  }

  const totalCount = Object.values(counts).reduce((a, b) => a + b, 0);
  const queueReports =
    filterStatus === 'All' ? reports : reports.filter((r) => r.report_status === filterStatus);
  const shownQueue = queueReports.slice(0, limit);

  const filteredTable = reports.filter((r) => {
    if (tableStatus !== 'All statuses' && r.report_status !== tableStatus) return false;
    if (!tableQuery.trim()) return true;
    const q = tableQuery.trim().toLowerCase();
    const loc = (r.landmark || fmtCoords(r.latitude, r.longitude)).toLowerCase();
    return rptId(r).toLowerCase().includes(q) || loc.includes(q);
  });

  const m = appConfig.modelStatus;
  const met = m.metrics || {};
  const fmtMetric = (val?: number) => (val !== undefined ? `${(val * 100).toFixed(1)}%` : '— (Awaiting)');

  const sendableEmails = emailHistory.filter(
    (e) =>
      (e.status === 'Draft' || e.status === 'Failed') &&
      (e.request_type !== 'correction' || e.request_status === 'Approved'),
  );

  return (
    <div>
      <div data-tutorial-id="admin-portal">
        <PageHeader
          title="Admin Panel"
          subtitle="Verify queued citizen reports, audit all submissions and manage AI & Telegram operations."
          right={
            <>
              <Tag text="Authenticated session" kind="teal" ico="lock" />
              <button type="button" className="aq-btn" onClick={handleLogout}>
                Lock / Switch Operator
              </button>
            </>
          }
        />

        {flash ? <div className="aq-msg success">{flash}</div> : null}
        {errorMsg ? <div className="aq-msg error">{errorMsg}</div> : null}

        <div className="aq-tabs">
          {(
            [
              ['queue', 'A. Review queue'],
              ['table', 'B. All reports'],
              ['ops', 'C. Operations'],
              ['emails', 'D. Authority Emails'],
            ] as Array<[AdminTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`aq-tab-btn ${tab === id ? 'active' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab A: Review queue */}
      {tab === 'queue' ? (
        <div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
            {(['Needs Review', 'Verified', 'Rejected', 'Duplicate', 'All'] as const).map((s) => {
              const cnt = s === 'All' ? totalCount : counts[s] || 0;
              return (
                <button
                  key={s}
                  type="button"
                  className={`aq-btn ${filterStatus === s ? 'primary' : ''}`}
                  onClick={() => {
                    setFilterStatus(s);
                    setLimit(PAGE_SIZE);
                  }}
                >
                  {s} ({cnt})
                </button>
              );
            })}
          </div>

          {shownQueue.length > 0 ? (
            <>
              <div className="aq-grid2">
                {shownQueue.map((r) => (
                  <AdminReportCard
                    key={r.report_id}
                    report={r}
                    appConfig={appConfig}
                    verified={verifiedReports}
                    rainPresets={appConfig.rainPresets}
                    onChanged={handleChanged}
                    onError={setErrorMsg}
                    onZoom={setLightbox}
                  />
                ))}
              </div>
              {queueReports.length > limit ? (
                <div style={{ marginTop: 14 }}>
                  <button
                    type="button"
                    className="aq-btn"
                    onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
                  >
                    Show more ({queueReports.length - limit} left)
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <EmptyState
              ico="check-circle"
              title="Nothing here"
              text="The queue for this filter is empty."
            />
          )}
        </div>
      ) : null}

      {/* Tab B: All reports */}
      {tab === 'table' ? (
        <div>
          {reports.length === 0 ? (
            <EmptyState
              ico="file-text"
              title="No reports yet"
              text="Submitted reports are listed here."
            />
          ) : (
            <>
              <div className="aq-grid2" style={{ marginBottom: 12 }}>
                <input
                  className="aq-input"
                  placeholder="Filter by ID or location…"
                  value={tableQuery}
                  onChange={(e) => setTableQuery(e.target.value)}
                />
                <select
                  className="aq-select"
                  value={tableStatus}
                  onChange={(e) => setTableStatus(e.target.value)}
                >
                  {['All statuses', 'Verified', 'Needs Review', 'Rejected', 'Duplicate'].map(
                    (s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ),
                  )}
                </select>
              </div>
              <div className="aq-table-wrap">
                <table className="aq-table">
                  <thead>
                    <tr>
                      <th>Report ID</th>
                      <th>Location</th>
                      <th>Severity</th>
                      <th>AI prediction</th>
                      <th>Status</th>
                      <th>Rainfall (mm/hr)</th>
                      <th>Hazard score</th>
                      <th>Timestamp</th>
                      <th>Latitude</th>
                      <th>Longitude</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTable.map((r) => (
                      <tr key={r.report_id}>
                        <td className="aq-mono">{rptId(r)}</td>
                        <td>{r.landmark || fmtCoords(r.latitude, r.longitude)}</td>
                        <td>{r.severity.toUpperCase()}</td>
                        <td>
                          {r.ai_prediction && r.ai_confidence !== null && r.ai_confidence !== undefined
                            ? `${r.ai_prediction} (${Math.round(r.ai_confidence * 100)}%)`
                            : '—'}
                        </td>
                        <td>
                          <StatusBadge status={r.report_status} />
                        </td>
                        <td className="aq-mono">{r.rainfall_mm ?? '—'}</td>
                        <td className="aq-mono">{r.hazard_score ?? '—'}</td>
                        <td className="aq-mono">
                          {fmtClock(r.timestamp)} · {timeAgo(r.timestamp)}
                        </td>
                        <td className="aq-mono">{r.latitude.toFixed(3)}</td>
                        <td className="aq-mono">{r.longitude.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                className="aq-btn"
                onClick={async () => {
                  const blob = await api.adminDownloadCsv();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'aquasight_reports.csv';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                Download CSV
              </button>
            </>
          )}
        </div>
      ) : null}

      {/* Tab C: Operations */}
      {tab === 'ops' ? (
        <div>
          <section className="aq-card">
            <div className="hd">
              <div>
                <h2>AI flood vision classifier</h2>
                <p className="d">
                  {m.ready
                    ? `Active engine: ${m.name}. Evaluates water chromaticity, surface smoothness, mirror reflection, and ripple anisotropy.`
                    : 'Automatic classifier disabled — reports go to manual admin review.'}
                </p>
              </div>
              <Badge
                text={m.ready ? 'MODEL: OPERATIONAL' : 'MANUAL MODE'}
                kind={m.ready ? 'low' : 'mod'}
              />
            </div>
            <div className="aq-metrics">
              <div className="aq-metric">
                <div className="k">Model accuracy</div>
                <div className="v">{fmtMetric(met.accuracy)}</div>
              </div>
              <div className="aq-metric">
                <div className="k">Precision</div>
                <div className="v">{fmtMetric(met.precision)}</div>
              </div>
              <div className="aq-metric">
                <div className="k">Recall</div>
                <div className="v">{fmtMetric(met.recall)}</div>
              </div>
              <div className="aq-metric">
                <div className="k">F1 score</div>
                <div className="v">{fmtMetric(met.f1)}</div>
              </div>
              <div className="aq-metric">
                <div className="k">False-alert rate</div>
                <div className="v">{fmtMetric(met.false_alert_rate)}</div>
              </div>
              <div className="aq-metric">
                <div className="k">Test image count</div>
                <div className="v">{met.test_images ?? '— (N/A)'}</div>
              </div>
            </div>
          </section>

          <div className="aq-grid2">
            <section className="aq-card-panel">
              <h2>Telegram integration</h2>
              <p className="aq-sub" style={{ fontSize: 13, marginBottom: 12 }}>
                Status:{' '}
                <span style={{ color: appConfig.telegramConfigured ? '#22D3EE' : '#94A3B8' }}>
                  {appConfig.telegramConfigured ? 'Connected' : 'Not configured'}
                </span>
              </p>
              {appConfig.telegramConfigured ? (
                <>
                  <button
                    type="button"
                    className="aq-btn full"
                    onClick={async () => {
                      try {
                        const r = await api.adminTelegramTest();
                        setTgNotice({ ok: r.ok, text: r.message });
                      } catch (err) {
                        setTgNotice({
                          ok: false,
                          text: err instanceof Error ? err.message : 'Telegram test failed',
                        });
                      }
                    }}
                  >
                    Test Telegram Notification
                  </button>
                  {tgNotice ? (
                    <div className={`aq-msg ${tgNotice.ok ? 'success' : 'error'}`}>
                      {tgNotice.text}
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="aq-caption">
                  Optional. Add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to `.env`, then restart the
                  app.
                </p>
              )}

              {alertLog.length > 0 ? (
                <div className="aq-table-wrap" style={{ marginTop: 12 }}>
                  <table className="aq-table">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Hotspot</th>
                        <th>Channel</th>
                        <th>OK</th>
                      </tr>
                    </thead>
                    <tbody>
                      {alertLog.map((x) => (
                        <tr key={x.id}>
                          <td className="aq-mono">{fmtClock(x.sent_at)}</td>
                          <td className="aq-mono">{`H-${String(x.hotspot_key).padStart(3, '0')}`}</td>
                          <td>{x.channel}</td>
                          <td>{x.ok ? 'Yes' : 'No'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>

            <section className="aq-card-panel">
              <h2>Scenario &amp; cluster controls</h2>
              <p className="aq-sub" style={{ fontSize: 13, marginBottom: 14 }}>
                Manage demonstration datasets and spatial hotspot clustering.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <button
                  type="button"
                  className="aq-btn primary full"
                  onClick={() => api.adminLoadDemo().then((r) => handleChanged(r.message))}
                >
                  Load Demo Scenario
                </button>
                <button
                  type="button"
                  className="aq-btn danger full"
                  onClick={() => api.adminClearDemo().then((r) => handleChanged(r.message))}
                >
                  Remove Demo Data
                </button>
                <button
                  type="button"
                  className="aq-btn full"
                  onClick={() => api.adminRecompute().then((r) => handleChanged(r.message))}
                >
                  Recompute Hotspots
                </button>
              </div>
              <p className="aq-caption">
                Grouping rule: verified reports within {appConfig.hotspotRadiusM} m and{' '}
                {appConfig.hotspotWindowMin} min. Alerts expire {appConfig.activeWindowHours} h
                after the newest report.
              </p>
            </section>
          </div>
        </div>
      ) : null}

      {/* Tab D: Authority Emails */}
      {tab === 'emails' ? (
        <div>
          <h2>Authority Email Management</h2>
          <p className="aq-caption" style={{ marginBottom: 16 }}>
            Review citizen requests and prepare verified flood reports for administrator-approved
            delivery.
          </p>

          {pendingCorrections.length === 0 ? (
            <div className="aq-msg info">
              There are no correction email requests awaiting review.
            </div>
          ) : (
            <div style={{ marginBottom: 20 }}>
              <h3>Citizen correction requests</h3>
              <p className="aq-caption" style={{ marginBottom: 12 }}>
                Requests are never sent automatically. Verify the linked report, review the details,
                then approve and send or reject the request.
              </p>
              {pendingCorrections.map((reqItem) => {
                const rep = reqItem.report;
                const reviewed = Boolean(reviewedIds[reqItem.email_id]);
                const verified = Boolean(rep && rep.report_status === 'Verified');
                return (
                  <div key={reqItem.email_id} className="aq-card-panel">
                    <div className="aq-correction-head">
                      <div>
                        <span className="aq-id">
                          EMAIL-{String(reqItem.email_id).padStart(4, '0')}
                        </span>
                        <h3>Report {rep ? rptId(rep) : reqItem.report_id}</h3>
                        <p>
                          {reqItem.recipient} · Requested {fmtClock(reqItem.created_at)}
                        </p>
                      </div>
                      <StatusBadge status={reqItem.request_status} />
                    </div>
                    {!rep ? (
                      <div className="aq-msg error">
                        The linked flood report is missing; this request cannot be sent.
                      </div>
                    ) : (
                      <>
                        <div className="aq-correction-details">
                          <b>{rep.landmark || fmtCoords(rep.latitude, rep.longitude)}</b>
                          <span>
                            {fmtCoords(rep.latitude, rep.longitude)} · {fmtClock(rep.timestamp)} ·{' '}
                            {rep.severity} · Report status: {rep.report_status}
                          </span>
                          <p>{rep.description || 'No report description provided.'}</p>
                        </div>
                        {reqItem.request_note ? (
                          <div className="aq-correction-note">
                            <b>Requested correction</b>
                            <p>{reqItem.request_note}</p>
                          </div>
                        ) : null}
                        {rep.photo_path ? (
                          <div style={{ marginBottom: 10 }}>
                            <button
                              type="button"
                              className="aq-thumb-btn"
                              onClick={() =>
                                setLightbox({
                                  src: rep.photo_path,
                                  title: `${rptId(rep)} · ${rep.landmark || fmtCoords(rep.latitude, rep.longitude)}`,
                                  subtitle: `${fmtClock(rep.timestamp)} · ${rep.severity}`,
                                  badge: rep.severity.toUpperCase(),
                                })
                              }
                              aria-label="Inspect citizen-submitted evidence"
                            >
                              <img
                                src={rep.photo_path}
                                alt="Citizen-submitted evidence"
                                style={{
                                  maxHeight: 220,
                                  borderRadius: 8,
                                  border: '1px solid var(--outline)',
                                  display: 'block',
                                }}
                              />
                              <span className="aq-thumb-zoom" aria-hidden="true">
                                <Icon name="maximize" size={12} />
                              </span>
                            </button>
                          </div>
                        ) : null}
                        <div style={{ marginBottom: 12 }}>
                          <button
                            type="button"
                            className="aq-btn aq-btn-sm"
                            onClick={async () => {
                              try {
                                const blob = await api.adminDownloadPdf(rep.report_id);
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = `aquasight_report_${rep.report_id}.pdf`;
                                a.click();
                                URL.revokeObjectURL(url);
                              } catch (err) {
                                setErrorMsg(err instanceof Error ? err.message : 'PDF download failed');
                              }
                            }}
                          >
                            <Icon name="download" size={13} /> Download Complaint PDF
                          </button>
                        </div>
                      </>
                    )}

                    <label className="aq-toggle" style={{ marginBottom: 10 }}>
                      <input
                        type="checkbox"
                        disabled={!rep}
                        checked={reviewed}
                        onChange={(e) =>
                          setReviewedIds((prev) => ({
                            ...prev,
                            [reqItem.email_id]: e.target.checked,
                          }))
                        }
                      />
                      I reviewed this request and the report evidence.
                    </label>

                    <div className="aq-grid2">
                      <button
                        type="button"
                        className="aq-btn primary"
                        disabled={!reviewed || !verified}
                        onClick={async () => {
                          try {
                            const res = await api.adminCorrectionDecision(
                              reqItem.email_id,
                              'approve_send',
                            );
                            await handleChanged(res.message);
                          } catch (err) {
                            setErrorMsg(
                              err instanceof Error ? err.message : 'Correction email failed',
                            );
                          }
                        }}
                      >
                        Approve &amp; send
                      </button>
                      <button
                        type="button"
                        className="aq-btn"
                        disabled={!reviewed}
                        onClick={async () => {
                          try {
                            const res = await api.adminCorrectionDecision(
                              reqItem.email_id,
                              'reject',
                            );
                            await handleChanged(res.message);
                          } catch (err) {
                            setErrorMsg(
                              err instanceof Error ? err.message : 'Reject failed',
                            );
                          }
                        }}
                      >
                        Reject request
                      </button>
                    </div>
                    {rep && !verified ? (
                      <p className="aq-caption">
                        Approve the linked report in the review queue before sending an email.
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          <hr className="aq-divider" />

          {verifiedReports.length === 0 ? (
            <div className="aq-msg info">No verified flood reports available to forward.</div>
          ) : (
            <>
              <h3>1. Create an email draft</h3>
              <form
                className="aq-card-panel"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setErrorMsg(null);
                  try {
                    const res = await api.adminCreateDraft({
                      reportId: draftReportId || verifiedReports[0].report_id,
                      recipient: draftRecipient,
                      subject: draftSubject,
                      body: draftBody,
                    });
                    await handleChanged(res.message);
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Failed to save draft');
                  }
                }}
              >
                <div className="aq-field">
                  <label className="aq-label">Select verified flood report</label>
                  <select
                    className="aq-select"
                    value={draftReportId || verifiedReports[0].report_id}
                    onChange={(e) => setDraftReportId(Number(e.target.value))}
                  >
                    {verifiedReports.map((r) => (
                      <option key={r.report_id} value={r.report_id}>
                        Report #{r.report_id} - {r.landmark || 'Unknown location'}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="aq-field">
                  <label className="aq-label">Authority email address</label>
                  <input
                    className="aq-input"
                    type="email"
                    placeholder="authority@example.com"
                    value={draftRecipient}
                    onChange={(e) => setDraftRecipient(e.target.value)}
                  />
                </div>
                <div className="aq-field">
                  <label className="aq-label">Email subject</label>
                  <input
                    className="aq-input"
                    value={draftSubject}
                    onChange={(e) => setDraftSubject(e.target.value)}
                  />
                </div>
                <div className="aq-field">
                  <label className="aq-label">Email message</label>
                  <textarea
                    className="aq-textarea"
                    rows={7}
                    value={draftBody}
                    onChange={(e) => setDraftBody(e.target.value)}
                  />
                </div>
                <button type="submit" className="aq-btn primary">
                  Save Email Draft
                </button>
              </form>

              <hr className="aq-divider" />

              <h3>2. Review and send saved emails</h3>
              {emailHistory.length === 0 ? (
                <div className="aq-msg info">No email drafts or sending history available.</div>
              ) : (
                <>
                  <div className="aq-table-wrap">
                    <table className="aq-table">
                      <thead>
                        <tr>
                          <th>Email ID</th>
                          <th>Report ID</th>
                          <th>Type</th>
                          <th>Recipient</th>
                          <th>Subject</th>
                          <th>Review</th>
                          <th>Status</th>
                          <th>Created</th>
                        </tr>
                      </thead>
                      <tbody>
                        {emailHistory.map((e) => (
                          <tr key={e.email_id}>
                            <td className="aq-mono">{e.email_id}</td>
                            <td className="aq-mono">{e.report_id}</td>
                            <td>
                              {e.request_type === 'correction'
                                ? 'Correction request'
                                : 'Admin draft'}
                            </td>
                            <td>{e.recipient}</td>
                            <td>{e.subject}</td>
                            <td>{e.request_status}</td>
                            <td>
                              <StatusBadge status={e.status} />
                            </td>
                            <td className="aq-mono">{e.created_at}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {sendableEmails.length === 0 ? (
                    <div className="aq-msg success">There are no pending emails to send.</div>
                  ) : (
                    <div className="aq-card-panel">
                      <div className="aq-field">
                        <label className="aq-label">Select an email to send</label>
                        <select
                          className="aq-select"
                          value={selectedEmailId || sendableEmails[0].email_id}
                          onChange={(e) => setSelectedEmailId(Number(e.target.value))}
                        >
                          {sendableEmails.map((e) => (
                            <option key={e.email_id} value={e.email_id}>
                              Email #{e.email_id} - {e.recipient} ({e.status})
                            </option>
                          ))}
                        </select>
                      </div>
                      <label className="aq-toggle" style={{ marginBottom: 12 }}>
                        <input
                          type="checkbox"
                          checked={confirmSend}
                          onChange={(e) => setConfirmSend(e.target.checked)}
                        />
                        I have reviewed the recipient, subject and message.
                      </label>
                      <button
                        type="button"
                        className="aq-btn primary"
                        disabled={!confirmSend}
                        onClick={async () => {
                          setErrorMsg(null);
                          try {
                            const id = selectedEmailId || sendableEmails[0].email_id;
                            const res = await api.adminSendEmail(id);
                            await handleChanged(`${res.message} Email #${id} accepted by Brevo.`);
                          } catch (err) {
                            setErrorMsg(
                              err instanceof Error ? err.message : 'Email sending failed',
                            );
                          }
                        }}
                      >
                        Send Authority Email
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      ) : null}
      <PhotoLightbox photo={lightbox} onClose={() => setLightbox(null)} />
    </div>
  );
}
