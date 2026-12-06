/**
 * Gera os cabelos do personagem (usado por scripts/personagem.mts).
 *
 * Cada cabelo é um monte de mechas: nascem no couro cabeludo, são penteadas para longe da risca, caem com a
 * gravidade e desviam da cabeça, do rosto e dos ombros. Cada mecha vira uma corrente de cápsulas; a união suave
 * de todas forma um campo de distância, que vira malha (surface nets) e é simplificada (meshoptimizer).
 */
import { MeshoptSimplifier } from "meshoptimizer";

export type V3 = [number, number, number];

export interface Head {
  /** posições (m), já com os pés em y = 0 */
  P: Float32Array;
  /** normais por vértice (só valem para os vértices de `collide`) */
  N: Float32Array;
  /** vértices da pele da cabeça/pescoço */
  head: number[];
  /** vértices que o cabelo não atravessa (cabeça, pescoço, roupa do tronco) */
  collide: number[];
  /** vértices das orelhas (não nasce cabelo; o cabelo não fica preso a eles) */
  ears: Set<number>;
  eye: V3;
  top: V3;
  neck: V3;
  female: boolean;
}

export interface HairMesh {
  pos: Float32Array;
  index: Uint32Array;
  bind: Uint16Array;
}

const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** grade espacial simples (pontos) */
class Grid {
  private cells = new Map<number, number[]>();
  constructor(
    private pts: (i: number) => V3,
    ids: number[],
    private cell: number,
  ) {
    for (const i of ids) {
      const k = this.key(pts(i));
      const c = this.cells.get(k);
      if (c) c.push(i);
      else this.cells.set(k, [i]);
    }
  }
  private key([x, y, z]: V3) {
    return this.k(Math.floor(x / this.cell), Math.floor(y / this.cell), Math.floor(z / this.cell));
  }
  private k(i: number, j: number, l: number) {
    return ((i + 512) * 1024 + (j + 512)) * 1024 + (l + 512);
  }
  nearest(p: V3, r = 1): number {
    const ci = Math.floor(p[0] / this.cell), cj = Math.floor(p[1] / this.cell), cl = Math.floor(p[2] / this.cell);
    let best = -1, bd = Infinity;
    for (let a = -r; a <= r; a++)
      for (let b = -r; b <= r; b++)
        for (let c = -r; c <= r; c++)
          for (const i of this.cells.get(this.k(ci + a, cj + b, cl + c)) ?? []) {
            const q = this.pts(i);
            const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
            if (d < bd) {
              bd = d;
              best = i;
            }
          }
    return best;
  }
}

// ------------------------------------------------------------------ penteados

export interface Style {
  /** comprimento máximo da mecha (m) */
  maxLen: number;
  /** a mecha para quando passa desta altura (relativa aos olhos) */
  endY: number;
  /** raio da mecha na raiz e na ponta */
  r0: number;
  r1: number;
  /** quanto a mecha fica colada à cabeça (0 = cai solta) */
  hug: number;
  /** distância das mechas até a pele */
  lift: number;
  /** franja: as mechas da frente caem para o lado do rosto */
  fringe: boolean;
  /** risca (x relativo ao centro) */
  part: number;
  /** quanto as mechas se fundem (união suave, m): pouco = mechas marcadas */
  blend: number;
}

export function styleFor(female: boolean, size: number): Style {
  const base = { part: 0.022, fringe: true, blend: 0.005 };
  if (size === 0)
    return female
      ? { ...base, maxLen: 0.1, endY: -0.04, r0: 0.0085, r1: 0.0062, hug: 0.85, lift: 0.005, blend: 0.0035 }
      : { ...base, maxLen: 0.06, endY: 0.0, r0: 0.0075, r1: 0.006, hug: 1, lift: 0.004, fringe: false, blend: 0.003 };
  if (size === 1) return { ...base, maxLen: 0.25, endY: -0.09, r0: 0.0105, r1: 0.0075, hug: 0.6, lift: 0.006 };
  if (size === 2) return { ...base, maxLen: 0.42, endY: -0.21, r0: 0.012, r1: 0.0095, hug: 0.5, lift: 0.007, blend: 0.006 };
  return { ...base, maxLen: 0.75, endY: -0.48, r0: 0.014, r1: 0.011, hug: 0.45, lift: 0.008, blend: 0.009 };
}

