import { RulesBook } from "@/components/book/RulesBook";
import { CardBrowser } from "@/components/CardBrowser";
import { tavernFonts } from "@/components/tavern/fonts";

export const metadata = { title: "Livro das Regras — Dhjulian's Game" };

export default function RulesPage() {
  return (
    <main className="flex-1 bg-[#0c0603]">
      <RulesBook />
      <section id="cartas" className={`lv lv-catalog-wrap ${tavernFonts}`} style={{ minHeight: 0 }} aria-label="Catálogo de cartas">
        <div className="lv-catalog">
          <h2>Do Catálogo de Cartas</h2>
          <svg className="lv-fleuron" viewBox="0 0 220 26" aria-hidden>
            <path d="M8 13 H84 M136 13 H212" stroke="currentColor" strokeWidth="1.2" />
            <path d="M110 3 L117 13 L110 23 L103 13 Z" fill="currentColor" />
          </svg>
          <div className="panel">
            <CardBrowser />
          </div>
        </div>
      </section>
    </main>
  );
}
