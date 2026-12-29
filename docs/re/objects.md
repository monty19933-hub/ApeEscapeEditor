# Object, item and progression catalogue

Confidence tags: **C** = confirmed from code and/or bytes on this disc, **H** = hypothesis, **G** = confirmed in the running game (emulator test by another engineer). Addresses are RAM addresses in `SCUS_944.23` unless they start with `0x8013`/`0x8014` (stage overlay, base `0x8013D000`). `G` = `0x800F4350`. Record layouts are in `level-format.md` §8; capacity limits in `level-format.md` §10.

Static analysis only. Friendly names of `.ZED` types come from rendering each type's model out of the level data (contact sheet method: `research/level.py` model parser + the part hierarchy in §2.2) and from the areas that use it. They are hypotheses unless marked.

## 1. Items (`.ITM`, section 6)

Record (16 B): `u16 type`, `s16 x, y, z`, 8 B padding. Loader `0x80083470` reads only the type and the position (**C**); the 8 extra bytes are zero in all 1,568 records on the disc and are never read (**C**).

| Type | Item | Effect (function `0x80078A18(type)`, jump table `0x800A5EA8`) | Draw id (table `0x800A61B8`) | Records on disc | Conf |
|---|---|---|---|---|---|
| 1 | Cookie | `0x8005E794(1)`: health `0x800EC2C8` +1, capped at 5 | 0x0E | 74 | C effect / H name |
| 2 | Extra life | lives `G+0x13C` +1, capped at 100 | 0x11 | 21 | C effect / H name |
| 3 | Energy chip (yellow triangle) | chips `G+0x168` +1; at 100 → −100 and lives +1 | 0x0F | 1,278 | C + **G** |
| 4 | **Specter Coin** | coins `G+0x16A` +1 (cap 60), then `0x80084964(area)` appends the **area id** to the collected list at `0x800DFB70` (2 B per entry, 0xFF-terminated, ≤127 entries) | 0x0D | 52 (50 without demo areas) | C |
| 5 | Energy chip ×5 | chips +5 (same handler as type 3) | 0x10 | 143 | C effect |
| 6 | Special pellet A | ammo `0x800F51C1` +1, capped at `G+0x154` | 0x12 | 0 (drops only) | C effect / H name |
| 7 | Special pellet B | ammo `0x800F51C2` +1, capped at `G+0x156` | 0x13 | 0 (drops only) | C effect / H name |
| 0xFF | end of list | loop stops | – | – | C |

* Pickup: box test ±0x200 around the item against the player (`0x800EC204…`) and a second actor (`0x800F5A44…`) at `0x80083CB8`; the item registers a kind-9 collider (`0x80071E44(9, …)`) whose `+0x24` is the item type.
* Types 2 and 4 play the long pickup effect (sounds 0x113, 0x109). A type-4 item is **not spawned** when its area id is already in the collected list (`0x80084904`), so there can be only **one Specter Coin per area** (**C**).
* Drops from enemies use `0x80083844(type, pos, mode, −1)` with a free slot; `0x8008373C` picks 3 (or 6/7 when `0x800F51C4 & 8`), `0x80083790` picks 2 or 5.
* Chips behave differently when `G+0x120 == 0x13` (H: Time Attack mode): `0x8005DD78(1 or 5)` instead of the chip counter.

### 1.1 What pickups look like — C (code, compared with pictures of the running game)

**In the running game**: 32 slots of 0x18 bytes at `0x800BEFA0`: +0x00 collider, +0x04 `s16 x, y, z`, +0x0A type, +0x0B turn (one step per frame, 64 steps a circle, about the vertical axis), +0x0C speed, +0x14 state (0 flying, 1 resting, 2 and 3 being collected), +0x15 age. A placed pickup is drawn exactly at the position of its record; its first turn is random.

**Models**: archive member 0x08 (always loaded, at `0x80103000`), table at +0x8E18 with 20 small models (layout in `level-format.md` §6.2; header word 0 = place of the normals in words, 8 bytes each, length 4096). The binder `0x80015D10` writes the ready table to `0x800F4C30`, 16 bytes each. The draw id of the table above is the number in it.

**Two ways of drawing**:

- Types 1, 2, 6, 7 (`0x800845E0`): ordinary polygons.
- Types 3, 4, 5 (`0x800846D8`): polished metal. The polygons' own colours and textures are ignored. All get one 64 × 64 picture (texture page 0x3D, palette 0x7037), and `0x80016D60` computes for each point where in it to look, from the normal as seen by the camera: `u = 31 + floor(40·nx·|nz|)`, `v = 31 + floor(40·up·|nz|)`, limited to 0–63. The picture consists of horizontal bands of gold, so the shine moves when the pickup turns.

The editor draws them the same way (`packages/core/src/game/pickupLooks.ts`), with the shine for a viewer straight in front.

**Turning** (C, G): the slot's byte +0x0B counts up by one in each frame, 64 for a full turn, so one takes 2.13 seconds; it starts anywhere. `0x80014750` makes the matrix: x' = cos·x − sin·z, z' = sin·x + cos·z. The editor turns the pickups of a level the same way, except for people who have asked their computer for less motion.

## 2. Objects (`.ZED`, section 7)

### 2.1 Section layout — C

| Off | Type | Meaning |
|---|---|---|
| +0x00 | 4 B | `.ZED`. The loader overwrites the first byte with `'x'` after parsing (same for `.ITM`) |
| +0x04 | u16 | record count → `0x800E77DC` |
| +0x06 | u16 | path count → `0x800E77DE` |
| +0x08 | u32 | record table offset from the section start (always 0x10 on the disc; any other place works too, **G**) → pointer `0x800E77D4` |
| +0x0C | u32 | path table offset from the section start (directly after the records on the disc; any other place works too, **G**) → pointer `0x800E77D8` |
| records | n × 0x20 | see below |
| path table | paths × 8 B | `u16 npoints, u16 0, u32 offset` (from the section start) → points of 8 B: `s16 x, y, z, pad` |
| blobs | – | per-type model and animation data, referenced by the records |

Areas without objects have a 1,912-byte section 7 without the magic (ignored by the loader).

Record (0x20 B):

