"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { engine } from "@/lib/audio/sound";
import { PLACEMENT_GAMES } from "@/lib/rating";
import type { LeaderRow } from "../ranked/Leaderboard";
import { AnimImg } from "./AnimImg";
import { CardBack, Coin, coinName, Die, Icon, PosterEmblem, ScrollKnob, Sinete, Torn, WaxSeal } from "./Art";
import { hashSeed, metalForRank } from "./art";
import { baked, COINS } from "./baked";
import type { Rolo3D, HeroRow } from "./rolo3d";
import type { Selo3D } from "./selo3d";
import { FILL_MS, useHot, useSoundOn, useThrottledSfx, type Me, type RoomRow, type useRankedQueue } from "./hooks";

type Ranked = ReturnType<typeof useRankedQueue>;
const css = (o: Record<string, string | number>) => o as CSSProperties;

/** "?" do rating provisório (antes das partidas de colocação). */
export function Q({ games, self = false }: { games: number; self?: boolean }) {
  const tip = self
    ? `Rating provisório: você jogou ${games} de ${PLACEMENT_GAMES} partidas de colocação.`
    : `Rating provisório: ${games} de ${PLACEMENT_GAMES} partidas de colocação.`;
  return (
    <span className="tv-q" title={tip} aria-label={tip} tabIndex={0}>
      ?
    </span>
  );
}

// ------------------------------------------------------------------ perfil

