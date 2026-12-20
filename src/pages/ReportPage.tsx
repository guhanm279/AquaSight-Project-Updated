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
import { ADVICE, fmtCoords, haversineM, rainText, rptId, scoreText } from '../utils/format.ts';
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
const MIN_PHOTOS = 3;
const MAX_PHOTOS = 4;
const MAX_PHOTO_MB = 10;

interface EvidenceItem {
  id: string;
  name: string;
  dataUrl: string;
  originalDataUrl: string;
  source: 'camera' | 'gallery';
  lat: number;
  lon: number;
  takenAtIso: string;
  heading: number | null;
  address: string;
}

interface LiveGps {
  lat: number;
  lon: number;
  accuracy: number | null;
}

class MissingPhotoGpsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MissingPhotoGpsError';
  }
}

function playMissingGpsAlert(context: AudioContext): void {
  if (context.state !== 'running') {
    console.warn('Photo GPS warning sound could not play because browser audio is unavailable.');
    return;
  }
  const start = context.currentTime;
  for (const offset of [0, 0.24]) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const toneStart = start + offset;
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(740, toneStart);
    gain.gain.setValueAtTime(0.0001, toneStart);
    gain.gain.exponentialRampToValueAtTime(0.08, toneStart + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, toneStart + 0.14);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(toneStart);
    oscillator.stop(toneStart + 0.15);
  }
}

function readLiveGps(): Promise<LiveGps> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Device GPS is not supported in this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lon: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
        }),
      () =>
        reject(
          new Error(
            'Could not read your live GPS location. Allow location access in the browser and try again.',
          ),
        ),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}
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

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not prepare the photo stamp.'));
    image.src = src;
  });
}

