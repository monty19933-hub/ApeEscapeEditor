import { useMemo } from 'react';
import { useGizmoContext } from '@react-three/drei';
import * as THREE from 'three';

/** Directions as the game counts them: X to the right, height up, Z away from a viewer facing north. */
const AXES: { label: string; color: string; dir: [number, number, number] }[] = [
  { label: 'X', color: '#ff5c5c', dir: [1, 0, 0] },
  { label: 'Y', color: '#7ee081', dir: [0, 1, 0] },
  { label: 'Z', color: '#4cc9f0', dir: [0, 0, -1] },
];

function dot(color: string, label?: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d')!;
  c.arc(32, 32, 18, 0, 2 * Math.PI);
  c.fillStyle = color;
  c.fill();
  if (label) {
    c.font = '700 20px Arial, sans-serif';
    c.textAlign = 'center';
    c.fillStyle = '#0f1324';
    c.fillText(label, 32, 39);
  }
  return new THREE.CanvasTexture(canvas);
}

/** The small compass in the corner. Click an end to look from there. */
export function AxisGizmo() {
  const { tweenCamera } = useGizmoContext();
  const heads = useMemo(() => AXES.flatMap((a) => [
    { key: a.label, at: a.dir, size: 1, map: dot(a.color, a.label), opacity: 1 },
    { key: `-${a.label}`, at: a.dir.map((v) => -v) as [number, number, number], size: 0.7, map: dot(a.color), opacity: 0.6 },
  ]), []);
  return (
    <group scale={40}>
      {AXES.map((a) => (
        <mesh key={a.label} position={a.dir.map((v) => v * 0.4) as [number, number, number]}>
          <boxGeometry args={a.dir.map((v) => (v ? 0.8 : 0.05)) as [number, number, number]} />
          <meshBasicMaterial color={a.color} toneMapped={false} />
        </mesh>
      ))}
      {heads.map((h) => (
        <sprite key={h.key} position={h.at} scale={h.size} onPointerDown={(e) => { e.stopPropagation(); tweenCamera(new THREE.Vector3(...h.at)); }}>
          <spriteMaterial map={h.map} alphaTest={0.3} opacity={h.opacity} transparent toneMapped={false} />
        </sprite>
      ))}
    </group>
  );
}
