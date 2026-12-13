/**
 * Sala de depuração 3D (código 00000): o estado da mesa (sem regras de jogo). Fica no `state` da sala, como o jogo
 * das salas comuns, e é usado pelo servidor (ações e bots) e pelo cliente (lugares em volta da mesa).
 *
 * Posições na mesa em "unidades da mesa": metros da mesa sem escala (tampo de 3,07 x 1,24 m, centro na origem, o
 * comprido em x). No jogo tudo é aumentado ou diminuído junto (a mesa fica do tamanho do jogador mais alto).
 */
import { ALL_CARDS, type CardDef } from "./catalog";
import { AVATAR_DEFAULT, type Avatar } from "../lib/avatar";

/** mesa sem escala: comprimento (x), largura (z) */
export const MESA = { comp: 3.07, larg: 1.24 };
/** do meio do quadril de quem está sentado até a borda da mesa */
export const RECUO = 0.33;
/** comprimento da linha dos lugares em volta da mesa */
export const PERIMETRO = 2 * (MESA.comp - MESA.larg) + 2 * Math.PI * (MESA.larg / 2 + RECUO);

export interface Lugar {
  x: number;
  z: number;
  /** para onde a pessoa olha (rotação em y: 0 = +z) */
  yaw: number;
}

/**
 * `n` lugares espaçados por igual numa linha a RECUO da borda da mesa (retângulo com pontas redondas), começando
 * na cabeceira do lado −x.
 */
export function lugares(n: number): Lugar[] {
  const r = MESA.larg / 2 + RECUO;
  const half = (MESA.comp - MESA.larg) / 2;
  const arc = (Math.PI / 2) * r;
  const L = 2 * half;
  const P = 4 * arc + 2 * L;
  // trechos na ordem: quarto de círculo (−x, desce para z−), reta z−, meia volta (+x), reta z+, quarto de círculo
  const at = (s: number): Lugar => {
    s = ((s % P) + P) % P;
    const circle = (cx: number, a: number): Lugar => ({ x: cx + Math.cos(a) * r, z: Math.sin(a) * r, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) });
    if (s < arc) return circle(-half, Math.PI + s / r);
    s -= arc;
    if (s < L) return { x: -half + s, z: -r, yaw: 0 };
    s -= L;
    if (s < 2 * arc) return circle(half, -Math.PI / 2 + s / r);
    s -= 2 * arc;
    if (s < L) return { x: half - s, z: r, yaw: Math.PI };
    s -= L;
    return circle(-half, Math.PI / 2 + s / r);
  };
  return Array.from({ length: n }, (_, i) => at((i * P) / n));
}

/** ponto na mesa na frente de um lugar: `dist` além da borda, `lado` para a direita de quem está sentado */
export function naFrente(l: Lugar, dist: number, lado: number) {
  const fx = Math.sin(l.yaw), fz = Math.cos(l.yaw);
  return { x: l.x + fx * (RECUO + dist) - fz * lado, z: l.z + fz * (RECUO + dist) + fx * lado };
}

export interface Assento {
  id: string;
  name: string;
  bot: boolean;
  avatar: Avatar;
  /** saiu da mesa no meio (o lugar fica vazio) */
  saiu?: boolean;
  /** deixou as cartas da mão num montinho na mesa, viradas para baixo */
  maoNaMesa?: boolean;
}

export const EMOTES = ["dedo", "joinha", "palmas"] as const;
export type Emote = (typeof EMOTES)[number];

/**
 * para onde quem faz o emote está olhando, em relação ao lugar dele: `yaw` para a esquerda (rad, 0 = para a frente,
 * para a mesa) e `pitch` para cima (rad). O joinha e o dedo do meio vão nessa direção.
 */
export interface Mira {
  yaw: number;
  pitch: number;
}
/** os limites do olhar (os mesmos da câmera em primeira pessoa) */
export const MIRA = { yaw: 1.3, pitchMin: -1.05, pitchMax: 0.25 };

/** um emote feito na mesa (os outros veem pelo `id`, que só cresce) */
export interface EmoteFeito extends Partial<Mira> {
  id: number;
  by: string;
  e: Emote;
  at: number;
}

export interface Carta {
  uid: number;
  def: string;
}

export interface CartaNaMesa extends Carta {
  x: number;
  z: number;
  /** para onde aponta o alto da carta (rotação em y, como o `yaw` dos lugares) */
  rot: number;
  /** quem pôs */
  by: string;
}

export interface Mesa3DState {
  mesa3d: 1;
  seats: Assento[];
  hands: Record<string, Carta[]>;
  table: CartaNaMesa[];
  nextUid: number;
  startedAt: number;
  botNextAt: number;
  /** os últimos emotes */
  emotes?: EmoteFeito[];
}

