import { describe, expect, it } from "vitest";
import { AVATAR_BYTES, AVATAR_DEFAULT, avatarWeights, decodeAvatar, encodeAvatar, heightCm, parseAvatar, sameAvatar, skinOf, type Avatar } from "./avatar";

const sample: Avatar = {
  female: true,
  height: 250,
  hairColor: 2,
  hairLength: 3,
  monolid: true,
  iris: [10, 200, 30],
  elf: true,
  arm: 0,
  bust: 255,
  hip: 7,
  waist: 128,
  thigh: 200,
  quality: 2,
  skin: 1,
};

describe("personagem", () => {
  it("padrão: masculino, 170 cm, loiro, curto, pálpebra dupla, orelhas normais", () => {
    expect(AVATAR_DEFAULT.female).toBe(false);
    expect(heightCm(AVATAR_DEFAULT)).toBe(170);
    expect([AVATAR_DEFAULT.hairColor, AVATAR_DEFAULT.hairLength]).toEqual([0, 0]);
    expect(AVATAR_DEFAULT.monolid).toBe(false);
    expect(AVATAR_DEFAULT.elf).toBe(false);
  });

  it("guarda em 17 bytes e lê de volta igual", () => {
    const b = encodeAvatar(sample);
    expect(b.length).toBe(AVATAR_BYTES);
    expect(decodeAvatar(b)).toEqual(sample);
    expect(heightCm(sample)).toBe(310);
  });

  it("lê os perfis antigos, de 15 bytes (sem a qualidade): qualidade baixa", () => {
    const old = encodeAvatar(sample).slice(0, 15);
    expect(decodeAvatar(old)).toEqual({ ...sample, quality: 0, skin: 0 });
  });

  it("lê os perfis de 16 bytes (sem o visual): o normal", () => {
    expect(decodeAvatar(encodeAvatar(sample).slice(0, 16))).toEqual({ ...sample, skin: 0 });
  });

  it("o visual só vale no personagem do sexo dele", () => {
    expect(skinOf(sample)).toBe(1);
    expect(skinOf({ ...sample, female: false })).toBe(0);
    expect(skinOf(AVATAR_DEFAULT)).toBe(0);
  });

  it("bytes estranhos viram o personagem padrão", () => {
    expect(decodeAvatar(null)).toEqual(AVATAR_DEFAULT);
    expect(decodeAvatar(new Uint8Array(3))).toEqual(AVATAR_DEFAULT);
    expect(decodeAvatar(Uint8Array.from([9, ...new Array(14).fill(0)]))).toEqual(AVATAR_DEFAULT);
  });

  it("valida e limita o que vem do navegador", () => {
    expect(parseAvatar({ ...sample, height: 999, hairColor: 7, iris: [300, -5, 1.6], quality: 9, skin: 40 })).toMatchObject({ height: 250, hairColor: 3, iris: [255, 0, 2], quality: 2, skin: 1 });
    // (o navegador de antes da qualidade não manda o campo)
    expect(parseAvatar({ ...sample, quality: undefined, skin: undefined })).toMatchObject({ quality: 0, skin: 0 });
    expect(parseAvatar({ ...sample, female: "sim" })).toBeNull();
    expect(parseAvatar({ ...sample, iris: [1, 2] })).toBeNull();
    expect(parseAvatar(null)).toBeNull();
    expect(sameAvatar(parseAvatar(sample)!, sample)).toBe(true);
  });

  it("pesos dos targets: faixas em volta de 128 e partes de cada sexo", () => {
    expect(avatarWeights(AVATAR_DEFAULT)).toEqual({ male: 1 });
    const w = avatarWeights(sample);
    expect(w.female).toBe(1);
    expect(w["bust+"]).toBe(1);
    expect(w["hips-"]).toBeCloseTo(121 / 128);
    expect(w["waist-"] ?? w["waist+"]).toBeUndefined();
    expect(w["arm-"]).toBeUndefined(); // braço só no masculino
    expect([w.elf, w.monolid]).toEqual([1, 1]);
  });
});
