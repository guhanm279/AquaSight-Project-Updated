import React, { useEffect, useLayoutEffect, useState } from 'react';
import type { PageSlug } from '../types.ts';
import { Icon } from './Icon.tsx';

export interface TutorialStep {
  id: string;
  page: PageSlug;
  targetId: string;
  title: string;
  description: string;
  highlightNote: string;
  icon: string;
}

const STEPS: TutorialStep[] = [
  {
    id: 'welcome',
    page: 'overview',
    targetId: 'command-hero',
    title: 'Welcome to AquaSight',
    description:
      'AquaSight is a real-time urban flood intelligence command centre. It combines citizen photo reports, computer vision verification, live rainfall telemetry, and spatial clustering to surface emerging waterlogging risks.',
    highlightNote: 'Command Centre Overview updates live from your backend database.',
    icon: 'waves',
  },
  {
    id: 'report',
    page: 'report',
    targetId: 'report-upload-loc',
    title: 'Report a Flood',
    description:
      'Citizens can submit street-level flooding in under 60 seconds by uploading a photo and pinning the location using EXIF GPS, device GPS, street search, or tapping the interactive map.',
    highlightNote: 'Photo EXIF coordinates and nearby landmarks are extracted automatically.',
    icon: 'camera',
  },
  {
    id: 'ai',
    page: 'overview',
    targetId: 'ai-engine-panel',
    title: 'AI Intelligence',
    description:
      'Every submitted image is analyzed by the flood vision classifier for water chromaticity, surface smoothness, mirror reflection, and ripple texture—automatically assigning Verified, Needs Review, or Rejected status.',
    highlightNote: 'Uncertain scores (50–69%) or flagged photos route safely to human review.',
    icon: 'cpu',
  },
  {
    id: 'map',
    page: 'map',
    targetId: 'live-map-canvas',
    title: 'Live Flood Map',
    description:
      'Verified reports cluster spatially into flood hotspots. Animated radar sweeps, risk-coded pulsating markers, and heatmaps help responders assess severity and rainfall impact at a glance.',
    highlightNote: 'Switch between Dark Ocean GIS, Street, or Light layers anytime.',
    icon: 'map',
  },
  {
    id: 'alerts',
    page: 'alerts',
    targetId: 'alerts-feed',
    title: 'Alerts & Warnings',
    description:
      'When a hotspot crosses composite hazard or report-density thresholds, AquaSight triggers High-Risk or Moderate warnings with safety guidance, copyable advisories, and optional Telegram alerts.',
    highlightNote: 'Alerts clear automatically after the active monitoring window expires.',
    icon: 'alert-triangle',
  },
  {
    id: 'admin',
    page: 'admin',
    targetId: 'admin-portal',
    title: 'Admin Operations',
    description:
      'Authorized operators sign in here to triage Needs Review reports, merge duplicates, download complaint PDFs or CSV exports, manage demonstration scenarios, and dispatch authority emails.',
    highlightNote: 'All moderation actions immediately recompute hotspots and alert states.',
    icon: 'shield-check',
  },
];

