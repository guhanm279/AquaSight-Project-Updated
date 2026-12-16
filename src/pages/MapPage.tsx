import React, { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { AppConfig, GeocodePlace, MapData } from '../types.ts';
import { fmtCoords } from '../utils/format.ts';
import { Icon } from '../components/Icon.tsx';
import { BASEMAPS, type BasemapName, FloodLeafletMap } from '../components/LeafletMaps.tsx';
import { DemoTag, Disclaimer, EmptyState, HotspotCard, PageHeader } from '../components/UiPrimitives.tsx';

const RANGES: Array<{ label: string; hours: number | 'all' }> = [
  { label: 'Last hour', hours: 1 },
  { label: 'Last 6 hours', hours: 6 },
  { label: 'Last 24 hours', hours: 24 },
  { label: 'Last 7 days', hours: 168 },
  { label: 'All time', hours: 'all' },
];

export function MapPage({
  appConfig,
  focus,
  onClearFocus,
  defaultRadar = true,
  tutorialSample,
}: {
  appConfig: AppConfig;
  focus: { lat: number; lon: number; label: string; name: string } | null;
  onClearFocus: () => void;
  defaultRadar?: boolean;
  tutorialSample?: MapData | null;
}) {
  const [hours, setHours] = useState<number | 'all'>(24);
  const [basemap, setBasemap] = useState<BasemapName>('Dark Ocean GIS');
  const [showCircles, setShowCircles] = useState(true);
  const [showHeat, setShowHeat] = useState(false);
  const [showReview, setShowReview] = useState(true);
  const [showRadar, setShowRadar] = useState(defaultRadar);
  const [liveData, setLiveData] = useState<MapData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [localFocus, setLocalFocus] = useState<{
    lat: number;
    lon: number;
    label: string;
    name: string;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodePlace[]>([]);
  const [searching, setSearching] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);

  const load = async (h = hours) => {
    try {
      const res = await api.getMap(h);
      setLiveData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load map data');
    }
  };

  useEffect(() => {
    setShowRadar(defaultRadar);
  }, [defaultRadar]);

  useEffect(() => {
    load(hours);
  }, [hours]);

  const data = tutorialSample || liveData;

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim().length < 2) return;
    setSearching(true);
    try {
      const res = await api.searchGeocode(searchQuery);
      setSearchResults(res.results);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleCenterGps = () => {
    if (!navigator.geolocation) {
      setError('Device GPS is not supported in this browser.');
      return;
    }
    setGeoBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoBusy(false);
        setLocalFocus({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lon: Number(pos.coords.longitude.toFixed(6)),
          label: 'GPS',
          name: 'Your current location',
        });
      },
      () => {
        setGeoBusy(false);
        setError('Could not read device location.');
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const activeFocus = localFocus || focus;

  const reports = data?.reports || [];
  const hotspots = data?.hotspots || [];
  const visible = [...(data?.visibleHotspots || [])]
    .sort((a, b) => b.hazard_score - a.hazard_score)
    .slice(0, 8);
  const nVer = reports.filter((r) => r.report_status === 'Verified').length;
  const nRev = reports.filter((r) => r.report_status === 'Needs Review').length;

  return (
    <div>
      <PageHeader
        title="Live Flood Map"
        subtitle="Verified reports appear instantly. Circles show hotspot areas; colour shows risk."
        right={data && data.demoCount > 0 ? <DemoTag /> : undefined}
      />

      <section className="aq-card-panel">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '600 13px var(--f-body)' }}>
            <Icon name="layers" size={16} color="#22D3EE" />
            GIS layer controls
          </div>

          <form
            onSubmit={handleSearch}
            className="aq-search-wrap"
            style={{ display: 'flex', gap: 8, flexWrap: 'wrap', flex: '1 1 320px', maxWidth: 520 }}
          >
            <div style={{ position: 'relative', flex: 1, minWidth: 180 }}>
              <input
                className="aq-input"
                placeholder="Jump to street, junction or landmark…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchResults.length > 0 ? (
                <div className="aq-search-dropdown">
                  {searchResults.map((p, idx) => (
                    <button
                      key={`${p.lat}-${p.lon}-${idx}`}
                      type="button"
                      className="aq-search-item"
                      onClick={() => {
                        setLocalFocus({
                          lat: p.lat,
                          lon: p.lon,
                          label: 'Area',
                          name: p.name,
                        });
                        setSearchResults([]);
                      }}
                    >
                      <span>{p.name}</span>
                      <small>{p.displayName}</small>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <button type="submit" className="aq-btn aq-btn-sm" disabled={searching}>
              <Icon name="search" size={14} /> {searching ? 'Finding…' : 'Find'}
            </button>
            <button
              type="button"
              className="aq-btn aq-btn-sm"
              disabled={geoBusy}
              onClick={handleCenterGps}
              title="Center map on my location"
            >
              <Icon name="crosshair" size={14} /> {geoBusy ? 'Locating…' : 'My area'}
            </button>
          </form>
        </div>

        <div className="aq-gis-controls">
          <div className="aq-field" style={{ marginBottom: 0 }}>
            <label className="aq-label">Time range</label>
            <select
              className="aq-select"
              value={String(hours)}
              onChange={(e) =>
                setHours(e.target.value === 'all' ? 'all' : Number(e.target.value))
              }
            >
              {RANGES.map((r) => (
                <option key={r.label} value={String(r.hours)}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div className="aq-field" style={{ marginBottom: 0 }}>
            <label className="aq-label">Map base layer</label>
            <select
              className="aq-select"
              value={basemap}
              onChange={(e) => setBasemap(e.target.value as BasemapName)}
            >
              {Object.keys(BASEMAPS).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <label className="aq-toggle">
            <input
              type="checkbox"
              checked={showCircles}
              onChange={(e) => setShowCircles(e.target.checked)}
            />
            Hotspot areas
          </label>
          <label className="aq-toggle">
            <input
              type="checkbox"
              checked={showHeat}
              onChange={(e) => setShowHeat(e.target.checked)}
            />
            Risk heatmap
          </label>
          <label
            className="aq-toggle"
            title="Reports waiting for admin approval, shown as grey markers"
          >
            <input
              type="checkbox"
              checked={showReview}
              onChange={(e) => setShowReview(e.target.checked)}
            />
            Needs review
          </label>
          <label className="aq-toggle">
            <input
              type="checkbox"
              checked={showRadar}
              onChange={(e) => setShowRadar(e.target.checked)}
            />
            Sonar radar
          </label>
          <button type="button" className="aq-btn" onClick={() => load(hours)}>
            Refresh
          </button>
        </div>
      </section>

      {activeFocus ? (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            marginBottom: 10,
          }}
        >
          <span className="aq-caption">
            Focused on {activeFocus.label} — {activeFocus.name} ·{' '}
            {fmtCoords(activeFocus.lat, activeFocus.lon)}
          </span>
          <button
            type="button"
            className="aq-btn aq-btn-sm"
            onClick={() => {
              setLocalFocus(null);
              onClearFocus();
            }}
          >
            Clear focus
          </button>
        </div>
      ) : null}

      {error && !tutorialSample ? <div className="aq-msg error">{error}</div> : null}

      {!nVer ? (
        <div className="aq-msg info">
          {nRev > 0
            ? `No verified reports in this time range yet. ${nRev} report${nRev !== 1 ? 's are' : ' is'} waiting for admin approval${
                showReview
                  ? ' and shown as grey markers.'
                  : ' — turn on “Needs review” to see them.'
              }`
            : 'No reports in this time range yet. The map is centred on the pilot area; try a longer range or submit a report.'}
        </div>
      ) : (
        <p className="aq-caption" style={{ marginBottom: 10 }}>
          {nVer} verified · {nRev} awaiting review
          {showReview && nRev ? ' (grey)' : ''}
        </p>
      )}

      <div className="aq-split-map" data-tutorial-id="live-map-canvas">
        <div>
          <FloodLeafletMap
            reports={reports}
            hotspots={hotspots}
            defaultLat={appConfig.defaultLat}
            defaultLon={appConfig.defaultLon}
            basemap={basemap}
            cartoApiKey={appConfig.cartoApiKey}
            showReview={showReview}
            showCircles={showCircles}
            showHeat={showHeat}
            showRadar={showRadar}
            focus={activeFocus ? { lat: activeFocus.lat, lon: activeFocus.lon } : null}
          />
          <p className="aq-caption">
            Click a marker for the photo and details. Use the GIS layer controls above to switch
            layers.
          </p>
        </div>

        <section className="aq-card">
          <div className="hd">
            <div>
              <h2>Hotspots</h2>
              <p className="d">
                {data?.visibleHotspots.length ?? 0} in range · updated {data?.clock || '—'}
              </p>
            </div>
          </div>
          {visible.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {visible.map((h) => {
                const osmLink = `https://www.openstreetmap.org/?mlat=${h.latitude.toFixed(5)}&mlon=${h.longitude.toFixed(5)}#map=18/${h.latitude.toFixed(5)}/${h.longitude.toFixed(5)}`;
                return (
                  <HotspotCard
                    key={h.hotspot_id}
                    hotspot={h}
                    footer={
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="aq-btn aq-btn-sm"
                          onClick={() =>
                            setLocalFocus({
                              lat: h.latitude,
                              lon: h.longitude,
                              label: h.label,
                              name: h.landmark || h.label,
                            })
                          }
                        >
                          <Icon name="crosshair" size={12} /> Focus on map
                        </button>
                        <a
                          className="aq-link"
                          href={osmLink}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          OpenStreetMap <Icon name="external-link" size={12} />
                        </a>
                      </div>
                    }
                  />
                );
              })}
            </div>
          ) : (
            <EmptyState ico="map-pin" title="No hotspots" text="Nothing in this range yet." />
          )}
        </section>
      </div>

      <Disclaimer />
    </div>
  );
}
