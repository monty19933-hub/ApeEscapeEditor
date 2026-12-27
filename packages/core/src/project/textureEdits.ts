/**
 * Texture replacements: a project stores replacement images as PNG files under
 * textures/ plus textures.json listing which pack record each one replaces.
 * At build time the pack is rebuilt with the changed records re-encoded and
 * every other record copied verbatim (docs/re/textures.md).
 */
import { PNG } from 'pngjs';
import { PackRecord, parsePack, rebuildPack, recordRgba, setRecordFromRgba } from '../formats/texturePack.js';

export interface TextureOverride {
  /** KKIIDDZZ member holding the pack. */
  member: number;
  /** Record index within the pack. */
  record: number;
  /** PNG path relative to the project directory. */
  png: string;
}

export interface TexturesFile {
  format: 1;
  overrides: TextureOverride[];
}

export const textureKey = (o: Pick<TextureOverride, 'member' | 'record'>) => `${o.member}:${o.record}`;

export function decodePng(bytes: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const png = PNG.sync.read(Buffer.from(bytes));
  return { width: png.width, height: png.height, rgba: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length) };
}

export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba);
  return new Uint8Array(PNG.sync.write(png));
}

/** Apply PNG replacements to a texture pack member. */
export function applyTextureOverrides(original: Uint8Array, overrides: { record: number; png: Uint8Array }[]): Uint8Array {
  const records: PackRecord[] = parsePack(original);
  for (const o of overrides) {
    const r = records[o.record];
    if (!r) throw new Error(`Texture ${o.record} does not exist in this pack (it has ${records.length}).`);
    const img = decodePng(o.png);
    const { w, h } = recordRgba(r);
    if (img.width !== w || img.height !== h) throw new Error(`Replacement for texture ${o.record} must be ${w}×${h} pixels, not ${img.width}×${img.height}.`);
    setRecordFromRgba(r, img.rgba);
  }
  return rebuildPack(original, records);
}
