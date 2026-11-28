import { useSyncExternalStore } from "react";

export interface Live { travel: number[]; down: boolean[] }

/** Live key travel lives outside React state so 30 Hz polling doesn't re-render the app. */
let cur: Live | null = null;
const subs = new Set<() => void>();
export const getLive = () => cur;
export function setLive(v: Live | null) { cur = v; subs.forEach((f) => f()); }
export function subscribeLive(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
export const useLive = () => useSyncExternalStore(subscribeLive, getLive);
