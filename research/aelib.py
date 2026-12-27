"""Research helpers for Ape Escape (USA, SCUS-94423).

Read-only access to the user's original disc image. Nothing here writes to the
source image. Confirmed facts are documented in docs/re/*.md.
"""
import functools
import os
import struct

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "Ape Escape (USA)", "Ape Escape (USA)", "Ape Escape (USA).bin")
RAW = 2352
USER = 2048

EXE_LOAD = 0x80010000  # t_addr from PS-X EXE header
HED_LBA = 355
DAT_LBA = 356           # KKIIDDZZ.DAT; BNS (LBA 29028) is physically adjacent
STR_FIRST = 0x1C0       # HED indices >= this hold absolute LBAs (FMV streams)

_f = open(BIN, "rb")


def raw_sector(lba):
    _f.seek(lba * RAW)
    return _f.read(RAW)


def sector(lba):
    """Mode 2 Form 1 user data (2048 bytes)."""
    return raw_sector(lba)[24:24 + USER]


def read(lba, size):
    n = (size + USER - 1) // USER
    return b"".join(sector(lba + i) for i in range(n))[:size]


def iso_files():
    """Return [(path, lba, size, xa_attr)] from the ISO9660 tree."""
    pvd = sector(16)
    assert pvd[1:6] == b"CD001"
    out = []

    def walk(lba, size, path):
        data = read(lba, size)
        i = 0
        while i < len(data):
            ln = data[i]
            if ln == 0:
                i = (i // USER + 1) * USER
                continue
            rec = data[i:i + ln]
            elba, esz = struct.unpack_from("<I", rec, 2)[0], struct.unpack_from("<I", rec, 10)[0]
            flags, nl = rec[25], rec[32]
            name = rec[33:33 + nl]
            su = rec[33 + nl + ((nl + 1) % 2):]
            xa = struct.unpack(">H", su[4:6])[0] if len(su) >= 14 and su[6:8] == b"XA" else None
            if name not in (b"\x00", b"\x01"):
                n = name.decode()
                if flags & 2:
                    walk(elba, esz, path + n + "/")
                else:
                    out.append((path + n, elba, esz, xa))
            i += ln

    root = pvd[156:190]
    walk(struct.unpack_from("<I", root, 2)[0], struct.unpack_from("<I", root, 10)[0], "/")
    return out


@functools.lru_cache(None)
def exe():
    return read(24, 677888)


def a2o(addr):
    return addr - EXE_LOAD + 0x800


def u32(addr):
    return struct.unpack_from("<I", exe(), a2o(addr))[0]


@functools.lru_cache(None)
def hed():
    h = read(HED_LBA, 2048)
    return list(struct.unpack("<512I", h))


def member_extent(i):
    v = hed()[i]
    off, n = v & 0xFFFFF, v >> 20
    return (off if i >= STR_FIRST else DAT_LBA + off), n


@functools.lru_cache(None)
def member(i):
    lba, n = member_extent(i)
    return read(lba, n * USER)


def disasm(code, base, count=None):
    import capstone
    md = capstone.Cs(capstone.CS_ARCH_MIPS, capstone.CS_MODE_MIPS32 + capstone.CS_MODE_LITTLE_ENDIAN)
    out = []
    for ins in md.disasm(code, base):
        out.append(f"{ins.address:08x}: {ins.mnemonic:8s} {ins.op_str}")
        if count and len(out) >= count:
            break
    return out


def exe_disasm(addr, count=40):
    o = a2o(addr)
    return disasm(exe()[o:o + count * 4], addr, count)
