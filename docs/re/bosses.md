# The bosses, and how to beat them

Confidence as in [level-titles.md](level-titles.md). Everything here was read from the programs of the rooms and then
seen while beating each boss in the running game, 2026-12-26 and 27 (Cc and G). The rooms' layouts are the original ones;
a random game only gives them new colours, and where it fits a new sky and plants. The fights as scripts:
`research/bosses.py` (`30`, `44`) and `research/specter.py` (all of Specter's Land).

Objects: 16 slots of `0xE4` bytes at `0x800E6960`, type at +0x7E, position (3 × i32) at +0x24, hit points at +0x81.
`0x800E69BE` = 1 means "the boss of this room is done". Story events: [story-events.md](story-events.md).

A club takes 4 hit points. Slingshot: `0x800F51C0` = kind of pellet, `0x800F51C1` / `C2` = how many. A plain shot flies
level; while L2 is held, the left stick down tips the view up, the right stick pulls and lets go. Jump is R1 or R2.
A gadget swung upwards needs the right stick all the way up: the game takes the value 0 and ignores 1 (G).

| room | who | hit points | what hurts | afterwards |
|---|---|---|---|---|
| `30` | Knight, type `0x1E` | 20 | club | event 1, Time Station |
| `44` | Ship above the TV tower | 6 | explosive pellet or club, once each time the crystal opens | event 0, Time Station |
| `46` | Racing car | 5 | club on the green crystal at its back, once per crash | event 8 on the way out to `45` |
| `47` | Clown on a ball `0x56`, then clown `0x39` | 24, then 14 | club | Professor's scene; event 4 on the way out to `45` |
| `53` | Shield around the throne | 6 | club | event 2, on to `56` |
| `56` | Specter's robot | arms 2 each, chest 3 | arms: only explosive pellets; chest: any | event 3, Time Station |
| `57` | Specter | 4, then 5 | any pellet; at the end the **net** | event 12, ending, credits, saving |

## Where the state is

* **`44`** — the ship at `0x80143D70`: state +0x71, movement +0x78, hit points +0xAF. A round takes about 1,300 loops; the
  crystal is open in state 3, movement 6. The pad at (0, −4026) lifts Spike to the roof (x ±2300, z −2300 … 5888).
  The ship lands at (0, 5120), blows him away and is then open for about 250 passes of the main loop, in the last round
  for only 102: he gets there in time with the Super Hoop, not on foot (G).
* **`46`** — arena x 700 … 3520, z −8000 … −2900, floor −2560; it starts when Spike is east of x −384. State of the fight
  `0x80141881`, timer `0x8014188C`; car `0x80142260`: position +0x24, heading +0x60, animation +0x78, hit points +0x86,
  pause after a hit +0x93. The car waits in the south, winds up (12, about 50 loops), charges at Spike (13) and crashes
  into the tyres in the north (14 to 16). Only in 14 and 16 the crystal counts, about 70 loops in all; it is a volume
  at the car's position, 0x200 further south. Then it turns (17 … 20), drives home (21) and sends small cars (7 … 9).
  Being run over costs exactly the time in which the crystal is open: leave its line about 45 loops into the wind-up.
  25 = beaten.
* **`47`** — the way up leads over trampolines and terraces, and with the Sky Flyer over the gaps that are too wide to
  jump; the roof is at 7,168. The ball rolls on the roof. At 0 hit points the middle opens, and the second clown waits below. The orange
  balloons (`0x5F`) are mines that follow Spike.
* **`53`** — lift 1 is volume 3, at (0, −4016); the robot's field throws Spike back within 1,300 units, so he goes round
  it to lift 2 (volume 8, at (4064, −11776, 480)). Volume 2 upstairs starts the scene. Shield: `0x801408C0`, on or off at
  +0x3A, hit points +0x3B; centre `0x80140470`. A cannon turns with him: keep going round, and strike from about 1,000 away.
* **`56`** — `0x80144BE8`: state +0xC, timer +0x10, active arm +0x18 (`0x80144628` right, `0x801446C0` left), rounds left
  +0x21. Hit points: arms `0x801446B6` and `0x8014474E` (open in states 10 and 11), chest `0x80144A06`. The floor has
  three sections: `0x80145430 + 12 * n + 8` = 1 there, 3 gone (n = 0 middle, 1 left, 2 right). While the chest is closed
  the robot destroys the section Spike is above, one per round; over a hole it only starts again. After the last round
  the chest crystal is open for about 150 loops. The arms can be hit while they reach for him (state 10); from the
  floor of the middle section, view tipped up for 8 frames.
* **`57`** — `0x80142320`: phase +0, state +1, caught +8; Specter `0x80142338`: position +0x24, hit points +0x7E, pause
  after a hit +0x90, shield +0x92. **First part** (state below `0x13`): he floats beyond the edge, 1,100 above the floor.
  Pellets reach him only through Spike's own eyes (L2) with the view tipped up for about 11 frames, and count in states 1,
  4, 13 and 14. **Second part** (state `0x13` and up; phase stays as it is): he is on the platform; the shield counts
  down from 15 while Spike is within `0x600`, and only at 0 do pellets hurt. The slingshot has to be pulled for at least 7
  passes, or nothing flies. At 0 hit points he has to be netted (state 26). Then event 12, ending, credits, and the game
  offers to save (mode `0x1D`).

## Rides, and Natalie

* `48` → `49` → `4A` → `4B`: two roller coasters. They drive by themselves, but whoever does not dodge is hit 6 to 7 times
  in `49` and 10 times in `4A`, which is more than the five cookies one can have (G).
* `4B`: a cracked wall (club), stairs, a beam into a cage with a monkey. One switch in there opens the cage, the other raises three stones
  out of the slime in front of the last door, to `4C`.
* `4C`: its three monkeys hide in eight coffins. Catching them opens the back room; jumping into the wagon there leads back to `48`, and event 5 is set.
* A wagon is mechanism type 37 (`0x80140AC4` start, `0x80140D18` each loop; only in `48` and `4C`). Words of its record: 2 =
  volume, 5 = path points, 6 = first point. **In `48`, whoever comes in by any way but number 0 already sits in it**
  (`0x800F44A0` = 2) and cannot move until its ride is over. New land there has no rails, so Spike sat for ever: found
  by playing the way from Natalie back, 2026-12-26. The build now leaves the wagon out of new land (`noWagons` in
  `packages/core/src/land/build.ts`). Of all 74 rooms with new land only `48` has a mechanism that holds Spike.

## Monkeys that sit in something

Four objects carry a monkey that no net reaches from the ground (tried on a mixed disc and, for the net alone, on the
original, 2026-12-29). Records as above, 16 slots at `0x800E6960`.

| rooms | object | what brings the monkey down | |
|---|---|---|---|
| `3D`, `3E` | `0x3F`, Specter's big robot | 20 hit points at +0x81, a club takes 4. After five blows the one in `3E` blew up and its monkey stood on the ground (seen once; the script did not net it afterwards). It jumps away after each blow, up to 3,700. The one in `3D` came down to 8 | G |
| `09` | `0x4E`, haunted tree | blows of the club against the trunk (36 at +0x81, 4 each) shake the monkey down; then it was netted | G |
| `05` | `0x01`, triceratops | 3 hit points at +0x81. Only its rider's own bombs (`0x4F`) take one: a bomb that touches a collider of kind 5 sets the word `0x80141158` (`0x8013EA38`), and kind 5 is the body of the objects `0x01`, `0x04`, `0x09` and `0x3F` (`0x80050FAC`) and its head (`0x8013E3D0`) | Cc |
| `1D` | `0x07`, mammoth, with the gunner `0x1B` | nothing has to be beaten: with Spike put onto its back, the net caught the monkey in the barrel (in two playthroughs). How one gets up there was not found; blows of the club against its legs and plain pellets do nothing | G |

The triceratops walks on a circle of 1,000 around the stump, and the bombs fly outwards and come to rest at about 1,460, where it does not
get. How a player brings the two together was not found: standing in its way, blows of the club and pellets against the bombs did not do it.

Two more monkeys were not caught by the test player on any disc: `1B` no. 0 (object `0x30`, like the rider of the triceratops) sits on a
trunk at −3,560 and climbs to −5,560 as soon as Spike is near; `0E` no. 1 is shut in a golden coffin (mechanism 17 of the room, kind 45),
which club, punch, net and Super Hoop do not open.
