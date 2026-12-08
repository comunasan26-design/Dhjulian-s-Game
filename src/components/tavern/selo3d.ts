/**
 * Selo de cera da ranqueada em 3D: a cera e o sinete são modelos do Meshy; a marca do carimbo (espadas cruzadas e
 * o letreiro em volta) é um relevo pintado num canvas e aplicado só na face de cima da cera (o sombreamento muda
 * conforme a luz), então ela pode aparecer aos poucos no instante do carimbo.
 */
import * as THREE from "three";
import { clamp01, DEG, ease, Mesa3D, mix, model, type Rect, Tampo } from "./mesa3d";

/** caminhos do <symbol id="tv-i-swords"> (Art.tsx), 64x64: uma espada; a outra é o espelho */
const SWORD = ["M6 4 L15 6 L43 34 L34 43 L6 15 Z", "M28 47 L32 43 L43 32 L47 28 L52 33 L33 52 Z", "M41 45 L45 41 L54 50 L50 54 Z"];
const SEAL_TEXT = "RANQUEADA · DHJULIAN'S GAME ·";

/**
 * Mapa da marca (512x512): r,g = inclinação do relevo (0,5 = plano), b = sombra das partes fundas, a = onde vale.
 * O sinete afunda um disco liso na cera; o desenho gravado nele sobe em relevo.
 */
