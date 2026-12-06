"use client";

import { useEffect, useRef, useState } from "react";
import { engine } from "@/lib/audio/sound";
import { AnimImg } from "./AnimImg";
import { Pips } from "./Art";
import { baked } from "./baked";
import { useLite } from "./hooks";

type Vp = { w: number; h: number };

/** duração do lançamento até os dados pararem */
const T = 1450;
/** área de desenho (escalada para caber na tela) */
const BOX = { w: 620, h: 700 };
/**
 * Rotação (rotateX, rotateY) que deixa a face v virada para cima, de acordo com a montagem do cubo:
 * 1 em +Z, 6 em −Z, 2 em +X, 5 em −X, 3 em −Y, 4 em +Y (faces opostas somam 7).
 */
const UP: Record<number, [number, number]> = { 1: [0, 0], 6: [0, 180], 2: [0, -90], 5: [0, 90], 3: [-90, 0], 4: [90, 0] };

interface Toss {
  /** posição no tampo (x, y) nos instantes 0, 1º, 2º e 3º quique e fim */
  path: [number, number][];
  /** altura nos instantes de HOP_AT */
  hops: number[];
  /** giro em volta do eixo vertical no fim */
  yaw: number;
  delay: number;
}
const PATH_AT = [0, 0.3, 0.62, 0.82, 1];
const HOP_AT = [0, 0.3, 0.47, 0.62, 0.73, 0.82, 1];
// descendo acelera, subindo freia
const DOWN = "cubic-bezier(.5,0,.9,.5)";
const UPWARD = "cubic-bezier(.1,.5,.5,1)";
const HOP_EASE = [DOWN, UPWARD, DOWN, UPWARD, DOWN, "ease-out", "linear"];
const TOSSES: Toss[] = [
  { path: [[-130, 640], [-104, 220], [-86, 46], [-78, -6], [-74, -26]], hops: [300, 0, 110, 0, 34, 0, 0], yaw: 18, delay: 0 },
  { path: [[150, 680], [124, 250], [98, 78], [90, 34], [86, 18]], hops: [340, 0, 96, 0, 28, 0, 0], yaw: -24, delay: 70 },
];

/**
 * No celular os dados não são montados em 3D: tocam lançamentos gravados (WebP animado, `npm run assar animacoes`),
 * um sorteado por visita. As faces finais de cada gravação:
 */
export const THROW_FACES: [number, number][] = [
  [6, 5],
  [3, 4],
  [1, 2],
  [5, 3],
];
/** folga da gravação em volta da área de desenho (os dados entram por baixo, de fora dela) */
export const THROW_PAD = 120;
let chosen = 0;
/** o lançamento gravado desta visita (o lobby já baixa ele antes do toque) */
export const throwSrc = () => baked(`throw-${(chosen ||= 1 + Math.floor(Math.random() * THROW_FACES.length))}`);

/**
 * Lançamento dos dados de perto (partida contra bots): a câmera "corta" para o tampo, dois dados grandes
 * entram da mão do jogador, quicam três vezes girando e param numa face sorteada; depois a tela escurece.
 * Um toque em qualquer lugar pula a animação.
 */
