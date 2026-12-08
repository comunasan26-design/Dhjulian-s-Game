/**
 * Cabelos: malhas prontas (geradas por `npm run personagem` em public/personagem/cabelo.bin), uma por sexo e tamanho.
 *
 * Cada cabelo são fitas finas ("cards") com uma textura de fios desenhada aqui no navegador (sem imagem para baixar),
 * mais uma touca (as faces do couro cabeludo pintadas na cor do cabelo) para não aparecer pele entre as fitas.
 * Cada vértice das fitas segue o vértice da cabeça/tronco mais próximo (o deslocamento dele em relação ao corpo neutro
 * do sexo), então o cabelo acompanha a cabeça (e os ombros, no cabelo longo) quando o corpo muda.
 */
import * as THREE from "three";
import type { Avatar } from "@/lib/avatar";
import { CABELO_URL } from "./arquivos";
import { magic } from "./corpo";

/** loiro, castanho, preto, ruivo (na ordem de HAIR_COLORS) */
export const HAIR_RGB = [0xb8904f, 0x4e321f, 0x15110e, 0x9c3f1a] as const;
/** variações de mecha lado a lado na textura (igual a scripts/cabelo.mts) */
const VARIANTS = 4;

interface HairMesh {
  /** posições sobre o corpo neutro do sexo (m) */
  pos: Float32Array;
  nrm: Float32Array;
  /** (u, v) em bytes (0..255 = 0..1) */
  uv: Uint8Array;
  index: Uint16Array;
  /** vértice do corpo que cada vértice do cabelo segue */
  bind: Uint16Array;
  /** touca: triângulos (índices do corpo) e vértices da linha do cabelo */
  cap: Uint16Array;
  edge: Uint16Array;
}

export interface HairData {
  meshes: Record<string, HairMesh>;
}

let loading: Promise<HairData> | null = null;

export function loadHair(url = CABELO_URL): Promise<HairData> {
  loading ??= fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error("cabelo.bin não encontrado");
      return r.arrayBuffer();
    })
    .then(parseHair);
  loading.catch(() => (loading = null));
  return loading;
}

type Block = { off: number; n: number };

/**
 * Normais das fitas: a normal "do volume" (para fora do centro da cabeça e, abaixo dela, de um eixo que desce pelas
 * costas) com um pouco da normal da própria fita. Fitas vizinhas recebem quase a mesma luz e o cabelo parece um volume
 * só, com os fios por cima.
 */
function cardNormals(pos: Float32Array, index: Uint16Array, c: number[]): Float32Array {
  const face = new Float32Array(pos.length);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, d = index[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[d] - pos[a], vy = pos[d + 1] - pos[a + 1], vz = pos[d + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, d]) {
      face[i] += nx;
      face[i + 1] += ny;
      face[i + 2] += nz;
    }
  }
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const fl = Math.hypot(face[i], face[i + 1], face[i + 2]) || 1;
    const y = Math.min(c[1], pos[i + 1]);
    const vx = pos[i] - c[0], vy = pos[i + 1] - y, vz = pos[i + 2] - (c[2] - Math.min(0.05, (c[1] - y) * 0.3));
    const vl = Math.hypot(vx, vy, vz) || 1;
    const nx = vx / vl + (0.35 * face[i]) / fl, ny = vy / vl + (0.35 * face[i + 1]) / fl, nz = vz / vl + (0.35 * face[i + 2]) / fl;
    const l = Math.hypot(nx, ny, nz) || 1;
    out[i] = nx / l;
    out[i + 1] = ny / l;
    out[i + 2] = nz / l;
  }
  return out;
}

