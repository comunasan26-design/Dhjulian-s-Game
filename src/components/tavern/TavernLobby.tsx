"use client";

import "./tavern.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { engine } from "@/lib/audio/sound";
import { skipNextVeil } from "@/lib/veil";
import { useVeilHold } from "../PageVeil";
import { Icon, TavernDefs, TavernSign, WoodBrassDefs } from "./Art";
import { loadAnim } from "./anim";
import { baked } from "./baked";
import { DiceThrow, throwSrc } from "./DiceThrow";
import { SALA_DEBUG } from "../sala3d/codigo";
import { CreateTableDialog, LetterDialog } from "./Dialogs";
import { Dust } from "./Dust";
import { tavernFonts } from "./fonts";
import { useLeaders, useMe, useRankedQueue, useRooms, useViewport } from "./hooks";
import { Decals, DeckObj, DiceObj, EnvelopeObj, HeroesScroll, Profile, RankedSheet, ResumeStrip, TableArt, WallBoard, WallGrid, type TableObj } from "./Scene";

type Dialog = null | "create" | "letter";
type Tab = "jogar" | "mesas" | "herois";
const TAB_ORDER: Tab[] = ["jogar", "mesas", "herois"];

/** a câmera chega perto do objeto antes de a janela aparecer */
const OPEN_MS = 360;
/** a janela some enquanto a câmera volta */
const CLOSE_MS = 320;
/** a tela escurece antes de trocar de página */
const LEAVE_MS = 420;
/** quanto a câmera aproxima ao abrir uma janela a partir de um objeto */
const ZOOM = 1.9;

/**
 * Lobby em forma de taverna: placa e cartazes das mesas na parede; no tampo da mesa a ranqueada,
 * o Salão dos Heróis e três objetos (baralho = criar mesa, carta = entrar com código, dados = contra bots).
 * No computador a cena é desenhada em 1440x900 e escalada; no celular vira abas embaixo.
 * Transições: a câmera se aproxima do objeto clicado antes da janela abrir e volta ao fechar;
 * ao sair do lobby a tela escurece (cortina) e ao entrar ela clareia.
 */
