import "server-only";
// Perfil: histórico de colocações (ranqueadas + mesas comuns), troca de senha e personagem 3D.
import { cookies } from "next/headers";
import type { GameState } from "@/game/engine";
import { AVATAR_DEFAULT, decodeAvatar, encodeAvatar, type Avatar } from "./avatar";
import { SESSION_COOKIE, hashPassword, hashToken, validatePassword, verifyPassword } from "./auth";
import { db } from "./db";
import { HttpError } from "./http";
import { finalPositions, ratingLabel } from "./rating";

/**
 * Fim de uma partida que não é ranqueada: grava a colocação de cada humano (para o histórico do perfil).
 * Roda uma vez por sala (a marca `resultsAt` é o "pegar a vez").
 */
export async function finalizeCasual(roomId: string, state: GameState): Promise<void> {
  if (state.phase !== "FINISHED") return;
  const claim = await db().room.updateMany({ where: { id: roomId, ranked: false, resultsAt: null }, data: { resultsAt: new Date() } });
  if (claim.count !== 1) return;
  const room = await db().room.findUnique({ where: { id: roomId }, select: { code: true, name: true } });
  if (!room) return;
  const left = state.leftPlayers ?? [];
  const ids = [...state.players.map((p) => p.id), ...left.map((p) => p.id)];
  const bots = state.players.filter((p) => p.bot).length;
  const humans = [...state.players.filter((p) => !p.bot).map((p) => p.id), ...left.map((p) => p.id).filter((id) => !id.startsWith("bot-"))];
  if (!humans.length) return;
  const positions = finalPositions(state, ids);
  const leftSet = new Set(left.map((p) => p.id));
  const existing = await db().user.findMany({ where: { id: { in: humans } }, select: { id: true } });
  await db().casualResult.createMany({
    data: existing.map(({ id }) => ({
      userId: id,
      roomCode: room.code,
      roomName: room.name,
      position: positions.get(id) ?? ids.length,
      players: ids.length,
      bots,
      abandoned: leftSet.has(id),
    })),
  });
}

export interface HistoryRow {
  id: string;
  /** ISO */
  at: string;
  ranked: boolean;
  /** nome da mesa (ranqueada: "Ranqueada") */
  name: string;
  position: number;
  players: number;
  bots: number;
  /** variação de rating (só ranqueada que contou) */
  delta: number | null;
  abandoned: boolean;
}

export interface ProfileData {
  username: string;
  since: string;
  rating: string;
  rankedGames: number;
  avatar: Avatar;
  history: HistoryRow[];
  stats: { games: number; wins: number; podiums: number; avg: number | null };
}

const HISTORY = 40;

export async function loadProfile(userId: string): Promise<ProfileData> {
  const user = await db().user.findUnique({
    where: { id: userId },
    select: { username: true, createdAt: true, rating: true, rankedGames: true, avatar: true },
  });
  if (!user) throw new HttpError(404, "Conta não encontrada.");
  const [ranked, casual, rCount, cCount, rWins, cWins, rPod, cPod, rAvg, cAvg] = await Promise.all([
    db().rankedResult.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: HISTORY,
      include: { match: { select: { players: true, counted: true } } },
    }),
    db().casualResult.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: HISTORY }),
    db().rankedResult.count({ where: { userId } }),
    db().casualResult.count({ where: { userId } }),
    db().rankedResult.count({ where: { userId, position: 1 } }),
    db().casualResult.count({ where: { userId, position: 1 } }),
    db().rankedResult.count({ where: { userId, position: { lte: 3 } } }),
    db().casualResult.count({ where: { userId, position: { lte: 3 } } }),
    db().rankedResult.aggregate({ where: { userId }, _sum: { position: true } }),
    db().casualResult.aggregate({ where: { userId }, _sum: { position: true } }),
  ]);
  const rows: HistoryRow[] = [
    ...ranked.map((r) => {
      const players = Array.isArray(r.match.players) ? (r.match.players as { bot?: boolean }[]) : [];
      return {
        id: r.id,
        at: r.createdAt.toISOString(),
        ranked: true,
        name: "Ranqueada",
        position: r.position,
        players: players.length,
        bots: players.filter((p) => p.bot).length,
        delta: r.match.counted ? Math.round(r.delta) : null,
        abandoned: r.abandoned,
      };
    }),
    ...casual.map((c) => ({
      id: c.id,
      at: c.createdAt.toISOString(),
      ranked: false,
      name: c.roomName,
      position: c.position,
      players: c.players,
      bots: c.bots,
      delta: null,
      abandoned: c.abandoned,
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, HISTORY);
  const games = rCount + cCount;
  const sum = (rAvg._sum.position ?? 0) + (cAvg._sum.position ?? 0);
  return {
    username: user.username,
    since: user.createdAt.toISOString(),
    rating: ratingLabel(user.rating, user.rankedGames),
    rankedGames: user.rankedGames,
    avatar: user.avatar ? decodeAvatar(user.avatar) : AVATAR_DEFAULT,
    history: rows,
    stats: { games, wins: rWins + cWins, podiums: rPod + cPod, avg: games ? sum / games : null },
  };
}

/** Troca a senha (pede a atual) e encerra as outras sessões abertas da conta. */
export async function changePassword(userId: string, current: unknown, next: unknown): Promise<void> {
  if (typeof current !== "string" || !current) throw new HttpError(400, "Informe a senha atual.");
  const bad = validatePassword(next);
  if (bad) throw new HttpError(400, bad);
  const user = await db().user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  if (!user) throw new HttpError(404, "Conta não encontrada.");
  if (!(await verifyPassword(current, user.passwordHash))) throw new HttpError(401, "A senha atual está incorreta.");
  if (current === next) throw new HttpError(400, "A nova senha é igual à atual.");
  await db().user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(next as string) } });
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  await db().session.deleteMany({ where: { userId, ...(token ? { NOT: { tokenHash: hashToken(token) } } : {}) } });
}

export async function saveAvatar(userId: string, a: Avatar): Promise<void> {
  await db().user.update({ where: { id: userId }, data: { avatar: encodeAvatar(a) } });
}
