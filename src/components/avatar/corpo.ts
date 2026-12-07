/**
 * Corpo do personagem: lê public/personagem/corpo.bin (gerado por `npm run personagem`) e aplica os targets.
 * Tudo em metros, com y para cima e o rosto olhando para +z.
 */
import { CORPO_URL } from "./arquivos";

export interface Corpo {
  verts: number;
  pos: Float32Array;
  groups: Record<string, Uint16Array>;
  targets: Record<string, { idx: Uint16Array; d: Int16Array }>;
  unit: number;
  /** região da roupa de cada face de "tights" (veja REGION) */
  regions: Uint8Array;
  /** pestanas: vértices e (u, v) de cada um (v = 0 na raiz, 1 na ponta) */
  lash: { idx: Uint16Array; uv: Float32Array };
  /** sobrancelhas: 2 x BROW_POINTS pontos (esquerda, direita), de dentro para fora; 3 vértices e pesos cada */
  brows: { idx: Uint16Array; w: Float32Array };
  /** lábios: vértices e peso da cor */
  lips: { idx: Uint16Array; w: Float32Array };
}

export const BROW_POINTS = 12;

/** Regiões da roupa (iguais às de scripts/personagem.mts). */
export const REGION = { none: 0, top: 1, pants: 2, boots: 3, belt: 4, sleeve: 5 } as const;

let loading: Promise<Corpo> | null = null;

export function loadCorpo(url = CORPO_URL): Promise<Corpo> {
  loading ??= fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error("corpo.bin não encontrado");
      return r.arrayBuffer();
    })
    .then(parseCorpo);
  loading.catch(() => (loading = null));
  return loading;
}

export function parseCorpo(buf: ArrayBuffer): Corpo {
  const dv = new DataView(buf);
  if (magic(buf) !== "MHC2") throw new Error(`corpo.bin em formato desconhecido (${magic(buf)})`);
  const headLen = dv.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, headLen - 8)).replace(/\0+$/, "")) as {
    verts: number;
    unit: number;
    pos: number;
    groups: Record<string, { off: number; faces: number }>;
    targets: Record<string, { off: number; n: number }>;
    regions: number;
    lash: { off: number; n: number };
    brows: number;
    lips: { off: number; n: number };
  };
  const at = (o: number) => headLen + o;
  const groups: Corpo["groups"] = {};
  for (const [g, v] of Object.entries(header.groups)) groups[g] = new Uint16Array(buf, at(v.off), v.faces * 4);
  const targets: Corpo["targets"] = {};
  for (const [t, v] of Object.entries(header.targets)) {
    const idx = new Uint16Array(buf, at(v.off), v.n);
    const dOff = at(v.off) + v.n * 2 + ((4 - ((v.n * 2) % 4)) % 4);
    targets[t] = { idx, d: new Int16Array(buf, dOff, v.n * 3) };
  }
  return {
    verts: header.verts,
    pos: new Float32Array(buf, at(header.pos), header.verts * 3),
    groups,
    targets,
    unit: header.unit,
    regions: new Uint8Array(buf, at(header.regions), header.groups.tights.faces),
    lash: {
      idx: new Uint16Array(buf, at(header.lash.off), header.lash.n),
      uv: new Float32Array(buf, at(header.lash.off) + pad2(header.lash.n), header.lash.n * 2),
    },
    brows: { idx: new Uint16Array(buf, at(header.brows), BROW_POINTS * 6), w: new Float32Array(buf, at(header.brows) + pad2(BROW_POINTS * 6), BROW_POINTS * 6) },
    lips: { idx: new Uint16Array(buf, at(header.lips.off), header.lips.n), w: new Float32Array(buf, at(header.lips.off) + pad2(header.lips.n), header.lips.n) },
  };
}

/** as 4 letras do começo do arquivo (formato) */
export const magic = (buf: ArrayBuffer) => String.fromCharCode(...new Uint8Array(buf, 0, Math.min(4, buf.byteLength)));

/** bytes de n índices Uint16, alinhados em 4 */
const pad2 = (n: number) => n * 2 + ((4 - ((n * 2) % 4)) % 4);

/** Posições com os targets aplicados (peso de cada um). */
export function morph(c: Corpo, weights: Record<string, number>, out: Float32Array<ArrayBuffer> = new Float32Array(c.pos.length)): Float32Array<ArrayBuffer> {
  out.set(c.pos);
  for (const [name, w] of Object.entries(weights)) {
    const t = c.targets[name];
    if (!t || !w) continue;
    const s = w * c.unit;
    const { idx, d } = t;
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k] * 3;
      out[i] += d[k * 3] * s;
      out[i + 1] += d[k * 3 + 1] * s;
      out[i + 2] += d[k * 3 + 2] * s;
    }
  }
  return out;
}

/** Centro de uma junta (média dos seus 8 vértices). */
export function jointIndices(c: Corpo, name: string): number[] {
  return [...new Set(c.groups[`joint-${name}`])];
}

/** Quadriláteros -> triângulos (índices). Faces com o 4º índice repetido viram um triângulo só. */
export function quadsToTris(q: Uint16Array | number[], keep?: (f: number) => boolean): Uint32Array {
  const out: number[] = [];
  for (let f = 0; f < q.length / 4; f++) {
    if (keep && !keep(f)) continue;
    const a = q[f * 4], b = q[f * 4 + 1], c = q[f * 4 + 2], d = q[f * 4 + 3];
    out.push(a, b, c);
    if (d !== c) out.push(a, c, d);
  }
  return Uint32Array.from(out);
}
