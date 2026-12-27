"""Catches every monkey of every room of a random game and looks whether the game goes on afterwards.

catch_all.py <cue> <map.json of play_game.py> <pictures dir> <part> <parts> <monkeys.json: room in hex -> how many> [rooms, hex, comma separated]

Rooms can wait for the last monkey: gates open and a camera scene plays while Spike stands still. A scene that is
missing never ends (found in room 0x2D). Here he is put near each monkey and hunts it from there. Every room
is a start of its own: after a jump from another level the game has no monkeys in the room.
"""
import sys, json, os, time, math, traceback
import emu, gameplay as G, play_game as P

LOCK = 0x800F4450
cue, rooms, out, part, parts = sys.argv[1], json.load(open(sys.argv[2])), sys.argv[3], int(sys.argv[4]), int(sys.argv[5])
there = {int(k, 16): n for k, n in json.load(open(sys.argv[6])).items()}
only = [int(x, 16) for x in sys.argv[7].split(',')] if len(sys.argv) > 7 else None
todo = [int(a) for a, d in sorted(rooms.items(), key=lambda q: int(q[0])) if int(a) not in P.RACES and (only is None or int(a) in only) and there.get(int(a), 0)][part::parts]
os.makedirs(out, exist_ok=True)


def room(p, a):
    e = p.e; e.boot_to_gameplay(a, timeout=60)
    e.wait_frames(60, stall=20); G.dismiss_dialogs(e, 20)
    e.write_mem(0x800F44D8, b'\x63\0')          # never enough: the level is not to end
    caught = 0; tries = 0; scene = 0; pics = 0
    mine = [m for m in G.monkeys(e) if m['state'] not in (2, 3)]; left = {m['index'] for m in mine}
    while left and tries < len(mine) * 4:
        i = sorted(left)[tries % len(left)]; tries += 1
        before = p.caught
        p.settle('the room', lambda: p.mode in P.PLAYING and not G.dialog_open(e), 20)
        if p.area != a:
            break
        try:
            p.exact(True); p.ready(); p.steer = G.Steer(e)
            m = G.monkeys(e)[i]['pos']; cell = p.rooms[a].nearest(m)
            if cell is not None:
                x, _, z = p.rooms[a].mid(cell); G.teleport(e, int(x), int(m[1] - 60), int(z)); e.ticks(10)
            p.hunt(i, a, 14)
        except TimeoutError:
            pass            # the game shows the catch: its main loop stands still
        p.exact(False); e.wait_frames(90, stall=20)
        for _ in range(40):
            if e.r16(LOCK) == 7:
                scene += 1
                if pics < 2:
                    pics += 1; p.pic(f'{a:02x} scene')
            if p.mode in P.PLAYING and not e.r16(LOCK):
                break
            if G.dialog_open(e) and e.r16(LOCK) != 7:
                G.dismiss_dialogs(e, 4)
            e.wait_frames(10, stall=20)
        if p.area != a:
            return f'left for {p.area:02x}', caught, len(mine), scene
        caught += p.caught > before
        left = {m['index'] for m in G.monkeys(e) if m['state'] not in (2, 3)} & left
        if e.r16(LOCK) == 7:
            break
    # A net swung over an edge costs a life, and a last catch may still be shown; that is not what is asked here.
    for _ in range(4):
        p.settle('the room again', lambda: p.mode in P.PLAYING and not G.dialog_open(e), 30); e.wait_frames(120, stall=20)
        at = G.player_pos(e); moved = 0
        for x, y in ((128, 0), (255, 128), (128, 255), (0, 128)):
            G.set_sticks(e, x, y); e.wait_frames(20, stall=20); q = G.player_pos(e); moved = max(moved, math.hypot(q[0] - at[0], q[2] - at[2]))
        G.set_sticks(e)
        if moved > 60:
            break
    G.set_sticks(e); p.pic(f'{a:02x} after')
    caught = max(caught, p.caught)
    return 'walks on' if moved > 60 and not e.r16(LOCK) else f'STANDS STILL (lock {e.r16(LOCK)}, mode {p.mode}, moved {moved:.0f}, at {[round(v) for v in at]})', caught, len(mine), scene


bad = []; pics = []; t0 = time.time()
for a in todo:
    for again in range(2):
        p = P.Player(cue, rooms, out, 3600); p.pics = pics
        try:
            r = room(p, a)
            print(f'{a:02x}', r[0], 'caught', r[1], 'of', there[a], '' if r[2] == there[a] else f'(only {r[2]} there)', 'scene' if r[3] else '', round(time.time() - t0), flush=True)
            if r[0] != 'walks on' or r[1] < there[a]:
                bad.append(f'{a:02x}')
            break
        except Exception as x:
            at = [f'{f.name}:{f.lineno}' for f in traceback.extract_tb(x.__traceback__)][-6:]
            try:
                l0, v0 = p.e.r32(emu.LOOPS), p.e.vcount(); time.sleep(4)
                now = f'area {p.area:02x} mode {p.mode} lock {p.e.r16(LOCK)} caught {p.caught} loops +{p.e.r32(emu.LOOPS) - l0} pictures +{p.e.vcount() - v0}'
                open(f'{out}/stop-{a:02x}-{again}.ram', 'wb').write(bytes(p.e.read_mem(0x80000000, 0x200000)))
            except Exception as y:
                now = repr(y)[:80]
            print(f'{a:02x}', repr(x)[:120], at, now, flush=True)
        finally:
            pics = p.pics; p.e.quit()
p.sheet(f'catch-{part}')
print('ROOMS', len(todo), 'to look at', bad)
