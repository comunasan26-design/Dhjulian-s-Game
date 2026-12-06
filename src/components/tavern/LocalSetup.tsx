"use client";

import "./tavern.css";
import Link from "next/link";
import { useState } from "react";
import { engine } from "@/lib/audio/sound";
import { skillName } from "../SkillSelect";
import { Icon, TavernDefs, Torn, WoodBrassDefs } from "./Art";
import { Dust } from "./Dust";
import { tavernFonts } from "./fonts";

const MAX_BOTS = 8;
/** a tela escurece antes de a partida aparecer */
const LEAVE_MS = 420;

interface Saved {
  round: number;
  players: number;
}

/**
 * Preparação da partida contra bots, na mesa da taverna: uma folha com o nome do jogador, os oponentes
 * (peões de cera; toque para escolher quantos) e a dificuldade. Uma partida salva aparece como marcador
 * em cima da folha, com Continuar e Rasgar.
 */
export function LocalSetup({
  saved,
  name,
  onName,
  bots,
  onBots,
  skill,
  onSkill,
  onStart,
  onResume,
  onDiscard,
}: {
  saved: Saved | null;
  name: string;
  onName: (v: string) => void;
  bots: number;
  onBots: (n: number) => void;
  skill: number;
  onSkill: (n: number) => void;
  onStart: () => void;
  onResume: () => void;
  onDiscard: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const leave = (fn: () => void) => {
    if (leaving) return;
    engine.sfx("dice");
    setLeaving(true);
    setTimeout(fn, LEAVE_MS);
  };
  const tier = skill >= 26 ? 5 : skill >= 21 ? 4 : skill >= 16 ? 3 : skill >= 11 ? 2 : skill >= 6 ? 1 : 0;

  return (
    <div className={`tv tv-ls ${tavernFonts}`} onPointerDown={() => engine.unlock()}>
      <TavernDefs />
      <WoodBrassDefs />
      <div className="tv-ls-table" aria-hidden />
      <div className="tv-ls-scroll">
        <div className="tv-ls-col">
          {saved && (
            <div className="tv-ls-saved tv-drop">
              <Torn amp={3} seed={41} className="tv-parch inner">
                <div>
                  <div className="tv-kicker">Partida salva</div>
                  <p>
                    Rodada {saved.round} · {saved.players} jogadores
                  </p>
                </div>
                <div className="acts">
                  <button type="button" className="tv-btn-brass tv-brass go" onClick={() => leave(onResume)}>
                    Continuar
                  </button>
                  <button type="button" className="tear" onClick={() => confirm("Rasgar a partida salva?") && onDiscard()}>
                    rasgar
                  </button>
                </div>
              </Torn>
            </div>
          )}
          <form
            className="tv-drop tv-ls-sheetwrap"
            onSubmit={(e) => {
              e.preventDefault();
              leave(onStart);
            }}
          >
            <Torn amp={7} seed={63} className="tv-parch tv-ls-sheet">
              <i className="tv-stain" style={{ right: -50, top: -40, width: 170, height: 170, opacity: 0.6 }} />
              <div className="tv-kicker">Modo local</div>
              <h1>Contra os bots</h1>
              <p className="desc">Sem conta e sem servidor: a partida roda no seu navegador e fica salva neste aparelho.</p>

              <label className="tv-ls-field">
                <span className="lbl">Seu nome</span>
                <input value={name} maxLength={20} onChange={(e) => onName(e.target.value)} placeholder="Você" autoComplete="off" spellCheck={false} />
              </label>

              <div className="tv-ls-field">
                <span className="lbl">
                  Oponentes <em>{bots === 1 ? "1 bot" : `${bots} bots`}</em>
                </span>
                <div className="tv-ls-pawns" role="radiogroup" aria-label="Quantidade de bots">
                  {Array.from({ length: MAX_BOTS }, (_, i) => (
                    <button
                      key={i}
                      type="button"
                      role="radio"
                      aria-checked={bots === i + 1}
                      aria-label={`${i + 1} ${i ? "bots" : "bot"}`}
                      className={i < bots ? "on" : ""}
                      style={{ animationDelay: `${i * 30}ms` }}
                      onClick={() => {
                        engine.sfx("boneDice");
                        onBots(i + 1);
                      }}
                    >
                      <svg viewBox="0 0 32 32" aria-hidden>
                        <use href="#tv-i-pawn" />
                      </svg>
                    </button>
                  ))}
                </div>
              </div>

              <label className="tv-ls-field">
                <span className="lbl">
                  Dificuldade{" "}
                  <em>
                    nv. {skill} · {skillName(skill)}
                  </em>
                </span>
                <input type="range" className="tv-range" min={1} max={30} step={1} value={skill} onChange={(e) => onSkill(Number(e.target.value))} aria-label="Dificuldade dos bots" />
                <span className="tv-ls-skulls" aria-hidden>
                  {Array.from({ length: 6 }, (_, i) => (
                    <i key={i} className={i <= tier ? "on" : ""} />
                  ))}
                </span>
              </label>

              <button type="submit" className="tv-btn-brass tv-brass tv-ls-start">
                Sentar à mesa
              </button>
            </Torn>
          </form>
        </div>
      </div>
      <div className="tv-lamp" aria-hidden />
      <Dust count={30} />
      <div className="tv-vignette" aria-hidden />
      <Link href="/lobby" className="tv-btn-brass tv-brass tv-ls-back">
        <Icon name="back" /> Taverna
      </Link>
      <div className={`tv-curtain ${leaving ? "close" : "open"}`} aria-hidden />
    </div>
  );
}
