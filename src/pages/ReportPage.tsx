import React, { useEffect, useState } from 'react';
import exifr from 'exifr';
import { api } from '../api.ts';
import type {
  AppConfig,
  GeocodePlace,
  PageSlug,
  PilotWeather,
  Severity,
  SubmitReportResult,
} from '../types.ts';
import { ADVICE, fmtCoords, rainText, rptId, scoreText } from '../utils/format.ts';
import { Icon } from '../components/Icon.tsx';
import { LocationPickerMap } from '../components/LeafletMaps.tsx';
import {
  Disclaimer,
  HazardGauge,
  PageHeader,
  StatusBadge,
  StepHead,
  Tag,
} from '../components/UiPrimitives.tsx';

const SEVERITY_OPTIONS: Array<{ value: Severity; cls: string; title: string; desc: string }> = [
  {
    value: 'Low',
    cls: 'low',
    title: 'LOW',
    desc: 'Water on the road, vehicles can pass normally.',
  },
  {
    value: 'Medium',
    cls: 'mod',
    title: 'MEDIUM',
    desc: 'Water covers the kerb, traffic is slowing down.',
  },
  {
    value: 'High',
    cls: 'high',
    title: 'HIGH',
    desc: 'Road blocked, vehicles stalling, deep water.',
  },
];

const AUTO_RAIN = 'Auto (live from Open-Meteo)';
const DEFAULT_NOTE = 'Default pilot-area location. Tap the map to move the pin to where the water is.';

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read image'));
    };
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.readAsDataURL(file);
  });
}

