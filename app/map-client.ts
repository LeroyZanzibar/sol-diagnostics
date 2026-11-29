"use client";
import { useEffect, useState } from 'react';
import type { EquipmentAsset } from './equipment';
import type { MapMonitorResponse } from './map-contract';
import { mergeMonitor, type MonitorIndex } from './map-model';

export function useMapMonitor(siteKey: string, refresh: number) {
  const [records, setRecords] = useState<MonitorIndex>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sourceUpdatedAt, setSourceUpdatedAt] = useState<string | null>(null);
  useEffect(() => {
    let active = true, timedOut = false;
    const controller = new AbortController();
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    setLoading(true); setError('');
    void (async () => {
      try {
        const response = await fetch('/api/map-monitor', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Saved monitor status is unavailable.');
        const data = await response.json() as MapMonitorResponse;
        if (!Array.isArray(data.sites) || typeof data.available !== 'boolean') throw new Error('Invalid monitor response.');
        if (!active) return;
        setRecords(previous => mergeMonitor(previous, data));
        setSourceUpdatedAt(data.sourceUpdatedAt);
        setError(data.error || (!data.available ? 'Monitor source unavailable. Retaining any previously loaded evidence.' : ''));
      } catch (error) {
        if (active) setError(timedOut ? 'Monitor request timed out. Previously loaded evidence is unchanged.' : error instanceof Error ? error.message : 'Monitor status could not be loaded.');
      } finally { clearTimeout(timer); if (active) setLoading(false); }
    })();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [siteKey, refresh]);
  return { records, loading, error, sourceUpdatedAt };
}
export type SavedMapModel = { siteId: string; equipment: EquipmentAsset[]; verified: boolean; loading: boolean; error: string };
export function useMapEquipment(siteId: string | null, refresh: number): SavedMapModel | null {
  const [state, setState] = useState<SavedMapModel | null>(null);
  useEffect(() => {
    if (!siteId) { setState(null); return; }
    let active = true, timedOut = false;
    const controller = new AbortController();
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    setState({ siteId, equipment: [], verified: false, loading: true, error: '' });
    void (async () => {
      try {
        const response = await fetch(`/api/equipment?siteId=${encodeURIComponent(siteId)}`, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('The saved array model could not be loaded.');
        const data = await response.json();
        if (!Array.isArray(data.equipment) || typeof data.verified !== 'boolean') throw new Error('Invalid saved model response.');
        if (active) setState({ siteId, equipment: data.equipment, verified: data.verified, loading: false, error: '' });
      } catch (error) {
        if (active) setState({ siteId, equipment: [], verified: false, loading: false, error: timedOut ? 'Array model request timed out.' : error instanceof Error ? error.message : 'Array model unavailable.' });
      } finally { clearTimeout(timer); }
    })();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [siteId, refresh]);
  // The render before the effect runs must not expose the previous site's model.
  return state?.siteId === siteId ? state : null;
}
