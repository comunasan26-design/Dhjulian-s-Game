import "server-only";
import { randomInt } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { SALA_DEBUG } from "@/components/sala3d/codigo";
import { botName, stepBots } from "@/game/bot/ai";
import { RULES } from "@/game/catalog";
import { type Action, applyAction, createGame, type Ctx, type GameState, type GameView, nextDeadline, tick, viewFor } from "@/game/engine";
import { applyMesa3D, createMesa3D, isMesa3D, type Mesa3DAction, type Mesa3DState, type Mesa3DView, mesa3dView, stepMesa3DBots } from "@/game/mesa3d";
import { decodeAvatar } from "./avatar";
import { db } from "./db";
import { HttpError } from "./http";
import { finalizeCasual } from "./profile";
import { finalizeRanked } from "./ranked";

export const MIN_PLAYERS = RULES.jogadoresMinimo;
export const MAX_PLAYERS = RULES.jogadoresMaximo;
/** Um jogador é considerado online se deu sinal de vida nos últimos N ms. */
export const ONLINE_WINDOW_MS = 25_000;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function makeCode(): string {
  let s = "";
  for (let i = 0; i < 5; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

export function serverCtx(offline?: Set<string>): Ctx {
  return { now: Date.now(), rng: { int: (max: number) => randomInt(max) }, offline };
}

const roomInclude = {
  players: { include: { user: { select: { id: true, username: true } } }, orderBy: { seat: "asc" } },
} satisfies Prisma.RoomInclude;

export type RoomWithPlayers = Prisma.RoomGetPayload<{ include: typeof roomInclude }>;

export async function loadRoom(code: string): Promise<RoomWithPlayers> {
  const room = await db().room.findUnique({ where: { code: code.toUpperCase() }, include: roomInclude });
  if (!room) throw new HttpError(404, "Sala não encontrada.");
  return room;
}

export function onlineSet(room: RoomWithPlayers, now = Date.now()): Set<string> {
  return new Set(room.players.filter((p) => now - p.lastSeenAt.getTime() < ONLINE_WINDOW_MS).map((p) => p.userId));
}

export interface RoomInfo {
  code: string;
  name: string;
  status: "LOBBY" | "PLAYING" | "FINISHED";
  hostId: string;
  maxPlayers: number;
  bots: number;
  /** Dificuldade dos bots (1 a 30). */
  botSkill: number;
  ranked: boolean;
  version: number;
  players: { id: string; username: string; seat: number; online: boolean }[];
}

export interface RoomPayload {
  room: RoomInfo;
  game: GameView | null;
  /** sala de depuração 3D (00000): a mesa em vez do jogo */
  mesa3d?: Mesa3DView;
}

export function roomInfo(room: RoomWithPlayers): RoomInfo {
  const online = onlineSet(room);
  return {
    code: room.code,
    name: room.name,
    status: room.status,
    hostId: room.hostId,
    maxPlayers: room.maxPlayers,
    bots: room.bots,
    botSkill: room.botSkill,
    ranked: room.ranked,
    version: room.version,
    players: room.players.map((p) => ({ id: p.userId, username: p.user.username, seat: p.seat, online: online.has(p.userId) })),
  };
}

export function payloadFor(room: RoomWithPlayers, userId: string): RoomPayload {
  const info = roomInfo(room);
  if (isMesa3D(room.state)) return { room: info, game: null, mesa3d: mesa3dView(room.state, userId) };
  const state = room.state as unknown as GameState | null;
  const online = new Set(info.players.filter((p) => p.online).map((p) => p.id));
  online.add(userId);
  return {
    room: info,
    game: state ? viewFor(state, userId, Date.now(), online) : null,
  };
}

export function assertMember(room: RoomWithPlayers, userId: string) {
  if (!room.players.some((p) => p.userId === userId)) throw new HttpError(403, "Você não está nesta sala.");
}

export async function touchPresence(roomId: string, userId: string) {
  await db()
    .roomPlayer.update({ where: { roomId_userId: { roomId, userId } }, data: { lastSeenAt: new Date() } })
    .catch(() => undefined);
}

export async function bumpVersion(roomId: string) {
  await db().room.update({ where: { id: roomId }, data: { version: { increment: 1 } } });
}

/** Cria a partida a partir dos jogadores da sala. */
export async function startGame(code: string, userId: string): Promise<RoomWithPlayers> {
  const room = await loadRoom(code);
  if (room.hostId !== userId) throw new HttpError(403, "Só o anfitrião pode iniciar a partida.");
  if (room.status !== "LOBBY") throw new HttpError(400, "A partida já começou.");
  if (room.players.length + room.bots < MIN_PLAYERS)
    throw new HttpError(400, `São necessários pelo menos ${MIN_PLAYERS} jogadores (contando bots).`);
  const state =
    room.code === SALA_DEBUG
      ? await debugState(room)
      : createGame(
          [
            ...room.players.map((p) => ({ id: p.userId, name: p.user.username })),
            ...Array.from({ length: room.bots }, (_, i) => ({ id: `bot-${i + 1}`, name: botName(i), bot: true, skill: room.botSkill })),
          ],
          room.hostId,
          serverCtx(),
        );
  const res = await db().room.updateMany({
    where: { id: room.id, version: room.version, status: "LOBBY" },
    data: { status: "PLAYING", state: state as unknown as Prisma.InputJsonValue, version: { increment: 1 } },
  });
  if (res.count !== 1) throw new HttpError(409, "A sala mudou; tente de novo.");
  return loadRoom(code);
}

/** Fim de partida: rating (ranqueada) ou só o histórico de colocações (mesa comum). */
async function finalizeMatch(roomId: string, state: GameState): Promise<void> {
  await finalizeRanked(roomId, state);
  await finalizeCasual(roomId, state);
}

/**
 * Aplica uma ação ao jogo com controle de concorrência otimista (versão).
 */
export async function performAction(code: string, userId: string, action: Action): Promise<RoomWithPlayers> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const room = await loadRoom(code);
    assertMember(room, userId);
    if (!room.state) throw new HttpError(400, "A partida ainda não começou.");
    if (isMesa3D(room.state)) throw new HttpError(400, "Ação inválida nesta sala.");
    const state = structuredClone(room.state) as unknown as GameState;
    const online = onlineSet(room);
    online.add(userId);
    const offline = new Set(room.players.map((p) => p.userId).filter((id) => !online.has(id)));
    applyAction(state, userId, action, serverCtx(offline));
    const res = await db().room.updateMany({
      where: { id: room.id, version: room.version },
      data: {
        state: state as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
        status: state.phase === "FINISHED" ? "FINISHED" : "PLAYING",
      },
    });
    if (res.count === 1) {
      await touchPresence(room.id, userId);
      if (state.phase === "FINISHED") await finalizeMatch(room.id, state);
      return loadRoom(code);
    }
    await new Promise((r) => setTimeout(r, 20 + Math.random() * 60));
  }
  throw new HttpError(409, "Muitas ações ao mesmo tempo; tente de novo.");
}

