"""Can every monkey of a disc be caught? Spike is put right next to each one, room by room, and has to catch it himself.

    node_modules/.bin/tsx research/ways.mts rooms <disc.bin> > rooms.json
    python research/catch_mix.py <cue> rooms.json <out.json> [rooms, hex, or room:monkey,monkey ...]

It says nothing about the way to a monkey, only whether net, club, punch and slingback work on it once he is there. Run it on
the original as well: a monkey that gets away on both is hard for the script, one that only gets away on a mixed disc is a fault
(found that way: monkeys with alertness 0 that never woke up, docs/re/level-format.md §6.3).
"""
import json, math, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu, gameplay as G, play_game  # noqa: E402
from bosses import CLUB, NET, R1  # noqa: E402
from mix_player import Mixed  # noqa: E402

CAUGHT, NEEDED = 0x800F44B6, 0x800F44D8


def one(p, v, i, seconds=int(os.environ.get("CATCH_SECONDS", 40))):
    """Monkey i. Returns how it was caught, or None."""
    e = p.e; mk = lambda: G.monkeys(e)[i]; pos = lambda: mk()['pos']; gone = lambda: mk()['state'] in (2, 3) or p.caught > 0
    end = e.r32(emu.LOOPS) + seconds * 30; n = 0; how = 'net'
    while e.r32(emu.LOOPS) < end:
        if gone():
            return how
        if p.mode not in play_game.PLAYING or G.dialog_open(e):
            p.settle('the room', lambda: p.mode in play_game.PLAYING and not G.dialog_open(e), 12); v = p.room(); continue
        if v.saucer(i):
            how = 'saucer'; v.shoot_down(i); continue
        q = pos(); box = v.cased(q)
        if box:
            how = 'box'; g = v.ground(q, 250, 420, 300); G.teleport(e, *(lambda t: (t[0], t[1] - 40, t[2]))(min(g, key=lambda s: math.dist(s, q)) if g else (q[0] + 300, q[1], q[2]))); v.rest(6); v.at = G.player_pos(e); v.strike(q, 330); continue
        v.rest(3); q2 = pos(); u = [(b - a) / 3 for a, b in zip(q, q2)]; u = u if math.hypot(u[0], u[2]) < 90 else [0, 0, 0]
        a = n * math.pi / 2; q = [round(c + 7 * w) for c, w in zip(q2, u)]; still = math.hypot(u[0], u[2]) < 3
        club = still and n % 6 in (3, 4)                         # what it sits in or on may want a blow first
        low = (0, 0, 150, 260)[n // 4 % 4]                       # one that hangs somewhere has its place at its hands
        v.take(CLUB if club else NET); G.teleport(e, round(q[0] + 110 * math.sin(a)), q[1] - 20 + low, round(q[2] + 110 * math.cos(a)))
        v.tick(None, (q[0], 0, q[2]), n=5); p.swings += 1; n += 1
        for _ in range(9):
            if gone():
                return how
            v.rest(1)
        if n % 8 == 7 and not gone():                            # and once the way a player does it
            c = v.ground(pos(), 100, 500, 400)
            if c:
                t = min(c, key=lambda s: math.dist(s, pos())); G.teleport(e, t[0], t[1] - 40, t[2]); v.rest(6); v.at = G.player_pos(e); v.hunt(i, 8)
    return None


def room(cue, rooms, area, out, only=None):
    """All monkeys of a room, in one visit."""
    p = Mixed(cue, rooms, out, 900); p.bosses = []; p.blocked = {}; p.trained = []; p.kind = False; got = {}
    try:
        p.e.boot_to_gameplay(area, timeout=60, log=lambda *x: None); p.e.w32(play_game.GADGETS, 0xFF); v = p.room(); p.exact(True)
        for m in G.monkeys(p.e):
            if only and m['index'] not in only:
                continue
            p.e.write_mem(CAUGHT, b'\0\0'); p.e.write_mem(NEEDED, b'\x63\0');           # the level never ends
            w = one(p, v, m['index']); got[m['index']] = w
            if w is None:
                got[m['index']] = {'away': list(G.monkeys(p.e)[m['index']]['pos']), 'was': list(m['pos'])}; p.pic(f'{area:02x} {m["index"]}')
            p.settle('the catch', lambda: p.mode in play_game.PLAYING and not G.dialog_open(p.e) or p.area != area, 15)
            if p.area != area:
                got['left'] = f'{p.area:02x}'; break
            v = p.room(); p.exact(True)
    finally:
        p.e.quit(); p.ways.close(); p.sheet(f'catch-{area:02x}')
    return got


def main():
    cue, rooms, dest, *only = sys.argv[1:]; rooms = json.load(open(rooms)); out = os.path.splitext(dest)[0] + '-pics'; os.makedirs(out, exist_ok=True); all_ = json.load(open(dest)) if os.path.exists(dest) else {}
    for a, some in [(int(x.split(':')[0], 16), [int(i) for i in x.split(':')[1].split(',')] if ':' in x else None) for x in only] or [(int(a), None) for a, r in rooms.items() if r['monkeys']]:
        if f'{a:02x}' in all_:
            continue
        for _ in range(3):
            try:
                t = time.time(); got = room(cue, rooms, a, out, some); print(f'{a:02x} {time.time() - t:.0f} s', json.dumps(got), flush=True); all_[f'{a:02x}'] = got; json.dump(all_, open(dest, 'w'), indent=0); break
            except BaseException as x:                          # a start that failed by chance: again
                if isinstance(x, KeyboardInterrupt):
                    raise
                print(f'{a:02x} again: {x!r}'[:200], flush=True)


if __name__ == '__main__':
    main()
