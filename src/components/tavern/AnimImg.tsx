"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { loadAnim } from "./anim";

/**
 * Toca uma animação pronta (WebP animado) uma vez, do primeiro quadro.
 * onStart recebe a duração quando ela aparece; onDone é chamado no fim (ou depois de `fallbackMs` se não carregar).
 */
export function AnimImg({
  src,
  onStart,
  onDone,
  fallbackMs = 4000,
  className,
  style,
}: {
  src: string;
  onStart?: (ms: number) => void;
  onDone?: () => void;
  fallbackMs?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const cb = useRef({ onStart, onDone });
  useEffect(() => {
    cb.current = { onStart, onDone };
  });
  useEffect(() => {
    let alive = true;
    let u: string | null = null;
    let end: ReturnType<typeof setTimeout> | undefined;
    const fallback = setTimeout(() => cb.current.onDone?.(), fallbackMs);
    loadAnim(src)
      .then((a) => {
        if (!alive) return;
        clearTimeout(fallback);
        u = URL.createObjectURL(a.blob);
        setUrl(u);
        cb.current.onStart?.(a.ms);
        end = setTimeout(() => cb.current.onDone?.(), a.ms);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      clearTimeout(fallback);
      clearTimeout(end);
      if (u) URL.revokeObjectURL(u);
    };
  }, [src, fallbackMs]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt="" aria-hidden draggable={false} className={className} style={style} /> : null;
}
