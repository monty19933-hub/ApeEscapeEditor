# Bringing things from one room into another

How scenery, sky, ground and objects travel between rooms, what the game allows, and what it does not.
Tags: **C** = confirmed from code and/or bytes on this disc, **G** = confirmed in the running game, **H** = hypothesis.
Code: `packages/core/src/project/importAssets.ts` (textures, barriers), `levelEdits.ts` (`placeModel`, `addScenery`, `replaceSky`, `gatherImports`), `game/objectTypes.ts` (`stubRunsIn`, `partsOf`). Tests: `packages/core/test/import.test.ts`.

## 1. Video memory: what belongs to a room — C, G

| Area of video memory (words) | Owner |
|---|---|
| x 384–895, y 0–255 | the room: filled by its texture pack |
| x 512–639, y 256–511 | the room: ground tiles (page `0x18`: 16 tiles of 64×64 in 8-bit colour) |
| x 880–895, y 240–255 | the room: 16-colour palettes of the ground tiles (inside the first area) |
| everything else | always loaded: screen, Spike, gadgets, monkeys, common enemies |

* **Models may point outside the room's areas.** Common enemies (robots 0x05, 0x31…) take part of their pictures from the always-loaded area. Those references must stay as they are (`ownMemory`). Moving them made the robots' bodies invisible (G).
* **Free space** = what the room's pack does not load + what only removed scenery used. Pictures in the pack that nothing readable refers to count as taken, because the room's program might use them. A picture of which removed things used at least 60 % and nothing else uses any part goes as a whole.
* **Moving textures** (§1.1): both rectangles of each entry always count as taken.
* **Shared packs:** the demo rooms load the same pack as some regular rooms. What the other room shows stays.
* The pack may be as large as the largest one on the disc (`0x45800` bytes; `PACK_MAX_BYTES`).

Every picture used by an imported model gets a new place on a texture page, and its polygons' page, palette and UV fields are rewritten. Pictures already loaded at the same place with the same content stay where they are. Pictures that only touch at an edge are first kept together; only if that does not fit are they cut apart, which costs one row of pixels at the seam.

**Check:** every kind of scenery in the regular rooms was brought into a cleared Fossil Field and compared pixel by pixel with the original (about 2.5 million samples, 1,484 groups of up to six kinds): no differences.

### 1.1 Moving textures — C, G

Water, lava, lights and some palettes move because the game copies parts of the video memory. The typed record 0x20 (geometry `s4+0x34`, level-format.md §4.6) points to a list; a room has one list only. `0x800690E8` reads it when the room starts, `0x800691F8` goes through it in every frame. It ends at an entry of kind 0. Number of entries `0x800B98F0`, place `0x800B98F4`, frames `0x800EC350`.

| Off | Entry, 16 bytes |
|---|---|
| +0x00 | u8 kind: 1, 2, 3 |
| +0x01 | u8 once |
| +0x04, +0x08 | u16 x, y **from**; u16 x, y **to** (words of video memory) |
| +0x0C, +0x0D | u8 width, height |
| +0x0E, +0x0F | u8 a, b |

* **Kind 1:** a copy. With "once" set only when the room starts, otherwise in each frame where `(frame + a) % b` is 0. Pictures that take turns are a ring of such copies.
* **Kind 2:** flows. At the start *from* is copied to *to*, which serves as a backup. Then in each frame *from* is drawn anew out of the backup, moved by `floor(frame · b / 4) % height`; a = 0 turns the direction round.
* **Kind 3:** copies from the screen, only in room 0x51. Cannot be taken along.
* Copies are put in front of the drawing list, so they run from the last entry to the first. Rings only work because of that.
* The rectangles can be palettes too: rooms 0x04 and 0x63 move 13 of them, the pictures stay.

**A piece brought from another level takes its movement along** (since version 1.6). The pictures of a group of entries are placed as one block in free video memory, the entries are written for the new places, and the room gets a new list: its own entries first. Movement that the room has already, in the same place, is shared. At most 40 entries, a few more than the fullest room of the game has. If there is no space for the second pictures, the piece comes as before and stands still.

