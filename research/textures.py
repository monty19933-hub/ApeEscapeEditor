"""Ape Escape (PS1) texture packs: decoder, encoder and dump CLI.

Format reverse engineered from SCUS_944.23 0x80068D10 (pack walker),
0x80068F0C (RLE type 1) and 0x80068FBC (RLE type 2). See docs/re/textures.md.

A pack is a chain of TIM-like records terminated by any word that is not a
known magic (in practice 0x00000000 padding):

    u32 magic   0x00000010 plain TIM | 0x00010010 RLE1 | 0x00020010 RLE2
    u32 flags   pmode = flags & 0xF   (plain: 2, 8, 9 accepted; RLE: 8 only)
    [CLUT block]  if pmode in (8, 9)  : u32 len, u16 x, y, w, h, data[len-12]
    image block                       : u32 len, u16 x, y, w, h, data[len-12]

The walker advances by (len & ~3). For RLE records the image data is a nibble
stream that expands to w*h*2 bytes; nibble k goes to byte k>>1, HIGH nibble
when k is even (the reverse of PS1 4bpp pixel order).

CLI:
    textures.py dump <member-hex> [outdir]     PNGs per texture + vram.png
    textures.py survey                          classify all DAT members
    textures.py roundtrip [member-hex ...|all]  verify codec / rebuild identity
    textures.py replace <member-hex> <tim#> <png> <out.bin>
                                                re-encode one texture into a
                                                copy of the member (never the disc)
"""
import os
import struct
import sys

import numpy as np

MAGIC_TIM = 0x10
MAGIC_RLE1 = 0x10010
MAGIC_RLE2 = 0x20010
MAGICS = (MAGIC_TIM, MAGIC_RLE1, MAGIC_RLE2)


# --------------------------------------------------------------------------
# RLE codecs (operate on the decompressed byte buffer, w*h*2 bytes)

def _nibbles_to_bytes(nib, size):
    """Pack nibble stream to bytes exactly like the game (even k -> high)."""
    out = bytearray(size)
    n = min(len(nib), size * 2)
    for k in range(0, n - 1, 2):
        out[k >> 1] = (nib[k] << 4) | nib[k + 1]
    if n & 1:
        out[n >> 1] = nib[n - 1] << 4
    return bytes(out)


def _bytes_to_nibbles(buf):
    a = np.frombuffer(bytes(buf), np.uint8)
    n = np.empty(a.size * 2, np.uint8)
    n[0::2] = a >> 4
    n[1::2] = a & 0xF
    return n.tolist()


def rle1_decode(src, size):
    """0x80068F0C: each byte = (value << 4) | (count - 1); count 1..16.

    Returns (data, consumed_src_bytes). Stops when >= size*2 nibbles written
    (the game checks only between tokens, so the last run may overshoot)."""
    nib, i = [], 0
    while len(nib) < size * 2:
        b = src[i]; i += 1
        nib.extend([b >> 4] * ((b & 0xF) + 1))
    return _nibbles_to_bytes(nib, size), i


def rle2_decode(src, size):
    """0x80068FBC: byte b, hi=b>>4, lo=b&15.
      hi != lo : literal nibbles hi, lo
      hi == lo : next byte n -> run of (n + 2) nibbles of value hi (2..257)."""
    nib, i = [], 0
    while len(nib) < size * 2:
        b = src[i]; i += 1
        hi, lo = b >> 4, b & 0xF
        if hi != lo:
            nib.append(hi); nib.append(lo)
        else:
            nib.extend([hi] * (src[i] + 2)); i += 1
    return _nibbles_to_bytes(nib, size), i


def _runs(nib):
    runs, k = [], 0
    while k < len(nib):
        j = k
        while j < len(nib) and nib[j] == nib[k]:
            j += 1
        runs.append((nib[k], j - k))
        k = j
    return runs


def rle1_encode(buf):
    out = bytearray()
    for v, r in _runs(_bytes_to_nibbles(buf)):
        while r:
            c = min(r, 16)
            out.append((v << 4) | (c - 1))
            r -= c
    return bytes(out)


def rle2_encode(buf):
    """Reproduces the original tool byte-for-byte (verified on all packs):
    a run never absorbs the final nibble unless it is exactly 2 long, and a
    lone final nibble v is emitted as literal (v, (v+1)&15) -- the second
    nibble lands past the buffer end and is ignored."""
    nib = _bytes_to_nibbles(buf)
    out, k, N = bytearray(), 0, len(nib)
    while k < N:
        v = nib[k]
        if k + 1 < N and nib[k + 1] == v:
            c = 2
            while k + c < N - 1 and nib[k + c] == v and c < 257:
                c += 1
            out += bytes((v * 0x11, c - 2))
            k += c
        else:
            nxt = nib[k + 1] if k + 1 < N else (v + 1) & 0xF
            out.append((v << 4) | nxt)
            k += 2
    return bytes(out)


