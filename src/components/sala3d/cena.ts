/**
 * Sala de depuração 3D (código 00000): a taverna com a mesa, as cadeiras e os livros do Meshy, com quem sentou na
 * sala (e os bots), todos com o personagem do editor na qualidade escolhida por quem está vendo.
 *
 * - Tamanho: a mesa, as cadeiras e a sala ficam na medida do jogador mais alto. Quem é mais baixo senta numa pilha de
 *   livros em cima da cadeira, para ficar na mesma altura em relação à mesa (e sobe nela ao sentar).
 * - Entrada: cada um começa em pé, longe da sua cadeira (puxada para trás), anda pelo vão entre a sua cadeira e a do
 *   lado até a frente dela, vira para a mesa e senta; a cadeira desliza para perto da mesa. Ninguém passa por dentro
 *   da mesa, das cadeiras ou dos outros: cada vão é usado só por uma pessoa. A câmera roda em volta da mesa e depois
 *   vai para os seus olhos.
 * - Cartas: o estado vem do servidor (`sync`). As suas jogadas aparecem na hora e vão para o servidor (`acao`); as
 *   dos outros (e dos bots) aparecem com o braço da pessoa levando a carta até a mesa.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { CARD_DEFS, type CardDef } from "@/game/catalog";
import { type Assento, type Carta, type CartaNaMesa, type Lugar, lugares, MESA, type Mesa3DAction, type Mesa3DView, PERIMETRO, RECUO } from "@/game/mesa3d";
import { CARD_H, CARD_T, CARD_W, cardMesh, deckMesh } from "./cartas";
import { Personagem, SIT_AT, SIT_DOWN, WALK_SPEED } from "./rig";

export type Fase = "carregando" | "entrada" | "jogo";

export interface SalaEventos {
  fase?(f: Fase): void;
  progresso?(feito: number, total: number): void;
  erro?(msg: string): void;
  /** manda uma ação para o servidor (devolve se deu certo) */
  acao?(a: Mesa3DAction): Promise<boolean>;
}

/** a sala (em unidades da mesa: tudo é multiplicado pela escala): largura em x, fundo em z, altura */
const ROOM = { w: 11, d: 9, h: 3.4 };
/** quanto a cadeira começa puxada para trás (unidades da mesa) */
const PULL = 0.6;
/** cadeira: o meio dela fica tanto à frente do ponto do assento, e a frente do assento tanto (sem escala) */
const CHAIR_C = 0.09, CHAIR_FRONT = 0.37, CHAIR_HALF_W = 0.28;
/** o meio do quadril fica tanto acima do assento (para 1,7 m) */
const HIP_UP = 0.09;
/** livro (sem escala): espessura */
const BOOK_T = 0.09;
/** as cartas na mesa são maiores que as de verdade (para ler de longe) */
const TABLE_S = 1.6;
/** distância da mão até os olhos */
const HAND_D = 0.36;
/** depois disto (ms) do começo da mesa, quem chega já encontra todo mundo sentado */
const INTRO_MS = 30_000;
const TAU = Math.PI * 2;

const fwd = (yaw: number) => new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** carta deitada com o alto dela apontando para `rot` (rotação em y) */
const cardQ = (rot: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, rot + Math.PI, 0, "YXZ"));

/** alguém pondo uma carta na mesa: a carta sai da mão e o braço vai até o lugar dela */
interface Gesto {
  m: THREE.Mesh;
  alvo: THREE.Vector3;
  q: THREE.Quaternion;
  t: number;
  solto: boolean;
}