export function parseHair(buf: ArrayBuffer): HairData {
  const dv = new DataView(buf);
  if (magic(buf) !== "MHH2") throw new Error(`cabelo.bin em formato desconhecido (${magic(buf)})`);
  const headLen = dv.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, headLen - 8)).replace(/\0+$/, "")) as Record<
    string,
    { verts: number; tris: number; pos: number; uv: number; index: number; bind: number; cap: Block; edge: Block; center: number[] }
  >;
  const at = (o: number) => headLen + o;
  const meshes: Record<string, HairMesh> = {};
  for (const [k, h] of Object.entries(header)) {
    const pos = Float32Array.from(new Int16Array(buf, at(h.pos), h.verts * 3), (v) => v * 1e-4);
    const index = new Uint16Array(buf, at(h.index), h.tris * 3);
    meshes[k] = {
      pos,
      nrm: cardNormals(pos, index, h.center),
      uv: new Uint8Array(buf, at(h.uv), h.verts * 2),
      index,
      bind: new Uint16Array(buf, at(h.bind), h.verts),
      cap: new Uint16Array(buf, at(h.cap.off), h.cap.n),
      edge: new Uint16Array(buf, at(h.edge.off), h.edge.n),
    };
  }
  return { meshes };
}

export const hairKey = (a: Avatar) => `${a.female ? "f" : "m"}${a.hairLength}`;

/**
 * Textura das fitas: fios finos de cima (raiz, v = 0) para baixo (ponta, v = 1), em VARIANTS colunas.
 * RGB = brilho de cada fio (a cor vem do material), alfa = onde há fio. Denso no meio da fita, ralo nas bordas
 * e nas pontas (que terminam em alturas diferentes), para as fitas se misturarem sem emenda.
 */