export function Profile({
  username,
  me,
  onLogout,
  onRules,
  onProfile,
  compact = false,
}: {
  username: string;
  me: Me | null;
  onLogout: () => void;
  /** abre o perfil (clicando no retrato/nome) */
  onProfile?: () => void;
  /** troca de página com a cortina; sem ele o link navega direto */
  onRules?: () => void;
  compact?: boolean;
}) {
  const soundOn = useSoundOn();
  const prov = !!me && me.games < PLACEMENT_GAMES;
  const sound = (
    <button
      type="button"
      className="tv-btn-icon tv-brass"
      onClick={() => engine.setEnabled(!soundOn)}
      aria-label={soundOn ? "Desligar som" : "Ligar som"}
      title={soundOn ? "Desligar som" : "Ligar som"}
    >
      <Icon name={soundOn ? "sound" : "mute"} />
    </button>
  );
  const exit = (
    <button type="button" className="tv-btn-icon tv-brass" onClick={onLogout} aria-label="Sair" title="Sair">
      <Icon name="exit" />
    </button>
  );
  if (compact)
    return (
      <div className="tv-mme tv-leather">
        <button type="button" className="tv-avatar tv-brass" onClick={onProfile} aria-label="Meu perfil" title="Meu perfil">
          {username.slice(0, 1).toUpperCase()}
        </button>
        <div className="r">
          {me ? me.rating : "…"}
          {prov && <Q games={me.games} self />}
          {me?.rank ? ` · #${me.rank}` : ""}
        </div>
        <div className="acts">
          {sound}
          {exit}
        </div>
      </div>
    );
  return (
    <div className="tv-profile tv-leather">
      <button type="button" className="tv-pme" onClick={onProfile} title="Meu perfil">
        <span className="tv-avatar tv-brass" aria-hidden>
          {username.slice(0, 1).toUpperCase()}
        </span>
        <span>
          <span className="tv-pname">{username}</span>
          <span className="tv-prating">
            Rating <b>{me ? me.rating : "…"}</b>
            {prov && <Q games={me.games} self />}
            {me?.rank ? ` · #${me.rank}` : ""}
          </span>
        </span>
      </button>
      <div className="tv-icons">
        {sound}
        <Link
          href="/regras"
          className="tv-btn-icon tv-brass"
          aria-label="Regras e cartas"
          title="Regras e cartas"
          onClick={(e) => {
            if (!onRules) return;
            e.preventDefault();
            onRules();
          }}
        >
          <Icon name="book" />
        </Link>
        {exit}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ cartazes

/** Cartaz de uma mesa aberta: canhotos destacáveis = lugares livres. */
export function Poster({
  room,
  onJoin,
  onOpen,
  className = "",
  style,
}: {
  room: RoomRow;
  onJoin: (code: string) => Promise<boolean>;
  onOpen: (code: string) => void;
  className?: string;
  style?: CSSProperties;
}) {
  const seed = hashSeed(room.code);
  const full = room.players >= room.maxPlayers;
  const tone = full && !room.isMember ? "dim" : room.botSkill >= 25 ? "grey" : "";
  const pin = seed % 3; // 0 = canto dobrado, 1 = prego, 2 = só cola
  const [tearing, setTearing] = useState<number | null>(null);

  const sit = async (i: number) => {
    if (tearing !== null) return;
    setTearing(i);
    engine.sfx("paper");
    const ok = await onJoin(room.code);
    if (!ok) setTimeout(() => setTearing(null), 500);
  };
  const press = () => {
    if (room.isMember) return onOpen(room.code);
    if (full) return;
    const free = room.players;
    void sit(free);
  };

  return (
    <div className={`tv-slot ${className}`} style={style}>
      <i className="tv-paste" />
      <div style={pin === 0 ? { clipPath: "polygon(0 0, calc(100% - 30px) 0, 100% 30px, 100% 100%, 0 100%)" } : undefined}>
        <Torn
          as="button"
          type="button"
          amp={3}
          seed={seed % 50}
          className={`tv-bill tv-poster ${tone}`}
          onClick={press}
          disabled={full && !room.isMember}
          aria-label={room.isMember ? `Voltar à mesa ${room.name}` : full ? `Mesa ${room.name} cheia` : `Sentar na mesa ${room.name}`}
        >
          {seed % 4 === 1 && <i className="tv-stain" style={{ left: -34, bottom: -40, width: 110, height: 110, opacity: 0.6 }} />}
          <div className="ink">
            <div className="kick">{room.botSkill >= 25 ? "Desafio" : "Procuram-se"}</div>
            <div className="rule" />
            <div className="emb">
              <PosterEmblem kind={seed} />
            </div>
            <h4>{room.name}</h4>
            <div className="by">
              mesa de {room.host} · bots nv. {room.botSkill}
            </div>
            <div className="lug">
              {room.players} de {room.maxPlayers} lugares
            </div>
          </div>
          {room.isMember && <div className="mine">Sua mesa</div>}
        </Torn>
        <div className="tv-tabs">
          {Array.from({ length: room.maxPlayers }, (_, i) =>
            i < room.players ? (
              <Torn key={i} amp={2} seed={seed + i} className={`tv-tab tv-bill gone ${tone}`} />
            ) : (
              <Torn
                key={i}
                as="button"
                type="button"
                amp={2}
                seed={seed + i}
                className={`tv-tab tv-bill ${tone} ${tearing === i ? "tearing" : ""}`}
                onClick={() => (room.isMember ? onOpen(room.code) : void sit(i))}
                aria-label={`Sentar na mesa ${room.name}`}
                title="Arrancar e sentar"
              >
                <Icon name="pawn" />
                <span>sentar</span>
              </Torn>
            ),
          )}
        </div>
      </div>
      {pin === 0 && (
        <div className="tv-flap">
          <i />
        </div>
      )}
      {pin === 1 && <i className="tv-nail" style={{ left: "50%", top: 5, marginLeft: -4 }} />}
      {full && !room.isMember && (
        <Torn amp={2} seed={3} className="tv-full">
          <b>Mesa cheia</b>
        </Torn>
      )}
    </div>
  );
}

/** Espaço vazio na parede (cartaz antigo arrancado): giz convidando a criar uma mesa. */
export function EmptySlot({ onCreate, style, className = "" }: { onCreate: () => void; style?: CSSProperties; className?: string }) {
  return (
    <div className={`tv-empty ${className}`} style={style}>
      <div className="tv-residue" style={{ inset: 0 }} />
      <div className="tv-scrap" style={{ left: -2, top: -2, width: 44 }}>
        <Torn amp={5} seed={31} className="tv-bill dim" style={{ height: 22 }} />
      </div>
      <div className="tv-scrap" style={{ right: -2, top: 2, width: 38, transform: "rotate(6deg)" }}>
        <Torn amp={5} seed={33} className="tv-bill grey dim" style={{ height: 30 }} />
      </div>
      <div className="tv-scrap" style={{ left: 2, bottom: -6, width: 30, transform: "rotate(-7deg)" }}>
        <Torn amp={5} seed={35} className="tv-bill dim" style={{ height: 26 }} />
      </div>
      <i className="tv-nail" style={{ left: "45%", top: 2 }} />
      <button type="button" className="tv-chalk" onClick={onCreate} aria-label="Criar uma mesa nova" title="Criar uma mesa nova">
        <svg viewBox="0 0 136 140" preserveAspectRatio="none" style={{ position: "absolute", left: 0, top: -14, width: "100%", height: 140, overflow: "visible" }} aria-hidden>
          <path d="M8 6 L128 4 L130 136 L6 134 Z" fill="none" stroke="rgba(240,234,218,.8)" strokeWidth="2.6" strokeDasharray="9 7" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <div style={{ font: "400 46px/1 var(--f-fell)", marginTop: 8 }}>+</div>
        <div style={{ marginTop: 4 }}>
          Cole aqui
          <br />a sua mesa
        </div>
      </button>
    </div>
  );
}

const SLOTS = [
  { left: 632, top: 98, w: 186, rot: -2.2 },
  { left: 842, top: 102, w: 182, rot: 1.6 },
  { left: 1046, top: 100, w: 180, rot: -1.2 },
];

export interface WallProps {
  rooms: RoomRow[];
  loaded: boolean;
  msg: string | null;
  onJoin: (code: string) => Promise<boolean>;
  onOpen: (code: string) => void;
  onCreate: () => void;
  onRefresh: () => void;
}

function RefreshButton({ onRefresh, style }: { onRefresh: () => void; style?: CSSProperties }) {
  const [n, setN] = useState(0);
  return (
    <button
      key={n}
      type="button"
      className={`tv-refresh tv-btn-icon tv-brass ${n ? "spin" : ""}`}
      style={style}
      onClick={() => {
        setN(n + 1);
        onRefresh();
      }}
      aria-label="Atualizar mesas"
      title="Atualizar mesas"
    >
      <i className="tv-nail" />
      <Icon name="refresh" />
    </button>
  );
}

/** Parede do computador: título pintado, cartazes (3 por vez) e o espaço vazio. */
export function WallBoard({ rooms, loaded, msg, onJoin, onOpen, onCreate, onRefresh }: WallProps) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rooms.length / 3));
  const p = Math.min(page, pages - 1);
  const shown = rooms.slice(p * 3, p * 3 + 3);
  return (
    <>
      <div className="tv-painted">Mesas abertas</div>
      <RefreshButton onRefresh={onRefresh} />
      <div className={`tv-chalk ${msg ? "err" : ""}`} style={{ left: 620, top: 70, fontSize: 17 }} role={msg ? "alert" : undefined}>
        {msg ?? (rooms.length ? "arranque uma tira e sente-se ↓" : "")}
      </div>
      {pages > 1 && (
        <div className="tv-chalk tv-pager" style={{ left: 1262, top: 66 }}>
          <button type="button" onClick={() => setPage(p - 1)} disabled={p === 0} aria-label="Cartazes anteriores">
            ‹
          </button>
          <span>
            {p + 1}/{pages}
          </span>
          <button type="button" onClick={() => setPage(p + 1)} disabled={p >= pages - 1} aria-label="Mais cartazes">
            ›
          </button>
        </div>
      )}
      {shown.map((r, i) => {
        const jitter = ((hashSeed(r.code) % 9) - 4) * 0.25;
        return (
          <Poster
            key={r.code}
            room={r}
            onJoin={onJoin}
            onOpen={onOpen}
            style={{ left: SLOTS[i].left, top: SLOTS[i].top, width: SLOTS[i].w, transform: `rotate(${SLOTS[i].rot + jitter}deg)` }}
          />
        );
      })}
      {loaded && rooms.length === 0 && (
        <div className="tv-chalk" style={{ left: 760, top: 168, fontSize: 24, textAlign: "center" }}>
          Nenhuma mesa aberta esta noite…
          <br />
          <span style={{ fontSize: 19 }}>pregue a primeira ali →</span>
        </div>
      )}
      <EmptySlot onCreate={onCreate} style={{ left: 1254, top: 104, transform: "rotate(1.5deg)" }} />
    </>
  );
}

