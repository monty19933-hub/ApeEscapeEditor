# The training rooms, and what each one asks for

Confidence as in [level-titles.md](level-titles.md). Everything here was read from the running game and then done in it
with `research/train.py`, 2026-12-27 (G; Cc where a program address is given). The rooms have their original layouts; a
random game gives them new colours and a few plants, which are never solid. All seven were played through again with them.

## When a training is over

By **walking out of its last door**. If a level choice sent Spike there (state `0x11` of the main program), the door leads
to state `0x16` (`0x8005C68C`): `0x80097820` sets the room's bit in `0x800DFDCC` and hands the gadget out for good, then
`0x800978FC` sends him on to the level he had chosen (Cc, G). On a practice visit from the Time Station the same door leads
to room `5A` and nothing is ticked off (G).

| room | gadget | bit | comes before | what has to be done |
|---|---|---|---|---|
| `62` | Water Net | 0 | `02` | climb out of a pool; dive (L3) through a tunnel; net a monkey under water (R3); its gate opens |
| `5C` | Monkey Radar (2) | 1 | `06` | six boxes, three hold a monkey, others each time; a switch in front of each opens it; three monkeys open the way out |
| `5D` | Slingback Shooter (3) | 2 | `0F` | three holograms; a switch high above a door; four holograms, two of them flying |
| `5E` | Super Hoop (4) | 3 | `14` | four holograms; then twice a switch whose gate only stays open for as long as a dash takes |
| `60` | Sky Flyer (6) | 4 | `1E` | two steps too high to jump, two gaps too wide |
| `61` | RC Car (7) | 5 | `35` | five holograms run over; the car holds down a switch while Spike goes through; through a hole in a fence onto another |
| `5F` | Magic Punch (5) | 6 | the first level chosen after Specter's Land has opened, see below | two striped walls; a switch on either side of a ledge, hit in the air; a bridge; eight holograms; a wall |

`5F` is asked for by `0x800976B8`: when an ordinary level (not one of group 3) is chosen, bit 6 is not set, and the state of
stage `0x18` (`0x800DFC70 + stage`; 2 = done) is above 0. So it comes when somebody goes back to an earlier level after
Specter's Land has opened (Cc, G).

In another order of the levels the editor changes which training comes when: [level-order.md](level-order.md).

## Where things are

* **Holograms** are objects like enemies: 16 slots of `0xE4` bytes at `0x800E6960`, hits left at +0x81.
* **Gates, switches, boxes and walls** are the loose pieces of the level (56 bytes each). Open = its height has changed, or
  bit `0x8000` of the word at +0x18 is set (boxes, smashed walls).
* **Mechanisms**: `*(0x800F4350 + 0x220)`, 24 bytes each. In `5C` the records 15–20 say whether a box holds a monkey (+8) and
  which box (+12, minus 3); in `5F` the word at +2 of records 2 and 3 is 1 once that switch has been hit.
* **The monkey of `62`** is no monkey of the level's list. Its program starts at `0x8013D8F8`; position (3 × i32) at
  `0x8013DD04`; it stays where it is and floats up and down by 256. Caught when bits 28–31 of `0x8013DD30` are 8.
* **RC car**: position 3 × i32 at `0x800F5A44`. **Camera**: eye `0x800F45A8`, the point it looks at `0x800F45B0`.
* Game modes 3, 4 and 5 are all "playing"; 4 and 5 mean that the room behind the next door is being fetched.

## How the gadgets behave (G, in passes of the main loop, 30 a second)

* Sky Flyer: up to 1,077 units in about 44 passes, then it sinks 20 a pass and flies about 24 a pass.
* Water: letting go for up to 40 passes brings Spike to the surface; R1 there jumps out; L3 held dives by about 17 a pass.
* Slingback: with L2 held the left stick turns the view, about 2.7° a pass; pull the right stick back for 11 passes, let go.

The bosses: [bosses.md](bosses.md). Story events: [story-events.md](story-events.md).
