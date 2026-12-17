import React, { useEffect, useRef, useState } from 'react';
import type { FloodReport, Hotspot } from '../types.ts';
import {
  ADVICE,
  LEVEL_COLOR,
  LEVEL_KIND,
  LEVEL_LABEL,
  SEV_KIND,
  STATUS_KIND,
  fmtCoords,
  rainText,
  rptId,
  scoreText,
  timeAgo,
} from '../utils/format.ts';
import { Icon } from './Icon.tsx';

export function Tag({
  text,
  kind = 'demo',
  ico,
}: {
  text: string;
  kind?: 'demo' | 'teal' | 'neutral';
  ico?: string;
}) {
  return (
    <span className={`aq-tag ${kind}`}>
      {ico ? <Icon name={ico} size={14} /> : null}
      {text}
    </span>
  );
}

export function DemoTag() {
  return <Tag text="DEMO DATA" kind="demo" ico="flask" />;
}

export function Badge({
  text,
  kind,
  ico,
}: {
  text: string;
  kind: string;
  ico?: string;
}) {
  return (
    <span className={`aq-badge ${kind}`}>
      {ico ? <Icon name={ico} size={12} /> : null}
      {text}
    </span>
  );
}

export function LevelBadge({ level }: { level: string }) {
  const ico = level === 'High' ? 'alert-octagon' : level === 'Moderate' ? 'alert-triangle' : 'check-circle';
  return <Badge text={LEVEL_LABEL[level] || level} kind={LEVEL_KIND[level] || 'review'} ico={ico} />;
}

export function SevBadge({ severity }: { severity: string }) {
  return <Badge text={severity.toUpperCase()} kind={SEV_KIND[severity] || 'review'} />;
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge text={status} kind={STATUS_KIND[status] || 'review'} />;
}

export function ScoreChip({ score, level }: { score: number; level: string }) {
  return <span className={`aq-score ${LEVEL_KIND[level] || 'low'}`}>{scoreText(score)}</span>;
}

export function HazardGauge({
  score,
  level,
  label = 'Hazard score',
}: {
  score: number;
  level: string;
  label?: string;
}) {
  const clamped = Math.max(0, Math.min(10, score));
  const pct = clamped / 10;
  const r = 40;
  const c = 2 * Math.PI * r;
  const arcLen = c * (240 / 360);
  const dashOffset = arcLen * (1 - pct);
  const stroke = LEVEL_COLOR[level] || '#22D3EE';

  return (
    <div className="aq-gauge-wrap">
      <svg width="108" height="90" viewBox="0 0 108 92" aria-label={`${label}: ${score.toFixed(1)} out of 10`}>
        <circle
          cx="54"
          cy="52"
          r={r}
          fill="none"
          stroke="#143044"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={`${arcLen} ${c}`}
          transform="rotate(150 54 52)"
        />
        <circle
          cx="54"
          cy="52"
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={`${arcLen} ${c}`}
          strokeDashoffset={dashOffset}
          transform="rotate(150 54 52)"
          style={{ transition: 'stroke-dashoffset 0.4s ease-out' }}
        />
        <text
          x="54"
          y="53"
          textAnchor="middle"
          fill="#F1F7FA"
          fontFamily="var(--f-head)"
          fontWeight="700"
          fontSize="20"
        >
          {clamped.toFixed(1)}
        </text>
        <text
          x="54"
          y="70"
          textAnchor="middle"
          fill="#94A3B8"
          fontFamily="var(--f-mono)"
          fontSize="10"
        >
          / 10
        </text>
      </svg>
      <span style={{ font: '600 11px/14px var(--f-body)', color: 'var(--slate)', marginTop: -6 }}>
        {label}
      </span>
    </div>
  );
}

export function ThumbImg({
  photoPath,
  width = 80,
  height = 56,
  alt = 'Report photo',
  onZoom,
}: {
  photoPath?: string | null;
  width?: number;
  height?: number;
  alt?: string;
  onZoom?: () => void;
}) {
  const [failed, setFailed] = React.useState(false);
  if (!photoPath || failed) {
    return (
      <div className="aq-thumb ph" style={{ width, height }}>
        <Icon name="image" size={20} />
      </div>
    );
  }
  const img = (
    <img
      className="aq-thumb"
      style={{ width, height }}
      src={photoPath}
      alt={alt}
      onError={() => setFailed(true)}
    />
  );
  if (!onZoom) return img;
  return (
    <button
      type="button"
      className="aq-thumb-btn"
      onClick={onZoom}
      aria-label={`Inspect ${alt}`}
      style={{ width, height }}
    >
      {img}
      <span className="aq-thumb-zoom" aria-hidden="true">
        <Icon name="maximize" size={12} />
      </span>
    </button>
  );
}