export function TavernLobby({ username }: { username: string }) {
  const router = useRouter();
  const vp = useViewport();
  const rooms = useRooms();
  const leaders = useLeaders();
  const me = useMe();
  const rq = useRankedQueue();
  // a taverna só aparece com as mesas, o ranking e o rating já carregados
  useVeilHold(!vp || !rooms.loaded || leaders === null || me === null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [closing, setClosing] = useState(false);
  // ponto da tela (x, y) para onde a câmera vai; no celular, (mx, my) é o mesmo ponto dentro da área rolável
  const [focus, setFocus] = useState<{ x: number; y: number; mx: number; my: number } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [throwing, setThrowing] = useState(false);
  const [tab, setTab] = useState<Tab>("jogar");
  const [tabDir, setTabDir] = useState<"" | "l" | "r">("");
  const [wallMsg, setWallMsg] = useState<string | null>(null);
  // celular: objeto da mesa tocado (a animação gravada dele aparece)
  const [playing, setPlaying] = useState<TableObj | null>(null);
  const msgTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const mainRef = useRef<HTMLElement>(null);

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms));
  }, []);
  useEffect(() => {
    router.prefetch("/local");
    const t = timers.current;
    return () => t.forEach(clearTimeout);
  }, [router]);
  // se a página voltar a aparecer (cache do navegador), a cortina não fica fechada
  useLayoutEffect(() => () => setLeaving(false), []);

  /** escurece a tela e troca de página */
  const go = useCallback(
    (href: string) => {
      setLeaving(true);
      later(() => router.push(href), LEAVE_MS);
    },
    [router, later],
  );

  /** só entra na mesa (API); a navegação fica com quem chamou, depois da animação */
  const join = useCallback(async (code: string): Promise<true | string> => {
    const clean = code.trim().toUpperCase();
    // a sala de depuração 3D não existe no servidor
    if (clean === SALA_DEBUG) return true;
    const res = await fetch(`/api/rooms/${clean}/join`, { method: "POST" }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) return data.error ?? "Não foi possível entrar.";
    return true;
  }, []);
  const joinFromWall = useCallback(
    async (code: string) => {
      const r = await join(code);
      if (r === true) {
        go(`/sala/${code.trim().toUpperCase()}`);
        return true;
      }
      setWallMsg(r);
      clearTimeout(msgTimer.current);
      msgTimer.current = setTimeout(() => setWallMsg(null), 5000);
      void rooms.reload();
      return false;
    },
    [join, go, rooms],
  );
  const openRoom = useCallback((code: string) => go(`/sala/${code}`), [go]);
  const enterRoom = useCallback((code: string) => go(`/sala/${code}`), [go]);
  // o cartaz pregado vira a sala de espera no mesmo lugar: troca de página sem escurecer
  const pinnedRoom = useCallback(
    (code: string) => {
      skipNextVeil();
      router.push(`/sala/${code}`);
    },
    [router],
  );
  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    router.replace("/");
    router.refresh();
  }, [router]);

  /** câmera vai até o objeto e, logo depois, a janela abre por cima */
  const openFrom = useCallback(
    (kind: Exclude<Dialog, null>, el?: HTMLElement) => {
      if (dialog) return;
      const r = el?.getBoundingClientRect();
      if (r) {
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const m = mainRef.current;
        const mr = m?.getBoundingClientRect();
        setFocus({ x, y, mx: mr ? x - mr.left : 0, my: mr && m ? y - mr.top + m.scrollTop : 0 });
      }
      later(() => setDialog(kind), OPEN_MS);
    },
    [dialog, later],
  );
  // o cartaz vazio da parede chama sem elemento (ou com o evento): aí abre sem aproximar
  const create = useCallback((el?: unknown) => openFrom("create", el instanceof HTMLElement ? el : undefined), [openFrom]);
  const letter = useCallback((el?: unknown) => openFrom("letter", el instanceof HTMLElement ? el : undefined), [openFrom]);
  const close = useCallback(() => {
    if (closing) return;
    setClosing(true);
    setFocus(null);
    later(() => {
      setDialog(null);
      setClosing(false);
      setPlaying(null);
    }, CLOSE_MS);
  }, [closing, later]);
  const playLocal = useCallback(() => setThrowing(true), []);
  const thrown = useCallback(() => go("/local"), [go]);
  const pickTab = (t: Tab) => {
    if (t === tab) return;
    setTabDir(TAB_ORDER.indexOf(t) > TAB_ORDER.indexOf(tab) ? "r" : "l");
    setTab(t);
    mainRef.current?.scrollTo({ top: 0 });
  };
  // o áudio só pode começar depois de um toque/clique
  const unlock = useCallback(() => engine.unlock(), []);

  const mobile = !!vp && (vp.w < 900 || vp.w / vp.h < 1.1);
  // no celular, as animações gravadas dos objetos já vêm baixadas antes do toque
  useEffect(() => {
    if (!mobile) return;
    const t = setTimeout(() => {
      for (const src of [baked("deck-tap"), baked("env-tap"), throwSrc()]) void loadAnim(src).catch(() => undefined);
    }, 1200);
    return () => clearTimeout(t);
  }, [mobile]);

  if (!vp) return <div className={`tv ${tavernFonts}`} />;

  const wall = { rooms: rooms.open, loaded: rooms.loaded, msg: wallMsg, onJoin: joinFromWall, onOpen: openRoom, onCreate: create, onRefresh: () => void rooms.reload() };
  const dialogs =
    dialog === "create" ? (
      <CreateTableDialog username={username} vp={vp} closing={closing} onClose={close} onCreated={pinnedRoom} />
    ) : dialog === "letter" ? (
      <LetterDialog vp={vp} closing={closing} onClose={close} onJoin={join} onEnter={enterRoom} />
    ) : null;
  const overlays = (count: number) => (
    <>
      <div className="tv-lamp" aria-hidden />
      <div className="tv-shade" aria-hidden />
      <Dust count={count} />
      <div className="tv-vignette" aria-hidden />
      {dialogs}
      {throwing && <DiceThrow vp={vp} onDone={thrown} />}
      <div className={`tv-curtain ${leaving ? "close" : "open"}`} aria-hidden />
    </>
  );
  const blocked = dialog || throwing || leaving ? true : undefined;

  if (!mobile) {
    const s = Math.min(vp.w / 1440, vp.h / 900);
    const ox = (vp.w - 1440 * s) / 2;
    const oy = vp.h - 900 * s;
    // zoom em volta do ponto do objeto: translate(p(1-z) + z*o) scale(z*s)
    const z = focus ? ZOOM : 1;
    const tx = focus ? focus.x * (1 - z) + z * ox : ox;
    const ty = focus ? focus.y * (1 - z) + z * oy : oy;
    return (
      <div className={`tv ${tavernFonts}`} onPointerDown={unlock}>
        <TavernDefs />
        <WoodBrassDefs />
        <div className={`tv-stage ${focus ? "zoomed" : ""}`} style={{ transform: `translate(${tx}px, ${ty}px) scale(${z * s})` }} inert={blocked}>
          <div className="tv-wall" />
          <div className="tv-haze" />
          <div className="tv-signwrap">
            <TavernSign />
          </div>
          <Profile username={username} me={me} onLogout={logout} onRules={() => go("/regras")} onProfile={() => go("/perfil")} />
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
        {overlays(60)}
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
  // no celular a "câmera" é a área rolável: aproxima em volta do objeto tocado
  const mainStyle = focus ? { transformOrigin: `${focus.mx}px ${focus.my}px` } : undefined;
  return (
    <div className={`tv tv-mobile ${tavernFonts}`} onPointerDown={unlock}>
      <TavernDefs />
      <WoodBrassDefs />
      <div className="tv-mtable" />
      <header className="tv-mtop" inert={blocked}>
        <div className="tv-msign" style={{ transform: `scale(${signScale})` }}>
          <TavernSign />
        </div>
        <Profile username={username} me={me} onLogout={logout} onProfile={() => go("/perfil")} compact />
      </header>
      <main ref={mainRef} className={`tv-mbody ${tab} ${focus ? "zoomed" : ""}`} style={mainStyle} inert={blocked}>
        <div key={tab} className={`tv-pane ${tabDir}`}>
          {tab === "jogar" && (
            <>
              <ResumeStrip rooms={rooms.mine} onOpen={openRoom} />
              <RankedSheet me={me} rq={rq} mobile />
              <div className="tv-mobjs">
                <TableArt scale={mScale} playing={playing} />
                <div className="tv-mplane" style={{ transform: `rotateX(34deg) scale(${mScale})` }}>
                  <DeckObj
                    lite
                    onCreate={(el) => {
                      setPlaying("deck");
                      create(el);
                    }}
                    at={[16, 24]}
                  />
                  <EnvelopeObj
                    lite
                    onOpen={(el) => {
                      setPlaying("env");
                      letter(el);
                    }}
                    at={[160, 74]}
                  />
                  <DiceObj
                    lite
                    onPlay={() => {
                      setPlaying("dice");
                      playLocal();
                    }}
                    at={[362, 62]}
                  />
                </div>
              </div>
            </>
          )}
          {tab === "mesas" && <WallGrid {...wall} />}
          {tab === "herois" && <HeroesScroll rows={leaders} me={me} username={username} limit={10} mobile />}
        </div>
      </main>
      <nav className="tv-nav tv-leather" aria-label="Seções do lobby" hidden={!!dialog || throwing}>
        {tabs.map((t) => (
          <button key={t.id} type="button" className={tab === t.id ? "on" : ""} onClick={() => pickTab(t.id)} aria-current={tab === t.id ? "page" : undefined}>
            <span className={`ic ${tab === t.id ? "tv-brass" : ""}`}>
              <Icon name={t.icon} />
              {!!t.badge && <b className="badge">{t.badge}</b>}
            </span>
            {t.label}
          </button>
        ))}
        <Link
          href="/regras"
          onClick={(e) => {
            e.preventDefault();
            go("/regras");
          }}
        >
          <span className="ic">
            <Icon name="book" />
          </span>
          Regras
        </Link>
      </nav>
      {overlays(26)}
    </div>
  );
}
