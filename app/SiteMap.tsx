"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapStatus } from './map-contract';
import { capacityText, checkTime, coordinates, equipmentModel, filterSites, statusCounts, statusFor, statusLabels, type MappableSite } from './map-model';
import { regionChoices, siteRegion } from './map-regions';
import { useMapEquipment, useMapMonitor } from './map-client';
import { createMapEngine, type MapEngine, type MapState } from './map-engine';
import MapArrayModel from './map-array-model';
export type { MappableSite } from './map-model';

const statuses: MapStatus[] = ['online','offline','unknown','not_monitored'];
export default function SiteMap({ sites }: { sites: MappableSite[] }) {
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState('all');
  const [status, setStatus] = useState<MapStatus | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [modelRefresh, setModelRefresh] = useState(0);
  const [siteOpen, setSiteOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [mapState, setMapState] = useState<MapState>('loading');
  const [mapRetry, setMapRetry] = useState(0);
  const [engineEpoch, setEngineEpoch] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  const engine = useRef<MapEngine | null>(null);
  const siteTab = useRef<HTMLButtonElement>(null), modelTab = useRef<HTMLButtonElement>(null);
  const siteHeading = useRef<HTMLHeadingElement>(null), modelHeading = useRef<HTMLHeadingElement>(null);
  const siteKey = JSON.stringify(sites.map(site => [site.id,site.country ?? '']).sort((a,b) => a[0].localeCompare(b[0])));
  const monitor = useMapMonitor(siteKey,refresh);
  const regions = useMemo(() => regionChoices(sites), [sites]);
  const activeRegion = regions.some(choice => choice.key === region) ? region : 'all';
  const visible = useMemo(() => filterSites(sites,monitor.records,query,activeRegion,status), [sites,monitor.records,query,activeRegion,status]);
  const selected = visible.find(site => site.id === selectedId) ?? null;
  const saved = useMapEquipment(selected?.id ?? null,refresh + modelRefresh);
  const model = useMemo(() => saved && !saved.loading && !saved.error ? equipmentModel(saved.equipment,saved.siteId) : null, [saved]);
  const counts = useMemo(() => statusCounts(sites,monitor.records), [sites,monitor.records]);
  const mappedCount = visible.filter(site => coordinates(site)).length;
  const geographyKey = JSON.stringify(filterSites(sites,{},query,activeRegion,'all').map(site => [site.id,site.latitude,site.longitude]));
  const selectRef = useRef<(id: string) => void>(() => {});
  selectRef.current = (id: string) => {
    const site = visible.find(site => site.id === id); if (!site) return;
    setSelectedId(id); engine.current?.locate(site);
  };
  useEffect(() => { const desktop = !window.matchMedia('(max-width: 760px)').matches; setSiteOpen(desktop); setModelOpen(desktop); }, []);
  useEffect(() => { if (region !== activeRegion) setRegion(activeRegion); }, [region,activeRegion]);
  useEffect(() => { if (selectedId !== (selected?.id ?? null)) setSelectedId(selected?.id ?? null); }, [selectedId,selected?.id]);
  // Only mount/unmount or explicit WebGL retry can create a map. Panels, filters,
  // status refreshes and selection update the existing engine instead.
  useEffect(() => {
    if (!container.current) return;
    let disposed = false;
    let owned: MapEngine | null = null;
    setMapState('loading');
    void createMapEngine(container.current, id => selectRef.current(id), state => { if (!disposed) setMapState(state); }).then(created => {
      if (disposed) { created.destroy(); return; }
      owned = created; engine.current = created; setEngineEpoch(value => value + 1);
    }).catch(() => { if (!disposed) setMapState('webgl-error'); });
    return () => { disposed = true; owned?.destroy(); if (engine.current === owned) engine.current = null; };
  }, [mapRetry]);
  useEffect(() => { engine.current?.update(visible,monitor.records,selected?.id ?? null); }, [visible,monitor.records,selected?.id,engineEpoch]);
  useEffect(() => { engine.current?.fit(visible); /* fit on navigation/geography changes, not monitor-driven membership changes */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geographyKey,activeRegion,query,status,engineEpoch]);
  const collapse = (panel: 'site' | 'model') => {
    if (panel === 'site') { setSiteOpen(false); siteTab.current?.focus(); }
    else { setModelOpen(false); modelTab.current?.focus(); }
  };
  const reset = () => { setQuery(''); setRegion('all'); setStatus('all'); };
  const selectedStatus = selected ? statusFor(selected,monitor.records) : 'unknown';
  const point = selected ? coordinates(selected) : null;
  const genuineCheck = selected ? monitor.records[selected.id]?.lastCheckAt : null;
  const unavailableCapacity = saved?.loading || (selected && !saved) ? 'Loading…' : 'Unavailable';
  return <section className="sol-map-view" aria-labelledby="sol-map-title">
    <header className="sol-map-header">
      <div><h1 id="sol-map-title">ROC</h1><p>Saved generation status and electrical models across your sites.</p></div>
      <button type="button" className="sol-map-refresh" disabled={monitor.loading} onClick={() => setRefresh(value => value + 1)}>{monitor.loading ? 'Refreshing…' : 'Refresh'}</button>
    </header>
    <div className="sol-map-stage">
      <div ref={container} className="sol-map-canvas" aria-label="Interactive globe and satellite map of solar sites" />
      <aside className="sol-map-portfolio sol-map-card" aria-label="Global portfolio summary">
        <h2>Configured portfolio</h2>
        <div className="sol-map-total"><strong>{sites.length}</strong><span>sites across all regions</span></div>
        <div className="sol-map-healthbar" aria-hidden="true">{statuses.map(key => <span key={key} className={`sol-map-status-${key}`} style={{ flex: counts[key] }} />)}</div>
        <dl className="sol-map-counts">{statuses.map(key => <div key={key} className={`sol-map-status-${key}`}><dd>{counts[key]}</dd><dt>{statusLabels[key]}</dt></div>)}</dl>
        <p className="sol-map-status-note">Online means some generation, not equipment health.</p>
      </aside>
      <aside className="sol-map-filters sol-map-card" aria-label="Find a site">
        <div className="sol-map-filter-fields">
          <label htmlFor="sol-map-region">Region</label>
          <select id="sol-map-region" aria-label="Region" value={activeRegion} onChange={event => setRegion(event.target.value)}>
            {regions.map(choice => <option key={choice.key} value={choice.key}>{choice.country ? '↳ ' : ''}{choice.label} ({choice.count})</option>)}
          </select>
          <label htmlFor="sol-map-search">Search sites</label>
          <input id="sol-map-search" type="search" aria-label="Search sites" placeholder="Name, city or region" value={query} onChange={event => setQuery(event.target.value)} />
          <div className="sol-map-status-filters" role="group" aria-label="Filter by generation status">
            {(['all',...statuses] as const).map(key => <button type="button" key={key} className={key === 'all' ? '' : `sol-map-status-${key}`} aria-pressed={status === key} onClick={() => setStatus(key)}>{key === 'all' ? 'All' : statusLabels[key]}</button>)}
          </div>
          <p className="sol-map-results" aria-live="polite">{visible.length} of {sites.length} sites · {mappedCount} mapped</p>
        </div>
        <ul className="sol-map-site-list" aria-label="Matching sites">
          {visible.map(site => { const s = statusFor(site,monitor.records), r = siteRegion(site); return <li key={site.id}>
            <button type="button" data-site-id={site.id} aria-pressed={selected?.id === site.id} onClick={() => selectRef.current(site.id)}>
              <span className={`sol-map-site-dot sol-map-status-${s}`} aria-hidden="true" />
              <span><strong>{site.name}</strong><small>{[site.city,r.label,r.countryLabel].filter(Boolean).join(', ')}</small><small className={`sol-map-status-${s}`}>{statusLabels[s]}{!coordinates(site) ? ' · Coordinates unavailable' : ''}</small></span>
            </button>
          </li>; })}
        </ul>
        {!visible.length && <div className="sol-map-blank"><strong>{sites.length ? 'No matching sites' : 'No configured sites'}</strong><p>{sites.length ? 'Change the region, search or status filter.' : 'Add a site in Site Settings to begin.'}</p>{sites.length > 0 && <button type="button" onClick={reset}>Clear filters</button>}</div>}
        {visible.length > 0 && mappedCount < visible.length && <p className="sol-map-coordinate-note">{visible.length - mappedCount} site(s) have missing or invalid coordinates and remain in this list.</p>}
      </aside>
      <div className="sol-map-camera-controls" role="group" aria-label="Map camera controls">
        <button type="button" onClick={() => engine.current?.orbit()}>Orbital view</button>
        <button type="button" disabled={!mappedCount} onClick={() => engine.current?.fit(visible)}>Fit results</button>
      </div>
      {mapState !== 'ready' && <div className={`sol-map-map-message ${mapState === 'loading' ? 'is-loading' : ''}`} role="status">
        <span>{mapState === 'loading' ? 'Loading satellite imagery…' : mapState === 'webgl-error' ? 'Interactive map unavailable. Check WebGL support or retry. The site list still works.' : 'Satellite imagery could not finish loading. The site list still works.'}</span>
        {mapState !== 'loading' && <button type="button" onClick={() => mapState === 'webgl-error' ? setMapRetry(value => value + 1) : engine.current?.retry()}>Retry map</button>}
      </div>}
      <div className="sol-map-dock">
        <section id="sol-map-site-panel" className="sol-map-card sol-map-site-panel" hidden={!siteOpen} inert={!siteOpen} aria-labelledby="sol-map-site-heading" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); collapse('site'); } }}>
          <header className="sol-map-panel-heading"><h2 ref={siteHeading} tabIndex={-1} id="sol-map-site-heading">Selected site</h2><button type="button" aria-label="Collapse selected site" onClick={() => collapse('site')}>›</button></header>
          {selected ? <div className="sol-map-selected-content">
            <h3>{selected.name}</h3><p className={`sol-map-selected-status sol-map-status-${selectedStatus}`}>{statusLabels[selectedStatus]}</p>
            <dl className="sol-map-selected-facts">
              <div><dt>Last actual check</dt><dd>{genuineCheck && Number.isFinite(Date.parse(genuineCheck)) ? <time dateTime={genuineCheck}>{checkTime(genuineCheck)}</time> : 'Not checked'}</dd></div>
              <div><dt>Latitude / longitude</dt><dd>{point ? `${point[1].toFixed(5)}°, ${point[0].toFixed(5)}°` : 'Coordinates unavailable'}</dd></div>
            </dl>
            <dl className="sol-map-capacities">
              <div><dt>Installed AC</dt><dd title="Sum of installed inverter AC ratings, before analytical limits">{model ? capacityText(model.acKw,'kWac') : unavailableCapacity}</dd></div>
              <div><dt>Module DC</dt><dd title="Module rated watts times saved quantity">{model ? capacityText(model.dcKw,'kWp') : unavailableCapacity}</dd></div>
              <div><dt>DC/AC ratio</dt><dd title="Module DC kW divided by installed inverter AC kW">{model?.ratio != null ? model.ratio.toFixed(2) : unavailableCapacity}</dd></div>
            </dl>
          </div> : <p className="sol-map-blank">No site selected.</p>}
        </section>
        <section id="sol-map-model-panel" className="sol-map-card sol-map-model-panel" hidden={!modelOpen} inert={!modelOpen} aria-labelledby="sol-map-model-heading" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); collapse('model'); } }}>
          <header className="sol-map-panel-heading"><h2 ref={modelHeading} tabIndex={-1} id="sol-map-model-heading">Array model</h2><span>Read only</span><button type="button" aria-label="Collapse array model" onClick={() => collapse('model')}>›</button></header>
          <MapArrayModel key={selected?.id ?? 'none'} saved={saved} siteName={selected?.name ?? null} onRetry={() => setModelRefresh(value => value + 1)} />
        </section>
      </div>
      <nav className="sol-map-panel-rail" aria-label="Map detail panels">
        <button ref={siteTab} type="button" aria-controls="sol-map-site-panel" aria-expanded={siteOpen} onClick={() => { if (siteOpen) collapse('site'); else { setSiteOpen(true); requestAnimationFrame(() => siteHeading.current?.focus()); } }}>Site</button>
        <button ref={modelTab} type="button" aria-controls="sol-map-model-panel" aria-expanded={modelOpen} onClick={() => { if (modelOpen) collapse('model'); else { setModelOpen(true); requestAnimationFrame(() => modelHeading.current?.focus()); } }}>Array model</button>
      </nav>
    </div>
    <footer className="sol-map-source-note" aria-live="polite">
      {monitor.error ? <span className="sol-map-source-error">{monitor.error}</span> : <span>Saved monitor evidence{monitor.sourceUpdatedAt ? ` · Source updated ${checkTime(monitor.sourceUpdatedAt)}` : ' · No source timestamp available'}.</span>}
      <span>Saved statuses refresh automatically every 15 minutes while this page is visible. No live acquisition.</span>
    </footer>
  </section>;
}