**Checks.** The copies of 64 frames done by a program after the rules above, for 214 pieces from 70 rooms brought into room 0x05: every texel of every polygon the same as at home (`moving-textures.test.ts`). Into rooms that are not cleared: a waterfall flows in 94 of 97 and stands still in 3. In the game: `docs/proofs/phase7-moving-water.jpg`.

## 2. Models — C, G

* A library model is one block of bytes; it ends 8 bytes after its last polygon, or with its animation schedule if it has one (96 models, level-format.md §4.3). It contains no absolute addresses. Until 2026-12-24 the schedule was cut off: a pulsing block from room 0x0B flashed pink and green instead.
* The library (`G+0x224`) is an offset table. The game does not compare a model number with the table's length, so a new entry may stand anywhere behind it. Offsets count from the library's start and must stay within `0x3FFFC` bytes. The number itself is 16 bits as well, so the entry must also stand within that reach.
* That reach is the limit in full rooms: 17 of the 84 regular rooms checked (0x09, 0x0B, 0x16, 0x17, 0x1D, 0x21, 0x23, 0x30, 0x35, 0x37, 0x47, 0x4B, 0x50–0x53, 0x56) took no foreign scenery until 2026-12-27, unless some of their own was removed.
* **A gap behind the geometry.** No section refers to another one by address (level-format.md §9.1). So when models do not fit within reach at the end of the file, the sections behind the geometry move back and the models go between. Only what needs the reach (entries and models) goes there; collision, instance list and the rest stay at the end. The space of removed models is used first, as before. Codes of mixes and random levels from before keep the old places (`keepPlaces`), so that they give the same bytes.
* What fits now, tried with 40 pieces from other levels per room: all 17 rooms take some (3 to 26), and rooms that were nearly full take far more (0x1B 6 → 40, 0x2F 1 → 38, 0x32 15 → 40). What ends it now is memory (166 sectors) or the space for pictures. Room 0x4A has only 31 KB within reach left.
* **Check:** 28 such rooms filled up and played next to the original: all load, with the same objects and the same number of monkeys (docs/proofs, `phase7-full-rooms.jpg`).
* Render types that can travel: 0, 1, 3, 4, 5, 8. Type 3 needs a slot in a table of 32 (`RT Model Over!!`), so at most 32 such pieces per room.
* **Collision** comes along as a copy of the piece's own volume. A piece without one gets a box when "Solid" is ticked.

## 3. Sky — C, G

Sky pieces are instances with render type 4 or 5. They are replaced one for one; leftovers become parked scenery. The background colour and haze (`s4+0x20 … 0x2F`) come along.

## 4. Ground — C, G

One of the other room's ground tiles is copied into a free tile, and every cell of the flattened heightfield points to it, with the other room's most common tint. It needs a heightfield of the room's own that is drawn. Room 0x14 shares its pack with a demo room that uses all its tiles, so its ground stays.

**Rooms as they are** (not cleared) can have another ground as well. The room's most common tile becomes the chosen look, all its other tiles become the next look of the same level, so a path still differs from the grass. Shape, collision and the surface word (upper 16 bits of a cell) stay byte for byte. The room's light and shade stay too, softened to at least 40 %: shadows that hardly show on dark grass were black holes in pale sand. Only the heightfield changes: hills and paths that are scenery pieces keep their look, and edges between the two can show.

## 5. Objects and enemies — C, G

An object needs its record, model, motions, route, its **parts** (other object types it fetches by number, `PARTS` in `objectTypes.ts`) and its **program**. The program decides where it can live:

| Program | Where it can live |
|---|---|
| main program (`global`: 0x03, 0x05, 0x0C, 0x0E, 0x21, 0x31, 0x3A, 0x43, 0x49, 0x4D) | every room |
| `stub`: a function in the main program jumps to a fixed address in the stage's program | rooms of the listed stages that load **that** program |
| `overlay` | rooms with the same program (archive member) |

