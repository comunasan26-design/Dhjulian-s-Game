/**
 * Modelos da sala 3D de testes (código 00000), feitos no Meshy:
 *   - mesa, cadeira e livro (os que deixam os mais baixos na altura da mesa): multi-imagem → 3D, a partir das
 *     vistas recortadas das folhas de referência em scripts/sala3d/;
 *   - personagens: o rigging (esqueleto) dos modelos do editor (boneca, boneco e Noite de gala, na qualidade baixa)
 *     e as animações da biblioteca do Meshy (andar sem sair do lugar, em pé parado, sentar, sentado parado).
 *
 *   MESHY_API_KEY=... npx tsx scripts/sala3d.mts gerar [mesa] [cadeira] [livro]   (≈ 30 créditos cada)
 *   MESHY_API_KEY=... npx tsx scripts/sala3d.mts rig [f] [m] [n]           (5 do rigging + 3 por animação, cada)
 *   npx tsx scripts/sala3d.mts preparar                                     (sem créditos: grava public/sala3d/)
 *   MESHY_API_KEY=... npx tsx scripts/sala3d.mts maos [f-joinha] [m-dedo] [n-cartas]...  (≈ 42 créditos cada;
 *                                       antes e depois: scripts/maos.py ref e preparar). Com --imagem, só a imagem
 *                                       (para conferir); com --3d, o 3D da imagem que já está lá.
 *
 * Os arquivos brutos (e os ids das tarefas) ficam em .meshy/sala3d/ (fora do git); `preparar` reduz as texturas da
 * mesa e da cadeira, põe as duas em metros com os pés em y = 0, e dos personagens guarda só a malha com o
 * esqueleto e as animações (sem texturas): no jogo o esqueleto é passado para o modelo do editor, que continua com
 * as escolhas do jogador (altura, cabelo, olhos...).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { pack, prune, readAccessor, readGlb, views, type Json } from "./glb.mts";

const RAW = ".meshy/sala3d";
const OUT = "public/sala3d";
const BASE = "https://api.meshy.ai/openapi/v1";

/** recortes [x0, y0, x1, y1] das folhas de referência; a primeira vista é a de frente */
const REF: Record<string, { sheet: string; crops: [number, number, number, number][]; polys: number }> = {
  mesa: {
    sheet: "scripts/sala3d/mesa.webp",
    // lado comprido, ponta, de cima, três quartos
    crops: [
      [30, 360, 770, 620],
      [950, 360, 1400, 620],
      [800, 20, 1520, 330],
      [40, 20, 760, 340],
    ],
    polys: 16000,
  },
  cadeira: {
    sheet: "scripts/sala3d/cadeira.webp",
    // frente, lado, costas, três quartos
    crops: [
      [560, 0, 1000, 500],
      [1080, 0, 1440, 500],
      [100, 510, 460, 1024],
      [100, 0, 500, 500],
    ],
    polys: 8000,
  },
  livro: {
    sheet: "scripts/sala3d/livro.webp",
    // capa (de pé), três quartos, lombada, corte das folhas
    crops: [
      [480, 28, 770, 392],
      [20, 40, 400, 380],
      [980, 28, 1105, 392],
      [140, 440, 270, 810],
    ],
    polys: 6000,
  },
};

/**
 * Animações da biblioteca do Meshy (ids de https://docs.meshy.ai/en/api/animation-library), na ordem dos clipes no
 * arquivo: andar sem sair do lugar (o caminho é feito no jogo, em volta das cadeiras), em pé parado, sentar a partir de
 * em pé (de costas para a cadeira), sentado parado e os gestos sentado: palmas e joinha (a lista inteira também está
 * em GET /openapi/v1/animations/library).
 */