function emblemMap(font: string): THREE.Texture {
  const S = 512, c = S / 2;
  const h = document.createElement("canvas");
  h.width = h.height = S;
  const g = h.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, S, S);
  // fundo do disco (afundado) = cinza; desenho e letras (sobem) = branco
  g.fillStyle = "#606060";
  g.beginPath();
  g.arc(c, c, S * 0.47, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#fff";
  g.strokeStyle = "#fff";
  // aros do letreiro
  g.lineWidth = 6;
  for (const r of [0.455, 0.3]) {
    g.beginPath();
    g.arc(c, c, S * r, 0, Math.PI * 2);
    g.stroke();
  }
  // letreiro em volta (de cima, lido de fora)
  g.font = `700 ${S * 0.075}px ${font}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const chars = [...SEAL_TEXT];
  const rr = S * 0.378;
  chars.forEach((ch, i) => {
    const a = -Math.PI / 2 + (i / chars.length) * Math.PI * 2 + 0.1;
    g.save();
    g.translate(c + Math.cos(a) * rr, c + Math.sin(a) * rr);
    g.rotate(a + Math.PI / 2);
    g.fillText(ch, 0, 0);
    g.restore();
  });
  // espadas cruzadas no meio
  const k = (S * 0.5) / 64;
  for (const flip of [1, -1]) {
    g.save();
    g.translate(c, c);
    g.scale(flip * k, k);
    g.translate(-32, -32);
    for (const d of SWORD) g.fill(new Path2D(d));
    g.beginPath();
    g.arc(55.5, 55.5, 5, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  // suaviza (cera não tem quina viva) e tira a inclinação
  const b = document.createElement("canvas");
  b.width = b.height = S;
  const bg = b.getContext("2d")!;
  bg.filter = "blur(3px)";
  bg.drawImage(h, 0, 0);
  const src = bg.getImageData(0, 0, S, S).data;
  const out = new ImageData(S, S);
  const H = (x: number, y: number) => src[(Math.min(S - 1, Math.max(0, y)) * S + Math.min(S - 1, Math.max(0, x))) * 4] / 255;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * 0.5, dy = (H(x, y + 1) - H(x, y - 1)) * 0.5;
      const i = (y * S + x) * 4;
      const r = Math.hypot(x - c, y - c) / c;
      out.data[i] = 128 + Math.max(-127, Math.min(127, dx * 900));
      // (no canvas y cresce para baixo; na cera, para o fundo da mesa)
      out.data[i + 1] = 128 + Math.max(-127, Math.min(127, -dy * 900));
      out.data[i + 2] = Math.round(255 * (1 - H(x, y)));
      out.data[i + 3] = r < 0.985 ? 255 : 0;
    }
  bg.putImageData(out, 0, 0);
  const t = new THREE.CanvasTexture(b);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

/** pose do sinete: altura da face sobre a cera, inclinação (x, y) e opacidade */
interface Pose {
  z: number;
  rx: number;
  ry: number;
  o: number;
}
const HIDDEN: Pose = { z: 300, rx: 10 * DEG, ry: -6 * DEG, o: 0 };
const HOVER: Pose = { z: 46, rx: 4 * DEG, ry: -3 * DEG, o: 1 };

/** quadros do carimbo (fração de STAMP_MS → pose); o impacto é em 0,30 */
const STAMP: [number, Pose][] = [
  [0, HOVER],
  [0.17, { z: 96, rx: -6 * DEG, ry: 2 * DEG, o: 1 }],
  [0.3, { z: 0, rx: 0, ry: 0, o: 1 }],
  [0.42, { z: 0.5, rx: -3 * DEG, ry: 0, o: 1 }],
  [0.51, { z: 0.5, rx: 3 * DEG, ry: 1.5 * DEG, o: 1 }],
  [0.58, { z: 0, rx: 0, ry: 0, o: 1 }],
  [0.76, { z: 90, rx: 4 * DEG, ry: -3 * DEG, o: 1 }],
  [1, { z: 280, rx: 9 * DEG, ry: -6 * DEG, o: 0 }],
];
export const STAMP_MS = 1250;
export const IMPACT = 0.3;

const lerpPose = (a: Pose, b: Pose, t: number): Pose => ({ z: mix(a.z, b.z, t), rx: mix(a.rx, b.rx, t), ry: mix(a.ry, b.ry, t), o: mix(a.o, b.o, t) });

export class Selo3D extends Mesa3D {
  private spot = new THREE.Group();
  private wax: THREE.Mesh | null = null;
  private stamp: THREE.Mesh | null = null;
  private depth = { value: 0 };
  private target = 0;
  private pose: Pose = { ...HIDDEN };
  private want: Pose = HIDDEN;
  private stampAt = -1;
  private floor = 12;
  private spotScale = 1;

  constructor(canvas: HTMLCanvasElement) {
    super(canvas, new Tampo());
    this.table.add(this.spot);
  }

  /** carrega os modelos; `font` é a fonte do letreiro (a do lobby) */
  async load(font: string) {
    await document.fonts.load(`700 38px ${font}`).catch(() => undefined);
    const [wax, stamp] = await Promise.all([model("selo"), model("sinete")]);
    // centro e raio da face de cima da cera (os vértices mais altos, longe das fitas)
    const p = wax.geometry.attributes.position as THREE.BufferAttribute;
    let zMax = 0;
    for (let i = 0; i < p.count; i++) zMax = Math.max(zMax, p.getZ(i));
    let cx = 0, cy = 0, n = 0;
    for (let i = 0; i < p.count; i++)
      if (p.getZ(i) > zMax * 0.75) {
        cx += p.getX(i);
        cy += p.getY(i);
        n++;
      }
    cx /= n;
    cy /= n;
    let rim = 0, floor = zMax;
    for (let i = 0; i < p.count; i++) {
      const d = Math.hypot(p.getX(i) - cx, p.getY(i) - cy);
      if (p.getZ(i) > zMax * 0.75) rim = Math.max(rim, d);
      if (d < 6) floor = Math.min(floor, p.getZ(i));
    }
    // a cera fica com o centro da face no ponto do selo
    wax.geometry = wax.geometry.clone();
    wax.geometry.translate(-cx, -cy, 0);
    this.floor = floor;
    // cera vinho escura e brilhante, como a do desenho antigo
    const wm = wax.material as THREE.MeshStandardMaterial;
    wm.color.setRGB(0.5, 0.3, 0.3);
    wm.roughness = 0.7;
    this.applyEmblem(wm, emblemMap(font), rim * 0.74);
    // o sinete do tamanho da marca (a base é a parte mais larga dele)
    const sp = stamp.geometry.attributes.position as THREE.BufferAttribute;
    let face = 0;
    for (let i = 0; i < sp.count; i++) face = Math.max(face, Math.hypot(sp.getX(i), sp.getY(i)));
    stamp.scale.setScalar((rim * 0.8) / face);
    stamp.material = (stamp.material as THREE.MeshStandardMaterial).clone();
    (stamp.material as THREE.MeshStandardMaterial).transparent = true;
    stamp.visible = false;
    this.spot.add(wax, stamp);
    this.wax = wax;
    this.stamp = stamp;
    this.place();
    this.invalidate();
  }

  /** relevo da marca só na face de cima (a normal sobe), num disco de raio r em volta da origem */
  private applyEmblem(m: THREE.MeshStandardMaterial, tex: THREE.Texture, r: number) {
    const u = { uEmb: { value: tex }, uDepth: this.depth, uR: { value: r } };
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vMP;\nvarying vec3 vON;\nvarying vec3 vTX;\nvarying vec3 vTY;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvMP = position;\nvON = normal;\nvTX = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));\nvTY = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));",
        );
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D uEmb;\nuniform float uDepth;\nuniform float uR;\nvarying vec3 vMP;\nvarying vec3 vON;\nvarying vec3 vTX;\nvarying vec3 vTY;")
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          {
            vec2 eu = vMP.xy / (2.0 * uR) + 0.5;
            float w = uDepth * smoothstep(0.55, 0.85, normalize(vON).z);
            if (w > 0.001 && eu.x > 0.0 && eu.x < 1.0 && eu.y > 0.0 && eu.y < 1.0) {
              vec4 e = texture2D(uEmb, eu);
              w *= e.a;
              vec2 sl = (e.rg - 0.5) * 2.0 * w;
              normal = normalize(normal - (vTX * sl.x + vTY * sl.y) * 1.6);
              diffuseColor.rgb *= 1.0 - 0.45 * e.b * w;
            }
          }`,
        );
    };
    m.customProgramCacheKey = () => "selo-marca";
    m.needsUpdate = true;
  }

  /**
   * Põe o selo no ponto do palco (sx, sy) (onde o botão do selo aparece) e mostra o pedaço do palco em volta.
   * `size`: diâmetro do selo em px na tela (o 2D usava 142 no computador e 118 no celular).
   */
  at(sx: number, sy: number, size: number, scale = 1) {
    const [px, py0] = this.tampo.fromStage(sx, sy);
    // a cera fica um pouco acima do centro do botão: as fitas descem até perto do letreiro, sem cobri-lo
    const py = py0 - 16 * (size / 142);
    this.spot.position.copy(this.tampo.local(px, py));
    this.spotScale = size / 140;
    this.spot.scale.setScalar(this.spotScale);
    // a luz vem de trás e da esquerda: a sombra do sinete erguido cai para a direita e para a frente
    const s = this.spotScale;
    const rect = this.tampo.box(px - 100 * s, py - 70 * s, px + 250 * s, py + 280 * s, 420 * s, 4);
    this.setRect(rect, scale, this.spot.position, 340 * s);
    return rect;
  }

  /** onde o centro do selo fica dentro do canvas (px do canvas, sem escala) */
  anchor(sx: number, sy: number): [number, number] {
    const r = this.stageRect;
    return [sx - r.x, sy - r.y];
  }

  /** marca na cera: 0 = liso, 1 = carimbado */
  mark(on: boolean, instant = false) {
    this.target = on ? 1 : 0;
    if (instant) {
      this.depth.value = this.target;
      this.invalidate();
      return;
    }
    const from = this.depth.value, t0 = performance.now();
    const dur = on ? 160 : 700;
    this.animate((t) => {
      const k = clamp01((t - t0) / dur);
      this.depth.value = mix(from, this.target, on ? ease.out(k) : ease.inOut(k));
      return k < 1;
    });
  }

  /** sinete pairando sobre o selo (mouse em cima) */
  hover(on: boolean) {
    if (this.stampAt >= 0) return;
    this.want = on ? HOVER : HIDDEN;
    this.follow();
  }

  /** carimba (o impacto chama `onImpact`) */
  press(onImpact: () => void) {
    if (!this.stamp) {
      onImpact();
      return;
    }
    const t0 = performance.now();
    this.stampAt = t0;
    const start = { ...this.pose };
    let hit = false;
    this.animate((t) => {
      const f = clamp01((t - t0) / STAMP_MS);
      let i = 0;
      while (i < STAMP.length - 2 && f > STAMP[i + 1][0]) i++;
      const [fa, pa] = STAMP[i], [fb, pb] = STAMP[i + 1];
      const k = clamp01((f - fa) / (fb - fa));
      const kk = fb <= IMPACT + 1e-6 && fa >= 0.17 ? ease.in(k) : ease.inOut(k);
      this.pose = lerpPose(i === 0 ? start : pa, pb, kk);
      if (!hit && f >= IMPACT) {
        hit = true;
        onImpact();
        this.squash(t);
      }
      this.applyPose();
      if (f >= 1) {
        this.stampAt = -1;
        this.pose = { ...HIDDEN };
        this.want = HIDDEN;
        this.applyPose();
        return false;
      }
      return true;
    });
  }

  /** a cera achata e volta no impacto */
  private squash(t0: number) {
    this.animate((t) => {
      const k = clamp01((t - t0) / 420);
      const s = Math.sin(k * Math.PI) * (1 - k) * 0.08;
      this.wax?.scale.set(1 + s * 0.5, 1 + s * 0.5, 1 - s);
      return k < 1;
    });
  }

  private following = false;
  private follow() {
    if (this.following) return;
    this.following = true;
    let last = performance.now();
    this.animate((t) => {
      if (this.stampAt >= 0) return (this.following = false);
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      const k = 1 - Math.exp(-dt * 9);
      const w = this.want;
      this.pose = { z: mix(this.pose.z, w.z, k), rx: mix(this.pose.rx, w.rx, k), ry: mix(this.pose.ry, w.ry, k), o: mix(this.pose.o, w.o, Math.min(1, k * 2.2)) };
      this.applyPose();
      const done = Math.abs(this.pose.z - w.z) < 0.3 && Math.abs(this.pose.o - w.o) < 0.01;
      if (done) {
        this.pose = { ...w };
        this.applyPose();
        this.following = false;
      }
      return !done;
    });
  }

  private applyPose() {
    const s = this.stamp;
    if (!s) return;
    const p = this.pose;
    s.visible = p.o > 0.01;
    s.position.set(0, 0, this.floor + p.z);
    s.rotation.set(p.rx, p.ry, 0);
    const m = s.material as THREE.MeshStandardMaterial;
    // transparente só enquanto aparece ou some (inteiro, é desenhado como sólido)
    m.opacity = p.o;
    const solid = p.o > 0.985;
    if (m.transparent === solid) {
      m.transparent = !solid;
      m.needsUpdate = true;
    }
    m.depthWrite = solid;
    s.castShadow = p.o > 0.3;
  }

  private place() {
    this.applyPose();
    this.depth.value = this.target;
  }
}

export type { Rect };
