/**
 * Monta o personagem em three.js a partir do corpo do MakeHuman (corpo.ts) e das escolhas do jogador (Avatar).
 * A malha é a mesma o tempo todo; cada mudança só recalcula as posições (targets) e as normais, então os controles
 * respondem na hora. Roupa: túnica (tronco, mangas e saia gerada em volta do quadril), calça, botas e cinto (faixa
 * gerada em volta da cintura).
 */
import * as THREE from "three";
import { avatarWeights, type Avatar } from "@/lib/avatar";
import { BROW_POINTS, jointIndices, morph, quadsToTris, REGION, type Corpo } from "./corpo";
import { HAIR_RGB, HairSet } from "./hair";
import { BAND, PUFF_END, STRAP_IN, STRAP_OUT, TOP_BACK, TOP_FRONT } from "./molde";

export const SKIN = 0xcf9878;
const LIPS = 0xa8584c;

const COLORS = { red: 0x5c1a1f, cream: 0xe4d6bb, trim: 0xc2a065, lace: 0x3a0f12, pants: 0x4d3828, boots: 0x2a1a11, belt: 0x23150d, brass: 0xb88a3e };

type V3 = [number, number, number];

/** Faces (quads) da roupa de uma região. */
function regionQuads(c: Corpo, r: number): number[] {
  const q = c.groups.tights;
  const out: number[] = [];
  for (let f = 0; f < c.regions.length; f++) if (c.regions[f] === r) out.push(q[f * 4], q[f * 4 + 1], q[f * 4 + 2], q[f * 4 + 3]);
  return out;
}

/**
 * Casca: cópia da região afastada da roupa por `d` (couro do cinto, das botas), com as paredes na borda
 * para não aparecer fresta. A topologia é fixa; `update` só recalcula as posições.
 */
class Shell {
  readonly geo = new THREE.BufferGeometry();
  private verts: number[];
  private pos: Float32Array;
  constructor(
    quads: number[],
    private d: number,
  ) {
    this.verts = [...new Set(quads)];
    const local = new Map(this.verts.map((v, i) => [v, i]));
    const n = this.verts.length;
    const idx: number[] = [];
    const edges = new Map<string, [number, number, number]>();
    for (let f = 0; f < quads.length; f += 4) {
      const vs = [quads[f], quads[f + 1], quads[f + 2], quads[f + 3]];
      const ring = vs[3] === vs[2] ? vs.slice(0, 3) : vs;
      const l = ring.map((v) => local.get(v)! + n);
      idx.push(l[0], l[1], l[2]);
      if (l.length === 4) idx.push(l[0], l[2], l[3]);
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const k = a < b ? `${a},${b}` : `${b},${a}`;
        const e = edges.get(k);
        if (e) e[2]++;
        else edges.set(k, [a, b, 1]);
      }
    }
    // paredes nas arestas de borda (usadas por uma face só)
    for (const [a, b, count] of edges.values()) {
      if (count !== 1) continue;
      const la = local.get(a)!, lb = local.get(b)!;
      idx.push(la, lb, lb + n, la, lb + n, la + n);
    }
    this.pos = new Float32Array(n * 6);
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setIndex(idx);
  }
  update(P: Float32Array, N: Float32Array) {
    const n = this.verts.length;
    this.verts.forEach((v, i) => {
      for (let k = 0; k < 3; k++) {
        this.pos[i * 3 + k] = P[v * 3 + k];
        this.pos[(i + n) * 3 + k] = P[v * 3 + k] + N[v * 3 + k] * this.d;
      }
    });
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.geo.computeBoundingSphere();
  }
}

/**
 * Raio da roupa em volta de um eixo vertical (`center`), em `R + 1` alturas (de `top` descendo `band` por linha) e
 * `C` ângulos: corta os triângulos no plano de cada linha e anda pelo segmento do corte. Ângulos vazios pegam o
 * vizinho e cada linha é suavizada em volta, sem nunca entrar no corpo.
 */
function sections(P: Float32Array, T: Uint32Array, center: V3, top: number, band: number, R: number, C: number): Float32Array {
  const rad = new Float32Array((R + 1) * C);
  const put = (row: number, x: number, z: number) => {
    const col = Math.round(((Math.atan2(x, z) / (Math.PI * 2) + 1) % 1) * C) % C;
    const r = Math.hypot(x, z);
    if (r > rad[row * C + col]) rad[row * C + col] = r;
  };
  const cut: number[] = [];
  for (let t = 0; t < T.length; t += 3) {
    const ia = T[t] * 3, ib = T[t + 1] * 3, ic = T[t + 2] * 3;
    const ya = P[ia + 1], yb = P[ib + 1], yc = P[ic + 1];
    const r0 = Math.max(0, Math.ceil((top - Math.max(ya, yb, yc)) / band));
    const r1 = Math.min(R, Math.floor((top - Math.min(ya, yb, yc)) / band));
    for (let row = r0; row <= r1; row++) {
      const y = top - row * band;
      cut.length = 0;
      for (const [i, j] of [
        [ia, ib],
        [ib, ic],
        [ic, ia],
      ]) {
        const yi = P[i + 1], yj = P[j + 1];
        if ((yi - y) * (yj - y) > 0 || yi === yj) continue;
        const f = (y - yi) / (yj - yi);
        cut.push(P[i] + (P[j] - P[i]) * f - center[0], P[i + 2] + (P[j + 2] - P[i + 2]) * f - center[2]);
      }
      if (cut.length < 4) continue;
      const n = Math.max(1, Math.ceil(Math.hypot(cut[2] - cut[0], cut[3] - cut[1]) / 0.006));
      for (let k = 0; k <= n; k++) put(row, cut[0] + ((cut[2] - cut[0]) * k) / n, cut[1] + ((cut[3] - cut[1]) * k) / n);
    }
  }
  for (let r = 0; r <= R; r++) {
    const row = rad.subarray(r * C, r * C + C);
    if (!row.some((v) => v > 0)) continue;
    for (let pass = 0; pass < C && row.includes(0); pass++) {
      const copy = Float32Array.from(row);
      for (let j = 0; j < C; j++) if (!copy[j]) row[j] = Math.max(copy[(j + C - 1) % C], copy[(j + 1) % C]);
    }
    for (let pass = 0; pass < 3; pass++) {
      const copy = Float32Array.from(row);
      for (let j = 0; j < C; j++) row[j] = Math.max(copy[j], (copy[(j + C - 1) % C] + 2 * copy[j] + copy[(j + 1) % C]) / 4);
    }
  }
  return rad;
}

