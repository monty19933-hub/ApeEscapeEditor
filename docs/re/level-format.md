# Per-area level data format

Confidence tags: **C** = confirmed from code and/or bytes on this disc, **H** = hypothesis, **X** = external fact.
All offsets are file offsets in the level member unless they say RAM. The member is loaded verbatim at RAM `0x80154000` (see `00-disc-and-archive.md`). `G` = global struct `0x800F4350` (`0x800EC350+0x8000`). Game coordinates: s16/i32, **Y is negative-up**. One world unit = 1/4096 of a GTE unit. A 512-unit grid is used by the terrain and collision.

Parser and exporter: `research/level.py` (`parse_level(bytes)`, CLI `level.py AREA --out DIR --png`). All 101 areas that have a level member parse without errors. Polygon vertex indices are always in range.

## 1. File layout

| File offset | Size | Content | Consumer | Conf |
|---|---|---|---|---|
| `0x000` | 16 × 0x24 | Start points (§2) | `0x80010C3C` (copy), `0x80032BBC` (player init) | C |
| `0x240` | 4 + n×0x28 | u32 count + exit/trigger boxes (§3) | `0x80010D80`; `G+0x238/0x28C` | C |
| `0x4C4` | 10 × u32 | Section offsets (0 = absent) | `0x80031B60` | C |
| `0x504` | 10 × u32 | Section sizes in bytes; each section is 4-aligned and follows the previous one | – | C (sizes tile the file) |
| `0x800…` | – | Sections 0–9 | – | C |

### Section table (`0x4C4`)

| # | Magic | RAM pointer stored at | Meaning | Consumer(s) | Conf |
|---|---|---|---|---|---|
| 0 | `qsSS` at +0xC | copied into buffer `*(G+0x230)` | sound sequence (SEQ) data. Only some areas have it. Copied only if `0x80086F00(area,prev)` is true | `0x80031EC4` | C (purpose H) |
| 1 | – | – | always empty | – | C |
| 2 | – | `G+0x18C` | small table (0x0A–0x6C bytes), only in the first area of a stage | `0x80096838` | C ptr / H meaning |
| 3 | – | `G+0x194` ("s4") | **geometry block**: terrain, models, instances, collision (§4) | many | C |
| 4 | – | `G+0x21C/0x220/0x288` | area gimmicks (§7) | `0x8005B538`, `0x8005AB90` | C layout / H meaning |
| 5 | `CAM.` | `G+0x250` | camera zones (§8) | `0x80047754` | C (partial) |
| 6 | `.ITM` | `G+0x248` | item pickups (§8) | `0x80083470` | C |
| 7 | `.ZED` | `G+0x244` | object/enemy spawns (§8) | `0x800505C8` → `0x800508B8` | C |
| 8 | `0x11` | `G+0x240` | monkeys: profiles, spawn table, nav graph (§6) | `0x8003958C`, `0x8003A414` | C |
| 9 | `.EFF` | `G+0x24C` | effects (rare: areas 2, 0x17, 0x20) | – | not decoded |

Sections can be followed by zero padding, so `terrain_end != model_lib` in areas 0x1B and 0x3E.

## 2. Start points (`0x000`, 16 × 0x24, i32 each) — C

| Off | Field | Notes |
|---|---|---|
| +0x00 | x, y, z | player position. Entry index = `G+0x12A` (2nd arg of `0x80031B60`). Y is recomputed from the ground by `0x80043400` |
| +0x0C | 3 × i32 | low halves go to `G+0x258..0x25C`, the camera's position (C) |
| +0x18 | 3 × i32 | facing vector, 4096 = 1.0 (e.g. `(0,0,4096)`). Passed to `0x800301E0`. It is the direction Spike looks on arrival (C: agrees with the picture of the running game); the editor shows it |

Area 3, entry 0: pos `(3840,-1536,-7296)`.

## 3. Exits / triggers (`0x240`) — C layout, semantics confirmed by data

