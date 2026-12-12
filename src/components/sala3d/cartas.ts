/**
 * Cartas 3D da sala de testes: uma caixa fininha (63 x 88 mm) com a frente e o verso desenhados num canvas, no
 * estilo das cartas do jogo (moldura de metal pela raridade, pergaminho, tipo, nome, ilustração do catálogo, selo
 * com o nível ou o bônus).
 */
import * as THREE from "three";
import { ART, type CardDef } from "@/game/catalog";
import { KIND_LABEL, shortInfo } from "@/game/display";
import { KIND_FILE, sceneOf } from "../art/emblems";
import { METAL, METAL_OF, rarityOf, type Metal } from "../art/metals";

/** tamanho da carta em metros (63 x 88 mm, como uma carta de verdade) e espessura */
export const CARD_W = 0.063, CARD_H = 0.088, CARD_T = 0.0006;
const PX_W = 360, PX_H = 503;

const TINT: Partial<Record<CardDef["kind"], string>> = {
  monster: "rgba(120, 18, 10, 0.16)",
  wandering: "rgba(110, 20, 50, 0.18)",
  curse: "rgba(20, 80, 40, 0.18)",
  levelup: "rgba(230, 190, 60, 0.18)",
  potion: "rgba(40, 120, 130, 0.14)",
  rune: "rgba(150, 20, 30, 0.12)",
  race: "rgba(110, 70, 30, 0.14)",
  monsterBonus: "rgba(200, 60, 120, 0.12)",
  misc: "rgba(200, 150, 30, 0.12)",
};

const FONT = 'Georgia, "Iowan Old Style", "Palatino Linotype", serif';

const images = new Map<string, Promise<HTMLImageElement | null>>();
function img(src: string): Promise<HTMLImageElement | null> {
  let p = images.get(src);
  if (!p) {
    p = new Promise((ok) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => ok(null);
      i.src = src;
    });
    images.set(src, p);
  }
  return p;
}

