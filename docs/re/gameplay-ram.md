# Gameplay RAM map and gameplay tests (Ape Escape USA, SCUS-94423)

Confidence: **C** = confirmed (code read in `SCUS_944.23` *and* observed in the emulator), **Cc** = code only, **Co** = observed only, **H** = hypothesis.
`G` = `0x800F4350` (global game struct, see `emulator-testing.md`). Player object `P` = `0x800EC1E0`. Coordinates are game units, **Y negative-up**.

Harness: `research/gameplay.py` (on top of `research/emu.py`). Run it on its own instance:

```
export AE_EMU_DIR="$PWD/research/.emu-agent" AE_EMU_PORT=2347
research/.venv/bin/python research/gameplay.py walk    OUTDIR
research/.venv/bin/python research/gameplay.py collect OUTDIR [--cue X.cue] [--teleport]
research/.venv/bin/python research/gameplay.py capture OUTDIR [--cue X.cue] [--monkey N] [--count N]
research/.venv/bin/python research/gameplay.py monkeys [OUTDIR] [--cue X.cue]
research/.venv/bin/python research/gameplay.py boot [--cue X.cue] [--area N]   # leaves the instance running: emu.Emu.attach(), then quit()
```

## 1. Analog input (C)

| Address | What | Conf |
|---|---|---|
| `0x800E52D0` | libpad buffer port 1: `+4 rx, +5 ry, +6 lx, +7 ly` (0x00 = left/up, 0x80 = centre, 0xFF = right/down). Observed idle: `00 73 ff ff 80 80 80 80` | C |
| `0x8001300C` | per-vblank stick sampler (called from `0x8005CF98` when the demo flag `0x800A8A58` is 0). Writes one 4-byte entry `{rx^0x80, 0x7F-ry, lx^0x80, 0x7F-ly}` (s8 each) into a 40-entry ring | C |
| `0x800E5320` | the ring (40 x 4 B); `+0xA4` 40 x u16 "entry consumed" flags; ring index u32 at `0x800E5490` (`+0x170`) | C |
| `0x8001325C` (`0x800134D8…`) | pad update consumes unprocessed ring entries: vector length via `0x800301E0`, `len>>7`, **dead zone 0x15**, rescale `(v-0x15)*127/106`, clamp 0x7F → magnitudes at `0x800E5320+0x182` (left) / `+0x180` (right), per-entry magnitude byte at `+0xF4+i`; then rewrites the ring entry with the normalised direction x magnitude | Cc |
| `0x80013088 / 98 / A8 / B8` | the four `lbu v0, 4/5/6/7(a0)` loads of rx / ry / lx / ly in the sampler | C |

**Injection** (`set_sticks(e, lx, ly, rx, ry)`): each of the four `lbu` instructions is replaced by `ori v0, zero, value` (`restore_sticks` writes the originals `0x90820004..7` back). Buttons still go through `emu.set_buttons` (patch at `0x800133F0`), so sticks and buttons are independent.

Observed (area 2, entrance 0, camera behind Spike looking toward -Z):

* left stick up (`ly=0`) 12 frames: position z -2101 → -2284; right (`lx=0xFF`): x 4096 → 3893; down: z +132; left: x +168. I.e. stick directions are **camera-relative** (here camera yaw = 180 deg: up = -Z, right = -X).
* magnitude: `ly=0x60` no motion (dead zone), `0x40` ≈ 0.5 u/frame, `0x20` ≈ 4 u/frame, `0x00` ≈ 16 u/frame (run).
* right stick = use the selected gadget in that (camera-relative) direction; Spike's facing vector follows it (`P+0x60`: up → (0,0,-4101), right → (-4101,0,33), down → (0,0,4102), left → (4102,0,32)).

## 2. Player object `P = 0x800EC1E0` (init `0x80032BBC`)

