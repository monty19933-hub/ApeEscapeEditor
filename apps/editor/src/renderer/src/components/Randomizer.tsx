import { useEffect, useRef, useState } from 'react';
import { MIX_PARTS, type MixPart, mixCode, randomSeed, readMixCode } from '@aee/core/src/project/mixCode';
import type { MixResult } from '@shared/api';
import { errorText, landIn, mixOf, orderByHand, roomLabel, roomsByHand, stageLabel, useEditor } from '../state/store';

const PARTS: Record<MixPart, { label: string; tip: string; done: (n: number) => string }> = {
  places: { label: 'Where monkeys start', tip: 'Somewhere else on the same ground, so every monkey can still be reached.', done: (n) => `${n} monkeys start somewhere else` },
  clothes: { label: 'Colours and names', tip: 'Other clothes, and names dealt out again across the whole game.', done: (n) => `${n} have new clothes and names` },
  weapons: { label: 'Weapons', tip: 'About half get a gun, missiles or a ray gun.', done: (n) => `${n} carry a weapon` },
  temper: { label: 'Temper', tip: 'Speed, attack and alertness are rolled anew, from sleepyheads to little terrors.', done: (n) => `${n} have another temper` },
  pickups: { label: 'Pickups', tip: 'Chips, cookies, lives and coins trade places. None are lost, and Specter Coins stay in their room.', done: (n) => `${n} pickups traded places` },
  enemies: { label: 'Enemies', tip: 'Ordinary enemies are swapped, walkers for walkers and flyers for flyers. Bosses and scenes stay.', done: (n) => `${n} enemies were swapped` },
  skies: { label: 'Skies', tip: 'Each level gets the sky of another one, where a room has a sky.', done: (n) => `${n} rooms have another sky` },
  grounds: { label: 'Grounds', tip: 'Each level gets the ground of another one, where a room has open ground.', done: (n) => `${n} rooms have another ground` },
  order: { label: 'Order of the levels', tip: 'Which level each gate leads to. Trainings come before the levels that need them.', done: (n) => `${n} levels trade places` },
};
const SCOPES = { game: 'The whole game', level: 'This level', room: 'This room' } as const;
type Scope = keyof typeof SCOPES;

export function Randomizer() {
  const open = useEditor((s) => s.mixOpen);
  return open ? <RandomizerWindow /> : null;
}