/** a ilustração da carta (SVG do catálogo ou endereço de imagem) */
function artOf(d: CardDef): Promise<HTMLImageElement | null> {
  const raw = (d.image ?? ART.padroes[KIND_FILE[d.kind]] ?? "").trim();
  if (!raw) return Promise.resolve(null);
  if (/^(https?:)?\/|^data:/.test(raw) && !raw.startsWith("<")) return img(raw);
  let svg = raw.startsWith("<") ? raw : ART.desenhos[raw];
  if (!svg) return Promise.resolve(null);
  if (!svg.trim().startsWith("<svg")) svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${svg}</svg>`;
  else if (!/xmlns=/.test(svg)) svg = svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  svg = svg.replace(/^<svg\b([^>]*)>/, (_m, a: string) => `<svg${a.replace(/\s(width|height)="[^"]*"/g, "")} width="200" height="200">`);
  return img(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

function metalFill(g: CanvasRenderingContext2D, metal: Metal, x0: number, y0: number, x1: number, y1: number) {
  const M = METAL[metal];
  const grad = g.createLinearGradient(x0, y0, x1, y1);
  M.stops.forEach((c, i) => grad.addColorStop(i / (M.stops.length - 1), c));
  return grad;
}

/** moldura de metal com cantoneiras e rebites */
function frame(g: CanvasRenderingContext2D, metal: Metal) {
  const M = METAL[metal];
  g.fillStyle = metalFill(g, metal, 0, 0, PX_W, PX_H);
  rr(g, 0, 0, PX_W, PX_H, 22);
  g.fill();
  g.strokeStyle = M.edge;
  g.lineWidth = 3;
  rr(g, 1.5, 1.5, PX_W - 3, PX_H - 3, 21);
  g.stroke();
  g.strokeStyle = M.shine;
  g.globalAlpha = 0.5;
  g.lineWidth = 1.5;
  rr(g, 7, 7, PX_W - 14, PX_H - 14, 17);
  g.stroke();
  g.globalAlpha = 1;
  // rebites nos cantos
  for (const [x, y] of [
    [14, 14],
    [PX_W - 14, 14],
    [14, PX_H - 14],
    [PX_W - 14, PX_H - 14],
  ]) {
    const rg = g.createRadialGradient(x - 2, y - 2, 1, x, y, 6);
    rg.addColorStop(0, M.shine);
    rg.addColorStop(1, M.deep);
    g.fillStyle = rg;
    g.beginPath();
    g.arc(x, y, 5.5, 0, Math.PI * 2);
    g.fill();
  }
}

function wrap(g: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (g.measureText(t).width <= maxW || !cur) cur = t;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && g.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last}…`;
    return kept;
  }
  return lines;
}

/** selo de cera (nível do monstro) ou de ouro (bônus) embaixo, no meio */
function seal(g: CanvasRenderingContext2D, text: string, tone: "wax" | "gold" | "green") {
  const fill = tone === "wax" ? "#8e1414" : tone === "green" ? "#1e6b34" : "#c99a2e";
  const ring = tone === "wax" ? "#5c0909" : tone === "green" ? "#0f3d1d" : "#6e4c0c";
  const cx = PX_W / 2, cy = PX_H - 44, R = 36;
  g.save();
  g.shadowColor = "rgba(0,0,0,.5)";
  g.shadowBlur = 4;
  g.shadowOffsetY = 2;
  g.fillStyle = fill;
  g.beginPath();
  if (tone === "wax")
    for (let i = 0; i <= 14; i++) {
      const a = (i / 14) * Math.PI * 2, r = i % 2 ? R * 0.9 : R;
      g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
  else g.arc(cx, cy, R * 0.97, 0, Math.PI * 2);
  g.fill();
  g.restore();
  g.strokeStyle = ring;
  g.lineWidth = 2;
  g.beginPath();
  g.arc(cx, cy, R * 0.7, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = tone === "gold" ? "#2b1a05" : "#fbe9d0";
  g.font = `bold 30px ${FONT}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, cx, cy + 1);
}

/** frente da carta */
async function drawFront(d: CardDef): Promise<HTMLCanvasElement> {
  const [parch, art] = await Promise.all([img("/tavern/parchment.webp"), artOf(d)]);
  const c = document.createElement("canvas");
  c.width = PX_W;
  c.height = PX_H;
  const g = c.getContext("2d")!;
  const metal = METAL_OF[rarityOf(d)];
  frame(g, metal);

  // pergaminho
  const ix = PX_W * 0.052, iy = PX_H * 0.037;
  g.save();
  rr(g, ix, iy, PX_W - 2 * ix, PX_H - 2 * iy, 14);
  g.clip();
  g.fillStyle = parch ? g.createPattern(parch, "repeat")! : "#d9c39a";
  g.fillRect(0, 0, PX_W, PX_H);
  if (TINT[d.kind]) {
    g.fillStyle = TINT[d.kind]!;
    g.fillRect(0, 0, PX_W, PX_H);
  }
  const vg = g.createRadialGradient(PX_W / 2, PX_H / 2, PX_W * 0.3, PX_W / 2, PX_H / 2, PX_W * 0.75);
  vg.addColorStop(0, "rgba(70,32,4,0)");
  vg.addColorStop(1, "rgba(70,32,4,.45)");
  g.fillStyle = vg;
  g.fillRect(0, 0, PX_W, PX_H);
  g.restore();

  // gema no alto
  const M = METAL[metal];
  g.fillStyle = metalFill(g, metal, PX_W / 2 - 22, 18, PX_W / 2 + 22, 62);
  g.beginPath();
  g.arc(PX_W / 2, 40, 22, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = M.edge;
  g.lineWidth = 2;
  g.stroke();
  const [sky] = sceneOf(d.kind);
  const gg = g.createRadialGradient(PX_W / 2 - 5, 34, 2, PX_W / 2, 40, 15);
  gg.addColorStop(0, "#fff");
  gg.addColorStop(0.25, sky);
  gg.addColorStop(1, "#140a06");
  g.fillStyle = gg;
  g.beginPath();
  g.arc(PX_W / 2, 40, 14, 0, Math.PI * 2);
  g.fill();

  // tipo e nome
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  g.fillStyle = "#6b4a2a";
  g.font = `600 17px ${FONT}`;
  g.letterSpacing = "2px";
  g.fillText(KIND_LABEL[d.kind].toUpperCase(), PX_W / 2, PX_H * 0.185);
  g.letterSpacing = "0px";
  g.fillStyle = "#2b1a0d";
  g.font = `bold 31px ${FONT}`;
  const name = wrap(g, d.name, PX_W * 0.78, 2);
  name.forEach((l, i) => g.fillText(l, PX_W / 2, PX_H * 0.255 + i * 32));

  // janela da ilustração (arco)
  const ax = PX_W * 0.13, aw = PX_W * 0.74, ay = PX_H * 0.36, ah = PX_H * 0.35;
  const [skyC, horizon, ground] = sceneOf(d.kind);
  g.save();
  g.beginPath();
  g.moveTo(ax, ay + ah);
  g.lineTo(ax, ay + aw * 0.32);
  g.quadraticCurveTo(ax, ay, ax + aw / 2, ay);
  g.quadraticCurveTo(ax + aw, ay, ax + aw, ay + aw * 0.32);
  g.lineTo(ax + aw, ay + ah);
  g.closePath();
  const sk = g.createLinearGradient(0, ay, 0, ay + ah);
  sk.addColorStop(0, skyC);
  sk.addColorStop(0.75, horizon);
  g.fillStyle = sk;
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = ground;
  g.globalAlpha = 0.6;
  g.fillRect(ax, ay + ah * 0.82, aw, ah * 0.2);
  g.globalAlpha = 1;
  if (art) {
    const s = Math.min(aw, ah) * 0.92;
    g.drawImage(art, ax + (aw - s) / 2, ay + ah - s - 2, s, s);
  }
  g.restore();
  g.strokeStyle = "#24160b";
  g.lineWidth = 3;
  g.stroke();
  g.restore();

  // informação curta
  g.fillStyle = "#4a3420";
  g.font = `italic 17px ${FONT}`;
  wrap(g, shortInfo(d), PX_W * 0.78, 2).forEach((l, i) => g.fillText(l, PX_W / 2, PX_H * 0.755 + i * 20));

  // selo
  if (d.kind === "monster") seal(g, String(d.level), "wax");
  else if (d.kind === "item" && d.bonus) seal(g, `+${d.bonus}`, "gold");
  else if (d.kind === "monsterBonus") seal(g, `${d.value > 0 ? "+" : ""}${d.value}`, d.value > 0 ? "wax" : "green");
  return c;
}

/** costas: porta (bronze, couro vinho) ou tesouro (ouro, couro verde-escuro) */
function drawBack(deck: CardDef["deck"]): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = PX_W;
  c.height = PX_H;
  const g = c.getContext("2d")!;
  const metal: Metal = deck === "treasure" ? "ouro" : "bronze";
  frame(g, metal);
  const ix = PX_W * 0.052, iy = PX_H * 0.037;
  const lg = g.createRadialGradient(PX_W / 2, PX_H / 2, 20, PX_W / 2, PX_H / 2, PX_H * 0.6);
  lg.addColorStop(0, deck === "treasure" ? "#2f4a2a" : "#6b1c18");
  lg.addColorStop(1, deck === "treasure" ? "#0f1a0d" : "#230807");
  g.fillStyle = lg;
  rr(g, ix, iy, PX_W - 2 * ix, PX_H - 2 * iy, 14);
  g.fill();
  const M = METAL[metal];
  g.strokeStyle = M.stops[3];
  g.globalAlpha = 0.75;
  g.lineWidth = 2;
  rr(g, ix + 16, iy + 16, PX_W - 2 * ix - 32, PX_H - 2 * iy - 32, 10);
  g.stroke();
  // rosa dos ventos
  const cx = PX_W / 2, cy = PX_H / 2;
  g.fillStyle = metalFill(g, metal, cx - 80, cy - 80, cx + 80, cy + 80);
  g.globalAlpha = 1;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2, r = i % 2 ? 52 : 92, w = i % 2 ? 0.22 : 0.16;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(a - w) * r * 0.35, cy + Math.sin(a - w) * r * 0.35);
    g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    g.lineTo(cx + Math.cos(a + w) * r * 0.35, cy + Math.sin(a + w) * r * 0.35);
    g.closePath();
    g.fill();
  }
  g.strokeStyle = M.stops[2];
  g.lineWidth = 3;
  g.beginPath();
  g.arc(cx, cy, 64, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = M.stops[3];
  g.font = `bold 26px ${FONT}`;
  g.textAlign = "center";
  g.letterSpacing = "4px";
  g.fillText(deck === "treasure" ? "TESOURO" : "PORTA", cx, PX_H - 70);
  g.letterSpacing = "0px";
  return c;
}

