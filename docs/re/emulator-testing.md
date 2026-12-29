# Automated emulator testing (DuckStation + GDB stub)

Confidence tags as elsewhere: **C** = confirmed (code + observed in the emulator), **S** = level name identified from a screenshot plus the known level order, **H** = hypothesis.

Harness: `research/emu.py` (stdlib only; Pillow optional for cropping). Quick check:

```
research/.venv/bin/python research/emu.py selftest      # boot -> area 2 -> warp to area 3, screenshots
research/.venv/bin/python research/emu.py survey OUT [ids...]   # warp through areas, one PNG per area
```

```python
import emu
e = emu.launch()                 # or emu.launch("/path/to/rebuilt.cue")
e.boot_to_gameplay(area=0x0B)    # power-on -> New Game -> gameplay, New-Game load redirected to area 0x0B
e.screenshot("/tmp/a0b.png")
e.warp_to_area(0x0C)             # in-game warp through the game's own exit logic
e.press("CROSS", frames=6)       # or e.set_buttons(mask) / e.restore_pad()
data = e.read_mem(0x80154000, 0x800); e.w16(emu.AREA_ID, 3)
e.quit()                         # always
```

## 1. Emulator setup (C)

* DuckStation 0.1-11826 has **no settings/config-dir flag**. Its CLI (`strings` of the binary; `-help` opens the GUI) offers `-batch` (exit on power-off), `-fastboot`, `-slowboot`, `-nogui`, `-resume`, `-state N`, `-statefile F`, `-exe F`, `-bios`, `-fullscreen`/`-nofullscreen`, `-bigpicture`, `-earlyconsole`, `--` (end of options).
* The user's install is never touched. `emu.setup()` makes a copy `DuckStationAE.app` in the scratch dir (`ditto`), puts **`portable.txt`** next to `Contents/MacOS/DuckStation` (DuckStation then keeps settings.ini, bios/, memcards/, cache, logs in that folder) and writes a settings.ini derived from the user's with overrides: GDB server on **port 2346** (2345 = user's own, 2464 = another project's instance), achievements/hardcore off (hardcore was on in the user's config), Software renderer at 1x, PGXP off, OSD messages off, audio muted, SDL input off, pad 1 = AnalogController (`ForceAnalogOnReset`, the game requires a DualShock), keyboard binds as a manual fallback, `SaveStateOnExit=false`, `ConfirmPowerOff=false`, BIOS copied from `~/Documents/DuckStation/Bios`. The memory card in the copy starts empty.
* Launch: `DuckStation -batch -nofullscreen -fastboot -- <cue>`. GDB is listening ~0.5 s after launch. Quit = SIGTERM to the process (clean exit, verified no process left).
* Only one harness instance at a time (fixed port; `launch()` refuses if 2346 is busy).

## 2. GDB stub behaviour (C)

* `qSupported` → `PacketSize=4000;qXfer:features:read+;qXfer:memory-map:read+`. Supported: `?`, `g`, `p`, `P`, `m`, `M`, `c`, `^C` (0x03), `Z0/z0` exec breakpoints (`Z1..Z4` reply OK but write/read watchpoints fired unreliably in tests — not used).
* **Connecting halts the system** (`?` → `S02`); `c` resumes, `^C` stops (`S02`), breakpoint hit → `S05`. Disconnecting without `c` leaves it paused.
* `g` returns 73 regs; the first 38 are in classic GDB-MIPS order **r0–r31, sr, lo, hi, badvaddr, cause, pc** (not the order in its target.xml). Unavailable regs come back as `xxxxxxxx`.
* Each round trip costs ~10 ms (the stub is polled from the UI idle timer). A breakpoint hit + `g` + `c` ≈ 50–80 ms, so per-frame breakpoints are slow; use them only for rare events.
* While any breakpoint exists DuckStation switches the CPU to the interpreter (log: "Execution mode changed"), back to the recompiler when none remain. Memory written through `M` is seen by the recompiler too (code patches take effect: verified with the pad and exit-check patches below).
* Verified: RAM at `0x80011970` (64 bytes) == `SCUS_944.23` bytes at the same address (once the EXE is loaded; at power-on RAM is still empty).

## 2a. Hidden by default (C)

Test runs do not show up on the desktop. `emu.py` loads `research/hidewin.m` (compiled once with `clang`) into **its own copies** of DuckStation only:

* the window sits behind the desktop picture and ignores the mouse, but still counts as on-screen, so `screencapture -l` keeps working;
* the program is of the type "background only": no Dock icon, and it never becomes the front app (157 of 157 samples during a boot showed the app the user was in);
* the copy's Info.plist gets `LSUIElement`, for which its program file is re-signed (ad hoc) once.

`AE_EMU_SHOW=1` starts it normally, to watch a test. Sound is always off: the copies use DuckStation's "Null" audio, so that they start even when the sound service of macOS hangs (2026-12-28). Only `soundtap.c` (`AE_SOUND_OUT`) needs the real one.

`Emu.wait_frames` raises `TimeoutError` when the game's frame counter stands still for 20 s (it crashed). The registers at the crash are in the thread block, `*(*(0x80000108)) + 8`: 32 registers, EPC, HI, LO, SR, CAUSE.

## 3. Screenshots (C)

`Emu.screenshot(path)`: a small Swift helper (compiled once with `swiftc`, CoreGraphics `CGWindowListCopyWindowInfo`) finds the DuckStation window of our PID (largest on-screen window on layer 0 or on the hidden layer of §2a, title "Ape Escape"), then `screencapture -x -o -l <windowID>`; Pillow crops the title bar/status bar/black borders. Works when the window is behind other windows; would fail if minimised. Captures are 2x (Retina) of the window, ~1500×1120 after cropping. White or black frames are genuine (the title fades in from white; loads are black).

## 4. Input injection (C)

Pad pipeline, all in `SCUS_944.23`:

| Address | What |
|---|---|
| `0x800E52D0` | libpad receive buffer, port 1: `status, id(0x73 analog), btnHi, btnLo, rx, ry, lx, ly` (port 2 at `+0x22`) |
| `0x8001325C` | per-frame pad update, called from each program's main loop (in gameplay from `0x8005BFCC`) |
| `0x800E5320` | pad/system struct; `+0x158` **held** (u32, active-high), `+0x160` held XOR previous (pressed = held & this), `+0x168` "pressed or auto-repeat" word (title/menus compare it with `0x1000`/`0x4000`), `+0x170` analog ring index; `+0x15C/+0x164/+0x16C` same for port 2 |
| `0x800A8A58` | demo-playback flag: when nonzero, `0x80013128` feeds recorded input instead of the pad (attract mode) |
| `0x800A9BB0` | u32 vblank counter (+60/s) — used for frame-accurate waits |

Bits (= libetc PADxxx): L2 0x1, R2 0x2, L1 0x4, R1 0x8, △ 0x10, ○ 0x20, ✕ 0x40, □ 0x80, Select 0x100, L3 0x200, R3 0x400, Start 0x800, Up 0x1000, Right 0x2000, Down 0x4000, Left 0x8000.

Injection: `held = ~(btnHi<<8 | btnLo)` is computed at `0x800133F0: sll v0,v0,8 ; nor a0,v1,v0`. `set_buttons(mask)` overwrites these two words with `ori a0,zero,mask ; nop`, so the game's own edge/repeat logic sees a perfect pad (real input ignored while patched; `restore_pad()` puts the original back). `press(buttons, frames)` holds for N vblanks then releases. Analog sticks: see §6a (left stick stays centred) — movement would need the analog ring (`0x8001300C` writes it) to be patched too; not needed for warping.

Proven: Start skips the logos/intro FMV and story cutscenes; on the fresh (empty) memory card mashing Start from power-on reaches gameplay in area 1 every time (6 boots). After a Down press on the title, Start opened the Load file screen instead (H: Down toggles the selection to LOAD GAME). In gameplay, injected Cross/Down visibly changed Spike's action/gadget highlight.

## 5. Game state and level loading (C)

| Address | Meaning |
|---|---|
| `0x800F4476` (`G+0x126`, G = `0x800F4350`) | u16 **current area id** |
| `G+0x124` | u16 stage number (= low half of area-table info) |
| `G+0x12A` | u16 entrance (spawn) index |
| `G+0x12C` | u16 game mode; low byte = mode, `0x6000` = flags. 3 = gameplay; 4/5 = gameplay while standing in an exit (next area being prefetched); 6 = loading new area; 2 = parse new level; 0x10/0x20 seen around attract demo → title |
| `0x800E3890` | area-transition / async-loader state (`+0x0C` target `area<<8|entrance`, `+0x18` load step, `+0x1C` record chain, `+0x24` area) |
| `0x8005D100` | `SetGameMode(mode, area, entrance)` (jump table `0x800A58E8`); per-frame handlers via table `0x800A5970` from `0x8005D978` |
| `0x80011104` | `LoadAreaFiles(kind, index, …)`: kind 1 = area table `0x800A81B0`, kind 0 = other lists at `0x800A7120` (title etc.) |
| `0x800AFA30` | program table `{entry, overlay member}`; `0x8005BF70` = gameplay program, which starts with `SetGameMode(1, *G+0x126, 0)` |
| `0x80010D80` | exit check: returns `area<<8 | entrance` of the exit box Spike is in (exits = level-file table at `0x240`, see `level-format.md`), else -1 |

Normal door transition observed: mode 3 → `SetGameMode(4, a, e)` → 5 → 6 (async load, ~3 s) → 2 (`0x80031B60` parses the level) → 3. Modes 4/5/6 re-call the exit check and abort to mode 3 if it no longer reports the same exit.

## 6. Level warp (C)

Two mechanisms, both use the game's own code paths:

1. **Boot redirect — `boot_to_gameplay(area)`** (cleanest). Breakpoint on `LoadAreaFiles`; when the New-Game flow calls `LoadAreaFiles(1, 1)` the harness rewrites a1 to the target and sets `G+0x126`; the gameplay program then does `SetGameMode(1, target)`. Verified for areas 2 and 0x58 (screenshots). Note: patching only `G+0x126` is not enough — the area-1 files are already loaded and get parsed under the new id (verified: area id 2, Fossil Field visuals).
2. **In-game warp — `warp_to_area(area, entrance=0)`** (~4–7 s each). Patches the exit check `0x80010D80` to `jr ra ; li v0, area<<8|entrance`, so the game believes Spike stands in an exit and runs the full transition (4/5 → 6 → 2 → 3). A breakpoint on `SetGameMode` restores the original code the moment mode 2 (or 1) is requested. Verified by sweeping every area id: 0x65 of 0x68 ids load and reach gameplay.
   * Ids **0x00, 0x34, 0x59** have a null record chain in the area table — not loadable; the game hangs in mode 6 (`area_loadable()` refuses them).
   * From a boss area (0x57) the exit check is not polled, so the warp never starts.
   * Warping between unrelated eras can leave stale VRAM: 0x58 (Time Station) → 0x13 rendered with garbage textures, while 0x12 → 0x13 was clean. For any test whose screenshots matter, use the boot redirect (or warp from an area of the same stage).

**Timing** (1x speed, M-series Mac): power-on → gameplay 81–105 s over 8 runs (`selftest`: 82.8 s incl. redirect to area 2). In-game warp ≈ 4–7 s. A save state after boot would cut this but DuckStation's save-state hotkeys need a key event to the window; not implemented.

## 6a. Playing for real (C, 2026-12-26)

* **Shared memory.** `research/sharemem.c` maps the game's RAM into a file (`<emulator dir>/memory.bin`, RAM at offset 0). Reading and writing no longer stops the game, and a run can be watched from outside. The GDB stub is only used for breakpoints.
* **Exact steps.** `Emu.ticks(n)` makes the main loop wait for a counter, so the game does exactly n passes. Switch it on (`with e.frozen():`, `e.exact`) only in a running room. While the game shows a catch or loads, its main loop stands still and `ticks` ends with a `TimeoutError`: no crash. (Until 2026-12-28 such a try never let go again: once the scene was over the game waited for ever, which looked like a hang in the Time Station after Specter's robot. `pc` between 0x8000FF88 and 0x8000FFB4 = held by the harness.)
* **The pad** is a buffer of bytes at `0x800E52D0`. Sticks: 0x80 in the middle. Spike runs only with the stick pushed all the way.
* **Where the camera looks**: from its place `0x800F45A8` to Spike. The stored angle `0x800C0FDC` is up to 155° off after an arrival.
* **Choosing a level** is a program of its own: member 0x189 at `0x80136000`, mode 7. It asks `0x800976B8` whether a training comes first (story-events.md).
* **Leaving a level** without finishing it (G): START, SQUARE (Exit), UP (Yes), CROSS, each for 5 frames with 60 between; the game goes to the choice of a level (`leave()` in `research/play_game.py`). Count frames, not seconds: at eight times the speed a press of 0.12 s lasts almost 60 frames, and an UP that long jumps back and forth between Yes and No.
* **The player can be corrected while a long game runs:** with `PLAY_RELOAD=1` the scripts are read anew at every level, and where Spike is stuck the game waits up to 90 minutes for a changed file (`mend()`). So never leave a script half edited meanwhile.
* A level's monkeys come with the level. After a jump into a room of another level there are none, so anything about monkeys needs `boot_to_gameplay`.
* Scripts: `play_game.py` plays level after level (`--chain` through the Time Station, `--quick` one monkey each, `--courses` for the races), `walk_ways.py` walks every way between two doors, `catch_all.py` catches all monkeys of every room.

## 7. Area id → level (from the warp sweep screenshots)

Stage/era = area-table info word (`stage | era<<16`). Names follow the US level order; **S** unless marked.

| Area ids | Stage (era) | Level | Notes |
|---|---|---|---|
| 0x00 | – | none | null chain |
| 0x01 | 1 (1) | Fossil Field (1-1) | area loaded by New Game; grass, waterfall cliffs |
| 0x02 | 2 (1) | Primordial Ooze (1-2) | rainy swamp, log bridges |
| 0x03–0x05 | 3 (1) | Molten Lava (1-3) | 03 waterfall start, 04 lava-rock corridor, 05 wooden cage |
| 0x06–0x0A | 4 (2) | Thick Jungle | jungle, river/lake |
| 0x0B–0x0E | 5 (2) | Dark Ruins | 0B cliff top with ruins, 0C–0E stone temple |
| 0x0F–0x12 | 6 (2) | Cryptic Relics | temple interiors |
| 0x13 | 7 (3) | Stadium Attack | race course with timer (H for the name) |
| 0x14–0x15 | 8 (3) | Crabby Beach | sand beach |
| 0x16–0x17 | 9 (3) | Coral Cave | shark in background |
| 0x18–0x1C | 0xA (3) | Dexter's Island | 18 island with red dinosaur, 19–1C inside the dinosaur |
| 0x1D | 0xB (4) | Snowy Mammoth | snow field |
| 0x1E–0x20 | 0xC (4) | Frosty Retreat | ice caves |
| 0x21–0x23 | 0xD (4) | Hot Springs | snow + steam |
| 0x24 | 0xE (3) | Gladiator Attack | second race course with timer (H for the name) |
| 0x25–0x27 | 0xF (7) | Sushi Temple | Japanese stairs/temple |
| 0x28–0x2C | 0x10 (7) | Wabi Sabi Wall | Chinese wall/palace |
| 0x2D–0x33 | 0x11 (7) | Crumbling Castle | 2D field outside, rest castle interior |
| 0x34 | 0x13 (9) | none | null chain |
| 0x35–0x37 | 0x14 (0xA) | City Park | |
| 0x38–0x3E | 0x15 (0xA) | Specter's Factory | |
| 0x3F–0x44 | 0x16 (0xA) | TV Tower | (H) |
| 0x45–0x56 | 0x18–0x1D (0xB) | Monkey Madness / Specter Land | 45 "Specter Land" gate, 49–4B roller coaster, 4C haunted house, 4D western town, 4E–55 sci-fi castle, 56 Specter robot boss |
| 0x57 | 0x1E (0xC) | final Specter battle | space arena (H: Peak Point Matrix) |
| 0x58, 0x5A, 0x5B | 0x1F (0xD) | Time Station hub | 58 main hall, 5A corridor, 5B Mini-Game Corner; 0x59 null chain |
| 0x5C–0x62 | 0x20 (0xF) | gadget training rooms | checkered rooms |
| 0x63–0x67 | 0x21 (0xE) | attract-mode demo areas | "DEMO" overlay; 63 lava, 64 jungle river raft, 65 temple, 66 beach, 67 garbled when warped into |

Contact sheet of the sweep: `docs/re/emulator-area-survey.png`.

Note: `00-disc-and-archive.md` says areas `0x61–0x65` have info `0xE0021`; the table in the EXE gives `0xE0021` for **0x63–0x67** and `0xF0020` for 0x5C–0x62.

## 8. Limitations

* Boot ≈ 80–100 s at normal speed; with `AE_EMU_SPEED=8` a boot plus a short test takes about 20 s, with the same results. No save states.
* Several runs at once need their own `AE_EMU_DIR` (a copy of `research/.emu`) and `AE_EMU_PORT`; three side by side work well.
* A warp leaves item state of the previous room behind, so test pickups after booting straight into the room.
* `gameplay.boot` closes its emulator when the start fails; after a successful boot, end with `try/finally: e.quit()`. Room 0x56 does not boot directly; warp there from 0x53.
* **Jumps:** the game takes no R1 in the moment the left stick starts to move or changes from walking to running (measured 2026-12-27: height 0 in all 7 tries, against 370 units when standing or running for a while). Press R1 first and move the stick about 4 frames later, as `film.hop` does.
* Stick input, walking and the Time Net are in `research/gameplay.py`; other gadgets are untested.
* `set_buttons` overrides the real pad while patched.
* Watchpoints unreliable; breakpoints slow the CPU (interpreter) while set.
* In-game warp may show stale textures across eras; entrance ≠ 0 untested.
* Screenshots need the window on-screen (not minimised); the first `swiftc` build takes ~1 s.
* Level names are from screenshots + level order; names marked H, and the exact boundaries inside Monkey Madness, are not verified further.

## A room that does not load

`research/.venv/bin/python research/crash.py <cue> <area hex>` boots straight into the room and prints the address where the game stopped, with registers and the code around it. That found the division by zero of the cleared room 0x52 at once, after a dozen comparison builds had not.