interface Ocupante {
  seat: Assento;
  p: Personagem;
  lugar: Lugar;
  /** ponto do assento com a cadeira junto da mesa (no mundo) */
  s0: THREE.Vector3;
  /** para a mesa e para a esquerda de quem senta */
  f: THREE.Vector3;
  l: THREE.Vector3;
  cadeira: THREE.Object3D;
  /** altura do `root` sentado (com livros, os pés ficam no ar) */
  rootY: number;
  /** "sentar" começa com o `root` tanto à frente do assento (para o quadril ficar na frente da cadeira) */
  extra: number;
  /** caminho até a frente da cadeira (posições do quadril) */
  caminho: THREE.Vector3[];
  seg: number;
  yaw: number;
  eu: boolean;
  atraso: number;
  estado: "espera" | "andando" | "virando" | "sentando" | "chegando" | "sentado";
  t: number;
  /** velocidade do idle sentado */
  ritmo: number;
  gestos: Gesto[];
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

export class Sala3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.03, 80);
  private timer = new THREE.Timer();
  private raf = 0;
  private fase: Fase = "carregando";
  private alive = true;
  private pronto = false;
  private touch = matchMedia("(pointer: coarse)").matches;

  /** escala da sala, da mesa e das cadeiras (o jogador mais alto) */
  private cs = 1;
  /** altura do tampo da mesa */
  private alturaMesa = 0.78;
  private mesa = new THREE.Group();
  private ocupantes: Ocupante[] = [];
  private eu: Ocupante | null = null;
  private montes: THREE.Object3D[] = [];
  private velas: { luz: THREE.PointLight; base: number; fase: number }[] = [];

  /** entrada: tempo desde o começo; voo até os olhos */
  private t = 0;
  private voo: { t: number; p0: THREE.Vector3; q0: THREE.Quaternion } | null = null;
  private olho = new THREE.Vector3();
  private olhoPronto = false;
  private lookYaw = 0;
  private lookPitch = -0.34;

  private mao = new THREE.Group();
  private cartasMao: THREE.Mesh[] = [];
  private cartasMesa: THREE.Mesh[] = [];
  /** todas as cartas que existem na cena (pelo uid do servidor) */
  private cartas = new Map<number, THREE.Mesh>();
  /** cartas sendo criadas (a textura é desenhada antes) */
  private criando = new Set<number>();
  /** suas ações ainda sem resposta: até quando (ms) a carta fica onde você pôs */
  private pend = new Map<number, number>();
  /** quando a próxima carta comprada sai do monte (uma de cada vez) */
  private proxCompra = 0;
  private sumindo: { m: THREE.Mesh; t: number }[] = [];
  private pilha = 0;
  private hover: THREE.Mesh | null = null;
  private pego: (Pego & { id: number; x0: number; y0: number; arrastou: boolean; mesaHit: THREE.Vector3 | null }) | null = null;
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();

  constructor(
    private canvas: HTMLCanvasElement,
    private meId: string,
    private view: Mesa3DView,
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
    this.scene.add(this.camera);
    this.camera.add(this.mao);
    // luz da mão (a mesa fica na frente das cartas: sem ela a face das cartas fica no escuro)
    const lamp = new THREE.PointLight(0xffe2bc, 0.5, 1.2, 2);
    lamp.position.set(0, 0.15, 0.25);
    lamp.layers.enable(1);
    this.camera.add(lamp);
    // (a mão fica na camada 1: os raios veem as duas)
    this.ray.layers.enableAll();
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

  /** a taverna, na escala `cs` */
  private room(cs: number) {
    const tl = new THREE.TextureLoader();
    const tex = (url: string, rx: number, ry: number) => {
      const t = tl.load(url);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    };
    const w = ROOM.w * cs, d = ROOM.d * cs, h = ROOM.h * cs;
    // (as luzes caem com o quadrado da distância: numa sala maior, mais fortes)
    const k2 = cs * cs;
    this.scene.fog = new THREE.Fog(0x120c08, 9 * cs, 16 * cs);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({ map: tex("/tavern/wood.webp", w / (1.4 * cs), d / (1.4 * cs)), color: 0x9a7458, roughness: 0.82 }),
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
    for (const [x, z, ry, len] of walls) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(len, h),
        new THREE.MeshStandardMaterial({ map: tex("/tavern/wall.webp", len / (2.4 * cs), ROOM.h / 2.4), color: 0xb89a80, roughness: 0.95 }),
      );
      m.position.set(x, h / 2, z);
      m.rotation.y = ry;
      m.receiveShadow = true;
      this.scene.add(m);
      // lambri de madeira embaixo e um friso
      const lm = new THREE.MeshStandardMaterial({ map: tex("/tavern/woodv.webp", len / (0.9 * cs), 1), color: 0x6e4c34, roughness: 0.75 });
      const p = new THREE.Mesh(new THREE.PlaneGeometry(len, 1.05 * cs), lm);
      p.position.set(x, 0.525 * cs, z);
      p.rotation.y = ry;
      p.translateZ(0.012 * cs);
      p.receiveShadow = true;
      this.scene.add(p);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.06 * cs, 0.05 * cs), new THREE.MeshStandardMaterial({ color: 0x3b271a, roughness: 0.7 }));
      rail.position.set(x, 1.07 * cs, z);
      rail.rotation.y = ry;
      rail.translateZ(0.025 * cs);
      this.scene.add(rail);
      // arandela no meio da parede
      this.vela(new THREE.Vector3(x, 2.05 * cs, z).add(new THREE.Vector3(Math.sin(ry), 0, Math.cos(ry)).multiplyScalar(0.16 * cs)), 5 * k2, cs, ry);
    }
    // teto e vigas
    const ceil = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({ map: tex("/tavern/wood.webp", w / (2 * cs), d / (2 * cs)), color: 0x3a281c, roughness: 0.9 }),
    );
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = h;
    this.scene.add(ceil);
    const beamMat = new THREE.MeshStandardMaterial({ map: tex("/tavern/woodv.webp", 4, 0.3), color: 0x4a3222, roughness: 0.8 });
    for (let i = -2; i <= 2; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.22 * cs, 0.18 * cs), beamMat);
      b.position.set(0, h - 0.11 * cs, i * 1.8 * cs);
      b.castShadow = true;
      this.scene.add(b);
    }

    // luz geral fraca e o lustre de velas em cima da mesa
    this.scene.add(new THREE.HemisphereLight(0xffd9b0, 0x3a2618, 1.3));
    const spot = new THREE.SpotLight(0xffcf98, 30 * k2, 0, 1.0, 0.7, 2);
    spot.position.set(0, 2.95 * cs, 0);
    spot.target.position.set(0, 0, 0);
    spot.castShadow = true;
    spot.shadow.mapSize.setScalar(this.touch ? 1024 : 2048);
    spot.shadow.camera.near = 0.5 * cs;
    spot.shadow.camera.far = 7 * cs;
    spot.shadow.bias = -0.0004;
    spot.shadow.normalBias = 0.03 * cs;
    this.scene.add(spot, spot.target);
    this.lustre(cs);
  }

  /** chama de vela (malha + luz que tremula) */
  private vela(at: THREE.Vector3, intensity: number, cs: number, ry?: number) {
    const g = new THREE.Group();
    g.position.copy(at);
    g.scale.setScalar(cs);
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
    const flame = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffd08a, toneMapped: false }));
    flame.scale.set(1, 2, 1);
    flame.position.y = 0.075;
    g.add(wax, flame);
    const luz = new THREE.PointLight(0xffa458, intensity, 9 * cs, 2);
    luz.position.y = 0.1;
    g.add(luz);
    this.velas.push({ luz, base: intensity, fase: Math.random() * TAU });
    this.scene.add(g);
    return g;
  }

  /** lustre de ferro com velas, pendurado em cima da mesa */
  private lustre(cs: number) {
    const iron = new THREE.MeshStandardMaterial({ color: 0x1b1713, metalness: 0.65, roughness: 0.45 });
    const g = new THREE.Group();
    g.scale.setScalar(cs);
    const y = 2.35;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.018, 8, 48), iron);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, ROOM.h - y, 6), iron);
    chain.position.y = (ROOM.h + y) / 2;
    g.add(ring, chain);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.55, 6), iron);
      rod.position.set(Math.cos(a) * 0.25, y + 0.24, Math.sin(a) * 0.25);
      rod.rotation.z = Math.cos(a) * 0.43;
      rod.rotation.x = -Math.sin(a) * 0.43;
      g.add(rod);
    }
    this.scene.add(g);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3;
      this.vela(new THREE.Vector3(Math.cos(a) * 0.5, y + 0.1, Math.sin(a) * 0.5).multiplyScalar(cs), i % 2 ? 1.6 * cs * cs : 0, cs);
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
    const seats = this.view.seats;
    // todo mundo na qualidade do seu personagem
    const quality = seats.find((s) => s.id === this.meId)?.avatar.quality ?? 0;
    let feito = 0;
    const total = 3 + seats.length;
    const track = <T>(p: Promise<T>) =>
      p.then((v) => {
        this.ev.progresso?.(++feito, total);
        return v;
      });
    const [mesa, cadeira, livro, pessoas] = await Promise.all([
      track(modelo("/sala3d/mesa.glb")),
      track(modelo("/sala3d/cadeira.glb")),
      track(modelo("/sala3d/livro.glb")),
      Promise.all(seats.map((s) => track(Personagem.create(s.avatar, quality)))),
    ]);
    if (!this.alive) {
      pessoas.forEach((p) => p.dispose());
      return;
    }

    // a mesa, as cadeiras e a sala na medida do mais alto: o quadril dele logo acima do assento
    const seat0 = this.drop(cadeira, 0, 0.04) ?? 0.47;
    const alto = pessoas.reduce((a, p) => (p.seatY > a.seatY ? p : a), pessoas[0]);
    const cs = THREE.MathUtils.clamp((alto.seatY - HIP_UP * alto.scale) / seat0, 0.4, 2.6);
    this.cs = cs;
    this.room(cs);
    mesa.scale.setScalar(cs);
    this.mesa.add(mesa);
    this.scene.add(this.mesa);
    this.scene.updateMatrixWorld(true);
    const topo = this.topo(0, 0);
    this.alturaMesa = topo;
    // (as luzes valem também para a mão, desenhada por cima de tudo)
    this.scene.traverse((o) => {
      if ((o as THREE.Light).isLight) o.layers.enable(1);
    });
    const assento = seat0 * cs;
    const vao = topo - assento;

    const ls = lugares(seats.length);
    const P = PULL * cs;
    // largura do vão entre duas cadeiras vizinhas (cada um passa pelo vão da sua esquerda)
    const passo = (PERIMETRO / seats.length) * cs;
    const atrasos = seats.map((_, i) => i * 0.55 + Math.random() * 0.4).sort(() => Math.random() - 0.5);
    pessoas.forEach((p, i) => {
      const seat = seats[i];
      const lugar = ls[i];
      const f = fwd(lugar.yaw), l = new THREE.Vector3(f.z, 0, -f.x);
      const s0 = new THREE.Vector3(lugar.x * cs, 0, lugar.z * cs);
      const ps = p.scale;
      // livros: o quadril fica na mesma altura em relação à mesa que o do mais alto (proporcional ao tamanho)
      const lift = Math.max(0, vao * (1 - p.seatY / alto.seatY));
      const c = cadeira.clone(true);
      c.scale.setScalar(cs);
      this.livros(c, livro, seat0, lift / cs);
      const rootY = assento + lift + HIP_UP * ps - p.seatY;
      // quando começa a sentar, o quadril fica na frente da cadeira
      const extra = Math.max(0, CHAIR_FRONT * cs + 0.12 * ps - p.sitFrom.y);
      const standV = -P + p.sitFrom.y + extra;
      const g = THREE.MathUtils.clamp(passo / 2, CHAIR_HALF_W * cs + 0.22 * ps, 0.95 * cs);
      const at = (u: number, v: number) => s0.clone().addScaledVector(l, u).addScaledVector(f, v);
      // começa em pé, longe da cadeira (dentro da sala)
      let far = 1.8 * cs;
      while (far > 0.3 * cs) {
        const q = at(g, -P - 0.4 * cs - far);
        if (Math.abs(q.x) < (ROOM.w / 2 - 0.6) * cs && Math.abs(q.z) < (ROOM.d / 2 - 0.6) * cs) break;
        far -= 0.1 * cs;
      }
      const caminho = [at(g, -P - 0.4 * cs - far), at(g, standV), at(p.sitFrom.x, standV)];
      this.scene.add(c, p.root);
      const o: Ocupante = {
        seat,
        p,
        lugar,
        s0,
        f,
        l,
        cadeira: c,
        rootY,
        extra,
        caminho,
        seg: 0,
        yaw: lugar.yaw,
        eu: seat.id === this.meId,
        atraso: atrasos[i],
        estado: "espera",
        t: 0,
        ritmo: 0.85 + Math.random() * 0.3,
        gestos: [],
      };
      this.place(o, P);
      p.root.position.copy(caminho[0]);
      p.root.rotation.y = o.yaw;
      p.root.visible = !seat.saiu;
      p.play("parado", { fade: 0, at: Math.random() * p.duration("parado"), speed: o.ritmo });
      p.update(0);
      this.ocupantes.push(o);
    });
    this.eu = this.ocupantes.find((o) => o.eu) ?? null;

    // montes no meio da mesa, lado a lado no comprido
    const me = this.eu?.lugar.yaw ?? 0;
    (["door", "treasure"] as const).forEach((deck, i) => {
      const m = deckMesh(deck, 36);
      m.scale.setScalar(TABLE_S * cs);
      m.position.set((i ? 1 : -1) * 0.11 * cs, topo + 0.001, 0);
      m.quaternion.copy(cardQ(me));
      this.mesa.add(m);
      this.montes.push(m);
    });
    this.pronto = true;
    // as cartas que já estão na mesa
    this.reconcile();
  }

  /** pilha de livros em cima do assento da cadeira, embaixo de quem senta (medidas da cadeira sem escala) */
  private livros(cadeira: THREE.Object3D, livro: THREE.Object3D, seat: number, lift: number) {
    if (lift < 0.025) return;
    const n = Math.max(1, Math.round(lift / BOOK_T));
    const h = lift / n;
    for (let i = 0; i < n; i++) {
      const b = livro.clone(true);
      b.scale.set(1, h / BOOK_T, 1);
      b.position.set((Math.random() - 0.5) * 0.02, seat + i * h, -0.06 + (Math.random() - 0.5) * 0.02);
      b.rotation.y = (i % 2 ? Math.PI : 0) + (Math.random() - 0.5) * 0.3;
      cadeira.add(b);
    }
  }

  /** altura do que está embaixo de (x, z) num objeto (raio de cima para baixo) */
  private drop(obj: THREE.Object3D, x: number, z: number): number | null {
    obj.updateMatrixWorld(true);
    this.ray.set(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0));
    const hit = this.ray.intersectObject(obj, true)[0];
    return hit ? hit.point.y : null;
  }

  /** altura do tampo da mesa em (x, z) */
  private topo(x: number, z: number) {
    return this.drop(this.mesa, x, z) ?? 0.78 * this.cs;
  }

  /** cadeira `pull` para trás do lugar (e a pessoa nela, se já sentou) */
  private place(o: Ocupante, pull: number, comPessoa = false) {
    const at = o.s0.clone().addScaledVector(o.f, -pull);
    o.cadeira.position.copy(at).addScaledVector(o.f, CHAIR_C * this.cs);
    o.cadeira.rotation.y = o.lugar.yaw;
    if (comPessoa) {
      o.p.root.position.copy(at).setY(o.rootY);
      o.p.root.rotation.y = o.lugar.yaw;
    }
  }

  /* --------------------------------------------------------------- entrada */

  start() {
    this.setFase("entrada");
    this.t = 0;
    this.timer.connect(document);
    this.timer.reset();
    // chegando bem depois do começo (voltando para a sala): todo mundo já está sentado
    if (Date.now() - this.view.startedAt > INTRO_MS) this.skip();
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

  /** pula a entrada: todo mundo já sentado */
  skip() {
    if (this.fase !== "entrada") return;
    for (const o of this.ocupantes) {
      if (o.estado === "sentado") continue;
      o.estado = "sentado";
      this.idle(o, 0, true);
      this.place(o, 0, true);
    }
    this.voar();
  }

  private voar() {
    if (this.voo) return;
    this.voo = { t: 0, p0: this.camera.position.clone(), q0: this.camera.quaternion.clone() };
  }

  private orbita() {
    const cs = this.cs;
    const a = 2.25 + this.t * 0.06;
    const asp = this.camera.aspect;
    // (tela em pé: mais aberta e mais longe, mas abaixo das vigas)
    const r = 4.4 * cs * Math.pow(THREE.MathUtils.clamp(1.35 / asp, 1, 2.6), 0.4);
    this.camera.fov = this.introFov();
    this.camera.position.set(Math.cos(a) * r, Math.min(3 * cs, 2.35 * cs + (r - 4.4 * cs) * 0.3), Math.sin(a) * r);
    this.camera.lookAt(0, 0.55 * cs, 0);
    this.camera.updateProjectionMatrix();
  }

  /** posição dos seus olhos */
  private olhos(out: THREE.Vector3) {
    const me = this.eu!;
    const cs = this.cs;
    // (um pouco acima dos olhos: vê melhor a mesa e o rosto dos outros)
    me.p.bone("Head", out).addScaledVector(me.f, 0.05 * me.p.scale).add(new THREE.Vector3(0, 0.2 * me.p.scale, 0));
    // quem se debruça não leva a câmera para cima da mesa, e quem é pequeno ainda vê o tampo de cima
    const v = out.clone().sub(me.s0).dot(me.f), lim = (RECUO - 0.05) * cs;
    if (v > lim) out.addScaledVector(me.f, lim - v);
    out.y = Math.max(out.y, this.alturaMesa + 0.28 * cs);
    return out;
  }

  private olhar() {
    const yaw = this.eu!.lugar.yaw + this.lookYaw + Math.PI;
    return new THREE.Quaternion().setFromEuler(new THREE.Euler(this.lookPitch, yaw, 0, "YXZ"));
  }

  /** anda, vira, sobe e senta (cada um no seu tempo) */
  private entrada(o: Ocupante, dt: number) {
    const p = o.p;
    if (o.estado === "espera") {
      if (this.t < o.atraso) return;
      o.estado = "andando";
      o.seg = 1;
      p.play("andar", { fade: 0.4, at: Math.random() * p.duration("andar") });
    }
    if (o.estado === "andando") {
      // pelo caminho, na velocidade do passo (do tamanho da pessoa), virando para onde vai
      let step = WALK_SPEED * p.scale * dt;
      const pos = p.root.position;
      while (step > 0 && o.seg < o.caminho.length) {
        const to = o.caminho[o.seg];
        const d = Math.hypot(to.x - pos.x, to.z - pos.z);
        if (d > 1e-4) o.yaw += wrap(Math.atan2(to.x - pos.x, to.z - pos.z) - o.yaw) * (1 - Math.exp(-dt * 9));
        if (d <= step) {
          pos.set(to.x, 0, to.z);
          step -= d;
          o.seg++;
        } else {
          pos.x += ((to.x - pos.x) / d) * step;
          pos.z += ((to.z - pos.z) / d) * step;
          step = 0;
        }
      }
      p.root.rotation.y = o.yaw;
      if (o.seg >= o.caminho.length) o.estado = "virando";
    }
    if (o.estado === "virando") {
      // vira para a mesa dando passinhos
      const d = wrap(o.lugar.yaw - o.yaw);
      o.yaw += Math.sign(d) * Math.min(Math.abs(d), dt * 2.8);
      p.root.rotation.y = o.yaw;
      if (Math.abs(d) < 0.02) {
        o.estado = "sentando";
        o.t = 0;
        o.yaw = o.lugar.yaw;
        // (o `root` de "sentar" é o assento: o quadril continua onde estava)
        p.root.position.copy(o.s0).addScaledVector(o.f, o.extra - PULL * this.cs);
        p.root.rotation.y = o.yaw;
        p.play("sentar", {
          once: true,
          fade: 0.35,
          at: SIT_AT,
          onEnd: () => {
            if (o.estado !== "sentando") return;
            this.idle(o, 0.5);
            o.estado = "chegando";
            o.t = 0;
          },
        });
      }
    }
    if (o.estado === "sentando") {
      // o quadril desce para o assento: a pessoa vai para trás o que faltar e sobe nos livros (num pulinho)
      const k = (SIT_AT + o.t) / p.duration("sentar");
      const w = smooth((k - SIT_DOWN[0]) / (SIT_DOWN[1] - SIT_DOWN[0]));
      const pos = o.s0.clone().addScaledVector(o.f, o.extra * (1 - w) - PULL * this.cs);
      const hop = o.rootY > 0.05 * p.scale ? 0.35 * o.rootY * Math.sin(Math.PI * w) : 0;
      p.root.position.copy(pos).setY(o.rootY * w + hop);
    }
    if (o.estado === "chegando") {
      const k = ease(Math.min(1, o.t / 0.9));
      this.place(o, PULL * this.cs * (1 - k), true);
      if (k >= 1) o.estado = "sentado";
    }
  }

  /* ------------------------------------------------------------------ laço */

  private loop = (ts?: number) => {
    if (!this.alive) return;
    this.raf = requestAnimationFrame(this.loop);
    this.timer.update(ts);
    this.step(Math.min(0.05, this.timer.getDelta()));
    this.render();
  };

  /** a cena e depois, por cima de tudo, as cartas da mão (nunca ficam atrás da mesa, mesmo debruçado) */
  private render() {
    const r = this.renderer, cam = this.camera;
    for (const m of this.cartas.values()) m.layers.set(m.parent === this.mao ? 1 : 0);
    for (const s of this.sumindo) s.m.layers.set(0);
    cam.layers.set(0);
    r.render(this.scene, cam);
    if (!this.mao.children.length) return;
    const bg = this.scene.background;
    this.scene.background = null;
    r.autoClear = false;
    r.shadowMap.autoUpdate = false;
    r.clearDepth();
    cam.layers.set(1);
    r.render(this.scene, cam);
    cam.layers.set(0);
    r.shadowMap.autoUpdate = true;
    r.autoClear = true;
    this.scene.background = bg;
  }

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
      if (o.estado !== "sentado") this.entrada(o, dt);
      this.gesto(o, dt);
      o.p.update(dt);
      // a carta vai na mão até ser solta
      const g = o.gestos[0];
      if (g && !g.solto) {
        o.p.hand(g.m.position).addScaledVector(o.f, 0.03 * o.p.scale);
        g.m.quaternion.copy(g.q);
      }
    }

    if (this.fase === "entrada") {
      if (!this.voo && this.ocupantes.every((o) => o.estado === "sentado")) this.voar();
      if (this.voo && this.eu) {
        this.voo.t += dt / 1.8;
        const k = ease(Math.min(1, this.voo.t));
        const eye = this.olhos(new THREE.Vector3());
        this.camera.position.lerpVectors(this.voo.p0, eye, k);
        this.camera.quaternion.slerpQuaternions(this.voo.q0, this.olhar(), k);
        this.camera.fov = this.introFov() + (this.playFov() - this.introFov()) * k;
        this.camera.updateProjectionMatrix();
        if (k > 0.8) for (const m of this.eu.p.meshes) m.visible = false;
        if (k >= 1) this.comecar();
      } else this.orbita();
    } else if (this.fase === "jogo" && this.eu) {
      const eye = this.olhos(new THREE.Vector3());
      if (!this.olhoPronto) {
        this.olho.copy(eye);
        this.olhoPronto = true;
      }
      // (a cabeça balança um pouco no mocap: a câmera segue devagar)
      this.olho.lerp(eye, 1 - Math.exp(-dt * 3));
      this.camera.position.copy(this.olho);
      this.camera.quaternion.slerp(this.olhar(), 1 - Math.exp(-dt * 12));
    } else if (this.fase === "jogo") this.orbita();

    this.tween(dt);
  }

  private introFov() {
    return this.camera.aspect < 1 ? 58 : 40;
  }

  private playFov() {
    return this.camera.aspect < 1 ? 62 : 52;
  }

  private comecar() {
    this.setFase("jogo");
    this.camera.fov = this.playFov();
    this.camera.updateProjectionMatrix();
    // as cartas da mão saem dos montes
    this.reconcile();
  }

  /* --------------------------------------------------------- estado (servidor) */

  /** novo estado da mesa vindo do servidor */
  sync(v: Mesa3DView) {
    this.view = v;
    if (this.pronto) this.reconcile();
  }

  private uid(m: THREE.Object3D) {
    return m.userData.uid as number;
  }

  /** deixa a cena igual ao estado do servidor (menos as suas ações que ainda estão indo) */
  private reconcile() {
    const v = this.view;
    const agora = performance.now();
    for (const [uid, ate] of this.pend) if (ate < agora) this.pend.delete(uid);
    const naMao = new Map(v.hand.map((c) => [c.uid, c]));
    const naMesa = new Map(v.table.map((c) => [c.uid, c]));
    // a ação chegou lá: não precisa mais segurar
    for (const uid of [...this.pend.keys()]) {
      const m = this.cartas.get(uid);
      const aqui = m && this.cartasMesa.includes(m) ? "mesa" : m && this.cartasMao.includes(m) ? "mao" : null;
      const la = naMesa.has(uid) ? "mesa" : naMao.has(uid) ? "mao" : null;
      if (aqui === la) this.pend.delete(uid);
    }
    for (const o of this.ocupantes) if (o.seat.saiu !== v.seats.find((s) => s.id === o.seat.id)?.saiu) this.saiu(o);

    for (const c of v.table) {
      if (this.pend.has(c.uid)) continue;
      const m = this.cartas.get(c.uid);
      if (m && (this.cartasMesa.includes(m) || this.voando(m))) continue;
      if (m) this.naMesa(m, this.mundo(c), c.rot);
      else void this.nova(c, "mesa");
    }
    for (const m of [...this.cartasMesa]) {
      const uid = this.uid(m);
      if (this.pend.has(uid) || naMesa.has(uid)) continue;
      if (naMao.has(uid)) this.paraMao(m);
      else this.sumir(m);
    }
    if (this.fase !== "jogo" || !this.eu) return;
    for (const c of v.hand) {
      if (this.pend.has(c.uid) || this.cartas.has(c.uid)) continue;
      void this.nova(c, "mao");
    }
    for (const m of [...this.cartasMao]) {
      const uid = this.uid(m);
      if (this.pend.has(uid) || naMao.has(uid) || naMesa.has(uid)) continue;
      this.sumir(m);
    }
  }

  /** posição no mundo de uma carta da mesa */
  private mundo(c: { x: number; z: number }) {
    return new THREE.Vector3(c.x * this.cs, 0, c.z * this.cs);
  }

  /** a carta está na mão de alguém indo para a mesa */
  private voando(m: THREE.Mesh) {
    return this.ocupantes.some((o) => o.gestos.some((g) => g.m === m));
  }

  /** carta nova: na mesa (posta por alguém) ou na sua mão (comprada) */
  private async nova(c: Carta | CartaNaMesa, onde: "mesa" | "mao") {
    const def = CARD_DEFS[c.def];
    if (!def || this.criando.has(c.uid)) return;
    this.criando.add(c.uid);
    const m = await cardMesh(def).finally(() => this.criando.delete(c.uid));
    if (!this.alive || this.cartas.has(c.uid)) return;
    m.userData.uid = c.uid;
    this.cartas.set(c.uid, m);
    const v = this.view;
    const mesa = v.table.find((x) => x.uid === c.uid);
    if (mesa) {
      const o = this.ocupantes.find((x) => x.seat.id === mesa.by);
      // de outra pessoa sentada (e depois da entrada): ela leva a carta até a mesa com a mão
      // (com a aba escondida as jogadas acumulam: só as duas últimas com a mão)
      if (o && !o.eu && o.estado === "sentado" && o.p.root.visible && onde === "mesa" && this.fase === "jogo" && o.gestos.length < 2) {
        this.scene.add(m);
        m.scale.setScalar(TABLE_S * this.cs);
        const alvo = this.mundo(mesa);
        o.gestos.push({ m, alvo, q: cardQ(mesa.rot), t: 0, solto: false });
        m.visible = o.gestos.length === 1;
      } else {
        this.scene.add(m);
        this.naMesa(m, this.mundo(mesa), mesa.rot, true);
      }
    } else if (v.hand.some((x) => x.uid === c.uid) && this.fase === "jogo") this.comprar(m, def.deck);
    else this.cartas.delete(c.uid);
  }

  /** braço de quem está pondo uma carta: estica até o lugar, solta a carta e volta */
  private gesto(o: Ocupante, dt: number) {
    const g = o.gestos[0];
    if (!g) return;
    g.t += dt;
    g.m.visible = true;
    const IDA = 0.6, VOLTA = 0.7;
    const alvo = g.alvo.clone().setY(this.topo(g.alvo.x, g.alvo.z) + 0.05 * this.cs).addScaledVector(o.f, -0.04 * o.p.scale);
    if (g.t < IDA) o.p.reach(alvo, ease(g.t / IDA));
    else {
      if (!g.solto) {
        g.solto = true;
        this.naMesa(g.m, g.alvo, null, false, g.q);
      }
      const k = (g.t - IDA) / VOLTA;
      if (k >= 1) {
        o.p.reach(null);
        o.gestos.shift();
      } else o.p.reach(alvo, 1 - ease(k));
    }
  }

  /** alguém saiu da mesa no meio: o lugar fica vazio */
  private saiu(o: Ocupante) {
    o.seat = { ...o.seat, saiu: true };
    o.p.root.visible = false;
    for (const g of o.gestos) if (!g.solto) this.naMesa(g.m, g.alvo, null, true, g.q);
    o.gestos = [];
    o.p.reach(null);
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
    for (const s of [...this.sumindo]) {
      s.t += dt;
      s.m.scale.setScalar(s.m.scale.x * Math.exp(-dt * 10));
      if (s.t > 0.4) {
        s.m.removeFromParent();
        this.sumindo = this.sumindo.filter((x) => x !== s);
      }
    }
  }

  /** a carta sai do jogo (alguém pegou, ou a mesa encheu) */
  private sumir(m: THREE.Mesh) {
    this.cartasMao = this.cartasMao.filter((x) => x !== m);
    this.cartasMesa = this.cartasMesa.filter((x) => x !== m);
    this.cartas.delete(this.uid(m));
    if (m.parent !== this.scene) this.scene.attach(m);
    this.sumindo.push({ m, t: 0 });
    this.layoutMao();
  }

  /** uma carta nova sai do monte do baralho dela e vai para a mão (uma de cada vez) */
  private comprar(c: THREE.Mesh, deck: CardDef["deck"]) {
    const m = this.montes[deck === "door" ? 0 : 1];
    const agora = performance.now();
    const quando = Math.max(agora, this.proxCompra);
    this.proxCompra = quando + 220;
    c.visible = false;
    this.cartasMao.push(c);
    this.mao.add(c);
    c.userData.alvo = null;
    const go = () => {
      if (!this.alive || !this.cartasMao.includes(c)) return;
      m.updateMatrixWorld(true);
      this.scene.attach(c);
      c.position.copy(new THREE.Vector3(0, 0, CARD_T * 1.6 * 36 + 0.005).applyMatrix4(m.matrixWorld));
      c.quaternion.copy(m.getWorldQuaternion(new THREE.Quaternion())).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
      c.scale.setScalar(TABLE_S * this.cs);
      c.visible = true;
      this.camera.updateMatrixWorld(true);
      this.mao.attach(c);
      c.userData.alvo = null;
      this.layoutMao();
    };
    if (quando - agora < 16) go();
    else setTimeout(go, quando - agora);
    this.layoutMao();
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
      if (!c.visible) return;
      const u = i - (n - 1) / 2;
      const a = this.alvo(c);
      const x = u * step;
      const up = c === this.hover;
      a.p.set(x, -halfH + ch * (up ? 0.8 : 0.5) - x * x * 0.9, -HAND_D + i * 0.0012 + (up ? 0.02 : 0));
      a.q.setFromEuler(new THREE.Euler(-0.12, 0, up ? 0 : -u * tilt));
      a.s = s * (up ? 1.2 : 1);
    });
  }

  /** um lugar livre na mesa na sua frente (sem cobrir os montes nem outras cartas), longe da mão */
  private livre(): THREE.Vector3 {
    const me = this.eu!;
    const cs = this.cs;
    const ocupados = [...this.montes.map((m) => m.position), ...this.cartasMesa.map((m) => this.alvo(m).p)];
    const dentro = (p: THREE.Vector3) => this.drop(this.mesa, p.x, p.z) !== null && Math.abs(p.x) < (MESA.comp / 2 - 0.08) * cs && Math.abs(p.z) < (MESA.larg / 2 - 0.08) * cs;
    let primeiro: THREE.Vector3 | null = null;
    for (const d of [0.75, 0.6, 0.9, 0.48, 1.05])
      for (const u of [0, -1, 1, -2, 2, -3, 3]) {
        const p = me.s0.clone().addScaledVector(me.f, (RECUO + d) * cs).addScaledVector(me.l, u * 0.125 * cs);
        if (!dentro(p)) continue;
        primeiro ??= p;
        if (ocupados.every((q) => Math.hypot(q.x - p.x, q.z - p.z) > 0.12 * cs)) return p;
      }
    return primeiro ?? me.s0.clone().addScaledVector(me.f, (RECUO + 0.4) * cs);
  }

  /**
   * deita a carta na mesa em `at` (empilha em cima do que já estiver lá); `rot` para onde o alto dela aponta (ou o
   * quaternion pronto); `ja`: sem animar
   */
  private naMesa(c: THREE.Mesh, at: THREE.Vector3, rot: number | null, ja = false, q0?: THREE.Quaternion) {
    const q = q0 ?? cardQ(rot ?? 0);
    const y = this.apoio(c, at, q) + (CARD_T * TABLE_S * this.cs) / 2 + 0.001 + (this.pilha++ % 50) * 0.0002;
    this.cartasMao = this.cartasMao.filter((x) => x !== c);
    if (!this.cartasMesa.includes(c)) this.cartasMesa.push(c);
    if (c.parent !== this.scene) this.scene.attach(c);
    c.visible = true;
    const a = this.alvo(c);
    a.p.set(at.x, y, at.z);
    a.q.copy(q);
    a.s = TABLE_S * this.cs;
    if (ja) {
      c.position.copy(a.p);
      c.quaternion.copy(q);
      c.scale.setScalar(a.s);
    }
    this.layoutMao();
  }

  /** o ponto mais alto embaixo da carta deitada em `at` (mesa, montes e outras cartas): ela fica por cima */
  private apoio(c: THREE.Mesh, at: THREE.Vector3, q: THREE.Quaternion) {
    const outras = this.cartasMesa.filter((x) => x !== c);
    let top = -Infinity;
    const down = new THREE.Vector3(0, -1, 0);
    const s = TABLE_S * this.cs;
    for (const [u, v] of [[0, 0], [-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
      const p = new THREE.Vector3(u * CARD_W * s, v * CARD_H * s, 0).applyQuaternion(q).add(at);
      this.ray.set(p.setY(50), down);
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

  /** suas jogadas: aparecem na hora e vão para o servidor (se não der, a cena volta ao estado de lá) */
  private enviar(uid: number, ...acoes: Mesa3DAction[]) {
    this.pend.set(uid, performance.now() + 8000);
    const vai = async () => {
      for (const a of acoes) if (!(await (this.ev.acao?.(a) ?? Promise.resolve(false)))) return false;
      return true;
    };
    void vai().then((ok) => {
      if (ok || !this.alive) return;
      this.pend.delete(uid);
      this.reconcile();
    });
  }

  /** você joga uma carta da mão (em `at`, ou num lugar livre na sua frente) */
  private jogar(c: THREE.Mesh, at: THREE.Vector3 | null) {
    const me = this.eu!;
    at ??= this.livre();
    const rot = me.lugar.yaw + (Math.random() - 0.5) * 0.22;
    this.naMesa(c, at, rot);
    this.enviar(this.uid(c), { t: "jogar", uid: this.uid(c), x: at.x / this.cs, z: at.z / this.cs, rot });
  }

  /** você muda uma carta de lugar na mesa (pega e joga de novo) */
  private mover(c: THREE.Mesh, at: THREE.Vector3) {
    const rot = this.eu!.lugar.yaw + (Math.random() - 0.5) * 0.22;
    this.naMesa(c, at, rot);
    const uid = this.uid(c);
    this.enviar(uid, { t: "pegar", uid }, { t: "jogar", uid, x: at.x / this.cs, z: at.z / this.cs, rot });
  }

  /** você pega uma carta da mesa */
  private pegar(c: THREE.Mesh) {
    this.paraMao(c);
    this.enviar(this.uid(c), { t: "pegar", uid: this.uid(c) });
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
    if (this.fase !== "jogo" || this.pego || !this.eu) return;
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
    if (this.fase !== "jogo" || !this.eu) return;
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
      a.q.copy(cardQ(this.eu.lugar.yaw));
      a.p.copy(hit).setY(this.apoio(c, hit, a.q) + 0.04 * this.cs);
      a.s = TABLE_S * this.cs;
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
      // volta para onde estava
      if (g.tipo === "mao") this.paraMao(g.carta);
      if (g.tipo === "mesa") this.reconcileCarta(g.carta);
      return;
    }
    if (g.tipo === "monte") {
      if (!g.arrastou) void this.ev.acao?.({ t: "comprar", deck: g.deck });
    } else if (g.tipo === "mao") {
      if (!g.arrastou) this.jogar(g.carta, null);
      else if (g.mesaHit) this.jogar(g.carta, g.mesaHit);
      else this.paraMao(g.carta);
    } else if (g.tipo === "mesa") {
      if (!g.arrastou || !g.mesaHit) this.pegar(g.carta);
      else this.mover(g.carta, g.mesaHit);
    }
  };

  /** a carta da mesa que você soltou sem querer volta para o lugar dela */
  private reconcileCarta(c: THREE.Mesh) {
    const s = this.view.table.find((x) => x.uid === this.uid(c));
    if (s) this.naMesa(c, this.mundo(s), s.rot);
  }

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
