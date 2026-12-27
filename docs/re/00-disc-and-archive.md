# Disc, filesystem and KKIIDDZZ archive

Confidence: **C** = confirmed from bytes/code in this disc, **H** = hypothesis, **X** = external source (cited).

## Disc identity (C)

| Field | Value |
|---|---|
| Title / region | Ape Escape (USA), NTSC-U, serial SCUS-94423 (only USA release, no revisions — X: ApeEscapeRecomp DISC.md) |
| Layout | Single track, MODE2/2352, 183,775 sectors; ISO9660 volume `PLAYSTATION` |
| .bin size | 432,238,800 bytes |
| CRC32 | `C6F455BC` |
| MD5 | `de4e7ab78c08bd03712e83c14d4cf642` |
| SHA-1 | `466cce4bcd6992f57227abd270323bcdad2fb7fc` (matches Redump) |
| SHA-256 | `1ae17e78ebb8c782c7c1785b0a0bd7b0ee28235b8a0c83c8df887129899a852a` |
| .cue SHA-1 | `580593c474ec29a0fa88ade27b407e049de12433` |

The source image lives at `Ape Escape (USA)/Ape Escape (USA)/` and has been made read-only (`chmod a-w`). Tools only ever open it for reading.

## Boot (C)

`SYSTEM.CNF`: `BOOT=cdrom:\SCUS_944.23;1`, `TCB=20`, `EVENT=20`, `STACK=801FFFF0`.

`SCUS_944.23`: PS-X EXE, 677,888 bytes, SHA-1 `3c9ea80a785e68660b241468ee97b753650618c0`.
Header: pc0 `0x800A3660`, gp0 `0x800BCC60`, t_addr `0x80010000`, t_size `0xA5000`; stack from SYSTEM.CNF.
File offset of address A = `A - 0x80010000 + 0x800`.

## ISO9660 files (C)

Sector = LBA. XA attr `0x0911` = Form1 data, `0x3911`/`0x3d55`/`0x3955` = interleaved/Form2 (STR video/XA audio).
Raw-sector-preserving rebuild is mandatory: STR files contain Mode-2 Form-2 sectors that a 2048-byte ISO loses.

