/**
 * Objetos 3D em cima da mesa do lobby (modelos gerados no Meshy: scripts/meshy.mts e scripts/lobby3d.mts).
 *
 * A mesa é HTML: um plano de 2400x590 px deitado 40° (`.tv-plane`) dentro de uma cena com perspectiva de 1500 px
 * centrada em (720, 90) do palco de 1440x900 (`.tv-scene`). Aqui a câmera reproduz essa mesma perspectiva, então
 * um objeto posto no ponto (px, py) do plano aparece exatamente onde o HTML desenharia esse ponto, e cada canvas
 * cobre só um pedaço do palco (o do objeto).
 *
 * No tampo, os eixos locais são: x para a direita, y para o fundo da mesa, z para cima (px).
 * Desenha só quando algo muda ou anima (`invalidate`/`animate`), sem laço contínuo.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export const DEG = Math.PI / 180;
/** perspectiva da cena (.tv-scene) */
const PERSP = 1500, OX = 720, OY = 90;
/** plano da mesa (.tv-plane): origem da rotação no plano e no palco */
const PX0 = 1200, PY0 = 590, SX0 = 720, SY0 = 860;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Geometria do tampo: a do computador (40°) ou uma mais de frente (celular). */
export class Tampo {
  constructor(readonly tilt = 40 * DEG) {}

  /** ponto do plano (px, py) a `h` px de altura → ponto no palco */
  toStage(px: number, py: number, h = 0): [number, number] {
    const dx = px - PX0, dy = py - PY0, c = Math.cos(this.tilt), s = Math.sin(this.tilt);
    const x = SX0 + dx, y = SY0 + dy * c - h * s, z = dy * s + h * c;
    const k = PERSP / (PERSP - z);
    return [OX + (x - OX) * k, OY + (y - OY) * k];
  }

  /** ponto do palco → ponto do plano (onde o raio do olho encosta no tampo) */
  fromStage(sx: number, sy: number): [number, number] {
    const s = Math.sin(this.tilt), c = Math.cos(this.tilt);
    // olho em (OX, OY, PERSP); raio até (sx, sy, 0); plano: (y - SY0)·s - z·c = 0
    const t = ((SY0 - OY) * s + PERSP * c) / ((sy - OY) * s + PERSP * c);
    const x = OX + t * (sx - OX), y = OY + t * (sy - OY);
    return [x - SX0 + PX0, (y - SY0) / c + PY0];
  }

  /** caixa no palco que cobre a caixa do plano [x0, x1] x [y0, y1] até a altura h */
  box(x0: number, y0: number, x1: number, y1: number, h: number, pad = 8): Rect {
    let a = Infinity, b = Infinity, cc = -Infinity, d = -Infinity;
    for (const px of [x0, x1]) for (const py of [y0, y1]) for (const z of [0, h]) {
      const [sx, sy] = this.toStage(px, py, z);
      a = Math.min(a, sx);
      b = Math.min(b, sy);
      cc = Math.max(cc, sx);
      d = Math.max(d, sy);
    }
    return { x: Math.floor(a - pad), y: Math.floor(b - pad), w: Math.ceil(cc - a + 2 * pad), h: Math.ceil(d - b + 2 * pad) };
  }

  /** grupo do tampo no mundo (mundo = palco em px com y para cima e z para o olho) */
  group(): THREE.Group {
    const g = new THREE.Group();
    g.position.set(SX0, -SY0, 0);
    g.rotation.x = -this.tilt;
    return g;
  }

  /** ponto do plano em coordenadas locais do grupo do tampo */
  local(px: number, py: number, h = 0): THREE.Vector3 {
    return new THREE.Vector3(px - PX0, PY0 - py, h);
  }
}

// ------------------------------------------------------------------ modelos

const loader = new GLTFLoader();
const cache = new Map<string, Promise<THREE.Mesh>>();

/**
 * Modelo de public/tavern/3d (um mesh só). A malha volta já no espaço do tampo (a transformação do arquivo é
 * aplicada nos vértices), com material próprio de cada cópia.
 */
export function model(name: string): Promise<THREE.Mesh> {
  let p = cache.get(name);
  if (!p) {
    p = loader.loadAsync(`/tavern/3d/${name}.glb`).then((g) => {
      g.scene.updateMatrixWorld(true);
      let mesh: THREE.Mesh | null = null;
      g.scene.traverse((o) => {
        if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh;
      });
      if (!mesh) throw new Error(`${name}.glb sem malha`);
      const m = mesh as THREE.Mesh;
      const geo = m.geometry.clone();
      geo.applyMatrix4(m.matrixWorld);
      return new THREE.Mesh(geo, m.material);
    });
    cache.set(name, p);
    p.catch(() => cache.delete(name));
  }
  return p.then((m) => {
    const mat = (m.material as THREE.MeshStandardMaterial).clone();
    const c = new THREE.Mesh(m.geometry, mat);
    c.castShadow = true;
    c.receiveShadow = true;
    return c;
  });
}

