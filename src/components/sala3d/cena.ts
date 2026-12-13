/**
 * Sala de depuração 3D (código 00000): a taverna com a mesa, as cadeiras e os livros do Meshy, com quem sentou na
 * sala (e os bots), todos com o personagem do editor na qualidade escolhida por quem está vendo.
 *
 * - Tamanho: a mesa, as cadeiras e a sala ficam na medida do jogador mais alto. Quem é mais baixo senta numa pilha de
 *   livros em cima da cadeira, para ficar na mesma altura em relação à mesa (e sobe nela ao sentar).
 * - Entrada: cada um começa em pé, longe da sua cadeira (puxada para trás), anda pelo vão entre a sua cadeira e a do
 *   lado até a frente dela (com folga para as pernas não passarem pelo assento), para, vira de costas para a cadeira e
 *   senta: o quadril desce na frente do assento e depois vai para trás. Quem é baixo para a cadeira (com livros) põe
 *   as mãos no assento, se ergue, leva as pernas para a frente e se senta na beirada (os joelhos passam da frente do
 *   assento). Depois cada um segura o assento dos lados e arrasta a cadeira até a mesa em pulinhos. Sentado, ninguém
 *   se mexe à toa (a pose fica parada). Ninguém passa por dentro da mesa, das cadeiras ou dos outros: cada vão é usado
 *   só por uma pessoa. A câmera roda em volta da mesa e depois vai para os seus olhos.
 * - Cartas: o estado vem do servidor (`sync`). As suas jogadas aparecem na hora e vão para o servidor (`acao`); as
 *   dos outros (e dos bots) aparecem com o braço da pessoa levando a carta até a mesa.
 * - Leque: as cartas da mão ficam em 3D seguras com as duas mãos: a esquerda prende o maço entre o polegar e os dedos
 *   (`Personagem.pega`) e a direita segura a beirada da carta da direita, do outro lado; a frente para os olhos
 *   de quem segura (as suas, na frente da câmera; as dos outros, só as costas). Para pôr na mesa, a direita solta, a
 *   esquerda fecha o leque, vira o maço para baixo e solta no montinho.
 * - Joinha e dedo do meio: a mão direita solta o leque e vai, à frente do ombro, até a altura dele, com o cotovelo
 *   dobrado uns 85°, virada para onde a pessoa está olhando (os outros veem a direção que veio com o emote; você vê a
 *   sua mão embaixo à direita da tela); o tronco gira um pouco e a cabeça olha para lá.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { CARD_DEFS, type CardDef } from "@/game/catalog";
import { type Assento, type Carta, type CartaNaMesa, type Emote, type Lugar, lugares, MESA, type Mesa3DAction, type Mesa3DView, type Mira, PERIMETRO, RECUO } from "@/game/mesa3d";
import { backMesh, CARD_H, CARD_T, CARD_W, cardMesh, deckMesh } from "./cartas";
import { type GestoMao, type Lado, Personagem, type QuadrilAlvo, SEATED_AT, SIT_AT, SIT_DOWN, WALK_SPEED } from "./rig";
import { Corpo, Solido } from "./solido";

export type Fase = "carregando" | "entrada" | "jogo";

export interface SalaEventos {
  fase?(f: Fase): void;
  progresso?(feito: number, total: number): void;
  erro?(msg: string): void;
  /** suas cartas foram para a mesa ou voltaram para a mão */
  mao?(naMesa: boolean): void;
  /** o seu emote começou (ou acabou: null) */
  emote?(e: Emote | null): void;
  /** manda uma ação para o servidor (devolve se deu certo) */
  acao?(a: Mesa3DAction): Promise<boolean>;
}

/** a sala (em unidades da mesa: tudo é multiplicado pela escala): largura em x, fundo em z, altura */
const ROOM = { w: 11, d: 9, h: 3.4 };
/** quanto a cadeira começa puxada para trás (unidades da mesa) */
const PULL = 0.7;
/** cadeira: o meio dela fica tanto à frente do ponto do assento, e a frente do assento tanto (sem escala) */
const CHAIR_C = 0.09, CHAIR_FRONT = 0.37, CHAIR_HALF_W = 0.28;
/** quanto a cadeira anda a cada pulinho quando a pessoa a arrasta até a mesa (unidades da mesa) e quanto ele dura (s) */
const PULO = 0.15, PULO_S = 0.62;
/** o meio do quadril fica tanto acima do assento (para 1,7 m) */
const HIP_UP = 0.09;
/** livro (sem escala): espessura */
const BOOK_T = 0.09;
/** as cartas na mesa são maiores que as de verdade (para ler de longe) */
const TABLE_S = 1.6;
/** a carta que você arrasta fora da mesa vai tão longe dos olhos (metros) */
const HAND_D = 0.36;
/**
 * Seu leque: onde a mão prende o maço, no espaço da câmera (metros para 1,7 m): um pouco à esquerda e abaixo do meio
 * da tela, como quem olha as próprias cartas (mais perto se o braço não alcançar)
 */
const LEQUE_CAM = new THREE.Vector3(-0.07, -0.17, -0.4);
/** as cartas na mão são maiores que as de verdade (como as da mesa, para ler) */
const S_LEQUE = 1.3;
/** joinha e dedo do meio: quanto a mão leva para subir, quanto fica e quanto leva para voltar (s) */
const GESTO = { sobe: 0.45, segura: 1.5, desce: 0.55 };
/**
 * No gesto, a distância do ombro ao pulso (vezes o comprimento do braço): o cotovelo dobrado uns 85°. Mais perto, o
 * antebraço fica em pé e a dobra do cotovelo amassa; mais longe, o braço estica para a mesa.
 */
const GESTO_D = 0.68;
/**
 * O seu joinha (ou dedo do meio) na primeira pessoa: onde vai o pulso, no espaço da câmera (metros para 1,7 m), à
 * direita e embaixo, com o polegar (ou o dedo) subindo para dentro da tela, como o leque (LEQUE_CAM) do outro lado
 */
const GESTO_CAM = new THREE.Vector3(0.13, -0.16, -0.36);
/** a carta que chega ao leque fica tanto (s) por cima do lugar dela e desce em tanto (s) */
const CHEGA = [0.32, 0.3] as const;
/** depois disto (ms) do começo da mesa, quem chega já encontra todo mundo sentado */
const INTRO_MS = 30_000;
const TAU = Math.PI * 2;

const fwd = (yaw: number) => new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** carta deitada com o alto dela apontando para `rot` (rotação em y) */
const cardQ = (rot: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, rot + Math.PI, 0, "YXZ"));
const EIXO_Y = new THREE.Vector3(0, 1, 0), EIXO_Z = new THREE.Vector3(0, 0, 1);

/** onde uma carta fica no leque: posição, giro, tamanho e o quanto da espessura dela (`z`) */
interface NoLeque {
  p: THREE.Vector3;
  q: THREE.Quaternion;
  s: number;
  z: number;
}

/**
 * O leque na mão, no espaço de onde a mão prende o maço (`Personagem.pega`, em metros para 1,7 m: x para a direita, y
 * o alto, z a frente das cartas). Cada carta gira em volta de um ponto perto do canto de baixo à esquerda (onde o
 * polegar aperta) e a da direita fica na frente da outra (como quem abre o leque para ver o canto de cada uma). O maço
 * cabe na fenda entre o polegar e os dedos (com muitas cartas, elas ficam mais finas) e nenhuma carta desce até o
 * fundo da fenda. `aberto`: 1 o leque aberto, 0 o maço fechado; `sobe`: a carta que sai do leque para cima.
 */
