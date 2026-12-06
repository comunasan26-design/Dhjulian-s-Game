"use client";

import type { ReactNode } from "react";
import { ExLibris, Fleuron, PageFrame, type BookSpec, type GoPage, type Side } from "./Book";
import { CHAPTERS } from "./content";

/**
 * Páginas do Livro das Regras (livro vermelho): 1 frontispício, 2 sumário, os capítulos (um capítulo longo
 * continua na página seguinte), o apêndice que manda para o Almanaque e o fim.
 */
const LIST_PER_PAGE = 5;
type ChPage = { ch: (typeof CHAPTERS)[number]; first: boolean; list?: string[] };
const CH_PAGES: ChPage[] = CHAPTERS.flatMap((ch): ChPage[] => {
  if (!ch.list || ch.list.length <= LIST_PER_PAGE) return [{ ch, first: true, list: ch.list }];
  const parts: ChPage[] = [];
  for (let i = 0; i < ch.list.length; i += LIST_PER_PAGE) parts.push({ ch, first: i === 0, list: ch.list.slice(i, i + LIST_PER_PAGE) });
  return parts;
});
const TOC = 2;
const FIRST_CH = 3;
const APPENDIX = FIRST_CH + CH_PAGES.length;
const END = APPENDIX + 1;
/** número impresso no pé da página (o sumário é a 1) */
const folio = (p: number) => p - 1;

export function rulesBook(openAlmanac: () => void): BookSpec {
  return {
    count: END,
    theme: "red",
    title: "Livro das Regras",
    toc: TOC,
    where: (p) => (p === 1 ? "Frontispício" : p >= 2 && p <= END ? `página ${folio(p)}` : ""),
    exLibris: <ExLibris line="Taverna de Dhjulian" />,
    renderPage: (p, side, goPage) => rulesPage(p, side, goPage, openAlmanac),
  };
}

function TocRow({ mark, title, page, goPage }: { mark: string; title: string; page: number; goPage: GoPage }) {
  return (
    <li>
      <button type="button" onClick={() => goPage(page)}>
        <b>{mark}</b>
        <span className="t">{title}</span>
        <i className="dots" />
        <span className="n">{folio(page)}</span>
      </button>
    </li>
  );
}

function rulesPage(p: number, side: Side, goPage: GoPage, openAlmanac: () => void): ReactNode {
  const part = p >= FIRST_CH && p < APPENDIX ? CH_PAGES[p - FIRST_CH] : null;
  const ch = part?.ch ?? null;
  const head = side === "l" ? "Livro das Regras" : ch ? ch.title : p === TOC ? "Sumário" : p === APPENDIX ? "Apêndice" : "Livro das Regras";
  if (p === 1) {
    return (
      <PageFrame side={side}>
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
      </PageFrame>
    );
  }
  let body: ReactNode;
  if (p === TOC) {
    body = (
      <div className="lv-toc">
        <h2 className="lv-title">Sumário</h2>
        <Fleuron />
        <ol>
          {CH_PAGES.map((c, i) => (c.first ? <TocRow key={c.ch.roman} mark={c.ch.roman} title={c.ch.title} page={FIRST_CH + i} goPage={goPage} /> : null))}
          <TocRow mark="✠" title="Apêndice: das Cartas" page={APPENDIX} goPage={goPage} />
          <TocRow mark="✠" title="Finis" page={END} goPage={goPage} />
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
        <h2 className="lv-title">Das Cartas</h2>
        <Fleuron />
        <section className="lv-sec">
          <p className="first">
            Todas as cartas da masmorra, sejam monstros, maldições, raças, classes, itens ou tesouros, estão descritas no Almanaque das Cartas, o
            livro verde que fica ao lado deste na mesa.
          </p>
        </section>
        <button type="button" className="lv-seal-link green" onClick={openAlmanac}>
          Abrir o Almanaque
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
    <PageFrame side={side} head={head} folio={folio(p)}>
      {body}
    </PageFrame>
  );
}
