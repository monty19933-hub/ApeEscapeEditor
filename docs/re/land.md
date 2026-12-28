# New land: how a random level becomes a room of the game

Code: `packages/core/src/land/`. Marks as elsewhere: **C** confirmed in the program or in data, **G** seen in the running game, **H** hypothesis.

## 1. What a random level is

One edit of type `land` (a packed map, a style, a seed, places of starts and ways out) and ordinary edits for everything on it: monkeys, trees, enemies, pickups, a robot, the sky. All carry `made: <code>`. Without the `land` edit the room is the original again.

A build runs in two stages: `landLevel` (build.ts) turns room + land into a complete, parsed room; then `compileLevel` applies the ordinary edits to that room as if it came from the disc.

| File | Does |
|---|---|
| `shape.ts` | nine kinds of level: a sketch of levels, rock, water, nothing; caves for the ways out; slopes and bridges until every place can be reached; then real heights |
| `plan.ts` | the map: 512-unit cells, heights upwards in steps of 16, packed as text |
| `mesh.ts` | ground, rock, walls, slopes, bridges, water as the game's own heightfield and models |
| `solid.ts` | wall grid (collision blocks A and B), water, lava, pits (block C) |
| `paths.ts` | the network of path points for monkeys |
| `pictures.ts`, `themes.ts` | 21 styles from pictures the game uses together; edges between two grounds are put together from both |
| `props.ts`, `worlds.ts`, `furnish.ts` | 136 pieces of scenery from the game's rooms, which of them belong together, and where they stand |
| `movers.ts` | platforms that move: where lifts and ferries fit, and which pieces of the game they are (§3a) |
| `draw.ts` | the pencil: strokes on the map, and making everything around them fit again |
| `slits.ts` | finds places that only scenery closes off, and takes the smallest piece away |
| `scenes.ts` | the camera scenes that a room's program shows |
| `dress.ts` | places for plants in rooms that keep their land |
| `race.ts` | Jake's way, the finish and the little map of a race |
| `generate.ts` | from a wish (seed, kind, style, size, difficulty) to edits; `LandMaker` |
| `landCode.ts` | the code of a wish, `XXXX-XXXX` |

`LandMaker.room` compiles what it made and, if it does not fit, takes scenery away and tries smaller land, up to six rounds. The same wish always gives the same edits; a test watches this with a fixed hash. **When the rolling changes, `VERSION` in `landCode.ts` has to go up**, so that old codes are refused instead of giving another level. Versions from 3 on keep clear of the randomizer's codes. 4 came with the rules against traps (§3), 5 with platforms that move (§3a): the same dice give other land since.

74 rooms can be made anew: 63 ordinary ones, the two races ([races.md](races.md)) and nine rooms of Specter's last levels (`48`, `4D`–`52`, `54`, `55`; what the story needs from them: [story-events.md](story-events.md)). Bosses, rides, training rooms and the Time Station keep their land and can get new colours (§5). The four demo rooms stay as they are.

## 2. Rules the game sets

