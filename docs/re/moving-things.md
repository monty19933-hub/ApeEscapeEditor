# Things that move

Platforms, lifts, falling and pushed blocks, wheels, bars. All of them are volumes of block C ([level-format.md §5.4](level-format.md))
that the main program moves by itself; the room's own program is not needed. C = read in the code, G = seen in the running game,
H = guess. Offsets are those of the 56-byte volume record, "pass" = one pass of the main loop (30 a second).

## 1. The loop (C, G)

`0x80088AB8` goes through all volumes in every pass, **from the last to the first**, unless `*0x800F4450 & 8` is set. The low four bits of the flags (`+0x18`) decide:

| Flags & 0xF | Meaning |
|---|---|
| 1 | stands still; only its events are looked at (`+0x30`, if there are any) |
| 2 | moves: handler by kind, then its events |
| 3 | nothing at all |

The handler table is at `0x800B3344`, by the kind (low byte of `+0x12`):

| Kind | Handler | What it does |
|---|---|---|
| 0 | `0x80088D78` | falls: shakes by ±32 for `+0x32` passes, then falls with 8 more per pass (`+0x1C`) until it meets ground, or is gone below y = 0xC00 |
| 1 | `0x80088F2C` | a block Spike can push, with gravity |
| 2 | `0x800892C4` | follows a path (§2) |
| 3, 4, 5 | `0x800895F0` | goes round in a circle (§4) |
| 6 | `0x80089B10` | turntable |
| 8, 0xC, 0xE | `0x80089D6C` | follows a path one node per pass, without anything in between; 0xC also takes its size from the node, 0xE is a bar (§5) |
| 9 | `0x8008A4B0` | zones |
| 0xA | `0x8008A91C` | follows where something else puts it |
| 0xD | in the room's program | the roller coaster |

The place on the map (`0x800889B4`: one of the bits 1, 0x10, 0x100, 0x1000 for the quarter) has to match the zone mask `+0x20`; the
loader gives every kind except 0 and 9 the mask 0x1111, which is everywhere.

After each move the linked scenery piece (`+0x0E`) gets the new place (the loader `0x80088758` also puts it there at the start), and `0x8008AA6C` carries Spike along if he stands on the
volume (`0x800EC238` = its index), as long as it moves at most 512 sideways and 1024 up or down in one pass.

## 2. Paths (kind 2) (C, G)

`+0x22` is a node in block D: `s16 x, y, z`, three angles that kind 2 does not use, `s16 frames`, `s16 next`.

    from = +0x24 (home), t = +0x0C
    every pass:  place = from + (node - from) * t / (2 * frames);  t += 1
    t = 2 * frames:  t = 0, from = node, node = node.next;
                     if that node has frames <= 0:  from = that node, node = its next, +0x32 = 0

So `frames` counts pairs of passes: 15 are one second. Waiting is a node at the same place. A node with frames = 0 would divide by
zero, except as a mark. All 216 paths on the disc are laid out alike: nodes 1…n, and last the mark (frames = -1) with the place where
the volume stands, whose `next` is node 1. No two volumes share a way. 84 are one-way and jump back, 24 volumes only turn (kind 3).
Speeds are around 900 units a second (one in ten below 250, one in ten above 3,300), rests mostly 0.3 to 1.3 seconds. `+0x24` is only
the home until the first node is reached; from then on it is the node the volume comes from. `+0x32` counts the passes since the mark and is 0 only there: that is where a platform can
be stopped (§3). (G: the platform in room 0x03, 420 of 420 passes as calculated; Spike on it keeps his place exactly)

## 3. Events (C)

`+0x30` is the first record of a chain in block E: `{type, what, a, b, c, d, e, next}`. Type 3 with `what`:

