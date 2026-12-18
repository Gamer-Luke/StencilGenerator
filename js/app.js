import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

/* ============================== settings ============================== */
const FONTS = [
  ['Roboto', 'roboto', [400,700,900]],
  ['Open Sans', 'open-sans', [400,700]],
  ['Montserrat', 'montserrat', [400,700,900]],
  ['Poppins', 'poppins', [400,700,900]],
  ['Oswald', 'oswald', [400,700]],
  ['Bebas Neue', 'bebas-neue', [400]],
  ['Anton', 'anton', [400]],
  ['Archivo Black', 'archivo-black', [400]],
  ['Roboto Slab', 'roboto-slab', [400,700,900]],
  ['Courier Prime', 'courier-prime', [400,700]],
  ['Bangers', 'bangers', [400]],
  ['Permanent Marker', 'permanent-marker', [400]],
  ['Pacifico', 'pacifico', [400]],
  ['Black Ops One', 'black-ops-one', [400]],
];
const WEIGHT_NAME = {400:'Regular',700:'Bold',900:'Black'};
const fontUrl = (slug, w) => `fonts/${slug}/${slug}-latin-${w}-normal.woff`;

const PEG_R = 1.5;        // alignment peg radius (mm)
const HOLE_R = 1.7;       // matching hole radius (mm)
const JOINT_CLEAR = 0.1;  // gap left on each side of a butt joint (mm)

/* ============================== geometry ============================== */
const CL = window.ClipperLib;
const S = 1000;                       // clipper units per mm
const NZ = CL.PolyFillType.pftNonZero, EO = CL.PolyFillType.pftEvenOdd;

const toC = pts => pts.map(p => ({X: Math.round(p[0]*S), Y: Math.round(p[1]*S)}));
const fromC = path => path.map(p => [p.X/S, p.Y/S]);
const tp = paths => paths.map(p => p.map(q => ({X: q.Y, Y: q.X})));   // swap axes

function clip(type, subj, clipPaths, subjFill = NZ, clipFill = NZ, asTree = false){
  const c = new CL.Clipper();
  c.StrictlySimple = true;
  if (subj.length) c.AddPaths(subj, CL.PolyType.ptSubject, true);
  if (clipPaths && clipPaths.length) c.AddPaths(clipPaths, CL.PolyType.ptClip, true);
  const out = asTree ? new CL.PolyTree() : new CL.Paths();
  c.Execute(type, out, subjFill, clipFill);
  return out;
}
const union = (paths, fill = NZ) => clip(CL.ClipType.ctUnion, paths, null, fill, fill);
const inter = (a, b) => clip(CL.ClipType.ctIntersection, a, b);
const diff = (a, b) => clip(CL.ClipType.ctDifference, a, b);
function offsetPaths(paths, d){
  const co = new CL.ClipperOffset(2, 0.02*S);
  co.AddPaths(paths, CL.JoinType.jtMiter, CL.EndType.etClosedPolygon);
  const out = new CL.Paths(); co.Execute(out, d); return out;
}
function areaOf(paths){ let a = 0; for (const p of paths) a += CL.Clipper.Area(p); return Math.abs(a); }
function circleC(x, y, r, n = 40){
  const p = []; for (let i=0;i<n;i++){ const a = 2*Math.PI*i/n; p.push({X: Math.round(x + r*Math.cos(a)), Y: Math.round(y + r*Math.sin(a))}); }
  return p;
}

// PolyTree -> [{outer, holes:[...]}] with every nested outer as its own component
function treeComponents(tree){
  const comps = [];
  const walk = node => {
    for (const outer of node.Childs()){
      const holes = [];
      for (const h of outer.Childs()){ holes.push(h.Contour()); walk(h); }
      comps.push({outer: outer.Contour(), holes});
    }
  };
  walk(tree);
  return comps;
}
const compsOf = paths => treeComponents(clip(CL.ClipType.ctUnion, paths, null, NZ, NZ, true));

function bboxOf(paths){
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for (const p of paths) for (const q of p){
    if (q.X<minX) minX=q.X; if (q.X>maxX) maxX=q.X;
    if (q.Y<minY) minY=q.Y; if (q.Y>maxY) maxY=q.Y;
  }
  return {minX,minY,maxX,maxY};
}
const bbHit = (a, b, m = 0) => a.minX <= b.maxX + m && b.minX <= a.maxX + m && a.minY <= b.maxY + m && b.minY <= a.maxY + m;

function segsOf(paths){
  const s = [];
  for (const p of paths) for (let i=0;i<p.length;i++){
    const a=p[i], b=p[(i+1)%p.length];
    s.push([a.X,a.Y,b.X,b.Y]);
  }
  return s;
}

// where the line {axis}=v crosses the segments; returns sorted positions along the other axis
function crossings(segs, axis, v){
  const r = [];
  for (const s of segs){
    let a,b,c,d;
    if (axis === 'x'){ a=s[0]; b=s[2]; c=s[1]; d=s[3]; } else { a=s[1]; b=s[3]; c=s[0]; d=s[2]; }
    if ((a > v) !== (b > v)) r.push(c + (v-a)*(d-c)/(b-a));
  }
  return r.sort((p,q)=>p-q);
}

function roundedRect(x0,y0,x1,y1,r){
  r = Math.min(r, (x1-x0)/2, (y1-y0)/2);
  if (r <= 0) return [{X:x0,Y:y0},{X:x1,Y:y0},{X:x1,Y:y1},{X:x0,Y:y1}];
  const pts = [], n = 12;
  const corners = [[x1-r,y0+r,-Math.PI/2],[x1-r,y1-r,0],[x0+r,y1-r,Math.PI/2],[x0+r,y0+r,Math.PI]];
  for (const [cx,cy,a0] of corners) for (let i=0;i<=n;i++){
    const a = a0 + Math.PI/2*i/n;
    pts.push({X:Math.round(cx+r*Math.cos(a)), Y:Math.round(cy+r*Math.sin(a))});
  }
  return pts;
}

function inComp(pt, comp){
  if (CL.Clipper.PointInPolygon(pt, comp.outer) === 0) return false;
  for (const h of comp.holes) if (CL.Clipper.PointInPolygon(pt, h) === 1) return false;
  return true;
}

// A point well inside a piece: middle of its widest span across the middle.
// dir 'v' = vertical tabs, so we look along a horizontal line.
function pieceStart(comp, dir){
  const segs = segsOf([comp.outer, ...comp.holes]);
  const bb = bboxOf([comp.outer]);
  const lineAxis = dir === 'v' ? 'y' : 'x';
  const lo = dir === 'v' ? bb.minY : bb.minX, hi = dir === 'v' ? bb.maxY : bb.maxX;
  for (const f of [0.5,0.42,0.58,0.33,0.67,0.25,0.75]){
    const v = lo + (hi-lo)*f + 0.37;
    const xs = crossings(segs, lineAxis, v);
    let best = null;
    for (let i=0;i+1<xs.length;i+=2){
      const w = xs[i+1]-xs[i];
      if (!best || w > best.w) best = {w, m:(xs[i]+xs[i+1])/2};
    }
    if (best && best.w > 0.3*S) return dir === 'v' ? {X:best.m, Y:v} : {X:v, Y:best.m};
  }
  return null;
}

// Walk from a piece across the next cut stroke; return the tab rectangle and where it lands.
function scanTab(Cseg, start, dir, sign, w){
  const line = dir === 'v' ? 'x' : 'y';
  const p0 = dir === 'v' ? start.X : start.Y;
  const q0 = dir === 'v' ? start.Y : start.X;
  const qs = crossings(Cseg, line, p0);
  const ahead = qs.filter(q => sign > 0 ? q > q0 : q < q0).sort((a,b) => sign*(a-b));
  if (ahead.length < 2) return null;
  const entry = ahead[0], exit = ahead[1], next = ahead[2];
  let lo = Math.min(entry,exit), hi = Math.max(entry,exit);
  const lo0 = lo, hi0 = hi;
  // widen so the whole tab width spans the stroke (handles slanted/curved strokes)
  for (const o of [-0.48*w, 0.48*w]){
    const s = crossings(Cseg, line, p0+o);
    for (let i=0;i+1<s.length;i+=2){
      const a = s[i], b = s[i+1];
      if (b > lo0 && a < hi0){
        lo = Math.max(Math.min(lo,a), lo0 - 2*w);
        hi = Math.min(Math.max(hi,b), hi0 + 2*w);
      }
    }
  }
  const landGap = next !== undefined ? Math.abs(next-exit) : Infinity;
  const ovLand = Math.min(0.4*S, landGap/2);
  const ovStart = Math.min(0.4*S, Math.abs(entry-q0)*0.9);
  let a0, a1;
  if (sign > 0){ a0 = lo - ovStart; a1 = hi + ovLand; } else { a0 = lo - ovLand; a1 = hi + ovStart; }
  const landQ = exit + sign*Math.min(0.2*S, landGap/2);
  const P = (p,q) => dir === 'v' ? {X:Math.round(p), Y:Math.round(q)} : {X:Math.round(q), Y:Math.round(p)};
  const rect = [P(p0-w/2,a0), P(p0+w/2,a0), P(p0+w/2,a1), P(p0-w/2,a1)];
  return {rect, land: P(p0, landQ), len: Math.abs(exit-entry)};
}

/**
 * cutPaths: array of contours in mm ([[x,y],...], y down) describing where paint goes.
 * Returns the gap-layer and tab-layer footprints (clipper units) plus stats.
 */