* **Width and depth must be multiples of four cells** — C, G. `0x80043A8C` draws the ground in blocks of 2 × 2 cells and leaves out blocks beside the camera. It works out the middle as `((size>>1) − (size>>2))·1024 − 0x400 + 0x200`, which is right only for multiples of four. With 22 cells, blocks next to the camera were never drawn (holes in 9 of 16 rooms looked at; none after the change). Odd sizes are drawn wrongly altogether; no room on the disc has one.
* **Which ground is drawn** — C. Terrain structure `0x800EBFA0`: +8 cells, +0x10 pictures, +0x14 heights, +0x18 one byte per 2 × 2 block (0xFF: leave out). Bit 0 of a cell: drawn. One stands on ground that is not drawn as well: the query `0x80043400` only asks for bit 1 of the header.
* **Holes** — C, G. So a place without ground needs bit 11 in its cell word (level-format.md §4.2). Before that was known, Spike could walk through the air beside islands. Cells under a bridge over nothing are holes too. Falling costs a life and leads back to the start (rooms 0x18, 0x26, 0x32, 0x43).
* **When a piece is drawn** — C, G. Decided by the middle of its box. Left out if `z + r + 512` is below 0, `2|x|` or `3|y|`, or if `z − r` is beyond the far limit, unless bits 8–11 of its flags are all set. `r` = bits 28–31 × 512; far limit = 4 × fogNear + 1024, with fogNear from s4+0x2C if the u16 at s4+0x28 is not 0, else 1200. New land sets the limit so that the whole room is seen. Ground and the high rock beside it must not share a model: the middle is then far up, and the ground vanishes when the camera sinks behind a standing Spike (seen after 16–20 s in the races). So `mesh.ts` gives ground models of their own and works out `r` from what the test needs; beyond 15 the piece is always drawn.
* **Models** — C. At most 32 colours, 351 corners, 319 polygons; 63 corners if flag bit 12 is set. Offsets in the library reach 0x3FFFC bytes. The game's own floors are mostly 512 × 512 polygons, so are these.
* **Camera zones have to go** — C, G. Section 5 (`CAM.`, level-format.md §8) holds boxes in which the camera behaves differently. Left over on new land they gave far-away cameras (rooms 0x1F, 0x29, 0x43). The build sets the counts of the two kinds of boxes to 0.
* **Camera scenes have to stay** — C, G. The third list of the same section is no zone at all: it holds short scenes that a room's program starts by number, for example when the last monkey of the room is caught. Meanwhile the lock word `0x800F4450` is 7 and Spike stands still. A scene that does not exist only prints an error, and nothing ever clears the lock: with the count at 0, room 0x2D stopped the game for good once its five monkeys were caught. So `scenes.ts` keeps all of them (28 rooms with new land have 1 to 4) and turns each into a look of 60 frames at a way out, first of all at one that a script used to open. The camera stands in front of the open side of its cave (at most 45° to the side, `mouthOf`), as low as it can without anything in the way.
* **Zones that hide scenery have to go** — C. Typed record 0x08 (→ `0x80043380`).
* **Faded palettes have to go** — C, G. Rooms 0x1B, 0x1C, 0x1E and 0x22 have a value other than 0 in the u16 at s4+0x2A. The game then writes darkened copies of all palettes to video memory x 576–639, y 256–511 (`0x8005E7EC`), over pictures brought from elsewhere.
* **Moving water** — C, G. Typed record 0x20 (`0x800690E8`) copies one picture onto another, shifted a little each time. New water gets such a record, with a second picture that differs in one dot. If the room has no place for the two pictures, the water stands still.
* **Paths** — C, G. Block of section 8: u16 @+0 = 5, s16 @+2 where the links are, u16 @+4 count and s16 @+6 place of the third table. A point has the number of its links @+10 and the first link @+11, with bit 0x4000. The block may lie anywhere in the level: its address is section 8 plus a u32 that wraps around. Points further apart in height than 230 are not joined.
* **Ways out** — C. On the disc: 152 boxes (type 1), 11 balls (type 0, first half width = radius), 7 of type 2, 2 opened by a script (type 3). Scripts belong to the old land, so type 3 is written as type 1. A way from a room to itself is parked far below.
* **Shared textures** — C. Rooms 0x04/0x63, 0x08/0x64, 0x0F/0x65 and 0x14/0x66 share a texture pack. What the other room shows is left alone.
* The room may be 332 KB (memory-budget.md). Two whole games: middle 209–284 KB, most 330 KB.
* **No wagon.** A wagon (mechanism type 37) seizes Spike when he arrives in `48` from anywhere but its first door. Without rails the ride never ends, so new land leaves it out ([bosses.md](bosses.md), Rides).
* **Slopes one slides down.** Ground steeper than about 527 on 512 gives no foothold: Spike slides (action 162) and can neither walk nor jump. If it ends at a wall, or in a corner between walls, he is wedged for ever. `gutters` in `shape.ts` finds such places; their foot is raised, or the shape is drawn again.
* **Cut corners.** The middle of a cell beside a cut corner lies on the plane of its open half. It once took the lowest of all four corners, and the one hidden inside the block can be far lower: a funnel, one cell wide. `research/traps.mts` searches a finished disc for both.

