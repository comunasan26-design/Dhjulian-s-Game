"use client";

import "./tavern.css";
import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { CardBack, Coin, coinName, ScrollKnob, Sinete, TavernDefs, TavernSign, WaxSeal, WoodBrassDefs } from "./Art";
import { metalForRank, sealBox } from "./art";
import { COINS, PAD } from "./baked";
import { DiceThrow, THROW_FACES, THROW_PAD } from "./DiceThrow";
import { tavernFonts } from "./fonts";
import { DeckObj, DiceObj, EnvelopeObj, TABLE_H, TABLE_PAD, TABLE_W } from "./Scene";
import { SIGN_VIEW } from "./signArt";

const noop = () => undefined;
const noSub = () => noop;
/** animações dos eventos do jogo (Lottie) gravadas para o celular */
const LOTTIES = ["combate", "fim", "fuga", "maldicao", "morte", "nivel", "runa", "tesouro", "vitoria"];
/** tamanho em que o jogo mostra as animações dos eventos no celular */
const LOTTIE_PX = 192;
type LottieAnim = { totalFrames: number; frameRate: number; goToAndStop: (v: number, f: boolean) => void; addEventListener: (e: string, f: () => void) => void };
declare global {
  interface Window {
    __lottie?: Record<string, LottieAnim>;
    __start?: (name: string) => void;
  }
}

/** Faixa da mesa do celular com um objeto só, do jeito que aparece no lobby (plano inclinado, escala 1). */
function TableShot({ children }: { children: ReactNode }) {
  return (
    <div className="tv-mobile" style={{ position: "absolute", left: TABLE_PAD, top: TABLE_PAD, width: TABLE_W, height: TABLE_H }}>
      <div className="tv-mobjs">
        <div className="tv-mplane" style={{ transform: "rotateX(34deg) scale(1)" }}>
          {children}
        </div>
      </div>
    </div>
  );
}
const tableFrame: CSSProperties = { position: "relative", width: TABLE_W + 2 * TABLE_PAD, height: TABLE_H + 2 * TABLE_PAD, flex: "none" };

function Lottie({ name }: { name: string }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!el) return;
    let destroy = noop as () => void;
    void Promise.all([import("lottie-web/build/player/lottie_light"), fetch(`/animacoes/${name}.json`).then((r) => r.json())]).then(([mod, data]) => {
      const anim = mod.default.loadAnimation({ container: el, renderer: "svg", loop: false, autoplay: false, animationData: data, rendererSettings: { preserveAspectRatio: "xMidYMid meet" } });
      anim.addEventListener("DOMLoaded", () => {
        window.__lottie = { ...window.__lottie, [name]: anim as unknown as LottieAnim };
      });
      destroy = () => anim.destroy();
    });
    return () => destroy();
  }, [el, name]);
  return <div ref={setEl} data-anim={name} data-dest="public/animacoes" data-scale="0.6" data-fps="15" data-q="50" style={{ width: LOTTIE_PX, height: LOTTIE_PX, flex: "none" }} />;
}

/** Moldura fotografada: a peça fica deslocada pela folga, para as sombras e fitas caberem na foto. */
function Shot({ name, w, h, pad, q, children }: { name: string; w: number; h: number; pad: number; q?: number; children: ReactNode }) {
  return (
    <div data-bake={name} data-q={q} style={{ position: "relative", width: w + 2 * pad, height: h + 2 * pad, flex: "none" }}>
      <div style={{ position: "absolute", left: pad, top: pad, width: w, height: h }}>{children}</div>
    </div>
  );
}

function SealShot({ name, size, ...o }: { name: string; size: number; icon?: string; text?: string; ribbon?: boolean; plain?: boolean; seed: number }) {
  const b = sealBox(size, o.ribbon), p = size * PAD.seal;
  return (
    <Shot name={name} w={b.width} h={b.height} pad={p}>
      <WaxSeal size={size} {...o} style={{ position: "absolute", left: -b.left, top: -b.top }} />
    </Shot>
  );
}

const sheet: CSSProperties = { position: "static", overflow: "visible", background: "transparent", display: "flex", flexWrap: "wrap", gap: 40, padding: 40, alignItems: "flex-start" };

