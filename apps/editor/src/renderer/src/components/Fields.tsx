import { useState, type KeyboardEvent } from 'react';

/**
 * Text and number inputs that apply when you press Enter or leave the field, so a
 * half-typed value is never used and one change is one undo step. Esc puts the old value back.
 */
function useDraft(value: string, commit: (text: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const finish = (text: string | null) => {
    setDraft(null);
    if (text !== null && text !== value) commit(text);
  };
  return {
    value: draft ?? value,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: () => finish(draft),
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') { finish(draft); e.currentTarget.select(); }
      if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur(); }
    },
  };
}

export function TextField({ value, maxLength, onCommit, label }: { value: string; maxLength?: number; onCommit(text: string): void; label: string }) {
  return <input className="text" type="text" aria-label={label} maxLength={maxLength} {...useDraft(value, onCommit)} />;
}

export function NumberField({ value, min, max, step = 1, onCommit, label }: { value: number; min?: number; max?: number; step?: number; onCommit(n: number): void; label: string }) {
  const draft = useDraft(String(value), (text) => {
    const n = Number(text);
    if (text.trim() === '' || !Number.isFinite(n)) return; // not a number: keep the old value
    onCommit(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n)));
  });
  return <input className="num" type="number" aria-label={label} min={min} max={max} step={step} {...draft} />;
}
