/**
 * Pergaminho do Salão dos Heróis em 3D: dois rolos de madeira (modelo do Meshy) e o papel entre eles. O papel é uma
 * malha que fica deitada na mesa entre os rolos e se enrola em espiral no rolo de baixo; abrir e fechar é o rolo de
 * baixo rolando pela mesa (girando junto) e o papel desenrolando ou enrolando atrás dele. O ranking é desenhado num
 * canvas que vira a textura da frente do papel; o verso é só o pergaminho.
 */
import * as THREE from "three";
import { clamp01, DEG, ease, Mesa3D, mix, model, Tampo } from "./mesa3d";

/** largura do papel (px da cena) */
export const PAPER_W = 396;
/** raio da madeira do rolo, onde o papel se prende */
const CORE = 9.5;
/** espessura do papel enrolado (grossa de propósito: o rolo fechado fica do tamanho do desenho antigo) */
const THICK = 2.1;
/** papel preso ao rolo de cima */
const S_TOP = 34;
const DS = 3;
const COLS = 14;

const rollR = (len: number) => Math.sqrt(CORE * CORE + (THICK * Math.max(0, len)) / Math.PI);

export interface HeroRow {
  rank: number;
  username: string;
  rating: number;
  provisional: boolean;
  me: boolean;
  label?: string;
}

export interface PaperFonts {
  title: string;
  text: string;
}

const PX = 1024 / PAPER_W;

function img(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });
}

/** borda rasgada dos lados (deslocamento em px da cena ao longo do comprimento) */
function tear(seed: number) {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const ph = [rnd() * 6.3, rnd() * 6.3, rnd() * 6.3];
  return (y: number) => 1.6 + 1.2 * Math.sin(y * 0.09 + ph[0]) + 0.8 * Math.sin(y * 0.23 + ph[1]) + 0.6 * Math.sin(y * 0.61 + ph[2]) + rnd() * 0.9;
}

/**
 * Frente e verso do papel (canvas). `L` é o comprimento todo; o conteúdo começa em `top` (logo depois do rolo de
 * cima). Linhas com `metal`/moedas usam as imagens assadas do lobby.
 */
/** quanto do papel vem da luz da cena e quanto é a cor da textura direto (para bater com os papéis em HTML) */
const PAPER_LIT = 0x5a5a5a, PAPER_GLOW = 0.92;

