"""Ape Escape (USA) per-area level data parser.

The level member of an area (loaded verbatim at RAM 0x80154000) is parsed by
the EXE function 0x80031B60. Layout and confidence per field are documented in
docs/re/level-format.md. This module never writes to the disc image.

CLI:
    python level.py AREA_ID [--out DIR] [--png]       (area id in hex, e.g. 03)
writes DIR/areaXX.obj, .mtl, .json (and .png renders with --png).
"""
import json
import math
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aelib  # noqa: E402

BASE = 0x80154000
SECTION_NAMES = [
    "sound_seq",      # 0  'SSsq' sequence data, copied to buffer at G+0x230
    "unused1",        # 1
    "stage_info",     # 2  -> G+0x18C (consumer 0x80096838)
    "geometry",       # 3  -> G+0x194 ('s4' block: models, instances, collision)
    "gimmicks",       # 4  -> G+0x21C/0x220/0x288 (consumer 0x8005B538)
    "cameras",        # 5  'CAM.' -> G+0x250 (consumer 0x80047754)
    "items",          # 6  '.ITM' -> G+0x248 (consumer 0x80083470)
    "objects",        # 7  '.ZED' -> G+0x244 (consumer 0x800505C8)
    "monkeys",        # 8  magic 0x11 -> G+0x240 (consumer 0x8003958C)
    "effects",        # 9  '.EFF' -> G+0x24C
]
POLY_CODES = {0x20: "F3", 0x24: "FT3", 0x28: "F4", 0x2C: "FT4",
              0x30: "G3", 0x34: "GT3", 0x38: "G4", 0x3C: "GT4"}
# order in which the draw dispatcher 0x800180B8 consumes primitive groups
POLY_ORDER = [0x24, 0x2C, 0x34, 0x3C, 0x20, 0x28, 0x30, 0x38]


def _u16(b, o): return struct.unpack_from("<H", b, o)[0]
def _s16(b, o): return struct.unpack_from("<h", b, o)[0]
def _u32(b, o): return struct.unpack_from("<I", b, o)[0]
def _s32(b, o): return struct.unpack_from("<i", b, o)[0]


# ---------------------------------------------------------------- area table
def area_chain(area):
    """[(member, postprocess, dest)] for an area id, from the table at 0x800A81B0."""
    p = aelib.u32(0x800A81B0 + area * 8)
    out = []
    if not p:
        return out
    while True:
        m, pp, d = struct.unpack_from("<HhI", aelib.exe(), aelib.a2o(p))
        if pp == -1:
            return out
        out.append((m, pp, d))
        p += 8


def area_info(area):
    return aelib.u32(0x800A81B0 + area * 8 + 4)


def level_member(area):
    lv = [m for m, pp, d in area_chain(area) if d == BASE and pp == 0]
    return lv[-1] if lv else None


# ---------------------------------------------------------------- models
def parse_model(b, mo):
    """Decode one model at file offset mo (header layout from 0x80015C34)."""
    flags = _u32(b, mo)
    h = {
        "offset": mo,
        "flags": flags,
        "render_type": flags & 0xFF,          # dispatch table 0x800A4550
        "radius": (flags >> 28) << 9,         # cull radius (0x800171F0)
        "color_frames": _u16(b, mo + 4),      # used when flags & 0x100000
        "vertex_frames": _u16(b, mo + 6),     # used when flags & 0x200000
        "anim_off": _u16(b, mo + 0xC) * 4,
        "n_colors": _u16(b, mo + 0xE),
        "vert_off": _u16(b, mo + 0x10) * 4,
        "n_verts": _u16(b, mo + 0x12),
        "poly_off": _u16(b, mo + 0x14) * 4,
        "unk16": _u16(b, mo + 0x16),
    }
    if flags & 0xF0:
        h["note"] = "flags&0xF0 != 0: not a standard mesh (pointer setup skipped by 0x80015C34)"
        h.update(colors=[], verts=[], polys=[])
        return h
    h["colors"] = [tuple(b[mo + 0x18 + i * 4: mo + 0x18 + i * 4 + 3]) for i in range(h["n_colors"])]
    vo = mo + h["vert_off"]
    h["verts"] = [struct.unpack_from("<hhh", b, vo + i * 8) for i in range(h["n_verts"])]
    polys = []
    p = mo + h["poly_off"]
    while True:
        code = b[p + 3] & 0xFC
        if code not in POLY_CODES:
            break
        nv = 4 if code & 8 else 3
        idx = struct.unpack_from("<4H", b, p + 4)[:nv]
        rec = {"code": code, "raw_code": b[p + 3], "hdr": _u32(b, p) & 0xFFFFFF, "v": list(idx)}
        if code & 4:  # textured: 0x1C bytes
            rec["clut"] = _u16(b, p + 0xE)
            rec["tpage"] = _u16(b, p + 0x12)
            uvs = [(b[p + 0xC], b[p + 0xD]), (b[p + 0x10], b[p + 0x11]), (b[p + 0x14], b[p + 0x15])]
            if nv == 4:
                uvs.append((b[p + 0x16], b[p + 0x17]))
            rec["uv"] = uvs
            rec["c"] = list(b[p + 0x18: p + 0x18 + nv])
            p += 0x1C
        else:         # untextured: 0x10 bytes
            rec["c"] = list(b[p + 0xC: p + 0xC + nv])
            p += 0x10
        polys.append(rec)
    h["polys"] = polys
    h["poly_end"] = p
    return h


def rotate(v, rot):
    """Instance rotation (instance u16 +2 bits 10-11), from 0x80016294."""
    x, y, z = v
    return [(x, y, z), (z, y, -x), (-x, y, -z), (-z, y, x)][rot]


