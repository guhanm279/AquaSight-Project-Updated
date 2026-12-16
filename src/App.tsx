import React, { useEffect, useMemo, useState } from 'react';
import { api } from './api.ts';
import type { AppConfig, Hotspot, PageSlug } from './types.ts';
import { buildTutorialSampleData } from './utils/tutorialDemo.ts';
import { Icon } from './components/Icon.tsx';
import { OceanBackdrop } from './components/OceanBackdrop.tsx';
import { SettingsModal, type UserPreferences } from './components/SettingsModal.tsx';
import { TutorialOverlay } from './components/TutorialOverlay.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { ReportPage } from './pages/ReportPage.tsx';
import { MapPage } from './pages/MapPage.tsx';
import { AlertsPage } from './pages/AlertsPage.tsx';
import { AdminPage } from './pages/AdminPage.tsx';

const PREFS_KEY = 'aquasight_ui_prefs_v1';

const NAV_ITEMS: Array<{ name: string; icon: string; slug: PageSlug }> = [
  { name: 'Overview', icon: 'layout-dashboard', slug: 'overview' },
  { name: 'Report Flood', icon: 'camera', slug: 'report' },
  { name: 'Live Flood Map', icon: 'map', slug: 'map' },
  { name: 'Alerts & Warnings', icon: 'alert-triangle', slug: 'alerts' },
  { name: 'Admin Panel', icon: 'shield-check', slug: 'admin' },
];

const PAGE_TITLES: Record<PageSlug, string> = {
  overview: 'Overview',
  report: 'Report Flood',
  map: 'Live Flood Map',
  alerts: 'Alerts & Warnings',
  admin: 'Admin Panel',
};

const AI_SHORT: Record<string, string> = {
  keras: 'MobileNetV2',
  lite: 'Lite model',
  ensemble: 'AI ensemble',
  'hydro-vision': 'Hydro-Vision',
  none: 'No model',
};

function readInitialPage(): PageSlug {
  const params = new URLSearchParams(window.location.search);
  const p = params.get('page') as PageSlug | null;
  if (p && NAV_ITEMS.some((n) => n.slug === p)) return p;
  return 'overview';
}