| What | Name | Effect |
|---|---|---|
| 0x4D | step on it | Spike stands on it → flags 1 becomes 2. Kind 0 then shakes for `a` passes and falls. When he is off again and `+0x32` is 0, kinds 2, 8 and 0xC stop |
| 0x54 | come near | nearer than `b` to volume `a` (`a` = -1: Spike to this volume) → flags 1 becomes 2 with bit 0x100, a kind 0 falls at once. With that bit this event never stops it again; a 0x4D before it in the chain clears the bit, so `0x4D, 0x54` starts when he is near and stops at the end of a round when he is not |
| 0x53 | with another | volume `a` moves → this one starts, too; kind 0 shakes for `b` passes |
| 0x43 | put back | Spike is farther away than `a` (in three dimensions) → back to its home, standing still. While he is in a state 0x60–0x6F, 0x4D does not start anything |
| 0x5A | current | speed of a zone with a direction (`+0x2A`) |

Type 5 with 0x50 switches a path. On the disc 0x5A is in almost all of the 86 chains; 0x4D and 0x43 occur once, in room 0x4B:
`{3,0x4D,20}` → `{3,0x43,7680}`, a block that falls. (G: such a block made in the memory of room 0x02 shook for 20 passes, fell with
Spike on it, landed, and stood still. A lift with 0x4D waited until Spike stepped on, went round and round with him, and stopped at
its start after he had left; one with 0x54 and `b` = 1200 began as soon as he was that near)

## 4. Circles (kinds 3–5) (C)

`+0x1A` radius, `+0x1C` length of a round (stored in pairs of passes), `+0x0C` angle at the start in degrees; the loader
(`0x800887A4`) turns both into passes. Bits 0xF00 of `+0x12` are the plane: 0x100 lying (x, z), 0x200 standing (y, z), 0x300 standing
(x, y); bits 0xF000 the direction. The middle is the volume `+0x22`, or its own place with -1 — then it needs a radius of its own.

## 5. Bars (kind 0xE, shape 0x52) (C, G)

A bar is a line that Spike hangs from. It is one volume without collision; what one sees belongs to scenery.

| Off | Content |
|---|---|
| +0x00 | one end, s16 x, y, z |
| +0x0E | scenery piece that goes with it, or −1 |
| +0x10, +0x12 | `0x3052`, kind `0xE` |
| +0x14 | 6 |
| +0x18 | 1 stands still, 2 moves |
| +0x1E, +0x20 | `0xFFFF` |
| +0x22 | −1, or the first node of its path (§2; it goes one node per pass, `0x80089D6C`) |
| +0x24 | the other end. It gets the same steps as the first |
| extents, +0x30 | 64, 64, 64; no event |

The game has 14: rooms 0x0B, 0x17, 0x27 (4), 0x2B (2), 0x2C, 0x47 (2), 0x52 and 0x5A (2). All are level and run along x or z. Those in 0x2C and 0x52 move and have a scenery
piece; the others lie on pipes that belong to other scenery. Nothing starts a bar.

**The catch** (`0x80076E80`, called at `0x80075314` while he falls). His hands are 256 above his feet. He is caught when they are within 64 of the height of the
bar's **middle**, at most 64 beside the line, and between its ends. The sum for "beside" is exact only for lines along x, along z and at 45°. So a sloping bar would only hold him
in the middle, and other angles hold him in the wrong places. `0x80066E8C` keeps the line at `0x800EC2A0`; the mode `0x800F44A0` is 6, the volume's number stands at `0x800EC238`. He hangs 256 below the line
(`0x800681E4`), climbs along it with the stick and jumps off with R1.

**How high** (G, a built disc, 2026-12-28). One jump lifts his feet 460, a double jump 700. He needs 256 less than the bar's height, but falls into it from above:

| Bar above the ground | What happens |
|---|---|
| 200, 240 | he is caught while standing and pulled into the ground |
| 256 | he hangs with his feet on the ground |
| 272, 288, 320 | he hangs freely, 16, 32 and 64 above the ground |
| 448 | caught with one jump |
| 640 | caught with a double jump |

* Walls stop him on a bar: he halts 64 before a box, however thin (128, 256) or low it is (6 cases). The bar itself goes through everything.
* On a bar that moves he keeps his place: 3,000 units along a path in 420 passes, 500 passes on a circle and 260 on a lift, never lost. Its scenery piece stays at the bar's first end.