/** Parede do celular (aba Mesas): todos os cartazes numa grade. */
export function WallGrid({ rooms, loaded, msg, onJoin, onOpen, onCreate, onRefresh }: WallProps) {
  return (
    <div className="tv-mwallarea">
      <div className="tv-mhead">
        <div className="tv-painted">Mesas abertas</div>
        <RefreshButton onRefresh={onRefresh} />
      </div>
      <div className={`tv-chalk tv-mhint ${msg ? "err" : ""}`} role={msg ? "alert" : undefined}>
        {msg ?? (rooms.length ? "arranque uma tira e sente-se ↓" : loaded ? "Nenhuma mesa aberta esta noite… pregue a primeira!" : "")}
      </div>
      <div className="tv-mgrid">
        {rooms.map((r) => (
          <Poster key={r.code} room={r} onJoin={onJoin} onOpen={onOpen} style={{ transform: `rotate(${((hashSeed(r.code) % 9) - 4) * 0.5}deg)` }} />
        ))}
        <EmptySlot onCreate={onCreate} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ tampo da mesa

/** Fita com a partida em andamento (ou sala aguardando) do jogador. */
export function ResumeStrip({ rooms, onOpen }: { rooms: RoomRow[]; onOpen: (code: string) => void }) {
  const [i, setI] = useState(0);
  if (!rooms.length) return null;
  const r = rooms[i % rooms.length];
  return (
    <div className="tv-drop">
      <Torn amp={4} seed={3} className="tv-resume tv-parch nofold">
        <WaxSeal size={56} icon="tv-i-cards" seed={5} baked="seal-resume" />
        <div className="txt">
          {r.status === "PLAYING" ? (
            <>
              <b>Partida em andamento</b> — {r.name}{" "}
              <span>
                · {r.online}/{r.players} online
              </span>
            </>
          ) : (
            <>
              <b>Aguardando jogadores</b> — {r.name}{" "}
              <span>
                · {r.players}/{r.maxPlayers} lugares
              </span>
            </>
          )}
        </div>
        {rooms.length > 1 && (
          <button type="button" className="more" onClick={() => setI(i + 1)} title="Ver suas outras mesas">
            +{rooms.length - 1}
          </button>
        )}
        <button type="button" className="tv-btn-brass tv-brass" onClick={() => onOpen(r.code)}>
          Voltar<span className="long"> à mesa</span> ➜
        </button>
      </Torn>
    </div>
  );
}

function SearchRing({ elapsed }: { elapsed: number }) {
  const r = 82;
  const len = 2 * Math.PI * r;
  const frac = Math.min(1, elapsed / FILL_MS);
  return (
    <svg className="tv-search-ring" viewBox="0 0 174 174" aria-hidden>
      <circle cx="87" cy="87" r={r} fill="none" stroke="rgba(60,30,8,.3)" strokeWidth="3" strokeDasharray="2 6" />
      <circle
        cx="87"
        cy="87"
        r={r}
        fill="none"
        stroke="#7e140d"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray={len}
        strokeDashoffset={len * (1 - frac)}
        transform="rotate(-90 87 87)"
        style={{ transition: "stroke-dashoffset .5s linear" }}
      />
      <g className="spin">
        <circle cx="87" cy="5" r="4.5" fill="#c98f2e" stroke="#4a2e0c" strokeWidth="1" />
      </g>
    </svg>
  );
}

/** o sinete encosta na cera nesse instante do carimbo (30% de 1,25 s) */
const SEAL_IMPACT_MS = 375;
const SEAL_STAMP_MS = 1300;
/** respingos de cera em volta do selo da ranqueada: ângulo (graus), distância e tamanho */
const SEAL_FLECKS: [number, number, number][] = [
  [-24, 64, 5],
  [40, 70, 4],
  [96, 62, 5],
  [150, 68, 3],
  [205, 66, 5],
  [268, 72, 4],
  [320, 64, 4],
];

/**
 * Folha da ranqueada: rating, posição, colocação e o selo de cera que procura partida.
 * O selo fica liso; com o mouse em cima, um sinete aparece por cima dele; ao clicar, o sinete carimba
 * e a marca (espadas e letreiro) aparece na cera. A marca fica enquanto procura partida.
 */
export function RankedSheet({ me, rq, mobile = false }: { me: Me | null; rq: Ranked; mobile?: boolean }) {
  const [stamping, setStamping] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [near, setNear] = useState(false);
  // O sinete fica fora da folha, que é recortada nas bordas rasgadas. No computador vai para a camada plana da
  // cena (acima da parede, em pé) no ponto da tela onde o selo aparece; no celular fica no invólucro da folha.
  const [pt, setPt] = useState<{ x: number; y: number; layer: HTMLElement | null } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const sealRef = useRef<HTMLButtonElement>(null);
  const measure = () => {
    const wrap = wrapRef.current, seal = sealRef.current;
    if (!wrap || !seal) return;
    const stage = mobile ? null : seal.closest<HTMLElement>(".tv-stage");
    let x: number, y: number;
    if (stage) {
      const st = stage.getBoundingClientRect(), r = seal.getBoundingClientRect();
      const k = st.width / stage.offsetWidth || 1;
      x = (r.left + r.width / 2 - st.left) / k;
      y = (r.top + r.height / 2 - st.top) / k;
    } else {
      x = seal.offsetWidth / 2;
      y = seal.offsetHeight / 2;
      for (let el: HTMLElement | null = seal; el && el !== wrap; el = el.offsetParent as HTMLElement | null) {
        x += el.offsetLeft;
        y += el.offsetTop;
      }
    }
    setPt((p) => (p && p.x === x && p.y === y && p.layer === stage ? p : { x, y, layer: stage }));
  };
  const marked = fresh || rq.searching || rq.matched;
  const hover = near && !marked && !stamping;
  // selo e sinete em 3D (modelos do Meshy); sem WebGL fica o desenho 2D
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const selo = useRef<Selo3D | null>(null);
  const [s3d, setS3d] = useState(false);
  const [cpos, setCpos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    measure();
    const f = () => measure();
    window.addEventListener("resize", f);
    void document.fonts?.ready.then(f);
    return () => window.removeEventListener("resize", f);
  }, [me?.rating, me?.games, me?.rank, rq.searching]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!canvas) return;
    let dead = false;
    let made: Selo3D | null = null;
    void import("./selo3d")
      .then(async ({ Selo3D }) => {
        if (dead) return;
        made = new Selo3D(canvas);
        await made.load(getComputedStyle(canvas).getPropertyValue("--tv-cinzel") || "serif");
        if (dead) return;
        selo.current = made;
        setS3d(true);
      })
      .catch((e) => console.warn("selo 3D indisponível:", e));
    return () => {
      dead = true;
      made?.dispose();
      selo.current = null;
      setS3d(false);
    };
  }, [canvas]);
  useEffect(() => {
    const s = selo.current;
    if (!s3d || !s || !pt) return;
    if (pt.layer) {
      const r = s.at(pt.x, pt.y, 142);
      setCpos({ left: r.x, top: r.y });
    } else {
      // celular: o mesmo selo do computador, num ponto qualquer da mesa, desenhado menor
      const VX = 1100, VY = 560, k = 118 / 142;
      const r = s.at(VX, VY, 142, k);
      setCpos({ left: pt.x - (VX - r.x) * k, top: pt.y - (VY - r.y) * k });
    }
  }, [s3d, pt]);
  const first = useRef(true);
  useEffect(() => {
    if (!s3d) return;
    selo.current?.mark(marked, first.current);
    first.current = false;
  }, [s3d, marked]);
  useEffect(() => {
    if (s3d) selo.current?.hover(hover && !rq.matched);
  }, [s3d, hover, rq.matched]);
  const stamp = () => {
    if (stamping || rq.searching || rq.matched) return;
    measure();
    selo.current?.press(() => undefined);
    setStamping(true);
    let started: Promise<unknown> = Promise.resolve();
    setTimeout(() => {
      engine.sfx("stamp");
      setFresh(true);
      started = rq.start();
    }, SEAL_IMPACT_MS);
    setTimeout(() => {
      setStamping(false);
      // a marca recém-carimbada some se não entrou na fila (o selo volta liso)
      void started.finally(() => setFresh(false));
    }, SEAL_STAMP_MS);
  };
  const sinete = (p: { x: number; y: number }) => (
    <span className={`tv-rsin ${hover && !rq.matched ? "hover" : ""} ${stamping ? "stamping" : ""}`} style={{ left: p.x, top: p.y }} aria-hidden>
      <span className="k">
        <Sinete />
      </span>
    </span>
  );
  const layer3d = (p: { x: number; y: number }) => (
    <>
      {!s3d && sinete(p)}
      <canvas ref={setCanvas} className="tv-3d" style={cpos ? { left: cpos.left, top: cpos.top } : { visibility: "hidden" }} aria-hidden />
    </>
  );
  const prov = !!me && me.games < PLACEMENT_GAMES;
  const sec = Math.floor(rq.elapsed / 1000);
  const label = rq.matched ? "Entrando na mesa…" : rq.searching ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}` : "Procurar partida";
  return (
    <div ref={wrapRef} className="tv-drop tv-rwrap">
      <Torn as="section" amp={8} seed={12} className="tv-ranked tv-parch" aria-label="Partida ranqueada">
        <i className="tv-stain" style={{ right: -40, top: -50, width: 170, height: 170, opacity: 0.75 }} />
        <div>
          <div className="tv-kicker">Modo competitivo</div>
          <h2>Ranqueada</h2>
          <p className="desc">Enfrente jogadores do seu nível. Cada vitória sobe seu rating no Salão dos Heróis — bots também valem pontos.</p>
          <div className="tv-stats">
            <div className="tv-stat">
              <small>Rating</small>
              <strong>
                {me ? me.rating : "…"}
                {prov && <Q games={me.games} self />}
              </strong>
            </div>
            <div className="tv-stat">
              <small>Posição</small>
              <strong>{me?.rank ? `#${me.rank}` : "—"}</strong>
            </div>
            {me && me.games < PLACEMENT_GAMES ? (
              <div className="tv-stat">
                <small>Colocação</small>
                <strong>
                  {me.games}/{PLACEMENT_GAMES}
                </strong>
                <div className="tv-gems" aria-hidden>
                  {Array.from({ length: PLACEMENT_GAMES }, (_, i) => (
                    <i key={i} className={i < me.games ? "on" : ""} />
                  ))}
                </div>
              </div>
            ) : (
              <div className="tv-stat">
                <small>Partidas</small>
                <strong>{me ? me.games : "…"}</strong>
              </div>
            )}
          </div>
        </div>
        <div className="tv-cta">
          <button
            type="button"
            ref={sealRef}
            className={`seal-btn ${marked ? "marked" : ""} ${stamping ? "stamping" : ""} ${hover ? "hover" : ""} ${s3d ? "is3d" : ""}`}
            onClick={stamp}
            onPointerEnter={(e) => {
              if (e.pointerType !== "mouse") return;
              measure();
              setNear(true);
            }}
            onPointerLeave={(e) => e.pointerType === "mouse" && setNear(false)}
            onFocus={(e) => {
              if (!e.currentTarget.matches(":focus-visible")) return;
              measure();
              setNear(true);
            }}
            onBlur={() => setNear(false)}
            disabled={rq.matched}
            aria-label={rq.searching ? "Procurando partida ranqueada" : "Procurar partida ranqueada"}
            title={rq.searching ? undefined : "Procurar partida ranqueada"}
          >
            {marked ? (
              <WaxSeal key="m" className={fresh ? "fresh" : ""} size={mobile ? 118 : 142} icon="tv-i-swords" text="RANQUEADA · DHJULIAN'S GAME ·" ribbon seed={11} baked="seal-ranked" />
            ) : (
              <WaxSeal key="p" size={mobile ? 118 : 142} ribbon plain seed={11} baked="seal-ranked-plain" />
            )}
            {fresh && (
              <span className="tv-rfx" aria-hidden>
                <i className="tv-puff" />
                {SEAL_FLECKS.map(([a, d, z], i) => (
                  <i key={i} className="tv-fleck" style={css({ "--a": `${a}deg`, "--d": `${d}px`, "--z": `${z}px`, animationDelay: `${i * 12}ms` })} />
                ))}
                <i className="tv-glint" />
              </span>
            )}
            {rq.searching && <SearchRing elapsed={rq.elapsed} />}
            <i className="tv-rsh" aria-hidden />
          </button>
          <div className="tv-cta-label" aria-live="polite">
            {label}
          </div>
          {rq.searching ? (
            <>
              <small>
                {rq.stage}
                <br />
                {rq.q?.online ?? 0} na taverna · {rq.q?.searching ?? 0} na fila ·{" "}
                <button type="button" className="cancel" onClick={() => void rq.cancel()}>
                  cancelar
                </button>
              </small>
            </>
          ) : (
            <small>6 jogadores · bots completam após 1 min</small>
          )}
          {rq.error && (
            <div className="tv-error" role="alert">
              {rq.error}
            </div>
          )}
        </div>
      </Torn>
      {pt && (pt.layer ? createPortal(layer3d(pt), pt.layer) : layer3d(pt))}
    </div>
  );
}