function RandomizerWindow() {
  const game = useEditor((s) => s.game);
  const areaId = useEditor((s) => s.areaId);
  const edits = useEditor((s) => s.edits);
  const loading = useEditor((s) => s.loading);
  const close = () => useEditor.getState().setMixOpen(false);
  const current = mixOf(edits);
  const [mix, setMix] = useState(() => (current ? readMixCode(current.code) : { seed: randomSeed(), parts: [...MIX_PARTS] }));
  /** What is typed, while it is not a code yet. */
  const [typed, setTyped] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>('game');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ result: MixResult; kept: number[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { card.current?.focus(); }, []);

  const code = mixCode(mix);
  const stage = game?.stages.find((s) => s.areas.some((a) => a.id === areaId));
  const all = game?.stages.flatMap((s) => s.areas.map((a) => a.id)) ?? [];
  const areas = scope === 'game' ? all : scope === 'level' ? stage?.areas.map((a) => a.id) ?? [] : areaId === null ? [] : [areaId];
  // There is one order for the whole game, and one that was made by hand stays.
  const whole = scope === 'game', ownOrder = orderByHand(edits), able = mix.parts.filter((p) => p !== 'order' || (whole && !ownOrder));
  const mine = roomsByHand(edits), kept = areas.filter((a) => mine.has(a));

  const type = (text: string) => {
    setDone(null);
    try {
      setMix(readMixCode(text));
      setTyped(null);
      setError(null);
    } catch (e) {
      setTyped(text);
      setError(text.replace(/[^0-9a-z]/gi, '').length >= 8 ? errorText(e) : null);
    }
  };
  const toggle = (p: MixPart) => { setDone(null); setMix({ ...mix, parts: MIX_PARTS.filter((x) => (x === p) !== mix.parts.includes(x)) }); };
  const start = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const result = await useEditor.getState().randomize(code, areas, whole);
      if (result) setDone({ result, kept });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) close(); }}>
      <div className="dialog" role="dialog" aria-label="Randomizer" tabIndex={-1} ref={card} onKeyDown={(e) => { if (e.key === 'Escape' && !busy) close(); e.stopPropagation(); }}>
        <h2>🎲 Randomizer</h2>
        <p className="dim">Shuffles the original game into a new one. The same code always makes the same mix, so you can write it down or give it to a friend.</p>
        <div className="mix-parts">
          {MIX_PARTS.map((p) => (
            <label key={p} className="mix-part">
              <input type="checkbox" checked={mix.parts.includes(p) && (p !== 'order' || whole)} disabled={busy || (p === 'order' && !whole)} onChange={() => toggle(p)} />
              <span><b>{PARTS[p].label}</b><small>{PARTS[p].tip}</small></span>
            </label>
          ))}
        </div>
        <div className="mix-row">
          <label>Mix <select className="chip" value={scope} disabled={busy} onChange={(e) => { setScope(e.target.value as Scope); setDone(null); }} aria-label="What to mix">
            {(Object.keys(SCOPES) as Scope[]).map((s) => <option key={s} value={s} disabled={s !== 'game' && areaId === null}>{SCOPES[s]}{s === 'level' && areaId !== null ? ` (${stageLabel(game, areaId)})` : ''}</option>)}
          </select></label>
          <label>Code <input className={`mix-code ${error ? 'bad' : ''}`} value={typed ?? code} spellCheck={false} maxLength={12} disabled={busy} aria-label="Mix code" onChange={(e) => type(e.target.value)} onBlur={() => { setTyped(null); if (typed !== null) setError(null); }} /></label>
          <button className="small-btn" disabled={busy} onClick={() => { setTyped(null); setError(null); setDone(null); setMix({ seed: randomSeed(), parts: mix.parts }); }}>🎲 New code</button>
        </div>
        {ownOrder && whole && mix.parts.includes('order') && !done && <p className="mix-note">The levels stay in the order you gave them.</p>}
        {kept.length > 0 && !done && (
          <p className="mix-note">{kept.length === 1 ? `${roomLabel(game, kept[0])} stays as it is: ${landIn(edits, kept[0]) ? 'it is a random level' : 'you changed it yourself'}.` : `${kept.length} rooms stay as they are, because they are random levels or you changed them yourself.`}</p>
        )}
        {error && <div className="error">{error}</div>}
        {busy && (
          <div className="progress">
            <div className="progress-label">{loading?.label ?? 'Mixing…'}</div>
            <div className="meter big"><div className="meter-fill" style={{ width: `${(loading?.fraction ?? 0) * 100}%` }} /></div>
          </div>
        )}
        {done && (
          <div className="mix-done" role="status">
            {done.result.edits.length ? <><b>{done.result.rooms === 1 ? '1 room is mixed.' : done.result.rooms ? `${done.result.rooms} rooms are mixed.` : 'The levels are in a new order.'}</b> {MIX_PARTS.filter((p) => done.result.counts[p]).map((p) => PARTS[p].done(done.result.counts[p])).join(', ')}. Build &amp; Play to try it, or keep editing: everything can still be changed.</>
              : 'Nothing was mixed here. Races, the Time Station and the training rooms stay as they are.'}
          </div>
        )}
        <div className="dialog-buttons">
          {current && <button className="small-btn" disabled={busy} title={`Mixed with ${current.code}`} onClick={() => { useEditor.getState().unmix(); setDone(null); }}>Take the mix out</button>}
          <span className="spacer" />
          <button className="small-btn" disabled={busy} onClick={close}>Close</button>
          <button className="primary" disabled={busy || typed !== null || !able.length || !areas.length} onClick={start}>{current ? 'Mix again' : 'Mix!'}</button>
        </div>
      </div>
    </div>
  );
}
