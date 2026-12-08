/**
 * Sala de depuração 3D (código 00000): a taverna com a mesa e as cadeiras do Meshy, você e cinco bots. Na entrada a
 * câmera roda em volta da mesa enquanto cada um vai até a sua cadeira (puxada para trás) e senta; a cadeira desliza
 * para perto da mesa. Depois a câmera vai para os seus olhos: as cartas aparecem na mão, dá para arrastar uma até a
 * mesa (ou clicar nela para jogar na sua frente), clicar nos montes para comprar e clicar numa carta da mesa para
 * pegar de volta. Arrastar fora das cartas olha em volta.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { ALL_CARDS, type CardDef } from "@/game/catalog";
import { AVATAR_DEFAULT, type Avatar } from "@/lib/avatar";
import { CARD_H, CARD_T, CARD_W, cardMesh, deckMesh } from "./cartas";
import { Personagem } from "./rig";

export type Fase = "carregando" | "entrada" | "jogo";

export interface SalaEventos {
  fase?(f: Fase): void;
  progresso?(feito: number, total: number): void;
  erro?(msg: string): void;
}

/** a sala (metros): largura em x, fundo em z, altura */
const ROOM = { w: 11, d: 9, h: 3.4 };
/** quanto a cadeira começa puxada para trás (a animação de sentar passa do assento antes de sentar) */
const PULL = 0.6;
/** as cartas na mesa são maiores que as de verdade (para ler de longe) */
const TABLE_S = 1.6;
/** distância da mão até os olhos */
const HAND_D = 0.36;
const TAU = Math.PI * 2;

interface Lugar {
  x: number;
  z: number;
  /** para onde a pessoa olha (rotação em y: 0 = +z) */
  yaw: number;
}
/** você na cabeceira (x−), dois de cada lado e um na outra cabeceira */
const LUGARES: Lugar[] = [
  { x: -1.9, z: 0, yaw: Math.PI / 2 },
  { x: -0.55, z: -0.95, yaw: 0 },
  { x: 0.55, z: -0.95, yaw: 0 },
  { x: 1.9, z: 0, yaw: -Math.PI / 2 },
  { x: 0.55, z: 0.95, yaw: Math.PI },
  { x: -0.55, z: 0.95, yaw: Math.PI },
];

const fwd = (yaw: number) => new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const pick = <T>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];

function botAvatar(i: number): Avatar {
  const r = Math.random;
  const female = i % 2 === 0 ? r() < 0.75 : r() < 0.25;
  const n = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const iris: [number, number, number][] = [
    [92, 62, 38],
    [64, 112, 158],
    [72, 118, 70],
    [44, 32, 26],
    [118, 122, 132],
  ];
  return {
    ...AVATAR_DEFAULT,
    female,
    height: female ? n(95, 112) : n(104, 126),
    hairColor: n(0, 3),
    hairLength: female ? n(0, 3) : n(0, 1),
    monolid: r() < 0.2,
    iris: [...pick(iris)],
    elf: r() < 0.25,
    arm: n(80, 190),
    bust: n(90, 170),
    hip: n(90, 170),
    waist: n(90, 170),
    thigh: n(90, 170),
    quality: 0,
    skin: female && r() < 0.3 ? 1 : 0,
  };
}

interface Ocupante {
  p: Personagem;
  lugar: Lugar;
  cadeira: THREE.Object3D;
  /** o assento fica tanto à frente do meio do quadril (escala da cadeira junto) */
  frente: number;
  eu: boolean;
  atraso: number;
  estado: "espera" | "sentando" | "chegando" | "sentado";
  t: number;
  gesto: number;
  /** velocidade do idle sentado */
  ritmo: number;
}

interface Alvo {
  p: THREE.Vector3;
  q: THREE.Quaternion;
  s: number;
}

type Pego =
  | { tipo: "mao"; carta: THREE.Mesh }
  | { tipo: "mesa"; carta: THREE.Mesh }
  | { tipo: "monte"; deck: CardDef["deck"] }
  | { tipo: "olhar"; yaw: number; pitch: number };

const POOL: Record<CardDef["deck"], CardDef[]> = {
  door: ALL_CARDS.filter((c) => c.deck === "door"),
  treasure: ALL_CARDS.filter((c) => c.deck === "treasure"),
};

