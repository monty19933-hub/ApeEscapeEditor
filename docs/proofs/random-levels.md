# Random levels: what was played, and what was not

All on one game: code **CC10-001E** ("the whole game", everything on *Any*): 74 rooms with new land, 22 rooms that keep theirs. The test player (`research/play_game.py`, `train.py`, `bosses.py`, `specter.py`, `walk_ways.py`, `catch_all.py`) moves Spike with stick and buttons only, unless it says otherwise. 2026-12-26 and 27.

The first section was played on the disc of version 1.1, where the rooms that keep their land have plants and new skies. The new land on it is the same as in 1.0, on whose builds the later sections were done.

## The whole game in one go

**From a new game to the very last fight, without a break or a second start** ([pictures](phase10-whole-game.jpg)), 2026-12-27, about half an hour at up to eight times the speed:

| | |
|---|---|
| levels | all 20 in the game's own order, each entered through the Time Station; both races won |
| trainings | all seven, when the game asked for them; `5F` came after the credits, as on the original disc |
| Specter's Land | every room from the gate to the robot, all of its fights, the credits, all 24 monkeys |
| after the credits | back into the 16 levels that still had monkeys, until each one read "100 % complete" |
| the last arena | opened by itself once all 204 monkeys were caught, and Specter was beaten there; the ending ran and the game asked to be saved |

Of the 204 monkeys, 203 were caught with the net and one in `2C` with help. That one kept running away; it was netted without help when the room was played by itself on the same disc. 600 swings, two lives lost.

Two earlier runs that day also got from the first level to the credits in one go. On the first of them the levels could not all be completed, which is how the mistake in the monkey totals was found (below).

What the script did that a player cannot:

* It topped up health and lives all the time, and exploding and homing pellets in the rooms `56` and `57`. So this shows that everything works and can be beaten, **not how hard it is**.
* It put gadgets onto the buttons in bosses' rooms by itself instead of through the Select menu. It only used gadgets the game had handed out by then.
* When a monkey had got away four times in one visit, it put Spike beside it (counted above as "with help").

## Rooms that keep their land

Bosses, rides, the gate room, the seven training rooms, the practice and mini-game rooms and the Time Station (22 rooms) keep their land, because their programs work with fixed places. They get new colours, 13 of them also plants, and three (`44`, `46`, `57`) a new sky ([pictures](phase10-kept-rooms.jpg), [how](../re/land.md)).

* The plants are never solid and stand at least 640 units away from everything that matters. A test watches this for several codes (`race.test.ts`), and that in a room that only gets colours every changed byte of the models is the colour of a corner.
* All 22 were looked at in the running game.
* **All seven trainings** were played to their last door, each also by itself: 20 to 80 seconds of play. How each one works: [trainings.md](../re/trainings.md).
* **All seven bosses** were beaten: `30`, `44`, `46`, `47`, `53`, `56`, `57`. How: [bosses.md](../re/bosses.md).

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

* **Two levels that could never be completed.** Going back after the credits for *all* monkeys, the level with room `1C` did not end with 11 of 11: the game counted 12. The build gave every room with new land a place for a monkey, also `1C` and `3C`, where nobody ever lived, so the totals of stages `0A` and `15` were one too high, and with them the very last arena stayed closed. Random games built with **1.0** have this mistake; building them again with 1.1 corrects it. The build now counts the monkeys in the finished rooms (`build.ts`), and a test watches it (`land.test.ts`).
* The same runs also found four mistakes of the test player: it swung the net at the knight, because a change of gadget is lost while Spike walks in; in `5F` it boxed against a wall for something left over in memory from an earlier room; it did not climb up again after a fall; and it counted the levels from the wrong end.
* **The wagon in `48`.** Whoever comes back from freeing Natalie arrives in `48` sitting in a wagon. New land has no rails, so Spike sat there for ever and the game could not go on. New land now has no wagon; the way was played again on the repaired disc. All 155 ways to arrive in the 74 rooms were tried for the same mistake: this was the only one.
* Room `2D` stopped for ever when its last monkey was caught: the build had taken out the camera scenes ([land.md §2](../re/land.md)).
* Decorations that closed the only way out of a hollow (`slits.ts`).
* Cameras of scenes that looked at the rock beside a cave.
* Three mistakes of the test player itself: its swings straight up often did nothing, because it pushed the stick to 1 and the game wants 0; it moved Spike while he was still walking in, and it gave up in the middle of a jump.

