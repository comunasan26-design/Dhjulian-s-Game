import { describe, expect, it } from "vitest";
import { AVATAR_DEFAULT } from "../lib/avatar";
import { applyMesa3D, createMesa3D, lugares, MESA, MIRA, mesa3dView, PERIMETRO, RECUO, stepMesa3DBots, type Rng } from "./mesa3d";

/** sorteio previsível */
function rng(seed = 1): Rng {
  let s = seed;
  return { int: (max) => ((s = (s * 1103515245 + 12345) % 2 ** 31), s % max) };
}

const humans = [
  { id: "a", name: "Ana", avatar: AVATAR_DEFAULT },
  { id: "b", name: "Beto", avatar: { ...AVATAR_DEFAULT, height: 200 } },
];

describe("lugares em volta da mesa", () => {
  it("de 2 a 9, a RECUO da borda, virados para a mesa e espaçados por igual", () => {
    for (let n = 2; n <= 9; n++) {
      const ls = lugares(n);
      expect(ls).toHaveLength(n);
      const half = (MESA.comp - MESA.larg) / 2;
      for (const l of ls) {
        // distância até o "osso" da mesa (o segmento do meio) = meia largura + recuo
        const cx = Math.max(-half, Math.min(half, l.x));
        expect(Math.hypot(l.x - cx, l.z)).toBeCloseTo(MESA.larg / 2 + RECUO, 5);
        // olhando para o osso
        const fx = Math.sin(l.yaw), fz = Math.cos(l.yaw);
        expect(fx * (cx - l.x) + fz * (0 - l.z)).toBeGreaterThan(0);
      }
      // vizinhos longe um do outro (a reta entre eles é mais curta que o caminho em volta)
      for (let i = 0; i < n; i++) {
        const a = ls[i], b = ls[(i + 1) % n];
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan((PERIMETRO / n) * 0.5);
      }
    }
  });
});