async function stampPhoto(
  source: string,
  details: {
    address: string;
    latitude: number;
    longitude: number;
    takenAt: string;
    heading: number | null;
  },
): Promise<string> {
  const image = await loadImage(source);
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Photo stamping is not supported in this browser.');

  context.drawImage(image, 0, 0);
  const scale = Math.max(1, canvas.width / 1000);
  const padding = 12 * scale;
  const lineHeight = 18 * scale;
  const panelHeight = 3 * lineHeight + padding * 2;
  context.fillStyle = 'rgba(2, 12, 22, 0.78)';
  context.fillRect(0, canvas.height - panelHeight, canvas.width, panelHeight);
  context.fillStyle = '#ffffff';
  context.font = `600 ${14 * scale}px Arial`;
  const address = details.address || `${details.latitude.toFixed(6)}, ${details.longitude.toFixed(6)}`;
  context.fillText(address.slice(0, 100), padding, canvas.height - panelHeight + padding + lineHeight);
  context.font = `500 ${12 * scale}px Arial`;
  context.fillText(
    `${details.latitude.toFixed(6)}, ${details.longitude.toFixed(6)}`,
    padding,
    canvas.height - panelHeight + padding + lineHeight * 2,
  );
  context.fillText(
    `${new Date(details.takenAt).toLocaleString()}${details.heading === null ? '' : ` · ${details.heading}°`}`,
    padding,
    canvas.height - padding,
  );
  return canvas.toDataURL('image/jpeg', 0.9);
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
  const [photos, setPhotos] = useState<EvidenceItem[]>([]);
  const [liveGps, setLiveGps] = useState<LiveGps | null>(null);
  const [liveGpsError, setLiveGpsError] = useState<string | null>(null);
  const [readingLive, setReadingLive] = useState(false);
  const [compassHeading, setCompassHeading] = useState<number | null>(null);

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
  const [photoGpsWarnings, setPhotoGpsWarnings] = useState<string[]>([]);
  const [result, setResult] = useState<SubmitReportResult | null>(null);

  const requestCompassPermission = () => {
    if (typeof DeviceOrientationEvent === 'undefined') return;
    const orientation = DeviceOrientationEvent as typeof DeviceOrientationEvent & {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (orientation.requestPermission) {
      void orientation.requestPermission().catch(() => setCompassHeading(null));
    }
  };

  useEffect(() => {
    const onOrientation = (event: DeviceOrientationEvent) => {
      const e = event as DeviceOrientationEvent & { webkitCompassHeading?: number };
      const heading = Number.isFinite(e.webkitCompassHeading)
        ? e.webkitCompassHeading!
        : e.absolute && Number.isFinite(e.alpha)
          ? (360 - Number(e.alpha)) % 360
          : null;
      setCompassHeading(heading === null ? null : Math.round(heading));
    };
    window.addEventListener('deviceorientation', onOrientation);
    return () => window.removeEventListener('deviceorientation', onOrientation);
  }, []);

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

  const captureLiveGps = async (): Promise<LiveGps | null> => {
    setReadingLive(true);
    setLiveGpsError(null);
    try {
      const live = await readLiveGps();
      setLiveGps(live);
      return live;
    } catch (err) {
      setLiveGps(null);
      setLiveGpsError(err instanceof Error ? err.message : 'Could not read live GPS.');
      return null;
    } finally {
      setReadingLive(false);
    }
  };

  const readEvidence = async (file: File, source: 'camera' | 'gallery'): Promise<EvidenceItem> => {
    const originalDataUrl = await fileToDataUrl(file);
    let latitude: number;
    let longitude: number;
    let takenAtIso: string;
    let heading: number | null = null;

    if (source === 'gallery') {
      const [gps, meta] = await Promise.all([
        exifr.gps(file).catch(() => null),
        exifr
          .parse(file, ['DateTimeOriginal', 'CreateDate', 'ModifyDate', 'GPSImgDirection'])
          .catch(() => null),
      ]);
      if (
        !gps ||
        !Number.isFinite(gps.latitude) ||
        !Number.isFinite(gps.longitude) ||
        (gps.latitude === 0 && gps.longitude === 0)
      ) {
        throw new MissingPhotoGpsError(
          'No location data found in this photo—please upload the original file or take a live photo.',
        );
      }
      const rawDate = meta?.DateTimeOriginal || meta?.CreateDate || meta?.ModifyDate;
      if (!(rawDate instanceof Date) || Number.isNaN(rawDate.getTime())) {
        throw new Error(
          'No capture time found in this photo—please upload the original file or take a live photo.',
        );
      }
      latitude = Number(gps.latitude.toFixed(6));
      longitude = Number(gps.longitude.toFixed(6));
      takenAtIso = rawDate.toISOString();
      const direction = Number(meta?.GPSImgDirection);
      heading = Number.isFinite(direction) ? Math.round((direction + 360) % 360) : null;
      const age = Date.now() - rawDate.getTime();
      if (age < -120_000 || age > appConfig.photoFreshnessMinutes * 60_000) {
        throw new Error(
          `This photo must be from the last ${appConfig.photoFreshnessMinutes} minutes. Please choose a recent original photo or take a live photo.`,
        );
      }
    } else {
      let live: LiveGps;
      try {
        live = await readLiveGps();
      } catch {
        throw new MissingPhotoGpsError(
          'Live GPS could not be captured for this photo. Allow location access and take it again.',
        );
      }
      latitude = live.lat;
      longitude = live.lon;
      takenAtIso = new Date().toISOString();
      heading = compassHeading;
    }

    let address = '';
    try {
      const place = await api.reverseGeocode(latitude, longitude);
      address = place.place?.displayName || place.place?.name || '';
    } catch {
      // Coordinates are still stamped when the address lookup is unavailable.
    }
    const dataUrl = await stampPhoto(
      originalDataUrl,
      { address, latitude, longitude, takenAt: takenAtIso, heading },
    );
    if (dataUrl.length > MAX_PHOTO_MB * 1_400_000) {
      throw new Error(`The stamped photo is larger than ${MAX_PHOTO_MB} MB. Please use a smaller image.`);
    }
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name,
      dataUrl,
      originalDataUrl,
      source,
      lat: latitude,
      lon: longitude,
      takenAtIso,
      heading,
      address,
    };
  };

  const handleFiles = async (fileList: FileList | null, source: 'camera' | 'gallery') => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setPhotoGpsWarnings([]);
    const room = MAX_PHOTOS - photos.length;
    const incoming = Array.from(fileList);
    if (room <= 0) {
      setError(`You can attach at most ${MAX_PHOTOS} photographs. Remove one to add another.`);
      return;
    }
    const messages: string[] = [];
    if (incoming.length > room) {
      messages.push(`Only ${MAX_PHOTOS} photographs are allowed; extra files were ignored.`);
    }
    let audioContext: AudioContext | null = null;
    if (typeof window.AudioContext === 'function') {
      try {
        audioContext = new window.AudioContext();
      } catch (err) {
        console.warn('Could not initialize the photo GPS warning sound.', err);
      }
    }
    const audioReady = audioContext
      ? audioContext.resume().catch((err: unknown) => {
          console.warn('Could not activate the photo GPS warning sound.', err);
        })
      : Promise.resolve();
    const added: EvidenceItem[] = [];
    const gpsWarnings: string[] = [];
    for (const file of incoming.slice(0, room)) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        messages.push(`${file.name}: only JPG, PNG or WEBP photos are accepted.`);
        continue;
      }
      if (file.size > MAX_PHOTO_MB * 1024 * 1024) {
        messages.push(`${file.name}: larger than ${MAX_PHOTO_MB} MB.`);
        continue;
      }
      try {
        added.push(await readEvidence(file, source));
      } catch (err) {
        if (err instanceof MissingPhotoGpsError) {
          gpsWarnings.push(file.name);
        } else {
          messages.push(`${file.name}: ${err instanceof Error ? err.message : 'could not be read.'}`);
        }
      }
    }
    if (gpsWarnings.length > 0) {
      setPhotoGpsWarnings(gpsWarnings);
    }
    if (audioContext) {
      const activeAudioContext = audioContext;
      void audioReady.then(() => {
        if (gpsWarnings.length > 0) playMissingGpsAlert(activeAudioContext);
        window.setTimeout(() => {
          if (activeAudioContext.state !== 'closed') {
            void activeAudioContext.close().catch((err: unknown) => {
              console.warn('Could not close the photo GPS warning audio context.', err);
            });
          }
        }, gpsWarnings.length > 0 ? 600 : 0);
      });
    } else if (gpsWarnings.length > 0) {
      console.warn('Photo GPS warning sound is not supported by this browser.');
    }
    if (messages.length) setError(messages.join(' '));
    if (added.length === 0) return;

    const firstWithGps = photos.length === 0 ? added[0] : undefined;
    setPhotos((prev) => [...prev, ...added]);
    if (firstWithGps) {
      setLat(firstWithGps.lat);
      setLon(firstWithGps.lon);
      setLocNote(
        firstWithGps.source === 'gallery'
          ? "Location read from the first photo's EXIF GPS data."
          : 'Location captured when the first live photo was taken.',
      );
      fillNearestLandmark(firstWithGps.lat, firstWithGps.lon, false);
    }
    if (!liveGps) void captureLiveGps();
  };

  const removePhoto = (id: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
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
    setPhotos([]);
    setLiveGps(null);
    setLiveGpsError(null);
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
    setPhotoGpsWarnings([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (photos.length < MIN_PHOTOS || photos.length > MAX_PHOTOS) {
      setError(`Please attach ${MIN_PHOTOS}–${MAX_PHOTOS} photographs of the flood location.`);
      return;
    }
    setSubmitting(true);
    try {
      // Fresh live GPS reading at the moment of submission.
      const live = await captureLiveGps();
      if (!live) {
        setError('Live GPS is required to verify your photographs. Allow location access and try again.');
        return;
      }
      const res = await api.submitReport({
        photosBase64: photos.map((p) => p.originalDataUrl),
        photoMetadata: photos.map((p) => ({
          source: p.source,
          latitude: p.lat,
          longitude: p.lon,
          takenAt: p.takenAtIso,
          heading: p.heading,
        })),
        liveLatitude: live.lat,
        liveLongitude: live.lon,
        liveAccuracyM: live.accuracy,
        latitude: lat,
        longitude: lon,
        severity,
        description,
        landmark,
        rainfallChoice: rainChoice,
        rainfallOverrideMm: rainOverride.trim() === '' ? null : Number(rainOverride),
        requestCorrection,
        correctionNote,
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
                {result.geo ? (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ font: '600 12px/16px var(--f-body)', color: 'var(--white)' }}>
                      Photo location verification (limit {result.geo.tolerance_m} m from live GPS) ·{' '}
                      {result.geo.all_passed ? 'all photos passed' : 'not all photos passed'}
                    </div>
                    {result.geo.photos.map((g) => (
                      <div
                        key={g.index}
                        style={{ font: '500 12px/18px var(--f-mono)', color: g.status === 'pass' ? '#22C55E' : '#EF4444' }}
                      >
                        Photo {g.index + 1}:{' '}
                        {g.status === 'missing'
                          ? 'no geo tag'
                          : `${g.latitude!.toFixed(6)}, ${g.longitude!.toFixed(6)} · ${Math.round(g.distance_m!)} m · ${g.status === 'pass' ? 'pass' : 'flagged'}`}
                        {' · '}
                        {g.capture_source} · {new Date(g.taken_at).toLocaleString()}
                        {g.heading !== null ? ` · heading ${g.heading}°` : ''}
                      </div>
                    ))}
                  </div>
                ) : null}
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
        {/* Step 1: Photos */}
        <section className="aq-card-panel">
          <StepHead
            n={1}
            title="Upload photographs"
            hint={`${MIN_PHOTOS}–${MAX_PHOTOS} photos · JPG, PNG, WEBP`}
          />
          <div className="aq-split-7-5">
            <div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
                <label
                  className="aq-btn aq-btn-sm"
                  style={{ cursor: 'pointer' }}
                  onClick={requestCompassPermission}
                >
                  <Icon name="camera" size={14} /> Take photo
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    style={{ display: 'none' }}
                    disabled={photos.length >= MAX_PHOTOS}
                    onChange={(e) => {
                      void handleFiles(e.target.files, 'camera');
                      e.target.value = '';
                    }}
                  />
                </label>
                <label className="aq-btn aq-btn-sm" style={{ cursor: 'pointer' }}>
                  <Icon name="image" size={14} /> Choose from gallery
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    style={{ display: 'none' }}
                    disabled={photos.length >= MAX_PHOTOS}
                    onChange={(e) => {
                      void handleFiles(e.target.files, 'gallery');
                      e.target.value = '';
                    }}
                  />
                </label>
                <span style={{ alignSelf: 'center', font: '500 12px/16px var(--f-mono)', color: 'var(--slate)' }}>
                  {photos.length}/{MAX_PHOTOS} added · minimum {MIN_PHOTOS}
                </span>
              </div>

              {photoGpsWarnings.length > 0 ? (
                <div
                  className="aq-msg error"
                  role="alert"
                  aria-live="assertive"
                  aria-atomic="true"
                  style={{ marginBottom: 12 }}
                >
                  GPS data is missing from {photoGpsWarnings.join(', ')}. These photos were not
                  added. Upload the original photo with GPS enabled or take a new photo with
                  location access turned on.
                </div>
              ) : null}

              {photos.length === 0 ? (
                <label className="aq-dropzone">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      void handleFiles(e.target.files, 'gallery');
                      e.target.value = '';
                    }}
                  />
                  <Icon name="camera" size={28} color="#22D3EE" />
                  <strong style={{ color: '#F1F7FA', fontSize: 14 }}>
                    Add {MIN_PHOTOS}–{MAX_PHOTOS} photos of the same flooded spot
                  </strong>
                  <span style={{ fontSize: 12 }}>Different angles · Max {MAX_PHOTO_MB} MB each</span>
                </label>
              ) : (
                <div className="aq-grid2">
                  {photos.map((p, idx) => {
                    const dist = liveGps ? haversineM(p.lat, p.lon, liveGps.lat, liveGps.lon) : null;
                    const ok = dist !== null && dist <= appConfig.geoToleranceM;
                    const color = dist === null ? '#94A3B8' : ok ? '#22C55E' : '#EF4444';
                    return (
                      <div
                        key={p.id}
                        style={{
                          border: `1px solid ${color}`,
                          borderRadius: 10,
                          padding: 8,
                          background: 'var(--mn)',
                        }}
                      >
                        <img
                          src={p.dataUrl}
                          alt={`Photo ${idx + 1}`}
                          style={{ width: '100%', height: 140, objectFit: 'cover', borderRadius: 8 }}
                        />
                        <div style={{ font: '600 12px/16px var(--f-body)', color: 'var(--white)', marginTop: 6 }}>
                          {p.source === 'camera' ? 'Live camera photo' : 'Gallery original'}
                        </div>
                        <div style={{ font: '500 12px/16px var(--f-mono)', color: 'var(--slate)' }}>
                          {p.address || `Lat ${p.lat.toFixed(6)}, Lon ${p.lon.toFixed(6)}`}
                        </div>
                        <div style={{ font: '600 12px/16px var(--f-body)', color, marginTop: 2 }}>
                          {dist === null
                            ? 'Waiting for live GPS…'
                            : ok
                              ? `✓ ${Math.round(dist)} m from live GPS`
                              : `✗ ${Math.round(dist)} m from live GPS (limit ${appConfig.geoToleranceM} m)`}
                        </div>
                        <div style={{ font: '500 11px/16px var(--f-mono)', color: 'var(--slate)' }}>
                          {new Date(p.takenAtIso).toLocaleString()}
                          {p.heading !== null ? ` · ${p.heading}° compass` : ''}
                        </div>
                        <button
                          type="button"
                          className="aq-link"
                          style={{ marginTop: 4 }}
                          onClick={() => removePhoto(p.id)}
                        >
                          Remove photo {idx + 1}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div
                style={{
                  marginTop: 12,
                  padding: '8px 12px',
                  borderRadius: 8,
                  background: 'var(--mn)',
                  border: '1px solid var(--outline-s)',
                  font: '500 12px/18px var(--f-mono)',
                  color: 'var(--slate)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <span>
                  {readingLive
                    ? 'Reading live GPS…'
                    : liveGps
                      ? `Live GPS: ${liveGps.lat.toFixed(6)}, ${liveGps.lon.toFixed(6)}${
                          liveGps.accuracy !== null ? ` (±${Math.round(liveGps.accuracy)} m)` : ''
                        }`
                      : liveGpsError || 'Live GPS not captured yet.'}
                </span>
                <button type="button" className="aq-link" disabled={readingLive} onClick={() => captureLiveGps()}>
                  {liveGps ? 'Refresh live GPS' : 'Capture live GPS'}
                </button>
              </div>
              <p className="aq-caption">
                Gallery photos need their original GPS and capture-time data and must be from the
                last {appConfig.photoFreshnessMinutes} minutes. Live camera photos are stamped with
                device GPS when taken. All photos are checked against fresh GPS at submit within{' '}
                {appConfig.geoToleranceM} m.
              </p>
            </div>
            <div className="aq-tips">
              <h3>
                <Icon name="info" size={16} color="#22D3EE" /> Photography tips
              </h3>
              <ul>
                {[
                  `Take ${MIN_PHOTOS}–${MAX_PHOTOS} photos of the same spot from different angles.`,
                  'Turn on location tagging in your camera app, and stand at the flood location.',
                  'Include road kerbs, tyres or lamp posts so the AI can gauge depth.',
                  'Take the photos now — old or repeated photos are sent for review.',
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
            Privacy: no name, phone number or email is collected. Location is used for verification
            and map/weather lookups with configured providers.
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
