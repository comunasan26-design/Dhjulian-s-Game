/**
 * Personagem do jogador (editor de personagem do perfil). Guardado no banco como 17 bytes:
 *
 *   0  versão (1)
 *   1  sexo           0 = masculino (padrão), 1 = feminino
 *   2  altura         0..250 -> 60..310 cm (padrão 110 = 170 cm)
 *   3  cor do cabelo  0 loiro (padrão), 1 castanho, 2 preto, 3 ruivo
 *   4  tamanho        0 curto (padrão), 1 médio, 2 longo, 3 grande (feminino)
 *   5  olhos          0 pálpebra dupla (padrão), 1 monólidos
 *   6-8 íris          r, g, b
 *   9  orelhas        0 normal (padrão), 1 elfo
 *   10 braço          0..255 (masculino; 128 = médio)
 *   11 busto          0..255 (feminino)
 *   12 quadril        0..255 (feminino)
 *   13 cintura        0..255 (feminino)
 *   14 coxas          0..255 (feminino)
 *   15 qualidade      0 baixa (padrão), 1 média, 2 alta — do modelo 3D (perfis antigos têm 15 bytes)
 *   16 visual         0 o normal (padrão), 1 Noite de gala (feminino, liberado por código; perfis antigos têm 15 ou
 *                     16 bytes)
 */
export interface Avatar {
  female: boolean;
  height: number;
  hairColor: number;
  hairLength: number;
  monolid: boolean;
  iris: [number, number, number];
  elf: boolean;
  arm: number;
  bust: number;
  hip: number;
  waist: number;
  thigh: number;
  quality: number;
  /** visual especial (SKINS), liberado por código; só vale no personagem do sexo dele */
  skin: number;
}

export const AVATAR_VERSION = 1;
export const AVATAR_BYTES = 17;
/** os perfis gravados antes da qualidade têm só os 15 primeiros bytes; os de antes do visual, 16 */
const AVATAR_BYTES_V1 = 15;
export const HEIGHT_MIN = 60;
export const HEIGHT_MAX = 310;

export const AVATAR_DEFAULT: Avatar = {
  female: false,
  height: 110,
  hairColor: 0,
  hairLength: 0,
  monolid: false,
  iris: [92, 62, 38],
  elf: false,
  arm: 128,
  bust: 128,
  hip: 128,
  waist: 128,
  thigh: 128,
  quality: 0,
  skin: 0,
};

export const HAIR_COLORS = ["Loiro", "Castanho", "Preto", "Ruivo"] as const;
const HAIR_COLOR_MAX = HAIR_COLORS.length - 1;
export const HAIR_LENGTHS = ["Curto", "Médio", "Longo", "Grande"] as const;
/** qualidade do modelo 3D (o mesmo modelo com mais ou menos triângulos e texturas maiores ou menores) */
export const QUALITIES = ["Baixa", "Média", "Alta"] as const;
const QUALITY_MAX = QUALITIES.length - 1;
/**
 * visuais: o normal e os liberados por código (female: de que sexo é o modelo dele; hairLength: se o tamanho do cabelo
 * muda nele)
 */
export const SKINS: readonly { name: string; female: boolean | null; hairLength: boolean }[] = [
  { name: "Normal", female: null, hairLength: true },
  { name: "Noite de gala", female: true, hairLength: false },
];
const SKIN_MAX = SKINS.length - 1;
/** o visual que vale para estas escolhas (0 se ele é do outro sexo) */
export const skinOf = (a: Avatar) => (SKINS[a.skin]?.female === a.female ? a.skin : 0);

export const heightCm = (a: Avatar) => HEIGHT_MIN + a.height;

const byte = (v: unknown, max = 255, def = 0) => {
  const n = typeof v === "number" ? v : typeof v === "boolean" ? +v : NaN;
  return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : def;
};

export function encodeAvatar(a: Avatar): Uint8Array<ArrayBuffer> {
  return Uint8Array.from([
    AVATAR_VERSION,
    a.female ? 1 : 0,
    byte(a.height, 250),
    byte(a.hairColor, HAIR_COLOR_MAX),
    byte(a.hairLength, 3),
    a.monolid ? 1 : 0,
    byte(a.iris[0]),
    byte(a.iris[1]),
    byte(a.iris[2]),
    a.elf ? 1 : 0,
    byte(a.arm),
    byte(a.bust),
    byte(a.hip),
    byte(a.waist),
    byte(a.thigh),
    byte(a.quality, QUALITY_MAX),
    byte(a.skin, SKIN_MAX),
  ]);
}

/** Lê os bytes guardados; qualquer coisa estranha vira o personagem padrão. */
export function decodeAvatar(b: ArrayLike<number> | null | undefined): Avatar {
  if (!b || b.length < AVATAR_BYTES_V1 || b[0] !== AVATAR_VERSION) return { ...AVATAR_DEFAULT, iris: [...AVATAR_DEFAULT.iris] };
  return {
    female: b[1] === 1,
    height: Math.min(250, b[2]),
    hairColor: Math.min(HAIR_COLOR_MAX, b[3]),
    hairLength: Math.min(3, b[4]),
    monolid: b[5] === 1,
    iris: [b[6], b[7], b[8]],
    elf: b[9] === 1,
    arm: b[10],
    bust: b[11],
    hip: b[12],
    waist: b[13],
    thigh: b[14],
    quality: b.length > AVATAR_BYTES_V1 ? Math.min(QUALITY_MAX, b[15]) : 0,
    skin: b.length > AVATAR_BYTES_V1 + 1 ? Math.min(SKIN_MAX, b[16]) : 0,
  };
}

/** Valida o que veio do navegador (objeto com os campos acima). */
export function parseAvatar(v: unknown): Avatar | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const iris = Array.isArray(o.iris) && o.iris.length === 3 ? (o.iris.map((c) => byte(c)) as [number, number, number]) : null;
  if (!iris || typeof o.female !== "boolean" || typeof o.monolid !== "boolean" || typeof o.elf !== "boolean") return null;
  return {
    female: o.female,
    height: byte(o.height, 250, AVATAR_DEFAULT.height),
    hairColor: byte(o.hairColor, HAIR_COLOR_MAX),
    hairLength: byte(o.hairLength, 3),
    monolid: o.monolid,
    iris,
    elf: o.elf,
    arm: byte(o.arm, 255, 128),
    bust: byte(o.bust, 255, 128),
    hip: byte(o.hip, 255, 128),
    waist: byte(o.waist, 255, 128),
    thigh: byte(o.thigh, 255, 128),
    quality: byte(o.quality, QUALITY_MAX),
    skin: byte(o.skin, SKIN_MAX),
  };
}

export const sameAvatar = (a: Avatar, b: Avatar) => encodeAvatar(a).every((v, i) => v === encodeAvatar(b)[i]);

/** Pesos dos targets do MakeHuman para este personagem (veja scripts/personagem.mts). */
export function avatarWeights(a: Avatar): Record<string, number> {
  const w: Record<string, number> = { [a.female ? "female" : "male"]: 1 };
  const range = (name: string, v: number) => {
    if (v < 128) w[`${name}-`] = (128 - v) / 128;
    else if (v > 128) w[`${name}+`] = (v - 128) / 127;
  };
  if (a.female) {
    range("bust", a.bust);
    range("hips", a.hip);
    range("waist", a.waist);
    range("thigh", a.thigh);
  } else range("arm", a.arm);
  if (a.elf) w.elf = 1;
  if (a.monolid) w.monolid = 1;
  return w;
}
