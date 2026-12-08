/**
 * Palco 3D do personagem: tablado de madeira da taverna, um barril para dar a noção de altura, luz de lampião,
 * câmera que gira com o arrasto e aproxima no rosto. Só desenha quando algo muda (nada de 60 fps parado).
 */
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { heightCm, skinOf, type Avatar } from "@/lib/avatar";
import { AvatarModel } from "./build";
import { DollModel, loadDoll, type DollKind } from "./boneca";
import { loadCorpo } from "./corpo";
import { HairSet, loadHair } from "./hair";

export type Focus = "corpo" | "rosto";

/** o que o palco precisa de um personagem (os do Meshy, boneca.ts; a reserva do MakeHuman, build.ts) */
interface Figure {
  readonly group: THREE.Group;
  bodyHeight: number;
  eyeLevel: number;
  update(a: Avatar): void;
  dispose(): void;
}

interface Shot {
  target: THREE.Vector3;
  dist: number;
}

const loader = new THREE.TextureLoader();
function wood(repeat: number) {
  const t = loader.load("/tavern/wood.webp");
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Barril (referência de tamanho: 0,9 m). */
function makeBarrel(): THREE.Group {
  const g = new THREE.Group();
  const H = 0.9, R = 0.27, B = 0.32;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    pts.push(new THREE.Vector2(R + (B - R) * Math.sin(Math.PI * t), t * H));
  }
  const tex = wood(1);
  tex.repeat.set(3, 1);
  tex.rotation = Math.PI / 2;
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 40), new THREE.MeshStandardMaterial({ map: tex, color: 0x9a6a44, roughness: 0.8 }));
  const lid = new THREE.Mesh(new THREE.CircleGeometry(R - 0.01, 40), new THREE.MeshStandardMaterial({ map: wood(1), color: 0x7a5236, roughness: 0.85 }));
  lid.rotation.x = -Math.PI / 2;
  lid.position.y = H - 0.02;
  g.add(body, lid);
  const iron = new THREE.MeshStandardMaterial({ color: 0x2b2622, metalness: 0.7, roughness: 0.5 });
  for (const t of [0.1, 0.32, 0.68, 0.9]) {
    const r = R + (B - R) * Math.sin(Math.PI * t) + 0.004;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.035, 40, 1, true), iron);
    band.position.y = t * H;
    g.add(band);
  }
  g.traverse((o) => {
    o.castShadow = true;
    o.receiveShadow = true;
  });
  return g;
}

export class AvatarStage {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(28, 1, 0.02, 60);
  /**
   * o personagem à mostra e os já carregados: "m0".."m2" (masculino em cada qualidade), "f0".."f2" (feminino),
   * "n0".."n2" (o visual Noite de gala) e "mh" (o do MakeHuman, a reserva de todos)
   */
  private model: Figure | null = null;
  private figures = new Map<string, Promise<Figure>>();
  private ready_ = new Set<string>();
  private loaded: Figure[] = [];
  private busy = false;
  private onBusy?: (busy: boolean) => void;
  private pivot = new THREE.Group();
  private barrel = makeBarrel();
  private key: THREE.DirectionalLight;
  private ro: ResizeObserver;
  private raf = 0;
  private dirty = true;
  private yaw = -0.35;
  private yawVel = 0;
  private zoom = 1;
  /** deslocamento da lente (fração da largura): no editor, o corpo fica um pouco à esquerda e o barril cabe à direita */
  private shift = 0;
  private focus: Focus = "corpo";
  private cur: Shot = { target: new THREE.Vector3(0, 1, 0), dist: 5 };
  private avatar: Avatar | null = null;
  private dragging = false;
  private disposed = false;
  /** enquadramento justo (retrato) ou com folga para os controles (editor) */
  private tight: boolean;
  /** resolve quando o primeiro personagem pedido aparece (ou falha ao carregar) */
  ready: Promise<void>;
  private settle!: { ok: () => void; fail: (e: unknown) => void };

