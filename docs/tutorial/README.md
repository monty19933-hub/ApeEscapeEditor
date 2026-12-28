# Make your own level: Monkey Mesa

This guide builds a small, complete level from nothing: stone steps up to a rock, palm trees, three monkeys, a trail of Energy Chips, and hint robots that say your own words. You can watch it being built and played in the film `monkey-mesa.mp4` on the [release page](https://github.com/monty19933-hub/ApeEscapeEditor/releases/tag/v1.2).

![The finished level in the game](images/game-start.jpg)

**Good to know first**

- Your original game is never changed. Everything goes into a project, and **Build** makes a separate, playable copy.
- ⌘Z undoes any step (on Windows: Ctrl+Z, and Ctrl wherever this guide says ⌘). The project saves itself.
- **Everything can be dragged with the mouse.** Drag a card from the library into the level and drop it where you want it. To move something, drag it in the level; hold **Shift** while dragging to raise or lower it. Scenery, boxes and exits have to be selected with a click first, so that you do not move them by accident. **Esc** puts back what you are dragging. The exact numbers on the right are there if you want them, but you never need them.
- A level takes the place of a room of the game. Monkey Mesa replaces **Fossil Field**, the first level, so you reach it quickly. The level keeps its old name in the game's menus.

## 1. Open a room

Open your game (**File → Open Game Image…**), then click **Fossil Field** in the list on the left. Look around: drag to turn, right-drag to move sideways, scroll to zoom, W A S D to fly.

![Fossil Field as it is in the original](images/01-open-level.jpg)

**Spike** in a green ring shows where the level begins; the arrow is the direction he looks. A faint Spike shows a place where he comes in from another room or comes back to. A **blue box** with a door sign is an exit, as large as it is in the game. Click it to see where it leads.

## 2. Clear it

Click **Create fresh level…** on the right and confirm. The room is now a flat meadow with the original sky, the player start and one monkey.

![The empty meadow](images/02-fresh-level.jpg)

## 3. Build steps

1. Choose **Grid 1024** at the top, so that pieces line up.
2. Open **Platforms & Scenery** below. Pieces under **Solid** can be stood on; pieces under **Scenery** are for looks until you make them solid.
3. Drag the stone block (**Piece 40**) into the level. Dropped on a block, the next one stands on top of it. To place several, click the card instead, then click in the level with **Shift** held.
4. Make three stacks in a row: one, two and three blocks high. Start with the farthest, so that nothing is in your way.

A normal jump (R1) is enough for each step, the last one up to the rock included.

![Three stacks of blocks](images/03-steps.jpg)

## 4. Add a rock

Turn the view so that you see the spot beside the highest step. Drop **Piece 37** next to it, press **Rotate** (or R) three times until its open corner fits around the step, and drag it into place.

![The rock behind the steps](images/04-rock.jpg)

## 5. Make it firm

The rock is only scenery so far: Spike would walk through it. There are two ways to change that.

- **Quick:** tick **Solid (Spike can stand on it)**. The piece gets one box around it. This is right for plain shapes, such as the palm trunks and the cliff below.
- **Exact:** for a shape with a corner cut out, like this rock, open **Boxes & Bars**. Choose **Grid 256**, drop a **Solid box** beside the rock, pull the yellow handles on its sides and top until it is as large as one arm of the rock, and push it in. Boxes keep their height while you drag them, so they go into things instead of climbing on top. Do the same for the other arm.

Boxes are orange in the editor and invisible in the game.

![Two solid boxes in the rock](images/05-boxes.jpg)

## 6. Close the edges

Look at the meadow from above and choose **Grid 1024**: large things are easier with large steps. Drop a **Solid box** at the back edge and pull it as long as the meadow and higher than Spike can jump. Then **Duplicate** it and drag the copy to the front. For the sides, duplicate once more and press **Rotate**. These are the numbers, if you prefer to type them:

| Side | X | Z | Width | Tall | Depth |
|---|---|---|---|---|---|
| back | 0 | 4608 | 9216 | 2048 | 512 |
| front | 0 | −4608 | 9216 | 2048 | 512 |
| right | 4608 | 0 | 512 | 2048 | 9216 |
| left | −4608 | 0 | 512 | 2048 | 9216 |

If the boxes get in your way, hide them with **View → Added collision boxes**.

![Walls on all four sides](images/06-walls.jpg)

## 7. Make it pretty

A palm tree has two parts: the trunk (**Piece 13**, ticked as solid) and the leaves (**Piece 48**). Back on **Grid 256**, drop the leaves next to the trunk, lift them with **Shift** to the height of its top, and drag them over it. Add a few plants (**Piece 24**): click the card, then click in the level with **Shift** held, as often as you like. A landmark, here the cliff **Piece 6**, helps to find one's way.

![The first palm tree](images/07-tree.jpg)

## 8. Add monkeys

Open **Monkeys & Pickups** and drag a **Monkey** into the level. A monkey starts at the nearest point of the room's monkey paths. Give it a name and a line about it, and choose its clothes and weapons: face and temper go with the clothes. Three sliders change the temper: how fast it runs, how often it attacks and how quickly it notices Spike. The game's own monkeys can be renamed, dressed, armed and tempered in the same way; **Restore** brings the original back. In the game, the monkey radar shows the name and the line. **Monkeys to catch** sets how many are needed to clear the level: here all 3.

![Mossy, a new monkey](images/08-monkey.jpg)

## 9. Let a robot talk

1. Drag **Hint** to a place near the player start.
2. Turn the robot with **Direction**: 180° looks towards the start. The arrow shows where it looks.
3. Write what it says. The picture above the text shows the page exactly as the game will.
4. **+ Page** adds a page. **Natalie** or **The Professor** can speak, and **Picture…** puts a button such as R1 into the text.

![A hint robot with two pages](images/09-hint-robot.jpg)

![The same page in the game](images/game-hint.jpg)

## 10. A secret tip and a cookie robot

A **Secret tip** robot talks only when Spike touches or hits it, which suits the top of the rock. A **Cookie** robot throws out cookies when it is hit. A room can have four robots in all.

![The secret tip on the rock](images/10-secret-tip.jpg)

## 11. Show the way with pickups

Place **Energy Chips** from the start to the steps and one on each step, and an **Extra Life** on top as a reward.

![A trail of chips](images/11-pickups.jpg)

## 12. Add enemies

**Objects** lists what the room can use, first its own things, then those from **other levels**. Two **Orange walkers** are enough here. That is the whole level:

![The finished level in the editor](images/12-finished.jpg)

## 13. Use things from other levels

A cleared room does not have to look like the level it was. This one was put together with the mouse alone, from six other levels:

![A level made of things from six other levels, in the editor](images/13-other-levels.jpg)

1. **Sky & Ground:** choose a level under **From**, then click its sky and one of its grounds.
2. **Platforms & Scenery:** choose a level under **From** and drag its pieces in. Pieces under **Solid** bring their collision along.
3. **Objects:** enemies under **Other levels** can live in this room.

![The same level in the game](images/game-other-levels.jpg)

What to know:

- **Not every enemy can move everywhere.** Many need a program that the game only loads in their own levels. The list only offers those that work in the room you are in.
- **There is a limit.** The panel on the right shows how much space the level and its textures use. If something does not fit, the editor says so before building.
- Water and lava go on flowing on a piece from another level. Only in a room that is nearly full they may stand still.
- Original rooms that are nearly full take less than others: from a few pieces up. Cleared rooms have plenty of space.

## 14. Or roll the dice

**🎲 Randomizer** at the top mixes levels for you: where monkeys start, their colours, names, weapons and temper, pickups, enemies, skies and grounds, and which level each gate leads to.

![The randomizer](images/14-randomizer.jpg)

1. Tick what should be mixed, and choose the whole game, this level or this room.
2. Press **Mix!**, then **Build & Play**.
3. The eight letters and digits are the **code** of the mix. Give them to a friend: the same code, typed in, always makes the same mix.

Spike gets a moment to look around when he arrives in a room: near its starts there are no monkeys with guns or missiles, and those that are there attack little.

What to know:

- Rooms you have changed by hand stay as they are. After mixing, everything can still be changed by hand.
- A monkey only moves to places that Spike can walk to from its old place. Monkeys on trees, lifts or animals keep their place, and no monkey moves from land into water.
- No pickup is lost, and each Specter Coin stays in its room.
- Jake's races, the Time Station and the training rooms are not mixed; bosses and story scenes stay as they are.
- **Take the mix out** removes the mix and keeps your own changes. ⌘Z works too.

### The order of the levels

**🔀 Order** above the list of levels shows the order in which they are played. Drag a level to another place, or press **Shuffle**. In the Randomizer it is the part **Order of the levels**.

![The order of the levels](images/18-level-order.jpg)

- Fossil Field stays first, because a new game begins there. Jake's two races, Specter Land and the last fight keep their places too.
- Spike learns each gadget before the first level that needs it. Under a level you see which trainings come before it.
- In the game, islands, names and the album of monkeys follow the new order.
- **Start a new game** to play it. In a saved game the levels you have cleared stay cleared, so gates further on may be open already.

## 15. Or let whole levels grow

**🗺️ Random Levels** at the top makes completely new levels: new hills, rocks, water and ways, with trees, monkeys, enemies, pickups and moving platforms on them.

![A whole game of new levels](images/15-random-levels.jpg)

1. **This level** makes the open level anew, **The whole game** all levels you tick.
2. Choose the kind of level (valley, islands, canyon, mountain…), whose style it has, the size and the difficulty. Or leave everything at **Any**.
3. Press **Make it!** Each new room appears with a small map: yellow is where Spike starts, orange are monkeys, blue are the ways to other rooms, purple are platforms that move: a line for a ferry, an arrow for a lift.
4. Don't like one? **Another way** makes only that room again. **Show** opens it in the editor.

![The same new level in the editor and in the game](images/15-new-level.jpg)

Lifts and ferries in new levels, each in the style of its level:

![Twelve lifts and ferries in random levels, in the game](../proofs/phase11-random-platforms.jpg)

What to know:

- Everything on the land can be moved, changed, deleted and added to, as in any level. Hills, walls and water are drawn with the pencil (next chapter).
- The code brings back exactly the same levels, for you or for a friend. If you change a level by hand, share the project instead.
- Every monkey and every way out can be reached on foot, and the ways between rooms lead where they always did.
- Lifts and ferries are shortcuts: you can always walk instead. Only a rock with a big chip or a life on top now and then needs one. Click a platform to change where it goes, how fast it is, or to let it stand still (chapter 18).
- On islands over a pit monkeys attack less, because a shove costs a life there. You can change that with their temper sliders.
- Jake’s two races get new tracks, and most rooms of Specter’s last levels new land. Bosses, rides, training rooms and the Time Station keep their land, because what happens there is tied to it. They get new colours instead (chapter 17), and where there is room a new sky and a few plants. If you have placed something in such a room yourself, it only gets the colours.
- The game shows the new names of the levels on its own screens.
- Codes from an older version are refused with a message. Levels that are already in a project stay as they are.
- **Take it out** brings the original level back. ⌘Z works too.

## 16. Draw the land yourself

On a random level, press **Land** at the top (or **3**), or **✏️ Draw land** on the right. To begin with nothing at all, choose the kind **Empty land, to draw on** in chapter 15.

![Drawing hills and water](images/16-draw-land.jpg)

1. Pick a tool: **Raise**, **Lower**, **Level**, **Hill**, **Dip**, **Smooth**, **Slope**, **Bridge**, **Water**, **Pit**, **Rock** or **Path**.
2. Set the **Width**, and drag on the land.
3. **⌘Z** takes back a stroke.

What to know:

- Walls, shores and edges around your stroke are made for you. Monkeys, trees and pickups go up and down with the ground.
- One step is as high as Spike can jump. Two steps at once are a wall.
- An orange line shows a place that Spike could fall into and not get out of again. It is only a warning; a low bank, a slope or a step helps.
- A room can have water or pits, not both. Where Spike arrives and leaves, nothing can be drawn.
- On a race track the editor makes sure that Jake can still reach the finish.
- The land of the original rooms is made of finished pieces and cannot be drawn on.

## 17. New colours for any room

Under **Sky & Ground**, **Colours** gives the room you are in the colours of another style, without changing its land. This works for bosses, rides and the Time Station too.

![The Time Station, before and after](images/17-colours.jpg)

## 18. Let things move

![A ferry: the purple ball is where it goes, the see-through platform shows the movement](images/18-moving-path.jpg)

**Take one that moves already.** Under **Platforms & Scenery**, the pieces under **Moving** go on moving in your level exactly as they do in their own.

**Or let any piece move.** Click a piece you added, or a collision box, and choose under **Movement** on the right:

| Movement | What it does |
|---|---|
| **Moves along a path** | A lift or a ferry. Drag the purple ball to where it should go, and the green arrow above it for up and down. **Add a place** makes a longer way |
| **Moves in a circle** | Flat like a carousel, or standing like a wheel. Drag the white ball, the middle. **+1 +2 +3** puts copies on the same circle |
| **Falls** | Shakes when Spike steps on it, then falls. It can come back when he is far away |
| **Can be pushed** | Spike pushes it by walking against it. It stops at walls and falls over edges |

A see-through picture shows the movement, as fast as in the game. **Starts** decides what sets it going: by itself, when Spike steps on it, or when he comes near. **Speed** and **Waits** set the pace.

![A wheel of four platforms: one, and three copies](images/18-moving-wheel.jpg)

Built and played ([film](https://github.com/monty19933-hub/ApeEscapeEditor/releases/download/v1.4/moving-platforms.mp4), 40 seconds):

![Lift, ferry, falling platforms, wheel and a block to push, in the game](images/game-moving.jpg)

**Bars to hang from.** Under **Boxes & Bars** there are poles in steel, wood and bamboo, one with stripes, and one that only you see, to lay along a pipe or a branch. Drop one: it hangs at a height that Spike reaches with a jump. Pull its ends to make it longer, and press **Rotate** for the other directions, slanting ones too. Spike grabs it when he jumps past, climbs along with the stick, and jumps off with R1. A bar can move along a path or in a circle and takes him along.

![Bars in the editor and in the game](images/18-bars.jpg)

What to know:

- The panel on the right says whether one jump is enough for a bar, whether it takes a double jump, or whether it hangs too low or too high.
- Walls stop Spike on a bar, so keep its way clear.
- The platforms of the original levels can be changed the same way. **Original movement** brings the game's own back.
- **Falls** and **Can be pushed** are only offered for things that can do it: those whose collision is a single box.
- A lift can come down on Spike. Put it on level ground and use a flat piece (at most 128 thick): then he ends up on top. A thick one, or one that sinks into a slope, can crush him against a wall.
- A platform that starts when Spike steps on it finishes its round and waits at its start again once he is off.
- Spike cannot pull a block. Where it could end up in a corner, leave another way.
- Pieces of an original level that have no collision of their own cannot be set moving, but copies of them can.

## 19. Build and play

Click **Build & Play** to try the level in your emulator, or **Build** to only make the game file. If something cannot work, the editor tells you before building.

![Climbing the steps](images/game-steps.jpg)

---

**What was tested in the game:** the steps can be climbed with normal jumps, the rock holds, the four walls hold, all pickups on the way count, the robots say their texts, and after the third monkey the level is cleared and the game goes back to the Time Station.

**What was not tested:** leaving a room with new robots and coming back to it, and saving the game after clearing the level.

**How this recording was made:** `apps/editor/tools/record-tutorial.cjs` works the real editor with mouse and keyboard; repeated steps run faster in the film. `research/film.py` films the built level in the emulator, in two parts (`climb` and `catch`). It uses a test player: Spike is placed next to the monkeys and the cookie robot, while the walking, jumps, swings and catches are the game's own. The film of chapter 18 is its part `ride`. To record again, run `npm -w @aee/editor run build`, then `npm -w @aee/editor run record:tutorial`; that builds the level again as well. `apps/editor/tools/join-films.sh` puts the parts together. A project you have changed yourself is not overwritten.
