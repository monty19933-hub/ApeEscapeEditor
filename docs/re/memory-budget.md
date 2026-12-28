# Memory budget for level data (how far a level can grow)

Confidence: **C** = confirmed (code and/or observed in the emulator), **H** = hypothesis.

## RAM layout above the level data

| Address | What | Evidence |
|---|---|---|
| `0x80154000` | Level member load address (texture pack is staged here first, then overwritten) | C — area chains, `0x80031B60` |
| end of level member (sector-rounded) | **Base of the game's slot allocator** (64 slots × 2048 B, `malloc 0x8008C09C` / `free 0x8008C064`) | C — chain-advance `0x80011724` copies the loader's end pointer (loader struct `0x800E3890` +0x4C) to +0x54 (`0x800E38E4`) when the area chain ends; level init `0x80031C64` passes it to `0x8008C058`. Observed in area 2: `0x800E38E4 = 0x8018D000 = 0x80154000 + 233472`. Default base otherwise `0x80102800` (`0x8008C01C`) |
| `0x801A8000` | GPU packet buffer 0 (0x28000 bytes) | C — display init `0x8005CFEC` stores it per draw buffer; bytes change every frame in gameplay |
| `0x801D0000` | GPU packet buffer 1 (0x28000 bytes) | C — same |
| `0x801EFFF0` | a second stack top (`0x80011AE8`) | H |
| `0x80200000` | main stack top (crt0 `0x800A3684`) | C |

There is **no bounds check** in the allocator other than the 64-slot count: a large allocation with a high base simply runs into packet buffer 0.

## Allocator users (main EXE)

| Caller | Size | Notes |
|---|---|---|
| `0x80068F28`, `0x80068FD8` | w×h×2 of a texture (≤ 32 KB seen) | RLE texture decode while loading packs |
| `0x8005E844/50` | 2 × 0x1000 | H: unknown feature |
| `0x800608B4/C0` | 0xA000 + 0x88 | H: unknown feature |
| `0x80071850` | 0x800 | |
| `0x8007FB3C/48` | 2 × 0x9000 | full-screen capture effect; the same routine also uses `0x801A8000` directly as a 384×240 framebuffer copy, so it runs while normal drawing is suspended |

Stage code overlays (members `0x18C–0x1AA`) contain **no** calls to the allocator (scan of `jal 0x8008C09C`); only mode overlays (`0x180`, `0x186–0x18B`, `0x1AB`, `0x1AD`, `0x1AE`) do. So heap use during normal gameplay does not depend on the stage (C for "no direct calls"; H that this covers all heap use).

## Retail envelope

Level members on the retail disc range from 18 to **166 sectors** (largest: area `0x23`, member `0x0AC`, 339,968 bytes, ending at `0x801A7000` — only 0x1000 below packet buffer 0). Areas `0x21` and `0x30` end at `0x801A6000`.

## Editor limits

| Limit | Value | Status |
|---|---|---|
| Safe level member size ("Original Hardware Compatible") | **≤ 0x53000 bytes (166 sectors)** — never larger than a level the retail game already ships | enforced by the build (`LEVEL_MAX_BYTES`) |
| Absolute wall | 0x54000 bytes (168 sectors) — packet buffer 0 starts here | not allowed |
| Areas whose chain loads an extra member at `0x801A0800` (`0x63–0x67`, attract demos) | level must stay ≤ 0x4C800 or it overwrites that member | H — not enforced yet (these areas are not edited) |
| Texture pack | ≤ 0x45800 bytes, the largest on the disc | enforced (`PACK_MAX_BYTES`) |
| Models behind the library | within 0x3FFFC bytes of its start | enforced; where the end of the file is too far away, the build makes a gap behind the geometry (import.md §2) |

The models' reach and this size are separate limits: since the gap, most full rooms end at the size.

Beyond the wall would need relocating the packet buffers / stack (an "Emulator Expanded" change to the EXE) — not investigated yet.

## Sections can be relocated inside the level file

The ten top-level sections are located only through the offset/size tables at `0x4C4`/`0x504` (C for the item section, tested in-game: see docs/proofs). The editor appends a rebuilt section after the last one (4-byte aligned) and redirects the table entry; sector padding at the end of most members absorbs small growth without changing the member's sector count.