`u32 n`, then n × 0x28 bytes of i32: `type` (0 = sphere, 1 and 2 = box, 3 = shut until the room's program turns it into type 0, [story-events.md](story-events.md); type 2 takes a separate path when `G+0x120 == 0x11`), `x,y,z`, `w4` (1536/2048), `half_x,half_y,half_z`, **`to_area`**, **`to_start`**.
**The check, `0x80010D80`** — C (code; moving an exit is proven in-game). It is called in two ways:

* With 0: is Spike's distance to the exit's centre smaller than `w4`? Then the next room is loaded ahead.
* With 1: does he leave? Type 0: distance < `half_x`. Types 1, 2 (and 4): |x − px| < `half_x`, |y − py| < `half_y`, |z − pz| < `half_z`; the box is centred on the position. Type 3 never answers to a touch.

The editor draws the ball or box in this size.

Cross-check: area 3 exit → (4, 0). Area 4's start 0 lies next to its exit back to (3, 2), and area 3's start 2 lies next to the original exit.

## 4. Geometry block (section 3, "s4")

### 4.1 Header — C unless marked

| Off | Type | Meaning |
|---|---|---|
| +0x00 | u32 | flags: bit0 = terrain not drawn (`0x80043ADC`), bit1 = no terrain arrays (`0x800324AC`), bit2 tested by the renderer `0x80017024` (H: fog/lighting) |
| +0x04 | u32 | terrain block, **word** offset from s4 (always 0x33 → s4+0xCC) → `G+0x198` |
| +0x08 | u32 | model library, word offset → `G+0x224` |
| +0x0C | u32 | instance list, word offset → `G+0x228` (+4), count → `G+0x280` |
| +0x10 | u32 | collision sub-table, word offset (§5) |
| +0x14..0x1F | | unknown |
| +0x20 | u8×3 | background/fog colour → `0x800EBFBC` |
| +0x24 | u8×4 | colour passed to `0x8005E7EC` when u16 +0x2A ≠ 0 |
| +0x28/0x2C/0x2E | u16 | fog enable, near, far (`0x1000000/(far-near)`) — H names |
| +0x34 | 8 × u32 | typed records `type = w&0xFF`, `ptr = s4 + (w>>8)*4`, jump table `0x800A47F8` (§4.6) |

### 4.2 Terrain heightfield (s4+hdr[1]×4 → struct `0x800EBFA0`, built by `0x8003244C`, drawn by `0x80043A8C`) — C

| Part | Size | Meaning |
|---|---|---|
| u16 w, u16 h, u32 n | 8 | grid size in 512-unit cells, number of colours |
| cell words | w·h × u32 | bit0 = cell drawn; bit1 = textured; bit2 = split direction used when far away; bits3–6 = tile → tpage 0x18, CLUT `((idx+0xF0)<<6)|0x37`; bits7–9 = tile orientation via tables `0x800AEFE0` / `0x800AF020`; **bit 11 = hole** (C, in-game): no ground here, except for the triangles named by bits 12–14 (`0x80043400`: 0 none, 1 north and west, 2 north and east, 3 east and south, 4 west and south); 3,958 cells in eight rooms have it, nearly all with 0 and not drawn; bits 16–31 = surface attribute (§5.3) |
| colours | n × u32 | RGB (CC-lit per frame) |
| cell colour idx | w·h × 8 B | colour index per corner of the cell's two quads: bytes 0–3 = quad A (c00, c01, centre, c11), bytes 4–7 = quad B (c00, centre, c10, c11) |
| heights | ((w+1)(h+1) + w·h) × s16 | corner heights row-major `(w+1)` wide, then w·h cell-centre heights |

Corner (i,j) lies at `x = i·512 − w·256`, `z = j·512 − h·256` (C, from `0x80043C00`). The centre is at +256,+256. The game draws each cell as 4 triangles fanned around the centre (drawn in 2×2-cell blocks; per-block visibility bytes at `0x800EBFA0+0x18` come from `0x8007D0F0`). Indoor areas have flags bit1 set and no terrain: 29 rooms (0E 11 13 16 18 1C 24 27 28 29 2A 2C 2E 2F 30 31 37 41 43 46 49 4A 4B 4C 4D 50 52 53 56).

**Placeholder grounds**: 40 rooms do have a heightfield, but with a single black colour that is never shown. A fresh level there needs colours of its own. The loader finds the block only through header word +0x04, and header words +0x48…+0xC8 are zero in every room and not read by the main program, so the editor starts the block one word earlier, which makes room for a second colour without growing the file (`paintPlaceholderGround`). Moving the block to the end of the file would push 0x23 and 0x47 over the size limit.

The drawer works on blocks of 2 × 2 cells and finds their middles right only if width and depth are multiples of four; which cells it draws, and other rules for land of one's own: [land.md](land.md) §2.

### 4.3 Model library (`G+0x224`) — C

`u32 n`, `n × u32` word offsets relative to the library start. Each **model**:

| Off | Type | Meaning | Conf |
|---|---|---|---|
| +0x00 | u32 | flags: bits0–7 render type (dispatch `0x800A4550`); bits4–7 ≠ 0 ⇒ not a standard mesh (`0x80015C34` skips setup); bit12 transform into the scratchpad (`0x1F800080`) instead of `0x800E7D00`; bit20 colour animation; bit21 vertex animation (`0x800168C8`); bits24–27 passed to the draw; bits28–31 cull radius ×512 | C (bits), H (24–27) |
| +0x04 | u16 | colour frame count | C |
| +0x06 | u16 | vertex frame count (morph) | C |
| +0x0C | u16 | animation schedule, word offset (below) | C |
| +0x0E | u16 | colour count | C |
| +0x10 | u16 | vertex array, word offset | C |
| +0x12 | u16 | vertex count | C |
| +0x14 | u16 | polygon stream, word offset | C |
| +0x16 | u16 | number of 32-bit words of all polygons together: 7 for each with a texture, 4 for each without. +0x0C is always +0x14 + this + 1 (all 8,342 models of the rooms) | C |
| +0x18 | n × u32 | colours (RGB + pad) | C |

**Half-transparent polygons** — C (bits), G (picture). Bit 1 of the GPU code makes a polygon half transparent, bits 5–6 of its texture page say how: 0 = half and half (about 1,800 polygons in the rooms), 1 = added (about 8,400: water, light, ice), 2 = subtracted (20 in room 0x01, and 96 in the sky of 0x02), 3 = a quarter added (384, all in room 0x18). With a texture only the texels whose top bit is set are see-through; the others stay solid, also inside the same polygon. 70 such polygons have no texture. The editor draws each such polygon twice, once with its glass texels and once with the solid ones (`levelMesh.ts`, `decodePage`).

Vertex = `s16 x,y,z,pad` (8 bytes). With bit21 set there are `frames × nv` vertices; the exporter uses frame 0.

**Polygon stream** (`0x800180B8`): records grouped by GPU code in the fixed order FT3 `0x24`, FT4 `0x2C`, GT3 `0x34`, GT4 `0x3C`, F3 `0x20`, F4 `0x28`, G3 `0x30`, G4 `0x38`. A group ends at the first record of another code. The stream ends with 8 zero bytes (C, all models).

**Animated models** (flag bits 20/21, 96 on the disc): the schedule follows the polygons and is part of the model: u16 `n`, then `n + 1` × u16 (top 4 bits = frame, low 12 bits = blend towards the next frame, read at `0x80016920`), padded to 4 bytes. With this rule the size of all 9,377 models that have a neighbour equals the distance to the next one (C). A copy without its schedule plays whatever bytes come next, which looks like random colours.

| Off | Untextured (0x10 B) | Textured (0x1C B) |
|---|---|---|
| +0x00 | u24 flags (usually `0x000700`/`0x010700`, H; without texture `0x010400` in 2,259 polygons of code `0x38` and `0x000400` in 417) + u8 GPU code (bit0 raw texture, bit1 semi-transparent) | same |
| +0x04 | u16 v0,v1,v2,v3 (v3 unused for triangles) | same |
| +0x0C | u8 colour idx ×4 | u8 u0,v0, u16 CLUT |
| +0x10 | – | u8 u1,v1, u16 tpage |
| +0x14 | – | u8 u2,v2, u8 u3,v3 |
| +0x18 | – | u8 colour idx ×4 |

Quads use PS1 vertex order (0,1,2),(1,3,2), so the polygon ring order is 0,1,3,2.

**Flat colours** (C, in-game): without the shading bit (GPU code bit `0x10`: codes `0x20`, `0x24`, `0x28`, `0x2C`) only the **first** colour index counts, for the whole polygon. The other three are leftovers and differ from it in about 14,300 polygons on the disc.

Render types seen: 0 = static mesh. 4 and 5 = sky dome/backdrop at the origin (`0x80017094`). 3 = turned freely about Y: `0x80030890(param)`, `param` = angle 0…4095 (at most 0x20 per room, error "RT Model Over!!"). 8 = always faces the camera. Types 1, 7 and 0x10 have their own handlers and are not studied; type 1 can be copied to other rooms (import.md §2).

### 4.4 Instances (`G+0x228`) — C

`u32 n`, then n × 12 bytes: `u16 model`, `u16 param`, `s16 x,y,z`, `u16 unk`. `param` bits10–11 = rotation about Y in 90° steps. The world vertex is `pos + R(v)` with R0 `(x,y,z)`, R1 `(z,y,−x)`, R2 `(−x,y,−z)`, R3 `(−z,y,x)` (`0x80016294`). For type-3 models `param` is an angle (0…4095 = one turn). Runtime instance = 32 bytes at `*0x800B4D64` (`0x8003244C`). `+0x16` = zone mask from `0x8004626C(x,y,z)`.

### 4.5 Export check

`level.py` OBJ = instances + terrain, converted to `(x,−y,−z)/256` (handedness preserved). Faces are wound so that 505 of 655 strongly horizontal instance faces in area 3 face up. Materials are named `tpXXXX_clYYYY`, UVs are page-local `u/256`. Rendered PNGs of areas 1, 2, 3, 6, 0x14, 0x1D and 0x2D show coherent, connected levels. The terrain fills the floors between wall meshes. Markers (starts, items, objects, monkey nodes) sit on walkable surfaces, and collision cells line up with the wall geometry.

### 4.6 Typed records (s4+0x34)

| Type | Handler | Meaning | Conf |
|---|---|---|---|
| 0x08 | `0x80043380` | – | ptr C |
| 0x10 / 0x11 | `0x8007163C` / `0x80071694` → `0x80015AC0` | models of the talking hint robots / the cookie robot, bound to `0x800BBC54` / `0x800BBCC4` (§7.3) | C |
| 0x20 | `0x800690E8` | list of VRAM rectangles the game keeps copying: moving textures such as lava and water. Layout and rules: [import.md §1.1](import.md) | C |
| 0x30–0x32 | `0x8009B7C8/E4/F0` | – | ptr C |
| 0x40 / 0x41 | `0x8009B3CC(ptr,1/2)` | sets bit 1 or 2 in `0x800F5120` | C |

## 5. Collision (s4 + hdr[4]×4 sub-table)

The sub-table holds 5 u32 byte offsets (from the sub-table) plus `u16 w,h`. The parser at `0x80031FFC` stores:

| Block | → | Layout | Conf |
|---|---|---|---|
| A (off0) | `G+0x210` (cells), `G+0x2A0/2A4` (w,h), `G+0x2A8/2AC` = w·256, h·256 | `s16 w,h` + w·h × s16 head record index (−1 = empty) | C |
| B (off1) | `G+0x208` | `u16 n` + n × 20 B grid records (§5.1) | C |
| C (off2) | `G+0x20C`, count `G+0x284` | `u16 n` + n × 56 B free-placed volumes (§5.4) | C layout, partial fields |
| D (off3) | `G+0x214` | `u16 n` + n × 16 B keyframe nodes (§5.5) | C layout / H meaning |
| E (off4) | `G+0x218` | `u16 n` + n × 16 B event records (§5.5) | C layout / H meaning |

Cell lookup: `cx = (x + w·256)>>9`, `cz = (z + h·256)>>9`, head = A[cz·w+cx]. The grid origin equals the terrain's. `level.py`: `coll_surface()`, `surface_kind()`, `collision_tris(L)`, `render_collision_png(L, path)` (`level.py AREA --png` also writes `areaXX_collision.png`).

### 5.1 Block B record (20 B) — C

| Off | Type | Meaning |
|---|---|---|
| +0x00 | s16 | cx (cell column) |
| +0x02 | s16 | cy = vertical level. Cell floor is world y = −cy·512 (Y is negative-up) |
| +0x04 | s16 | cz |
| +0x06 | s16 | p0 = half extent in x (256 = whole cell) |
| +0x08 | s16 | p1 = height above the cell floor (512, 1024, … a record may span several levels) |
| +0x0A | s16 | p2 = half extent in z |
| +0x0C | u16 | **surface attribute word** (§5.3). Copied to the ground-info struct `0x1F8003F0+8` |
| +0x0E | u16 | copied to ground-info +0xA. Always 0 in all 55,494 records on the disc |
| +0x10 | s16 | next record of the same column (ascending cy), −1 = end |
| +0x12 | u8 | **shape type** → jump table `0x800AF180` (0x59 entries, 10 functions) |
| +0x13 | u8 | `class<<4 | rot<<2`. Redundant with the shape type (one value per shape on the disc, table below). `class` selects the wall/side-collision handler via table `0x800B20E0[word12>>12]` (`0x800735AC`, `0x80078D9C`) |

Ground query `0x8004D8C0(x, y, z)` (only caller `0x80043400`, the "ground height at" function used by player, monkeys, objects and items): walks the column, calls the shape function with cell-local coordinates (`lx = x + w·256 − cx·512 − 256`, same for z), takes `ground_y = −cy·512 − height`; a full-height hit (≥512) continues into the next record when it sits exactly on top. The result competes with block C volumes, runtime colliders (`0x800797F8`) and the terrain heightfield (§4.2). Output struct at scratchpad `0x1F8003F0`: `+0` source (−1 terrain, 0 grid, 1 block C), `+2` index, `+4` shape word, `+8` attribute, `+0xC/+0xE` slope x/z.

### 5.2 Shape types — C (maths), H (names)

`coll_surface(shape, (p0,p1,p2), lx, lz)` reproduces the height functions exactly: checked against an interpreter running the original MIPS functions for every (shape, params) combination of blocks B and C on the disc (1,425 combinations, 121,125 sample points, 0 mismatches). `lx, lz` are relative to the cell centre (−256…256) or, for block C, to the volume centre.

| Shape | Byte +0x13 | Function | Geometry (ground query) | Count on disc |
|---|---|---|---|---|
| 0x00 (0x01, 0x02, 0x36, 0x44, 0x4E, 0x4F) | 0x00 | `0x8004E33C` | box: `|lx|≤p0, |lz|≤p2` → height p1 | 44,919 |
| 0x3C / 0x3D / 0x3E / 0x3F | 0x00/04/08/0C | `0x8004E33C` | half box shifted to the −z / −x / +z / +x side (centre offset = p2 or p0) | 213/245/236/281 |
| 0x07–0x0A | 0x20–0x2C | `0x8004EA1C` | full ramp 0→512 rising towards +z, −x, −z, +x: `256 ± l` | 136/37/115/82 |
| 0x0B–0x12 | 0x20–0x2C | `0x8004ED30` | half ramps, two per direction (+z, −x, −z, +x): `128 + 256·k ± l/2` | 1,638 |
| 0x13–0x22 | 0x20–0x2C | `0x8004EE94` | quarter ramps, four per direction: `64 + 128·k ± l/4` | 170 |
| 0x23, 0x3B, 0x45 | 0x30 / 0x90 | `0x8004EC3C` | vertical cylinder, radius p0, height p1 (0x3B: thin pole, p0 = 64) | 104 / 16 |
| 0x24 / 0x25 | 0x30 | `0x8004EC3C` → `0x8004FFC8` | half-cylinder ("log") lying along x / z: `sqrt(r² − l²)` (block C only) | – |
| 0x26–0x29 | 0x40–0x4C | `0x8004F330` | diagonal half cell (triangular prism), height p1; solid side `lx+lz≥0`, `lx−lz≥0`, `−lx−lz≥0`, `lz−lx≥0` | 6,521 |
| 0x40–0x43 | 0x20–0x2C | `0x8004EA1C` | "ceiling ramp": answers only when the probe is below the sloped underside (2 records on disc) | 2 |
| 0x03–0x06, 0x2A–0x2D | 0x10–0x1C | `0x8004E444` | **ledge lines** through the cell centre (straight / L-shaped) | 31 |
| 0x2E–0x31, 0x32–0x35 | 0x60–0x6C, 0x70–0x7C | `0x8004E63C` | ledge lines on a cell edge (−z, −x, +z, +x) / on two edges (corner) | 613 / 33 |
| 0x37–0x3A | 0x80–0x8C | `0x8004E8F8` | ledge line on a cell diagonal | 99 |
| 0x4A–0x4D | – | `0x8004E444` | ledge anywhere in the cell (block C only) | – |
| 0x55–0x58 | – | `0x8004F000` | free-size ramp over the whole extent, 0→p1 towards +z, −x, −z, +x (flat p1 when p0 or p2 ≤ 64). Block C only | – |
| 0x59 | – | – | iron pole to climb, 64 × p1 × 64 (class 9). Spike climbs trunks (0x3B) as well: [gameplay-ram.md §7.3](gameplay-ram.md#73-how-far-spike-gets--g) (G) |
| 0x36, 0x44, 0x4E–0x51 in block C class 3 | – | `0x8004F438` (+ `0x8004FF20`) | circular wall: ring of radius p0, thickness max(64, 7.5 % of p0); 0x4E–0x51 keep one half (z<, x<, z>, x> centre) | – |
| 0x46–0x49, 0x53/0x54, 0x52 in block C class 3 | – | `0x8004F984`, `0x800500D8` | quarter-circle ramps (79 records), whole tubes (10 in the game's rooms, 19 on the whole disc), and a mark without collision: §5.4a | – |

**Ledge shapes are thin walls — C, in-game** (rooms `0B`, `0F`, `15`; an earlier version of this page called them "not floors or walls"). Spike stops 76 in front of the line and gets no further, from either side, so they are the game's **fences**: some 770 records in all rooms, nearly all with the attribute 0x4006. He can go over one where he can stand higher than its top (p1). The ground query still answers "no hit" for them unless `G+0x296 == 1`, a mode that only the routine at `0x80063FD0` sets (airborne probe in front of the player; H: grabbing an edge). `collision_tris` draws them as thin yellow strips. In `packages/core/src/game/footing.ts` they count as solid within 48 of the line. None of the 3,559 places that the Randomizer may give to a monkey lies behind one.

Open floors usually have no records: the floor is then the terrain heightfield, whose attribute is the high half of the terrain cell word (`0x80043520`).

### 5.3 Surface attribute word (record +0x0C, block C +0x14, terrain cell word >> 16) — C bits, H names

| Bits | Code evidence | Meaning | `surface_kind` |
|---|---|---|---|
| bit0 = 1 | `0x800624F4`: sub-type `(attr>>1)&7`. 0 → `0x8005E6F0(5)` + state 0x2D (H: instant fall/drown). 1/2/3 → `0x8005E6F0(1)` (damage) + rumble `0x80014168` + sound 0x34/0x33/0x35 | hazard floor | `hazard0…3` |
| bit0 = 0, bits1–3 = 0–5 | row of the 16-byte table `0x800AEF60` (acceleration/friction, max-slope values). 3 = the standard row; 4 and 5 have much lower acceleration values | walkable. 0x0006 is the default (95 % of records) | `solid` / `lowgrip` |
| bit0 = 0, bits1–3 = 6, 7 | `0x80062630`: slope vector ×56 is added to the player velocity (no table row) | slide surface (player slides downhill) | `slide` |
| 0x2000 | `0x80078DE8`: record skipped when the caller's mode argument is 2 | H | – |
| 0x4000 | `0x80064114`: the `G+0x296=1` probe result is rejected | H: no edge to grab here. Nearly all fences carry it (0x4006) and hold Spike all the same (G) | `nograb` |
| 0x8000 | `0x80079A28(shapeword, attr&0x8000)`: with `G+0x296 == 0` it makes ledge-class shapes solid for that query (fences without the bit hold Spike too, G); with `G+0x296 == 2` (set at `0x8005A280`, gimmick code) the record is ignored | H: invisible barrier. In area 2, 227 of 316 such records contain no render vertices (26 of 287 for the others) | `barrier` |

Attribute values on the disc: 0x0006 (default), 0x8000, 0x4006, 0xC000, 0x4000, 0x000C/0x000E (slide: areas 3, 0x13, 0x24, 0x32, 0x37 and terrain of 4, 6, 0xA, 0x4E…), 0x000A (areas 0x23, 0x32), 0x0005 (hazard2, area 0x27), terrain-only 0x0001 (hazard0, Frosty Retreat/Hot Springs) and 0x0003 (hazard1, Snowy Mammoth).

**For the editor:** slippery = **0x000A** (ice: table row 5, acceleration 4096 / friction 2048 against 16384 / 16384 for normal ground; proven in-game). 0x000C / 0x000E are for slopes: on a flat top Spike cannot move at all. Walkable = any box/ramp/prism with bit0 clear; wall = side faces of the same solids (there is no separate wall record: a tall box *is* the wall); water/pit/lava = bit0 set; slippery/slide = bits1–3 ≥ 4.

Sanity renders (left: render geometry, right: `collision_tris`, top-down and oblique): `collision-area02.png` (Primordial Ooze), `collision-area03.png` (Molten Lava 1), `collision-area04.png` (Molten Lava 2). The collision solids follow the walls, plateaus, ramps and tree trunks of the render mesh; `barrier` records ring the playable area; in area 4 the `slide` terrain cells are the crater slopes around the lava.

### 5.4 Block C: free-placed volumes and trigger zones (56 B) — C layout, fields as marked

Not bound to the grid. Tested by the ground query (`0x8004DC44`, function `0x8004DF38`) and the wall code (`0x80073310`) for every record whose zone mask matches and whose flag 0x8000 is clear.

| Off | Type | Meaning | Conf |
|---|---|---|---|
| +0x00 | s16×3 | x, y, z: centre in x/z, **y = bottom** (top = y − p1) | C |
| +0x06 | s16×3 | p0 half extent x (or radius), p1 height, p2 half extent z | C |
| +0x0C | s16 | runtime: passes since the last place ([moving-things.md](moving-things.md)); 0 in all 3,844 records | C |
| +0x0E | s16 | **geometry instance index** drawn for this volume, −1 = none. The instance position equals the volume position (±64) in 1,084 of 1,090 linked records | C |
| +0x10 | u16 | `shape | rot<<10 | class<<12` (same shape numbers as §5.2; class 0 box, 2 ramp, 3 cylinder, 4 prism, 9 pole; classes 1/3 also cover the block-C-only shapes 0x24/0x25, 0x46–0x54) | C |
| +0x12 | u16 | low byte = **kind**: 0 static, or falls (3,259), 1 can be pushed (3), 2 moves along a way (249), 3 goes round or turns (54), 9 **trigger zone** (226), 0x0A–0x0E others: all in [moving-things.md](moving-things.md). High byte for kind 9 = zone type: 1 water (105 zones, attribute 0), 4 (attribute 5: hazard2, e.g. the lava of area 4 and the hot metal of `3B`: it burns and flings Spike some 1,500 high, and he can steer while he flies, G), 5 (attribute 1: hazard0, 49 zones under pits), **2 conveyor belt** (9: `3C`, `3D`, `51`; G: carries Spike along by word 2 of its block E record each pass, 24 in `3D`, 16 in the others; he runs 30, and in the air it does not carry him), 3 (26: `0C`, `1D`, `35`, `43`; H: a current of air, also with word 2 as its strength, and in `1D` on and off), 0/8 (H) | C values / H names |
| +0x14 | u16 | surface attribute word (§5.3) | C |
| +0x16 | u16 | copied to ground-info +0xA. 0 in 3,575 records, otherwise 2–17 | ? |
| +0x18 | u16 | flags: 0x8000 = not a collider (all kind-9 zones), low four bits 1 stands still, 2 moves, 3 nothing; 0x0100 set by the "come near" event | C |
| +0x20 | u16 | zone mask, ANDed with `0x800889B4(x, z)` (0xFFFF = everywhere) | C |
| +0x22 | s16 | block D node index (where it is going), −1 = none. In range in all 282 uses | C |
| +0x24 | s16×3 | copy of the position: home, and while moving the place it comes from. **Not** for shapes 0x46–0x49 and 0x52, §5.4a | C |
| +0x2A | s16×3 | unit direction (−1/0/1) for zones with an event (H: flow/push direction) | H |
| +0x30 | s16 | first block E record, −1 = none (`0x8008B81C`). In range in all 86 uses | C |
| +0x32 | s16 | runtime: passes since the round began, or left to shake; set to −1 by `0x80073358` | C |

`level.py` parses these into `L["geometry"]["coll_blockC"]["records"]`; `collision_tris(L, include_disabled=True)` also returns the zones (`zone_water`, `zone_hazardN`, `zone`).

### 5.4a Curved ramps, tubes and marks — C (code, run against it, in-game), kind 14 as marked

**Quarter ramps 0x46–0x49** (ground `0x8004F984`, centre `0x8004FE48`, angle `0x8004FC8C`, walls `0x80076AC8`). A quarter of a ring that rises evenly with the angle. The words that are a copy of the position elsewhere mean something else here:

| Word | Meaning |
|---|---|
| p0 = p2 | half the outer radius (the box around the quarter) |
| p1 | height at the end of the quarter |
| +0x24 = +0x28 | half the **inner** radius |
| +0x26 | height at the beginning of the quarter |

| Shape | Centre of the circle | Angles (4096 = a full turn) |
|---|---|---|
| 0x46 | (x + p0, z + p2) | 0x800–0xC00 |
| 0x47 | (x + p0, z − p2) | 0x400–0x800 |
| 0x48 | (x − p0, z − p2) | 0–0x400 |
| 0x49 | (x − p0, z + p2) | 0xC00–0x1000 |

All 79 records have rotation 0, kind 0 and no linked scenery piece, so moving the position alone is right, and shifting +0x24 with it (as for all others) would bend the ramp.

**Tubes 0x53 (along x) and 0x54 (along z)** (ground `0x800500D8`, walls `0x80075A40`). A whole tube, not half a pipe: axis at the height of the position, radius `r` = p2 (0x53) or p0 (0x54), wall from r − 256 to r + 256, half length p0 or p2. One can stand inside and on top. They occur in the rooms 0x36, 0x37, 0x3B and 0x40.

**0x52, kind 14** (14 records, all with extents 64, 64, 64): no collision. It is a bar Spike hangs from, from the position to +0x24, which is its other end ([moving-things.md §5](moving-things.md)). Those in the rooms 0x2C and 0x52 move and have a scenery piece.

**Checks.** `packages/core/src/formats/collision.ts` against the game's own query `0x8004DF38`, run in an interpreter: 39,960 points on 404 records in all four directions, at most 2 units off on ramps and 8 on tubes; 12 points right on an edge hit in one and miss in the other. In the running game: Spike on a moved ramp in room 0x2A (4 of 4 places within 1 unit), inside and on top of turned tubes in 0x3B (12 of 12 within 1 unit) and in 0x37 (33 of 35 within 4 units). The two others are on *original* tubes of room 0x37, in their middle, and behave the same on the unmodified disc: Spike does not stay there. Why is open.

### 5.5 Blocks D and E — C

What the program does with them is in [moving-things.md](moving-things.md) §2 and §3; here is the layout.

**D** (16 B): `s16 x, y, z`, `s16 rx, ry, rz`, `s16 frames`, `s16 next`. Chains of places for moving volumes: the last node has frames = −1 and marks where a round begins, each of the others gives a place and the number of pairs of passes to reach it (kind 2 does not use the angles), `next` loops back (area 3: a platform moving between (−2176,−3968,−512) and (128,−4480,−512) in steps of 10–30; areas 0x49/0x4A: 1,405 and 1,290 nodes along the roller-coaster track). The event code can rewrite `next` (`0x8008B944`).

**E** (16 B): `s16 type` (< 8, jump table `0x800A62B0`, function `0x8008B80C`), `s16 arg`, `s16`, `s16`, `s16`, `s16`, `s16`, `s16 next` (−1 = end). 83 of 87 records are `{3, 90, speed, 0, −1, −1, −1, −1}` attached to zones that have a direction at +0x2A (a current, e.g. speed 48 in the river of area 3). Type 1 with arg 0x50 switches a D node's `next` to one of two values depending on the state of a block C volume.

### 5.6 Adding scenery pieces and platforms — C (build), C in-game

Nothing in a retail level lies after its last section (checked for all 101 areas), so new tables can be appended there. To add copies of a scenery instance the editor writes a **new instance list** (`u32 n` + old entries + copies) after the level data and points the geometry header's word offset `s4+0x0C` at it. If a copy should be solid, the blocks of the collision sub-table that grow (C, and D and E for things that move) are written anew behind the level and their offsets changed; the loader has an independent offset for each of the five. Block C there has the template piece's own volumes (block C records whose `+0x0E` instance index is the template) appended as copies (`+0x00` and `+0x24` positions shifted, `+0x0E` = new instance index, x/z extents swapped and shape turned as described below). The records start where whole words can be read. A block that still fits stays in its old place; of the others the old one stays behind, unused. A block can only lie behind the beginning of the table; in a room with new land, where there are gaps, the whole table moves into one if none behind it is large enough. Volume indices into blocks D/E are unchanged.

In-game (docs/proofs/phase8-add-platform.png): copies of the tree-stump pedestal (instance 122 in area 2) are drawn; the solid copy carries Spike at its top height, the copy without collision does not. Pieces that are part of the fixed grid collision (block B) have no own volume; their copies are visual only.

Cost: block C is written once more, so the first solid copy grows a room by a few sectors; the build checks the 0x53000-byte limit (memory-budget.md).

**Turning a shape.** The direction is part of the shape *number*; the rotation bits only repeat it (one value per shape on the whole disc). Turning by t quarter turns: 0x07, 0x0B, 0x13, 0x40 and 0x55 families go to direction −t; 0x26, 0x3C and 0x4E to +t; 0x24 and 0x25 swap on odd turns; boxes and cylinders only swap their extents. Quarter ramps go to +t and keep their words at +0x24; tubes swap 0x53 and 0x54 and their extents on odd turns; of a 0x52 the second place turns along. Only the ledges 0x4A–0x4D are refused (`turnShape` in `collision.ts`); on the disc that is one kind, 0x4D in room 0x50, which belongs to no scenery piece.

### 5.7 Collision boxes, switching volumes off, removing scenery, Fresh Level — C (build), in-game as noted

* **New box**: a block C record built from the layout every retail static box uses: `pos` (centre x/z, bottom y) and `home` copy, `p0/p1/p2` half x / height / half z, `+0x0E = −1`, shape/class 0, kind 0, attribute (6 solid, 0x0A slippery, 0x03 damage, 0x01 pit/drown), flags 0x0001, `+0x1E = 0xFFFF`, zone mask 0xFFFF, path −1, event −1. Appended via the rebuilt collision sub-table (§5.6). In-game: all four verified (BoxProof, RoomsProof).
* **Switching a volume off**: set flag 0x8000 (skipped by the ground query and wall code). Trigger zones (kind 9: water, pits) already carry 0x8000 and act by position, so they are also parked outside the map. In-game: a switched-off box no longer holds Spike (BoxProof).
* **Removing scenery**: instance indices are used by gimmick code and stage overlays (≈40 EXE functions and 21 overlays read the runtime instance array `*0x800B4D64`), so pieces are never deleted from the list. The piece is parked at (−30000, 0, −30000) **together with its own volumes** (position and home), which also become plain static ones (kind 0, flags 0x8001). Parking only the piece is not enough: the loader `0x80088758` copies each linked volume's position onto its piece, which brought removed pieces back (found and fixed 2026-12-21). Its grid collision (block B) stays. In-game: verified (SceneryRemoveProof). Every parked piece gets a place of its own (`hiddenPos`): a mechanism in room 0x52 divides by the distance between two pieces (`0x80140FDC`), so parking all of them in one spot stopped that room from loading (`break 7`).
* **Fresh Level** (editor command): removes every pickup and object, all monkeys but the first, every scenery piece except the sky, switches off every volume; then a terrain edit sets every heightfield corner/centre to the start point's height, marks every cell drawn with attribute 6, and clears the wall grid (block A cells → −1, so no block B record is reachable). Rooms without a heightfield get an invisible solid floor box over the grid instead.

## 6. Monkeys (section 8, magic `0x11`) — C

| Off | Content |
|---|---|
| +0x00 | u32 `0x11` (checked: other values ⇒ no monkeys, `0x800396C4`) |
| +0x04 | u32 offset of nav block (from section start); +0x08…+0x24 more offsets → `G+0x1A4..0x1B8`: model, motion tables and frames, see §6.2 |
| +0x28 | s16 value clamped to 4 with the error "Too many monkeys in one area. Max is %d" → `0x800AEB66`, then limited to the number of spawn rows. **Not** the monkey count (H: number handled at the same time). The stage total and the required captures are in KKIIDDZZ member 0x16 (`objects.md` §3.1) |
| +0x2A | 8 × 0x88 monkey profiles: +0x00 u16 colour group × 64, then 14 × u16 temper and senses; +0x1E 8 × 8 B attacks (§6.3); +0x5E name (12 B); +0x6A description (30 B). Text: A–Z = `0x10–0x29`, a–z = `0x30–0x49`, space `0xFF`, `'` `0xBB` |

**Nav block** (`*0x800B4D0C`): `u16 ?`, `s16 links_off`, `u16 ?`, `s16 ?`. Then:
- spawn table at +0x08: up to 8 rows × 8 s16 node ids (−1 ends a row, a −1 first entry ends the table);
- alternate-node table at +0x88: [8][8][8] s16;
- nodes at +0x488: (links_off−0x488)/24 nodes × 24 B: `u32 flags`, `s16 x,y,z`, `u8 nlinks`, `u8 ?`, `u32` runtime link ptr, 8 B unknown;
- links at links_off: consecutive u16, `nlinks` for each node in node order. Low 10 bits = number of the other node. `0xC000` = both directions; `0x8000` and `0x4000` are the two halves of a one-way link, one at each end (C as layout: all 27,492 links of the game have their counterpart; H which half may be walked).

Node flags: 0 for most. `0x80000` = a waiting place (C and in-game, §6.3; 99 monkeys start on one). `0x8010` = **a hiding place** (G, `33`, on the original and a mixed disc alike): a frightened monkey sits there in action 66, where neither net, club nor punch touches it, and comes out once Spike is some 2,400 away (not yet at 1,600). `0x4000` with `0x100000` = up in a tree (G, `06`): it sits 430 above the ground, and the club against the trunk shakes it down. `0x400` = **a seat on something that moves** (C, in-game): exactly nine monkeys start on such a node (rooms 0x04, 0x05, 0x16, 0x17, 0x1B, 0x1D, 0x3D, 0x3E and the demo 0x63: Barney "Can't get down", Rocky "Triceratops wrangler", Quirck in the flesh, Hurt "Deadly in his robo-tank", …). In the running original they are 455 to 9097 units from the network, because the game puts them on their mount. Other flags are unknown.

The network of a room falls into separate parts; most monkeys have one to themselves. 98 % of the links rise 320 units or less, and most are shorter than 1024. Code: `packages/core/src/game/monkeyPaths.ts`; `placesNear` gives the nodes a monkey can be moved to so that whoever could reach it before still can: two-way links only, at most 256 up or down (Spike's single jump is 338) and 1024 long, flags 0 or 0x80000, nothing for a monkey on a seat.

**Links are not enough to say that Spike can follow** (C, in-game): monkeys also jump gaps and pass where he cannot, and 33 of the 204 monkeys start on a point with no ground close below it (on trees, poles, lifts). `packages/core/src/game/footing.ts` therefore walks each link through the collision data (§5) in steps of 48 units: ground under it, at most 290 up or down at a time, 200 units of room above, gaps up to 288, no harmful or sliding ground, nothing curved (not understood), no moving platform as a floor. Land and water are never mixed, because under water only the Water Net catches. Of 13 single steps tried in the running game, the 5 where Spike got stuck or fell are refused, 7 of the 8 passable ones are allowed (the eighth, in room 0x11, is refused although it can be done). Then whole ways from old to new places in a mix: Spike walked 30 of 31; in room 0x0B he was knocked off a narrow ledge each time, but stands safely on both points. The way of a monkey under water (four in the game: 0x02 Gornif, 0x22 Claxter, 0x2F Castalist, 0x37 Camper) is checked in the data only: the test player cannot dive.

**Spawning** (`0x80039A80` → `0x8003A414(i)`): one monkey per spawn row. Monkey i starts at node `row[i % rows][rand % len(row)]` (all nodes if the row is empty). **Monkeys per area = number of spawn rows** (C). Named profiles equal the rows in every area except hubs 0x13/0x24 and area 0x33 (4 profiles, 3 rows).
Data cross-check: area 1 (Fossil Field) has 4 rows (Noonan, Jorjy, Nati, Tray C), matching the hint of 4 (X). Stage 3 (areas 3–5) has 4+2+1 = 7. Areas 0x01–0x62 total **206**: 204 plus 1 each in the Time Station hubs 0x13/0x24 (unnamed). 204 matches the commonly cited game total (X, from memory). Return-visit areas 0x63–0x67 duplicate earlier rosters.

### 6.1 Adding and removing monkeys — C (build), C in-game for spawning

The spawn table (8 rows × 8 s16 node ids at nav block +0x08) and the profile table (8 × 0x88 at section +0x2A) have fixed sizes, so adding a monkey never changes the file size. Monkey *i* uses spawn row *i* and profile *i* (C: names line up with rows in every retail room except the hubs and area 0x33). Retail rooms use at most 6 of the 8 slots.

The editor (`packages/core/src/project/levelEdits.ts`, `rebuildMonkeys`) compacts rows and profiles together: kept originals first, then added monkeys, each with a one-node row and a profile copied from the room's first monkey with a new name/description, and, if chosen, other clothes and weapons (§6.3). Changes to **original** monkeys (`MonkeyEdit`: name, description, clothes, weapons) are written into their own profile first, before rows and profiles are compacted. Unused slots are filled with an original empty profile and an all −1 row. The stage table total (member 0x16 byte +1) is adjusted by the net change per stage, and the requirement (+2) is lowered if it would exceed the new total.

In-game (docs/proofs, AddMonkeyProof): with a 5th Fossil Field monkey on node 163 and the stage total raised to 5, the game reports 5 monkeys in the area and in the stage, and monkey 4 spawns on node 163 and roams. Not yet shown: catching an added monkey, the save data's per-monkey "caught" flags for slots beyond the retail count, removing monkeys in-game.

### 6.2 Model, motions, faces and gear — C (poses compared with the running game)

All offsets are relative to the section.

| Off | Content |
|---|---|
| +0x10 | model, layout of `objects.md` §2.2. Five variants: normal (17 parts, 104 points), winter jacket (areas 0x1D–0x23), suit (0x4E–0x55), and **Jake** (18 parts) in the two stadium rooms 0x13/0x24 |
| +0x14, +0x18 | clip table of motion set A: `u16 first, u16 last, u16 step, u16 stored` |
| +0x1C | clip table of set B (first = 0, last = 0xFFFF: not in this room) |
| +0x20 | set A: 415 frames in most rooms. A frame is `parts + 2` words, no header: word 0 unknown, word 1 = place of part 1, words 2… = turns of parts 1… (packed as in `objects.md`) |
| +0x24 | set B, the room's own motions, same frames |

The counter at actor +0x5C runs from `first` to `last`; the frame shown is `stored + (counter − first) / step`, blended between two stored frames (`0x80014EF0`, `0x80014FA0`). Waiting monkeys stand at counter 29, the start of clip 1 (stored frame 11). Jake has an empty clip 1 and stands in clip 0.

Drawing (`0x80039ED4`): only monkeys in state 4 (awake) or 3 (caught) are drawn. The model's colour-table numbers are shifted by `profile +0x00` plus the mood (`actor +0x14C`: 0, 0x1C0, 0x380 = blue, yellow, red lamp). 64 is one row further down, so the first value picks clothes: 0 red, 1 blue, 2 yellow, 3 turquoise, 4 green, 5 black, 6 white. Then come small models that hang on a part:

- **Gear**: for each of the 8 attacks of the profile that is set (§6.3), table `0x800AEBB4` names the model (5, 7, –, –, –, 6, –, –; the rest have none).
- **Face**: table `0x800AEBF8` by colour group: 1, 2, 0, 2, 3, 4, 0.

Both come from archive member 0x08 (always loaded, at `0x80103000`): table at +0xD788, `u32 count (9)`, `count × u32` offsets in words from the table. A model is `u16 0, polygons, part it hangs on, points, colours, ?`, colours, points of 8 bytes, polygon stream; no parts of its own. Pictures: member 0x09. In worlds 3, 6, 8 and area 0x46 (`0x800339EC`) there is no shift and no face; of the rooms with monkeys that is only Jake's.

Checked: 94 recorded poses in areas 0x02, 0x13, 0x1D, 0x4E. 82 agree within 4.1 units. The other 12 are one awake monkey for which the game mixed two motions. All 217 monkeys of the game give a model that stands on its point. Direction is not in the data: a waiting monkey's direction is set while the game runs, so the editor uses 45° for all. Code: `packages/core/src/game/monkeyLooks.ts`.

### 6.3 Clothes, temper and weapons — C unless noted

A profile (0x88 bytes) starts with 47 words of settings:

| Off | Content |
|---|---|
| +0x00 | 64 × colour: 0 red, 1 blue, 2 yellow, 3 turquoise, 4 green, 5 black, 6 white. Picks clothes and face (§6.2) |
| +0x02 | speed while strolling (actor +0x220 is exactly this; 90 ≈ 10 units per tick) |
| +0x04 | speed while running from Spike. The actor's speed is 0.74 × this, up to 1.1 × close by; 350 ≈ 37 units per tick |
| +0x06, +0x0C | 0 in every monkey |
| +0x08 | chance in % to stand and rest at the end of a stroll |
| +0x0A | length of a rest: between once and twice this number of ticks |
| +0x0E … +0x1A | how far away Spike is noticed, by how noisy he is (below) |
| +0x1C | what the **monkey radar** shows, as one decimal number (C, in-game): thousands = “Monkey Level”, hundreds = Speed, tens = Attack, ones = Alert. 5444 is level 5 with 4, 4 and 4 bars. Nothing else in the main program or in the stage programs reads it |
| +0x1E | eight attacks, 4 words each: shots (0 = does not have it), chance in %, nearest and farthest distance |

Table `0x800AEBB4` (8 × 8 bytes) says what each attack is: factor for the shots, action, model of the weapon, –, kind.

| Attack | Action | Weapon |
|---|---|---|
| 0 | 33 | machine gun (model 5) |
| 1 | 34 | missile launcher on the back (model 7) |
| 5 | 56 | ray gun (model 6) |
| 2, 3, 4, 6, 7 | 35, 27, 28, 57, 55 | nothing to see |

**Noticing.** Every action of Spike has a noise level: bits 24–27 of the second word of its entry in the action table (`*(0x800F4DE4) + 8 × action`), copied to player +0x70 each frame. `0x800405C4` compares the distance (actor +0x20C) with the word at +0x0C + 2 × level, and always with +0x1A; closer than either, the monkey notices, if Spike is in its field of view (about 50° to each side while it rests) and nothing stands between. Read at the comparison itself:

| Level | Word | Spike |
|---|---|---|
| 1 | +0x0E | runs |
| 2 | +0x10 | walks fast, jumps, swims |
| 3 | +0x12 | stands, walks slowly |
| 4 | +0x14 | not seen (action 0x34) |
| 5 | +0x16 | crawls (C layout: actions 0x13–0x15) |
| 6 | +0x18 | crouches |
| 7 | +0x1A | always compared. Monkeys in a waiting pose (actions 0x32–0x34) wake up only when Spike runs, or at three times this distance (Cc) |

Attack 2 is throwing a banana peel, attack 7 a hit from close by. When actor +0xD4 is above 0 the chooser takes attack 7 with 100 × its chance, so 0 stays “never” (Cc).

**The editor's sliders** (`packages/core/src/game/monkeyTemper.ts`) use the radar's bars as steps, because the game's own monkeys follow them: speed bars 1–5 go with +0x04 of about 150, 190, 215, 250, 350; attack bars with the chances; alertness bars with the distances, where 5 is mostly +0x1A = 9999. Speed writes +0x02 and +0x04, attack the chances of all attacks a monkey has (and gives it peels and hits if it had none), alertness +0x0E … +0x1A, and the card +0x1C follows; its level is 0.45 × the sum of the bars, within one of the game's for more than three quarters of its monkeys. Attack 0 and alertness 0 do not occur in the game; both are proven below.

**Waiting monkeys and alertness 0 — C, in-game (2026-12-28).** Whenever a calm monkey (actor +0x79 = 0) gets to a node with flag `0x80000`, at the
start or while strolling, `0x80040FCC` puts it into the waiting pose (`0x80035918`, actions 0x32–0x34). Until it notices Spike, **nothing touches it**: 13 blows with net,
club and punch on the monkey in the metal box of `3F` did nothing. It wakes when Spike runs closer than +0x0E, or at three times +0x1A. Up to version 1.6 the editor wrote 0
into all seven words for “alertness 0”, by the slider as well as in the Randomizer; such a monkey slept for good, and in TV Tower, where all 12 are needed, the level could not be
finished. Now +0x1A is 100: it woke with Spike next to it and was caught at the second swing (with 60 at the fourth). No waiting monkey of the original has 0 there.

**In-game (2026-12-24):** single words changed in memory (room 0x29, 0x02), then three discs with all 215 monkeys changed, watched in rooms 0x29, 0x03, 0x18, 0x0B, 0x3A, 0x21, ten seconds each: speed 5 ran at 259, speed 1 at 111, as calculated; attack 0 attacked 0 times, attack 5 12 times, the original 5 times; with alertness 0 Spike was noticed 0 times out of 77, in the original 7 of 39. The radar shows the bars, also none at all. A very fast monkey and two oblivious ones were caught.

The chooser (`0x8003710C`) draws a random number, compares it with chance and distance, and writes the action to actor +0x78 and the shots (× factor) to +0x222. In the game red monkeys usually have gun and missiles, green ones missiles, black ones the gun, and many yellow ones the ray gun; several weapons at once occur in original profiles.

The animations for all of them are in every room with monkeys: motion set A is byte for byte the same everywhere except in the two stadium rooms. There (Jake) the editor offers no choice.

**What the editor writes** (`packages/core/src/game/monkeyDress.ts`): for a colour, all 47 words of one real monkey in those clothes (the one with the most usual settings), because face and temper belong to the colour in the game. For weapons, attacks 0, 1 and 5 are switched on or off, with settings many monkeys of the game have. Original monkeys can be changed the same way; **Restore** drops the change. The runners in the stadium (Jake) have only one look.

In-game (docs/proofs, `phase5-monkey-dress.jpg`): all seven colours in area 0x02 and the winter model in area 0x1D; every weapon fired, also on colours that do not have it in the game (yellow with gun, turquoise with ray gun, black with missiles). Monkeys dressed this way were caught and counted. Only one or two builds per combination were watched, each for under a minute.

**Original monkeys, in-game (2026-12-24):** every monkey (215) of all 76 rooms that have some, without the stadium, given random clothes and weapons in one build. In all 76 the rooms play, the colour in memory is the chosen one, and no monkey fired a weapon it was not given. In the ten seconds per room not every armed monkey fired. In Fossil Field (project `OriginalMonkeyProof`, made in the editor's window) the radar shows the new name, line and values.

**The radar's card** is drawn by `0x80060448(actor)`: profile = `*(0x800B4CF0) + 0x88 × actor[+0x7C]`, name at (0x20, 0x30), line centred at y 0xC8.

## 7. Gimmicks (section 4) — C layout

`u32 g` groups (`G+0x288`), then g × `{s16 count, s16 ?, s16 first, s16 ?}`, then Σcount × 0x18-byte records (`G+0x220`). Each group is initialised by a per-area handler list at `0x800AF868[area]` (12-byte entries, functions in EXE/overlay). The record contents are interpreted by those handlers; `s16` +0x00 is the type and `s16` +0x04 a block C volume index (§7.0).

**Hint robots — C, in-game.** Record type 34, handlers `0x80091060` (init) and `0x80091178` (update). 107 in the game's rooms and 8 in the demo rooms, at most 4 in a room. The game's own fields of the 24-byte record (12 × s16):

| Offset | Meaning |
|---|---|
| +0x00 | type 34 |
| +0x04 | block C volume index: the robot stands at that volume's position; always a static box of its own (128 × 256 × 128, no piece attached) |
| +0x08 | 0 for kind 0, 1 for kinds 1 and 2 |
| +0x0A | kind: **0** hint (red lid, talks when Spike comes near), **1** secret tip (blue lid, talks when touched or hit), **2** cookie barrel (three cookies per hit, `0x80083AA8(1, pos, 3, 0)`, then a pause of 90 frames) |
| +0x0C | direction (4096 = full turn): 0 faces +Z, 1024 +X, 2048 −Z, 3072 −X |
| +0x0E | radius, 512 |
| +0x12 | text number (§7.2) |

Moving the volume moves the robot; parking it outside the map removes robot and tip. Robots close to a room's start already talk during the arrival run, afterwards only when touched.

### 7.0 Doors, switches and other mechanisms — G where nothing else is said

Records of 12 × s16. Word 0 is the type, word 1 the state in the running game (3 idle or closed, 4 locked, 5 open or used), word 2 the block C volume. **Records name each other by their number in the room.** Found while a script played a mixed game over the original land (`research/mix_player.py`).

| Type | What | Words |
|---|---|---|
| 1 | door that opens by itself; one with look 10 or 11 only when its switches are used | 4 look, 8 switch it waits for |
| 101 | gate that stays shut until its switch is used | 4 look |
| 2 | **switch** | 4 look: 50 floor plate, 41–45 red target (club or slingback), 55–58 big wooden wheel (blows of the club turn word 11 up to 3072). **6 = the record it works**; −1 = the stage's own program looks at it (`55`: sets event 13, G; `52`, `54`: H) |
| 12 | gate that wants two plates at the same time (`50`) | 6 and 7 the gates, 8 and 9 the plates. G: with the RC car on one and Spike on the other the first gate rises (its record 4 → 5 → 1); it falls shut as soon as he steps off, and only with the Super Hoop is he through in time |
| 28 | display with little monkeys next to a gate; its program (`0x80092E74`) goes over as many of them as are caught (what they look like then: H) | 4 how many: `14` 3, `1A` 5, `2E` 5, `35` 3, `39` 3, `41` 3, `42` 3, `4F` 2; 5 the record of the counter it shows. In `50` the two records have 0 and stand beside the double gate |
| 0, program `0x80090D94` | **counter of caught monkeys**. The gate is opened by it, or by another record that looks at it | 4: 0 = those of this room (`0x80097454`), 1 = **those of the whole level** (`0x80097504`); 5 how many, 6 the record it then works, −1 none. Of the rooms with a display `14`, `35` and `4F` count the room, `1A`, `2E`, `39`, `41` and `42` the level (Cc; G for `2E`) |
| 9 | wall or block that breaks | 36 of them. 4: **1 = only the Magic Punch** (`08`, `0D`, `0F`, `11`, `1C`, `2A`, `2F`, `38`, `3A`, `3B`, `42`), −1 = any blow (`11`, `15`, `18`, `1D`, `43`, `4B`, `54`). `12` has a program of its own (`0x8013E208`) |
| 17 | **metal box with a monkey in it** (`2D`, `3F`, `42`, `50`) | the same program as 9 (`0x800913EC`), and 4 is 1 in all four. One blow of the Magic Punch opens it, word 1 becomes 1. G in `3F` on the original: club, Super Hoop and the three kinds of pellets arrive and do nothing. A blow leaves its mark in the volume's word +0x1E: club `0x0024`, hoop `0x0012`, punch `0x0836`, pellets `0x0D02`, `0x0E36` (explosive), `0x0F24` (guided); the program asks for `0x08xx` |
| 16 | block to push | [moving-things.md §6](moving-things.md) |
| 34 | hint robot | below |
| 37 | wagon | [bosses.md](bosses.md) |
| 47 | gate opened by a plate (`4E`) | |

Whoever takes monkeys out of a room with a type 28 display leaves its gate shut for good if fewer than that many remain.

**Lifts** are volumes of kind 2 that wait (low digit of the flags 1, bit 0x8000 clear): they start when Spike stands on them, and he can step off at the top. **Pits**: the deadly zone (kind 9, zone type 5, attribute 1) is a layer *above* the lowest ground; one falls through it (`4F`: zone from −2048 to −5120, terrain at 0 below). In `3A` a zone ends exactly at the height of the floor, and touching it kills all the same (G).

### 7.1 Handler lists — C, in-game

`0x800AF868[area]` points at a list of `{init, update, runtime pointer}` entries that ends with a zero word, in the main program or in the stage's code. Entry *i* looks after group *i* of the gimmick section. To put robots into a room that never had any, the build writes a longer list and points the table at it, and appends a group (proven in room 0x0E).

### 7.2 Texts — C, in-game

Archive member 0x014: one text per 2048-byte sector, sector number = text number, 0–99 used. The editor appends edited and new texts behind them. "Already read" is one bit per text in 32 saved words at `0x800DFCC0`, so numbers up to 1023 are safe. Bytes: 0x0D new row, 0x0F new page, 0x0A + n a button picture (1 ○, 2 △, 3 □, 4 ×, 5 L1, 6 L2, 7 R1, 8 R2, 9 Start, 10 Select, 11 stick), 0x0B + n the speaker's face (1 Professor, 11 Natalie), 0 end; everything from 0x10 is a letter (codes in `packages/core/src/formats/gameText.ts`, widths at `0x800B3640`). The box shows 8 rows; the widest original row is 181 pixels. The build writes every row break itself, so the editor's preview and the game show the same rows.

### 7.3 Robot models — C, in-game

The robots' models are part of the level data: the geometry header has 8 words at +0x34, `{u8 what, u24 word offset from the geometry section}` (§4.6), which the loader at `0x80031D5C` hands to their code. Number 16 (0x1620 bytes) is the model of kinds 0 and 1, number 17 (0xAE8 bytes) the cookie barrel. Every room with such robots has the model it needs, and all copies are the same (52 and 19 rooms). **A robot whose model is missing hangs the game while the room loads**, so the build brings the model along. Their textures are always in video memory.

**Inside** (`0x8007163C`, `0x80071694`): word [2] = place of the model, word [4] = place of the motion (both u16, in words from the start). The model has the layout of `objects.md` §2.2: the talking robot 2 parts and 122 polygons, the barrel 1 part and 48 polygons. The motion is `u32 words, channels, frames` and then the frames (89 and 88), without a clip table. Waiting robots play frames 0–28 (talking) and 0–57 (barrel). Secret tips use the same model with the palettes moved by 0x40, which makes the lid blue.

**In the running game**: count at `0x800BBC50`, list from `0x800BBD34`, 24 bytes each: kind, direction, x, y, z, pause after a hit, sine, 0, cosine, frame, motion (0 waiting, 1 acting). Drawing at `0x800719F8`. A robot stands at the position of its collision volume; direction 0 looks to +Z, 1024 to +X.

Checked: 40 poses (70 parts) compared with the matrices of the running game, at most 2.6 units and 0.0005 of turn apart. Code: `packages/core/src/game/robotModels.ts`.

## 8. Object lists — C unless marked

| Section | Header | Record | Notes |
|---|---|---|---|
| `.ITM` | `'.ITM'`, u16 count @+4, u16 0 @+6 | @+8, 16 B: `u16 type` (0xFF = end), `s16 x,y,z`, 8 B zero padding (never read) | Type catalogue: `objects.md` §1 (1 cookie, 2 life, 3 chip, 4 Specter Coin, 5 chip ×5). **In-game (C, docs/proofs/phase4-item-move.png):** editing `x,y,z` moves the pickup |
| `.ZED` | `'.ZED'`, u16 count, u16 path count, u32 rec_off, u32 path_off | 0x20 B: `u16 type`, `s16 x,y,z`, `u16 a4`, `u16 a6`, `u16 →obj+0x70`, `s16 path`, …, `u32 model_off`, `u32 anim_off` | Full layout, model blob format and type catalogue: `objects.md` §2. The section also holds every object model and animation used in the area |
| `CAM.` | `'CAM.'` (0x2E4D4143), u16 counts @+4/6/8 (named zones, a second kind of zone, **scenes**), u16 offsets @+0xE names, @+0xA second kind, @+0xC scenes | first kind @+0x10, 0x30 B: 16 B position and size (s16) + 32 B ASCII name (e.g. `saru1_camera180`, `dinowb1_takabeb`) | **C, in-game:** boxes in which the camera behaves differently; read by `0x80047754` into `0x800E68D0`. Rooms without the section use the default at `0x800AF120`. With both counts of zones at 0 the camera follows as usual. **The scenes must stay** (land.md §2): a room's program starts one by number (`0x8004D39C(n)`, record read by `0x8004D134`), and a missing one never ends. A scene is 0x20 B of s16: from x, y, z, –, to x, y, z, frames, tilt, turn, –, next scene (low byte; 0 = none, else number + 1), tilt, turn, –, – (C, G) |

## 9. Capacity and append rules (sections 6, 7, 8)

### 9.1 Moving or growing a section — C (static); relocating the `.ITM` section and growing a member by one sector are also proven in-game (docs/proofs: phase5-add-pickups, phase5-grown-level)

* Every section pointer is computed as `0x80154000 + offs[i]` from the table at `0x4C4` (`0x80031C8C…0x80031EC0`, `0x80096838` for section 2). The size table at `0x504` is read only for section 0 (word-wise copy of `(size+3)/4` words into the sound buffer). An offset of 0 means "absent" (`.ITM`: `0x80083500`).
* A scan of the EXE and all 31 stage overlays for addresses in `0x80154000…0x801FFFFF` finds only `0x80154000`, `0x80154240/0x80154244` (exit table), `0x801544C4…`, `0x80154504`, the screen-grab buffer `0x801A8000` (below) and a stack address `0x801EFFF0`. **No code holds a fixed address inside a section.**
* References inside sections are relative to their own section (`.ZED`: section-relative offsets; monkeys: section-relative header offsets; geometry: word offsets from the geometry block; collision: offsets from the collision sub-table). No section stores an offset into another section.
* Therefore a section can be **relocated to the end of the level file by changing only `offs[i]` (and `sizes[i]` for consistency)**, or grown in place by shifting the later sections and adding the delta to their `offs`. Sections are stored in index order, 4-aligned, without gaps; sections 7–9 follow section 6.
* **A gap behind the geometry section** is made the same way: the sections behind it are moved back by a multiple of 4 and their `offs` corrected. Models that have to stay close to the library go into it (import.md §2). C, G: 28 rooms play like that (docs/proofs).
* File size on disc: members are whole sectors (`00-disc-and-archive.md`). Slack behind the payload is 32–2,040 B depending on the area (one 16-byte item record fits everywhere).
* **File size in RAM: a level file must stay below 0x54000 bytes (344,064 B).** The level is loaded at `0x80154000`, and `0x8007FA4C` stores a 384×240 screen grab (`StoreImage` `0x800289D8`, 0x2D000 B) at the fixed address `0x801A8000`; `0x8007F848` loads it back (C addresses; called from `0x8008220C`, H: pause/capture screen). The largest level on the disc (area 0x23) ends at `0x801A6920`, 5,856 B below that buffer. The demo areas 0x63–0x67 additionally load a member at `0x801A0800`, so their level files must stay below 0x4C800 B.

### 9.2 Limits

| Section | List end | Limit in the file | Limit in RAM (EXE) | Hard maximum | Max on disc |
|---|---|---|---|---|---|
| 6 `.ITM` | `count` (u16 @+4); a record with type 0xFF also stops the loop (never present on disc) | none (section = 8 + 16·count bytes exactly) | 32 slots × 0x18 B at `0x800BEFA0` (slot index = record index), spawn flags `0x800BF2D8[32]`, collected bitmask u32 per area at `0x800BF2B8[8]` | **32 records**. No bounds check: record 32 would overwrite the bitmask table | 32 (areas 0x37, 0x67), 31 (0x23) |
| 7 `.ZED` | `count` (u16 @+4), no sentinel | none | 16 slots × 0xE4 B at `0x800E6960`, filled sequentially by every record that is spawned; removed-object bitmask u32 per area at `0x800B8D00[8]` | **16 spawned records** (type < 0x72 except 0x61, 0x63, 0x6D, 0x6E). No bounds check: slot 17 would overwrite `0x800E77A0…`. Resource-type records (0x72–0xB5 etc.) do not take a slot | 16 (areas 0x06, 0x0D, 0x19, 0x1F, 0x4B) |
| 8 monkeys | spawn table: first row whose first id is −1, at most 8 rows (`0x80039840`) | 8 spawn rows × 8 ids, 8 profile slots × 0x88 B, 8×8×8 alternate-node table — all fixed-size | 8 monkey structs × 0x250 B at `0x800E5500` | **8 monkeys per area** | 6 (areas 0x02, 0x1D) |

Other limits: at most 8 areas per stage for the two bitmask tables (`item.c: sight_idx overflow`, `zako.c: sight_idx overflow`); 16 start points; `"Too many monkeys in one area. Max is %d"` clamps the s16 at monkey section +0x28 to 4 and has nothing to do with the number of monkeys (H: number handled at the same time by `0x800425F4…0x80043024`).
Item drops from enemies need a free item slot (searched from slot 31 downwards), so an area with 32 placed items can show a drop only after something was collected.

### 9.3 What changes when one record is appended

| Section | Fields to change | Other data to fix |
|---|---|---|
| 6 `.ITM` | write the 16-byte record at `sec + 8 + 16·count`; `count` (sec+4) +1; `sizes[6]` (`0x504 + 24`) +16 | `offs[7]`, `offs[8]`, `offs[9]` +16 if those sections exist and stay behind section 6 (their content is position-independent). Existing record indices must not change: the collected bitmask is indexed by record index. A second type-4 record in one area is pointless (one Specter Coin per area, `objects.md` §1) |
| 7 `.ZED` | `count` (sec+4) +1; `sizes[7]` +0x20; new record | The record table is followed directly by the path table and the model/animation blobs. Either (a) insert in place and add 0x20 to `path_off` (sec+0xC), to every path entry offset and to `model_off`/`anim_off` (+0x18/+0x1C) of **every** record, or (b) copy the whole record table to the end of the section and set `rec_off` (sec+8) — the loader and the lookup `0x80051FE8` use only the pointer derived from `rec_off` (C; on the disc `rec_off` is always 0x10, so (b) is untested). `offs[8]`, `offs[9]` shift with the size. A record of a type that already exists in the area can reuse that type's `model_off`/`anim_off`; a new type needs its blobs copied into the section, its textures in the area's texture pack, and its code (see `objects.md` §2: global / stub / overlay-only) |
| 8 monkeys | no size change: fill a free profile slot (section +0x2A + 0x88·i), add a spawn row (nav block +8 + 16·i) and the row of the alternate-node table (nav block +0x88 + 0x80·i) | **Stage total in KKIIDDZZ member 0x16** (`objects.md` §3.1, byte +1 of the stage entry; +2 = required captures). H: the monkey's behaviour tables referenced through header offsets +0x08…+0x24 are shared and indexed by profile data, not by monkey index (not verified) |

## 10. Open questions / next steps

1. **Textures**: polygons carry tpage/CLUT/UV; see `textures.md`.
2. Collision: wall/side response per class (`0x800B20E0` handlers) is not decoded; blocks C/D/E fields marked "?" in §5.4/§5.5; attribute bits 0x2000/0x4000/0x8000 are named from code paths only.
3. (resolved 2026-12-21: terrain cell bits and colour indices, §4.2)
4. Render types 1, 7, 8 and 0x10, model bits 24–27.
5. Records of `CAM.` in detail. Section 2 (`G+0x18C`, read by `0x80096838`: u16 pairs at +0x46 per area), monkey section offsets +0x08..+0x24, `.EFF`.
6. Gimmick handlers (`0x800AF868[area]`) other than hint robots (type 34), and their links to collision blocks C/D/E.
7. In-game test still needed: a level file close to the limit (the editor caps members at 0x53000 B, the largest retail level; see memory-budget.md). Relocating a section is proven for `.ITM`, and for all sections behind the geometry (§9.1); record and route tables of `.ZED` away from their usual place are proven too (objects.md §2.1a).
