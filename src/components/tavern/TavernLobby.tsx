"use client";

import "./tavern.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { engine } from "@/lib/audio/sound";
import { Icon, TavernDefs, TavernSign, WoodBrassDefs } from "./Art";
import { CreateTableDialog, LetterDialog } from "./Dialogs";
import { Dust } from "./Dust";
import { tavernFonts } from "./fonts";
import { useLeaders, useMe, useRankedQueue, useRooms, useViewport } from "./hooks";
import { Decals, DeckObj, DiceObj, EnvelopeObj, HeroesScroll, Profile, RankedSheet, ResumeStrip, WallBoard, WallGrid } from "./Scene";

type Dialog = null | "create" | "letter";
type Tab = "jogar" | "mesas" | "herois";

/**
 * Lobby em forma de taverna: placa e cartazes das mesas na parede; no tampo da mesa a ranqueada,
 * o Salão dos Heróis e três objetos (baralho = criar mesa, carta = entrar com código, dados = contra bots).
 * No computador a cena é desenhada em 1440x900 e escalada; no celular vira abas embaixo.
 */
export function TavernLobby({ username }: { username: string }) {
  const router = useRouter();
  const vp = useViewport();
  const rooms = useRooms();
  const leaders = useLeaders();
  const me = useMe();
  const rq = useRankedQueue();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [tab, setTab] = useState<Tab>("jogar");
  const [wallMsg, setWallMsg] = useState<string | null>(null);
  const msgTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    router.prefetch("/local");
  }, [router]);

  const join = useCallback(
    async (code: string): Promise<true | string> => {
      const clean = code.trim().toUpperCase();
      const res = await fetch(`/api/rooms/${clean}/join`, { method: "POST" }).catch(() => null);
      const data = res ? await res.json().catch(() => ({})) : {};
      if (!res?.ok) return data.error ?? "Não foi possível entrar.";
      router.push(`/sala/${clean}`);
      return true;
    },
    [router],
  );
  const joinFromWall = useCallback(
    async (code: string) => {
      const r = await join(code);
      if (r === true) return true;
      setWallMsg(r);
      clearTimeout(msgTimer.current);
      msgTimer.current = setTimeout(() => setWallMsg(null), 5000);
      void rooms.reload();
      return false;
    },
    [join, rooms],
  );
  const openRoom = useCallback((code: string) => router.push(`/sala/${code}`), [router]);
  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    router.replace("/");
    router.refresh();
  }, [router]);
  const create = useCallback(() => setDialog("create"), []);
  const letter = useCallback(() => setDialog("letter"), []);
  const close = useCallback(() => setDialog(null), []);
  const playLocal = useCallback(() => router.push("/local"), [router]);
  // o áudio só pode começar depois de um toque/clique
  const unlock = useCallback(() => engine.unlock(), []);

  if (!vp) return <div className={`tv ${tavernFonts}`} />;

  const mobile = vp.w < 900 || vp.w / vp.h < 1.1;
  const wall = { rooms: rooms.open, loaded: rooms.loaded, msg: wallMsg, onJoin: joinFromWall, onOpen: openRoom, onCreate: create, onRefresh: () => void rooms.reload() };
  const dialogs =
    dialog === "create" ? <CreateTableDialog username={username} vp={vp} onClose={close} /> : dialog === "letter" ? <LetterDialog vp={vp} onClose={close} onJoin={join} /> : null;
  const atmosphere = (count: number) => (
    <>
      <div className="tv-lamp" aria-hidden />
      <div className="tv-shade" aria-hidden />
      <Dust count={count} />
      <div className="tv-vignette" aria-hidden />
    </>
  );

  if (!mobile) {
    const s = Math.min(vp.w / 1440, vp.h / 900);
    const ox = (vp.w - 1440 * s) / 2;
    const oy = vp.h - 900 * s;
    return (
      <div className={`tv ${tavernFonts}`} onPointerDown={unlock}>
        <TavernDefs />
        <WoodBrassDefs />
        <div className="tv-stage" style={{ transform: `translate(${ox}px, ${oy}px) scale(${s})` }} inert={dialog ? true : undefined}>
          <div className="tv-wall" />
          <div className="tv-haze" />
          <div className="tv-signwrap">
            <TavernSign />
          </div>
          <Profile username={username} me={me} onLogout={logout} />
          <div className="tv-wallfx" />
          <WallBoard {...wall} />
          <div className="tv-scene">
            <div className="tv-plane">
              <Decals />
              <ResumeStrip rooms={rooms.mine} onOpen={openRoom} />
              <RankedSheet me={me} rq={rq} />
              <HeroesScroll rows={leaders} me={me} username={username} limit={5} />
              <DeckObj onCreate={create} />
              <EnvelopeObj onOpen={letter} />
              <DiceObj onPlay={playLocal} />
            </div>
          </div>
          <div className="tv-edge" />
        </div>
        {atmosphere(60)}
        {dialogs}
      </div>
    );
  }

  // ---------------------------------------------------------------- celular
  const signScale = Math.max(0.42, Math.min(0.62, (vp.w - 108) / 530));
  const mScale = Math.min(1.05, (vp.w - 24) / 500);
  const tabs: { id: Tab; label: string; icon: string; badge?: number }[] = [
    { id: "jogar", label: "Jogar", icon: "swords" },
    { id: "mesas", label: "Mesas", icon: "board", badge: rooms.open.length },
    { id: "herois", label: "Heróis", icon: "trophy" },
  ];
  return (
    <div className={`tv tv-mobile ${tavernFonts}`} onPointerDown={unlock}>
      <TavernDefs />
      <WoodBrassDefs />
      <div className="tv-mtable" />
      <header className="tv-mtop" inert={dialog ? true : undefined}>
        <div className="tv-msign" style={{ transform: `scale(${signScale})` }}>
          <TavernSign />
        </div>
        <Profile username={username} me={me} onLogout={logout} compact />
      </header>
      <main className={`tv-mbody ${tab}`} inert={dialog ? true : undefined}>
        {tab === "jogar" && (
          <>
            <ResumeStrip rooms={rooms.mine} onOpen={openRoom} />
            <RankedSheet me={me} rq={rq} mobile />
            <div className="tv-mobjs">
              <div className="tv-mplane" style={{ transform: `rotateX(34deg) scale(${mScale})` }}>
                <DeckObj onCreate={create} at={[16, 24]} />
                <EnvelopeObj onOpen={letter} at={[160, 74]} />
                <DiceObj onPlay={playLocal} at={[362, 62]} />
              </div>
            </div>
          </>
        )}
        {tab === "mesas" && <WallGrid {...wall} />}
        {tab === "herois" && <HeroesScroll rows={leaders} me={me} username={username} limit={10} />}
      </main>
      <nav className="tv-nav tv-leather" aria-label="Seções do lobby" hidden={!!dialog}>
        {tabs.map((t) => (
          <button key={t.id} type="button" className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)} aria-current={tab === t.id ? "page" : undefined}>
            <span className={`ic ${tab === t.id ? "tv-brass" : ""}`}>
              <Icon name={t.icon} />
              {!!t.badge && <b className="badge">{t.badge}</b>}
            </span>
            {t.label}
          </button>
        ))}
        <Link href="/regras">
          <span className="ic">
            <Icon name="book" />
          </span>
          Regras
        </Link>
      </nav>
      {atmosphere(26)}
      {dialogs}
    </div>
  );
}