## 3. Rules for a good place (ours)

* One jump gets Spike up 338 units; steps in new land are 256 (a little more out of water). Every monkey, pickup, start and way out can be reached on foot from the first start; tests check it with the game's collision data (`game/footing.ts`).
* Nobody falls out: rock goes on 3072 units above what one sees, the open sea has a fence, islands stand over a pit that puts Spike back.
* **Nobody gets stuck** — C, G. From every place one can get to, falling included, there has to be a way back. `pitfalls` (shape.ts) searches the map for places without one: hollows, gaps beside bridges and slopes, the space under a bridge. In 150 sketches of each kind there are none left. Then `slits.ts` does the same on a grid of 128 units with the scenery standing on it. Ground steeper than 45° counts only downwards. Checked with the finished collision data of all 74 rooms of five games. What is left: ground whose only way out leads through lava or acid (it costs cookies, at worst a life), a slit narrower than Spike, water closed in below a bridge where he does not fit in, and a few corners about 30 units high that are a little too steep to walk. One jump clears those: tried in the game in room 0x2B from three spots, 5 to 8 seconds to the next cave.
* Ways out are caves in the rock. Of up to five maps the one is taken where the arrival looks onto most land (`outlook`).
* **Enemies beside a pit** — G. A hit throws Spike about 400 units, not quite a cell, and in a room with pits that costs a life. In test walks one robot on a two cell wide path threw him down every time. So with pits no enemy stands on the way, less than 2 cells from an edge or from a way along an edge, or less than 3 from a bridge (`furnish.ts`: `BRIDGEHEAD`, `EDGE`, `REACH`). On other land they may stand on the way, as in the original.
* **Monkeys beside a pit** — G. A monkey's shove costs no cookie but moves Spike by 750 units and more; in room 0x02 one pushed him off right behind a bridge, four times out of four. In rooms with pits their attack is at most 0 (easy), 1 (normal) or 3 (hard) of 5 (`generate.ts`: `SHOVES`).
* The bed of the open sea rises to the surface at the edge of the map, or one looks past its end through the water into nothing (seen in the game in room 0x28).
* Trees stand in groups at the foot of rock, stones where a cliff begins, large things in the open; nothing stands in a way out or on the only path.
* No two levels of a random game have the same name, and with style "Any" none have the same style.

## 3a. Platforms that move (`movers.ts`)

One to four in a room, except in races and on empty land: lifts up a wall one would otherwise walk around, ferries over water or a pit, and in most rooms a rock with a life or a big chip on it that only a platform leads to. How they move: [moving-things.md §7](moving-things.md). 17 platforms of the game are used, one kind per room, chosen by style; the wooden and the stone one take little space and are tried when the others do not fit.

* **Nobody needs one.** Everything but the treasure can be reached on foot, also while every lift is down and in the way. Decorations and pickups keep to that: they never close the way around a lift.
* **One gets on.** A lift covers the ground it stands on, so beside it there has to be ground at most 290 below its top (a jump is 338). On a ledge with steps on all sides it was 384 (found in room 0x02).
* **Nobody gets stuck.** `pitfalls` knows the platforms as ways to and fro; without that way there is always another one, or a jump down.
* **The solid part is 128 thick, and a lift stands on level ground** — C, G. Then whoever stands under it is set on top when it comes down, unharmed; why, and what happens otherwise: [moving-things.md §7](moving-things.md). The 2 × 2 cells under a lift are made level (they differ by at most 96 before). With 256 Spike was shoved aside by up to 768 or pressed into a wall, which cost all five cookies at once (rooms 0x06, 0x08). On ground that rises by only 13 to 112 under the lift the same happened to 128 ones (rooms 0x01, 0x03, 0x0A, 0x38). Pieces that look thicker sink into the ground.
* **Ferries stay 120 above the water with their underside** — G. A swimmer reaches 100 above the surface. A ferry that touches one presses them under and against the bank, which was the end every time (room 0x3C, five spots of nine). Now they swim through below it.
* No enemy stands near the places where one waits (as beside bridges, §3), and platforms keep 6 cells apart.
* Land drawn by hand: a lift goes up and down with its ground, a ferry keeps its height whatever is drawn below it.

