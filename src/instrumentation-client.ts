// Roda no navegador antes da hidratação. Fecha o véu de carregamento quando uma navegação troca de página
// (o PageVeil, no layout raiz, abre de novo quando a página nova estiver pronta).
import { coverVeil, takeVeilSkip } from "@/lib/veil";

export function onRouterTransitionStart(url: string) {
  if (takeVeilSkip()) return;
  try {
    const next = new URL(url, location.href);
    if (next.pathname === location.pathname) return;
  } catch {
    return;
  }
  coverVeil();
}
