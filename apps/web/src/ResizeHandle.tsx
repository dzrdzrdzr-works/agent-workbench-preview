import React, { useCallback, useEffect, useRef, useState } from 'react';
import { tr } from './locale.ts';

const defaults = { navigation: 228, processMembers: 188, processInspector: 314, canvasInspector: 360, chatMembers: 300, composer: 220 };
type Panel = keyof typeof defaults;
const storageKey = (key: Panel) => 'aw-panel-size-' + key;
export const clampSize = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(Math.max(min, max), value)));
let latestSizes: Record<string, number> = {};
const desktopSizes = window.workbenchDesktop?.getPanelSizes?.().then(sizes => { latestSizes = { ...sizes, ...latestSizes }; return latestSizes; }).catch(() => null);
const pending: Partial<Record<Panel, number>> = {};
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function flushSizes() {
  clearTimeout(saveTimer);
  const patch = { ...pending };
  for (const key of Object.keys(pending) as Panel[]) delete pending[key];
  if (Object.keys(patch).length) void window.workbenchDesktop?.savePanelSizes?.(patch).catch(() => {});
}
function persist(key: Panel, value: number) {
  latestSizes[key] = value;
  try { localStorage.setItem(storageKey(key), String(value)); } catch { /* Size changes remain usable without storage. */ }
  pending[key] = value;
  clearTimeout(saveTimer); saveTimer = setTimeout(flushSizes, 150);
}
export function resetPanelSizes() {
  for (const key of Object.keys(defaults) as Panel[]) persist(key, defaults[key]);
  window.dispatchEvent(new Event('aw-panel-sizes-reset')); flushSizes();
}
export function usePanelSize(key: Panel, min: number, max: number): [number, (value: number) => void, () => void] {
  const [value, setValue] = useState(() => {
    try { const saved = localStorage.getItem(storageKey(key)); if (saved !== null && Number.isFinite(Number(saved))) return clampSize(Number(saved), min, max); } catch { /* Use the default. */ }
    return defaults[key];
  });
  const edited = useRef(false);
  const set = useCallback((next: number) => { edited.current = true; const size = clampSize(next, min, max); setValue(size); persist(key, size); }, [key, min, max]);
  useEffect(() => {
    let mounted = true;
    void desktopSizes?.then(sizes => { if (mounted && !edited.current && typeof sizes?.[key] === 'number' && Number.isFinite(sizes[key])) setValue(clampSize(sizes[key], min, max)); });
    const reset = () => { edited.current = true; setValue(defaults[key]); };
    window.addEventListener('aw-panel-sizes-reset', reset);
    return () => { mounted = false; window.removeEventListener('aw-panel-sizes-reset', reset); };
  }, [key, min, max]);
  return [value, set, () => { set(defaults[key]); flushSizes(); }];
}
export function usePanelBounds() {
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: HTMLElement | null) => {
    observer.current?.disconnect();
    if (!element) return;
    const update = () => { const { width, height } = element.getBoundingClientRect(); setBounds(previous => previous.width === width && previous.height === height ? previous : { width, height }); };
    update(); observer.current = new ResizeObserver(update); observer.current.observe(element);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [ref, bounds] as const;
}
export function ResizeHandle({ label, value, min, max, onChange, onReset, axis = 'x', direction = 1 }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void; onReset: () => void; axis?: 'x' | 'y'; direction?: 1 | -1 }) {
  const drag = useRef<{ pointer: number; position: number; size: number } | null>(null);
  const finish = () => { if (!drag.current) return; drag.current = null; document.documentElement.classList.remove('resizing-x', 'resizing-y'); flushSizes(); };
  useEffect(() => () => { if (drag.current) document.documentElement.classList.remove('resizing-x', 'resizing-y'); }, []);
  return <div role="separator" aria-label={tr(label)} aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} aria-valuemin={min} aria-valuemax={Math.max(min, max)} aria-valuenow={clampSize(value, min, max)} aria-valuetext={Math.round(value) + ' px'} tabIndex={0} className={'resize-handle resize-handle-' + axis} title={tr('拖动调整大小，双击恢复默认；方向键微调')}
    onDoubleClick={onReset}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, position: axis === 'x' ? event.clientX : event.clientY, size: value };
      document.documentElement.classList.add('resizing-' + axis);
    }}
    onPointerMove={event => { const start = drag.current; if (start?.pointer !== event.pointerId) return; onChange(clampSize(start.size + ((axis === 'x' ? event.clientX : event.clientY) - start.position) * direction, min, max)); }}
    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onKeyDown={event => {
      const increase = axis === 'x' ? 'ArrowRight' : 'ArrowDown', decrease = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
      if (event.key === 'Enter') { event.preventDefault(); onReset(); return; }
      if (![increase, decrease, 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      onChange(event.key === 'Home' ? min : event.key === 'End' ? max : clampSize(value + (event.key === increase ? 1 : -1) * direction * (event.shiftKey ? 30 : 10), min, max)); flushSizes();
    }}><span aria-hidden="true" /></div>;
}