# ---------------------------------------------------------------- sections
def parse_geometry(b, s4, size):
    g = {"offset": s4, "size": size}
    hw = struct.unpack_from("<5I", b, s4)
    g["flags"] = hw[0]
    g["hdr_words"] = list(hw)
    g["bg_rgb"] = list(b[s4 + 0x20: s4 + 0x23])
    g["rgba_24"] = list(b[s4 + 0x24: s4 + 0x28])
    g["fog"] = {"enable": _u16(b, s4 + 0x28), "u2a": _u16(b, s4 + 0x2A),
                "near": _u16(b, s4 + 0x2C), "far": _u16(b, s4 + 0x2E)}
    recs = []
    for i in range(8):
        w = _u32(b, s4 + 0x34 + i * 4)
        if w & 0xFF:
            recs.append({"type": w & 0xFF, "offset": s4 + (w >> 8) * 4})
    g["typed_records"] = recs
    # terrain heightfield (G+0x198 -> struct 0x800EBFA0 via 0x8003244C; drawn by
    # 0x80043A8C unless flags & 1; arrays absent when flags & 2)
    tg = s4 + hw[1] * 4
    if not hw[0] & 2:
        w, h, n = _u16(b, tg), _u16(b, tg + 2), _u32(b, tg + 4)
        p_cell = tg + 8
        p_col = p_cell + w * h * 4
        p_cc = p_col + n * 4
        p_h = p_cc + w * h * 8
        nh = (w + 1) * (h + 1) + w * h
        g["terrain"] = {
            "offset": tg, "w": w, "h": h, "cell": 512, "origin": [-w * 256, -h * 256],
            "drawn": not (hw[0] & 1),
            "cells": list(struct.unpack_from("<%dI" % (w * h), b, p_cell)),
            "colors": [list(b[p_col + i * 4: p_col + i * 4 + 3]) for i in range(n)],
            "cell_colors": [list(b[p_cc + i * 8: p_cc + i * 8 + 8]) for i in range(w * h)],
            "heights": list(struct.unpack_from("<%dh" % nh, b, p_h)),
            "end": p_h + nh * 2,
        }
    # model library (G+0x224)
    lib = s4 + hw[2] * 4
    n = _u32(b, lib)
    offs = struct.unpack_from("<%dI" % n, b, lib + 4)
    g["model_lib"] = lib
    g["models"] = [parse_model(b, lib + o * 4) for o in offs]
    # instances (G+0x228, count G+0x280)
    ins = s4 + hw[3] * 4
    n = _u32(b, ins)
    g["instances"] = []
    for i in range(n):
        m, prm, x, y, z, u = struct.unpack_from("<HHhhhH", b, ins + 4 + i * 12)
        g["instances"].append({"model": m, "param": prm, "rot": (prm >> 10) & 3, "pos": [x, y, z], "unk_a": u})
    # collision sub-table (G+0x208..0x218)
    sub = s4 + hw[4] * 4
    so = struct.unpack_from("<5I", b, sub)
    g["coll_subtable"] = {"offset": sub, "offs": list(so)}
    a = sub + so[0]
    cw, ch = _s16(b, a), _s16(b, a + 2)
    cells = struct.unpack_from("<%dh" % (cw * ch), b, a + 4)
    rb = sub + so[1]
    nrec = _u16(b, rb)
    recs = []
    for i in range(nrec):
        r = struct.unpack_from("<hhhhhhhhhBB", b, rb + 2 + i * 20)
        recs.append({"cx": r[0], "cy": r[1], "cz": r[2], "p": list(r[3:8]), "next": r[8], "shape": r[9], "flags": r[10]})
    g["collision"] = {"w": cw, "h": ch, "cell": 512, "origin": [-cw * 256, -ch * 256],
                      "cells": list(cells), "records": recs}
    # block C: free-placed collision volumes / trigger zones (G+0x20C, count G+0x284), 56 B each
    o = sub + so[2]
    vols = []
    for i in range(_u16(b, o)):
        r = o + 2 + i * 56
        x, y, z, p0, p1, p2, uc, inst = struct.unpack_from("<8h", b, r)
        w = struct.unpack_from("<20H", b, r + 0x10)
        sw = struct.unpack_from("<20h", b, r + 0x10)
        vols.append({"pos": [x, y, z],              # centre x/z, y = bottom (top = y - p1)
                     "p": [p0, p1, p2],             # half x (radius), height, half z
                     "u0c": uc,
                     "instance": inst,              # geometry instance drawn for this volume (-1 = none)
                     "shape": w[0] & 0xFF, "rot": (w[0] >> 10) & 3, "cls": w[0] >> 12, "word10": w[0],
                     "kind": w[1] & 0xFF,           # 0 static, 2 moving (path), 9 trigger zone, ...
                     "zone_type": w[1] >> 8,        # for kind 9: 1 water, 4/5 hazard zones (H)
                     "u12": w[1],
                     "attr": w[2], "u16": w[3],
                     "flags18": w[4],               # 0x8000 = not a collider (zones), low bits 1 static / 2 dynamic
                     "zone_mask": w[8],
                     "path_node": sw[9],            # block D index (-1 = none)
                     "home": list(sw[10:13]),       # copy of pos
                     "dir": list(sw[13:16]),        # unit direction for flow zones (H)
                     "event": sw[16],               # first block E record (-1 = none)
                     "raw": b[r:r + 56].hex()})
    g["coll_blockC"] = {"offset": o + 2, "count": len(vols), "rec_size": 56, "records": vols}
    # block D: keyframe path nodes (G+0x214), 16 B: pos, rot, frames, next
    o = sub + so[3]
    g["coll_blockD"] = {"offset": o + 2, "count": _u16(b, o), "rec_size": 16, "records": [
        dict(zip(("x", "y", "z", "rx", "ry", "rz", "frames", "next"), struct.unpack_from("<8h", b, o + 2 + i * 16)))
        for i in range(_u16(b, o))]}
    # block E: event records triggered from block C (+0x30 first index, E+0xE next), 16 B
    o = sub + so[4]
    g["coll_blockE"] = {"offset": o + 2, "count": _u16(b, o), "rec_size": 16, "records": [
        list(struct.unpack_from("<8h", b, o + 2 + i * 16)) for i in range(_u16(b, o))]}
    return g


def parse_monkeys(b, s, size):
    def text(raw):
        out = ""
        for c in raw:
            if c == 0:
                break
            if 0x10 <= c <= 0x29:
                out += chr(65 + c - 0x10)
            elif 0x30 <= c <= 0x49:
                out += chr(97 + c - 0x30)
            elif c == 0xFF:
                out += " "
            else:
                out += {0xBB: "'", 0xAC: ".", 0x8B: "-", 0xAD: "!"}.get(c, "{%02x}" % c)
        return out
    hdr = struct.unpack_from("<10I", b, s)
    d = {"offset": s, "size": size, "magic": hdr[0], "offs": list(hdr[1:]),
         "count_28": _s16(b, s + 0x28)}
    prof = []
    for i in range(8):
        r = s + 0x2A + i * 0x88
        if b[r + 0x5E]:
            prof.append({"slot": i, "params": list(struct.unpack_from("<8H", b, r)),
                         "name": text(b[r + 0x5E: r + 0x6A]), "desc": text(b[r + 0x6A: r + 0x88])})
    d["profiles"] = prof
    nb = s + hdr[1]
    off2, nlink_off = _s16(b, nb + 2), _s16(b, nb + 6)
    rows = []
    for i in range(8):
        row = [x for x in struct.unpack_from("<8h", b, nb + 8 + i * 16) if x != -1]
        if not row:
            break
        rows.append(row)
    d["spawn_rows"] = rows
    nn = (off2 - 0x488) // 24
    nodes = []
    for i in range(nn):
        o = nb + 0x488 + i * 24
        nodes.append({"flags": _u32(b, o), "pos": list(struct.unpack_from("<hhh", b, o + 4)),
                      "nlinks": b[o + 0xA], "b": b[o + 0xB]})
    d["nav"] = {"offset": nb, "hdr": [_u16(b, nb), off2, _u16(b, nb + 4), nlink_off], "nodes": nodes}
    d["monkey_count"] = len(rows)
    return d