export class Sala3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.03, 60);
  private timer = new THREE.Timer();
  private raf = 0;
  private fase: Fase = "carregando";
  private alive = true;
  private touch = matchMedia("(pointer: coarse)").matches;

  private mesa = new THREE.Group();
  private ocupantes: Ocupante[] = [];
  private eu: Ocupante | null = null;
  private montes: THREE.Object3D[] = [];
  private velas: { luz: THREE.PointLight; base: number; fase: number }[] = [];

  /** entrada: tempo desde o começo, ângulo da volta; voo até os olhos */
  private t = 0;
  private voo: { t: number; p0: THREE.Vector3; q0: THREE.Quaternion } | null = null;
  private olho = new THREE.Vector3();
  private olhoPronto = false;
  private lookYaw = 0;
  private lookPitch = -0.34;

  /** as primeiras cartas da mão: vêm dos montes quando a câmera chega */
  private inicio: THREE.Mesh[] = [];
  /** distância do seu lugar até a borda da mesa */
  private borda = 0.37;
  private mao = new THREE.Group();
  private cartasMao: THREE.Mesh[] = [];
  private cartasMesa: THREE.Mesh[] = [];
  private jogadas = 0;
  private pilha = 0;
  private hover: THREE.Mesh | null = null;
  private pego: (Pego & { id: number; x0: number; y0: number; arrastou: boolean; mesaHit: THREE.Vector3 | null }) | null = null;
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();

  constructor(
    private canvas: HTMLCanvasElement,
    private me: { name: string; avatar: Avatar },
    private ev: SalaEventos = {},
  ) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    r.setPixelRatio(Math.min(devicePixelRatio, this.touch ? 1.5 : 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.25;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = r;
    this.scene.background = new THREE.Color(0x120c08);
    this.scene.fog = new THREE.Fog(0x120c08, 9, 16);
    this.scene.add(this.camera);
    this.camera.add(this.mao);
    // luz da mão (a mesa fica na frente das cartas: sem ela a face das cartas fica no escuro)
    const lamp = new THREE.PointLight(0xffe2bc, 0.5, 1.2, 2);
    lamp.position.set(0, 0.15, 0.25);
    this.camera.add(lamp);
    this.room();
    this.resize();
    canvas.addEventListener("pointerdown", this.onDown);
    canvas.addEventListener("pointermove", this.onMove);
    canvas.addEventListener("pointerup", this.onUp);
    canvas.addEventListener("pointercancel", this.onUp);
    canvas.addEventListener("pointerleave", this.onLeave);
    canvas.addEventListener("contextmenu", this.noMenu);
    // (sala de depuração: os testes adiantam o tempo por aqui)
    (window as Window & { __sala3d?: Sala3D }).__sala3d = this;
  }

  /* ---------------------------------------------------------------- sala */

  private room() {
    const tl = new THREE.TextureLoader();
    const tex = (url: string, rx: number, ry: number) => {
      const t = tl.load(url);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    };
    const { w, d, h } = ROOM;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({ map: tex("/tavern/wood.webp", w / 1.4, d / 1.4), color: 0x9a7458, roughness: 0.82 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    // paredes (de um lado só: de fora, com a câmera longe, as da frente somem)
    const walls: [number, number, number, number][] = [
      [0, -d / 2, 0, w],
      [0, d / 2, Math.PI, w],
      [-w / 2, 0, Math.PI / 2, d],
      [w / 2, 0, -Math.PI / 2, d],
    ];
    const lambri = new THREE.MeshStandardMaterial({ map: tex("/tavern/woodv.webp", 1, 1), color: 0x6e4c34, roughness: 0.75 });
    for (const [x, z, ry, len] of walls) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(len, h),
        new THREE.MeshStandardMaterial({ map: tex("/tavern/wall.webp", len / 2.4, h / 2.4), color: 0xb89a80, roughness: 0.95 }),
      );
      m.position.set(x, h / 2, z);
      m.rotation.y = ry;
      m.receiveShadow = true;
      this.scene.add(m);
      // lambri de madeira embaixo e um friso
      const lm = lambri.clone();
      lm.map = (lambri.map as THREE.Texture).clone();
      lm.map.repeat.set(len / 0.9, 1);
      lm.map.needsUpdate = true;
      const p = new THREE.Mesh(new THREE.PlaneGeometry(len, 1.05), lm);
      p.position.set(x, 0.525, z);
      p.rotation.y = ry;
      p.translateZ(0.012);
      p.receiveShadow = true;
      this.scene.add(p);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.06, 0.05), new THREE.MeshStandardMaterial({ color: 0x3b271a, roughness: 0.7 }));
      rail.position.set(x, 1.07, z);
      rail.rotation.y = ry;
      rail.translateZ(0.025);
      this.scene.add(rail);
      // arandela no meio da parede
      this.vela(new THREE.Vector3(x, 2.05, z).add(new THREE.Vector3(Math.sin(ry), 0, Math.cos(ry)).multiplyScalar(0.16)), 5, ry);
    }
    // teto e vigas
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: tex("/tavern/wood.webp", w / 2, d / 2), color: 0x3a281c, roughness: 0.9 }));
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = h;
    this.scene.add(ceil);
    const beamMat = new THREE.MeshStandardMaterial({ map: tex("/tavern/woodv.webp", 4, 0.3), color: 0x4a3222, roughness: 0.8 });
    for (let i = -2; i <= 2; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.22, 0.18), beamMat);
      b.position.set(0, h - 0.11, i * 1.8);
      b.castShadow = true;
      this.scene.add(b);
    }

    // luz geral fraca e o lustre de velas em cima da mesa
    this.scene.add(new THREE.HemisphereLight(0xffd9b0, 0x3a2618, 1.3));
    const spot = new THREE.SpotLight(0xffcf98, 30, 0, 1.0, 0.7, 2);
    spot.position.set(0, 2.95, 0);
    spot.target.position.set(0, 0, 0);
    spot.castShadow = true;
    spot.shadow.mapSize.setScalar(this.touch ? 1024 : 2048);
    spot.shadow.camera.near = 0.5;
    spot.shadow.camera.far = 7;
    spot.shadow.bias = -0.0004;
    spot.shadow.normalBias = 0.03;
    this.scene.add(spot, spot.target);
    this.lustre();
  }

  /** chama de vela (malha + luz que tremula) */
  private vela(at: THREE.Vector3, intensity: number, ry?: number) {
    const g = new THREE.Group();
    g.position.copy(at);
    if (ry !== undefined) {
      // arandela: suporte de ferro e a vela
      g.rotation.y = ry;
      const iron = new THREE.MeshStandardMaterial({ color: 0x1d1814, metalness: 0.6, roughness: 0.5 });
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.16), iron);
      arm.position.set(0, -0.12, -0.08);
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.035, 0.03, 12), iron);
      cup.position.y = -0.12;
      g.add(arm, cup);
    }
    const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.16, 10), new THREE.MeshStandardMaterial({ color: 0xeadfc8, roughness: 0.6 }));
    wax.position.y = -0.03;
    const flame = new THREE.Mesh(
      new THREE.SphereGeometry(0.014, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd08a, toneMapped: false }),
    );
    flame.scale.set(1, 2, 1);
    flame.position.y = 0.075;
    g.add(wax, flame);
    const luz = new THREE.PointLight(0xffa458, intensity, 9, 2);
    luz.position.y = 0.1;
    g.add(luz);
    this.velas.push({ luz, base: intensity, fase: Math.random() * TAU });
    this.scene.add(g);
    return g;
  }

  /** lustre de ferro com velas, pendurado em cima da mesa */
  private lustre() {
    const iron = new THREE.MeshStandardMaterial({ color: 0x1b1713, metalness: 0.65, roughness: 0.45 });
    const y = 2.35;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.018, 8, 48), iron);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, ROOM.h - y, 6), iron);
    chain.position.y = (ROOM.h + y) / 2;
    this.scene.add(ring, chain);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.55, 6), iron);
      rod.position.set(Math.cos(a) * 0.25, y + 0.24, Math.sin(a) * 0.25);
      rod.rotation.z = Math.cos(a) * 0.43;
      rod.rotation.x = -Math.sin(a) * 0.43;
      this.scene.add(rod);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3;
      this.vela(new THREE.Vector3(Math.cos(a) * 0.5, y + 0.1, Math.sin(a) * 0.5), i % 2 ? 1.6 : 0);
    }
  }

  /* -------------------------------------------------------------- carregar */

  async load() {
    const gl = new GLTFLoader();
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    const modelo = async (url: string) => {
      const g = (await gl.loadAsync(url)).scene;
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.castShadow = true;
        m.receiveShadow = true;
        // (o tampo é visto bem de lado da sua cadeira)
        const mat = m.material as THREE.MeshStandardMaterial;
        for (const t of [mat.map, mat.normalMap, mat.roughnessMap]) if (t) t.anisotropy = aniso;
      });
      return g;
    };
    const avatars = [this.me.avatar, ...[1, 2, 3, 4, 5].map(botAvatar)];
    let feito = 0;
    const total = 2 + avatars.length + 5;
    const track = <T>(p: Promise<T>) =>
      p.then((v) => {
        this.ev.progresso?.(++feito, total);
        return v;
      });
    const mesaP = track(modelo("/sala3d/mesa.glb"));
    const cadeiraP = track(modelo("/sala3d/cadeira.glb"));
    const pessoasP = avatars.map((a, i) => track(Personagem.create(a, i === 0 ? Math.min(a.quality, 1) : 0)));
    // as primeiras cartas da mão (as texturas são desenhadas antes de aparecerem)
    const inicio: CardDef[] = [pick(POOL.door), pick(POOL.door), pick(POOL.door), pick(POOL.treasure), pick(POOL.treasure)];
    const cartasP = inicio.map((d) => track(cardMesh(d)));
    const [mesa, cadeira, pessoas, cartas] = await Promise.all([mesaP, cadeiraP, Promise.all(pessoasP), Promise.all(cartasP)]);
    if (!this.alive) {
      pessoas.forEach((p) => p.dispose());
      return;
    }
    this.mesa.add(mesa);
    this.scene.add(this.mesa);
    this.scene.updateMatrixWorld(true);
    // da sua cadeira até a borda da mesa (as cartas jogadas ficam logo depois)
    const me = LUGARES[0], f0 = fwd(me.yaw);
    let k = 0;
    while (k < 2 && this.drop(this.mesa, me.x + f0.x * k, me.z + f0.z * k) === null) k += 0.02;
    this.borda = k;

    // altura do assento da cadeira e onde fica (medidos no modelo)
    const seat = this.drop(cadeira, 0, 0.04) ?? 0.47;
    pessoas.forEach((p, i) => {
      const lugar = LUGARES[i];
      const cs = THREE.MathUtils.clamp((p.seatY - 0.09) / seat, 0.7, 1.7);
      const c = cadeira.clone(true);
      c.scale.setScalar(cs);
      this.scene.add(c, p.root);
      const o: Ocupante = {
        p,
        lugar,
        cadeira: c,
        frente: 0.09 * cs,
        eu: i === 0,
        atraso: i === 0 ? 0.8 : [0, 0.4, 1.5, 2.1, 2.8, 1.1][i] + Math.random() * 0.3,
        estado: "espera",
        t: 0,
        gesto: 6 + Math.random() * 10,
        ritmo: 0.85 + Math.random() * 0.3,
      };
      this.place(o, PULL);
      p.play("sentar", { once: true, fade: 0, onEnd: () => this.sentou(o) });
      p.pause(true);
      p.update(0);
      this.ocupantes.push(o);
    });
    this.eu = this.ocupantes[0];

    // montes no meio da mesa
    const top = this.topo(0, 0);
    (["door", "treasure"] as const).forEach((deck, i) => {
      const m = deckMesh(deck, 36);
      m.scale.setScalar(TABLE_S);
      m.position.set(0, top + 0.001, (i ? 1 : -1) * 0.16);
      m.quaternion.copy(this.flat(fwd(LUGARES[0].yaw), 0));
      this.mesa.add(m);
      this.montes.push(m);
    });
    // as cartas iniciais ficam guardadas até a câmera chegar
    this.inicio = cartas;
  }

  /** altura do que está embaixo de (x, z) num objeto (raio de cima para baixo) */
  private drop(obj: THREE.Object3D, x: number, z: number): number | null {
    obj.updateMatrixWorld(true);
    this.ray.set(new THREE.Vector3(x, 5, z), new THREE.Vector3(0, -1, 0));
    const hit = this.ray.intersectObject(obj, true)[0];
    return hit ? hit.point.y : null;
  }

  /** altura do tampo da mesa em (x, z) */
  private topo(x: number, z: number) {
    return this.drop(this.mesa, x, z) ?? 0.78;
  }

  /** deitada, com a parte de cima da carta para `up` (horizontal) e um giro a mais */
  private flat(up: THREE.Vector3, extra: number) {
    const yaw = Math.atan2(-up.x, -up.z) + extra;
    return new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, yaw, 0, "YXZ"));
  }

  /** personagem e cadeira, `pull` metros para trás do lugar */
  private place(o: Ocupante, pull: number) {
    const f = fwd(o.lugar.yaw);
    const x = o.lugar.x - f.x * pull, z = o.lugar.z - f.z * pull;
    o.p.root.position.set(x, 0, z);
    o.p.root.rotation.y = o.lugar.yaw;
    o.cadeira.position.set(x + f.x * o.frente, 0, z + f.z * o.frente);
    o.cadeira.rotation.y = o.lugar.yaw;
  }

  /* --------------------------------------------------------------- entrada */

  start() {
    this.setFase("entrada");
    this.t = 0;
    this.timer.connect(document);
    this.timer.reset();
    this.loop();
  }

  private setFase(f: Fase) {
    this.fase = f;
    this.ev.fase?.(f);
  }

  /** o idle sentado de cada um, numa velocidade um pouco diferente (e, se pedir, de um ponto qualquer do clipe) */
  private idle(o: Ocupante, fade: number, solto = false) {
    o.p.play("sentado", { fade, speed: o.ritmo, at: solto ? Math.random() * o.p.duration("sentado") : 0 });
  }

  private sentou(o: Ocupante) {
    if (o.estado !== "sentando") return;
    this.idle(o, 0.5);
    o.estado = "chegando";
    o.t = 0;
  }

  /** pula a entrada: todo mundo já sentado */
  skip() {
    if (this.fase !== "entrada") return;
    for (const o of this.ocupantes) {
      if (o.estado === "sentado") continue;
      o.estado = "sentado";
      this.idle(o, 0, true);
      this.place(o, 0);
    }
    this.voar();
  }

  private voar() {
    if (this.voo) return;
    this.voo = { t: 0, p0: this.camera.position.clone(), q0: this.camera.quaternion.clone() };
  }

  private orbita() {
    const a = 2.25 + this.t * 0.06;
    const asp = this.camera.aspect;
    // (tela em pé: mais aberta e mais longe, mas abaixo das vigas)
    const r = 4.4 * Math.pow(THREE.MathUtils.clamp(1.35 / asp, 1, 2.6), 0.4);
    this.camera.fov = this.introFov();
    this.camera.position.set(Math.cos(a) * r, Math.min(3, 2.35 + (r - 4.4) * 0.3), Math.sin(a) * r);
    this.camera.lookAt(0, 0.55, 0);
    this.camera.updateProjectionMatrix();
  }

  /** posição dos seus olhos e a direção do olhar */
  private olhos(out: THREE.Vector3) {
    const me = this.eu!;
    const f = fwd(me.lugar.yaw);
    // (um pouco acima dos olhos: vê melhor a mesa e o rosto dos outros)
    return me.p.bone("Head", out).addScaledVector(f, 0.05 * me.p.scale).add(new THREE.Vector3(0, 0.2 * me.p.scale, 0));
  }

  private olhar() {
    const yaw = this.eu!.lugar.yaw + this.lookYaw + Math.PI;
    return new THREE.Quaternion().setFromEuler(new THREE.Euler(this.lookPitch, yaw, 0, "YXZ"));
  }

  /* ------------------------------------------------------------------ laço */

  private loop = (ts?: number) => {
    if (!this.alive) return;
    this.raf = requestAnimationFrame(this.loop);
    this.timer.update(ts);
    this.step(Math.min(0.05, this.timer.getDelta()));
    this.renderer.render(this.scene, this.camera);
  };

  /** adianta a cena `sec` segundos (testes) */
  avancar(sec: number) {
    for (let t = 0; t < sec; t += 1 / 30) this.step(1 / 30);
  }

  private step(dt: number) {
    this.t += dt;
    const now = this.t;

    for (const v of this.velas) v.luz.intensity = v.base * (0.88 + 0.08 * Math.sin(now * 7.3 + v.fase) + 0.05 * Math.sin(now * 17.1 + v.fase * 2));

    for (const o of this.ocupantes) {
      o.t += dt;
      if (o.estado === "espera" && this.t >= o.atraso) {
        o.estado = "sentando";
        o.p.pause(false);
      } else if (o.estado === "chegando") {
        const k = ease(Math.min(1, o.t / 0.9));
        this.place(o, PULL * (1 - k));
        if (k >= 1) o.estado = "sentado";
      } else if (o.estado === "sentado" && !o.eu && this.fase === "jogo") {
        o.gesto -= dt;
        if (o.gesto <= 0 && o.p.clip === "sentado") {
          o.gesto = 10 + Math.random() * 14;
          o.p.play("falar", { once: true, fade: 0.6, onEnd: () => this.idle(o, 0.6, true) });
        }
      }
      o.p.update(dt);
    }

    if (this.fase === "entrada") {
      if (!this.voo && this.ocupantes.every((o) => o.estado === "sentado")) this.voar();
      if (this.voo) {
        this.voo.t += dt / 1.8;
        const k = ease(Math.min(1, this.voo.t));
        const eye = this.olhos(new THREE.Vector3());
        this.camera.position.lerpVectors(this.voo.p0, eye, k);
        this.camera.quaternion.slerpQuaternions(this.voo.q0, this.olhar(), k);
        this.camera.fov = this.introFov() + (this.playFov() - this.introFov()) * k;
        this.camera.updateProjectionMatrix();
        if (k > 0.8) for (const m of this.eu!.p.meshes) m.visible = false;
        if (k >= 1) this.comecar();
      } else this.orbita();
    } else if (this.fase === "jogo") {
      const eye = this.olhos(new THREE.Vector3());
      if (!this.olhoPronto) {
        this.olho.copy(eye);
        this.olhoPronto = true;
      }
      // (a cabeça balança um pouco no mocap: a câmera segue devagar)
      this.olho.lerp(eye, 1 - Math.exp(-dt * 3));
      this.camera.position.copy(this.olho);
      this.camera.quaternion.slerp(this.olhar(), 1 - Math.exp(-dt * 12));
    }

    this.tween(dt);
  }

  private introFov() {
    return this.camera.aspect < 1 ? 58 : 40;
  }

  private playFov() {
    const asp = this.camera.aspect;
    return asp < 1 ? 62 : 52;
  }

  private comecar() {
    this.setFase("jogo");
    this.camera.fov = this.playFov();
    this.camera.updateProjectionMatrix();
    // as cartas saem dos montes e vêm para a mão
    this.inicio.forEach((c, i) => setTimeout(() => this.alive && this.comprar(c), 250 + i * 220));
    this.inicio = [];
  }

  /* ---------------------------------------------------------------- cartas */

  private alvo(c: THREE.Object3D): Alvo {
    return (c.userData.alvo ??= { p: c.position.clone(), q: c.quaternion.clone(), s: c.scale.x }) as Alvo;
  }

  private tween(dt: number) {
    const k = 1 - Math.exp(-dt * 13);
    for (const c of [...this.cartasMao, ...this.cartasMesa]) {
      const a = this.alvo(c);
      c.position.lerp(a.p, k);
      c.quaternion.slerp(a.q, k);
      c.scale.setScalar(c.scale.x + (a.s - c.scale.x) * k);
    }
  }

  /** uma carta nova sai do monte do baralho dela e vai para a mão */
  private comprar(c: THREE.Mesh) {
    const deck = POOL.door.some((d) => d.id === c.userData.card) ? 0 : 1;
    const m = this.montes[deck];
    m.updateMatrixWorld(true);
    const at = new THREE.Vector3(0, 0, CARD_T * 1.6 * 36 + 0.005).applyMatrix4(m.matrixWorld);
    c.position.copy(at);
    c.quaternion.copy(this.flat(fwd(LUGARES[0].yaw), 0)).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
    c.scale.setScalar(TABLE_S);
    this.scene.add(c);
    this.camera.updateMatrixWorld(true);
    this.mao.attach(c);
    this.cartasMao.push(c);
    this.layoutMao();
  }

  private async comprarDe(deck: CardDef["deck"]) {
    const c = await cardMesh(pick(POOL[deck]));
    if (this.alive) this.comprar(c);
  }

  /** as cartas da mão em leque, na parte de baixo da tela */
  private layoutMao() {
    const n = this.cartasMao.length;
    const halfH = HAND_D * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const halfW = halfH * this.camera.aspect;
    const s = Math.min(1, (halfW * 2) / (CARD_W * 4.2));
    const cw = CARD_W * s, ch = CARD_H * s;
    const step = n > 1 ? Math.min(cw * 0.78, (halfW * 2 * 0.94 - cw) / (n - 1)) : 0;
    const tilt = Math.min(0.09, 0.55 / Math.max(1, n));
    this.cartasMao.forEach((c, i) => {
      const u = i - (n - 1) / 2;
      const a = this.alvo(c);
      const x = u * step;
      const up = c === this.hover;
      a.p.set(x, -halfH + ch * (up ? 0.8 : 0.5) - (x * x) * 0.9, -HAND_D + i * 0.0012 + (up ? 0.02 : 0));
      a.q.setFromEuler(new THREE.Euler(-0.12, 0, up ? 0 : -u * tilt));
      a.s = s * (up ? 1.2 : 1);
    });
  }

  /** joga a carta na mesa em `at` (no tampo); sem lugar, na sua frente */
  private naMesa(c: THREE.Mesh, at: THREE.Vector3 | null) {
    const me = LUGARES[0];
    const f = fwd(me.yaw), side = new THREE.Vector3(f.z, 0, -f.x);
    if (!at) {
      const i = this.jogadas++ % 10;
      // (do meio para os lados)
      const row = Math.floor(i / 5), col = [0, -1, 1, -2, 2][i % 5];
      // (longe o bastante para não ficar atrás das cartas da mão)
      at = new THREE.Vector3(me.x, 0, me.z).addScaledVector(f, this.borda + 0.75 + row * 0.21).addScaledVector(side, col * 0.125);
    }
    const q = this.flat(f, (Math.random() - 0.5) * 0.22);
    const y = this.apoio(c, at, q) + (CARD_T * TABLE_S) / 2 + 0.001 + this.pilha++ * 0.0002;
    this.cartasMao = this.cartasMao.filter((x) => x !== c);
    if (!this.cartasMesa.includes(c)) this.cartasMesa.push(c);
    if (c.parent !== this.scene) this.scene.attach(c);
    const a = this.alvo(c);
    a.p.set(at.x, y, at.z);
    a.q.copy(q);
    a.s = TABLE_S;
    this.layoutMao();
    this.reagir();
  }

  /** o ponto mais alto embaixo da carta deitada em `at` (mesa, montes e outras cartas): ela fica por cima */
  private apoio(c: THREE.Mesh, at: THREE.Vector3, q: THREE.Quaternion) {
    const outras = this.cartasMesa.filter((x) => x !== c);
    let top = -Infinity;
    const down = new THREE.Vector3(0, -1, 0);
    for (const [u, v] of [[0, 0], [-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
      const p = new THREE.Vector3(u * CARD_W * TABLE_S, v * CARD_H * TABLE_S, 0).applyQuaternion(q).add(at);
      this.ray.set(p.setY(5), down);
      const h = this.ray.intersectObjects([this.mesa, ...outras], true)[0];
      if (h) top = Math.max(top, h.point.y);
    }
    return Number.isFinite(top) ? top : this.topo(at.x, at.z);
  }

  /** a carta volta para a mão */
  private paraMao(c: THREE.Mesh) {
    this.cartasMesa = this.cartasMesa.filter((x) => x !== c);
    if (!this.cartasMao.includes(c)) this.cartasMao.push(c);
    if (c.parent !== this.mao) {
      this.camera.updateMatrixWorld(true);
      this.mao.attach(c);
    }
    this.layoutMao();
  }

  /** um dos bots aplaude ou faz joia */
  private reagir() {
    if (Math.random() < 0.3) return;
    const bots = this.ocupantes.filter((o) => !o.eu && o.estado === "sentado" && o.p.clip === "sentado");
    if (!bots.length) return;
    const o = pick(bots);
    setTimeout(
      () => {
        if (!this.alive || o.p.clip !== "sentado") return;
        o.p.play(Math.random() < 0.5 ? "aplaudir" : "joinha", { once: true, fade: 0.35, onEnd: () => this.idle(o, 0.5, true) });
      },
      300 + Math.random() * 500,
    );
  }

  /* ------------------------------------------------------------- ponteiro */

  private aim(e: { clientX: number; clientY: number }) {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.camera.updateMatrixWorld(true);
    this.ray.setFromCamera(this.ndc, this.camera);
  }

  /** o que está embaixo do ponteiro (cartas da mão primeiro: estão na frente de tudo) */
  private pickAt(): Pego | null {
    const h = this.ray.intersectObjects(this.cartasMao, false)[0];
    if (h) return { tipo: "mao", carta: h.object as THREE.Mesh };
    const hits = this.ray.intersectObjects([...this.cartasMesa, ...this.montes], true);
    for (const x of hits) {
      if (this.cartasMesa.includes(x.object as THREE.Mesh)) return { tipo: "mesa", carta: x.object as THREE.Mesh };
      let o: THREE.Object3D | null = x.object;
      while (o && !o.userData.deck) o = o.parent;
      if (o) return { tipo: "monte", deck: o.userData.deck };
    }
    return null;
  }

  /** ponto do tampo embaixo do ponteiro */
  private mesaHit(): THREE.Vector3 | null {
    for (const h of this.ray.intersectObject(this.mesa, true)) {
      if (h.object.userData.deck || !h.face) continue;
      const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
      if (n.y > 0.6) return h.point;
    }
    return null;
  }

  private onDown = (e: PointerEvent) => {
    if (this.fase !== "jogo" || this.pego) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.aim(e);
    const p = this.pickAt() ?? { tipo: "olhar" as const, yaw: this.lookYaw, pitch: this.lookPitch };
    this.pego = { ...p, id: e.pointerId, x0: e.clientX, y0: e.clientY, arrastou: false, mesaHit: null };
    if (p.tipo === "mao" && this.hover !== p.carta) {
      this.hover = null;
      this.layoutMao();
    }
  };

  private onMove = (e: PointerEvent) => {
    if (this.fase !== "jogo") return;
    const g = this.pego;
    if (!g) {
      if (e.pointerType !== "mouse") return;
      this.aim(e);
      const h = this.ray.intersectObjects(this.cartasMao, false)[0];
      const c = (h?.object as THREE.Mesh | undefined) ?? null;
      if (c !== this.hover) {
        this.hover = c;
        this.layoutMao();
      }
      const p = c ? null : this.pickAt();
      this.canvas.style.cursor = c || p ? "pointer" : "grab";
      return;
    }
    if (e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.arrastou && Math.hypot(dx, dy) > 7) g.arrastou = true;
    if (!g.arrastou) return;
    if (g.tipo === "olhar") {
      this.lookYaw = THREE.MathUtils.clamp(g.yaw - dx * 0.0045, -1.3, 1.3);
      this.lookPitch = THREE.MathUtils.clamp(g.pitch - dy * 0.0045, -1.05, 0.25);
      this.canvas.style.cursor = "grabbing";
      return;
    }
    if (g.tipo === "monte") return;
    this.aim(e);
    const c = g.carta;
    const hit = this.mesaHit();
    g.mesaHit = hit?.clone() ?? null;
    if (hit) {
      // em cima da mesa: a carta já deitada, um pouco acima do tampo
      if (c.parent !== this.scene) this.scene.attach(c);
      const a = this.alvo(c);
      a.q.copy(this.flat(fwd(LUGARES[0].yaw), 0));
      a.p.copy(hit).setY(this.apoio(c, hit, a.q) + 0.04);
      a.s = TABLE_S;
    } else {
      // fora da mesa: segue o ponteiro, de pé na frente da câmera
      if (c.parent !== this.mao) {
        this.camera.updateMatrixWorld(true);
        this.mao.attach(c);
      }
      const d = HAND_D - 0.03;
      const halfH = d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
      const a = this.alvo(c);
      a.p.set(this.ndc.x * halfH * this.camera.aspect, this.ndc.y * halfH, -d);
      a.q.identity();
      a.s = Math.min(1, (halfH * this.camera.aspect * 2) / (CARD_W * 4.2)) * 1.1;
    }
    this.canvas.style.cursor = "grabbing";
  };

  private onUp = (e: PointerEvent) => {
    const g = this.pego;
    if (!g || e.pointerId !== g.id) return;
    this.pego = null;
    this.canvas.style.cursor = "";
    if (e.type === "pointercancel") {
      if (g.tipo === "mao") this.paraMao(g.carta);
      if (g.tipo === "mesa") this.naMesa(g.carta, null);
      return;
    }
    if (g.tipo === "monte") {
      if (!g.arrastou) void this.comprarDe(g.deck);
    } else if (g.tipo === "mao") {
      if (!g.arrastou) this.naMesa(g.carta, null);
      else if (g.mesaHit) this.naMesa(g.carta, g.mesaHit);
      else this.paraMao(g.carta);
    } else if (g.tipo === "mesa") {
      if (!g.arrastou || !g.mesaHit) this.paraMao(g.carta);
      else this.naMesa(g.carta, g.mesaHit);
    }
  };

  private onLeave = () => {
    if (this.hover && !this.pego) {
      this.hover = null;
      this.layoutMao();
    }
  };

  private noMenu = (e: Event) => e.preventDefault();

  /* ------------------------------------------------------------------ resto */

  resize() {
    const el = this.canvas.parentElement ?? this.canvas;
    const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.fase === "jogo") this.camera.fov = this.playFov();
    this.camera.updateProjectionMatrix();
    this.layoutMao();
  }

  dispose() {
    this.alive = false;
    cancelAnimationFrame(this.raf);
    const c = this.canvas;
    c.removeEventListener("pointerdown", this.onDown);
    c.removeEventListener("pointermove", this.onMove);
    c.removeEventListener("pointerup", this.onUp);
    c.removeEventListener("pointercancel", this.onUp);
    c.removeEventListener("pointerleave", this.onLeave);
    c.removeEventListener("contextmenu", this.noMenu);
    this.timer.dispose();
    const w = window as Window & { __sala3d?: Sala3D };
    if (w.__sala3d === this) delete w.__sala3d;
    for (const o of this.ocupantes) o.p.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh) m.geometry.dispose();
    });
    this.renderer.dispose();
  }
}
