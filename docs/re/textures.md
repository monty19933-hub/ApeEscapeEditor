# Texture packs (TIM chains with RLE)

**C** = confirmed from code/bytes on this disc, **H** = hypothesis.
Tool: `research/textures.py` (decoder, encoder, rebuild, PNG/VRAM dump, survey).

## Loader (C)

`0x80068D10(pack)` walks a chain of TIM-like records and uploads each to VRAM. It is called by
the area loader (postprocess 1, pack staged at `0x80154000`) and once at boot for member `0x06`
(`0x800117C4..E0`). Callees:

| Addr | Role |
|---|---|
| `0x8002AE18(rect*, data*)` | LoadImage (debug string `LoadImage2`) |
| `0x800286CC(0)` | DrawSync(0) (H: libgpu name) |
| `0x80068F0C(src, size)` | RLE1 decoder → malloc'd buffer |
| `0x80068FBC(src, size)` | RLE2 decoder → malloc'd buffer |
| `0x8008C09C(size)` / `0x8008C064(p)` | malloc / free: 64 slots × 2048 B; on failure prints and halts (`0x8008C348`) |

## Record layout (C)

```
u32 magic   0x00000010 = plain TIM   0x00010010 = RLE1 TIM   0x00020010 = RLE2 TIM
u32 flags   pmode = flags & 0xF
[CLUT block, if pmode & 8]   u32 len; u16 x, y, w, h; u16 colors[w*h]      (never compressed)
image block                  u32 len; u16 x, y, w, h; payload
```
* Next block / record = current + (`len & ~3`). In all 7,385 records `len` is a multiple of 4
  and includes zero-or-garbage padding.
* Plain TIM: pmode 2 (16bpp, no CLUT), 8 (4bpp+CLUT) or 9 (8bpp+CLUT) accepted; anything else
  prints `Tim Pmode %d` and halts. RLE records: **only pmode 8 (4bpp)** accepted.
* **End of chain**: the first word that is not one of the three magics stops the walk
  (prints `%d TIMs`). Every pack ends with zero padding; no count/size header exists.
* Rects are in VRAM halfword units (4bpp: 4 px/halfword, 8bpp: 2). The upload size for RLE is
  `w*h*2` bytes. VRAM coordinates wrap (`x & 1023`, `y & 511`): member `0x71` has a record at
  y=12032/29648 and `0xDF` a CLUT at x=1023 (H: GPU wrap, matches hardware behaviour).
* CLUTs seen: 16×1 (most), 16×N (N = 2..21, multiple palettes in one block), 256×1 (8bpp).

## RLE decompression (C, from 0x80068F0C / 0x80068FBC)

Output is a nibble stream; nibble k is written to byte `k>>1`, **high nibble when k is even**
(opposite of PS1 4bpp pixel order, so `byte = first<<4 | second`). The loop condition
`(k>>1) < size` is checked **only between tokens**; a final token may write past the end.

```
RLE1 (magic 0x10010):            RLE2 (magic 0x20010):
while k/2 < size:                while k/2 < size:
  b = *src++                       b = *src++; hi = b>>4; lo = b&15
  emit (b>>4) x ((b&15)+1)         if hi != lo: emit hi, lo          # literal pair
                                   else:       emit hi x (*src++ + 2) # run 2..257
```

## Re-encoding (C, verified on all 138 packs / 7,385 records)

* **RLE2**: the encoder in `rle2_encode` reproduces the original stream **byte-for-byte for all
  3,373 RLE2 records**. Rules of the original tool: runs ≥2 → `(v*0x11, n-2)` capped at 257; a
  run may not absorb the final nibble unless it is exactly 2 long; a lone final nibble `v` is
  written as literal `(v, (v+1)&15)` (second nibble falls outside the buffer).
* **RLE1**: 458/712 streams identical. The rest differ only in the last 1–14 bytes: the original
  tool over-counts the final run (reads past its input), and in **200 records the stored `len`
  is shorter than the stream**, so the game's decoder reads the following record's header bytes
  (`10 00 0x 00 08 ...`) as its last token(s). The last few pixels of those textures are thus
  defined by the next header (H: original tool bug). Not reproducible from pixels alone.
* Padding bytes after a stream are often non-zero garbage (H: uninitialised tool buffer); never
  read by the game except via the RLE1 overrun above.
* Plain TIMs are stored verbatim.

**Rebuild strategy** (`rebuild_member`): unchanged records are copied verbatim, changed records
are re-encoded (self-contained streams, our RLE1/RLE2 never overrun). An unchanged RLE1 overrun
record is re-encoded automatically if the bytes after it change; its pixels stay identical.
Results: `textures.py roundtrip all` → for all 138 packs, verbatim rebuild == original member
bytes, and a full re-encode of every record yields an identical VRAM image (C).
`decode(encode(x)) == x` holds for every texture (C). Full re-encode grows a pack by 0–32 bytes and still fits every member;
all packs have slack in their last sector. Original tail data after the chain (members `0x0F`,
`0x54`) is preserved.