| Off | Type | Meaning | Conf |
|---|---|---|---|
| +0x00 | u16 | type (the loader tests `< 0xB7`; low byte → obj+0x7E) | C |
| +0x02 | s16×3 | x, y, z → obj+0x24/28/2C and "home" obj+0x9A/9C/9E | C + **G** (moving a record moves the object) |
| +0x08 | u16 | `a4` → obj+0xA4. Passed as radius to the player-range test `0x8005654C` → `0x800570F4(x, z, r)` | C use / H "detection radius" |
| +0x0A | u16 | `a6` → obj+0xA6. Leash radius around the home position (`0x80055370`: `dist²(home, pos) < (a6+r)²`) | C use / H name |
| +0x0C | u16 | → obj+0x70. 0xFFFF in 680 of 682 records | ? |
| +0x0E | s16 | path index (−1 = none): `0x800583BC` sets obj+0x8C = npoints, obj+0x90 = point list (absolute coordinates). 83 routes on the disc; 37 active types use one and, except for 0x50, a type either always has a route or never. The route nearly always starts exactly at the record's position | C + **G** |
| +0x10 | u32 | `0x14000000` in every record | ? |
| +0x14 | u16 | 0 | ? |
| +0x16 | u8 | runtime: set to 1 when the record has been spawned | C |
| +0x18 | u32 | model blob offset from the section start | C |
| +0x1C | u32 | animation blob offset from the section start (`u16 n` + n×u32 + data; obj+0x18) | C offset / H content |

Spawn loop `0x800505C8`: every record with type < 0xB7 that is not a *resource type* (`0x80050580`: 0x61, 0x63, 0x6D, 0x6E, 0x84 and 0x72–0xB5) takes the **next** of 16 object slots (0xE4 B each at `0x800E6960`) via `0x800508B8`. Resource-type records are never spawned on their own: other objects fetch their model/animation with `0x80051FE8(type)` (first record of that type) → `0x80052038` / `0x800520A8`. The same lookup is used for an object's own model, so all records of one type in an area share the model of the first record of that type. Types ≥ 0xB7 are skipped by the generic loader; they appear only in boss/vehicle areas and are consumed by that area's overlay.

Per-frame update: `0x80051320` calls `0x800AF350[type]` (0x73 entries). Three kinds of entry:

| Kind | Meaning for cross-level placement |
|---|---|
| **main EXE (global)** | handler and everything it calls (2 call levels checked) are in the EXE: works in any stage if the model/animation blobs and textures are present |
| **EXE stub → overlay** | the EXE function switches on the stage number `G+0x124` and calls a function of that stage's overlay. In a stage that is not in its list the stub returns without doing anything (object inert). **The address is only right for one program**: in stages 0x15, 0x16, 0x1D and 0x21 some rooms load another one, and the game hangs there (import.md §5) |
| **overlay only** | the table entry is an address inside `0x8013D000…`. It is only valid while the overlay of the listed stage is loaded; in any other stage the game would jump into unrelated code |

### 2.1a Adding and removing objects in the editor — C (build), in-game as marked

* **Remove**: the record's type word is set to `0xFFFF` (the loader only spawns types `< 0xB7`), so record indices never shift. In-game: the removed orange walker is not spawned (ObjectAddProof).
* **Add**: a copy of the room's first record of the same type (same model/animation offsets and settings), new position, spawned flag cleared. A complete new record table (old + new records) is written at the end of the level file and `+0x08` points at it (offsets are section-relative); `+0x04` count is updated. The section itself, with all model data, does not move.
* **Routes**: when the original has a route, the copy gets its own: the same points moved by the same distance. New routes go into a new route table at the end of the file (`+0x0C`, count `+0x06`). Moving an original moves its route too: in place when nothing else uses it, otherwise the moved object gets a private copy.
* Why this matters (**C**): with `+0x0E = −1` the point count is 0, and the shared "next point" code `0x800584C8` divides by it: `break 7` at `0x8005850C`. Before routes were copied, a second 0x04, 0x07, 0x0B, 0x2E or 0x40 stopped the room from loading, and other route types jumped to nonsense places.
* Limit: 16 spawned objects per room (slot array `0x800E6960`).
* In-game (**G**): one copy of each of the 101 active types found in the game's rooms was built and the room booted; all reach gameplay with the copy alive (types 0x12, 0x18, 0x37, 0x60, 0x62 only occur in full rooms, so there the copy replaced an original). Exceptions that the editor knows (`copyBehaviour`):
  * **0x50 rock**: rocks take a room-wide number (`0x800E77A1`) as their place on the lever machine 0x4E, which has two. A third rock can read past the lever's pointers and crash (`0x8013F5B8`, address error). Never more than the room came with.
  * **0x00 pterodactyl** flies to its own spot at once; **0x1A stone drum** becomes the next segment of the pillar 0x20 that is already there.
* Route check (**G**, room 0x1D): original and copied mammoth walked 12,010 and 13,603 units in the same run, never more than 20 units off their own routes; the moved original follows its moved route (at most 22 off).
* Slot word `+0xE0`, bit 2 (value 4) = **off screen**: set every frame at `0x8005158C`, cleared by the view test `0x80051410`. (An earlier note here read it the other way round and concluded that copies of type 0x28 are not drawn. They are.)

### 2.2 Object model blob (binder `0x80015BA0`) — C layout

`u16 ?, u16 npolys, u16 nparts, u16 nverts, u16 ncolors, u16 directions (≠0 → the points are followed by as many surface directions)`, then `ncolors × RGBx`, `nparts × 12 B` (`s16 nverts, s16 first_vertex, s16 x, y, z, s16 parent+1`; offsets are relative to the parent part, 0 = root — H, gives coherent models for all 189 types), `nverts × 8 B` (`s16 x,y,z,pad`), with that word set `nverts × 8 B` directions of the surface (4096 = 1.0), then a polygon stream in the format of `level-format.md` §4.3.

The same layout serves the monkeys and hint robots (binder `0x80015AC0`). A polygon whose GPU code has bit 1 set is half transparent.

