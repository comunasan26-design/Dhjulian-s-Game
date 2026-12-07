/**
 * Prepara o corpo do personagem 3D (editor de personagem do perfil) a partir do MakeHuman.
 *
 *   npm run personagem
 *
 * Baixa do repositório do MakeHuman (versão fixa abaixo) a malha base "hm08" e os "targets" (deformações) que os
 * controles do editor usam, e grava tudo num binário compacto em public/personagem/corpo.bin:
 *   - posições dos vértices (metros) e faces (quadriláteros) do corpo, da roupa colante, da saia, das pestanas
 *     e das esferas dos olhos;
 *   - cada target como lista esparsa (índice + deslocamento em Int16 de 10 µm).
 * O cabelo é gerado aqui também (mechas em fitas com textura de fios, sobre uma touca), um por sexo e tamanho.
 *
 * Os arquivos do MakeHuman (malha, targets) são CC0 (domínio público): https://github.com/makehumancommunity/makehuman
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { along, dressOpen } from "../src/components/avatar/molde.ts";
import { makeHair, type Head } from "./cabelo.mts";

const COMMIT = "a8bc2d54ff0ac92e78ff71431b1023eda42bf482";
const RAW = `https://raw.githubusercontent.com/makehumancommunity/makehuman/${COMMIT}/makehuman/data`;
const CACHE = join(tmpdir(), "makehuman-cache");
const ROOT = process.cwd();
const OUT = join(ROOT, "public/personagem");
/** decímetros (MakeHuman) -> metros */
const DM = 0.1;
/** unidade dos deslocamentos guardados (Int16) */
const UNIT = 1e-5;

