/**
 * Molde da roupa (vestido da taverna / camisa com colete), medido na malha neutra do MakeHuman (metros, y para cima,
 * rosto para +z). As mesmas contas servem para o bake (scripts/personagem.mts: que pele fica escondida pela roupa)
 * e para o shader da roupa (build.ts: cor e recorte de cada pixel), então o decote, as alças e as mangas saem lisos
 * mesmo com a malha da roupa sendo grossa.
 */

/** alça: de STRAP_IN a STRAP_OUT da linha do meio */
export const STRAP_IN = 0.085;
export const STRAP_OUT = 0.125;
/** borda de cima do corpete na frente e nas costas */
export const TOP_FRONT = 0.442;
export const TOP_BACK = 0.405;
/** faixa franzida da chemise acima do corpete (frente) */
export const BAND = 0.03;
/** fim da manga bufante (fração do ombro ao cotovelo) */
export const PUFF_END = 0.62;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 0 nas costas, 1 na frente */
export const frontness = (z: number) => smooth(-0.03, 0.03, z);
export const topLine = (z: number) => TOP_BACK + (TOP_FRONT - TOP_BACK) * frontness(z);

/**
 * Onde o vestido deixa a pele à mostra (decote quadrado entre as alças e o braço abaixo da manga bufante), com uma
 * folga `m` (m > 0 aumenta a área): a pele que fica embaixo da beira da roupa continua desenhada.
 */
export function dressOpen(p: ArrayLike<number>, sleeve: boolean, t: number, m: number): boolean {
  if (sleeve) return t > PUFF_END - m * 4;
  return Math.abs(p[0]) < STRAP_IN + m && p[1] > topLine(p[2]) + (frontness(p[2]) > 0.5 ? BAND : 0) - m;
}

/** posição (0..1+) ao longo do segmento a-b */
export function along(p: ArrayLike<number>, a: ArrayLike<number>, b: ArrayLike<number>): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  return ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2);
}
