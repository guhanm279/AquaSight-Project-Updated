import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { FloodReport, Hotspot } from '../types.ts';
import {
  LEVEL_COLOR,
  fmtClock,
  fmtCoords,
  parseTs,
  rainText,
  rptId,
  scoreText,
  timeAgo,
} from '../utils/format.ts';

export type BasemapName = 'Dark Ocean GIS' | 'Street map' | 'Light map';

export const BASEMAPS: Record<
  BasemapName,
  { url: string; attr: string; subdomains: string }
> = {
  'Dark Ocean GIS': {
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
    attr: '&copy; OpenStreetMap contributors &copy; CARTO',
    subdomains: 'abcd',
  },
  'Street map': {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attr: '&copy; OpenStreetMap contributors',
    subdomains: 'abc',
  },
  'Light map': {
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
    attr: '&copy; OpenStreetMap contributors &copy; CARTO',
    subdomains: 'abcd',
  },
};

const CONTAINER: Record<string, string> = {
  High: '#3B1219',
  Moderate: '#33220B',
  Low: '#0B2E1B',
  Review: '#162A3A',
};

const ON_CONTAINER: Record<string, string> = {
  High: '#FFDAD7',
  Moderate: '#FFDDB8',
  Low: '#C5FFC9',
  Review: '#CBD5E1',
};

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function tileUrl(name: BasemapName, cartoApiKey: string): string {
  const cfg = BASEMAPS[name] || BASEMAPS['Dark Ocean GIS'];
  if (cfg.url.includes('cartocdn.com') && cartoApiKey) {
    return `${cfg.url}?key=${encodeURIComponent(cartoApiKey)}`;
  }
  return cfg.url;
}

function clusterIcon(count: number, label: string, level: string) {
  const c = LEVEL_COLOR[level] || '#94A3B8';
  const pulseKind =
    level === 'High' ? 'high' : level === 'Moderate' ? 'mod' : level === 'Low' ? 'low' : '';
  const pulseRing = pulseKind ? `<span class="aq-marker-pulse ${pulseKind}"></span>` : '';
  return L.divIcon({
    iconSize: [1, 1],
    iconAnchor: [0, 0],
    className: 'aq-div',
    html:
      `<div class="aq-marker-wrap" style="position:absolute;left:0;top:0;transform:translate(-50%,-17px)">` +
      pulseRing +
      `<span style="position:relative;z-index:2;width:34px;height:34px;border-radius:50%;background:${CONTAINER[level]};color:${ON_CONTAINER[level]};border:2px solid ${c};display:flex;align-items:center;justify-content:center;font:700 13px var(--f-mono);box-shadow:0 0 14px ${c}55">${count}</span>` +
      `<span style="position:relative;z-index:2;background:rgba(7,24,39,0.92);border:1px solid ${c}99;color:#F1F7FA;padding:1px 8px;border-radius:6px;white-space:nowrap;font:600 11px var(--f-body);max-width:150px;overflow:hidden;text-overflow:ellipsis">${esc(label)}</span></div>`,
  });
}

function dotIcon(level: string) {
  const c = LEVEL_COLOR[level] || '#94A3B8';
  return L.divIcon({
    iconSize: [1, 1],
    iconAnchor: [0, 0],
    className: 'aq-div',
    html: `<span style="position:absolute;left:0;top:0;transform:translate(-50%,-50%);width:12px;height:12px;border-radius:50%;background:${c};border:2px solid #F1F7FA;display:block"></span>`,
  });
}

