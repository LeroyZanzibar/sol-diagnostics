"use client";
import { useState } from 'react';
import type { EquipmentAsset } from './equipment';
import { capacityText, equipmentModel, finiteNumber, type EquipmentModel } from './map-model';
import type { SavedMapModel } from './map-client';

function InverterGroup({ inverters, model, onDetail }: { inverters: EquipmentAsset[]; model: EquipmentModel; onDetail: (text: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  if (!inverters.length) return <p className="sol-map-muted">No saved inverters in this branch.</p>;
  return <div className="sol-map-inverter-group">
    <div className="sol-map-inverters" aria-label="Parallel inverter branches">
      {inverters.map((inverter,index) => {
        const modules = (model.children.get(inverter.id) ?? []).filter(n => n.type === 'module_group');
        const quantityValid = modules.length > 0 && modules.every(n => Number.isInteger(n.quantity) && n.quantity > 0);
        const quantity = quantityValid ? modules.reduce((sum,n) => sum + n.quantity,0) : null;
        const wattsValid = quantityValid && modules.every(n => (finiteNumber(n.moduleRatedCapacityW) ?? 0) > 0);
        const dcKw = wattsValid ? modules.reduce((sum,n) => sum + Number(n.moduleRatedCapacityW)*n.quantity/1000,0) : null;
        const detail = `${inverter.name}. ${[inverter.manufacturer,inverter.model].filter(Boolean).join(' ')}. Installed AC: ${capacityText(finiteNumber(inverter.acRatedCapacityKw), 'kWac')}. ${quantity ?? 'Unknown'} modules in ${modules.length} saved groups. Module DC: ${capacityText(dcKw, 'kWp')}. ${modules.map(n => `${n.name}: ${n.quantity} × ${n.moduleRatedCapacityW || 'unknown'} W`).join('; ')}`;
        return <div className="sol-map-inverter-node" key={inverter.id} hidden={!expanded && index >= 24} data-equipment-id={inverter.id} data-parent-id={inverter.parentId}>
          <button type="button" className="sol-map-device sol-map-device-inverter" aria-label={detail} onFocus={() => onDetail(detail)} onMouseEnter={() => onDetail(detail)} onClick={() => onDetail(detail)}>
            <strong>{inverter.name || inverter.externalId || 'Inverter'}</strong>
          </button>
          <span className="sol-map-module-link" aria-hidden="true" />
          <span className="sol-map-module-count" title="Configured modules, not physical placement"><span aria-hidden="true">▦ </span>{quantity === null ? 'Unknown modules' : `${quantity.toLocaleString()} modules`}</span>
        </div>;
      })}
    </div>
    {inverters.length > 24 && <button className="sol-map-show-more" type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'Show fewer' : `Show more (${inverters.length - 24})`}</button>}
  </div>;
}
export default function MapArrayModel({ saved, siteName, onRetry }: { saved: SavedMapModel | null; siteName: string | null; onRetry: () => void }) {
  const [detail, setDetail] = useState('Focus or select an inverter for its saved equipment details.');
  if (!siteName) return <p className="sol-map-blank">Select a site to inspect its saved array model.</p>;
  if (!saved || saved.loading) return <p className="sol-map-blank" role="status">Loading saved array model…</p>;
  if (saved.error) return <div className="sol-map-blank" role="status"><p>{saved.error}</p><button type="button" onClick={onRetry}>Retry model</button></div>;
  if (!saved.equipment.length) return <p className="sol-map-blank">No saved array model for {siteName}. Configure equipment in Array Configuration.</p>;
  const model = equipmentModel(saved.equipment, saved.siteId);
  const incomplete = model.acKw === null || model.dcKw === null;
  return <>
    <div className="sol-map-model-body">
      <p className="sol-map-model-name">{siteName} <span>{saved.verified ? 'Verified model' : 'Saved draft · not verified'}</span></p>
      <dl className="sol-map-model-counts">
        {([['revenue_meter','Meters'],['transformer','Transformers'],['inverter','Inverters'],['modules','Modules']] as const).map(([key,label]) => <div key={key}><dd>{key === 'modules' && model.errors.some(e=>e.includes('module quantity')) ? 'Unknown' : model.counts[key].toLocaleString()}</dd><dt>{label}</dt></div>)}
      </dl>
      {model.errors.length > 0 ? <div className="sol-map-model-warning" role="status"><strong>Invalid saved model</strong><p>Connections and capacities cannot be confirmed. No replacement topology has been invented.</p><ul>{model.errors.map(error => <li key={error}>{error}</li>)}</ul><details><summary>Saved equipment records ({saved.equipment.length})</summary><ul>{model.assets.map(n => <li key={n.id}>{n.name} ({n.type.replaceAll('_',' ')}) · parent: {n.parentId || 'none'}</li>)}</ul></details></div> : <>
        {incomplete && <p className="sol-map-model-warning">Incomplete capacity data. Missing or invalid ratings are not treated as zero.</p>}
        <p className="sol-map-equipment-detail" aria-live="polite">{detail}</p>
        <div className="sol-map-electrical" aria-label="Saved electrical hierarchy">
          {model.roots.map(meter => {
            const children = model.children.get(meter.id) ?? [];
            const transformers = children.filter(n => n.type === 'transformer');
            const direct = children.filter(n => n.type === 'inverter');
            return <section className="sol-map-meter-tree" key={meter.id} data-equipment-id={meter.id}>
              <div className="sol-map-device sol-map-device-meter"><small>REVENUE METER</small><strong>{meter.name}</strong></div>
              <div className="sol-map-parent-bus">
                {transformers.map(transformer => <section className="sol-map-branch" key={transformer.id} data-equipment-id={transformer.id} data-parent-id={transformer.parentId}>
                  <div className="sol-map-device sol-map-device-transformer"><small>TRANSFORMER</small><strong>{transformer.name}</strong></div>
                  <InverterGroup inverters={(model.children.get(transformer.id) ?? []).filter(n=>n.type==='inverter')} model={model} onDetail={setDetail} />
                </section>)}
                {direct.length > 0 && <section className="sol-map-branch"><p className="sol-map-direct-label">Direct meter → inverter</p><InverterGroup inverters={direct} model={model} onDetail={setDetail} /></section>}
                {!transformers.length && !direct.length && <p className="sol-map-muted">No saved electrical branches.</p>}
              </div>
            </section>;
          })}
        </div>
      </>}
      <p className="sol-map-sensors">{model.counts.module_group} module groups · {model.counts.weather_sensor} weather sensors</p>
    </div>
    <p className="sol-map-model-footnote">Read-only saved connections. Device colors indicate type, not operating health. Module symbols are not physical placement.</p>
  </>;
}
