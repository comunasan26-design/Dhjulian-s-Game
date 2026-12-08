/**
 * Leitura e escrita de arquivos GLB (glTF binário) sem dependências, para os scripts que preparam modelos 3D.
 */
export type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function readGlb(buf: Buffer): { json: Json; bin: Buffer } {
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

export function writeGlb(json: Json, bin: Buffer): Buffer {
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

/** o conteúdo de cada bufferView, para trocar alguns e remontar com `pack` */
export function views(json: Json, bin: Buffer): Buffer[] {
  return json.bufferViews.map((v: Json) => bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
}

/**
 * Remonta o BIN com as vistas (as que forem `null` somem, e as referências a elas nos acessores e imagens são
 * renumeradas) e devolve o arquivo GLB.
 */
export function pack(json: Json, vs: (Buffer | null)[]): Buffer {
  const remap = new Map<number, number>();
  const kept: Json[] = [];
  const parts: Buffer[] = [];
  let off = 0;
  vs.forEach((b, i) => {
    if (!b) return;
    const v = { ...json.bufferViews[i], byteOffset: off, byteLength: b.length };
    remap.set(i, kept.length);
    kept.push(v);
    parts.push(b);
    off += b.length;
    const padLen = (4 - (off % 4)) % 4;
    if (padLen) {
      parts.push(Buffer.alloc(padLen));
      off += padLen;
    }
  });
  json.bufferViews = kept;
  for (const a of json.accessors ?? []) {
    if (a.bufferView !== undefined) a.bufferView = remap.get(a.bufferView);
    if (a.sparse) {
      a.sparse.indices.bufferView = remap.get(a.sparse.indices.bufferView);
      a.sparse.values.bufferView = remap.get(a.sparse.values.bufferView);
    }
  }
  for (const im of json.images ?? []) if (im.bufferView !== undefined) im.bufferView = remap.get(im.bufferView);
  json.buffers = [{ byteLength: off }];
  return writeGlb(json, Buffer.concat(parts));
}

/**
 * Tira do arquivo o que nada mais usa: acessores, vistas, imagens, texturas e materiais sem referência. Devolve as
 * vistas que sobraram (as outras viram `null`) para `pack`.
 */
export function prune(json: Json, vs: (Buffer | null)[]): (Buffer | null)[] {
  // materiais e texturas usados pelas malhas
  const usedMat = new Set<number>();
  const usedAcc = new Set<number>();
  for (const m of json.meshes ?? [])
    for (const p of m.primitives) {
      if (p.material !== undefined) usedMat.add(p.material);
      if (p.indices !== undefined) usedAcc.add(p.indices);
      for (const a of Object.values(p.attributes)) usedAcc.add(a as number);
      for (const t of p.targets ?? []) for (const a of Object.values(t)) usedAcc.add(a as number);
    }
  for (const s of json.skins ?? []) if (s.inverseBindMatrices !== undefined) usedAcc.add(s.inverseBindMatrices);
  for (const an of json.animations ?? [])
    for (const s of an.samplers) {
      usedAcc.add(s.input);
      usedAcc.add(s.output);
    }
  const usedTex = new Set<number>();
  const texRefs = (o: unknown): void => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if (k.endsWith("Texture") && v && typeof v === "object" && "index" in v) usedTex.add((v as { index: number }).index);
      else texRefs(v);
    }
  };
  for (const i of usedMat) texRefs(json.materials[i]);

  // renumera
  const keep = (arr: Json[] | undefined, used: Set<number>) => {
    const map = new Map<number, number>();
    const out: Json[] = [];
    (arr ?? []).forEach((x, i) => {
      if (used.has(i)) {
        map.set(i, out.length);
        out.push(x);
      }
    });
    return { map, out };
  };
  const acc = keep(json.accessors, usedAcc);
  const mat = keep(json.materials, usedMat);
  const tex = keep(json.textures, usedTex);
  const usedImg = new Set<number>(tex.out.map((t: Json) => t.source ?? t.extensions?.EXT_texture_webp?.source));
  const img = keep(json.images, usedImg);
  json.accessors = acc.out;
  json.materials = mat.out;
  json.textures = tex.out;
  json.images = img.out;
  for (const t of json.textures) {
    if (t.source !== undefined) t.source = img.map.get(t.source);
    if (t.extensions?.EXT_texture_webp) t.extensions.EXT_texture_webp.source = img.map.get(t.extensions.EXT_texture_webp.source);
  }
  const fixTex = (o: unknown): void => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if (k.endsWith("Texture") && v && typeof v === "object" && "index" in v) (v as { index: number }).index = tex.map.get((v as { index: number }).index)!;
      else fixTex(v);
    }
  };
  for (const m of json.materials) fixTex(m);
  for (const m of json.meshes ?? [])
    for (const p of m.primitives) {
      if (p.material !== undefined) p.material = mat.map.get(p.material);
      if (p.indices !== undefined) p.indices = acc.map.get(p.indices);
      for (const k of Object.keys(p.attributes)) p.attributes[k] = acc.map.get(p.attributes[k]);
      for (const t of p.targets ?? []) for (const k of Object.keys(t)) t[k] = acc.map.get(t[k]);
    }
  for (const s of json.skins ?? []) if (s.inverseBindMatrices !== undefined) s.inverseBindMatrices = acc.map.get(s.inverseBindMatrices);
  for (const an of json.animations ?? [])
    for (const s of an.samplers) {
      s.input = acc.map.get(s.input);
      s.output = acc.map.get(s.output);
    }
  for (const k of ["textures", "images", "materials", "samplers"]) if (json[k]?.length === 0) delete json[k];

  // vistas usadas
  const usedView = new Set<number>();
  for (const a of json.accessors) if (a.bufferView !== undefined) usedView.add(a.bufferView);
  for (const im of json.images ?? []) if (im.bufferView !== undefined) usedView.add(im.bufferView);
  return vs.map((b, i) => (usedView.has(i) ? b : null));
}

/** lê um acessor (sem sparse) como Float32Array / Uint*Array, já desentrelaçado */
export function readAccessor(json: Json, vs: (Buffer | null)[], index: number): Float32Array | Uint16Array | Uint32Array | Uint8Array {
  const a = json.accessors[index];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type as string]!;
  const C = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType as number]!;
  const bv = json.bufferViews[a.bufferView];
  const src = vs[a.bufferView]!;
  const out = new C(a.count * n);
  const size = C.BYTES_PER_ELEMENT;
  const stride = bv.byteStride ?? n * size;
  for (let i = 0; i < a.count; i++)
    for (let k = 0; k < n; k++) {
      const o = (a.byteOffset ?? 0) + i * stride + k * size;
      out[i * n + k] = size === 4 ? (C === Float32Array ? src.readFloatLE(o) : src.readUInt32LE(o)) : size === 2 ? src.readUInt16LE(o) : src.readUInt8(o);
    }
  return out;
}