export async function paperTextures(rows: HeroRow[] | null, L: number, top: number, fonts: PaperFonts, coin: (rank: number) => string | null): Promise<[HTMLCanvasElement, HTMLCanvasElement]> {
  const W = 1024, H = Math.round(L * PX);
  const parch = await img("/tavern/parchment.webp");
  const coins = new Map<number, HTMLImageElement>();
  await Promise.all(
    (rows ?? []).map(async (r) => {
      const src = coin(r.rank);
      if (src) coins.set(r.rank, await img(src).catch(() => null as unknown as HTMLImageElement));
    }),
  );
  await Promise.all([document.fonts.load(`400 40px ${fonts.title}`), document.fonts.load(`500 30px ${fonts.text}`), document.fonts.load(`700 30px ${fonts.text}`)]).catch(() => undefined);

  const make = (front: boolean) => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d")!;
    // papel com as beiradas dos lados rasgadas
    const l = tear(front ? 7 : 7), r = tear(19);
    g.beginPath();
    g.moveTo(l(0) * PX, 0);
    for (let y = 0; y <= L; y += 2) g.lineTo(l(y) * PX, y * PX);
    for (let y = L; y >= 0; y -= 2) g.lineTo(W - r(y) * PX, y * PX);
    g.closePath();
    g.save();
    g.clip();
    g.fillStyle = g.createPattern(parch, "repeat")!;
    g.fillRect(0, 0, W, H);
    // escurece perto das beiradas
    const sideG = g.createLinearGradient(0, 0, W, 0);
    sideG.addColorStop(0, "rgba(60,30,8,.35)");
    sideG.addColorStop(0.06, "rgba(60,30,8,0)");
    sideG.addColorStop(0.94, "rgba(60,30,8,0)");
    sideG.addColorStop(1, "rgba(60,30,8,.35)");
    g.fillStyle = sideG;
    g.fillRect(0, 0, W, H);
    g.restore();
    if (!front) return c;

    g.save();
    g.scale(PX, PX);
    // mancha de caneca
    const st = g.createRadialGradient(PAPER_W - 70, top + 380, 30, PAPER_W - 70, top + 380, 62);
    st.addColorStop(0, "rgba(90,50,15,0)");
    st.addColorStop(0.8, "rgba(90,50,15,.18)");
    st.addColorStop(1, "rgba(90,50,15,0)");
    g.fillStyle = st;
    g.fillRect(PAPER_W - 140, top + 310, 140, 140);
    const ink = "#1e0d05", red = "#8e1a10";
    // título com a capitular vermelha e os pontinhos dos lados
    let y = top + 46;
    g.textBaseline = "alphabetic";
    g.font = `400 46px ${fonts.title}`;
    const cap = "S";
    const capW = g.measureText(cap).width;
    g.font = `400 36px ${fonts.title}`;
    const rest = "alão dos Heróis";
    const restW = g.measureText(rest).width;
    const tw = capW + restW;
    const x = (PAPER_W - tw) / 2;
    g.fillStyle = red;
    g.font = `400 46px ${fonts.title}`;
    g.fillText(cap, x, y);
    g.fillStyle = ink;
    g.font = `400 36px ${fonts.title}`;
    g.fillText(rest, x + capW, y);
    g.fillStyle = red;
    for (const side of [-1, 1])
      for (let k = 0; k < 4; k++) {
        const dx = side < 0 ? x - 14 - k * 8 : x + tw + 14 + k * 8;
        g.beginPath();
        g.arc(dx, y - 11, 2.2, 0, Math.PI * 2);
        g.fill();
      }
    y += 18;
    if (!rows || !rows.length) {
      g.fillStyle = ink;
      g.font = `500 26px ${fonts.text}`;
      g.textAlign = "center";
      const lines = rows ? ["Nenhum herói ainda.", "Vença uma ranqueada e", "grave seu nome aqui."] : ["…"];
      lines.forEach((t, i) => g.fillText(t, PAPER_W / 2, y + 60 + i * 34));
      g.restore();
      return c;
    }
    for (const row of rows) {
      const cy = y + 30;
      if (row.me) {
        const hg = g.createRadialGradient(PAPER_W * 0.45, cy, 10, PAPER_W * 0.45, cy, PAPER_W * 0.42);
        hg.addColorStop(0, "rgba(140,25,15,.16)");
        hg.addColorStop(1, "rgba(140,25,15,0)");
        g.fillStyle = hg;
        g.fillRect(24, y + 2, PAPER_W - 48, 56);
      }
      // moeda (imagem assada tem 30% de folga em volta)
      const ci = coins.get(row.rank);
      if (ci) g.drawImage(ci, 24 - 44 * 0.3, cy - 22 - 44 * 0.3, 44 * 1.6, 44 * 1.6);
      else {
        g.fillStyle = "#6d6a66";
        g.beginPath();
        g.arc(46, cy, 20, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "#f2eee6";
        g.font = `700 18px ${fonts.text}`;
        g.textAlign = "center";
        g.fillText(String(row.rank), 46, cy + 6);
        g.textAlign = "left";
      }
      // nome (inicial vermelha) e rating à direita
      const name = row.label ?? row.username;
      g.font = `${row.me ? 700 : 500} 29px ${fonts.text}`;
      g.textAlign = "left";
      const nx = 82;
      const rt = String(row.rating);
      g.font = `600 29px ${fonts.text}`;
      const rw = g.measureText(rt).width + (row.provisional ? 20 : 0);
      g.font = `${row.me ? 700 : 500} 29px ${fonts.text}`;
      const maxW = PAPER_W - 24 - rw - 14 - nx;
      let nm = name;
      while (nm.length > 1 && g.measureText(nm).width > maxW) nm = nm.slice(0, -1);
      if (nm !== name) nm = nm.slice(0, -1) + "…";
      g.fillStyle = red;
      g.fillText(nm[0], nx, cy + 9);
      g.fillStyle = row.me ? "#7a140d" : ink;
      g.fillText(nm.slice(1), nx + g.measureText(nm[0]).width, cy + 9);
      g.font = `600 29px ${fonts.text}`;
      g.fillStyle = ink;
      g.textAlign = "right";
      g.fillText(rt, PAPER_W - 24 - (row.provisional ? 20 : 0), cy + 9);
      if (row.provisional) {
        const qx = PAPER_W - 32, qy = cy - 6;
        g.fillStyle = "#c98f2e";
        g.beginPath();
        g.arc(qx, qy, 7.5, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "#2a1606";
        g.font = `700 12px ${fonts.text}`;
        g.textAlign = "center";
        g.fillText("?", qx, qy + 4.5);
      }
      g.textAlign = "left";
      // linha entre as linhas
      const lg = g.createLinearGradient(24, 0, PAPER_W - 24, 0);
      lg.addColorStop(0, "rgba(70,40,15,0)");
      lg.addColorStop(0.12, "rgba(70,40,15,.3)");
      lg.addColorStop(0.88, "rgba(70,40,15,.3)");
      lg.addColorStop(1, "rgba(70,40,15,0)");
      g.fillStyle = lg;
      g.fillRect(24, y + 59, PAPER_W - 48, 1);
      y += 60;
    }
    g.restore();
    return c;
  };
  return [make(true), make(false)];
}

export class Rolo3D extends Mesa3D {
  /** centro do pergaminho aberto, girado no plano da mesa */
  private holder = new THREE.Group();
  private inner = new THREE.Group();
  private topRod: THREE.Mesh | null = null;
  private botRod: THREE.Mesh | null = null;
  private geo: THREE.BufferGeometry;
  private front: THREE.MeshStandardMaterial;
  private back: THREE.MeshStandardMaterial;
  private rowsN: number;
  private u = 0;
  readonly uMin: number;
  readonly uMax: number;
  private openK = 1;
  private anim = 0;

  /** `L`: comprimento do papel; `open`: quanto fica à mostra aberto (px da cena) */
  constructor(
    canvas: HTMLCanvasElement,
    tampo: Tampo,
    readonly L: number,
    open: number,
  ) {
    super(canvas, tampo);
    this.rowsN = Math.ceil(L / DS);
    const nv = (COLS + 1) * (this.rowsN + 1);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
    const uv = new Float32Array(nv * 2);
    const idx: number[] = [];
    for (let j = 0; j <= this.rowsN; j++)
      for (let i = 0; i <= COLS; i++) {
        const k = j * (COLS + 1) + i;
        uv[k * 2] = i / COLS;
        uv[k * 2 + 1] = 1 - Math.min(L, j * DS) / L;
        if (i < COLS && j < this.rowsN) {
          const a = k, b = k + 1, d = k + COLS + 1, e = d + 1;
          idx.push(a, d, b, b, d, e);
        }
      }
    this.geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    this.geo.setIndex(idx);
    this.front = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, alphaTest: 0.5, side: THREE.FrontSide, color: PAPER_LIT, emissive: 0xffffff, emissiveIntensity: PAPER_GLOW, toneMapped: false });
    this.back = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, alphaTest: 0.5, side: THREE.BackSide, color: PAPER_LIT, emissive: 0xe8dcc8, emissiveIntensity: PAPER_GLOW, toneMapped: false });
    for (const m of [this.front, this.back]) {
      const mesh = new THREE.Mesh(this.geo, m);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaTest: 0.5 });
      this.inner.add(mesh);
    }
    this.uMax = Math.min(open, L - S_TOP - 2 * Math.PI * CORE * 0.8);
    // fechado: os dois rolos encostados
    let um = 40;
    for (let it = 0; it < 4; it++) um = rollR(S_TOP) + rollR(L - S_TOP - um) + 1;
    this.uMin = um;
    this.u = this.uMin;
    this.holder.add(this.inner);
    this.table.add(this.holder);
  }

  /** onde fica na mesa: centro (px, py) do pergaminho aberto e giro no plano (graus, como o CSS) */
  place(px: number, py: number, rot: number) {
    this.holder.position.copy(this.tampo.local(px, py, 0));
    this.holder.rotation.z = -rot * DEG;
    // o rolo de cima fica no alto: metade do aberto para o fundo
    this.inner.position.set(0, (this.uMax + rollR(S_TOP) + rollR(this.L - S_TOP - this.uMax)) / 2, 0);
  }

  /** começo do conteúdo no papel (px da cena a partir da ponta de cima) */
  static contentTop() {
    return S_TOP + 6;
  }

  /** comprimento do papel e quanto fica à mostra aberto para `content` px de conteúdo */
  static sizes(content: number): { L: number; open: number } {
    const open = content + 16;
    return { L: Math.ceil(S_TOP + open + 2 * Math.PI * CORE * 0.8 + 4), open };
  }

  /** põe o centro do rolo de cima em (px, py) do plano, girado `rot` graus em volta do meio do pergaminho */
  placeTop(px: number, py: number, rot: number) {
    const half = (this.uMax + rollR(S_TOP) + rollR(this.L - S_TOP - this.uMax)) / 2;
    // (como no CSS, o giro é em volta do meio; o rolo de cima sai do lugar só um tiquinho)
    this.place(px, py + half, rot);
    return { cx: px, cy: py + half, half };
  }

  async load() {
    const [a, b] = await Promise.all([model("rolo"), model("rolo")]);
    this.topRod = a;
    this.botRod = b;
    this.inner.add(a, b);
    this.update();
  }

  setPaper(front: HTMLCanvasElement, back: HTMLCanvasElement) {
    for (const [m, c] of [
      [this.front, front],
      [this.back, back],
    ] as const) {
      m.map?.dispose();
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      m.map = t;
      // a textura também é emissiva: o papel fica com a cor dos papéis em HTML, e a luz só dá o volume do rolo
      m.emissiveMap = t;
      m.needsUpdate = true;
    }
    this.invalidate();
  }

  get isOpen() {
    return this.openK > 0.5;
  }

  /** abre ou fecha (rolando); `instant` pula a animação */
  setOpen(open: boolean, instant = false, onDone?: () => void) {
    const target = open ? 1 : 0;
    const id = ++this.anim;
    if (instant) {
      this.openK = target;
      this.update();
      onDone?.();
      return;
    }
    const from = this.openK, t0 = performance.now();
    const dur = 1100 * Math.abs(target - from) + 1;
    this.animate((t) => {
      if (id !== this.anim) return false;
      const k = clamp01((t - t0) / dur);
      this.openK = mix(from, target, ease.inOut(k));
      this.update();
      if (k >= 1) onDone?.();
      return k < 1;
    });
  }

  /** recalcula o papel e os rolos para a abertura atual */
  private update() {
    const u = mix(this.uMin, this.uMax, this.openK);
    this.u = u;
    const L = this.L;
    const pos = this.geo.attributes.position as THREE.BufferAttribute;
    const RT = rollR(S_TOP);
    const l = L - S_TOP - u;
    const R0 = rollR(l);
    // ângulos acumulados no rolo de cima (de dentro para fora) e no de baixo (de fora para dentro)
    let phiEnd = 0;
    let lastBot = -1, phiBot = 0;
    const topPhi = new Float32Array(this.rowsN + 1);
    {
      // do ponto de contato (s = S_TOP) para dentro (s = 0)
      let phi = 0, prev = S_TOP;
      for (let j = Math.floor(S_TOP / DS); j >= 0; j--) {
        const s = j * DS;
        const mid = (s + prev) / 2;
        phi += (prev - s) / rollR(mid);
        topPhi[j] = phi;
        prev = s;
      }
    }
    for (let j = 0; j <= this.rowsN; j++) {
      const s = Math.min(L, j * DS);
      let y: number, z: number;
      if (s <= S_TOP) {
        const r = rollR(s), phi = topPhi[j];
        y = r * Math.sin(phi);
        z = RT - r * Math.cos(phi);
      } else if (s <= S_TOP + u) {
        y = -(s - S_TOP);
        z = 0.3;
      } else {
        const sig = s - S_TOP - u;
        const prev = lastBot < 0 ? 0 : lastBot;
        const r = rollR(l - sig);
        phiBot += (sig - prev) / rollR(l - (sig + prev) / 2);
        lastBot = sig;
        y = -u - r * Math.sin(phiBot);
        z = R0 - r * Math.cos(phiBot);
        phiEnd = phiBot;
      }
      for (let i = 0; i <= COLS; i++) pos.setXYZ(j * (COLS + 1) + i, (i / COLS - 0.5) * PAPER_W, y, z);
    }
    pos.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.geo.computeBoundingSphere();
    if (this.topRod) this.topRod.position.set(0, 0, RT);
    if (this.botRod) {
      // a ponta de dentro do papel está presa na madeira: o rolo gira junto com ela
      if (lastBot < 0) phiEnd = 0;
      this.botRod.position.set(0, -u, R0);
      this.botRod.rotation.x = -phiEnd;
    }
    this.invalidate();
  }
}