/** o que cada jogador recebe: a própria mão e só a quantidade de cartas dos outros */
export interface Mesa3DView {
  seats: Assento[];
  table: CartaNaMesa[];
  hand: Carta[];
  counts: Record<string, number>;
  startedAt: number;
  /** emotes dos últimos segundos */
  emotes: EmoteFeito[];
}

export type Mesa3DAction =
  | { t: "jogar"; uid: number; x: number; z: number; rot: number }
  | { t: "pegar"; uid: number }
  | { t: "comprar"; deck: CardDef["deck"] }
  | { t: "mao"; naMesa: boolean }
  | ({ t: "emote"; e: Emote } & Partial<Mira>);

export const MESA3D_ACOES: readonly Mesa3DAction["t"][] = ["jogar", "pegar", "comprar", "mao", "emote"];

export interface Rng {
  int(max: number): number;
}

export const isMesa3D = (s: unknown): s is Mesa3DState => !!s && typeof s === "object" && (s as { mesa3d?: unknown }).mesa3d === 1;

const POOL: Record<CardDef["deck"], CardDef[]> = {
  door: ALL_CARDS.filter((c) => c.deck === "door"),
  treasure: ALL_CARDS.filter((c) => c.deck === "treasure"),
};
const MAO_MAX = 15;
const MESA_MAX = 60;
/** os bots só começam depois da entrada (todo mundo sentando) */
const BOTS_DEPOIS_MS = 20_000;
/** um emote de cada vez por pessoa (o tempo de fazer um) e quanto tempo ele fica na lista */
const EMOTE_MS = 3000;
const EMOTE_VIVO_MS = 10_000;
const EMOTES_MAX = 30;

function comprar(s: Mesa3DState, id: string, deck: CardDef["deck"], rng: Rng) {
  const pool = POOL[deck];
  (s.hands[id] ??= []).push({ uid: s.nextUid++, def: pool[rng.int(pool.length)].id });
}

/** aparência de um bot (sorteada uma vez, no servidor: todos veem o mesmo) */
export function botAvatar(rng: Rng): Avatar {
  const n = (lo: number, hi: number) => lo + rng.int(hi - lo + 1);
  const female = rng.int(2) === 0;
  const iris: [number, number, number][] = [
    [92, 62, 38],
    [64, 112, 158],
    [72, 118, 70],
    [44, 32, 26],
    [118, 122, 132],
  ];
  return {
    ...AVATAR_DEFAULT,
    female,
    height: female ? n(95, 112) : n(104, 126),
    hairColor: n(0, 3),
    hairLength: female ? n(0, 3) : n(0, 1),
    monolid: rng.int(5) === 0,
    iris: [...iris[rng.int(iris.length)]],
    elf: rng.int(4) === 0,
    arm: n(80, 190),
    bust: n(90, 170),
    hip: n(90, 170),
    waist: n(90, 170),
    thigh: n(90, 170),
    quality: 0,
    skin: female && rng.int(3) === 0 ? 1 : 0,
  };
}

