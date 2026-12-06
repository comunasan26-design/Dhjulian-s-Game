/**
 * Peças do lobby "assadas" em imagem (npm run assar): desenhos que saem iguais toda vez viram um WebP pronto,
 * em vez de o navegador recalcular filtros, ruídos e gradientes SVG a cada quadro. As imagens ficam em
 * public/tavern/m e foram fotografadas em 3x a partir da página /dev/assar.
 */
export const baked = (name: string) => `/tavern/m/${name}.webp`;

/**
 * Folga em volta de cada peça (sombras, fitas e correntes que saem da caixa do elemento).
 * Selos e moedas: fração do tamanho; os demais em px.
 */
export const PAD = { seal: 0.14, coin: 0.3, sign: 24, sinete: 0, knob: 0 };

/** moedas assadas: posições 1..COINS (as de baixo continuam desenhadas na hora) */
export const COINS = 10;