/** Processa prazos vencidos (chamado pelo stream de eventos). Ignora conflitos. */
export async function tickRoom(roomId: string, version: number, stateJson: unknown, offline: Set<string>): Promise<boolean> {
  if (isMesa3D(stateJson)) return false;
  const state = structuredClone(stateJson) as GameState;
  const changed = tick(state, serverCtx(offline));
  if (!changed) return false;
  const res = await db().room.updateMany({
    where: { id: roomId, version },
    data: {
      state: state as unknown as Prisma.InputJsonValue,
      version: { increment: 1 },
      status: state.phase === "FINISHED" ? "FINISHED" : "PLAYING",
    },
  });
  if (res.count === 1 && state.phase === "FINISHED") await finalizeMatch(roomId, state);
  return res.count === 1;
}

export function deadlineOf(stateJson: unknown): number | null {
  if (!stateJson || isMesa3D(stateJson)) return null;
  return nextDeadline(stateJson as GameState);
}

/** Deixa um bot agir (chamado pelo stream de eventos). Ignora conflitos de versão. */
export async function botStepRoom(roomId: string, version: number, stateJson: unknown, offline: Set<string>): Promise<boolean> {
  if (isMesa3D(stateJson)) {
    const s = structuredClone(stateJson);
    if (!stepMesa3DBots(s, serverCtx().rng, Date.now())) return false;
    const res = await db().room.updateMany({ where: { id: roomId, version }, data: { state: s as unknown as Prisma.InputJsonValue, version: { increment: 1 } } });
    return res.count === 1;
  }
  const state = structuredClone(stateJson) as GameState;
  const ctx = serverCtx(offline);
  const ticked = tick(state, ctx);
  const acted = stepBots(state, ctx);
  if (!ticked && !acted) return false;
  const res = await db().room.updateMany({
    where: { id: roomId, version },
    data: {
      state: state as unknown as Prisma.InputJsonValue,
      version: { increment: 1 },
      status: state.phase === "FINISHED" ? "FINISHED" : "PLAYING",
    },
  });
  if (res.count === 1 && state.phase === "FINISHED") await finalizeMatch(roomId, state);
  return res.count === 1;
}

export function botInfo(stateJson: unknown): { hasBots: boolean; nextAt: number; finished: boolean } {
  if (isMesa3D(stateJson)) return { hasBots: stateJson.seats.some((p) => p.bot), nextAt: stateJson.botNextAt, finished: false };
  const s = stateJson as GameState | null;
  if (!s) return { hasBots: false, nextAt: 0, finished: false };
  return { hasBots: s.players.some((p) => p.bot), nextAt: s.botNextAt ?? 0, finished: s.phase === "FINISHED" };
}

