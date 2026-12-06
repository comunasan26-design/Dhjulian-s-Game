import { RulesBook } from "@/components/book/RulesBook";

export const metadata = { title: "Biblioteca da Taverna — Dhjulian's Game" };

export default function RulesPage() {
  return (
    <main className="flex-1 bg-[#0c0603]">
      <RulesBook />
    </main>
  );
}