const SCROLL_KEY = "tv-herois-aberto";
const noSub = () => () => {};
/** o jogador deixou o pergaminho fechado da última vez? */
function scrollWasOpen() {
  try {
    return localStorage.getItem(SCROLL_KEY) !== "0";
  } catch {
    return true;
  }
}

/** dá para desenhar em WebGL aqui? (sem isso o lobby fica com os desenhos 2D) */
function hasWebgl() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}
/** computador: centro do rolo de cima no plano da mesa (px, py) e giro em graus, como o .tv-scroll do CSS */
const DESK_TOP: [number, number, number] = [1692, 36, 3];

/**
 * Pergaminho do Salão dos Heróis (ranking com moedas de posição). Em 3D (rolos do Meshy), abre e fecha ao clicar:
 * o rolo de baixo rola pela mesa enrolando o papel. Sem WebGL fica o desenho 2D, sempre aberto.
 */
export function HeroesScroll({ rows, me, username, limit, mobile = false }: { rows: LeaderRow[] | null; me: Me | null; username: string; limit: number; mobile?: boolean }) {
  const top = rows?.slice(0, limit) ?? [];
  const meIn = top.some((r) => r.username === username);
  const extra = !meIn && me?.rank ? me : null;
  const secRef = useRef<HTMLElement>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const rolo = useRef<Rolo3D | null>(null);
  const [r3d, setR3d] = useState<"off" | "loading" | "on" | "failed">("off");
  const [picked, setOpen] = useState<boolean | null>(null);
  const open = useSyncExternalStore(noSub, () => picked ?? scrollWasOpen(), () => picked ?? true);
  const [box, setBox] = useState<{ left: number; top: number; h: number } | null>(null);
  const sfx = useThrottledSfx(400);
  useEffect(() => {
    // computador: o canvas vai para o palco (fora da mesa inclinada), como o sinete
    setStage(mobile ? null : (secRef.current?.closest<HTMLElement>(".tv-stage") ?? null));
    if (hasWebgl()) setR3d("loading");
  }, [mobile]);
  const openRef = useRef(open);
  useLayoutEffect(() => {
    openRef.current = open;
  }, [open]);

  /** posiciona o canvas (o celular usa um tampo mais de frente e escala para a largura da coluna) */
  const layout = useCallback(() => {
    const r = rolo.current, sec = secRef.current;
    if (!r || !sec) return;
    const t = r.tampo;
    if (!mobile) {
      const [px, py, rot] = DESK_TOP;
      r.placeTop(px, py, rot);
      const rect = t.box(px - 300, py - 40, px + 300, py + r.uMax + 46, 70, 6);
      r.setRect(rect, 1, t.local(px, py + r.uMax / 2), 430);
      setBox({ left: rect.x, top: rect.y, h: rect.h });
    } else {
      const px = 1200, py = 330;
      r.placeTop(px, py, 0);
      const rect = t.box(px - 286, py - 36, px + 286, py + r.uMax + 40, 60, 2);
      const k = sec.clientWidth / rect.w;
      r.setRect(rect, k, t.local(px, py + r.uMax / 2), 520);
      setBox({ left: 0, top: 0, h: rect.h * k });
    }
  }, [mobile]);

  useEffect(() => {
    if (!canvas) return;
    let dead = false;
    let made: Rolo3D | null = null;
    void Promise.all([import("./rolo3d"), import("./mesa3d")])
      .then(async ([{ Rolo3D }, { Tampo, DEG }]) => {
        if (dead) return;
        // espaço do título e das linhas (o "você" pode vir a mais)
        const { L, open: o } = Rolo3D.sizes(64 + (limit + 1) * 60 + 10);
        made = new Rolo3D(canvas, new Tampo((mobile ? 24 : 40) * DEG), L, o);
        await made.load();
        if (dead) return;
        made.setOpen(openRef.current, true);
        rolo.current = made;
        layout();
        setR3d("on");
      })
      .catch((e) => {
        console.warn("pergaminho 3D indisponível:", e);
        setR3d("failed");
      });
    return () => {
      dead = true;
      made?.dispose();
      rolo.current = null;
    };
  }, [canvas, limit, mobile, layout]);
  useEffect(() => {
    if (r3d !== "on") return;
    window.addEventListener("resize", layout);
    // no celular a largura da coluna muda quando a seção vira 3D (perde a margem lateral)
    const sec = secRef.current;
    let w = sec?.clientWidth ?? 0;
    const ro = mobile && sec && typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          if (sec.clientWidth === w) return;
          w = sec.clientWidth;
          layout();
        })
      : null;
    if (ro && sec) ro.observe(sec);
    return () => {
      window.removeEventListener("resize", layout);
      ro?.disconnect();
    };
  }, [r3d, layout, mobile]);

  // texto do papel: refeito quando o ranking muda
  const [painted, setPainted] = useState(false);
  const rowsKey = JSON.stringify([rows === null ? null : top.map((r) => [r.rank, r.username, r.rating, r.games]), extra && [extra.rank, extra.rating, extra.games], username]);
  useEffect(() => {
    const r = rolo.current;
    if (r3d !== "on" || !r || !canvas) return;
    let dead = false;
    const list: HeroRow[] | null =
      rows === null
        ? null
        : [
            ...top.map((x) => ({ rank: x.rank, username: x.username, rating: x.rating, provisional: x.games < PLACEMENT_GAMES, me: x.username === username })),
            ...(extra?.rank ? [{ rank: extra.rank, username, label: "Você", rating: extra.rating, provisional: extra.games < PLACEMENT_GAMES, me: true }] : []),
          ];
    const cs = getComputedStyle(canvas);
    void import("./rolo3d").then(({ paperTextures, Rolo3D }) =>
      paperTextures(list, r.L, Rolo3D.contentTop(), { title: cs.getPropertyValue("--tv-fraktur") || "serif", text: cs.getPropertyValue("--tv-grenze") || "serif" }, (n) =>
        n <= COINS ? baked(coinName(n, metalForRank(n))) : null,
      ).then(([f, b]) => {
        if (dead) return;
        r.setPaper(f, b);
        setPainted(true);
      }),
    );
    return () => {
      dead = true;
    };
  }, [r3d, rowsKey, canvas]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = () => {
    const next = !open;
    setOpen(next);
    rolo.current?.setOpen(next);
    sfx("paper");
    try {
      localStorage.setItem(SCROLL_KEY, next ? "1" : "0");
    } catch {}
  };
  const on = r3d === "on" && painted;
  const cv = (
    <canvas
      ref={setCanvas}
      className="tv-3d tv-roll3d"
      style={box && on ? { left: box.left, top: box.top } : { left: box?.left ?? 0, top: box?.top ?? 0, visibility: "hidden" }}
      aria-hidden
    />
  );
  return (
    <section
      ref={secRef}
      className={`tv-scroll ${on ? "is3d" : ""} ${on && !open ? "closed" : ""}`}
      aria-label="Salão dos Heróis"
      style={mobile && on && box ? { height: box.h } : undefined}
    >
      <div className="tv-roll top">
        <i className="lap" style={{ top: 31 }} />
        <ScrollKnob side="l" />
        <ScrollKnob side="r" />
      </div>
      <Torn amp={2} seed={40} className="paper tv-parch nofold">
        <i className="tv-stain" style={{ right: 30, bottom: -30, width: 120, height: 120, opacity: 0.55 }} />
        <h5>
          <i />
          <span>
            <b>S</b>alão dos Heróis
          </span>
          <i />
        </h5>
        {rows === null ? (
          <div className="none">…</div>
        ) : top.length === 0 ? (
          <div className="none">
            Nenhum herói ainda.
            <br />
            Vença uma ranqueada e
            <br />
            grave seu nome aqui.
          </div>
        ) : (
          <ul className="tv-heroes">
            {top.map((r) => (
              <li key={r.username} className={r.username === username ? "me" : ""}>
                <Coin n={r.rank} metal={metalForRank(r.rank)} size={44} />
                <span className="nm">{r.username}</span>
                <span className="rt">
                  {r.rating}
                  {r.games < PLACEMENT_GAMES && <Q games={r.games} self={r.username === username} />}
                </span>
              </li>
            ))}
            {extra?.rank && (
              <li className="me">
                <Coin n={extra.rank} metal={metalForRank(extra.rank)} size={44} />
                <span className="nm">Você</span>
                <span className="rt">
                  {extra.rating}
                  {extra.games < PLACEMENT_GAMES && <Q games={extra.games} self />}
                </span>
              </li>
            )}
          </ul>
        )}
      </Torn>
      <div className="tv-roll bot">
        <i className="lap" style={{ top: 9 }} />
        <ScrollKnob side="l" />
        <ScrollKnob side="r" />
      </div>
      {on && (
        <button type="button" className="tv-scroll-tog" onClick={toggle} aria-expanded={open} title={open ? "Enrolar o pergaminho" : "Abrir o Salão dos Heróis"}>
          <span className="tv-sr">{open ? "Enrolar o Salão dos Heróis" : "Abrir o Salão dos Heróis"}</span>
        </button>
      )}
      {(r3d === "loading" || r3d === "on") && (stage ? createPortal(cv, stage) : cv)}
    </section>
  );
}