/** Faixas (anéis) em volta do eixo: índices de uma grade (linhas x colunas, coluna extra para fechar a volta). */
function ringIndex(R: number, C: number): number[] {
  const idx: number[] = [];
  for (let r = 0; r < R; r++)
    for (let j = 0; j < C; j++) {
      const a = r * (C + 1) + j, b = a + 1, d = a + C + 1, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  return idx;
}

/** triângulos da roupa do tronco para baixo (sem os braços: a mão passa perto do quadril) */
function hipTris(c: Corpo, P: Float32Array): Uint32Array {
  const all = quadsToTris([...regionQuads(c, REGION.top), ...regionQuads(c, REGION.belt), ...regionQuads(c, REGION.pants)]);
  const out: number[] = [];
  for (let t = 0; t < all.length; t += 3) {
    let x = 0, z = 0;
    for (let k = 0; k < 3; k++) {
      x += P[all[t + k] * 3] / 3;
      z += P[all[t + k] * 3 + 2] / 3;
    }
    if (Math.hypot(x, z) < 0.24) out.push(all[t], all[t + 1], all[t + 2]);
  }
  return Uint32Array.from(out);
}

/** raio de uma linha da tabela `rad` (C colunas) num ângulo qualquer (interpolado) */
function radAt(rad: Float32Array, row: number, C: number, a: number): number {
  const f = ((((a / (Math.PI * 2)) % 1) + 1) % 1) * C;
  const j = Math.floor(f) % C, k = (j + 1) % C, w = f - Math.floor(f);
  return rad[row * C + j] * (1 - w) + rad[row * C + k] * w;
}

const smooth01 = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/**
 * Saia longa do vestido: sai da cintura colada no corpo (acompanha quadril e bumbum), dali cai abrindo em "A" até o
 * tornozelo, com pregas compridas. A saia de cima é aberta na frente (abertura que alarga para baixo) e mostra a
 * anágua clara, de três camadas com babado franzido na barra de cada uma.
 */
class Gown {
  readonly over = new THREE.BufferGeometry();
  readonly under = new THREE.BufferGeometry();
  static readonly C = 72;
  static readonly R = 32;
  /** camadas da anágua (fração do comprimento da saia onde cada uma começa) */
  static readonly TIERS = [0, 0.4, 0.68];
  private overPos: Float32Array;
  private underPos: Float32Array;
  private underRows: { t: number; tier: number; lt: number }[] = [];
  constructor() {
    const C = Gown.C, R = Gown.R;
    this.overPos = new Float32Array((C + 1) * (R + 1) * 3);
    this.over.setAttribute("position", new THREE.BufferAttribute(this.overPos, 3));
    // (aberta na frente: grade sem fechar a volta)
    const idx: number[] = [];
    for (let r = 0; r < R; r++)
      for (let j = 0; j < C; j++) {
        const a = r * (C + 1) + j, b = a + 1, d = a + C + 1, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    this.over.setIndex(idx);
    // anágua: linhas de cada camada (a de baixo começa um pouco por dentro da barra da de cima)
    Gown.TIERS.forEach((t0, tier) => {
      const t1 = Gown.TIERS[tier + 1] ?? 1;
      const n = Math.max(3, Math.round((t1 - t0) * 22));
      for (let i = 0; i <= n; i++) this.underRows.push({ t: t0 + ((t1 - t0) * i) / n, tier, lt: i / n });
    });
    const UR = this.underRows.length;
    this.underPos = new Float32Array((C + 1) * UR * 3);
    this.under.setAttribute("position", new THREE.BufferAttribute(this.underPos, 3));
    // sombra no alto de cada camada (embaixo da barra da camada de cima)
    const col = new Float32Array((C + 1) * UR * 3);
    this.underRows.forEach(({ tier, lt }, r) => {
      const k = tier > 0 ? 0.55 + 0.45 * smooth01(lt * 3.5) : 1;
      for (let j = 0; j <= C; j++) col.set([k, k, k], (r * (C + 1) + j) * 3);
    });
    this.under.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const uidx: number[] = [];
    for (let r = 0; r < UR - 1; r++) {
      if (this.underRows[r + 1].tier !== this.underRows[r].tier) continue;
      for (let j = 0; j < C; j++) {
        const a = r * (C + 1) + j, b = a + 1, d = a + C + 1, e = d + 1;
        uidx.push(a, d, b, b, d, e);
      }
    }
    this.under.setIndex(uidx);
  }

  /** `T`: triângulos do tronco e das pernas; `hipY`: altura do quadril (dali para baixo a saia abre) */
  update(P: Float32Array, T: Uint32Array, center: V3, top: number, hem: number, hipY: number) {
    const C = Gown.C, R = Gown.R;
    const band = (top - hem) / R;
    const rad = sections(P, T, center, top, band, R, C);
    // só abre para baixo, com a curva da cintura para o quadril arredondada
    for (let r = 1; r <= R; r++) for (let j = 0; j < C; j++) rad[r * C + j] = Math.max(rad[r * C + j], rad[(r - 1) * C + j]);
    for (let pass = 0; pass < 3; pass++)
      for (let r = 1; r < R; r++)
        for (let j = 0; j < C; j++) rad[r * C + j] = Math.max(rad[r * C + j], (rad[(r - 1) * C + j] + rad[(r + 1) * C + j]) / 2);
    // em volta também (as pernas afastadas deixam a linha cheia de quinas)
    for (let r = 0; r <= R; r++)
      for (let pass = 0; pass < 4; pass++) {
        const row = rad.slice(r * C, r * C + C);
        for (let j = 0; j < C; j++) rad[r * C + j] = Math.max(row[j], (row[(j + C - 1) % C] + 2 * row[j] + row[(j + 1) % C]) / 4);
      }
    const hipT = Math.max(0.05, Math.min(0.6, (top - hipY) / (top - hem)));
    // quanto a saia abre (godê) abaixo do quadril e onde fica cada prega
    const flare = (t: number) => 0.075 * Math.pow(Math.max(0, (t - hipT) / (1 - hipT)), 1.25);
    const folds = (t: number, a: number) => {
      const s = Math.max(0, (t - hipT * 0.7) / (1 - hipT * 0.7));
      return s * (0.009 * (0.5 + 0.5 * Math.sin(a * 9 + 0.6)) + 0.004 * (0.5 + 0.5 * Math.sin(a * 17 + 2.1)));
    };
    const rowAt = (t: number) => Math.min(R, t * R);
    const radT = (t: number, a: number) => {
      const f = rowAt(t), r0 = Math.floor(f), r1 = Math.min(R, r0 + 1), w = f - r0;
      return radAt(rad, r0, C, a) * (1 - w) + radAt(rad, r1, C, a) * w;
    };
    // abertura da frente: meia-largura (rad) a cada altura
    const gap = (t: number) => 0.06 + 0.5 * Math.pow(t, 0.9);
    for (let r = 0; r <= R; r++) {
      const t = r / R, y = top - r * band, g = gap(t);
      for (let j = 0; j <= C; j++) {
        const a = g + (j / C) * (Math.PI * 2 - 2 * g);
        const rr = radT(t, a) + 0.005 + flare(t) + folds(t, a);
        const k = (r * (C + 1) + j) * 3;
        this.overPos[k] = center[0] + Math.sin(a) * rr;
        this.overPos[k + 1] = y;
        this.overPos[k + 2] = center[2] + Math.cos(a) * rr;
      }
    }
    this.underRows.forEach(({ t, tier, lt }, r) => {
      const y = top - t * (top - hem);
      for (let j = 0; j <= C; j++) {
        const a = (j / C) * Math.PI * 2;
        // na frente (onde aparece) cada camada abre um pouco até a barra franzida; atrás fica por dentro da saia
        // (some antes da beira da abertura: atrás da saia de cima a anágua nunca passa dela)
        const front = 1 - smooth01((Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) - gap(t) + 0.25) / 0.22);
        // cada camada abre até a barra, franzida (ondas miúdas que crescem para baixo)
        const ruffle = tier > 0 ? lt * 0.016 + Math.pow(lt, 3) * 0.008 * Math.sin(a * 44) : 0;
        // (no alto fica por dentro, escondida pela saia de cima)
        const rr = radT(t, a) + 0.001 - 0.006 * (1 - smooth01(t * 12)) + flare(t) * 0.88 + front * (ruffle + tier * 0.008);
        const k = (r * (C + 1) + j) * 3;
        this.underPos[k] = center[0] + Math.sin(a) * rr;
        this.underPos[k + 1] = y;
        this.underPos[k + 2] = center[2] + Math.cos(a) * rr;
      }
    });
    for (const g of [this.over, this.under]) {
      g.attributes.position.needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
    }
  }
}

/**
 * Manga bufante da chemise (vestido): um tubo em volta do braço, do ombro até um pouco acima do cotovelo, cheio no
 * meio e franzido, preso num punho justo, com um babado abrindo na ponta.
 */
class Puff {
  readonly geo = new THREE.BufferGeometry();
  static readonly C = 36;
  /** perfil: [fração do ombro ao cotovelo, folga (m), franzido (m), ondas na volta] */
  static readonly PROFILE: [number, number, number, number][] = [
    [0.08, 0.001, 0, 0],
    [0.11, 0.01, 0.001, 12],
    [0.16, 0.021, 0.0025, 12],
    [0.24, 0.029, 0.003, 12],
    [0.32, 0.03, 0.003, 12],
    [0.4, 0.024, 0.0025, 12],
    [0.46, 0.013, 0.0015, 12],
    [0.5, 0.005, 0, 0],
    [0.545, 0.005, 0, 0],
    [0.555, 0.007, 0.001, 18],
    [0.59, 0.012, 0.003, 18],
    [0.63, 0.019, 0.0045, 18],
    [0.655, 0.024, 0.005, 18],
  ];
  private pos: Float32Array;
  constructor() {
    const C = Puff.C, R = Puff.PROFILE.length - 1;
    // duas mangas (esquerda, direita), cada uma um anel aberto nas pontas
    this.pos = new Float32Array(2 * (C + 1) * (R + 1) * 3);
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    const idx: number[] = [];
    for (let s = 0; s < 2; s++) for (const i of ringIndex(R, C)) idx.push(i + s * (C + 1) * (R + 1));
    this.geo.setIndex(idx);
  }
  /** `verts`: vértices da manga da roupa colante de cada lado; ombro e cotovelo de cada lado */
  update(P: Float32Array, sides: { verts: number[]; shoulder: V3; elbow: V3 }[]) {
    const C = Puff.C, prof = Puff.PROFILE, R = prof.length - 1;
    const d = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3(), q = new THREE.Vector3();
    sides.forEach(({ verts, shoulder, elbow }, s) => {
      const sh = new THREE.Vector3(...shoulder);
      d.set(elbow[0] - sh.x, elbow[1] - sh.y, elbow[2] - sh.z);
      const len = d.length();
      d.divideScalar(len);
      u.set(0, 0, 1).cross(d).normalize();
      v.crossVectors(d, u);
      // raio do braço (com a roupa colante) ao longo do eixo: a média em cada faixa (o braço é quase redondo; o maior
      // pegaria o ombro e a axila e a manga viraria uma asa)
      const B = 12, sum = new Float32Array(B + 1), cnt = new Float32Array(B + 1);
      for (const i of verts) {
        q.set(P[i * 3] - sh.x, P[i * 3 + 1] - sh.y, P[i * 3 + 2] - sh.z);
        const t = q.dot(d) / len;
        if (t < 0.06 || t > 0.8) continue;
        const r = q.addScaledVector(d, -q.dot(d)).length();
        const b = Math.max(0, Math.min(B, Math.round((t / 0.8) * B)));
        sum[b] += r;
        cnt[b]++;
      }
      const armR = Float32Array.from(sum, (v, b) => (cnt[b] ? v / cnt[b] : 0));
      for (let b = 1; b <= B; b++) if (!armR[b]) armR[b] = armR[b - 1];
      for (let b = B - 1; b >= 0; b--) if (!armR[b]) armR[b] = armR[b + 1];
      const smoothR = Float32Array.from(armR, (_, b) => (armR[Math.max(0, b - 1)] + 2 * armR[b] + armR[Math.min(B, b + 1)]) / 4 + 0.004);
      prof.forEach(([t, extra, gather, waves], r) => {
        const f = Math.min(B, (t / 0.8) * B), b0 = Math.floor(f), w = f - b0;
        const base = smoothR[b0] * (1 - w) + smoothR[Math.min(B, b0 + 1)] * w;
        for (let j = 0; j <= C; j++) {
          const a = (j / C) * Math.PI * 2;
          const rr = base + extra + gather * Math.sin(a * waves);
          const k = ((s * (R + 1) + r) * (C + 1) + j) * 3;
          const cx = sh.x + d.x * t * len, cy = sh.y + d.y * t * len, cz = sh.z + d.z * t * len;
          this.pos[k] = cx + (u.x * Math.cos(a) + v.x * Math.sin(a)) * rr;
          this.pos[k + 1] = cy + (u.y * Math.cos(a) + v.y * Math.sin(a)) * rr;
          this.pos[k + 2] = cz + (u.z * Math.cos(a) + v.z * Math.sin(a)) * rr;
        }
      });
    });
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.geo.computeBoundingSphere();
  }
}

/**
 * Molde no shader: cada pixel da roupa colante sabe onde estava na malha neutra (atributo `rest`) e dali sai a cor
 * (corpete vinho, chemise clara, painel do cordão na frente) e o recorte (decote e antebraço à mostra no vestido).
 * Vale também para o material de sombra (sem o recorte, a roupa que não aparece faria sombra na pele).
 */
interface DressUniforms {
  uFemale: { value: number };
  uShL: { value: THREE.Vector3 };
  uElL: { value: THREE.Vector3 };
  uShR: { value: THREE.Vector3 };
  uHaL: { value: THREE.Vector3 };
  uHaR: { value: THREE.Vector3 };
  uElR: { value: THREE.Vector3 };
  cRed: { value: THREE.Color };
  cCream: { value: THREE.Color };
  cTrim: { value: THREE.Color };
  cLace: { value: THREE.Color };
}

const f = (n: number) => n.toFixed(4);
/** começo da manga (fração do ombro ao cotovelo) */
const ARMHOLE = 0.08;
const DRESS_GLSL = /* glsl */ `
uniform float uFemale;
uniform vec3 uShL, uElL, uHaL, uShR, uElR, uHaR, cRed, cCream, cTrim, cLace;
varying vec3 vRest;
float alongArm(vec3 p) {
  vec3 a = p.x >= 0.0 ? uShL : uShR, b = p.x >= 0.0 ? uElL : uElR;
  vec3 ab = b - a;
  return dot(p - a, ab) / dot(ab, ab);
}
// braço = depois da cava (um plano no ombro) e perto do eixo do braço; o resto é tronco. A mesma conta nas faces do
// tronco e das mangas, então a cava sai como uma linha lisa e não pelas faces (grossas) da malha
float segDist(vec3 p, vec3 a, vec3 b) {
  vec3 ab = b - a;
  float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
  return length(p - a - ab * t);
}
bool onArm(vec3 p) {
  bool l = p.x >= 0.0;
  vec3 a = l ? uShL : uShR, b = l ? uElL : uElR, c = l ? uHaL : uHaR;
  return alongArm(p) > ${f(ARMHOLE)} && min(segDist(p, a + (a - b), b), segDist(p, b, c)) < 0.08;
}
float frontness(vec3 p) { return smoothstep(-0.03, 0.03, p.z); }
float topLine(vec3 p) { return mix(${f(TOP_BACK)}, ${f(TOP_FRONT)}, frontness(p)); }
// decote quadrado (entre as alças, acima do corpete e da faixa da chemise na frente)
bool neckOpen(vec3 p) {
  float band = frontness(p) > 0.5 ? ${f(BAND)} + 0.0025 * sin(p.x * 430.0) : 0.0;
  return abs(p.x) < ${f(STRAP_IN)} && p.y > topLine(p) + band;
}
`;

function applyDress(m: THREE.Material, u: DressUniforms, color: boolean) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 rest;\nvarying vec3 vRest;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = rest;");
    const cut = `if (uFemale > 0.5 && (onArm(vRest) ? alongArm(vRest) > ${f(PUFF_END)} : neckOpen(vRest))) discard;`;
    let frag = sh.fragmentShader.replace("#include <common>", `#include <common>\n${DRESS_GLSL}`).replace("void main() {", `void main() {\n${cut}`);
    if (color) {
      const paint = /* glsl */ `if (onArm(vRest)) diffuseColor.rgb = cCream;
else {
  vec3 p = vRest;
  float ax = abs(p.x), fr = frontness(p), top = topLine(p);
  vec3 col = cRed;
  // acima da linha do corpete: chemise (faixa franzida entre as alças; no homem, a camisa toda, com o colete só nas
  // alças); no vestido o corpete sobe da alça até a cava
  if (p.y > top && (ax < ${f(STRAP_IN)} || (uFemale < 0.5 && ax > ${f(STRAP_OUT)}))) {
    col = cCream;
    float gather = 0.5 + 0.5 * sin(p.x * 900.0);
    col *= 0.9 + 0.1 * gather;
  }
  // painel do cordão na frente do corpete: debrum dourado, chemise por baixo, cordão cruzado e ilhoses
  if (fr > 0.5 && p.y < top && ax < 0.034) {
    float aa = max(fwidth(p.x), fwidth(p.y)) * 1.5;
    float trim = smoothstep(0.022 - aa, 0.022 + aa, ax);
    vec3 panel = cCream * 0.82;
    float per = 0.026;
    float y = p.y - top;
    float d1 = abs(fract((y + p.x * 1.15) / per) - 0.5) * per, d2 = abs(fract((y - p.x * 1.15) / per) - 0.5) * per;
    float lace = (1.0 - smoothstep(0.0016, 0.0016 + aa, min(d1, d2))) * (1.0 - smoothstep(0.0175, 0.0195, ax));
    panel = mix(panel, cLace, lace);
    float ey = abs(fract(y / per) - 0.5) * per;
    float eye = 1.0 - smoothstep(0.0022, 0.0022 + aa, length(vec2(ax - 0.0185, ey)));
    vec3 tr = cTrim * (0.85 + 0.15 * sin(p.y * 1400.0));
    col = mix(panel, tr, trim);
    col = mix(col, cTrim * 0.55, eye);
    col = mix(col, cRed, smoothstep(0.032 - aa, 0.032 + aa, ax));
  }
  diffuseColor.rgb = col;
}`;
      frag = frag.replace("#include <color_fragment>", `#include <color_fragment>\n${paint}`);
    }
    sh.fragmentShader = frag;
  };
  m.customProgramCacheKey = () => `dress-${color}`;
}

