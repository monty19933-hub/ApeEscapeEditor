"""Plays a mixed game (Randomizer): the levels keep their original land, so the player finds its way with ways.mts.

    node_modules/.bin/tsx research/ways.mts rooms <disc.bin> > rooms.json
    python research/play_mix.py <cue> rooms.json <pictures dir> --level <stage hex> [--minutes N] [--own GADGETS hex] [--from room]
    python research/play_mix.py <cue> rooms.json <pictures dir> --chain [--all] [--courses courses.json] [--minutes N]

--level plays one level by itself, --chain the whole game from New Game on (play_game.py, with the player of mix_player.py).
"""
import json
import os
import signal
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import play_game  # noqa: E402
from mix_player import Mixed  # noqa: E402


def one(cue, rooms, out, stage, minutes, own, first):
    p = Mixed(cue, rooms, out, minutes * 60); p.bosses = []; p.blocked = {}; ok = False; t0 = time.time()
    try:
        p.e.boot_to_gameplay(first or min(int(a) for a, r in rooms.items() if r['stage'] == stage), timeout=60)
        if own is not None:                       # what a player owns by then: a bit for each training behind him
            bits = p.e.read_mem(play_game.TRAINED_BIT, 7); p.e.w32(play_game.TRAINED, own)
            p.e.w32(play_game.GADGETS, p.e.r32(play_game.GADGETS) | sum(g for g, b in zip(play_game.GADGET_OF, bits) if own >> b & 1))
            p.say('gadgets', hex(p.e.r32(play_game.GADGETS)))
        ok = p.level(stage)
    except (play_game.Stop, TimeoutError, RuntimeError, OSError) as x:
        p.say('STOPPED:', repr(x)[:200], 'area', hex(p.area) if p.e.proc.poll() is None else '-', 'caught', p.caught if p.e.proc.poll() is None else '-')
    finally:
        try:
            p.exact(False); p.pic('end')
        except Exception:
            pass
        p.e.quit(); p.ways.close(); p.sheet(f'level-{stage:02x}')
    print(f'LEVEL {stage:02x} {"done" if ok else "NOT DONE"} netted {p.netted} helped {p.helped} {p.helps} swings {p.swings} lives lost {p.deaths}, {time.time() - t0:.0f} s; no way to {sorted(p.blocked)}', flush=True)


def stopped(*_):
    raise play_game.Stop('told to stop')          # so that the emulator is closed properly


def main():
    signal.signal(signal.SIGTERM, stopped)
    a = sys.argv[1:]; opt = lambda n, d, b=0: int(a[a.index(n) + 1], b) if n in a else d; os.makedirs(a[2], exist_ok=True); rooms = json.load(open(a[1]))
    if '--chain' in a:
        courses = json.load(open(a[a.index('--courses') + 1])) if '--courses' in a else {}
        return play_game.chain(a[0], rooms, a[2], opt('--minutes', 90), '--quick' in a, courses, '--all' in a, Mixed)
    one(a[0], rooms, a[2], opt('--level', 1, 16), opt('--minutes', 5), opt('--own', None, 16), opt('--from', None, 16))


if __name__ == '__main__':
    main()