// ------------------------------------------------------------------ objetos da mesa

interface ObjProps {
  at?: [number, number];
  /** celular: só a área de toque; o desenho vem pronto (TableArt) */
  lite?: boolean;
  /** classes extras (usado ao gravar as animações em /dev/assar) */
  extraClass?: string;
}

/** Folga da foto dos objetos do celular em volta da faixa da mesa (500 x 210). */
export const TABLE_PAD = 60;
export const TABLE_W = 500;
export const TABLE_H = 210;
export type TableObj = "deck" | "env" | "dice";
const TABLE_OBJS: TableObj[] = ["deck", "env", "dice"];

/**
 * Objetos da mesa no celular, já desenhados (npm run assar): baralho, carta e dados parados são imagens, e o
 * toque toca a animação gravada (o baralho dá as cartas, a carta abre). Os dados só saem da mesa: o
 * lançamento aparece de perto (DiceThrow). As áreas de toque continuam nos objetos 3D, sem desenho.
 */
export function TableArt({ scale, playing }: { scale: number; playing: TableObj | null }) {
  const W = TABLE_W + 2 * TABLE_PAD, H = TABLE_H + 2 * TABLE_PAD;
  const box = { left: 0, top: 0, width: W, height: H };
  return (
    <div className="tv-mtableart" style={{ width: W, height: H, marginLeft: -W / 2, top: -TABLE_PAD, transform: `scale(${scale})`, transformOrigin: `${W / 2}px ${TABLE_PAD}px` }} aria-hidden>
      {TABLE_OBJS.map((o) =>
        playing === o && o !== "dice" ? (
          <TapArt key={o} obj={o} box={box} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={o} className={`tv-baked ${playing === o ? "gone" : ""}`} src={baked(`obj-${o}`)} alt="" draggable={false} decoding="async" style={box} />
        ),
      )}
    </div>
  );
}