const ACTIONS = { f: [613, 0, 57, 32, 354, 357], m: [613, 0, 57, 33, 354, 357], n: [613, 0, 57, 32, 354, 357] } as const;
export const CLIPS = ["andar", "parado", "sentar", "sentado", "palmas", "joinha"] as const;
/** os clipes que vão para o jogo */
const USADOS: readonly string[] = CLIPS;
type Kind = keyof typeof ACTIONS;
const SRC: Record<Kind, string> = { f: "public/personagem/boneca-baixa.glb", m: "public/personagem/boneco-baixa.glb", n: "public/personagem/noite-baixa.glb" };

const key = process.env.MESHY_API_KEY;
const headers = () => {
  if (!key) throw new Error("defina MESHY_API_KEY");
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
};

async function post(route: string, body: object): Promise<string> {
  const r = await fetch(`${BASE}/${route}`, { method: "POST", headers: headers(), body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`Meshy ${route} ${r.status}: ${JSON.stringify(j)}`);
  return j.result as string;
}

async function wait(route: string, id: string, label: string): Promise<Json> {
  for (;;) {
    const r = await fetch(`${BASE}/${route}/${id}`, { headers: headers() });
    const j = await r.json();
    if (j.status === "SUCCEEDED") return j;
    if (j.status === "FAILED" || j.status === "CANCELED") throw new Error(`${label}: ${j.status} ${JSON.stringify(j.task_error)}`);
    console.log(`${label}: ${j.status} ${j.progress ?? 0}%`);
    await new Promise((res) => setTimeout(res, 10000));
  }
}

async function save(url: string, file: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`download ${r.status}: ${file}`);
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  console.log(`baixado: ${file}`);
}