/**
 * Cinto: faixa de couro reta em volta da cintura (o raio de cada ângulo é o maior do corpo na altura do cinto, mais a
 * espessura), com as bordas de cima e de baixo fechando até o corpo.
 */
class Belt {
  readonly geo = new THREE.BufferGeometry();
  static readonly COLS = 64;
  private pos = new Float32Array((Belt.COLS + 1) * 6 * 3);
  /** raio na frente (para a fivela) */
  front = 0;
  constructor() {
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    // 3 faixas (borda de cima, frente, borda de baixo), cada uma com os seus 2 anéis: quinas vivas
    const C = Belt.COLS;
    const idx: number[] = [];
    for (let s = 0; s < 3; s++) for (const i of ringIndex(1, C)) idx.push(i + s * 2 * (C + 1));
    this.geo.setIndex(idx);
  }
  update(P: Float32Array, T: Uint32Array, center: V3, mid: number, half: number) {
    const C = Belt.COLS;
    const rad = sections(P, T, center, mid + half, half, 2, C);
    const outer = new Float32Array(C);
    for (let j = 0; j < C; j++) outer[j] = Math.max(rad[j], rad[C + j], rad[2 * C + j]) + 0.009;
    this.front = outer[0];
    // anéis: cima-dentro, cima-fora | cima-fora, baixo-fora | baixo-fora, baixo-dentro
    const rings: [number, (j: number) => number][] = [
      [mid + half, (j) => rad[j] - 0.002],
      [mid + half, (j) => outer[j]],
      [mid + half, (j) => outer[j]],
      [mid - half, (j) => outer[j]],
      [mid - half, (j) => outer[j]],
      [mid - half, (j) => rad[2 * C + j] - 0.002],
    ];
    rings.forEach(([y, r], ring) => {
      for (let j = 0; j <= C; j++) {
        const a = ((j % C) / C) * Math.PI * 2;
        const k = (ring * (C + 1) + j) * 3;
        const rr = r(j % C);
        this.pos[k] = center[0] + Math.sin(a) * rr;
        this.pos[k + 1] = y;
        this.pos[k + 2] = center[2] + Math.cos(a) * rr;
      }
    });
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.geo.computeBoundingSphere();
  }
}