/** O objeto parado fica até a animação aparecer (sem piscar enquanto ela carrega). */
function TapArt({ obj, box }: { obj: TableObj; box: CSSProperties }) {
  const [on, setOn] = useState(false);
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {!on && <img className="tv-baked" src={baked(`obj-${obj}`)} alt="" draggable={false} style={box} />}
      <AnimImg src={baked(`${obj}-tap`)} className="tv-baked" style={box} fallbackMs={60000} onStart={() => setOn(true)} />
    </>
  );
}

const onKey = (go: (el: HTMLElement) => void) => (e: KeyboardEvent<HTMLElement>) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    go(e.currentTarget);
  }
};

/**
 * Baralho: em destaque as cartas de cima abrem em leque; ao clicar, "dá as cartas" (criar mesa).
 * O destaque é controlado por useHot: a área de toque é fixa e as peças que se mexem não "roubam" o mouse.
 */
export function DeckObj({ onCreate, at = [686, 376], lite = false, extraClass = "" }: ObjProps & { onCreate: (el: HTMLElement) => void }) {
  const [dealing, setDealing] = useState(false);
  const sfx = useThrottledSfx();
  const { hot, props } = useHot<HTMLDivElement>({ minMs: 1000, onStart: () => sfx("cardFan") });
  const go = (el: HTMLElement) => {
    if (dealing) return;
    setDealing(true);
    engine.sfx("flip");
    onCreate(el);
    setTimeout(() => setDealing(false), 1400);
  };
  return (
    <div
      {...props}
      role="button"
      tabIndex={0}
      aria-label="Criar uma mesa"
      title="Criar uma mesa"
      className={`tv-obj tv-deckobj ${hot ? "hot" : ""} ${dealing ? "dealing" : ""} ${extraClass}`}
      style={{ left: at[0], top: at[1], width: 120, height: 168 }}
      onFocus={() => sfx("cardFan")}
      onClick={(e) => go(e.currentTarget)}
      onKeyDown={onKey(go)}
    >
      <i className="hit" />
      {!lite && <DeckArt />}
    </div>
  );
}

