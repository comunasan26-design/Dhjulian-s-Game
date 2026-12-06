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

export const SKIN = 0xcf9878;
const LIPS = 0xa8584c;

const COLORS = { top: 0x2f4a35, pants: 0x4d3828, boots: 0x2a1a11, belt: 0x23150d, brass: 0xb88a3e };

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

/**
 * Saia da túnica: cai de dentro do cinto até o meio da coxa, sempre por fora da calça. Cada coluna (ângulo em volta
 * do quadril) acompanha o raio do corpo em cada altura: colada na cintura, abrindo com o quadril e o bumbum, e dali
 * para baixo cai reta (o pano não volta para dentro), com um leve godê na barra.
 */
class Skirt {
  readonly geo = new THREE.BufferGeometry();
  static readonly COLS = 56;
  static readonly ROWS = 14;
  private pos = new Float32Array((Skirt.COLS + 1) * (Skirt.ROWS + 1) * 3);
  constructor() {
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setIndex(ringIndex(Skirt.ROWS, Skirt.COLS));
  }
  update(P: Float32Array, T: Uint32Array, center: V3, top: number, hem: number) {
    const C = Skirt.COLS, R = Skirt.ROWS;
    const band = (top - hem) / R;
    const rad = sections(P, T, center, top, band, R, C);
    // só abre para baixo; a curva da cintura para o quadril fica arredondada
    for (let r = 1; r <= R; r++) for (let j = 0; j < C; j++) rad[r * C + j] = Math.max(rad[r * C + j], rad[(r - 1) * C + j]);
    for (let pass = 0; pass < 2; pass++)
      for (let r = 1; r < R; r++)
        for (let j = 0; j < C; j++) rad[r * C + j] = Math.max(rad[r * C + j], (rad[(r - 1) * C + j] + rad[(r + 1) * C + j]) / 2);
    for (let r = 0; r <= R; r++)
      for (let j = 0; j <= C; j++) {
        const t = r / R;
        const a = ((j % C) / C) * Math.PI * 2;
        const rr = rad[r * C + (j % C)] + 0.004 + 0.016 * t * t;
        const k = (r * (C + 1) + j) * 3;
        this.pos[k] = center[0] + Math.sin(a) * rr;
        this.pos[k + 1] = top - r * band;
        this.pos[k + 2] = center[2] + Math.cos(a) * rr;
      }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.geo.computeBoundingSphere();
  }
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
  private skirt: Skirt;
  private eyes: THREE.Mesh[] = [];
  private eyeMat: THREE.MeshPhysicalMaterial;
  private eyeIdx: number[][];
  private hipIdx: number[];
  private kneeIdx: number[];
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
    this.skinGeo.setIndex(new THREE.BufferAttribute(quadsToTris(c.groups.body), 1));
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

    // roupa: túnica e calça (a malha inteira, para as normais ficarem lisas; botas e cinto vêm das cascas)
    // (a faixa do cinto da roupa vai com a túnica: o cinto de couro é uma peça à parte, por cima)
    const top = [...regionQuads(c, REGION.top), ...regionQuads(c, REGION.belt)], pants = regionQuads(c, REGION.pants);
    const tTop = quadsToTris(top), tPants = quadsToTris(pants);
    const all = new Uint32Array(tTop.length + tPants.length);
    all.set(tTop);
    all.set(tPants, tTop.length);
    this.clothGeo.setAttribute("position", this.posAttr);
    this.clothGeo.setIndex(new THREE.BufferAttribute(quadsToTris(c.groups.tights), 1));
    const draw = new THREE.BufferGeometry();
    draw.setAttribute("position", this.posAttr);
    draw.setIndex(new THREE.BufferAttribute(all, 1));
    draw.addGroup(0, tTop.length, 0);
    draw.addGroup(tTop.length, tPants.length, 1);
    this.clothDraw = draw;
    const cloth = (color: number, rough = 0.85) => mat(new THREE.MeshStandardMaterial({ color, roughness: rough }));
    const topMat = cloth(COLORS.top);
    this.add(new THREE.Mesh(draw, [topMat, cloth(COLORS.pants)]));

    this.boots = new Shell(regionQuads(c, REGION.boots), 0.004);
    this.add(new THREE.Mesh(this.belt.geo, mat(new THREE.MeshStandardMaterial({ color: COLORS.belt, roughness: 0.55 }))));
    this.add(new THREE.Mesh(this.boots.geo, mat(new THREE.MeshStandardMaterial({ color: COLORS.boots, roughness: 0.5 }))));
    this.skirt = new Skirt();
    this.hipTris = hipTris(c, c.pos);
    this.add(new THREE.Mesh(this.skirt.geo, mat(new THREE.MeshStandardMaterial({ color: COLORS.top, roughness: 0.85, side: THREE.DoubleSide }))));
    this.buckle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.042, 0.008), mat(new THREE.MeshStandardMaterial({ color: COLORS.brass, metalness: 0.85, roughness: 0.35 })));
    this.add(this.buckle);
    this.beltVerts = [...new Set(regionQuads(c, REGION.belt))];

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
    this.kneeIdx = jointIndices(c, "l-knee");
    this.add(hair.group);
  }

  private clothDraw: THREE.BufferGeometry;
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
    for (const g of [this.skinGeo, this.clothGeo, this.lashGeo]) {
      g.computeVertexNormals();
      g.computeBoundingSphere();
    }
    this.clothDraw.setAttribute("normal", this.clothGeo.attributes.normal);
    this.clothDraw.computeBoundingSphere();
    const N = this.clothGeo.attributes.normal.array as Float32Array;
    this.boots.update(P, N);

    // cinto na altura da faixa do cinto da roupa; a saia sai de dentro dele; fivela na frente
    let bTop = -Infinity, bBot = Infinity;
    for (const v of this.beltVerts) {
      const y = P[v * 3 + 1];
      bTop = Math.max(bTop, y);
      bBot = Math.min(bBot, y);
    }
    const hip = this.center(this.hipIdx), knee = this.center(this.kneeIdx);
    const mid = (bTop + bBot) / 2, half = 0.019;
    const axis: V3 = [0, 0, hip[2]];
    this.belt.update(P, this.hipTris, axis, mid, half);
    this.skirt.update(P, this.hipTris, axis, mid - half + 0.008, (hip[1] + knee[1]) / 2 - 0.02);
    this.buckle.position.set(0, mid, hip[2] + this.belt.front + 0.003);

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
    this.hair.update(a, P, this.neutral(a.female), this.skinColor);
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
