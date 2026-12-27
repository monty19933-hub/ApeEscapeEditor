# The two races against Jake

Rooms `13` (Stadium Attack, level `07`) and `24` (Gladiator Attack, level `0E`). Confidence as in
[level-titles.md](level-titles.md).

## What makes a race
* **There are no laps.** The finish is one box: a record of type 0 in section 4 that belongs to no zone (word 2 = −1):
  `0, 0, −1, 0, x, y, z, half width x, half width z, 0, 0, 0`. Whoever is in it first wins (C: moved boxes work).
* `0x800F4350 + 0x12A` (entrance) becomes 2 when Spike has won: he is put on start 2 and the winner's scene plays
  (C). If Jake was first, the race ends when Spike arrives, and both go back to the Time Station (C).
* Starts: 0 = start line, 1 and 2 = in the finish box.
* **Jake is the room's only "monkey"** (model with 18 parts). He runs along the path points: a chain of one-way links
  (`0x4000` out, `0x8000` in; both at the goal and the point where he waits afterwards). Byte +11 of a point = number of
  links that lead on. The goal and the waiting point carry flag 8; the first entry of the table at `+0x88` names the goal (C).

## How he gets from point to point
A third table (count at `+4`, offset at `+6` of the block, 12 bytes each: `a, b, kind, 0, 0, 0`):

| kind | meaning |
|---|---|
| 2 | level ground |
| 3 | slope |
| `0x12` | small hop |
| `0x22` | jump, by way of a point in the air |
| 2 with 128 or 256, `0x202` | long falls and a special case; not used by new tracks |

## Speed (units per 1/30 s, C)
Jake about 35, Spike running 30, Spike with the Super Hoop 62. So Jake is faster than anybody on foot and slower than
anybody with the hoop: the hoop wins, as in the original. Way from start to finish: originals 57,306 (`13`) and
50,485 (`24`); new tracks 54,000–64,500.

## The little map
A picture of the room's pack with its palette at (432, 255) and its image at x = 384: `13` 64×128 dots, `24` 96×96.
One dot = 256 units; the middle of the room is at dot (32, 68) and (40, 40) (C). New tracks get a new map
(`withMap`): golden edge, green ground (lighter = higher), blue water, white dots for start and finish.

## Checked in the running game
Both new tracks of seed 1: Jake runs them to the end; Spike reaches the finish on foot (and loses); with the hoop he
won `13` at tick 1442 (Jake about 7,000 units behind) and `24` at tick 1588 (Jake about 500 behind). In a chain of
levels, where Spike did not own the hoop yet, he won `13` **on foot** after 65 s (entrance word 2), and later `24` with
the hoop. So on foot the race is close, not lost; how Jake's speed changes on the way has not been looked at (open).
A race may start right after the last monkey of the level before it, without the Time Station in between. Water at fords
is no trap: Spike floats up when the stick is let go, and one jump gets him out.

Code: `packages/core/src/land/race.ts`. Tests: `packages/core/test/race.test.ts`.
