/**
 * Gera os cabelos do personagem (usado por scripts/personagem.mts).
 *
 * Cada cabelo é um monte de mechas: nascem no couro cabeludo, são penteadas (para longe da risca na frente, a partir
 * do redemoinho atrás), caem com a gravidade e desviam da cabeça, do rosto e dos ombros. Cada mecha vira uma fita
 * fina ("card") deitada sobre a cabeça, onde o navegador desenha uma textura de fios (veja src/components/avatar/hair.ts).
 * Por baixo das fitas, uma touca: as faces do couro cabeludo pintadas na cor do cabelo, para não aparecer pele.
 */
export type V3 = [number, number, number];

export interface Head {
  /** posições (m), já com os pés em y = 0 */
  P: Float32Array;
  /** normais por vértice (só valem para os vértices de `collide`) */
  N: Float32Array;
  /** faces (quadriláteros/triângulos) da pele */
  faces: number[][];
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
  /** fitas: posição, (u, v) da textura e vértice do corpo que cada vértice segue */
  pos: Float32Array;
  uv: Float32Array;
  index: Uint32Array;
  bind: Uint16Array;
  /** touca: triângulos da pele (índices do corpo) e vértices de fora dela (linha do cabelo: cor da pele) */
  cap: Uint16Array;
  edge: Uint16Array;
  /** centro da cabeça (o navegador calcula as normais "do volume" a partir dele) */
  center: V3;
}

/** variações de mecha lado a lado na textura (cada fita usa uma) */
export const VARIANTS = 4;

const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth01 = (v: number) => {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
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
  /** largura da fita na raiz (m) */
  width: number;
  /** quanto a mecha fica colada à cabeça (0 = cai solta) */
  hug: number;
  /** distância das fitas até a pele (mínima e máxima: as fitas ficam em camadas) */
  lift: [number, number];
  /** franja: as mechas da frente caem para o lado do rosto */
  fringe: boolean;
  /** risca (x relativo ao centro) */
  part: number;
}

export function styleFor(female: boolean, size: number): Style {
  const base = { part: 0.022, fringe: true };
  // comprimentos (abaixo dos olhos, num corpo de altura média): curto até o começo do pescoço, médio até os ombros,
  // longo até o meio das costas e grande até o quadril
  if (size === 0)
    return female
      ? { ...base, maxLen: 0.17, endY: -0.1, width: 0.022, hug: 0.85, lift: [0.002, 0.006] }
      : { ...base, maxLen: 0.15, endY: -0.1, width: 0.02, hug: 0.95, lift: [0.0015, 0.005], fringe: false };
  if (size === 1) return { ...base, maxLen: 0.5, endY: -0.23, width: 0.026, hug: 0.6, lift: [0.002, 0.009] };
  if (size === 2) return { ...base, maxLen: 0.85, endY: -0.44, width: 0.03, hug: 0.5, lift: [0.002, 0.011] };
  return { ...base, maxLen: 1.2, endY: -0.68, width: 0.034, hug: 0.45, lift: [0.002, 0.013] };
}

