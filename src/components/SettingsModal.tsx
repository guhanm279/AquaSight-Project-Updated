import React, { useEffect } from 'react';
import { Icon } from './Icon.tsx';

export interface UserPreferences {
  oceanMotion: boolean;
  radarSweep: boolean;
}

export function SettingsModal({
  open,
  prefs,
  onChangePrefs,
  onRestartTutorial,
  onClose,
}: {
  open: boolean;
  prefs: UserPreferences;
  onChangePrefs: (next: UserPreferences) => void;
  onRestartTutorial: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="aq-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="AquaSight Settings"
      onClick={onClose}
    >
      <div className="aq-settings-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="aq-settings-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="aq-settings-mark">
              <Icon name="settings" size={18} />
            </div>
            <div>
              <h2>Settings &amp; Preferences</h2>
              <p>Customize visual motion, map radar, and guided onboarding.</p>
            </div>
          </div>
          <button
            type="button"
            className="aq-btn aq-btn-sm"
            onClick={onClose}
            aria-label="Close settings"
          >
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="aq-settings-body">
          <div className="aq-settings-row">
            <div>
              <b>Living Ocean visual effects</b>
              <span>Subtle animated water caustics, floating droplets, and wave transitions.</span>
            </div>
            <label className="aq-switch">
              <input
                type="checkbox"
                checked={prefs.oceanMotion}
                onChange={(e) =>
                  onChangePrefs({ ...prefs, oceanMotion: e.target.checked })
                }
              />
              <span className="aq-switch-track" />
            </label>
          </div>

          <div className="aq-settings-row">
            <div>
              <b>Map radar scanning sweep</b>
              <span>Animated sonar sweep overlay on the Live Flood Map.</span>
            </div>
            <label className="aq-switch">
              <input
                type="checkbox"
                checked={prefs.radarSweep}
                onChange={(e) =>
                  onChangePrefs({ ...prefs, radarSweep: e.target.checked })
                }
              />
              <span className="aq-switch-track" />
            </label>
          </div>

          <div className="aq-settings-row aq-settings-tutorial">
            <div>
              <b>AquaSight Guided Walkthrough</b>
              <span>Replay the 6-step interactive tour across every command module.</span>
            </div>
            <button
              type="button"
              className="aq-btn primary aq-btn-sm"
              onClick={() => {
                onClose();
                onRestartTutorial();
              }}
            >
              <Icon name="rotate-ccw" size={14} /> Restart Tutorial
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