def zed_spawnable(t):
    """True if the generic loader 0x800505C8 spawns a .ZED record of this type
    (filter 0x80050580); other types only provide model/animation data."""
    return t < 0xB7 and not (t in (0x61, 0x63, 0x6D, 0x6E, 0x84) or 0x72 <= t <= 0xB5)


ITEM_TYPES = {1: "cookie", 2: "extra_life", 3: "energy_chip", 4: "specter_coin", 5: "energy_chip_x5",
              6: "special_pellet_a", 7: "special_pellet_b"}   # effects: 0x80078A18 (docs/re/objects.md)


def parse_level(mb):
    offs = struct.unpack_from("<10I", mb, 0x4C4)
    sizes = struct.unpack_from("<10I", mb, 0x504)
    L = {"sections": [{"index": i, "name": SECTION_NAMES[i], "offset": o, "size": s}
                      for i, (o, s) in enumerate(zip(offs, sizes))]}
    # start points: 16 x 0x24 at file offset 0 (copied by 0x80010C3C)
    L["starts"] = []
    for i in range(16):
        w = struct.unpack_from("<9i", mb, i * 0x24)
        if any(w):
            L["starts"].append({"index": i, "pos": list(w[0:3]), "cam": list(w[3:6]), "dir": list(w[6:9])})
    # exits / triggers at 0x240 (count) + 0x244 (0x28 each), consumer 0x80010D80
    n = _u32(mb, 0x240)
    L["exits"] = []
    for i in range(n):
        w = struct.unpack_from("<10i", mb, 0x244 + i * 0x28)
        L["exits"].append({"type": w[0], "pos": list(w[1:4]), "w4": w[4], "half": list(w[5:8]), "to_area": w[8], "to_start": w[9]})

    def sec(i):
        return (offs[i], sizes[i]) if sizes[i] else (None, 0)

    o, s = sec(3)
    L["geometry"] = parse_geometry(mb, o, s)
    o, s = sec(6)
    if o is not None:
        cnt = _u16(mb, o + 4)
        items = []
        for i in range(cnt):
            r = o + 8 + i * 16
            t = _u16(mb, r)
            if t == 0xFF:
                break
            items.append({"type": t, "pos": list(struct.unpack_from("<hhh", mb, r + 2)),
                          "rest": mb[r + 8:r + 16].hex()})
        L["items"] = items
    o, s = sec(7)
    if o is not None and mb[o:o + 4] == b".ZED":
        cnt, cnt2, ro, xo = _u16(mb, o + 4), _u16(mb, o + 6), _u32(mb, o + 8), _u32(mb, o + 12)
        objs = []
        for i in range(cnt):
            r = o + ro + i * 0x20
            t = _u16(mb, r)
            objs.append({"type": t, "pos": list(struct.unpack_from("<hhh", mb, r + 2)),
                         "a4": _u16(mb, r + 8),          # -> obj+0xA4 (player-range radius, H)
                         "a6": _u16(mb, r + 0xA),        # -> obj+0xA6 (leash radius, H)
                         "w70": _u16(mb, r + 0xC),       # -> obj+0x70
                         "link": _s16(mb, r + 0xE),      # path index (-1 = none), 0x800583BC
                         "model_off": _u32(mb, r + 0x18),  # section-relative
                         "anim_off": _u32(mb, r + 0x1C),   # section-relative
                         "spawned": zed_spawnable(t),    # takes one of the 16 object slots
                         "rest": mb[r + 0x10:r + 0x20].hex()})
        paths = []
        for i in range(cnt2):
            n, po = _u16(mb, o + xo + i * 8), _u32(mb, o + xo + i * 8 + 4)
            paths.append([list(struct.unpack_from("<hhh", mb, o + po + k * 8)) for k in range(n)])
        L["objects"] = {"count2": cnt2, "rec_offset": ro, "extra_offset": o + xo, "paths": paths, "records": objs}
    o, s = sec(5)
    if o is not None and mb[o:o + 4] == b"CAM.":
        cnt = _u16(mb, o + 4)
        cams = []
        for i in range(cnt):
            r = o + 0x10 + i * 0x30
            cams.append({"raw": mb[r:r + 0x10].hex(), "name": mb[r + 0x10:r + 0x30].split(b"\0")[0].decode("latin1")})
        L["cameras"] = {"hdr": list(struct.unpack_from("<6H", mb, o + 4)), "records": cams}
    o, s = sec(4)
    if o is not None:
        ng = _u32(mb, o)
        groups = [list(struct.unpack_from("<4h", mb, o + 4 + i * 8)) for i in range(ng)]
        nrec = sum(g[0] for g in groups)
        ro = o + 4 + ng * 8
        L["gimmicks"] = {"groups": groups, "records": [mb[ro + i * 0x18: ro + (i + 1) * 0x18].hex() for i in range(nrec)]}
    o, s = sec(8)
    if o is not None:
        L["monkeys"] = parse_monkeys(mb, o, s)
    return L


# ---------------------------------------------------------------- export
SKY_TYPES = (4,)   # render type 4 (handler 0x80017094): sky dome / backdrop (H)


def terrain_tris(L):
    """Yield (cell_index, [3 world xyz], color) for the terrain heightfield.
    Each drawn cell (word bit0) = 4 triangles fanned around the centre height."""
    t = L["geometry"].get("terrain")
    if not t:
        return
    w, h, H, ox, oz = t["w"], t["h"], t["heights"], t["origin"][0], t["origin"][1]
    nc = (w + 1) * (h + 1)
    for j in range(h):
        for i in range(w):
            cw = t["cells"][j * w + i]
            if not cw & 1:
                continue
            c = [(ox + (i + di) * 512, H[(j + dj) * (w + 1) + i + di], oz + (j + dj) * 512)
                 for di, dj in ((0, 0), (1, 0), (1, 1), (0, 1))]
            m = (ox + i * 512 + 256, H[nc + j * w + i], oz + j * 512 + 256)
            ci = t["cell_colors"][j * w + i]
            col = tuple(t["colors"][ci[0]]) if ci and ci[0] < len(t["colors"]) else (128, 128, 128)
            for k in range(4):
                yield j * w + i, [c[k], c[(k + 1) % 4], m], col


