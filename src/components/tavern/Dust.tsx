"use client";

import { useEffect, useRef } from "react";
import { useLite } from "./hooks";

interface Mote {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  a: number;
  ph: number;
  blur: boolean;
}

/**
 * Poeira flutuando na luz do lampião: partículas pequenas que sobem e derivam devagar,
 * mais visíveis dentro do cone de luz; algumas maiores e desfocadas, perto da "câmera".
 * Para quando a aba fica escondida; com "reduzir movimento" no sistema, flutua ainda mais devagar.
 * No celular não desenha nada por quadro: duas camadas de ciscos prontos (imagem) sobem pelo CSS, só na GPU.
 */
export function Dust({ count = 60 }: { count?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const lite = useLite();

  useEffect(() => {
    if (lite) return;
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0.5 : 1;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let W = 0, H = 0;

    // ponto de luz suave desenhado uma vez e reaproveitado
    const sprite = document.createElement("canvas");
    sprite.width = sprite.height = 64;
    const sg = sprite.getContext("2d")!;
    const g = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,226,180,1)");
    g.addColorStop(0.35, "rgba(255,210,150,.55)");
    g.addColorStop(1, "rgba(255,190,120,0)");
    sg.fillStyle = g;
    sg.fillRect(0, 0, 64, 64);

    const motes: Mote[] = [];
    const spawn = (m: Partial<Mote> = {}): Mote => {
      const blur = Math.random() < 0.12;
      return {
        x: Math.random() * W,
        y: Math.random() * H,
        r: blur ? 4 + Math.random() * 6 : 0.7 + Math.random() * 1.6,
        vx: (Math.random() - 0.5) * 0.12,
        vy: -0.04 - Math.random() * 0.12,
        a: blur ? 0.05 + Math.random() * 0.07 : 0.25 + Math.random() * 0.5,
        ph: Math.random() * Math.PI * 2,
        blur,
        ...m,
      };
    };
    const resize = () => {
      W = cv.clientWidth;
      H = cv.clientHeight;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    for (let i = 0; i < count; i++) motes.push(spawn());

    // brilho conforme a distância do cone de luz (lampião em cima, à esquerda do centro)
    const light = (x: number, y: number) => {
      const dx = (x - W * 0.44) / (W * 0.42), dy = (y - H * 0.3) / (H * 0.75);
      return Math.max(0.15, 1 - Math.sqrt(dx * dx + dy * dy));
    };

    let raf = 0, last = performance.now(), t = 0;
    const draw = () => {
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = "lighter";
      for (const m of motes) {
        const tw = 0.65 + 0.35 * Math.sin(t * 0.0013 + m.ph);
        const a = m.a * tw * light(m.x, m.y);
        if (a < 0.01) continue;
        ctx.globalAlpha = a;
        const s = m.r * (m.blur ? 2.2 : 3.2);
        ctx.drawImage(sprite, m.x - s, m.y - s, s * 2, s * 2);
      }
      ctx.globalAlpha = 1;
    };
    const step = (now: number) => {
      const real = Math.min(50, now - last);
      last = now;
      t += real;
      const dt = real * calm;
      for (const m of motes) {
        // deriva com um leve redemoinho (correntes de ar da sala)
        m.vx += (Math.sin(t * 0.0004 + m.ph * 3 + m.y * 0.004) * 0.004 + (Math.random() - 0.5) * 0.006) * (dt / 16);
        m.vx *= 0.985;
        m.x += m.vx * (dt / 16) * (m.blur ? 1.6 : 1);
        m.y += m.vy * (dt / 16) * (m.blur ? 1.6 : 1);
        if (m.y < -20 || m.x < -20 || m.x > W + 20) Object.assign(m, spawn({ y: H + 10 }));
      }
      draw();
      raf = requestAnimationFrame(step);
    };
    const run = () => {
      cancelAnimationFrame(raf);
      if (document.hidden) return draw();
      last = performance.now();
      raf = requestAnimationFrame(step);
    };
    const onResize = () => {
      resize();
      for (const m of motes) {
        if (m.x > W) m.x = Math.random() * W;
        if (m.y > H) m.y = Math.random() * H;
      }
      draw();
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", run);
    run();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", run);
    };
  }, [count, lite]);

  if (lite)
    return (
      <div className="tv-dust lite" aria-hidden>
        <i className="small" />
        <i className="big" />
      </div>
    );
  return <canvas ref={ref} className="tv-dust" aria-hidden />;
}