/** Página /dev/assar: todas as peças desenhadas ao vivo, prontas para a foto. */
export function BakeSheet({ section }: { section: "pecas" | "animacoes" }) {
  const [ready, setReady] = useState(false);
  // animações que dependem de uma troca de classe (transições): o script chama window.__start(nome)
  const [started, setStarted] = useState<Record<string, boolean>>({});
  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    window.__start = (n) => flushSync(() => setStarted((s) => ({ ...s, [n]: true })));
    const lotties = () =>
      new Promise<void>((res) => {
        const iv = setInterval(() => {
          if (section !== "animacoes" || LOTTIES.every((n) => window.__lottie?.[n])) {
            clearInterval(iv);
            res();
          }
        }, 100);
      });
    void document.fonts.ready.then(lotties).then(() => setTimeout(() => setReady(true), 300));
  }, [section]);
  // só no navegador (as peças medem a tela e sorteiam detalhes)
  const mounted = useSyncExternalStore(
    noSub,
    () => true,
    () => false,
  );
  if (!mounted) return null;
  return (
    <div className={`tv ${tavernFonts}`} style={sheet} data-ready={ready || undefined}>
      <TavernDefs />
      <WoodBrassDefs />
      {/* na foto vai só o desenho: posição e sombra continuam no CSS da página */}
      <style>{`nextjs-portal { display: none !important; }
        [data-bake] .tv-knob { position: static !important; filter: none !important; transform: none !important; }
        [data-anim] .tv-throw { background: none; animation: none; overflow: visible; }
        [data-anim] .tv-throw::after, [data-anim] .tv-throw-floor::before, [data-anim] .tv-throw-label { display: none; }`}</style>
      {section === "pecas" && (
        <>
          <Shot name="sign" w={SIGN_VIEW.w} h={SIGN_VIEW.h} pad={PAD.sign} q={86}>
            <TavernSign live />
          </Shot>
          <SealShot name="seal-ranked-plain" size={142} ribbon plain seed={11} />
          <SealShot name="seal-ranked" size={142} icon="tv-i-swords" text="RANQUEADA · DHJULIAN'S GAME ·" ribbon seed={11} />
          <SealShot name="seal-resume" size={56} icon="tv-i-cards" seed={5} />
          <SealShot name="seal-letter-plain" size={150} plain seed={21} />
          {Array.from({ length: COINS }, (_, i) => {
            const n = i + 1, metal = metalForRank(n), p = 44 * PAD.coin;
            return (
              <Shot key={n} name={coinName(n, metal)} w={44} h={44} pad={p}>
                <Coin n={n} metal={metal} size={44} live />
              </Shot>
            );
          })}
          <Shot name="sinete" w={150} h={360} pad={PAD.sinete}>
            <Sinete live />
          </Shot>
          <Shot name="cardback" w={120} h={168} pad={0} q={86}>
            <CardBack live />
          </Shot>
          <div data-bake="obj-deck" style={tableFrame}>
            <TableShot>
              <DeckObj onCreate={noop} at={[16, 24]} />
            </TableShot>
          </div>
          <div data-bake="obj-env" style={tableFrame}>
            <TableShot>
              <EnvelopeObj onOpen={noop} at={[160, 74]} />
            </TableShot>
          </div>
          <div data-bake="obj-dice" style={tableFrame}>
            <TableShot>
              <DiceObj onPlay={noop} at={[362, 62]} />
            </TableShot>
          </div>
          <Shot name="knob" w={54} h={64} pad={PAD.knob}>
            <div style={{ position: "relative", width: 54, height: 64 }}>
              <span style={{ position: "absolute", left: 0, top: 0, width: 54, height: 64 }}>
                <ScrollKnob side="l" live />
              </span>
            </div>
          </Shot>
        </>
      )}
      {section === "animacoes" && (
        <>
          <div data-anim="deck-tap" data-scale="0.6" data-fps="16" data-q="50" style={tableFrame}>
            <TableShot>
              <DeckObj onCreate={noop} at={[16, 24]} extraClass={started["deck-tap"] ? "hot dealing" : ""} />
            </TableShot>
          </div>
          <div data-anim="env-tap" data-scale="0.6" data-fps="16" data-q="50" style={tableFrame}>
            <TableShot>
              <EnvelopeObj onOpen={noop} at={[160, 74]} extraClass={started["env-tap"] ? "hot opening" : ""} />
            </TableShot>
          </div>
          {THROW_FACES.map((f, i) => (
            <div key={i} data-anim={`throw-${i + 1}`} data-scale="0.67" data-fps="16" data-q="50" style={{ position: "relative", width: 620 + 2 * THROW_PAD, height: 700 + 2 * THROW_PAD, flex: "none" }}>
              <div className="tv" style={{ position: "absolute", left: THROW_PAD, top: THROW_PAD, width: 620, height: 700, overflow: "visible", background: "none" }}>
                <DiceThrow vp={{ w: 620, h: 700 }} onDone={noop} faces={f} bake />
              </div>
            </div>
          ))}
          {LOTTIES.map((n) => (
            <Lottie key={n} name={n} />
          ))}
        </>
      )}
    </div>
  );
}