function popupHtml(r: FloodReport, hs: Hotspot | null, level: string): string {
  const c = LEVEL_COLOR[level] || '#94A3B8';
  const label =
    level === 'High'
      ? 'HIGH RISK'
      : level === 'Moderate'
        ? 'MODERATE'
        : level === 'Low'
          ? 'LOW'
          : 'NEEDS REVIEW';
  const img = r.photo_path
    ? `<img src="${esc(r.photo_path)}" style="width:100%;height:150px;object-fit:cover;display:block" />`
    : `<div style="height:60px;background:#102F43"></div>`;
  const score = hs
    ? `<span style="font:500 12px 'Fragment Mono',ui-monospace,Menlo,Consolas,monospace;background:${CONTAINER[level]};color:${ON_CONTAINER[level]};padding:3px 7px;border-radius:6px">${esc(scoreText(hs.hazard_score))}</span>`
    : '';
  const conf =
    r.ai_confidence !== null && r.ai_confidence !== undefined && r.ai_backend !== 'none'
      ? `${Math.round(r.ai_confidence * 100)}% (${esc(r.ai_prediction)})`
      : '—';
  const cell = (k: string, v: string) =>
    `<div><div style="color:#94A3B8;font-size:11px">${k}</div><div style="font:500 12px 'Fragment Mono',ui-monospace,Menlo,Consolas,monospace">${v}</div></div>`;
  const where = r.landmark || fmtCoords(r.latitude, r.longitude);
  const grid =
    cell('Timestamp', esc(`${fmtClock(r.timestamp)} · ${timeAgo(r.timestamp)}`)) +
    cell('AI confidence', conf) +
    cell('Rainfall', esc(rainText(r.rainfall_mm))) +
    cell(
      'Hotspot count',
      hs ? `${hs.report_count} report${hs.report_count !== 1 ? 's' : ''}` : '—',
    );
  const noRainNotice =
    hs?.current_weather_source === 'open-meteo' &&
    hs.current_rainfall_mm !== null &&
    hs.current_rainfall_mm !== undefined &&
    hs.current_rainfall_mm < 0.1
      ? `<div style="margin-top:10px;padding:8px;background:#12384b;border-radius:6px;color:#c9f4fa;font-size:11px">Latest weather update shows no rain (${esc(timeAgo(hs.current_weather_updated_at))}). Blocked drains or pipeline leaks can still cause flooding; keep watch and follow local guidance.</div>`
      : '';

  return (
    `<div style="width:290px;font-family:Inter,system-ui,sans-serif">` +
    `<div style="position:relative">${img}` +
    `<span style="position:absolute;left:8px;bottom:8px;background:${CONTAINER[level]};color:${ON_CONTAINER[level]};border:1px solid ${c}66;padding:2px 9px;border-radius:999px;font:600 11px Inter,system-ui,sans-serif;letter-spacing:.4px">${label}</span></div>` +
    `<div style="padding:12px"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">` +
    `<div><div style="font:500 11px 'Fragment Mono',ui-monospace,Menlo,Consolas,monospace;color:#22D3EE">${esc(rptId(r))}</div>` +
    `<div style="font:600 15px Manrope,Inter,system-ui,sans-serif;margin-top:2px">${esc(where)}</div></div>${score}</div>` +
    `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px 12px;margin-top:10px;padding-top:10px;border-top:1px solid #143044">${grid}</div>${noRainNotice}</div></div>`
  );
}

