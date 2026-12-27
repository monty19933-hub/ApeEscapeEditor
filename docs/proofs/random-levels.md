# Random levels: what was played, and what was not

All on one game: code **CC10-001E** ("the whole game", everything on *Any*), project `projects/RandomGame.aeproj`: 74 rooms with new land, new colours in 22 rooms that keep theirs. The test player (`research/play_game.py`, `walk_ways.py`, `catch_all.py`) moves Spike with stick and buttons only, unless it says otherwise. 2026-12-26.

The long runs were made on the build before the last. The final one (4,428 edits) differs in nine rooms, by one to three decorations each, and in where the cameras of the scenes stand. Those nine rooms (`06 08 0D 14 35 38 3A 3D 3E`) were played again on it, and all scenes looked at again. The project's own disc is byte for byte the tested one.

## From level to level in one go

`play_game.py --chain`, on the land of version 1.0: from the first level through the Time Station to whatever level the game offers next, as somebody would play it, with **all the monkeys each level asks for**.

* **20 levels in one go**, from Rumbling Lake (was Fossil Field) to Pearl Canyon (was TV Tower), up to the gate of Specter's Land. Spike got stuck nowhere and lost no life; the script topped up his health. [Pictures](phase10-random-chain.jpg)
* **124 monkeys caught:** 121 with the net from start to end. The other 3 (in `2B`, `38` and `3B`) got away twice, and the script put Spike beside them.
* Both races against Jake were won: the first on foot, the second with the Super Hoop.
* Every level choice showed the new names.
* **Skipped in this run:** six trainings (ticked off the way the game does it) and two bosses (Spike walked through the boss's door; then the boss counted as beaten). Both are covered below.

## Specter's Land, from its gate room to the end

Played in one go on 2026-12-26: `45` → `48` → both roller coasters `49` and `4A` → `4B` → `4C` with Natalie → back by wagon to `48` → `45` → the racing car in `46` → `4D` → the gate, which opens by itself → `4E` → `4F` → `55` → `50` → `51` → `52` → `54` → the throne room `53` → Specter's robot in `56` → the game's credits and the Time Station. All nine rooms with new land were crossed on foot, and the game set the story events itself, except for the two named below.

What was not done by stick and buttons:

* In `4B` Spike was put beside the last door (the room has its original layout). After the wagon repair below, the way was taken up again in `4C`, with the two events before it set by hand.
* `47` was played by itself, not as part of this way, and there Spike was put onto the roof.
* All gadgets were given to him, and cookies, lives and pellets were filled up. So this shows that everything works and can be beaten, not how hard it is.

## The bosses

All seven were beaten in the running random game: `30`, `44`, `46`, `47`, `53`, `56`, `57`, the last one with ending, credits and "THE END". How each one works: [bosses.md](../re/bosses.md).

## Rooms that keep their land

Bosses, rides, the seven training rooms and the Time Station (20 rooms) only get new colours. Compared with the original disc, their programs, sounds and nine of the ten parts of their levels are the same byte for byte; in the models **every changed byte is the colour of a corner**, nothing else. The six trainings that were not played therefore work as on the original disc. A test watches this (`race.test.ts`).

## Saving and loading

Saved in the Time Station and after the credits, emulator closed, loaded again from the memory card: the levels, monkeys and story are as they were.

## Every monkey of every room

`catch_all.py`: each of the 70 ordinary rooms with monkeys started by itself, Spike put near one monkey after the other, each one hunted with the net, and then a look whether the game goes on. **200 of 200 monkeys were caught, and in all 70 rooms Spike walks on afterwards.** Not always in the first run: eleven rooms were played again because a monkey had got away, and `21` because the emulator had not started, and one fast monkey each in `17` and `4F` took eight hunts. (The remaining two monkeys of the 72 rooms are the winners' prizes of the two races.)

## Every way

`walk_ways.py`: 197 of 199 ways between doors and to monkeys walked. One of the other two ends in a narrow corridor 105–160 units from its goal (the test wants 100), in the other Spike fell off a plateau and was not tried again.

## Every camera scene

28 rooms have scenes that a room's program starts, 40 in all. Each of them was started in the game and photographed ([picture](phase10-random-scenes.jpg)): all end, and Spike walks on. They show the way out; in rooms `33` and `54` a tree or an anchor stands partly in front of it, and in `1D` no cave is to be seen. Five of the rooms (`14 2C 2D 35 43`) also showed theirs by themselves while their monkeys were caught.

## Places one could not get out of

The finished collision data of five whole games (370 rooms) searched for places one can get to but not away from. What is left: ground closed off by lava (it costs cookies, at worst a life), water sealed below a bridge where nobody gets in, and a few corners a bit too steep to walk but low enough to jump. One such corner (room `2B`) was tried in the game from three spots: Spike was out of the room after 5 to 8 seconds.

## Mistakes this found

* **The wagon in `48`.** Whoever comes back from freeing Natalie arrives in `48` sitting in a wagon. New land has no rails, so Spike sat there for ever and the game could not go on. New land now has no wagon; the way was played again on the repaired disc. All 155 ways to arrive in the 74 rooms were tried for the same mistake: this was the only one.
* Room `2D` stopped for ever when its last monkey was caught: the build had taken out the camera scenes ([land.md §2](../re/land.md)).
* Decorations that closed the only way out of a hollow (`slits.ts`).
* Cameras of scenes that looked at the rock beside a cave.
* Three mistakes of the test player itself: its swings straight up often did nothing, because it pushed the stick to 1 and the game wants 0; it moved Spike while he was still walking in, and it gave up in the middle of a jump.

## Traps found by the last long run

Playing with **all** the monkeys a level asks for, Spike fell into a narrow slot in room `25` and never got out again. The slot came from a mistake in the land builder. A search of the finished disc (`research/traps.mts`) then found the same funnel 54 times in 22 of the 74 rooms, and three steep slopes that ended at a wall (`0B`, `20`, `27`). In the game no walk and no jump in any of eight directions got him out.

Both are corrected, and tests keep them from coming back. Afterwards the search was run on four whole random games (296 rooms). It named 12 places: the three larger ones were tried in the game and can be left, the others are single points or gaps of 32 units, too narrow for Spike. The corrections changed the land of six rooms (`0B`, `20`, `27`, `33`, `38`, `3E`): every monkey in them was caught again, and the game went on each time. The other rooms only lost their funnels; what is written above about them was tried before.

## Sound

The test emulator plays nothing aloud, but it can write its sound to a file (`research/soundtap.c`). Five rooms (`01`, `06`, `18`, `29`, `3F`) of the original and of the random game were recorded, 14 to 16 seconds each: the same music plays (the waveforms agree by 0.74 to 0.94; with another room's music by about 0.1, once by 0.7) and as loud as before (within 1.3 dB). Nobody has listened to a whole game.

## Not tested

* The trainings by playing them (see above for why they should be fine).
* A game from the very first level to the end by a person, with only the gadgets one has at each point.
* Sound by ear. Five rooms were compared by recording (see above), and the sound parts of the disc are the original ones.