| Offset | Type | Meaning | Conf |
|---|---|---|---|
| `+0x1C` | s16 x,y,z | position (render copy; y is ≈ 100 units above the i32 copy) | C |
| `+0x24` | i32 x,y,z | **position**. After boot into area 2: `(4096,-2560,-1536)` = start point 0 of the level file. Changes while walking; writing it (and `+0x1C`) teleports Spike | C |
| `+0x12C` | i32 | ground y at spawn (from `0x80043400`) | Cc |
| `+0x60` | s16 x,y,z | facing vector, 4096 = 1.0 (set from the start point's dir; follows the right-stick swing direction) | C |
| `+0x70` | u32 | low 4 bits = how much noise Spike makes now (1 = runs … 6 = crouches), from bits 24–27 of the second word of the entry of his action in the table `*(0x800F4DE4)` (8 bytes per action). What monkeys do with it: `level-format.md` §6.3 | C |
| `+0xE8` | s16 | **cookies / health**, max 5 (`0x8005E794(n)`: `+0xE8 += n`, clamp 5; called by item type 1). Reads 5 with 5 cookies on the HUD | C (value), Cc (pickup) |
| `+0xF2` | u8 | gadget in hand: 0 = Stun Club (after TRIANGLE), 1 = Time Net (after CROSS or a net swing), 9 = none (after an area load / when the gadget has been put away) | Co |

`teleport(e, x, y, z)` writes both position copies (test shortcut; put y a little above the floor).

## 3. Dialog / hint boxes (Co)

Area 2 opens professor/Natalie hint boxes as soon as Spike moves; Spike is frozen until they are advanced with CROSS.

| Address | Meaning | Conf |
|---|---|---|
| `0x800F4450` (`G+0x100`) u16, `0x800F44A2` (`G+0x152`) u16 | nonzero (14 / 11 seen) while a hint box is open, 0 otherwise | Co |

`dismiss_dialogs(e)` presses CROSS until both are 0 (5 presses for the area-2 intro hints).

## 4. Buttons in gameplay (Co)

* Face buttons select the gadget in that slot (new game: TRIANGLE = Stun Club, CROSS = Time Net; the HUD highlight moves).
* R1 = jump (used by `walk_to(..., jump_when_stuck=True)`: Spike got from the bridge (y -2707) onto the ledge (y -3045)).
* Right stick = swing the selected gadget.

## 5. Items / counters

Pickup handler: jump table `0x800A5EA8` indexed by `.ITM` type - 1 (code at `0x80078A5C`).

| Type | Handler | Effect | Conf |
|---|---|---|---|
| 1 | `0x80078A90` | `0x8005E794(1)`: cookies `P+0xE8` += 1 (max 5) | Cc |
| 2 | `0x80078AA0` | `G+0x13C` (`0x800F448C`) += 1 (max 100). H: lives (reads 5 in a new game) | Cc |
| 3 / 5 | `0x80078AE8` | **energy chips `G+0x168` (`0x800F44B8`, s16)** += 1 (type 5: += 5); at 100 → -100 and `G+0x13C` += 1 | **C** |
| 4 | `0x80078BC8` | `G+0x16A` += 1 (max 60). H: Specter coins | Cc |
| 6 / 7 | `0x80078C14` / `C50` | `0x800F51C1` / `0x800F51C2` += 1 up to `G+0x154` / `G+0x156` (both 9). H: gadget ammo | Cc |

`G+0x166/0x168/0x16A` are zeroed by New Game (`0x8005CE54`).

Observed (MoveProof build, area 2): walking from entrance 0 to (4096, z -2600) → `0x800F44B8` 0 → 1 and the HUD shows the chip counter "01" (`.ITM` record 0, type 3, moved to (4096,-2752,-2560)).

Runtime `.ITM` section pointer: `*(G+0x248)`; records at `+8`, 16 B: `u16 type, s16 x,y,z, …`.

## 6. Monkeys

| Address | Meaning | Conf |
|---|---|---|
| `0x800E5500 + i*0x250` (8 slots) | monkey actor i (i = spawn-row index). Current-actor pointer `*0x800B4D08` | C |
| `  +0x24` i32 x,y,z | **monkey position** (at spawn = its nav node position -2 in x/z; changes while it flees) | C |
| `  +0x1C` s16 x,y,z | render position (only filled for active/visible monkeys) | Co |
| `  +0x7A` u8 | state: 2 = slot unused (init), 0 = waiting (not yet active), 4 = active in the level, **3 = caught** (seen right after the net hit) | C (4→3), rest Co |
| `  +0x7B` u8 | spawn order slot among the active ones | Co |
| `  +0x7C` u8 | monkey index (= spawn row) | Cc |
| `  +0xD6` u8 | number of candidate nodes in its spawn row | Cc |
| `  +0xF2` 6 x s16 | nav-node history; initialised to the spawn node (`0x8003A6A0`) | C |
| `0x800F44D4` (`G+0x184`) s16 | monkeys in this area (= spawn rows; debug label "total monkeys"). Area 2: 6 | C |
| `0x800AEB68` s16 | same count (loop bound of the spawn loop `0x80039A80`) | Cc |
| `0x800AEB66` s16 | max simultaneously active (level value clamped to 4; debug label "alive monkeys"). Area 2: 4 | C |
| `*0x800B4D0C` | nav block; `*0x800B4D00` = node array (24 B: u32 flags, s16 x,y,z, …); `0x800B4D18` node count | Cc |
| **`0x800F44B6` (`G+0x166`) s16** | **monkeys caught in this stage visit**; 0 → 1 on the net hit | **C** |
| `0x800F44D6` (`G+0x186`) s16 | total monkeys of the stage (stage table `+1`). Stage 2: 6 | C (value) |
| `0x800F44D8` (`G+0x188`) s16 | monkeys **required** to clear the stage (stage table `+2`). Stage 2: 4 | C (value) |
| `0x80102400 + stage*16` | stage table: `+1` total monkeys, `+2` required, `+3` → `G+0x18A`, `+4` required in mode `G+0x120 == 0x13` | Cc |
| `0x80097A60` | "stage quota reached?" : `G+0x12E == 0` → `G+0x166 >= G+0x188`; `G+0x12E == 1/2` → `G+0x166 >= G+0x186` | Cc |
| `0x800F447E` (`G+0x12E`) u16 | 0 during a first visit; **set to 1 when the quota is reached** (observed on the 4th catch in area 2) | C |
| `G+0x12C` low byte (game mode) | 3 gameplay; **0x10 catch cutscene**; 0x12/0x13/0x14 stage-clear sequence; 8 leaving the stage; then the hub area 0x58 loads (1 → 0x19 → 3) | Co |

Debug-menu table `0x800AEC20` binds the strings "total monkeys :" → `0x800F44D4` and "alive monkeys :" → `0x800AEB66` (registered by `0x80043060`).

Observed capture (original disc, area 2): Spike placed 180 units in front of monkey 0 (3134,-2560,-4482), right stick up for 8 frames with the Time Net selected → monkey `+0x7A` 4 → 3, `0x800F44B6` 0 → 1 (capture cutscene on screen).
Monkeys flee: walking up the bridge from entrance 0 made monkey 0 run off to x ≈ -400 … -3000 before Spike arrived; a swing from 350 units missed.

## 7. Other

| Address | Meaning | Conf |
|---|---|---|
| `0x800F4490` (`G+0x140`) u32 | counts TV pictures (60 a second, in the VSync callback), capped at 0x57E3F (`0x8005CF64`). H: stage play timer | Cc, G |
| `0x800EC350` (`G+0`) u32 | one more per pass of the main loop (`0x8005C098`), so its rate is the true frame rate: 30 a second, less where the game slows down | Cc, G |

### 7.1 Sound effects — C (code, bytes), G where noted

| Address | What |
|---|---|
| `0x800B2D08` | effect table, 0xC6 entries `{s16 bank, s16 program, s16 tone, s16 last voice}` |
| `0x800BF670` | s16 × 3: open banks (always-loaded effects, stage music, stage effects); −1 = none |
| `0x800877F8(id)` | play |
| `0x80087A20(id, position)` | play in the room: quieter with distance, nothing when too far. Returns −1 without a bank |
| `0x80055404(object, id)` | the same at an object's place; most enemies use this one |
| `0x800878E0`, `0x800882C4`, `0x80088434` | sounds that go on; stopped by `0x8008806C`, `0x800880D0` |
| `0x80086CAC(mode)` | loads banks: 1 = always-loaded effects, 2 and 3 = the stage's |

* **Numbers 0x00–0xAB** are in the always-loaded bank. **Numbers 0xAC–0xC5** are tones 0–25 of the *stage's* effect bank, so each means something else in every stage. A bank holds 1 to 23 of them.
* A stage's sound member is loaded to `0x80146000`: a head of 10 words (sizes of the two bank headers, the sequence and the two sample blocks, then their five offsets), then two Sony banks (`SShd` header, separate samples): music and effects. Samples go to sound memory at `0x41810` and `0x69010`.
* Jumping between stages with `emu.warp_to_area` keeps the bank of the first stage (G): numbers beyond its end return voice −1. To judge sounds, start each room with `boot_to_gameplay`.
* What this means for enemies in other levels: [import.md §8](import.md).

### 7.2 Gadgets — G

`0x800F51A8…AB` = gadgets on Triangle, two more buttons and Cross (−1 = empty), `0x800F51C4` = bit per gadget owned. Numbers: 0 Stun Club, 1 Time Net, 2 Monkey Radar, 3 Slingback Shooter, 4 Super Hoop, 5 Magic Punch, 6 Sky Flyer, 7 RC Car. Writing both and pressing the button gives Spike the gadget. With the radar out (right stick) and a monkey in view, L2 lights up and shows its card (level-format.md §6.3).

### 7.3 How far Spike gets — G

Measured in passes of the main loop (30 a second) on flat ground, stick full.

| Move | Up | Far | Passes |
|---|---|---|---|
| run | – | 30–31 a pass | – |
| jump, running | 380 | 811–837 | 27 |
| jump, standing | 382 | 255 | |
| double jump, running, second press at once | 637 | 1,004 | 38 |
| … second press at pass 14 / 20 | 656 / 526 | 1,149 / 1,279 | |
| double jump from standing, second press at 12 / 18 | 657 / 591 | 700 / 780 | |
| Sky Flyer from the ground, on the spot | 1,077 (pass 43) | 1,164–1,536 | |
| double jump, then Sky Flyer at pass 20 / 24 | 1,091 / 989 | 1,681 / 2,410 | sinks 20 and flies 24–28 a pass |
| out of the water (he floats 155 below the surface) | 381, double 638–655 | | |

Double jump from standing, height at a distance: 45→380, 107→556, 185→645, 280→650, 390→570, 512→403, 636→150.

Speed by stick: 1.0 → 31 after eleven passes, 0.9 → 15, 0.8 → 11, 0.7 → 8, 0.65 → 6, 0.6 → 5, 0.55 → 3, 0.5 → 2, 0.45 → 1, 0.4 → 0. After letting go he slides 68, 18 and 11 at the first three. In the air his speed changes by 1 a pass. On a slide he slips off even when standing still, and he cannot jump up from one.
With the Super Hoop he runs 62 a pass. A fleeing monkey runs 28–38 a pass, so on foot he only catches it where it has to
turn round; one that runs in circles needs the hoop.

**Poles and trunks** (rooms `08` and `06`, 2026-12-28). He takes hold when he jumps at one from about 330 away (one press of R1, stick
towards it). `0x800F44A0` is then **5** (6 on a [bar](moving-things.md#5-bars-kind-0xe-shape-0x52-c-g), 0 otherwise). Stick up
climbs 15 a pass, stick down slides 18 a pass; to the sides nothing happens, he cannot go round it.

| Shape | Where | At the top |
|---|---|---|
| 0x59, iron pole (block C, 64 × height × 64) | `08`, `0B` (2), `11`, `12`, `16` (3), `2B`, `2C`, `3A` (2), `4D` (3) | he stops with his feet 256 below its top and has to jump off |
| 0x3B, trunk or post (block C, and in the grid of `01` and `1D`) | `01`, `02`, `06`, `09`, `14`, `15`, `17`, `1D`, `27`, `36`, `50` | he swings himself up and stands on it |

A jump off the pole with R1 and the stick, measured from where he hangs (second press at pass 11); far → up:

| Direction | One press | Two presses |
|---|---|---|
| away, to the side he hangs on | 225→179, 351→114, 507→−145 | 412→342, 535→443, 694→356, 879→73, 972→−141, 1251→−1075 |
| to the side | 97→197, 226→27, 348→−330 | 189→443, 255→469, 414→382, 599→99, 692→−115, 878→−689 |
| past the pole | – | goes 208 back first: 43→454, 217→269, 397→−111 |

**Monkeys under a ceiling** (`08`, 0 and 1): they walk along the underside of a net at −3968. The ground query finds nothing for
them nearby; the platform below is 864 lower, just in reach of a double jump with the net (caught that way, G).

## 8. Tests and results

### 8.1 Collect test (`gameplay.py collect OUTDIR [--cue X] [--teleport]`)

Boots into area 2, reads the `.ITM` records from RAM (`*(G+0x248)`; note the game overwrites the magic's first byte: `xITM`), walks out of the start zone (dismisses the hint boxes), then walks into every type-3 pickup within 1500 units of the start and compares `G+0x168` before/after each.

* **MoveProof build** (`projects/MoveProof.aeproj/build/latest`): **PASS, chips 0 → 1 → 2 → 3**, pure stick walking from entrance 0, pickups at (4096,-2752,-2560), (3840,…), (4352,…); HUD shows "03". Screenshots: `docs/proofs/gameplay/moveproof/collect_*.png`. So a **moved** pickup is collectable at its new position (C).

### 8.2 Capture + stage clear (observed on the MoveProof build, whose monkeys are unmodified; re-run on the original below)

`capture_monkey(e, i)`: Spike keeps his facing f, is written to 170 units before the spot where the monkey will be in 12 frames (10 units above the ground), and the right stick is pushed along f at once (stick angle = angle of f − `view_yaw`, read from the camera). If `P+0x70` does not become 2 within 8 frames, the push was ignored and all of this is repeated. The game's own swing + hit test do the rest: monkey `+0x7A` 4 → 3 about 12 frames after the stick push, `G+0x166` += 1, game mode byte (`G+0x12C`) 3 → **0x10** (catch/transfer cutscene) → 3.

Sequence observed in area 2: monkeys 0, 2, 1, 3 caught → `G+0x166` 1, 2, 3, 4. On the 4th catch (= `G+0x188` required): mode 0x10 → 0x12 → 0x13 → 0x14 (victory pose; **`G+0x12E` 0 → 1**), → 8 (fade out) → area id `G+0x126` 2 → **0x58** (Time Station hub), mode 1 → 0x19 → 3; `G+0x166` back to 0; `G+0x120` 0x0B → 0x0C → 0x0D.

Other observations:
* Only `0x800AEB66` (4) monkeys are active (state 4) at a time; the others wait in state 0 (never active yet) or 1 (deactivated) and are swapped in by proximity. A caught monkey has state 3; after the area is reloaded its slot has state 2 (not spawned again).
* `G+0x16C + i` (8 bytes): per-monkey saved state bytes for the area (seen `02 04 04 00 04 04` after catching monkey 0 and reloading; code `0x8003A71C` reads it at spawn). H: persistence of caught monkeys.
* A swing only turns Spike when its direction differs from his facing by more than ~60-90 deg; smaller angles are covered by the swing arc without turning.
* `P+0x70` u8 = 2 while a gadget is swung (Co: 13 swings and 7 ignored pushes all told apart). The game ignores about every other push of the right stick when it is forced from outside, so `capture_monkey` checks this byte and pushes again.
* L1 = camera behind Spike (after it, right stick 90 deg → facing turned by 90.4 deg).
* The catch fails if Spike is moved again right after the swing, and a swing from 350 units misses (180 works).

### 8.3 Monkey spawn vs. moved nav node (`gameplay.py monkeys OUTDIR --cue X`)

Original disc, area 2, about 2 s after load: monkey 0 at (3134,-2560,-4482) = node 74 (3136,-2560,-4480) minus 2 in x/z, node history `[68, 74, 74, 74, 74, 74]`; it stays there until Spike comes close. Every other monkey also sits at its spawn-row node minus 2 (rows `[74] [131] [60] [108] [146] [173]`; row 5's monkey had already started walking).

**MonkeyObjProof build** (`projects/MonkeyObjProof.aeproj/build/latest`, node 74 moved to (4096,-2560,-3072)), same moment:

| | Value | Conf |
|---|---|---|
| node 74 as loaded in RAM (`*0x800B4D00 + 74*24 + 4`) | (4096,-2560,-3072) - the edit reaches the game's nav graph | C |
| monkey 0 position (`0x800E5524`) | **(3747,-2560,-3539)**, state 4, node history `[68, 74, 74, 74, 74, 74]` | C |
| monkeys 1-5 | unchanged vs. the original | C |

So moving the node **does** move monkey 0, but it is not standing on the node when the first screenshot is taken: (3747,-3539) lies on the straight line from the moved node 74 to node 68 (2880,-2560,-4640), 29 % of the way (dx ratio 0.287, dz ratio 0.298). Reading: it spawns at the moved node and immediately walks to its next node 68 (in the original the two nodes are only ~300 units apart, so the same behaviour looks like "standing at the spawn"). **H** until the spawn instant itself is captured (helper `spawn_positions_on_reload` with a breakpoint at `0x80039ACC` is written but was **not run yet**).
Also note the y: the bridge deck at (4096, z -3072) is at y ≈ -2751 (Spike's y there), the node keeps y -2560, i.e. ~190 units *below* the deck - the monkey is under the bridge, which is the likely reason it is not visible in the start screenshot (H). Screenshot: `docs/proofs/gameplay/monkeyobjproof/monkeys_start.png`.

## 9. Where this stopped / next steps

Paused on request (2026-10-04). State of `research/gameplay.py`: imports cleanly; functions `set_sticks`, `restore_sticks`, `player_pos`, `teleport`, `dialog_open/dismiss_dialogs`, `Steer`, `walk_to`, `counters`, `items`, `monkeys`, `spawn_rows`, `spawn_positions_on_reload`, `facing`, `select_net`, `swing`, `center_camera`, `camera_yaw`, `capture_monkey`, `wait_capture_cutscene`, `walk_test`, `collect_test/collect_run`, `capture_test/capture_run`, `monkey_report`, CLI `walk | collect | capture | monkeys | boot`.

Proven (C): analog stick injection and walking; player position/facing; chip counter `G+0x168` incl. three **moved** pickups collected by pure walking (MoveProof, 0 → 3, HUD "03"); monkey actor array and positions; net capture with `G+0x166` 0 → 1 (original disc, scratch run) and 1 → 4 plus the stage-clear sequence into the hub (MoveProof build, monkeys unmodified); quota values `G+0x186/0x188`.

Half-done / not run:
1. ~~`spawn_positions_on_reload`~~ — run on 2026-10-10 (`monkey_report(None, cue, 2)`): C. Modified build: monkey 0 spawns at (4094,−2560,−3074) = moved node 74; original: (3134,−2560,−4482) = original node 74; monkeys 1–5 identical. Each monkey's node history starts `[prev, row-node ×5]`.
2. The final CLI tests were not run end-to-end after the last edits: `walk OUT`, `collect OUT --teleport` (original disc: no chip is near entrance 0; teleport mode is **untested**), `capture OUT [--count 4]` (the functions behind it were exercised interactively via `capture_monkey`; `capture_run` itself only in an early, failing version). `capture_monkey`'s last version caught monkey 3 at the first try; the earlier failures came from moving Spike again right after the swing / swinging in mid-air.
3. Capture by pure walking (no position write) is **not achieved**: monkey 0 runs away when Spike runs up the bridge. Idea: tiptoe (`walk_to(..., mag≈0.72)`, ~4 u/frame) from the bridge end and swing inside ~200 units; untested from a fresh state.
4. (resolved 2026-12-21) Camera: direction `0x800C0FDC` s16, 4096 = full turn, world angle = 3072 − value (0 = +Z, 1024 = +X); position `0x800F45A8` (`G+0x258`) 3 × s16. Found by comparing memory over seven known directions (Co); `view_yaw(e)` reads it and all steering uses it. `P+0xF2`, `G+0x13C` (lives), `G+0x16A`, `G+0x16C+i`, mode numbers 0x12-0x14/8/0x19 are observation-level labels.
5. Collected-item bitmask and per-monkey persistent "caught" flags were not located.

Harness rules: own instance only (`AE_EMU_DIR=research/.emu-agent AE_EMU_PORT=2347`); every test function quits its emulator in `finally`. No instance was left running.