| Path | LBA | Size (bytes) | XA attr |
|---|---|---|---|
| `/SYSTEM.CNF;1` | 23 | 57 | 0x911 |
| `/SCUS_944.23;1` | 24 | 677888 | 0x911 |
| `/KKIIDDZZ.HED;1` | 355 | 2048 | 0x911 |
| `/KKIIDDZZ.DAT;1` | 356 | 58720256 | 0x911 |
| `/KKIIDDZZ.BNS;1` | 29028 | 884736 | 0x911 |
| `/MINIGAME/MINI1/CRS1.BIN;1` | 29462 | 185518 | 0x911 |
| `/MINIGAME/MINI1/CRS1.GRD;1` | 29553 | 32052 | 0x911 |
| `/MINIGAME/MINI1/CRS1V.BIN;1` | 29569 | 138538 | 0x911 |
| `/MINIGAME/MINI1/CRS2.BIN;1` | 29637 | 187943 | 0x911 |
| `/MINIGAME/MINI1/CRS2.GRD;1` | 29729 | 27156 | 0x911 |
| `/MINIGAME/MINI1/CRS2V.BIN;1` | 29743 | 143707 | 0x911 |
| `/MINIGAME/MINI1/CRS3.BIN;1` | 29814 | 254264 | 0x911 |
| `/MINIGAME/MINI1/CRS3.GRD;1` | 29939 | 54256 | 0x911 |
| `/MINIGAME/MINI1/CRS3V.BIN;1` | 29966 | 160804 | 0x911 |
| `/MINIGAME/MINI1/MINI1.EXE;1` | 30045 | 266240 | 0x911 |
| `/MINIGAME/MINI1/SKFIX.BIN;1` | 30175 | 68425 | 0x911 |
| `/MINIGAME/MINI1/SKLOAD.BIN;1` | 30209 | 73668 | 0x911 |
| `/MINIGAME/MINI1/SKREF.BIN;1` | 30245 | 144939 | 0x911 |
| `/MINIGAME/MINI1/SKSND.BIN;1` | 30316 | 243740 | 0x911 |
| `/MINIGAME/MINI1/SKTIM.BIN;1` | 30436 | 219563 | 0x911 |
| `/MINIGAME/MINI2/BXFIX.BIN;1` | 30545 | 286820 | 0x911 |
| `/MINIGAME/MINI2/BXHEAD.BIN;1` | 30686 | 74476 | 0x911 |
| `/MINIGAME/MINI2/BXLOAD.BIN;1` | 30723 | 155064 | 0x911 |
| `/MINIGAME/MINI2/BXSARU.BIN;1` | 30799 | 1198380 | 0x911 |
| `/MINIGAME/MINI2/BXSND.BIN;1` | 31385 | 189388 | 0x911 |
| `/MINIGAME/MINI2/BXSNDF.BIN;1` | 31478 | 106166 | 0x911 |
| `/MINIGAME/MINI2/BXTIM.BIN;1` | 31530 | 400096 | 0x911 |
| `/MINIGAME/MINI2/MINI2.EXE;1` | 31726 | 223232 | 0x911 |
| `/MINIGAME/MINI3/BANANA.DAT;1` | 31836 | 27820 | 0x911 |
| `/MINIGAME/MINI3/BANANA.TMS;1` | 31850 | 139984 | 0x911 |
| `/STR/END_TEST.ALL;1` | 31920 | 283336 | 0x911 |
| `/STR/LAB.STR;1` | 32059 | 2031616 | 0x3911 |
| `/STR/WEPGET.STR;1` | 33051 | 11108352 | 0x3911 |
| `/STR/GOV1.STR;1` | 38475 | 3506176 | 0x3911 |
| `/STR/GOV2.STR;1` | 40187 | 3506176 | 0x3911 |
| `/STR/STEXP.STR;1` | 41899 | 18808832 | 0x3911 |
| `/STR/TALK.STR;1` | 51083 | 2064384 | 0x3911 |
| `/STR/END_TEST.STR;1` | 52091 | 419840 | 0x3911 |
| `/DEMO/OP.ALL;1` | 52297 | 372860 | 0x955 |
| `/DEMO/INTER.ALL;1` | 52480 | 474608 | 0x911 |
| `/DEMO/TITLE.ALL;1` | 52712 | 428536 | 0x911 |
| `/DEMO/END1.ALL;1` | 52922 | 307036 | 0x911 |
| `/DEMO/END2.ALL;1` | 53072 | 261784 | 0xd55 |
| `/DEMO/END3.ALL;1` | 53200 | 260168 | 0xd55 |
| `/DEMO/SFIN_D2.ALL;1` | 53328 | 318876 | 0xd55 |
| `/DEMO/TAKEOFF.ALL;1` | 53484 | 497208 | 0x911 |
| `/DEMO/JUNGLE.ALL;1` | 53727 | 235128 | 0xd55 |
| `/DEMO/OP.STR;1` | 53842 | 17854464 | 0x3955 |
| `/DEMO/INTER.STR;1` | 62560 | 16093184 | 0x3911 |
| `/DEMO/TITLE.STR;1` | 70418 | 8794112 | 0x3911 |
| `/DEMO/TAKEOFF.STR;1` | 74712 | 8024064 | 0x3911 |
| `/DEMO/END1.STR;1` | 78630 | 11112448 | 0x3911 |
| `/DEMO/END2.STR;1` | 84056 | 7155712 | 0x3d55 |
| `/DEMO/END3.STR;1` | 87550 | 24995840 | 0x3911 |
| `/DEMO/SFIN_D1.STR;1` | 99755 | 21286912 | 0x3d55 |
| `/DEMO/SFIN_D3.STR;1` | 110149 | 7204864 | 0x3d55 |
| `/DEMO/SFIN_D2.STR;1` | 113667 | 5959680 | 0x3d55 |
| `/DEMO/BUILDD1.STR;1` | 116577 | 9867264 | 0x3911 |
| `/DEMO/BUILDD2.STR;1` | 121395 | 5722112 | 0x3911 |
| `/DEMO/A_HA_D1.STR;1` | 124189 | 5828608 | 0x3d55 |
| `/DEMO/A_HA_D2.STR;1` | 127035 | 9670656 | 0x3d55 |
| `/DEMO/A_NA_D1.STR;1` | 131757 | 5869568 | 0x3d55 |
| `/DEMO/A_NA_D2.STR;1` | 134623 | 8785920 | 0x3d55 |
| `/DEMO/A_RAI_D1.STR;1` | 138913 | 4493312 | 0x3d55 |
| `/DEMO/A_RAI_D2.STR;1` | 141107 | 25530368 | 0x3d55 |
| `/DEMO/A_SPE_D1.STR;1` | 153573 | 4812800 | 0x3d55 |
| `/DEMO/CASTLE.STR;1` | 155923 | 9949184 | 0x3911 |
| `/DEMO/FINAL_D1.STR;1` | 160781 | 19238912 | 0x3d55 |
| `/DEMO/JUNGLE.STR;1` | 170175 | 27545600 | 0x3911 |
## KKIIDDZZ archive (C, corroborated by X: francesco.cc, ApeEscapeRecomp docs/AOT_OVERLAYS.md)