## 6. Pushed blocks (kind 1) (C, G)

Flags 2 from the start. Spike pushes against it for a moment (state `0x800EC250 & 0xF0` = 0x70) and it goes with him, 15 units a pass.
If the way is not free, the step is halved until it fits, so along a tree or a wall it creeps. Over an edge it falls, and below
y = 0xC00 it is gone. Only the rooms 0x0B and 0x0F have one (0x65 has the same as 0x0F); the grinding noise is tied to these rooms.
(G: with the stick held still a new block on flat ground went 44 passes in a row, 15 units each, and so does the game's own)

## 7. What the editor makes of it (`packages/core/src/game/motion.ts`)

| In the editor | In the level |
|---|---|
| Moves along a path, moves in a circle | kind 2 with nodes of its own; a circle is 24 straight pieces, so that it can lie or stand anywhere |
| As in the game | kind 2 with the same steps as the original. 157 scenery pieces of the disc have a way; 142 can be told in the editor's words (places, one speed, one rest), 38 of them exactly |
| Starts by itself | flags 2, no event |
| … when Spike steps on it | flags 1, `0x4D` |
| … when he comes near | flags 1, `0x4D, 0x54` |
| Falls | kind 0 with `0x4D` or `0x54`, and `0x43` if it comes back |
| Can be pushed | kind 1 |
| **A bar** (`game/bars.ts`, `project/barModel.ts`) | kind 0xE, still or with nodes of its own, and a pole as its scenery piece. The pole is a small model without textures, made to length, in steel, wood, bamboo or stripes; or none at all, to lay a bar on scenery. Along x, along z or at 45°, 256 to 8192 long, level. The editor warns when it hangs less than 320 or more than 690 above the ground |

Rules that follow from the program, each found the hard way:

* **A piece is drawn where its linked volume is.** Only a volume right at the piece may be linked. If there is none, a small one without
  collision takes the piece along (flags 0x8001), and the solid ones move with it.
* **Several volumes keep in step** only if each starts with the other (`0x53`) and the leader has the highest number, because the loop
  runs downwards. Otherwise the others are one pass late.
* **What falls or is pushed has to be a single volume.** Two would rest on each other, and only one would be pushed.
* A block that lies inside another solid volume cannot fall.

* **What a lift does to Spike under it.** Every pass the walls act first (`0x80073450`, boxes from `0x800736A0`), then the ground sets his height
  (`0x80072DC4`). For a box that reaches into his body, `0x800739FC` chooses between two answers (C). His feet are at y, his head 256 (`+0x22`)
  higher:
  * its underside is above his feet, and it holds his head or is wholly inside his body: he is only pressed **down** onto the ground;
  * anything else: he is shoved **aside**, out of the box.

  When its underside has come down to his feet, the ground, looked for from 128 above them (`0x80043400`), is the top of the box, if that is not
  higher, and he stands on it. If the ground sets him more than 255 higher in one pass, he is put back and hurt with 5 (`0x8005E6F0`), which is
  all he has. Shoved into a wall, the ground found is the top of that wall: in room 0x0A of a random game he was moved by 576 and "stood" 4707
  higher. So three things kill at a wall, all seen in the game and gone since they are avoided (G):
  * a solid part thicker than 128;
  * a lift that sinks below his feet, because the ground under it rises (by 13 was enough);
  * bad timing: the depth of the press is measured from 123 above his feet (128 less the 5 he sinks each pass). If the underside is
    exactly there in one pass, the depth is 0, and that counts as "aside". One in twelve paces hits it; one original platform of the game does.
    `wayOf` therefore makes such a lift 1/15 second slower (`SHOVES` in `motion.ts`).

  A swimmer whom a platform presses against a bank goes the same way (G, room 0x3C).

(G: six new things in room 0x02 and two in 0x03, every pass compared with the calculation: 0 differences in 150, 150, 100, 150 and 60
passes. The lift waits, goes with Spike, and stops at its start when he has left. The trap shakes, falls with its picture, lies at the
first ground and is back once he is far away. The wheel starts when he is within 1,500 units, picture and collision together)