function tex(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const fronts = new Map<string, Promise<THREE.MeshStandardMaterial>>();
const backs = new Map<string, THREE.MeshStandardMaterial>();
let edge: THREE.MeshStandardMaterial | null = null;
const geo = new THREE.BoxGeometry(CARD_W, CARD_H, CARD_T);

function frontMat(d: CardDef) {
  let p = fronts.get(d.id);
  if (!p) {
    p = drawFront(d).then((c) => new THREE.MeshStandardMaterial({ map: tex(c), roughness: 0.62 }));
    fronts.set(d.id, p);
  }
  return p;
}
function backMat(deck: CardDef["deck"]) {
  let m = backs.get(deck);
  if (!m) backs.set(deck, (m = new THREE.MeshStandardMaterial({ map: tex(drawBack(deck)), roughness: 0.55, metalness: 0.05 })));
  return m;
}

/** Uma carta: frente em +z, verso em -z, deitada no plano xy (y para o alto da carta). */
export async function cardMesh(d: CardDef): Promise<THREE.Mesh> {
  edge ??= new THREE.MeshStandardMaterial({ color: 0xd8c7a2, roughness: 0.8 });
  const m = new THREE.Mesh(geo, [edge, edge, edge, edge, await frontMat(d), backMat(d.deck)]);
  m.castShadow = true;
  m.receiveShadow = true;
  m.userData.card = d.id;
  return m;
}

/** uma carta vista só de costas (nas mãos dos outros: ninguém vê a frente) */
export function backMesh(deck: CardDef["deck"]): THREE.Mesh {
  edge ??= new THREE.MeshStandardMaterial({ color: 0xd8c7a2, roughness: 0.8 });
  const b = backMat(deck);
  const m = new THREE.Mesh(geo, [edge, edge, edge, edge, b, b]);
  m.castShadow = true;
  return m;
}

/** costas de um baralho (sem frente: para as pilhas) */
export function deckMesh(deck: CardDef["deck"], count: number): THREE.Group {
  edge ??= new THREE.MeshStandardMaterial({ color: 0xd8c7a2, roughness: 0.8 });
  const g = new THREE.Group();
  const side = new THREE.MeshStandardMaterial({ color: 0xcdb98f, roughness: 0.9 });
  const h = CARD_T * 1.6 * count;
  const body = new THREE.Mesh(new THREE.BoxGeometry(CARD_W, CARD_H, h), [side, side, side, side, backMat(deck), side]);
  body.position.z = h / 2;
  body.castShadow = body.receiveShadow = true;
  g.add(body);
  g.userData.deck = deck;
  body.userData.deck = deck;
  return g;
}