describe("mesa da sala de depuração", () => {
  it("dá 5 cartas a cada um e só mostra a própria mão", () => {
    const s = createMesa3D(humans, [{ id: "bot-1", name: "Grimbold" }], rng(), 1000);
    expect(s.seats.map((p) => p.bot)).toEqual([false, false, true]);
    for (const p of s.seats) expect(s.hands[p.id]).toHaveLength(5);
    const v = mesa3dView(s, "a");
    expect(v.hand).toEqual(s.hands.a);
    expect(v.counts).toEqual({ a: 5, b: 5, "bot-1": 5 });
    expect(JSON.stringify(v)).not.toContain(JSON.stringify(s.hands.b));
  });

  it("jogar, pegar de volta e comprar", () => {
    const s = createMesa3D(humans, [], rng(), 0);
    const c = s.hands.a[0];
    expect(applyMesa3D(s, "a", { t: "jogar", uid: c.uid, x: 9, z: -9, rot: 0.3 }, rng())).toBeNull();
    expect(s.table).toHaveLength(1);
    // dentro da mesa
    expect(s.table[0]).toMatchObject({ uid: c.uid, x: MESA.comp / 2, z: -MESA.larg / 2, by: "a" });
    expect(applyMesa3D(s, "a", { t: "jogar", uid: c.uid, x: 0, z: 0, rot: 0 }, rng())).toMatch(/mão/);
    expect(applyMesa3D(s, "b", { t: "pegar", uid: c.uid }, rng())).toBeNull();
    expect(s.hands.b.at(-1)).toEqual({ uid: c.uid, def: c.def });
    expect(applyMesa3D(s, "a", { t: "comprar", deck: "door" }, rng())).toBeNull();
    expect(s.hands.a).toHaveLength(5);
    expect(applyMesa3D(s, "x", { t: "comprar", deck: "door" }, rng())).toMatch(/não está/);
  });

  it("os bots põem cartas na frente do lugar deles (e às vezes fazem um emote)", () => {
    const s = createMesa3D([humans[0]], [{ id: "bot-1", name: "Grimbold" }], rng(), 0);
    expect(stepMesa3DBots(s, rng(), 1000)).toBe(false);
    const r = rng(7);
    for (let t = 0; t < 40; t++) stepMesa3DBots(s, r, s.botNextAt);
    expect(s.table.length).toBeGreaterThan(22);
    expect(s.emotes?.every((e) => e.by === "bot-1" && e.e !== "dedo")).toBe(true);
    const l = lugares(2)[1];
    for (const c of s.table) {
      expect(c.by).toBe("bot-1");
      // mais perto do lugar do bot do que do outro
      const o = lugares(2)[0];
      expect(Math.hypot(c.x - l.x, c.z - l.z)).toBeLessThan(Math.hypot(c.x - o.x, c.z - o.z));
    }
    expect(s.hands["bot-1"].length).toBeGreaterThan(0);
  });

  it("cartas na mesa e emotes (um de cada vez; os outros veem pela lista)", () => {
    const s = createMesa3D(humans, [], rng(), 0);
    expect(applyMesa3D(s, "a", { t: "mao", naMesa: true }, rng(), 0)).toBeNull();
    expect(s.seats[0].maoNaMesa).toBe(true);
    expect(mesa3dView(s, "b", 0).seats[0].maoNaMesa).toBe(true);
    expect(applyMesa3D(s, "a", { t: "mao", naMesa: false }, rng(), 0)).toBeNull();
    expect(s.seats[0].maoNaMesa).toBeUndefined();
    expect(applyMesa3D(s, "a", { t: "emote", e: "palmas" }, rng(), 1000)).toBeNull();
    expect(applyMesa3D(s, "a", { t: "emote", e: "joinha" }, rng(), 2000)).toMatch(/Espere/);
    expect(applyMesa3D(s, "b", { t: "emote", e: "dedo" }, rng(), 2000)).toBeNull();
    expect(applyMesa3D(s, "a", { t: "emote", e: "joinha" }, rng(), 4500)).toBeNull();
    // (um emote que não existe)
    expect(applyMesa3D(s, "a", { t: "emote", e: "x" as never }, rng(), 9000)).toMatch(/inválido/);
    const v = mesa3dView(s, "b", 5000);
    expect(v.emotes.map((e) => [e.id, e.by, e.e])).toEqual([
      [1, "a", "palmas"],
      [2, "b", "dedo"],
      [3, "a", "joinha"],
    ]);
    // depois de um tempo saem da lista
    expect(mesa3dView(s, "b", 13_000).emotes.map((e) => e.id)).toEqual([3]);
  });

  it("o emote leva para onde a pessoa olha (dentro dos limites do olhar)", () => {
    const s = createMesa3D(humans, [], rng(), 0);
    expect(applyMesa3D(s, "a", { t: "emote", e: "joinha", yaw: 0.4, pitch: -0.2 }, rng(), 0)).toBeNull();
    expect(applyMesa3D(s, "b", { t: "emote", e: "dedo", yaw: 9, pitch: "x" as never }, rng(), 0)).toBeNull();
    expect(applyMesa3D(s, "a", { t: "emote", e: "palmas" }, rng(), 5000)).toBeNull();
    expect(s.emotes?.map((e) => [e.e, e.yaw, e.pitch])).toEqual([
      ["joinha", 0.4, -0.2],
      ["dedo", MIRA.yaw, 0],
      ["palmas", 0, 0],
    ]);
  });

  it("o bot faz o emote olhando para outra pessoa da mesa", () => {
    const s = createMesa3D([humans[0]], [{ id: "bot-1", name: "Grimbold" }, { id: "bot-2", name: "Brunilda" }], rng(), 0);
    const r = rng(3);
    for (let t = 0; t < 80; t++) stepMesa3DBots(s, r, s.botNextAt);
    const ls = lugares(3);
    expect(s.emotes?.length).toBeGreaterThan(0);
    for (const e of s.emotes ?? []) {
      const i = s.seats.findIndex((p) => p.id === e.by);
      const a = ls[i];
      // a direção é a de um dos outros lugares (virando no máximo o que a câmera vira)
      const acerta = ls.some((b, j) => {
        if (j === i) return false;
        const rel = Math.atan2(b.x - a.x, b.z - a.z) - a.yaw;
        const yaw = Math.max(-MIRA.yaw, Math.min(MIRA.yaw, Math.atan2(Math.sin(rel), Math.cos(rel))));
        return Math.abs(yaw - (e.yaw ?? 9)) < 0.002;
      });
      expect(acerta).toBe(true);
    }
  });
});
