# Roadmap & honest status

Status legend: ✅ done & verified · 🟡 in progress · ⬜ not started. "Verified" means tested against the real disc; gameplay features additionally require an emulator check.

| Phase | Item | Status |
|---|---|---|
| 1 | Fingerprint image (Redump SHA-1), mark source read-only | ✅ |
| 1 | ISO9660 map, executable header, SYSTEM.CNF | ✅ |
| 1 | KKIIDDZZ HED/DAT/BNS archive model | ✅ |
| 1 | Area (room) load table: level / texture / code / sound members per room | ✅ |
| 1 | Public RE research (francesco.cc aemt notes, ApeEscapeRecomp) | ✅ |
| 1 | Friendly level names for stage codes | ✅ matched via per-stage monkey counts (races/Specter Land inferred) |
| 2 | Level data format: geometry, starts, exits, items, objects, monkeys | ✅ decoded (docs/re/level-format.md); most gimmicks open |
| 2 | Texture packs (RLE1/RLE2 TIM chains) decode + re-encode | ✅ (docs/re/textures.md) |
| 2 | 3D viewport with real textured levels + markers | ✅ |
| 3 | Build pipeline: CoW copy, in-place/appended members, HED rewrite, EDC/ECC, verification, transactional publish | ✅ (unit-tested) |
| 3 | Emulator harness (DuckStation GDB, boot-to-area, warp, pad input, screenshots) | ✅ (docs/re/emulator-testing.md) |
| 3 | First visible modification proven in emulator | ✅ texture replacement (docs/proofs) |
| 4 | Move pickups in the editor → build → in-game | ✅ verified (docs/proofs/phase4-item-move.png) |
| 4 | Move objects and player starts → in-game | ✅ verified (docs/proofs) |
| 4 | Move scenery pieces (visual only; collision separate) | ✅ verified (docs/proofs) |
| 4 | Move monkey spawn nodes | ✅ verified (memory check, docs/proofs) |
| 4 | Move exits | ✅ verified (memory check, docs/proofs) |
| 4 | Collision overlay (View → Collision), colour-coded by surface kind | ✅ (port matches research decoder exactly) |
| 8 | Add scenery copies; solid platforms (copies bring their own collision volume) | ✅ verified in-game (Spike stands on a new stump; passes through a non-solid copy) |
| 8 | Delete original scenery (parked outside the map; its own collision switched off) | ✅ verified in-game (pieces with their own collision came back until 2026-12-21, now fixed); grid collision of the piece stays |
| 8 | Invisible collision boxes (solid / damage / slippery / pit), move/switch off original volumes; live collision preview with edits applied | ✅ all four kinds and switch-off verified in-game |
| 9 | Create Fresh Level (one undoable step): clear content, flatten ground, clear walls, keep one monkey | ✅ verified in-game in five different rooms: visible ground, no leftovers, monkey catchable, stage clears, exits work. Rooms without a heightfield get an invisible floor |
| 8 | Rotate scenery copies, solid ones included | ✅ verified in-game, curved ramps and tubes included |
| 8 | **Things that move**: paths, circles, falling and pushed pieces, started by themselves, by a step or by coming near; for copies, boxes and the platforms of the game | ✅ verified in-game, every pass as calculated; a course built in the editor's window was played ([moving-things.md](re/moving-things.md)) |
| 8 | **Bars to hang from**: steel, wood, bamboo, stripes or unseen; still, along a path or in a circle; says whether a jump reaches it | ✅ all looks and directions caught and climbed in-game, on fresh, ordinary and random land; moving ones up to 500 passes without losing him ([moving-things.md §5](re/moving-things.md)) |
| 5 | Hint robots: add, move, turn, delete; edit their text (pages, speaker, button pictures, preview in the game's font); talking, secret tip and cookie robots | ✅ verified in-game, also in rooms that never had robots |
| 4 | Scenery moves carry their own collision volume (when they have one) | ✅ verified (memory check, docs/proofs) |
| 5 | Add / delete / duplicate pickups (all five types identified) | ✅ verified in-game, incl. a level grown past its original disc space, and rooms that never had pickups |
| 5 | Memory budget for growing levels | ✅ docs/re/memory-budget.md (safe limit 166 sectors per level) |
| 5 | Add / delete monkeys in the editor (snap to path point, name/description, stage total kept in step) | ✅ added monkey spawns, roams and is catchable; deleted monkeys are gone and the stage total follows (in-game) |
| 5 | Add copies of / remove objects of types already in the room (max 16 active) | ✅ verified in-game for all 101 active types; copies and moved originals bring their route along; an extra lever rock is refused |
| 6 | Required captures per stage (stage table) | ✅ verified in-game (stage clears after the edited number of catches) |
| 15 | Texture browser: thumbnails, export PNG, replace PNG (palette regenerated), revert; replacements rebuilt into the pack with all other textures verbatim | ✅ editor-made replacement verified in-game (docs/proofs) |
| 7 | Scenery, sky and ground from other levels, with their textures | ✅ verified in-game in 83 rooms; also in the rooms that are nearly full (28 of them filled up and played); water and lava go on flowing (import.md §1.1) |
| 7 | Enemies and objects from other levels | ✅ verified in-game where the game has their program loaded; others are not offered (docs/re/import.md §5). They ask for the right sounds (§8; numbers and banks checked, not listened to) |
| 7 | Enemies, objects, monkeys, pickups and hint robots as the game draws them: in the level, on the library cards and while placing | ✅ poses, sizes and directions compared with the running game (docs/re/objects.md §1.1 and §2.5, level-format.md §6.2 and §7.3). Pickups turn as in the game |
| 5 | Choose clothes (seven colours, with face and temper), weapons (gun, missiles, ray gun), name and line of new **and original** monkeys; Restore for originals | ✅ verified in-game, for originals in all 76 rooms with monkeys (docs/re/level-format.md §6.3). The runners in the stadium keep their look |
| 5 | Temper of new and original monkeys as three sliders (speed, attack, alertness); the radar's card follows | ✅ measured and proven in-game (docs/re/level-format.md §6.3) |
| 7 | Another ground for rooms as they are, not only cleared ones | ✅ verified in-game in 25 rooms |
| 10 | Randomizer: nine parts, for the game, a level or a room; a code repeats a mix; near a start nobody has a gun or missiles | ✅ verified in-game: all 82 rooms of three mixes load and play, Spike walked to 30 of 31 new places on foot (the last is a ledge he was knocked off), three moved monkeys were caught ([proof](proofs/README.md)). New places under water are checked in the data only. A whole mixed game was played by a script from a new game to the credits, with help ([details](proofs/mixed-game.md)) |
| 7 | Drag and drop: from the library, things in the level, box handles, Shift for up/down | ✅ two whole levels built with the mouse and played, one of them on film |
| 10 | **Random levels**: completely new land for one level or the whole game (74 rooms, with Jake's races and nine rooms of Specter's last levels), nine kinds, 21 styles, sizes, difficulty; a code brings them back; everything on the land can be edited | ✅ one game played in one go from its first level to the very last fight after all 204 monkeys, with all trainings, races and bosses; saving and loading ([proof](proofs/random-levels.md), [how it works](re/land.md)). By a script with its health topped up, not by a person |
| 7 | **Drawing land by hand**: twelve tools for hills, walls, water, bridges, pits… on random levels and on empty land; a warning where one could not get out again | ✅ drawn rooms played in-game, 6 of 6 monkeys reached ([land.md §4](re/land.md)) |
| 7 | **New colours** for rooms that keep their land (bosses, rides, trainings, Time Station); in random games also a new sky and plants where they fit | ✅ all 22 rooms looked at in-game, all trainings and bosses played in them ([land.md §5](re/land.md)) |
| 10 | **Order of the levels**: which level each gate leads to, by dragging or shuffled; trainings, races and films keep their place | ✅ two games in other orders played from a new game to the credits; level choice, album and saved games checked ([level-order.md](re/level-order.md)) |
| 10 | Names of changed levels on the game's own screens | ✅ level choice, loading and pause screens ([level-titles.md](re/level-titles.md)) |
| 10 | Program for Mac and Windows, releases on GitHub | ✅ built by GitHub on both systems, and operated there by a script: open a disc, change, undo, build, start again, launch the emulator; Windows not yet used by a person |
| 7+ | Audio, expansion | ⬜ |

## Editor app (current)
* Welcome screen → open .cue → fingerprint verification → level browser grouped by stage with per-room level-data capacity meters.
* Viewport: real textured level geometry (models + terrain heightfield, PS1-style unlit texel×colour), sky toggle, grid, orbit/pan/zoom, WASD/QE fly, F to focus, axis gizmo.
* Monkeys, enemies, objects, pickups and hint robots stand in the level as their real models; Spike stands where he arrives, exits have their real size, water and ice are see-through. Records that only hold model parts are hidden outside Advanced mode; the inspector shows friendly fields, exact positions and Rotate / Duplicate / Delete. Raw fields only in Advanced mode.
* Inspector with Advanced mode (Tools → Advanced Mode) exposing archive members and load addresses.
* Build & Play; undo/redo across rooms; autosave with backups; a problem card explains an impossible edit before building.

## Resume here (updated 2026-12-29)

State: 228 core tests and 345 UI checks pass, source image untouched. New in version 1.6.1: a whole mixed game was played ([mixed-game.md](proofs/mixed-game.md)), which found three mistakes: monkeys with the lowest alertness could not be caught, Crumbling Castle could lock Spike for good (a mistake of the original), and a new look for the ground filled in four holes. New in version 1.6: bars to hang from ([moving-things.md §5](re/moving-things.md)); water and lava flow on pieces from other levels ([import.md §1.1](re/import.md)); pickups turn; the Randomizer leaves Spike his first moments, and has a new version of codes. New in version 1.5: lifts and ferries in random levels ([land.md §3a](re/land.md)). New in version 1.4: things that move ([moving-things.md](re/moving-things.md)). New in version 1.3: the order of the levels, by hand and in the Randomizer ([level-order.md](re/level-order.md)). New in version 1.2: foreign scenery fits into every regular room ([import.md §2](re/import.md)); curved ramps and tubes are understood and can be turned ([level-format.md §5.4a](re/level-format.md)); Spike at the starts, exits as large as they are, see-through water and ice; collision boxes slide into scenery and can be rotated; the tutorial was built and filmed again. New since 2026-12-26 (version 1.1): rooms that keep their land also get plants and skies ([land.md §5](re/land.md)); all [trainings](re/trainings.md) and [bosses](re/bosses.md) are understood and were played; the packaged program is operated by a script on Mac and Windows with every push. New since 2026-12-24: **random levels** ([land.md](re/land.md)), the first new terrain. New since 2026-12-21: the temper of monkeys has sliders; the Randomizer mixes the game, a level or a room; everything can be dragged with the mouse; scenery, skies, grounds and enemies can be brought from other levels ([import.md](re/import.md), [proofs](proofs/README.md)); monkeys, enemies, objects, pickups and hint robots are drawn as in the game; new and original monkeys can be dressed, armed and renamed; the sounds of enemies from other levels are understood and right.

Next, in order:
1. The two places on original tubes of room 0x37 where Spike does not stay ([level-format.md §5.4a](re/level-format.md)): why?
2. Pushed blocks after leaving a room and coming back ([moving-things.md §7](re/moving-things.md)).
3. Whoever takes monkeys out of a level can leave a gate shut for good that counts them ([story-events.md](re/story-events.md)). The build should lower the gate's number, or the editor should say so.
4. The five monkeys the test player never caught, on any disc ([mixed-game.md](proofs/mixed-game.md)): how does a player do it?

When the rolling of a mix or of random levels changes, `VERSION` in `mixCode.ts` or `landCode.ts` has to go up, so that old codes keep their result or are refused (tests watch this).

Later: audio, and more room than the original hardware has.

Housekeeping: `projects/*.aeproj` are proof projects (APFS clones; safe to delete when not needed).
