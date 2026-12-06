"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import { coinMarkup, safeId, sealBox, tornPolygon, waxSealMarkup, type Metal, type SealOpts } from "./art";
import { baked, COINS, PAD } from "./baked";
import { SIGN_SUB, SIGN_VIEW, signMarkup } from "./signArt";

/** Imagem assada posicionada dentro da peça (cobre a caixa da peça mais a folga). */
function BakedImg({ name, left, top, width, height }: { name: string; left: number; top: number; width: number; height: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="tv-baked" src={baked(name)} alt="" aria-hidden draggable={false} decoding="async" style={{ left, top, width, height }} />;
}

/** Ícones (sprite) e filtros de tinta, giz e entalhe usados no lobby. Renderizar uma vez. */
export function TavernDefs() {
  return (
    <svg aria-hidden width="0" height="0" style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }}>
      <defs>
        <symbol id="tv-i-swords" viewBox="0 0 64 64">
          <g id="tv-sw">
            <path d="M6 4 L15 6 L43 34 L34 43 L6 15 Z" />
            <path d="M28 47 L32 43 L43 32 L47 28 L52 33 L33 52 Z" />
            <path d="M41 45 L45 41 L54 50 L50 54 Z" />
            <circle cx="55.5" cy="55.5" r="5" />
          </g>
          <use href="#tv-sw" transform="translate(64 0) scale(-1 1)" />
        </symbol>
        <symbol id="tv-i-book" viewBox="0 0 64 64">
          <path d="M6 14 C17 9 26 11 31 16 L31 54 C26 49 17 48 6 52 Z M58 14 C47 9 38 11 33 16 L33 54 C38 49 47 48 58 52 Z" />
        </symbol>
        <symbol id="tv-i-sound" viewBox="0 0 64 64">
          <path d="M8 25 H19 L33 13 V51 L19 39 H8 Z" />
          <path d="M40 23 Q47 32 40 41" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
          <path d="M46 16 Q58 32 46 48" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
        </symbol>
        <symbol id="tv-i-mute" viewBox="0 0 64 64">
          <path d="M8 25 H19 L33 13 V51 L19 39 H8 Z" />
          <path d="M41 24 L57 40 M57 24 L41 40" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
        </symbol>
        <symbol id="tv-i-exit" viewBox="0 0 64 64">
          <path d="M10 8 H38 V20 H32 V14 H16 V50 H32 V44 H38 V56 H10 Z" />
          <path d="M26 29 H44 V21 L58 32 L44 43 V35 H26 Z" />
        </symbol>
        <symbol id="tv-i-pawn" viewBox="0 0 32 32">
          <circle cx="16" cy="8.5" r="5.5" />
          <path d="M7 29 C7 21 10 16.5 16 16.5 C22 16.5 25 21 25 29 Z" />
        </symbol>
        <symbol id="tv-i-refresh" viewBox="0 0 64 64">
          <path d="M32 10 A22 22 0 1 0 53 38 L45 36 A14 14 0 1 1 32 18 L32 27 L46 14 L32 1 Z" />
        </symbol>
        <symbol id="tv-i-trophy" viewBox="0 0 64 64">
          <path d="M18 6 H46 V22 C46 32 40 38 34 39 V46 H42 V54 H22 V46 H30 V39 C24 38 18 32 18 22 Z M14 10 H18 V16 H12 C12 22 15 26 19 27 L20 31 C12 30 7 24 8 10 Z M50 10 H46 V16 H52 C52 22 49 26 45 27 L44 31 C52 30 57 24 56 10 Z" />
        </symbol>
        <symbol id="tv-i-board" viewBox="0 0 64 64">
          <path d="M6 10 H58 V48 H6 Z M12 16 V42 H52 V16 Z" />
          <path d="M18 20 H32 V36 H18 Z M36 22 H48 V34 H36 Z" />
          <path d="M14 48 L10 60 H15 L19 48 Z M50 48 L54 60 H49 L45 48 Z" />
        </symbol>
        <symbol id="tv-i-cards" viewBox="0 0 64 64">
          <path d="M10 14 L30 9 L38 48 L18 53 Z" />
          <path d="M28 8 H50 V50 H40 L32 9 Z" opacity=".75" />
        </symbol>
        <symbol id="tv-i-key" viewBox="0 0 64 64">
          <path d="M22 10 A14 14 0 1 1 21.9 10 Z M22 18 A6 6 0 1 0 22.1 18 Z" fillRule="evenodd" />
          <path d="M30 34 L54 58 L48 62 L44 58 L40 62 L36 58 L40 54 L26 40 Z" />
        </symbol>
        <symbol id="tv-i-back" viewBox="0 0 64 64">
          <path d="M28 14 L8 32 L28 50 V38 H56 V26 H28 Z" />
        </symbol>

        <filter id="tv-ink" x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={3} result="t" />
          <feDisplacementMap in="SourceGraphic" in2="t" scale="1.6" xChannelSelector="R" yChannelSelector="G" result="d" />
          <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves={3} seed={8} result="m" />
          <feColorMatrix in="m" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  7 0 0 0 -1.1" result="ma" />
          <feComposite in="d" in2="ma" operator="in" />
        </filter>
        <filter id="tv-chalk" x="-5%" y="-10%" width="110%" height="120%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="1.2" numOctaves={2} seed={2} result="t" />
          <feDisplacementMap in="SourceGraphic" in2="t" scale="2.6" xChannelSelector="R" yChannelSelector="G" result="d" />
          <feColorMatrix in="t" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  4 0 0 0 -1.3" result="ma" />
          <feComposite in="d" in2="ma" operator="in" />
        </filter>
        <radialGradient id="tv-cbl" cx="50%" cy="45%" r="70%">
          <stop offset="0" stopColor="#4a1c17" />
          <stop offset="1" stopColor="#220a08" />
        </radialGradient>
        <linearGradient id="tv-cbm" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e6c983" />
          <stop offset=".45" stopColor="#9a6a2a" />
          <stop offset="1" stopColor="#4a2e0c" />
        </linearGradient>
        <radialGradient id="tv-wear" cx="50%" cy="50%" r="75%">
          <stop offset=".7" stopColor="#c8b48c" stopOpacity="0" />
          <stop offset="1" stopColor="#c8b48c" stopOpacity=".35" />
        </radialGradient>
        <pattern id="tv-lin" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="7" height="7" fill="#4a0f0c" />
          <path d="M0 0 H7 M0 0 V7" stroke="rgba(210,160,80,.3)" strokeWidth=".7" />
        </pattern>
      </defs>
    </svg>
  );
}

