/** Where Spike comes into a room, and where he leaves it. */
import { useEffect, useMemo } from 'react';
import { Billboard, Html } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { SceneMarker, Vec3 } from '@shared/api';
import type { MouseRole } from './dragging';
import { GAME_TO_WORLD, MARKER_STYLE, WORLD_SCALE, toWorld } from './space';

/** Flat outline (game units) as a shape on the ground: x to the right, y ahead. */
const outline = (points: [number, number][]) => { const s = new THREE.Shape(); points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); return s; };

/** A ring around his feet with an arrow where he looks: wider than any monkey, so both can be seen and clicked in one place. */
const START_MARK = (() => {
  const ring = new THREE.Shape().absarc(0, 0, 230, 0, Math.PI * 2, false);
  ring.holes.push(new THREE.Path().absarc(0, 0, 180, 0, Math.PI * 2, true));
  return new THREE.ShapeGeometry([ring, outline([[-130, 270], [130, 270], [0, 430]])], 32);
})();

/** Above the ground by this much, which is seldom quite level. */
const LIFT = 32;

export function StartMark({ at, facing, selected, role, onClick }: { at: Vec3; facing: number; selected: boolean; role: MouseRole; onClick(e: ThreeEvent<MouseEvent>): void }) {
  return (
    <group position={toWorld([at[0], at[1] - LIFT, at[2]])} scale={GAME_TO_WORLD}>
      <group rotation={[0, (facing * Math.PI) / 180, 0]}>
        <mesh geometry={START_MARK} rotation={[Math.PI / 2, 0, 0]} userData={role} onClick={onClick} renderOrder={3}>
          <meshBasicMaterial color={selected ? '#ffffff' : MARKER_STYLE.start.color} side={THREE.DoubleSide} transparent opacity={0.85} depthWrite={false} />
        </mesh>
        {/* Where the ground is steeper than that. */}
        <mesh geometry={START_MARK} rotation={[Math.PI / 2, 0, 0]} raycast={() => null} renderOrder={3}>
          <meshBasicMaterial color={selected ? '#ffffff' : MARKER_STYLE.start.color} side={THREE.DoubleSide} transparent opacity={0.2} depthTest={false} depthWrite={false} />
        </mesh>
      </group>
    </group>
  );
}

/** A door with an arrow leading out of it. */
const EXIT_SIGN = new THREE.ShapeGeometry([
  outline([[-0.5, -0.6], [0.05, -0.6], [0.05, -0.45], [-0.35, -0.45], [-0.35, 0.45], [0.05, 0.45], [0.05, 0.6], [-0.5, 0.6]]),
  outline([[-0.2, -0.1], [0.25, -0.1], [0.25, -0.32], [0.65, 0], [0.25, 0.32], [0.25, 0.1], [-0.2, 0.1]]),
]);

/** An exit: the space in which the game sends Spike on. Exits that something in the level opens have only the sign. */
export function ExitGate({ m, at, selected, role, onClick }: { m: SceneMarker; at: Vec3; selected: boolean; role: MouseRole; onClick(e: ThreeEvent<MouseEvent>): void }) {
  const { reach } = m, size = reach?.map((v) => v * 2 * WORLD_SCALE);
  const key = size?.join();
  const shape = useMemo(() => {
    if (!size) return null;
    const body = size.length === 1 ? new THREE.SphereGeometry(size[0] / 2, 24, 16) : new THREE.BoxGeometry(...(size as Vec3));
    return { body, edges: size.length === 1 ? new THREE.WireframeGeometry(new THREE.SphereGeometry(size[0] / 2, 12, 8)) : new THREE.EdgesGeometry(body) };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { shape?.body.dispose(); shape?.edges.dispose(); }, [shape]);
  const color = selected ? '#ffffff' : MARKER_STYLE.exit.color;
  return (
    <group position={toWorld(at)}>
      {shape && (
        <>
          <mesh geometry={shape.body} userData={{ ...role, through: true } satisfies MouseRole} onClick={onClick} renderOrder={3}>
            <meshBasicMaterial color={MARKER_STYLE.exit.color} transparent opacity={selected ? 0.3 : 0.16} depthWrite={false} />
          </mesh>
          <lineSegments geometry={shape.edges} raycast={() => null}>
            <lineBasicMaterial color={color} />
          </lineSegments>
        </>
      )}
      <Billboard>
        <mesh geometry={EXIT_SIGN} userData={role} onClick={onClick} renderOrder={4}>
          <meshBasicMaterial color={color} side={THREE.DoubleSide} transparent depthWrite={false} />
        </mesh>
        {/* Exits often lie behind the dark end of a passage. */}
        <mesh geometry={EXIT_SIGN} raycast={() => null} renderOrder={4}>
          <meshBasicMaterial color={color} side={THREE.DoubleSide} transparent opacity={0.35} depthTest={false} depthWrite={false} />
        </mesh>
      </Billboard>
      {selected && (
        <Html position={[0, 1.4, 0]} center className="marker-label">
          <span>{MARKER_STYLE.exit.icon} {m.label}{m.props['Leads to'] ? ` → ${m.props['Leads to']}` : ''}</span>
        </Html>
      )}
    </group>
  );
}
