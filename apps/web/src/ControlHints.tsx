import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { tr } from './locale.ts';

export function help(description: string, reason?: string) {
  return { 'data-help': tr(description), 'data-disabled-reason': reason ? tr(reason) : undefined };
}

const controls = '[data-help], [data-disabled-reason], button, summary, select, input:not([type=hidden]), textarea, a[href], [role=button], [role=tab]';
const delay = 650;
const inset = 8;

function controlAt(element: EventTarget | null) {
  if (!(element instanceof Element)) return null;
  return element.closest(controls) ?? element.closest('label')?.control ?? null;
}

function hintFor(control: Element) {
  const disabled = control.matches(':disabled,[aria-disabled=true]');
  const reason = control.closest('fieldset:disabled')?.getAttribute('data-disabled-reason') ||
    control.getAttribute('data-disabled-reason');
  if (disabled && reason) return reason;
  if (control.closest('[title]')) return ''; // This control already has native hover help.
  const description = control.getAttribute('data-help');
  if (description) return description;
  const label = control.getAttribute('aria-label') ||
    (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement
      ? control.labels?.[0]?.firstChild?.textContent : control.textContent);
  return label?.replace(/\s+/g, ' ').trim() || '';
}

type Target = { control: Element; x: number; y: number; keyboard?: boolean };

export function ControlHints() {
  const id = useId();
  const bubble = useRef<HTMLDivElement>(null);
  const [shown, show] = useState<(Target & { text: string }) | null>(null);

  useEffect(() => {
    let target: Target | null = null;
    let cursor: { x: number; y: number } | undefined;
    let timer: number | undefined;
    let visible = false;
    function dismiss() {
      window.clearTimeout(timer);
      timer = undefined;
      target = null;
      if (visible) show(null);
      visible = false;
    }
    function schedule(next: Target) {
      dismiss();
      target = next;
      timer = window.setTimeout(() => {
        timer = undefined;
        const { control, x, y, keyboard } = next;
        if (!control.isConnected || (keyboard ? document.activeElement !== control : controlAt(document.elementFromPoint(x, y)) !== control)) return;
        const text = hintFor(control);
        if (text) {
          visible = true;
          show({ ...next, text });
        }
      }, delay);
    }
    function pointer(event: PointerEvent) {
      if (event.pointerType === 'touch') return;
      if (event.buttons) return dismiss();
      const { clientX: x, clientY: y } = event;
      cursor = { x, y };
      const control = controlAt(event.target);
      if (!control) return dismiss();
      if (target?.control === control && !target.keyboard && (visible || Math.hypot(target.x - x, target.y - y) < 4)) return;
      schedule({ control, x, y });
    }
    function scrolled() {
      if (!target || target.keyboard || !cursor) return dismiss();
      const control = controlAt(document.elementFromPoint(cursor.x, cursor.y));
      if (control) schedule({ control, ...cursor });
      else dismiss();
    }
    function focus(event: FocusEvent) {
      const control = controlAt(event.target);
      if (control && control.matches(':focus-visible')) {
        const rect = control.getBoundingClientRect();
        schedule({ control, x: rect.left, y: rect.bottom, keyboard: true });
      }
    }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape' && visible) {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }
    }
    document.addEventListener('pointermove', pointer, true);
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', focus, true);
    document.addEventListener('focusout', dismiss, true);
    document.addEventListener('keydown', key, true);
    document.addEventListener('scroll', scrolled, true);
    document.documentElement.addEventListener('pointerleave', dismiss);
    window.addEventListener('blur', dismiss);
    window.addEventListener('resize', dismiss);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointermove', pointer, true);
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', focus, true);
      document.removeEventListener('focusout', dismiss, true);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('scroll', scrolled, true);
      document.documentElement.removeEventListener('pointerleave', dismiss);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, []);

  useLayoutEffect(() => {
    const node = bubble.current;
    if (!shown || !node) return;
    const { control, x, y } = shown;
    const rect = node.getBoundingClientRect();
    node.style.left = `${Math.max(inset, Math.min(x, innerWidth - rect.width - inset))}px`;
    node.style.top = `${y + 14 + rect.height <= innerHeight - inset ? y + 14 : Math.max(inset, y - rect.height - 14)}px`;
    const previous = control.getAttribute('aria-describedby');
    control.setAttribute('aria-describedby', previous ? `${previous} ${id}` : id);
    const observer = new MutationObserver(() => {
      const next = control.isConnected && control.getClientRects().length ? hintFor(control) : '';
      if (next !== shown.text) show(next ? { ...shown, text: next } : null);
    });
    observer.observe(document.getElementById('root')!, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['disabled', 'aria-disabled', 'data-disabled-reason', 'data-help', 'open'] });
    return () => {
      observer.disconnect();
      if (previous) control.setAttribute('aria-describedby', previous);
      else control.removeAttribute('aria-describedby');
    };
  }, [id, shown]);

  return shown && <div ref={bubble} className="control-hint" id={id} role="tooltip">{shown.text}</div>;
}
