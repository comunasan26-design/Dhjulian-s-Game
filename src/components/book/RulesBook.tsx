"use client";

import "./book.css";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { engine } from "@/lib/audio/sound";
import { TavernDefs } from "../tavern/Art";
import { tavernFonts } from "../tavern/fonts";
import { useViewport } from "../tavern/hooks";
import { CHAPTERS } from "./content";

/**
 * Livro das Regras: um livro velho aberto na mesa da taverna. No computador mostra duas páginas
 * (folhas viram em 3D em volta da lombada); no celular, uma página por vez. Ao entrar, a capa se abre.
 * Páginas: 0 guarda (verso da capa), 1 frontispício, 2 sumário, depois os capítulos (um capítulo longo continua
 * na página seguinte), o apêndice, o fim e a guarda de trás.
 */
/** quantos itens de lista cabem numa página */
const LIST_PER_PAGE = 5;
type ChPage = { ch: (typeof CHAPTERS)[number]; first: boolean; list?: string[] };
const CH_PAGES: ChPage[] = CHAPTERS.flatMap((ch): ChPage[] => {
  if (!ch.list || ch.list.length <= LIST_PER_PAGE) return [{ ch, first: true, list: ch.list }];
  const parts: ChPage[] = [];
  for (let i = 0; i < ch.list.length; i += LIST_PER_PAGE) parts.push({ ch, first: i === 0, list: ch.list.slice(i, i + LIST_PER_PAGE) });
  return parts;
});
const FIRST_CH = 3;
const APPENDIX = FIRST_CH + CH_PAGES.length;
const END = APPENDIX + 1;
const LAST = END + 1;
const FLIP_MS = 900;
const OPEN_DELAY = 450;

/** número impresso no pé da página (o sumário é a 1) */
const folio = (p: number) => p - 1;

type Flip = { from: number; to: number } | null;

