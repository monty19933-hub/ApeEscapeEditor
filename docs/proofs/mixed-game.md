# A mixed game: what was played, and what was not

All on one game: code **BZR0-1ZC6**, the Randomizer with all nine parts (places, clothes, weapons, temper, pickups, enemies, skies, grounds, order of the levels). A mix keeps the original land with its doors, lifts, switches, water and lava. The test player (`research/play_mix.py`, `mix_player.py`, `ways.mts`) works out its ways from the finished disc and moves Spike with stick and buttons, unless it says otherwise. 2026-12-28 and 29.

## The whole game in one go

**From a new game to the credits, without a restart** ([pictures](phase12-mixed-game.jpg)), 2026-12-29, two hours by the clock at up to eight times the speed:

| | |
|---|---|
| levels | all 18 in the order of the mix, each entered through the Time Station; all 112 monkeys the game asks for |
| races | both driven to the end, Spike came in second in both |
| trainings | six, when the game asked for them (`62`, `5C`, `5D`, `5E`, `60`, `61`); the seventh, `5F`, after the credits as on the original disc |
| bosses | TV Tower (`44`) and Crumbling Castle (`30`), no life lost in either |
| Specter's Land | every room from the gate to the robot, all of its fights, the credits, 21 of its 24 monkeys |

It needed **158 helps in the levels** (122 to a monkey, 35 to a way out, 1 other) and 52 in Specter's Land. 46 of those 52 were for the monkeys there, which nobody needs for the credits; played by itself without collecting them, Specter's Land took 5 helps. 65 of the 112 monkeys were netted without any help.

| level, in the order of this mix | monkeys needed | time by the clock | helps | to a monkey | to a way out |
|---|---|---|---|---|---|
| Fossil Field | 3 | 0:08 | 0 | 0 | 0 |
| Molten Lava | 4 | 0:41 | 0 | 0 | 0 |
| Primordial Ooze | 4 | 0:26 | 0 | 0 | 0 |
| Thick Jungle | 6 | 8:41 | 6 | 6 | 0 |
| Dark Ruins | 6 | 1:18 | 6 | 6 | 0 |
| Cryptic Relics | 5 | 2:55 | 2 | 2 | 0 |
| race 1 against Jake | – | (over after 2:08 of play, Spike second) | 0 |  |  |
| Coral Cave | 5 | 2:47 | 3 | 2 | 1 |
| Crabby Beach | 5 | 1:16 | 3 | 3 | 0 |
| Wabi Sabi Wall | 8 | 23:25 | 25 | 19 | 6 |
| City Park | 8 | 8:15 | 17 | 12 | 5 |
| TV Tower | 6 | 18:36 | 26 | 21 | 5 |
| Crumbling Castle | 15 | 11:59 | 21 | 11 | 9 |
| race 2 against Jake | – | (over after 1:38 of play, Spike second) | 0 |  |  |
| Specter's Factory | 7 | 7:00 | 18 | 13 | 5 |
| Hot Springs | 6 | 1:09 | 6 | 6 | 0 |
| Snowy Mammoth | 5 | 3:22 | 13 | 13 | 0 |
| Sushi Temple | 7 | 1:58 | 2 | 1 | 1 |
| Dexter's Island | 6 | 2:53 | 5 | 3 | 2 |
| Frosty Retreat | 6 | 3:01 | 5 | 4 | 1 |

This was the eighth try. The earlier ones showed mistakes, most of them of the script. It also was improved while this game ran, and the better version took over between two levels; the game ran on all the time.

Spike died a lot: up to 249 times in this run (the script looks at his health now and then, so one death can be counted twice). It refills lives, so the game was never over.

## What the help was for

The script is not a person, and the original land asks for more than running and jumping. Where it does not get any further by itself, it puts Spike beside the monkey or in front of the way out, and counts that as "help". He still has to catch the monkey and walk through the door himself.

* **The mix does not close any way.** For every room the heights, solid pieces, starts, doors and mechanisms of the mixed disc were compared with those of the original: they are the same. Where the script needs help to a door, it would need the same help on the original.
* Most of the help was for places one reaches only with something the script cannot do: swinging on moving things, long flights with several landings, rowing boats, and ramps that ask for a run-up at the right moment.
* Fast monkeys in open rooms, which it chases badly.

What the script does that a player cannot: it tops up health and lives all the time, and it puts gadgets onto the buttons by itself instead of through the Select menu (only gadgets the game has handed out by then). So this shows that everything works and can be finished, **not how hard it is**.

