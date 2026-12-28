# What the game remembers about its story

Confidence as in [level-titles.md](level-titles.md).

One byte for each event at `0x800DFDD8 + id`; 5 means "has happened" (Cc). `0x80096360(id, value)` sets it,
`0x800963AC(id)` reads it. A room's object of type `0x32` carries the id in its record (24 bytes, 16-bit words):
word 4 = state, word 5 = event. It is loaded when Spike enters (`0x8005B418`) and saved when he leaves (`0x8005B480`).

| id | room | event |
|---|---|---|
| 0 | `44` | TV Tower: boss beaten |
| 1 | `30` | Crumbling Castle: boss beaten |
| 2 | `53` | castle: machine room beaten (G) |
| 3 | `56` | Specter's robot |
| 4 | `47` | Professor freed |
| 5 | `4C` | Natalie freed |
| 6 | `4B` | haunted house visited: set to 5 on leaving to `4C` (G) |
| 7 | `45` | gate opened |
| 8 | `46` | racing car beaten: set on the way out to `45` (G, [bosses.md](bosses.md)) |
| 12 | `57` | last fight won; a saved game keeps it (G) |
| 13 | `55` | switch pulled |

* The gate in `45` (program `0x19F`) opens after events 4 and 5; its ways out need event 8 (Cc). The way to the racing car
  in `46` is barred until event 4, so the order is `48` … `4C`, `47`, `46`, `4D`, `4E`. Played that way from the first
  room to the credits without setting any event by hand: everything opens by itself (G, 2026-12-27).
* The castle's program `0x1A4` (rooms `4E`–`52`, `54`, `55`) asks for event 13 in six places (file offsets `0x5B08`,
  `0x5DE8`, `0x5F84`, `0x6648`, `0x6A88`, `0x6BA0`) and once for event 3 (`0x5FCC`). At `0x5F84` the `li a0, 13` stands
  two instructions before the call, and the delay slot stores the old `$v0` – so a patch there must keep both (Cc).
* **New land has no switches and doors.** If room `55` gets new land, nobody can pull its switch any more: the build
  then lets those six questions be answered with "yes" (`switchesPulled` in `packages/core/src/game/storyEvents.ts`).

## Watchers: objects that wait for monkeys

Some rooms have an object that waits until enough monkeys of the room are caught, then switches things on, starts a
camera scene and writes 7 into the lock word `0x800F4450` (Cc). The scene's end clears it (`0x8004D4DC`). How many are
caught: table at `*(0x800F4350 + 0x220)`, 24 bytes per entry, +0x16.

| program | waits for | seen in |
|---|---|---|
| room program, `0x80142740` | caught > word 5 of its record; scene = word 6 − 1 | `2D` (G: catching all five starts it) |
| room program, `0x80143344` | the same, three scenes one after another | code only |
| main, `0x80092FBC` | caught ≥ word 5; skipped if word 4 < 0 | code only |
| main, `0x80093110` | state of the entry = 1; skipped if word 4 < 0 | code only |

The lock is written even if there is no such scene. New land therefore keeps every scene ([land.md §2](land.md)).

## When a level is over

`0x80097A60`, asked by `0x8007BB5C`; caught = `0x800F44B6`, needed = `0x800F44D8`, all = `0x800F44D6` (Cc):

| level | over when |
|---|---|
| stage `0x11`, Crumbling Castle | event 1 (boss in `30`) **and** enough monkeys |
| stage `0x16`, TV Tower | event 0 (boss in `44`) **and** enough monkeys |
| stages `0x18`–`0x1D`, Specter's last levels | event 3 (robot in `56`) **and** enough monkeys |
| all others | enough monkeys; on a second visit (`0x800F447E` = 1 or 2) all of them |

So in those three places catching monkeys alone never ends the level, on the original disc as well.

## Choosing a level

While the choice is open (program `0x189` at `0x80136000`, main program state 7) the main loop stands still. The world chosen is
the u32 `0x80139BC4`, the level in it `0x80139BCC` (both from 0). Levels in the worlds, in order: 3, 3, 1, 3, 3, 1, 3, 3, 1; the
single ones are the two races and Specter's Land. Checked by stepping through all 21 entries (G). The choice opens at the
level visited last and does not go round at either end. The last arena appears to the right of Specter's Land once all 204
monkeys are caught (G).

Where each place leads, what opens it and what follows it: [level-order.md](level-order.md).

## Training

Finished trainings: bits of the u32 `0x800DFDCC`; bit of each training room `5C`…`62` at `0x800B38C0` = 1, 2, 3, 6, 4,
5, 0. Levels that ask for one (in the order of the bits, `0x800B389C`): rooms `02`, `06`, `0F`, `14`, `1E`, `35`. The
seventh, `5F`, comes later: [trainings.md](trainings.md).
Whoever leaves a training by EXIT before it is finished is led back to it each time, as on the original disc (G).

Programs of rooms, loaded to `0x8013D000`: `13`/`24` → `0x1A9`, `30` → `0x198`, `44` → `0x19E`, `45` → `0x19F`,
`46` → `0x1A0`, `47` → `0x1A1`, `48`–`4C` → `0x1A2`, `4D` → `0x1A3`, `4E`–`50`, `52`, `54`, `55` → `0x1A4`, `51` → `0x1A7`,
`53` → `0x1A5`, `56` → `0x1A6`, `57` → `0x1A8`, `58` → `0x1AA`.