// ------------------------------------------------------------------ cena

let envTex: THREE.Texture | null = null;

/**
 * Um canvas com um pedaço da mesa. `rect` é a parte do palco que ele mostra (px do palco); o canvas pode ser
 * desenhado em outra escala (`scale`), como no celular.
 */
export class Mesa3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera();
  readonly table: THREE.Group;
  readonly light: THREE.DirectionalLight;
  private shadowCatcher: THREE.Mesh;
  private raf = 0;
  private anims = new Set<(t: number) => boolean>();
  private rect: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private disposed = false;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly tampo = new Tampo(),
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    if (!envTex) {
      const pm = new THREE.PMREMGenerator(this.renderer);
      envTex = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      pm.dispose();
    }
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.45;
    this.table = tampo.group();
    this.scene.add(this.table);
    // luz da lamparina: quente, do alto, um pouco à esquerda e do fundo (as sombras caem para a frente e à direita)
    this.light = new THREE.DirectionalLight(0xffe0bc, 2.1);
    this.light.position.set(-260, 330, 900);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(1024, 1024);
    this.light.shadow.bias = -0.0004;
    this.light.shadow.normalBias = 0.6;
    this.light.shadow.radius = 5;
    this.table.add(this.light, this.light.target);
    this.table.add(new THREE.HemisphereLight(0xffe2b8, 0x2a1408, 0.9));
    // o tampo de verdade é HTML: aqui só a sombra em cima dele
    this.shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ color: 0x0c0400, opacity: 0.62 }));
    this.shadowCatcher.receiveShadow = true;
    this.table.add(this.shadowCatcher);
  }

  /** mostra o pedaço `rect` do palco num canvas de rect.w·scale x rect.h·scale px (CSS) */
  setRect(rect: Rect, scale = 1, focus?: THREE.Vector3, reach = 300) {
    this.rect = rect;
    const dpr = Math.min(2, (typeof window !== "undefined" ? window.devicePixelRatio : 1) * Math.max(1, scale));
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(Math.round(rect.w * scale), Math.round(rect.h * scale), false);
    this.canvas.style.width = `${rect.w * scale}px`;
    this.canvas.style.height = `${rect.h * scale}px`;
    const n = 10, f = 6000, k = n / PERSP;
    this.camera.position.set(OX, -OY, PERSP);
    this.camera.near = n;
    this.camera.far = f;
    this.camera.projectionMatrix.makePerspective((rect.x - OX) * k, (rect.x + rect.w - OX) * k, (OY - rect.y) * k, (OY - rect.y - rect.h) * k, n, f);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    // sombra: a câmera da luz cobre só a área dos objetos
    const c = focus ?? new THREE.Vector3();
    this.light.target.position.copy(c);
    this.light.position.copy(c).add(new THREE.Vector3(-260, 330, 900));
    const sc = this.light.shadow.camera;
    sc.left = -reach;
    sc.right = reach;
    sc.top = reach;
    sc.bottom = -reach;
    sc.near = 100;
    sc.far = 2200;
    sc.updateProjectionMatrix();
    this.shadowCatcher.position.copy(c).setZ(0);
    this.shadowCatcher.scale.set(reach * 3, reach * 3, 1);
    this.invalidate();
  }

  get stageRect() {
    return this.rect;
  }

  /** desenha no próximo quadro */
  invalidate() {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
  }

  /** chama `fn(agora)` a cada quadro até ela devolver false */
  animate(fn: (t: number) => boolean) {
    this.anims.add(fn);
    this.invalidate();
  }

  private frame = (t: number) => {
    this.raf = 0;
    if (this.disposed) return;
    for (const fn of [...this.anims]) if (!fn(t)) this.anims.delete(fn);
    this.renderer.render(this.scene, this.camera);
    if (this.anims.size) this.invalidate();
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      // as malhas dos modelos ficam no cache (são as mesmas em toda cópia); materiais e o resto são desta cena
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose();
    });
    this.renderer.dispose();
  }
}

/** suavização (0..1) */
export const ease = {
  inOut: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t: number) => 1 - Math.pow(1 - t, 3),
  in: (t: number) => t * t * t,
};
export const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