export interface LightboxPhoto {
  src: string;
  title: string;
  subtitle?: string;
  badge?: string;
}

export function PhotoLightbox({
  photo,
  onClose,
}: {
  photo: LightboxPhoto | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!photo) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photo, onClose]);

  if (!photo) return null;
  return (
    <div
      className="aq-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={photo.title}
      onClick={onClose}
    >
      <div className="aq-lightbox-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="aq-lightbox-media">
          <img src={photo.src} alt={photo.title} />
        </div>
        <div className="aq-lightbox-foot">
          <div>
            <div style={{ font: '600 16px/22px var(--f-head)', color: 'var(--white)' }}>
              {photo.title}
            </div>
            {photo.subtitle ? (
              <div style={{ font: '500 12px/18px var(--f-mono)', color: 'var(--slate)', marginTop: 2 }}>
                {photo.subtitle}
              </div>
            ) : null}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {photo.badge ? <Badge text={photo.badge} kind="cyan" /> : null}
            <button type="button" className="aq-btn aq-btn-sm" onClick={onClose}>
              <Icon name="x" size={14} /> Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SkeletonDashboard() {
  return (
    <div>
      <div className="aq-skeleton" style={{ height: 76, marginBottom: 16 }} />
      <div className="aq-kpi-grid">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="aq-skeleton" style={{ height: 112 }} />
        ))}
      </div>
      <div className="aq-split-2-1">
        <div>
          <div className="aq-skeleton" style={{ height: 220, marginBottom: 20 }} />
          <div className="aq-skeleton" style={{ height: 240 }} />
        </div>
        <div className="aq-skeleton" style={{ height: 380 }} />
      </div>
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="aq-pagehead">
      <div>
        <h1 className="aq-h1">{title}</h1>
        <p className="aq-sub">{subtitle}</p>
      </div>
      {right ? <div className="aq-pagehead-r">{right}</div> : null}
    </div>
  );
}

export function SectionTitle({
  text,
  ico,
  color,
}: {
  text: string;
  ico: string;
  color: string;
}) {
  return (
    <div className="aq-sec">
      <Icon name={ico} size={20} color={color} />
      <span>{text}</span>
    </div>
  );
}

export function AnimatedNumber({
  value,
  decimals = 0,
}: {
  value: number;
  decimals?: number;
}) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const start = prevRef.current;
    const end = value;
    prevRef.current = value;
    if (start === end) {
      setDisplay(end);
      return;
    }
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setDisplay(end);
      return;
    }

    let rafId = 0;
    const duration = 420;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - (1 - p) ** 3;
      setDisplay(start + (end - start) * eased);
      if (p < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return <>{decimals > 0 ? display.toFixed(decimals) : Math.round(display)}</>;
}

export function WaveDivider() {
  return (
    <div className="aq-wave-seam" aria-hidden="true">
      <svg viewBox="0 0 1200 28" preserveAspectRatio="none">
        <path
          d="M0,14 C150,26 300,2 450,14 C600,26 750,2 900,14 C1050,26 1125,6 1200,14 L1200,28 L0,28 Z"
          fill="rgba(34, 211, 238, 0.08)"
        />
        <path
          d="M0,15 C150,26 300,3 450,15 C600,26 750,3 900,15 C1050,26 1125,7 1200,15"
          fill="none"
          stroke="rgba(34, 211, 238, 0.28)"
          strokeWidth="1.2"
        />
      </svg>
    </div>
  );
}

export function EmptyState({
  ico,
  title,
  text,
  action,
}: {
  ico: string;
  title: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="aq-empty">
      <Icon name={ico} size={28} />
      <b>{title}</b>
      <span>{text}</span>
      {action ? <div style={{ marginTop: 14 }}>{action}</div> : null}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  sub,
  ico = 'file-text',
  icoColor = '#22D3EE',
  subColor,
  unit,
  decimals = 0,
}: {
  label: string;
  value: string | number;
  sub: string;
  ico?: string;
  icoColor?: string;
  subColor?: string;
  unit?: string;
  decimals?: number;
}) {
  return (
    <article className="aq-kpi">
      <div className="t">
        <span>{label}</span>
        <Icon name={ico} size={16} color={icoColor} />
      </div>
      <div>
        <div className="v">
          {typeof value === 'number' ? <AnimatedNumber value={value} decimals={decimals} /> : value}
          {unit ? <small> {unit}</small> : null}
        </div>
        <div className="s" style={subColor ? { color: subColor } : undefined}>
          {sub}
        </div>
      </div>
    </article>
  );
}