# --------------------------------------------------------------------------
# Pack parsing / building

class Block:
    __slots__ = ("x", "y", "w", "h", "data", "length", "raw", "used")

    def __init__(self, x, y, w, h, data, length=None, raw=None):
        self.x, self.y, self.w, self.h = x, y, w, h
        self.data = data      # decompressed VRAM bytes (w*h*2)
        self.length = length  # block length field as stored
        self.raw = raw        # payload as stored (compressed for RLE images)

    def rect(self):
        return (self.x, self.y, self.w, self.h)


class Tim:
    def __init__(self, offset, magic, flags, clut, image):
        self.offset, self.magic, self.flags = offset, magic, flags
        self.clut, self.image = clut, image
        self.orig = None       # original record bytes (set by parse_pack)
        self._orig_key = None

    def key(self):
        c, i = self.clut, self.image
        return (self.magic, self.flags, c and (c.rect(), bytes(c.data)),
                i.rect(), bytes(i.data))

    def unchanged(self):
        return self.orig is not None and self.key() == self._orig_key

    @property
    def overrun(self):
        """Bytes the RLE stream reads past its own block (RLE1 quirk)."""
        i = self.image
        return max(0, (i.used or 0) - (i.length - 12))

    @property
    def pmode(self):
        return self.flags & 0xF

    @property
    def bpp(self):
        return {0: 4, 1: 8, 2: 16, 3: 24}[self.pmode & 3]

    def __repr__(self):
        c = self.clut.rect() if self.clut else None
        return (f"Tim(@{self.offset:#x} magic={self.magic:#x} pmode={self.pmode} "
                f"clut={c} img={self.image.rect()})")


def _read_block(d, p):
    L, x, y, w, h = struct.unpack_from("<I4H", d, p)
    return L, x, y, w, h, bytes(d[p + 12:p + L])


def parse_pack(d, strict=True):
    """Walk the chain exactly like 0x80068D10. Returns (tims, end_offset)."""
    tims, p = [], 0
    while p + 8 <= len(d):
        magic, flags = struct.unpack_from("<II", d, p)
        if magic not in MAGICS:
            break
        pm = flags & 0xF
        ok = (pm in (2, 8, 9)) if magic == MAGIC_TIM else (pm == 8)
        if not ok:
            if strict:
                raise ValueError(f"illegal pmode {flags:#x} at {p:#x}")
            break
        start, p = p, p + 8
        clut = None
        if pm & 8:
            L, x, y, w, h, raw = _read_block(d, p)
            clut = Block(x, y, w, h, raw[:w * h * 2], L, raw)
            p += L & ~3
        L, x, y, w, h, raw = _read_block(d, p)
        size = w * h * 2
        used = None
        if magic == MAGIC_TIM:
            data = raw[:size]
        else:
            # The game decodes straight from the pack and only checks the
            # output size, so a stream may run into the following bytes.
            dec = rle1_decode if magic == MAGIC_RLE1 else rle2_decode
            data, used = dec(memoryview(d)[p + 12:], size)
        img = Block(x, y, w, h, data, L, raw)
        img.used = used
        p += L & ~3
        t = Tim(start, magic, flags, clut, img)
        t.orig = bytes(d[start:p])
        if t.overrun:
            t.orig_follow = bytes(d[p:p + t.overrun])
        t._orig_key = t.key()
        tims.append(t)
    return tims, p


def build_tim(t, magic=None):
    """Serialize one record. Re-encodes RLE images from t.image.data."""
    magic = t.magic if magic is None else magic
    out = bytearray(struct.pack("<II", magic, t.flags))
    if t.flags & 8:
        c = t.clut
        out += struct.pack("<I4H", 12 + len(c.data), c.x, c.y, c.w, c.h) + c.data
    i = t.image
    if magic == MAGIC_TIM:
        payload = i.data
    elif magic == MAGIC_RLE1:
        payload = rle1_encode(i.data)
    else:
        payload = rle2_encode(i.data)
    L = 12 + len(payload)
    pad = (-L) & 3
    out += struct.pack("<I4H", L + pad, i.x, i.y, i.w, i.h) + payload + b"\0" * pad
    return bytes(out)