/**
 * Selo de cera (relevo iluminado). O elemento tem o tamanho do disco; fitas e sombra saem para fora.
 * Com `baked`, mostra a imagem pronta com esse nome (o mesmo selo fotografado em /dev/assar).
 */
export function WaxSeal({ size, className = "", style, baked: bake, ...o }: Omit<SealOpts, "id"> & { className?: string; style?: CSSProperties; baked?: string }) {
  const id = safeId(useId());
  const svg = useMemo(() => (bake ? "" : waxSealMarkup({ ...o, id, size }).svg), [bake, id, size, o.icon, o.text, o.ribbon, o.seed, o.color, o.plain]); // eslint-disable-line react-hooks/exhaustive-deps
  if (bake) {
    const b = sealBox(size, o.ribbon), p = size * PAD.seal;
    return (
      <span className={`tv-wax ${className}`} style={{ width: size, height: size, ...style }}>
        <BakedImg name={bake} left={b.left - p} top={b.top - p} width={b.width + 2 * p} height={b.height + 2 * p} />
      </span>
    );
  }
  return <span className={`tv-wax ${className}`} style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

export const coinName = (n: number, metal: Metal) => `coin-${metal}-${n}`;

/** Moeda antiga com a posição no ranking (as primeiras posições vêm assadas). */
export function Coin({ n, metal, size, live = false }: { n: number; metal: Metal; size: number; live?: boolean }) {
  const id = safeId(useId());
  const bake = !live && n <= COINS;
  const svg = useMemo(() => (bake ? "" : coinMarkup(id, n, metal, size)), [bake, id, n, metal, size]);
  if (bake) {
    const p = size * PAD.coin;
    return (
      <span className="tv-coin" style={{ position: "relative", width: size, height: size }}>
        <BakedImg name={coinName(n, metal)} left={-p} top={-p} width={size + 2 * p} height={size + 2 * p} />
      </span>
    );
  }
  return <span className="tv-coin" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/**
 * Papel rasgado: mede o elemento e recorta a borda com um polígono irregular.
 * O recorte é refeito quando o tamanho muda.
 */
export function Torn({
  as: Tag = "div",
  amp = 4,
  seed = 0,
  className = "",
  style,
  children,
  ...rest
}: {
  as?: "div" | "section" | "button" | "li";
  amp?: number;
  seed?: number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
} & Record<string, unknown>) {
  const ref = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let last = "";
    const apply = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      const key = `${w}x${h}`;
      if (!w || !h || key === last) return;
      last = key;
      el.style.clipPath = tornPolygon(w, h, amp, seed);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [amp, seed]);
  const Comp = Tag as "div";
  return (
    <Comp ref={ref as React.Ref<HTMLDivElement>} className={className} style={style} {...rest}>
      {children}
    </Comp>
  );
}

/** Placa pendurada com o nome do jogo (assada; `live` desenha o SVG). */
export function TavernSign({ className = "", live = false }: { className?: string; live?: boolean }) {
  if (!live) {
    const p = PAD.sign;
    return (
      <div className={`tv-sign ${className}`} role="img" aria-label="Dhjulian's Game — Masmorra de Cartas" style={{ position: "relative", width: SIGN_VIEW.w, height: SIGN_VIEW.h }}>
        <BakedImg name="sign" left={-p} top={-p} width={SIGN_VIEW.w + 2 * p} height={SIGN_VIEW.h + 2 * p} />
      </div>
    );
  }
  return <LiveSign className={className} />;
}

function LiveSign({ className }: { className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const svg = useMemo(() => signMarkup(), []);
  useEffect(() => {
    let alive = true;
    const fit = () => {
      const el = ref.current;
      const root = el?.querySelector("svg");
      const title = el?.querySelector<SVGTextElement>("#sg-title");
      const sub = el?.querySelector<SVGTextElement>("#sg-sub");
      if (!el || !root || !title || !sub) return;
      const measure = (t: SVGTextElement) => {
        const m = t.cloneNode(true) as SVGTextElement;
        m.removeAttribute("id");
        m.setAttribute("opacity", "0");
        root.appendChild(m);
        const w = m.getComputedTextLength();
        m.remove();
        return w;
      };
      title.setAttribute("font-size", "60");
      const w = measure(title);
      if (w > 462) title.setAttribute("font-size", ((60 * 462) / w).toFixed(1));
      const sw = measure(sub);
      el.querySelectorAll(".suitL").forEach((g) => g.setAttribute("transform", `translate(${(SIGN_SUB.x - sw / 2 - 20).toFixed(1)} ${SIGN_SUB.y - 5})`));
      el.querySelectorAll(".suitR").forEach((g) => g.setAttribute("transform", `translate(${(SIGN_SUB.x + sw / 2 + 16).toFixed(1)} ${SIGN_SUB.y - 4})`));
    };
    fit();
    void document.fonts?.ready.then(() => alive && fit());
    return () => {
      alive = false;
    };
  }, []);
  return <div ref={ref} className={`tv-sign ${className}`} role="img" aria-label="Dhjulian's Game — Masmorra de Cartas" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Ponta torneada do rolo do pergaminho (assada; a da direita é a mesma espelhada). */
export function ScrollKnob({ side, live = false }: { side: "l" | "r"; live?: boolean }) {
  if (!live)
    // eslint-disable-next-line @next/next/no-img-element
    return <img className={`tv-knob tv-img ${side}`} src={baked("knob")} alt="" aria-hidden draggable={false} decoding="async" />;
  return (
    <svg className={`tv-knob ${side}`} viewBox="-10 -4 54 64" aria-hidden>
      <ellipse cx="-3" cy="28" rx="5" ry="7" fill="url(#tv-wd)" />
      <ellipse cx="4" cy="28" rx="3" ry="11" fill="url(#tv-wd)" />
      <ellipse cx="15" cy="28" rx="11" ry="17" fill="url(#tv-wd)" />
      <rect x="24" y="21" width="10" height="14" fill="url(#tv-wd)" />
      <rect x="28" y="17" width="3.5" height="22" rx="1" fill="url(#tv-bz)" />
      <rect x="34" y="3" width="8" height="50" rx="3" fill="url(#tv-wd)" />
      <path d="M35 5 V51" stroke="rgba(255,210,160,.25)" strokeWidth="1" />
    </svg>
  );
}

/** Gradientes compartilhados (madeira torneada e latão) para as pontas do pergaminho e o sinete. */
export function WoodBrassDefs() {
  return (
    <svg aria-hidden width="0" height="0" style={{ position: "absolute", width: 0, height: 0 }}>
      <defs>
        <linearGradient id="tv-wd" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#140902" />
          <stop offset=".18" stopColor="#6e4019" />
          <stop offset=".3" stopColor="#c88b4f" />
          <stop offset=".42" stopColor="#7a4820" />
          <stop offset=".72" stopColor="#2c1607" />
          <stop offset="1" stopColor="#0b0501" />
        </linearGradient>
        <linearGradient id="tv-bz" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3f2808" />
          <stop offset=".28" stopColor="#e2c784" />
          <stop offset=".5" stopColor="#9a7230" />
          <stop offset="1" stopColor="#2a1904" />
        </linearGradient>
        <linearGradient id="tv-wh" x1="0" x2="1">
          <stop offset="0" stopColor="#140902" />
          <stop offset=".22" stopColor="#6e4019" />
          <stop offset=".34" stopColor="#c88b4f" />
          <stop offset=".48" stopColor="#7a4820" />
          <stop offset=".8" stopColor="#2c1607" />
          <stop offset="1" stopColor="#0b0501" />
        </linearGradient>
        <linearGradient id="tv-br" x1="0" x2="1">
          <stop offset="0" stopColor="#3f2808" />
          <stop offset=".25" stopColor="#e2c784" />
          <stop offset=".38" stopColor="#f4e2ae" />
          <stop offset=".55" stopColor="#9a7230" />
          <stop offset="1" stopColor="#241503" />
        </linearGradient>
        <linearGradient id="tv-fv" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f2eadb" />
          <stop offset=".5" stopColor="#cfc3ad" />
          <stop offset="1" stopColor="#8f8370" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/** Desenhos impressos nos cartazes das mesas (escolhido pelo código da sala). */
export function PosterEmblem({ kind }: { kind: number }) {
  const ink = "#1c0f07";
  switch (kind % 4) {
    case 0:
      return (
        <svg width="86" height="52" viewBox="0 0 100 60" aria-hidden>
          <path fill={ink} d="M5 29 L14 27 C18 21 22 18 26 16 L28 7 L33 14 C42 11 56 9 68 12 C80 15 90 21 94 31 L98 28 L96 35 C96 41 93 45 89 46 L89 56 L82 56 L81 48 C70 50 54 50 45 48 L44 56 L37 56 L36 46 C30 45 24 43 18 40 L6 38 Z" />
          <path d="M34 13 L37 8 L40 12 L43 7 L46 11 L49 6 L52 10 L55 6 L58 10 L61 7 L63 11" stroke={ink} strokeWidth="2.2" fill="none" strokeLinejoin="round" />
          <circle cx="22" cy="26" r="1.8" fill="#d9c49a" />
          <path d="M15 37 Q9 33 12 27" stroke="#e6d6b0" strokeWidth="2.4" fill="none" strokeLinecap="round" />
          <path d="M6 31 v5" stroke="#d9c49a" strokeWidth="1.2" />
        </svg>
      );
    case 1:
      return (
        <svg width="54" height="54" viewBox="0 0 64 64" aria-hidden>
          <use href="#tv-i-swords" fill={ink} />
          <path
            transform="translate(32 31) scale(.74) translate(-32 -30)"
            fill={ink}
            stroke="#d6c7a8"
            strokeWidth="3"
            paintOrder="stroke"
            fillRule="evenodd"
            d="M32 12 C20 12 14 20 14 28 C14 35 18 39 22 40 L22 48 L42 48 L42 40 C46 39 50 35 50 28 C50 20 44 12 32 12 Z M20 28 a5 5 0 1 0 10 0 a5 5 0 1 0 -10 0 Z M34 28 a5 5 0 1 0 10 0 a5 5 0 1 0 -10 0 Z M32 33 L29.5 38.5 L34.5 38.5 Z"
          />
          <path transform="translate(32 31) scale(.74) translate(-32 -30)" d="M27 42 V48 M32 42 V48 M37 42 V48" stroke="#d6c7a8" strokeWidth="2" />
        </svg>
      );
    case 2:
      return (
        <svg width="54" height="54" viewBox="0 0 64 64" aria-hidden>
          <g fill="none" stroke={ink} strokeWidth="2.6" strokeLinejoin="round">
            <path d="M32 4 L56 18 L56 46 L32 60 L8 46 L8 18 Z" />
            <path d="M32 4 L32 18 M56 18 L32 18 M56 18 L50 46 M56 46 L50 46 M32 60 L50 46 M32 60 L14 46 M8 46 L14 46 M8 18 L14 46 M8 18 L32 18" />
          </g>
          <path d="M32 18 L50 46 L14 46 Z" fill={ink} />
          <text x="32" y="41" textAnchor="middle" style={{ fontFamily: "var(--tv-cinzel), Georgia, serif" }} fontWeight="800" fontSize="13" fill="#d6c7a8">
            20
          </text>
        </svg>
      );
    default:
      return (
        <svg width="54" height="54" viewBox="0 0 64 64" aria-hidden>
          <path fill={ink} d="M14 6 H50 C50 22 44 31 35 33 V45 C35 48 40 50 46 51 V57 H18 V51 C24 50 29 48 29 45 V33 C20 31 14 22 14 6 Z" />
          <path d="M19 11 H45" stroke="#d6c7a8" strokeWidth="2" />
          <path d="M22 16 C23 22 26 26 30 27" stroke="#d6c7a8" strokeWidth="1.6" fill="none" />
          <circle cx="32" cy="20" r="3" fill="#d6c7a8" />
        </svg>
      );
  }
}

const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[26, 26], [50, 50], [74, 74]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};
export const Pips = ({ n }: { n: number }) => (
  <>
    {PIPS[n].map(([x, y], i) => (
      <i key={i} className="tv-pip" style={{ left: `${x}%`, top: `${y}%` }} />
    ))}
  </>
);

/** Dado de osso em 3D (faces de cima, frente, direita, esquerda e trás). */
export function Die({ pips, className = "", style }: { pips: [number, number, number, number, number]; className?: string; style?: CSSProperties }) {
  const [top, front, right, left, back] = pips;
  return (
    <div className={`tv-box tv-die ${className}`} style={style}>
      <i className="tv-core" />
      <div className="f top">
        <Pips n={top} />
      </div>
      <div className="f front" style={{ "--sh": 0.38 } as CSSProperties}>
        <Pips n={front} />
      </div>
      <div className="f right" style={{ "--sh": 0.55 } as CSSProperties}>
        <Pips n={right} />
      </div>
      <div className="f left" style={{ "--sh": 0.18 } as CSSProperties}>
        <Pips n={left} />
      </div>
      <div className="f back" style={{ "--sh": 0.6 } as CSSProperties}>
        <Pips n={back} />
      </div>
    </div>
  );
}

/**
 * Sinete de latão com cabo de nogueira torneada. Desenho de 150x360; a face do sinete (onde carimba)
 * fica centrada em (75, 324). Cilindros com reflexo vertical, veios da madeira, sulcos do torno,
 * sombras de contato entre as peças e o chanfro da base.
 */
export function Sinete({ className = "", style, live = false }: { className?: string; style?: CSSProperties; live?: boolean }) {
  const u = safeId(useId());
  if (!live)
    // eslint-disable-next-line @next/next/no-img-element
    return <img className={`tv-img ${className}`} style={{ width: 150, height: 360, ...style }} src={baked("sinete")} alt="" aria-hidden draggable={false} decoding="async" />;
  const g = (n: string) => `url(#${u}${n})`;
  // perfil do cabo (bola, pescoço, pegada torneada) até a virola de latão
  const handle =
    "M75 7 C90 7 100 19 100 34 C100 48 92 57 84 60 C85 66 87 70 92 76 C104 90 110 108 108 128 C106 146 98 158 91 166 L59 166 C52 158 44 146 42 128 C40 108 46 90 58 76 C63 70 65 66 66 60 C58 57 50 48 50 34 C50 19 60 7 75 7 Z";
  const skirt = "M61 222 C63 246 54 268 37 290 L113 290 C96 268 87 246 89 222 Z";
  return (
    <svg className={className} style={style} width="150" height="360" viewBox="0 0 150 360" aria-hidden>
      <defs>
        <linearGradient id={`${u}w`} x1="0" x2="1">
          <stop offset="0" stopColor="#100702" />
          <stop offset=".14" stopColor="#3b1d0a" />
          <stop offset=".3" stopColor="#875226" />
          <stop offset=".37" stopColor="#b57b45" />
          <stop offset=".46" stopColor="#6a3b17" />
          <stop offset=".78" stopColor="#2a1407" />
          <stop offset=".92" stopColor="#3a1e0b" />
          <stop offset="1" stopColor="#0c0602" />
        </linearGradient>
        <radialGradient id={`${u}k`} cx=".36" cy=".3" r=".75">
          <stop offset="0" stopColor="#c98d55" />
          <stop offset=".25" stopColor="#8a5428" />
          <stop offset=".65" stopColor="#3c1e0a" />
          <stop offset="1" stopColor="#120802" />
        </radialGradient>
        <linearGradient id={`${u}b`} x1="0" x2="1">
          <stop offset="0" stopColor="#1e1203" />
          <stop offset=".1" stopColor="#5e3f10" />
          <stop offset=".26" stopColor="#d6b366" />
          <stop offset=".33" stopColor="#fff0bd" />
          <stop offset=".4" stopColor="#d9b462" />
          <stop offset=".58" stopColor="#8a6322" />
          <stop offset=".8" stopColor="#4a3009" />
          <stop offset=".9" stopColor="#6e4d18" />
          <stop offset="1" stopColor="#1a0f02" />
        </linearGradient>
        <linearGradient id={`${u}bt`} x1="0" x2="1">
          <stop offset="0" stopColor="#5a3d10" />
          <stop offset=".35" stopColor="#f6e2a4" />
          <stop offset=".7" stopColor="#b48a3c" />
          <stop offset="1" stopColor="#4a3009" />
        </linearGradient>
        {/* sombra de contato no alto de cada peça (a de cima tampa a luz) */}
        <linearGradient id={`${u}ao`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#000" stopOpacity=".6" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </linearGradient>
        {/* veios: ruído esticado na vertical, só dentro do cabo */}
        <filter id={`${u}grain`} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9 0.018" numOctaves={3} seed={5} />
          <feColorMatrix values="0 0 0 0 0.08  0 0 0 0 0.03  0 0 0 0 0  0 0 0 -2.4 1.45" />
          <feComposite in2="SourceGraphic" operator="in" />
        </filter>
        <filter id={`${u}soft`} x="-50%" y="-10%" width="200%" height="120%">
          <feGaussianBlur stdDeviation="1.6" />
        </filter>
        <clipPath id={`${u}hc`}>
          <path d={handle} />
        </clipPath>
        <clipPath id={`${u}sc`}>
          <path d={skirt} />
        </clipPath>
      </defs>

      {/* cabo de nogueira */}
      <path d={handle} fill={g("w")} />
      <ellipse cx="75" cy="34" rx="25" ry="27" fill={g("k")} />
      <g clipPath={`url(#${u}hc)`}>
        <rect x="40" y="0" width="70" height="170" fill="#000" filter={`url(#${u}grain)`} opacity=".55" />
        {/* sulcos do torno */}
        <path d="M64 61 Q75 65 86 61" stroke="#0d0602" strokeWidth="2.2" fill="none" />
        <path d="M63 64 Q75 68 87 64" stroke="rgba(230,170,110,.35)" strokeWidth="1" fill="none" />
        <path d="M47 100 Q75 108 103 100" stroke="#120802" strokeWidth="1.6" fill="none" opacity=".8" />
        <path d="M47 102.5 Q75 110.5 103 102.5" stroke="rgba(230,170,110,.28)" strokeWidth="1" fill="none" />
        <path d="M50 150 Q75 157 100 150" stroke="#120802" strokeWidth="1.8" fill="none" opacity=".85" />
        <path d="M51 152.5 Q75 159.5 99 152.5" stroke="rgba(230,170,110,.25)" strokeWidth="1" fill="none" />
        {/* brilho do verniz */}
        <path d="M64 18 C59 26 59 40 64 50" stroke="rgba(255,226,180,.55)" strokeWidth="3" fill="none" strokeLinecap="round" filter={`url(#${u}soft)`} />
        <path d="M62 84 C54 100 52 124 57 148" stroke="rgba(255,220,170,.4)" strokeWidth="4" fill="none" strokeLinecap="round" filter={`url(#${u}soft)`} />
      </g>

      {/* virola de latão com serrilhado */}
      <rect x="59" y="163" width="32" height="42" fill={g("b")} />
      <rect x="59" y="163" width="32" height="8" fill={g("ao")} />
      <g stroke="rgba(30,18,3,.55)" strokeWidth=".8">
        {[62, 65, 68, 71, 74, 77, 80, 83, 86, 89].map((x) => (
          <path key={x} d={`M${x} 176 V196`} />
        ))}
      </g>
      <path d="M59 175 H91 M59 197 H91" stroke="#2a1904" strokeWidth="1" />
      <ellipse cx="75" cy="205" rx="16" ry="3.5" fill="#3a2508" />
      {/* colar */}
      <rect x="54" y="205" width="42" height="17" rx="2" fill={g("b")} />
      <rect x="54" y="205" width="42" height="6" fill={g("ao")} />
      <path d="M54 213 H96" stroke="rgba(255,240,190,.45)" strokeWidth="1" />
      <ellipse cx="75" cy="222" rx="21" ry="5" fill="#2e1d05" />

      {/* saia de latão até a base */}
      <path d={skirt} fill={g("b")} />
      <g clipPath={`url(#${u}sc)`}>
        <rect x="30" y="222" width="90" height="14" fill={g("ao")} />
        <path d="M66 228 C64 252 56 270 46 288" stroke="rgba(255,248,215,.75)" strokeWidth="3" fill="none" filter={`url(#${u}soft)`} />
        <path d="M86 230 C88 254 96 272 104 288" stroke="rgba(255,220,150,.22)" strokeWidth="2" fill="none" />
      </g>

      {/* base: chanfro claro em cima, cinta, face escura embaixo */}
      <ellipse cx="75" cy="290" rx="40" ry="11" fill={g("bt")} />
      <ellipse cx="75" cy="290" rx="30" ry="7.5" fill="none" stroke="rgba(60,40,8,.5)" strokeWidth="1" />
      <path d="M35 290 V322 A40 11 0 0 0 115 322 V290 A40 11 0 0 1 35 290 Z" fill={g("b")} />
      <path d="M35 292 A40 11 0 0 0 115 292" stroke="rgba(0,0,0,.45)" strokeWidth="3" fill="none" />
      <path d="M35 306 A40 11 0 0 0 115 306" stroke="rgba(30,18,3,.6)" strokeWidth="1.2" fill="none" />
      <path d="M35 308 A40 11 0 0 0 115 308" stroke="rgba(255,236,180,.35)" strokeWidth="1" fill="none" />
      <path d="M46 296 V322" stroke="rgba(255,250,220,.6)" strokeWidth="2.4" filter={`url(#${u}soft)`} />
      <path d="M35 322 A40 11 0 0 0 115 322" stroke="#130b01" strokeWidth="2" fill="none" />
    </svg>
  );
}

/** Pena de escrever. */
export function Quill({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg className={className} style={style} width="420" height="420" viewBox="0 0 420 420" aria-hidden>
      <path d="M120 360 C150 300 220 190 330 40 C350 20 380 10 392 16 C396 40 380 70 356 92 C300 150 210 250 136 352 Z" fill="url(#tv-fv)" opacity=".95" />
      <path d="M126 356 C200 240 290 120 388 18" stroke="#6f624f" strokeWidth="2.5" fill="none" />
      <g stroke="rgba(110,95,75,.45)" strokeWidth="1">
        <path d="M200 250 L170 268" />
        <path d="M230 210 L196 236" />
        <path d="M260 170 L226 200" />
        <path d="M290 130 L258 160" />
        <path d="M320 92 L292 120" />
        <path d="M350 58 L326 82" />
        <path d="M206 244 L246 240" />
        <path d="M236 206 L280 196" />
        <path d="M266 166 L312 150" />
        <path d="M296 128 L340 110" />
        <path d="M326 90 L364 70" />
      </g>
      <path d="M120 360 L104 400 L112 402 L132 362 Z" fill="#2a1a0e" />
      <path d="M104 400 L100 412" stroke="#120804" strokeWidth="2" />
    </svg>
  );
}

/** Ícone do sprite. */
export function Icon({ name, className = "" }: { name: string; className?: string }) {
  return (
    <svg className={className} aria-hidden>
      <use href={`#tv-i-${name}`} />
    </svg>
  );
}

/** Costas das cartas do baralho na mesa (couro vermelho com filetes dourados). */
export function CardBack({ live = false }: { live?: boolean }) {
  if (!live)
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="tv-img" src={baked("cardback")} alt="" aria-hidden draggable={false} decoding="async" style={{ width: "100%", height: "100%" }} />;
  return (
    <svg viewBox="0 0 250 350" preserveAspectRatio="none" width="100%" height="100%" style={{ display: "block" }} aria-hidden>
      <rect width="250" height="350" rx="16" fill="#2a1a12" />
      <rect x="10" y="10" width="230" height="330" rx="10" fill="url(#tv-cbl)" />
      <rect x="10" y="10" width="230" height="330" rx="10" fill="none" stroke="url(#tv-cbm)" strokeWidth="6" />
      <rect x="22" y="22" width="206" height="306" rx="6" fill="none" stroke="url(#tv-cbm)" strokeWidth="1.5" strokeDasharray="10 4 2 4" />
      <g transform="translate(125 175)" stroke="url(#tv-cbm)" fill="none">
        <circle r="78" strokeWidth="3" />
        <circle r="70" strokeWidth="1" strokeDasharray="3 5" />
        <g fill="url(#tv-cbm)" strokeWidth="2">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <path key={a} d="M0 -64 L10 -18 L0 -10 L-10 -18 Z" transform={`rotate(${a})`} opacity={a % 90 ? 0.55 : 1} />
          ))}
        </g>
        <circle r="22" strokeWidth="3" fill="#120b07" />
        <path d="M-9 14 V-6 Q-9 -15 0 -15 Q9 -15 9 -6 V14 Z" strokeWidth="3" />
      </g>
      <path d="M40 60 H210 M40 290 H210" stroke="url(#tv-cbm)" strokeWidth="2" strokeDasharray="10 4 2 4" />
      <rect width="250" height="350" rx="16" fill="url(#tv-wear)" opacity=".9" />
    </svg>
  );
}
