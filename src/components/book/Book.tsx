"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { engine } from "@/lib/audio/sound";
import { useViewport } from "../tavern/hooks";

/**
 * Livro aberto na mesa: o motor das páginas (usado pelo Livro das Regras e pelo Almanaque).
 * No computador mostra duas páginas e as folhas viram em 3D em volta da lombada; no celular, uma página
 * por vez. Ao abrir, a capa vira. Página 0 é a guarda da frente, 1..count o conteúdo, count+1 a guarda de trás.
 */
const FLIP_MS = 900;
const OPEN_DELAY = 450;

export type Side = "l" | "r" | "s";
export type GoPage = (p: number) => void;

type Flip = { from: number; to: number } | null;

export interface BookSpec {
  /** páginas de conteúdo (1..count) */
  count: number;
  /** cor do couro: "red" ou "green" */
  theme: "red" | "green";
  title: string;
  /** página do sumário (para o botão de navegação) */
  toc: number;
  /** nome curto da página p para a barra de baixo */
  where: (p: number) => string;
  renderPage: (p: number, side: Side, goPage: GoPage) => ReactNode;
  /** etiqueta colada na guarda da frente */
  exLibris: ReactNode;
}

export function BookView({ spec, onClose }: { spec: BookSpec; onClose: () => void }) {
  const vp = useViewport();
  const two = !!vp && vp.w >= 900 && vp.w / vp.h >= 1.05;
  const END = spec.count;
  const LAST = END + 1;
  // posição: no computador é o par de páginas (2k, 2k+1); no celular é a página (1..END)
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
  const cur = Math.min(maxView, Math.max(minView, view));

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
  const goPage = useCallback<GoPage>((p) => turn(two ? Math.floor(p / 2) : p), [turn, two]);
  const next = useCallback(() => turn(cur + 1), [turn, cur]);
  const prev = useCallback(() => turn(cur - 1), [turn, cur]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "PageDown") next();
      else if (e.key === "ArrowLeft" || e.key === "PageUp") prev();
      else if (e.key === "Home") goPage(spec.toc);
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, goPage, spec.toc, onClose]);

  if (!vp) return null;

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

  const page = (p: number, side: Side): ReactNode => {
    if (p > LAST || p < 0) return null;
    if (p === 0 || p === LAST) return <div key={p} className={`lv-page ${side} endpaper`}>{p === 0 && spec.exLibris}</div>;
    return spec.renderPage(p, side, goPage);
  };
  const cover = <Cover title={spec.title} />;
  const leafStyle = { width: pw, height: ph };

  let content: ReactNode;
  if (two) {
    let left: ReactNode = null, right: ReactNode = null, leaf: ReactNode = null;
    if (opening) {
      right = page(1, "r");
      leaf = <Leaf cls="r fwd opening" front={cover} back={page(0, "l")} style={leafStyle} />;
    } else if (flip) {
      if (flip.to > flip.from) {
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
      leaf = <Leaf cls="s fwd opening" front={cover} back={<div className="lv-page s" />} style={leafStyle} />;
    } else if (flip) {
      const fwd = flip.to > flip.from;
      under = page(fwd ? flip.to : flip.from, "s");
      leaf = <Leaf cls={`s ${fwd ? "fwd" : "back"}`} front={page(fwd ? flip.from : flip.to, "s")} back={<div className="lv-page s" />} style={leafStyle} />;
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
  const where = two ? [spec.where(2 * cur), spec.where(2 * cur + 1)].filter(Boolean).join(" · ") : spec.where(cur);

  return (
    <section className={`lv-stage lv-${spec.theme}`} aria-label={spec.title}>
      <button type="button" className="lv-back" onClick={onClose}>
        <span aria-hidden>←</span> Fechar o livro
      </button>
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
        {!atStart && !opening && <button type="button" className="lv-corner l" onClick={prev} aria-label="Página anterior" title="Página anterior (←)" />}
        {!atEnd && !opening && <button type="button" className="lv-corner r" onClick={next} aria-label="Próxima página" title="Próxima página (→)" />}
      </div>
      <nav className="lv-nav" aria-label="Navegar pelo livro">
        <button type="button" onClick={prev} disabled={atStart}>
          ‹ Anterior
        </button>
        <button type="button" className="toc" onClick={() => goPage(spec.toc)}>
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

/** Capa de couro vista de fora (a mesma da estante). */
export function Cover({ title }: { title: string }) {
  return (
    <div className="lv-cover">
      <div className="frame">
        <span className="small">Dhjulian&apos;s Game</span>
        <h2>{title}</h2>
        <svg className="emblem" viewBox="0 0 64 64" aria-hidden>
          <use href="#tv-i-swords" />
        </svg>
      </div>
    </div>
  );
}

export function Fleuron() {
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

/** Moldura de uma página: cabeçalho corrido, texto e número no pé. */
export function PageFrame({ side, head, folio, children }: { side: Side; head?: string; folio?: number; children: ReactNode }) {
  return (
    <div className={`lv-page ${side}`}>
      {head && <div className="lv-head">{head}</div>}
      <div className="lv-text">{children}</div>
      {folio !== undefined && <div className="lv-folio">{folio}</div>}
    </div>
  );
}

export function ExLibris({ line }: { line: string }) {
  return (
    <div className="lv-exlibris">
      <span>Ex Libris</span>
      <b>{line}</b>
      <svg viewBox="0 0 64 64" aria-hidden>
        <use href="#tv-i-swords" />
      </svg>
    </div>
  );
}