# ---------------------------------------------------------------- collision
# Shape maths of the ground query 0x8004D8C0 -> per-shape functions (jump table
# 0x800AF180). surface() reproduces them exactly in ground mode (G+0x296 == 0):
# verified against an interpretation of the original MIPS code for every
# (shape, params) combination used on the disc (34k sample points, 0 mismatches;
# see docs/re/level-format.md §5).
COLL_BOX = {0x00, 0x01, 0x02, 0x36, 0x44, 0x4E, 0x4F, 0x50, 0x51}
COLL_HALF_BOX = {0x3C: (0, -1), 0x3D: (-1, 0), 0x3E: (0, 1), 0x3F: (1, 0)}   # centre offset (x, z) in half-extents
# shapes that only answer the ledge probe (G+0x296 == 1, set by the player's ledge-grab code at 0x80064040):
# thin lines in the cell, as (x0, z0, x1, z1) segments in cell-local units (cell = -256..256)
COLL_LEDGE = {
    0x03: [(-1, 0, 1, 0)], 0x05: [(-1, 0, 1, 0)], 0x04: [(0, -1, 0, 1)], 0x06: [(0, -1, 0, 1)],
    0x2A: [(0, 0, 1, 0), (0, 0, 0, 1)], 0x2B: [(0, 0, 1, 0), (0, -1, 0, 0)],
    0x2C: [(-1, 0, 0, 0), (0, -1, 0, 0)], 0x2D: [(-1, 0, 0, 0), (0, 0, 0, 1)],
    0x2E: [(-1, -1, 1, -1)], 0x2F: [(-1, -1, -1, 1)], 0x30: [(-1, 1, 1, 1)], 0x31: [(1, -1, 1, 1)],
    0x32: [(-1, -1, 1, -1), (-1, -1, -1, 1)], 0x33: [(-1, -1, -1, 1), (-1, 1, 1, 1)],
    0x34: [(1, -1, 1, 1), (-1, 1, 1, 1)], 0x35: [(-1, -1, 1, -1), (1, -1, 1, 1)],
    0x37: [(1, -1, -1, 1)], 0x39: [(1, -1, -1, 1)], 0x38: [(-1, -1, 1, 1)], 0x3A: [(-1, -1, 1, 1)],
    0x4A: [], 0x4B: [], 0x4C: [], 0x4D: [],
}
SURFACE_SUBTYPE = {  # (attr >> 1) & 7 when attr bit0 == 0 -> row of table 0x800AEF60 (H names)
    0: "solid0", 1: "solid1", 2: "solid2", 3: "normal", 4: "slow4", 5: "slow5", 6: "special6", 7: "special7"}


def _tdiv(a, b):
    q = abs(a) // b
    return q if a >= 0 else -q


