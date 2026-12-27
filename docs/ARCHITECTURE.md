# Architecture

## Principles
* **Immutable source.** The original BIN/CUE is opened read-only, identified by SHA-1 (Redump), and referenced by path+hash from projects. Builds copy it (APFS copy-on-write clone) and patch the copy.
* **Real data only.** Every edit compiles to native game data: archive members (KKIIDDZZ) and executable patches. No feature counts as done until Edit → Save → Build → Reopen → Emulator verifies it.
* **Evidence first.** Formats are documented in `docs/re/` with confidence marks (Confirmed / Hypothesis / External).

## Layers
1. **Disc** (`packages/core/src/disc`): raw 2352-byte sectors; Mode 2 Form 1/2; EDC + ECC regeneration (verified to reproduce original sectors byte-for-byte); ISO9660 reader.
2. **Game containers** (`src/game`): KKIIDDZZ HED/DAT/BNS (`archive.ts`), PS-X EXE (`exe.ts`), area load table (`areas.ts`), fingerprints.
3. **Formats** (`src/formats`): level data (`level.ts`, `levelMesh.ts`, `collision.ts`, `terrain.ts`), texture packs. Sound banks are not decoded.
4. **Project** (`src/project`): `levelEdits.ts` turns the list of edits into level data; `randomize.ts` writes a mix as ordinary edits marked with its code (`mixCode.ts`), every part with dice of its own, and leaves out what would not fit; `src/land` makes whole new rooms ([re/land.md](re/land.md)): one `land` edit is turned into a complete room first, and all other edits are applied to that room; `game/footing.ts` says from the collision data where Spike can walk; `*.aeproj/` directory — `project.json` (source fingerprint), compiled member overrides, EXE patches, rotating backups, atomic writes.
5. **Build** (`src/build`): staging dir → CoW clone → write overrides (in place if they fit, otherwise appended after the last disc sector with HED redirected — the game reads members by raw LBA from HED, so ISO records don't change) → verify (re-parse ISO/HED, compare member bytes, overlap check, EDC check) → atomically promote to `build/latest`, keeping `build/previous`.
6. **Editor app** (`apps/editor`): Electron main process owns all disc/project I/O via `@aee/core`; renderer (React, @react-three/fiber) talks through a typed preload bridge (`src/shared/api.ts`). Undo/redo via a command stack in the zustand store.
7. **Emulator verification** (`research/emu.py`): DuckStation + GDB stub for memory read/write, level warp, screenshots.

## Capacity / expansion notes
* Level data loads at `0x80154000`; the RAM available above it is the real limit, not the disc. Member size on disc can grow freely via the append strategy (≤ 4095 sectors per member).
* Limit per room: 332 KB (0x53000, docs/re/memory-budget.md). The build refuses anything larger, so results stay within what the original game itself uses.