  constructor(
    private host: HTMLElement,
    opts: {
      interactive?: boolean;
      zoom?: boolean;
      barrel?: boolean;
      tight?: boolean;
      /** avisa quando começa e termina de carregar um personagem que ainda não estava pronto (outra qualidade) */
      onBusy?: (busy: boolean) => void;
    } = {},
  ) {
    const { interactive = true, zoom = true, barrel = true, tight = false } = opts;
    this.tight = tight;
    this.onBusy = opts.onBusy;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";

    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.35;
    pm.dispose();

    this.scene.add(new THREE.HemisphereLight(0xffdcb0, 0x2a1a10, 0.9));
    this.key = new THREE.DirectionalLight(0xffd9a8, 2.6);
    this.key.position.set(1.6, 3.2, 2.6);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    const sc = this.key.shadow.camera;
    sc.left = sc.bottom = -2.2;
    sc.right = sc.top = 2.2;
    sc.near = 0.5;
    sc.far = 12;
    this.scene.add(this.key, this.key.target);
    const fill = new THREE.DirectionalLight(0x9db4ff, 0.55);
    fill.position.set(-2.5, 1.6, 1.2);
    const rim = new THREE.DirectionalLight(0xffb070, 1.4);
    rim.position.set(-1.2, 2.8, -2.6);
    this.scene.add(fill, rim);

    // tablado
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(1.75, 1.8, 0.08, 80),
      new THREE.MeshStandardMaterial({ map: wood(2.2), color: 0x8a6243, roughness: 0.75 }),
    );
    floor.position.y = -0.04;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.barrel.position.set(1.3, 0, -0.2);
    if (barrel) this.scene.add(this.barrel);
    this.scene.add(this.pivot);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    if (interactive) this.bindInput(zoom);

