import { useEffect, useMemo, useRef, useState } from 'react';
import { LAND_LEVELS, LAND_SHAPES, LAND_SIZES, LAND_WORLDS, type LandLevel, type LandShape, type LandSize, type LandWish, type LandWorld, landCode, randomLandSeed, readLandCode } from '@aee/core/src/land/landCode';
import { Kind, SECOND, cellAt, standing, unpackPlan } from '@aee/core/src/land/plan';
import { WORLDS } from '@aee/core/src/land/worlds';
import type { AddSceneryEdit, AreaSummary, LandEdit, LandResult, StageSummary } from '@shared/api';
import { wayOf } from '@aee/core/src/game/motion';
import { type Edits, errorText, landIn, lookKey, roomLabel, roomsWithOwn, stageLabel, useEditor } from '../state/store';

const SHAPES: Record<LandShape, string> = {
  any: 'Any', valley: 'Valley', terraces: 'Hills in steps', lake: 'Lake', canyon: 'Canyon', islands: 'Floating islands', courts: 'Courts and walls', crater: 'Crater', coast: 'Coast', mountain: 'Mountain', plain: 'Empty land, to draw on',
};
const SIZES: Record<LandSize, string> = { any: 'Any', small: 'Small', medium: 'Medium', large: 'Large' };
const LEVELS: Record<LandLevel, string> = { easy: 'Easy: few enemies, sleepy monkeys', normal: 'Normal', hard: 'Hard: more enemies, wild monkeys' };
const styleName = (w: LandWorld) => (w === 'any' ? 'Any' : w === 'own' ? 'The level’s own' : WORLDS[w].name);

/** For the little maps: ground, second ground, rock, water. */
const COLOURS: Record<string, [string, string, string, string]> = {
  meadow: ['#5aa845', '#b99a62', '#7d6a4a', '#3f8fd0'], jungle: ['#3f8f3a', '#7b6a3c', '#5e5a3a', '#2f86a8'], volcano: ['#6e6660', '#7c3b2c', '#4b3f3b', '#f06a1e'], skyruins: ['#79aa58', '#c9bd97', '#a79c80', '#5aa7dd'],
  relics: ['#6d9a4a', '#bba878', '#8e8266', '#3e8fbe'], beach: ['#4c9f42', '#e2c493', '#8d7350', '#2fb4d8'], coral: ['#c9ad7a', '#7f9f93', '#566b5e', '#3c62c8'], dinosaur: ['#6f9638', '#8a6b3a', '#6d5b3d', '#3c93b0'],
  snow: ['#dfe8f2', '#a9b9d2', '#76839c', '#4a94dc'], dusk: ['#b77c46', '#d59a52', '#7d5638', '#4b86c0'], icenight: ['#8d93d8', '#bac4ea', '#5f679e', '#3f74d0'], temple: ['#5c9c3e', '#c8b27a', '#9a8a62', '#3a93b4'],
  castle: ['#6e9a3f', '#b9b08f', '#8b8572', '#3f7fae'], dungeon: ['#7a8c46', '#8d8674', '#5e5a4e', '#64a43c'], park: ['#4d9b46', '#a5a19a', '#7c7972', '#3b8ccb'], factory: ['#9a968c', '#77736b', '#57544f', '#e2802c'],
  studio: ['#2f8a4b', '#77747f', '#c8c3c6', '#4aa0d8'], fair: ['#58a848', '#d3c49c', '#b08a62', '#3d9ad4'], western: ['#c08a4c', '#dba964', '#8c6138', '#4b94bc'], robot: ['#8b8f9a', '#6a6f86', '#4d5163', '#7a4fd0'],
};
const shade = (hex: string, by: number) => `rgb(${[1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * by)))).join()})`;

const PX = 5;
/** What moves by itself on the land of a room: lifts and ferries. */
const ridesIn = (edits: Edits, area: number) => Object.values(edits).filter((e): e is AddSceneryEdit => e.type === 'add' && e.kind === 'scenery' && e.area === area && !!e.motion && wayOf(e.motion).legs.length > 0);

