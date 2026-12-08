/**
 * Códigos do editor de personagem (o botão "Código"): cada um libera um visual (SKINS, em ./avatar). Aqui fica só o
 * SHA-256 de cada código (com o prefixo abaixo), não o código: o repositório é público.
 */
import { SKINS } from "./avatar";

export const CODE_LENGTH = 12;
const SALT = "dhjulian-codigo:";

/** SHA-256 (hex) de "dhjulian-codigo:<CÓDIGO>" -> o visual que ele libera */
const CODES: Record<string, number> = {
  "20d8e362c3379283fb2486aec03d8c59c25f70d54fbed0677a62ef4d72ecf87a": 1,
};

/** O código escrito do jeito que a carta aceita: só letras e números, em maiúsculas. */
export const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * O visual que o código libera; null se o código não existe; undefined se este navegador não sabe conferir (o
 * crypto.subtle só existe em páginas seguras: https ou localhost).
 */
export async function skinForCode(code: string): Promise<number | null | undefined> {
  const c = normalizeCode(code);
  if (c.length !== CODE_LENGTH) return null;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return undefined;
  const d = new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(SALT + c)));
  const skin = CODES[[...d].map((b) => b.toString(16).padStart(2, "0")).join("")];
  return skin !== undefined && SKINS[skin] ? skin : null;
}

/** os visuais que algum código libera (para conferir nos testes) */
export const codeSkins = () => Object.values(CODES);