function hairTexture(): THREE.CanvasTexture {
  const W = 512, H = 1024, CW = W / VARIANTS;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  // fundo com a cor média (o filtro da textura mistura o fundo com os fios nas bordas)
  g.fillStyle = "rgba(170,170,170,0)";
  g.fillRect(0, 0, W, H);
  let s = 19;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.lineCap = "round";
  for (let c = 0; c < VARIANTS; c++) {
    const n = 150;
    for (let i = 0; i < n; i++) {
      // mais fios no meio da fita
      const r = (rnd() + rnd() + rnd()) / 3;
      const x0 = c * CW + 10 + r * (CW - 20);
      const edge = Math.abs(r - 0.5) * 2;
      // (a mecha usa 85% da altura para o corpo e o resto para a ponta: os fios acabam todos ali, uns antes, outros depois)
      const len = H * (0.86 + rnd() * 0.14) * (1 - edge * 0.06);
      // (nada encosta na borda da coluna: fios amontoados ali viram uma linha reta na beira da fita)
      const wave = (rnd() - 0.5) * 7, ph = rnd() * 6.28, drift = (rnd() - 0.5) * 9;
      const bright = 0.55 + rnd() * 0.5;
      const a = (0.75 + rnd() * 0.25) * (1 - edge * 0.45);
      g.lineWidth = 1.1 + rnd() * 1.5;
      const steps = 24;
      let px = x0, py = 0;
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const x = x0 + Math.sin(ph + t * 5) * wave + drift * t;
        const y = t * len;
        // raiz um pouco mais escura e surgindo aos poucos (sem borda reta no começo da fita); ponta some
        const fade = t > 0.88 ? 1 - (t - 0.88) / 0.12 : Math.min(1, (t * len) / (H * 0.05));
        const v = Math.round(255 * Math.min(1, bright * (0.8 + 0.2 * Math.min(1, t * 6))));
        g.strokeStyle = `rgba(${v},${v},${v},${(a * fade).toFixed(3)})`;
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(x, y);
        g.stroke();
        px = x;
        py = y;
      }
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.flipY = false;
  return t;
}

/** O cabelo do personagem: troca a malha quando muda sexo/tamanho e a cor pelo material. */
export class HairSet {
  readonly group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private capMesh: THREE.Mesh | null = null;
  private key = "";
  private tex: THREE.CanvasTexture | null = null;
  private mat = new THREE.MeshStandardMaterial({ roughness: 0.68, side: THREE.DoubleSide, alphaTest: 0.35, alphaToCoverage: true });
  // (a touca tem os mesmos vértices da pele: desenhada depois dela e um tiquinho à frente; sem deslocamento proporcional
  // à inclinação, que de lado a jogaria por cima das fitas)
  private capMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -4 });
  private pos: Float32Array | null = null;
  private capColor: Float32Array | null = null;
  private bodyGeo: THREE.BufferGeometry | null = null;

  constructor(private data: HairData | null) {}

  /** a touca usa a malha do corpo (mesmas posições e normais) */
  attachBody(geo: THREE.BufferGeometry) {
    this.bodyGeo = geo;
  }

  /** `body`: corpo atual; `neutral`: corpo do mesmo sexo com os controles no meio (onde o cabelo foi feito) */
  update(a: Avatar, body: Float32Array, neutral: Float32Array, skin: THREE.Color) {
    const color = new THREE.Color(HAIR_RGB[a.hairColor] ?? HAIR_RGB[0]);
    this.mat.color.copy(color);
    const key = hairKey(a);
    const m = this.data?.meshes[key];
    if (!m) return;
    if (key !== this.key) {
      this.key = key;
      if (this.mesh) {
        this.group.remove(this.mesh);
        this.mesh.geometry.dispose();
      }
      if (!this.tex) {
        this.tex = hairTexture();
        this.mat.map = this.tex;
        this.mat.needsUpdate = true;
      }
      const g = new THREE.BufferGeometry();
      this.pos = new Float32Array(m.pos.length);
      g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(m.nrm, 3));
      g.setAttribute("uv", new THREE.BufferAttribute(m.uv, 2, true));
      g.setIndex(new THREE.BufferAttribute(m.index, 1));
      this.mesh = new THREE.Mesh(g, this.mat);
      this.mesh.castShadow = true;
      this.group.add(this.mesh);
      // a touca é uma só (troca só os triângulos): ela divide as posições com o corpo, e descartar a geometria dela
      // apagaria o buffer do corpo na placa de vídeo (o corpo ficaria congelado na forma antiga)
      if (this.bodyGeo && !this.capMesh) {
        const cg = new THREE.BufferGeometry();
        cg.setAttribute("position", this.bodyGeo.attributes.position);
        cg.setAttribute("normal", this.bodyGeo.attributes.normal);
        this.capColor = new Float32Array(this.bodyGeo.attributes.position.count * 3);
        cg.setAttribute("color", new THREE.BufferAttribute(this.capColor, 3));
        this.capMesh = new THREE.Mesh(cg, this.capMat);
        this.capMesh.renderOrder = 1;
        this.group.add(this.capMesh);
      }
      this.capMesh?.geometry.setIndex(new THREE.BufferAttribute(m.cap, 1));
      this.lastCap = "";
    }
    // touca: cor do cabelo (um pouco mais escura, é a raiz), esmaecendo para a pele na linha do cabelo (vértices de fora)
    const capKey = `${key}${a.hairColor}${skin.getHex()}`;
    if (this.capMesh && this.capColor && capKey !== this.lastCap) {
      this.lastCap = capKey;
      const root = color.clone().multiplyScalar(0.62);
      for (const v of m.cap) this.capColor.set([root.r, root.g, root.b], v * 3);
      for (const v of m.edge) this.capColor.set([skin.r, skin.g, skin.b], v * 3);
      this.capMesh.geometry.attributes.color.needsUpdate = true;
    }
    // cada vértice anda junto com o vértice do corpo a que está preso
    const p = this.pos!;
    for (let i = 0; i < m.bind.length; i++) {
      const b = m.bind[i] * 3;
      for (let k = 0; k < 3; k++) p[i * 3 + k] = m.pos[i * 3 + k] + body[b + k] - neutral[b + k];
    }
    const g = this.mesh!.geometry;
    g.attributes.position.needsUpdate = true;
    g.computeBoundingSphere();
    if (this.capMesh && this.bodyGeo) this.capMesh.geometry.boundingSphere = this.bodyGeo.boundingSphere;
  }

  private lastCap = "";

  dispose() {
    this.mesh?.geometry.dispose();
    // (a touca não tem buffers próprios além da cor e dos índices; o corpo descarta as posições e normais)
    this.capMesh?.geometry.dispose();
    this.tex?.dispose();
    this.mat.dispose();
    this.capMat.dispose();
  }
}
