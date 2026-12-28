# Ape Escape Editor

A visual level editor for **Ape Escape** on the PlayStation (USA version, SCUS-94423), for Mac and Windows.

Open your own copy of the game, pick a level, change it with the mouse, press **Build & Play**, and play it.

![A random level in the editor and in the game](docs/tutorial/images/15-new-level.jpg)

> **You need your own game disc image** (`.cue` and `.bin`). No game data is included here, and the editor never changes your original: every build is a separate copy. This is a fan project, not made or endorsed by Sony.

## Download

Get the newest version from the [**Releases**](https://github.com/monty19933-hub/ApeEscapeEditor/releases) page:

| Computer | File |
|---|---|
| Mac with Apple chip (M1 or newer) | `ApeEscapeEditor-V…-osx-arm64.zip` |
| Windows 10 or 11, 64-bit | `ApeEscapeEditor-V…-win-x64.zip` |

The programs are not signed, so your computer asks once whether you really want to open them:

* **Mac:** drag the app into Applications and open it. When macOS stops it, go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway**.
* **Windows:** keep all files of the folder together and start `Ape Escape Editor.exe`. If you see "Windows protected your PC", click **More info**, then **Run anyway**.

To play what you build you need an emulator such as [DuckStation](https://www.duckstation.org/). The editor asks for it the first time.

## What it can do

* **Edit any level by dragging:** monkeys, enemies, objects, pickups, hint robots, scenery, player starts and exits, all shown as the game draws them.
* **Dress up monkeys:** clothes, weapons, name, the line on the radar, and three sliders for their temper.
* **Write your own hints** for the talking robots, and see each page in the game's own letters first.
* **Use things from other levels:** scenery, skies, grounds and many enemies.
* **Let things move:** lifts, ferries, wheels, platforms that fall, and blocks to push. A see-through picture shows the movement while you set it up.
* **Bars to hang from:** poles of steel, wood or bamboo that Spike grabs with a jump and climbs along, still or moving.
* **Make a level from nothing,** with collision boxes, slippery ground, pits and platforms.
* **Randomizer:** mixes monkeys, colours, weapons, pickups, enemies, skies and the order of the levels, for the whole game or one level. A short code brings the same mix back.
* **Put the levels in another order** by dragging them. Spike still learns each gadget before he needs it.
* **Random levels:** completely new hills, water, bridges, ways, lifts and ferries for one level or the whole game (74 rooms), in 21 styles. Also with a code to share.
* **Draw land by hand:** raise, lower, slope, bridge, water, pit, rock, path.
* **Textures:** export a picture, paint it, put it back.
* Undo for everything, saving by itself, backups, and a clear message before building if something cannot work.

![A whole game of new levels](docs/tutorial/images/15-random-levels.jpg)

![Drawing hills and water](docs/tutorial/images/16-draw-land.jpg)

**New here?** [Make your own level](docs/tutorial/README.md) goes step by step. The film of it is attached to [version 1.2](https://github.com/monty19933-hub/ApeEscapeEditor/releases/tag/v1.2).

## Good to know

* Only the **USA version** works. The editor checks your disc image when you open it.
* Bosses, rides, training rooms and the Time Station keep their land in random games, because what happens there is tied to it. They get new colours, and where there is room a new sky and plants.
* What was tried in the running game, and what was not, is written down honestly: [proofs](docs/proofs/README.md), [random levels](docs/proofs/random-levels.md), [roadmap](docs/ROADMAP.md).

## For the curious

Everything found out about the game's files is in [docs/re](docs/re/): the archive, levels, textures, objects, monkeys, story events, bosses and memory.

| Folder | What |
|---|---|
| `apps/editor/` | The editor (Electron, React, three.js) |
| `packages/core/` | Reading and building the disc, levels, randomizer, random levels (TypeScript) |
| `research/` | Tools used to explore and test the game in an emulator (Python) |
| `docs/` | Guide, notes about the game, proofs |

To run it from source you need [Node.js](https://nodejs.org/) 22 or newer:

```bash
npm install
npm start                 # build and open the editor
npm test                  # tests of the core; those that need the disc skip themselves without one
npm run test:ui           # works the real editor with mouse and keyboard; needs the disc
npm run typecheck
npm -w @aee/editor run package   # make the Mac or Windows program
```

The tests look for the disc image at `Ape Escape (USA)/Ape Escape (USA)/Ape Escape (USA).cue` in this folder. That folder, your projects and all disc images are never committed.

See [CHANGELOG.md](CHANGELOG.md) for what is new.