function leque(n: number, fenda: number, aberto = 1, sobe = -1): NoLeque[] {
  const cw = CARD_W * S_LEQUE, ch = CARD_H * S_LEQUE, ct = CARD_T * S_LEQUE;
  const passo = n > 1 ? Math.min(0.28, 1.4 / (n - 1)) * aberto : 0;
  const meio = -0.18 * aberto;
  const esp = n > 1 ? Math.min(ct * 1.6, (fenda - 0.002 - ct) / (n - 1)) : 0;
  const z = n > 1 ? THREE.MathUtils.clamp((0.85 * esp) / ct, 0.2, 1) : 1;
  const out: NoLeque[] = [];
  let baixo = Infinity;
  const canto = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const q = new THREE.Quaternion().setFromAxisAngle(EIXO_Z, meio + ((n - 1) / 2 - i) * passo);
    const p = new THREE.Vector3(0.25 * cw, (0.38 + (i === sobe ? 0.55 : 0)) * ch, 0).applyQuaternion(q);
    for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) baixo = Math.min(baixo, p.y + canto.set((u * cw) / 2, (v * ch) / 2, 0).applyQuaternion(q).y);
    p.z = (i - (n - 1) / 2) * esp;
    out.push({ p, q, s: S_LEQUE, z });
  }
  for (const c of out) c.p.y += 0.0015 - baixo;
  return out;
}

/**
 * Onde a mão direita segura o leque (no espaço do leque, como `leque`): pela beirada direita da carta da direita (a da
 * frente), um pouco abaixo do meio dela, com a beirada encostada na fenda entre o polegar (na frente) e os dedos (atrás)
 * e a mão vindo de baixo e de fora; no meio da espessura do maço. O giro: y da pega para dentro da carta, z a frente
 * dela (a mão espelhada põe o maço para -x da fenda: aqui, para baixo, ao longo da beirada, onde ele também continua).
 * Os cantos de baixo de todas as cartas ficam juntos, perto da mão esquerda: a beirada da direita fica longe dela.
 */
function pegaDireita(n: number, fenda: number, aberto: number): { p: THREE.Vector3; q: THREE.Quaternion } {
  const ls = leque(Math.max(1, n), fenda, aberto);
  const c = ls[ls.length - 1];
  const cw = CARD_W * S_LEQUE, ch = CARD_H * S_LEQUE;
  const p = c.p.clone().add(new THREE.Vector3(cw / 2 + 0.0015, -0.1 * ch, 0).applyQuaternion(c.q)).setZ(0);
  // (y para dentro da carta, z a frente: x fica o alto da carta)
  const q = c.q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(EIXO_Z, Math.PI / 2));
  return { p, q };
}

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
  /** a cadeira e os livros dela como sólidos */
  solidos: Corpo[];
  /** quanto a cadeira está puxada para trás agora, e onde ela para (negativo: o quadril passa de s0, perto da mesa) */
  puxada: number;
  fim: number;
  /** sentado: altura do quadril e quanto ele fica à frente do ponto do assento (os baixinhos sentam na beirada) */
  quadrilY: number;
  frente: number;
  /** em pé antes de sentar: o quadril tanto à frente do ponto do assento (da cadeira puxada) */
  emPe: number;
  /** andando de lado na frente da cadeira (e virando): o quadril tanto à frente do ponto do assento */
  deLado: number;
  /** o assento é alto para a pessoa: sobe nele com as mãos em vez de sentar direto */
  sobe: boolean;
  /** caminho até a frente da cadeira (posições do quadril) */
  caminho: THREE.Vector3[];
  seg: number;
  yaw: number;
  eu: boolean;
  atraso: number;
  estado: "espera" | "andando" | "virando" | "sentando" | "subindo" | "ajeitando" | "arrastando" | "sentado";
  t: number;
  /** onde o quadril vai neste quadro (`dy`: acima da altura que a pose em pé daria, em vez de uma altura fixa) */
  alvo: (QuadrilAlvo & { dy?: number }) | null;
  /** de onde o quadril começou a ajeitar (relativo à cadeira) e as mãos no assento */
  de: number;
  maos: Partial<Record<Lado, THREE.Vector3>>;
  /** sentado: para onde cada mão vai em vez do repouso (com quanto de peso; `q`: virada assim, como a que segura o leque) */
  mao: Partial<Record<Lado, { alvo: THREE.Vector3; w: number; q?: THREE.Quaternion }>>;
  gestos: Gesto[];
  /** as cartas da mão: 0 no leque (na mão esquerda), 1 no montinho na mesa, no meio indo de um para o outro */
  cartasK: number;
  /** o quanto o leque está aberto (fecha indo para a mesa) */
  aberto: number;
  /** quer as cartas na mesa (o botão, ou o que o servidor diz dos outros) */
  naMesa: boolean;
  /** emotes esperando e o que está sendo feito (`w`: quanto da pose dele), com a direção do olhar de quem faz */
  emotes: { e: Emote; mira: Mira }[];
  emote: { e: Emote; t: number; w: number; mira: Mira } | null;
  /** a mão esquerda segura o leque; a direita, para onde vai segurar do outro lado (com quanto de peso) */
  seguraL: boolean;
  cartasR: { alvo: THREE.Vector3; w: number; q?: THREE.Quaternion; pega: THREE.Vector3 } | null;
  /** o leque (só as costas das cartas: dos outros) e o montinho na mesa, com quantas cartas foram feitos */
  leque: THREE.Group | null;
  pilha: THREE.Group | null;
  nLeque: number;
  nPilha: number;
}

/** o emote usa as duas mãos (as cartas vão para a mesa antes) ou só a direita */
const DUAS_MAOS: Record<Emote, boolean> = { palmas: true, joinha: false, dedo: false };

interface Alvo {
  p: THREE.Vector3;
  q: THREE.Quaternion;
  s: number;
  /** o quanto da espessura (as cartas no leque ficam mais finas se forem muitas) */
  z?: number;
}