interface Lock {
  pts: V3[];
  r: number[];
}

/** Couro cabeludo: acima da linha do cabelo, que sobe na testa, desce nas costeletas e mais ainda na nuca. */
function scalp(h: Head, zc: number): number[] {
  const out: number[] = [];
  for (const v of h.head) {
    if (h.ears.has(v)) continue;
    const x = h.P[v * 3], y = h.P[v * 3 + 1] - h.eye[1], z = h.P[v * 3 + 2] - zc;
    const th = Math.abs(Math.atan2(x, z)) / Math.PI; // 0 frente, 1 nuca
    // altura da linha do cabelo (relativa aos olhos) conforme o ângulo em volta da cabeça
    const line = [
      [0, 0.052],
      [0.18, 0.046],
      [0.3, 0.024],
      [0.4, -0.008],
      [0.55, 0.005],
      [0.75, -0.04],
      [1, -0.06],
    ];
    let hl = line[line.length - 1][1];
    for (let i = 0; i < line.length - 1; i++)
      if (th >= line[i][0] && th <= line[i + 1][0]) {
        const t = (th - line[i][0]) / (line[i + 1][0] - line[i][0]);
        hl = line[i][1] + (line[i + 1][1] - line[i][1]) * t;
        break;
      }
    if (y > hl) out.push(v);
  }
  return out;
}

