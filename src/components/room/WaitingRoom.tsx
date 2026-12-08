"use client";

import "../tavern/tavern.css";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { engine } from "@/lib/audio/sound";
import { skillName } from "../SkillSelect";
import { SALA_DEBUG } from "../sala3d/codigo";
import { Icon, PosterEmblem, TavernDefs, Torn, WoodBrassDefs } from "../tavern/Art";
import { hashSeed } from "../tavern/art";
import { Dust } from "../tavern/Dust";
import { tavernFonts } from "../tavern/fonts";
import { useViewport } from "../tavern/hooks";
import type { RoomInfo } from "./types";

/**
 * Sala de espera no estilo da taverna: o próprio cartaz "Procuram-se" pregado na parede.
 * Quem sentou assina o cartaz (os bots também), os canhotos que sobram são os lugares livres e
 * o anfitrião chama bots, ajusta a dificuldade e começa a partida.
 * Vindo do cartaz recém-pregado (arrived), aparece exatamente onde ele estava, sem escurecer a tela.
 */
export function WaitingRoom({
  room,
  meId,
  busy,
  roomCall,
  arrived = false,
}: {
  /** null enquanto a sala carrega */
  room: RoomInfo | null;
  meId: string;
  busy: boolean;
  roomCall: (path: "join" | "leave" | "start" | "kick" | "bots", body?: unknown) => Promise<boolean>;
  arrived?: boolean;
}) {
  const router = useRouter();
  const vp = useViewport();
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const root = (children: React.ReactNode) => (
    <div className={`tv tv-wr ${arrived ? "arrived" : ""} ${tavernFonts}`} onPointerDown={() => engine.unlock()}>
      <TavernDefs />
      <WoodBrassDefs />
      {children}
      <div className="tv-lamp" aria-hidden />
      <Dust count={vp && vp.w < 900 ? 26 : 50} />
      <div className="tv-vignette" aria-hidden />
      <div className={`tv-curtain ${leaving ? "close" : arrived ? "" : "open"}`} aria-hidden />
    </div>
  );
  if (!vp || !room) return root(<div className="tv-modal wallbg" aria-busy="true" />);

  const isHost = room.hostId === meId;
  const host = room.players.find((p) => p.id === room.hostId)?.username ?? "";
  const taken = room.players.length + room.bots;
  const full = taken >= room.maxPlayers;
  // sala de depuração 3D: o anfitrião escolhe quantos lugares (2 a 9); os bots só põem cartas na mesa
  const debug = room.code === SALA_DEBUG;
  const link = `${window.location.origin}/sala/${room.code}`;
  // mesmas medidas do cartaz de criar mesa, para continuar no mesmo lugar
  const W = 480, H = 800;
  const s = Math.min(vp.w / W, (vp.h - 70) / H, 1.25);

  const leave = (fn: () => Promise<void> | void) => {
    setLeaving(true);
    setTimeout(() => void fn(), 420);
  };
  const copy = async () => {
    await navigator.clipboard?.writeText(link).catch(() => undefined);
    engine.sfx("paper");
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return root(
    <>
      <div className="tv-modal wallbg" role="main" aria-label={`Sala de espera da mesa ${room.code}`}>
        <div className="tv-dlgbox" style={{ width: W, height: H, transform: `translate(${(vp.w - W * s) / 2}px, ${Math.max(0, (vp.h - 70 - H * s) / 2)}px) scale(${s})` }}>
          <div className="tv-dlgcol">
            <div className="tv-newposter tv-roomposter">
              <i className="tv-paste" />
              <Torn amp={3} seed={77} className="tv-bill tv-poster">
                <div className="ink">
                  <div className="kick">{debug ? "Mesa 3D" : room.botSkill >= 25 ? "Desafio" : "Procuram-se"}</div>
                  <div className="rule" />
                  <div className="emb">
                    <PosterEmblem kind={hashSeed(room.code)} />
                  </div>
                </div>
                <div className="title">{room.name}</div>
                <div className="by">mesa de {host}</div>
                <div className="row">
                  <span>Lugares</span>
                  {debug && isHost ? (
                    <span className="tv-step">
                      <button type="button" className="tv-brass" disabled={busy || room.maxPlayers <= Math.max(2, taken)} onClick={() => void roomCall("bots", { seats: room.maxPlayers - 1 })} aria-label="Menos lugares">
                        −
                      </button>
                      <span className="val">
                        {taken} de {room.maxPlayers}
                      </span>
                      <button type="button" className="tv-brass" disabled={busy || room.maxPlayers >= 9} onClick={() => void roomCall("bots", { seats: room.maxPlayers + 1 })} aria-label="Mais lugares">
                        +
                      </button>
                    </span>
                  ) : (
                    <span className="val">
                      {taken} de {room.maxPlayers}
                    </span>
                  )}
                </div>
                {!debug && (
                  <div className="row">
                    <span>Bots</span>
                    <span className="val">
                      nv. {room.botSkill} · {skillName(room.botSkill)}
                    </span>
                  </div>
                )}
                {isHost && !debug && (
                  <input
                    type="range"
                    className="tv-range"
                    min={1}
                    max={30}
                    step={1}
                    value={room.botSkill}
                    disabled={busy}
                    onChange={(e) => void roomCall("bots", { skill: Number(e.target.value) })}
                    aria-label="Dificuldade dos bots"
                  />
                )}
                <ul className="tv-signs" aria-label="Quem já sentou">
                  {room.players.map((p) => (
                    <li key={p.id} className={`${p.id === room.hostId ? "host" : ""} ${p.id === meId ? "me" : ""} ${p.online || p.id === meId ? "" : "away"}`}>
                      {p.username}
                      {isHost && p.id !== meId && (
                        <button type="button" className="x" onClick={() => void roomCall("kick", { userId: p.id })} aria-label={`Remover ${p.username}`} title="Remover da mesa">
                          ×
                        </button>
                      )}
                    </li>
                  ))}
                  {Array.from({ length: room.bots }, (_, i) => (
                    <li key={`b${i}`} className="bot">
                      <svg viewBox="0 0 32 32" aria-hidden>
                        <use href="#tv-i-pawn" />
                      </svg>
                      bot {i + 1}
                      {isHost && i === room.bots - 1 && (
                        <button type="button" className="x" disabled={busy} onClick={() => void roomCall("bots", { delta: -1 })} aria-label="Remover um bot" title="Remover um bot">
                          ×
                        </button>
                      )}
                    </li>
                  ))}
                  {isHost && !full && (
                    <li className="add">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          engine.sfx("boneDice");
                          void roomCall("bots", { delta: 1 });
                        }}
                      >
                        + bot
                      </button>
                    </li>
                  )}
                </ul>
                <button type="button" className="tv-codestamp" onClick={() => void copy()} title="Copiar o link de convite">
                  Mesa {room.code}
                </button>
              </Torn>
              <div className="tv-tabs" aria-hidden>
                {Array.from({ length: room.maxPlayers }, (_, i) => (
                  <Torn key={i} amp={2} seed={80 + i} className={`tv-tab tv-bill ${i < taken ? "gone" : ""}`}>
                    {i >= taken && (
                      <>
                        <Icon name="pawn" />
                        <span>sentar</span>
                      </>
                    )}
                  </Torn>
                ))}
              </div>
              <i className="tv-nail" style={{ left: "50%", top: 6, marginLeft: -4 }} />
            </div>
            {isHost ? (
              <button
                type="button"
                className="tv-btn-brass tv-brass tv-pin-btn tv-start-btn"
                disabled={busy || taken < 2}
                onClick={() => {
                  engine.sfx("dice");
                  void roomCall("start");
                }}
                title={taken < 2 ? "Chame alguém ou um bot primeiro" : undefined}
              >
                Começar partida
              </button>
            ) : (
              <p className="tv-waitnote">aguardando o anfitrião começar a partida…</p>
            )}
          </div>
        </div>
      </div>
      <button type="button" className="tv-back tv-btn-icon tv-brass" onClick={() => leave(() => router.push("/lobby"))} aria-label="Voltar à taverna" title="Voltar à taverna (você continua na mesa)">
        <Icon name="back" />
      </button>
      <div className="tv-roombar">
        <span>
          chame os amigos pelo código <b>{room.code}</b>
        </span>
        <button type="button" onClick={() => void copy()}>
          {copied ? "link copiado!" : "copiar convite"}
        </button>
        <button
          type="button"
          onClick={() =>
            leave(async () => {
              if (await roomCall("leave")) router.push("/lobby");
              else setLeaving(false);
            })
          }
        >
          sair da mesa
        </button>
      </div>
    </>,
  );
}
