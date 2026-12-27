"""Lets Spike walk whole ways in the running game, to see that a place can be reached on foot.

walk_ways.py <cue> <ways.json> <part> <parts> <pictures dir>
ways.json: [{"area": 1, "index": 0, "way": [[x, y, z], ...], "up": highest step, "len": length}]

"exit": area (optional): the last point is a way out, which has to lead to that room.

He is put on the first point and has to walk and jump to the last. After a mishap (an enemy, a slip off a
narrow ledge) he starts again from the point before, up to four times.
"""
import sys, json, time, math, struct, os
import emu, gameplay as G

cue=sys.argv[1]; ways=json.load(open(sys.argv[2]))[int(sys.argv[3])::int(sys.argv[4])]; os.makedirs(sys.argv[5],exist_ok=True)
e=emu.launch(cue); first=True; room=None; t0=time.time(); good=0; ran=0
def alive_again(low):
    # After a fall the game takes a life and starts again at the way in: moving Spike before that is undone.
    if G.player_pos(e)[1]<low+700 and struct.unpack('<h',e.read_mem(0x800EC2C8,2))[0]>0: return False
    for _ in range(60):
        e.wait_frames(10,stall=15); y=G.player_pos(e)[1]
        if y<low+300 and struct.unpack('<h',e.read_mem(0x800EC2C8,2))[0]>0: break
    e.wait_frames(60,stall=15); arrived(); return True
def arrived():
    # He walks into a room by himself: moving him before he stands still is undone, or he goes on from there.
    same=0; p=None
    for _ in range(150):
        e.wait_frames(6,stall=15); q=G.player_pos(e); mode=e.r16(0x800F447C)&0xff
        same=same+1 if q==p and mode==3 else 0; p=q
        if same>=6: return
        if G.dialog_open(e): G.dismiss_dialogs(e)
last=None
# Exact steps: how he walks must not depend on how busy the computer is. Not while the game starts or changes rooms.
still_game=None
def exact(on):
    global still_game
    if on and not still_game: still_game=e.frozen(); still_game.__enter__()
    if not on and still_game: still_game.__exit__(None,None,None); still_game=None
    e.exact=on
# How near a point counts as reached. Turning 170 early walks off bridges of one cell (256 to each side).
CORNER=float(os.environ.get("WALK_CORNER","100"))
def leg(w,p,q):
    global last
    at=G.player_pos(e); still=0; jump=False; low=max(p[1],q[1])
    # Steps of two passes of the main loop each; long straight stretches take longer.
    for n in range(110+int(math.hypot(q[0]-p[0],q[2]-p[2])/12)):
        if n%6==5 and e.r16(emu.AREA_ID)!=room: return None
        if n%12==0: e.write_mem(0x800EC2C8,struct.pack('<h',5)); e.write_mem(G.LIVES,struct.pack('<H',9)); G.dialog_open(e) and G.dismiss_dialogs(e)
        if at[1]>low+700: return None if e.r16(emu.AREA_ID)!=room else False
        if at[1]<low+150: last=tuple(round(v) for v in at)
        near=math.hypot(q[0]-at[0],q[2]-at[2])
        if near<CORNER and abs(at[1]-q[1])<230: return True
        # Only when a wall stops him: a jump on a slope carries him over the ledge above it.
        # Between two jumps the button has to be let go, or the game sees only one.
        jump=still>2 and n>3 and not jump
        if jump: e.set_buttons(emu.BUTTONS['R1'])
        at,d=w.step(q[0]-at[0],q[2]-at[2],frames=24 if jump else 4,mag=1.0 if near>350 else 0.85); e.set_buttons(0)
        # Sliding along a wall is no progress either.
        still=still+1 if near-math.hypot(q[0]-at[0],q[2]-at[2])<10 else 0
        if still>8: w.off*=0.5
    return False
try:
    for w in ways:
        a,i,way=w['area'],w['index'],w['way']; t=f'{a:02x}:{i}'
        exact(False)
        try:
            if first: e.boot_to_gameplay(a,timeout=60)
            elif a!=room: emu.warp_to_area(e,a,timeout=30)
            first=False; room=a; e.wait_frames(20,stall=8); arrived(); exact(True)
        except Exception as x: print(t,'LOAD',x,flush=True); room=None; continue
        ran+=1; k=0; tries=0; far=0
        out=w.get('exit'); left=False
        G.teleport(e,way[0][0],way[0][1]-40,way[0][2]); e.wait_frames(30,stall=8); s=G.Steer(e)
        while k<len(way)-1 and tries<4:
            r=leg(s,way[k],way[k+1])
            if r is None: left=True; break
            if r: k+=1; far=max(far,k); continue
            # A mishap (an enemy, a slip): again from the point before.
            tries+=1; G.set_sticks(e); at=tuple(round(v) for v in G.player_pos(e)); fell=alive_again(max(q[1] for q in way)); print(f'  {t} {"fell" if fell else "stuck"} on the way to point {k+1}, last at {last}',flush=True); G.teleport(e,way[k][0],way[k][1]-40,way[k][2]); e.wait_frames(25,stall=8); s=G.Steer(e)
        G.set_sticks(e); ok=k==len(way)-1 and not left
        if out is not None:
            for _ in range(120):
                if e.r16(emu.AREA_ID)!=a: break
                e.wait_frames(6,stall=15)
            now=e.r16(emu.AREA_ID); ok=now==out; at=f'now in {now:02x}, wanted {out:02x}'; room=None
            if ok: e.wait_frames(120,stall=15); at=f'arrived in {now:02x} at {[round(v) for v in G.player_pos(e)]}'
        good+=ok; e.wait_frames(10,stall=8)
        try: e.screenshot(f'{sys.argv[5]}/{a:02x}-{i}.png')
        except Exception as x: print(x)
        print(t,f"up {w['up']} len {w['len']}",f'REACHED {at if out is not None else ""}' if ok else f'STOPPED {at}' if left or k==len(way)-1 else f'STOPPED before point {k+1} of {len(way)-1}: at {at}, {way[k]} -> {way[k+1]}',f'retries {tries}',flush=True)
finally: e.quit()
print('DONE',good,'of',ran,round(time.time()-t0))