export function FloodLeafletMap({
  reports,
  hotspots,
  defaultLat,
  defaultLon,
  basemap,
  cartoApiKey,
  showReview,
  showCircles,
  showHeat,
  showRadar = true,
  focus,
}: {
  reports: FloodReport[];
  hotspots: Hotspot[];
  defaultLat: number;
  defaultLon: number;
  basemap: BasemapName;
  cartoApiKey: string;
  showReview: boolean;
  showCircles: boolean;
  showHeat: boolean;
  showRadar?: boolean;
  focus: { lat: number; lon: number } | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const overlayRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [defaultLat, defaultLon],
      zoom: 15,
      zoomControl: true,
    });
    L.control.scale({ imperial: false }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    overlayRef.current = layer;

    return () => {
      map.remove();
      mapRef.current = null;
      tileRef.current = null;
      overlayRef.current = null;
    };
  }, [defaultLat, defaultLon]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) {
      map.removeLayer(tileRef.current);
    }
    const cfg = BASEMAPS[basemap] || BASEMAPS['Dark Ocean GIS'];
    tileRef.current = L.tileLayer(tileUrl(basemap, cartoApiKey), {
      attribution: cfg.attr,
      subdomains: cfg.subdomains,
      maxZoom: 20,
    }).addTo(map);
  }, [basemap, cartoApiKey]);

  useEffect(() => {
    const map = mapRef.current;
    const overlay = overlayRef.current;
    if (!map || !overlay) return;

    overlay.clearLayers();

    const verified = reports.filter((r) => r.report_status === 'Verified');
    const review = showReview ? reports.filter((r) => r.report_status === 'Needs Review') : [];
    const verifiedIds = new Set(verified.map((r) => r.report_id));
    const visible = hotspots.filter((h) => h.report_ids.some((id) => verifiedIds.has(id)));
    const pts: Array<[number, number]> = [];

    if (showHeat && verified.length > 0) {
      const heatColors: Record<string, string> = {
        High: '#EF4444',
        Medium: '#F59E0B',
        Low: '#22C55E',
      };
      for (const r of verified) {
        const col = heatColors[r.severity] || '#22D3EE';
        L.circle([r.latitude, r.longitude], {
          radius: 95,
          color: col,
          weight: 0,
          fillColor: col,
          fillOpacity: 0.28,
          className: 'aq-heat-circle',
        }).addTo(overlay);
      }
    }

    if (showCircles) {
      for (const h of visible) {
        const c = LEVEL_COLOR[h.level] || '#22C55E';
        L.circle([h.latitude, h.longitude], {
          radius: h.radius_m,
          color: c,
          weight: 2,
          fillColor: c,
          fillOpacity: 0.14,
        })
          .bindTooltip(`${h.label} · ${h.level} risk · ${scoreText(h.hazard_score)}`)
          .addTo(overlay);
      }
    }

    for (const h of visible) {
      const members = h.reports.filter((r) => verifiedIds.has(r.report_id));
      if (members.length === 0) continue;
      const latest = members.reduce((a, b) =>
        (parseTs(a.timestamp)?.getTime() ?? 0) >= (parseTs(b.timestamp)?.getTime() ?? 0) ? a : b,
      );
      const name = h.landmark || h.label;
      L.marker([h.latitude, h.longitude], {
        icon: clusterIcon(h.report_count, name, h.level),
      })
        .bindPopup(popupHtml(latest, h, h.level), { maxWidth: 300 })
        .bindTooltip(`${name} · ${scoreText(h.hazard_score)}`)
        .addTo(overlay);
      pts.push([h.latitude, h.longitude]);

      if (members.length > 1) {
        for (const m of members) {
          L.marker([m.latitude, m.longitude], { icon: dotIcon(h.level) })
            .bindPopup(popupHtml(m, h, h.level), { maxWidth: 300 })
            .bindTooltip(`${rptId(m)} · ${m.severity}`)
            .addTo(overlay);
        }
      }
    }

    for (const r of review) {
      L.marker([r.latitude, r.longitude], {
        icon: clusterIcon(1, 'Needs review', 'Review'),
      })
        .bindPopup(popupHtml(r, null, 'Review'), { maxWidth: 300 })
        .bindTooltip(`${rptId(r)} · awaiting review`)
        .addTo(overlay);
      pts.push([r.latitude, r.longitude]);
    }

    if (focus) {
      map.setView([focus.lat, focus.lon], 17);
    } else if (pts.length === 1) {
      map.setView(pts[0], 16);
    } else if (pts.length > 1) {
      map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 17 });
    } else {
      map.setView([defaultLat, defaultLon], 14);
    }
  }, [reports, hotspots, showReview, showCircles, showHeat, focus, defaultLat, defaultLon]);

  return (
    <div className="aq-map-shell">
      <div ref={containerRef} style={{ width: '100%', height: 600 }} />
      {showRadar ? (
        <div className="aq-radar-overlay" aria-hidden="true">
          <div className="aq-radar-rings">
            <div className="aq-radar-sweep" />
          </div>
        </div>
      ) : null}
      <div className="aq-map-legend">
        {[
          ['#EF4444', 'High risk'],
          ['#F59E0B', 'Moderate risk'],
          ['#22C55E', 'Low risk'],
          ['#94A3B8', 'Needs review'],
        ].map(([col, label]) => (
          <span
            key={label}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
          >
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: col,
                display: 'inline-block',
              }}
            />
            {label}
          </span>
        ))}
        <span style={{ color: '#94A3B8' }}>Circle = hotspot area</span>
      </div>
    </div>
  );
}

export function LocationPickerMap({
  lat,
  lon,
  cartoApiKey,
  onPick,
}: {
  lat: number;
  lon: number;
  cartoApiKey: string;
  onPick: (lat: number, lon: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [lat, lon],
      zoom: 16,
      zoomControl: true,
    });
    L.tileLayer(tileUrl('Dark Ocean GIS', cartoApiKey), {
      attribution: BASEMAPS['Dark Ocean GIS'].attr,
      subdomains: BASEMAPS['Dark Ocean GIS'].subdomains,
      maxZoom: 20,
    }).addTo(map);

    const pin = L.divIcon({
      iconSize: [1, 1],
      iconAnchor: [0, 0],
      className: 'aq-div',
      html: `<div style="position:absolute;left:0;top:0;width:32px;height:32px;transform:translate(-50%,-100%) rotate(-45deg);border-radius:50% 50% 50% 0;background:#14B8A6;border:3px solid #F1F7FA;box-shadow:0 2px 8px rgba(0,0,0,.5)"><span style="position:absolute;left:50%;top:50%;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;background:#071827"></span></div>`,
    });

    const marker = L.marker([lat, lon], { icon: pin }).bindTooltip('Flood location').addTo(map);
    map.on('click', (ev: L.LeafletMouseEvent) => {
      onPick(Number(ev.latlng.lat.toFixed(6)), Number(ev.latlng.lng.toFixed(6)));
    });

    mapRef.current = map;
    markerRef.current = marker;

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    marker.setLatLng([lat, lon]);
    map.panTo([lat, lon]);
  }, [lat, lon]);

  return (
    <div className="aq-map-shell">
      <div ref={containerRef} style={{ width: '100%', height: 300 }} />
    </div>
  );
}