/**
 * Fios (pestanas, sobrancelhas): máscara em tons de cinza; v = 0 na raiz, 1 na ponta.
 * `count` fios por textura, `len` comprimento médio (0..1).
 */
export function strandTexture(count: number, len: number, seed = 3): THREE.CanvasTexture {
  const W = 256, H = 64;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, W, H);
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.lineCap = "round";
  for (let i = 0; i < count; i++) {
    const x = ((i + rnd() * 0.8) / count) * W;
    const l = H * len * (0.6 + rnd() * 0.4);
    const bend = (rnd() - 0.3) * 6;
    const grad = g.createLinearGradient(0, 0, 0, l);
    grad.addColorStop(0, "#fff");
    grad.addColorStop(0.7, "#ddd");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.strokeStyle = grad;
    g.lineWidth = 2 + rnd() * 1.4;
    g.beginPath();
    g.moveTo(x, 0);
    g.quadraticCurveTo(x + bend * 0.5, l * 0.5, x + bend, l);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(cv);
  t.flipY = false;
  return t;
}

/** Sobrancelha: pelos curtos inclinados (u ao longo da sobrancelha, v na largura). */
function browTexture(): THREE.CanvasTexture {
  const W = 256, H = 64;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, W, H);
  let s = 11;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.lineCap = "round";
  for (let i = 0; i < 700; i++) {
    const u = rnd();
    // mais cheia perto do nariz, afinando para fora
    const spread = 0.75 - 0.35 * u;
    const x = u * W, y = H * (0.5 + (rnd() - 0.5) * spread);
    // perto do nariz os pelos sobem; no resto deitam para fora
    const ang = -Math.PI / 2 + (Math.PI / 2.4) * Math.min(1, u * 2.5);
    const len = H * (0.25 + rnd() * 0.25);
    g.strokeStyle = `rgba(255,255,255,${0.75 + rnd() * 0.25 - Math.abs(y / H - 0.5) * 0.5})`;
    g.lineWidth = 2.2 + rnd() * 1.6;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(ang) * len * 0.9, y + Math.sin(ang) * len * 0.5);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(cv);
  t.flipY = false;
  return t;
}