## Every monkey

`catch_mix.py`: Spike is put beside one monkey after the other and has to catch it himself within 40 seconds. All 202 monkeys in the 72 rooms that have any:

| | |
|---|---|
| caught at the first go | 168 |
| caught in a second go, or in a level run | 16 |
| caught once Spike was held beside them for the third of a second a swing takes | 6: `0A` 1, `0D` 2, `1A` 1, `40` 0, `43` 0 and 2 |
| caught after what they sat on, or waited for, had been struck | 2: `17` 3 (the driver of the cannon), `0E` 2 |
| Jake, in the two races | 2, nobody can catch him |
| got away here, caught in another run | 3: `09` 2 after blows against the haunted tree it sits in, `1D` 2 with Spike put onto the mammoth that carries it, `4D` 3 with Spike put beside it |
| never caught by the script | 5: `05` 0, `0E` 1, `1B` 0, `3D` 0, `3E` 0 |

The last five sit in or on something, and each has its own trick: a triceratops, a golden coffin, a high trunk, and Specter's big robot twice. The robot in `3E` was beaten once with the club, but the monkey was not netted afterwards ([bosses.md](../re/bosses.md), "Monkeys that sit in something"). All five got away from the script on the **untouched original** as well. So this says nothing against the mix, but it does not show that they can be caught either.

## Mistakes this found

* **Monkeys that nobody could catch.** With alertness 0 a waiting monkey never woke up, and as long as it sleeps, net and club go through it. In this mix that hit three monkeys (`07` no. 1, `14` no. 1, `3F` no. 0). The credits could still be reached, but never all 204 monkeys, and **so the last arena could never open**. It concerns the temper part of the Randomizer and the alertness slider up to version 1.6. The lowest step now lets a monkey notice Spike when he is right next to it ([level-format.md §6.3](../re/level-format.md)). Proven in the game: all three were caught on the rebuilt disc. Codes stay the same; **build an old project again** and it is corrected.
* **A mistake of the original game that locks Spike for good.** Whoever catches the fifth monkey of Crumbling Castle in the room with the two gates (`2E`) can never move again. The same happens on the untouched original disc ([story-events.md](../re/story-events.md)). It hit the script twice in ordinary play. Random levels had it as well, because they keep the room's mechanisms. The build now corrects it whenever something in that level is changed. Tried in the game: after the fifth catch both gates open and Spike runs on, on the mixed disc and in a random level; whoever comes in with five caught already finds them open, with four they are shut.
* **Holes that were filled in.** A new look for the ground cleared the marks for holes in four drawn cells of `0B` in Dark Ruins.
* Mistakes of the test player itself, the worst ones: it threw Spike into the same abyss again and again until the game ended the level, and it took that for a finished level.

## After the credits

**In the playthrough itself** the way back ended in the second level. Fossil Field was completed; in Molten Lava the triceratops' monkey stayed behind, and the script could not leave the level by the pause menu (its key presses were too long; corrected since).

**Second visits, tried by themselves.** All 18 levels were set as cleared in memory and entered through the Time Station with all gadgets, to catch every monkey there is. Like this:

| | |
|---|---|
| completed with every monkey | 10 levels: Fossil Field, Primordial Ooze, Cryptic Relics, Crabby Beach, Coral Cave, Wabi Sabi Wall, TV Tower, Crumbling Castle, Hot Springs, Frosty Retreat |
| one monkey left | 7 levels: Molten Lava, Thick Jungle, Dark Ruins, Dexter's Island, Snowy Mammoth, Sushi Temple, City Park |
| three left | Specter's Factory |

170 of 180 monkeys, with 272 helps. Of the ten left behind, five are those the script never caught anywhere, and the other five (`09` 2, `1D` 2, `26` 3, `36` 0, `38` 1) were netted in other runs.

**The last arena** was tried by itself: all monkeys but those of Fossil Field and Primordial Ooze were set as caught in memory, the script caught the ten that were left without help, the arena opened, Specter was beaten and the ending ran.

## What was not shown

* **A mixed game with all 204 monkeys in one go.** The script never caught five of them (above), so the last arena stayed shut in its playthrough.
* **How hard a mixed game is**, and whether it is fun. No person has played one from start to end yet.
* Other codes. One mix was played to the credits; of others only the rooms were loaded and looked at ([overview](README.md)).
* A race won in a mixed game. The script came in second in both.
* Sound by ear; the test runs are silent.