function convertToJpegDataUrl(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || 640;
      canvas.height = img.naturalHeight || 480;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0);
      try {
        resolve(canvas.toDataURL('image/jpeg', 0.92));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function ReportPage({
  appConfig,
  onSubmitted,
  onNavigate,
}: {
  appConfig: AppConfig;
  onSubmitted: () => void;
  onNavigate: (page: PageSlug) => void;
}) {
  const [photoName, setPhotoName] = useState('');
  const [photoBase64, setPhotoBase64] = useState<string>('');
  const [hasExifGps, setHasExifGps] = useState(false);
  const [exifTakenAtIso, setExifTakenAtIso] = useState<string | null>(null);

  const [lat, setLat] = useState<number>(appConfig.defaultLat);
  const [lon, setLon] = useState<number>(appConfig.defaultLon);
  const [locNote, setLocNote] = useState<string>(DEFAULT_NOTE);
  const [landmark, setLandmark] = useState<string>('');
  const [useGeo, setUseGeo] = useState<boolean>(false);

  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<GeocodePlace[]>([]);
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [detectingLandmark, setDetectingLandmark] = useState(false);
  const [pinWeather, setPinWeather] = useState<PilotWeather | null>(null);

  const [severity, setSeverity] = useState<Severity>('Medium');
  const [description, setDescription] = useState<string>('');
  const [rainChoice, setRainChoice] = useState<string>(AUTO_RAIN);
  const [rainOverride, setRainOverride] = useState<string>('');

  const [requestCorrection, setRequestCorrection] = useState<boolean>(false);
  const [correctionNote, setCorrectionNote] = useState<string>('');

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitReportResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .getWeather(lat, lon)
        .then((res) => {
          if (!cancelled) setPinWeather(res.weather);
        })
        .catch(() => {});
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [lat, lon]);

  const fillNearestLandmark = async (targetLat: number, targetLon: number, overwrite = true) => {
    setDetectingLandmark(true);
    try {
      const res = await api.reverseGeocode(targetLat, targetLon);
      if (res.place?.name && (overwrite || !landmark.trim())) {
        setLandmark(res.place.name);
      }
    } catch {
      // ignore lookup failures
    } finally {
      setDetectingLandmark(false);
    }
  };

  const handleSearchPlace = async () => {
    if (placeQuery.trim().length < 2) return;
    setSearchingPlace(true);
    try {
      const res = await api.searchGeocode(placeQuery);
      setPlaceResults(res.results);
    } catch {
      setPlaceResults([]);
    } finally {
      setSearchingPlace(false);
    }
  };

  const handleFile = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setPhotoName(file.name);

    try {
      const [gps, meta] = await Promise.all([
        exifr.gps(file).catch(() => null),
        exifr
          .parse(file, ['DateTimeOriginal', 'CreateDate', 'ModifyDate'])
          .catch(() => null),
      ]);

      const rawDate = meta?.DateTimeOriginal || meta?.CreateDate || meta?.ModifyDate;
      if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
        setExifTakenAtIso(rawDate.toISOString());
      } else {
        setExifTakenAtIso(null);
      }

      if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude)) {
        if (!(gps.latitude === 0 && gps.longitude === 0)) {
          const gLat = Number(gps.latitude.toFixed(6));
          const gLon = Number(gps.longitude.toFixed(6));
          setLat(gLat);
          setLon(gLon);
          setHasExifGps(true);
          setLocNote("Location read from the photo's EXIF GPS data.");
          fillNearestLandmark(gLat, gLon, false);
        } else {
          setHasExifGps(false);
        }
      } else {
        setHasExifGps(false);
      }
    } catch {
      setHasExifGps(false);
      setExifTakenAtIso(null);
    }

    try {
      const dataUrl = await fileToDataUrl(file);
      const isNativeJpegOrPng =
        file.type === 'image/jpeg' || file.type === 'image/png';
      const normalized = isNativeJpegOrPng ? dataUrl : await convertToJpegDataUrl(dataUrl);
      setPhotoBase64(normalized);
    } catch {
      setError('Could not read the selected image file.');
    }
  };

  const handleGeoToggle = (checked: boolean) => {
    setUseGeo(checked);
    if (!checked) return;
    if (!navigator.geolocation) {
      setLocNote('Device GPS is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const gLat = Number(pos.coords.latitude.toFixed(6));
        const gLon = Number(pos.coords.longitude.toFixed(6));
        setLat(gLat);
        setLon(gLon);
        setLocNote('Using your device location.');
        fillNearestLandmark(gLat, gLon, false);
      },
      () => {
        setLocNote('Could not read device location. Tap the map to set the pin.');
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const resetForm = () => {
    setPhotoName('');
    setPhotoBase64('');
    setHasExifGps(false);
    setExifTakenAtIso(null);
    setLat(appConfig.defaultLat);
    setLon(appConfig.defaultLon);
    setLocNote(DEFAULT_NOTE);
    setLandmark('');
    setPlaceQuery('');
    setPlaceResults([]);
    setUseGeo(false);
    setSeverity('Medium');
    setDescription('');
    setRainChoice(AUTO_RAIN);
    setRainOverride('');
    setRequestCorrection(false);
    setCorrectionNote('');
    setResult(null);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.submitReport({
        photoBase64,
        latitude: lat,
        longitude: lon,
        severity,
        description,
        landmark,
        rainfallChoice: rainChoice,
        rainfallOverrideMm: rainOverride.trim() === '' ? null : Number(rainOverride),
        requestCorrection,
        correctionNote,
        exifTakenAtIso,
      });
      setResult(res);
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  if (result) {
    const { status, prediction, report, hotspot } = result;
    const kind = status === 'Verified' ? 'low' : status === 'Rejected' ? 'high' : 'mod';
    const dryWeatherReport =
      report.rainfall_source === 'open-meteo' &&
      report.rainfall_mm !== null &&
      report.rainfall_mm < 0.1;
    const title =
      status === 'Verified'
        ? `Flood confirmed and mapped${hotspot ? ` to hotspot ${hotspot.label}` : ''}`
        : status === 'Needs Review'
          ? 'Report received — queued for human review'
          : "Photo doesn't appear to show flooding";
    const sub =
      status === 'Verified'
        ? 'Thank you — this report is now visible on the live map.'
        : status === 'Needs Review'
          ? 'It shows as a grey “Needs review” marker on the Live Flood Map and becomes a verified hotspot marker once an administrator approves it.'
          : 'It was not added to the map. If this was a mistake, submit a clearer photo.';
    const conf = prediction.backend !== 'none' ? `${Math.round(prediction.confidence * 100)}%` : '—';
    const diag = prediction.diagnostics;

    return (
      <div>
        <PageHeader
          title="Report a Flood"
          subtitle="Submit street-level waterlogging in under 60 seconds. AI verifies and maps it immediately."
          right={<Tag text="Anonymous · Under 1 min" kind="teal" ico="shield-check" />}
        />

        <section className={`aq-result ${kind}`}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
            <div style={{ flex: '1 1 280px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="aq-id">{rptId(report)}</span>
                <StatusBadge status={status} />
              </div>
              <h3>{title}</h3>
              <p className="aq-sub" style={{ fontSize: 13 }}>
                {sub}
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
              {hotspot ? <HazardGauge score={hotspot.hazard_score} level={hotspot.level} /> : null}
              <div className="conf">
                <div className="k">AI confidence</div>
                <div className="v">{conf}</div>
              </div>
            </div>
          </div>

          <div
            className="aq-metrics"
            style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', marginTop: 16 }}
          >
            <div className="aq-metric">
              <div className="k">AI prediction</div>
              <div className="v" style={{ fontSize: 15 }}>
                {prediction.backend !== 'none' ? prediction.label : 'No model'}
              </div>
            </div>
            <div className="aq-metric">
              <div className="k">Hotspot</div>
              <div className="v" style={{ fontSize: 15 }}>
                {hotspot
                  ? `${hotspot.label} · ${hotspot.report_count} report${hotspot.report_count !== 1 ? 's' : ''}`
                  : '—'}
              </div>
            </div>
            <div className="aq-metric">
              <div className="k">Hazard score</div>
              <div className="v" style={{ fontSize: 15 }}>
                {hotspot ? scoreText(hotspot.hazard_score) : '—'}
              </div>
            </div>
            <div className="aq-metric">
              <div className="k">Rainfall</div>
              <div className="v" style={{ fontSize: 15 }}>
                {rainText(report.rainfall_mm)}
              </div>
            </div>
          </div>

          {diag ? (
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--outline-s)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ font: '600 12px/16px var(--f-body)', color: 'var(--white)' }}>
                  Hydro-Vision CV breakdown · {diag.signatureLabel}
                </span>
                <span style={{ font: '500 11px/16px var(--f-mono)', color: 'var(--slate)' }}>
                  Flood probability {(prediction.flood_probability * 100).toFixed(0)}%
                </span>
              </div>
              <div className="aq-vision-grid">
                <div className="aq-vision-stat">
                  <div className="k">Water coverage</div>
                  <div className="v">{diag.waterCoveragePct}%</div>
                </div>
                <div className="aq-vision-stat">
                  <div className="k">Surface smoothness</div>
                  <div className="v">{diag.smoothnessPct}%</div>
                </div>
                <div className="aq-vision-stat">
                  <div className="k">Mirror reflection</div>
                  <div className="v">{diag.reflectionScore}%</div>
                </div>
                <div className="aq-vision-stat">
                  <div className="k">Ripple anisotropy</div>
                  <div className="v">{diag.anisotropyRatio.toFixed(2)}</div>
                </div>
              </div>
            </div>
          ) : null}

          <ul className="aq-ul">
            {result.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </section>

        {result.email_request ? (
          <div className="aq-msg info">
            Your correction email request is waiting for admin review. If approved, the report and
            its PDF will be emailed to {appConfig.correctionDepartmentEmail}.
          </div>
        ) : null}

        <div className="aq-split-7-5" style={{ marginBottom: 16 }}>
          <div>
            {report.photo_path ? (
              <div>
                <img
                  src={report.photo_path}
                  alt={rptId(report)}
                  style={{
                    width: '100%',
                    borderRadius: 10,
                    border: '1px solid var(--outline)',
                    maxHeight: 320,
                    objectFit: 'cover',
                  }}
                />
                <p className="aq-caption">
                  {rptId(report)} · rainfall source: {report.rainfall_source}
                </p>
              </div>
            ) : null}
          </div>
          <div>
            {dryWeatherReport ? (
              <div className="aq-msg warning" role="status">
                <strong>Flood report during dry weather.</strong> Open-Meteo recorded no rain at
                this location when the report was submitted ({rainText(report.rainfall_mm)}).
                Waterlogging without rain may indicate a blocked drain, leaking or damaged pipe,
                or another infrastructure issue. This is not a diagnosis; local authorities should
                inspect the site.
              </div>
            ) : null}
            {hotspot && hotspot.active && (hotspot.level === 'High' || hotspot.level === 'Moderate') ? (
              <div className={`aq-msg ${hotspot.level === 'High' ? 'error' : 'warning'}`}>
                <strong>
                  {hotspot.level === 'High' ? 'HIGH FLOOD RISK' : 'Flood warning'} at this location.
                </strong>{' '}
                {ADVICE[hotspot.level].join(' ')}
              </div>
            ) : null}
            {result.notifications.map((n, i) => (
              <div key={i} className="aq-msg info">
                {n}
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <button type="button" className="aq-btn primary" onClick={resetForm}>
            Report another flood
          </button>
          <button type="button" className="aq-btn" onClick={() => onNavigate('map')}>
            See on live map
          </button>
        </div>

        <Disclaimer />
      </div>
    );
  }

  const shownLocation = landmark.trim() || fmtCoords(lat, lon);

  return (
    <form onSubmit={handleSubmit}>
      <PageHeader
        title="Report a Flood"
        subtitle="Submit street-level waterlogging in under 60 seconds. AI verifies and maps it immediately."
        right={<Tag text="Anonymous · Under 1 min" kind="teal" ico="shield-check" />}
      />

      {!appConfig.modelStatus.ready ? (
        <div className="aq-msg info">
          Automatic AI verification is off — reports are held for manual review by an administrator.
        </div>
      ) : null}

      <div data-tutorial-id="report-upload-loc">
        {/* Step 1: Photo */}
        <section className="aq-card-panel">
          <StepHead n={1} title="Upload photograph" hint="JPG, JPEG, PNG, WEBP" />
          <div className="aq-split-7-5">
            <div>
              <label className="aq-dropzone">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: 'none' }}
                  onChange={(e) => handleFile(e.target.files?.[0] || null)}
                />
                {photoBase64 ? (
                  <img
                    src={photoBase64}
                    alt="Preview"
                    style={{ maxHeight: 240, maxWidth: '100%', borderRadius: 8 }}
                  />
                ) : (
                  <>
                    <Icon name="camera" size={28} color="#22D3EE" />
                    <strong style={{ color: '#F1F7FA', fontSize: 14 }}>
                      Click to choose or capture a flood photo
                    </strong>
                    <span style={{ fontSize: 12 }}>Max 10 MB · JPG, PNG, WEBP</span>
                  </>
                )}
              </label>
              <p className="aq-caption">
                {photoName
                  ? `${photoName} · ${hasExifGps ? 'EXIF GPS found — location filled in' : 'no GPS data in this photo'}`
                  : 'GPS metadata (EXIF) is extracted automatically if the photo has it. On a phone, tap to use the camera.'}
              </p>
            </div>
            <div className="aq-tips">
              <h3>
                <Icon name="info" size={16} color="#22D3EE" /> Photography tips
              </h3>
              <ul>
                {[
                  'Include road kerbs, tyres or lamp posts so the AI can gauge depth.',
                  'Keep the camera level and avoid blurry motion shots.',
                  'Take the photo now — old or repeated photos are sent for review.',
                ].map((tip) => (
                  <li key={tip}>
                    <Icon name="check" size={14} color="#22C55E" />
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Step 2: Location */}
        <section className="aq-card-panel">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
              marginBottom: 12,
            }}
          >
            <StepHead n={2} title="Identify location" />
            <label className="aq-toggle">
              <input
                type="checkbox"
                checked={useGeo}
                onChange={(e) => handleGeoToggle(e.target.checked)}
              />
              Use device GPS
            </label>
          </div>

          <div className="aq-split-7-5">
            <div>
              <div className="aq-search-wrap" style={{ marginBottom: 10 }}>
                <div className="aq-search-row">
                  <input
                    className="aq-input"
                    placeholder="Search street, area or landmark…"
                    value={placeQuery}
                    onChange={(e) => setPlaceQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSearchPlace();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="aq-btn aq-btn-sm"
                    disabled={searchingPlace}
                    onClick={handleSearchPlace}
                  >
                    <Icon name="search" size={14} /> {searchingPlace ? 'Finding…' : 'Search'}
                  </button>
                </div>
                {placeResults.length > 0 ? (
                  <div className="aq-search-dropdown">
                    {placeResults.map((p, idx) => (
                      <button
                        key={`${p.lat}-${p.lon}-${idx}`}
                        type="button"
                        className="aq-search-item"
                        onClick={() => {
                          setLat(Number(p.lat.toFixed(6)));
                          setLon(Number(p.lon.toFixed(6)));
                          setLandmark(p.name);
                          setLocNote(`Pin placed at ${p.name}.`);
                          setPlaceResults([]);
                        }}
                      >
                        <span>{p.name}</span>
                        <small>{p.displayName}</small>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <LocationPickerMap
                lat={lat}
                lon={lon}
                cartoApiKey={appConfig.cartoApiKey}
                onPick={(newLat, newLon) => {
                  setLat(newLat);
                  setLon(newLon);
                  setLocNote('Pin placed from the map.');
                }}
              />
              <p className="aq-caption">Click the map to move the location pin.</p>
            </div>
            <div>
              <div className="aq-loc">
                <Icon name="map-pinned" size={20} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="k">Selected location</div>
                  <div className="v">{shownLocation}</div>
                </div>
              </div>
              {pinWeather && pinWeather.source !== 'unavailable' ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: 'var(--mn)',
                    border: '1px solid var(--outline-s)',
                    marginBottom: 12,
                    font: '500 12px/16px var(--f-mono)',
                    color: 'var(--slate)',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Icon name="cloud-rain" size={14} color="#22D3EE" />
                    Live pin weather: {rainText(pinWeather.rainfall_mm)}
                  </span>
                  {pinWeather.temperature_c !== null ? (
                    <span>{pinWeather.temperature_c.toFixed(1)} °C</span>
                  ) : null}
                </div>
              ) : null}
              <div className="aq-grid2">
                <div className="aq-field">
                  <label className="aq-label">Latitude</label>
                  <input
                    className="aq-input"
                    type="number"
                    step="0.001"
                    min={-90}
                    max={90}
                    value={lat.toFixed(3)}
                    onChange={(e) => setLat(Number(e.target.value))}
                  />
                </div>
                <div className="aq-field">
                  <label className="aq-label">Longitude</label>
                  <input
                    className="aq-input"
                    type="number"
                    step="0.001"
                    min={-180}
                    max={180}
                    value={lon.toFixed(3)}
                    onChange={(e) => setLon(Number(e.target.value))}
                  />
                </div>
              </div>
              <div className="aq-field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <label className="aq-label">Landmark (optional)</label>
                  <button
                    type="button"
                    className="aq-link"
                    disabled={detectingLandmark}
                    onClick={() => fillNearestLandmark(lat, lon, true)}
                  >
                    {detectingLandmark ? 'Looking up…' : 'Auto-fill nearest landmark'}
                  </button>
                </div>
                <input
                  className="aq-input"
                  type="text"
                  maxLength={120}
                  placeholder="e.g. Near the main gate"
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                />
              </div>
              <p className="aq-caption">{locNote}</p>
            </div>
          </div>
        </section>
      </div>

      {/* Step 3 & 4 */}
      <section className="aq-card-panel">
        <StepHead n={3} title="Describe severity" />
        <div className="aq-sev-grid">
          {SEVERITY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`aq-sev-opt ${opt.cls} ${severity === opt.value ? 'selected' : ''}`}
              onClick={() => setSeverity(opt.value)}
            >
              <strong>{opt.title}</strong> — {opt.desc}
            </button>
          ))}
        </div>

        <div className="aq-grid2">
          <div className="aq-field">
            <label className="aq-label">Optional description</label>
            <textarea
              className="aq-textarea"
              rows={3}
              maxLength={500}
              placeholder="Blocked lane, drainage note, anything that helps responders…"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div>
            <div className="aq-grid2">
              <div className="aq-field">
                <label className="aq-label">Rainfall intensity</label>
                <select
                  className="aq-select"
                  value={rainChoice}
                  onChange={(e) => setRainChoice(e.target.value)}
                >
                  <option value={AUTO_RAIN}>{AUTO_RAIN}</option>
                  {Object.keys(appConfig.rainPresets).map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div className="aq-field">
                <label className="aq-label">Manual override (mm/hr)</label>
                <input
                  className="aq-input"
                  type="number"
                  min={0}
                  max={300}
                  step="0.5"
                  placeholder="e.g. 8"
                  value={rainOverride}
                  onChange={(e) => setRainOverride(e.target.value)}
                />
              </div>
            </div>
            <p className="aq-caption">
              Bands used for scoring: light &lt; 2.5 · moderate 2.5–7.5 · heavy &gt; 7.5 mm/hr.
              Offline? Pick a level or type a value.
            </p>
          </div>
        </div>

        <div className="aq-card-panel" style={{ marginTop: 16 }}>
          <StepHead n={4} title="Optional department correction request" />
          <label className="aq-toggle" style={{ marginBottom: 4 }}>
            <input
              type="checkbox"
              checked={requestCorrection}
              onChange={(e) => setRequestCorrection(e.target.checked)}
            />
            Request mail to respective department for correction
          </label>
          <p className="aq-caption" style={{ marginBottom: 10 }}>
            An administrator reviews this request before anything is sent. If approved, your report,
            photo, location and description are emailed to {appConfig.correctionDepartmentEmail}.
          </p>
          {requestCorrection ? (
            <div className="aq-field">
              <label className="aq-label">
                What should the department review or correct? (optional)
              </label>
              <textarea
                className="aq-textarea"
                rows={3}
                maxLength={500}
                placeholder="Briefly explain what needs attention…"
                value={correctionNote}
                onChange={(e) => setCorrectionNote(e.target.value)}
              />
            </div>
          ) : null}
        </div>

        {error ? <div className="aq-msg error">{error}</div> : null}

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 16,
            flexWrap: 'wrap',
            marginTop: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#94A3B8', fontSize: 13 }}>
            <Icon name="lock" size={16} color="#14B8A6" />
            Privacy: no name, phone number or email is collected. Location data stays inside this
            system.
          </div>
          <button type="submit" className="aq-btn primary" disabled={submitting}>
            {submitting ? 'Processing your report…' : 'Submit Flood Report'}
          </button>
        </div>
      </section>

      <Disclaimer />
    </form>
  );
}