const ids = (name: string): Json => {
  const f = path.join(RAW, `${name}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
};
const keepIds = (name: string, j: Json) => writeFileSync(path.join(RAW, `${name}.json`), JSON.stringify({ ...ids(name), ...j }, null, 2));

// ------------------------------------------------------------------ mesa e cadeira

async function gerar(name: string) {
  const ref = REF[name];
  if (!ref) throw new Error(`modelo desconhecido: ${name}`);
  const image_urls = await Promise.all(
    ref.crops.map(async ([x0, y0, x1, y1]) => {
      const png = await sharp(ref.sheet).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }).png().toBuffer();
      return `data:image/png;base64,${png.toString("base64")}`;
    }),
  );
  const id = await post("multi-image-to-3d", {
    image_urls,
    ai_model: "latest",
    should_texture: true,
    enable_pbr: true,
    should_remesh: true,
    topology: "triangle",
    target_polycount: ref.polys,
    target_formats: ["glb"],
  });
  keepIds(name, { task: id });
  const done = await wait("multi-image-to-3d", id, name);
  await save(done.model_urls.glb, path.join(RAW, `${name}.glb`));
}

// ------------------------------------------------------------------ personagens

/** o modelo do editor como o rigging quer: corpo e cabelo, sem deformações, com a cor base em JPEG */
async function rigInput(kind: Kind): Promise<Buffer> {
  const { json, bin } = readGlb(readFileSync(SRC[kind]));
  const vs: (Buffer | null)[] = views(json, bin);
  const keepNodes = json.nodes.map((n: Json, i: number) => (["corpo", "cabelo"].includes(n.name) ? i : -1)).filter((i: number) => i >= 0);
  json.scenes = [{ nodes: keepNodes }];
  json.scene = 0;
  for (const n of json.nodes) delete n.extras;
  for (const m of json.meshes)
    for (const p of m.primitives) {
      delete p.targets;
      for (const k of Object.keys(p.attributes)) if (k !== "POSITION" && k !== "TEXCOORD_0") delete p.attributes[k];
    }
  for (const m of json.meshes) delete m.extras;
  // só a cor base, em JPEG (o EXT_texture_webp pode não ser lido)
  for (const m of json.materials) {
    delete m.normalTexture;
    delete m.pbrMetallicRoughness.metallicRoughnessTexture;
    m.pbrMetallicRoughness.metallicFactor = 0;
    m.pbrMetallicRoughness.roughnessFactor = 0.9;
  }
  for (const t of json.textures) {
    t.source = t.extensions?.EXT_texture_webp?.source ?? t.source;
    delete t.extensions;
  }
  delete json.extensionsUsed;
  delete json.extensionsRequired;
  // nós fora da cena não importam, mas as malhas deles ainda contam: tira
  const used = new Set(keepNodes.map((i: number) => json.nodes[i].mesh));
  json.meshes = json.meshes.map((m: Json, i: number) => (used.has(i) ? m : { name: m.name, primitives: [] }));
  const live = prune(json, vs);
  for (const im of json.images) {
    live[im.bufferView] = await sharp(live[im.bufferView]!).resize(1024, 1024, { fit: "inside" }).jpeg({ quality: 88 }).toBuffer();
    im.mimeType = "image/jpeg";
  }
  // malhas vazias saem (e os nós passam a apontar para as que ficaram)
  const map = new Map<number, number>();
  json.meshes = json.meshes.filter((m: Json, i: number) => {
    if (!m.primitives.length) return false;
    map.set(i, map.size);
    return true;
  });
  json.nodes = keepNodes.map((i: number) => ({ name: json.nodes[i].name, mesh: map.get(json.nodes[i].mesh) }));
  json.scenes = [{ nodes: json.nodes.map((_: Json, i: number) => i) }];
  return pack(json, live);
}

async function rig(kind: Kind) {
  const glb = await rigInput(kind);
  writeFileSync(path.join(RAW, `rig-entrada-${kind}.glb`), glb);
  let rigId = ids(`rig-${kind}`).rig as string | undefined;
  if (!rigId) {
    rigId = await post("rigging", { model_url: `data:application/octet-stream;base64,${glb.toString("base64")}`, height_meters: 1.7 });
    keepIds(`rig-${kind}`, { rig: rigId });
  }
  const rigged = await wait("rigging", rigId, `rig ${kind}`);
  await save(rigged.result.rigged_character_glb_url, path.join(RAW, `rig-${kind}-personagem.glb`));
  // (uma tarefa por conjunto de animações: mudar a lista pede outra)
  const animKey = `anim-${ACTIONS[kind].join("-")}`;
  let animId = ids(`rig-${kind}`)[animKey] as string | undefined;
  if (!animId) {
    animId = await post("animations", { rig_task_id: rigId, action_ids: ACTIONS[kind] });
    keepIds(`rig-${kind}`, { [animKey]: animId });
  }
  const anim = await wait("animations", animId, `animações ${kind}`);
  await save(anim.result.animation_glb_url, path.join(RAW, `rig-${kind}.glb`));
}

// ------------------------------------------------------------------ mãos dos gestos

/**
 * Joinha e dedo do meio para a mão direita de cada personagem, e a mão esquerda segurando o leque de cartas: a mão
 * de hoje (as fotos de scripts/maos.py ref, de fora, de dentro e de frente; espelhadas para a esquerda) é o exemplo
 * para o Meshy desenhar o gesto (imagem → imagem), e a imagem vira 3D. O resultado
 * (.meshy/sala3d/maos/<tipo>-<gesto>.glb) é preparado para o jogo por scripts/maos.py preparar. Com o joinha do mesmo
 * tipo já feito, o dedo usa a imagem dele como segundo exemplo (o dedo do boneco, que tinha vindo com o fundo cinza,
 * foi refeito assim). A mão das cartas vem vazia: as cartas são as do jogo, presas entre o polegar e os dedos.
 */
const PELE: Record<Kind, string> = {
  f: "the same very pale, slightly pink porcelain skin with soft pink shading in the creases",
  m: "the same pale skin with light grey grime shading in the creases",
  n: "the same glossy black satin glove covering the whole hand, with the same faceted low-poly look and soft highlights",
};
const PULSO: Record<Kind, string> = {
  f: "bare wrist (skin) cut cleanly just above the wrist as a short round stump; no cuff, no fur, no bracelet, no sleeve",
  m: "bare wrist (skin) cut cleanly just above the wrist as a short round stump; no leather cuff, no buckle, no sleeve",
  n: "the black glove continues over the wrist, cut cleanly just above the wrist as a short round stump; no gold bracelet, no chain",
};
const GESTO = {
  joinha:
    "making a thumbs-up: the four fingers curled tightly into a fist, the thumb extended pointing straight up. Three-quarter view from the back of the hand and the thumb side, so the curled fingers and the raised thumb are clearly visible",
  dedo: "making the middle finger gesture: the middle finger extended pointing straight up, the index, ring and little fingers folded down into the palm, the thumb folded over them. The back of the hand faces the camera at a slight three-quarter angle, so the raised middle finger and the folded fingers are clearly visible",
  cartas:
    "in the exact grip used to hold a fan of playing cards, but EMPTY (no cards, no object in the hand): the wrist at the bottom, the palm facing the camera, the index, middle, ring and little fingers bent at the knuckles and middle joints so that they form a curved hook pointing toward the camera (as if wrapped around the back edge of the cards), and the thumb held straight up and slightly outward, flat and parallel to the palm, about one centimeter in front of the bent index finger: the thumb does NOT touch any finger, a thin straight empty gap separates the thumb pad from the bent fingers (where the cards would be pinched). Slight three-quarter view from the thumb side, so the straight thumb, the empty gap and the curled fingers are all clearly visible",
} as const;
/** os gestos da mão esquerda (as fotos da mão direita vão espelhadas) */
const ESQUERDA: Partial<Record<keyof typeof GESTO, boolean>> = { cartas: true };
type Gesto = keyof typeof GESTO;
const MAOS = path.join(RAW, "maos");

async function mao(kind: Kind, g: Gesto, etapa: "tudo" | "imagem" | "3d" = "tudo") {
  const esq = !!ESQUERDA[g];
  // (a mão esquerda: as fotos da direita espelhadas)
  const png = async (f: string) => {
    const b = readFileSync(path.join(MAOS, f));
    return `data:image/png;base64,${(esq && f.startsWith("ref-") ? await sharp(b).flop().png().toBuffer() : b).toString("base64")}`;
  };
  const nome = `${kind}-${g}`;
  const lado = esq ? "left" : "right";
  if (etapa !== "3d") {
    const feito = existsSync(path.join(MAOS, `${kind}-joinha.png`)) && g === "dedo";
    const refs = feito ? [`ref-${kind}-fora.png`, `${kind}-joinha.png`] : [`ref-${kind}-fora.png`, `ref-${kind}-dentro.png`, `ref-${kind}-frente.png`];
    const exemplo = feito
      ? "Use the hands in the reference images as the exact example: the first is the right hand of a 3D game character, the second is the same hand making a thumbs-up. Keep exactly the same hand: "
      : `Use the hand in the reference images as the exact example: it is the ${lado} hand of a 3D game character. Keep the same character hand: `;
    const prompt =
      `${exemplo}${PELE[kind]}, the same smooth stylized-realistic 3D render look, the same slender proportions, finger shapes and nails. ` +
      `Create a 3D render of this same ${lado.toUpperCase()} hand alone, ${GESTO[g]}. The hand ends at the ${PULSO[kind]}. ` +
      "Centered, entire hand in frame, on a plain PURE WHITE background (#FFFFFF, not grey), soft even studio light, no shadow, no text.";
    const img = await post("image-to-image", { ai_model: "gpt-image-2-5-sunburst", prompt, reference_image_urls: await Promise.all(refs.map(png)) });
    keepIds("maos", { [`${nome}-imagem`]: img });
    const pronta = await wait("image-to-image", img, `${nome} (imagem)`);
    await save(pronta.image_urls[0], path.join(MAOS, `${nome}.png`));
    if (etapa === "imagem") return;
  }
  const id = await post("image-to-3d", {
    image_url: await png(`${nome}.png`),
    ai_model: "latest",
    should_texture: true,
    enable_pbr: false,
    should_remesh: true,
    topology: "triangle",
    target_polycount: 12000,
    symmetry_mode: "off",
  });
  keepIds("maos", { [`${nome}-3d`]: id });
  const done = await wait("image-to-3d", id, nome);
  await save(done.model_urls.glb, path.join(MAOS, `${nome}.glb`));
}

// ------------------------------------------------------------------ preparo para o jogo

/** mesa/cadeira/livro: texturas menores, em metros, com o centro embaixo na origem e a altura dada (o livro já vem deitado) */
async function prepMovel(name: string, height: number, tex: number) {
  const { json, bin } = readGlb(readFileSync(path.join(RAW, `${name}.glb`)));
  const vs = views(json, bin);
  for (const im of json.images ?? []) {
    vs[im.bufferView] = await sharp(vs[im.bufferView]).resize(tex, tex, { fit: "inside" }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
    im.mimeType = "image/jpeg";
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of json.meshes)
    for (const p of m.primitives) {
      const a = json.accessors[p.attributes.POSITION];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], a.min[k]);
        hi[k] = Math.max(hi[k], a.max[k]);
      }
    }
  const s = height / (hi[1] - lo[1]);
  const scene = json.scenes[json.scene ?? 0];
  const t = [-(lo[0] + hi[0]) / 2, -lo[1], -(lo[2] + hi[2]) / 2].map((v) => v * s);
  json.nodes.push({ name, matrix: [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, t[0], t[1], t[2], 1], children: scene.nodes });
  scene.nodes = [json.nodes.length - 1];
  const glb = pack(json, vs);
  writeFileSync(path.join(OUT, `${name}.glb`), glb);
  console.log(`${name}.glb: ${(glb.length / 1024).toFixed(0)} KB, ${((hi[0] - lo[0]) * s).toFixed(2)} x ${height} x ${((hi[2] - lo[2]) * s).toFixed(2)} m`);
}

/** personagem: só a malha (posições e pesos), o esqueleto e as animações, com os clipes renomeados */
function prepRig(kind: Kind) {
  const { json, bin } = readGlb(readFileSync(path.join(RAW, `rig-${kind}.glb`)));
  const vs: (Buffer | null)[] = views(json, bin);
  for (const m of json.meshes)
    for (const p of m.primitives) {
      delete p.material;
      delete p.targets;
      for (const k of Object.keys(p.attributes)) if (!["POSITION", "JOINTS_0", "WEIGHTS_0"].includes(k)) delete p.attributes[k];
    }
  json.animations?.forEach((a: Json, i: number) => (a.name = CLIPS[i] ?? a.name));
  json.animations = json.animations?.filter((a: Json) => USADOS.includes(a.name));
  // o Meshy devolve a malha desindexada (3 vértices por triângulo): junta os repetidos
  for (const m of json.meshes)
    for (const p of m.primitives) {
      const P = readAccessor(json, vs, p.attributes.POSITION) as Float32Array;
      const J = readAccessor(json, vs, p.attributes.JOINTS_0);
      const W = readAccessor(json, vs, p.attributes.WEIGHTS_0) as Float32Array;
      const n = P.length / 3;
      const order = p.indices !== undefined ? readAccessor(json, vs, p.indices) : Uint32Array.from({ length: n }, (_, i) => i);
      const seen = new Map<string, number>();
      const remap = new Uint32Array(n);
      const keep: number[] = [];
      for (let i = 0; i < n; i++) {
        const k = `${P[i * 3]},${P[i * 3 + 1]},${P[i * 3 + 2]}|${J.subarray(i * 4, i * 4 + 4).join(",")}|${W.subarray(i * 4, i * 4 + 4).join(",")}`;
        let id = seen.get(k);
        if (id === undefined) {
          seen.set(k, (id = keep.length));
          keep.push(i);
        }
        remap[i] = id;
      }
      const pos = new Float32Array(keep.length * 3), jn = new Uint16Array(keep.length * 4), wt = new Float32Array(keep.length * 4);
      keep.forEach((src, i) => {
        pos.set(P.subarray(src * 3, src * 3 + 3), i * 3);
        jn.set(J.subarray(src * 4, src * 4 + 4), i * 4);
        wt.set(W.subarray(src * 4, src * 4 + 4), i * 4);
      });
      const idx = Uint16Array.from(order, (i) => remap[i]);
      const lo = [0, 1, 2].map((k) => Math.min(...pos.filter((_, i) => i % 3 === k)));
      const hi = [0, 1, 2].map((k) => Math.max(...pos.filter((_, i) => i % 3 === k)));
      const view = (b: Buffer, target: number) => {
        vs.push(b);
        json.bufferViews.push({ buffer: 0, byteLength: b.length, target });
        return json.bufferViews.length - 1;
      };
      const acc = (a: Json) => (json.accessors.push(a), json.accessors.length - 1);
      const buf = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
      p.attributes = {
        POSITION: acc({ bufferView: view(buf(pos), 34962), componentType: 5126, count: keep.length, type: "VEC3", min: lo, max: hi }),
        JOINTS_0: acc({ bufferView: view(buf(jn), 34962), componentType: 5123, count: keep.length, type: "VEC4" }),
        WEIGHTS_0: acc({ bufferView: view(buf(wt), 34962), componentType: 5126, count: keep.length, type: "VEC4" }),
      };
      p.indices = acc({ bufferView: view(buf(idx), 34963), componentType: 5123, count: idx.length, type: "SCALAR" });
    }
  const live = prune(json, vs);
  delete json.extensionsUsed;
  delete json.extensionsRequired;
  const dur = (json.animations ?? []).map((a: Json) => {
    const t = readAccessor(json, live, a.samplers[0].input);
    return `${a.name} ${t[t.length - 1].toFixed(1)}s`;
  });
  const glb = pack(json, live);
  writeFileSync(path.join(OUT, `rig-${kind}.glb`), glb);
  console.log(`rig-${kind}.glb: ${(glb.length / 1024).toFixed(0)} KB, ${json.skins?.[0]?.joints.length ?? 0} ossos; ${dur.join(", ")}`);
}

const [cmd, ...args] = process.argv.slice(2);
mkdirSync(RAW, { recursive: true });
mkdirSync(OUT, { recursive: true });
if (cmd === "gerar") await Promise.all((args.length ? args : Object.keys(REF)).map(gerar));
else if (cmd === "entrada")
  for (const k of (args.length ? args : Object.keys(ACTIONS)) as Kind[]) writeFileSync(path.join(RAW, `rig-entrada-${k}.glb`), await rigInput(k));
else if (cmd === "rig") await Promise.all(((args.length ? args : Object.keys(ACTIONS)) as Kind[]).map(rig));
else if (cmd === "maos") {
  mkdirSync(MAOS, { recursive: true });
  const todas = (Object.keys(ACTIONS) as Kind[]).flatMap((k) => (Object.keys(GESTO) as Gesto[]).map((g) => `${k}-${g}`));
  const etapa = args.includes("--imagem") ? "imagem" : args.includes("--3d") ? "3d" : "tudo";
  const nomes = args.filter((a) => !a.startsWith("--"));
  // (o joinha antes do dedo do mesmo tipo: o dedo usa a imagem dele)
  for (const n of (nomes.length ? nomes : todas).sort((a, b) => a[0].localeCompare(b[0]) || b.localeCompare(a))) {
    const [k, g] = n.split("-") as [Kind, Gesto];
    await mao(k, g, etapa);
  }
}
else if (cmd === "preparar") {
  if (existsSync(path.join(RAW, "mesa.glb"))) await prepMovel("mesa", 0.78, 2048);
  if (existsSync(path.join(RAW, "cadeira.glb"))) await prepMovel("cadeira", 1.0, 512);
  if (existsSync(path.join(RAW, "livro.glb"))) await prepMovel("livro", 0.09, 512);
  for (const k of Object.keys(ACTIONS) as Kind[]) if (existsSync(path.join(RAW, `rig-${k}.glb`))) prepRig(k);
} else console.log("uso: sala3d.mts gerar|rig|maos|preparar [nomes]");