function DeckArt() {
  return (
    <>
      <i className="tv-glow" style={{ left: -76, top: -46 }} />
      <i className="tv-shadow3d sh" />
      <div className="tv-box tv-deck" style={css({ left: 0, top: 0, "--w": "120px", "--l": "168px", "--h": "30px", transform: "rotateZ(-9deg)" })}>
        <div className="f top">
          <CardBack />
        </div>
        <div className="f front" style={css({ "--sh": 0.42 })} />
        <div className="f back" style={css({ "--sh": 0.6 })} />
        <div className="f left" style={css({ "--sh": 0.22 })} />
        <div className="f right" style={css({ "--sh": 0.55 })} />
        <div className="tv-card loose">
          <CardBack />
        </div>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="tv-card fan" style={css({ "--i": i })}>
            <CardBack />
          </div>
        ))}
      </div>
    </>
  );
}

/**
 * Carta (envelope): em destaque a aba abre e deita para trás e a folha sobe por cima dela;
 * ao clicar, abre a carta de perto (entrar com código).
 * Camadas, de baixo para cima: fundo interno, folha, bolso da frente, aba (que passa para baixo da folha ao abrir).
 */
export function EnvelopeObj({ onOpen, at = [916, 420], lite = false, extraClass = "" }: ObjProps & { onOpen: (el: HTMLElement) => void }) {
  const [opening, setOpening] = useState(false);
  const sfx = useThrottledSfx();
  const { hot, props } = useHot<HTMLDivElement>({ minMs: 900, onStart: () => sfx("paper") });
  const go = (el: HTMLElement) => {
    if (opening) return;
    setOpening(true);
    engine.sfx("paper");
    onOpen(el);
    setTimeout(() => setOpening(false), 1100);
  };
  return (
    <div
      {...props}
      role="button"
      tabIndex={0}
      aria-label="Entrar numa mesa com o código"
      title="Entrar com código"
      className={`tv-obj tv-envobj ${hot ? "hot" : ""} ${opening ? "opening" : ""} ${extraClass}`}
      style={{ left: at[0], top: at[1], width: 190, height: 126 }}
      onFocus={() => sfx("paper")}
      onClick={(e) => go(e.currentTarget)}
      onKeyDown={onKey(go)}
    >
      <i className="hit" />
      {!lite && <EnvelopeArt />}
    </div>
  );
}