function readPrefs(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserPreferences>;
      return {
        oceanMotion: parsed.oceanMotion !== false,
        radarSweep: parsed.radarSweep !== false,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { oceanMotion: true, radarSweep: true };
}

export function App() {
  const [page, setPage] = useState<PageSlug>(readInitialPage);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [appConfig, setAppConfig] = useState<AppConfig | null>(null);
  const [clock, setClock] = useState('—');
  const [totalReports, setTotalReports] = useState(0);
  const [alertCount, setAlertCount] = useState(0);
  const [adminUser, setAdminUser] = useState<string | null>(null);
  const [mapFocus, setMapFocus] = useState<{
    lat: number;
    lon: number;
    label: string;
    name: string;
  } | null>(null);

  const [prefs, setPrefs] = useState<UserPreferences>(readPrefs);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialSampleEnabled, setTutorialSampleEnabled] = useState(false);

  const updatePrefs = (next: UserPreferences) => {
    setPrefs(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const refreshChrome = async () => {
    try {
      const [cfgRes, alertsRes] = await Promise.all([api.getConfig(), api.getAlerts()]);
      setAppConfig(cfgRes.config);
      setClock(cfgRes.clock);
      setTotalReports(cfgRes.totalReports);
      setAlertCount(alertsRes.alerts.length);
    } catch {
      // ignore background poll failures
    }
  };

  useEffect(() => {
    refreshChrome();
    const timer = setInterval(refreshChrome, 15000);
    return () => clearInterval(timer);
  }, []);

  const tutorialSample = useMemo(() => {
    if (!appConfig || !tutorialOpen || !tutorialSampleEnabled) return null;
    return buildTutorialSampleData(appConfig);
  }, [appConfig, tutorialOpen, tutorialSampleEnabled]);

  const navigate = (next: PageSlug) => {
    setPage(next);
    setSidebarOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.set('page', next);
    window.history.replaceState({}, '', url.toString());
  };

  const handleLocateHotspot = (h: Hotspot) => {
    setMapFocus({
      lat: h.latitude,
      lon: h.longitude,
      label: h.label,
      name: h.landmark || h.label,
    });
    navigate('map');
  };

  const startTutorial = () => {
    setSidebarOpen(false);
    navigate('overview');
    setTutorialOpen(true);
  };

  if (!appConfig) {
    return (
      <div
        className="aq-shell"
        style={{ alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: 24 }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: 'var(--teal-c)',
              border: '1px solid rgba(20, 184, 166, 0.45)',
              display: 'grid',
              placeItems: 'center',
              color: 'var(--cyan)',
            }}
          >
            <Icon name="brand" size={22} />
          </div>
          <div style={{ font: '600 14px/20px var(--f-body)', color: 'var(--slate)' }}>
            Initializing AquaSight…
          </div>
        </div>
      </div>
    );
  }

  const effectiveAlertCount = tutorialSample ? tutorialSample.alerts.length : alertCount;

  return (
    <div className={`aq-shell ${!prefs.oceanMotion ? 'aq-reduced-motion' : ''}`}>
      <OceanBackdrop enabled={prefs.oceanMotion} />

      <div
        className={`aq-backdrop ${sidebarOpen ? 'open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`aq-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="aq-brand">
          <div className="mark">
            <Icon name="brand" size={20} />
          </div>
          <div>
            <div className="n">AquaSight</div>
            <div className="t">Living Ocean Intelligence</div>
          </div>
        </div>

        <nav className="aq-nav" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const label =
              item.slug === 'alerts' && effectiveAlertCount > 0
                ? `${item.name} (${effectiveAlertCount})`
                : item.name;
            return (
              <button
                key={item.slug}
                type="button"
                className={`aq-nav-btn ${page === item.slug ? 'active' : ''}`}
                onClick={() => navigate(item.slug)}
              >
                <Icon name={item.icon} size={16} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          className="aq-btn aq-btn-explore full"
          style={{ marginTop: 12 }}
          onClick={startTutorial}
        >
          <Icon name="compass" size={16} />
          <span>Explore AquaSight</span>
        </button>

        <div className="aq-side-card">
          <div className="aq-side-row">
            <span className="k">Database</span>
            <span className="v">
              <span className="aq-dot" style={{ background: '#22C55E' }} />
              Online · {tutorialSample ? tutorialSample.overview.totalReports : totalReports}
            </span>
          </div>
          <div className="aq-side-row">
            <span className="k">AI verification</span>
            <span className="v">
              <span
                className="aq-dot"
                style={{ background: appConfig.modelStatus.ready ? '#22D3EE' : '#F59E0B' }}
              />
              {AI_SHORT[appConfig.modelStatus.backend] || 'No model'}
            </span>
          </div>
          <div className="aq-side-row">
            <span className="k">Telegram</span>
            <span className="v">
              <span
                className="aq-dot"
                style={{ background: appConfig.telegramConfigured ? '#22C55E' : '#94A3B8' }}
              />
              {appConfig.telegramConfigured ? 'Connected' : 'Off'}
            </span>
          </div>
        </div>

        <div className="aq-user">
          <div className="av">
            <Icon name={adminUser ? 'shield-check' : 'eye'} size={16} />
          </div>
          <div>
            <div className="a">{adminUser || 'Public view'}</div>
            <div className="b">
              {adminUser ? 'Administrator' : 'Sign in from Admin Panel'}
            </div>
          </div>
        </div>

        <a
          className="aq-telegram-link"
          href="https://t.me/AquaSightFloodAlertBot"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Receive city flood updates on Telegram (opens in a new tab)"
        >
          <span className="aq-telegram-mark">
            <Icon name="telegram" size={18} />
          </span>
          <span className="aq-telegram-copy">
            <b>City flood updates</b>
            <small>Receive alerts on Telegram</small>
          </span>
          <span className="aq-telegram-open">
            <Icon name="external-link" size={14} />
          </span>
        </a>
      </aside>

      <div className="aq-main-wrap">
        <header className="aq-topbar">
          <div className="aq-top-l">
            <button
              type="button"
              className="aq-drawer-toggle"
              aria-label="Open navigation menu"
              onClick={() => setSidebarOpen((o) => !o)}
            >
              <Icon name="menu" size={18} />
            </button>
            <span className="aq-current-page">{PAGE_TITLES[page]}</span>
            <div className="aq-chip-area">
              <Icon name="radar" size={16} color="#22D3EE" />
              <span>{appConfig.pilotName} Pilot Zone</span>
            </div>
          </div>
          <div className="aq-top-r">
            <span className="aq-clock hide-sm">
              <Icon name="clock" size={14} /> Updated {clock}
            </span>
            <button
              type="button"
              className="aq-bell"
              title="Settings & Tutorial"
              aria-label="Open settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Icon name="settings" size={16} />
            </button>
            <button
              type="button"
              className="aq-bell"
              title={`${effectiveAlertCount} active alert(s)`}
              aria-label={`${effectiveAlertCount} active alerts`}
              onClick={() => navigate('alerts')}
            >
              <Icon name="bell" size={16} />
              {effectiveAlertCount > 0 ? <span className="n">{effectiveAlertCount}</span> : null}
            </button>
          </div>
        </header>

        <main className="aq-content">
          {page === 'overview' ? (
            <OverviewPage
              appConfig={appConfig}
              onNavigate={navigate}
              onStartTutorial={startTutorial}
              tutorialSample={tutorialSample?.overview || null}
            />
          ) : null}
          {page === 'report' ? (
            <ReportPage
              appConfig={appConfig}
              onSubmitted={refreshChrome}
              onNavigate={navigate}
            />
          ) : null}
          {page === 'map' ? (
            <MapPage
              appConfig={appConfig}
              focus={mapFocus}
              onClearFocus={() => setMapFocus(null)}
              defaultRadar={prefs.radarSweep}
              tutorialSample={tutorialSample?.map || null}
            />
          ) : null}
          {page === 'alerts' ? (
            <AlertsPage
              appConfig={appConfig}
              onLocate={handleLocateHotspot}
              tutorialSample={
                tutorialSample
                  ? { hotspots: tutorialSample.hotspots, alerts: tutorialSample.alerts }
                  : null
              }
            />
          ) : null}
          {page === 'admin' ? (
            <AdminPage
              appConfig={appConfig}
              adminUser={adminUser}
              onAuthChange={setAdminUser}
              onDataChange={refreshChrome}
            />
          ) : null}
        </main>
      </div>

      <SettingsModal
        open={settingsOpen}
        prefs={prefs}
        onChangePrefs={updatePrefs}
        onRestartTutorial={startTutorial}
        onClose={() => setSettingsOpen(false)}
      />

      <TutorialOverlay
        active={tutorialOpen}
        currentPage={page}
        useSampleData={tutorialSampleEnabled}
        onToggleSampleData={setTutorialSampleEnabled}
        onNavigate={navigate}
        onClose={() => {
          setTutorialOpen(false);
          setTutorialSampleEnabled(false);
        }}
      />
    </div>
  );
}
export default App;