export function RulesBook() {
  const vp = useViewport();
  const two = !!vp && vp.w >= 900 && vp.w / vp.h >= 1.05;
  // posição atual: no computador é o par de páginas (2k, 2k+1); no celular é a página (1..END)
  const [view, setView] = useState(0);
  const [flip, setFlip] = useState<Flip>(null);
  const [opening, setOpening] = useState(true);
  const [mode, setMode] = useState(two);
  const swipe = useRef<number | null>(null);

  // ao trocar entre uma e duas páginas, mantém a página que estava à vista
  if (vp && mode !== two) {
    setMode(two);
    setView((v) => (two ? Math.floor(Math.max(1, v) / 2) : Math.max(1, Math.min(END, v * 2 + (v === 0 ? 1 : 0)))));
    setFlip(null);
  }

  const minView = two ? 0 : 1;
  const maxView = two ? Math.floor(LAST / 2) : END;
  const cur = view < minView ? minView : view;

  useEffect(() => {
    const t = setTimeout(() => setOpening(false), OPEN_DELAY + FLIP_MS);
    const s = setTimeout(() => engine.sfx("paper"), OPEN_DELAY + 120);
    return () => {
      clearTimeout(t);
      clearTimeout(s);
    };
  }, []);

  const turn = useCallback(
    (to: number) => {
      if (flip || opening) return;
      const t = Math.max(minView, Math.min(maxView, to));
      if (t === cur) return;
      engine.sfx("paper");
      setFlip({ from: cur, to: t });
      setTimeout(() => {
        setView(t);
        setFlip(null);
      }, FLIP_MS);
    },
    [flip, opening, minView, maxView, cur],
  );
  /** vai até a página p (abre o par que a contém) */
  const goPage = useCallback((p: number) => turn(two ? Math.floor(p / 2) : p), [turn, two]);
  const next = useCallback(() => turn(cur + 1), [turn, cur]);
  const prev = useCallback(() => turn(cur - 1), [turn, cur]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "PageDown") next();
      else if (e.key === "ArrowLeft" || e.key === "PageUp") prev();
      else if (e.key === "Home") goPage(2);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, goPage]);

  if (!vp) return <div className={`lv ${tavernFonts}`} />;

  // tamanho da página: 0,7 de largura para altura; as letras acompanham a largura
  let ph: number, pw: number;
  if (two) {
    ph = Math.min(vp.h - 128, 880);
    pw = ph * 0.7;
    if (pw * 2 > vp.w - 90) {
      pw = (vp.w - 90) / 2;
      ph = pw / 0.7;
    }
  } else {
    pw = Math.min(vp.w - 34, 600);
    ph = Math.min(vp.h - 128, pw / 0.64);
  }
  const fs = Math.max(14.5, (pw / 560) * 19.5);

  const page = (p: number, side: "l" | "r" | "s") => <Page key={p} p={p} side={side} goPage={goPage} />;
  const leafStyle = { width: pw, height: ph };

  let content: ReactNode;
  if (two) {
    let left: ReactNode = null, right: ReactNode = null, leaf: ReactNode = null;
    if (opening) {
      right = page(1, "r");
      leaf = <Leaf cls="r fwd opening" front={<Cover />} back={page(0, "l")} style={leafStyle} />;
    } else if (flip) {
      const fwd = flip.to > flip.from;
      if (fwd) {
        left = page(2 * flip.from, "l");
        right = page(2 * flip.to + 1, "r");
        leaf = <Leaf cls="r fwd" front={page(2 * flip.from + 1, "r")} back={page(2 * flip.to, "l")} style={leafStyle} />;
      } else {
        left = page(2 * flip.to, "l");
        right = page(2 * flip.from + 1, "r");
        leaf = <Leaf cls="l back" front={page(2 * flip.from, "l")} back={page(2 * flip.to + 1, "r")} style={leafStyle} />;
      }
    } else {
      left = page(2 * cur, "l");
      right = page(2 * cur + 1, "r");
    }
    content = (
      <>
        <div className="lv-slot l">{left}</div>
        <div className="lv-slot r">{right}</div>
        {leaf}
      </>
    );
  } else {
    let under: ReactNode, leaf: ReactNode = null;
    if (opening) {
      under = page(1, "s");
      leaf = <Leaf cls="s fwd opening" front={<Cover />} back={<Verso />} style={leafStyle} />;
    } else if (flip) {
      const fwd = flip.to > flip.from;
      under = page(fwd ? flip.to : flip.from, "s");
      leaf = fwd ? (
        <Leaf cls="s fwd" front={page(flip.from, "s")} back={<Verso />} style={leafStyle} />
      ) : (
        <Leaf cls="s back" front={page(flip.to, "s")} back={<Verso />} style={leafStyle} />
      );
    } else {
      under = page(cur, "s");
    }
    content = (
      <>
        <div className="lv-slot s">{under}</div>
        {leaf}
      </>
    );
  }

  const atStart = cur <= minView, atEnd = cur >= maxView;
  const where = two
    ? cur === 0
      ? "Frontispício"
      : `Páginas ${Math.max(1, folio(2 * cur))}–${folio(2 * cur + 1)}`
    : cur === 1
      ? "Frontispício"
      : `Página ${folio(cur)}`;

  return (
    <div className={`lv ${tavernFonts}`} onPointerDown={() => engine.unlock()}>
      <TavernDefs />
      <section className="lv-stage" aria-label="Livro das Regras">
        <Link href="/lobby" className="lv-back">
          <span aria-hidden>←</span> Voltar à taverna
        </Link>
        <div
          className={`lv-book ${two ? "two" : "one"}`}
          style={{ width: two ? pw * 2 : pw, height: ph, fontSize: fs }}
          onPointerDown={(e) => {
            if (e.pointerType !== "mouse") swipe.current = e.clientX;
          }}
          onPointerUp={(e) => {
            const x0 = swipe.current;
            swipe.current = null;
            if (x0 === null) return;
            const dx = e.clientX - x0;
            if (dx < -50) next();
            else if (dx > 50) prev();
          }}
        >
          <i className="lv-board" aria-hidden />
          <div className="lv-pages">{content}</div>
          {!atStart && !opening && (
            <button type="button" className="lv-corner l" onClick={prev} aria-label="Página anterior" title="Página anterior (←)" />
          )}
          {!atEnd && !opening && <button type="button" className="lv-corner r" onClick={next} aria-label="Próxima página" title="Próxima página (→)" />}
        </div>
        <nav className="lv-nav" aria-label="Navegar pelo livro">
          <button type="button" onClick={prev} disabled={atStart}>
            ‹ Anterior
          </button>
          <button type="button" className="toc" onClick={() => goPage(2)}>
            ☙ Sumário ❧
          </button>
          <button type="button" onClick={next} disabled={atEnd}>
            Próxima ›
          </button>
          <span className="where" aria-live="polite">
            {where}
          </span>
        </nav>
      </section>
      <i className="lv-curtain" aria-hidden />
    </div>
  );
}

/** Folha que vira: frente e verso, girando em volta da lombada. */
function Leaf({ cls, front, back, style }: { cls: string; front: ReactNode; back: ReactNode; style: React.CSSProperties }) {
  return (
    <div className={`lv-leaf ${cls}`} style={style} aria-hidden>
      <div className="lv-face front">{front}</div>
      <div className="lv-face back">{back}</div>
    </div>
  );
}

/** Capa de couro (vista de fora, antes de abrir). */
function Cover() {
  return (
    <div className="lv-cover">
      <div className="frame">
        <span className="small">Dhjulian&apos;s Game</span>
        <h2>Livro das Regras</h2>
        <svg className="emblem" viewBox="0 0 64 64" aria-hidden>
          <use href="#tv-i-swords" />
        </svg>
      </div>
    </div>
  );
}

/** Verso em branco de uma folha (no celular). */
function Verso() {
  return <div className="lv-page s verso" />;
}

function Fleuron() {
  return (
    <svg className="lv-fleuron" viewBox="0 0 220 26" aria-hidden>
      <path d="M8 13 H84 M136 13 H212" stroke="currentColor" strokeWidth="1.2" />
      <path d="M84 13 C92 3 102 5 100 13 C98 19 91 17 93 12" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M136 13 C128 3 118 5 120 13 C122 19 129 17 127 12" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M110 3 L117 13 L110 23 L103 13 Z" fill="currentColor" />
      <circle cx="8" cy="13" r="2.2" fill="currentColor" />
      <circle cx="212" cy="13" r="2.2" fill="currentColor" />
    </svg>
  );
}