def coll_surface(shape, p, lx, lz):
    """Height (0..p1+) above the cell floor of collision shape `shape` with params
    p = (p0, p1, p2) at cell-local (lx, lz) (relative to the cell centre), or None.
    Ground-query semantics of 0x8004E33C..0x8004F330 (C)."""
    p0, p1, p2 = p[0], p[1], p[2]
    if shape in COLL_BOX or shape in COLL_HALF_BOX:
        sx, sz = COLL_HALF_BOX.get(shape, (0, 0))
        if p0 == 0 or p2 == 0 or abs(lx - sx * p0) > p0 or abs(lz - sz * p2) > p2:
            return None
        return p1
    inside = -p0 <= lx <= p0 and -p2 <= lz <= p2
    if 0x07 <= shape <= 0x0A:            # full 45-degree ramp, 0..512
        return 256 + (lz, -lx, -lz, lx)[shape - 7] if inside else None
    if 0x40 <= shape <= 0x43:            # ramp underside: flat top p1 when probed from above
        return p1 if inside else None
    if 0x0B <= shape <= 0x12:            # half-height ramps (2 steps per direction)
        if not inside:
            return None
        i = shape - 0x0B
        return 128 + 256 * (i % 2) + _tdiv((lz, -lx, -lz, lx)[i // 2], 2)
    if 0x13 <= shape <= 0x22:            # quarter-height ramps (4 steps per direction)
        if not inside:
            return None
        i = shape - 0x13
        return 64 + 128 * (i % 4) + _tdiv((lz, -lx, -lz, lx)[i // 4], 4)
    if shape in (0x23, 0x3B, 0x45):      # vertical cylinder, radius p0
        return p1 if math.isqrt(lx * lx + lz * lz) < p0 else None
    if shape == 0x24:                    # log lying along x, radius p2
        return math.isqrt(max(p2 * p2 - lz * lz, 0)) if abs(lz) <= p2 and abs(lx) <= p0 else None
    if shape == 0x25:                    # log lying along z, radius p0
        return math.isqrt(max(p0 * p0 - lx * lx, 0)) if abs(lz) <= p2 and abs(lx) <= p0 else None
    if 0x26 <= shape <= 0x29:            # diagonal half cell (triangular prism)
        d = (lx + lz, lx - lz, -lx - lz, lz - lx)[shape - 0x26]
        return p1 if inside and d >= 0 else None
    if 0x55 <= shape <= 0x58:            # free-size ramp 0..p1 over the whole extent (block C), 0x8004F000
        if not inside:
            return None
        if p0 <= 64 or p2 <= 64:
            return p1
        half = _tdiv(p1, 2)
        if shape in (0x55, 0x57):
            d = _tdiv(half * lz, p2)
            return half + d if shape == 0x55 else half - d
        d = _tdiv(half * lx, p0)
        return half + d if shape == 0x58 else half - d
    return None                          # ledge-probe-only shapes and unknown types


COLL_RING = {0x36: None, 0x44: None, 0x4E: (0, -1), 0x4F: (-1, 0), 0x50: (0, 1), 0x51: (1, 0)}   # block C class 3
# Curved ramps, tubes and marks (block C class 3). Understood since 2026-12-27, but only drawn by the editor's
# own decoder: packages/core/src/formats/collision.ts, docs/re/level-format.md §5.4a.
COLL_NOT_MESHED = set(range(0x46, 0x4A)) | {0x52, 0x53, 0x54}


def _ring_surface(shape, p, lx, lz):
    """Block C class-3 shapes 0x36/0x44/0x4E-0x51 (0x8004F438): circular wall of radius p0,
    thickness max(64, p0*75/1000); 0x4E-0x51 keep only one half (0x8004FF20)."""
    side = COLL_RING[shape]
    if side and lx * side[0] + lz * side[1] <= 0:
        return None
    w = max(64, p[0] * 75 // 1000)
    d = math.isqrt(int(lx * lx + lz * lz))
    return p[1] if p[0] - w // 2 < d < p[0] + w // 2 else None


def surface_kind(attr, shape=None):
    """Classify a surface attribute word (record +0x0C, block C +0x14, terrain cell >> 16).
    Bits from 0x80060D10 / 0x800624F4 / 0x8006410C / 0x80079A28 (C), names (H)."""
    if shape is not None and shape in COLL_LEDGE and not attr & 0x8000:
        return "ledge"
    if attr & 1:
        return "hazard%d" % ((attr >> 1) & 7)
    if attr & 0x8000:
        return "barrier"
    sub = (attr >> 1) & 7
    if sub >= 6:
        return "slide"
    if sub in (4, 5):
        return "lowgrip"
    if attr & 0x4000:
        return "nograb"
    return "solid"


KIND_COLORS = {"solid": (150, 150, 150), "nograb": (120, 160, 200), "slide": (80, 220, 255),
               "lowgrip": (60, 120, 255), "barrier": (255, 0, 255), "ledge": (255, 230, 0),
               "terrain": (90, 140, 70), "blockC": (255, 150, 40),
               "zone_water": (40, 90, 255), "zone": (90, 90, 120)}


def _hazard_color(kind):
    return {"hazard0": (255, 0, 0), "hazard1": (255, 90, 0), "hazard2": (200, 0, 120),
            "hazard3": (255, 0, 90)}.get(kind, (180, 0, 0))


def kind_color(kind):
    if kind.startswith("zone_hazard"):
        return _hazard_color(kind[5:])
    return _hazard_color(kind) if kind.startswith("hazard") else KIND_COLORS.get(kind, (200, 200, 200))


def _shape_mesh(height, bottom, cx, cz, half, step, out, kind):
    """Sample height(lx, lz) (None = no hit) on a grid over [-half, half]^2 around (cx, cz);
    emit top triangles and vertical side walls down to y = bottom. Game coords (Y down)."""
    n = max(1, (2 * half) // step)
    ks = [-half + i * step for i in range(n + 1)]
    H = {(i, j): height(ks[i], ks[j]) for i in range(n + 1) for j in range(n + 1)}
    cen = {}
    for i in range(n):
        for j in range(n):
            c = height((ks[i] + ks[i + 1]) // 2, (ks[j] + ks[j + 1]) // 2)
            cen[i, j] = c
            if c is None:
                continue
            corners = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
            pts = [(cx + ks[a], bottom - (H[a, b] if H[a, b] is not None else c), cz + ks[b]) for a, b in corners]
            out.append(([pts[0], pts[1], pts[2]], kind))
            out.append(([pts[0], pts[2], pts[3]], kind))
    for (i, j), c in cen.items():
        if c is None:
            continue
        for di, dj, e in ((-1, 0, ((i, j), (i, j + 1))), (1, 0, ((i + 1, j), (i + 1, j + 1))),
                          (0, -1, ((i, j), (i + 1, j))), (0, 1, ((i, j + 1), (i + 1, j + 1)))):
            nb = cen.get((i + di, j + dj))
            if nb is not None and abs(nb - c) < step:
                continue
            (a0, b0), (a1, b1) = e
            top = bottom - c
            lo = bottom - (nb if nb is not None else 0)
            if lo <= top:
                continue
            q = [(cx + ks[a0], top, cz + ks[b0]), (cx + ks[a1], top, cz + ks[b1]),
                 (cx + ks[a1], lo, cz + ks[b1]), (cx + ks[a0], lo, cz + ks[b0])]
            out.append(([q[0], q[1], q[2]], kind))
            out.append(([q[0], q[2], q[3]], kind))


def collision_tris(L, step=64, include_terrain=True, include_volumes=True, include_disabled=False):
    """Collision overlay mesh: list of ([3 x (x, y, z)], kind) in game coordinates.
    include_disabled=True also emits the non-colliding trigger zones of block C
    (kinds zone_water / zone_hazardN / zone), which usually cover large parts of the map.
    Grid records (block B) are sampled with coll_surface(); ledge-only shapes become
    thin vertical strips; block C volumes are drawn from the same shape maths
    (cylinders/boxes for their classes); terrain cells use their attribute word."""
    g = L["geometry"]
    c = g["collision"]
    out = []
    for r in c["records"]:
        cxw = c["origin"][0] + r["cx"] * 512 + 256
        czw = c["origin"][1] + r["cz"] * 512 + 256
        bottom = -r["cy"] * 512
        kind = surface_kind(r["p"][3] & 0xFFFF, r["shape"])
        if r["shape"] in COLL_LEDGE:
            segs = COLL_LEDGE[r["shape"]] or [(-1, -1, 1, -1), (1, -1, 1, 1), (1, 1, -1, 1), (-1, 1, -1, -1)]
            top = bottom - r["p"][1]
            for x0, z0, x1, z1 in segs:
                a = (cxw + x0 * 256, top, czw + z0 * 256)
                b_ = (cxw + x1 * 256, top, czw + z1 * 256)
                a2 = (a[0], top + 64, a[2])
                b2 = (b_[0], top + 64, b_[2])
                out.append(([a, b_, b2], kind))
                out.append(([a, b2, a2], kind))
            continue
        p = r["p"]
        _shape_mesh(lambda lx, lz, s=r["shape"], p=p: coll_surface(s, p, lx, lz), bottom, cxw, czw, 256, step, out, kind)
    if include_volumes:
        for v in g["coll_blockC"]["records"]:
            zone = bool(v["flags18"] & 0x8000)                   # skipped by 0x8004D8C0 / 0x80073310
            if zone and not include_disabled:
                continue
            x, y, z = v["pos"]
            p0, p1, p2 = v["p"]
            kind = "blockC" if surface_kind(v["attr"]) == "solid" else surface_kind(v["attr"])
            if zone:
                kind = "zone_water" if v["zone_type"] == 1 else ("zone_" + kind if kind.startswith("hazard") else "zone")
            cls, shape = v["cls"], v["shape"]
            if cls == 3 and shape in COLL_NOT_MESHED:
                continue
            if cls == 3 and shape in COLL_RING:
                fn = (lambda lx, lz, s=shape, p=(p0, p1, p2): _ring_surface(s, p, lx, lz))
            elif cls in (3, 9) and shape not in (0x24, 0x25):
                fn = (lambda lx, lz, p0=p0, p1=p1: p1 if math.isqrt(int(lx * lx + lz * lz)) < p0 else None)
            elif cls in (2, 4) or (cls == 3 and shape in (0x24, 0x25)):
                fn = (lambda lx, lz, s=shape, p=(p0, p1, p2): coll_surface(s, p, lx, lz)
                      if abs(lx) <= p[0] and abs(lz) <= p[2] else None)
            else:
                fn = (lambda lx, lz, p0=p0, p1=p1, p2=p2: p1 if abs(lx) <= p0 and abs(lz) <= p2 else None)
            half = max(p0, p2, 1)
            st = max(step, (2 * half) // 32)
            _shape_mesh(fn, y, x, z, half, st, out, kind)
    if include_terrain:
        t = g.get("terrain")
        if t:
            for ci, tri, col in terrain_tris(L):
                a = t["cells"][ci] >> 16
                k = surface_kind(a)
                out.append((tri, "terrain" if k == "solid" else k))
    return out


def world_polys(L, include_sky=True):
    """Yield (instance_idx, model_idx, [world xyz...], poly, model) in game coords."""
    g = L["geometry"]
    for ii, ins in enumerate(g["instances"]):
        if ins["model"] >= len(g["models"]):      # a few areas hold instances with an out-of-range model id
            continue
        m = g["models"][ins["model"]]
        if not include_sky and m["render_type"] in SKY_TYPES:
            continue
        X, Y, Z = ins["pos"]
        for p in m["polys"]:
            pts = []
            for vi in p["v"]:
                if vi >= len(m["verts"]):
                    break
                x, y, z = rotate(m["verts"][vi], ins["rot"])
                pts.append((X + x, Y + y, Z + z))
            if len(pts) == len(p["v"]):
                yield ii, ins["model"], pts, p, m


def export_obj(L, path, scale=1.0 / 256, include_sky=True):
    """Wavefront OBJ. Game coords are Y-down; exported as (x, -y, -z)."""
    mtl_path = os.path.splitext(path)[0] + ".mtl"
    mats = {}
    lines = ["# Ape Escape level export (research/level.py)", "mtllib " + os.path.basename(mtl_path)]
    vlines, vtlines, flines = [], [], []
    nv = nvt = 0
    cur_group = None
    for ii, mi, pts, p, m in world_polys(L, include_sky):
        grp = "inst%03d_model%02d%s" % (ii, mi, "_sky" if m["render_type"] in SKY_TYPES else "")
        if grp != cur_group:
            flines.append("g " + grp)
            cur_group = grp
        if p["code"] & 4:
            mat = "tp%04x_cl%04x" % (p["tpage"], p["clut"])
        else:
            mat = "untextured"
        cols = [m["colors"][c] if c < len(m["colors"]) else (128, 128, 128) for c in p["c"]]
        mats.setdefault(mat, tuple(sum(c[k] for c in cols) // len(cols) for k in range(3)))
        flines.append("usemtl " + mat)
        for (x, y, z), c in zip(pts, cols):
            vlines.append("v %.4f %.4f %.4f %.3f %.3f %.3f" % (x * scale, -y * scale, -z * scale, c[0] / 255, c[1] / 255, c[2] / 255))
        if "uv" in p:
            for u, v in p["uv"]:
                vtlines.append("vt %.5f %.5f" % (u / 256.0, 1 - v / 256.0))
        n = len(pts)
        order = [0, 1, 2] if n == 3 else [0, 1, 3, 2]   # PS1 quad -> ring order
        order = order[::-1]                              # winding: see docs (front = up-facing floors)
        if "uv" in p:
            flines.append("f " + " ".join("%d/%d" % (nv + k + 1, nvt + k + 1) for k in order))
            nvt += n
        else:
            flines.append("f " + " ".join("%d" % (nv + k + 1) for k in order))
        nv += n
    first = True
    for ci, tri, col in terrain_tris(L):
        if first:
            flines.append("g terrain")
            flines.append("usemtl terrain")
            mats.setdefault("terrain", col)
            first = False
        for x, y, z in tri:
            vlines.append("v %.4f %.4f %.4f %.3f %.3f %.3f" % (x * scale, -y * scale, -z * scale, col[0] / 255, col[1] / 255, col[2] / 255))
        flines.append("f %d %d %d" % (nv + 3, nv + 2, nv + 1))
        nv += 3
    with open(path, "w") as f:
        f.write("\n".join(lines + vlines + vtlines + flines) + "\n")
    with open(mtl_path, "w") as f:
        for name, c in sorted(mats.items()):
            f.write("newmtl %s\nKd %.3f %.3f %.3f\n\n" % (name, c[0] / 255, c[1] / 255, c[2] / 255))
    return nv


def summary(L, area=None, member=None):
    g = L["geometry"]
    npoly = sum(len(g["models"][i["model"]]["polys"]) for i in g["instances"] if i["model"] < len(g["models"]))
    s = {
        "area": area, "member": member,
        "sections": L["sections"],
        "starts": L["starts"], "exits": L["exits"],
        "geometry": {
            "flags": g["flags"], "bg_rgb": g["bg_rgb"], "fog": g["fog"],
            "typed_records": g["typed_records"],
            "terrain": {k: v for k, v in g.get("terrain", {}).items()
                        if k not in ("cells", "cell_colors", "heights")} | (
                {"n_drawn_cells": sum(c & 1 for c in g["terrain"]["cells"])} if "terrain" in g else {}),
            "n_models": len(g["models"]), "n_instances": len(g["instances"]), "n_world_polys": npoly,
            "models": [{k: v for k, v in m.items() if k not in ("colors", "verts", "polys")}
                       | {"n_polys": len(m["polys"])} for m in g["models"]],
            "instances": g["instances"],
        },
        "collision": {k: v for k, v in g["collision"].items() if k != "cells"} | {
            "n_records": len(g["collision"]["records"]),
            "blockC": g["coll_blockC"], "blockD": g["coll_blockD"], "blockE": g["coll_blockE"]},
    }
    for k in ("items", "objects", "cameras", "gimmicks"):
        if k in L:
            s[k] = L[k]
    if "monkeys" in L:
        mk = dict(L["monkeys"])
        mk["nav"] = {"hdr": mk["nav"]["hdr"], "n_nodes": len(mk["nav"]["nodes"]),
                     "spawn_candidates": {str(n): mk["nav"]["nodes"][n]["pos"]
                                          for row in mk["spawn_rows"] for n in row if n < len(mk["nav"]["nodes"])}}
        s["monkeys"] = mk
    return s


def render_png(L, path, size=1024):
    """Top-down + oblique render (numpy z-buffer) with markers, for plausibility checks.
    Sky models are skipped. Markers: green triangle = start point, cyan square = exit
    trigger, yellow dot = .ITM item, red square = .ZED object, magenta ring = monkey
    spawn-candidate nav node, purple dots = monkey nav nodes, blue outline = collision cell."""
    import numpy as np
    from PIL import Image, ImageDraw
    tris = []
    for ii, mi, pts, p, m in world_polys(L, include_sky=False):
        cols = [m["colors"][c] if c < len(m["colors"]) else (128, 128, 128) for c in p["c"]]
        col = np.mean(np.array(cols, float), axis=0)
        P = [np.array((x, -y, -z), float) for x, y, z in pts]
        for t in ([0, 1, 2], [1, 3, 2]) if len(P) == 4 else ([0, 1, 2],):
            tris.append((P[t[0]], P[t[1]], P[t[2]], col))
    for ci, tri, col in terrain_tris(L):
        P = [np.array((x, -y, -z), float) for x, y, z in tri]
        tris.append((P[0], P[1], P[2], np.array(col, float)))
    A = np.array([[t[0], t[1], t[2]] for t in tris])          # (n,3,3)
    C = np.array([t[3] for t in tris])
    lo, hi = A.reshape(-1, 3).min(0), A.reshape(-1, 3).max(0)
    nrm = np.cross(A[:, 1] - A[:, 0], A[:, 2] - A[:, 0])
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9
    light = np.array([0.3, 0.8, 0.5]); light /= np.linalg.norm(light)
    shade = 0.45 + 0.55 * np.abs(nrm @ light)
    cols = np.clip(C * shade[:, None] * 1.6, 0, 255)

    def raster(proj, W, H):
        img = np.zeros((H, W, 3), np.uint8) + 20
        zb = np.full((H, W), -1e18)
        S = proj(A.reshape(-1, 3)).reshape(-1, 3, 3)   # sx, sy, depth (bigger = nearer)
        for k in range(len(S)):
            (x0, y0, z0), (x1, y1, z1), (x2, y2, z2) = S[k]
            minx, maxx = int(max(0, np.floor(min(x0, x1, x2)))), int(min(W - 1, np.ceil(max(x0, x1, x2))))
            miny, maxy = int(max(0, np.floor(min(y0, y1, y2)))), int(min(H - 1, np.ceil(max(y0, y1, y2))))
            if minx > maxx or miny > maxy:
                continue
            den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
            if abs(den) < 1e-9:
                continue
            xs, ys = np.meshgrid(np.arange(minx, maxx + 1) + 0.5, np.arange(miny, maxy + 1) + 0.5)
            w0 = ((y1 - y2) * (xs - x2) + (x2 - x1) * (ys - y2)) / den
            w1 = ((y2 - y0) * (xs - x2) + (x0 - x2) * (ys - y2)) / den
            w2 = 1 - w0 - w1
            ins = (w0 >= 0) & (w1 >= 0) & (w2 >= 0)
            if not ins.any():
                continue
            z = w0 * z0 + w1 * z1 + w2 * z2
            sub = zb[miny:maxy + 1, minx:maxx + 1]
            upd = ins & (z > sub)
            sub[upd] = z[upd]
            img[miny:maxy + 1, minx:maxx + 1][upd] = cols[k]
        return img

    span = max(hi[0] - lo[0], hi[2] - lo[2]) * 1.05
    cx, cz = (lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2
    W = H = size

    def top(P):  # looking down -Y (OBJ coords); screen x = x, screen y = z
        return np.stack([(P[:, 0] - cx) / span * W + W / 2, (P[:, 2] - cz) / span * H + H / 2, P[:, 1]], 1)

    def to_screen(x, y, z):  # game coords -> top view pixel
        return ((x - cx) / span * W + W / 2, (-z - cz) / span * H + H / 2)

    img = Image.fromarray(raster(top, W, H))
    d = ImageDraw.Draw(img)
    g = L["geometry"]["collision"]
    for r in g["records"]:   # collision cell footprints (outline)
        x0 = g["origin"][0] + r["cx"] * 512
        z0 = g["origin"][1] + r["cz"] * 512
        a, b_ = to_screen(x0, 0, z0), to_screen(x0 + 512, 0, z0 + 512)
        d.rectangle([min(a[0], b_[0]), min(a[1], b_[1]), max(a[0], b_[0]), max(a[1], b_[1])], outline=(0, 90, 160))
    for it in L.get("items", []):
        x, y = to_screen(*it["pos"]); d.ellipse([x - 3, y - 3, x + 3, y + 3], fill=(255, 220, 0))
    for ob in L.get("objects", {}).get("records", []):
        x, y = to_screen(*ob["pos"]); d.rectangle([x - 3, y - 3, x + 3, y + 3], fill=(255, 60, 60))
    if "monkeys" in L:
        nodes = L["monkeys"]["nav"]["nodes"]
        for n in nodes:
            x, y = to_screen(*n["pos"]); d.point((x, y), fill=(200, 120, 255))
        for row in L["monkeys"]["spawn_rows"]:
            for ni in row:
                if ni < len(nodes):
                    x, y = to_screen(*nodes[ni]["pos"]); d.ellipse([x - 5, y - 5, x + 5, y + 5], outline=(255, 0, 255), width=2)
    for st in L["starts"]:
        x, y = to_screen(*st["pos"]); d.polygon([(x, y - 7), (x - 6, y + 5), (x + 6, y + 5)], fill=(0, 255, 0))
    for ex in L["exits"]:
        x, y = to_screen(*ex["pos"]); d.rectangle([x - 6, y - 6, x + 6, y + 6], outline=(0, 255, 255), width=2)
    img.save(path)

    # oblique view
    ang = np.radians(35)
    yaw = np.radians(30)
    ca, sa, cy_, sy_ = np.cos(ang), np.sin(ang), np.cos(yaw), np.sin(yaw)
    ctr = (lo + hi) / 2
    ext = np.linalg.norm(hi - lo)

    def obl(P):
        Q = P - ctr
        x = Q[:, 0] * cy_ - Q[:, 2] * sy_
        zz = Q[:, 0] * sy_ + Q[:, 2] * cy_
        y = Q[:, 1] * ca - zz * sa
        dep = Q[:, 1] * sa + zz * ca
        return np.stack([x / ext * W * 1.1 + W / 2, -y / ext * H * 1.1 + H / 2, dep], 1)
    Image.fromarray(raster(obl, W, H)).save(os.path.splitext(path)[0] + "_oblique.png")


def _zbuffer(A, cols, proj, W, H, bg=20):
    """Rasterise triangles A (n,3,3) with flat colours cols (n,3) via proj -> (sx, sy, depth)."""
    import numpy as np
    img = np.zeros((H, W, 3), np.uint8) + bg
    zb = np.full((H, W), -1e18)
    S = proj(A.reshape(-1, 3)).reshape(-1, 3, 3)
    for k in range(len(S)):
        (x0, y0, z0), (x1, y1, z1), (x2, y2, z2) = S[k]
        minx, maxx = int(max(0, np.floor(min(x0, x1, x2)))), int(min(W - 1, np.ceil(max(x0, x1, x2))))
        miny, maxy = int(max(0, np.floor(min(y0, y1, y2)))), int(min(H - 1, np.ceil(max(y0, y1, y2))))
        if minx > maxx or miny > maxy:
            continue
        den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(den) < 1e-9:
            continue
        xs, ys = np.meshgrid(np.arange(minx, maxx + 1) + 0.5, np.arange(miny, maxy + 1) + 0.5)
        w0 = ((y1 - y2) * (xs - x2) + (x2 - x1) * (ys - y2)) / den
        w1 = ((y2 - y0) * (xs - x2) + (x0 - x2) * (ys - y2)) / den
        w2 = 1 - w0 - w1
        ins = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
        if not ins.any():
            continue
        z = w0 * z0 + w1 * z1 + w2 * z2
        sub = zb[miny:maxy + 1, minx:maxx + 1]
        upd = ins & (z > sub)
        sub[upd] = z[upd]
        img[miny:maxy + 1, minx:maxx + 1][upd] = cols[k]
    return img


def render_collision_png(L, path, size=800, step=64):
    """2x2 sanity image: render geometry (left) vs collision overlay coloured by
    surface kind (right), top-down (top row) and oblique (bottom row)."""
    import numpy as np
    from PIL import Image, ImageDraw
    rt = []
    for ii, mi, pts, p, m in world_polys(L, include_sky=False):
        cols = [m["colors"][c] if c < len(m["colors"]) else (128, 128, 128) for c in p["c"]]
        col = np.mean(np.array(cols, float), axis=0)
        for t in ([0, 1, 2], [1, 3, 2]) if len(pts) == 4 else ([0, 1, 2],):
            rt.append(([pts[t[0]], pts[t[1]], pts[t[2]]], col))
    for ci, tri, col in terrain_tris(L):
        rt.append((tri, np.array(col, float)))
    ct = [(tri, np.array(kind_color(k), float)) for tri, k in collision_tris(L, step=step)]

    def prep(tris):
        A = np.array([[(x, -y, -z) for x, y, z in t] for t, c in tris], float)
        C = np.array([c for t, c in tris])
        nrm = np.cross(A[:, 1] - A[:, 0], A[:, 2] - A[:, 0])
        nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9
        light = np.array([0.3, 0.8, 0.5]); light /= np.linalg.norm(light)
        return A, np.clip(C * (0.45 + 0.55 * np.abs(nrm @ light))[:, None] * 1.4, 0, 255)
    RA, RC = prep(rt)
    CA, CC = prep(ct)
    allp = np.concatenate([RA.reshape(-1, 3), CA.reshape(-1, 3)])
    lo, hi = allp.min(0), allp.max(0)
    span = max(hi[0] - lo[0], hi[2] - lo[2]) * 1.05
    cx, cz = (lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2
    W = H = size

    def top(P):
        return np.stack([(P[:, 0] - cx) / span * W + W / 2, (P[:, 2] - cz) / span * H + H / 2, P[:, 1]], 1)
    ang, yaw = np.radians(35), np.radians(30)
    ca, sa, cy_, sy_ = np.cos(ang), np.sin(ang), np.cos(yaw), np.sin(yaw)
    ctr, ext = (lo + hi) / 2, np.linalg.norm(hi - lo)

    def obl(P):
        Q = P - ctr
        x = Q[:, 0] * cy_ - Q[:, 2] * sy_
        zz = Q[:, 0] * sy_ + Q[:, 2] * cy_
        y = Q[:, 1] * ca - zz * sa
        return np.stack([x / ext * W * 1.1 + W / 2, -y / ext * H * 1.1 + H / 2, Q[:, 1] * sa + zz * ca], 1)
    img = Image.new("RGB", (2 * W, 2 * H + 40), (0, 0, 0))
    for col, (A, C) in enumerate(((RA, RC), (CA, CC))):
        for row, proj in enumerate((top, obl)):
            img.paste(Image.fromarray(_zbuffer(A, C, proj, W, H)), (col * W, row * H))
    d = ImageDraw.Draw(img)
    kinds = sorted({k for _, k in collision_tris(L, step=256)})
    x = 8
    for k in kinds:
        d.rectangle([x, 2 * H + 12, x + 14, 2 * H + 26], fill=kind_color(k))
        d.text((x + 18, 2 * H + 12), k, fill=(255, 255, 255))
        x += 30 + 7 * len(k)
    img.save(path)


def main(argv):
    import argparse
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("area", help="area id (hex)")
    ap.add_argument("--out", default=".")
    ap.add_argument("--png", action="store_true")
    a = ap.parse_args(argv)
    area = int(a.area, 16)
    mem = level_member(area)
    if mem is None:
        sys.exit("area %02x has no level member" % area)
    L = parse_level(aelib.member(mem))
    os.makedirs(a.out, exist_ok=True)
    base = os.path.join(a.out, "area%02x" % area)
    nv = export_obj(L, base + ".obj")
    with open(base + ".json", "w") as f:
        json.dump(summary(L, area, mem), f, indent=1)
    if a.png:
        render_png(L, base + ".png")
        render_collision_png(L, base + "_collision.png")
    g = L["geometry"]
    print("area %02x member %#x: %d models, %d instances, %d verts exported, %d collision recs, %d monkeys"
          % (area, mem, len(g["models"]), len(g["instances"]), nv, len(g["collision"]["records"]),
             L.get("monkeys", {}).get("monkey_count", 0)))


if __name__ == "__main__":
    main(sys.argv[1:])