function buildStencil(cutPaths, fill, o){
  const subj = cutPaths.filter(p => p.length >= 3).map(toC);
  let C = union(subj, fill);
  C = CL.Clipper.CleanPolygons(C, 2);
  C = C.filter(p => Math.abs(CL.Clipper.Area(p)) > 0.01*S*S);
  if (!C.length) return null;

  const bb = bboxOf(C), m = o.margin*S;
  const plate = roundedRect(bb.minX-m, bb.minY-m, bb.maxX+m, bb.maxY+m, o.radius*S);

  // Gap layer: plate minus the artwork, exactly as drawn
  const Btree = clip(CL.ClipType.ctDifference, [plate], C, NZ, NZ, true);
  const comps = treeComponents(Btree);
  let main = 0, best = -1;
  comps.forEach((c,i) => { const a = Math.abs(CL.Clipper.Area(c.outer)); if (a > best){ best = a; main = i; } });

  const parent = comps.map((_,i)=>i);
  const find = i => { while (parent[i] !== i){ parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const join = (a,b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  const compAt = pt => comps.findIndex(c => inComp(pt, c));

  const Cseg = segsOf(C);
  const w = o.tabWidth*S;
  const tabs = [];
  const islands = comps.map((_,i)=>i).filter(i => i !== main);

  const addTabs = (i, dir, both) => {
    const st = pieceStart(comps[i], dir);
    if (!st) return;
    let cands = [1,-1].map(sg => scanTab(Cseg, st, dir, sg, w)).filter(Boolean);
    cands.forEach(c => c.to = compAt(c.land));
    cands = cands.filter(c => c.to >= 0 && c.to !== i);
    if (!both && cands.length > 1){
      cands.sort((a,b) => ((b.to===main)-(a.to===main)) || (a.len-b.len));
      cands = [cands[0]];
    }
    for (const c of cands){ tabs.push(c.rect); join(i, c.to); }
  };
  const other = o.dir === 'v' ? 'h' : 'v';
  for (const i of islands) addTabs(i, o.dir, o.count === 2);
  for (let pass = 0; pass < 2; pass++){
    const loose = islands.filter(i => find(i) !== find(main));
    if (!loose.length) break;
    for (const i of loose) addTabs(i, pass === 0 ? other : o.dir, true);
  }

  // Tab layer: plate minus (artwork minus tabs)
  const Cminus = tabs.length ? clip(CL.ClipType.ctDifference, C, union(tabs), NZ, NZ) : C;
  const Ttree = clip(CL.ClipType.ctDifference, [plate], Cminus, NZ, NZ, true);
  const tComps = treeComponents(Ttree);

  const pb = bboxOf([plate]);
  return {
    C, Gpaths: CL.Clipper.PolyTreeToPaths(Btree), Tpaths: CL.Clipper.PolyTreeToPaths(Ttree),
    islandComps: islands.map(i => comps[i]), tabs, pb,
    width: (pb.maxX-pb.minX)/S, height: (pb.maxY-pb.minY)/S,
    cx: (pb.minX+pb.maxX)/2/S, cy: (pb.minY+pb.maxY)/2/S,
    islands: islands.length, tabCount: tabs.length, floating: Math.max(0, tComps.length-1),
  };
}

/* ------------------------------ splitting ------------------------------ */
// Letter coverage (clipper length units) at each column centre.
function coverage(paths, start, step, ncol){
  const buckets = Array.from({length: ncol}, () => []);
  for (const p of paths) for (let i=0;i<p.length;i++){
    const a = p[i], b = p[(i+1)%p.length];
    if (a.X === b.X) continue;
    const lo = Math.min(a.X, b.X), hi = Math.max(a.X, b.X);
    const c0 = Math.max(0, Math.floor((lo - start)/step - 0.5)), c1 = Math.min(ncol-1, Math.ceil((hi - start)/step - 0.5));
    for (let c = c0; c <= c1; c++){
      const xc = start + (c + 0.5)*step;
      if ((a.X > xc) !== (b.X > xc)) buckets[c].push(a.Y + (xc - a.X)*(b.Y - a.Y)/(b.X - a.X));
    }
  }
  const cov = new Float64Array(ncol);
  for (let c=0;c<ncol;c++){
    const ys = buckets[c].sort((p,q) => p-q); let s = 0;
    for (let i=0;i+1<ys.length;i+=2) s += ys[i+1] - ys[i];
    cov[c] = s;
  }
  return cov;
}

/**
 * Pick the positions of the cuts that run across X (each cut is a staircase that may step
 * between bands of artwork, e.g. lines of text). Works in a frame where the cuts are vertical;
 * horizontal cuts are found by calling this on transposed geometry.
 */
function chooseCuts(C, keepOut, pb, n, Lmax, ov, manual){
  const yr = C.map(p => { const b = bboxOf([p]); return [b.minY, b.maxY, p]; }).sort((u, v) => u[0] - v[0]);
  const bands = [];
  for (const [a, b, p] of yr){
    const last = bands[bands.length-1];
    if (last && a < last.y1 + 1*S){ last.y1 = Math.max(last.y1, b); last.paths.push(p); }
    else bands.push({y0: a, y1: b, paths: [p], forbid: []});
  }
  if (!bands.length) bands.push({y0: pb.minY, y1: pb.maxY, paths: [], forbid: []});
  const breaks = bands.slice(1).map((bd, k) => Math.round((bands[k].y1 + bd.y0)/2));

  const step = 0.5*S, start = pb.minX, end = pb.maxX;
  const ncol = Math.max(1, Math.ceil((end - start)/step));
  for (const bd of bands){
    const cov = coverage(bd.paths, start, step, ncol);
    bd.pre = new Float64Array(ncol + 1);
    for (let c=0;c<ncol;c++) bd.pre[c+1] = bd.pre[c] + cov[c]*step/(S*S);   // mm²
  }
  // never let an overlap touch an enclosed piece or its tabs
  for (const f of keepOut) for (const bd of bands)
    if (f.maxY >= bd.y0 && f.minY <= bd.y1) bd.forbid.push([f.minX - S, f.maxX + S]);

  const ovU = ov*S, LmU = Lmax*S, minCore = 5*S;
  const hw = Math.round(ovU/2/step);
  let cuts;
  for (let attempt = 0; attempt < 5; attempt++, n++){
    const man = attempt === 0 ? manual : [];
    cuts = [];
    let prevMin = start, prevMax = start;
    for (let i = 0; i < n-1; i++){
      const left = i === 0 ? start : prevMin - ovU/2;
      const floor = (i === 0 ? start + ovU/2 : prevMax + ovU) + minCore;
      const ceil = end - ovU/2 - minCore;
      let lo, hi, target, lam;
      if (man[i] != null){
        target = start + man[i]*S; lo = Math.max(floor, target - 20*S); hi = Math.min(ceil, target + 20*S); lam = 3;
      } else {
        target = start + (i+1)*(end - start)/n;
        hi = Math.min(ceil, left + LmU - ovU/2);
        lo = Math.max(floor, end - LmU + ovU/2 - (n-2-i)*(LmU - ovU));
        lam = 0.5;
      }
      if (lo > hi){ const mid = Math.min(Math.max(target, Math.min(floor, ceil)), ceil); lo = hi = mid; }
      const xs = bands.map(bd => {
        let best = null;
        const c0 = Math.max(0, Math.ceil((lo - start)/step - 0.5)), c1 = Math.min(ncol-1, Math.floor((hi - start)/step - 0.5));
        for (let c = c0; c <= c1; c++){
          const x = start + (c + 0.5)*step;
          let cost = bd.pre[Math.min(ncol, c + hw + 1)] - bd.pre[Math.max(0, c - hw)];
          for (const [f0, f1] of bd.forbid) if (x - ovU/2 < f1 && x + ovU/2 > f0){ cost += 1e6; break; }
          cost += lam*Math.abs(x - target)/S;
          if (!best || cost < best.cost) best = {cost, x};
        }
        return best ? Math.round(best.x) : Math.round(Math.min(Math.max(target, lo), hi));
      });
      cuts.push(xs); prevMin = Math.min(...xs); prevMax = Math.max(...xs);
    }
    let ok = true;
    for (let i=0;i<n;i++){
      const l = i === 0 ? start : Math.min(...cuts[i-1]) - ovU/2;
      const r = i === n-1 ? end : Math.max(...cuts[i]) + ovU/2;
      if (r - l > LmU + S) ok = false;
    }
    if (ok || man.some(v => v != null)) break;
  }

  // Region left of cut i, shifted by d: a staircase that jumps between bands.
  const pad = 20*S;
  const big = {minX: pb.minX - pad, maxX: pb.maxX + pad, minY: pb.minY - pad, maxY: pb.maxY + pad};
  const bigRect = [{X:big.minX,Y:big.minY},{X:big.maxX,Y:big.minY},{X:big.maxX,Y:big.maxY},{X:big.minX,Y:big.maxY}];
  const leftOf = (i, d) => {
    if (i < 0) return [];
    if (i >= cuts.length) return [bigRect];
    const xs = cuts[i], pts = [{X: big.minX, Y: big.minY}, {X: xs[0] + d, Y: big.minY}];
    breaks.forEach((y, k) => pts.push({X: xs[k] + d, Y: y}, {X: xs[k+1] + d, Y: y}));
    pts.push({X: xs[xs.length-1] + d, Y: big.maxY}, {X: big.minX, Y: big.maxY});
    return [pts.map(q => ({X: Math.round(q.X), Y: Math.round(q.Y)}))];
  };
  // points along the centre line of cut i, every mm
  const centreLine = i => {
    const xs = cuts[i], out = [];
    for (let y = pb.minY + S; y <= pb.maxY - S; y += S){
      let k = 0; while (k < breaks.length && y > breaks[k]) k++;
      out.push({X: xs[k], Y: Math.round(y)});
    }
    return out;
  };
  return {n: cuts.length + 1, cuts, leftOf, centreLine, pos: cuts.map(xs => (xs[0] - start)/S)};
}

// Fast "is this point inside these polygons" test (Clipper output: outer/hole parity).
function insideTester(paths){
  const items = paths.map(p => ({p, b: bboxOf([p])}));
  return pt => {
    let inside = false;
    for (const {p, b} of items){
      if (pt.X < b.minX || pt.X > b.maxX || pt.Y < b.minY || pt.Y > b.maxY) continue;
      if (CL.Clipper.PointInPolygon(pt, p) !== 0) inside = !inside;
    }
    return inside;
  };
}

const MAX_PIECES = 40;

/**
 * Split the stencil into a grid of bed-sized pieces joined by half-laps.
 * Pieces alternate like a chessboard: "A" pieces own the lower half of every overlap and print
 * as shown; "B" pieces own the upper half and are exported flipped, so their overlap lies on the bed.
 */
function makePieces(base, o){
  const W = base.width, H = base.height, BW = o.bedW, BD = o.bedD;
  const fits = (a, b) => (a <= BW + 1e-6 && b <= BD + 1e-6) || (a <= BD + 1e-6 && b <= BW + 1e-6);
  const warn = [];
  const single = () => ({
    pieces: [{type: 'A', r: 0, c: 0, layers: [
      {paths: base.Gpaths, z0: 0, z1: o.gap, kind: 'gap'},
      {paths: base.Tpaths, z0: o.gap, z1: o.total, kind: 'tab'}], w: W, h: H, fits: fits(W, H)}],
    n: 1, nx: 1, ny: 1, warn, loose: base.floating, key: '1', cuts: []});
  if (fits(W, H)) return single();

  const ov = Math.max(4, o.overlap);
  const need = (L, Lm) => L <= Lm ? 1 : (Lm - ov < 20 ? Infinity : Math.max(2, Math.ceil((L - ov)/(Lm - ov) - 1e-9)));
  // pieces can lie either way round on the bed; pick whichever needs fewest pieces
  const plans = [[BW - 1, BD - 1], [BD - 1, BW - 1]].map(([lx, ly]) => ({lx, ly, nx: need(W, lx), ny: need(H, ly)}));
  plans.sort((a, b) => (a.nx*a.ny - b.nx*b.ny) || (a.ny - b.ny));
  const plan = plans[0];
  if (!isFinite(plan.nx*plan.ny)){
    const r = single(); r.warn.push('The bed is too small to split this stencil with that overlap.'); return r;
  }
  if (plan.nx*plan.ny > MAX_PIECES){
    const r = single(); r.warn.push(`This stencil would need ${plan.nx*plan.ny} pieces to fit the bed. Make it smaller (the limit is ${MAX_PIECES} pieces).`); return r;
  }

  const ovU = ov*S;
  const keepOut = [...base.islandComps.map(c => [c.outer]), ...base.tabs.map(t => [t])];
  const pbT = {minX: base.pb.minY, maxX: base.pb.maxY, minY: base.pb.minX, maxY: base.pb.maxX};
  const ovr = o.splitOv || {};
  const keyOf = (nx, ny) => `${nx}x${ny}`;
  const man = ovr.key === keyOf(plan.nx, plan.ny) ? ovr : {v: [], h: []};

  // vertical cuts (between columns) and horizontal cuts (between rows, found on transposed geometry)
  const V = plan.nx > 1 ? chooseCuts(base.C, keepOut.map(k => bboxOf(k)), base.pb, plan.nx, plan.lx, ov, man.v || []) : null;
  const Hc = plan.ny > 1 ? chooseCuts(tp(base.C), keepOut.map(k => bboxOf(tp(k))), pbT, plan.ny, plan.ly, ov, man.h || []) : null;
  const nx = V ? V.n : 1, ny = Hc ? Hc.n : 1, n = nx*ny;

  const bigAll = (() => { const p = 30*S, b = base.pb; return [[{X:b.minX-p,Y:b.minY-p},{X:b.maxX+p,Y:b.minY-p},{X:b.maxX+p,Y:b.maxY+p},{X:b.minX-p,Y:b.maxY+p}]]; })();
  const vLeft = (i, d) => V ? V.leftOf(i, d) : (i < 0 ? [] : bigAll);
  const hAbove = (i, d) => Hc ? tp(Hc.leftOf(i, d)) : (i < 0 ? [] : bigAll);
  const colWith = c => diff(vLeft(c, ovU/2), vLeft(c-1, -ovU/2));
  const colCore = c => diff(vLeft(c, -ovU/2), vLeft(c-1, ovU/2));
  const rowWith = r => diff(hAbove(r, ovU/2), hAbove(r-1, -ovU/2));
  const rowCore = r => diff(hAbove(r, -ovU/2), hAbove(r-1, ovU/2));

  const h = Math.min(o.total/2, o.gap);              // height of the glued joint face
  const zr = [
    {z0: 0, z1: h, foot: base.Gpaths, low: true, kind: 'gap'},
    {z0: h, z1: o.gap, foot: base.Gpaths, low: false, kind: 'gap'},
    {z0: o.gap, z1: o.total, foot: base.Tpaths, low: false, kind: 'tab'},
  ].filter(z => z.z1 - z.z0 > 1e-6);

  const pos = [], types = [], P = [], upperRegion = [];
  const cw = [], cc = [], rw = [], rc = [];
  for (let c=0;c<nx;c++){ cw.push(colWith(c)); cc.push(colCore(c)); }
  for (let r=0;r<ny;r++){ rw.push(rowWith(r)); rc.push(rowCore(r)); }
  for (let r=0;r<ny;r++) for (let c=0;c<nx;c++){
    const A = (r + c) % 2 === 0;
    pos.push({r, c}); types.push(A ? 'A' : 'B');
    const withLaps = inter(cw[c], rw[r]), core = inter(cc[c], rc[r]);
    upperRegion.push(A ? core : withLaps);
    P.push(zr.map(z => inter(z.foot, z.low === A ? withLaps : core)));
  }
  // where four pieces meet, two pieces claim the same corner square in each layer: first one keeps it
  zr.forEach((_, k) => {
    let claimed = [];
    for (let i=0;i<n;i++){
      if (claimed.length) P[i][k] = diff(P[i][k], claimed);
      claimed = union(claimed.concat(P[i][k]));
    }
  });

  // neighbours, nearest first (edge neighbours before corner neighbours)
  const nbrs = P.map((_, i) => P.map((_, j) => j)
    .filter(j => j !== i && Math.abs(pos[i].r - pos[j].r) <= 1 && Math.abs(pos[i].c - pos[j].c) <= 1)
    .sort((a, b) => (Math.abs(pos[i].r - pos[a].r) + Math.abs(pos[i].c - pos[a].c)) - (Math.abs(pos[i].r - pos[b].r) + Math.abs(pos[i].c - pos[b].c))));

  const loose = fixConnectivity(P, zr, nbrs, {
    Cseg: segsOf(base.C), w: o.tabWidth*S, dir: o.dir, count: o.count, upperRegion,
    fitsBB: bb => fits((bb.maxX - bb.minX)/S, (bb.maxY - bb.minY)/S)});

  // small clearance on the butt joints so pieces seat fully
  const snap = P.map(sl => sl.slice());
  for (let i=0;i<n;i++) zr.forEach((_, k) => {
    const nb = [];
    for (const j of nbrs[i]) nb.push(...snap[j][k]);
    if (nb.length) P[i][k] = diff(snap[i][k], offsetPaths(union(nb), JOINT_CLEAR*S));
  });

  // alignment pegs: up to two per joint, as far apart as the joint allows
  const pegH = o.total - h - 0.2;
  const pegs = P.map(() => []);
  let pegless = 0;
  const upperK = zr.map((z, k) => k).filter(k => !zr[k].low);
  const joints = [];
  for (let r=0;r<ny;r++) for (let c=0;c<nx;c++){
    const i = r*nx + c;
    if (c < nx-1) joints.push([i, i+1, V.centreLine(c)]);
    if (r < ny-1) joints.push([i, i+nx, tp([Hc.centreLine(r)])[0]]);
  }
  const testers = P.map(sl => sl.map(insideTester));
  const ring = (pt, rad) => { const out = [pt]; for (let q=0;q<16;q++){ const a = q*Math.PI/8; out.push({X: Math.round(pt.X + rad*Math.cos(a)), Y: Math.round(pt.Y + rad*Math.sin(a))}); } return out; };
  for (const [i, j, line] of joints){
    const a = types[i] === 'A' ? i : j, b = a === i ? j : i;
    let placed = 0;
    if (pegH >= 0.4){
      const rad = (HOLE_R + 0.6)*S;
      const ok = pt => ring(pt, rad).every(q => testers[a][0](q) && upperK.every(k => testers[b][k](q)));
      const exact = pt => { const chk = [circleC(pt.X, pt.Y, rad)];
        return areaOf(diff(chk, P[a][0])) < 0.05*S*S && upperK.every(k => areaOf(diff(chk, P[b][k])) < 0.05*S*S); };
      const valid = line.filter(ok);
      const chosen = [];
      for (const pt of valid){ if (exact(pt)){ chosen.push(pt); break; } }
      for (let q = valid.length-1; q >= 0 && chosen.length; q--){
        const pt = valid[q];
        if (Math.hypot(pt.X - chosen[0].X, pt.Y - chosen[0].Y) < 10*S) break;
        if (exact(pt)){ chosen.push(pt); break; }
      }
      for (const pt of chosen){
        pegs[a].push(circleC(pt.X, pt.Y, PEG_R*S));
        for (const k of upperK) P[b][k] = diff(P[b][k], [circleC(pt.X, pt.Y, HOLE_R*S)]);
        placed++;
      }
    }
    if (!placed) pegless++;
  }
  if (pegless) warn.push(`${pegless === 1 ? 'One joint has' : pegless + ' joints have'} no alignment pegs because there's no solid area along the joint. A wider border makes room for them.`);

  const pieces = P.map((sl, i) => {
    const layers = zr.map((z, k) => ({paths: sl[k], z0: z.z0, z1: z.z1, kind: z.kind}));
    if (pegs[i].length) layers.push({paths: pegs[i], z0: h, z1: h + pegH, kind: 'gap'});
    const all = layers.flatMap(L => L.paths);
    const bb = all.length ? bboxOf(all) : {minX:0,maxX:0,minY:0,maxY:0};
    const w = (bb.maxX - bb.minX)/S, hh = (bb.maxY - bb.minY)/S;
    return {type: types[i], r: pos[i].r, c: pos[i].c, layers, w, h: hh, fits: fits(w, hh)};
  });
  const cuts = [];
  if (V) V.pos.forEach((p, i) => cuts.push({fam: 'v', i, pos: p, max: W}));
  if (Hc) Hc.pos.forEach((p, i) => cuts.push({fam: 'h', i, pos: p, max: H}));
  return {pieces, n, nx, ny, warn, loose, key: keyOf(nx, ny), cuts};
}

// A bit of a piece that isn't attached to the rest of it (e.g. part of an enclosed piece that a cut
// had to go through) first gets its own tab; failing that it's handed to a neighbour it sits on,
// as long as that neighbour still fits the bed.
function fixConnectivity(P, zr, nbrs, ctx){
  const THR = 0.05*S*S, SPECK = 0.3*S*S;
  const tabK = zr.length - 1;
  let loose = 0;

  const tryTabs = (i, g, mainPaths) => {
    const node = g.find(nd => nd.k === tabK);
    if (!node || !mainPaths.length) return false;
    const comp = {outer: node.paths[0], holes: node.paths.slice(1)};
    const onMain = insideTester(mainPaths);
    let added = 0;
    for (const dir of [ctx.dir, ctx.dir === 'v' ? 'h' : 'v']){
      const st = pieceStart(comp, dir);
      if (!st) continue;
      for (const sg of [1, -1]){
        const t = scanTab(ctx.Cseg, st, dir, sg, ctx.w);
        if (!t || !onMain(t.land)) continue;
        const rect = inter([t.rect], ctx.upperRegion[i]);
        if (areaOf(rect) < 0.2*S*S) continue;
        P[i][tabK] = union(P[i][tabK].concat(rect));
        if (++added >= ctx.count) return true;
      }
      if (added) return true;
    }
    return added > 0;
  };

  for (let iter = 0; iter < 8; iter++){
    let moved = false; loose = 0;
    for (let i = 0; i < P.length; i++){
      const nodes = [];
      zr.forEach((z, k) => compsOf(P[i][k]).forEach(c => {
        const paths = [c.outer, ...c.holes];
        const area = Math.abs(CL.Clipper.Area(c.outer)) - c.holes.reduce((s, h) => s + Math.abs(CL.Clipper.Area(h)), 0);
        nodes.push({k, paths, area, vol: area*(z.z1 - z.z0), bb: bboxOf([c.outer])});
      }));
      if (!nodes.length) continue;
      const par = nodes.map((_, j) => j);
      const find = j => { while (par[j] !== j){ par[j] = par[par[j]]; j = par[j]; } return j; };
      for (let a = 0; a < nodes.length; a++) for (let b = 0; b < nodes.length; b++){
        if (nodes[b].k !== nodes[a].k + 1 || !bbHit(nodes[a].bb, nodes[b].bb)) continue;
        if (areaOf(inter(nodes[a].paths, nodes[b].paths)) > THR){ const ra = find(a), rb = find(b); if (ra !== rb) par[ra] = rb; }
      }
      const groups = new Map();
      nodes.forEach((nd, j) => { const r = find(j); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(nd); });
      let mainKey = null, mainVol = -1;
      for (const [r, g] of groups){ const v = g.reduce((s, nd) => s + nd.vol, 0); if (v > mainVol){ mainVol = v; mainKey = r; } }
      const mainTop = groups.get(mainKey).filter(nd => nd.k === tabK).flatMap(nd => nd.paths);
      for (const [r, g] of groups){
        if (r === mainKey) continue;
        const removeFrom = () => g.forEach(nd => { P[i][nd.k] = diff(P[i][nd.k], nd.paths); });
        if (g.reduce((s, nd) => s + nd.area, 0) < SPECK){ removeFrom(); continue; }
        if (ctx && tryTabs(i, g, mainTop)){ moved = true; continue; }
        const gbb = bboxOf(g.flatMap(nd => nd.paths));
        let target = -1;
        for (const j of nbrs[i]){
          const all = P[j].flat();
          if (ctx && all.length){
            const bb = bboxOf(all);
            const grown = {minX: Math.min(bb.minX, gbb.minX), maxX: Math.max(bb.maxX, gbb.maxX), minY: Math.min(bb.minY, gbb.minY), maxY: Math.max(bb.maxY, gbb.maxY)};
            if (!ctx.fitsBB(grown)) continue;
          }
          const attached = g.some(nd => {
            for (const kk of [nd.k - 1, nd.k + 1])
              if (kk >= 0 && kk < zr.length && areaOf(inter(nd.paths, P[j][kk])) > THR) return true;
            return areaOf(inter(offsetPaths(nd.paths, 0.05*S), P[j][nd.k])) > 0.01*S*S;
          });
          if (attached){ target = j; break; }
        }
        if (target < 0){ loose++; continue; }
        g.forEach(nd => { P[target][nd.k] = union(P[target][nd.k].concat(nd.paths)); });
        removeFrom();
        moved = true;
      }
    }
    if (!moved) break;
  }
  return loose;
}

/* ------------------------------ curves ------------------------------ */
function flattenQuad(out, x0,y0,x1,y1,x,y,tol){
  const L = Math.hypot(x1-x0,y1-y0)+Math.hypot(x-x1,y-y1);
  const n = Math.min(64, Math.max(2, Math.ceil(L/(tol*3))));
  for (let i=1;i<=n;i++){ const t=i/n, u=1-t;
    out.push([u*u*x0+2*u*t*x1+t*t*x, u*u*y0+2*u*t*y1+t*t*y]); }
}
function flattenCubic(out, x0,y0,x1,y1,x2,y2,x,y,tol){
  const L = Math.hypot(x1-x0,y1-y0)+Math.hypot(x2-x1,y2-y1)+Math.hypot(x-x2,y-y2);
  const n = Math.min(96, Math.max(2, Math.ceil(L/(tol*3))));
  for (let i=1;i<=n;i++){ const t=i/n, u=1-t;
    out.push([u*u*u*x0+3*u*u*t*x1+3*u*t*t*x2+t*t*t*x, u*u*u*y0+3*u*u*t*y1+3*u*t*t*y2+t*t*t*y]); }
}
function flattenArc(out, x1,y1,rx,ry,phiDeg,fa,fs,x2,y2,tol){
  if (rx === 0 || ry === 0 || (x1===x2 && y1===y2)){ out.push([x2,y2]); return; }
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = phiDeg*Math.PI/180, c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x1-x2)/2, dy = (y1-y2)/2;
  const xp = c*dx+s*dy, yp = -s*dx+c*dy;
  const lam = xp*xp/(rx*rx)+yp*yp/(ry*ry);
  if (lam > 1){ const r = Math.sqrt(lam); rx *= r; ry *= r; }
  const num = rx*rx*ry*ry - rx*rx*yp*yp - ry*ry*xp*xp, den = rx*rx*yp*yp + ry*ry*xp*xp;
  let co = Math.sqrt(Math.max(0, num/den)); if (fa === fs) co = -co;
  const cxp = co*rx*yp/ry, cyp = -co*ry*xp/rx;
  const cx = c*cxp - s*cyp + (x1+x2)/2, cy = s*cxp + c*cyp + (y1+y2)/2;
  const ang = (ux,uy,vx,vy) => Math.atan2(ux*vy-uy*vx, ux*vx+uy*vy);
  const t1 = ang(1,0,(xp-cxp)/rx,(yp-cyp)/ry);
  let dt = ang((xp-cxp)/rx,(yp-cyp)/ry,(-xp-cxp)/rx,(-yp-cyp)/ry);
  if (!fs && dt > 0) dt -= 2*Math.PI; else if (fs && dt < 0) dt += 2*Math.PI;
  const r = Math.max(rx,ry);
  const step = 2*Math.acos(Math.max(-1, Math.min(1, 1 - tol/r))) || 0.2;
  const n = Math.min(256, Math.max(2, Math.ceil(Math.abs(dt)/step)));
  for (let i=1;i<=n;i++){ const t = t1 + dt*i/n;
    out.push([cx + rx*Math.cos(t)*c - ry*Math.sin(t)*s, cy + rx*Math.cos(t)*s + ry*Math.sin(t)*c]); }
}

/* ------------------------------ text ------------------------------ */
function textToPaths(font, text, o){
  const upm = font.unitsPerEm;
  let cap = font.tables.os2 && font.tables.os2.sCapHeight;
  if (!cap){ const bb = font.charToGlyph('H').getBoundingBox(); cap = bb.y2 > 0 ? bb.y2 : upm*0.7; }
  const size = o.height * upm / cap;                       // font size in mm
  const lineH = size * (font.ascender - font.descender) / upm * o.lineSpacing;
  const tol = Math.max(0.03, o.height/400);
  const contours = [];
  text.replace(/\r/g,'').split('\n').forEach((line, li) => {
    const glyphs = font.stringToGlyphs(line);
    const placed = []; let x = 0;
    glyphs.forEach((g, i) => {
      placed.push([g, x]);
      x += (g.advanceWidth || 0) * size / upm;
      if (i < glyphs.length-1) x += font.getKerningValue(g, glyphs[i+1]) * size / upm + o.spacing;
    });
    const off = o.align === 'center' ? -x/2 : o.align === 'right' ? -x : 0;
    const y = li * lineH;
    for (const [g, gx] of placed){
      const cmds = g.getPath(gx+off, y, size).commands;
      let cur = null, px = 0, py = 0;
      for (const c of cmds){
        if (c.type === 'M'){ if (cur && cur.length > 2) contours.push(cur); cur = [[c.x,c.y]]; }
        else if (c.type === 'L') cur.push([c.x,c.y]);
        else if (c.type === 'Q') flattenQuad(cur, px,py, c.x1,c.y1, c.x,c.y, tol);
        else if (c.type === 'C') flattenCubic(cur, px,py, c.x1,c.y1, c.x2,c.y2, c.x,c.y, tol);
        else if (c.type === 'Z'){ if (cur && cur.length > 2) contours.push(cur); cur = null; }
        if (c.x !== undefined){ px = c.x; py = c.y; }
      }
      if (cur && cur.length > 2) contours.push(cur);
    }
  });
  return contours;
}

/* ------------------------------ SVG ------------------------------ */
function parsePathD(d, tol){
  const contours = []; let cur = null;
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lcx = 0, lcy = 0, lastType = '';
  const ws = () => { while (i < d.length && /[\s,]/.test(d[i])) i++; };
  const num = () => {
    ws();
    const m = /^[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/.exec(d.slice(i, i+40));
    if (!m) throw new Error('bad number');
    i += m[0].length; return parseFloat(m[0]);
  };
  const flag = () => { ws(); const f = d[i++]; if (f !== '0' && f !== '1') throw new Error('bad flag'); return f === '1'; };
  const ensure = () => { if (!cur){ cur = [[x,y]]; } };
  const close = () => { if (cur && cur.length > 2) contours.push(cur); cur = null; };
  try {
    while (true){
      ws(); if (i >= d.length) break;
      if (/[a-zA-Z]/.test(d[i])) cmd = d[i++];
      else if (!cmd) break;
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
      if (C === 'Z'){ close(); x = sx; y = sy; lastType = 'Z'; cmd = ''; continue; }
      if (C === 'M'){
        let nx = num(), ny = num(); if (rel){ nx += x; ny += y; }
        close(); x = sx = nx; y = sy = ny; cur = [[x,y]];
        cmd = rel ? 'l' : 'L'; lastType = 'M'; continue;
      }
      ensure();
      if (C === 'L'){ let nx=num(), ny=num(); if (rel){nx+=x;ny+=y;} cur.push([nx,ny]); x=nx; y=ny; }
      else if (C === 'H'){ let nx=num(); if (rel) nx+=x; cur.push([nx,y]); x=nx; }
      else if (C === 'V'){ let ny=num(); if (rel) ny+=y; cur.push([x,ny]); y=ny; }
      else if (C === 'C' || C === 'S'){
        let x1, y1;
        if (C === 'C'){ x1=num(); y1=num(); if (rel){x1+=x;y1+=y;} }
        else if (lastType === 'C'){ x1 = 2*x-lcx; y1 = 2*y-lcy; } else { x1 = x; y1 = y; }
        let x2=num(), y2=num(), nx=num(), ny=num();
        if (rel){ x2+=x; y2+=y; nx+=x; ny+=y; }
        flattenCubic(cur, x,y,x1,y1,x2,y2,nx,ny,tol);
        lcx=x2; lcy=y2; x=nx; y=ny; lastType='C'; continue;
      }
      else if (C === 'Q' || C === 'T'){
        let x1, y1;
        if (C === 'Q'){ x1=num(); y1=num(); if (rel){x1+=x;y1+=y;} }
        else if (lastType === 'Q'){ x1 = 2*x-lcx; y1 = 2*y-lcy; } else { x1 = x; y1 = y; }
        let nx=num(), ny=num(); if (rel){ nx+=x; ny+=y; }
        flattenQuad(cur, x,y,x1,y1,nx,ny,tol);
        lcx=x1; lcy=y1; x=nx; y=ny; lastType='Q'; continue;
      }
      else if (C === 'A'){
        const rx=num(), ry=num(), rot=num(), fa=flag(), fs=flag();
        let nx=num(), ny=num(); if (rel){ nx+=x; ny+=y; }
        flattenArc(cur, x,y,rx,ry,rot,fa,fs,nx,ny,tol); x=nx; y=ny;
      }
      else break;
      lastType = C;
    }
  } catch (e) { /* stop at the first malformed token, keep what we have */ }
  close();
  return contours;
}

function ellipsePts(cx,cy,rx,ry,tol){
  const r = Math.max(rx,ry);
  const n = Math.min(360, Math.max(16, Math.ceil(2*Math.PI / (2*Math.acos(Math.max(-1, 1 - tol/r)) || 0.1))));
  const p = []; for (let i=0;i<n;i++){ const a = 2*Math.PI*i/n; p.push([cx+rx*Math.cos(a), cy+ry*Math.sin(a)]); }
  return p;
}
function rectPts(x,y,w,h,rx,ry,tol){
  if (rx <= 0 && ry <= 0) return [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
  if (rx <= 0) rx = ry; if (ry <= 0) ry = rx;
  rx = Math.min(rx, w/2); ry = Math.min(ry, h/2);
  const out = [], n = 10;
  const cs = [[x+w-rx,y+ry,-Math.PI/2],[x+w-rx,y+h-ry,0],[x+rx,y+h-ry,Math.PI/2],[x+rx,y+ry,Math.PI]];
  for (const [cx,cy,a0] of cs) for (let i=0;i<=n;i++){ const a=a0+Math.PI/2*i/n; out.push([cx+rx*Math.cos(a), cy+ry*Math.sin(a)]); }
  return out;
}

function svgToPaths(svgText, widthMM){
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  if (doc.querySelector('parsererror') || doc.documentElement.nodeName.toLowerCase() !== 'svg') throw new Error('That file is not a valid SVG.');
  doc.querySelectorAll('script,foreignObject,iframe').forEach(n => n.remove());
  doc.querySelectorAll('*').forEach(n => [...n.attributes].forEach(a => { if (/^on/i.test(a.name)) n.removeAttribute(a.name); }));
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute;left:-20000px;top:0;width:1000px;height:1000px;opacity:0;pointer-events:none;overflow:hidden';
  const svg = document.importNode(doc.documentElement, true);
  if (!svg.getAttribute('width')) svg.setAttribute('width', '1000');
  if (!svg.getAttribute('height')) svg.setAttribute('height', '1000');
  holder.appendChild(svg); document.body.appendChild(holder);
  const notes = {skippedStroke: 0, skippedOther: 0};
  try {
    const els = [...svg.querySelectorAll('path,rect,circle,ellipse,polygon,polyline')]
      .filter(el => !el.closest('defs,clipPath,mask,symbol,marker,pattern'));
    notes.skippedOther = svg.querySelectorAll('text,use,image').length;
    let diag = 1;
    try { const b = svg.getBBox(); const m = svg.getScreenCTM(); diag = Math.hypot(b.width, b.height) * (m ? Math.hypot(m.a, m.b) : 1) || 1; } catch(e){}
    const items = [];
    for (const el of els){
      const cs = getComputedStyle(el);
      if (cs.display === 'none') continue;
      if (cs.fill === 'none' || cs.fill === 'transparent' || parseFloat(cs.fillOpacity) === 0){ notes.skippedStroke++; continue; }
      const m = el.getCTM() || new DOMMatrix();
      const scale = Math.sqrt(Math.abs(m.a*m.d - m.b*m.c)) || 1;
      const tol = diag/3000/scale;
      const tag = el.tagName.toLowerCase();
      const n = a => parseFloat(el.getAttribute(a)) || 0;
      let local = [];
      if (tag === 'path') local = parsePathD(el.getAttribute('d') || '', tol);
      else if (tag === 'rect') local = [rectPts(n('x'),n('y'),n('width'),n('height'),n('rx'),n('ry'),tol)];
      else if (tag === 'circle') local = [ellipsePts(n('cx'),n('cy'),n('r'),n('r'),tol)];
      else if (tag === 'ellipse') local = [ellipsePts(n('cx'),n('cy'),n('rx'),n('ry'),tol)];
      else { const p = [...el.points].map(q => [q.x,q.y]); if (p.length > 2) local = [p]; }
      const world = local.map(c => c.map(([x,y]) => [m.a*x+m.c*y+m.e, m.b*x+m.d*y+m.f]));
      const erase = /^rgb\(25[0-5], 25[0-5], 25[0-5]\)$/.test(cs.fill);   // white shapes punch back out
      if (world.length) items.push({contours: world, rule: cs.fillRule === 'evenodd' ? EO : NZ, erase});
    }
    if (!items.length) throw new Error('No filled shapes found in that SVG.');
    let minX=Infinity,minY=Infinity,maxX=-Infinity;
    for (const it of items) for (const c of it.contours) for (const [x,y] of c){
      if (x<minX) minX=x; if (x>maxX) maxX=x; if (y<minY) minY=y; }
    const k = widthMM / ((maxX-minX) || 1);
    let acc = [];
    for (const it of items){       // painter's order: later shapes sit on top
      const shape = union(it.contours.map(c => toC(c.map(([x,y]) => [(x-minX)*k, (y-minY)*k]))), it.rule);
      acc = it.erase ? clip(CL.ClipType.ctDifference, acc, shape) : union(acc.concat(shape));
    }
    return {contours: acc.map(fromC), notes};
  } finally {
    holder.remove();
  }
}

/* ------------------------------ export ------------------------------ */
function shellsFromGeoms(geoms){
  // each geometry is one closed shell; keep shells separate so none share vertices
  return geoms.map(g => {
    const pos = g.getAttribute('position'), idx = g.index;
    const map = new Map(), verts = [], tris = [];
    const key = i => {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const k = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
      let v = map.get(k); if (v === undefined){ v = verts.length; verts.push([x,y,z]); map.set(k,v); }
      return v;
    };
    const n = idx ? idx.count : pos.count;
    for (let t=0;t<n;t+=3){
      const a = key(idx ? idx.getX(t) : t), b = key(idx ? idx.getX(t+1) : t+1), c = key(idx ? idx.getX(t+2) : t+2);
      if (a !== b && b !== c && a !== c) tris.push([a,b,c]);
    }
    return {verts, tris};
  });
}

function makeSTL(shells){
  const count = shells.reduce((s,sh) => s + sh.tris.length, 0);
  const buf = new ArrayBuffer(84 + 50*count), dv = new DataView(buf);
  dv.setUint32(80, count, true);
  let o = 84;
  for (const sh of shells) for (const [a,b,c] of sh.tris){
    const A = sh.verts[a], B = sh.verts[b], Cc = sh.verts[c];
    const ux=B[0]-A[0], uy=B[1]-A[1], uz=B[2]-A[2], vx=Cc[0]-A[0], vy=Cc[1]-A[1], vz=Cc[2]-A[2];
    let nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx; const l=Math.hypot(nx,ny,nz)||1;
    for (const v of [nx/l,ny/l,nz/l, ...A, ...B, ...Cc]){ dv.setFloat32(o, v, true); o += 4; }
    o += 2;
  }
  return new Blob([buf], {type:'model/stl'});
}

const CRC_T = (() => { const t = new Uint32Array(256); for (let n=0;n<256;n++){ let c=n; for (let k=0;k<8;k++) c = c&1 ? 0xEDB88320^(c>>>1) : c>>>1; t[n]=c>>>0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (let i=0;i<b.length;i++) c = CRC_T[(c^b[i])&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; };
function zipStore(files){
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  for (const [name, text] of files){
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0,0x04034b50,true); h.setUint16(4,20,true); h.setUint32(14,crc,true);
    h.setUint32(18,data.length,true); h.setUint32(22,data.length,true); h.setUint16(26,nb.length,true);
    parts.push(new Uint8Array(h.buffer), nb, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0,0x02014b50,true); c.setUint16(4,20,true); c.setUint16(6,20,true); c.setUint32(16,crc,true);
    c.setUint32(20,data.length,true); c.setUint32(24,data.length,true); c.setUint16(28,nb.length,true); c.setUint32(42,off,true);
    central.push(new Uint8Array(c.buffer), nb);
    off += 30 + nb.length + data.length;
  }
  const csize = central.reduce((s,p) => s + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0,0x06054b50,true); e.setUint16(8,files.length,true); e.setUint16(10,files.length,true);
  e.setUint32(12,csize,true); e.setUint32(16,off,true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], {type:'model/3mf'});
}
const xmlSafe = s => s.replace(/[<>&"]/g, '');
function make3MF(objects, title){
  let minX=Infinity, minY=Infinity, minZ=Infinity;
  for (const ob of objects) for (const sh of ob.shells) for (const v of sh.verts){
    if (v[0]<minX) minX=v[0]; if (v[1]<minY) minY=v[1]; if (v[2]<minZ) minZ=v[2]; }
  const objXml = objects.map((ob, k) => {
    const V = [], T = []; let base = 0;
    for (const sh of ob.shells){
      for (const v of sh.verts) V.push(`<vertex x="${(v[0]-minX).toFixed(4)}" y="${(v[1]-minY).toFixed(4)}" z="${(v[2]-minZ).toFixed(4)}"/>`);
      for (const t of sh.tris) T.push(`<triangle v1="${t[0]+base}" v2="${t[1]+base}" v3="${t[2]+base}"/>`);
      base += sh.verts.length;
    }
    return `<object id="${k+1}" type="model" name="${xmlSafe(ob.name)}"><mesh><vertices>\n${V.join('\n')}\n</vertices><triangles>\n${T.join('\n')}\n</triangles></mesh></object>`;
  });
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">${xmlSafe(title)}</metadata>
<metadata name="Application">Stencil Maker</metadata>
<resources>
${objXml.join('\n')}
</resources>
<build>${objects.map((_, k) => `<item objectid="${k+1}"/>`).join('')}</build>
</model>`;
  return zipStore([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'],
    ['3D/3dmodel.model', model],
  ]);
}

/* ============================== 3D view ============================== */
const viewEl = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
viewEl.appendChild(renderer.domElement);
const labelRenderer = new CSS2DRenderer();
labelRenderer.domElement.className = 'labels';
viewEl.appendChild(labelRenderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 5000);
camera.up.set(0,0,1);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-1, -2, 3); scene.add(sun);
const sun2 = new THREE.DirectionalLight(0xffffff, 0.5); sun2.position.set(2, 1, -3); scene.add(sun2);
const MATS = {
  gap: [new THREE.MeshStandardMaterial({color: 0x8f99a8, roughness: .7}), new THREE.MeshStandardMaterial({color: 0x6f7a8c, roughness: .7})],
  tab: [new THREE.MeshStandardMaterial({color: 0xf08c3a, roughness: .6}), new THREE.MeshStandardMaterial({color: 0xd9692a, roughness: .6})],
};
let group = null, built = null, frame = null, camKind = '3d', viewMode = 'assembled';
let dimGroup = null, showDims = true;

// Resize on the next frame, never inside the observer callback, and only touch
// absolutely-positioned elements so the resize can't feed back into layout.
let resizeQueued = false;
function resize(){
  resizeQueued = false;
  const w = viewEl.clientWidth, h = viewEl.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  labelRenderer.setSize(w, h);
  camera.aspect = w/h; camera.updateProjectionMatrix();
}
new ResizeObserver(() => { if (!resizeQueued){ resizeQueued = true; requestAnimationFrame(resize); } }).observe(viewEl);
resize();
(function loop(){ requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); labelRenderer.render(scene, camera); })();

/* ------------------------------ dimensions ------------------------------ */
function clearDims(){
  if (!dimGroup) return;
  scene.remove(dimGroup);
  dimGroup.traverse(ob => { if (ob.geometry) ob.geometry.dispose(); if (ob.isCSS2DObject) ob.element.remove(); });
  dimGroup = null;
}
// One CAD-style dimension: extension lines, a dimension line with arrows, and a label.
function addDim(grp, p0, p1, nrm, size, mat){
  const d = Math.min(25, Math.max(6, size*0.06)), a = Math.min(5, Math.max(1.5, size*0.015));
  const u = p1.clone().sub(p0).normalize();
  const at = (p, k) => p.clone().addScaledVector(nrm, k);
  const q0 = at(p0, d), q1 = at(p1, d);
  const pts = [
    at(p0, 1.5), at(p0, d + 3), at(p1, 1.5), at(p1, d + 3),       // extension lines
    q0, q1,                                                       // dimension line
    q0, q0.clone().addScaledVector(u, a).addScaledVector(nrm, a*0.35),
    q0, q0.clone().addScaledVector(u, a).addScaledVector(nrm, -a*0.35),
    q1, q1.clone().addScaledVector(u, -a).addScaledVector(nrm, a*0.35),
    q1, q1.clone().addScaledVector(u, -a).addScaledVector(nrm, -a*0.35),
  ];
  grp.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat));
  const el = document.createElement('div');
  el.className = 'dim';
  el.textContent = `${p0.distanceTo(p1).toFixed(1)} mm`;
  const lbl = new CSS2DObject(el);
  lbl.position.copy(q0).add(q1).multiplyScalar(0.5);
  grp.add(lbl);
}
function updateDims(){
  clearDims();
  if (!showDims || !built || !group) return;
  let boxes;
  if (viewMode === 'exploded' && built.pieces.length > 1) return;   // pieces are pulled apart, sizes would mislead
  if (viewMode === 'print' && built.pieces.length > 1){
    boxes = built.pieces.map(p => { const b = new THREE.Box3(); p.meshes.forEach(m => b.expandByObject(m)); return b; });
  } else boxes = [new THREE.Box3().setFromObject(group)];
  const css = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim() || '#6b7078';
  const mat = new THREE.LineBasicMaterial({color: new THREE.Color(css)});
  dimGroup = new THREE.Group();
  for (const b of boxes){
    const z = b.min.z, size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y);
    addDim(dimGroup, new THREE.Vector3(b.min.x, b.min.y, z), new THREE.Vector3(b.max.x, b.min.y, z), new THREE.Vector3(0, -1, 0), size, mat);
    addDim(dimGroup, new THREE.Vector3(b.min.x, b.min.y, z), new THREE.Vector3(b.min.x, b.max.y, z), new THREE.Vector3(-1, 0, 0), size, mat);
  }
  scene.add(dimGroup);
}
document.getElementById('dimBtn').onclick = e => {
  showDims = !showDims; e.currentTarget.classList.toggle('on', showDims); updateDims();
};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => updateDims());

function setCam(kind){
  camKind = kind;
  if (!frame) return;
  const r = frame.size*0.65/Math.tan(camera.fov*Math.PI/360)/Math.min(1, camera.aspect);
  const c = frame.c;
  controls.target.copy(c);
  if (kind === 'top') camera.position.set(c.x, c.y - 0.001, c.z + r);
  else if (kind === 'bottom') camera.position.set(c.x, c.y - 0.001, c.z - r);
  else camera.position.set(c.x + r*0.25, c.y - r*0.75, c.z + r*0.65);
  camera.up.set(0,0,1);
  if (kind === 'top' || kind === 'bottom') camera.up.set(0,1,0);
  controls.update();
}
document.querySelectorAll('#viewBtns button[data-cam]').forEach(b => b.onclick = () => setCam(b.dataset.cam));
document.querySelectorAll('#modeBtns button').forEach(b => b.onclick = () => {
  viewMode = b.dataset.mode;
  document.querySelectorAll('#modeBtns button').forEach(x => x.classList.toggle('on', x === b));
  applyMode(true);
});

// A sub-micron nudge per vertex keeps the cap triangulator from dropping collinear
// points (e.g. letters sitting on one baseline), which would leave gaps in the mesh.
let jit = 0;
const J = () => { jit = (jit * 1103515245 + 12345) % 2147483648; return (jit / 2147483648 - 0.5) * 4e-4; };
function shapesFrom(comps, cx, cy){
  jit = 1;
  const V = ([x,y]) => new THREE.Vector2(x - cx + J(), cy - y + J());
  return comps.map(c => {
    const sh = new THREE.Shape(c.outer.map(V));
    sh.holes = c.holes.map(h => new THREE.Path(h.map(V)));
    return sh;
  });
}

function pieceGeoms(piece, res){
  const out = [];
  for (const L of piece.layers){
    if (!L.paths.length) continue;
    const comps = compsOf(L.paths).map(c => ({outer: fromC(c.outer), holes: c.holes.map(fromC)}));
    if (!comps.length) continue;
    const g = new THREE.ExtrudeGeometry(shapesFrom(comps, res.cx, res.cy), {depth: L.z1 - L.z0, bevelEnabled: false});
    g.translate(0, 0, L.z0);
    g.computeBoundingBox();
    out.push({g, kind: L.kind});
  }
  return out;
}

const M4 = () => new THREE.Matrix4();
function pieceMatrices(mode){
  const {pieces, split, o} = built, n = pieces.length;
  if (n === 1 || mode === 'assembled') return pieces.map(() => M4());
  if (mode === 'exploded') return pieces.map(p => M4().makeTranslation(
    (p.c - (split.nx-1)/2) * 14, -(p.r - (split.ny-1)/2) * 14, p.type === 'B' ? 5 : 0));
  // print layout: B pieces flipped over, each turned to fit the bed, laid out in the same grid
  const locals = pieces.map(p => {
    let m = M4();
    if (p.type === 'B') m = M4().makeTranslation(0, 0, o.total).multiply(M4().makeRotationX(Math.PI));
    const asIs = p.w <= o.bedW && p.h <= o.bedD, turned = p.w <= o.bedD && p.h <= o.bedW;
    if (!asIs && turned) m = M4().makeRotationZ(Math.PI/2).multiply(m);
    return m;
  });
  const boxes = pieces.map((p, i) => {
    const b = new THREE.Box3();
    for (const {g} of p.geoms) b.union(g.boundingBox.clone().applyMatrix4(locals[i]));
    return b;
  });
  const GAP = 40;   // room between pieces for the dimension labels
  const colW = Array(split.nx).fill(0), rowH = Array(split.ny).fill(0);
  pieces.forEach((p, i) => {
    colW[p.c] = Math.max(colW[p.c], boxes[i].max.x - boxes[i].min.x);
    rowH[p.r] = Math.max(rowH[p.r], boxes[i].max.y - boxes[i].min.y);
  });
  const sum = (arr, k) => arr.slice(0, k).reduce((t, v) => t + v, 0);
  const totW = sum(colW, colW.length) + (split.nx-1)*GAP, totH = sum(rowH, rowH.length) + (split.ny-1)*GAP;
  return locals.map((m, i) => {
    const p = pieces[i], b = boxes[i];
    const cx = sum(colW, p.c) + p.c*GAP + colW[p.c]/2 - totW/2;
    const cy = totH/2 - (sum(rowH, p.r) + p.r*GAP + rowH[p.r]/2);
    return M4().makeTranslation(cx - (b.min.x + b.max.x)/2, cy - (b.min.y + b.max.y)/2, 0).multiply(m);
  });
}

function applyMode(reframe){
  if (!built) return;
  const mats = pieceMatrices(viewMode);
  built.pieces.forEach((p, i) => p.meshes.forEach(m => { m.matrix.copy(mats[i]); m.matrixWorldNeedsUpdate = true; }));
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const size = Math.max(box.max.x - box.min.x, box.max.y - box.min.y, 1);
  const prev = frame;
  frame = {c: box.getCenter(new THREE.Vector3()), size};
  updateDims();
  updatePieceLabels();
  if (reframe || !prev || Math.abs(prev.size - size)/prev.size > 0.35) setCam(camKind);
}

let numGroup = null;
function updatePieceLabels(){
  if (numGroup){ scene.remove(numGroup); numGroup.traverse(ob => { if (ob.isCSS2DObject) ob.element.remove(); }); numGroup = null; }
  if (!built || built.pieces.length < 2) return;
  numGroup = new THREE.Group();
  built.pieces.forEach((p, i) => {
    const b = new THREE.Box3(); p.meshes.forEach(m => b.expandByObject(m));
    const el = document.createElement('div');
    el.className = 'pnum'; el.textContent = String(i + 1);
    el.title = pieceName(built.split, p, i);
    const lbl = new CSS2DObject(el);
    lbl.position.set((b.min.x + b.max.x)/2, (b.min.y + b.max.y)/2, b.max.z + 0.5);
    numGroup.add(lbl);
  });
  scene.add(numGroup);
}
function pieceName(split, p, i){
  return `Piece ${i+1}` + (split.nx > 1 && split.ny > 1 ? ` · row ${p.r+1}, col ${p.c+1}` : '') + (p.type === 'B' ? ' · flipped' : '');
}

function showResult(res, split, o){
  if (group){ scene.remove(group); group.traverse(m => m.geometry && m.geometry.dispose()); }
  clearDims();
  group = new THREE.Group();
  const n = split.n;
  built = {res, split, o, pieces: split.pieces.map((p, i) => {
    const geoms = pieceGeoms(p, res);
    const meshes = geoms.map(({g, kind}) => {
      const m = new THREE.Mesh(g, MATS[kind][p.type === 'B' ? 1 : 0]);
      m.matrixAutoUpdate = false; group.add(m); return m;
    });
    return {type: p.type, r: p.r, c: p.c, w: p.w, h: p.h, geoms, meshes};
  })};
  scene.add(group);
  document.getElementById('modeBtns').classList.toggle('hidden', n < 2);
  applyMode(false);
}

function exportObjects(base){
  const mats = pieceMatrices('print'), n = built.pieces.length;
  return built.pieces.map((p, i) => ({
    name: n > 1 ? `${base} piece ${i+1}${p.type === 'B' ? ' (flipped)' : ''}` : base,
    shells: shellsFromGeoms(p.geoms.map(({g}) => g.clone().applyMatrix4(mats[i]))),
  }));
}

/* ============================== UI ============================== */
const $ = id => document.getElementById(id);
const state = {src: 'text', align: 'center', count: 2, dir: 'v', customFont: null, svgText: null, svgName: '', splitOv: {key: '', v: [], h: []}};
const fontCache = new Map();

for (const [name, slug, weights] of FONTS){
  for (const w of weights){
    const opt = document.createElement('option');
    opt.value = `${slug}|${w}`;
    opt.textContent = weights.length > 1 ? `${name} ${WEIGHT_NAME[w]}` : name;
    if (slug === 'roboto' && w === 900) opt.selected = true;
    $('font').appendChild(opt);
  }
}

function seg(id, key, cast = v => v){
  $(id).querySelectorAll('button').forEach(b => b.onclick = () => {
    $(id).querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    state[key] = cast(b.dataset.v);
    if (key === 'src'){ $('textOpts').classList.toggle('hidden', state.src !== 'text'); $('svgOpts').classList.toggle('hidden', state.src !== 'svg'); }
    schedule();
  });
}
seg('srcSeg', 'src'); seg('alignSeg', 'align'); seg('countSeg', 'count', Number); seg('dirSeg', 'dir');

async function getFont(){
  if (state.customFont) return state.customFont;
  const [slug, w] = $('font').value.split('|');
  const url = fontUrl(slug, w);
  if (!fontCache.has(url)){
    fontCache.set(url, fetch(url).then(r => { if (!r.ok) throw new Error('Could not download that font.'); return r.arrayBuffer(); }).then(b => opentype.parse(b)));
  }
  try { return await fontCache.get(url); } catch (e){ fontCache.delete(url); throw e; }
}

$('fontFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    if (/\.woff2$/i.test(f.name)) throw new Error('WOFF2 is not supported, use TTF, OTF or WOFF.');
    state.customFont = opentype.parse(await f.arrayBuffer());
    const opt = document.createElement('option'); opt.value = 'custom'; opt.textContent = `Uploaded: ${f.name}`;
    $('font').querySelector('option[value=custom]')?.remove(); $('font').prepend(opt); $('font').value = 'custom';
  } catch (err){ state.customFont = null; showError(err.message || 'Could not read that font file.'); return; }
  schedule();
};
$('font').addEventListener('change', () => { if ($('font').value !== 'custom') state.customFont = null; });

$('svgFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  state.svgText = await f.text(); state.svgName = f.name.replace(/\.svg$/i, '');
  $('fname').value = state.svgName + '-stencil';
  schedule();
};

['text','font','height','spacing','lineSpacing','svgWidth','margin','radius','total','gap','tabWidth','bedW','bedD','overlap']
  .forEach(id => $(id).addEventListener('input', schedule));

$('splitReset').onclick = () => { state.splitOv.v = []; state.splitOv.h = []; $('splitList').dataset.key = ''; schedule(); };

const num = (id, d) => { const v = parseFloat($(id).value); return isFinite(v) ? v : d; };
function readOpts(){
  const total = Math.max(0.6, num('total', 3));
  return {
    height: Math.max(1, num('height', 30)), spacing: num('spacing', 0), lineSpacing: Math.max(0.3, num('lineSpacing', 1)),
    align: state.align, margin: Math.max(1, num('margin', 10)), radius: Math.max(0, num('radius', 0)),
    total, gap: Math.min(total - 0.2, Math.max(0.2, num('gap', 2))),
    tabWidth: Math.max(0.4, num('tabWidth', 2)), count: state.count, dir: state.dir, svgWidth: Math.max(1, num('svgWidth', 100)),
    bedW: Math.max(30, num('bedW', 220)), bedD: Math.max(30, num('bedD', 220)), overlap: Math.max(4, num('overlap', 12)),
    splitOv: state.splitOv,
  };
}

let timer = null, runId = 0, current = null;
function schedule(){ clearTimeout(timer); timer = setTimeout(rebuild, 220); }

function showError(msg){
  $('status').innerHTML = `<div class="warn">${msg}</div>`;
  $('dl3mf').disabled = true; $('stlBtns').innerHTML = ''; current = null;
}

function renderSplits(split){
  const box = $('splitBox'), list = $('splitList');
  if (split.n < 2){ box.classList.add('hidden'); list.dataset.key = ''; return; }
  box.classList.remove('hidden');
  if (state.splitOv.key !== split.key) state.splitOv = {key: split.key, v: [], h: []};
  const name = cut => `${cut.fam === 'v' ? 'Vertical' : 'Horizontal'} cut${split.cuts.filter(c => c.fam === cut.fam).length > 1 ? ' ' + (cut.i + 1) : ''}`;
  if (list.dataset.key !== split.key){
    list.dataset.key = split.key; list.innerHTML = '';
    split.cuts.forEach(cut => {
      const d = document.createElement('div'); d.className = 'split';
      d.innerHTML = `<div class="lbl"><b></b><span></span></div><input type="range" min="0" step="0.5">`;
      d.querySelector('b').textContent = name(cut);
      const r = d.querySelector('input');
      r.setAttribute('aria-label', name(cut) + ' position');
      r.max = cut.max.toFixed(1); r.value = cut.pos;
      r.oninput = () => { state.splitOv[cut.fam][cut.i] = parseFloat(r.value); schedule(); };
      list.appendChild(d);
    });
  }
  [...list.children].forEach((d, q) => {
    const cut = split.cuts[q]; if (!cut) return;
    const moved = state.splitOv[cut.fam][cut.i] != null;
    d.querySelector('span').textContent = `${cut.pos.toFixed(0)} mm from ${cut.fam === 'v' ? 'left' : 'top'}${moved ? ' · moved' : ''}`;
    const r = d.querySelector('input');
    r.max = cut.max.toFixed(1);
    if (!moved && document.activeElement !== r) r.value = cut.pos;
  });
}

function renderDownloads(split){
  const box = $('stlBtns'); box.innerHTML = '';
  const n = split.n;
  split.pieces.forEach((p, i) => {
    const b = document.createElement('button');
    b.className = 'btn alt';
    b.textContent = n > 1 ? `STL ${i+1}` : 'STL';
    b.title = n > 1 ? pieceName(split, p, i) : 'Whole stencil';
    b.onclick = () => {
      if (!current) return;
      const obs = exportObjects(fileBase());
      download(makeSTL(obs[i].shells), n > 1 ? `${fileBase()}-piece${i+1}.stl` : `${fileBase()}.stl`);
    };
    box.appendChild(b);
  });
  $('dl3mf').disabled = false;
  $('dl3mf').textContent = n > 1 ? `Download 3MF (all ${n} pieces)` : 'Download 3MF';
  $('printHint').textContent = n > 1
    ? 'Print every piece exactly as exported: the flipped pieces are already upside down so their overlap lies flat on the bed. The numbers in the preview show where each piece goes. Glue the overlaps with the pegs in the holes. The side without tabs goes against the wall.'
    : 'Print it flat exactly as shown. The side on the bed goes against the wall; the tabs end up on the side facing you.';
}

async function rebuild(){
  const id = ++runId;
  const o = readOpts();
  $('busy').classList.remove('hidden');
  try {
    let contours, fill = NZ, notes = null;
    if (state.src === 'text'){
      const text = $('text').value;
      if (!text.trim()){ showError('Type some text to make a stencil.'); return; }
      const font = await getFont();
      if (id !== runId) return;
      contours = textToPaths(font, text, o);
    } else {
      if (!state.svgText){ showError('Choose an SVG file to make a stencil from it.'); return; }
      const r = svgToPaths(state.svgText, o.svgWidth);
      contours = r.contours; notes = r.notes;
    }
    await new Promise(r => setTimeout(r));
    if (id !== runId) return;
    const res = buildStencil(contours, fill, o);
    if (!res){ showError('Nothing to cut — the text or artwork has no filled shapes.'); return; }
    const split = makePieces(res, o);
    if (id !== runId) return;
    showResult(res, split, o);
    current = {res, split, o};
    window.__stencil = current;
    let html = `<div class="stat"><span>Stencil</span><b>${res.width.toFixed(1)} × ${res.height.toFixed(1)} × ${o.total} mm</b></div>`;
    if (split.n > 1){
      html += `<div class="stat"><span>Pieces</span><b>${split.nx > 1 && split.ny > 1 ? `${split.n} (${split.ny} rows × ${split.nx} columns)` : split.n}</b></div>`;
      split.pieces.forEach((p, i) => html += `<div class="stat sub"><span>${pieceName(split, p, i)}</span><b>${p.w.toFixed(0)} × ${p.h.toFixed(0)} mm</b></div>`);
    }
    html += `<div class="stat"><span>Enclosed pieces</span><b>${res.islands}</b></div>
      <div class="stat"><span>Tabs added</span><b>${res.tabCount}</b></div>`;
    if (split.loose) html += `<div class="warn">${split.loose} loose bit${split.loose > 1 ? 's' : ''} would fall out. Try the other tab direction, a wider tab${split.n > 1 ? ', or move a split' : ''}.</div>`;
    split.pieces.forEach((p, i) => { if (!p.fits) html += `<div class="warn">${split.n > 1 ? `Piece ${i+1}` : 'The stencil'} is ${p.w.toFixed(0)} × ${p.h.toFixed(0)} mm and won't fit the ${o.bedW} × ${o.bedD} mm bed.</div>`; });
    for (const w of split.warn) html += `<div class="warn">${w}</div>`;
    if (notes && notes.skippedStroke) html += `<div class="warn">${notes.skippedStroke} unfilled (outline-only) shape${notes.skippedStroke>1?'s were':' was'} ignored.</div>`;
    if (notes && notes.skippedOther) html += `<div class="warn">${notes.skippedOther} text, image or &lt;use&gt; element${notes.skippedOther>1?'s were':' was'} ignored. Convert them to paths in your editor.</div>`;
    $('status').innerHTML = html;
    renderSplits(split);
    renderDownloads(split);
  } catch (err){
    console.error(err);
    if (id === runId) showError(err.message || 'Something went wrong building the stencil.');
  } finally {
    if (id === runId) $('busy').classList.add('hidden');
  }
}

function download(blob, name){
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const fileBase = () => ($('fname').value.trim() || 'stencil').replace(/[\\/:*?"<>|]+/g, '-');
$('dl3mf').onclick = () => { if (current) download(make3MF(exportObjects(fileBase()), fileBase()), fileBase() + '.3mf'); };

// hooks for testing
window.StencilMaker = {buildStencil, makePieces, textToPaths, svgToPaths, shellsFromGeoms, make3MF, makeSTL, exportObjects, pieceMatrices};

rebuild();