## 4. Drawing land by hand

`drawLand(plan, stroke, place)` changes the cells under the pencil and then settles everything around them by the rules above: walls where heights differ, shores, no ground under water, no slope to nowhere, bridges with both ends. Refused, with a reason for the user: cells where Spike arrives or leaves, water and pits in one room, a map without a place left for a monkey, a race Jake can no longer finish. A place one could not get out of again is drawn all the same, with a warning. `redraw` takes along what stands on the land. Checked with thousands of random strokes (`draw.test.ts`, `race.test.ts`), and in the running game: 6 of 6 monkeys of two drawn rooms reached.

## 5. Rooms that keep their land: new colours, a new sky, plants

Bosses follow fixed coordinates in their programs, rides follow rails, and in the Time Station every place has a meaning. New land would break them (22 rooms: `30`, `44`–`47`, `49`–`4C`, `53`, `56`–`58`, `5A`–`62`). So only what one sees changes. `project/repaint.ts` does the colours:

* **Palettes** in the texture pack get the colours of a style: floor, wall, water and sky each those of their role, light and dark as before. A transparent colour stays transparent.
* **Left alone**: palettes that characters, objects or pickups use, and those of another room that shares the pack.
* **Light** (colours at the corners of models) moves to the style's colour, less strongly.
* The sky is tinted.

Then `LandMaker.recolour` adds what fits into the room's memory:

* **A new sky** of the style, where the room has a sky at all (`44`, `46`, `57`).
* **Up to 12 plants** or other small pieces of the style, up to three kinds, 900 units apart. They are never solid, so no way and no program can notice them. `dress.ts` looks for the places: drawn ground that can be reached, does not move and is not under water, next to a wall, and 640 units away from starts, ways out, pickups, objects, monkeys, routes, robots and everything that moves.
* Nothing is added where there is no memory left (`30`, `47`, `4B`, `53`, `56`), or no such place (`49`, `4A`, `5B`). The Time Station has 1 KB too little for the pictures of some styles.
* Whoever has placed something in such a room by hand only gets the colours; a sky or ground chosen by hand stays as it is.

The ground of most trainings is an invisible heightfield with drawn pieces on top, and some rooms have no origin for their collision grid: `Footing(level, true)` covers both.

Edit: `{ type: 'look', area, colours: <style> }`. Colours come first, all other edits after them, so things brought from other rooms keep theirs. All 22 rooms were looked at in the running game, most of them played through ([proof](../proofs/random-levels.md)). `49` and `4A` are rides that show nothing when one is put right into them, and the test cannot get past the scene of `56`; all three behave the same on the original disc.

## 6. How a room was tested on foot

`research/walk_ways.py` lets Spike walk whole ways with the stick and the jump button, `research/play_game.py` plays levels. What had to be learned for it:

* **Exact steps**: `Emu.ticks(n)` lets the game do exactly n passes of its main loop. Without it, how he walked depended on how busy the computer was. Only switch it on when the room is running, not while the game starts or loads.
* **Spike runs only if the stick is pushed all the way** (length 127). At 126 he walks, half as fast.
* Between two jumps the button has to be let go for a moment, or the game sees only one.
* Sliding along a wall must not be taken for a wrong camera angle.
* Walking speed 15 units per 1/30 s, running 30, Super Hoop 62. Ground up to 45° can be climbed, steeper ground not.
* **Which way the camera looks**: take it from where the camera is (`0x800F45A8`) and where Spike is. The stored angle `0x800C0FDC` is up to 155° wrong after he arrives or is put somewhere.
* **Wait until Spike stands** before putting him anywhere. He walks in by himself, and whoever moves him meanwhile sends him on over the next edge.
* `research/catch_all.py` catches every monkey of every room and looks whether the game goes on afterwards. Each room is a start of its own: after a jump from another level the game has no monkeys in the room, and the test would say nothing.