/** Textura do olho: esclera, íris com fibras na cor escolhida, pupila e um brilho. */
function eyeTexture(rgb: [number, number, number]): THREE.CanvasTexture {
  const S = 256;
  const cv = document.createElement("canvas");
  cv.width = cv.height = S;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#efe7de";
  g.fillRect(0, 0, S, S);
  const c = S / 2;
  const ir = S * 0.24;
  const col = (k: number, a = 1) => `rgba(${Math.round(rgb[0] * k)},${Math.round(rgb[1] * k)},${Math.round(rgb[2] * k)},${a})`;
  const base = g.createRadialGradient(c, c, ir * 0.25, c, c, ir);
  base.addColorStop(0, col(1.25));
  base.addColorStop(0.55, col(1));
  base.addColorStop(0.9, col(0.6));
  base.addColorStop(1, col(0.25));
  g.fillStyle = base;
  g.beginPath();
  g.arc(c, c, ir, 0, Math.PI * 2);
  g.fill();
  // fibras
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 220; i++) {
    const a = rnd() * Math.PI * 2;
    const r0 = ir * (0.3 + rnd() * 0.15), r1 = ir * (0.7 + rnd() * 0.28);
    g.strokeStyle = rnd() > 0.5 ? col(1.6, 0.25) : col(0.45, 0.3);
    g.lineWidth = 0.6 + rnd();
    g.beginPath();
    g.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0);
    g.lineTo(c + Math.cos(a + (rnd() - 0.5) * 0.15) * r1, c + Math.sin(a + (rnd() - 0.5) * 0.15) * r1);
    g.stroke();
  }
  g.fillStyle = "#070505";
  g.beginPath();
  g.arc(c, c, ir * 0.36, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Globo ocular com a íris virada para +z (UV projetado de frente). */
function eyeGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 28, 20);
  g.rotateX(Math.PI / 2);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // de frente: plano; atrás fica na esclera
    const k = z > 0 ? 1 : 1.9;
    uv.setXY(i, 0.5 + (x / 2) * k, 0.5 + (y / 2) * k);
  }
  return g;
}