function EnvelopeArt() {
  return (
    <>
      <i className="tv-glow" style={{ left: -46, top: -70 }} />
      <i className="tv-shadow3d sh" />
      <div className="tv-env3d">
        <div className="tv-env-back" />
        <div className="tv-letter">
          <b>Convite</b>
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className="tv-env-front">
          <svg viewBox="0 0 190 126" width="190" height="126" aria-hidden>
            <path d="M0 0 L95 63 L190 0" fill="none" stroke="rgba(50,25,5,.35)" strokeWidth="1" />
            <path d="M0 126 L95 64 L190 126" fill="rgba(255,240,210,.07)" stroke="rgba(50,25,5,.5)" strokeWidth="1" />
            <path d="M1 127.5 L95 65.5 L189 127.5" fill="none" stroke="rgba(0,0,0,.16)" strokeWidth="2" />
            <text x="95" y="98" textAnchor="middle" style={{ fontFamily: "var(--tv-cinzel), Georgia, serif" }} fontWeight="700" fontSize="6.5" letterSpacing="1.2" fill="rgba(60,30,8,.75)">
              REMETENTE
            </text>
            <path d="M60 111 H130" stroke="rgba(60,30,8,.55)" strokeWidth=".8" />
          </svg>
        </div>
        <div className="tv-flap3d">
          <div className="ff">
            <i />
          </div>
          <div className="fb">
            <i />
          </div>
        </div>
      </div>
    </>
  );
}

/** Dois dados de osso: em destaque um pula e o outro gira; ao clicar, são lançados de perto (partida contra bots). */
export function DiceObj({ onPlay, at = [1186, 444], lite = false, extraClass = "" }: ObjProps & { onPlay: (el: HTMLElement) => void }) {
  const [rolling, setRolling] = useState(false);
  const sfx = useThrottledSfx(1400);
  // o pulo dura 1,5 s em laço; ao sair, espera o dado assentar em vez de voltar de repente
  const { hot, props } = useHot<HTMLDivElement>({ minMs: 0, cycle: 1500 });
  // enquanto estão em destaque, os dados chacoalham na mão a cada pulo e batem na mesa ao cair (52% e 74% do laço)
  const tossing = hot && !rolling;
  useEffect(() => {
    if (!tossing) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const loop = (t0: number) => {
      timers.push(setTimeout(() => engine.sfx("dice"), t0));
      timers.push(setTimeout(() => engine.sfx("boneDice"), t0 + 780));
      timers.push(setTimeout(() => engine.sfx("boneDice"), t0 + 1100));
    };
    loop(0);
    const iv = setInterval(() => loop(0), 1500);
    return () => {
      clearInterval(iv);
      timers.forEach(clearTimeout);
    };
  }, [tossing]);
  const go = (el: HTMLElement) => {
    if (rolling) return;
    setRolling(true);
    onPlay(el);
    setTimeout(() => setRolling(false), 4000);
  };
  const size = css({ "--w": "46px", "--l": "46px", "--h": "46px" });
  return (
    <div
      {...props}
      role="button"
      tabIndex={0}
      aria-label="Jogar contra bots"
      title="Jogar contra bots"
      className={`tv-obj tv-diceobj ${tossing ? "hot" : ""} ${rolling ? "rolling" : ""} ${extraClass}`}
      style={{ left: at[0], top: at[1], width: 132, height: 92 }}
      onFocus={() => sfx("boneDice")}
      onClick={(e) => go(e.currentTarget)}
      onKeyDown={onKey(go)}
    >
      <i className="hit" />
      {!lite && (
        <>
          <i className="tv-glow" style={{ left: -66, top: -74 }} />
          <i className="tv-shadow3d sh1" />
          <i className="tv-shadow3d sh2" />
          <Die pips={[5, 3, 2, 1, 6]} className="d1" style={size} />
          <Die pips={[3, 2, 6, 4, 1]} className="d2" style={size} />
        </>
      )}
    </div>
  );
}

/** Manchas no tampo. */
export function Decals() {
  return (
    <div className="tv-decals" aria-hidden>
      <i className="tv-stain" style={{ left: 330, top: 420, width: 170, height: 170, opacity: 0.7, transform: "rotate(30deg)" }} />
      <i className="tv-stain" style={{ left: 1960, top: 200, width: 180, height: 180, opacity: 0.6 }} />
    </div>
  );
}
