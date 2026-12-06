/*
 * Puck Path engine: physics, course building and round checking.
 *
 * Used by the Daily Games page (games.html) AND by the scores server
 * (scores-api/src/index.js), so both run exactly the same code. That is what lets
 * the server replay a submitted round and confirm the score is real.
 *
 * For the replay to come out identical in every browser and on the server, this
 * file only uses + - * /, Math.sqrt, Math.floor, Math.min/max and integer bit
 * operations, which give the same results in every JavaScript engine. It never uses
 * Math.hypot, Math.sin, Math.cos or Math.atan2, which can differ in the last digit
 * between browsers. Shots are stored as velocities {vx, vy} for the same reason
 * (the page turns an aim angle into a velocity once, when the shot is taken).
 */
(function (root) {
  "use strict";

  // ---------- seeded random numbers (same as the rest of the Daily Games page)
  function hashStr(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
  }
  function rng(seedText) {
    let a = hashStr(seedText) >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pickOne = (r, arr) => arr[Math.floor(r() * arr.length)];
  const len = (x, y) => Math.sqrt(x * x + y * y);

  // ---------- physics, in rink units (the rink is 640 x 400)
  // VMAX: a full-power shot slides about 1,600 units (2.5 rink lengths), enough to bank
  // off several walls for a hole in one. At top speed the puck moves 3.6 units a step,
  // less than its radius, so it can't skip through even the thinnest wall (the net, 6).
  const PK = { W: 640, H: 400, R: 7, DECEL: 230, VMAX: 858, E: 0.72, DT: 1 / 240, STOP: 3, BOARD: 14 };
  const PK_LEG = 450;   // longest leg of a course's planned route (keeps courses the same size)
  const HOLES = 9;

  // circle (the puck) against a rectangle or a round cone: push out and bounce
  function collide(s, c) {
    let nx, ny;
    if (c.type === "rect") {
      const cx = Math.max(c.x, Math.min(s.x, c.x + c.w)), cy = Math.max(c.y, Math.min(s.y, c.y + c.h));
      const dx = s.x - cx, dy = s.y - cy, d = len(dx, dy);
      if (d >= PK.R) return false;
      if (d === 0) {   // centre inside the rectangle: leave by the nearest side
        const m = { l: s.x - c.x, r: c.x + c.w - s.x, t: s.y - c.y, b: c.y + c.h - s.y };
        const k = Object.keys(m).reduce((a, b) => m[a] <= m[b] ? a : b);
        nx = k === "l" ? -1 : k === "r" ? 1 : 0; ny = k === "t" ? -1 : k === "b" ? 1 : 0;
        if (k === "l") s.x = c.x - PK.R; else if (k === "r") s.x = c.x + c.w + PK.R;
        else if (k === "t") s.y = c.y - PK.R; else s.y = c.y + c.h + PK.R;
      } else {
        nx = dx / d; ny = dy / d;
        s.x = cx + nx * PK.R; s.y = cy + ny * PK.R;
      }
    } else {
      const dx = s.x - c.x, dy = s.y - c.y, d = len(dx, dy);
      if (d >= PK.R + c.r) return false;
      nx = d === 0 ? 1 : dx / d; ny = d === 0 ? 0 : dy / d;
      s.x = c.x + nx * (PK.R + c.r); s.y = c.y + ny * (PK.R + c.r);
    }
    const vn = s.vx * nx + s.vy * ny;
    if (vn < 0) { s.vx -= (1 + PK.E) * vn * nx; s.vy -= (1 + PK.E) * vn * ny; }
    return true;
  }
  const inGoal = (s, net) => s.x > net.inner.x && s.x < net.inner.x + net.inner.w && s.y > net.inner.y && s.y < net.inner.y + net.inner.h;

  // one physics step; returns "moving", "stopped" or "goal"
  function step(s, course) {
    const sp = len(s.vx, s.vy);
    if (sp <= PK.STOP) { s.vx = 0; s.vy = 0; return "stopped"; }
    const ns = Math.max(0, sp - PK.DECEL * PK.DT);
    s.vx *= ns / sp; s.vy *= ns / sp;
    s.x += s.vx * PK.DT; s.y += s.vy * PK.DT;
    for (const c of course.colliders) if (collide(s, c)) s.hits++;
    if (inGoal(s, course.net)) { s.vx = 0; s.vy = 0; return "goal"; }
    return "moving";
  }
  // a shot is a starting velocity; anything faster than full power is trimmed to it
  function launch(s, vx, vy) {
    const sp = len(vx, vy);
    const k = sp > PK.VMAX ? PK.VMAX / sp : 1;
    s.vx = vx * k; s.vy = vy * k;
  }
  // play one shot to the end (for replays and for checking courses)
  function simShot(s, course, vx, vy) {
    launch(s, vx, vy);
    for (let i = 0; i < 60 * 240; i++) {
      const r = step(s, course);
      if (r !== "moving") return r;
    }
    s.vx = 0; s.vy = 0;
    return "stopped";
  }

  // ---------- geometry helpers for building courses
  const distPtSeg = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
    return len(px - (ax + t * dx), py - (ay + t * dy));
  };
  const distPtRect = (px, py, r) => len(Math.max(r.x - px, 0, px - (r.x + r.w)), Math.max(r.y - py, 0, py - (r.y + r.h)));
  function segHitsRect(ax, ay, bx, by, r) {   // Liang-Barsky
    let t0 = 0, t1 = 1;
    const dx = bx - ax, dy = by - ay;
    const p = [-dx, dx, -dy, dy], q = [ax - r.x, r.x + r.w - ax, ay - r.y, r.y + r.h - ay];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) { if (q[i] < 0) return false; }
      else { const u = q[i] / p[i]; if (p[i] < 0) t0 = Math.max(t0, u); else t1 = Math.min(t1, u); if (t0 > t1) return false; }
    }
    return true;
  }
  function segDist(seg, c) {   // distance from a path segment to an obstacle's edge
    const [ax, ay, bx, by] = seg;
    if (c.type === "cone") return distPtSeg(c.x, c.y, ax, ay, bx, by) - c.r;
    if (segHitsRect(ax, ay, bx, by, c)) return 0;
    const corners = [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h]];
    return Math.min(distPtRect(ax, ay, c), distPtRect(bx, by, c), ...corners.map(([x, y]) => distPtSeg(x, y, ax, ay, bx, by)));
  }
  function objDist(a, b) {     // gap between two obstacles
    if (a.type === "cone" && b.type === "cone") return len(a.x - b.x, a.y - b.y) - a.r - b.r;
    if (a.type === "cone") return distPtRect(a.x, a.y, b) - a.r;
    if (b.type === "cone") return distPtRect(b.x, b.y, a) - b.r;
    return len(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)));
  }

  // The net: mouth centre (mx, my) facing "left", "up" or "down" towards the player
  function makeNet(mx, my, dir) {
    const D = 30, Wn = 50, t = 6;
    let inner, walls, out;
    if (dir === "left") {
      inner = { x: mx, y: my - Wn / 2, w: D, h: Wn }; out = [-1, 0];
      walls = [{ x: mx + D, y: my - Wn / 2 - t, w: t, h: Wn + 2 * t }, { x: mx, y: my - Wn / 2 - t, w: D, h: t }, { x: mx, y: my + Wn / 2, w: D, h: t }];
    } else if (dir === "up") {
      inner = { x: mx - Wn / 2, y: my, w: Wn, h: D }; out = [0, -1];
      walls = [{ x: mx - Wn / 2 - t, y: my + D, w: Wn + 2 * t, h: t }, { x: mx - Wn / 2 - t, y: my, w: t, h: D }, { x: mx + Wn / 2, y: my, w: t, h: D }];
    } else {
      inner = { x: mx - Wn / 2, y: my - D, w: Wn, h: D }; out = [0, 1];
      walls = [{ x: mx - Wn / 2 - t, y: my - D - t, w: Wn + 2 * t, h: t }, { x: mx - Wn / 2 - t, y: my - D, w: t, h: D }, { x: mx + Wn / 2, y: my - D, w: t, h: D }];
    }
    walls = walls.map(w => ({ type: "rect", ...w, net: true }));
    const xs = walls.flatMap(w => [w.x, w.x + w.w]), ys = walls.flatMap(w => [w.y, w.y + w.h]);
    const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    return { mx, my, dir, out, inner, walls, box, centre: [inner.x + inner.w / 2, inner.y + inner.h / 2] };
  }

  const BOARDS = [
    { type: "rect", x: -40, y: -40, w: PK.W + 80, h: 40 + PK.BOARD }, { type: "rect", x: -40, y: PK.H - PK.BOARD, w: PK.W + 80, h: 40 + PK.BOARD },
    { type: "rect", x: -40, y: -40, w: 40 + PK.BOARD, h: PK.H + 80 }, { type: "rect", x: PK.W - PK.BOARD, y: -40, w: 40 + PK.BOARD, h: PK.H + 80 }
  ].map(b => ({ ...b, board: true }));

  // Play the planned route with the real physics: every shot must stop near its
  // waypoint without touching anything, and the last one must go in.
  function solve(course) {
    const s = { x: course.start[0], y: course.start[1], vx: 0, vy: 0, hits: 0 };
    const shots = [];
    const targets = [...course.route.slice(1), course.net.centre];
    for (let i = 0; i < targets.length; i++) {
      const [tx, ty] = targets[i], last = i === targets.length - 1;
      const dx = tx - s.x, dy = ty - s.y, dist = len(dx, dy);
      const speed = Math.sqrt(2 * PK.DECEL * dist);   // just enough to slide to the target
      if (speed > PK.VMAX || dist === 0) return null;
      const vx = dx / dist * speed, vy = dy / dist * speed;
      s.hits = 0;
      const res = simShot(s, course, vx, vy);
      shots.push({ vx, vy });
      if (s.hits) return null;
      if (last) return res === "goal" ? shots : null;
      if (res === "goal" || len(s.x - tx, s.y - ty) > 8) return null;
    }
    return null;
  }

  function tryCourse(r) {
    const rnd = (a, b) => a + r() * (b - a);
    const dir = pickOne(r, ["left", "left", "up", "down"]);
    const net = dir === "left" ? makeNet(rnd(520, 565), rnd(95, 305), dir)
      : dir === "up" ? makeNet(rnd(460, 575), rnd(235, 330), dir)
      : makeNet(rnd(460, 575), rnd(70, 165), dir);
    const approach = [net.mx + net.out[0] * 70, net.my + net.out[1] * 70];
    const start = [rnd(55, 110), rnd(60, 340)];
    const mids = Math.floor(rnd(1, 4));   // 1 to 3 turns
    const route = [start];
    for (let i = 1; i <= mids; i++) {
      const x = start[0] + (approach[0] - start[0]) * i / (mids + 1) + rnd(-50, 50);
      route.push([Math.max(45, Math.min(PK.W - 45, x)), rnd(45, PK.H - 45)]);
    }
    route.push(approach);
    const segs = [];
    for (let i = 0; i < route.length - 1; i++) segs.push([...route[i], ...route[i + 1]]);
    segs.push([...approach, ...net.centre]);
    for (const [ax, ay, bx, by] of segs) {
      const L = len(bx - ax, by - ay);
      if (L > PK_LEG || (L < 70 && !(bx === net.centre[0] && by === net.centre[1]))) return null;
    }

    const CLEAR = PK.R + 14;
    const keepOut = [...net.walls, { type: "rect", x: net.box.x - 28, y: net.box.y - 28, w: net.box.w + 56, h: net.box.h + 56 }];
    const obstacles = [];
    const fits = o => {
      if (o.type === "rect" ? (o.x < PK.BOARD + 24 || o.y < PK.BOARD + 24 || o.x + o.w > PK.W - PK.BOARD - 24 || o.y + o.h > PK.H - PK.BOARD - 24)
        : (o.x - o.r < PK.BOARD + 24 || o.y - o.r < PK.BOARD + 24 || o.x + o.r > PK.W - PK.BOARD - 24 || o.y + o.r > PK.H - PK.BOARD - 24)) return false;
      if (segs.some(sg => segDist(sg, o) < CLEAR)) return false;
      if (keepOut.some(k => objDist(o, k) <= 0)) return false;   // rectangles report 0 when they overlap
      if (len((o.type === "cone" ? o.x : o.x + o.w / 2) - start[0], (o.type === "cone" ? o.y : o.y + o.h / 2) - start[1]) < 45) return false;
      // gaps between obstacles are either closed or wide enough for the puck, so it can't wedge in
      return obstacles.every(b => objDist(o, b) >= 3 * PK.R + 4);
    };
    const want = 7 + Math.floor(r() * 5);
    for (let k = 0; k < want * 25 && obstacles.length < want; k++) {
      let o;
      if (r() < 0.65) {
        const vertical = r() < 0.6, L = rnd(60, 150), th = rnd(14, 22);
        o = { type: "rect", w: vertical ? th : L, h: vertical ? L : th };
        o.x = rnd(PK.BOARD, PK.W - PK.BOARD - o.w); o.y = rnd(PK.BOARD, PK.H - PK.BOARD - o.h);
      } else {
        o = { type: "cone", r: rnd(9, 14) };
        o.x = rnd(PK.BOARD + o.r, PK.W - PK.BOARD - o.r); o.y = rnd(PK.BOARD + o.r, PK.H - PK.BOARD - o.r);
      }
      if (fits(o)) obstacles.push(o);
    }
    // The straight shot from the start must be blocked, so the course takes some thought
    const direct = [...start, ...net.centre];
    const blocked = () => [...obstacles, ...net.walls].some(o => segDist(direct, o) < PK.R + 1);
    for (let k = 0; k < 60 && !blocked(); k++) {
      const t = rnd(0.3, 0.7), cx = start[0] + (net.centre[0] - start[0]) * t, cy = start[1] + (net.centre[1] - start[1]) * t;
      const vertical = Math.abs(net.centre[0] - start[0]) >= Math.abs(net.centre[1] - start[1]);
      const L = rnd(70, 150), th = 18;
      const o = { type: "rect", w: vertical ? th : L, h: vertical ? L : th };
      o.x = cx - o.w / 2; o.y = cy - o.h / 2;
      if (fits(o)) obstacles.push(o);
    }
    if (!blocked()) return null;

    const course = { start, route, net, obstacles, colliders: [...BOARDS, ...obstacles, ...net.walls] };
    const solution = solve(course);
    if (!solution) return null;
    course.solution = solution;
    course.par = solution.length;
    return course;
  }

  // A course from a seed. Each one has been played by the physics above before use.
  function course(seedText) {
    const r = rng(seedText);
    for (let attempt = 0; attempt < 600; attempt++) {
      const c = tryCourse(r);
      if (c) return c;
    }
    // never expected, but still guaranteed playable: an open rink with a checked route
    const net = makeNet(540, 200, "left");
    const c = { start: [90, 200], route: [[90, 200], [470, 200]], net, obstacles: [], colliders: [...BOARDS, ...net.walls] };
    c.solution = solve(c);
    c.par = c.solution ? c.solution.length : 2;
    return c;
  }

  // The day's nine holes. seedBase is "puck|all|YYYY-MM-DD" for a daily round.
  const holeSeed = (seedBase, k) => `${seedBase}|hole${k}`;
  const round = seedBase => Array.from({ length: HOLES }, (_, k) => course(holeSeed(seedBase, k + 1)));

  // Check a finished daily round: every hole's shots, replayed, must go in on the last
  // shot (never earlier). Returns { ok, total, par } or { ok: false, error }.
  function verifyRound(day, holesShots) {
    if (!Array.isArray(holesShots) || holesShots.length !== HOLES) return { ok: false, error: "A round has 9 holes" };
    const holes = round(`puck|all|${day}`);
    let total = 0, par = 0;
    for (let k = 0; k < HOLES; k++) {
      const shots = holesShots[k], c = holes[k];
      if (!Array.isArray(shots) || shots.length < 1 || shots.length > 60) return { ok: false, error: `Hole ${k + 1}: bad shot list` };
      const s = { x: c.start[0], y: c.start[1], vx: 0, vy: 0, hits: 0 };
      for (let i = 0; i < shots.length; i++) {
        const sh = shots[i];
        if (!sh || typeof sh.vx !== "number" || typeof sh.vy !== "number" || !isFinite(sh.vx) || !isFinite(sh.vy)) return { ok: false, error: `Hole ${k + 1}: bad shot` };
        const res = simShot(s, c, sh.vx, sh.vy);
        const lastShot = i === shots.length - 1;
        if (res === "goal" && !lastShot) return { ok: false, error: `Hole ${k + 1}: shots after the goal` };
        if (lastShot && res !== "goal") return { ok: false, error: `Hole ${k + 1}: the puck didn't go in` };
      }
      total += shots.length;
      par += c.par;
    }
    return { ok: true, total, par };
  }

  root.PuckEngine = { PK, HOLES, rng, hashStr, step, launch, simShot, segDist, objDist, course, round, holeSeed, verifyRound };
})(typeof globalThis !== "undefined" ? globalThis : this);