export function createMesa3D(humans: Omit<Assento, "bot">[], bots: { id: string; name: string }[], rng: Rng, now: number): Mesa3DState {
  const s: Mesa3DState = {
    mesa3d: 1,
    seats: [...humans.map((h) => ({ ...h, bot: false })), ...bots.map((b) => ({ ...b, bot: true, avatar: botAvatar(rng) }))],
    hands: {},
    table: [],
    nextUid: 1,
    startedAt: now,
    botNextAt: now + BOTS_DEPOIS_MS,
  };
  for (const p of s.seats) {
    for (let i = 0; i < 3; i++) comprar(s, p.id, "door", rng);
    for (let i = 0; i < 2; i++) comprar(s, p.id, "treasure", rng);
  }
  return s;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** aplica a ação de um jogador; devolve a mensagem de erro (ou null) */
export function applyMesa3D(s: Mesa3DState, userId: string, a: Mesa3DAction, rng: Rng, now = Date.now()): string | null {
  if (!s.seats.some((p) => p.id === userId && !p.saiu)) return "Você não está nesta mesa.";
  const hand = (s.hands[userId] ??= []);
  if (a.t === "jogar") {
    const i = hand.findIndex((c) => c.uid === a.uid);
    if (i < 0) return "Essa carta não está na sua mão.";
    const [c] = hand.splice(i, 1);
    const x = clamp(Number(a.x) || 0, -MESA.comp / 2, MESA.comp / 2);
    const z = clamp(Number(a.z) || 0, -MESA.larg / 2, MESA.larg / 2);
    s.table.push({ ...c, x, z, rot: clamp(Number(a.rot) || 0, -Math.PI * 2, Math.PI * 2), by: userId });
    if (s.table.length > MESA_MAX) s.table.shift();
    return null;
  }
  if (a.t === "pegar") {
    const i = s.table.findIndex((c) => c.uid === a.uid);
    if (i < 0) return "Essa carta já saiu da mesa.";
    if (hand.length >= MAO_MAX) return "Sua mão está cheia.";
    const [c] = s.table.splice(i, 1);
    hand.push({ uid: c.uid, def: c.def });
    return null;
  }
  if (a.t === "comprar") {
    if (a.deck !== "door" && a.deck !== "treasure") return "Monte inválido.";
    if (hand.length >= MAO_MAX) return "Sua mão está cheia.";
    comprar(s, userId, a.deck, rng);
    return null;
  }
  if (a.t === "mao") {
    const seat = s.seats.find((p) => p.id === userId)!;
    if (a.naMesa) seat.maoNaMesa = true;
    else delete seat.maoNaMesa;
    return null;
  }
  if (a.t === "emote") {
    if (!EMOTES.includes(a.e)) return "Emote inválido.";
    return emote(s, userId, a.e, now, mira(a)) ? null : "Espere o outro emote acabar.";
  }
  return "Ação inválida.";
}

/** a direção do olhar que veio na ação, dentro dos limites (sem ela, para a frente) */
function mira(a: Partial<Mira>): Mira {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { yaw: r(clamp(n(a.yaw), -MIRA.yaw, MIRA.yaw)), pitch: r(clamp(n(a.pitch), MIRA.pitchMin, MIRA.pitchMax)) };
}

/** um bot olha para outra pessoa da mesa (sorteada) */
function miraBot(s: Mesa3DState, i: number, rng: Rng): Mira {
  const ls = lugares(s.seats.length);
  const outros = ls.map((_, j) => j).filter((j) => j !== i && !s.seats[j].saiu);
  if (!outros.length) return { yaw: 0, pitch: 0 };
  const a = ls[i], b = ls[outros[rng.int(outros.length)]];
  const yaw = Math.atan2(b.x - a.x, b.z - a.z) - a.yaw;
  // (para a esquerda é positivo, como a câmera: o ângulo em y cresce para a esquerda de quem olha para +z)
  return mira({ yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)), pitch: -0.05 });
}

function emote(s: Mesa3DState, by: string, e: Emote, now: number, m: Mira) {
  const lista = (s.emotes ??= []);
  if (lista.some((x) => x.by === by && now - x.at < EMOTE_MS)) return false;
  lista.push({ id: (lista.at(-1)?.id ?? 0) + 1, by, e, at: now, ...m });
  if (lista.length > EMOTES_MAX) lista.splice(0, lista.length - EMOTES_MAX);
  return true;
}

/** um bot põe uma carta na mesa, na frente do lugar dele (e compra quando a mão acaba); devolve se mudou algo */
export function stepMesa3DBots(s: Mesa3DState, rng: Rng, now: number): boolean {
  if (now < s.botNextAt) return false;
  s.botNextAt = now + 4500 + rng.int(5500);
  const bots = s.seats.map((p, i) => ({ p, i })).filter(({ p }) => p.bot && !p.saiu);
  if (!bots.length) return true;
  const { p, i } = bots[rng.int(bots.length)];
  // (de vez em quando um bot bate palmas ou faz joinha em vez de jogar)
  if (rng.int(6) === 0 && emote(s, p.id, rng.int(2) ? "palmas" : "joinha", now, miraBot(s, i, rng))) return true;
  const hand = (s.hands[p.id] ??= []);
  if (hand.length < 2) {
    comprar(s, p.id, "door", rng);
    comprar(s, p.id, "treasure", rng);
  }
  const [c] = hand.splice(rng.int(hand.length), 1);
  const l = lugares(s.seats.length)[i];
  const at = naFrente(l, 0.2 + rng.int(25) / 100, (rng.int(61) - 30) / 100);
  s.table.push({ ...c, x: clamp(at.x, -MESA.comp / 2, MESA.comp / 2), z: clamp(at.z, -MESA.larg / 2, MESA.larg / 2), rot: l.yaw + (rng.int(41) - 20) / 100, by: p.id });
  if (s.table.length > MESA_MAX) s.table.shift();
  return true;
}

export function mesa3dView(s: Mesa3DState, userId: string, now = Date.now()): Mesa3DView {
  return {
    seats: s.seats,
    table: s.table,
    hand: s.hands[userId] ?? [],
    counts: Object.fromEntries(s.seats.map((p) => [p.id, s.hands[p.id]?.length ?? 0])),
    startedAt: s.startedAt,
    emotes: (s.emotes ?? []).filter((x) => now - x.at < EMOTE_VIVO_MS),
  };
}
