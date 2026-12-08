/**
 * Prepara os modelos do Meshy (scripts/meshy.mts) para o lobby: reduz as texturas (2048 → 512, JPEG), põe cada
 * modelo em pé do jeito que a cena usa e grava em public/tavern/3d/.
 *
 *   npx tsx scripts/lobby3d.mts [pasta dos .glb do Meshy (padrão: .meshy)]
 *
 * Eixos na saída (os mesmos do tampo da mesa em src/components/tavern/mesa3d.ts): x para a direita, y para o fundo
 * da mesa, z para cima, em "px" da cena. O selo fica deitado com o lado de baixo em z = 0, o sinete em pé com a
 * face de carimbar em z = 0 e o rolo deitado ao longo de x, com o eixo na origem.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Prep {
  /** tamanho do maior lado na cena (px) */
  size: number;
  /** rotação aplicada antes (matriz 3x3 por linhas) */
  rot: number[];
  /** onde fica a origem: "base" = centro embaixo (z mínimo), "centro" = centro da caixa */
  anchor: "base" | "centro";
  /** maior lado das texturas */
  tex: number;
  /** ajuste da cor base (pixel a pixel) */
  tint?: (r: number, g: number, b: number) => [number, number, number];
}

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
// Meshy: y para cima, rosto para +z
const UPRIGHT = [1, 0, 0, 0, 0, -1, 0, 1, 0]; // y → z (o que estava em pé continua em pé com z para cima)

export const PREP: Record<string, Prep> = {
  // o selo veio de frente (deitado em xy, com a face para +z): já está como a mesa quer
  selo: {
    size: 150,
    rot: I,
    anchor: "base",
    tex: 512,
    // fitas vermelho-vivo → cetim vinho escuro como a cera
    tint: (r, g, b) => {
      const sat = r - Math.max(g, b);
      if (sat < 60 || r < 150) return [r, g, b];
      const k = Math.min(1, (sat - 60) / 80);
      return [r * (1 - 0.62 * k), g * (1 - 0.5 * k), b * (1 - 0.45 * k)];
    },
  },
  sinete: { size: 190, rot: UPRIGHT, anchor: "base", tex: 512 },
  rolo: { size: 520, rot: I, anchor: "centro", tex: 512 },
};

function readGlb(buf: Buffer): { json: Json; bin: Buffer } {
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error("não é GLB");
  let off = 12;
  let json: Json | null = null;
  let bin = Buffer.alloc(0);
  while (off < buf.length) {
    const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString("utf8"));
    else if (type === 0x004e4942) bin = Buffer.from(data);
    off += 8 + len;
  }
  if (!json) throw new Error("GLB sem JSON");
  return { json, bin };
}

function writeGlb(json: Json, bin: Buffer): Buffer {
  const pad = (b: Buffer, c: number) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), c)]) : b);
  const j = pad(Buffer.from(JSON.stringify(json), "utf8"), 0x20);
  const b = pad(bin, 0);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + j.length + 8 + b.length, 8);
  const ch = (len: number, type: number) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(len, 0);
    h.writeUInt32LE(type, 4);
    return h;
  };
  return Buffer.concat([head, ch(j.length, 0x4e4f534a), j, ch(b.length, 0x004e4942), b]);
}

async function prep(name: string, src: string, out: string) {
  const p = PREP[name];
  const { json, bin } = readGlb(readFileSync(src));
  const views: Buffer[] = json.bufferViews.map((v: Json) => bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));

  // texturas: menores e em JPEG (a cor base com o ajuste de tom; normal e metal/aspereza só reduzidas)
  const baseImgs = new Set<number>();
  for (const m of json.materials ?? []) {
    const t = m.pbrMetallicRoughness?.baseColorTexture?.index;
    if (t !== undefined) baseImgs.add(json.textures[t].source);
  }
  for (const [i, img] of (json.images as Json[]).entries()) {
    let s = sharp(views[img.bufferView]).resize(p.tex, p.tex, { fit: "inside" });
    if (p.tint && baseImgs.has(i)) {
      const { data, info } = await s.removeAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let k = 0; k < data.length; k += 3) {
        const [r, g, b] = p.tint(data[k], data[k + 1], data[k + 2]);
        data[k] = r;
        data[k + 1] = g;
        data[k + 2] = b;
      }
      s = sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
    }
    views[img.bufferView] = await s.jpeg({ quality: 84, mozjpeg: true }).toBuffer();
    img.mimeType = "image/jpeg";
  }

  // caixa (depois da rotação) a partir do min/max das posições
  const R = p.rot;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const mesh of json.meshes)
    for (const prim of mesh.primitives) {
      const a = json.accessors[prim.attributes.POSITION];
      for (let c = 0; c < 8; c++) {
        const v = [0, 1, 2].map((k) => ((c >> k) & 1 ? a.max[k] : a.min[k]));
        const w = [0, 1, 2].map((r) => R[r * 3] * v[0] + R[r * 3 + 1] * v[1] + R[r * 3 + 2] * v[2]);
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], w[k]);
          hi[k] = Math.max(hi[k], w[k]);
        }
      }
    }
  const k = p.size / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const t = [-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, p.anchor === "base" ? -lo[2] : -(lo[2] + hi[2]) / 2].map((v) => v * k);
  // matriz (por colunas) = translação · escala · rotação, num nó acima da raiz
  const matrix = [R[0] * k, R[3] * k, R[6] * k, 0, R[1] * k, R[4] * k, R[7] * k, 0, R[2] * k, R[5] * k, R[8] * k, 0, t[0], t[1], t[2], 1];
  const scene = json.scenes[json.scene ?? 0];
  json.nodes.push({ name: `${name}-mesa`, matrix, children: scene.nodes });
  scene.nodes = [json.nodes.length - 1];

  // remonta o BIN com as vistas novas
  const parts: Buffer[] = [];
  let off = 0;
  json.bufferViews.forEach((v: Json, i: number) => {
    const b = views[i];
    v.byteOffset = off;
    v.byteLength = b.length;
    parts.push(b);
    off += b.length;
    const padLen = (4 - (off % 4)) % 4;
    if (padLen) {
      parts.push(Buffer.alloc(padLen));
      off += padLen;
    }
  });
  json.buffers = [{ byteLength: off }];
  const glb = writeGlb(json, Buffer.concat(parts));
  writeFileSync(path.join(out, `${name}.glb`), glb);
  console.log(`${name}.glb: ${(glb.length / 1024).toFixed(0)} KB (escala ${k.toFixed(1)})`);
}

const src = process.argv[2] ?? ".meshy";
const out = "public/tavern/3d";
mkdirSync(out, { recursive: true });
for (const name of Object.keys(PREP)) await prep(name, path.join(src, `${name}.glb`), out);
