import type { Map as LibreMap, Marker, RasterTileSource, StyleSpecification } from 'maplibre-gl';
import { coordinates, statusColors, statusFor, statusLabels, type MappableSite, type MonitorIndex } from './map-model';

export const imageryTiles = ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'];
// Esri's transparent reference service is designed for World Imagery. See docs/map-monitor.md.
export const boundaryTiles = ['https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'];
export const mapStyle: StyleSpecification = {
  version: 8,
  projection: { type: 'globe' },
  sources: { imagery: { type: 'raster', tiles: imageryTiles, tileSize: 256, maxzoom: 19,
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community' },
    boundaries: { type: 'raster', tiles: boundaryTiles, tileSize: 256, maxzoom: 23,
      attribution: 'Boundaries &amp; places: Esri, HERE, Garmin, &copy; OpenStreetMap contributors, and the GIS user community' } },
  layers: [{ id: 'satellite', type: 'raster', source: 'imagery', paint: { 'raster-saturation': -0.22, 'raster-brightness-max': 0.85 } },
    { id: 'state-boundaries-and-places', type: 'raster', source: 'boundaries', paint: { 'raster-fade-duration': 0 } }],
  sky: { 'sky-color': '#07131a', 'horizon-color': '#8daebc', 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.85, 5, 0.7, 7, 0] },
};
export type MapEngine = {
  update: (sites: MappableSite[], records: MonitorIndex, selected: string | null) => void;
  fit: (sites: MappableSite[]) => void;
  locate: (site: MappableSite) => void;
  orbit: () => void;
  retry: () => void;
  destroy: () => void;
};
export type MapState = 'loading' | 'ready' | 'tiles-error' | 'webgl-error';
export async function createMapEngine(container: HTMLDivElement, onSelect: (id: string) => void, onState: (state: MapState) => void): Promise<MapEngine> {
  const libre = await import('maplibre-gl');
  let map: LibreMap;
  type Pin = { marker: Marker; button: HTMLButtonElement; label: HTMLSpanElement; selected: boolean; hovered: boolean; focused: boolean; cleanup: () => void };
  const pins = new Map<string, Pin>();
  const duration = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900;
  try {
    map = new libre.Map({ container, style: mapStyle, center: [-90, 25], zoom: 1.2, minZoom: 0, maxZoom: 20, attributionControl: { compact: true }, canvasContextAttributes: { antialias: true } });
  } catch (error) { onState('webgl-error'); throw error; }
  map.addControl(new libre.NavigationControl({ showCompass: true }), 'bottom-left');
  let failed = false, destroyed = false;
  // Measure the actual label boxes, not projected approximations: this follows
  // globe wrapping, camera motion and the different phone/desktop marker sizes.
  // Visibility preserves those boxes for the next collision pass.
  const layoutLabels = () => {
    if (destroyed || !pins.size) return;
    const viewport = container.getBoundingClientRect();
    const priority = (pin: Pin) => pin.focused ? 3 : pin.hovered ? 2 : pin.selected ? 1 : 0;
    const candidates = [...pins.values()].sort((a,b) => priority(b) - priority(a))
      .map(pin => ({ pin, rect: pin.label.getBoundingClientRect() }));
    const occupied: DOMRect[] = [];
    for (const { pin, rect } of candidates) {
      const inView = rect.width > 0 && rect.height > 0 && rect.right > viewport.left && rect.left < viewport.right && rect.bottom > viewport.top && rect.top < viewport.bottom;
      const collides = occupied.some(other => rect.left < other.right + 6 && rect.right + 6 > other.left && rect.top < other.bottom + 4 && rect.bottom + 4 > other.top);
      const visible = inView && !collides;
      pin.label.style.visibility = visible ? 'visible' : 'hidden';
      if (visible) occupied.push(rect);
    }
  };
  map.on('render', layoutLabels);
  const removePin = (pin: Pin) => { pin.cleanup(); pin.marker.remove(); };
  let deadline = setTimeout(() => { if (!destroyed) { failed = true; onState('tiles-error'); } }, 20_000);
  map.on('load', () => { if (!destroyed && !failed) onState('ready'); });
  map.on('idle', () => { clearTimeout(deadline); if (!destroyed && !failed) onState('ready'); });
  map.on('error', () => { if (!destroyed) { failed = true; onState('tiles-error'); } });
  map.on('webglcontextlost', () => { if (!destroyed) onState('webgl-error'); });
  map.on('webglcontextrestored', () => { if (!destroyed) onState(failed ? 'tiles-error' : 'ready'); });
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (!destroyed) map.resize(); });
  observer?.observe(container);
  const fit = (sites: MappableSite[]) => {
    const points = sites.flatMap(site => { const p = coordinates(site); return p ? [p] : []; });
    if (!points.length) return;
    // Unwrap near the first point so dateline-adjacent sites do not span the planet.
    const origin = points[0][0];
    const bounds = new libre.LngLatBounds();
    for (const [lng,lat] of points) bounds.extend([origin + ((lng-origin+540)%360)-180, lat]);
    map.fitBounds(bounds, { padding: Math.min(100, container.clientWidth / 5), maxZoom: points.length === 1 ? 12 : 8, duration: duration() });
  };
  return {
    update(sites, records, selected) {
      if (destroyed) return;
      const visible = new Set(sites.filter(site => coordinates(site)).map(site => site.id));
      for (const [id,pin] of pins) if (!visible.has(id)) { removePin(pin); pins.delete(id); }
      for (const site of sites) {
        const point = coordinates(site); if (!point) continue;
        let pin = pins.get(site.id);
        if (!pin) {
          const button = document.createElement('button'); button.type = 'button'; button.className = 'sol-map-pin';
          const label = document.createElement('span'); label.className = 'sol-map-pin-label'; label.setAttribute('aria-hidden','true');
          button.appendChild(label);
          const marker = new libre.Marker({ element: button, anchor: 'center', pitchAlignment: 'viewport', rotationAlignment: 'viewport' }).setLngLat(point).addTo(map);
          const created: Pin = { marker, button, label, selected: false, hovered: false, focused: false, cleanup: () => {} };
          const handlers: [string, EventListener][] = [
            ['click', event => { event.stopPropagation(); onSelect(site.id); }],
            ['mouseenter', () => { created.hovered = true; layoutLabels(); }],
            ['mouseleave', () => { created.hovered = false; layoutLabels(); }],
            ['focus', () => { created.focused = true; layoutLabels(); }],
            ['blur', () => { created.focused = false; layoutLabels(); }],
          ];
          for (const [event,handler] of handlers) button.addEventListener(event,handler);
          created.cleanup = () => { for (const [event,handler] of handlers) button.removeEventListener(event,handler); };
          pin = created; pins.set(site.id,pin);
        }
        pin.marker.setLngLat(point);
        pin.label.textContent = site.name;
        pin.selected = site.id === selected;
        const status = statusFor(site,records);
        pin.button.style.setProperty('--pin-color',statusColors[status]);
        pin.button.setAttribute('aria-label', `${site.name}: ${statusLabels[status]}. Select site`);
        pin.button.setAttribute('aria-pressed', String(site.id === selected));
        pin.button.title = `${site.name} · ${statusLabels[status]}`;
      }
      layoutLabels();
    },
    fit,
    locate(site) { const point = coordinates(site); if (point) map.flyTo({ center: point, zoom: 15, duration: duration(), essential: false }); },
    orbit() { map.easeTo({ zoom: 1.2, pitch: 0, bearing: 0, duration: duration() }); },
    retry() {
      failed = false; onState('loading'); clearTimeout(deadline);
      deadline = setTimeout(() => { if (!destroyed) { failed = true; onState('tiles-error'); } }, 20_000);
      const imagery = map.getSource('imagery') as RasterTileSource | undefined;
      const boundaries = map.getSource('boundaries') as RasterTileSource | undefined;
      if (imagery && boundaries) { imagery.setTiles([...imageryTiles]); boundaries.setTiles([...boundaryTiles]); }
      else map.setStyle(mapStyle);
      map.triggerRepaint();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true; clearTimeout(deadline); observer?.disconnect(); map.off('render',layoutLabels);
      for (const pin of pins.values()) removePin(pin);
      pins.clear(); map.remove();
    },
  };
}
