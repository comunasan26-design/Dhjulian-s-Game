/**
 * Gera os modelos 3D do lobby no Meshy (texto → 3D) e baixa o GLB de cada um.
 *
 *   MESHY_API_KEY=... npx tsx scripts/meshy.mts [nome ...] [--saida pasta]
 *   MESHY_API_KEY=... npx tsx scripts/meshy.mts --baixar nome=id-do-refinamento ... (só baixa de novo)
 *
 * Cada modelo passa pela prévia (forma) e pelo refinamento (textura PBR). O resultado bruto vai para a pasta de
 * saída (padrão: .meshy/); `scripts/lobby3d.mts` reduz e grava a versão usada pelo jogo em public/tavern/3d/.
 * Gasta créditos do Meshy: rode só quando quiser trocar um modelo.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const API = "https://api.meshy.ai/openapi/v2/text-to-3d";

export const MODELS: Record<string, { prompt: string; texture: string; polys: number }> = {
  sinete: {
    prompt:
      "antique wax seal stamp standing upright: round brass stamp head with a flat circular bottom face, tall turned dark walnut wooden handle with a round knob on top, single object, centered",
    texture: "aged polished brass head, dark varnished walnut wood handle, realistic",
    polys: 12000,
  },
  selo: {
    prompt:
      "a single dark crimson red wax seal lying flat: thick round wax disc with irregular melted drippy edges and a smooth flat top, two short red silk ribbon tails coming out from under it, single object",
    texture: "glossy dark crimson sealing wax, slightly translucent, red satin ribbon, realistic",
    polys: 10000,
  },
  rolo: {
    prompt:
      "a single horizontal wooden scroll rod: long thin dark polished wooden cylinder with ornate turned brass finial caps on both ends, single object, straight",
    texture: "dark varnished walnut wood, aged brass finials, realistic",
    polys: 6000,
  },
};

const key = process.env.MESHY_API_KEY;
if (!key) throw new Error("defina MESHY_API_KEY");
const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

async function post(body: object): Promise<string> {
  const r = await fetch(API, { method: "POST", headers, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`Meshy ${r.status}: ${JSON.stringify(j)}`);
  return j.result as string;
}

async function wait(id: string, label: string) {
  for (;;) {
    const r = await fetch(`${API}/${id}`, { headers });
    const j = await r.json();
    if (j.status === "SUCCEEDED") return j;
    if (j.status === "FAILED" || j.status === "CANCELED") throw new Error(`${label}: ${j.status} ${JSON.stringify(j.task_error)}`);
    process.stdout.write(`\r${label}: ${j.status} ${j.progress ?? 0}%   `);
    await new Promise((res) => setTimeout(res, 8000));
  }
}

async function make(name: string, out: string) {
  const m = MODELS[name];
  if (!m) throw new Error(`modelo desconhecido: ${name}`);
  const preview = await post({ mode: "preview", prompt: m.prompt, art_style: "realistic", ai_model: "latest", topology: "triangle", target_polycount: m.polys, should_remesh: true });
  await wait(preview, `${name} (forma)`);
  const refine = await post({ mode: "refine", preview_task_id: preview, enable_pbr: true, texture_prompt: m.texture });
  await download(name, refine, out, preview);
}

async function download(name: string, refine: string, out: string, preview?: string) {
  const done = await wait(refine, `${name} (textura)`);
  const glb = await fetch(done.model_urls.glb);
  if (!glb.ok) throw new Error(`${name}: download ${glb.status}`);
  const file = path.join(out, `${name}.glb`);
  writeFileSync(file, Buffer.from(await glb.arrayBuffer()));
  writeFileSync(path.join(out, `${name}.json`), JSON.stringify({ preview, refine, thumbnail: done.thumbnail_url }, null, 2));
  console.log(`\n${name}: ${file}`);
}

const args = process.argv.slice(2);
const oi = args.indexOf("--saida");
const out = oi >= 0 ? args.splice(oi, 2)[1] : ".meshy";
mkdirSync(out, { recursive: true });
const bi = args.indexOf("--baixar");
if (bi >= 0) {
  await Promise.all(args.slice(bi + 1).map((a) => download(a.split("=")[0], a.split("=")[1], out)));
} else {
  const names = args.length ? args : Object.keys(MODELS);
  await Promise.all(names.map((n) => make(n, out)));
}
