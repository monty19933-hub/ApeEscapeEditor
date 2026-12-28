import { useEffect, useMemo, useRef, useState } from 'react';
import { isOriginalOrder, LEVEL_ORDER, RACE_AFTER, shuffledOrder, TRAININGS, trainingsBefore } from '@aee/core/src/game/levelOrder';
import { newLevelName, orderOf, useEditor } from '../state/store';

/** Levels on one screen of the game's level choice. */
const SCREEN = 3;
const pick = <T,>(from: readonly T[]): T => from[Math.floor(Math.random() * from.length)];
const moved = (order: readonly number[], from: number, to: number) => {
  const out = order.filter((_, i) => i !== from);
  out.splice(to, 0, order[from]);
  return out;
};

export function LevelOrder() {
  const open = useEditor((s) => s.orderOpen);
  return open ? <LevelOrderWindow /> : null;
}

function LevelOrderWindow() {
  const game = useEditor((s) => s.game), edits = useEditor((s) => s.edits);
  const order = orderOf(edits), mix = edits.order?.mix;
  /** While a level is dragged: where it came from and where it would go. */
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const names = useMemo(() => new Map(game?.stages.map((s) => [s.stageNumber, { name: newLevelName(edits, s) ?? s.name ?? `Stage ${s.stageNumber}`, world: s.era }])), [game, edits]);
  const close = () => useEditor.getState().setOrderOpen(false);
  const setOrder = (next: number[], label: string) => useEditor.getState().setOrder(next, label);
  useEffect(() => { card.current?.focus(); }, []);

  useEffect(() => {
    if (!drag) return;
    // The place whose box is nearest, so that one can also drop between two or beside them.
    const over = (e: PointerEvent) => {
      const far = (r: DOMRect) => Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom));
      const places = [...card.current!.querySelectorAll<HTMLElement>('[data-place]')].map((el) => ({ place: Number(el.dataset.place), far: far(el.getBoundingClientRect()) }));
      const { place } = places.reduce((a, b) => (b.far < a.far ? b : a));
      return Math.max(1, place);
    };
    const move = (e: PointerEvent) => { const to = over(e); setDrag((d) => (d && d.to !== to ? { ...d, to } : d)); };
    const up = (e: PointerEvent) => {
      const to = over(e);
      setDrag(null);
      if (to !== drag.from) setOrder(moved(order, drag.from, to), 'Move level');
    };
    const stop = () => setDrag(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', stop); };
  }, [drag, order]);

  const shown = drag ? moved(order, drag.from, drag.to) : order;
  const trainings = trainingsBefore(shown), most = Math.max(...trainings.map((t) => t.length));
  const nameOf = (stage: number) => names.get(stage)?.name ?? '';
  const step = (place: number, by: number) => {
    const to = place + by;
    if (to < 1 || to >= order.length) return;
    setOrder(moved(order, place, to), 'Move level');
    // The level keeps the keys, so it can be moved on and on.
    requestAnimationFrame(() => card.current?.querySelector<HTMLElement>(`[data-place="${to}"]`)?.focus());
  };

  const place = (i: number) => {
    const stage = shown[i], first = i === 0, t = trainings[i];
    return (
      <div
        key={stage} data-place={i} tabIndex={first ? -1 : 0} role="listitem"
        className={`order-level ${first ? 'fixed' : ''} ${drag?.to === i ? 'dragged' : ''} ${stage !== LEVEL_ORDER[i] ? 'moved' : ''}`}
        title={first ? 'A new game begins in this level, so it stays first.' : 'Drag it to another place, or use the arrow keys.'}
        onPointerDown={(e) => { if (!first && e.button === 0) { e.preventDefault(); e.currentTarget.focus(); setDrag({ from: i, to: i }); } }}
        onKeyDown={(e) => {
          const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
          if (by && !first) { e.preventDefault(); step(i, by); }
        }}
      >
        <span className="order-number">{i + 1}</span>
        <span className="order-name">
          {nameOf(stage)}
          <small>{t.length ? `🎓 First: ${t.map((n) => TRAININGS[n]).join(', ')}` : names.get(stage)?.world}</small>
        </span>
        <span className="order-grip">{first ? '🔒' : '⠿'}</span>
      </div>
    );
  };
  const screens = Array.from({ length: LEVEL_ORDER.length / SCREEN }, (_, s) => (
    <div key={s} className="order-screen" role="list" aria-label={`Screen ${s + 1}`}>{[0, 1, 2].map((k) => place(s * SCREEN + k))}</div>
  ));
  const race = (n: number, stage: number) => <div key={`race${n}`} className="order-fixed">🏁 Race: {nameOf(stage)} <small>right after level {RACE_AFTER[n] + 1}</small></div>;

  return (
    <div className="dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="dialog order" role="dialog" aria-label="Level order" tabIndex={-1} ref={card} onKeyDown={(e) => { if (e.key === 'Escape') { if (drag) setDrag(null); else close(); } e.stopPropagation(); }}>
        <h2>🔀 Level Order</h2>
        <p className="dim">Drag the levels into the order in which they are played. Each box is one screen of the game's level choice.</p>
        <div className={`order-screens ${drag ? 'dragging' : ''}`}>
          {screens[0]}{screens[1]}{race(0, 7)}{screens[2]}{screens[3]}{race(1, 0xe)}{screens[4]}{screens[5]}
          <div className="order-fixed">👑 Specter Land <small>and the last fight, at the end</small></div>
        </div>
        <p className="mix-note">
          {most > 1 ? `Spike learns his gadgets before the level that needs them, so up to ${most} trainings come in a row here.` : 'Spike learns each gadget before the first level that needs it, whatever the order is.'}
          {mix && ` This order was made by the randomizer (${mix}).`}
        </p>
        <div className="dialog-buttons">
          <button className="small-btn" onClick={() => setOrder(shuffledOrder(pick), 'Shuffle levels')}>🎲 Shuffle</button>
          <button className="small-btn" disabled={isOriginalOrder(order)} onClick={() => setOrder([...LEVEL_ORDER], 'Original level order')}>Original order</button>
          <span className="spacer" />
          <button className="primary" onClick={close}>Done</button>
        </div>
      </div>
    </div>
  );
}