interface SpotRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function TutorialOverlay({
  active,
  currentPage,
  useSampleData,
  onToggleSampleData,
  onNavigate,
  onClose,
}: {
  active: boolean;
  currentPage: PageSlug;
  useSampleData: boolean;
  onToggleSampleData: (val: boolean) => void;
  onNavigate: (page: PageSlug) => void;
  onClose: () => void;
}) {
  const [stepIdx, setStepIdx] = useState(0);
  const [completed, setCompleted] = useState(false);
  const [rect, setRect] = useState<SpotRect | null>(null);

  useEffect(() => {
    if (active) {
      setStepIdx(0);
      setCompleted(false);
    }
  }, [active]);

  const step = STEPS[stepIdx];

  useEffect(() => {
    if (!active || completed || !step) return;
    if (currentPage !== step.page) {
      onNavigate(step.page);
    }
  }, [active, completed, step, currentPage, onNavigate]);

  useLayoutEffect(() => {
    if (!active || completed || !step) {
      setRect(null);
      return;
    }

    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const el = document.querySelector<HTMLElement>(`[data-tutorial-id="${step.targetId}"]`);
      if (!el) {
        setRect(null);
        return;
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      const updateBox = () => {
        if (cancelled) return;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const pad = 8;
          setRect({
            top: Math.max(8, r.top - pad),
            left: Math.max(8, r.left - pad),
            width: Math.min(window.innerWidth - 16, r.width + pad * 2),
            height: Math.min(window.innerHeight - 16, r.height + pad * 2),
          });
        }
      };
      updateBox();
      const t1 = window.setTimeout(updateBox, 260);
      const t2 = window.setTimeout(updateBox, 520);
      return () => {
        window.clearTimeout(t1);
        window.clearTimeout(t2);
      };
    };

    const timer = window.setTimeout(measure, 120);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [active, completed, step, currentPage]);

  useEffect(() => {
    if (!active) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onClose();
      } else if (ev.key === 'ArrowRight' && !completed) {
        if (stepIdx < STEPS.length - 1) setStepIdx((i) => i + 1);
        else setCompleted(true);
      } else if (ev.key === 'ArrowLeft') {
        if (completed) setCompleted(false);
        else if (stepIdx > 0) setStepIdx((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, completed, stepIdx, onClose]);

  if (!active) return null;

  if (completed) {
    return (
      <div className="aq-tutorial-scrim" role="dialog" aria-modal="true" aria-label="Tutorial complete">
        <div className="aq-tutorial-complete">
          <div className="aq-tutorial-complete-icon">
            <Icon name="check-circle" size={30} color="#22D3EE" />
          </div>
          <div className="aq-tutorial-progress-text">6 of 6 · Complete</div>
          <h2>You&apos;re ready to navigate AquaSight!</h2>
          <p>
            Submit street-level flood reports, inspect live radar hotspots, monitor early warnings,
            or restart this walkthrough anytime from Settings.
          </p>
          <div className="aq-tutorial-complete-actions">
            <button
              type="button"
              className="aq-btn primary"
              onClick={() => {
                onClose();
                onNavigate('report');
              }}
            >
              <Icon name="camera" size={15} /> Report a Flood
            </button>
            <button
              type="button"
              className="aq-btn"
              onClick={() => {
                onClose();
                onNavigate('map');
              }}
            >
              <Icon name="map" size={15} /> Live Flood Map
            </button>
            <button
              type="button"
              className="aq-btn"
              onClick={() => {
                onClose();
                onNavigate('overview');
              }}
            >
              Finish Tour
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Compute smart clamped popover placement on desktop, centered bottom dock on mobile
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  let popoverStyle: React.CSSProperties = {};
  if (!isMobile && rect) {
    const popW = 390;
    const popH = 310;
    const spaceBelow = window.innerHeight - (rect.top + rect.height);
    const spaceRight = window.innerWidth - (rect.left + rect.width);

    let top = rect.top + rect.height + 14;
    let left = Math.min(window.innerWidth - popW - 16, Math.max(16, rect.left));

    if (spaceBelow < popH && rect.top > popH + 20) {
      top = Math.max(16, rect.top - popH - 14);
    } else if (spaceBelow < popH && spaceRight >= popW + 24) {
      top = Math.min(window.innerHeight - popH - 16, Math.max(16, rect.top));
      left = rect.left + rect.width + 14;
    } else if (spaceBelow < popH) {
      top = Math.max(16, window.innerHeight - popH - 16);
      left = window.innerWidth - popW - 20;
    }

    popoverStyle = { top, left, width: popW };
  }

  const pct = Math.round(((stepIdx + 1) / STEPS.length) * 100);

  return (
    <div
      className="aq-tutorial-root"
      role="dialog"
      aria-modal="true"
      aria-label={`AquaSight Tutorial: ${step.title}`}
    >
      {rect ? (
        <div
          className="aq-tutorial-spotlight"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }}
        />
      ) : (
        <div className="aq-tutorial-dim" />
      )}

      <div
        className={`aq-tutorial-popover ${isMobile || !rect ? 'docked' : ''}`}
        style={popoverStyle}
      >
        <div className="aq-tutorial-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="aq-tutorial-ico">
              <Icon name={step.icon} size={16} />
            </span>
            <span className="aq-tutorial-step-count">
              {stepIdx + 1} of {STEPS.length}
            </span>
          </div>
          <button type="button" className="aq-link" onClick={onClose}>
            Skip tour
          </button>
        </div>

        <div className="aq-tutorial-bar">
          <span style={{ width: `${pct}%` }} />
        </div>

        <h3>{step.title}</h3>
        <p>{step.description}</p>
        <div className="aq-tutorial-note">
          <Icon name="info" size={14} color="#22D3EE" />
          <span>{step.highlightNote}</span>
        </div>

        <label className="aq-tutorial-sample-toggle">
          <input
            type="checkbox"
            checked={useSampleData}
            onChange={(e) => onToggleSampleData(e.target.checked)}
          />
          <span>Preview sample flood data during tour</span>
        </label>

        <div className="aq-tutorial-actions">
          <button
            type="button"
            className="aq-btn aq-btn-sm"
            disabled={stepIdx === 0}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
          >
            <Icon name="chevron-left" size={14} /> Previous
          </button>
          <button
            type="button"
            className="aq-btn primary aq-btn-sm"
            onClick={() => {
              if (stepIdx < STEPS.length - 1) setStepIdx((i) => i + 1);
              else setCompleted(true);
            }}
          >
            {stepIdx < STEPS.length - 1 ? (
              <>
                Next <Icon name="chevron-right" size={14} />
              </>
            ) : (
              <>
                Finish <Icon name="check" size={14} />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