export function StatusBanner({
  alerts,
  pilotName,
}: {
  alerts: Hotspot[];
  pilotName: string;
}) {
  if (!alerts.length) {
    return (
      <div className="aq-banner low">
        <div className="l">
          <div className="ib">
            <Icon name="check-circle" size={20} />
          </div>
          <div>
            <div className="top">
              <span className="tg">NO ACTIVE ALERTS</span>
            </div>
            <p>
              No hotspot has crossed a warning threshold in {pilotName}. Keep reporting waterlogging
              when you see it.
            </p>
          </div>
        </div>
      </div>
    );
  }
  const worst = alerts[0];
  const high = alerts.filter((a) => a.level === 'High');
  const kind = high.length ? 'high' : 'mod';
  const shown = high.length ? high : alerts;
  const names = shown
    .slice(0, 3)
    .map((a) => a.landmark || a.label)
    .join(', ');
  const n = high.length || alerts.length;
  const what = high.length ? 'high-risk waterlogging hotspot' : 'moderate waterlogging hotspot';
  const tg = high.length ? 'HIGH FLOOD RISK DETECTED' : 'FLOOD WARNING';

  return (
    <div className={`aq-banner ${kind}`}>
      <div className="l">
        <div className="ib">
          <Icon name={high.length ? 'alert-octagon' : 'alert-triangle'} size={20} />
        </div>
        <div>
          <div className="top">
            <span className="tg">{tg}</span>
            <span className="aq-mono mono">
              Rainfall: {rainText(worst.rainfall_mm)} · Hazard {scoreText(worst.hazard_score)} ·
              Updated {timeAgo(worst.last_timestamp)}
            </span>
          </div>
          <p>
            {n} active {what}
            {n !== 1 ? 's' : ''} detected: {names}.
          </p>
          <NoRainNotice hotspot={worst} />
        </div>
      </div>
    </div>
  );
}

function NoRainNotice({ hotspot }: { hotspot: Hotspot }) {
  if (
    hotspot.current_weather_source !== 'open-meteo' ||
    hotspot.current_rainfall_mm === null ||
    hotspot.current_rainfall_mm === undefined ||
    hotspot.current_rainfall_mm >= 0.1
  ) {
    return null;
  }
  return (
    <div className="aq-msg info" role="note" style={{ marginTop: 8, padding: '8px 10px', fontSize: 12 }}>
      Open-Meteo&apos;s latest update shows no rain at this location ({timeAgo(hotspot.current_weather_updated_at)}).
      Flooding can still result from blocked drains, pipeline leaks, or other issues. Keep watch and
      follow local authority guidance.
    </div>
  );
}

export function HotspotCard({
  hotspot,
  footer,
}: {
  hotspot: Hotspot;
  footer?: React.ReactNode;
}) {
  const k = LEVEL_KIND[hotspot.level] || 'low';
  const name = hotspot.landmark || hotspot.label;
  return (
    <article className={`aq-hot ${k}`}>
      <div className="row">
        <div>
          <LevelBadge level={hotspot.level} />
          <h3>{name}</h3>
          <p className="sub">
            {hotspot.label} · {hotspot.report_count} verified report
            {hotspot.report_count !== 1 ? 's' : ''}
          </p>
        </div>
        <ScoreChip score={hotspot.hazard_score} level={hotspot.level} />
      </div>
      <div>
        <div className="aq-barlbl">
          <span>Hazard score</span>
          <b>{rainText(hotspot.rainfall_mm)}</b>
        </div>
        <div className="aq-bar">
          <span className={k} style={{ width: `${Math.min(100, hotspot.hazard_score * 10)}%` }} />
        </div>
      </div>
      <NoRainNotice hotspot={hotspot} />
      {footer}
    </article>
  );
}

