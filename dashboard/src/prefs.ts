import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Prefs } from './api';

export interface Slot { id: string; visible: boolean }

/**
 * A saved order merged with the defaults: saved entries first, in the saved order (unknown ids dropped), then any entry
 * added since the person last saved, with its default visibility. So new widgets and pages show up without a reset.
 */
export function merge(defaults: Slot[], saved?: Slot[]): Slot[] {
  if (!saved?.length) return defaults.map((d) => ({ ...d }));
  const known = new Map(defaults.map((d) => [d.id, d]));
  const out: Slot[] = [];
  for (const s of saved) if (known.has(s.id)) { out.push({ id: s.id, visible: s.visible }); known.delete(s.id); }
  for (const d of known.values()) out.push({ ...d });
  return out;
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it);
  return next;
}

/** The person's preferences, saved to the server half a second after the last change. */
export function usePrefs(initial: Prefs) {
  const [prefs, setPrefs] = useState<Prefs>(initial);
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const timer = useRef<number>();
  const latest = useRef(prefs);
  const update = useCallback((fn: (p: Prefs) => Prefs) => {
    const next = fn(latest.current);
    latest.current = next;
    setPrefs(next);
    window.clearTimeout(timer.current);
    setSaving('saving');
    timer.current = window.setTimeout(() => {
      api('/v1/me/preferences', { method: 'PUT', body: latest.current }).then(() => setSaving('saved'), () => setSaving('error'));
    }, 500);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { prefs, update, saving };
}