    this.ready = new Promise((ok, fail) => (this.settle = { ok, fail }));
    this.ready.catch(() => {});
  }

  /** qual personagem mostra estas escolhas */
  private keyOf(a: Avatar): string {
    return `${a.female ? (skinOf(a) === 1 ? "n" : "f") : "m"}${a.quality}`;
  }

  /**
   * carrega (uma vez) um personagem. Se o de uma qualidade não carregar, tenta a baixa; se nem ela, o visual volta a
   * ser a boneca, e os outros, o do MakeHuman (um modelo que sabe ser masculino e feminino).
   */
  private figure(key: string): Promise<Figure> {
    const kind = key[0] as DollKind;
    const q = Number(key.slice(1));
    const make =
      key === "mh"
        ? () =>
            Promise.all([loadCorpo(), loadHair().catch((e) => (console.error("cabelo não carregou:", e), null))]).then(
              ([corpo, hair]): Figure => new AvatarModel(corpo, new HairSet(hair)),
            )
        : () =>
            loadDoll(kind, q)
              .then((scene): Figure => new DollModel(scene))
              .catch(
                (e) => (
                  console.error(`modelo ${key} (qualidade ${q}) não carregou:`, e),
                  this.figure(q > 0 ? `${kind}0` : kind === "n" ? "f0" : "mh")
                ),
              );
    let p = this.figures.get(key);
    if (!p) {
      p = make().then((fig) => {
        this.ready_.add(key);
        if (this.loaded.includes(fig)) return fig;
        if (this.disposed) fig.dispose();
        else this.loaded.push(fig);
        return fig;
      });
      p.catch(() => this.figures.delete(key));
      this.figures.set(key, p);
    }
    return p;
  }

  private setBusy(b: boolean) {
    if (this.busy === b) return;
    this.busy = b;
    this.onBusy?.(b);
  }

  /** Aplica as escolhas (chamado a cada mudança de controle). */
  set(a: Avatar) {
    this.avatar = a;
    const key = this.keyOf(a);
    // (o primeiro carregamento tem o seu próprio aviso: o `ready`)
    if (this.model && !this.ready_.has(key)) this.setBusy(true);
    this.figure(key).then(
      (fig) => {
        // (pode ter mudado de novo enquanto carregava)
        if (this.disposed || !this.avatar || this.keyOf(this.avatar) !== key) return;
        this.setBusy(false);
        if (this.model !== fig) {
          if (this.model) this.pivot.remove(this.model.group);
          this.model = fig;
          this.pivot.add(fig.group);
        }
        this.show(this.avatar);
        this.settle.ok();
      },
      (e) => {
        console.error("personagem não carregou:", e);
        if (this.avatar && this.keyOf(this.avatar) === key) this.setBusy(false);
        this.settle.fail(e);
      },
    );
  }

  private show(a: Avatar) {
    if (!this.model) return;
    this.model.update(a);
    const s = heightCm(a) / 100 / this.model.bodyHeight;
    this.model.group.scale.setScalar(s);
    this.request();
  }

  setFocus(f: Focus) {
    this.focus = f;
    this.zoom = 1;
    this.request();
  }

  /** enquadramento desejado para o foco atual */
  private shot(): Shot {
    const h = this.avatar ? heightCm(this.avatar) / 100 : 1.7;
    const aspect = this.camera.aspect;
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const fit = (span: number) => span / 2 / Math.tan(fov / 2) / Math.min(1, aspect * 1.25);
    if (this.focus === "rosto" && this.model) {
      const s = h / this.model.bodyHeight;
      const eye = this.model.eyeLevel * s;
      return { target: new THREE.Vector3(0, eye - 0.02 * s, 0), dist: fit(0.36 * s) * this.zoom };
    }
    // corpo inteiro; até ~1,8 m o enquadramento é o mesmo (dá para ver quem é baixinho), acima abre
    const [min, pad, below] = this.tight ? [1.95, 0.25, 0.05] : [2.3, 0.6, 0.34];
    const span = Math.max(min, h + pad);
    return { target: new THREE.Vector3(0, span / 2 - below, 0), dist: fit(span) * this.zoom };
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.request();
  }

  private bindInput(zoom: boolean) {
    const el = this.renderer.domElement;
    let lastX = 0, lastT = 0;
    el.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      lastX = e.clientX;
      lastT = performance.now();
      this.yawVel = 0;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - lastX;
      const now = performance.now();
      this.yaw += dx * 0.011;
      this.yawVel = (dx * 0.011) / Math.max(8, now - lastT);
      lastX = e.clientX;
      lastT = now;
      this.request();
    });
    const up = () => {
      this.dragging = false;
      this.request();
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    if (!zoom) return;
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(e.deltaY * 0.0012), 0.45, 1.5);
        this.request();
      },
      { passive: false },
    );
  }

  /** gira a câmera um pouco (botões) */
  turn(rad: number) {
    this.yawVel = rad / 260;
    this.request();
  }

  request() {
    this.dirty = true;
    if (!this.raf && !this.disposed) this.raf = requestAnimationFrame(this.frame);
  }

  private frame = () => {
    this.raf = 0;
    const want = this.shot();
    const k = 0.16;
    this.cur.target.lerp(want.target, k);
    this.cur.dist += (want.dist - this.cur.dist) * k;
    const shiftWant = this.focus === "corpo" && !this.tight ? 0.13 : 0;
    this.shift += (shiftWant - this.shift) * k;
    if (Math.abs(this.shift - shiftWant) < 1e-4) this.shift = shiftWant;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (this.shift && w && h) this.camera.setViewOffset(w, h, this.shift * w, 0, w, h);
    else if (this.camera.view?.enabled) this.camera.clearViewOffset();
    if (!this.dragging && Math.abs(this.yawVel) > 1e-5) {
      this.yaw += this.yawVel * 16;
      this.yawVel *= 0.92;
    }
    const pos = new THREE.Vector3(Math.sin(this.yaw) * this.cur.dist, this.cur.target.y + this.cur.dist * 0.04, Math.cos(this.yaw) * this.cur.dist);
    this.camera.position.copy(pos);
    this.camera.lookAt(this.cur.target);
    // a luz principal acompanha a câmera (o personagem sempre bem iluminado)
    this.key.position.set(Math.sin(this.yaw + 0.7) * 3, 3.4, Math.cos(this.yaw + 0.7) * 3);
    this.renderer.render(this.scene, this.camera);
    const moving =
      this.cur.target.distanceTo(want.target) > 0.0005 ||
      Math.abs(want.dist - this.cur.dist) > 0.0005 ||
      this.shift !== shiftWant ||
      (!this.dragging && Math.abs(this.yawVel) > 1e-5);
    this.dirty = false;
    if (moving) this.request();
  };

  /** Foto do palco (PNG) — usada no retrato do perfil. */
  snapshot(): string {
    this.frame();
    return this.renderer.domElement.toDataURL("image/png");
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    for (const fig of this.loaded) fig.dispose();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const m = o.material as THREE.Material | THREE.Material[];
        (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose());
      }
    });
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
