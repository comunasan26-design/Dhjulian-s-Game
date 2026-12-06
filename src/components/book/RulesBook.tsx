"use client";

import "./book.css";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { engine } from "@/lib/audio/sound";
import { TavernDefs } from "../tavern/Art";
import { tavernFonts } from "../tavern/fonts";
import { almanacBook } from "./almanacSpec";
import { BookView, Cover } from "./Book";
import { rulesBook } from "./rulesSpec";

type Which = "rules" | "almanac";
const BOOKS: { id: Which; title: string; theme: "red" | "green"; hint: string }[] = [
  { id: "rules", title: "Livro das Regras", theme: "red", hint: "como se joga" },
  { id: "almanac", title: "Almanaque das Cartas", theme: "green", hint: "todas as cartas" },
];
/** o livro escolhido vem para a frente antes de abrir */
const PICK_MS = 520;

/**
 * Biblioteca da taverna (/regras): dois livros fechados na mesa, o vermelho (Livro das Regras) à esquerda e
 * o verde (Almanaque das Cartas) à direita. Ao tocar, o livro vem para a frente e abre.
 */
export function RulesBook() {
  const [open, setOpen] = useState<Which | null>(null);
  const [picking, setPicking] = useState<Which | null>(null);

  const pick = useCallback(
    (b: Which) => {
      if (picking) return;
      engine.sfx("paper");
      setPicking(b);
      setTimeout(() => {
        setOpen(b);
        setPicking(null);
      }, PICK_MS);
    },
    [picking],
  );
  const close = useCallback(() => setOpen(null), []);
  const spec = useMemo(() => (open === "rules" ? rulesBook(() => setOpen("almanac")) : open === "almanac" ? almanacBook() : null), [open]);

  return (
    <div className={`lv ${tavernFonts}`} onPointerDown={() => engine.unlock()}>
      <TavernDefs />
      {spec ? (
        <BookView key={open} spec={spec} onClose={close} />
      ) : (
        <section className="lv-stage lv-shelf" aria-label="Biblioteca da taverna">
          <Link href="/lobby" className="lv-back">
            <span aria-hidden>←</span> Voltar à taverna
          </Link>
          <h1 className="lv-shelf-title">Biblioteca da Taverna</h1>
          <div className="lv-shelf-books">
            {BOOKS.map((b) => (
              <button
                key={b.id}
                type="button"
                className={`lv-tome lv-${b.theme} ${picking === b.id ? "picked" : picking ? "other" : ""}`}
                onClick={() => pick(b.id)}
                aria-label={`Abrir o ${b.title}`}
              >
                <span className="pages" aria-hidden />
                <span className="spine" aria-hidden />
                <Cover title={b.title} />
                <span className="hint">{b.hint}</span>
              </button>
            ))}
          </div>
          <p className="lv-shelf-hint">escolha um livro</p>
        </section>
      )}
      <i className="lv-curtain" aria-hidden />
    </div>
  );
}
