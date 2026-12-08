import { describe, expect, it } from "vitest";
import { SKINS } from "./avatar";
import { CODE_LENGTH, codeSkins, normalizeCode, skinForCode } from "./codes";

describe("códigos do personagem", () => {
  it("cada código libera um visual que existe (e não o normal)", () => {
    for (const s of codeSkins()) {
      expect(SKINS[s]).toBeDefined();
      expect(s).toBeGreaterThan(0);
    }
  });

  it("escreve só letras e números, em maiúsculas", () => {
    expect(normalizeCode("ab c-12")).toBe("ABC12");
  });

  it("código errado ou do tamanho errado não libera nada", async () => {
    expect(await skinForCode("A".repeat(CODE_LENGTH))).toBeNull();
    expect(await skinForCode("ABC")).toBeNull();
  });
});
