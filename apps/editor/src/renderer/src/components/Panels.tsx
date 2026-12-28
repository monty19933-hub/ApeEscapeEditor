import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ASSET_TABS, HINT_NAME, LAYERS, landIn, mixOf, roomMonkeys, changeCount, editKey, hex, hintCount, itemCount, modelOf, monkeyCount, newLevelName, orderOf, newMonkeyLook, noExtra, objectCount, lookKey, roomLabel, stageLabel, stageMonkeys, useEditor, useMarkers, type Placing, type Tool } from '../state/store';
import type { AddVolumeEdit, AreaScene, AreaSummary, HintRobotKind, LookEdit, MarkerKind, ModelId, MonkeyClothes, MonkeyGear, MonkeyTrait, ObjectTypeInfo, SceneMarker, StageEdit, StageSummary, StyleColours, SurfaceName, TerrainEdit, Vec3 } from '@shared/api';
import { isGameEdit, isOriginalOrder, LEVEL_ORDER } from '@aee/core/src/game/levelOrder';
import { WORLDS } from '@aee/core/src/land/worlds';
import { BAR_LENGTH, BAR_LOOKS, BAR_REACH, BAR_ROOM, type BarLook } from '@aee/core/src/game/bars';
import { placeAt, wayOf } from '@aee/core/src/game/motion';
import { DELETE_KEY, shortcut } from '../keys';
import { NumberField, TextField } from './Fields';
import { HintFields } from './HintEditor';
import { MovementFields, canMove } from './Movement';
import { useObjectModel } from '../viewport/models';
import { useModelThumb, usePieceThumbs, useSkyThumb } from '../viewport/pieces';
import { cardClicked, dragCard, picker } from '../viewport/dragging';
import { barEndsOf, barSample, isBar } from '../viewport/bars';
import { MARKER_STYLE } from '../viewport/space';

/** Edit kinds proven in the emulator (docs/proofs). */
const VERIFIED_MOVES = new Set(['item', 'object', 'start', 'instance', 'monkeyNode', 'exit']);

const KIND_LABEL: Record<MarkerKind, string> = {
  monkey: 'Monkeys', item: 'Pickups', object: 'Objects', start: 'Player starts', exit: 'Exits', geometry: 'Scenery pieces', volume: 'Collision boxes', hint: 'Hint robots', bar: 'Bars to hang from',
};

const kb = (n: number) => `${Math.round(n / 1024)} KB`;

export function LevelBrowser() {
  const game = useEditor((s) => s.game);
  const areaId = useEditor((s) => s.areaId);
  const selectArea = useEditor((s) => s.selectArea);
  const advanced = useEditor((s) => s.advanced);
  const order = useEditor((s) => orderOf(s.edits));
  const [open, setOpen] = useState<Record<number, boolean>>({});
  // Listed as they are played. The number is the world of the place.
  const listed = useMemo(() => {
    const by = new Map(game?.stages.map((s) => [s.stageNumber, s]));
    return game?.stages.map((s) => ({ stage: by.get(order[LEVEL_ORDER.indexOf(s.stageNumber)]) ?? s, world: s.stageCode >>> 16 })) ?? [];
  }, [game, order]);
  if (!game) return null;
  return (
    <aside className="panel left">
      <div className="panel-title">Levels
        <button className={`title-btn ${isOriginalOrder(order) ? '' : 'on'}`} title={isOriginalOrder(order) ? 'Change the order in which the levels are played' : 'The levels are in another order than in the original'} onClick={() => useEditor.getState().setOrderOpen(true)}>🔀 Order</button>
      </div>
      <div className="scroll">
        {listed.map(({ stage: st, world }) => (
          <StageCard
            key={st.stageCode}
            stage={st}
            world={world}
            open={open[st.stageCode] ?? false}
            onToggle={() => {
              setOpen((o) => ({ ...o, [st.stageCode]: !(o[st.stageCode] ?? false) }));
              // Nothing to choose from: go straight to the room.
              if (st.areas.length === 1 && !open[st.stageCode] && areaId !== st.areas[0].id) selectArea(st.areas[0].id);
            }}
            selected={areaId}
            onSelect={selectArea}
            advanced={advanced}
          />
        ))}
      </div>
    </aside>
  );
}

function stageTitle(st: StageSummary) {
  return st.name ?? `Stage ${st.stageNumber}`;
}

function StageCard(props: {
  stage: StageSummary; world: number; open: boolean; onToggle(): void;
  selected: number | null; onSelect(id: number): void; advanced: boolean;
}) {
  const { stage, open } = props;
  const monkeys = useEditor((s) => stageMonkeys(s.game, s.edits, stage.stageNumber));
  const required = useEditor((s) => s.stageRequired(stage.stageNumber));
  const name = useEditor((s) => newLevelName(s.edits, stage)), random = useEditor((s) => stage.areas.some((a) => landIn(s.edits, a.id)));
  return (
    <div className={`stage ${open ? 'open' : ''}`}>
      <button className="stage-head" onClick={props.onToggle}>
        <span className="stage-badge">{props.world}</span>
        <span className="stage-name">
          {name ?? stageTitle(stage)}
          {name ? <span className="stage-era" title={random ? 'A random level' : 'Renamed'}>{random ? '🗺️' : '✏️'} was {stageTitle(stage)}</span> : stage.era && <span className="stage-era">{stage.era}</span>}
        </span>
        <span className="stage-meta">
          {monkeys > 0 && <span title={required !== undefined ? `Catch ${required} of ${monkeys} monkeys to clear` : 'Monkeys in this stage'}>🐒 {required !== undefined ? `${required}/` : ''}{monkeys}</span>}
          <span>{stage.areas.length} {stage.areas.length === 1 ? 'room' : 'rooms'}</span>
        </span>
        <span className="chev">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="rooms">
          {stage.areas.map((a) => (
            <RoomRow key={a.id} a={a} selected={props.selected === a.id} onSelect={() => props.onSelect(a.id)} advanced={props.advanced} />
          ))}
          {stage.nameConfirmed === false && <div className="note">The game calls all six parts “{stage.title?.text}”; this name only tells them apart here.</div>}
          {props.advanced && <div className="note mono">stage code {hex(stage.stageCode, 5)}</div>}
        </div>
      )}
    </div>
  );
}

function RoomRow({ a, selected, onSelect, advanced }: { a: AreaSummary; selected: boolean; onSelect(): void; advanced: boolean }) {
  const max = useEditor((s) => s.game!.levelMaxBytes);
  const used = useEditor((s) => (selected ? s.usage?.used : undefined)) ?? a.levelBytes;
  const monkeys = useEditor((s) => roomMonkeys(a, s.edits));
  const isNew = useEditor((s) => !!landIn(s.edits, a.id));
  const edited = useEditor((s) => Object.values(s.edits).some((e) => !isGameEdit(e) && e.area === a.id && !(isNew && (e.made || e.type === 'land'))));
  return (
    <button className={`room ${selected ? 'selected' : ''}`} onClick={onSelect}>
      <div className="room-line">
        <span className="room-name">Room {a.room}{monkeys > 0 && <span className="room-monkeys"> · 🐒 {monkeys}</span>}</span>
        {isNew && <span className="edited new-land" title="A random level">New land</span>}
        {edited && <span className="edited" title="You have changed this room">Edited</span>}
        {advanced && <span className="mono dim">area {hex(a.id)} · member {hex(a.levelMember ?? 0, 3)}</span>}
      </div>
      <div className="meter" title={`Uses ${kb(used)} of the ${kb(max)} the game has room for`}>
        <div className="meter-fill" style={{ width: `${Math.min(100, (used / max) * 100)}%` }} />
      </div>
    </button>
  );
}