/** escolhe raízes espalhadas (distância mínima entre elas) */
function roots(h: Head, cand: number[], gap: number, seed: number): number[] {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const order = cand.map((v) => [v, rnd()] as [number, number]).sort((a, b) => a[1] - b[1]);
  const picked: V3[] = [];
  const out: number[] = [];
  for (const [v] of order) {
    const p: V3 = [h.P[v * 3], h.P[v * 3 + 1], h.P[v * 3 + 2]];
    if (picked.some((q) => (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2 < gap * gap)) continue;
    picked.push(p);
    out.push(v);
  }
  return out;
}

function grow(h: Head, st: Style, seed: number): { locks: Lock[]; cap: [V3, number][] } {
  const P = (i: number): V3 => [h.P[i * 3], h.P[i * 3 + 1], h.P[i * 3 + 2]];
  const Nn = (i: number): V3 => [h.N[i * 3], h.N[i * 3 + 1], h.N[i * 3 + 2]];
  const grid = new Grid(P, h.collide, 0.02);
  /** distância (aprox.) até a pele/roupa e a normal ali */
  const surf = (p: V3): [number, V3] => {
    const i = grid.nearest(p, 2);
    if (i < 0) return [1, [0, 1, 0]];
    const n = Nn(i);
    return [dot(sub(p, P(i)), n), n];
  };
  const tangent = (v: V3, n: V3): V3 => norm(sub(v, [n[0] * dot(v, n), n[1] * dot(v, n), n[2] * dot(v, n)]));
  // centro da cabeça (entre a testa e a nuca, na altura da testa)
  const mid = h.head.filter((v) => Math.abs(h.P[v * 3]) < 0.02 && Math.abs(h.P[v * 3 + 1] - h.eye[1] - 0.035) < 0.01);
  const zc = (Math.max(...mid.map((v) => h.P[v * 3 + 2])) + Math.min(...mid.map((v) => h.P[v * 3 + 2]))) / 2;
  const zFace = Math.max(...mid.map((v) => h.P[v * 3 + 2]));
  /** o rosto fica livre: um elipsoide na frente dele empurra as mechas para fora */
  const face = (p: V3): V3 => {
    const c: V3 = [0, h.eye[1] - 0.035, zFace - 0.035];
    const r: V3 = [0.062, 0.1, 0.075];
    const q: V3 = [(p[0] - c[0]) / r[0], (p[1] - c[1]) / r[1], (p[2] - c[2]) / r[2]];
    const l = len(q);
    if (l >= 1 || p[2] < c[2]) return p;
    return [c[0] + (q[0] / l) * r[0], c[1] + (q[1] / l) * r[1], c[2] + (q[2] / l) * r[2]];
  };
  const sc = scalp(h, zc);
  // touca: esferas sobre todo o couro cabeludo, para não aparecer pele entre as mechas
  const cap: [V3, number][] = sc.map((v) => [add(P(v), Nn(v), st.lift * 0.6), st.r0 * 0.75]);
  const locks: Lock[] = [];
  const rs = roots(h, sc, st.r0 * 0.9, seed);
  let s = seed * 7 + 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const step = 0.005;
  const minD = st.lift + st.r0 * 0.4;
  for (const v of rs) {
    const n = Nn(v);
    const p0 = add(P(v), n, st.lift);
    const x = p0[0], yr = p0[1] - h.eye[1], zr = p0[2] - zc;
    // penteado: para longe da risca e para trás; a franja cai para o lado; a nuca desce
    const side = Math.sign(x - st.part) || 1;
    let want: V3 = [side * 0.75, -0.25, -0.65];
    if (zr > 0.04 && yr > 0.03) want = st.fringe ? [side * 1, -0.7, 0.2] : [side * 0.45, 0.05, -1];
    if (yr < 0.015) want = [Math.sign(x) * 0.1, -1, -0.25];
    let d = tangent(want, n);
    const L = st.maxLen * (0.85 + rnd() * 0.15);
    const endY = h.eye[1] + st.endY + (rnd() - 0.5) * 0.015;
    const pts: V3[] = [p0];
    let p = p0;
    let total = 0;
    while (total < L && p[1] > endY) {
      const [dist, sn] = surf(p);
      const onHead = p[1] > h.eye[1] - 0.02 && dist < minD + 0.02;
      // gravidade: fraca enquanto a mecha está penteada sobre a cabeça, forte quando cai solta
      const g = onHead ? (1 - st.hug) * Math.min(1, total / 0.05) * 0.5 : Math.min(1, total / 0.03);
      d = norm(add(d, [0, -1, 0], 0.16 * g + 0.01));
      // cabelo comprido cai para as costas (por cima dos ombros), não em tubos na frente do peito
      if (st.maxLen > 0.3 && p[1] < h.neck[1] + 0.05 && p[2] > h.neck[2] - 0.08) d = norm(add(d, [0, 0, -1], 0.35));
      if (onHead && st.hug > 0) d = norm(add(d, tangent(d, sn), st.hug));
      let np = face(add(p, d, step));
      const [nd, nn] = surf(np);
      if (nd < minD) np = add(np, nn, minD - nd);
      else if (onHead && nd > minD) np = add(np, nn, -(nd - minD) * st.hug * 0.6);
      // a direção segue o caminho real (curva lisa)
      const mv = sub(np, p);
      if (len(mv) < 1e-5) break;
      d = norm(add(d, norm(mv), 0.6));
      total += len(mv);
      p = np;
      pts.push(p);
    }
    if (pts.length < 3) continue;
    const r = pts.map((_, i) => st.r0 + (st.r1 - st.r0) * Math.pow(i / (pts.length - 1), 1.5));
    locks.push({ pts, r });
  }
  return { locks, cap };
}

// ------------------------------------------------------------------ malha

/** união suave (polinomial) */
const smin = (a: number, b: number, k: number) => {
  const hh = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - hh * hh * k * 0.25;
};

function capsule(p: V3, a: V3, b: V3, ra: number, rb: number): number {
  const ab = sub(b, a), ap = sub(p, a);
  const t = Math.max(0, Math.min(1, dot(ap, ab) / (dot(ab, ab) || 1)));
  return len(sub(ap, [ab[0] * t, ab[1] * t, ab[2] * t])) - (ra + (rb - ra) * t);
}

function surfaceNets(locks: Lock[], cap: [V3, number][], h: number, K: number): { pos: Float32Array; index: Uint32Array } {
  // segmentos e a grade de busca
  const segs: [V3, V3, number, number][] = cap.map(([p, r]) => [p, p, r, r]);
  for (const l of locks) for (let i = 0; i < l.pts.length - 1; i++) segs.push([l.pts[i], l.pts[i + 1], l.r[i], l.r[i + 1]]);
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const [a, b, r] of segs)
    for (const q of [a, b])
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], q[k] - r - 0.01);
        hi[k] = Math.max(hi[k], q[k] + r + 0.01);
      }
  const nx = Math.ceil((hi[0] - lo[0]) / h) + 1, ny = Math.ceil((hi[1] - lo[1]) / h) + 1, nz = Math.ceil((hi[2] - lo[2]) / h) + 1;
  const C = 0.024;
  const bucket = new Map<number, number[]>();
  const bk = (i: number, j: number, k: number) => (i * 4096 + j) * 4096 + k;
  segs.forEach(([a, b, ra, rb], s) => {
    const r = Math.max(ra, rb) + 0.008;
    const i0 = Math.floor((Math.min(a[0], b[0]) - r - lo[0]) / C), i1 = Math.floor((Math.max(a[0], b[0]) + r - lo[0]) / C);
    const j0 = Math.floor((Math.min(a[1], b[1]) - r - lo[1]) / C), j1 = Math.floor((Math.max(a[1], b[1]) + r - lo[1]) / C);
    const k0 = Math.floor((Math.min(a[2], b[2]) - r - lo[2]) / C), k1 = Math.floor((Math.max(a[2], b[2]) + r - lo[2]) / C);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++)
        for (let k = k0; k <= k1; k++) {
          const key = bk(i, j, k);
          const c = bucket.get(key);
          if (c) c.push(s);
          else bucket.set(key, [s]);
        }
  });
  const f = new Float32Array(nx * ny * nz).fill(1);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++)
      for (let k = 0; k < nz; k++) {
        const p: V3 = [lo[0] + i * h, lo[1] + j * h, lo[2] + k * h];
        const list = bucket.get(bk(Math.floor((p[0] - lo[0]) / C), Math.floor((p[1] - lo[1]) / C), Math.floor((p[2] - lo[2]) / C)));
        if (!list) continue;
        let d = 1;
        for (const s of list) {
          const [a, b, ra, rb] = segs[s];
          d = smin(d, capsule(p, a, b, ra, rb), K);
        }
        f[(i * ny + j) * nz + k] = d;
      }
  const at = (i: number, j: number, k: number) => f[(i * ny + j) * nz + k];
  // um vértice por célula que cruza a superfície (média dos cruzamentos nas arestas)
  const vid = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const pos: number[] = [];
  const E = [
    [0, 0, 0, 1, 0, 0],
    [0, 1, 0, 1, 1, 0],
    [0, 0, 1, 1, 0, 1],
    [0, 1, 1, 1, 1, 1],
    [0, 0, 0, 0, 1, 0],
    [1, 0, 0, 1, 1, 0],
    [0, 0, 1, 0, 1, 1],
    [1, 0, 1, 1, 1, 1],
    [0, 0, 0, 0, 0, 1],
    [1, 0, 0, 1, 0, 1],
    [0, 1, 0, 0, 1, 1],
    [1, 1, 0, 1, 1, 1],
  ];
  const cid = (i: number, j: number, k: number) => (i * (ny - 1) + j) * (nz - 1) + k;
  for (let i = 0; i < nx - 1; i++)
    for (let j = 0; j < ny - 1; j++)
      for (let k = 0; k < nz - 1; k++) {
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (const [a, b, c, d, e, g] of E) {
          const va = at(i + a, j + b, k + c), vb = at(i + d, j + e, k + g);
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb);
          sx += a + (d - a) * t;
          sy += b + (e - b) * t;
          sz += c + (g - c) * t;
          n++;
        }
        if (!n) continue;
        vid[cid(i, j, k)] = pos.length / 3;
        pos.push(lo[0] + (i + sx / n) * h, lo[1] + (j + sy / n) * h, lo[2] + (k + sz / n) * h);
      }
  // um quadrilátero por aresta da grade que cruza a superfície
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (let i = 1; i < nx - 1; i++)
    for (let j = 1; j < ny - 1; j++)
      for (let k = 1; k < nz - 1; k++) {
        const v = at(i, j, k);
        if (i < nx - 1 && v < 0 !== at(i + 1, j, k) < 0)
          quad(vid[cid(i, j - 1, k - 1)], vid[cid(i, j, k - 1)], vid[cid(i, j, k)], vid[cid(i, j - 1, k)], v < 0);
        if (j < ny - 1 && v < 0 !== at(i, j + 1, k) < 0)
          quad(vid[cid(i - 1, j, k - 1)], vid[cid(i - 1, j, k)], vid[cid(i, j, k)], vid[cid(i, j, k - 1)], v < 0);
        if (k < nz - 1 && v < 0 !== at(i, j, k + 1) < 0)
          quad(vid[cid(i - 1, j - 1, k)], vid[cid(i, j - 1, k)], vid[cid(i, j, k)], vid[cid(i - 1, j, k)], v < 0);
      }
  return { pos: Float32Array.from(pos), index: Uint32Array.from(idx) };
}