function Page({ p, side, goPage }: { p: number; side: "l" | "r" | "s"; goPage: (p: number) => void }) {
  if (p > LAST) return null;
  if (p === 0 || p === LAST)
    return (
      <div className={`lv-page ${side} endpaper`}>
        {p === 0 && (
          <div className="lv-exlibris">
            <span>Ex Libris</span>
            <b>Taverna de Dhjulian</b>
            <svg viewBox="0 0 64 64" aria-hidden>
              <use href="#tv-i-swords" />
            </svg>
          </div>
        )}
      </div>
    );
  const numbered = p >= 2 && p <= END;
  const part = p >= FIRST_CH && p < APPENDIX ? CH_PAGES[p - FIRST_CH] : null;
  const ch = part?.ch ?? null;
  const head = side === "l" ? "Livro das Regras" : ch ? ch.title : p === 2 ? "Sumário" : p === APPENDIX ? "Apêndice" : "Livro das Regras";
  let body: ReactNode;
  if (p === 1) {
    body = (
      <div className="lv-front">
        <span className="pre">Aqui começa o</span>
        <h1>
          Livro
          <br />
          das Regras
        </h1>
        <span className="pre">de</span>
        <h2>Dhjulian&apos;s Game</h2>
        <Fleuron />
        <svg className="emblem" viewBox="0 0 64 64" aria-hidden>
          <use href="#tv-i-swords" />
        </svg>
        <p className="sub">Masmorra de Cartas</p>
        <p className="colo">copiado à mão na Taverna, no ano da graça de MMXXVI</p>
      </div>
    );
  } else if (p === 2) {
    body = (
      <div className="lv-toc">
        <h2 className="lv-title">Sumário</h2>
        <Fleuron />
        <ol>
          {CH_PAGES.map((c, i) =>
            c.first ? (
              <li key={c.ch.roman}>
                <button type="button" onClick={() => goPage(FIRST_CH + i)}>
                  <b>{c.ch.roman}</b>
                  <span className="t">{c.ch.title}</span>
                  <i className="dots" />
                  <span className="n">{folio(FIRST_CH + i)}</span>
                </button>
              </li>
            ) : null,
          )}
          <li>
            <button type="button" onClick={() => goPage(APPENDIX)}>
              <b>✠</b>
              <span className="t">Apêndice: do Catálogo de Cartas</span>
              <i className="dots" />
              <span className="n">{folio(APPENDIX)}</span>
            </button>
          </li>
          <li>
            <button type="button" onClick={() => goPage(END)}>
              <b>✠</b>
              <span className="t">Finis</span>
              <i className="dots" />
              <span className="n">{folio(END)}</span>
            </button>
          </li>
        </ol>
      </div>
    );
  } else if (part && ch) {
    body = (
      <div className="lv-chapter">
        <span className="lv-kicker">{part.first ? `Capítulo ${ch.roman}` : `Capítulo ${ch.roman} · continuação`}</span>
        <h2 className="lv-title">{ch.title}</h2>
        <Fleuron />
        {(part.first ? ch.sections : []).map(([h, t], i) => (
          <section key={h} className="lv-sec">
            <h3>{h}</h3>
            <p className={i === 0 ? "first" : ""}>{t}</p>
          </section>
        ))}
        {part.list && (
          <ul className="lv-list">
            {part.list.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </div>
    );
  } else if (p === APPENDIX) {
    body = (
      <div className="lv-chapter">
        <span className="lv-kicker">Apêndice</span>
        <h2 className="lv-title">Do Catálogo de Cartas</h2>
        <Fleuron />
        <section className="lv-sec">
          <p className="first">
            Todas as cartas da masmorra, sejam monstros, maldições, raças, classes, itens ou tesouros, estão catalogadas ao fim deste volume. Toque numa
            carta para erguê-la; toque de novo para virá-la e ler o que ela faz.
          </p>
        </section>
        <button type="button" className="lv-seal-link" onClick={() => document.getElementById("cartas")?.scrollIntoView({ behavior: "smooth" })}>
          Abrir o catálogo ↓
        </button>
      </div>
    );
  } else {
    body = (
      <div className="lv-end">
        <h2>Finis</h2>
        <Fleuron />
        <p>Aqui termina o Livro das Regras.</p>
        <p className="wish">Que os dados lhe sejam favoráveis.</p>
        <p className="lic">Nomes de monstros baseados no SRD 5.1 (Wizards of the Coast), licenciado sob CC-BY-4.0.</p>
      </div>
    );
  }
  return (
    <div className={`lv-page ${side}`}>
      {numbered && <div className="lv-head">{head}</div>}
      <div className="lv-text">{body}</div>
      {numbered && <div className="lv-folio">{folio(p)}</div>}
    </div>
  );
}
