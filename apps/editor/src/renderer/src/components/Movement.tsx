/** What a platform does by itself: goes along a path, round in a circle, falls, or can be pushed. */
import type { ReactNode } from 'react';
import { DEFAULT_NEAR, MOTION_LIMITS, type CircleMotion, type FallMotion, type MotionStart, type OwnMotion, type PathMotion, motionProblem, roundTime, wayOf } from '@aee/core/src/game/motion';
import { barMotionLimits, barMotionProblem } from '@aee/core/src/game/bars';
import type { Motion, SceneMarker, Vec3 } from '@shared/api';
import { firstMotion, useEditor } from '../state/store';
import { NumberField } from './Fields';

const NAMES: Record<Motion['how'], string> = { own: 'As in the game', still: 'Stands still', path: 'Moves along a path', circle: 'Moves in a circle', fall: 'Falls', push: 'Can be pushed' };

/** Whether the panel has something to say about how it moves. Fixed walls of the original cannot move, but copies of them can. */
export const canMove = (m: SceneMarker) => (m.kind === 'geometry' && !m.sky && (!!m.addId || !!m.solid || !!m.motion || !!m.own || !!m.moves)) || (m.kind === 'volume' && !!m.addId && m.label !== 'Floor') || (m.kind === 'bar' && !!m.addId);

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="prop"><span className="prop-label">{label}</span>{children}</div>;
}
function Choice<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick(v: T): void }) {
  return (
    <Row label={label}>
      <select className="chip" aria-label={label} value={value} onChange={(e) => onPick(e.target.value as T)}>
        {options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
      </select>
    </Row>
  );
}
function Num({ label, unit, value, limits: [min, max], step, onCommit }: { label: string; unit?: string; value: number; limits: readonly [number, number]; step?: number; onCommit(n: number): void }) {
  return <Row label={label}><span className="with-unit"><NumberField label={label} value={value} min={min} max={max} step={step} onCommit={onCommit} />{unit && <span className="dim">{unit}</span>}</span></Row>;
}

const STARTS: [MotionStart, string][] = [['always', 'By itself'], ['step', 'When Spike steps on it'], ['near', 'When Spike comes near']];

export function MovementFields({ marker: m }: { marker: SceneMarker }) {
  const set = useEditor((s) => s.setMotion);
  const area = useEditor((s) => s.areaId);
  const changed = useEditor((s) => !m.addId && !!s.edits[`motion:${area}:instance:${m.target.index}`]);
  const motion = m.motion;
  if (m.moves === 'locked') return <><Row label="Movement"><span>The level's own</span></Row><div className="note">The program of this level moves it, so its movement cannot be changed. A copy of it stands still, and can be given a movement.</div></>;
  const solid = m.kind === 'volume' || !!m.solid;
  const how = motion?.how ?? (m.own || m.moves ? 'own' : 'still');
  const options: [Motion['how'], string][] = [
    ...(how === 'own' ? [['own', NAMES.own] as ['own', string]] : []), ['still', NAMES.still], ['path', NAMES.path], ['circle', NAMES.circle],
    ...((m.canFall || how === 'fall') ? [['fall', NAMES.fall] as ['fall', string]] : []), ...((m.canPush || how === 'push') ? [['push', NAMES.push] as ['push', string]] : []),
  ];
  const starts = STARTS.filter(([v]) => (m.bar ? v === 'always' : solid || v !== 'step'));
  const problem = motion && (m.bar ? barMotionProblem(motion) : motionProblem(motion));
  return (
    <div className="movement">
      <Choice label="Movement" value={how} options={options} onPick={(v) => { if (v !== 'own') set(m, firstMotion(v, solid)); }} />
      {motion?.how === 'path' && <PathFields m={m} motion={motion} starts={starts} />}
      {motion?.how === 'circle' && <CircleFields m={m} motion={motion} starts={starts} />}
      {motion?.how === 'fall' && <FallFields m={m} motion={motion} starts={starts} />}
      {motion?.how === 'push' && <div className="note">Spike pushes it by walking against it. It falls over edges, and is back in its place when he comes into the room again.</div>}
      {problem && <div className="note warn">{problem}</div>}
      {m.own && !motion && <OwnFields m={m} motion={m.own} starts={starts} />}
      {m.moves === 'own' && <div className="note">It turns where it is, as in the game. A copy of it stands still, but can be given another movement.</div>}
      {m.own && motion && <div className="note">It moves as in the game, where its speed or its rests differ from place to place: the numbers here are the average. They apply once you change the way, the speed or the rest.</div>}
      {changed && <div className="row-buttons"><button className="small-btn" onClick={() => set(m, undefined, 'Restore movement')} title="Let it move as in the original game">Original movement</button></div>}
    </div>
  );
}

interface Of<T> { m: SceneMarker; motion: T; starts: [MotionStart, string][] }

function StartFields<T extends PathMotion | CircleMotion | FallMotion | OwnMotion>({ m, motion, starts }: Of<T>) {
  const set = useEditor((s) => s.setMotion);
  if (starts.length < 2) return null;
  return (
    <>
      <Choice label="Starts" value={motion.start ?? 'always'} options={motion.how === 'fall' ? starts.filter(([v]) => v !== 'always') : starts} onPick={(start) => {
        // What starts it does not change how it goes.
        const { start: _, near: __, ...rest } = m.own ?? motion;
        set(m, { ...rest, ...(start === 'always' ? {} : { start }), ...(start === 'near' ? { near: motion.near ?? DEFAULT_NEAR } : {}) } as unknown as Motion);
      }} />
      {motion.start === 'near' && <Num label="How near" value={motion.near ?? DEFAULT_NEAR} limits={MOTION_LIMITS.near} step={100} onCommit={(near) => set(m, { ...(m.own ?? motion), near: Math.round(near) })} />}
    </>
  );
}

/** Where a new place goes: on in the same direction, or straight up. */
function nextStop(stops: Vec3[]): Vec3 {
  const [a, b] = [stops.at(-2) ?? [0, 0, 0], stops.at(-1) ?? [0, 0, 0]];
  return b.map((c, k) => Math.max(-30000, Math.min(30000, 2 * c - a[k]))) as Vec3;
}

function PathFields({ m, motion, starts }: Of<PathMotion>) {
  const set = useEditor((s) => s.setMotion);
  const put = (to: Partial<PathMotion>, label?: string) => set(m, { ...motion, ...to }, label);
  const { stops } = motion, far = Math.max(256, Math.round(Math.hypot(...(stops[0] ?? [0, -768, 0]))));
  const one = stops.length === 1;
  return (
    <>
      {one && (
        <div className="row-buttons">
          <button className="small-btn" onClick={() => put({ stops: [[0, -far, 0]] }, 'Change direction')} title="Straight up and back">Up</button>
          <button className="small-btn" onClick={() => put({ stops: [[far, 0, 0]] }, 'Change direction')} title="Along the red axis (X) and back">Along X</button>
          <button className="small-btn" onClick={() => put({ stops: [[0, 0, far]] }, 'Change direction')} title="Along the blue axis (Z) and back">Along Z</button>
        </div>
      )}
      {stops.map((s, k) => {
        const axis = (label: string, i: 0 | 1 | 2, sign: 1 | -1) => (
          <label className="axis"><span>{label}</span>
            <NumberField label={`Place ${k + 1}: ${label}`} value={s[i] * sign || 0} step={64} min={-30000} max={30000} onCommit={(n) => put({ stops: stops.map((o, j) => (j === k ? o.map((c, x) => (x === i ? Math.round(n) * sign : c)) as Vec3 : o)) })} />
          </label>
        );
        return (
          <div key={k} className="stop">
            <div className="stop-name"><span>{one ? 'Goes to' : `Place ${k + 1}`}</span>{!one && <button className="link-btn" onClick={() => put({ stops: stops.filter((_, j) => j !== k) }, 'Remove a place')} title="Leave this place out">Remove</button>}</div>
            <div className="axes">{axis('X', 0, 1)}{axis('Up', 1, -1)}{axis('Z', 2, 1)}</div>
          </div>
        );
      })}
      <div className="row-buttons"><button className="small-btn" disabled={stops.length >= MOTION_LIMITS.stops} onClick={() => put({ stops: [...stops, nextStop(stops)] }, 'Add a place')} title="Let it go on to another place">Add a place</button></div>
      <Choice label="Then" value={motion.back} options={[['same', 'Back the same way'], ...(one ? [] : [['straight', 'Straight to the start'] as ['straight', string]]), ...(m.bar ? [] : [['jump', 'Starts over at once'] as ['jump', string]])]} onPick={(back) => put({ back })} />
      <StartFields m={m} motion={motion} starts={starts} />
      <Num label="Speed" value={motion.speed} limits={MOTION_LIMITS.speed} step={50} onCommit={(speed) => put({ speed: Math.round(speed) })} />
      <Num label="Waits" unit="s" value={motion.wait} limits={MOTION_LIMITS.wait} step={0.5} onCommit={(wait) => put({ wait })} />
      <Row label="One round"><span>{Math.round(roundTime(m.own?.way ?? wayOf(motion)) * 10) / 10} seconds</span></Row>
    </>
  );
}

function OwnFields({ m, motion, starts }: Of<OwnMotion>) {
  return (
    <>
      <StartFields m={m} motion={motion} starts={starts} />
      <Row label="One round"><span>{Math.round(roundTime(motion.way) * 10) / 10} seconds</span></Row>
      <div className="note">It goes the winding way it has in the game. Choose “{NAMES.path}” to give it a new one.</div>
    </>
  );
}

function CircleFields({ m, motion, starts }: Of<CircleMotion>) {
  const share = useEditor((s) => s.shareCircle);
  const set = useEditor((s) => s.setMotion);
  const { centre: c, plane } = motion, radius = Math.round(plane === 'flat' ? Math.hypot(c[0], c[2]) : Math.hypot(...c));
  const put = (to: Partial<CircleMotion>) => set(m, { ...motion, ...to });
  return (
    <>
      {/* A wheel begins at its lowest point. */}
      <Choice label="Circle" value={plane} options={[['flat', 'Lies flat'], ['x', 'Stands along X'], ['z', 'Stands along Z']]} onPick={(p) => put({ plane: p, centre: p === 'flat' ? [radius, 0, 0] : [0, -radius, 0] })} />
      <Num label="Radius" value={radius} limits={[16, 16000]} step={64} onCommit={(r) => put({ centre: radius ? c.map((n) => Math.round((n * r) / radius)) as Vec3 : [r, 0, 0] })} />
      <Num label="One round" unit="s" value={motion.time} limits={m.bar ? barMotionLimits.time : MOTION_LIMITS.time} step={0.5} onCommit={(time) => put({ time })} />
      <label className="prop"><span className="prop-label">The other way round</span><input type="checkbox" checked={!!motion.reverse} onChange={(e) => put({ reverse: e.target.checked || undefined })} /></label>
      <StartFields m={m} motion={motion} starts={starts} />
      {m.addId && (
        <Row label="Add around the circle">
          <span className="with-unit">{[1, 2, 3].map((n) => <button key={n} className="small-btn" onClick={() => share(m, n + 1)} title={`Put ${n === 1 ? 'a copy' : `${n} copies`} on the same circle, all at equal distances`}>+{n}</button>)}</span>
        </Row>
      )}
    </>
  );
}

function FallFields({ m, motion, starts }: Of<FallMotion>) {
  const set = useEditor((s) => s.setMotion);
  return (
    <>
      <StartFields m={m} motion={motion} starts={starts} />
      {motion.start === 'step' && <Num label="Shakes first" unit="s" value={motion.delay} limits={MOTION_LIMITS.delay} step={0.1} onCommit={(delay) => set(m, { ...motion, delay })} />}
      <label className="prop"><span className="prop-label">Comes back later</span><input type="checkbox" checked={motion.back > 0} onChange={(e) => set(m, { ...motion, back: e.target.checked ? 4000 : 0 })} /></label>
      {motion.back > 0 && <Num label="Once Spike is this far" value={motion.back} limits={[500, MOTION_LIMITS.back[1]]} step={250} onCommit={(back) => set(m, { ...motion, back: Math.round(back) })} />}
    </>
  );
}