/** Depois de desistir: o usuário sai da sala; se não sobrou nenhum humano, a sala é apagada. */
export async function leaveAfterSurrender(code: string, userId: string): Promise<{ closed: boolean }> {
  const room = await loadRoom(code);
  const state = room.state as unknown as GameState | null;
  if (state?.closed) {
    await db().room.delete({ where: { id: room.id } });
    return { closed: true };
  }
  await db().roomPlayer.deleteMany({ where: { roomId: room.id, userId } });
  if (room.hostId === userId && state) {
    const newHost = room.players.find((p) => p.userId !== userId);
    if (newHost) await db().room.update({ where: { id: room.id }, data: { hostId: newHost.userId } });
  }
  return { closed: false };
}

/* ------------------------------------------------------------ sala de depuração 3D (00000) */

/** quem sumiu há mais que isto sai da sala de depuração quando outra pessoa chega */
const DEBUG_STALE_MS = 30_000;

/**
 * A sala de depuração 3D existe sempre: quem entra pela primeira vez a cria (e é o anfitrião). Quem sumiu há um
 * tempo sai dela quando alguém chega, e uma partida que ficou sem ninguém volta para a sala de espera.
 */
export async function ensureDebugRoom(userId: string): Promise<void> {
  const room = await db().room.findUnique({ where: { code: SALA_DEBUG }, include: roomInclude });
  if (!room) {
    try {
      await db().room.create({
        data: { code: SALA_DEBUG, name: "Sala 3D", maxPlayers: 6, hostId: userId, players: { create: { userId, seat: 0 } } },
      });
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e;
    }
    return;
  }
  const now = Date.now();
  const stale = (p: RoomWithPlayers["players"][number]) => p.userId !== userId && now - p.lastSeenAt.getTime() > DEBUG_STALE_MS;
  const gone = room.players.filter(stale).map((p) => p.userId);
  const left = room.players.filter((p) => !stale(p));
  const member = room.players.some((p) => p.userId === userId);
  if (room.status !== "LOBBY") {
    // partida com alguém: continua (quem não é dela espera acabar)
    if (member || left.length) return;
    await db().roomPlayer.deleteMany({ where: { roomId: room.id } });
    await db().room.update({
      where: { id: room.id },
      data: { status: "LOBBY", state: Prisma.DbNull, hostId: userId, bots: 0, maxPlayers: 6, version: { increment: 1 } },
    });
    return;
  }
  if (!gone.length) return;
  await db().roomPlayer.deleteMany({ where: { roomId: room.id, userId: { in: gone } } });
  await db().room.update({
    where: { id: room.id },
    data: { ...(gone.includes(room.hostId) ? { hostId: left[0]?.userId ?? userId } : {}), version: { increment: 1 } },
  });
}

/** a mesa da sala de depuração: os jogadores (com o personagem de cada um) e os bots */
async function debugState(room: RoomWithPlayers): Promise<Mesa3DState> {
  const users = await db().user.findMany({ where: { id: { in: room.players.map((p) => p.userId) } }, select: { id: true, avatar: true } });
  const avatar = new Map(users.map((u) => [u.id, decodeAvatar(u.avatar)]));
  return createMesa3D(
    room.players.map((p) => ({ id: p.userId, name: p.user.username, avatar: avatar.get(p.userId) ?? decodeAvatar(null) })),
    Array.from({ length: room.bots }, (_, i) => ({ id: `bot-${i + 1}`, name: botName(i).replace(/^\S+\s/u, "") })),
    serverCtx().rng,
    Date.now(),
  );
}

/** ação na mesa da sala de depuração (jogar, pegar de volta, comprar), com controle de versão */
export async function performMesa3D(code: string, userId: string, action: Mesa3DAction): Promise<RoomWithPlayers> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const room = await loadRoom(code);
    assertMember(room, userId);
    if (!isMesa3D(room.state)) throw new HttpError(400, "A mesa ainda não começou.");
    const state = structuredClone(room.state);
    const err = applyMesa3D(state, userId, action, serverCtx().rng);
    if (err) throw new HttpError(400, err);
    const res = await db().room.updateMany({
      where: { id: room.id, version: room.version },
      data: { state: state as unknown as Prisma.InputJsonValue, version: { increment: 1 } },
    });
    if (res.count === 1) {
      await touchPresence(room.id, userId);
      return loadRoom(code);
    }
    await new Promise((r) => setTimeout(r, 20 + Math.random() * 60));
  }
  throw new HttpError(409, "Muitas ações ao mesmo tempo; tente de novo.");
}

/** sai da mesa da sala de depuração no meio: o lugar fica vazio (os outros veem a pessoa ir embora) */
export async function leaveMesa3D(room: RoomWithPlayers, userId: string): Promise<void> {
  if (!isMesa3D(room.state)) return;
  const state = structuredClone(room.state);
  const seat = state.seats.find((p) => p.id === userId);
  if (!seat) return;
  seat.saiu = true;
  await db().room.updateMany({ where: { id: room.id }, data: { state: state as unknown as Prisma.InputJsonValue, version: { increment: 1 } } });
}
