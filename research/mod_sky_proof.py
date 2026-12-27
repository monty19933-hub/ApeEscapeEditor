"""Phase 3 proof: replace area 3's sky texture (pack member 0x60, record 2,
8bpp 128x128 at VRAM 576,0) with yellow/red diagonal stripes + new CLUT."""
import sys, numpy as np
import aelib, textures as T

out = sys.argv[1]
orig = aelib.member(0x60)
tims, _ = T.parse_pack(orig)
t = tims[2]
assert (t.image.x, t.image.y, t.image.w, t.image.h) == (576, 0, 64, 128) and t.pmode == 9
pal = np.zeros(256, np.uint16)
def c(r, g, b): return (r >> 3) | ((g >> 3) << 5) | ((b >> 3) << 10)
pal[1] = c(255, 210, 63)   # banana yellow
pal[2] = c(255, 77, 94)    # siren red
pal[0] = c(255, 210, 63) | 0x8000
t.clut.data = pal.astype('<u2').tobytes()
h, w = 128, 128
yy, xx = np.mgrid[0:h, 0:w]
idx = np.where(((xx + yy) // 16) % 2 == 0, 1, 2).astype(np.uint8)
t.image.data = idx.tobytes()
new = T.rebuild_member(orig, tims)
assert len(new) <= len(orig), (len(new), len(orig))
# verify decode
t2 = T.parse_pack(new)[0][2]
assert t2.image.data == idx.tobytes()
open(out, 'wb').write(new)
print('wrote', out, len(new), 'bytes (orig', len(orig), ')')
