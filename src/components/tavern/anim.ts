/**
 * Animações prontas (WebP animado, gravadas por `npm run assar animacoes`).
 * Cada vez que toca, ganha um endereço novo (blob) para começar do primeiro quadro; o arquivo é baixado uma vez só.
 * A duração vem do próprio arquivo (soma dos quadros), então o código não precisa saber quanto dura.
 */
export interface Anim {
  blob: Blob;
  ms: number;
}

const cache = new Map<string, Promise<Anim>>();

/** Baixa (uma vez) e guarda a animação. */
export function loadAnim(url: string): Promise<Anim> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`Animação ${url} não encontrada`);
        return r.arrayBuffer();
      })
      .then((buf) => ({ blob: new Blob([buf], { type: "image/webp" }), ms: webpDuration(buf) }));
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

/** Duração total (ms) de um WebP animado: soma o tempo de cada quadro (blocos ANMF). */
export function webpDuration(buf: ArrayBuffer): number {
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (buf.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WEBP") return 0;
  let ms = 0;
  for (let o = 12; o + 8 <= buf.byteLength; ) {
    const size = v.getUint32(o + 4, true);
    // ANMF: x(3) y(3) largura(3) altura(3) duração(3) ...
    if (tag(o) === "ANMF" && o + 8 + 15 <= buf.byteLength) ms += v.getUint8(o + 20) | (v.getUint8(o + 21) << 8) | (v.getUint8(o + 22) << 16);
    o += 8 + size + (size & 1);
  }
  return ms;
}