export function Inspector() {
  const game = useEditor((s) => s.game);
  const areaId = useEditor((s) => s.areaId);
  const advanced = useEditor((s) => s.advanced);
  const area = useMemo(() => game?.stages.flatMap((s) => s.areas).find((a) => a.id === areaId), [game, areaId]);
  const stage = useMemo(() => game?.stages.find((s) => s.areas.some((a) => a.id === areaId)), [game, areaId]);
  const scene = useEditor((s) => s.scene);
  const selection = useEditor((s) => s.selection);
  const select = useEditor((s) => s.select);
  const markers = useMarkers();
  const marker = markers.find((m) => m.id === selection);
  const edits = useEditor((s) => s.edits);
  const st = useEditor.getState();
  const act = (fn: () => string | null) => () => { const msg = fn(); if (msg) st.notify(msg, false); };
  const usage = useEditor((s) => s.usage);
  const same = marker ? markers.filter((m) => m.kind === marker.kind) : [];
  const deletable = !!marker && marker.kind !== 'start' && marker.kind !== 'exit' && !marker.sky;
  return (
    <aside className="panel right">
      <div className="panel-title">Properties</div>
      <div className="scroll pad">
        {!area && <div className="empty">Pick a room on the left to start.</div>}
        {usage?.problem && <div className="problem"><b>This room can't be built yet.</b> {usage.problem}</div>}
        {marker && area && (
          <div className="prop-group selected-item">
            <div className="prop-group-title">
              <ModelPicture model={modelOf(marker)} from={marker.from} instead={<span style={{ color: MARKER_STYLE[marker.kind].color }}>{MARKER_STYLE[marker.kind].icon}</span>} />
              <span className="selected-name">{marker.label}</span>
            </div>
            {same.length > 1 && (
              <div className="stepper">
                <button className="step" onClick={() => st.stepSelection(-1)} title="Previous" aria-label="Previous">‹</button>
                <span className="dim">{KIND_LABEL[marker.kind]}: {same.indexOf(marker) + 1} of {same.length}</span>
                <button className="step" onClick={() => st.stepSelection(1)} title="Next" aria-label="Next">›</button>
              </div>
            )}
            {marker.kind === 'monkey' && <MonkeyFields marker={marker} />}
            {!(marker.kind === 'monkey' && marker.addId) && Object.entries(marker.props).map(([k, v]) => <Prop key={k} label={k} value={String(v)} />)}
            {marker.hint && <HintFields marker={marker} />}
            {marker.kind === 'geometry' && marker.addId && (
              <label className="prop">
                <span className="prop-label">Solid (Spike can stand on it)</span>
                <input type="checkbox" checked={!!marker.solid} onChange={(e) => st.setSolid(marker.addId!, e.target.checked)} />
              </label>
            )}
            <PositionFields marker={marker} />
            {marker.kind === 'volume' && marker.addId && <BoxFields id={marker.addId} area={area.id} />}
            {marker.bar && marker.addId && <BarFields id={marker.addId} bar={marker.bar} />}
            {canMove(marker) && <MovementFields marker={marker} />}
            {advanced && Object.entries(marker.advanced).map(([k, v]) => <Prop key={k} label={k} value={String(v)} mono />)}
            {deletable && (
              <div className="row-buttons">
                <button className="small-btn" onClick={act(st.duplicateSelection)} title={`Duplicate (${shortcut('D')})`}>Duplicate</button>
                {marker.hint && !marker.addId && edits[`hint:${area.id}:hint:${marker.target.index}`] && <button className="small-btn" onClick={() => st.restore(marker)} title="Give it its original text, direction and behaviour back">Restore</button>}
                {marker.kind === 'monkey' && !marker.addId && edits[`monkey:${area.id}:monkey:${marker.monkeyRow}`] && <button className="small-btn" onClick={() => st.restore(marker)} title="Give it its original name, clothes and weapons back">Restore</button>}
                {(marker.hint || ((marker.kind === 'geometry' || marker.kind === 'volume' || marker.kind === 'bar') && marker.addId)) && <button className="small-btn" onClick={st.turnSelection} title={`Turn by ${marker.bar ? 45 : 90}° (R)`}>Rotate</button>}
                <button className="small-btn danger" onClick={act(st.deleteSelection)} title={`Delete (${DELETE_KEY})`}>{(marker.kind === 'volume' || marker.kind === 'bar') && !marker.addId ? 'Switch off' : 'Delete'}</button>
              </div>
            )}
            <SelectionNotes marker={marker} moved={!marker.addId && !!edits[editKey(area.id, marker)]} />
          </div>
        )}
        {area && scene && !marker && (
          <div className="prop-group">
            <div className="prop-group-title">In this room</div>
            {(['monkey', 'item', 'object', 'hint', 'start', 'exit', 'bar', 'geometry'] as const).map((k) => {
              const ms = markers.filter((m) => m.kind === k);
              if (!ms.length) return null;
              const n = k === 'monkey' ? monkeyCount(st) : ms.length;
              return (
                <button key={k} className="outline-row" onClick={() => select(ms[0].id)}>
                  <span style={{ color: MARKER_STYLE[k].color }}>{MARKER_STYLE[k].icon}</span>
                  <span className="outline-name">{KIND_LABEL[k]}</span>
                  <span className="dim">{n}</span>
                </button>
              );
            })}
          </div>
        )}
        {area && stage && (stage.required !== undefined || stage.title) && <StageRules stage={stage} />}
        {area && (
          <>
            <div className="prop-group">
              <div className="prop-group-title">Room</div>
              <Prop label="Level" value={`${stage ? stageTitle(stage) : `Stage ${area.stageNumber}`} · Room ${area.room}`} />
              <Prop label="Space used" value={`${kb(usage?.used ?? area.levelBytes)} of ${kb(st.game!.levelMaxBytes)}`} />
              {!!usage?.textures?.used && <Prop label="Textures from other levels" value={`${kb(usage.textures.used)} of ${kb(usage.textures.max)}`} />}
              <NewLand area={area.id} />
              <div className="row-buttons"><FreshLevelButton /></div>
            </div>
            {advanced && (
              <div className="prop-group advanced">
                <div className="prop-group-title">Advanced</div>
                <Prop label="Area ID" value={hex(area.id)} mono />
                <Prop label="Stage code" value={hex(area.stageCode, 5)} mono />
                <Prop label="Level member" value={hex(area.levelMember ?? 0, 3)} mono />
                <Prop label="Texture member" value={hex(area.textureMember ?? 0, 3)} mono />
                <Prop label="Code overlay" value={hex(area.codeMember ?? 0, 3)} mono />
                <Prop label="Sound bank" value={area.soundMember !== undefined ? hex(area.soundMember, 3) : '—'} mono />
                <Prop label="Load address" value="0x80154000" mono />
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

/** Exact position. Heights are shown as people expect (up is more); the game counts downwards. */
function PositionFields({ marker }: { marker: SceneMarker }) {
  const move = useEditor((s) => s.moveMarker);
  const pos = useEditor.getState().markerPos(marker);
  const axis = (label: string, k: 0 | 1 | 2, sign: 1 | -1) => (
    <label className="axis">
      <span>{label}</span>
      <NumberField
        label={label} value={pos[k] * sign || 0} step={64} min={-32768} max={32767}
        onCommit={(n) => { const to = [...pos] as Vec3; to[k] = Math.round(n) * sign; if (to[k] !== pos[k]) move(marker, to); }}
      />
    </label>
  );
  if (marker.kind === 'monkey' && marker.addId) return null; // sits on a path point
  return <div className="axes">{axis('X', 0, 1)}{axis('Height', 1, -1)}{axis('Z', 2, 1)}</div>;
}

interface Note { text: string; warn?: boolean; experimental?: boolean }

/** How a bar can be reached, and whether there is room to hang from it: along all of it and all of its way. */
function barNotes(m: Parameters<typeof barEndsOf>[0], pos: Vec3): Note[] {
  const [a, b] = barEndsOf(m, pos), way = m.motion && m.motion.how !== 'still' ? wayOf(m.motion) : undefined, round = way ? way.legs.reduce((n, l) => n + l.frames, 0) / 15 : 0;
  // Looked at from a little below, and not right at the ends: the pole or beam itself and its posts do not count.
  const heights = Array.from({ length: way ? 16 : 1 }, (_, t) => (way ? placeAt(way, (round * t) / 16) : [0, 0, 0])).flatMap((off) =>
    [0.1, 0.3, 0.5, 0.7, 0.9].map((part) => {
      const h = picker?.above(a.map((c, k) => c + (b[k] - c) * part + off[k] + (k === 1 ? 64 : 0)) as Vec3);
      return h === null || h === undefined ? null : h + 64;
    })).filter((h): h is number => h !== null);
  const notes: Note[] = [];
  if (heights.length) {
    const low = Math.round(Math.min(...heights));
    if (low < BAR_ROOM) { if (m.addId) notes.push({ text: `Too low: somewhere the ground is only ${low} below it, and Spike needs ${BAR_ROOM} to hang there. Raise it.`, warn: true }); }
    else if (low <= BAR_REACH.jump) notes.push({ text: `${low} above the ground: one jump is enough.` });
    else if (low <= BAR_REACH.double) notes.push({ text: `${low} above the ground: Spike needs a double jump.` });
    else notes.push({ text: `At least ${low} above the ground: too high to jump at from below, but he can come from something higher.` });
  }
  if (way) notes.push({ text: 'Keep its way clear of walls, for him as well as for the bar.' });
  return notes;
}

/** What to know about the selected thing. */
function SelectionNotes({ marker: m, moved }: { marker: SceneMarker; moved: boolean }) {
  const copy = useEditor((s) => s.game?.objectTypes.find((t) => t.id === m.objectType)?.copy ?? 'untested');
  const choices = useEditor((s) => (m.kind === 'monkey' && !m.addId ? s.scene?.markers.filter((x) => x.kind === 'monkey' && x.monkeyRow === m.monkeyRow).length ?? 1 : 1));
  useEditor((s) => s.edits); // what stands below it may have changed
  const notes: Note[] = [], pos = useEditor.getState().markerPos(m);
  if (moved && !VERIFIED_MOVES.has(m.target.kind)) notes.push({ text: 'Moved. This is built into the game, but not yet checked in-game.', experimental: true });
  switch (m.kind) {
    case 'geometry':
      if (m.addId) notes.push({ text: !m.solid ? 'For looks only: Spike walks through it.' : m.ownShape ? 'Comes with its collision, so Spike can stand on it.' : 'Solid as a box around the whole piece. View → Collision shows it.' });
      else if (m.sky) break;
      else if (m.solid) notes.push({ text: 'Its collision moves with it.' });
      else notes.push({ text: 'Moving or deleting this changes what you see, but its collision is part of the level’s fixed walls and stays where it was.', warn: moved });
      break;
    case 'volume':
      notes.push({ text: 'Invisible in the game: Spike bumps into it, but nothing is drawn.' });
      if (m.label === 'Floor') notes.push({ text: 'This is the floor of your fresh level. Without it Spike falls.' });
      break;
    case 'bar':
      if (!isBar(m)) break;
      notes.push({ text: 'Spike jumps at it to hang on, climbs along it with the stick, and jumps off with R1.' });
      if (!m.addId) notes.push({ text: 'One of the game’s own. It is the line he holds on to; the pipe or beam you see there is a scenery piece of its own.' });
      else if (m.bar.look === 'hidden') notes.push({ text: 'Invisible in the game: lay it along a beam, a pipe or a rope that is already there.' });
      notes.push(...barNotes(m, pos));
      break;
    case 'object':
      if (m.route) notes.push({ text: 'Follows the purple route, which moves along with it. Keep the route clear of walls.' });
      if (!m.addId) break;
      if (copy === 'elsewhere') notes.push({ text: 'In the game this one goes to a place of its own, so a copy does not stay here.', warn: true });
      else if (copy === 'untested') notes.push({ text: 'Copies of this type have not been tried in the game.', warn: true, experimental: true });
      else notes.push({ text: m.from !== undefined ? 'Looks and behaves as it does in the level it comes from.' : 'Looks and behaves like the room’s first object of this type.' });
      break;
    case 'monkey':
      notes.push({ text: m.addId ? 'Spawns on the nearest monkey path point. The stage’s monkey total follows automatically.' : 'Moving this point moves where the monkey spawns. Other monkeys’ paths may pass through it too.' });
      if (choices > 1) notes.push({ text: `This is one monkey with ${choices} places to start. The game picks one at random, so the others are shown see-through.` });
      break;
  }
  if (m.motion?.how === 'path' || m.motion?.how === 'circle') notes.push({ text: `The see-through picture shows how it moves. Drag the ${m.motion.how === 'path' ? 'purple ball' : 'white ball, the middle of the circle,'} to where ${m.motion.how === 'path' ? 'it should go' : 'you want it'}${m.motion.how === 'circle' ? '' : ', and the green arrow for up and down'}.` });
  if (m.motion?.how === 'fall') notes.push({ text: 'The see-through picture shows how it falls. In the game it lies down on the first ground below.' });
  notes.push({ text: m.sky ? 'Pick another one under Sky & Ground.' : 'Drag it in the level to move it (hold Shift for up and down), or type a position.' });
  if (m.kind === 'volume' && m.addId) notes.push({ text: 'Drag the yellow handles to change its size.' });
  if (m.bar && m.addId) notes.push({ text: 'Drag a yellow handle to make it longer or shorter; R turns it.' });
  return <>{notes.map((n) => <div key={n.text} className={`note ${n.warn ? 'warn' : ''}`}>{n.text}{n.experimental && <span className="experimental">Experimental</span>}</div>)}</>;
}

const CATEGORY_ICON: Record<string, string> = {
  enemy: '👾', vehicle: '🚜', platform: '🟫', interactive: '⚙️', prop: '🌴', hazard: '💥', character: '🧍', effect: '✨', part: '🧩',
};

const PickRoom = () => <div className="asset-soon">Pick a room on the left to add things to it.</div>;

const COPY_NOTE = {
  elsewhere: 'Goes to a place of its own in the game.',
  untested: 'Copies have not been tried in the game yet.',
  noExtra: 'One more than the room came with can crash the game.',
};

/** One thing in the library: drag it into the level, or click it and then click in the level. */
function Card({ place, title, className = '', disabled, children }: { place: Placing; title: string; className?: string; disabled?: boolean; children: ReactNode }) {
  const active = useEditor((s) => s.placing !== null && JSON.stringify(s.placing) === JSON.stringify(place));
  const setPlacing = useEditor((s) => s.setPlacing);
  return (
    <button
      className={`asset-card ${className} ${active ? 'active' : ''}`}
      disabled={disabled}
      title={disabled ? title : `${title} Drag it into the level, or click it and then click in the level.`}
      onPointerDown={(e) => dragCard(e, place)}
      onClick={() => { if (cardClicked()) setPlacing(active ? null : place); }}
    >
      {children}
    </button>
  );
}

/** Without the remark in brackets, unless that is what tells it from others. */
function shortName(t: ObjectTypeInfo, all: ObjectTypeInfo[]): string {
  const plain = (n: string) => n.replace(/\s*\(.*\)$/, '');
  const remark = /\((.*)\)$/.exec(t.name)?.[1];
  return remark && all.some((o) => o.id !== t.id && plain(o.name) === plain(t.name)) ? `${plain(t.name)}: ${remark}` : plain(t.name);
}

/** The thing as it looks in the game; `instead` until its picture is drawn, and for things without a model. */
function ModelPicture({ model, from, instead }: { model: ModelId | undefined; from?: number; instead: ReactNode }) {
  const picture = useModelThumb(useObjectModel(model, from));
  return picture ? <img src={picture} alt="" draggable={false} /> : instead;
}

function ObjectCard({ type: t, from, full, blocked }: { type: ObjectTypeInfo; from?: number; full: boolean; blocked?: boolean }) {
  const game = useEditor((s) => s.game)!;
  return (
    <Card
      className="piece object"
      place={{ object: t.id, ...(from === undefined ? {} : { from }) }}
      disabled={full || blocked}
      title={full ? `This room already has ${game.maxObjectsPerArea} active objects.` : `${t.name}${from === undefined ? '' : `, from ${roomLabel(game, from)}`}${t.confidence === 'guess' ? ' (name is a guess)' : ''}.${t.copy === 'ok' ? '' : ` ${COPY_NOTE[t.copy]}`}`}
    >
      <ModelPicture model={t.id} from={from} instead={<span className="no-picture">{CATEGORY_ICON[t.category] ?? '■'}</span>} />
      <span className="asset-name">{shortName(t, game.objectTypes)}</span>
      {t.copy !== 'ok' && <span className="asset-flag" title={COPY_NOTE[t.copy]}>!</span>}
    </Card>
  );
}

/** Object types in the current room, and those of other levels that work here. */
function RoomObjects() {
  const game = useEditor((s) => s.game)!;
  const scene = useEditor((s) => s.scene);
  const visitors = useEditor((s) => s.visitors);
  const count = useEditor((s) => objectCount(s));
  const blocked = useEditor((s) => (s.game?.objectTypes ?? []).filter((t) => noExtra(s, t)).map((t) => t.id).join());
  const types = useMemo(() => {
    const ids = new Set((scene?.markers ?? []).filter((m) => m.kind === 'object').map((m) => m.objectType!));
    // Types without an entry are model parts of another object: nothing would appear.
    return game.objectTypes.filter((t) => t.spawned && ids.has(t.id));
  }, [scene, game]);
  if (!scene) return <PickRoom />;
  const full = count >= game.maxObjectsPerArea;
  const all = visitors.flatMap(({ type, from }) => { const t = game.objectTypes.find((x) => x.id === type); return t?.spawned ? [{ t, from }] : []; });
  // On new land, what the room had is brought back like the things of other levels.
  const own = all.filter((o) => o.from === scene.areaId), others = all.filter((o) => o.from !== scene.areaId);
  return (
    <>
      {own.length > 0 && <div className="asset-cat">Original room</div>}
      {own.map(({ t, from }) => <ObjectCard key={t.id} type={t} from={from} full={full} />)}
      {types.length > 0 && <div className="asset-cat">This room</div>}
      {types.map((t) => <ObjectCard key={t.id} type={t} full={full} blocked={blocked.split(',').includes(String(t.id))} />)}
      {others.length > 0 && <div className="asset-cat">Other levels</div>}
      {others.map(({ t, from }) => <ObjectCard key={t.id} type={t} from={from} full={full} />)}
      <div className="asset-soon">Some enemies live only in their own level: the game does not load their program anywhere else, so they are not offered here.</div>
    </>
  );
}

/** Wider than this it is part of the landscape, not something to place. */
const PIECE_MAX = 6144;

/** The scenery pieces of this room or of another one, one of each: solid ones first, then the ones that are for looks. */
function RoomScenery() {
  const own = useEditor((s) => s.scene);
  const from = useEditor((s) => s.libraryArea) ?? undefined;
  const library = useEditor((s) => s.library);
  const land = useEditor((s) => !!landIn(s.edits, s.areaId));
  const assets = useEditor((s) => (from === undefined ? undefined : s.assets[from]));
  const scene: AreaScene | null = from === undefined ? own : assets ? library : null;
  const pieces = useMemo(() => {
    const seen = new Set<string>();
    const travels = assets && new Set(assets.pieces.map((p) => p.index));
    return (scene?.markers ?? []).filter((m) => m.kind === 'geometry' && !m.sky && (!travels || travels.has(m.target.index))).sort((a, b) => Number(!!b.solid) - Number(!!a.solid)).filter((m) => {
      const k = String(m.advanced.Model);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [scene, assets]);
  const indices = useMemo(() => pieces.map((m) => m.target.index), [pieces]);
  const thumbs = usePieceThumbs(scene, indices);
  if (!own) return <PickRoom />;
  const width = (m: SceneMarker) => { const t = thumbs.get(m.target.index); return t ? Math.max(...t.size) : 0; };
  const usable = pieces.filter((m) => { const t = thumbs.get(m.target.index); return t && Math.max(t.size[0], t.size[2]) <= PIECE_MAX; }).sort((a, b) => width(a) - width(b));
  if (!usable.length) return <div className="asset-soon">{scene && (thumbs.size || !indices.length) ? (land ? 'Choose a level above to take scenery from.' : 'This room has no scenery to copy. Choose another level above, or build floors and steps from collision boxes.') : 'Drawing the pieces…'}</div>;
  const group = (title: string, list: typeof usable, tip: string) => list.length > 0 && (
    <>
      <div className="asset-cat">{title}</div>
      {list.map((m) => {
        const t = thumbs.get(m.target.index)!;
        return (
          <Card key={m.id} className="piece" place={{ scenery: m.target.index, ...(from === undefined ? {} : { from }) }} title={`${tip} ${Math.round(Math.max(t.size[0], t.size[2]))} wide, ${Math.round(t.size[1])} high.`}>
            <img src={t.url} alt="" draggable={false} />
            <span className="asset-name">Piece {m.target.index + 1}</span>
          </Card>
        );
      })}
    </>
  );
  return (
    <>
      {group('Moving', usable.filter((m) => m.motion ?? m.own), 'Moves by itself, as in its own level.')}
      {group('Solid', usable.filter((m) => m.solid && !m.motion && !m.own), 'Spike can stand on it.')}
      {group('Scenery', usable.filter((m) => !m.solid && !m.motion && !m.own), 'For looks; tick “Solid” in the Properties panel to make it firm.')}
    </>
  );
}

/** Which room the library shows. */
function LibraryPicker() {
  const game = useEditor((s) => s.game)!;
  const area = useEditor((s) => s.libraryArea);
  const here = useEditor((s) => s.areaId);
  const land = useEditor((s) => !!landIn(s.edits, s.areaId));
  const setLibrary = useEditor((s) => s.setLibrary);
  if (here === null) return null;
  return (
    <label className="library-picker">
      From
      <select className="chip" aria-label="Level to take things from" value={area ?? ''} onChange={(e) => { setLibrary(e.target.value === '' ? null : Number(e.target.value)); e.target.blur(); }}>
        <option value="">{land ? 'Choose a level…' : 'This room'}</option>
        {land && <option value={here}>This room, as it was</option>}
        {game.stages.map((st) => (
          <optgroup key={st.stageCode} label={stageTitle(st)}>
            {st.areas.filter((a) => a.id !== here).map((a) => <option key={a.id} value={a.id}>{roomLabel(game, a.id)}</option>)}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

/** Sky and ground from another level. */
function SkyAndGround() {
  const game = useEditor((s) => s.game);
  const areaId = useEditor((s) => s.areaId);
  const from = useEditor((s) => s.libraryArea);
  const assets = useEditor((s) => (from === null ? undefined : s.assets[from]));
  const look = useEditor((s) => (s.areaId === null ? undefined : s.edits[lookKey(s.areaId)] as LookEdit | undefined));
  // Rooms indoors have no ground to paint, unless they were flattened.
  const land = useEditor((s) => !!landIn(s.edits, s.areaId));
  const ground = useEditor((s) => !landIn(s.edits, s.areaId) && ((s.edits[`terrain:${s.areaId}`] as TerrainEdit | undefined)?.flatten !== undefined || !!s.scene?.batches.some((b) => b.key.startsWith('terrain'))));
  const setLook = useEditor((s) => s.setLook);
  const sky = useSkyThumb(assets?.sky && from !== null ? from : null);
  const [styles, setStyles] = useState<StyleColours[]>([]);
  useEffect(() => { window.aee.styleColours().then(setStyles, () => {}); }, []);
  if (areaId === null) return <PickRoom />;
  const noGround = land ? 'The ground of a random level belongs to its style. Choose another style in the Random Levels window.' : 'This room has no open ground: it stands on pieces of scenery.';
  const now = [look?.sky !== undefined && `the sky of ${stageLabel(game, look.sky)}`, look?.ground && `the ground of ${stageLabel(game, look.ground.from)}`].filter(Boolean).join(' and ');
  return (
    <>
      {from === null && <div className="asset-soon wide">{now ? `This room has ${now}. ` : ''}Choose a level above to see its sky and ground.</div>}
      {from !== null && !assets && <div className="asset-soon">Looking…</div>}
      {assets?.sky && (
        <>
          <div className="asset-cat">Sky</div>
          <button className={`asset-card piece ${look?.sky === from ? 'active' : ''}`} title="Click to give this room the same sky, background colour and haze." onClick={() => setLook({ sky: look?.sky === from ? undefined : from! })}>
            {sky ? <img src={sky} alt="" draggable={false} style={{ objectFit: 'cover', borderRadius: 6 }} /> : <span className="dim">Drawing…</span>}
            <span className="asset-name">Sky</span>
          </button>
        </>
      )}
      {!!assets?.grounds.length && (
        <>
          <div className="asset-cat">Ground</div>
          {assets.grounds.slice(0, 8).map((g) => {
            const on = look?.ground?.from === from && look.ground.look === g.look;
            return (
              <button key={g.look} className={`asset-card ${on ? 'active' : ''}`} disabled={!ground} title={ground ? 'Click to cover the ground of this room with it.' : noGround} onClick={() => setLook({ ground: on ? undefined : { from: from!, look: g.look } })}>
                <img src={g.png} alt="" draggable={false} className="ground-tile" />
                <span className="asset-name">Ground {g.look + 1}</span>
              </button>
            );
          })}
          {!ground && <div className="asset-soon">{noGround}</div>}
        </>
      )}
      {assets && !assets.sky && !assets.grounds.length && <div className="asset-soon">This room has no sky or open ground.</div>}
      {!land && styles.length > 0 && (
        <>
          <div className="asset-cat">Colours</div>
          <div className="style-cards">
            {styles.map((c) => (
              <button key={c.id} className={`style-card ${look?.colours === c.id ? 'active' : ''}`} aria-pressed={look?.colours === c.id} title={look?.colours === c.id ? 'Click to give the room its own colours back.' : `Click to paint this room like “${c.name}”. Its shape stays.`} onClick={() => setLook({ colours: look?.colours === c.id ? undefined : c.id })}>
                <span className="swatch">{[c.sky ?? c.second, c.rock, c.wall, c.ground].map((q, i) => <i key={i} style={{ background: q }} />)}</span>
                <span className="asset-name">{c.name}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {(now || look?.colours) && (
        <div className="look-now">
          {look?.sky !== undefined && <button className="small-btn" onClick={() => setLook({ sky: undefined })}>Original sky</button>}
          {look?.ground && <button className="small-btn" onClick={() => setLook({ ground: undefined })}>Original ground</button>}
          {look?.colours && <button className="small-btn" onClick={() => setLook({ colours: undefined })}>Original colours</button>}
        </div>
      )}
    </>
  );
}

const BOX_CARDS: { surface: SurfaceName; label: string; color: string; tip: string }[] = [
  { surface: 'solid', label: 'Solid box', color: '#ff9640', tip: 'An invisible block Spike can stand on and bump into.' },
  { surface: 'slippery', label: 'Slippery box', color: '#50dcff', tip: 'Like ice: Spike speeds up slowly and glides to a stop.' },
  { surface: 'damage', label: 'Damage box', color: '#ff3b4e', tip: 'Hurts Spike on touch: it costs a cookie.' },
  { surface: 'pit', label: 'Pit box', color: '#9b1020', tip: 'Touching it costs a life and puts Spike back at the start of the room.' },
];

const BAR_NAMES: Record<BarLook, string> = { steel: 'Steel bar', wood: 'Wooden bar', bamboo: 'Bamboo bar', stripes: 'Striped bar', hidden: 'Invisible bar' };
const BAR_WAYS = ['Along X', 'Between X and Z', 'Along Z', 'Between Z and −X'];

/** Invisible collision boxes for building floors, walls and steps. */
function BuildingBlocks() {
  const areaId = useEditor((s) => s.areaId);
  if (areaId === null) return <PickRoom />;
  return (
    <>
      <div className="asset-cat">Boxes</div>
      {BOX_CARDS.map((c) => (
        <Card key={c.surface} place={{ box: c.surface }} title={c.tip}>
          <span className="box-icon" style={{ background: c.color }} />
          <span className="asset-name">{c.label}</span>
        </Card>
      ))}
      <div className="asset-cat">Bars</div>
      {BAR_LOOKS.map((look) => (
        <Card key={look} className="piece" place={{ bar: look }} title={`${look === 'hidden' ? 'Lay it along a beam or a pipe that is already there.' : 'Spike hangs from it and climbs along it.'}`}>
          {look === 'hidden' ? <span className="box-icon bar-icon" /> : <BarPicture look={look} />}
          <span className="asset-name">{BAR_NAMES[look]}</span>
        </Card>
      ))}
      <div className="asset-soon wide">Boxes are invisible in the game: use them for floors, walls and steps, or to make scenery firm. Spike jumps at a bar to hang on and climbs along it. Yellow handles change the size of a selected box or bar.</div>
    </>
  );
}

function BarPicture({ look }: { look: BarLook }) {
  const picture = useModelThumb(barSample(look));
  return picture ? <img src={picture} alt="" draggable={false} /> : <span className="no-picture">━</span>;
}

function BarFields({ id, bar }: { id: string; bar: NonNullable<SceneMarker['bar']> }) {
  const set = useEditor((s) => s.setBar);
  return (
    <>
      <div className="prop"><span className="prop-label">Length</span><NumberField label="Length" step={64} min={BAR_LENGTH[0]} max={BAR_LENGTH[1]} value={bar.length} onCommit={(length) => set(id, { length })} /></div>
      <div className="prop">
        <span className="prop-label">Direction</span>
        <select className="chip" aria-label="Direction" value={bar.turn & 3} onChange={(e) => set(id, { turn: Number(e.target.value) }, 'Rotate bar')}>{BAR_WAYS.map((name, k) => <option key={k} value={k}>{name}</option>)}</select>
      </div>
      <div className="prop">
        <span className="prop-label">Look</span>
        <select className="chip" aria-label="Look" value={bar.look} onChange={(e) => set(id, { look: e.target.value as BarLook })}>{BAR_LOOKS.map((l) => <option key={l} value={l}>{BAR_NAMES[l].replace(/ bar$/, '')}</option>)}</select>
      </div>
    </>
  );
}

function BoxFields({ id, area }: { id: string; area: number }) {
  const e = useEditor((s) => s.edits[`add:${area}:volume:${id}`] as AddVolumeEdit | undefined);
  const setBox = useEditor((s) => s.setBox);
  if (!e) return null;
  const [hx, h, hz] = e.size;
  const field = (label: string, value: number, make: (n: number) => Vec3) => (
    <label className="axis">
      <span>{label}</span>
      <NumberField label={label} step={64} min={32} max={16384} value={value} onCommit={(n) => setBox(id, { size: make(n) })} />
    </label>
  );
  return (
    <>
      <div className="axes">
        {field('Width', hx * 2, (n) => [n / 2, h, hz])}
        {field('Tall', h, (n) => [hx, n, hz])}
        {field('Depth', hz * 2, (n) => [hx, h, n / 2])}
      </div>
      <div className="prop">
        <span className="prop-label">Surface</span>
        <select className="chip" value={e.surface} onChange={(ev) => setBox(id, { surface: ev.target.value as SurfaceName })}>
          <option value="solid">Solid</option>
          <option value="slippery">Slippery</option>
          <option value="damage">Damaging</option>
          <option value="pit">Pit / drown</option>
        </select>
      </div>
    </>
  );
}

/** Said about a room that has become a random level, and the way there for one that has not. */
function NewLand({ area }: { area: number }) {
  const land = useEditor((s) => landIn(s.edits, area));
  const open = useEditor((s) => s.setLandOpen), takeOut = useEditor((s) => s.takeLandOut), draw = useEditor((s) => s.setTool);
  if (!land) return <div className="row-buttons"><button className="small-btn" onClick={() => open('level')} title="Level → Random Level">Random level…</button></div>;
  return (
    <>
      <div className="note">🗺️ <b>{land.name}</b>: a random level. Everything on it can be moved, changed and deleted, and more can be added. Hills, walls and water can be drawn.</div>
      <div className="row-buttons">
        <button className="small-btn" onClick={() => draw('land')} title="Hills, walls, water, bridges… (3)">✏️ Draw land</button>
        <button className="small-btn" onClick={() => open('level')}>Another one…</button>
        <button className="small-btn" onClick={() => takeOut([area])} title="This room gets its original land back, without what was put on the new one">Take it out</button>
      </div>
    </>
  );
}

function FreshLevelButton() {
  const fresh = useEditor((s) => s.isFresh());
  const run = useEditor((s) => s.freshLevel);
  const invisibleFloor = useEditor((s) => (s.edits[`terrain:${s.areaId}`] as TerrainEdit | undefined)?.floor !== undefined);
  return fresh
    ? <div className="note">This room is a fresh level.{invisibleFloor && ' Its floor is solid but invisible in the game: add platforms so players can see where to walk.'}</div>
    : <button className="small-btn" onClick={run} title="Level → Create Fresh Level">Create fresh level…</button>;
}

function MonkeyFields({ marker: m }: { marker: SceneMarker }) {
  const game = useEditor((s) => s.game);
  const setText = useEditor((s) => s.setMonkeyText);
  return (
    <>
      {m.text && (
        <>
          <div className="prop">
            <span className="prop-label">Name</span>
            <TextField label="Name" maxLength={game?.monkeyNameMax} value={m.text.name} onCommit={(t) => setText(m, 'name', t)} />
          </div>
          <div className="prop">
            <span className="prop-label">About</span>
            <TextField label="About" maxLength={game?.monkeyDescMax} value={m.text.description} onCommit={(t) => setText(m, 'description', t)} />
          </div>
        </>
      )}
      <MonkeyDressFields marker={m} />
    </>
  );
}

const CLOTHES: Record<MonkeyClothes, { label: string; color: string }> = {
  yellow: { label: 'Yellow', color: '#f0d23c' },
  turquoise: { label: 'Light blue', color: '#7fd8e6' },
  white: { label: 'White', color: '#f2f2f2' },
  blue: { label: 'Blue', color: '#3355cc' },
  red: { label: 'Red', color: '#d0302c' },
  green: { label: 'Green', color: '#35a04a' },
  black: { label: 'Black', color: '#3a3a42' },
};
const GEAR: { id: MonkeyGear; label: string; tip: string }[] = [
  { id: 'gun', label: 'Gun', tip: 'Shoots at Spike when he is fairly near.' },
  { id: 'missiles', label: 'Missiles', tip: 'A launcher on its back, for near and far.' },
  { id: 'raygun', label: 'Ray gun', tip: 'Shoots from far away, but not often.' },
];
const gearNames = (gear: MonkeyGear[]) => GEAR.filter((g) => gear.includes(g.id)).map((g) => g.label.toLowerCase()).join(' and ');

/** What a monkey wears and carries, and its temper. */
function MonkeyDressFields({ marker: m }: { marker: SceneMarker }) {
  const game = useEditor((s) => s.game);
  const dress = useEditor((s) => s.dressMonkey);
  const now = m.dress;
  if (!now) return m.text ? null : <p className="dim prop-note">The runners in the stadium have only one look.</p>;
  const usual = (c: MonkeyClothes) => gearNames(game?.monkeyClothes.find((x) => x.id === c)?.gear ?? []);
  return (
    <>
      <div className="prop">
        <span className="prop-label">Clothes</span>
        <span className="swatches" role="radiogroup" aria-label="Clothes">
          {(Object.keys(CLOTHES) as MonkeyClothes[]).map((c) => (
            <button
              key={c} role="radio" aria-checked={now.clothes === c} aria-label={CLOTHES[c].label} className={`swatch ${now.clothes === c ? 'on' : ''}`} style={{ background: CLOTHES[c].color }}
              title={`${CLOTHES[c].label}${usual(c) ? `: usually with ${usual(c)}` : ''}`} onClick={() => dress(m, { clothes: c })}
            />
          ))}
        </span>
      </div>
      <div className="prop">
        <span className="prop-label">Carries</span>
        <span className="swatches" role="group" aria-label="Carries">
          {GEAR.map((g) => {
            const on = now.gear.includes(g.id);
            return (
              <button key={g.id} aria-pressed={on} className={`chip gear ${on ? 'on' : ''}`} title={g.tip} onClick={() => dress(m, { gear: GEAR.map((x) => x.id).filter((x) => (x === g.id) !== now.gear.includes(x)) })}>
                {g.label}
              </button>
            );
          })}
        </span>
      </div>
      {TEMPER.map((t) => <TemperField key={`${m.id} ${t.id}`} marker={m} {...t} />)}
      <p className="dim prop-note">Each colour has its face and usual temper, as in the original game. In the game, the Monkey Radar shows the temper as bars.</p>
    </>
  );
}

const TEMPER: { id: MonkeyTrait; label: string; steps: string[] }[] = [
  { id: 'speed', label: 'Speed', steps: ['', 'slow', 'brisk', 'quick', 'fast', 'very fast'] },
  { id: 'attack', label: 'Attack', steps: ['never', 'rarely', 'sometimes', 'often', 'very often', 'nonstop'] },
  { id: 'alert', label: 'Alertness', steps: ['oblivious', 'dreamy', 'awake', 'watchful', 'sharp', 'eagle-eyed'] },
];

/** One side of a monkey's temper. While the slider is being dragged only the number moves; letting go is one change. */
function TemperField({ marker: m, id, label, steps }: { marker: SceneMarker } & (typeof TEMPER)[number]) {
  const range = useEditor((s) => s.game?.monkeyTemper[id]);
  const dress = useEditor((s) => s.dressMonkey);
  const now = m.dress?.temper[id] ?? 1;
  const [held, hold] = useState<number | null>(null);
  const shown = held ?? now;
  const letGo = () => {
    if (held !== null && held !== now) dress(m, { temper: { [id]: held } });
    hold(null);
  };
  return (
    <div className="prop temper">
      <span className="prop-label">{label}</span>
      <input type="range" aria-label={label} aria-valuetext={`${shown}, ${steps[shown]}`} min={range?.min} max={range?.max} step={1} value={shown} onChange={(ev) => hold(Number(ev.target.value))} onPointerUp={letGo} onKeyUp={letGo} onBlur={letGo} />
      <span className="temper-word">{steps[shown] ?? shown}</span>
    </div>
  );
}

function StageRules({ stage }: { stage: StageSummary }) {
  const required = useEditor((s) => s.stageRequired(stage.stageNumber));
  const edited = useEditor((s) => (s.edits[`stage:${stage.stageNumber}`] as StageEdit | undefined)?.required !== undefined);
  const name = useEditor((s) => newLevelName(s.edits, stage)), rename = useEditor((s) => s.setLevelName), max = useEditor((s) => s.game?.titleMax);
  const setRequired = useEditor((s) => s.setStageRequired);
  const total = useEditor((s) => stageMonkeys(s.game, s.edits, stage.stageNumber));
  return (
    <div className="prop-group">
      <div className="prop-group-title">{stage.title ? 'Level' : `${stage.name ?? 'Stage'} rules`}</div>
      {stage.title && (
        <div className="prop">
          <span className="prop-label">Name</span>
          <span className="prop-value" title="Shown in the Time Station and on the Status page. Empty it for the original name.">
            <TextField label="Level name" maxLength={max} value={name ?? stage.title.text} onCommit={(t) => rename(stage.stageNumber, t)} />
          </span>
        </div>
      )}
      {required !== undefined && <div className="prop">
        <span className="prop-label">Monkeys to catch</span>
        <span className="prop-value nowrap" title="How many monkeys must be caught to clear the stage">
          <NumberField label="Monkeys to catch" min={0} max={total} value={required ?? 0} onCommit={(n) => setRequired(stage.stageNumber, n)} /> of {total}
        </span>
      </div>}
      {edited && <div className="note">Changed: the stage clears after this many catches.</div>}
    </div>
  );
}

function Prop({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="prop">
      <span className="prop-label">{label}</span>
      <span className={`prop-value ${mono ? 'mono' : ''}`}>{value}</span>
    </div>
  );
}

const TOOLS: { key: Tool; label: string; icon: string; shortcut: string }[] = [
  { key: 'select', label: 'Select', icon: '⬚', shortcut: '1' },
  { key: 'move', label: 'Move', icon: '✥', shortcut: '2' },
  { key: 'land', label: 'Land', icon: '⛰', shortcut: '3' },
];

/** The arrow of the undo and (turned over) redo buttons. */
function TurnArrow({ flip }: { flip?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block', transform: flip ? 'scaleX(-1)' : undefined }} aria-hidden>
      <path d="M6.5 3 L3 6.5 L6.5 10 M3.5 6.5 H10.5 A4.2 4.2 0 0 1 10.5 15 H7" />
    </svg>
  );
}

export function Toolbar() {
  const { tool, setTool, snap, toggleSnap, gridSize, setGridSize, layers, toggleLayer, undoStack, redoStack, undo, redo, game } = useEditor();
  const [showLayers, setShowLayers] = useState(false);
  return (
    <header className="toolbar">
      <div className="brand">
        <span className="brand-mark">🐒</span>
        <span className="brand-name">Ape Escape <b>Editor</b></span>
      </div>
      {game && (
        <>
          <div className="tool-group">
            {TOOLS.map((t) => (
              <button key={t.key} className={`tool ${tool === t.key ? 'active' : ''}`} title={`${t.label} (${t.shortcut})`} onClick={() => setTool(t.key)}>
                <span className="tool-icon">{t.icon}</span> {t.label}
              </button>
            ))}
          </div>
          <div className="tool-group">
            <button className="tool" title={undoStack.length ? `Undo: ${undoStack.at(-1)!.label} (${shortcut('Z')})` : 'Nothing to undo'} disabled={!undoStack.length} onClick={undo} aria-label="Undo"><TurnArrow /></button>
            <button className="tool" title={redoStack.length ? `Redo: ${redoStack.at(-1)!.label} (${shortcut('Z', true)})` : 'Nothing to redo'} disabled={!redoStack.length} onClick={redo} aria-label="Redo"><TurnArrow flip /></button>
          </div>
          <div className="tool-group">
            <button className={`chip ${snap ? 'on' : ''}`} onClick={toggleSnap} title="Snap moves to the grid">Snap</button>
            <select className="chip" value={gridSize} onChange={(e) => { setGridSize(Number(e.target.value)); e.target.blur(); }} title="Grid size">
              {[64, 128, 256, 512, 1024].map((n) => <option key={n} value={n}>Grid {n}</option>)}
            </select>
            <div className="dropdown">
              <button className="chip" onClick={() => setShowLayers((v) => !v)}>View ▾</button>
              {showLayers && (
                <div className="dropdown-menu" onMouseLeave={() => setShowLayers(false)}>
                  {LAYERS.map((l) => (
                    <label key={l.key} className="check">
                      <input type="checkbox" checked={layers[l.key]} onChange={() => toggleLayer(l.key)} />
                      {l.label}
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="spacer" />
          <BuildButtons />
        </>
      )}
    </header>
  );
}

export function AssetBar() {
  const game = useEditor((s) => s.game);
  const areaId = useEditor((s) => s.areaId);
  const tab = useEditor((s) => s.assetTab);
  const setTab = useEditor((s) => s.setAssetTab);
  const library = useEditor((s) => s.libraryArea);
  const items = useEditor(itemCount);
  const objects = useEditor(objectCount);
  if (!game) return null;
  return (
    <section className="assetbar">
      <div className="asset-tabs">
        {ASSET_TABS.map((t) => (
          <button key={t.key} className={`asset-tab ${tab === t.key ? 'active' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
        {(tab === 'platforms' || tab === 'look') && <LibraryPicker />}
        {areaId !== null && tab === 'things' && <span className="asset-count" title="Pickups in this room / most a room can hold">Pickups in room: {items} / {game.maxItemsPerArea}</span>}
        {areaId !== null && tab === 'objects' && <span className="asset-count" title="Active objects in this room / most a room can hold">Objects in room: {objects} / {game.maxObjectsPerArea}</span>}
      </div>
      {tab === 'textures' ? <TexturesTab /> : (
        // A mouse wheel scrolls the row sideways.
        <div className="asset-grid" key={`${tab}:${library}`} onWheel={(e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY; }}>
          {tab === 'things' ? <MonkeysAndPickups /> : tab === 'objects' ? <RoomObjects /> : tab === 'platforms' ? <RoomScenery /> : tab === 'look' ? <SkyAndGround /> : <BuildingBlocks />}
        </div>
      )}
    </section>
  );
}

const HINT_CARDS: { robot: HintRobotKind; tip: string }[] = [
  { robot: 'hint', tip: 'Talks when Spike comes near: write your own hint for the player.' },
  { robot: 'tip', tip: 'Talks when Spike touches it: for secrets and extra tips.' },
  { robot: 'gift', tip: 'Throws out three cookies each time Spike hits it.' },
];

function MonkeysAndPickups() {
  const game = useEditor((s) => s.game)!;
  const areaId = useEditor((s) => s.areaId);
  const count = useEditor((s) => itemCount(s));
  const monkeys = useEditor((s) => monkeyCount(s));
  const hints = useEditor(hintCount);
  const hasPaths = useEditor((s) => (s.scene?.navNodes.length ?? 0) > 0);
  const full = count >= game.maxItemsPerArea;
  const monkeysFull = monkeys >= game.maxMonkeysPerArea;
  const monkey = useEditor((s) => (s.scene?.markers.some((m) => m.kind === 'monkey') ? newMonkeyLook(s.scene) : undefined));
  return (
    <>
      <div className="asset-cat">Monkeys</div>
      <Card
        className="piece object"
        place="monkey"
        disabled={areaId === null || monkeysFull || !hasPaths}
        title={!hasPaths ? 'This room has no monkey paths.' : monkeysFull ? `This room already has ${game.maxMonkeysPerArea} monkeys.` : 'A monkey to catch. It spawns at the nearest path point.'}
      >
        <ModelPicture model={monkey} instead={<span className="no-picture">🐒</span>} />
        <span className="asset-name">Monkey <span className="dim">({monkeys}/{game.maxMonkeysPerArea})</span></span>
      </Card>
      <div className="asset-cat">Robots</div>
      {HINT_CARDS.map((c) => (
        <Card
          key={c.robot} className="piece object" place={{ hint: c.robot }}
          disabled={areaId === null || hints >= game.maxHintsPerArea}
          title={hints >= game.maxHintsPerArea ? `This room already has ${game.maxHintsPerArea} robots, the most the game has places for.` : c.tip}
        >
          <ModelPicture model={`robot-${c.robot}`} instead={<span className="no-picture">💬</span>} />
          <span className="asset-name">{HINT_NAME[c.robot].replace(' robot', '')} <span className="dim">({hints}/{game.maxHintsPerArea})</span></span>
        </Card>
      ))}
      <div className="asset-cat">Pickups</div>
      {game.itemTypes.map((t) => (
        <Card key={t.id} className="piece object" place={t.id} disabled={areaId === null || full} title={full ? 'This room is full. Delete a pickup to make space.' : t.description}>
          <ModelPicture model={`pickup${t.id}`} instead={<span className="no-picture">★</span>} />
          <span className="asset-name">{t.name}</span>
        </Card>
      ))}
    </>
  );
}

function TexturesTab() {
  const areaId = useEditor((s) => s.areaId);
  const textures = useEditor((s) => s.textures);
  const selected = useEditor((s) => s.selectedTexture);
  const select = useEditor((s) => s.selectTexture);
  const act = useEditor((s) => s.textureAction);
  const busy = useEditor((s) => s.textureBusy);
  const land = useEditor((s) => landIn(s.edits, s.areaId));
  if (areaId === null) return <div className="asset-grid"><div className="asset-soon">Pick a room to see its textures.</div></div>;
  if (land) return <div className="asset-grid"><div className="asset-soon wide">This random level borrows its ground, walls and trees from other rooms{WORLDS[land.theme] && ` (${WORLDS[land.theme].name.toLowerCase()})`}. Open one of those rooms to replace a texture.</div></div>;
  if (!textures) return <div className="asset-grid"><div className="asset-soon">Loading textures…</div></div>;
  const t = textures.find((x) => x.index === selected);
  return (
    <div className="asset-grid textures">
      <div className="texture-strip">
        {textures.map((x) => (
          <button key={x.index} className={`texture-card ${selected === x.index ? 'active' : ''}`} onClick={() => select(x.index)} title={`${x.width}×${x.height}, ${x.depth}-bit${x.usedBy ? `, used by ${x.usedBy} faces` : ''}`}>
            <img src={x.png} alt="" style={{ aspectRatio: `${x.width} / ${x.height}` }} />
            {x.replaced && <span className="texture-badge">Replaced</span>}
          </button>
        ))}
      </div>
      <div className="texture-side">
        {t ? (
          <>
            <div className="texture-title">Texture {t.index + 1}{t.replaced && <span className="experimental" style={{ marginLeft: 8 }}>Replaced</span>}</div>
            <div className="dim">{t.width}×{t.height} · {t.depth === 16 ? 'full colour' : `${t.depth === 4 ? 16 : 256}-colour palette`}{t.usedBy ? ` · ${t.usedBy} faces` : ''}</div>
            <div className="row-buttons">
              <button className="small-btn" disabled={busy} onClick={() => act('export', t.index)}>Export PNG…</button>
              <button className="small-btn" disabled={busy} onClick={() => act('replace', t.index)}>Replace…</button>
              {t.replaced && <button className="small-btn danger" disabled={busy} onClick={() => act('revert', t.index)}>Revert</button>}
            </div>
            <div className="note">Replacement images must be {t.width}×{t.height}{t.depth !== 16 ? ` and are reduced to ${t.depth === 4 ? 16 : 256} colours` : ''}. Transparent pixels stay transparent.</div>

          </>
        ) : <div className="asset-soon">Select a texture to export or replace it.</div>}
      </div>
    </div>
  );
}

function BuildButtons() {
  const building = useEditor((s) => s.building);
  const progress = useEditor((s) => (s.building ? s.loading?.label : undefined));
  const project = useEditor((s) => s.project);
  const saveFailed = useEditor((s) => s.saveFailed);
  const edits = useEditor((s) => s.edits);
  const buildGame = useEditor((s) => s.buildGame);
  const setMixOpen = useEditor((s) => s.setMixOpen);
  const setLandOpen = useEditor((s) => s.setLandOpen);
  const here = useEditor((s) => s.areaId);
  const mix = useMemo(() => mixOf(edits), [edits]);
  const n = useMemo(() => changeCount(edits), [edits]) - (mix?.changes ?? 0) + (project?.textures ?? 0);
  return (
    <div className="build-group">
      {project && (
        <span className={`project-name ${saveFailed ? 'bad' : 'dim'}`} title={`${project.dir}\nChanges are saved automatically.`}>
          {project.name}{saveFailed ? ' · not saved' : `${mix ? ' · mixed' : ''}${n ? ` · ${n} change${n === 1 ? '' : 's'}` : ''}`}
        </span>
      )}
      <button className="chip" disabled={!project || building} onClick={() => setLandOpen(here === null ? 'game' : 'level')} title="Grow completely new levels at random">🗺️ Random Levels</button>
      <button className="chip" disabled={!project || building} onClick={() => setMixOpen(true)} title={mix ? `Randomizer (mixed with ${mix.code})` : 'Shuffle monkeys, pickups, enemies and looks'}>🎲 Randomizer</button>
      <button className="chip" disabled={!project || building} onClick={() => buildGame(false)} title={`Build a modified copy of the game (${shortcut('B')})`}>Build</button>
      <button className="build-btn" disabled={!project || building} onClick={() => buildGame(true)} title={`Build and start it in your emulator (${shortcut('R')})`}>
        {building ? progress ?? 'Building…' : '▶ Build & Play'}
      </button>
    </div>
  );
}