**Motions** (blob after the model, object +0x88 points 4 bytes into it): `u16 clips, u16 0`, `clips × (u16 first, u16 last)`, `u32 words`, `words × {u8 part, ?, u8 kind, ?}`, then the frames, `words` u32 each. Kind 1 = turn, 2 = place (replaces the part's own), 3 = size (256 = 1). A word holds three signed numbers of 10, 12 and 10 bits (x, y, z); turns are in units of 4 (4096 = full turn), R = Rz·Ry·Rx (`0x8002FCC0`).

**Pose** (`0x80015780`): part matrix = matrix of the part it hangs on × (turn, size, place). All matrices go to one shared buffer at `0x800E9C60` (0x20 each, slot 0 = the object itself, slot n = part n), overwritten by the next thing drawn. The object looks along −Z; `0x80014804` turns that to its direction (+0x60 x, +0x64 z).

Checked against the running game: 1034 poses of 78 types in 74 rooms (7,996 parts) agree within 5.3 units, the rounding of the game's whole-number arithmetic. Code: `packages/core/src/formats/objectModel.ts`.

### 2.2a Which programs look for an object by its type — C (main program and all stage programs searched)

Only 0x22 (Professor), 0x51 (flying machine), 0x64 (Jake) and 0x65 (Specter) are looked up by type, and the pink creatures 0x67–0x69 turn into each other. The list of beaten objects (`0x800B8D00`) is read by the code that places objects (`0x80050808`, `0x800509AC`, `0x80050ACC`) and nowhere else. So no door or switch waits for an ordinary enemy to be beaten, and one can stand in for another.

### 2.3 Type catalogue

Names were corrected on 2026-12-24 after drawing every model with its pictures (Conf M = the drawn model leaves no doubt what it is).

Columns: *Conf* = confidence of the name (H = in-game confirmed, M = model is unambiguous, L = guess). *a4 values* = distinct `a4` values seen. Areas are hex area ids (see `emulator-testing.md` §7 for the level names).

| Type | Name (hypothesis) | Kind | Conf | Update handler | Code location | Areas (hex) | n | Model | a4 values |
|---|---|---|---|---|---|---|---|---|---|
| 0x00 (0) | pterodactyl (flying dinosaur) | enemy | M | `0x8013F694` | **overlay only**: 0x18D | 03 | 1 | 20 parts, 200 polys | 1408 |
| 0x01 (1) | Triceratops | boss | M | `0x8013E40C` | **overlay only**: 0x18D | 05 | 1 | 15 parts, 281 polys | 1664 |
| 0x02 (2) | Round pink beast (hippo-like) | enemy | M | `0x80141588` | **overlay only**: 0x18E | 07 | 3 | 7 parts, 103 polys | 550 |
| 0x03 (3) | orange walker (basic ground enemy) | enemy | M | `0x80053550` | **main EXE (global)** | 01, 03, 2D | 9 | 3 parts, 44 polys | 576/640/985/1024 |
| 0x04 (4) | Tyrannosaurus | enemy/ride | M | `0x8013DA44` | **overlay only**: 0x18D | 04, 63 | 2 | 19 parts, 308 polys | 256 |
| 0x05 (5) | robot enemy (purple horns) | enemy | M | `0x80053E98` | **main EXE (global)** | 0F, 12, 65 | 6 | 5 parts, 63 polys | 678/768 |
| 0x06 (6) | Drum machine (blue) | gimmick | M | `0x80055124` | EXE stub → overlay, stages 16 | 40–41, 43 | 5 | 5 parts, 143 polys | 1024/1280/1664 |
| 0x07 (7) | mammoth | enemy/ride | M | `0x8013DCA0` | **overlay only**: 0x193 | 1D | 1 | 17 parts, 297 polys | 256 |
| 0x09 (9) | Polar bear | enemy | M | `0x8013DE5C` | **overlay only**: 0x195 | 23 | 3 | 17 parts, 198 polys | 1536 |
| 0x0A (10) | Grey shark | enemy | M | `0x8013E068` | **overlay only**: 0x192 | 16 | 1 | 9 parts, 118 polys | 1536 |
| 0x0B (11) | Swimming dinosaur (long neck) | ride/platform | M | `0x8013D518` | **overlay only**: 0x18C | 02 | 1 | 14 parts, 191 polys | 256 |
| 0x0C (12) | Drum machine (orange) | prop | M | `0x80055328` | **main EXE (global)** | 40–41, 43 | 3 | 5 parts, 143 polys | 1024/1280 |
| 0x0D (13) | red bird/bat (flying enemy) | enemy | M | `0x800543B0` | EXE stub → overlay, stages 6, 10, 11, 1B, 21 | 0F, 11, 2A, 32, 65 | 16 | 11 parts, 87 polys | 768/896/1024/1088 |
| 0x0E (14) | training-room hologram enemy (walker) | enemy | M | `0x80053550` | **main EXE (global)** | 5D–5F, 61 | 22 | 3 parts, 86 polys | 320/371/550/563 |
| 0x0F (15) | Yellow bug (drops from the ceiling) | enemy | M | `0x80054850` | EXE stub → overlay, stages 6, 8, 9, 11, 1B, 21 | 0F–12, 15, 17, 32, 65 | 18 | 10 parts, 77 polys | 384/396/473/512 |
| 0x10 (16) | green bird/bat (flying enemy) | enemy | M | `0x80054454` | EXE stub → overlay, stages 5, 9, A, 14, 15, 1D | 0B, 16, 18 | 10 | 11 parts, 87 polys | 768/934/1024/1280 |
| 0x11 (17) | Big jungle flower | enemy | M | `0x8013D914` | **overlay only**: 0x18E | 06, 08–0A, 64 | 12 | 15 parts, 55 polys | 473/499/512/576 |
| 0x12 (18) | Jellyfish | enemy | M | `0x80054780` | EXE stub → overlay, stages C, 16 | 1F | 4 | 22 parts, 121 polys | 768 |
| 0x13 (19) | blue bird/bat (flying enemy) | enemy | M | `0x8005454C` | EXE stub → overlay, stages B, C, D | 1D–21 | 15 | 11 parts, 87 polys | 601/768/806/883 |
| 0x14 (20) | Red creature with big fists | enemy | M | `0x800545E8` | EXE stub → overlay, stages 5, F, 15 | 0C | 4 | 8 parts, 67 polys | 473/576 |
| 0x15 (21) | giant dinosaur head (Dexter) | gimmick | L | `0x8013D884` | **overlay only**: 0x199 | 18 | 1 | 6 parts, 117 polys | 256 |
| 0x16 (22) | ninja (blue helmet) | enemy | L | `0x8013E134` | **overlay only**: 0x196 | 25–26 | 10 | 12 parts, 149 polys | 512/896/1024/1152 |
| 0x17 (23) | spinning-top robot | enemy | L | `0x80054780` | EXE stub → overlay, stages C, 16 | 40 | 3 | 5 parts, 119 polys | 768 |
| 0x18 (24) | Ghost | gimmick | M | `0x8013EFF8` | **overlay only**: 0x1A2 | 4B | 6 | 8 parts, 135 polys | 640/806/896/1241 |
| 0x19 (25) | Round platform: **a monkey in a flying saucer starts here** ([below](#saucers)) | platform | M | `0x80054CE0` | EXE stub → overlay, stages 4, 8, C, 10, 15, 1D | 0A, 15, 1F, 2C, 38, 4F | 7 | 2 parts, 36 polys | 256/512 |
| 0x1A (26) | Stone drum with a face | gimmick | M | `0x8013E2BC` | **overlay only**: 0x18F | 0E | 4 | 4 parts, 117 polys | 1536 |
| 0x1B (27) | Monkey gunner (rides the mammoth) | enemy | M | `0x8013E174` | **overlay only**: 0x193 | 1D | 1 | 19 parts, 279 polys | 256 |
| 0x1C (28) | Cratered ball | gimmick | M | `0x80140624` | **overlay only**: 0x199 | 1A | 1 | 1 parts, 112 polys | 256 |
| 0x1D (29) | crab | enemy | M | `0x80054998` | EXE stub → overlay, stages 8, 9, 21 | 14–16, 66 | 18 | 17 parts, 79 polys | 320/364/371/396 |
| 0x1E (30) | armoured knight with axe | enemy | M | `0x80140F84` | **overlay only**: 0x198 | 30 | 1 | 18 parts, 389 polys | 2009 |
| 0x1F (31) | Stone head statue | gimmick | M | `0x8013D8CC` | **overlay only**: 0x18F | 0D–0E | 6 | 3 parts, 91 polys | 512/768 |
| 0x20 (32) | Eight-sided stone block | gimmick | M | `0x8013E86C` | **overlay only**: 0x18F | 0E | 1 | 1 parts, 31 polys | 1536 |
| 0x21 (33) | robot enemy (grey) | enemy | M | `0x80053E98` | **main EXE (global)** | 2E, 33 | 7 | 5 parts, 91 polys | 627/640/704/729 |
| 0x22 (34) | Professor | character | M | `0x80140070` | **overlay only**: 0x1A1 | 47 | 1 | 17 parts, 295 polys | 256 |
| 0x24 (36) | Totem figure | gimmick | M | `0x80141AE0` | **overlay only**: 0x198 | 30 | 4 | 2 parts, 57 polys | 256 |
| 0x25 (37) | propeller pot plant (flying) | enemy | L | `0x8013E7E8` | **overlay only**: 0x197 | 28, 2A–2B | 8 | 7 parts, 102 polys | 768/1536/2048 |
| 0x26 (38) | spitting plant, snow stages (same model as 0x28) | enemy | M | `0x8005467C` | EXE stub → overlay, stages C, D | 1E–21 | 17 | 7 parts, 99 polys | 256/294/320/371 |
| 0x27 (39) | Rainbow crystal ball | enemy | M | `0x8005508C` | EXE stub → overlay, stages A | 19–1A, 1C | 12 | 2 parts, 15 polys | 384/512 |
| 0x28 (40) | spitting plant: green, big eyes (seen in-game in area 2) | enemy | H | `0x800546DC` | EXE stub → overlay, stages 2, 3, 9, A | 02–03, 17–18 | 14 | 7 parts, 99 polys | 627/654/768/960 |
| 0x29 (41) | sea turtle | ride/platform | L | `0x8013D4BC` | **overlay only**: 0x199 | 18 | 1 | 11 parts, 136 polys | 256 |
| 0x2C (44) | Spiked club arm (1) | hazard | L | `0x8013F2CC` | **overlay only**: 0x199 | 1C | 1 | 11 parts, 220 polys | 256 |
| 0x2D (45) | Bony fish (coelacanth) | enemy | M | `0x8013DE78` | **overlay only**: 0x18E | 09 | 1 | 13 parts, 125 polys | 512 |
| 0x2E (46) | rolling boulder | hazard | M | `0x80140BC8` | **overlay only**: 0x18E | 0A | 10 | 1 parts, 24 polys | 4608/4864 |
| 0x2F (47) | red ball (fireball / rolling hazard) | hazard | L | `0x80054C5C` | EXE stub → overlay, stages 3, 7, E, F, 21 | 04, 13, 27, 63 | 13 | 1 parts, 22 polys | 512/576/2048 |
| 0x30 (48) | Monkey in a scripted scene (1) | character | M | `0x800548F4` | EXE stub → overlay, stages 3, 9, A, F | 05, 1B | 2 | 19 parts, 144 polys | 256/1664 |
| 0x31 (49) | robot enemy (factory) | enemy | M | `0x80053E98` | **main EXE (global)** | 38, 3B, 50–51, 54 | 24 | 5 parts, 63 polys | 473/512/550/640 |
| 0x32 (50) | Small fish (swarm) | ambient | M | `0x80055000` | EXE stub → overlay, stages 4, 9, 11, 21 | 06, 08–09, 16, 18, 64 | 20 | 7 parts, 31 polys | 256/384/477/512 |
| 0x34 (52) | Crow | enemy | M | `0x8013E0D0` | **overlay only**: 0x197 | 2C | 1 | 9 parts, 80 polys | 256 |
| 0x35 (53) | Natalie (1) | character | M | `0x8013DC1C` | **overlay only**: 0x1A2 | 4C | 1 | 16 parts, 401 polys | 256 |
| 0x36 (54) | Cannon turret | hazard | M | `0x8013FB7C` | **overlay only**: 0x192 | 17 | 1 | 3 parts, 119 polys | 3072 |
| 0x37 (55) | hanging vine with weight (swing) | gimmick | L | `0x8013D300` | **overlay only**: 0x18E | 06 | 4 | 5 parts, 101 polys | 256 |
| 0x38 (56) | snowman | enemy | M | `0x80054E94` | EXE stub → overlay, stages B, C, D | 1D, 21 | 7 | 6 parts, 134 polys | 627/729/768/883 |
| 0x39 (57) | Clown | enemy | M | `0x8013F7A8` | **overlay only**: 0x1A1 | 47 | 1 | 20 parts, 322 polys | 2432 |
| 0x3A (58) | Big robot with fists | enemy | M | `0x80055174` | **main EXE (global)** | 53 | 1 | 1 parts, 548 polys | 256 |
| 0x3B (59) | Monkey in a scripted scene (2) | character | M | `0x800548F4` | EXE stub → overlay, stages 3, 9, A, F | 17, 25 | 2 | 19 parts, 144 polys | 256/3072 |
| 0x3C (60) | Knight with sword | gimmick | M | `0x80054D94` | EXE stub → overlay, stages 11 | 32 | 1 | 18 parts, 201 polys | 1600 |
| 0x3D (61) | Iron bell on a rope | gimmick | M | `0x8013DC64` | **overlay only**: 0x197 | 29 | 2 | 2 parts, 59 polys | 2048 |
| 0x3E (62) | Dragonfly | ambient | M | `0x80054DD4` | EXE stub → overlay, stages 4, 14 | 06, 35 | 6 | 4 parts, 12 polys | 256/512/601 |
| 0x3F (63) | Big robot (blue) | enemy/boss | M | `0x8013FB34` | **overlay only**: 0x19C | 3D–3E | 2 | 27 parts, 338 polys | 1753/1792 |
| 0x40 (64) | ice block | gimmick | L | `0x8013DD40` | **overlay only**: 0x194 | 20 | 1 | 1 parts, 24 polys | 11264 |
| 0x41 (65) | Speckled yellow rock (breakable) | gimmick | M | `0x8013FA24` | **overlay only**: 0x18D | 03 | 6 | 2 parts, 31 polys | 256 |
| 0x43 (67) | green crystal | gimmick | L | `0x80055174` | **main EXE (global)** | 51–53 | 3 | 1 parts, 66 polys | 256 |
| 0x44 (68) | Igloo (solid: keeps Spike 330 from its middle, G) | gimmick | M | `0x80054E34` | EXE stub → overlay, stages B, C | 1D, 1F | 7 | 7 parts, 46 polys | 256 |
| 0x45 (69) | drum / gong | gimmick | L | `0x8013D9D8` | **overlay only**: 0x197 | 2A, 2C | 4 | 5 parts, 65 polys | 2816/5376 |
| 0x46 (70) | Blue and white fish | enemy | M | `0x8013E090` | **overlay only**: 0x191 | 14, 66 | 8 | 4 parts, 62 polys | 371/550 |
| 0x47 (71) | purple bat | enemy | M | `0x800547F0` | EXE stub → overlay, stages 11, 1B | 2E–2F, 33 | 14 | 12 parts, 59 polys | 256/384/512/640 |
| 0x48 (72) | Walking red mushroom | enemy | M | `0x80140E94` | **overlay only**: 0x19D | 42 | 3 | 8 parts, 114 polys | 256 |
| 0x49 (73) | Walking onion | enemy | M | `0x80053550` | **main EXE (global)** | 0B, 2D, 35 | 10 | 11 parts, 122 polys | 468/550/576/627 |
| 0x4A (74) | Red mammoth head (boss) | enemy/boss | M | `0x8013D368` | **overlay only**: 0x196 | 25 | 1 | 18 parts, 194 polys | 1024 |
| 0x4B (75) | flying wasp robot | enemy | M | `0x80054454` | EXE stub → overlay, stages 5, 9, A, 14, 15, 1D | 39, 3B, 52 | 10 | 11 parts, 127 polys | 614/640/729/768 |
| 0x4C (76) | tank | vehicle/enemy | M | `0x800550CC` | EXE stub → overlay, stages 15, 16 | 38, 42 | 2 | 7 parts, 253 polys | 256 |
| 0x4D (77) | training-room hologram bird | enemy | M | `0x800542C0` | **main EXE (global)** | 5D | 2 | 11 parts, 166 polys | 371 |
| 0x4E (78) | Haunted tree | gimmick | M | `0x8013E9D8` | **overlay only**: 0x18E | 07, 09 | 2 | 10 parts, 114 polys | 256 |
| 0x4F (79) | bomb | hazard | M | `0x8013EC54` | **overlay only**: 0x18D | 05 | 3 | 1 parts, 46 polys | 384 |
| 0x50 (80) | Bouncing ball of leaves | gimmick | M | `0x80054F20` | EXE stub → overlay, stages 4 | 07, 09 | 4 | 2 parts, 19 polys | 256 |
| 0x51 (81) | Big flying machine | enemy | M | `0x80141C90` | **overlay only**: 0x198 | 30 | 1 | 21 parts, 495 polys | 256 |
| 0x52 (82) | Giant catfish | enemy | M | `0x80054F60` | EXE stub → overlay, stages 4, 21 | 08, 64 | 2 | 17 parts, 131 polys | 1920 |
| 0x54 (84) | Dark glass column | gimmick | M | `0x8013D04C` | **overlay only**: 0x196 | 25 | 1 | 2 parts, 33 polys | 256 |
| 0x55 (85) | Coffin | gimmick | M | `0x8013DCE4` | **overlay only**: 0x1A2 | 4C | 8 | 2 parts, 22 polys | 256 |
| 0x56 (86) | clown balancing on ball | enemy | M | `0x8013EE4C` | **overlay only**: 0x1A1 | 47 | 1 | 20 parts, 322 polys | 2432 |
| 0x57 (87) | Wooden barrel | hazard | M | `0x80054FA8` | EXE stub → overlay, stages A, 11 | 19, 33 | 9 | 1 parts, 30 polys | 256 |
| 0x58 (88) | Blue shark | enemy | M | `0x8013E068` | **overlay only**: 0x192 | 16 | 1 | 9 parts, 98 polys | 1113 |
| 0x59 (89) | Spiked ball on chain (1) | hazard | M | `0x80054B38` | EXE stub → overlay, stages 7, D, E, 1D | 13, 24 | 3 | 5 parts, 95 polys | 256/768 |
| 0x5B (91) | Spiked ball on chain (2) | hazard | M | `0x80054B38` | EXE stub → overlay, stages 7, D, E, 1D | 21 | 2 | 5 parts, 95 polys | 768 |
| 0x5C (92) | Spiked ball on chain (3) | hazard | M | `0x80054B38` | EXE stub → overlay, stages 7, D, E, 1D | 13, 24 | 4 | 5 parts, 95 polys | 256/768 |
| 0x5D (93) | Spiked ball on chain (4) | hazard | M | `0x80054B38` | EXE stub → overlay, stages 7, D, E, 1D | 52 | 1 | 5 parts, 95 polys | 256 |
| 0x5E (94) | Spiked ball on chain (5) | hazard | M | `0x80054B38` | EXE stub → overlay, stages 7, D, E, 1D | 21 | 1 | 5 parts, 95 polys | 768 |
| 0x5F (95) | Clown balloon | gimmick | M | `0x8013D738` | **overlay only**: 0x1A1 | 47 | 8 | 7 parts, 98 polys | 256/320/384 |
| 0x60 (96) | Vase | gimmick | M | `0x8013F894` | **overlay only**: 0x1A2 | 4B | 6 | 1 parts, 84 polys | 640/806/896/1241 |
| 0x61 (97) | balloon (green) - model part | part | M | – | model/animation resource only (skipped by `0x80050580`) | 47 | 1 | 7 parts, 98 polys |  |
| 0x62 (98) | Natalie (2) | character | M | `0x8013DC1C` | **overlay only**: 0x1A2 | 4B | 1 | 16 parts, 401 polys | 256 |
| 0x63 (99) | balloon (blue) - model part | part | M | – | model/animation resource only (skipped by `0x80050580`) | 47 | 1 | 7 parts, 98 polys |  |
| 0x64 (100) | Jake | character | M | `0x80141C90` | **overlay only**: 0x198 | 30 | 1 | 18 parts, 295 polys | 256 |
| 0x65 (101) | Specter on hover pod | character | M | `0x80141C90` | **overlay only**: 0x198 | 30 | 1 | 21 parts, 560 polys | 256 |
| 0x67 (103) | Pink horned creature (large) | enemy | M | `0x80054ABC` | EXE stub → overlay, stages 5, 14, 21 | 0D, 36–37, 67 | 6 | 3 parts, 51 polys | 512/729/768 |
| 0x68 (104) | Pink horned creature (medium) | enemy | M | `0x80054ABC` | EXE stub → overlay, stages 5, 14, 21 | 0D, 36–37, 67 | 16 | 3 parts, 51 polys | 512/640/678/729 |
| 0x69 (105) | Pink horned creature (small) | enemy | M | `0x80054ABC` | EXE stub → overlay, stages 5, 14, 21 | 0D, 36–37, 67 | 22 | 3 parts, 51 polys | 512/640/678/729 |
| 0x6A (106) | Mech (yellow) | vehicle/enemy | M | `0x80054BCC` | EXE stub → overlay, stages 14 | 35 | 1 | 17 parts, 221 polys | 1152 |
| 0x6B (107) | Mech (green) | vehicle/enemy | M | `0x8013FD38` | **overlay only**: 0x1A4 | 52 | 1 | 17 parts, 233 polys | 1024 |
| 0x6C (108) | Mech (red) | vehicle/enemy | M | `0x8013EDBC` | **overlay only**: 0x1A7 | 51 | 4 | 10 parts, 303 polys | 2560 |
| 0x6D (109) | shuriken - model part | part | M | – | model/animation resource only (skipped by `0x80050580`) | 25–26 | 2 | 1 parts, 24 polys |  |
| 0x6E (110) | signpost tree - model part | part | L | – | model/animation resource only (skipped by `0x80050580`) | 25–26 | 2 | 1 parts, 46 polys |  |
| 0x6F (111) | Floating ghost face | enemy | M | `0x8013E7A4` | **overlay only**: 0x1A2 | 4B–4C | 6 | 5 parts, 20 polys | 256/1408/2176 |
| 0x70 (112) | Spiked club arm (2) | hazard | L | `0x8013F2CC` | **overlay only**: 0x199 | 1B | 4 | 11 parts, 220 polys | 256 |
| 0x71 (113) | mace arm | hazard | L | `0x8013FFA8` | **overlay only**: 0x199 | 1B | 1 | 9 parts, 248 polys | 256 |
| 0x83 (131) | shot of the spitting plant 0x26/0x28 | part | M | – | model/animation resource only (skipped by `0x80050580`) | 02–03, 17–18, 1E–21 | 8 | 1 parts, 30 polys |  |
| 0x84 (132) | octagonal ring (part of platform 0x19) | part | M | – | model/animation resource only (skipped by `0x80050580`) | 0A, 15, 1F, 2C, 38, 4F | 6 | 2 parts, 48 polys |  |

In-game evidence (**G**, area 2): type 0x28 is a green, big-eyed plant that spits at Spike (seen beside the tree stump in the untouched game); moving its record moves it. Type 0x83 is a resource type (not spawned by itself): a 32-vertex cylinder of radius 160 that occurs in exactly the areas that have types 0x26/0x28, drawn by their code as the shot. (First read as a "palm tree" with a "log".)

### 2.4 Resource-only and overlay-data types

Not spawned by the generic loader. They only provide model/animation blobs.

| Types | Areas | What the models look like (H) |
|---|---|---|
| 0x61, 0x63 | 47 | balloon colour variants (used by 0x5F) |
| 0x6D, 0x6E | 25, 26 | shuriken, signpost tree |
| 0x72–0x77 | 3D, 3E | static machinery parts (factory) |
| 0x78 | 07, 09 | second model for tree-root lever 0x4E |
| 0x79–0x7F | 32 | statue/armour fragments |
| 0x80, 0x81 | 1D | mammoth variants (same mesh as 0x07) |
| 0x82 | 1B | mace arm variant (0x71) |
| 0x83 | 02, 03, 17, 18, 1E–21 | shot of the spitting plants 0x26/0x28 |
| 0x84 | 0A, 15, 1F, 2C, 38, 4F | ring for platform 0x19 |
| 0x85–0x87, 0x8D, 0xB4 | 38, 42 | tank parts / second tank (0x4C) |
| 0x89, 0x8B, 0x8C | 30 | knight colour variants (0x1E) |
| 0x8A | 08 | white bird variant (0x52) |
| 0x8E | 3D, 3E | mech robot variant (0x3F) |
| 0x8F–0x95 / 0x96–0x9C | 35 / 52 | static props (H) |
| 0x9D, 0x9E | 23 | variants of 0x09 |
| 0x9F | 17 | variant of 0x36 |
| 0xA0 | 3D, 3E, 52 | rocket/missile |
| 0xA1–0xA4, 0xB5 | 19, 1D, 33, 1B, 4B | flat quads (shadow/ramp planes) |
| 0xA5, 0xAA, 0xAD | 47 | clown / balloon variants |
| 0xA6–0xA9 | 1C, 1F, 40 | variants of 0x2C, 0x12, 0x17 |
| 0xB0–0xB3 | 4B | claw-arm variants (0x18) |
| 0xC8–0xCB | 44 | TV Tower boss area: UFO and parts (type ≥ 0xB7, overlay 0x19E) |
| 0xD4–0xDE | 53, 56 | Specter Land boss machines (overlays 0x1A5/0x1A6) |
| 0xE6–0xE9 | 46 | vehicles and a blue-haired driver (overlay 0x1A0; H: race against Jake) |
| 0xEA, 0xEB | 57 | final battle: spiky-haired figure on a hover pod and on foot (H: Specter) |

### 2.5 How objects stand before Spike comes near — C (read from RAM in all 78 rooms with objects)

The record gives only type and place. The rest is up to the type's program; the editor's table is `packages/core/src/game/objectLooks.ts`.

| What | Where in the object | Finding |
|---|---|---|
| Size | +0xC8, 10 = as modelled | set to 10 by the loader (`0x800510E4`), other values by the type's program; 38 types differ (4 to 30). Types that wait at size 0 and grow are listed with the size they appear in |
| Motion | +0x7F clip, +0x5C frame | clip 0 for most, 13 types rest in another clip or are shown at a later frame |
| Height | +0x28 against the record | fixed offset for 14 types |
| Direction | +0x60, +0x64 | (2896, 2896) = 45° for most; fixed per record for things that stand still, 47 records in 20 rooms. Living enemies turn towards Spike |

Shown differently on purpose: robots 0x05/0x21/0x31 (folded up until Spike comes) and snowmen 0x38 (hidden in the snow) are drawn standing. Types 0x67/0x68 have the model of 0x69.

Pictures: the room's pack plus archive members 0x04 and 0x09, which are always in video memory (`textures.md`).

### 2.6 Spike — C (layout, picture)

Archive member 0x08, always in memory at `0x80103000`, begins with a directory: `u32 46`, then 46 × (`u16` place in words from the member's start, `u16` kind).

| Entry | At | Content |
|---|---|---|
| 0 (kind 4) | 0xBC | Spike's body: 16 parts, 328 points, 80 colours, 360 polygons, layout of §2.2 with directions |
| 1 (kind 1) | 0x34B0 | 20 small things that hang on him, gadgets among them |
| 2 | 0x8E18 | pickups (§1.1) |
| 3 | 0xD788 | monkeys' faces and gear (level-format.md §6.2) |
| 4–45 | from 0x1035C | ten sets of motions: frames (kind 0xA), clips (0xD, records of 8 bytes: first frame, last frame, step, …) and two more kinds (0xB, 0xC; meaning open) |

The first set has 1,312 frames of 18 words (16 parts + 2), the layout of the monkeys' frames; frame 0 is Spike standing. Drawn like this he is 267 units tall and his soles are on his point. Code: `packages/core/src/game/spikeLooks.ts`.

## 3. Progression data

### 3.1 Stage table = KKIIDDZZ member 0x16 (22), loaded raw to RAM `0x80102400` — C

Loaded by the record `{member 0x16, postprocess 0, dest 0x80102400}` at `0x800A7138`. 16 bytes per stage, indexed by the stage number (`G+0x124`, low half of the area-table info word). Consumers: `0x800965EC`, `0x8009661C`, `0x80096838` and others in `0x80096000–0x80098400`.

| Off | Type | Meaning | → RAM | Conf |
|---|---|---|---|---|
| +0 | u8 | number of areas in the stage | `G+0x128` | C (matches the area table for every stage) |
| +1 | u8 | **monkeys in the stage** | `G+0x186` (`0x800965EC`; stages 0x18–0x1D always return 24) | C (equals the number of spawn rows summed over the stage's level files, for all 20 stages) |
| +2 | u8 | **required captures** (first clear) | `G+0x188` | C use / H name. 3 for Fossil Field (4 monkeys), 4 for Primordial Ooze (6) … |
| +3 | u8 | Specter Coins in the stage | `G+0x18A` (summed over 0x18–0x1D for Specter Land) | C: the sum over all stages is 50 = number of type-4 items |
| +4 | u8 | value used instead of +2 when `G+0x120 == 0x13` | `G+0x188` | H: Time Attack target |
| +8 | u16×4 | four descending time values (e.g. 2700, 2100, 1800, 1331 for stage 1) | – | H: Time Attack medal times in frames |

| Stage | Level | Areas (+0) | Monkeys (+1) | Required (+2) | Coins (+3) | +4 | Times (+8) | Level data: areas / monkey rows / type-4 items |
|---|---|---|---|---|---|---|---|---|
| 0x01 | Fossil Field | 1 | 4 | 3 | 1 | 4 | 2700, 2100, 1800, 1331 | 1 / 4 / 1 |
| 0x02 | Primordial Ooze | 1 | 6 | 4 | 1 | 4 | 3600, 2820, 2100, 1290 | 1 / 6 / 1 |
| 0x03 | Molten Lava | 3 | 7 | 4 | 1 | 5 | 7800, 6300, 4500, 2607 | 3 / 7 / 1 |
| 0x04 | Thick Jungle | 5 | 14 | 6 | 4 | 5 | 9000, 7200, 5400, 2988 | 5 / 14 / 4 |
| 0x05 | Dark Ruins | 4 | 13 | 6 | 4 | 5 | 7800, 6300, 4800, 2525 | 4 / 13 / 4 |
| 0x06 | Cryptic Relics | 4 | 8 | 5 | 1 | 3 | 6600, 5100, 3900, 2377 | 4 / 8 / 1 |
| 0x07 | Stadium Attack (race) | 0 | 0 | 0 | 0 | 0 | 10800, 7200, 3600, 1800 | 1 / 1 / 0 |
| 0x08 | Crabby Beach | 2 | 8 | 5 | 1 | 6 | 6000, 5100, 4200, 2902 | 2 / 8 / 1 |
| 0x09 | Coral Cave | 2 | 8 | 5 | 1 | 4 | 7800, 6300, 5100, 2685 | 2 / 8 / 1 |
| 0x0A | Dexter's Island | 5 | 11 | 6 | 3 | 3 | 6600, 5400, 4200, 2862 | 5 / 11 / 3 |
| 0x0B | Snowy Mammoth | 1 | 6 | 5 | 1 | 4 | 7200, 5700, 4500, 2855 | 1 / 6 / 1 |
| 0x0C | Frosty Retreat | 3 | 9 | 6 | 3 | 4 | 7200, 5400, 4200, 2507 | 3 / 9 / 3 |
| 0x0D | Hot Springs | 3 | 9 | 6 | 2 | 4 | 6600, 5400, 4500, 2668 | 3 / 9 / 2 |
| 0x0E | Gladiator Attack (race) | 0 | 0 | 0 | 0 | 0 | 10800, 7200, 3600, 1800 | 1 / 1 / 0 |
| 0x0F | Sushi Temple | 3 | 12 | 7 | 3 | 5 | 5400, 4200, 3300, 2123 | 3 / 12 / 3 |
| 0x10 | Wabi Sabi Wall | 5 | 10 | 8 | 3 | 3 | 6000, 4800, 3600, 1648 | 5 / 10 / 3 |
| 0x11 | Crumbling Castle | 7 | 20 | 20 | 4 | 3 | 4800, 3600, 2700, 663 | 7 / 20 / 4 |
| 0x14 | City Park | 3 | 13 | 8 | 3 | 2 | 3900, 3000, 2100, 557 | 3 / 13 / 3 |
| 0x15 | Specter's Factory | 7 | 10 | 7 | 2 | 3 | 7500, 5700, 4500, 1908 | 7 / 10 / 2 |
| 0x16 | TV Tower | 6 | 12 | 12 | 2 | 4 | 6900, 5100, 3900, 2374 | 6 / 12 / 2 |
| 0x17 | (unused copy of 0x16) | 0 | 0 | 12 | 0 | 4 | 6900, 5100, 3900, 2374 | 0 / 0 / 0 |
| 0x18 | Specter Land 45 | 1 | 0 | 24 | 0 | 3 | 6000, 4800, 3600, 1682 | 1 / 0 / 0 |
| 0x19 | Specter Land 46 | 1 | 0 | 24 | 0 | 3 | 6000, 4800, 3600, 1682 | 1 / 0 / 0 |
| 0x1A | Specter Land 47 | 1 | 0 | 24 | 0 | 3 | 6000, 4800, 3600, 1682 | 1 / 0 / 0 |
| 0x1B | Specter Land 48–4C | 5 | 5 | 24 | 3 | 3 | 6000, 4800, 3600, 1682 | 5 / 5 / 3 |
| 0x1C | Specter Land 4D | 1 | 4 | 24 | 1 | 3 | 6000, 4800, 3600, 1682 | 1 / 4 / 1 |
| 0x1D | Specter Land 4E–56 | 9 | 15 | 24 | 6 | 3 | 6000, 4800, 3600, 1682 | 9 / 15 / 6 |
| 0x1E | Final battle | 0 | 0 | 3 | 0 | 0 | 10800, 7200, 3600, 1800 | 1 / 0 / 0 |
| 0x1F | Time Station | 0 | 0 | 0 | 0 | 0 | 10800, 7200, 3600, 1800 | 3 / 0 / 0 |

`G+0x186`/`0x188`/`0x18A` are filled by `0x80096838` when a stage is entered. The total of column +1 is **204** (all monkeys), the total of +3 is **50**.
**Adding or removing a monkey in a level file therefore needs the matching change of byte +1 (and possibly +2) of that stage's entry in member 0x16**; the level file itself has no stage total. Member 0x16 occupies one sector (2,048 B, 36 entries used).

### 3.2 Specter Coins — C

* 50 coins are `.ITM` type-4 records, at most one per area (collected list keyed by area id, §1). Areas with a coin: every area listed under type 4 in §1's survey; per-stage counts are column +3 above.
* The other 10 come from the two race stages: `0x800963DC(area, result)` adds **+5** to `G+0x16A` the first time a race is won (`result == 8`) — area 0x13 sets bit 0x10, the other race (area 0x24) bit 0x1000 of the flag word `0x800DFDD0`.
* Counter `G+0x16A` is capped at 60 (`0x80078BF0`). 50 + 2×5 = 60.

### 3.3 Other tables — C addresses, H meaning where noted

| Address | Content |
|---|---|
| `0x800B3858` | s16 per stage: first area id of the stage (`0x8009764C(stage)`). Used to turn an area id into the "area index in stage" (must be < 8, else `item.c: sight_idx overflow` / `zako.c: sight_idx overflow`) |
| `0x800B389C` | area ids 2, 6, 0x0F, 0x14, 0x1E, 0x35, −1 (H: first areas of the stages that start with a gadget tutorial) |
| `0x800BF2B8` | 8 × u32: per area-in-stage bitmask of collected items (bit = item record index) |
| `0x800B8D00` | 8 × u32: per area-in-stage bitmask of defeated/removed objects (bit = index among spawnable records) |
| `0x800DFB70` | collected Specter Coin list (area ids) |
| `0x800DFCC0` | gimmick state bitfield (`0x800962F4(id)` / `0x8009632C(id)`) |
| `0x800DFDD0` | race results / flags (§3.2) |

Not found yet: where the per-monkey "caught" bits are stored in the save data (the capture routine was not traced).

## 4. Where this stopped / next steps

Work was paused on request; everything above is static analysis.

Done and confirmed (C): item type effects and the unused 8 bytes (§1); `.ZED` section/record layout, spawn filter, 16-slot limit, handler table and its three code-location kinds (§2.1); stage table in member 0x16 and the Specter Coin sources (§3).

Half-done:

1. **Type names (§2.3, §2.4)** are read off model renders only. No handler was traced far enough to confirm behaviour (enemy vs. platform vs. prop), and record fields `a4`/`a6`/+0x0C/+0x10 are understood only through two helper calls. Names marked H in the table were seen in the game.
2. Types ≥ 0xB7 and the resource types: which overlay function consumes each one was not traced.
3. The per-monkey "caught" bits in the save data and the monkey behaviour tables (monkey section header +0x08…+0x24) were not found, so "adding a monkey" is confirmed only for the level file and the stage total (level-format.md §9.3).
4. Collision: block E types other than 3 and the meaning of zone types 0/8 are open, 3 is a guess, 2 is a conveyor belt (level-format.md §5.4, §5.5). Curved ramps and tubes: solved, §5.4a.

Next steps, in order: (a) in-game test of one appended item, one appended object record with the record table moved (`rec_off`), and one added monkey plus the member 0x16 total; (b) trace the three global handlers (`0x80053550`, `0x80053E98`, `0x80055174`) to name their record fields; (c) confirm type names with emulator screenshots per area; (d) find the monkey capture flags.

## Saucers

**G, in-game** (`4F`, played on a mixed disc). Object type 0x19, the red round platform (rooms `0A`, `15`, `1F`, `2C`, `38`, `4F`), is a launch pad. A monkey waits under it and takes off in a saucer when Spike comes near. It circles 250 to 870 above the ground, up to some 1,300 from its pad towards Spike, 25 to 35 a pass, and never keeps its height. Shots of the slingback bring it down (it smokes after a hit); then the monkey sits dazed on the ground for some 60 to 70 passes and runs. Its state byte stays 4 all the time, so a script tells the two apart by the height: whoever flies bobs up and down in every pass.

**The slingback's shot** starts at the eye of the target view, 200 above Spike's feet, and flies dead straight, 205 a pass, without falling. Its place stands at `0x800BF30C` (3 × s16).