* `KKIIDDZZ.HED` (LBA 355, 2048 bytes) = 512 little-endian u32 descriptors.
  * bits 0–19: sector offset; bits 20–31: sector count (2048-byte sectors).
  * indices `0x000–0x14A` (331 entries) tile `KKIIDDZZ.DAT` exactly (last ends at sector 28672 = DAT length).
  * indices `0x180–0x1B0` (49 entries) tile `KKIIDDZZ.BNS` exactly; their offsets continue the DAT numbering (BNS is at LBA 29028 = 356 + 28672, physically adjacent). So DAT+BNS is one logical payload starting at LBA 356.
  * indices `0x1C0–0x1D3` hold **absolute** LBAs of STR movies (e.g. 0x1C0 → LBA 32059 `/STR/LAB.STR`). HED init (0x80011CF8) adds `HED_LBA+1` only to entries below 0x1C0 (loop bound `slti 0x1C0`).
  * all other indices are zero.
* Resolver `0x80012C0C`; loader `0x800112E4(member, dest)` submits a raw sector read; members are loaded **verbatim** (no compression at load time).
* Member length on disc is always whole sectors; actual payload length is format-specific.

### Rebuild implications
* A member can be replaced in place if its new size fits its sector count.
* The only filename the main EXE looks up is `\KKIIDDZZ.HED;1` (string at `0x800A40D0`); a scan of the EXE for immediates/words equal to any ISO file LBA found none (**C**). All archive data is located through HED.
* Growing a member: the editor appends it after the last disc sector and redirects its HED descriptor (20-bit offset reaches ~1M sectors; 12-bit count ⇒ max 4095 sectors ≈ 8 MB per member). No ISO records move. (**C** for the build mechanics; in-game verification pending the emulator harness.)
* Not yet checked: overlays/minigame EXEs that might open `.ALL`/minigame files by name (they don't move under the append strategy anyway).

## Area (room) load table in SCUS_944.23 (C)

Pointer table at `0x800A81B0`: 8-byte entries `{u32 recordChain, u32 info}`, indexed by **area id** (0x00–0x67). `info` low 16 bits / high 16 bits group areas into stages (H: low = stage number, high = world/era; e.g. `0x10003` for areas 3–5).

Record chain entries (`0x800A71E0..0x800A8190`): `{u16 member, i16 postprocess, u32 dest}`, terminated by `postprocess == -1`. Loader `0x80011104`, advance `0x800116C0`, postprocess dispatch `0x80011970`:

| postprocess | action |
|---|---|
| 0 | none (raw load) |
| 1 | `0x80068D10(dest)` — TIM-list upload to VRAM (texture pack), then `0x800286CC(0)` |
| 2/3/4 | `0x80086CAC(mode)` — sound bank (member starts with `SShd`) to SPU |

Typical area (e.g. area 3):
`5f/2 → 0x80146000` (sound bank, shared per stage) · `60/1 → 0x80154000` (texture pack, per area) · `18d/0 → 0x8013D000` (code overlay, per stage) · `61/0 → 0x80154000` (**level data**, per area; loaded after textures were uploaded so it reuses the buffer).

Areas `0x63–0x67` (info `0xE0021`) load an extra member to `0x801A0800` before the level data; the emulator survey identifies them as attract-demo areas (see emulator-testing.md). Areas `0x5C–0x62` have info `0xF0020`.

### Level data base
Level data is loaded at **`0x80154000`**. Parsed by `0x80031B60(areaId, ...)`. Header table at file offset `0x4C4` (`0x801544C4`) holds section offsets relative to `0x80154000`; size/count table at `0x504`. See `level-format.md`.

## Memory map (partial, C unless marked)
| Range | Use |
|---|---|
| `0x80010000–0x800B5000` | main EXE (text+data) |
| `0x800EC350`, `+0x8000` | large global game-state struct (H) |
| `0x80136000` | mode overlays (title, etc.) |
| `0x8013D000` | per-stage code overlay |
| `0x80146000` | sound bank staging |
| `0x80154000` | texture pack staging, then level data |
| `0x801A0800` | extra member in some areas |
| `0x801FFFF0` | stack top |
