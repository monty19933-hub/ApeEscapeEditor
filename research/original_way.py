"""Finds a way on foot through a room with its original layout, from the triangles one can stand on and bump into.

    python research/original_way.py <area hex> x,y,z x,y,z      (y as in the game: up is negative)
"""
import heapq
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aelib  # noqa: E402
import level  # noqa: E402

CELL, UP, BODY = 128, 420, 300      # a double jump gets about 500 up; Spike is about 400 tall


def grid(area, without=()):
    """floors[(cx, cz)] = heights one can stand on; walls[(cx, cz)] = (low, high) of what stands in the way."""
    L = level.parse_level(aelib.member(level.level_member(area))); floors, walls = {}, {}
    loose = L['geometry']['coll_blockC']['records']; loose[:] = [v for i, v in enumerate(loose) if v['attr'] != 0x4006 and i not in without]      # 0x4006: swinging doors
    for tri, _ in level.collision_tris(L, step=128):
        P = np.array(tri, float); n = np.cross(P[1] - P[0], P[2] - P[0]); ln = np.linalg.norm(n)
        if ln == 0:
            continue
        flat = abs(n[1]) / ln > 0.6; lo, hi = P.min(0), P.max(0)
        for cx in range(int(lo[0] // CELL), int(hi[0] // CELL) + 1):
            for cz in range(int(lo[2] // CELL), int(hi[2] // CELL) + 1):
                x, z = (cx + .5) * CELL, (cz + .5) * CELL
                if flat:
                    a, b, c = P[:, [0, 2]]; d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
                    if d == 0:
                        continue
                    u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (z - a[1])) / d; v = ((b[0] - a[0]) * (z - a[1]) - (x - a[0]) * (b[1] - a[1])) / d
                    if u < -.01 or v < -.01 or u + v > 1.01:
                        continue
                    floors.setdefault((cx, cz), set()).add(round(-(P[0][1] + u * (P[1][1] - P[0][1]) + v * (P[2][1] - P[0][1]))))
                else:
                    walls.setdefault((cx, cz), []).append((-hi[1], -lo[1]))
    return floors, walls


def way(area, start, goal, up=UP, without=()):
    floors, walls = grid(area, without)
    def free(c, h):
        return not any(lo < h + BODY and hi > h + up for lo, hi in walls.get(c, ())) and not any(h + 40 < f < h + BODY for f in floors.get(c, ()))
    def near(p):
        c = min((c for c in floors for h in floors[c] if abs(h + p[1]) < 200), key=lambda c: math.hypot((c[0] + .5) * CELL - p[0], (c[1] + .5) * CELL - p[2]))
        return (*c, min(floors[c], key=lambda h: abs(h + p[1])))
    a, b = near(start), near(goal); best = {a: 0}; came = {}; q = [(0, a)]
    while q:
        d, n = heapq.heappop(q)
        if n == b:
            break
        if d > best[n]:
            continue
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = (n[0] + dx, n[1] + dz)
                if dx == dz == 0 or dx and dz and ((n[0] + dx, n[1]) not in floors or (n[0], n[1] + dz) not in floors):
                    continue
                for h in floors.get(c, ()):
                    if h - n[2] > up or not free(c, max(h, n[2])):
                        continue
                    edge = sum((c[0] + i, c[1] + j) not in floors or not free((c[0] + i, c[1] + j), h) for i in (-1, 0, 1) for j in (-1, 0, 1))
                    w = d + math.hypot(dx, dz) * (1 + .4 * edge) + (6 if h - n[2] > 100 else 0) + (4 if n[2] - h > 300 else 0); m = (*c, h)
                    if w < best.get(m, 1e18):
                        best[m] = w; came[m] = n; heapq.heappush(q, (w, m))
    if b not in came and a != b:
        reach = min(best, key=lambda m: math.hypot(m[0] - b[0], m[1] - b[1]) + abs(m[2] - b[2]) / 100)
        return None, [round((reach[0] + .5) * CELL), -reach[2], round((reach[1] + .5) * CELL)], len(best)
    path = [b]
    while path[-1] != a:
        path.append(came[path[-1]])
    path.reverse(); pts = [((c[0] + .5) * CELL, -c[2], (c[1] + .5) * CELL) for c in path]
    out = [pts[0]]                                   # only corners and steps
    for p, q, r in zip(pts, pts[1:], pts[2:]):
        if (round(q[0] - p[0]), round(q[2] - p[2])) != (round(r[0] - q[0]), round(r[2] - q[2])) or abs(q[1] - p[1]) > 60 or abs(r[1] - q[1]) > 60:
            out.append(q)
    return [tuple(round(v) for v in p) for p in out + [pts[-1]]], None, len(best)


if __name__ == '__main__':
    p = lambda s: tuple(float(v) for v in s.split(','))
    w, reach, n = way(int(sys.argv[1], 16), p(sys.argv[2]), p(sys.argv[3]), int(sys.argv[4]) if len(sys.argv) > 4 else UP)
    print(n, 'places can be reached;', 'nearest to the goal' if w is None else 'way', reach or w)