/** The land from above: the higher the lighter; where one arrives, the ways out, the monkeys and what moves. */
function LandMap({ land, rides }: { land: LandEdit; rides: AddSceneryEdit[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const plan = useMemo(() => unpackPlan(land.plan), [land.plan]);
  useEffect(() => {
    const c = ref.current?.getContext('2d');
    if (!c) return;
    const [ground, second, rock, water] = COLOURS[land.theme] ?? COLOURS.meadow;
    c.clearRect(0, 0, plan.w * PX, plan.h * PX);
    const cell = (x: number, z: number, colour: string) => { c.fillStyle = colour; c.fillRect(x * PX, z * PX, PX, PX); };
    for (let z = 0; z < plan.h; z++) for (let x = 0; x < plan.w; x++) {
      const i = z * plan.w + x, kind = plan.kind[i], high = standing(plan, x, z);
      if (kind === Kind.empty) continue;
      if (kind === Kind.liquid) cell(x, z, water);
      else if (kind === Kind.cave) cell(x, z, '#191420');
      else if (kind === Kind.bridge) cell(x, z, '#c08c4e');
      else if (high === undefined) cell(x, z, shade(rock, 0.75));
      else {
        const at = z * (plan.w + 1) + x, paths = [at, at + 1, at + plan.w + 1, at + plan.w + 2].filter((k) => plan.paint[k] & SECOND).length;
        cell(x, z, shade(paths > 1 ? second : ground, 0.72 + Math.max(0, high - 832) / 2600));
      }
    }
    const dot = (x: number, z: number, r: number, colour: string) => { c.beginPath(); c.arc(x * PX + PX / 2, z * PX + PX / 2, r, 0, 7); c.fillStyle = colour; c.fill(); c.lineWidth = 1; c.strokeStyle = '#0a0d1f'; c.stroke(); };
    // Ferries as lines from one end to the other, lifts as little arrows.
    for (const e of rides) {
      const px = (v: number, side: number) => ((v + side * 256) / 512) * PX, way = [[0, 0, 0], ...wayOf(e.motion!).legs.map((l) => l.to)].map(([a, , b]) => [px(e.pos[0] + a, plan.w), px(e.pos[2] + b, plan.h)]);
      const [x, z] = way[0], still = way.every(([a, b]) => Math.hypot(a - x, b - z) < 2);
      for (const [wide, colour] of [[4, '#0a0d1f'], [2, '#c78bff']] as const) {
        c.beginPath();
        if (still) { c.moveTo(x - 3.5, z + 1); c.lineTo(x, z - 3); c.lineTo(x + 3.5, z + 1); c.moveTo(x, z - 3); c.lineTo(x, z + 4.5); } else way.forEach(([a, b], k) => (k ? c.lineTo(a, b) : c.moveTo(a, b)));
        c.lineWidth = wide; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = colour; c.stroke();
      }
    }
    plan.homes.forEach(([x, z]) => dot(x, z, 2.6, '#ff9640'));
    for (const e of land.exits) if (e.pos[1] < 20000) dot(...cellAt(plan, e.pos[0], e.pos[2]), 3, '#50dcff');
    const start = land.starts.find((s) => s.index === 0);
    if (start) dot(...cellAt(plan, start.pos[0], start.pos[2]), 3.6, '#ffd84a');
  }, [land, plan, rides]);
  return <canvas ref={ref} width={plan.w * PX} height={plan.h * PX} className="land-map" title="Yellow: where Spike arrives. Blue: ways to other rooms. Orange: monkeys. Purple: platforms that move." />;
}

const madeBy = (edits: Edits, area: number): string | undefined => ((landIn(edits, area) ?? edits[lookKey(area)]) as { made?: string } | undefined)?.made;

/** The code that most rooms were made with, if there are several. */
function gameCode(edits: Edits): string | undefined {
  const count = new Map<string, number>();
  for (const e of Object.values(edits)) if (e.type === 'land' && e.made) count.set(e.made, (count.get(e.made) ?? 0) + 1);
  const [code, n] = [...count].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
  return n > 1 ? code : undefined;
}

export function RandomLevels() {
  const open = useEditor((s) => s.landOpen);
  return open ? <RandomLevelsWindow mode={open === 'game' ? 'game' : 'level'} drawing={open === 'draw'} /> : null;
}

function RandomLevelsWindow({ mode, drawing }: { mode: 'level' | 'game'; drawing: boolean }) {
  const game = useEditor((s) => s.game);
  const areaId = useEditor((s) => s.areaId);
  const edits = useEditor((s) => s.edits);
  const loading = useEditor((s) => s.loading);
  const setMode = useEditor((s) => s.setLandOpen);
  const close = () => setMode(null);
  /** Rooms that can get new land. */
  const [can, setCan] = useState<Set<number> | null>(null);
  /** Rooms that keep their land, but can get new colours. */
  const [paint, setPaint] = useState<Set<number>>(new Set());
  const [paintToo, setPaintToo] = useState(true);
  const [wish, setWish] = useState<LandWish>(() => {
    const code = mode === 'game' ? gameCode(edits) : areaId === null ? undefined : madeBy(edits, areaId);
    try { if (code) return readLandCode(code); } catch { /* made by another version: start afresh */ }
    return { seed: randomLandSeed(), shape: drawing ? 'plain' : 'any', world: 'any', size: drawing ? 'medium' : 'any', level: 'normal' };
  });
  /** What is typed, while it is not a code yet. */
  const [typed, setTyped] = useState<string | null>(null);
  const [onlyRoom, setOnlyRoom] = useState(drawing);
  /** Levels of the game that are to stay as they are. */
  const [stay, setStay] = useState<Set<number>>(() => { const own = roomsWithOwn(edits); return new Set(game?.stages.filter((s) => s.areas.some((a) => own.has(a.id))).map((s) => s.stageCode)); });
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [done, setDone] = useState<LandResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { card.current?.focus(); window.aee.landRooms().then((r) => setCan(new Set(r)), (e) => setError(errorText(e))); window.aee.colourRooms().then((r) => setPaint(new Set(r)), () => {}); }, []);

  if (!game) return null;
  const code = landCode(wish), own = roomsWithOwn(edits);
  const stages = game.stages.map((stage) => ({ stage, rooms: stage.areas.filter((a) => can?.has(a.id)) })).filter((s) => s.rooms.length);
  const here = stages.find((s) => s.stage.areas.some((a) => a.id === areaId));
  const room = here?.rooms.find((a) => a.id === areaId);
  /** Bosses, rides and the Time Station: their land is tied to what happens there. */
  const fixed = game.stages.flatMap((s) => s.areas.map((a) => ({ stage: s, id: a.id }))).filter((a) => paint.has(a.id) && !(edits[lookKey(a.id)] && !madeBy(edits, a.id)));
  const onlyColours = mode === 'level' && areaId !== null && paint.has(areaId) && (onlyRoom || !here);
  const painted = wish.world === 'own' ? [] : mode === 'game' ? (paintToo ? fixed.filter((a) => !stay.has(a.stage.stageCode)) : []) : onlyColours ? fixed.filter((a) => a.id === areaId) : onlyRoom && room ? [] : fixed.filter((a) => a.stage === here?.stage);
  const areas = [...(mode === 'game' ? stages.filter((s) => !stay.has(s.stage.stageCode)).flatMap((s) => s.rooms) : onlyColours ? [] : onlyRoom && room ? [room] : here?.rooms ?? []), ...painted].map((a) => a.id);
  const replaced = areas.filter((a) => own.has(a) && !paint.has(a));
  /** These rooms are what this code makes: only another one would be news. */
  const same = areas.length > 0 && areas.every((a) => madeBy(edits, a) === code);
  const inColours = (mode === 'game' ? fixed : fixed.filter((a) => a.stage === here?.stage || a.id === areaId)).filter((a) => madeBy(edits, a.id)).map((a) => a.id);
  const shown = (mode === 'game' ? stages : here ? [here] : []).map((s) => ({ ...s, rooms: s.rooms.filter((a) => landIn(edits, a.id)) })).filter((s) => s.rooms.length);

  const change = (to: Partial<LandWish>) => { setDone(null); setError(null); setTyped(null); setWish({ ...wish, ...to }); };
  const type = (text: string) => {
    setDone(null);
    try {
      setWish(readLandCode(text));
      setTyped(null);
      setError(null);
    } catch (e) {
      setTyped(text);
      setError(text.replace(/[^0-9a-z]/gi, '').length >= 8 ? errorText(e) : null);
    }
  };
  const make = async (by: string, rooms: number[], name?: string) => {
    setBusy(true);
    setStopping(false);
    setError(null);
    setDone(null);
    try {
      setDone(await useEditor.getState().randomLand(by, rooms, name));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const start = () => {
    if (!same) return make(code, areas);
    const next = { ...wish, seed: randomLandSeed() };
    setWish(next);
    return make(landCode(next), areas);
  };
  const another = (a: number) => {
    const land = landIn(edits, a)!, by = madeBy(edits, a);
    let from = wish;
    try { if (by) from = readLandCode(by); } catch { /* as chosen above */ }
    // The same style and name as the rest of its level.
    return make(landCode({ ...from, seed: randomLandSeed(), world: land.theme as LandWorld }), [a], land.name);
  };
  const show = async (a: number) => { close(); await useEditor.getState().selectArea(a); };
  const draw = () => { close(); useEditor.getState().setTool('land'); };
  /** The room that is open has land one can draw on now. */
  const drawable = !!done?.rooms.length && areaId !== null && !!landIn(edits, areaId);
  const choice = <T extends string>(label: string, value: T, all: readonly T[], name: (v: T) => string, set: (v: T) => void) => (
    <label className="land-choice">{label}
      <select className="chip" aria-label={label} value={value} disabled={busy} onChange={(e) => set(e.target.value as T)}>{all.map((v) => <option key={v} value={v}>{name(v)}</option>)}</select>
    </label>
  );

  return (
    <div className="dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) close(); }}>
      <div className="dialog land" role="dialog" aria-label="Random levels" tabIndex={-1} ref={card} onKeyDown={(e) => { if (e.key === 'Escape' && !busy) close(); e.stopPropagation(); }}>
        <h2>🗺️ Random levels</h2>
        <p className="dim">Grows completely new levels: new land with its own ways, trees, monkeys, enemies, pickups and moving platforms. The same code always grows the same ones.</p>
        {drawing && !done && <p className="mix-note">The land of the original rooms is made of finished pieces and cannot be drawn on. Start with empty land in this room, or with a random level, and draw hills, walls and water on it.</p>}
        <div className="land-modes" role="tablist">
          <button role="tab" aria-selected={mode === 'level'} className={mode === 'level' ? 'on' : ''} disabled={busy} onClick={() => { setMode('level'); setDone(null); }}>This level</button>
          <button role="tab" aria-selected={mode === 'game'} className={mode === 'game' ? 'on' : ''} disabled={busy} onClick={() => { setMode('game'); setDone(null); }}>The whole game</button>
        </div>
        <div className="land-choices">
          {choice('Kind of level', wish.shape, mode === 'game' ? LAND_SHAPES.filter((v) => v !== 'plain' || wish.shape === 'plain') : LAND_SHAPES, (v) => SHAPES[v], (shape) => change({ shape }))}
          {choice('In the style of', wish.world, LAND_WORLDS, styleName, (world) => change({ world }))}
          {choice('Size', wish.size, LAND_SIZES, (v) => SIZES[v], (size) => change({ size }))}
          {choice('Difficulty', wish.level, LAND_LEVELS, (v) => LEVELS[v], (level) => change({ level }))}
        </div>
        <div className="mix-row">
          <label>Code <input className={`mix-code ${error ? 'bad' : ''}`} value={typed ?? code} spellCheck={false} maxLength={12} disabled={busy} aria-label="Level code" onChange={(e) => type(e.target.value)} onBlur={() => { setTyped(null); if (typed !== null) setError(null); }} /></label>
          <button className="small-btn" disabled={busy} onClick={() => change({ seed: randomLandSeed() })}>🎲 New code</button>
          {mode === 'level' && here && here.rooms.length > 1 && (
            <label>Make <select className="chip" aria-label="What to make" value={onlyRoom && room ? 'room' : 'level'} disabled={busy} onChange={(e) => { setOnlyRoom(e.target.value === 'room'); setDone(null); }}>
              <option value="level">all {here.rooms.length} rooms of {stageLabel(game, here.rooms[0].id)}</option>
              <option value="room" disabled={!room}>only Room {game.stages.flatMap((s) => s.areas).find((a) => a.id === areaId)?.room}</option>
            </select></label>
          )}
        </div>
        {mode === 'game' && !busy && <GameList stages={stages} stay={stay} own={own} set={(s) => { setStay(s); setDone(null); }} colours={paintToo} setColours={wish.world === 'own' ? undefined : (on) => { setPaintToo(on); setDone(null); }} />}
        {mode === 'level' && areaId === null && <p className="mix-note">Pick a room on the left first, or make the whole game anew.</p>}
        {mode === 'level' && areaId !== null && can && !can.has(areaId) && (paint.has(areaId)
          ? <p className="mix-note">{roomLabel(game, areaId)} has to keep its land: what happens here is tied to it. {onlyColours && !painted.length ? (wish.world === 'own' ? 'Choose another style to give it new colours.' : 'You chose its colours yourself, in “Sky & Ground”.') : 'It gets the colours of the style, and a few plants where they fit.'}</p>
          : <p className="mix-note">{roomLabel(game, areaId)} stays as it is.</p>)}
        {replaced.length > 0 && !busy && !done && <p className="mix-note warn">What you changed in {replaced.length === 1 ? roomLabel(game, replaced[0]) : `${replaced.length} of these rooms`} goes. Undo brings it back.</p>}
        {error && <div className="error">{error}</div>}
        {busy && (
          <div className="progress">
            <div className="progress-label">{stopping ? 'Stopping…' : loading?.label ?? 'Growing…'}</div>
            <div className="meter big"><div className="meter-fill" style={{ width: `${(loading?.fraction ?? 0) * 100}%` }} /></div>
          </div>
        )}
        {done && (
          <div className="mix-done" role="status">
            {done.recoloured.length > 0 && !done.rooms.length ? <><b>{done.recoloured.length === 1 ? 'New colours are on.' : `${done.recoloured.length} rooms have new colours.`}</b> Build &amp; Play to see {done.recoloured.length === 1 ? 'them' : 'it'} in the game.</> : done.rooms.length ? <><b>{done.rooms.length === 1 ? '1 room is new.' : `${done.rooms.length} rooms are new.`}</b>{done.stopped && ' You stopped before the rest.'} Build &amp; Play to try {done.rooms.length === 1 ? 'it' : 'them'}, or keep editing: everything on the land can be moved, changed and deleted.</>
              : done.stopped ? 'Stopped before the first room was ready.' : 'Nothing was made.'}
            {done.recoloured.length > 0 && done.rooms.length > 0 && ` ${done.recoloured.length === 1 ? 'One room keeps' : `${done.recoloured.length} rooms keep`} the old land, in new colours and with a few plants where they fit.`}
            {done.failed.length > 0 && ` ${done.failed.map((a) => roomLabel(game, a)).join(', ')} ${done.failed.length === 1 ? 'keeps what it had' : 'keep what they had'}: nothing that fits was found. Another code or a smaller size may work.`}
          </div>
        )}
        {!busy && shown.length > 0 && (
          <div className="land-cards">
            {shown.flatMap(({ stage, rooms }) => rooms.map((a) => <LandCard key={a.id} stage={stage} a={a} land={landIn(edits, a.id)!} edits={edits} onShow={() => show(a.id)} onAnother={() => another(a.id)} />))}
          </div>
        )}
        <div className="dialog-buttons">
          {drawable && !busy && <button className="small-btn draw" title="Hills, walls, water, bridges…" onClick={draw}>✏️ Draw on it</button>}
          {(shown.length > 0 || inColours.length > 0) && !busy && <button className="small-btn" title="The original land and colours come back, without what was put on the new land" onClick={() => { useEditor.getState().takeLandOut([...shown.flatMap((s) => s.rooms.map((a) => a.id)), ...inColours]); setDone(null); }}>{mode === 'game' ? 'Take them all out' : 'Take it out'}</button>}
          <span className="spacer" />
          {busy ? <button className="small-btn" disabled={stopping} onClick={() => { setStopping(true); window.aee.stopLand(); }}>Stop after this room</button>
            : <button className="small-btn" onClick={close}>Close</button>}
          <button className="primary" disabled={busy || typed !== null || !areas.length} onClick={start}>{same ? (mode === 'game' ? '🎲 Another game' : '🎲 Another one') : mode === 'game' ? 'Make the game!' : 'Make it!'}</button>
        </div>
      </div>
    </div>
  );
}

/** The levels of the game, to choose which become new. */
function GameList({ stages, stay, own, set, colours, setColours }: { stages: { stage: StageSummary; rooms: AreaSummary[] }[]; stay: Set<number>; own: Set<number>; set(stay: Set<number>): void; colours: boolean; setColours?(on: boolean): void }) {
  const edits = useEditor((s) => s.edits);
  const n = stages.filter((s) => !stay.has(s.stage.stageCode)).length;
  return (
    <div className="land-list-box">
      <div className="land-list-head">
        <span>{n} of {stages.length} levels</span>
        <button className="small-btn" onClick={() => set(new Set())}>All</button>
        <button className="small-btn" onClick={() => set(new Set(stages.map((s) => s.stage.stageCode)))}>None</button>
      </div>
      <div className="land-list">
        {stages.map(({ stage, rooms }) => {
          const name = landIn(edits, rooms.find((a) => landIn(edits, a.id))?.id ?? null)?.name;
          return (
            <label key={stage.stageCode} className="check">
              <input type="checkbox" checked={!stay.has(stage.stageCode)} onChange={() => { const next = new Set(stay); if (!next.delete(stage.stageCode)) next.add(stage.stageCode); set(next); }} />
              <span>{stage.name ?? `Stage ${stage.stageNumber}`} <small className="dim">{rooms.some((a) => own.has(a.id)) ? 'changed by you' : name ? `now ${name}` : `${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'}`}</small></span>
            </label>
          );
        })}
      </div>
      <label className="check land-colours">
        <input type="checkbox" checked={colours && !!setColours} disabled={!setColours} onChange={(e) => setColours?.(e.target.checked)} />
        <span>New colours for bosses, rides and the Time Station <small className="dim">their land has to stay: what happens there is tied to it</small></span>
      </label>
    </div>
  );
}

function LandCard({ stage, a, land, edits, onShow, onAnother }: { stage: StageSummary; a: AreaSummary; land: LandEdit; edits: Edits; onShow(): void; onAnother(): void }) {
  const rides = useMemo(() => ridesIn(edits, a.id), [edits, a.id]);
  return (
    <div className="land-card">
      <LandMap land={land} rides={rides} />
      <div className="land-about">
        <b>{land.name}{stage.areas.length > 1 && `, Room ${a.room}`}</b>
        <small>{WORLDS[land.theme]?.name}</small>
        <small className="dim">instead of {stage.name ?? `Stage ${stage.stageNumber}`}</small>
        {rides.length > 0 && <small className="dim">{rides.length === 1 ? '1 moving platform' : `${rides.length} moving platforms`}</small>}
        <span className="land-buttons">
          <button className="small-btn" onClick={onShow}>Show</button>
          <button className="small-btn" title="Make only this room anew, in the same style" onClick={onAnother}>Another way</button>
        </span>
      </div>
    </div>
  );
}
