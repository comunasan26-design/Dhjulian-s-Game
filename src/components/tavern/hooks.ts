"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { engine, type SfxName } from "@/lib/audio/sound";
import type { LeaderRow } from "../ranked/Leaderboard";

export interface RoomRow {
  code: string;
  name: string;
  status: "LOBBY" | "PLAYING" | "FINISHED";
  host: string;
  players: number;
  online: number;
  maxPlayers: number;
  botSkill: number;
  isMember: boolean;
}

export interface Me {
  rating: number;
  games: number;
  label: string;
  /** posição no ranking (null antes da primeira ranqueada) */
  rank: number | null;
}

/** Salas abertas e as do jogador (atualiza a cada 4 s). */
export function useRooms() {
  const router = useRouter();
  const [open, setOpen] = useState<RoomRow[]>([]);
  const [mine, setMine] = useState<RoomRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    const res = await fetch("/api/rooms", { cache: "no-store" }).catch(() => null);
    if (!res) return;
    if (res.status === 401) {
      router.replace("/");
      return;
    }
    const data = await res.json().catch(() => null);
    if (!data) return;
    setOpen(data.open ?? []);
    setMine(data.mine ?? []);
    setLoaded(true);
  }, [router]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);
  return { open, mine, loaded, reload: load };
}

/** Salão dos Heróis (atualiza a cada 30 s). null = carregando. */
export function useLeaders() {
  const [rows, setRows] = useState<LeaderRow[] | null>(null);
  useEffect(() => {
    const get = () =>
      fetch("/api/ranked/leaderboard", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setRows(d.rows ?? []))
        .catch(() => {});
    void get();
    const t = setInterval(get, 30_000);
    return () => clearInterval(t);
  }, []);
  return rows;
}

/** Rating e posição do jogador. */
export function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    void fetch("/api/ranked/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setMe(d))
      .catch(() => {});
  }, []);
  return me;
}

interface QueueStatus {
  status: "idle" | "searching" | "matched";
  code?: string;
  elapsedMs?: number;
  online: number;
  searching: number;
}

/** Depois desse tempo a sala é completada com bots. */
export const FILL_MS = 60_000;

