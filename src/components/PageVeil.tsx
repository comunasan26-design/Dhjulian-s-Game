"use client";

import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect } from "react";
import { VEIL_ID, holdVeil, revealVeil, veilHolds, waitHolds } from "@/lib/veil";

/** tempo máximo coberto: primeira carga e troca de página */
const FIRST_MS = 4000;
const NAV_MS = 2500;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** imagens que aparecem na tela: <img> e url() de fundo/máscara (inclusive ::before/::after) */
function pendingImages(): Promise<unknown>[] {
  const waits: Promise<unknown>[] = [];
  for (const img of Array.from(document.images)) {
    if (img.complete || img.loading === "lazy" || img.closest(`#${VEIL_ID}`)) continue;
    waits.push(img.decode().catch(() => undefined));
  }
  const urls = new Set<string>();
  const grab = (v: string | undefined) => {
    if (!v || v === "none") return;
    for (const m of v.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) if (!m[1].startsWith("data:") && !m[1].includes("#")) urls.add(m[1]);
  };
  // (só elementos HTML: os SVG das cartas são milhares de nós e não têm imagem de fundo)
  for (const e of Array.from(document.body.querySelectorAll("*"))) {
    if (!(e instanceof HTMLElement) || e.id === VEIL_ID || (e.checkVisibility && !e.checkVisibility())) continue;
    for (const pseudo of [null, "::before", "::after"]) {
      const cs = getComputedStyle(e, pseudo);
      if (pseudo && cs.content === "none") continue;
      grab(cs.backgroundImage);
      grab(cs.maskImage || cs.getPropertyValue("-webkit-mask-image"));
    }
  }
  for (const u of urls) {
    const im = new Image();
    im.src = u;
    waits.push(im.decode().catch(() => undefined));
  }
  return waits;
}

/** Espera a página: quem segurou o véu, depois fontes e imagens (com limite de tempo). */
async function pageReady(limitMs: number, alive: () => boolean) {
  const end = performance.now() + limitMs;
  const left = () => Math.max(0, end - performance.now());
  // a página nova pode montar um pouco depois da troca de caminho (pedaços de código ainda chegando):
  // só segue quando ninguém está segurando o véu por alguns quadros seguidos
  for (;;) {
    await waitHolds(left());
    await frame();
    await frame();
    await frame();
    if (!alive()) return;
    if (veilHolds() <= 0 || left() <= 0) break;
  }
  const waits = pendingImages();
  if (document.fonts) waits.push(document.fonts.ready);
  await Promise.race([Promise.all(waits), sleep(left())]);
  await frame();
}

/**
 * Véu de carregamento (veja src/lib/veil.ts). Vem fechado do servidor e abre quando a página está pronta;
 * a cada troca de página (fechado pela instrumentação do roteador) espera de novo.
 */
export function PageVeil() {
  const pathname = usePathname();
  useEffect(() => {
    let alive = true;
    const first = !(window as Window & { __veilMounted?: boolean }).__veilMounted;
    (window as Window & { __veilMounted?: boolean }).__veilMounted = true;
    // páginas de ferramenta (assar imagens) não usam o véu
    const limit = pathname.startsWith("/dev") ? 0 : first ? FIRST_MS : NAV_MS;
    void pageReady(limit, () => alive).then(() => alive && revealVeil());
    return () => {
      alive = false;
    };
  }, [pathname]);
  useEffect(() => {
    // voltando pelo histórico do navegador (página guardada em memória) o véu não fica fechado
    const show = (e: PageTransitionEvent) => e.persisted && revealVeil();
    window.addEventListener("pageshow", show);
    return () => window.removeEventListener("pageshow", show);
  }, []);
  return (
    <div id={VEIL_ID} className="ld-veil on" aria-hidden>
      <i className="ld-spin" />
    </div>
  );
}

/** Mantém o véu fechado enquanto `loading` for verdadeiro (dados da página, cena 3D…). */
export function useVeilHold(loading: boolean) {
  // (no layout: registra antes de o PageVeil olhar, no mesmo commit)
  useLayoutEffect(() => {
    if (!loading) return;
    return holdVeil();
  }, [loading]);
}