export function AlertCard({
  alert,
  onZoomPhoto,
}: {
  alert: Hotspot;
  onZoomPhoto?: (r: FloodReport) => void;
}) {
  const k = LEVEL_KIND[alert.level] || 'mod';
  const name = alert.landmark || alert.label;
  const label = alert.level === 'High' ? 'HIGH RISK ALERT' : 'MODERATE WARNING';
  return (
    <article className={`aq-alert ${k}`}>
      <div
        className="row"
        style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}
      >
        <div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <Badge text={label} kind={k} ico={alert.level === 'High' ? 'alert-octagon' : 'alert-triangle'} />
            {alert.telegram_sent ? <Badge text="Sent to Telegram" kind="cyan" ico="send" /> : null}
          </div>
          <h3>{name}</h3>
          <p className="meta">
            Updated {timeAgo(alert.last_timestamp)} · {alert.report_count} verified report
            {alert.report_count !== 1 ? 's' : ''}
            {alert.duplicate_count ? ` · ${alert.duplicate_count} duplicate(s) merged` : ''} · Peak:{' '}
            {alert.highest_severity.toUpperCase()}
          </p>
        </div>
        <ScoreChip score={alert.hazard_score} level={alert.level} />
      </div>

      <div style={{ marginTop: 14 }}>
        <div className="aq-barlbl">
          <span>Hazard score progress</span>
          <b>Rainfall: {rainText(alert.rainfall_mm)}</b>
        </div>
        <div className="aq-bar">
          <span className={k} style={{ width: `${Math.min(100, alert.hazard_score * 10)}%` }} />
        </div>
      </div>
      <NoRainNotice hotspot={alert} />

      <div className="aq-tiles">
        <div className="aq-tile">
          <div className="k">Trigger reason</div>
          <p>{alert.trigger}.</p>
        </div>
        <div className={`aq-tile act ${alert.level === 'Moderate' ? 'mod' : ''}`}>
          <div className="k">Recommended public action</div>
          <p>{ADVICE[alert.level]?.join(' ')}</p>
        </div>
      </div>

      <div className="aq-photos">
        {alert.reports.slice(0, 3).map((r) => (
          <ThumbImg
            key={r.report_id}
            photoPath={r.photo_path}
            width={72}
            height={52}
            alt={`${rptId(r)} photo`}
            onZoom={onZoomPhoto && r.photo_path ? () => onZoomPhoto(r) : undefined}
          />
        ))}
      </div>
    </article>
  );
}

export function ReportRow({
  report,
  onZoomPhoto,
}: {
  report: FloodReport;
  onZoomPhoto?: (r: FloodReport) => void;
}) {
  const where = report.landmark || fmtCoords(report.latitude, report.longitude);
  let ai = 'AI: not scored';
  if (
    report.ai_confidence !== null &&
    report.ai_confidence !== undefined &&
    report.ai_backend !== null &&
    report.ai_backend !== 'none' &&
    report.ai_backend !== 'demo-seed'
  ) {
    ai = `AI: ${report.ai_prediction} (${Math.round(report.ai_confidence * 100)}% confidence)`;
  } else if (report.ai_backend === 'demo-seed' && report.ai_confidence !== null) {
    ai = `AI: ${report.ai_prediction} (${Math.round(report.ai_confidence * 100)}%) · demonstration sample`;
  }
  const rain =
    report.rainfall_mm !== null && report.rainfall_mm !== undefined
      ? rainText(report.rainfall_mm)
      : 'rainfall —';
  return (
    <article>
      <div className="aq-row-l">
        <ThumbImg
          photoPath={report.photo_path}
          alt={`${rptId(report)} evidence`}
          onZoom={onZoomPhoto && report.photo_path ? () => onZoomPhoto(report) : undefined}
        />
        <div className="b">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="aq-id">{rptId(report)}</span>
            <SevBadge severity={report.severity} />
          </div>
          <h3>{where}</h3>
          <p>
            {ai} · {rain}
          </p>
        </div>
      </div>
      <div className="aq-row-r">
        <StatusBadge status={report.report_status} />
        <span className="aq-time">{timeAgo(report.timestamp)}</span>
      </div>
    </article>
  );
}

export function StepHead({
  n,
  title,
  hint,
}: {
  n: number;
  title: string;
  hint?: string;
}) {
  return (
    <div className="aq-stephead">
      <div className="l">
        <span className="n">{n}</span>
        <h2>{title}</h2>
      </div>
      {hint ? <span className="r">{hint}</span> : null}
    </div>
  );
}

export function Disclaimer() {
  return (
    <p className="aq-caption" style={{ marginTop: 16 }}>
      AquaSight is a prototype that relies on citizen reports and an AI classifier. It is not an
      official warning system — follow guidance from local authorities.
    </p>
  );
}