## Traps found by the last long run

Playing with **all** the monkeys a level asks for, Spike fell into a narrow slot in room `25` and never got out again. The slot came from a mistake in the land builder. A search of the finished disc (`research/traps.mts`) then found the same funnel 54 times in 22 of the 74 rooms, and three steep slopes that ended at a wall (`0B`, `20`, `27`). In the game no walk and no jump in any of eight directions got him out.

Both are corrected, and tests keep them from coming back. Afterwards the search was run on four whole random games (296 rooms). It named 12 places: the three larger ones were tried in the game and can be left, the others are single points or gaps of 32 units, too narrow for Spike. The corrections changed the land of six rooms (`0B`, `20`, `27`, `33`, `38`, `3E`): every monkey in them was caught again, and the game went on each time. The other rooms only lost their funnels; what is written above about them was tried before.

## Platforms that move (version 1.5)

Two whole games of version 1.5 (seeds 4711 and 20260, everything on *Any*; 148 rooms with new land, 174 platforms, [pictures](phase11-random-platforms.jpg)), 2026-12-27:

| | |
|---|---|
| rides | On all 174 Spike gets on with stick and jump button from a place one reaches on foot, is carried to the end, and gets off there. 171 at the first go, the other three in a second run, because the script had aimed its jump badly |
| under them | He stood under and beside all 64 lifts that always move (nine spots each, 576 in all) and under the 70 that wait for him as they came back down (five spots each, 350 in all): nobody was crushed |
| in the water | Nine spots each in the way of a ferry in rooms `3C`, `36` and `52`: it passes above him |
| on foot | Four whole games worked out on a grid of 128 (244 rooms with platforms): every monkey, start and exit is reached with all lifts closed |
| traps | The finished collision data of both games: nine places. The four larger ones were tried in the game, one jump leads out |
| played through | Seed 4711 by a script with stick and buttons, in two runs. First from New Game: 20 levels, six training rooms, both races, two bosses and most of Specter's Land, 140 monkeys, none with help, one life lost. In room `50` that life was lost on the way to a door, and the script took it for having gone through. A second run started one room earlier, in `52`, with the story set to that point, and played on to the credits without losing a life; the last three monkeys were caught there too |

Not tested: the second game was not played through, only its platforms. No person has played either.

What went wrong before that, each seen in the game and corrected:

* **Lifts that killed whoever stood under them.** Three causes, all explained by the game's own code ([moving-things.md §7](../re/moving-things.md)): too thick, ground that rises under the lift, and a pace at which the underside is at exactly one height. The last one also concerned lifts made by hand; the build now avoids it for them too.
* A ferry that pressed swimmers against the bank.
* A lift on a ledge that nobody could get onto (room `02`), and a decoration that closed the way around one, so that a monkey was out of reach (room `2F`).

## Sound

The test emulator plays nothing aloud, but it can write its sound to a file (`research/soundtap.c`). Five rooms (`01`, `06`, `18`, `29`, `3F`) of the original and of the random game were recorded, 14 to 16 seconds each: the same music plays (the waveforms agree by 0.74 to 0.94; with another room's music by about 0.1, once by 0.7) and as loud as before (within 1.3 dB). Nobody has listened to a whole game.

## Not tested

* A game from the first level to the end **by a person**, and with that how hard a random game is: the script never runs out of health.
* Other codes from start to end. Other codes were searched for places one cannot get out of, and single rooms of them were played.
* Sound by ear. Five rooms were compared by recording (see above), and the sound parts of the disc are the original ones.
* Real consoles. Everything was played in the emulator DuckStation.