async function get(path: string): Promise<string> {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, createHash("sha1").update(COMMIT + path).digest("hex"));
  if (existsSync(file)) return readFileSync(file, "utf8");
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${RAW}/${path}`).catch(() => null);
    if (r?.ok) {
      const t = await r.text();
      writeFileSync(file, t);
      return t;
    }
    await new Promise((res) => setTimeout(res, 800 * (i + 1)));
  }
  throw new Error(`Não consegui baixar ${path}`);
}

// ------------------------------------------------------------------ malha base

interface Base {
  pos: Float64Array;
  groups: Map<string, number[][]>;
}

async function loadBase(): Promise<Base> {
  const txt = await get("3dobjs/base.obj");
  const pos: number[] = [];
  const groups = new Map<string, number[][]>();
  let g = "";
  for (const line of txt.split("\n")) {
    if (line.startsWith("v ")) {
      const [, x, y, z] = line.split(/\s+/);
      pos.push(+x * DM, +y * DM, +z * DM);
    } else if (line.startsWith("g ")) {
      g = line.slice(2).trim();
      if (!groups.has(g)) groups.set(g, []);
    } else if (line.startsWith("f ")) {
      groups.get(g)!.push(
        line
          .slice(2)
          .trim()
          .split(/\s+/)
          .map((t) => Number(t.split("/")[0]) - 1),
      );
    }
  }
  return { pos: Float64Array.from(pos), groups };
}

type Target = Map<number, [number, number, number]>;

async function loadTarget(path: string): Promise<Target> {
  const t: Target = new Map();
  for (const line of (await get(`targets/${path}.target`)).split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [i, x, y, z] = line.trim().split(/\s+/);
    t.set(+i, [+x * DM, +y * DM, +z * DM]);
  }
  return t;
}

/** soma ponderada de targets */
function mix(parts: [Target, number][]): Target {
  const out: Target = new Map();
  for (const [t, w] of parts)
    for (const [i, d] of t) {
      const o = out.get(i) ?? [0, 0, 0];
      out.set(i, [o[0] + d[0] * w, o[1] + d[1] * w, o[2] + d[2] * w]);
    }
  return out;
}

const both = async (name: string, w = 1): Promise<[Target, number][]> => [
  [await loadTarget(name.replace("%", "l")), w],
  [await loadTarget(name.replace("%", "r")), w],
];

/** Os controles do editor. Cada um é uma soma de targets do MakeHuman. */
async function targets(): Promise<Record<string, Target>> {
  const eth = ["african", "asian", "caucasian"];
  const macro = async (sex: string) => mix(await Promise.all(eth.map(async (e) => [await loadTarget(`macrodetails/${e}-${sex}-young`), 1 / 3] as [Target, number])));
  const prop = (sex: string) => loadTarget(`macrodetails/proportions/${sex}-young-averagemuscle-averageweight-idealproportions`);
  const breast = (cup: string) => loadTarget(`breast/female-young-averagemuscle-averageweight-${cup}-averagefirmness`);
  const m = (n: string) => loadTarget(`measure/measure-${n}`);
  return {
    female: mix([[await macro("female"), 1], [await prop("female"), 0.6]]),
    male: mix([[await macro("male"), 1], [await prop("male"), 0.6]]),
    "bust-": await breast("mincup"),
    "bust+": await breast("maxcup"),
    "waist-": await m("waist-circ-decr"),
    "waist+": await m("waist-circ-incr"),
    "hips-": mix([[await m("hips-circ-decr"), 1], [await loadTarget("buttocks/buttocks-volume-decr"), 0.6]]),
    "hips+": mix([[await m("hips-circ-incr"), 1], [await loadTarget("buttocks/buttocks-volume-incr"), 0.6]]),
    "thigh-": mix([[await m("thigh-circ-decr"), 1], ...(await both("armslegs/%-upperleg-fat-decr", 0.5))]),
    "thigh+": mix([[await m("thigh-circ-incr"), 1], ...(await both("armslegs/%-upperleg-fat-incr", 0.5))]),
    "arm-": mix([
      [await m("upperarm-circ-decr"), 1],
      ...(await both("armslegs/%-upperarm-muscle-decr")),
      ...(await both("armslegs/%-lowerarm-muscle-decr")),
      ...(await both("armslegs/%-upperarm-shoulder-muscle-decr", 0.7)),
    ]),
    "arm+": mix([
      [await m("upperarm-circ-incr"), 1],
      ...(await both("armslegs/%-upperarm-muscle-incr")),
      ...(await both("armslegs/%-lowerarm-muscle-incr")),
      ...(await both("armslegs/%-upperarm-shoulder-muscle-incr", 0.7)),
      [await loadTarget("torso/torso-muscle-pectoral-incr"), 0.6],
    ]),
    elf: mix([
      ...(await both("ears/%-ear-shape-pointed")),
      ...(await both("ears/%-ear-scale-vert-incr", 0.6)),
      ...(await both("ears/%-ear-rot-backward", 0.5)),
    ]),
    // olhos monólidos: a dobra da pálpebra desce e fica cheia (sem vinco), prega no canto de dentro (epicanto),
    // canto de fora um pouco para cima, abertura um pouco menor e sem bolsa embaixo. Só targets dos olhos: nada de
    // mexer no resto do rosto (o target de etnia deixava a órbita funda e uma bolsa estranha sob o olho)
    monolid: mix([
      ...(await both("eyes/%-eye-eyefold-down")),
      ...(await both("eyes/%-eye-eyefold-convex", 0.8)),
      ...(await both("eyes/%-eye-epicanthus-in")),
      ...(await both("eyes/%-eye-corner2-up", 0.5)),
      ...(await both("eyes/%-eye-height2-decr", 0.4)),
      ...(await both("eyes/%-eye-bag-decr", 0.5)),
    ]),
  };
}

// ------------------------------------------------------------------ roupa

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** distância do ponto ao segmento e posição (0..1) ao longo dele */
function seg(p: V3, a: V3, b: V3): [number, number] {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / dot(ab, ab)));
  const q: V3 = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return [Math.hypot(...sub(p, q)), t];
}

/** Regiões da roupa (por face da malha "tights", a roupa colante do MakeHuman). */
export const REGION = { none: 0, top: 1, pants: 2, boots: 3, belt: 4, sleeve: 5 } as const;

function joints(base: Base): Record<string, V3> {
  const out: Record<string, V3> = {};
  for (const [g, fs] of base.groups) {
    if (!g.startsWith("joint-")) continue;
    const vs = [...new Set(fs.flat())];
    const c: V3 = [0, 0, 0];
    for (const i of vs) for (let k = 0; k < 3; k++) c[k] += base.pos[i * 3 + k] / vs.length;
    out[g.slice(6)] = c;
  }
  return out;
}

/**
 * Classifica cada face da roupa colante: tronco (corpete/colete), mangas, cinto, calça e botas.
 * O pescoço fica de fora (decote). Usa a distância aos "ossos" (juntas do MakeHuman) da malha neutra.
 */
function tightsRegions(base: Base, J: Record<string, V3>): Uint8Array {
  const fs = base.groups.get("helper-tights")!;
  const out = new Uint8Array(fs.length);
  const spine = ["pelvis", "spine-4", "spine-3", "spine-2", "spine-1", "neck", "head"].map((n) => J[n]);
  const y = (n: string) => J[n][1];
  const belt = [y("spine-4") + 0.02, y("spine-3") - 0.01];
  fs.forEach((f, k) => {
    const c: V3 = [0, 0, 0];
    for (const i of f) for (let q = 0; q < 3; q++) c[q] += base.pos[i * 3 + q] / f.length;
    const s = c[0] >= 0 ? "l" : "r";
    let torso = Infinity;
    for (let i = 0; i < spine.length - 1; i++) torso = Math.min(torso, seg(c, spine[i], spine[i + 1])[0]);
    torso = Math.min(torso, seg(c, J[`${s}-clavicle`], J[`${s}-shoulder`])[0] + 0.01);
    const arm = Math.min(seg(c, J[`${s}-shoulder`], J[`${s}-elbow`])[0], seg(c, J[`${s}-elbow`], J[`${s}-hand`])[0]);
    const thigh = seg(c, J[`${s}-upper-leg`], J[`${s}-knee`]);
    const shin = seg(c, J[`${s}-knee`], J[`${s}-ankle`]);
    const foot = Math.min(seg(c, J[`${s}-ankle`], J[`${s}-foot-1`])[0], seg(c, J[`${s}-foot-1`], J[`${s}-foot-2`])[0]);
    const leg = Math.min(thigh[0], shin[0], foot);
    if (arm < torso && arm < leg) out[k] = REGION.sleeve;
    // (do cinto para cima é sempre túnica: nada de pedaço da calça aparecendo acima do cinto nas costas e nos lados)
    else if ((leg < torso - 0.004 && c[1] < belt[0]) || c[1] < y("pelvis") - 0.03) {
      out[k] = foot <= Math.min(thigh[0], shin[0]) || (shin[0] <= thigh[0] && shin[1] > 0.1) ? REGION.boots : REGION.pants;
    } else if (c[1] < belt[0]) out[k] = REGION.pants;
    else if (c[1] < belt[1]) out[k] = REGION.belt;
    else out[k] = neckZone(c, J) && f.every((i) => neckline(base, J, i) > 0) ? REGION.none : REGION.top;
  });
  snapNeckline(base, J, out);
  return out;
}

/** perto do pescoço (onde o decote é cortado) */
const neckZone = (c: V3, J: Record<string, V3>) => Math.abs(c[0]) < 0.15 && c[1] > J.neck[1] - 0.14;

/**
 * Decote redondo, mais fundo na frente: > 0 dentro (sai), < 0 fora (fica).
 * Dentro = perto do eixo do pescoço (raio R) e acima da altura do decote.
 */
function neckline(base: Base, J: Record<string, V3>, i: number): number {
  const x = base.pos[i * 3], y = base.pos[i * 3 + 1], z = base.pos[i * 3 + 2] - J.neck[2];
  const front = Math.max(0, z / (Math.hypot(x, z) || 1));
  const R = 0.074 + 0.016 * front;
  const yMin = J.neck[1] - 0.038 - 0.045 * front * front;
  return Math.min(R - Math.hypot(x, z), (y - yMin) * 0.6);
}

/**
 * As faces cortadas deixam a borda em degraus; aqui os vértices que ficaram acima da linha descem pelas arestas
 * até a linha, e o decote sai liso.
 */
function snapNeckline(base: Base, J: Record<string, V3>, regions: Uint8Array) {
  const fs = base.groups.get("helper-tights")!;
  const acc = new Map<number, [number, number, number, number]>();
  fs.forEach((f, k) => {
    if (regions[k] === REGION.none) return;
    const c: V3 = [0, 0, 0];
    for (const i of f) for (let q = 0; q < 3; q++) c[q] += base.pos[i * 3 + q] / f.length;
    if (!neckZone(c, J)) return;
    const val = f.map((i) => neckline(base, J, i));
    f.forEach((i, a) => {
      if (val[a] <= 0) return;
      f.forEach((j, b) => {
        if (val[b] >= 0) return;
        const t = val[a] / (val[a] - val[b]);
        const e = acc.get(i) ?? [0, 0, 0, 0];
        for (let q = 0; q < 3; q++) e[q] += base.pos[i * 3 + q] + (base.pos[j * 3 + q] - base.pos[i * 3 + q]) * t;
        e[3]++;
        acc.set(i, e);
      });
    });
  });
  for (const [i, e] of acc) for (let q = 0; q < 3; q++) base.pos[i * 3 + q] = e[q] / e[3];
}

/**
 * Faces do corpo escondidas pela roupa (não são desenhadas): todos os vértices perto de um vértice da roupa
 * cujas faces vizinhas são todas mantidas (assim a borda do decote e dos punhos continua com pele por baixo).
 */
function hiddenBody(base: Base, regions: Uint8Array, J: Record<string, V3>, female: boolean): Uint8Array {
  const tights = base.groups.get("helper-tights")!;
  const ok = new Map<number, boolean>();
  // no vestido, o decote e os antebraços ficam de fora (com folga: a pele continua embaixo da beira da roupa)
  const open = (i: number, sleeve: boolean) => {
    if (!female) return false;
    const p = [base.pos[i * 3], base.pos[i * 3 + 1], base.pos[i * 3 + 2]];
    const s = p[0] >= 0 ? "l" : "r";
    return dressOpen(p, sleeve, sleeve ? along(p, J[`${s}-shoulder`], J[`${s}-elbow`]) : 0, 0.02);
  };
  tights.forEach((f, k) => {
    const r = regions[k];
    for (const i of f) ok.set(i, (ok.get(i) ?? true) && r !== REGION.none && !((r === REGION.top || r === REGION.sleeve) && open(i, r === REGION.sleeve)));
  });
  const tv = [...ok.entries()].filter(([, v]) => v).map(([i]) => i);
  const anyT = [...ok.keys()];
  // grade espacial
  const cell = 0.04;
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const grid = new Map<string, number[]>();
  for (const i of anyT) {
    const k = key(base.pos[i * 3], base.pos[i * 3 + 1], base.pos[i * 3 + 2]);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(i);
  }
  const good = new Set(tv);
  const body = base.groups.get("body")!;
  const covered = new Uint8Array(13380);
  for (let v = 0; v < 13380; v++) {
    const [x, y, z] = [base.pos[v * 3], base.pos[v * 3 + 1], base.pos[v * 3 + 2]];
    let best = Infinity, bi = -1;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const i of grid.get(key(x + dx * cell, y + dy * cell, z + dz * cell)) ?? []) {
            const d = Math.hypot(base.pos[i * 3] - x, base.pos[i * 3 + 1] - y, base.pos[i * 3 + 2] - z);
            if (d < best) {
              best = d;
              bi = i;
            }
          }
    covered[v] = bi >= 0 && best < 0.03 && good.has(bi) ? 1 : 0;
  }
  return Uint8Array.from(body, (f) => (f.every((i) => covered[i]) ? 1 : 0));
}

/** Raio paralelo a z (vindo da frente) em (x, y): o triângulo mais à frente e os pesos baricêntricos. */
function rayZ(base: Base, tris: number[][], x: number, y: number): [number, number][] | null {
  let best: [number, number][] | null = null, bz = -Infinity;
  const P = (v: number) => [base.pos[v * 3], base.pos[v * 3 + 1], base.pos[v * 3 + 2]];
  for (const t of tris) {
    const [a, b, c] = t.map(P);
    const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(d) < 1e-12) continue;
    const wa = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
    const wb = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
    const wc = 1 - wa - wb;
    if (wa < 0 || wb < 0 || wc < 0) continue;
    const z = wa * a[2] + wb * b[2] + wc * c[2];
    if (z > bz) {
      bz = z;
      best = [
        [t[0], wa],
        [t[1], wb],
        [t[2], wc],
      ];
    }
  }
  return best;
}

// ------------------------------------------------------------------ saída

const KEEP = ["body", "body-f", "helper-tights", "helper-l-eye", "helper-r-eye", "helper-l-eyelashes-1", "helper-l-eyelashes-2", "helper-r-eyelashes-1", "helper-r-eyelashes-2"];
/** pontos de cada sobrancelha */
const BROW_POINTS = 12;
/** juntas que o editor usa (centro = média dos 8 vértices de cada uma) */
const JOINTS = ["head", "head-2", "neck", "l-eye", "r-eye", "pelvis", "spine-1", "l-shoulder", "r-shoulder", "l-elbow", "r-elbow", "l-hand", "r-hand", "l-upper-leg", "l-knee", "r-knee", "l-ankle", "r-ankle"];

async function main() {
  const base = await loadBase();
  const tg = await targets();
  const J = joints(base);
  const regions = tightsRegions(base, J);
  // pele: "body" aparece nos dois sexos; "body-f" só no vestido (decote e antebraços)
  const hidden = hiddenBody(base, regions, J, false), hiddenF = hiddenBody(base, regions, J, true);
  const allBody = base.groups.get("body")!;
  base.groups.set("body", allBody.filter((_, k) => !hidden[k]));
  base.groups.set("body-f", allBody.filter((_, k) => hidden[k] && !hiddenF[k]));
  const tights = base.groups.get("helper-tights")!;
  const order = tights.map((_, k) => k).filter((k) => regions[k] !== REGION.none).sort((a, b) => regions[a] - regions[b]);
  base.groups.set("helper-tights", order.map((k) => tights[k]));
  const tightsRegion = Uint8Array.from(order, (k) => regions[k]);
  for (const j of JOINTS) base.groups.set(`joint-${j}`, base.groups.get(`joint-${j}`)!);

  // só os vértices usados pelas partes que vamos desenhar
  const used = new Map<number, number>();
  const parts: Record<string, number[][]> = {};
  for (const g of [...KEEP, ...JOINTS.map((j) => `joint-${j}`)]) {
    parts[g] = base.groups.get(g)!.map((f) => f.map((i) => (used.has(i) ? used.get(i)! : (used.set(i, used.size), used.size - 1))));
  }
  const n = used.size;
  const old = [...used.keys()];
  const pos = new Float32Array(n * 3);
  old.forEach((o, i) => pos.set([base.pos[o * 3], base.pos[o * 3 + 1], base.pos[o * 3 + 2]], i * 3));

  const chunks: Uint8Array[] = [];
  let off = 0;
  const push = (a: ArrayBufferView) => {
    const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const at = off;
    chunks.push(b);
    off += b.byteLength;
    const pad = (4 - (off % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      off += pad;
    }
    return at;
  };

  const header: {
    verts: number;
    unit: number;
    pos: number;
    groups: Record<string, { off: number; faces: number }>;
    targets: Record<string, { off: number; n: number }>;
    regions: number;
    lash?: { off: number; n: number };
    brows?: number;
    lips?: { off: number; n: number };
  } = { verts: n, unit: UNIT, pos: 0, groups: {}, targets: {}, regions: 0 };
  header.pos = push(pos);
  header.regions = push(tightsRegion);
  for (const [g, fs] of Object.entries(parts)) {
    const idx = new Uint16Array(fs.length * 4);
    fs.forEach((f, i) => idx.set(f.length === 4 ? f : [f[0], f[1], f[2], f[2]], i * 4));
    header.groups[g.replace("helper-", "")] = { off: push(idx), faces: fs.length };
  }
  let tris = 0;
  for (const g of ["body", "body-f", "helper-tights", "helper-l-eyelashes-1", "helper-l-eyelashes-2", "helper-r-eyelashes-1", "helper-r-eyelashes-2"]) {
    tris += parts[g].reduce((s, f) => s + (f.length === 4 ? 2 : 1), 0);
  }
  // pestanas: (u ao longo da pálpebra, v da raiz à ponta) para a textura de fios
  const lash: number[] = [];
  const lashUv: number[] = [];
  for (const side of ["l", "r"])
    for (const k of [1, 2]) {
      const vs = [...new Set(base.groups.get(`helper-${side}-eyelashes-${k}`)!.flat())];
      const c = J[`${side}-eye`];
      const p = (v: number): V3 => [base.pos[v * 3], base.pos[v * 3 + 1], base.pos[v * 3 + 2]];
      const sx = side === "l" ? 1 : -1;
      const up = vs.reduce((s2, v) => s2 + p(v)[1], 0) / vs.length > c[1] ? 1 : -1;
      const ang = vs.map((v) => Math.atan2((p(v)[1] - c[1]) * up, (p(v)[0] - c[0]) * sx));
      const dist = vs.map((v) => Math.hypot(...sub(p(v), c)));
      const a0 = Math.min(...ang), a1 = Math.max(...ang);
      const B = 10;
      const bin = (a: number) => Math.min(B - 1, Math.floor(((a - a0) / (a1 - a0 || 1)) * B));
      const lo = new Array(B).fill(Infinity), hi = new Array(B).fill(-Infinity);
      vs.forEach((_, i) => {
        const b = bin(ang[i]);
        lo[b] = Math.min(lo[b], dist[i]);
        hi[b] = Math.max(hi[b], dist[i]);
      });
      vs.forEach((v, i) => {
        const b = bin(ang[i]);
        lash.push(used.get(v)!);
        lashUv.push((ang[i] - a0) / (a1 - a0 || 1), hi[b] > lo[b] ? (dist[i] - lo[b]) / (hi[b] - lo[b]) : 0);
      });
    }
  header.lash = { off: push(Uint16Array.from(lash)), n: lash.length };
  push(Float32Array.from(lashUv));

  // sobrancelhas: cada ponto da curva preso aos 3 vértices do corpo mais próximos (pesos), para seguir a testa
  const browIdx: number[] = [];
  const browW: number[] = [];
  const bodyVerts = [...new Set(base.groups.get("body")!.flat())];
  const bodyTris = base.groups.get("body")!.flatMap((f) => (f.length === 4 ? [[f[0], f[1], f[2]], [f[0], f[2], f[3]]] : [f]));
  for (const side of ["l", "r"]) {
    const e = J[`${side}-eye`];
    const sx = side === "l" ? 1 : -1;
    for (let i = 0; i < BROW_POINTS; i++) {
      const t = i / (BROW_POINTS - 1);
      const x = e[0] + sx * (-0.018 + 0.045 * t);
      const y = e[1] + 0.016 + 0.006 * Math.sin(Math.PI * Math.min(1, t * 1.25)) - 0.007 * t * t;
      // raio vindo da frente (-z) até a pele: o triângulo atingido e os pesos (baricêntricos) dos 3 vértices
      const hit = rayZ(base, bodyTris, x, y);
      if (!hit) throw new Error("sobrancelha fora da testa");
      hit.forEach(([v, w]) => {
        browIdx.push(used.get(v)!);
        browW.push(w);
      });
    }
  }
  header.brows = push(Uint16Array.from(browIdx));
  push(Float32Array.from(browW));

  // lábios: peso (0..1) por vértice, para pintar a boca
  const lips: number[] = [];
  const lipW: number[] = [];
  const teeth = [...new Set(base.groups.get("helper-upper-teeth")!.flat())];
  const lower = [...new Set(base.groups.get("helper-lower-teeth")!.flat())];
  const mouthY = (Math.min(...teeth.map((v) => base.pos[v * 3 + 1])) + Math.max(...lower.map((v) => base.pos[v * 3 + 1]))) / 2;
  const teethZ = Math.max(...teeth.map((v) => base.pos[v * 3 + 2]));
  for (const v of bodyVerts) {
    const x = base.pos[v * 3], y = base.pos[v * 3 + 1] - mouthY, z = base.pos[v * 3 + 2];
    if (z < teethZ - 0.004) continue;
    const r = Math.hypot(x / 0.026, y / (y > 0 ? 0.0115 : 0.013));
    if (r >= 1) continue;
    lips.push(used.get(v)!);
    lipW.push(Math.min(1, (1 - r) * 2.2));
  }
  header.lips = { off: push(Uint16Array.from(lips)), n: lips.length };
  push(Float32Array.from(lipW));

  let maxd = 0;
  for (const [name, t] of Object.entries(tg)) {
    const rows = [...t].filter(([i]) => used.has(i)).sort((a, b) => used.get(a[0])! - used.get(b[0])!);
    const idx = new Uint16Array(rows.length);
    const d = new Int16Array(rows.length * 3);
    rows.forEach(([i, v], k) => {
      idx[k] = used.get(i)!;
      for (let c = 0; c < 3; c++) {
        maxd = Math.max(maxd, Math.abs(v[c]));
        d[k * 3 + c] = Math.max(-32767, Math.min(32767, Math.round(v[c] / UNIT)));
      }
    });
    const at = push(idx);
    push(d);
    header.targets[name] = { off: at, n: rows.length };
  }
  if (maxd > 32767 * UNIT) console.warn("deslocamento cortado:", maxd);

  // ---- cabelos (um por sexo e tamanho)
  const remapT = (t: Target) => [...t].filter(([i]) => used.has(i)).map(([i, d]) => [used.get(i)!, d] as const);
  const ears = new Set(remapT(tg.elf).map(([i]) => i));
  const hairOut: Record<string, { verts: number; tris: number; pos: number; uv: number; index: number; bind: number; cap: { off: number; n: number }; edge: { off: number; n: number }; center: number[] }> = {};
  const hairChunks: { chunks: Uint8Array[]; off: number } = { chunks: [], off: 0 };
  const hpush = (a: ArrayBufferView) => {
    const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const at = hairChunks.off;
    hairChunks.chunks.push(b);
    hairChunks.off += b.byteLength;
    const pad = (4 - (hairChunks.off % 4)) % 4;
    if (pad) {
      hairChunks.chunks.push(new Uint8Array(pad));
      hairChunks.off += pad;
    }
    return at;
  };
  const TRIS = [3600, 5200, 6600, 7800];
  // (SEM_CABELO=1: só o corpo, para testar a roupa rápido; o cabelo antigo deixa de servir se os vértices mudarem)
  for (const female of process.env.SEM_CABELO ? [] : [false, true]) {
    const P = Float32Array.from(pos);
    for (const [i, d] of remapT(tg[female ? "female" : "male"])) for (let k = 0; k < 3; k++) P[i * 3 + k] += d[k];
    let min = Infinity;
    for (let i = 1; i < P.length; i += 3) min = Math.min(min, P[i]);
    for (let i = 1; i < P.length; i += 3) P[i] -= min;
    // normais (pele + roupa)
    const N = new Float32Array(P.length);
    for (const g of ["body", "helper-tights"])
      for (const f of parts[g]) {
        const tri = f[3] === f[2] ? [f.slice(0, 3)] : [[f[0], f[1], f[2]], [f[0], f[2], f[3]]];
        for (const [a, b, c] of tri) {
          const A: V3 = [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]], B: V3 = [P[b * 3], P[b * 3 + 1], P[b * 3 + 2]], C: V3 = [P[c * 3], P[c * 3 + 1], P[c * 3 + 2]];
          const u = sub(B, A), w = sub(C, A);
          const nn: V3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
          for (const v of [a, b, c]) for (let k = 0; k < 3; k++) N[v * 3 + k] += nn[k];
        }
      }
    for (let i = 0; i < N.length; i += 3) {
      const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
      N[i] /= l;
      N[i + 1] /= l;
      N[i + 2] /= l;
    }
    const pj = (name: string): V3 => {
      const vs = [...new Set(parts[`joint-${name}`].flat())];
      return [0, 1, 2].map((k) => vs.reduce((a, v) => a + P[v * 3 + k], 0) / vs.length) as V3;
    };
    const eye = [pj("l-eye"), pj("r-eye")].reduce((a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]) as V3;
    const neck = pj("neck");
    const bodyV = [...new Set(parts.body.flat())];
    const headV = bodyV.filter((v) => P[v * 3 + 1] > neck[1] - 0.04);
    const torsoV = [...new Set(parts["helper-tights"].filter((_, k) => tightsRegion[k] === REGION.top || tightsRegion[k] === REGION.belt || tightsRegion[k] === REGION.sleeve).flat())];
    // (o cabelo grande desce até o quadril: prende também na parte de cima da calça)
    const hipV = [...new Set(parts["helper-tights"].filter((_, k) => tightsRegion[k] === REGION.pants).flat())].filter((v) => P[v * 3 + 1] > pj("l-knee")[1] + 0.25);
    const top = Math.max(...headV.map((v) => P[v * 3 + 1]));
    const head: Head = { P, N, faces: parts.body, head: headV, collide: [...headV, ...torsoV, ...hipV], ears, eye, top: [0, top, 0], neck, female };
    for (let size = 0; size < 4; size++) {
      const t0 = Date.now();
      const m = makeHair(head, size, TRIS[size]);
      const key = `${female ? "f" : "m"}${size}`;
      hairOut[key] = {
        verts: m.pos.length / 3,
        tris: m.index.length / 3,
        pos: hpush(Int16Array.from(m.pos, (v) => Math.round(v / 1e-4))),
        uv: hpush(Uint8Array.from(m.uv, (v) => Math.round(Math.max(0, Math.min(1, v)) * 255))),
        index: hpush(Uint16Array.from(m.index)),
        bind: hpush(m.bind),
        cap: { off: hpush(m.cap), n: m.cap.length },
        edge: { off: hpush(m.edge), n: m.edge.length },
        center: m.center.map((v) => Math.round(v * 1e4) / 1e4),
      };
      console.log(`cabelo ${key}: ${m.index.length / 3} triângulos em fitas + ${m.cap.length / 3} da touca (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    }
  }
  if (!process.env.SEM_CABELO) {
    const json = new TextEncoder().encode(JSON.stringify(hairOut));
    const head = new Uint8Array(8 + json.length + ((4 - (json.length % 4)) % 4));
    head.set(new TextEncoder().encode("MHH2"), 0);
    new DataView(head.buffer).setUint32(4, head.length, true);
    head.set(json, 8);
    mkdirSync(OUT, { recursive: true });
    const file = Buffer.concat([head, ...hairChunks.chunks]);
    writeFileSync(join(OUT, "cabelo.bin"), file);
    console.log(`cabelo.bin: ${Math.round(file.length / 1024)} KB`);
  }

  const json = new TextEncoder().encode(JSON.stringify(header));
  const head = new Uint8Array(8 + json.length + ((4 - (json.length % 4)) % 4));
  head.set(new TextEncoder().encode("MHC2"), 0);
  new DataView(head.buffer).setUint32(4, head.length, true);
  head.set(json, 8);
  mkdirSync(OUT, { recursive: true });
  const file = Buffer.concat([head, ...chunks]);
  writeFileSync(join(OUT, "corpo.bin"), file);
  // endereços com a versão (hash do conteúdo): o navegador e a CDN nunca ficam com um arquivo antigo em cache
  const ver = (f: string) => createHash("sha1").update(readFileSync(join(OUT, f))).digest("hex").slice(0, 10);
  writeFileSync(
    join(ROOT, "src/components/avatar/arquivos.ts"),
    `// gerado por \`npm run personagem\` (não editar): endereços dos binários com a versão do conteúdo\n` +
      `export const CORPO_URL = "/personagem/corpo.bin?v=${ver("corpo.bin")}";\n` +
      `export const CABELO_URL = "/personagem/cabelo.bin?v=${ver("cabelo.bin")}";\n`,
  );
  console.log(`corpo.bin: ${n} vértices, ${Object.keys(tg).length} targets, ${Math.round(file.length / 1024)} KB, ~${tris} triângulos (sem olhos/cabelo)`);
  for (const [g, v] of Object.entries(header.groups)) if (!g.startsWith("joint")) console.log(" ", g, v.faces, "faces");
}

await main();