/** Couro cabeludo: acima da linha do cabelo, que sobe na testa, desce nas costeletas e mais ainda na nuca. */
function scalp(h: Head, zc: number): number[] {
  const out: number[] = [];
  const line = [
    [0, 0.052],
    [0.18, 0.046],
    [0.3, 0.024],
    [0.4, -0.008],
    [0.55, 0.005],
    [0.75, -0.04],
    [1, -0.06],
  ];
  for (const v of h.head) {
    if (h.ears.has(v)) continue;
    const x = h.P[v * 3], y = h.P[v * 3 + 1] - h.eye[1], z = h.P[v * 3 + 2] - zc;
    const th = Math.abs(Math.atan2(x, z)) / Math.PI; // 0 frente, 1 nuca
    // altura da linha do cabelo (relativa aos olhos) conforme o ângulo em volta da cabeça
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

interface Root {
  p: V3;
  n: V3;
}

/** Raízes espalhadas sobre as faces do couro cabeludo (sorteadas por área, com distância mínima entre elas). */
function roots(h: Head, sc: number[], gap: number, seed: number): Root[] {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const inside = new Set(sc);
  const P = (i: number): V3 => [h.P[i * 3], h.P[i * 3 + 1], h.P[i * 3 + 2]];
  const N = (i: number): V3 => [h.N[i * 3], h.N[i * 3 + 1], h.N[i * 3 + 2]];
  const tris: number[][] = [];
  for (const f of h.faces) {
    const ring = f.length === 4 && f[3] !== f[2] ? f : f.slice(0, 3);
    if (!ring.every((v) => inside.has(v))) continue;
    tris.push([ring[0], ring[1], ring[2]]);
    if (ring.length === 4) tris.push([ring[0], ring[2], ring[3]]);
  }
  const acc: number[] = [];
  let area = 0;
  for (const [a, b, c] of tris) {
    area += len(cross(sub(P(b), P(a)), sub(P(c), P(a)))) / 2;
    acc.push(area);
  }
  const cell = gap;
  const grid = new Map<string, V3[]>();
  const key = (p: V3, dx = 0, dy = 0, dz = 0) => `${Math.floor(p[0] / cell) + dx},${Math.floor(p[1] / cell) + dy},${Math.floor(p[2] / cell) + dz}`;
  const out: Root[] = [];
  const tries = Math.min(40000, Math.ceil((area / (gap * gap)) * 6));
  for (let k = 0; k < tries; k++) {
    const r = rnd() * area;
    let lo = 0, hi = acc.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (acc[m] < r) lo = m + 1;
      else hi = m;
    }
    const [a, b, c] = tris[lo];
    let u = rnd(), w = rnd();
    if (u + w > 1) {
      u = 1 - u;
      w = 1 - w;
    }
    const p = add(add(P(a), sub(P(b), P(a)), u), sub(P(c), P(a)), w);
    let near = false;
    for (let dx = -1; dx <= 1 && !near; dx++)
      for (let dy = -1; dy <= 1 && !near; dy++)
        for (let dz = -1; dz <= 1 && !near; dz++)
          for (const q of grid.get(key(p, dx, dy, dz)) ?? [])
            if (len(sub(p, q)) < gap) {
              near = true;
              break;
            }
    if (near) continue;
    const kk = key(p);
    grid.set(kk, [...(grid.get(kk) ?? []), p]);
    out.push({ p, n: norm(add(add(add([0, 0, 0], N(a), 1 - u - w), N(b), u), N(c), w)) });
  }
  return out;
}

interface Lock {
  pts: V3[];
  /** normal "para fora" em cada ponto (da pele/roupa mais próxima) */
  nrm: V3[];
}

interface Grown {
  locks: Lock[];
  scalp: number[];
  /** centro da cabeça (para as normais das fitas) */
  center: V3;
}

function grow(h: Head, st: Style, gap: number, seed: number): Grown {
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
  /** redemoinho: atrás do alto da cabeça; o cabelo de trás nasce virado para longe dele */
  const crown: V3 = [st.part * 0.5, h.top[1], zc - 0.05];
  /** o rosto (das sobrancelhas para baixo) fica livre: um elipsoide na frente dele empurra as mechas para fora */
  const face = (p: V3): V3 => {
    const c: V3 = [0, h.eye[1] - 0.035, zFace - 0.035];
    const r: V3 = [0.062, 0.078, 0.075];
    const q: V3 = [(p[0] - c[0]) / r[0], (p[1] - c[1]) / r[1], (p[2] - c[2]) / r[2]];
    const l = len(q);
    if (l >= 1 || p[2] < c[2]) return p;
    return [c[0] + (q[0] / l) * r[0], c[1] + (q[1] / l) * r[1], c[2] + (q[2] / l) * r[2]];
  };
  const sc = scalp(h, zc);
  const locks: Lock[] = [];
  const rs = roots(h, sc, gap, seed);
  let s = seed * 7 + 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const step = 0.005;
  for (const { p: root, n } of rs) {
    const lift = st.lift[0] + (st.lift[1] - st.lift[0]) * rnd();
    // a fita nasce rente à pele e vai se afastando até a sua camada (sem borda solta na raiz)
    let minD = 0.0012;
    const p0 = add(root, n, minD);
    const x = p0[0], yr = p0[1] - h.eye[1], zr = p0[2] - zc;
    // penteado: atrás e nos lados, para longe do redemoinho e para baixo (sem risca: nada de vinco na nuca);
    // na frente, para longe da risca (franja caindo de lado) ou para trás (sem franja)
    const away = norm(sub(p0, crown));
    let want: V3 = add(away, [0, -0.7, 0]);
    // (sem franja, tudo que fica na frente do redemoinho vai para trás: nada de vetores opostos se misturando)
    const front = st.fringe ? smooth01((zr + 0.005) / 0.035) * smooth01((yr - 0.02) / 0.02) : smooth01((p0[2] - crown[2]) / 0.03) * smooth01((yr + 0.01) / 0.03);
    if (front > 0) {
      const side = Math.sign(x - st.part) || 1;
      const style: V3 = st.fringe ? [side * 1, -0.6, 0.25] : [side * 0.35, 0.05, -1];
      want = add(norm(want), sub(norm(style), norm(want)), front);
    }
    if (yr < 0.015) want = add(want, [x * 2, -1, -0.15], smooth01((0.015 - yr) / 0.02));
    let d = tangent(want, n);
    const L = st.maxLen * (0.85 + rnd() * 0.15);
    // (proporcional ao corpo: do olho ao pescoço mede 0.139 no corpo médio)
    const endY = h.eye[1] + st.endY * ((h.eye[1] - h.neck[1]) / 0.139) + (rnd() - 0.5) * 0.015;
    const pts: V3[] = [p0];
    const nrm: V3[] = [n];
    let p = p0;
    let total = 0;
    while (total < L && p[1] > endY) {
      minD = 0.0012 + (lift - 0.0012) * smooth01(total / 0.04);
      // nas costas a mecha cai solta por cima da roupa (a saia, o cinto e a aba do colete são mais grossos que a
      // malha da roupa: rente a ela o cabelo sumiria embaixo deles)
      if (p[1] < h.neck[1]) minD = Math.max(minD, 0.01 + 0.022 * smooth01((h.neck[1] - 0.18 - p[1]) / 0.25));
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
      nrm.push(nn);
    }
    if (pts.length < 3) continue;
    locks.push({ pts, nrm });
  }
  return { locks, scalp: sc, center: [0, h.eye[1] + 0.03, zc] };
}

// ------------------------------------------------------------------ fitas

/** pontos que importam da mecha: curvas mantêm pontos, retas viram segmentos longos */
function simplify(pts: V3[], tol: number, maxSeg: number): number[] {
  const keep = new Set([0, pts.length - 1]);
  const rec = (a: number, b: number) => {
    let worst = -1, wd = tol;
    const ab = sub(pts[b], pts[a]);
    const L2 = dot(ab, ab) || 1;
    for (let i = a + 1; i < b; i++) {
      const ap = sub(pts[i], pts[a]);
      const t = clamp01(dot(ap, ab) / L2);
      const d = len(sub(ap, [ab[0] * t, ab[1] * t, ab[2] * t]));
      if (d > wd) {
        wd = d;
        worst = i;
      }
    }
    if (worst < 0 && len(ab) > maxSeg && b - a > 1) worst = (a + b) >> 1;
    if (worst < 0) return;
    keep.add(worst);
    rec(a, worst);
    rec(worst, b);
  };
  rec(0, pts.length - 1);
  return [...keep].sort((a, b) => a - b);
}

interface Cards {
  pos: number[];
  uv: number[];
  index: number[];
}

/** Cada mecha vira uma fita deitada sobre a cabeça (a frente da fita, no sentido anti-horário, virada para fora). */
function cards(locks: Lock[], st: Style, seed: number): Cards {
  let s = seed * 13 + 5;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out: Cards = { pos: [], uv: [], index: [] };
  const maxSeg = st.maxLen > 0.3 ? 0.05 : 0.025;
  for (const l of locks) {
    const ids = simplify(l.pts, 0.0015, maxSeg);
    const pts = ids.map((i) => l.pts[i]);
    // normal suavizada ao longo da mecha
    const nr = ids.map((i) => {
      let m: V3 = [0, 0, 0];
      for (let k = Math.max(0, i - 3); k <= Math.min(l.nrm.length - 1, i + 3); k++) m = add(m, l.nrm[k]);
      return norm(m);
    });
    const arc = [0];
    for (let i = 1; i < pts.length; i++) arc.push(arc[i - 1] + len(sub(pts[i], pts[i - 1])));
    const total = arc[arc.length - 1];
    const w0 = st.width * (0.85 + rnd() * 0.3);
    const u0 = Math.floor(rnd() * VARIANTS) / VARIANTS;
    const flip = rnd() < 0.5;
    const base = out.pos.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const t = norm(sub(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]));
      const n = norm(sub(nr[i], [t[0] * dot(nr[i], t), t[1] * dot(nr[i], t), t[2] * dot(nr[i], t)]));
      const b = norm(cross(t, n));
      const f = arc[i] / (total || 1);
      // afina um pouco na ponta
      const w = w0 * (1 - 0.3 * f * f);
      for (const side of [-1, 1]) {
        const p = add(pts[i], b, (side * w) / 2);
        out.pos.push(...p);
        const u = (side < 0) !== flip ? 0.004 : 1 / VARIANTS - 0.004;
        // (a ponta transparente da textura ocupa só os últimos centímetros: em mecha comprida ela sumiria com um
        // terço do cabelo)
        const tip = Math.min(0.06, total * 0.3), body = Math.max(1e-6, total - tip);
        const v = arc[i] < body ? 0.85 * (arc[i] / body) : 0.85 + 0.15 * ((arc[i] - body) / (tip || 1));
        out.uv.push(u0 + u, v);
      }
      if (i > 0) {
        const a = base + (i - 1) * 2;
        out.index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  return out;
}

/** touca: faces do couro cabeludo e vértices da linha do cabelo */
function capFaces(h: Head, sc: number[]): { cap: number[]; edge: number[] } {
  const inside = new Set(sc);
  const cap: number[] = [];
  const edge = new Set<number>();
  for (const f of h.faces) {
    const ring = f.length === 4 && f[3] !== f[2] ? f : f.slice(0, 3);
    if (!ring.some((v) => inside.has(v)) || ring.some((v) => h.ears.has(v))) continue;
    // as faces da borda entram também: os vértices de fora ficam com a cor da pele (linha do cabelo suave)
    cap.push(ring[0], ring[1], ring[2]);
    if (ring.length === 4) cap.push(ring[0], ring[2], ring[3]);
    for (const v of ring) if (!inside.has(v)) edge.add(v);
  }
  return { cap, edge: [...edge] };
}

export function makeHair(h: Head, size: number, targetTris: number, seed = 5): HairMesh {
  const st = styleFor(h.female, size);
  const sd = seed + size * 31 + (h.female ? 7 : 0);
  // raízes cada vez mais espaçadas até caber no orçamento de triângulos (a touca conta)
  let gap = st.width * 0.16;
  let grown: Grown, cs: Cards, capped: { cap: number[]; edge: number[] };
  for (;;) {
    grown = grow(h, st, gap, sd);
    cs = cards(grown.locks, st, sd);
    capped = capFaces(h, grown.scalp);
    if ((cs.index.length + capped.cap.length) / 3 <= targetTris) break;
    gap *= 1.05;
  }
  const pos = Float32Array.from(cs.pos);
  // cada vértice preso ao vértice da cabeça/tronco mais próximo (nunca à orelha)
  const P = (i: number): V3 => [h.P[i * 3], h.P[i * 3 + 1], h.P[i * 3 + 2]];
  const grid = new Grid(
    P,
    h.collide.filter((v) => !h.ears.has(v)),
    0.03,
  );
  const nv = pos.length / 3;
  const bind = new Uint16Array(nv);
  for (let i = 0; i < nv; i++) {
    let b = grid.nearest([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], 1);
    if (b < 0) b = grid.nearest([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], 4);
    bind[i] = Math.max(0, b);
  }
  return {
    pos,
    uv: Float32Array.from(cs.uv),
    index: Uint32Array.from(cs.index),
    bind,
    cap: Uint16Array.from(capped.cap),
    edge: Uint16Array.from(capped.edge),
    center: grown.center,
  };
}