export class AvatarModel {
  readonly group = new THREE.Group();
  /** altura do corpo (m) antes da escala de altura; centro dos olhos para enquadrar o rosto */
  bodyHeight = 1.7;
  eyeLevel = 1.6;
  private P: Float32Array<ArrayBuffer>;
  private skinGeo = new THREE.BufferGeometry();
  private clothGeo = new THREE.BufferGeometry();
  private lashGeo = new THREE.BufferGeometry();
  private posAttr: THREE.BufferAttribute;
  private belt = new Belt();
  private boots: Shell;
  private gown = new Gown();
  private puff = new Puff();
  private dress: DressUniforms;
  private female: THREE.Object3D[] = [];
  private male: THREE.Object3D[] = [];
  private skinIdx: { m: THREE.BufferAttribute; f: THREE.BufferAttribute };
  private sleeveSides: { verts: number[]; shoulder: number[]; elbow: number[] }[];
  /** corpete: vértices do tronco da roupa e quanto cada um aperta (cintura marcada no vestido) */
  private cinch: { v: number; w: number; slab: number }[] = [];
  private gownTris: Uint32Array;
  private sleeveMat: THREE.MeshStandardMaterial;
  private eyes: THREE.Mesh[] = [];
  private eyeMat: THREE.MeshPhysicalMaterial;
  private eyeIdx: number[][];
  private hipIdx: number[];
  private ankleIdx: number[];
  private beltVerts: number[];
  private hipTris: Uint32Array;
  private lastIris = "";
  private browGeo: THREE.BufferGeometry;
  private browPos: Float32Array;
  private browMat: THREE.MeshStandardMaterial;
  private hair: HairSet;
  private mats: THREE.Material[] = [];
  private skinColor = new THREE.Color(SKIN);

