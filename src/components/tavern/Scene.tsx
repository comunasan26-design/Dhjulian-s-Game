"use client";

import Link from "next/link";
import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { engine } from "@/lib/audio/sound";
import { PLACEMENT_GAMES } from "@/lib/rating";
import type { LeaderRow } from "../ranked/Leaderboard";
import { CardBack, Coin, Die, Icon, PosterEmblem, ScrollKnob, Torn, WaxSeal } from "./Art";
import { hashSeed, metalForRank } from "./art";
import { FILL_MS, useSoundOn, useThrottledSfx, type Me, type RoomRow, type useRankedQueue } from "./hooks";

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

export function Profile({ username, me, onLogout, compact = false }: { username: string; me: Me | null; onLogout: () => void; compact?: boolean }) {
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
        <div className="tv-avatar tv-brass" aria-hidden>
          {username.slice(0, 1).toUpperCase()}
        </div>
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
      <div className="tv-avatar tv-brass" aria-hidden>
        {username.slice(0, 1).toUpperCase()}
      </div>
      <div>
        <div className="tv-pname">{username}</div>
        <div className="tv-prating">
          Rating <b>{me ? me.rating : "…"}</b>
          {prov && <Q games={me.games} self />}
          {me?.rank ? ` · #${me.rank}` : ""}
        </div>
      </div>
      <div className="tv-icons">
        {sound}
        <Link href="/regras" className="tv-btn-icon tv-brass" aria-label="Regras e cartas" title="Regras e cartas">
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

/** Restos de um cartaz antigo embaixo da placa (só decoração). */
function OldRemnant() {
  return (
    <>
      <div className="tv-residue" style={{ left: 104, top: 220, width: 214, height: 150, transform: "rotate(2deg)" }} />
      <div
        className="tv-scrap"
        style={{
          left: 104,
          top: 220,
          width: 214,
          transform: "rotate(2deg)",
          clipPath: "polygon(0 0, 100% 0, 99% 22%, 86% 30%, 74% 27%, 66% 44%, 52% 47%, 44% 62%, 30% 60%, 24% 82%, 9% 86%, 4% 100%, 0 100%)",
        }}
      >
        <Torn amp={3} seed={21} className="tv-bill tv-old dim" style={{ height: 150 }}>
          <div className="ink">
            <h6>Procura-se</h6>
            <div style={{ marginTop: 6, font: "700 10px/1 var(--f-cinzel)", letterSpacing: ".3em", color: "#5e1410" }}>VIVO OU MORTO</div>
            <svg width="70" height="60" viewBox="0 0 70 60" style={{ marginTop: 6 }} aria-hidden>
              <circle cx="35" cy="26" r="20" fill="none" stroke="#1c0f07" strokeWidth="3" />
              <path d="M22 22 h8 M40 22 h8 M28 36 q7 5 14 0" stroke="#1c0f07" strokeWidth="3" fill="none" />
            </svg>
          </div>
        </Torn>
      </div>
      <div className="tv-scrap" style={{ left: 390, top: 262, width: 46, transform: "rotate(-8deg)" }}>
        <Torn amp={4} seed={5} className="tv-bill grey dim" style={{ height: 30 }} />
      </div>
      <div className="tv-scrap" style={{ left: 470, top: 300, width: 28, transform: "rotate(14deg)" }}>
        <Torn amp={4} seed={7} className="tv-bill dim" style={{ height: 20 }} />
      </div>
    </>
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
      <OldRemnant />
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
        <WaxSeal size={56} icon="tv-i-cards" seed={5} />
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

/** Folha da ranqueada: rating, posição, colocação e o selo de cera que procura partida. */
export function RankedSheet({ me, rq, mobile = false }: { me: Me | null; rq: Ranked; mobile?: boolean }) {
  const prov = !!me && me.games < PLACEMENT_GAMES;
  const sec = Math.floor(rq.elapsed / 1000);
  const label = rq.matched ? "Entrando na mesa…" : rq.searching ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}` : "Procurar partida";
  return (
    <div className="tv-drop">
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
            className="seal-btn"
            onClick={() => {
              if (rq.searching || rq.matched) return;
              engine.sfx("stamp");
              void rq.start();
            }}
            disabled={rq.matched}
            aria-label={rq.searching ? "Procurando partida ranqueada" : "Procurar partida ranqueada"}
            title={rq.searching ? undefined : "Procurar partida ranqueada"}
          >
            <WaxSeal size={mobile ? 118 : 142} icon="tv-i-swords" text="RANQUEADA · DHJULIAN'S GAME ·" ribbon seed={11} />
            {rq.searching && <SearchRing elapsed={rq.elapsed} />}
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
    </div>
  );
}

/** Pergaminho do Salão dos Heróis (ranking com moedas de posição). */
export function HeroesScroll({ rows, me, username, limit }: { rows: LeaderRow[] | null; me: Me | null; username: string; limit: number }) {
  const top = rows?.slice(0, limit) ?? [];
  const meIn = top.some((r) => r.username === username);
  const extra = !meIn && me?.rank ? me : null;
  return (
    <section className="tv-scroll" aria-label="Salão dos Heróis">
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
    </section>
  );
}

// ------------------------------------------------------------------ objetos da mesa

const onKey = (go: () => void) => (e: KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    go();
  }
};

/** Baralho: ao passar o mouse as cartas de cima abrem em leque; ao clicar, embaralha e "dá as cartas" (criar mesa). */
export function DeckObj({ onCreate, at = [686, 376] }: { onCreate: () => void; at?: [number, number] }) {
  const [dealing, setDealing] = useState(false);
  const sfx = useThrottledSfx();
  const go = () => {
    if (dealing) return;
    setDealing(true);
    engine.sfx("flip");
    setTimeout(() => {
      onCreate();
      setDealing(false);
    }, 480);
  };
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Criar uma mesa"
      title="Criar uma mesa"
      className={`tv-obj tv-deckobj ${dealing ? "dealing" : ""}`}
      style={{ left: at[0], top: at[1], width: 120, height: 168 }}
      onMouseEnter={() => sfx("cardFan")}
      onFocus={() => sfx("cardFan")}
      onClick={go}
      onKeyDown={onKey(go)}
    >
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
    </div>
  );
}

/** Carta (envelope): ao passar o mouse a aba abre e a carta sobe; ao clicar, abre a carta de perto (entrar com código). */
export function EnvelopeObj({ onOpen, at = [916, 420] }: { onOpen: () => void; at?: [number, number] }) {
  const [opening, setOpening] = useState(false);
  const sfx = useThrottledSfx();
  const go = () => {
    if (opening) return;
    setOpening(true);
    engine.sfx("paper");
    setTimeout(() => {
      onOpen();
      setOpening(false);
    }, 420);
  };
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Entrar numa mesa com o código"
      title="Entrar com código"
      className={`tv-obj tv-envobj ${opening ? "opening" : ""}`}
      style={{ left: at[0], top: at[1], width: 190, height: 126 }}
      onMouseEnter={() => sfx("paper")}
      onFocus={() => sfx("paper")}
      onClick={go}
      onKeyDown={onKey(go)}
    >
      <i className="tv-glow" style={{ left: -46, top: -70 }} />
      <i className="tv-shadow3d sh" />
      <div className="tv-env3d">
        <div className="tv-letter">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className="tv-env-body">
          <svg viewBox="0 0 190 126" width="190" height="126" aria-hidden>
            <path d="M0 0 H190 L95 63 Z" fill="#2a0806" />
            <path d="M0 0 H190 L95 63 Z" fill="url(#tv-lin)" />
            <path d="M0 0 L95 63 L190 0" fill="none" stroke="rgba(0,0,0,.5)" strokeWidth="2" />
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
    </div>
  );
}

/** Dois dados de osso: ao passar o mouse chacoalham; ao clicar, rolam pela mesa (partida contra bots). */
export function DiceObj({ onPlay, at = [1186, 444] }: { onPlay: () => void; at?: [number, number] }) {
  const [rolling, setRolling] = useState(false);
  const sfx = useThrottledSfx(1400);
  const go = () => {
    if (rolling) return;
    setRolling(true);
    engine.sfx("dice");
    setTimeout(() => engine.sfx("boneDice"), 380);
    setTimeout(onPlay, 820);
  };
  const size = css({ "--w": "46px", "--l": "46px", "--h": "46px" });
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Jogar contra bots"
      title="Jogar contra bots"
      className={`tv-obj tv-diceobj ${rolling ? "rolling" : ""}`}
      style={{ left: at[0], top: at[1], width: 132, height: 92 }}
      onMouseEnter={() => sfx("boneDice")}
      onFocus={() => sfx("boneDice")}
      onClick={go}
      onKeyDown={onKey(go)}
    >
      <i className="tv-glow" style={{ left: -66, top: -74 }} />
      <i className="tv-shadow3d sh1" />
      <i className="tv-shadow3d sh2" />
      <Die pips={[5, 3, 2, 1, 6]} className="d1" style={size} />
      <Die pips={[3, 2, 6, 4, 1]} className="d2" style={size} />
    </div>
  );
}

/** Manchas e bebida derramada no tampo. */
export function Decals() {
  return (
    <div className="tv-decals" aria-hidden>
      <i className="tv-stain" style={{ left: 330, top: 420, width: 170, height: 170, opacity: 0.7, transform: "rotate(30deg)" }} />
      <i className="tv-stain" style={{ left: 1960, top: 200, width: 180, height: 180, opacity: 0.6 }} />
      <i className="tv-spill" style={{ left: 1440, top: 500, width: 460, height: 285, transform: "rotate(-15deg)" }} />
    </div>
  );
}
