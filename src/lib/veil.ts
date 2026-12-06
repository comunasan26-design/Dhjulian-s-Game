/**
 * Véu de carregamento: cobre a tela inteira enquanto uma página carrega (fontes, imagens e os dados que ela
 * pediu) e some de uma vez quando tudo está pronto, para nada aparecer aos pedaços.
 *
 * - O layout raiz desenha o véu já fechado (então o primeiro carregamento começa coberto).
 * - `src/instrumentation-client.ts` fecha o véu quando uma navegação começa (troca de caminho).
 * - `PageVeil` abre o véu quando a página nova montou e o que ela usa já carregou.
 * - Uma página segura o véu enquanto seus dados não chegam com `useVeilHold(carregando)` (PageVeil.tsx).
 *
 * O estado fica em `window` porque a instrumentação e os componentes são módulos separados.
 */
export const VEIL_ID = "ld-veil";

interface VeilState {
  holds: number;
  skip: boolean;
  listeners: Set<() => void>;
}

function state(): VeilState {
  const w = window as Window & { __veil?: VeilState };
  w.__veil ??= { holds: 0, skip: false, listeners: new Set() };
  return w.__veil;
}

const el = () => document.getElementById(VEIL_ID);

/** Fecha o véu (a tela fica escura até `revealVeil`). */
export function coverVeil() {
  // (a trava de segurança do CSS recomeça quando a classe volta)
  el()?.classList.add("on");
}

export function revealVeil() {
  el()?.classList.remove("on");
}

export const veilCovered = () => !!el()?.classList.contains("on");

/** A próxima navegação troca de página sem escurecer (transição própria da página). */
export function skipNextVeil() {
  state().skip = true;
}

/** Lê e limpa o pedido de `skipNextVeil`. */
export function takeVeilSkip(): boolean {
  const s = state();
  const v = s.skip;
  s.skip = false;
  return v;
}

/** Segura o véu fechado; devolve a função que solta. */
export function holdVeil(): () => void {
  const s = state();
  s.holds++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    s.holds--;
    if (s.holds <= 0) s.listeners.forEach((f) => f());
  };
}

export const veilHolds = () => state().holds;

/** Espera todos soltarem o véu (ou o tempo acabar). */
export function waitHolds(timeoutMs: number): Promise<void> {
  const s = state();
  if (s.holds <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      s.listeners.delete(done);
      resolve();
    };
    const t = setTimeout(done, timeoutMs);
    s.listeners.add(done);
  });
}
