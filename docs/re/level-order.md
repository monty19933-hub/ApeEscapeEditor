# The order of the levels

Which level each place of the level choice leads to, what else depends on that order, and how the editor changes it
(`packages/core/src/game/levelOrder.ts` for the rules, `orderPrograms.ts` for the game's programs). C = read in the code,
Cc = read in the code and compared with the data, G = seen in the running game. All programs lie at `0x80136000`.

## Pages and places

The choice (program `0x189`) has ten pages: 3, 3, 1, 3, 3, 1, 3, 3, 1, 1 levels. The single ones are the two races, Specter's
Land and the last fight. The other 18 places are `LEVEL_PLACES`. (Cc, G)

| Where | What |
|---|---|
| `0x80138A20 + page*348`, at +0x12C | 24 × s16: rooms of the page |
| `0x80139914 + page*9` | how many levels, then for each: index into the rooms, number of rooms. Only the first room is used |
| `0x80139978 + page*4` | number (0–21) of each level, for its island **and** its name; races are counted |
| `0x801399A8 + page*4` | stage that must be cleared before the place opens. The race has no cleared state of its own, so the place after it asks for the level before it. `0x8013834C`: the first place is always open |
| `0x801399E8` | names of the worlds, one after another; the page picks the one that is shown (`0x80137ED4`) |
| member `0x2B` | the islands: count (33), then 4 bytes each; those of the levels are entries 9–30 |

The number of a level is also used for where its island stands, so the editor leaves it alone and moves the entries of the
islands and the names instead. For the name of the world it adds a small routine at `0x80139840` (160 unused bytes) that looks
up the world of the level. (G: all 21 places of a shuffled game, names, worlds and islands right)

## Album and saved games

The album of monkeys (program `0x1AD`, main state `0x1C`) has a page for each level but the races: stages at `0x80139200`, worlds at
`0x801391EC`, and at `0x80139214 + page*3` the stage of each place, to open the album at the level chosen last. It pages up to the
**highest stage number** that is open (`0x801391BC`), compared in four places. (Cc) In another order it would show levels that nobody
has reached, so the editor sorts the pages by place and lets the program compare page numbers. (G: with five places open the album has
exactly those five pages, in play order, forwards and back)

A saved game is named after the highest stage number that is open, too (program `0x186`, `0x801399E4`). There the editor puts a loop
through the places, from the last to the first, into the same 22 words. (G: four files with 2, 5, 12 and 18 levels cleared show the
level of that place, with its picture)

The pause screen prints the number of the place ("1-2"), which stays right.

## Trainings

`0x800976B8(room, how)` decides what follows a choice: 0 = level with the introduction of its world, 1 = level, 2 = training
first, 3 = Time Attack. It asks `0x800977BC(room)`, which knows six rooms and the training of each
([trainings.md](trainings.md)). Program `0x18B` picks the training room by the chosen room, and after the training
`0x800978FC` goes on to a fixed room. (C)

In another order that would leave Spike without gadgets, so the editor puts one rule in place of the three lists: **a level
needs all trainings it had behind it in the original.** (G)

* `0x800977BC`: the stage of the room (area table) → trainings needed, one bit each (`0x800977F8`) → is one of them missing in
  `0x800DFDCC`? It also keeps the room (`0x800B38BC`) and `how` (`0x800B38BA`). Races never ask, as in the original.
* `0x18B`, `0x801362D8`: the first training that is missing. Magic Punch is the seventh and is asked for elsewhere, as before.
* `0x800A67D0`: after every training to `0x800979BC`, which goes to the kept room and asks again. So several can follow in a row.

## Story

The story stays with the place, not with the level. (G)

| After place | What follows | Where |
|---|---|---|
| 6, 12 | the races | program `0x187`, jump table `0x80139478` for stages 6–0x1D |
| 15 | the film in which the Professor and Natalie are caught; from then on both are missing in the Time Station | the same table; stage in `0x187` at `0x80138F88`, `0x80138FBC` and in `0x18A` at `0x80136CFC`, `0x80136D28` |
| Specter's Land | film 4 | the same table |

The table is too short for stages below 6, so the editor packs it: five targets, and a byte for each stage.

The film before Thick Jungle (program `0x188`, `0x801368BC`) leads straight into that level and stays with it. The introduction
of a world still comes with the world's own first level.

## Tried out

* A random game in an order made by hand and one in a shuffled order, each played in one go from a new game to the credits: all 18
  levels, both races, all trainings, Specter's Land. (Both were built before album and saved games were changed; those two were tried
  on their own afterwards.)
* A game with all nine parts of the Randomizer mixed (seed 1, 1,425 edits): every one of the first 20 places opens the level it
  names, and EXIT leads back to the choice.
* Dark Ruins on place 15, cleared by playing: the film comes (main state `0x1A`, film 1), then the Time Station.
* EXIT out of a training: back to the choice. The level asks for the training again the next time.

## What cannot move

Fossil Field (a new game starts in it), the races, Specter's Land and the last fight.

## Limits

* A saved game remembers levels that are cleared, not places. With a save from another order, places can be open before the ones
  in front of them. A new game is the clean start.
* Shuffled orders bring at most one training before a level. By hand up to six in a row are possible.
