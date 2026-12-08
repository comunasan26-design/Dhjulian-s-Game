"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useVeilHold } from "@/components/PageVeil";
import type { Mesa3DAction, Mesa3DView } from "@/game/mesa3d";
import { SALA_DEBUG } from "./codigo";
import type { Fase, Sala3D as Cena } from "./cena";

/** Sala de depuração 3D (código 00000): a cena (cena.ts) com a mesa vinda do servidor e os botões por cima dela. */
export function Sala3D({
  mesa,
  meId,
  act3d,
  sair,
}: {
  mesa: Mesa3DView;
  meId: string;
  act3d: (a: Mesa3DAction) => Promise<boolean>;
  sair: () => Promise<boolean>;
}) {
  const router = useRouter();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cena = useRef<Cena | null>(null);
  // o último estado (a cena é criada uma vez e depois só recebe as mudanças)
  const ultima = useRef(mesa);
  const [fase, setFase] = useState<Fase>("carregando");
  const [erro, setErro] = useState<string | null>(null);
  const [dica, setDica] = useState(true);
  const [prog, setProg] = useState(0);
  const [saindo, setSaindo] = useState(false);
  useVeilHold(fase === "carregando" && !erro);

  useEffect(() => {
    ultima.current = mesa;
    cena.current?.sync(mesa);
  }, [mesa]);

  useEffect(() => {
    let alive = true;
    let s: Cena | null = null;
    let ro: ResizeObserver | null = null;
    import("./cena")
      .then(async ({ Sala3D }) => {
        if (!alive || !canvas.current || !wrap.current) return;
        s = new Sala3D(canvas.current, meId, ultima.current, {
          fase: (f) => alive && setFase(f),
          progresso: (feito, total) => alive && setProg(feito / total),
          acao: act3d,
        });
        cena.current = s;
        ro = new ResizeObserver(() => s?.resize());
        ro.observe(wrap.current);
        await s.load();
        if (!alive) return;
        s.sync(ultima.current);
        s.start();
      })
      .catch((e: unknown) => alive && setErro(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
      ro?.disconnect();
      s?.dispose();
      cena.current = null;
    };
  }, [meId, act3d]);

  // a dica some sozinha depois de um tempo
  useEffect(() => {
    if (fase !== "jogo") return;
    const t = setTimeout(() => setDica(false), 14000);
    return () => clearTimeout(t);
  }, [fase]);

  const sairDaMesa = async () => {
    if (saindo) return;
    setSaindo(true);
    await sair();
    router.push("/lobby");
  };
  const vivos = mesa.seats.filter((s) => !s.saiu).length;

  return (
    <div ref={wrap} className="fixed inset-0 z-10 select-none overflow-hidden bg-[#120c08]" style={{ touchAction: "none" }}>
      <canvas ref={canvas} className="block h-full w-full" />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3 sm:p-4">
        <div className="rounded-md bg-black/55 px-3 py-1.5 font-[family-name:var(--font-display)] text-sm text-[#f1dcb4] shadow-lg backdrop-blur-sm">
          Sala {SALA_DEBUG} <span className="text-[#d9a441]">· mesa 3D · {vivos} na mesa</span>
        </div>
        <button
          type="button"
          disabled={saindo}
          onClick={() => void sairDaMesa()}
          className="pointer-events-auto rounded-md border border-[#d9a441]/50 bg-black/55 px-3 py-1.5 font-[family-name:var(--font-display)] text-sm text-[#f1c86b] shadow-lg backdrop-blur-sm hover:bg-black/70 disabled:opacity-60"
        >
          Sair
        </button>
      </div>
      {fase === "carregando" && !erro && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-[#f1dcb4]">
          <p className="font-[family-name:var(--font-display)] text-base">Arrumando a mesa…</p>
          <div className="h-1.5 w-48 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-[#d9a441] transition-[width] duration-300" style={{ width: `${Math.round(prog * 100)}%` }} />
          </div>
        </div>
      )}
      {fase === "jogo" && dica && (
        <button
          type="button"
          onClick={() => setDica(false)}
          className="absolute left-1/2 top-14 max-w-[min(92vw,640px)] -translate-x-1/2 rounded-md bg-black/60 px-4 py-2 text-center font-[family-name:var(--font-display)] text-[13px] leading-snug text-[#f1dcb4] shadow-lg backdrop-blur-sm sm:top-16"
        >
          Arraste uma carta até a mesa, ou toque nela para jogar na sua frente · toque num monte para comprar · toque
          numa carta da mesa para pegar de volta · arraste o fundo para olhar em volta
        </button>
      )}
      {fase === "entrada" && (
        <button
          type="button"
          onClick={() => cena.current?.skip()}
          className="absolute bottom-5 right-5 rounded-md border border-[#d9a441]/60 bg-black/60 px-4 py-2 font-[family-name:var(--font-display)] text-sm text-[#f1c86b] shadow-lg backdrop-blur-sm hover:bg-black/75"
        >
          Pular ▸
        </button>
      )}
      {erro && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 p-6 text-center text-[#f1dcb4]">
          <p className="font-[family-name:var(--font-display)] text-lg">Não foi possível abrir a sala 3D.</p>
          <p className="max-w-md text-sm text-[#cbb89a]">{erro}</p>
          <button type="button" onClick={() => void sairDaMesa()} className="text-[#d9a441] underline">
            Voltar ao lobby
          </button>
        </div>
      )}
    </div>
  );
}