def build_pack(tims, total_size=None, keep_original=True, tail=b"\0" * 4):
    """Serialize a pack. Unchanged records are emitted verbatim (byte-identical
    rebuild); changed ones are re-encoded. A verbatim RLE1 record whose stream
    overruns into the next record is re-encoded (self-contained, same pixels)
    if the bytes that follow it changed."""
    recs = [t.orig if keep_original and t.unchanged() else build_tim(t) for t in tims]
    while True:
        out = b"".join(recs) + tail  # tail must start with a non-magic word
        if total_size is not None and len(out) < total_size:
            out += b"\0" * (total_size - len(out))
        pos, redo = 0, False
        for n, t in enumerate(tims):
            pos += len(recs[n])
            k = t.overrun
            if k and recs[n] is t.orig:
                want = t.orig_follow if hasattr(t, "orig_follow") else None
                if want is None or out[pos:pos + k] != want:
                    recs[n] = build_tim(t)
                    redo = True
        if not redo:
            break
    if total_size is not None and len(out) > total_size:
        trimmed = out.rstrip(b"\0")
        if len(trimmed) + 4 > total_size:
            raise ValueError(f"pack {len(trimmed) + 4} > {total_size} bytes")
        out = out[:total_size]
    return out


def rebuild_member(orig, tims):
    """Re-serialize `tims` into a member the same size as `orig`, keeping
    whatever followed the original chain (non-zero in members 0x0F, 0x54)."""
    _, end = parse_pack(orig)
    return build_pack(tims, len(orig), tail=bytes(orig[end:]))


# --------------------------------------------------------------------------
# VRAM / image rendering

def bgr555_to_rgba(px):
    px = np.asarray(px, np.uint16)
    r = (px & 31) << 3
    g = ((px >> 5) & 31) << 3
    b = ((px >> 10) & 31) << 3
    a = np.where(px == 0, 0, 255)
    return np.stack([r | r >> 5, g | g >> 5, b | b >> 5, a], -1).astype(np.uint8)


def vram_of(tims, vram=None):
    if vram is None:
        vram = np.zeros((512, 1024), np.uint16)
    for t in tims:
        for b in (t.clut, t.image):
            if b is None:
                continue
            a = np.frombuffer(b.data, "<u2")[:b.w * b.h].reshape(b.h, b.w)
            # GPU VRAM transfers wrap (x & 1023, y & 511); a few records rely on it
            ys = (b.y + np.arange(b.h)) & 511
            xs = (b.x + np.arange(b.w)) & 1023
            vram[np.ix_(ys, xs)] = a
    return vram


def tim_rgba(t, clut_row=0):
    i = t.image
    raw = np.frombuffer(i.data, np.uint8)
    if t.pmode & 3 == 2:
        return bgr555_to_rgba(np.frombuffer(i.data, "<u2").reshape(i.h, i.w))
    clut = np.frombuffer(t.clut.data, "<u2").reshape(t.clut.h, t.clut.w)
    pal = clut[min(clut_row, t.clut.h - 1)]
    if t.pmode & 3 == 0:  # 4bpp: low nibble = left pixel
        idx = np.empty(raw.size * 2, np.uint8)
        idx[0::2] = raw & 0xF
        idx[1::2] = raw >> 4
        idx = idx.reshape(i.h, i.w * 4)
    else:
        idx = raw.reshape(i.h, i.w * 2)
    return bgr555_to_rgba(pal[idx])


def save_png(rgba, path, scale=1):
    from PIL import Image
    im = Image.fromarray(rgba, "RGBA")
    if scale != 1:
        im = im.resize((im.width * scale, im.height * scale), Image.NEAREST)
    im.save(path)


def set_from_rgba(t, rgba, clut_row=0):
    """Replace a texture's pixels from an RGBA array of its size. Paletted
    textures are mapped to the nearest colour of the existing CLUT row
    (alpha 0 -> a CLUT entry equal to 0x0000 if present). CLUT is kept."""
    i = t.image
    rgba = np.asarray(rgba, np.uint8)
    r, g, b, a = [rgba[..., k].astype(np.int32) for k in range(4)]
    px = ((r >> 3) | ((g >> 3) << 5) | ((b >> 3) << 10)).astype(np.uint16)
    px[(a == 0)] = 0
    px[(a != 0) & (px == 0)] = 0x8000  # opaque black needs STP set
    if t.pmode & 3 == 2:
        assert px.shape == (i.h, i.w)
        i.data = px.astype("<u2").tobytes()
        return
    pal = np.frombuffer(t.clut.data, "<u2").reshape(t.clut.h, t.clut.w)[clut_row]
    pc = bgr555_to_rgba(pal).astype(np.int32)
    src = bgr555_to_rgba(px).astype(np.int32)
    d2 = ((src[..., None, :3] - pc[None, None, :, :3]) ** 2).sum(-1)
    d2 += np.where((src[..., None, 3] == 0) != (pc[None, None, :, 3] == 0), 1 << 20, 0)
    idx = d2.argmin(-1).astype(np.uint8)
    if t.pmode & 3 == 0:
        assert idx.shape == (i.h, i.w * 4)
        i.data = (idx[:, 0::2] | (idx[:, 1::2] << 4)).astype(np.uint8).tobytes()
    else:
        assert idx.shape == (i.h, i.w * 2)
        i.data = idx.tobytes()


