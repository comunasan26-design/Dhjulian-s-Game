/**
 * "Assa" os desenhos do lobby em imagens prontas (WebP), para o navegador não recalcular filtros SVG,
 * ruídos e animações que saem iguais toda vez. O celular agradece.
 *
 *   npm run assar              tudo
 *   npm run assar texturas     só as texturas (art/tavern/*.svg -> public/tavern/*.webp)
 *   npm run assar poeira       ladrilhos da poeira do celular -> public/tavern/m/
 *   npm run assar pecas        desenhos do lobby (placa, selos, moedas, sinete, baralho...) -> public/tavern/m/
 *   npm run assar animacoes    jogadas de dados e animações dos eventos -> public/tavern/m/ e public/animacoes/
 *
 * Peças e animações são fotografadas da página /dev/assar, então o servidor de desenvolvimento precisa
 * estar rodando (npm run dev; outra porta: ASSAR_URL=http://localhost:3100). Precisa do Playwright
 * (com o Chromium).
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

// tipos mínimos do Playwright (ele não é dependência do projeto: vem instalado à parte)
interface El {
  getAttribute(name: string): Promise<string | null>;
  screenshot(o: { omitBackground: boolean; animations?: "disabled" }): Promise<Buffer>;
  evaluate<R, A = undefined>(fn: (node: HTMLElement, arg: A) => R, arg?: A): Promise<R>;
}
interface Page {
  goto(url: string, o: { waitUntil: "load" }): Promise<unknown>;
  setContent(html: string): Promise<void>;
  evaluate<R>(fn: () => R): Promise<R>;
  waitForSelector(sel: string): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  screenshot(o: { omitBackground: boolean }): Promise<Buffer>;
  $$(sel: string): Promise<El[]>;
  on(ev: "pageerror", fn: (e: Error) => void): void;
  close(): Promise<void>;
}
interface Browser {
  newPage(o: { deviceScaleFactor: number; viewport: { width: number; height: number } }): Promise<Page>;
  close(): Promise<void>;
}
type PW = { chromium: { launch(): Promise<Browser> } };

const require = createRequire(import.meta.url);
let pw: PW;
try {
  pw = require("playwright") as PW;
} catch {
  console.error("Precisa do Playwright: npm i -D playwright && npx playwright install chromium");
  process.exit(1);
}

const ROOT = process.cwd();
const BASE = process.env.ASSAR_URL ?? "http://localhost:3000";
const OUT = join(ROOT, "public/tavern/m");
const what = process.argv[2] ?? "tudo";

/**
 * Texturas: escala do desenho (1 = tamanho do SVG). As de ruído grosso podem sair menores (o CSS define o
 * tamanho na tela); as de detalhe fino saem em 2x para ficarem nítidas no celular.
 */
const TEXTURES: Record<string, { scale: number; q: number; aq?: number }> = {
  wood: { scale: 1, q: 82 },
  woodv: { scale: 1, q: 82 },
  parchment: { scale: 1, q: 82 },
  leather: { scale: 2, q: 82 },
  wall: { scale: 2, q: 82 },
  ring: { scale: 2, q: 82 },
  chip: { scale: 1, q: 80, aq: 50 },
  grime: { scale: 0.5, q: 80, aq: 70 },
  // máscaras que substituem os filtros de tinta e giz no celular
  inkmask: { scale: 1, q: 80, aq: 60 },
  chalkmask: { scale: 1, q: 80, aq: 40 },
};