## Area 3 example (member 0x60) (C)

76 records (53 plain, 23 RLE2), chain end 0x2A8D4 of 0x2B000. Textures decode to recognisable
art (sky, cliffs, wood planks, stone, grass, the `工事中` sign, bird sprites). Area packs use
VRAM x ≥ 384 (H: left part is framebuffer); CLUTs mostly in the 16×1 strip at x=880/608/512,
y=168..255.

## Member classification (C unless noted; DAT indices 0x000–0x14A, BNS 0x180–0x1B0)

| Members | Kind |
|---|---|
| 96 members with postprocess 1 in area chains: `0x5A 0x5D 0x60 0x63 0x65 0x68 … 0x125, 0x137–0x149 (odd)` | Area texture packs (4bpp mostly, some 8bpp/16bpp; mix of plain/RLE1/RLE2) |
| `0x01 0x02 0x03 0x05 0x06 0x07` | single 4bpp TIM (0x06 uploaded at boot; H: fonts/HUD) |
| `0x0C 0x11 0x12 0x21 0x22` | single 16bpp image (0x0C = "work-in-progress demo" notice) |
| `0x10` (1×8bpp), `0x18` (19×8bpp), `0x20` (2×8bpp), `0x4B 0x4D` (6×8bpp), `0x23` (mixed) | plain TIM chains (H: menus/title/screens) |
| `0x04 0x09 0x17 0x24 0x28 0x2A 0x2C 0x36–0x42 even 0x44 0x4A 0x52 0x57 0x127 0x12A 0x12D 0x130 0x133` | multi-TIM packs not loaded by area chains (H: common/mode/minigame textures, loaded by overlays) |
| `0x08` | not a texture pack: small models that are always loaded (pickups at +0x8E18, monkeys' faces and weapons at +0xD788, `objects.md` §1.1). The mirror picture of chips and coins is always in video memory (texture page 0x3D, palette 0x7037, 64 × 64) |
| `0x0F` | 11 plain TIMs + trailing non-TIM data (`"000\n"`) |
| `0x54` (2.9 MB) | one 8bpp TIM then other data |
| `0x0D` | header `10 00 00 00 11 00 00 00` + offset table; **not** a pack (0x80068D10 would reject pmode 0x11). Format unknown |
| `0x55 0x56` | PS-X EXE |
| `0x180–0x1B0` (BNS) | MIPS code overlays |
| all others | non-texture (sound banks `SShd`, level data, tables, …); no embedded TIM chains found by signature scan |

Duplicates: `0x36=0x38=0x3A=0x3C=0x3E`, `0x63=0x127`, `0x7D=0x12D`; `/MINIGAME/MINI3/BANANA.TMS`
is identical to member `0x57`.

## Open questions

* Members 0x04 (used by objects) and 0x09 (monkeys' clothes, lamp and gear, button and pickup pictures) are in video memory in every room: models drawn with them look like in the game (C). Loader not traced.
* Who loads the other non-area packs (0x2A, …) and with which routine (same 0x80068D10?).
* Format of member 0x0D and the minigame `*TIM.BIN` / `*.GRD` files (not this format).
* Max pack size: limited by member sector count (in-place) and by RAM at 0x80154000 (level
  data is later loaded to the same address); decompressed RLE texture must fit the 128 KB
  slot allocator (largest in game: 32 KB) (H).
* Semantics of multi-row CLUTs and which texture uses which CLUT row (set by model/level data).


## Editor texture replacement (packages/core/src/formats/texturePack.ts, project/textureEdits.ts)

* `parsePackFull` keeps each record's original bytes and any RLE1 overrun bytes; `rebuildPack` copies unchanged records verbatim and re-encodes only changed ones (RLE1/RLE2/raw as the record was), re-encoding a verbatim RLE1 record if the bytes it overruns into changed. Unit tests: every area pack rebuilds byte-identically; every record re-encodes to the same pixels; RLE2 streams match the original tool byte for byte (the original left garbage in the 0–3 alignment pad bytes, which are not reproduced).
* `setRecordFromRgba` regenerates the record's palette from the image (median cut to 16 or 256 colours; alpha 0 → colour 0x0000, which the GPU treats as transparent) and writes it into the record's existing CLUT slot, so the VRAM layout does not change. Full-colour records take 15-bit colour directly.
* Projects store replacements as PNGs (`textures/0xMMM-R.png` + `textures.json`); the build applies them to the pack member in place (a pack must not outgrow its sectors — the build reports this).
* In-game: the Phase 3 sky replacement (same pack, same record, built by the research script) is proven. The editor path builds the same member; an in-game screenshot of an editor-made replacement is still to do (the screen was locked during this session's tests).