  constructor(
    private c: Corpo,
    hair: HairSet,
  ) {
    this.hair = hair;
    this.P = new Float32Array(c.pos.length);
    this.posAttr = new THREE.BufferAttribute(this.P, 3);
    const mat = <T extends THREE.Material>(m: T) => (this.mats.push(m), m);

    this.skinGeo.setAttribute("position", this.posAttr);
    // pele: no vestido aparecem também o decote e os antebraços
    const bodyM = quadsToTris(c.groups.body), bodyF = quadsToTris(c.groups["body-f"]);
    const both = new Uint32Array(bodyM.length + bodyF.length);
    both.set(bodyM);
    both.set(bodyF, bodyM.length);
    this.skinIdx = { m: new THREE.BufferAttribute(bodyM, 1), f: new THREE.BufferAttribute(both, 1) };
    this.skinGeo.setIndex(this.skinIdx.m);
    // cor da pele por vértice (lábios mais rosados)
    const col = new Float32Array(c.verts * 3);
    const skin = new THREE.Color(SKIN), lips = new THREE.Color(LIPS), tmp = new THREE.Color();
    for (let i = 0; i < c.verts; i++) col.set([skin.r, skin.g, skin.b], i * 3);
    c.lips.idx.forEach((v, i) => {
      tmp.copy(skin).lerp(lips, c.lips.w[i] * 0.85);
      col.set([tmp.r, tmp.g, tmp.b], v * 3);
    });
    this.skinGeo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const skinMat = mat(
      new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.5, sheen: 0.4, sheenColor: new THREE.Color(0xff8a70), sheenRoughness: 0.4 }),
    );
    this.add(new THREE.Mesh(this.skinGeo, skinMat));
    hair.attachBody(this.skinGeo);

    // sobrancelhas: fita com fios, seguindo os vértices da testa
    this.browGeo = new THREE.BufferGeometry();
    const bn = BROW_POINTS;
    this.browPos = new Float32Array(2 * bn * 2 * 3);
    const buv: number[] = [];
    const bidx: number[] = [];
    for (let s2 = 0; s2 < 2; s2++)
      for (let i = 0; i < bn; i++) {
        buv.push(i / (bn - 1), 0, i / (bn - 1), 1);
        const o = (s2 * bn + i) * 2;
        if (i < bn - 1) bidx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
      }
    this.browGeo.setAttribute("position", new THREE.BufferAttribute(this.browPos, 3));
    this.browGeo.setAttribute("uv", new THREE.Float32BufferAttribute(buv, 2));
    this.browGeo.setIndex(bidx);
    this.browMat = mat(
      new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide, alphaMap: browTexture(), alphaTest: 0.25, alphaToCoverage: true, polygonOffset: true, polygonOffsetFactor: -2 }),
    );
    this.add(new THREE.Mesh(this.browGeo, this.browMat));

    // roupa: corpete/colete (tronco), mangas da chemise/camisa e calça: a malha colante inteira (normais lisas), com
    // a posição neutra de cada vértice para o molde no shader; botas e cinto vêm das cascas
    const torsoQ = [...regionQuads(c, REGION.top), ...regionQuads(c, REGION.belt)];
    const sleeveQ = regionQuads(c, REGION.sleeve);
    this.clothGeo.setAttribute("position", this.posAttr);
    this.clothGeo.setIndex(new THREE.BufferAttribute(quadsToTris(c.groups.tights), 1));
    const rest = new THREE.BufferAttribute(c.pos, 3);
    const joint = (n: string) => {
      const idx = jointIndices(c, n);
      const v = [0, 0, 0];
      for (const i of idx) for (let k = 0; k < 3; k++) v[k] += c.pos[i * 3 + k] / idx.length;
      return new THREE.Vector3(...v);
    };
    this.dress = {
      uFemale: { value: 0 },
      uShL: { value: joint("l-shoulder") },
      uElL: { value: joint("l-elbow") },
      uShR: { value: joint("r-shoulder") },
      uElR: { value: joint("r-elbow") },
      uHaL: { value: joint("l-hand") },
      uHaR: { value: joint("r-hand") },
      cRed: { value: new THREE.Color(COLORS.red) },
      cCream: { value: new THREE.Color(COLORS.cream) },
      cTrim: { value: new THREE.Color(COLORS.trim) },
      cLace: { value: new THREE.Color(COLORS.lace) },
    };
    const part = (quads: number[], material: THREE.Material, dress = false) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", this.posAttr);
      g.setAttribute("rest", rest);
      g.setIndex(new THREE.BufferAttribute(quadsToTris(quads), 1));
      this.clothDraws.push(g);
      const m = new THREE.Mesh(g, material);
      if (dress) {
        applyDress(material, this.dress, true);
        // (a sombra também respeita o recorte)
        const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
        applyDress(depth, this.dress, false);
        m.customDepthMaterial = mat(depth);
      }
      this.add(m);
    };
    // (um tiquinho à frente da pele, que continua embaixo da beira da roupa)
    const fabric = (o: THREE.MeshStandardMaterialParameters) => mat(new THREE.MeshStandardMaterial({ roughness: 0.82, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, ...o }));
    part(torsoQ, fabric({}), true);
    // (no vestido a manga colante acaba no meio do braço: o avesso aparece na ponta)
    this.sleeveMat = fabric({});
    part(sleeveQ, this.sleeveMat, true);
    part(regionQuads(c, REGION.pants), fabric({ color: COLORS.pants, roughness: 0.85 }));

    this.boots = new Shell(regionQuads(c, REGION.boots), 0.004);
    const belt = new THREE.Mesh(this.belt.geo, mat(new THREE.MeshStandardMaterial({ color: COLORS.belt, roughness: 0.55 })));
    this.add(belt);
    this.add(new THREE.Mesh(this.boots.geo, mat(new THREE.MeshStandardMaterial({ color: COLORS.boots, roughness: 0.5 }))));
    this.hipTris = hipTris(c, c.pos);
    this.gownTris = Uint32Array.from([...this.hipTris, ...quadsToTris(regionQuads(c, REGION.pants)), ...quadsToTris(regionQuads(c, REGION.boots))]);
    const skirt = (g: THREE.BufferGeometry, color: number, rough: number) => {
      const m = new THREE.Mesh(g, mat(new THREE.MeshStandardMaterial({ color, roughness: rough, side: THREE.DoubleSide })));
      this.add(m);
      return m;
    };
    const over = skirt(this.gown.over, COLORS.red, 0.8), under = skirt(this.gown.under, COLORS.cream, 0.85);
    (under.material as THREE.MeshStandardMaterial).vertexColors = true;
    const puff = skirt(this.puff.geo, COLORS.cream, 0.85);
    this.buckle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.042, 0.008), mat(new THREE.MeshStandardMaterial({ color: COLORS.brass, metalness: 0.85, roughness: 0.35 })));
    this.add(this.buckle);
    this.female.push(over, under, puff);
    this.male.push(belt, this.buckle);
    this.beltVerts = [...new Set(regionQuads(c, REGION.belt))];
    this.sleeveSides = ["l", "r"].map((s2) => ({
      verts: [...new Set(sleeveQ)].filter((v) => (c.pos[v * 3] >= 0) === (s2 === "l")),
      shoulder: jointIndices(c, `${s2}-shoulder`),
      elbow: jointIndices(c, `${s2}-elbow`),
    }));
    // corpete: aperta a cintura (mais no meio, nada no busto e no quadril)
    for (const v of new Set(torsoQ)) {
      const y = c.pos[v * 3 + 1];
      const w = y < 0.2 ? smooth01((y - 0.115) / 0.085) : 1 - smooth01((y - 0.2) / 0.14);
      if (w > 0) this.cinch.push({ v, w, slab: Math.round(y / 0.02) });
    }

    // pestanas: as de cima cheias; as de baixo curtas e ralas (cheias, viram uma mancha preta sob o olho)
    const meanY = (vs: Iterable<number>) => {
      let sum = 0, n = 0;
      for (const v of vs) {
        sum += c.pos[v * 3 + 1];
        n++;
      }
      return sum / n;
    };
    const lashGroups = ["l-eyelashes-1", "l-eyelashes-2", "r-eyelashes-1", "r-eyelashes-2"].map((g) => {
      const eye = meanY(new Set(c.groups[`${g[0]}-eye`]));
      return { tris: [...quadsToTris(c.groups[g])], lower: meanY(new Set(c.groups[g])) < eye };
    });
    const upper = lashGroups.filter((g) => !g.lower).flatMap((g) => g.tris);
    const lower = lashGroups.filter((g) => g.lower).flatMap((g) => g.tris);
    this.lashGeo.setAttribute("position", this.posAttr);
    const luv = new Float32Array(c.verts * 2);
    c.lash.idx.forEach((v, i) => luv.set([c.lash.uv[i * 2], c.lash.uv[i * 2 + 1]], v * 2));
    this.lashGeo.setAttribute("uv", new THREE.BufferAttribute(luv, 2));
    this.lashGeo.setIndex([...upper, ...lower]);
    this.lashGeo.addGroup(0, upper.length, 0);
    this.lashGeo.addGroup(upper.length, lower.length, 1);
    const lashMat = (tex: THREE.Texture, alphaTest: number) =>
      mat(new THREE.MeshStandardMaterial({ color: 0x1a120d, roughness: 0.8, side: THREE.DoubleSide, alphaMap: tex, alphaTest, alphaToCoverage: true }));
    this.add(new THREE.Mesh(this.lashGeo, [lashMat(strandTexture(110, 0.8), 0.35), lashMat(strandTexture(38, 0.42, 9), 0.45)]));

    // olhos
    this.eyeMat = mat(new THREE.MeshPhysicalMaterial({ roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 }));
    const eg = eyeGeometry();
    this.eyeIdx = ["l-eye", "r-eye"].map((g) => [...new Set(c.groups[g])]);
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(eg, this.eyeMat);
      this.eyes.push(m);
      this.add(m);
    }
    this.hipIdx = jointIndices(c, "l-upper-leg");
    this.ankleIdx = jointIndices(c, "l-ankle");
    this.add(hair.group);
  }

  private clothDraws: THREE.BufferGeometry[] = [];
  private buckle: THREE.Mesh;

  private add(o: THREE.Object3D) {
    o.castShadow = true;
    this.group.add(o);
  }

  private center(idx: number[]): V3 {
    const c: V3 = [0, 0, 0];
    for (const i of idx) for (let k = 0; k < 3; k++) c[k] += this.P[i * 3 + k] / idx.length;
    return c;
  }

  update(a: Avatar) {
    const P = morph(this.c, avatarWeights(a), this.P);
    // pés no chão (y = 0)
    let min = Infinity, max = -Infinity;
    for (let i = 1; i < P.length; i += 3) {
      if (P[i] < min) min = P[i];
      if (P[i] > max) max = P[i];
    }
    for (let i = 1; i < P.length; i += 3) P[i] -= min;
    this.bodyHeight = max - min;
    this.posAttr.needsUpdate = true;
    const fem = a.female;
    this.dress.uFemale.value = fem ? 1 : 0;
    const idx = fem ? this.skinIdx.f : this.skinIdx.m;
    if (this.skinGeo.index !== idx) this.skinGeo.setIndex(idx);
    for (const o of this.female) o.visible = fem;
    this.sleeveMat.side = fem ? THREE.DoubleSide : THREE.FrontSide;
    for (const o of this.male) o.visible = !fem;
    if (fem) this.applyCinch(P);
    for (const g of [this.skinGeo, this.clothGeo, this.lashGeo]) {
      g.computeVertexNormals();
      g.computeBoundingSphere();
    }
    for (const g of this.clothDraws) {
      g.setAttribute("normal", this.clothGeo.attributes.normal);
      g.computeBoundingSphere();
    }
    const N = this.clothGeo.attributes.normal.array as Float32Array;
    this.boots.update(P, N);

    // cinto na altura da faixa do cinto da roupa (homem); a saia do vestido sai dali; fivela na frente
    let bTop = -Infinity, bBot = Infinity;
    for (const v of this.beltVerts) {
      const y = P[v * 3 + 1];
      bTop = Math.max(bTop, y);
      bBot = Math.min(bBot, y);
    }
    const hip = this.center(this.hipIdx);
    const mid = (bTop + bBot) / 2, half = 0.019;
    const axis: V3 = [0, 0, hip[2]];
    if (fem) {
      const ankle = this.center(this.ankleIdx);
      this.gown.update(P, this.gownTris, axis, mid + 0.006, ankle[1] - 0.005, hip[1] - 0.06);
      this.puff.update(
        P,
        this.sleeveSides.map((s) => ({ verts: s.verts, shoulder: this.center(s.shoulder), elbow: this.center(s.elbow) })),
      );
    } else {
      this.belt.update(P, this.hipTris, axis, mid, half);
      this.buckle.position.set(0, mid, hip[2] + this.belt.front + 0.003);
    }

    // olhos: esfera no lugar da esfera auxiliar do MakeHuman
    this.eyeIdx.forEach((idx, i) => {
      const c = this.center(idx);
      let r = 0;
      for (const v of idx) r += Math.hypot(P[v * 3] - c[0], P[v * 3 + 1] - c[1], P[v * 3 + 2] - c[2]) / idx.length;
      this.eyes[i].position.set(...c);
      this.eyes[i].scale.setScalar(r);
      this.eyeLevel = c[1];
    });
    const iris = a.iris.join(",");
    if (iris !== this.lastIris) {
      this.lastIris = iris;
      this.eyeMat.map?.dispose();
      this.eyeMat.map = eyeTexture(a.iris);
      this.eyeMat.needsUpdate = true;
    }
    this.updateBrows(P, this.skinGeo.attributes.normal.array as Float32Array, a);
    // (depois das normais: a touca usa as da pele)
    this.hair.update(a, P, this.neutral(a.female), this.skinColor);
  }

  /** aperta o corpete em volta do centro de cada faixa de altura */
  private applyCinch(P: Float32Array) {
    const cz = new Map<number, [number, number]>();
    for (const { v, slab } of this.cinch) {
      const z = P[v * 3 + 2], e = cz.get(slab);
      if (!e) cz.set(slab, [z, z]);
      else {
        e[0] = Math.min(e[0], z);
        e[1] = Math.max(e[1], z);
      }
    }
    for (const { v, w, slab } of this.cinch) {
      const [z0, z1] = cz.get(slab)!;
      const k = 1 - 0.075 * w;
      P[v * 3] *= k;
      P[v * 3 + 2] = (z0 + z1) / 2 + (P[v * 3 + 2] - (z0 + z1) / 2) * k;
    }
  }

  private neutrals: Record<string, Float32Array> = {};
  /** corpo do sexo com os controles no meio, pés no chão (é sobre ele que os cabelos foram feitos) */
  private neutral(female: boolean): Float32Array {
    const k = female ? "f" : "m";
    if (!this.neutrals[k]) {
      const P = morph(this.c, { [female ? "female" : "male"]: 1 });
      let min = Infinity;
      for (let i = 1; i < P.length; i += 3) min = Math.min(min, P[i]);
      for (let i = 1; i < P.length; i += 3) P[i] -= min;
      this.neutrals[k] = P;
    }
    return this.neutrals[k];
  }

  private updateBrows(P: Float32Array, N: Float32Array, a: Avatar) {
    const { idx, w: bw } = this.c.brows, n = BROW_POINTS;
    const mixv = (A: Float32Array, i: number) => {
      const v = new THREE.Vector3();
      for (let k = 0; k < 3; k++) {
        const j = idx[i * 3 + k] * 3;
        v.x += A[j] * bw[i * 3 + k];
        v.y += A[j + 1] * bw[i * 3 + k];
        v.z += A[j + 2] * bw[i * 3 + k];
      }
      return v;
    };
    const at = (i: number) => mixv(P, i);
    const nor = (i: number) => mixv(N, i).normalize();
    for (let s = 0; s < 2; s++)
      for (let i = 0; i < n; i++) {
        const k = s * n + i;
        const p = at(k), nn = nor(k);
        const tan = at(s * n + Math.min(n - 1, i + 1)).sub(at(s * n + Math.max(0, i - 1))).normalize();
        const side = new THREE.Vector3().crossVectors(nn, tan).normalize();
        if (side.y < 0) side.negate();
        const t = i / (n - 1);
        const w = (a.female ? 0.0058 : 0.0078) * (1 - 0.55 * t) + 0.0014;
        const c = p.addScaledVector(nn, 0.0016);
        const lo = c.clone().addScaledVector(side, -w / 2), hi = c.clone().addScaledVector(side, w / 2);
        this.browPos.set([lo.x, lo.y, lo.z, hi.x, hi.y, hi.z], k * 6);
      }
    this.browGeo.attributes.position.needsUpdate = true;
    this.browGeo.computeVertexNormals();
    this.browGeo.computeBoundingSphere();
    this.browMat.color.setHex(HAIR_RGB[a.hairColor] ?? HAIR_RGB[0]).multiplyScalar(0.8);
  }

  dispose() {
    for (const m of this.mats) m.dispose();
    this.eyeMat.map?.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.hair.dispose();
  }
}