async function textures(browser: Browser) {
  const dir = join(ROOT, "art/tavern");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".svg"))) {
    const name = f.slice(0, -4);
    const t = TEXTURES[name];
    if (!t) continue;
    const svg = readFileSync(join(dir, f), "utf8");
    const w = Number(svg.match(/width="(\d+)"/)![1]), h = Number(svg.match(/height="(\d+)"/)![1]);
    // renderiza em 2x e reduz quando a escala é menor (o ruído fica mais limpo)
    const dpr = Math.max(1, t.scale);
    const page = await browser.newPage({ deviceScaleFactor: dpr, viewport: { width: w, height: h } });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}</style><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}" width="${w}" height="${h}" style="display:block">`,
    );
    await page.waitForTimeout(200);
    const png = await page.screenshot({ omitBackground: true });
    await page.close();
    let img = sharp(png);
    if (t.scale < 1) img = img.resize({ width: Math.round(w * t.scale) });
    const out = join(ROOT, "public/tavern", `${name}.webp`);
    await img.webp({ quality: t.q, alphaQuality: t.aq ?? 100, effort: 6 }).toFile(out);
    console.log("textura", name, `${Math.round(w * t.scale)}px`);
  }
}

/** Abre /dev/assar (ou uma seção dela) no tamanho de tela pedido. */
async function bakePage(browser: Browser, section: string, dpr: number) {
  const page = await browser.newPage({ deviceScaleFactor: dpr, viewport: { width: 1200, height: 900 } });
  page.on("pageerror", (e) => console.error("erro na página:", String(e)));
  await page.goto(`${BASE}/dev/assar?s=${section}`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector("[data-ready]");
  await page.waitForTimeout(400);
  return page;
}

/** Peças paradas: cada [data-bake="nome"] da página vira public/tavern/m/nome.webp. */
async function pieces(browser: Browser) {
  const page = await bakePage(browser, "pecas", 3);
  const els = await page.$$("[data-bake]");
  for (const el of els) {
    const name = (await el.getAttribute("data-bake"))!;
    const q = Number((await el.getAttribute("data-q")) ?? 84);
    const png = await el.screenshot({ omitBackground: true, animations: "disabled" });
    // fotografado em 3x; guarda em 2x (nítido no celular e leve)
    const meta = await sharp(png).metadata();
    await sharp(png)
      .resize({ width: Math.round((meta.width! * 2) / 3) })
      .webp({ quality: q, alphaQuality: 90, effort: 6 })
      .toFile(join(OUT, `${name}.webp`));
    console.log("peça", name);
  }
  await page.close();
}

/**
 * Animações: cada [data-anim="nome"] tem animações CSS (Web Animations) ou um player Lottie.
 * Paramos tudo e avançamos quadro a quadro, fotografando; o sharp junta em WebP animado (toca uma vez),
 * guardando em cada quadro só o pedaço que mudou. `npm run assar animacoes throw-1,fim` grava só essas.
 */
async function animations(browser: Browser) {
  const page = await bakePage(browser, "animacoes", 2);
  const els = await page.$$("[data-anim]");
  const only = process.argv[3]?.split(",");
  for (const el of els) {
    const name = (await el.getAttribute("data-anim"))!;
    if (only && !only.includes(name)) continue;
    const aq = Number((await el.getAttribute("data-aq")) ?? 70);
    const fps = Number((await el.getAttribute("data-fps")) ?? 24);
    const scale = Number((await el.getAttribute("data-scale")) ?? 1);
    const q = Number((await el.getAttribute("data-q")) ?? 60);
    const dest = (await el.getAttribute("data-dest")) ?? "public/tavern/m";
    // duração total: a maior animação dentro do elemento (ou a do Lottie)
    // (as que nascem de uma troca de classe começam agora: window.__start)
    await el.evaluate((node) => {
      const w = window as unknown as { __start?: (n: string) => void };
      w.__start?.(node.dataset.anim!);
    });
    const total: number = await el.evaluate((node) => {
      const w = window as unknown as { __lottie?: Record<string, { totalFrames: number; frameRate: number }> };
      const lot = w.__lottie?.[node.dataset.anim!];
      if (lot) return (lot.totalFrames / lot.frameRate) * 1000;
      const anims = node.getAnimations({ subtree: true });
      for (const a of anims) a.pause();
      const ends = anims.map((a) => Number(a.effect?.getComputedTiming().endTime ?? 0)).filter((t) => Number.isFinite(t));
      return Math.max(0, ...ends);
    });
    const frames = Math.max(2, Math.round((total / 1000) * fps));
    const tmp = mkdtempSync(join(tmpdir(), "assar-"));
    const files: string[] = [];
    for (let i = 0; i < frames; i++) {
      const t = Math.min(total - 1, (i * 1000) / fps);
      await el.evaluate((node, ms) => {
        const w = window as unknown as { __lottie?: Record<string, { goToAndStop: (v: number, f: boolean) => void }> };
        const lot = w.__lottie?.[node.dataset.anim!];
        if (lot) return lot.goToAndStop(ms, false);
        for (const a of node.getAnimations({ subtree: true })) {
          a.pause();
          a.currentTime = ms;
        }
      }, t);
      const png = await el.screenshot({ omitBackground: true });
      let img = sharp(png);
      if (scale !== 1) {
        const m = await img.metadata();
        img = img.resize({ width: Math.round(m.width! * scale) });
      }
      const f = join(tmp, `f${String(i).padStart(4, "0")}.png`);
      await img.png().toFile(f);
      files.push(f);
    }
    mkdirSync(join(ROOT, dest), { recursive: true });
    const out = join(ROOT, dest, `${name}.webp`);
    const info = await sharp(files, { join: { animated: true } })
      .webp({ quality: q, alphaQuality: aq, effort: 6, minSize: true, loop: 1, delay: files.map(() => Math.round(1000 / fps)) })
      .toFile(out);
    if (process.env.ASSAR_QUADROS) console.log("quadros em", tmp);
    else rmSync(tmp, { recursive: true, force: true });
    console.log("animação", name, `${frames} quadros`, `${Math.round(info.size / 1024)} KB`);
  }
  await page.close();
}

/**
 * Poeira do celular: dois ladrilhos transparentes (ciscos pequenos e alguns grandes desfocados) que o CSS
 * faz subir devagar. Desenhados uma vez aqui; no celular não há nenhum desenho por quadro.
 */
async function dust() {
  const T = 400, K = 2;
  let sd = 4242;
  const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const tile = async (name: string, n: number, big: boolean) => {
    let dots = "";
    for (let i = 0; i < n; i++) {
      const r = big ? 4 + rnd() * 6 : 0.7 + rnd() * 1.6;
      const a = big ? 0.05 + rnd() * 0.07 : 0.25 + rnd() * 0.5;
      const s = r * (big ? 2.2 : 3.2);
      const x = s + rnd() * (T - 2 * s), y = s + rnd() * (T - 2 * s);
      dots += `<circle cx="${(x * K).toFixed(1)}" cy="${(y * K).toFixed(1)}" r="${(s * K).toFixed(1)}" fill="url(#g)" opacity="${a.toFixed(3)}"/>`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${T * K}" height="${T * K}"><defs><radialGradient id="g"><stop offset="0" stop-color="rgb(255,226,180)"/><stop offset=".35" stop-color="rgb(255,210,150)" stop-opacity=".55"/><stop offset="1" stop-color="rgb(255,190,120)" stop-opacity="0"/></radialGradient></defs>${dots}</svg>`;
    await sharp(Buffer.from(svg)).webp({ quality: 80, alphaQuality: 80, effort: 6 }).toFile(join(OUT, `${name}.webp`));
    console.log("poeira", name);
  };
  await tile("dust-small", 16, false);
  await tile("dust-big", 3, true);
}

mkdirSync(OUT, { recursive: true });
const browser = await pw.chromium.launch();
try {
  if (what === "tudo" || what === "texturas") await textures(browser);
  if (what === "tudo" || what === "poeira") await dust();
  if (what === "tudo" || what === "pecas") await pieces(browser);
  if (what === "tudo" || what === "animacoes") await animations(browser);
} finally {
  await browser.close();
}