type Pego =
  | { tipo: "mao"; carta: THREE.Mesh }
  | { tipo: "mesa"; carta: THREE.Mesh }
  | { tipo: "monte"; deck: CardDef["deck"] }
  | { tipo: "pilha" }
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
  /** a mesa como sólido */
  private solidoMesa: Corpo | null = null;
  private campos: Solido[] = [];
  private ocupantes: Ocupante[] = [];
  private eu: Ocupante | null = null;
  private montes: THREE.Object3D[] = [];
  private velas: { luz: THREE.PointLight; base: number; fase: number }[] = [];

  /** entrada: tempo desde o começo; voo até os olhos */
  private t = 0;
  private voo: { t: number; p0: THREE.Vector3; q0: THREE.Quaternion } | null = null;
  /** quanto a câmera já está nos seus olhos (a mão pega o leque junto) */
  private vooK = 0;
  /** o último emote do servidor já visto */
  private emoteVisto = 0;
  private olho = new THREE.Vector3();
  private olhoPronto = false;
  private lookYaw = 0;
  private lookPitch = -0.34;

  /** a carta que você arrasta fora da mesa (no espaço da câmera, desenhada por cima de tudo) */
  private mao = new THREE.Group();
  /** o seu leque, na mão esquerda: as cartas da mão (fora a que você arrasta) */
  private lequeEu = new THREE.Group();
  private fendaEu = 0.007;
  private abertoEu = 1;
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
    this.emoteVisto = Math.max(0, ...(view.emotes ?? []).map((x) => x.id));
    this.scene.background = new THREE.Color(0x120c08);
    this.scene.add(this.camera);
    this.camera.add(this.mao);
    this.lequeEu.visible = false;
    this.scene.add(this.lequeEu);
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
    // (os sólidos: os campos de distância dos modelos, cada cópia usa o do modelo dela)
    const campo = { cadeira: Solido.deModelo(cadeira, 0.01), mesa: Solido.deModelo(mesa, 0.015) };
    mesa.scale.setScalar(cs);
    this.mesa.add(mesa);
    this.scene.add(this.mesa);
    this.scene.updateMatrixWorld(true);
    this.solidoMesa = new Corpo(campo.mesa, mesa, "mesa");
    this.campos = Object.values(campo);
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
      let lift = Math.max(0, vao * (1 - p.seatY / alto.seatY));
      if (lift < 0.025 * cs) lift = 0;
      const quadrilY = assento + lift + HIP_UP * ps;
      // quem tem a coxa curta para o assento senta mais na beirada: os joelhos passam da frente dele
      const frenteAss = CHAIR_FRONT * cs;
      const frente = THREE.MathUtils.clamp(frenteAss + 0.05 * ps - p.knee, 0, Math.max(0, frenteAss - 0.14 * ps));
      const c = cadeira.clone(true);
      c.scale.setScalar(cs);
      c.userData.assento = seat0;
      this.livros(c, livro, seat0, lift / cs, (frente / cs - CHAIR_C) * 1);
      // em pé na frente da cadeira: as panturrilhas com folga da frente do assento
      const emPe = frenteAss + 0.11 * ps;
      // o assento é alto para as pernas dela: sobe com as mãos
      const sobe = quadrilY > p.seatY + 0.07 * ps;
      const g = THREE.MathUtils.clamp(passo / 2, CHAIR_HALF_W * cs + 0.22 * ps, 0.95 * cs);
      const at = (u: number, v: number) => s0.clone().addScaledVector(l, u).addScaledVector(f, v);
      // começa em pé, longe da cadeira (dentro da sala)
      let far = 1.8 * cs;
      while (far > 0.3 * cs) {
        const q = at(g, -P - 0.4 * cs - far);
        if (Math.abs(q.x) < (ROOM.w / 2 - 0.6) * cs && Math.abs(q.z) < (ROOM.d / 2 - 0.6) * cs) break;
        far -= 0.1 * cs;
      }
      // (na frente da cadeira anda de lado e vira com folga: de lado, os pés abertos iam para baixo do assento; já
      // virado para a mesa, chega para trás até emPe)
      // (de lado, no meio entre a frente da cadeira puxada e a beirada da mesa: nem os pés vão para baixo do assento
      // nem as mãos e o quadril batem na mesa)
      const meio = (CHAIR_FRONT * cs - P + RECUO * cs) / 2;
      const folga = Math.max(emPe + 0.12 * ps, meio + P);
      const caminho = [at(g, -P - 0.4 * cs - far), at(g, -P + folga), at(0, -P + folga)];
      this.scene.add(c, p.root);
      const o: Ocupante = {
        seat,
        p,
        lugar,
        s0,
        f,
        l,
        cadeira: c,
        // (com livros, a cadeira e a pilha são um sólido só: na fresta entre eles nenhum dos dois diz para onde sair)
        solidos: [new Corpo(lift > 0 ? this.campoProprio(c) : campo.cadeira, c, "cadeira")],
        puxada: P,
        // (arrasta até a barriga ficar a um palmo da beirada da mesa: o assento entra embaixo do tampo)
        fim: frente - Math.max(0, RECUO * cs - 0.3 * ps),
        quadrilY,
        frente,
        emPe,
        deLado: folga,
        sobe,
        caminho,
        seg: 0,
        yaw: lugar.yaw,
        eu: seat.id === this.meId,
        atraso: atrasos[i],
        estado: "espera",
        t: 0,
        alvo: null,
        de: 0,
        maos: {},
        mao: {},
        gestos: [],
        // (as cartas começam num montinho na mesa: depois de sentar, a mão pega)
        cartasK: 1,
        aberto: 0,
        naMesa: !!seat.maoNaMesa,
        emotes: [],
        emote: null,
        seguraL: false,
        cartasR: null,
        leque: null,
        pilha: null,
        nLeque: 0,
        nPilha: 0,
      };
      this.place(o);
      this.ajustarSentado(o);
      p.root.position.copy(caminho[0]);
      p.root.rotation.y = o.yaw;
      p.root.visible = !seat.saiu;
      p.play("parado", { fade: 0, at: Math.random() * p.duration("parado"), speed: 0.85 + Math.random() * 0.3 });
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

  /**
   * A pose sentada encaixada na cadeira de verdade (pelos sólidos): o quadril desce até as nádegas encostarem no
   * assento (ou nos livros), o corpo vai para a frente até as panturrilhas saírem da beirada dele e, junto da mesa, a
   * cadeira para antes de as coxas e os joelhos encostarem nela.
   */
  private ajustarSentado(o: Ocupante) {
    const p = o.p, ps = p.scale;
    const puxada = o.puxada;
    o.puxada = o.fim;
    // (virado para a mesa, como fica sentado)
    p.root.rotation.y = o.yaw;
    this.place(o);
    p.posar([["sentado", SEATED_AT, 1]]);
    p.update(0, this.sentadoEm(o));
    const pts = p.amostraCorpo(5);
    const P = new THREE.Vector3();
    const longe = (sel: { p: THREE.Vector3 }[], corpos: Corpo[], dy: number, dz: number) => {
      let m = Infinity;
      for (const { p: q } of sel) {
        P.copy(q).addScaledVector(o.f, dz);
        P.y += dy;
        for (const c of corpos) if (c.caixa.containsPoint(P)) m = Math.min(m, c.dist(P));
      }
      return m;
    };
    const assento = pts.filter((q) => /^(Hips|LeftUpLeg|RightUpLeg)$/.test(q.osso));
    const canela = pts.filter((q) => /(Leg|Foot|ToeBase)$/.test(q.osso) && !/UpLeg/.test(q.osso));
    // altura: o mais baixo que não entra no assento
    let lo = -0.1 * ps, hi = 0.2 * ps;
    for (let i = 0; i < 22; i++) {
      const m = (lo + hi) / 2;
      if (longe(assento, o.solidos, m, 0) < 0.002 * ps) lo = m;
      else hi = m;
    }
    const dy = hi;
    // para a frente: as canelas e as panturrilhas fora da beirada do assento
    let dz = 0;
    while (dz < 0.16 * ps && longe(canela, o.solidos, dy, dz) < 0.006 * ps) dz += 0.004 * ps;
    o.quadrilY += dy;
    o.frente += dz;
    o.fim += dz;
    // e a cadeira para antes de as pernas encostarem na mesa (a mesa toda: o tampo e os pés), já com os pés no chão
    if (this.solidoMesa) {
      this.place(o);
      p.posar([["sentado", SEATED_AT, 1]]);
      p.update(0, this.sentadoEm(o));
      p.encostar(o.solidos);
      const pernas = p.amostraCorpo(5).filter((q) => !/(Arm|Hand|Shoulder)/.test(q.osso));
      let atras = 0;
      while (atras < 0.4 * this.cs && longe(pernas, [this.solidoMesa], 0, -atras) < 0.012 * ps) atras += 0.005 * this.cs;
      o.fim += atras;
    }
    o.puxada = puxada;
    this.place(o);
  }

  /** pilha de livros em cima do assento da cadeira, embaixo de quem senta, em `z` (medidas da cadeira sem escala) */
  private livros(cadeira: THREE.Object3D, livro: THREE.Object3D, seat: number, lift: number, z: number) {
    if (lift <= 0) return;
    // (embaixo do quadril, sem passar da frente do assento)
    z = Math.min(z, CHAIR_FRONT - CHAIR_C - 0.11);
    const n = Math.max(1, Math.round(lift / BOOK_T));
    const h = lift / n;
    for (let i = 0; i < n; i++) {
      const b = livro.clone(true);
      b.scale.set(1, h / BOOK_T, 1);
      b.position.set((Math.random() - 0.5) * 0.02, seat + i * h, z + (Math.random() - 0.5) * 0.02);
      b.rotation.y = (i % 2 ? Math.PI : 0) + (Math.random() - 0.5) * 0.3;
      b.userData.livro = true;
      cadeira.add(b);
    }
    cadeira.userData.livros = { z, topo: seat + lift };
  }

  /** o campo de uma cadeira com os livros dela em cima */
  private campoProprio(c: THREE.Object3D) {
    const s = Solido.deModelo(c, 0.01);
    this.campos.push(s);
    return s;
  }

  /** a pele e a roupa de quem senta não entram na mesa, na cadeira dele (com os livros) nem no chão (no shader) */
  private solidosPele(o: Ocupante) {
    o.p.doll.solidos(this.solidoMesa ? [this.solidoMesa, ...o.solidos] : o.solidos);
    o.p.doll.chao(0);
  }

  /** todos os sólidos da sala: a mesa, as cadeiras e os livros */
  private solidos(): Corpo[] {
    const l = this.solidoMesa ? [this.solidoMesa] : [];
    for (const o of this.ocupantes) l.push(...o.solidos);
    return l;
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

  /** a cadeira na posição `o.puxada` (atrás do lugar), erguida `y` (num pulinho) */
  private place(o: Ocupante, y = 0) {
    o.cadeira.position.copy(this.ponto(o, 0, CHAIR_C * this.cs - o.puxada)).setY(y);
    o.cadeira.rotation.y = o.lugar.yaw;
    for (const c of o.solidos) c.fixar();
  }

  /** ponto no chão perto do lugar: `u` para a esquerda de quem senta, `v` para a mesa (a partir de s0) */
  private ponto(o: Ocupante, u: number, v: number) {
    return o.s0.clone().addScaledVector(o.l, u).addScaledVector(o.f, v);
  }

  /** onde o quadril fica sentado, com a cadeira onde está agora */
  private sentadoEm(o: Ocupante, y = 0): QuadrilAlvo {
    const q = this.ponto(o, 0, o.frente - o.puxada);
    return { x: q.x, z: q.z, y: o.quadrilY + y };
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

  /** sentado, parado (sem animação: a pose não se mexe) */
  private sentar(o: Ocupante) {
    o.estado = "sentado";
    o.t = 0;
    o.p.curva = 0;
    o.p.posar([["sentado", SEATED_AT, 1]]);
    o.alvo = this.sentadoEm(o);
  }

  /**
   * Sentado, as mãos ficam apoiadas na beirada da mesa (a pose do clipe deixa o antebraço dentro da barriga em
   * corpos mais cheios); quem não alcança a mesa apoia as mãos em cima das coxas. `lado`: só essa mão.
   */
  private repouso(o: Ocupante, lado: Lado, out = new THREE.Vector3()) {
    const ps = o.p.scale, cs = this.cs;
    const sg = lado === "L" ? 1 : -1;
    const mesa = this.ponto(o, sg * 0.12 * ps, (RECUO + 0.02) * cs + 0.05 * ps);
    mesa.y = this.alturaMesa + 0.03 * ps;
    const { p: sh, len } = o.p.ombro(lado);
    if (sh.distanceTo(mesa) < 0.9 * len) return out.copy(mesa);
    // (nas coxas: um pouco à frente do quadril, por cima)
    const q = this.ponto(o, sg * 0.1 * ps, o.frente - o.puxada + 0.55 * o.p.knee);
    q.y = o.quadrilY + 0.08 * ps;
    return out.copy(q);
  }

  /**
   * As mãos sentado: no repouso, ou indo para um alvo (`w` de 0 a 1). A direita: segurando o leque do outro lado, e
   * por cima disso pondo uma carta na mesa ou fazendo o joinha ou o dedo do meio (aí o cotovelo vai para baixo e para
   * fora). Nas palmas as mãos fazem o que o clipe manda.
   */
  private maosSentado(o: Ocupante) {
    const em = o.emote;
    const gesto = em && em.e !== "palmas" ? this.alvoGesto(o, em) : null;
    let seguraR = false;
    for (const l of ["L", "R"] as const) {
      const r = this.repouso(o, l);
      // (logo depois de sentar, as mãos saem do assento e vão para a mesa)
      const de = o.maos[l];
      if (de && o.t < 0.6) r.copy(de.clone().lerp(r, ease(o.t / 0.6)).add(new THREE.Vector3(0, 0.06 * o.p.scale * Math.sin((Math.PI * o.t) / 0.6), 0)));
      else if (de) delete o.maos[l];
      let q: THREE.Quaternion | undefined, wq = 0;
      const c = l === "R" ? o.cartasR : null;
      if (c && c.w > 0) {
        r.lerp(c.alvo, c.w);
        q = c.q;
        wq = c.q ? c.w : 0;
      }
      const x = o.mao[l];
      if (x) {
        r.lerp(x.alvo, x.w);
        if (x.q) [q, wq] = [x.q, x.w];
        else wq *= 1 - x.w;
      }
      let polo: THREE.Vector3 | undefined, wp = 0;
      if (l === "R" && gesto && em) {
        r.lerp(gesto.pulso, em.w);
        if (gesto.q) {
          q = q && wq > 0 ? q.clone().slerp(gesto.q, em.w) : gesto.q;
          wq = wq + (1 - wq) * em.w;
        }
        [polo, wp] = [gesto.polo, em.w];
      }
      if (l === "R") seguraR = !!c && c.w * (1 - (x?.w ?? 0)) * (1 - (gesto && em ? em.w : 0)) > 0.5;
      // (nas palmas a mão faz o que o clipe manda)
      const livre = em && DUAS_MAOS[em.e] ? 1 - em.w : 1;
      o.p.reach(r, livre, l, q, wq * livre, polo, wp);
    }
    o.p.segurarCartas(o.seguraL, seguraR);
  }

  /**
   * Joinha e dedo do meio, para onde a pessoa olha (`em.mira`): o pulso à frente e um pouco para fora do ombro direito,
   * na direção do olhar (o braço vai até 75° para fora e 35° cruzando o corpo; o tronco gira o resto), na altura em
   * que ela segura o leque, um pouco acima (sobe ou desce um pouco com o olhar), e longe do ombro o bastante para o
   * cotovelo dobrar uns 85° (GESTO_D); o cotovelo para baixo e para fora e a mão com o polegar (ou o dedo) para cima,
   * um pouco inclinado para quem recebe, e a frente do gesto para ele. No meio, um empurrãozinho para a frente, como
   * quem reforça o gesto. Você (na primeira pessoa) vê a sua mão: o pulso vai para GESTO_CAM e o gesto, para onde você
   * olha agora (os outros veem o de sempre).
   */
  private alvoGesto(o: Ocupante, em: { e: Emote; t: number; mira: Mira }) {
    const p = o.p, ps = p.scale;
    const { yaw, pitch } = em.mira;
    const cam = o.eu && this.vooK > 0 ? this.camera : null;
    const D = fwd(o.lugar.yaw + yaw).multiplyScalar(Math.cos(pitch)).setY(Math.sin(pitch));
    if (cam) D.lerp(cam.getWorldDirection(new THREE.Vector3()), this.vooK).normalize();
    const ah = fwd(o.lugar.yaw + THREE.MathUtils.clamp(yaw, -1.3, 0.6));
    const fora = o.l.clone().negate();
    const { p: S, len } = p.ombro("R");
    const k = THREE.MathUtils.clamp((em.t - GESTO.sobe) / 0.5, 0, 1);
    const empurra = Math.sin(Math.PI * k) * (em.e === "dedo" ? 0.025 : 0.015) * ps;
    const y = Math.max(this.alturaMesa + 0.22 * ps, o.quadrilY + 0.42 * ps) - 0.01 * ps + THREE.MathUtils.clamp(pitch, -0.4, 0.25) * 0.2 * len;
    const dy = y - S.y, lat = 0.05 * ps;
    const h = Math.max(0.35 * len, Math.sqrt(Math.max(0, (GESTO_D * len) ** 2 - dy * dy - lat * lat)));
    const pulso = S.clone().addScaledVector(ah, h).addScaledVector(fora, lat).addScaledVector(D, empurra);
    pulso.y = y + Math.max(0, D.y) * empurra;
    if (cam) {
      cam.updateMatrixWorld(true);
      const olho = cam.getWorldPosition(new THREE.Vector3());
      const v = GESTO_CAM.clone().multiplyScalar(ps).applyMatrix4(cam.matrixWorld).addScaledVector(D, empurra);
      for (let i = 0; i < 16 && v.distanceTo(S) > 0.9 * len; i++) v.lerp(olho, 0.06);
      pulso.lerp(v, this.vooK);
    }
    const polo = S.clone().addScaledVector(fora, 0.35 * len).addScaledVector(ah, 0.15 * len);
    polo.y -= len;
    const eixo = new THREE.Vector3(0, 1, 0).addScaledVector(ah, em.e === "joinha" ? 0.3 : 0.15).normalize();
    return { pulso, q: p.alvoMaoGesto(em.e as GestoMao, eixo, D) ?? undefined, polo, D };
  }

  /**
   * Onde a mão esquerda segura o leque: o ponto onde ela prende o maço e o giro do leque (a frente para os olhos de
   * quem segura, o alto para cima). Você: na frente da câmera (LEQUE_CAM); os outros: na frente do peito, acima da
   * mesa. Se o braço não alcança, o leque vem para perto dos olhos; o pulso fica acima da mesa.
   */
  private pegaAlvo(o: Ocupante): { p: THREE.Vector3; q: THREE.Quaternion } | null {
    const ps = o.p.scale;
    let p: THREE.Vector3, olho: THREE.Vector3, cima: THREE.Vector3;
    if (o.eu) {
      if (this.vooK <= 0) return null;
      const cam = this.camera;
      cam.updateMatrixWorld(true);
      olho = cam.getWorldPosition(new THREE.Vector3());
      cima = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
      p = LEQUE_CAM.clone().multiplyScalar(ps).applyMatrix4(cam.matrixWorld);
    } else {
      olho = o.p.bone("Head").addScaledVector(o.f, 0.08 * ps);
      olho.y += 0.08 * ps;
      cima = new THREE.Vector3(0, 1, 0);
      p = this.ponto(o, 0.07 * ps, o.frente - o.puxada + 0.3 * ps);
      p.y = Math.max(this.alturaMesa + 0.22 * ps, o.quadrilY + 0.42 * ps);
    }
    // (no joinha e no dedo do meio a mão direita sobe perto do leque: ele chega um pouco para a esquerda e para baixo)
    const em = o.emote;
    if (em && !DUAS_MAOS[em.e]) p.addScaledVector(o.l, 0.05 * ps * em.w).y -= 0.03 * ps * em.w;
    const q = this.virado(olho.clone().sub(p), cima);
    const { p: sh, len } = o.p.ombro("L");
    for (let i = 0; i < 16; i++) {
      const a = o.p.alvoPega(p, q);
      if (!a) break;
      const longe = a.pulso.distanceTo(sh) > 0.9 * len;
      const baixo = a.pulso.y < this.alturaMesa + 0.07 * ps;
      if (!longe && !baixo) break;
      if (longe) p.lerp(olho, 0.06);
      if (baixo) p.y += 0.01 * ps;
    }
    return { p, q };
  }

  /** o giro com a frente (z) para `frente` e o alto (y) o mais perto possível de `cima` */
  private virado(frente: THREE.Vector3, cima: THREE.Vector3) {
    const z = frente.normalize();
    const x = cima.clone().cross(z).normalize();
    const y = z.clone().cross(x);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  }

  /** quantas cartas a pessoa tem na mão (as suas: as que já chegaram) */
  private nCartas(o: Ocupante) {
    return o.eu ? this.cartasMao.length : (this.view.counts[o.seat.id] ?? 0);
  }

  /** onde fica o montinho de cartas na mesa (na frente, à esquerda) */
  private lugarPilha(o: Ocupante, out = new THREE.Vector3()) {
    out.copy(this.ponto(o, 0.17 * this.cs, (RECUO + 0.11) * this.cs));
    out.y = this.topo(out.x, out.z);
    return out;
  }

  /**
   * A mão pondo o maço fechado no montinho: virado para baixo, em cima do lugar dele (o polegar fica embaixo do maço,
   * então ele para um pouco acima da mesa e cai quando a mão solta)
   */
  private pegaPilha(o: Ocupante, fenda: number) {
    const ps = o.p.scale;
    const q = cardQ(o.lugar.yaw + 0.15).multiply(new THREE.Quaternion().setFromAxisAngle(EIXO_Y, Math.PI));
    const meio = leque(1, fenda, 0)[0].p.multiplyScalar(ps).applyQuaternion(q);
    const p = this.lugarPilha(o).sub(meio);
    p.y += 0.035 * ps;
    return { p, q };
  }

  /**
   * As cartas da mão: no leque, na mão esquerda, ou num montinho virado para baixo na mesa. Indo para a mesa, a mão
   * fecha o leque, leva o maço até o lugar do montinho, vira para baixo e solta (e o contrário para pegar). Você só
   * pega as cartas quando a câmera chega nos seus olhos.
   */
  private cartasDaMao(o: Ocupante, dt: number) {
    const n = this.nCartas(o);
    const quer = o.naMesa || (o.eu && this.vooK < 1) || (!!o.emote && DUAS_MAOS[o.emote.e]) || o.emotes.some((x) => DUAS_MAOS[x.e]);
    o.cartasK = n ? THREE.MathUtils.clamp(o.cartasK + (quer ? dt : -dt) / 0.7, 0, 1) : quer ? 1 : 0;
    const k = o.cartasK;
    // o montinho (refeito quando muda o número de cartas)
    const naMesa = n > 0 && k >= 0.5;
    if (naMesa && o.nPilha !== n) {
      o.pilha?.removeFromParent();
      o.pilha = deckMesh("door", n);
      o.pilha.scale.setScalar(TABLE_S * this.cs);
      o.pilha.quaternion.copy(cardQ(o.lugar.yaw + 0.15));
      this.lugarPilha(o, o.pilha.position);
      o.pilha.position.y += 0.001;
      this.scene.add(o.pilha);
      o.nPilha = n;
    }
    if (o.pilha) o.pilha.visible = naMesa;
    // o leque dos outros: costas de cartas (até 7)
    if (!o.eu) {
      const m = Math.min(n, 7);
      if (m && o.nLeque !== m) {
        o.leque?.removeFromParent();
        o.leque = new THREE.Group();
        for (let i = 0; i < m; i++) o.leque.add(backMesh(i % 2 ? "treasure" : "door"));
        this.scene.add(o.leque);
        o.nLeque = m;
      }
    }
    // a mão esquerda segura o leque (a mão do Meshy, com o maço preso entre o polegar e os dedos) e a direita ajuda
    // do outro lado (solta logo que o leque começa a ir para a mesa)
    const alvo = n && k < 1 ? this.pegaAlvo(o) : null;
    const segura = !!alvo && k < 0.5;
    o.seguraL = segura;
    const g = o.eu ? this.lequeEu : o.leque;
    if (g) g.visible = segura && o.p.root.visible;
    o.aberto = 1 - ease(Math.min(1, k * 2));
    if (!alvo) {
      delete o.mao.L;
      o.cartasR = null;
      return;
    }
    const fenda = o.p.fenda;
    const pilha = this.pegaPilha(o, fenda);
    let p: THREE.Vector3, q: THREE.Quaternion, w: number;
    if (k <= 0) [p, q, w] = [alvo.p, alvo.q, o.eu ? this.vooK : 1];
    else if (k < 0.5) [p, q, w] = [alvo.p.clone().lerp(pilha.p, ease(k * 2)), alvo.q.clone().slerp(pilha.q, ease(k * 2)), 1];
    else [p, q, w] = [pilha.p, pilha.q, 1 - ease((k - 0.5) * 2)];
    // (antes de a mão do Meshy carregar, a mão do modelo vai mais ou menos para lá)
    const a = o.p.alvoPega(p, q);
    const m = o.mao.L ?? (o.mao.L = { alvo: new THREE.Vector3(), w: 0 });
    m.alvo.copy(a?.pulso ?? p);
    m.w = w;
    if (a) m.q = a.mao;
    else delete m.q;
    // a direita: na beirada da carta da direita, no leque como ele está indo
    const wR = (o.eu ? this.vooK : 1) * (1 - smooth(k * 3));
    const d = pegaDireita(this.nCartas(o), fenda, o.aberto);
    const pR = p.clone().add(d.p.multiplyScalar(o.p.scale).applyQuaternion(q));
    const aR = wR > 0 ? o.p.alvoPega(pR, q.clone().multiply(d.q), "R") : null;
    o.cartasR = aR ? { alvo: aR.pulso, w: wR, q: aR.mao, pega: pR } : null;
  }

  /**
   * O leque acompanha a mão que segura: vai para onde ela prende o maço (sem a mão do Meshy, onde a mão devia
   * segurar), e cada carta para o lugar dela no leque
   */
  private poseLeque(o: Ocupante) {
    const g = o.eu ? this.lequeEu : o.leque;
    if (!g?.visible) return;
    const pega = o.p.pega(g.position, g.quaternion);
    if (!pega) {
      const a = this.pegaAlvo(o);
      if (a) {
        g.position.copy(a.p);
        g.quaternion.copy(a.q);
      }
    }
    g.scale.setScalar(o.p.scale);
    const fenda = pega?.fenda ?? 0.007;
    if (o.eu) {
      this.fendaEu = fenda;
      this.abertoEu = o.aberto;
      this.layoutMao();
      return;
    }
    const ls = leque(g.children.length, fenda, o.aberto);
    g.children.forEach((c, i) => {
      c.position.copy(ls[i].p);
      c.quaternion.copy(ls[i].q);
      c.scale.set(ls[i].s, ls[i].s, ls[i].s * ls[i].z);
    });
  }

  /**
   * Emote. Palmas: a pose de "sentado" vai para a do clipe e volta, no ritmo dele, com as duas mãos (espera as cartas
   * irem para a mesa, e elas voltam depois). Joinha e dedo do meio: a pose fica a de "sentado" e a mão direita sobe
   * (`alvoGesto`, nas mãos) para onde a pessoa olha, fica GESTO.segura e volta; a mão do modelo vira a do gesto
   * enquanto sobe, e a cabeça e um pouco do tronco viram para lá.
   */
  private fazerEmote(o: Ocupante, dt: number) {
    if (!o.emote && o.emotes.length) o.emote = { ...o.emotes.shift()!, t: 0, w: 0 };
    const em = o.emote;
    if (!em) return;
    if (DUAS_MAOS[em.e] && this.nCartas(o) > 0 && o.cartasK < 1) return;
    // (a mão que está levando uma carta para a mesa termina antes)
    if (em.t === 0 && o.gestos.length) return;
    em.t += dt;
    if (em.e === "palmas") {
      const d = o.p.duration("palmas");
      em.w = smooth(Math.min(em.t, d - em.t) / 0.4);
      if (em.t >= d) return this.fimEmote(o);
      // (da cintura para cima: as pernas ficam sentadas, na cadeira)
      o.p.posar([
        ["sentado:inf", SEATED_AT, 1],
        ["sentado:sup", SEATED_AT, 1 - em.w],
        ["palmas:sup", em.t, em.w],
      ]);
      return;
    }
    const { sobe, segura, desce } = GESTO;
    em.w = em.t < sobe ? ease(em.t / sobe) : em.t < sobe + segura ? 1 : 1 - ease(Math.min(1, (em.t - sobe - segura) / desce));
    if (em.t >= sobe + segura + desce) return this.fimEmote(o);
    // (a mão vira a do gesto no meio da subida, com a mão andando: a troca não aparece)
    o.p.maoGesto(em.w > 0.35 ? (em.e as GestoMao) : null);
    const { yaw, pitch } = em.mira;
    o.p.olharPara(fwd(o.lugar.yaw + yaw).multiplyScalar(Math.cos(pitch)).setY(Math.sin(pitch)), em.w);
  }

  /** o joinha ou o dedo do meio acaba agora: a mão desce de onde está (a descida começa no peso de agora) */
  private abreviar(em: { t: number }) {
    const { sobe, segura, desce } = GESTO;
    if (em.t < sobe) em.t = sobe + segura + desce * (1 - em.t / sobe);
    else if (em.t < sobe + segura) em.t = sobe + segura;
  }

  private fimEmote(o: Ocupante) {
    o.p.maoGesto(null);
    o.p.olharPara(null);
    o.p.posar([["sentado", SEATED_AT, 1]]);
    o.emote = null;
    if (o.eu) this.ev.emote?.(null);
  }

  /** põe as suas cartas na mesa (ou pega de volta; sem dizer, troca) */
  maoNaMesa(on?: boolean) {
    const me = this.eu;
    if (!me || this.fase !== "jogo") return;
    const v = on ?? !me.naMesa;
    if (v === me.naMesa) return;
    me.naMesa = v;
    this.ev.mao?.(v);
    void this.ev.acao?.({ t: "mao", naMesa: v });
  }

  /** faz um emote (um de cada vez), para onde você está olhando */
  emote(e: Emote) {
    const me = this.eu;
    if (!me || this.fase !== "jogo" || me.emote || me.emotes.length) return false;
    const mira: Mira = { yaw: this.lookYaw, pitch: this.lookPitch };
    me.emotes.push({ e, mira });
    this.ev.emote?.(e);
    void this.ev.acao?.({ t: "emote", e, ...mira });
    return true;
  }

  /** pula a entrada: todo mundo já sentado */
  skip() {
    if (this.fase !== "entrada") return;
    for (const o of this.ocupantes) {
      if (o.estado === "sentado") continue;
      o.maos = {};
      o.puxada = o.fim;
      o.yaw = o.lugar.yaw;
      o.p.root.rotation.set(0, o.yaw, 0);
      this.place(o);
      this.sentar(o);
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

  /** o ponto em cima do assento (ou dos livros) embaixo de (u, v) do lugar */
  private noAssento(o: Ocupante, u: number, v: number) {
    const q = this.ponto(o, u, v);
    q.y = this.drop(o.cadeira, q.x, q.z) ?? this.alturaMesa * 0.6;
    return q;
  }

  /** as duas mãos no assento, dos lados do quadril (ou da frente do assento: `v` a partir do ponto do assento) */
  private maosNoAssento(o: Ocupante, v: number) {
    const cs = this.cs, ps = o.p.scale;
    const u = Math.min(0.17 * ps + 0.03 * cs, (CHAIR_HALF_W - 0.04) * cs);
    o.maos = { L: this.noAssento(o, u, v - o.puxada), R: this.noAssento(o, -u, v - o.puxada) };
  }

  private segurar(o: Ocupante, w: number) {
    for (const l of ["L", "R"] as const) o.p.reach(o.maos[l] ?? null, w, l);
  }

  /** anda, vira, senta (ou sobe na cadeira), se ajeita e arrasta a cadeira até a mesa (cada um no seu tempo) */
  private entrada(o: Ocupante, dt: number) {
    const p = o.p, cs = this.cs, ps = p.scale;
    if (o.estado === "espera") {
      if (this.t < o.atraso) return;
      o.estado = "andando";
      o.seg = 1;
      p.play("andar", { fade: 0.4, at: Math.random() * p.duration("andar") });
    }
    if (o.estado === "andando") {
      // pelo caminho, na velocidade do passo (do tamanho da pessoa), virando para onde vai
      let step = WALK_SPEED * ps * dt;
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
      o.alvo = null;
      if (o.seg >= o.caminho.length) {
        // para e vira de costas para a cadeira, já parado no começo de "sentar" (os pés lado a lado: o "parado" tem um
        // pé atrás do outro, e de frente para a mesa o de trás ia para baixo do assento)
        o.estado = "virando";
        p.play("sentar", { fade: 0.3, at: SIT_AT, speed: 0 });
      }
      return;
    }
    const emPe = this.ponto(o, 0, o.emPe - o.puxada);
    if (o.estado === "virando") {
      const d = wrap(o.lugar.yaw - o.yaw);
      o.yaw += Math.sign(d) * Math.min(Math.abs(d), dt * 2.4);
      p.root.rotation.y = o.yaw;
      // (chega para trás enquanto vira: de frente para a mesa os pés já ficam dos lados, longe do assento)
      const k = Math.min(1, Math.abs(wrap(o.lugar.yaw - o.yaw)) / (Math.PI / 2));
      const q = this.ponto(o, 0, THREE.MathUtils.lerp(o.emPe, o.deLado, smooth(k)) - o.puxada);
      o.alvo = { x: q.x, z: q.z };
      if (Math.abs(d) < 0.02) {
        o.yaw = o.lugar.yaw;
        p.root.rotation.y = o.yaw;
        o.t = 0;
        if (o.sobe) {
          o.estado = "subindo";
          this.maosNoAssento(o, o.frente);
        } else {
          o.estado = "sentando";
          p.play("sentar", { once: true, fade: 0.3, at: SIT_AT });
        }
      }
      return;
    }
    if (o.estado === "sentando") {
      // o quadril desce na frente do assento (com as nádegas já em cima dele) e só depois vai para trás
      const dur = p.duration("sentar");
      const k = (SIT_AT + o.t) / dur;
      const w = smooth((k - SIT_DOWN[0]) / (SIT_DOWN[1] - SIT_DOWN[0]));
      const pouso = Math.max(o.frente, CHAIR_FRONT * cs - 0.15 * ps);
      const q = this.ponto(o, 0, THREE.MathUtils.lerp(o.emPe, pouso, w) - o.puxada);
      // (a altura é a da pose, mais o que falta para o assento de verdade)
      o.alvo = { x: q.x, z: q.z, dy: (o.quadrilY - p.seatY) * w };
      if (SIT_AT + o.t >= dur) {
        o.estado = "ajeitando";
        o.t = 0;
        o.de = pouso;
        this.maosNoAssento(o, pouso);
      }
      return;
    }
    if (o.estado === "subindo") {
      // mãos no assento; se ergue com os braços, leva as pernas para a frente, vai para trás e senta na beirada
      const dur = p.duration("sentar");
      const t0 = SIT_AT, t1 = 0.42 * dur;
      const PREP = 0.5, ERGUE = 0.45, PERNAS = 0.35, VOLTA = 0.5;
      const topo = o.quadrilY + 0.05 * ps;
      let t = o.t;
      this.segurar(o, ease(Math.min(1, t / PREP)));
      if (t < PREP) {
        p.posar([["sentar", THREE.MathUtils.lerp(t0, t1, ease(t / PREP)), 1]]);
        o.alvo = { x: emPe.x, z: emPe.z };
        return;
      }
      t -= PREP;
      if (t < ERGUE) {
        const k = ease(t / ERGUE);
        p.posar([["sentar", t1, 1 - k], ["parado", 0, k]]);
        // (sai da altura da pose agachada até acima do assento)
        if (o.de === 0) {
          p.update(0, { x: emPe.x, z: emPe.z });
          o.de = p.hip().y;
        }
        o.alvo = { x: emPe.x, z: emPe.z, y: THREE.MathUtils.lerp(o.de, topo, k) };
        return;
      }
      t -= ERGUE;
      if (t < PERNAS) {
        const k = ease(t / PERNAS);
        p.posar([["parado", 0, 1 - k], ["sentado", SEATED_AT, k]]);
        o.alvo = { x: emPe.x, z: emPe.z, y: topo };
        return;
      }
      t -= PERNAS;
      const k = ease(Math.min(1, t / VOLTA));
      p.posar([["sentado", SEATED_AT, 1]]);
      const q = this.ponto(o, 0, THREE.MathUtils.lerp(o.emPe, o.frente, k) - o.puxada);
      // (desce só no fim, já com as nádegas em cima dos livros)
      o.alvo = { x: q.x, z: q.z, y: topo + (o.quadrilY - topo) * smooth((k - 0.45) / 0.55) };
      if (k >= 1) {
        o.estado = "ajeitando";
        o.t = 0;
        o.de = o.frente;
      }
      return;
    }
    if (o.estado === "ajeitando") {
      // já sentado: as mãos no assento levam o quadril para trás (se sentou na frente) e soltam
      const AJ = o.de > o.frente + 0.01 * cs ? 0.75 : 0.3;
      const k = Math.min(1, o.t / AJ);
      if (o.t < 0.4) p.posar([["sentar", p.duration("sentar"), 1 - o.t / 0.4], ["sentado", SEATED_AT, o.t / 0.4]]);
      else p.posar([["sentado", SEATED_AT, 1]]);
      const v = THREE.MathUtils.lerp(o.de, o.frente, ease(k));
      const q = this.ponto(o, 0, v - o.puxada);
      o.alvo = { x: q.x, z: q.z, y: o.quadrilY + 0.012 * ps * Math.sin(Math.PI * k) };
      this.segurar(o, 1);
      if (k >= 1) {
        o.estado = "arrastando";
        o.t = 0;
        o.de = o.puxada;
      }
      return;
    }
    if (o.estado === "arrastando") {
      // segura o assento dos lados e arrasta a cadeira para a mesa em pulinhos (corpo para a frente, a cadeira sobe
      // um pouco e anda)
      const total = Math.max(0, o.de - o.fim);
      const n = Math.max(1, Math.ceil(total / (PULO * cs)));
      const i = Math.min(n - 1, Math.floor(o.t / PULO_S));
      const s = Math.min(1, o.t / PULO_S - i);
      const anda = ease(THREE.MathUtils.clamp((s - 0.22) / 0.5, 0, 1));
      o.puxada = o.de - (total * (i + anda)) / n;
      const sobe = Math.sin(Math.PI * THREE.MathUtils.clamp((s - 0.15) / 0.65, 0, 1)) * 0.014 * cs;
      this.place(o, sobe);
      // (as mãos vão junto com a cadeira)
      this.maosNoAssento(o, CHAIR_FRONT * cs - 0.07 * cs);
      const solta = o.t > n * PULO_S ? 1 - Math.min(1, (o.t - n * PULO_S) / 0.35) : Math.min(1, o.t / 0.3);
      this.segurar(o, solta);
      // (as costas curvam para a frente a cada pulinho; o quadril e as coxas ficam no assento)
      p.curva = 0.12 * Math.sin(Math.PI * THREE.MathUtils.clamp(s / 0.8, 0, 1)) * (o.t < n * PULO_S ? 1 : 0);
      o.alvo = this.sentadoEm(o, sobe);
      if (o.t > n * PULO_S + 0.35) {
        o.puxada = o.fim;
        this.place(o);
        p.root.rotation.set(0, o.yaw, 0);
        this.sentar(o);
      }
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
      if (o.estado === "sentado") {
        this.fazerEmote(o, dt);
        this.cartasDaMao(o, dt);
        this.maosSentado(o);
      }
      this.solidosPele(o);
      const a = o.alvo;
      if (a?.dy !== undefined) {
        // a altura da pose em pé (pés no chão) mais `dy`
        o.p.update(dt, { x: a.x, z: a.z });
        o.p.update(0, { x: a.x, z: a.z, y: o.p.hip().y + a.dy });
      } else o.p.update(dt, a ?? undefined);
      // as mãos não entram nos móveis e os pés ficam no chão; a saia é um pano que encosta neles
      const sol = this.solidos();
      // (sentando e sentado: se a panturrilha encosta na beirada do assento, o corpo vai um pouco para a frente)
      if (o.estado === "sentando" || o.estado === "subindo" || o.estado === "ajeitando") {
        const fora = new THREE.Vector3();
        const d = o.p.pernasDentro(o.solidos, fora);
        if (d < -0.002 * o.p.scale) {
          const k = Math.max(0, fora.dot(o.f));
          if (k > 0.2) {
            o.p.root.position.addScaledVector(o.f, (0.004 * o.p.scale - d) / k);
            o.p.root.updateMatrixWorld(true);
          }
        }
      }
      o.p.encostar(sol);
      o.p.pano?.passo(dt, sol);
      // a carta vai na mão até ser solta
      const g = o.gestos[0];
      if (g && !g.solto) {
        o.p.hand(g.m.position).addScaledVector(o.f, 0.03 * o.p.scale);
        g.m.quaternion.copy(g.q);
      }
      this.poseLeque(o);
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
        // (os antebraços e as mãos aparecem; o resto do corpo ficaria na frente da câmera)
        if (k > 0.6) this.eu.p.primeiraPessoa(true);
        this.vooK = k;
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
      this.vooK = 1;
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
    for (const o of this.ocupantes) {
      const seat = v.seats.find((s) => s.id === o.seat.id);
      if (o.seat.saiu !== seat?.saiu) this.saiu(o);
      if (!o.eu) o.naMesa = !!seat?.maoNaMesa;
    }
    // emotes novos dos outros (os seus já começaram aqui)
    for (const x of v.emotes ?? []) {
      if (x.id <= this.emoteVisto) continue;
      this.emoteVisto = x.id;
      const o = this.ocupantes.find((q) => q.seat.id === x.by);
      if (o && !o.eu && !o.seat.saiu && o.emotes.length < 2) o.emotes.push({ e: x.e, mira: { yaw: x.yaw ?? 0, pitch: x.pitch ?? 0 } });
    }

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
    // (no meio de um emote a carta espera, escondida: o joinha e o dedo do meio acabam já, as palmas vão até o fim)
    const em = o.emote;
    if (em && em.t > 0) {
      if (!DUAS_MAOS[em.e]) this.abreviar(em);
      g.m.visible = false;
      return;
    }
    g.t += dt;
    g.m.visible = true;
    const IDA = 0.6, VOLTA = 0.7;
    const alvo = g.alvo.clone().setY(this.topo(g.alvo.x, g.alvo.z) + 0.05 * this.cs).addScaledVector(o.f, -0.04 * o.p.scale);
    if (g.t < IDA) o.mao.R = { alvo, w: ease(g.t / IDA) };
    else {
      if (!g.solto) {
        g.solto = true;
        this.naMesa(g.m, g.alvo, null, false, g.q);
      }
      const k = (g.t - IDA) / VOLTA;
      if (k >= 1) {
        delete o.mao.R;
        o.gestos.shift();
      } else o.mao.R = { alvo, w: 1 - ease(k) };
    }
  }

  /** alguém saiu da mesa no meio: o lugar fica vazio */
  private saiu(o: Ocupante) {
    o.seat = { ...o.seat, saiu: true };
    o.p.root.visible = false;
    for (const g of o.gestos) if (!g.solto) this.naMesa(g.m, g.alvo, null, true, g.q);
    o.gestos = [];
    o.mao = {};
    o.emotes = [];
    o.emote = null;
    o.cartasR = null;
    o.seguraL = false;
    o.p.maoGesto(null);
    o.p.olharPara(null);
    if (o.leque) o.leque.visible = false;
    if (o.pilha) o.pilha.visible = false;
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
      c.scale.x = c.scale.y = c.scale.x + (a.s - c.scale.x) * k;
      c.scale.z += (a.s * (a.z ?? 1) - c.scale.z) * k;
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
    this.lequeEu.add(c);
    c.userData.alvo = null;
    const go = () => {
      if (!this.alive || !this.cartasMao.includes(c)) return;
      m.updateMatrixWorld(true);
      this.scene.attach(c);
      c.position.copy(new THREE.Vector3(0, 0, CARD_T * 1.6 * 36 + 0.005).applyMatrix4(m.matrixWorld));
      c.quaternion.copy(m.getWorldQuaternion(new THREE.Quaternion())).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
      c.scale.setScalar(TABLE_S * this.cs);
      c.visible = true;
      this.lequeEu.updateMatrixWorld(true);
      this.lequeEu.attach(c);
      c.userData.alvo = null;
      this.chega(c);
      this.layoutMao();
    };
    if (quando - agora < 16) go();
    else setTimeout(go, quando - agora);
    this.layoutMao();
  }

  /**
   * As cartas da mão no leque, na mão esquerda (a que você arrasta, não). A que chega (do monte, da mesa ou solta no
   * ar) vem primeiro para cima do lugar dela e desce deslizando entre as outras, sem passar pelo polegar.
   */
  private layoutMao() {
    const n = this.cartasMao.length;
    const ls = leque(n, this.fendaEu, this.abertoEu, this.hover ? this.cartasMao.indexOf(this.hover) : -1);
    this.cartasMao.forEach((c, i) => {
      if (!c.visible || c.parent !== this.lequeEu) return;
      const a = this.alvo(c);
      a.p.copy(ls[i].p);
      a.q.copy(ls[i].q);
      a.s = ls[i].s;
      a.z = ls[i].z;
      const t = this.t - ((c.userData.chega as number | undefined) ?? -9);
      const sobe = 1 - smooth((t - CHEGA[0]) / CHEGA[1]);
      if (sobe > 0) a.p.addScaledVector(EIXO_Y.clone().applyQuaternion(a.q), 0.8 * CARD_H * S_LEQUE * sobe);
    });
  }

  /** a carta vai entrar no leque (por cima: `layoutMao`) */
  private chega(c: THREE.Mesh) {
    c.userData.chega = this.t;
  }

  /** um lugar livre na mesa na sua frente (sem cobrir os montes nem outras cartas), à vista (não atrás do leque) */
  private livre(sem?: THREE.Object3D): THREE.Vector3 {
    const me = this.eu!;
    const cs = this.cs;
    const ocupados = [...this.montes.map((m) => m.position), ...this.cartasMesa.map((m) => this.alvo(m).p)];
    const dentro = (p: THREE.Vector3) => this.drop(this.mesa, p.x, p.z) !== null && Math.abs(p.x) < (MESA.comp / 2 - 0.08) * cs && Math.abs(p.z) < (MESA.larg / 2 - 0.08) * cs;
    let primeiro: THREE.Vector3 | null = null;
    let atras: THREE.Vector3 | null = null;
    for (const d of [0.75, 0.6, 0.9, 0.48, 1.05])
      for (const u of [0, -1, 1, -2, 2, -3, 3]) {
        const p = me.s0.clone().addScaledVector(me.f, (RECUO + d) * cs).addScaledVector(me.l, u * 0.125 * cs);
        if (!dentro(p)) continue;
        primeiro ??= p;
        if (!ocupados.every((q) => Math.hypot(q.x - p.x, q.z - p.z) > 0.12 * cs)) continue;
        if (!this.atrasDoLeque(p, sem)) return p;
        atras ??= p;
      }
    return atras ?? primeiro ?? me.s0.clone().addScaledVector(me.f, (RECUO + 0.4) * cs);
  }

  /** a carta deitada em `p` ficaria escondida atrás do seu leque (você não a veria, nem a pegaria de volta); `sem`: a que vai sair dele */
  private atrasDoLeque(p: THREE.Vector3, sem?: THREE.Object3D) {
    if (!this.lequeEu.visible) return false;
    const cartas = this.lequeEu.children.filter((c) => c.visible && c !== sem);
    if (!cartas.length) return false;
    this.camera.updateMatrixWorld(true);
    this.lequeEu.updateMatrixWorld(true);
    const olho = this.camera.getWorldPosition(new THREE.Vector3());
    const s = TABLE_S * this.cs * 0.6;
    for (const [u, v] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const q = p.clone().add(new THREE.Vector3(u * CARD_W * s, 0, v * CARD_H * s));
      q.y = this.topo(q.x, q.z);
      const d = q.sub(olho);
      const longe = d.length();
      this.ray.set(olho, d.normalize());
      const h = this.ray.intersectObjects(cartas, false)[0];
      if (h && h.distance < longe) return true;
    }
    return false;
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
    a.z = 1;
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
    if (c.parent !== this.lequeEu) {
      this.lequeEu.updateMatrixWorld(true);
      this.lequeEu.attach(c);
      this.chega(c);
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
    at ??= this.livre(c);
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

  /** as cartas do leque embaixo do ponteiro (a da frente primeiro) */
  private noLeque() {
    return this.lequeEu.visible ? this.ray.intersectObjects(this.lequeEu.children.filter((c) => c.visible), false)[0] : undefined;
  }

  /** o que está embaixo do ponteiro (cartas da mão primeiro: estão na frente de tudo) */
  private pickAt(): Pego | null {
    const h = this.noLeque();
    if (h) return { tipo: "mao", carta: h.object as THREE.Mesh };
    const pilha = this.eu?.pilha;
    if (pilha?.visible && this.ray.intersectObject(pilha, true).length) return { tipo: "pilha" };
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
      const h = this.noLeque();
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
    if (g.tipo === "monte" || g.tipo === "pilha") return;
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
      a.z = 1;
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
      a.z = 1;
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
    if (g.tipo === "pilha") {
      if (!g.arrastou) this.maoNaMesa(false);
    } else if (g.tipo === "monte") {
      // (comprar pega as cartas da mesa de volta: a nova vai para o leque)
      if (!g.arrastou) {
        this.maoNaMesa(false);
        void this.ev.acao?.({ t: "comprar", deck: g.deck });
      }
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
    for (const c of this.campos) c.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh) m.geometry.dispose();
    });
    this.renderer.dispose();
  }
}