/** suaviza (Taubin: encolhe e desencolhe) para tirar os degraus da grade */
function smooth(pos: Float32Array, index: Uint32Array, iters: number) {
  const n = pos.length / 3;
  const nb: Set<number>[] = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < index.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = index[t + e], b = index[t + ((e + 1) % 3)];
      nb[a].add(b);
      nb[b].add(a);
    }
  const tmp = new Float32Array(pos.length);
  for (let it = 0; it < iters * 2; it++) {
    const lam = it % 2 ? -0.53 : 0.5;
    for (let v = 0; v < n; v++) {
      const s = nb[v];
      if (!s.size) {
        tmp.set(pos.subarray(v * 3, v * 3 + 3), v * 3);
        continue;
      }
      for (let k = 0; k < 3; k++) {
        let m = 0;
        for (const u of s) m += pos[u * 3 + k];
        m /= s.size;
        tmp[v * 3 + k] = pos[v * 3 + k] + lam * (m - pos[v * 3 + k]);
      }
    }
    pos.set(tmp);
  }
}

export async function makeHair(h: Head, size: number, targetTris: number, seed = 5): Promise<HairMesh> {
  const st = styleFor(h.female, size);
  const { locks, cap } = grow(h, st, seed + size * 31 + (h.female ? 7 : 0));
  const raw = surfaceNets(locks, cap, 0.003, st.blend);
  smooth(raw.pos, raw.index, 7);
  await MeshoptSimplifier.ready;
  const [simp] = MeshoptSimplifier.simplify(raw.index, raw.pos, 3, targetTris * 3, 0.05);
  // só os vértices usados
  const map = new Map<number, number>();
  const index = Uint32Array.from(simp, (v) => (map.has(v) ? map.get(v)! : (map.set(v, map.size), map.size - 1)));
  const pos = new Float32Array(map.size * 3);
  for (const [o, nv] of map) pos.set(raw.pos.subarray(o * 3, o * 3 + 3), nv * 3);
  // cada vértice preso ao vértice da cabeça/tronco mais próximo (nunca à orelha)
  const P = (i: number): V3 => [h.P[i * 3], h.P[i * 3 + 1], h.P[i * 3 + 2]];
  const grid = new Grid(
    P,
    h.collide.filter((v) => !h.ears.has(v)),
    0.03,
  );
  const bind = new Uint16Array(map.size);
  for (let i = 0; i < map.size; i++) {
    let b = grid.nearest([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], 1);
    if (b < 0) b = grid.nearest([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], 4);
    bind[i] = Math.max(0, b);
  }
  return { pos, index, bind };
}
