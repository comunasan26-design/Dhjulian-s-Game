"use client";

import type { ReactNode } from "react";
import { ALL_CARDS, type CardDef } from "@/game/catalog";
import { fullText, shortInfo } from "@/game/display";
import { openZoom } from "../art/zoom";
import { CardView } from "../game/CardView";
import { ExLibris, Fleuron, PageFrame, type BookSpec, type GoPage, type Side } from "./Book";

/**
 * Almanaque das Cartas (livro verde): frontispício, sumário pelos tipos de carta e um capítulo por tipo,
 * cada carta com a gravura (toque para ver de perto) e o que ela faz.
 */
type Kind = CardDef["kind"];
const KINDS: { kind: Kind; title: string }[] = [
  { kind: "race", title: "Das Raças" },
  { kind: "class", title: "Das Classes" },
  { kind: "monster", title: "Dos Monstros" },
  { kind: "wandering", title: "Dos Monstros Errantes" },
  { kind: "monsterBonus", title: "Dos Bônus de Monstro" },
  { kind: "curse", title: "Das Maldições" },
  { kind: "item", title: "Dos Itens" },
  { kind: "potion", title: "Das Poções" },
  { kind: "rune", title: "Das Runas" },
  { kind: "misc", title: "Dos Itens Diversos" },
  { kind: "levelup", title: "Das Cartas de Subir de Nível" },
];
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

// espaço de uma página em "linhas"; a gravura ocupa pelo menos 6 e o título do capítulo, 5
const BUDGET = 21;
const HEAD_COST = 5;
const cost = (c: CardDef) => {
  const lines = fullText(c);
  const len = lines.join(" ").length + c.name.length;
  return Math.max(6, 2.2 + Math.ceil(len / 44) + lines.length * 0.4);
};

interface APage {
  kind: Kind;
  title: string;
  roman: string;
  first: boolean;
  cards: CardDef[];
}
const PAGES: APage[] = [];
KINDS.forEach(({ kind, title }, i) => {
  const list = ALL_CARDS.filter((c) => c.kind === kind).sort((a, b) =>
    a.kind === "monster" && b.kind === "monster" ? a.level - b.level || a.name.localeCompare(b.name, "pt") : a.name.localeCompare(b.name, "pt"),
  );
  if (!list.length) return;
  let page: APage = { kind, title, roman: ROMAN[i], first: true, cards: [] };
  let used = HEAD_COST;
  for (const c of list) {
    const k = cost(c);
    if (page.cards.length && used + k > BUDGET) {
      PAGES.push(page);
      page = { kind, title, roman: ROMAN[i], first: false, cards: [] };
      used = 0;
    }
    page.cards.push(c);
    used += k;
  }
  PAGES.push(page);
});

const TOC = 2;
const FIRST = 3;
const END = FIRST + PAGES.length;
const folio = (p: number) => p - 1;
const firstPageOf = (kind: Kind) => FIRST + PAGES.findIndex((pg) => pg.kind === kind);
const countOf = (kind: Kind) => ALL_CARDS.filter((c) => c.kind === kind).length;

export function almanacBook(): BookSpec {
  return {
    count: END,
    theme: "green",
    title: "Almanaque das Cartas",
    toc: TOC,
    where: (p) => (p === 1 ? "Frontispício" : p >= 2 && p <= END ? `página ${folio(p)}` : ""),
    exLibris: <ExLibris line="Biblioteca da Taverna" />,
    renderPage: almanacPage,
  };
}

function almanacPage(p: number, side: Side, goPage: GoPage): ReactNode {
  if (p === 1) {
    return (
      <PageFrame side={side}>
        <div className="lv-front">
          <span className="pre">Aqui começa o</span>
          <h1>
            Almanaque
            <br />
            das Cartas
          </h1>
          <span className="pre">de</span>
          <h2>Dhjulian&apos;s Game</h2>
          <Fleuron />
          <svg className="emblem" viewBox="0 0 64 64" aria-hidden>
            <use href="#tv-i-cards" />
          </svg>
          <p className="sub">Bestas, maldições e tesouros</p>
          <p className="colo">
            {ALL_CARDS.length} cartas descritas e gravadas, para consulta de quem desce à masmorra
          </p>
        </div>
      </PageFrame>
    );
  }
  const pg = p >= FIRST && p < END ? PAGES[p - FIRST] : null;
  const head = side === "l" ? "Almanaque das Cartas" : pg ? pg.title : p === TOC ? "Sumário" : "Almanaque das Cartas";
  let body: ReactNode;
  if (p === TOC) {
    body = (
      <div className="lv-toc">
        <h2 className="lv-title">Sumário</h2>
        <Fleuron />
        <ol>
          {KINDS.map(({ kind, title }, i) => (
            <li key={kind}>
              <button type="button" onClick={() => goPage(firstPageOf(kind))}>
                <b>{ROMAN[i]}</b>
                <span className="t">
                  {title} <small>({countOf(kind)})</small>
                </span>
                <i className="dots" />
                <span className="n">{folio(firstPageOf(kind))}</span>
              </button>
            </li>
          ))}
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
  } else if (pg) {
    body = (
      <div className="lv-chapter">
        {pg.first ? (
          <>
            <span className="lv-kicker">Capítulo {pg.roman}</span>
            <h2 className="lv-title">{pg.title}</h2>
            <Fleuron />
          </>
        ) : null}
        {pg.cards.map((c) => (
          <article key={c.id} className="lv-entry">
            <div className="plate">
              <CardView defId={c.id} size="sm" onClick={() => openZoom({ defId: c.id })} />
            </div>
            <div className="txt">
              <h3>{c.name}</h3>
              <p className="info">
                {shortInfo(c)}
                {(c.copies ?? 1) > 1 ? ` · ${c.copies} cópias` : ""}
              </p>
              {fullText(c).map((t, i) => (
                <p key={i}>{t}</p>
              ))}
            </div>
          </article>
        ))}
      </div>
    );
  } else {
    body = (
      <div className="lv-end">
        <h2>Finis</h2>
        <Fleuron />
        <p>Aqui termina o Almanaque das Cartas.</p>
        <p className="wish">Conheça bem o que há atrás de cada porta.</p>
      </div>
    );
  }
  return (
    <PageFrame side={side} head={head} folio={folio(p)}>
      {body}
    </PageFrame>
  );
}
