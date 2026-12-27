# Names of levels on the game's own screens

Confidence: **C** = proven in the running game, **Cc** = read in the program code, **H** = hypothesis.

The names ("Fossil Field" …) are not in the game's executable but in four programs that are loaded to
`0x80136000` when a screen needs them (C: names changed there appear on the screens).

| member | screen | instructions that name the list (file offsets) | place of a new list |
|---|---|---|---|
| `0x186` | Time Station: choosing a level | `0x3104` | `0xF600` |
| `0x188` | loading a level | `0x0994` | `0x5E00` |
| `0x189` | pause and status | `0x0D6C`, `0x1464` | `0x3E00` |
| `0x1AD` | after a level | `0x1518`, `0x18FC` | `0x3600` |

* The list is 22 texts one after another, each ended by a 0 byte, in the game's own letters (Cc, C).
* The instructions are `addiu a0, a0, imm` after `lui a0, 0x8014` (Cc). To make room, the editor writes a new list
  into 0x200 bytes at the end of the program that hold nothing but zeros, and lets the instructions point to it.
* Number in the list: levels `0x01`–`0x11` → 0–16, `0x14` → 17, `0x15` → 18, `0x16` → 19, `0x18`–`0x1D` → 20
  ("Monkey Madness", one name for all of Specter's land), `0x1E` → 21 ("Peak Point Matrix") (Cc).
* The longest original name has 17 letters; longer ones are shortened by leaving words out (`titleText`).

Code: `packages/core/src/game/levelTitles.ts`. Test: `build.test.ts`, "names of levels on the game's screens".
Proof: pictures of the choice, loading and pause screens with new names (see [proofs/random-levels.md](../proofs/random-levels.md)).