# --------------------------------------------------------------------------
# CLI

def _member(i):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import aelib
    return aelib.member(i)


def dump(idx, outdir):
    d = _member(idx)
    tims, end = parse_pack(d)
    os.makedirs(outdir, exist_ok=True)
    for n, t in enumerate(tims):
        i = t.image
        name = f"{n:03d}_{t.bpp}bpp_x{i.x}_y{i.y}" + ("_rle%d" % (t.magic >> 16) if t.magic != MAGIC_TIM else "")
        save_png(tim_rgba(t), os.path.join(outdir, name + ".png"))
    vram = vram_of(tims)
    save_png(bgr555_to_rgba(vram) | np.array([0, 0, 0, 255], np.uint8), os.path.join(outdir, "vram.png"))
    vram.astype("<u2").tofile(os.path.join(outdir, "vram.bin"))  # raw 1024x512 LE16
    with open(os.path.join(outdir, "index.txt"), "w") as f:
        for n, t in enumerate(tims):
            f.write(f"{n:03d} {t!r}\n")
        f.write(f"end {end:#x} of {len(d):#x}\n")
    print(f"member {idx:#x}: {len(tims)} TIMs, chain ends at {end:#x}/{len(d):#x} -> {outdir}")


def roundtrip(idx):
    """1) decode(encode(x)) == x for every texture; 2) stream byte-identity of
    the encoder vs. the original; 3) verbatim rebuild == member; 4) full
    re-encode gives an identical VRAM image."""
    d = _member(idx)
    tims, end = parse_pack(d)
    same_stream = 0
    for t in tims:
        enc = build_tim(t)
        t2 = parse_pack(enc + b"\0" * 8)[0][0]
        assert t2.image.data == t.image.data, t
        assert t.clut is None or t2.clut.data == t.clut.data, t
        i = t.image
        if t.magic == MAGIC_TIM:
            same_stream += i.raw[:len(i.data)] == i.data
        else:
            e = (rle1_encode if t.magic == MAGIC_RLE1 else rle2_encode)(i.data)
            same_stream += e == bytes(d[t.offset + len(t.orig) - i.length + 12:][:i.used])
    verbatim = rebuild_member(d, tims) == d
    full = build_pack(tims, None, keep_original=False)
    vram_ok = np.array_equal(vram_of(parse_pack(full)[0]), vram_of(tims))
    print(f"member {idx:#x}: {len(tims)} TIMs; encoder stream identical "
          f"{same_stream}/{len(tims)}; verbatim rebuild identical={verbatim}; "
          f"full re-encode {len(full)}/{end} bytes, VRAM identical={vram_ok}")
    return verbatim and vram_ok


def classify(d):
    m = struct.unpack_from("<I", d, 0)[0]
    if m not in MAGICS:
        if d[:4] == b"SShd":
            return "sound bank (SShd)"
        return None
    try:
        tims, end = parse_pack(d)
    except Exception as e:  # noqa
        return f"TIM-like, parse error: {e}"
    if not tims:
        return None
    kinds = sorted({t.magic >> 16 for t in tims})
    modes = sorted({t.pmode for t in tims})
    tail = "zero" if not any(d[end:]) else "DATA"
    return f"{len(tims)} TIMs, kinds={kinds}, pmodes={modes}, end={end:#x}, tail={tail}"


def survey():
    for i in range(0x14B):
        c = classify(_member(i))
        print(f"{i:#05x} {len(_member(i)):8d} {c or '-'}")


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a or a[0] == "survey":
        survey()
    elif a[0] == "dump":
        idx = int(a[1], 16)
        dump(idx, a[2] if len(a) > 2 else f"tex_{idx:03x}")
    elif a[0] == "replace":  # replace <member-hex> <tim#> <png> <out.bin>
        from PIL import Image
        idx = int(a[1], 16)
        d = _member(idx)
        tims, _ = parse_pack(d)
        set_from_rgba(tims[int(a[2])], np.asarray(Image.open(a[3]).convert("RGBA")))
        open(a[4], "wb").write(rebuild_member(d, tims))
        print(f"wrote {a[4]} ({len(d)} bytes)")
    elif a[0] == "roundtrip":
        if a[1:] == ["all"]:
            ids = [i for i in range(0x14B) if struct.unpack_from("<I", _member(i))[0]
                   in MAGICS and i != 0x0D]
        else:
            ids = [int(x, 16) for x in a[1:]] or [0x60]
        ok = all([roundtrip(i) for i in ids])
        sys.exit(0 if ok else 1)
