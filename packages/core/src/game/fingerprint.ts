import { createHash } from 'node:crypto';
import * as fs from 'node:fs';

export interface KnownImage {
  title: string;
  serial: string;
  region: 'NTSC-U' | 'NTSC-J' | 'PAL';
  size: number;
  sha1: string;
  supported: boolean;
}

/** Images the editor knows. Only USA is supported until other versions are researched. */
export const KNOWN_IMAGES: KnownImage[] = [
  {
    title: 'Ape Escape (USA)',
    serial: 'SCUS-94423',
    region: 'NTSC-U',
    size: 432238800,
    sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc',
    supported: true,
  },
];

export interface Fingerprint {
  path: string;
  size: number;
  sha1: string;
  known?: KnownImage;
}

export function sha1File(path: string, onProgress?: (done: number, total: number) => void): string {
  const h = createHash('sha1');
  const fd = fs.openSync(path, 'r');
  const total = fs.fstatSync(fd).size;
  const buf = Buffer.allocUnsafe(8 << 20);
  let pos = 0;
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (!n) break;
      h.update(buf.subarray(0, n));
      pos += n;
      onProgress?.(pos, total);
    }
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

export function fingerprint(path: string, onProgress?: (done: number, total: number) => void): Fingerprint {
  const size = fs.statSync(path).size;
  const sha1 = sha1File(path, onProgress);
  return { path, size, sha1, known: KNOWN_IMAGES.find((k) => k.sha1 === sha1) };
}

/** Locate the .bin referenced by a .cue (single-file cues only). */
export function binFromCue(cuePath: string): string {
  const text = fs.readFileSync(cuePath, 'utf8');
  const m = /FILE\s+"([^"]+)"\s+BINARY/i.exec(text);
  if (!m) throw new Error('CUE sheet has no BINARY FILE entry');
  const tracks = text.match(/^\s*TRACK\s+/gim) ?? [];
  if (tracks.length !== 1) throw new Error(`Expected a single-track CUE, found ${tracks.length} tracks`);
  const dir = cuePath.replace(/[^/\\]+$/, '');
  return dir + m[1];
}