export function DiceThrow({ vp, onDone, faces, bake = false }: { vp: Vp; onDone: () => void; faces?: [number, number]; bake?: boolean }) {
  const els = useRef<HTMLElement[][]>([]);
  const [settled, setSettled] = useState(false);
  const done = useRef(onDone);
  const skip = useRef<() => void>(() => {});
  const lite = useLite() && !bake;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  /** sons, letreiro e fim, contados a partir do momento em que os dados saem da mão */
  const schedule = (end: () => void) => {
    const at = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));
    engine.sfx("dice");
    at(T * 0.3, () => engine.sfx("boneDice"));
    at(T * 0.62 + 70, () => engine.sfx("boneDice"));
    at(T + 120, () => setSettled(true));
    at(T + 760, end);
  };
  const scheduleRef = useRef(schedule);
  useEffect(() => {
    const t = timers.current;
    return () => t.forEach(clearTimeout);
  }, []);

  useEffect(() => {
    if (lite) return;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      done.current();
    };
    skip.current = end;
    const anims: Animation[] = [];
    TOSSES.forEach((t, i) => {
      const [pos, sh, hop, rot] = els.current[i] ?? [];
      if (!pos || !sh || !hop || !rot) return;
      const v = faces?.[i] ?? 1 + Math.floor(Math.random() * 6);
      const [bx, by] = UP[v];
      const fx = bx + 720, fy = by + 360, a = t.yaw;
      const opts = { duration: T, delay: t.delay, fill: "both" as const };
      anims.push(
        pos.animate(
          t.path.map(([x, y], k) => ({ offset: PATH_AT[k], transform: `translate3d(${x}px, ${y}px, 0)`, easing: k === 0 ? "linear" : "cubic-bezier(.3,.5,.6,1)" })),
          opts,
        ),
        hop.animate(
          t.hops.map((h, k) => ({ offset: HOP_AT[k], transform: `translateZ(${55 + h}px)`, easing: HOP_EASE[k] })),
          opts,
        ),
        // sombra no tampo: maior, mais clara e deslocada (luz do lampião) quanto mais alto o dado
        sh.animate(
          t.hops.map((h, k) => ({
            offset: HOP_AT[k],
            transform: `translate(${h * 0.35}px, ${h * 0.22}px) scale(${1 + h / 260})`,
            opacity: Math.max(0.12, 0.8 - h / 420),
            easing: HOP_EASE[k],
          })),
          opts,
        ),
        // em cada quique o dado cai de chapado numa face (múltiplos de 90°) e termina na face sorteada
        rot.animate(
          [
            { offset: 0, transform: `rotateZ(${a - 220}deg) rotateX(${fx - 580}deg) rotateY(${fy - 385}deg)`, easing: "linear" },
            { offset: 0.3, transform: `rotateZ(${a - 110}deg) rotateX(${fx - 270}deg) rotateY(${fy - 180}deg)`, easing: "cubic-bezier(.25,.5,.5,1)" },
            { offset: 0.62, transform: `rotateZ(${a - 35}deg) rotateX(${fx - 90}deg) rotateY(${fy}deg)`, easing: "cubic-bezier(.25,.5,.5,1)" },
            { offset: 0.82, transform: `rotateZ(${a - 8}deg) rotateX(${fx}deg) rotateY(${fy}deg)`, easing: "ease-out" },
            { offset: 1, transform: `rotateZ(${a}deg) rotateX(${fx}deg) rotateY(${fy}deg)` },
          ],
          opts,
        ),
      );
    });
    if (!bake) scheduleRef.current(end);
    const t = timers.current;
    return () => {
      t.forEach(clearTimeout);
      t.length = 0;
      anims.forEach((x) => x.cancel());
    };
  }, [lite, bake, faces]);

  const s = Math.min(vp.w / BOX.w, vp.h / BOX.h);
  const keep = (i: number, k: number) => (el: HTMLElement | null) => {
    els.current[i] ??= [];
    if (el) els.current[i][k] = el;
  };
  return (
    <div className="tv-throw" onPointerDown={() => skip.current()} role="presentation">
      <div className="tv-throw-box" style={{ width: BOX.w, height: BOX.h, transform: `translate(${(vp.w - BOX.w * s) / 2}px, ${(vp.h - BOX.h * s) / 2}px) scale(${s})` }}>
        <div className="tv-throw-floor">
          {!lite &&
            TOSSES.map((_, i) => (
            <div key={i} className="pos" ref={keep(i, 0)}>
              <i className="sh" ref={keep(i, 1)} />
              <div className="hop" ref={keep(i, 2)}>
                <div className="rot" ref={keep(i, 3)}>
                  <i className="core x" />
                  <i className="core y" />
                  <i className="core z" />
                  {[1, 2, 3, 4, 5, 6].map((v) => (
                    <div key={v} className={`face f${v}`}>
                      <Pips n={v} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
            ))}
        </div>
        {lite && (
          <AnimImg
            src={throwSrc()}
            className="tv-throw-rec"
            style={{ left: -THROW_PAD, top: -THROW_PAD, width: BOX.w + 2 * THROW_PAD, height: BOX.h + 2 * THROW_PAD }}
            fallbackMs={2500}
            onStart={() => {
              let ended = false;
              const end = () => {
                if (ended) return;
                ended = true;
                done.current();
              };
              skip.current = end;
              schedule(end);
            }}
            onDone={() => {
              // só chega aqui se a gravação não carregou a tempo
              if (!timers.current.length) done.current();
            }}
          />
        )}
      </div>
      <div className={`tv-throw-label ${settled ? "on" : ""}`}>Contra os bots…</div>
    </div>
  );
}