**One stage can have several programs.** In these stages a stub's address holds something else in some rooms, and the game hangs while loading (G: rooms 0x3B, 0x3D, 0x3E, 0x44, 0x51, 0x53 with a guest; the same rooms start without one):

| Stage | Program the stubs are written for | Rooms with another program |
|---|---|---|
| 0x15 | 0x19B: rooms 0x38–0x3A | 0x3B–0x3E (0x19C) |
| 0x16 | 0x19D: rooms 0x3F–0x43 | 0x44 (0x19E) |
| 0x1D | 0x1A4: rooms 0x4E–0x50, 0x52, 0x54, 0x55 | 0x51 (0x1A7), 0x53 (0x1A5), 0x56 (0x1A6) |
| 0x21 (demo) | differs per type | 0x63–0x66 |

Checked for all stub types, stages and programs by following every stub to its target address: 111 combinations are allowed and all lead to the start of a function; 1,257 are refused and none does. (Two objects of the original stand in rooms without their program: type 0x32 in room 0x18 and type 0x4B in room 0x3B.)

Room 0x56 did load with its guests before the rule existed, but nothing sensible stands at the address, so it is refused as well.

Not transferable: rocks of type 0x50 (their machine crashes the game when there is an extra one, objects.md §2.1a).

**Robots 0x05 and 0x31** lie folded flat on the ground until Spike is within about 768 units. That is so in their own levels too.

## 6. Flat colours — C, G

Polygons without the shading bit (GPU code bit `0x10` clear: `0x20`, `0x24`, `0x28`, `0x2C`) have **one** colour: the first index. The other three fields hold leftovers (they differ from the first in about 14,300 polygons on the disc). Using them drew the sky of Snowy Mammoth as a blue and purple chequerboard in the editor, while the game shows it evenly.

## 7. Limits a player can notice

* Water and lava move on a piece brought elsewhere, unless the room is too full for the second picture that this takes; then they stand still (§1.1).
* Sounds: a guest sounds as it should (§8).
* Pieces with animation programs of their own (other render types) are not offered.

### 7.1 Rooms with faded palettes — C, G

Rooms 0x1B, 0x1C, 0x1E and 0x22 have a value other than 0 in the u16 at s4+0x2A. The game then writes darkened copies of its palettes to video memory x 576–639, y 256–511 (`0x8005E7EC`). Pictures brought from other levels used to be put there and came out scrambled, for example a borrowed sky in room 0x22 (found and fixed 2026-12-25). That part of the memory now counts as taken in these rooms.

## 8. Sounds of guests — C, G

The game's effects are described in [gameplay-ram.md §7.1](gameplay-ram.md). In short: numbers below `0xAC` are always loaded; numbers from `0xAC` mean something else in every stage, because they come from the stage's own bank. A guest would sound wrong if it asked for a number of its old stage. It never does:

* **Main program** types ask only for numbers below `0xAC` (all code reachable from their handlers read; every number is a constant).
* **Stub** types run the code of the stage they are in, and that code asks for this stage's numbers. The part in the main program, which all stages share, asks for none. The wooden barrel plays `0xB2` in room 0x2F as a guest (G).
* **Overlay** types only go to rooms with the same program, and each of the 31 programs always comes with the same set of level sounds: in the six programs whose rooms use two sound members (0x5F/0x62, 0x67/0x6C, 0x9D/0xA0, 0xA5/0xA8, 0xD5/0xD8, 0xFB/0x102), header and samples of the effects are byte for byte the same.
* No program asks for a number beyond the end of its bank.

In the running game: 70 rooms with one guest each (62 types), standing beside it and noting every sound it starts. 8 guests made one in these few seconds, 5 of them with level sounds (types 0x00, 0x09, 0x3C, 0x40, 0x57), and each got a voice, as on the original disc (0x00, 0x09 and 0x3C compared at home). What was checked are numbers, banks and voices; nobody has listened, because the test emulator is silent.
