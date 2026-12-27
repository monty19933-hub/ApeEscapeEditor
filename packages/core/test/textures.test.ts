import { describe, expect, it } from 'vitest';
import { BinImage } from '../src/disc/image.js';
import { findFile, readIso } from '../src/disc/iso9660.js';
import { Hed, readMember } from '../src/game/archive.js';
import { PsxExe } from '../src/game/exe.js';
import { readAreas } from '../src/game/areas.js';
import { MAGIC_RLE1, MAGIC_RLE2, buildRecord, parsePack, parsePackFull, rebuildPack, recordRgba, rle2Encode, setRecordFromRgba } from '../src/formats/texturePack.js';
import { SOURCE_BIN, haveSource, tempDir } from './fixture.js';

function open() {
  const img = new BinImage(SOURCE_BIN), hed = Hed.read(img), f = findFile(readIso(img), '/SCUS_944.23');
  const packs = [...new Set(readAreas(new PsxExe(img.read(f.lba, f.size))).map((a) => a.textureMember).filter((m): m is number => m !== undefined))];
  return { img, hed, packs };
}

describe.skipIf(!haveSource)('texture packs', () => {
  const { img, hed, packs } = haveSource ? open() : ({} as ReturnType<typeof open>);

  it('rebuilding an unchanged pack reproduces the member byte for byte', () => {
    for (const m of packs) {
      const orig = readMember(img, hed, m);
      const out = rebuildPack(orig, parsePack(orig));
      expect(Buffer.compare(Buffer.from(out), Buffer.from(orig)), `member ${m}`).toBe(0);
    }
  });

  it('re-encoding every record decodes back to the same pixels; RLE2 streams are byte-identical', () => {
    let rle2Same = 0, rle2Total = 0;
    for (const m of packs) {
      const orig = readMember(img, hed, m);
      for (const r of parsePack(orig)) {
        const bytes = buildRecord(r);
        const back = parsePack(bytes)[0];
        expect(Array.from(back.image.data)).toEqual(Array.from(r.image.data));
        if (r.magic === MAGIC_RLE2) {
          // The original tool left garbage in the 0–3 pad bytes after a stream; compare up to the stream end.
          rle2Total++;
          const pad = -(12 + rle2Encode(r.image.data).length) & 3;
          const n = bytes.length - pad;
          if (bytes.length === r.original.length && Buffer.compare(Buffer.from(bytes.subarray(0, n)), Buffer.from(r.original.subarray(0, n))) === 0) rle2Same++;
        }
      }
    }
    expect(rle2Total).toBeGreaterThan(1000);
    expect(rle2Same).toBe(rle2Total);
  });

  it('replacing one texture leaves the others verbatim and round-trips the pixels', () => {
    const orig = readMember(img, hed, 0x60);
    const recs = parsePack(orig);
    const t = recs[0];
    expect(t.magic).toBe(MAGIC_RLE2);
    const { w, h, rgba } = recordRgba(t);
    // Paint the top half with the texture's own first pixel colour (stays within 16 colours).
    const first = rgba.slice(0, 4);
    for (let y = 0; y < h / 2; y++) for (let x = 0; x < w; x++) rgba.set(first, (y * w + x) * 4);
    setRecordFromRgba(t, rgba);
    const out = rebuildPack(orig, recs);
    expect(out.length).toBe(orig.length);
    const again = parsePack(out);
    expect(again.length).toBe(recs.length);
    expect(Array.from(recordRgba(again[0]).rgba)).toEqual(Array.from(rgba));
    for (let i = 1; i < recs.length; i++) expect(Buffer.compare(Buffer.from(again[i].original), Buffer.from(recs[i].original)), `record ${i}`).toBe(0);
  });

  it('exposes overrun bytes for RLE1 records that read past their block', () => {
    let overruns = 0;
    for (const m of packs) {
      for (const r of parsePackFull(readMember(img, hed, m)).records) if (r.magic === MAGIC_RLE1 && r.overrun.length) overruns++;
    }
    expect(overruns).toBeGreaterThan(100);
  });
});

describe.skipIf(!haveSource)('texture replacement through a project', () => {
  const { img, hed } = haveSource ? open() : ({} as ReturnType<typeof open>);
  it('builds a pack with one PNG replaced and everything else verbatim', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { Project } = await import('../src/project/project.js');
    const { build, compileOverrides } = await import('../src/build/build.js');
    const { encodePng, decodePng } = await import('../src/project/textureEdits.js');
    const fp = { path: SOURCE_BIN, size: 432238800, sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc',
      known: { title: 'Ape Escape (USA)', serial: 'SCUS-94423', region: 'NTSC-U' as const, size: 432238800, sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc', supported: true } };
    const dir = tempDir();
    const p = Project.create(path.join(dir, 'T.aeproj'), 'T', SOURCE_BIN.replace(/\.bin$/, '.cue'), fp);
    const orig = readMember(img, hed, 0x60);
    const recs = parsePack(orig);
    const sky = recs[2]; // 8bpp 128x128 sky (the Phase 3 proof texture)
    const { w, h, rgba } = recordRgba(sky);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const stripe = ((x + y) >> 4) & 1;
      rgba[o] = 255; rgba[o + 1] = stripe ? 210 : 77; rgba[o + 2] = stripe ? 63 : 94; rgba[o + 3] = 255;
    }
    p.setTextureOverride(0x60, 2, encodePng(w, h, rgba));
    expect(p.textureOverrides()).toHaveLength(1);
    const outMap = compileOverrides(p, img, hed);
    const built = parsePack(outMap.get(0x60)!);
    expect(built).toHaveLength(recs.length);
    for (let i = 0; i < recs.length; i++) if (i !== 2) expect(Buffer.compare(Buffer.from(built[i].original), Buffer.from(recs[i].original)), `record ${i}`).toBe(0);
    // The palette is regenerated from the image, so the stripe colours survive (to 5 bits per channel).
    const got = recordRgba(built[2]).rgba;
    expect(Array.from(got.subarray(0, 3))).toEqual([255, 74, 90]);
    expect(Array.from(got.subarray((17 * w) * 4, (17 * w) * 4 + 3))).toEqual([255, 214, 57]);
    const r = build(p, { trustSource: true });
    expect(r.manifest.members.map((m) => m.index)).toEqual(['0x060']);
    expect(decodePng(encodePng(2, 1, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).rgba).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
  });
});
