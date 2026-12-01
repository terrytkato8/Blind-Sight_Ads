import { useEffect, useState } from 'react';

// Hash routes (#/campaigns/cmp_1?x=y) so the console works on any static host without rewrites.
export interface Route { path: string; parts: string[]; query: URLSearchParams }
const parse = (): Route => {
  const h = location.hash.replace(/^#/, '') || '/overview';
  const [path, qs] = h.split('?');
  return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(qs ?? '') };
};
export function useRoute() {
  const [r, setR] = useState(parse);
  useEffect(() => { const on = () => { setR(parse()); }; window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on); }, []);
  return r;
}
export function navigate(to: string) { if (location.hash !== '#' + to) { location.hash = to; window.scrollTo(0, 0); } }
export const fullLink = (to: string) => `${location.origin}${location.pathname}#${to}`;