/** Fila da ranqueada: entrar, cancelar, tempo de busca e o pareamento (consulta a fila a cada 2 s). */
export function useRankedQueue() {
  const router = useRouter();
  const [q, setQ] = useState<QueueStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const searching = q?.status === "searching";
  const matched = q?.status === "matched";

  const handle = useCallback(
    (s: QueueStatus) => {
      setQ(s);
      if (s.status === "matched" && s.code) router.push(`/sala/${s.code}`);
      if (s.status === "searching") {
        const at = Date.now() - (s.elapsedMs ?? 0);
        setStartedAt(at);
        setElapsed(Date.now() - at);
      }
    },
    [router],
  );

  useEffect(() => {
    if (!searching) return;
    const poll = setInterval(async () => {
      const r = await fetch("/api/ranked/queue", { cache: "no-store" }).catch(() => null);
      if (r?.ok) handle(await r.json());
    }, 2000);
    return () => clearInterval(poll);
  }, [searching, handle]);

  useEffect(() => {
    if (!searching) return;
    const tick = setInterval(() => setElapsed(Date.now() - startedAt), 500);
    return () => clearInterval(tick);
  }, [searching, startedAt]);

  // sai da fila se fechar a aba durante a busca
  useEffect(() => {
    if (!searching) return;
    const leave = () => navigator.sendBeacon?.("/api/ranked/queue?sair=1");
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [searching]);

  const start = useCallback(async () => {
    setError(null);
    const r = await fetch("/api/ranked/queue", { method: "POST" }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) return setError(d.error ?? "Não foi possível entrar na fila.");
    handle(d);
  }, [handle]);

  const cancel = useCallback(async () => {
    await fetch("/api/ranked/queue", { method: "DELETE" }).catch(() => null);
    setQ(null);
  }, []);

  const stage = elapsed < 30_000 ? "Procurando rivais do seu nível (±100)" : elapsed < FILL_MS ? "Ampliando a busca (±250)" : "Completando a mesa com bots…";
  return { q, searching, matched, elapsed, stage, error, start, cancel };
}

/** Tamanho da janela (null no servidor e antes de montar, para não divergir na hidratação). */
export function useViewport(): { w: number; h: number } | null {
  const snap = useSyncExternalStore(
    (l) => {
      window.addEventListener("resize", l);
      window.visualViewport?.addEventListener("resize", l);
      return () => {
        window.removeEventListener("resize", l);
        window.visualViewport?.removeEventListener("resize", l);
      };
    },
    () => `${window.innerWidth}x${window.innerHeight}`,
    () => "",
  );
  if (!snap) return null;
  const [w, h] = snap.split("x").map(Number);
  return { w, h };
}

/** Telas de celular (as mesmas em que o lobby vira abas): usam as versões leves, com imagens prontas. */
export const LITE_QUERY = "(max-width: 899px), (max-aspect-ratio: 11/10)";
export function useLite(): boolean {
  return useSyncExternalStore(
    (l) => {
      const m = window.matchMedia(LITE_QUERY);
      m.addEventListener("change", l);
      return () => m.removeEventListener("change", l);
    },
    () => window.matchMedia(LITE_QUERY).matches,
    () => false,
  );
}

/** Som ligado/desligado (reage ao botão de som). */
export function useSoundOn() {
  return useSyncExternalStore(
    (l) => engine.subscribe(l),
    () => engine.enabled,
    () => true,
  );
}

/** Toca um efeito no máximo uma vez a cada `gap` ms (para sons de passar o mouse). */
export function useThrottledSfx(gap = 700) {
  const last = useRef<Record<string, number>>({});
  return useCallback(
    (name: SfxName) => {
      const now = performance.now();
      if (now - (last.current[name] ?? 0) < gap) return;
      last.current[name] = now;
      engine.sfx(name);
    },
    [gap],
  );
}

/**
 * Destaque dos objetos da mesa (baralho, carta, dados).
 * - Mouse: liga ao entrar na área (fixa) do objeto e, ao sair, segura pelo menos `minMs` desde que ligou,
 *   para a animação aparecer inteira numa passada rápida. Com `cycle`, só desliga no fim de um ciclo
 *   da animação em laço (perto do repouso), sem "pular" de volta.
 * - Toque: liga ao encostar o dedo (ou num toque rápido) e fica até tocar em outro lugar, como o :hover
 *   do celular; se o dedo começar a rolar a tela, desliga.
 */
export function useHot<T extends HTMLElement>({ minMs = 650, cycle = 0, onStart }: { minMs?: number; cycle?: number; onStart?: () => void } = {}) {
  const ref = useRef<T>(null);
  const [hot, setHot] = useState(false);
  const st = useRef({ on: false, since: 0, off: undefined as ReturnType<typeof setTimeout> | undefined, touch: undefined as ReturnType<typeof setTimeout> | undefined });
  const startCb = useRef(onStart);
  useEffect(() => {
    startCb.current = onStart;
  }, [onStart]);

  const start = useCallback(() => {
    const s = st.current;
    clearTimeout(s.off);
    if (s.on) return;
    s.on = true;
    s.since = performance.now();
    setHot(true);
    startCb.current?.();
  }, []);
  const stop = useCallback(
    (now = false) => {
      const s = st.current;
      clearTimeout(s.off);
      if (!s.on) return;
      const el = performance.now() - s.since;
      let wait = now ? 0 : Math.max(0, minMs - el);
      if (cycle && !now) {
        const ph = (el % cycle) / cycle;
        if (ph < 0.8) wait = Math.max(wait, (0.8 - ph) * cycle);
      }
      s.off = setTimeout(() => {
        s.on = false;
        setHot(false);
      }, wait);
    },
    [minMs, cycle],
  );

  // no toque, o destaque fica até encostar em outro lugar
  useEffect(() => {
    if (!hot) return;
    const away = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && !ref.current?.contains(e.target as Node)) stop();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [hot, stop]);
  useEffect(() => {
    const s = st.current;
    return () => {
      clearTimeout(s.off);
      clearTimeout(s.touch);
    };
  }, []);

  const isMouse = (e: React.PointerEvent) => e.pointerType === "mouse" || e.pointerType === "pen";
  const props = {
    ref,
    onPointerEnter: (e: React.PointerEvent) => isMouse(e) && start(),
    onPointerLeave: (e: React.PointerEvent) => isMouse(e) && stop(),
    onPointerDown: (e: React.PointerEvent) => {
      if (isMouse(e)) return;
      clearTimeout(st.current.touch);
      st.current.touch = setTimeout(start, 90);
    },
    onPointerUp: (e: React.PointerEvent) => {
      const s = st.current;
      if (isMouse(e) || s.touch === undefined) return;
      clearTimeout(s.touch);
      s.touch = undefined;
      start();
    },
    onPointerCancel: (e: React.PointerEvent) => {
      if (isMouse(e)) return;
      clearTimeout(st.current.touch);
      st.current.touch = undefined;
      stop(true);
    },
  };
  return { hot, props, stop };
}
