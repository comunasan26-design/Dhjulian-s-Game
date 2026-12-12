/**
 * Personagens animados da sala 3D: o esqueleto e as animações vêm do rigging do Meshy (public/sala3d/rig-<tipo>.glb,
 * feito a partir da qualidade baixa de cada modelo do editor, scripts/sala3d.mts) e são passados para o modelo do
 * editor (src/components/avatar/boneca.ts), que continua com as escolhas do jogador: altura, cabelo, olhos, corpo.
 *
 * - Pesos: cada vértice do modelo do editor pega os pesos dos vértices mais próximos da malha do rig (na qualidade
 *   baixa é a mesma malha; nas outras, a mais detalhada, a média dos 4 mais próximos).
 * - Clipes: cada animação de mocap veio num lugar, virada para um lado (e as de sentar, com a cadeira numa altura);
 *   aqui todas ficam viradas para +z. As de sentar ("sentar", de pé até sentado, e "sentado") vão para o mesmo
 *   "assento": o meio do quadril (entre as juntas das coxas) na origem, na altura do fim de "sentar". Assim o `root`
 *   fica no ponto do assento e qualquer uma senta no mesmo lugar. As de pé ("andar", sem sair do lugar, e "parado")
 *   ficam com o quadril em cima da origem e os pés no chão: o `root` vai onde a pessoa está.
 * - Braço: `reach` leva a mão direita até um ponto (IK de dois ossos por cima do clipe), para pôr cartas na mesa; com
 *   um giro, a mão também fica virada assim (a mão das cartas, `alvoPega`).
 * - Mãos do Meshy: nos gestos (joinha, dedo do meio) a mão direita vira a mão do gesto; segurando as cartas, a esquerda
 *   vira a mão que segura o maço (`segurarCartas`, `pega`).
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { heightCm, skinOf, type Avatar } from "@/lib/avatar";
import { DollModel, loadDoll, type DollKind } from "../avatar/boneca";
import { Pano } from "./pano";
import type { Corpo } from "./solido";

export const CLIPS = ["andar", "parado", "sentar", "sentado", "palmas", "joinha"] as const;
export type Clip = (typeof CLIPS)[number];
/**
 * numa pose montada, "joinha2" é outra cópia de "joinha" (para misturar dois instantes dele); "<clipe>:sup" é só da
 * cintura para cima (a coluna, a cabeça e os braços) e "sentado:inf" só o quadril e as pernas: sentado, o emote mexe
 * o tronco e os braços e as pernas ficam na cadeira
 */
export type Pose = Clip | "joinha2" | `${"sentado" | "palmas" | "joinha" | "joinha2"}:sup` | "sentado:inf";
/** os ossos de "sentado:inf" */
const INF = /^(Hips|(Left|Right)(UpLeg|Leg|Foot|ToeBase))$/;
export type Partes = [Pose, number, number][];

/** velocidade do "andar" (metros por segundo, para 1,7 m de altura: medida pelo pé no chão) */
export const WALK_SPEED = 0.75;
/** onde "sentar" fica bom de começar (antes disso a pessoa só se ajeita em pé) */
export const SIT_AT = 1;
/** em que parte de "sentar" o quadril desce para o assento (fração do clipe) */
export const SIT_DOWN: [number, number] = [0.34, 0.68];
/** o quadro de "sentado" que fica parado (sentado, ninguém se mexe à toa) */
export const SEATED_AT = 0;

interface Rig {
  scene: THREE.Group;
  clips: Map<Clip, THREE.AnimationClip>;
  /** malha do rig (posições na pose neutra, ossos e pesos) para passar os pesos */
  pos: Float32Array;
  joints: ArrayLike<number>;
  weights: ArrayLike<number>;
  /** centro (x, z) da caixa da malha do rig: o Meshy centraliza o modelo que recebe */
  center: THREE.Vector2;
  /** altura do quadril sentado (fim de "sentar"), em metros, para 1,7 m de altura */
  seatY: number;
  /** onde o quadril está em SIT_AT de "sentar" (x de lado, z para a frente), em relação ao assento */
  sitFrom: THREE.Vector2;
  /** sentado (SEATED_AT): quanto os joelhos ficam à frente do quadril e os calcanhares abaixo dele (para 1,7 m) */
  knee: number;
  heel: number;
  /** altura do quadril em pé ("parado"), para 1,7 m */
  standY: number;
}

export const dollKind = (a: Avatar): DollKind => (a.female ? (skinOf(a) === 1 ? "n" : "f") : "m");

const rigs = new Map<DollKind, Promise<Rig>>();
export function loadRig(kind: DollKind): Promise<Rig> {
  let p = rigs.get(kind);
  if (!p) {
    p = new GLTFLoader().loadAsync(`/sala3d/rig-${kind}.glb`).then(prepRig);
    p.catch(() => rigs.delete(kind));
    rigs.set(kind, p);
  }
  return p;
}

const V = () => new THREE.Vector3();

/**
 * meio do quadril e para onde a pessoa está virada num instante do clipe: sentada, pela direção das coxas; em pé,
 * pela linha entre as juntas das coxas
 */
function pose(scene: THREE.Object3D, mixer: THREE.AnimationMixer, clip: THREE.AnimationClip, t: number) {
  const a = mixer.clipAction(clip);
  a.reset().play();
  a.time = t;
  mixer.update(0);
  scene.updateMatrixWorld(true);
  const w = (n: string) => scene.getObjectByName(n)!.getWorldPosition(V());
  const l = w("LeftUpLeg"), r = w("RightUpLeg");
  const hip = l.clone().add(r).multiplyScalar(0.5);
  const knee = w("LeftLeg").add(w("RightLeg")).multiplyScalar(0.5);
  const heel = w("LeftFoot").add(w("RightFoot")).multiplyScalar(0.5);
  a.stop();
  return { hip, knee, heel, yaw: Math.atan2(knee.x - hip.x, knee.z - hip.z), pelvis: Math.atan2(l.x - r.x, l.z - r.z) - Math.PI / 2 };
}

/** em pé: o quadril no meio do clipe e a direção média da bacia */
function standing(scene: THREE.Object3D, mixer: THREE.AnimationMixer, clip: THREE.AnimationClip) {
  const hip = V();
  let sx = 0, sy = 0;
  const N = 40;
  for (let i = 0; i < N; i++) {
    const p = pose(scene, mixer, clip, (clip.duration * i) / N);
    hip.add(p.hip);
    sx += Math.cos(p.pelvis);
    sy += Math.sin(p.pelvis);
  }
  return { hip: hip.multiplyScalar(1 / N), yaw: Math.atan2(sy, sx) };
}

function prepRig(g: { scene: THREE.Group; animations: THREE.AnimationClip[] }): Rig {
  const scene = g.scene;
  const meshes: THREE.SkinnedMesh[] = [];
  scene.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh);
  });
  // malha (todas as partes juntas)
  const pos: number[] = [], joints: number[] = [], weights: number[] = [];
  const box = new THREE.Box3();
  for (const m of meshes) {
    const P = m.geometry.attributes.position, J = m.geometry.attributes.skinIndex, W = m.geometry.attributes.skinWeight;
    for (let i = 0; i < P.count; i++) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i));
      box.expandByPoint(V().fromBufferAttribute(P, i));
      for (let k = 0; k < 4; k++) {
        // os índices dos ossos são do esqueleto de cada malha: todas usam o mesmo
        joints.push(J.getComponent(i, k));
        weights.push(W.getComponent(i, k));
      }
    }
  }
  const center = new THREE.Vector2((box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2);

  // clipes no mesmo assento
  const mixer = new THREE.AnimationMixer(scene);
  const byName = new Map(g.animations.map((c) => [c.name, c]));
  const sit = byName.get("sentar")!;
  const end = pose(scene, mixer, sit, sit.duration - 1e-3);
  const clips = new Map<Clip, THREE.AnimationClip>();
  const armature = scene.getObjectByName("Hips")!.parent!;
  armature.updateMatrixWorld(true);
  // (as trilhas do quadril estão no espaço da armação, em centímetros)
  const toLocal = new THREE.Matrix4().copy(armature.matrixWorld).invert();
  const armQ = armature.getWorldQuaternion(new THREE.Quaternion());
  for (const name of CLIPS) {
    const src = byName.get(name);
    if (!src) continue;
    const c = src.clone();
    const emPe = name === "andar" || name === "parado";
    const ref = name === "sentar" ? end : emPe ? standing(scene, mixer, c) : pose(scene, mixer, c, 0);
    // gira em volta do quadril para virar para +z e leva o quadril para a origem (sentado: na altura do fim de "sentar")
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -ref.yaw);
    // (a mesma volta, vista no espaço da armação)
    const turnLocal = armQ.clone().invert().multiply(turn).multiply(armQ);
    // (os clipes sentado, como as palmas e o joinha, ficam com o quadril na altura do fim de "sentar")
    const lift = name !== "sentar" && !emPe ? end.hip.y - ref.hip.y : 0;
    for (const tr of c.tracks) {
      if (!tr.name.startsWith("Hips.")) continue;
      const v = tr.values;
      if (tr.name.endsWith(".position"))
        for (let i = 0; i < v.length; i += 3) {
          const p = new THREE.Vector3(v[i], v[i + 1], v[i + 2]).applyMatrix4(armature.matrixWorld);
          p.x -= ref.hip.x;
          p.z -= ref.hip.z;
          p.applyQuaternion(turn);
          p.y += lift;
          p.applyMatrix4(toLocal);
          v[i] = p.x;
          v[i + 1] = p.y;
          v[i + 2] = p.z;
        }
      else if (tr.name.endsWith(".quaternion"))
        for (let i = 0; i < v.length; i += 4) {
          const q = new THREE.Quaternion(v[i], v[i + 1], v[i + 2], v[i + 3]).premultiply(turnLocal);
          v[i] = q.x;
          v[i + 1] = q.y;
          v[i + 2] = q.z;
          v[i + 3] = q.w;
        }
    }
    clips.set(name, c);
  }
  // de onde "sentar" começa (já no assento)
  const from = pose(scene, mixer, clips.get("sentar")!, SIT_AT).hip;
  const seated = pose(scene, mixer, clips.get("sentado")!, SEATED_AT);
  const stand = standing(scene, mixer, clips.get("parado")!);
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  return {
    scene,
    clips,
    pos: Float32Array.from(pos),
    joints,
    weights,
    center,
    seatY: end.hip.y,
    sitFrom: new THREE.Vector2(from.x, from.z),
    knee: seated.knee.z - seated.hip.z,
    heel: seated.hip.y - seated.heel.y,
    standY: stand.hip.y,
  };
}

/** pesos do rig para cada vértice (posições do editor, já levadas para o espaço do rig) */
function transfer(rig: Rig, rest: ArrayLike<number>, d: THREE.Vector3): { index: Uint16Array; weight: Float32Array } {
  const CELL = 0.03;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const P = rig.pos;
  for (let i = 0; i < P.length / 3; i++) {
    const k = key(Math.floor(P[i * 3] / CELL), Math.floor(P[i * 3 + 1] / CELL), Math.floor(P[i * 3 + 2] / CELL));
    let b = grid.get(k);
    if (!b) grid.set(k, (b = []));
    b.push(i);
  }
  const n = rest.length / 3;
  const index = new Uint16Array(n * 4), weight = new Float32Array(n * 4);
  const K = 4;
  const best: [number, number][] = [];
  const acc = new Map<number, number>();
  for (let v = 0; v < n; v++) {
    const x = rest[v * 3] + d.x, y = rest[v * 3 + 1] + d.y, z = rest[v * 3 + 2] + d.z;
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), cz = Math.floor(z / CELL);
    best.length = 0;
    for (let r = 1; r <= 8 && best.length < K; r++) {
      best.length = 0;
      for (let ix = cx - r; ix <= cx + r; ix++)
        for (let iy = cy - r; iy <= cy + r; iy++)
          for (let iz = cz - r; iz <= cz + r; iz++) {
            const b = grid.get(key(ix, iy, iz));
            if (!b) continue;
            for (const i of b) {
              const dx = P[i * 3] - x, dy = P[i * 3 + 1] - y, dz = P[i * 3 + 2] - z;
              best.push([dx * dx + dy * dy + dz * dz, i]);
            }
          }
    }
    best.sort((a, b) => a[0] - b[0]);
    acc.clear();
    const exact = best.length && best[0][0] < 1e-10;
    for (const [d2, i] of best.slice(0, exact ? 1 : K)) {
      const f = exact ? 1 : 1 / (d2 + 1e-8);
      for (let k = 0; k < 4; k++) {
        const w = rig.weights[i * 4 + k];
        if (w > 0) acc.set(rig.joints[i * 4 + k], (acc.get(rig.joints[i * 4 + k]) ?? 0) + w * f);
      }
    }
    const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top.reduce((s, [, w]) => s + w, 0) || 1;
    top.forEach(([j, w], k) => {
      index[v * 4 + k] = j;
      weight[v * 4 + k] = w / sum;
    });
    if (!top.length) weight[v * 4] = 1;
  }
  return { index, weight };
}

/** pesos já calculados por modelo/qualidade/peça (todas as cópias dividem a mesma malha) */
const skins = new Map<string, { index: Uint16Array; weight: Float32Array }>();

const IK_A = V(), IK_B = V(), IK_C = V(), IK_T = V(), IK_X = V(), IK_Y = V(), HIP = V(), HIP2 = V();
const IK_Q = new THREE.Quaternion(), IK_R = new THREE.Quaternion();
const angle = (u: THREE.Vector3, v: THREE.Vector3) => Math.acos(THREE.MathUtils.clamp(u.dot(v) / (u.length() * v.length() || 1), -1, 1));

export type Lado = "L" | "R";
export type GestoMao = "joinha" | "dedo";

const GESTOS: GestoMao[] = ["joinha", "dedo"];
/** quanto tempo a mão fica parada no alto, com o gesto (segundos) */
const SEGURA = 1.4;

/**
 * Mãos dos gestos, feitas no Meshy a partir da mão de cada personagem (scripts/maos.py): em metros para 1,7 m,
 * com a articulação do pulso na origem, o antebraço em -y (a mão em +y) e a frente da imagem em +z: no dedo do meio,
 * as costas da mão; no joinha, as costas e o lado do polegar (a imagem é de quem faz o gesto). `corte`: a pele da mão
 * do personagem some depois desses metros do pulso.
 */
interface MaoGesto {
  cena: THREE.Object3D;
  corte: number;
  extras: Record<string, unknown>;
}
const maos = new Map<string, Promise<MaoGesto>>();
function loadMao(kind: DollKind, g: GestoMao | "cartas"): Promise<MaoGesto> {
  const k = `${kind}-${g}`;
  let p = maos.get(k);
  if (!p) {
    p = new GLTFLoader().loadAsync(`/sala3d/mao-${k}.glb`).then((gltf) => {
      gltf.scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
      });
      return { cena: gltf.scene, corte: Number(gltf.scene.userData.corte) || 0.035, extras: gltf.scene.userData };
    });
    p.catch(() => maos.delete(k));
    maos.set(k, p);
  }
  return p;
}
/**
 * quanto a mão de cada gesto gira em volta do antebraço, da frente da imagem virada para a frente da pessoa (graus).
 * O joinha vira 150°: os dedos dobrados e o polegar para quem está na mesa, as costas da mão e a unha do polegar para
 * quem faz (sem isso a pessoa via o próprio joinha de frente, como se fizesse o gesto para si mesma). O dedo do meio
 * fica: as costas da mão para a frente, a palma para quem faz.
 */
const GIRO: Record<GestoMao, number> = { joinha: 150, dedo: 0 };

/**
 * A mão esquerda que segura as cartas (scripts/maos.py, como as dos gestos, mas da mão esquerda: o polegar em -x e a
 * palma em +z). `pega`: onde ela prende o maço, no espaço da malha: o ponto de baixo da fenda entre o polegar e os
 * dedos (no meio dela), x para a direita das cartas (de quem olha a frente delas), y o alto e z a frente (para o
 * polegar: a frente das cartas fica para quem segura). `fenda`: a largura da fenda (o maço tem que caber nela).
 */
interface MaoCartas {
  m: THREE.Object3D;
  pega: THREE.Vector3;
  pegaQ: THREE.Quaternion;
  fenda: number;
}
/** quanto o cotovelo pode girar (em volta da linha do ombro ao pulso) para o antebraço seguir a mão virada (rad) */
const COTOVELO = 0.8;

const LADOS: Lado[] = ["L", "R"];
/** ossos com pontos de contato (a mão e o antebraço não entram nos móveis; o pé fica em cima do chão) */
const CONTATOS = ["LeftHand", "RightHand", "LeftForeArm", "RightForeArm", "LeftFoot", "LeftToeBase", "RightFoot", "RightToeBase", "LeftLeg", "RightLeg"];
const PELE_A = V(), PELE_B = V(), ENC_UP = V(), PEGA_P = V(), PEGA_S = V();
const PEGA_Q = new THREE.Quaternion();

/**
 * Onde o meio do quadril tem que ficar (no mundo): o `root` é movido para isso depois da pose. Sem `y`, o `root`
 * fica no chão (os pés da pose em pé ficam no chão).
 */
export interface QuadrilAlvo {
  x: number;
  z: number;
  y?: number;
}

/**
 * Um personagem com esqueleto: sentado, `root` vai no ponto do assento, virado (+z) para a mesa; em pé, onde a
 * pessoa está (os pés no chão quando y = 0). Com `update(dt, quadril)`, é o quadril que vai para o lugar pedido.
 */
export class Personagem {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly mixer: THREE.AnimationMixer;
  readonly scale: number;
  /** altura (metros, no mundo) do meio do quadril sentado: o assento da cadeira fica um pouco abaixo */
  readonly seatY: number;
  /** onde o quadril está quando "sentar" começa (SIT_AT), em relação ao assento: x de lado, z para a frente (metros) */
  readonly sitFrom: THREE.Vector2;
  /** sentado: joelhos à frente do quadril, calcanhares abaixo dele; altura do quadril em pé (metros, no mundo) */
  readonly knee: number;
  readonly heel: number;
  readonly standY: number;
  /** braços (ombro, cotovelo, mão) e para onde cada mão vai (com quanto de peso) */
  private arms: Record<Lado, THREE.Object3D[]>;
  private ik: Record<Lado, { target: THREE.Vector3; w: number; q?: THREE.Quaternion; wq: number } | null> = { L: null, R: null };
  private actions = new Map<Pose, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  /** pose montada com clipes parados (`posar`) em vez de um clipe tocando */
  private posada = false;
  private bones: THREE.Object3D;
  private gestosMao: Partial<Record<GestoMao, THREE.Object3D>> = {};
  private gestoRef: { q: THREE.Quaternion; s: number };
  /** de quando a quando (segundos de "joinha") a mão fica no alto, com o antebraço para cima: a mão do gesto vale ali */
  private tempoGesto = { de: 0.8, p1: 1.6, pN: 1.6, ate: 3.1 };
  /** onde a pele da mão direita começa (na posição neutra), quando ela some num gesto */
  private planoMao: THREE.Plane | null = null;
  private gestoAgora: GestoMao | null = null;
  /** a mão que segura as cartas (a esquerda), onde a pele da mão esquerda começa, e se ela está segurando */
  private maoCartas: MaoCartas | null = null;
  private planoMaoL: THREE.Plane | null = null;
  private cartasAgora = false;
  /** malhas do personagem (para esconder na primeira pessoa) */
  readonly meshes: THREE.SkinnedMesh[] = [];
  /** o pano da saia (só nos vestidos) */
  readonly pano: Pano | null = null;
  /** pernas (coxa, canela, pé) para pôr os pés no chão */
  private legs: Record<Lado, THREE.Object3D[]>;
  /** a malha do corpo e, por osso, alguns vértices presos nele (para ver onde a mão e o pé encostam) */
  private corpo: THREE.SkinnedMesh;
  private contato = new Map<string, number[]>();
  private skinMats: THREE.Matrix4[] = [];

  private constructor(
    readonly doll: DollModel,
    rig: Rig,
    readonly kind: DollKind,
    key: string,
    avatar: Avatar,
  ) {
    doll.update(avatar);
    const rigScene = cloneSkinned(rig.scene) as THREE.Group;
    let template: THREE.SkinnedMesh | null = null;
    const old: THREE.Object3D[] = [];
    rigScene.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
        template ??= o as THREE.SkinnedMesh;
        old.push(o);
      }
    });
    if (!template) throw new Error("rig sem malha");
    const tpl = template as THREE.SkinnedMesh;
    rigScene.updateMatrixWorld(true);

    // o editor e o rig na mesma posição: o Meshy centralizou em x/z o corpo com o cabelo
    const box = new THREE.Box3();
    doll.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && /^(corpo|cabelo)/.test(o.name)) {
        const r = (o as THREE.Mesh).geometry.attributes.rest as THREE.BufferAttribute;
        for (let i = 0; i < r.count; i++) box.expandByPoint(V().fromBufferAttribute(r, i));
      }
    });
    const d = new THREE.Vector3(rig.center.x - (box.min.x + box.max.x) / 2, 0, rig.center.y - (box.min.z + box.max.z) / 2);
    const bind = tpl.bindMatrix.clone().multiply(new THREE.Matrix4().makeTranslation(d.x, d.y, d.z));

    const parts: THREE.Mesh[] = [];
    doll.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh);
    });
    for (const m of parts) {
      const g = m.geometry;
      const k = `${key}:${m.name}`;
      let s = skins.get(k);
      if (!s) skins.set(k, (s = transfer(rig, (g.attributes.rest as THREE.BufferAttribute).array, d)));
      g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(s.index, 4));
      g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(s.weight, 4));
      const sk = new THREE.SkinnedMesh(g, m.material);
      sk.name = m.name;
      sk.visible = m.visible;
      sk.castShadow = true;
      sk.receiveShadow = true;
      sk.customDepthMaterial = m.customDepthMaterial;
      sk.frustumCulled = false;
      sk.renderOrder = m.renderOrder;
      tpl.parent!.add(sk);
      sk.bind(tpl.skeleton, bind);
      this.meshes.push(sk);
    }
    for (const o of old) o.removeFromParent();
    this.bones = rigScene;

    this.scale = heightCm(avatar) / 100 / doll.bodyHeight;
    this.seatY = rig.seatY * this.scale;
    this.sitFrom = rig.sitFrom.clone().multiplyScalar(this.scale);
    this.knee = rig.knee * this.scale;
    this.heel = rig.heel * this.scale;
    this.standY = rig.standY * this.scale;
    const arm = (s: string) => ["Arm", "ForeArm", "Hand"].map((n) => rigScene.getObjectByName(s + n)!);
    this.arms = { L: arm("Left"), R: arm("Right") };
    const leg = (s: string) => ["UpLeg", "Leg", "Foot"].map((n) => rigScene.getObjectByName(s + n)!);
    this.legs = { L: leg("Left"), R: leg("Right") };
    this.corpo = this.meshes.find((m) => m.name.startsWith("corpo")) ?? this.meshes[0];
    this.fazerContatos();
    this.body.add(rigScene);
    this.body.scale.setScalar(this.scale);
    this.root.add(this.body);
    this.mixer = new THREE.AnimationMixer(rigScene);
    for (const [name, clip] of rig.clips) this.actions.set(name, this.mixer.clipAction(clip));
    const joinha = rig.clips.get("joinha");
    if (joinha) {
      const c = joinha.clone();
      c.name = "joinha2";
      this.actions.set("joinha2", this.mixer.clipAction(c));
    }
    const parte = (de: Pose, nome: Pose, inf: boolean) => {
      const c = this.actions.get(de)?.getClip().clone();
      if (!c) return;
      c.name = nome;
      c.tracks = c.tracks.filter((t) => INF.test(t.name.split(".")[0]) === inf);
      this.actions.set(nome, this.mixer.clipAction(c));
    };
    for (const n of ["sentado", "palmas", "joinha", "joinha2"] as const) parte(n, `${n}:sup`, false);
    parte("sentado", "sentado:inf", true);
    this.gestoRef = this.medirGesto();
    // a saia (do corpo, na posição neutra do esqueleto)
    const corpo = this.corpo;
    if (kind !== "m") {
      this.root.updateMatrixWorld(true);
      this.pano = Pano.criar(corpo, `${key}:${corpo.name}`, this.root, (n) => this.juntaRest(n, corpo));
      if (this.pano) doll.pano(this.pano.textura);
    }
    for (const g of GESTOS)
      loadMao(kind, g)
        .then((m) => this.porMao(g, m))
        .catch(() => {});
    loadMao(kind, "cartas")
      .then((m) => this.porMaoCartas(m))
      .catch(() => {});
  }

  /** carrega o modelo (com a qualidade escolhida, ou a baixa) e o rig */
  static async create(avatar: Avatar, quality = avatar.quality): Promise<Personagem> {
    const kind = dollKind(avatar);
    const [scene, rig] = await Promise.all([loadDoll(kind, quality).catch(() => loadDoll(kind, 0)), loadRig(kind)]);
    return new Personagem(new DollModel(scene), rig, kind, `${kind}${quality}`, avatar);
  }

  /**
   * toca um clipe; `once` para no último quadro (e chama `onEnd`); `at` começa nesse segundo do clipe e `speed` muda
   * a velocidade (para várias pessoas com o mesmo clipe não se mexerem juntas)
   */
  play(
    name: Clip,
    { once = false, fade = 0.35, at = 0, speed = 1, onEnd }: { once?: boolean; fade?: number; at?: number; speed?: number; onEnd?: () => void } = {},
  ) {
    const a = this.actions.get(name);
    if (!a) return;
    if (this.posada) {
      // (de uma pose montada: os outros clipes param)
      for (const x of this.actions.values()) if (x !== a) x.stop();
      this.posada = false;
      this.current = null;
    }
    a.reset();
    a.time = at;
    a.timeScale = speed;
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = once;
    a.enabled = true;
    a.paused = false;
    a.play();
    if (this.current && this.current !== a && fade > 0) this.current.crossFadeTo(a, fade, false);
    else if (this.current && this.current !== a) this.current.stop();
    this.current = a;
    if (onEnd) {
      const done = (e: { action: THREE.AnimationAction }) => {
        if (e.action !== a) return;
        this.mixer.removeEventListener("finished", done);
        onEnd();
      };
      this.mixer.addEventListener("finished", done);
    }
  }

  /**
   * pose parada montada com clipes: cada um num instante (segundos), com um peso (os pesos somam 1). Serve para
   * ficar sentado sem se mexer e para passar de uma pose para outra no ritmo que a cena quiser.
   */
  posar(parts: Partes) {
    this.posada = true;
    this.current = null;
    const usados = new Map(parts.map(([n, t, w]) => [n, [t, w] as const]));
    for (const [name, a] of this.actions) {
      const u = usados.get(name);
      if (!u || u[1] <= 0) {
        if (a.enabled && a.isScheduled()) a.stop();
        continue;
      }
      if (!a.isScheduled()) a.play();
      a.enabled = true;
      a.paused = true;
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
      a.time = Math.min(u[0], a.getClip().duration);
      a.setEffectiveWeight(u[1]);
    }
  }

  /** o clipe tocando agora */
  get clip(): Clip | null {
    for (const [name, a] of this.actions) if (a === this.current) return name.replace(/:.*$/, "").replace("joinha2", "joinha") as Clip;
    return null;
  }

  duration(name: Clip) {
    return this.actions.get(name)?.getClip().duration ?? 0;
  }

  /** posição (no mundo) de um osso, como a cabeça para a câmera */
  bone(name: string, out = V()) {
    return (this.bones.getObjectByName(name) ?? this.root).getWorldPosition(out);
  }

  /** o meio do quadril (entre as juntas das coxas), no mundo */
  hip(out = V()) {
    this.bone("LeftUpLeg", out);
    return out.add(this.bone("RightUpLeg", HIP2)).multiplyScalar(0.5);
  }

  /**
   * leva uma mão (a direita, se não disser) até `target` (no mundo), com peso `w` de 0 (o clipe) a 1; null solta. Com
   * `q`, a mão também fica virada assim (no mundo: o giro do osso da mão; com peso `wq`), e o cotovelo gira um pouco
   * para o antebraço ir na direção dela.
   */
  reach(target: THREE.Vector3 | null, w = 1, lado: Lado = "R", q?: THREE.Quaternion, wq = w) {
    const ik = this.ik[lado];
    if (!target || w <= 0) this.ik[lado] = null;
    else if (ik) {
      ik.target.copy(target);
      ik.w = w;
      ik.wq = wq;
      if (q) (ik.q ??= q.clone()).copy(q);
      else delete ik.q;
    } else this.ik[lado] = { target: target.clone(), w, q: q?.clone(), wq };
  }

  /** ombro (no mundo) e comprimento do braço esticado */
  ombro(lado: Lado, out = V()) {
    const [A, B, C] = this.arms[lado];
    A.getWorldPosition(out);
    const len = out.distanceTo(B.getWorldPosition(IK_X)) + IK_X.distanceTo(C.getWorldPosition(IK_Y));
    return { p: out, len };
  }

  /**
   * primeira pessoa: só os antebraços e as mãos ficam (e da cintura para baixo, embaixo da mesa); o resto do corpo
   * ficaria na frente da câmera. A sombra continua a do corpo todo.
   */
  primeiraPessoa(on: boolean) {
    if (!on) return this.doll.semCabeca(null);
    const sk = this.meshes[0]?.skeleton;
    const ossos = ["LeftForeArm", "LeftHand", "RightForeArm", "RightHand"].map((n) => sk?.bones.findIndex((b) => b.name === n) ?? -1);
    this.doll.semCabeca(this.standY / this.scale + 0.1, ossos);
  }

  /**
   * Gesto com os dedos (o rig não tem ossos dos dedos e a mão do modelo tem os dedos colados): a pele da mão direita
   * some (o punho e a pulseira ficam) e no lugar vai a mão do Meshy fechada com o polegar para cima ("joinha") ou com o
   * dedo do meio, presa no osso da mão; `null` volta a mão do modelo. Antes de a mão carregar, nada muda.
   */
  maoGesto(g: GestoMao | null) {
    this.gestoAgora = g;
    for (const [k, o] of Object.entries(this.gestosMao)) o.visible = k === g;
    this.semMaos();
  }

  /**
   * Segurando as cartas, a mão esquerda do modelo some (o punho e a pulseira ficam) e no lugar vai a mão do Meshy que
   * prende o maço entre o polegar e os dedos. Antes de ela carregar, nada muda (`pega` dá null).
   */
  segurarCartas(on: boolean) {
    if (this.cartasAgora === on) return;
    this.cartasAgora = on;
    if (this.maoCartas) this.maoCartas.m.visible = on;
    this.semMaos();
  }

  /** a pele das mãos trocadas por uma do Meshy some */
  private semMaos() {
    const maos: { osso: number; plano: THREE.Plane }[] = [];
    const g = this.gestoAgora && this.gestosMao[this.gestoAgora];
    if (g && this.planoMao) maos.push({ osso: this.osso("RightHand"), plano: this.planoMao });
    if (this.cartasAgora && this.maoCartas && this.planoMaoL) maos.push({ osso: this.osso("LeftHand"), plano: this.planoMaoL });
    this.doll.semMao(maos);
  }

  /**
   * Onde a mão das cartas prende o maço agora (no mundo): o ponto e o giro (x para a direita das cartas, y o alto,
   * z a frente); as medidas da mão são para 1,7 m (vezes `scale` no mundo). null: a mão não carregou ou não segura.
   */
  pega(p = V(), q = new THREE.Quaternion()): { p: THREE.Vector3; q: THREE.Quaternion; fenda: number } | null {
    const mc = this.maoCartas;
    if (!mc || !this.cartasAgora) return null;
    mc.m.updateWorldMatrix(true, false);
    mc.m.matrixWorld.decompose(p, q, PEGA_S);
    p.add(PEGA_P.copy(mc.pega).multiplyScalar(this.scale).applyQuaternion(q));
    q.multiply(mc.pegaQ);
    return { p, q, fenda: mc.fenda };
  }

  /**
   * Para a mão das cartas prender o maço em `p` virado `q` (no mundo, como em `pega`): onde vai o pulso e o giro do
   * osso da mão (para `reach`). null: a mão não carregou.
   */
  alvoPega(p: THREE.Vector3, q: THREE.Quaternion): { pulso: THREE.Vector3; mao: THREE.Quaternion } | null {
    const mc = this.maoCartas;
    if (!mc) return null;
    const malha = q.clone().multiply(PEGA_Q.copy(mc.pegaQ).invert());
    const mao = malha.clone().multiply(PEGA_Q.copy(mc.m.quaternion).invert());
    return { pulso: p.clone().sub(PEGA_P.copy(mc.pega).multiplyScalar(this.scale).applyQuaternion(malha)), mao };
  }

  private osso(nome: string) {
    return this.meshes[0]?.skeleton.bones.findIndex((b) => b.name === nome) ?? -1;
  }

  /** a mão carregada vai para o osso da mão, virada como `medirGesto` mediu */
  private porMao(g: GestoMao, m: MaoGesto) {
    const mao = m.cena.clone();
    const giro = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(GIRO[g]));
    mao.quaternion.copy(this.gestoRef.q).multiply(giro);
    mao.scale.setScalar(this.gestoRef.s);
    mao.visible = false;
    this.arms.R[2].add(mao);
    this.gestosMao[g] = mao;
    this.planoMao ??= this.medirPulso(m.corte);
    if (this.gestoAgora === g) this.maoGesto(g);
  }

  /** a mão das cartas vai para o osso da mão esquerda, com a palma e o polegar onde estão os da mão do modelo */
  private porMaoCartas(m: MaoGesto) {
    const e = m.extras.pega as number[] | undefined;
    if (!Array.isArray(e) || e.length !== 9) return;
    const hand = this.arms.L[2];
    const mao = m.cena.clone();
    mao.quaternion.copy(this.medirMaoEsq());
    this.root.updateMatrixWorld(true);
    mao.scale.setScalar(this.scale / hand.getWorldScale(V()).x);
    mao.visible = this.cartasAgora;
    hand.add(mao);
    const [p, n, u] = [V().fromArray(e, 0), V().fromArray(e, 3), V().fromArray(e, 6)];
    const pegaQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(u.clone().cross(n), u, n));
    this.maoCartas = { m: mao, pega: p, pegaQ, fenda: Number(m.extras.fenda) || 0.007 };
    this.planoMaoL = this.medirPulso(m.corte, "LeftHand");
    this.semMaos();
  }

  /**
   * O giro da mão das cartas no espaço do osso da mão esquerda: +y do pulso para os dedos, +z a palma e o polegar em
   * -x, como a mão do modelo na posição neutra (de pé, o polegar para a frente da pessoa).
   */
  private medirMaoEsq(): THREE.Quaternion {
    const mesh = this.corpo;
    const i = this.osso("LeftHand");
    const pulso = this.juntaRest("LeftHand", mesh);
    const meio = V();
    let n = 0;
    const r = mesh.geometry.attributes.rest, si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
    for (let v = 0; v < r.count; v++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (si.getComponent(v, k) === i) w += sw.getComponent(v, k);
      if (w < 0.5) continue;
      meio.x += r.getX(v);
      meio.y += r.getY(v);
      meio.z += r.getZ(v);
      n++;
    }
    const Y = meio.divideScalar(Math.max(1, n)).sub(pulso).normalize();
    const X = new THREE.Vector3(0, 0, -1).addScaledVector(Y, Y.z).normalize();
    const Z = X.clone().cross(Y);
    // (da posição neutra para o mundo agora, e do mundo para o osso)
    this.root.updateMatrixWorld(true);
    const sk = mesh.skeleton, b = sk.bones[i];
    const T = new THREE.Matrix4().multiplyMatrices(b.matrixWorld, sk.boneInverses[i]).premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix).premultiply(mesh.matrixWorld);
    const R = new THREE.Matrix4().extractRotation(T).multiply(new THREE.Matrix4().makeBasis(X, Y, Z));
    return b.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(new THREE.Quaternion().setFromRotationMatrix(R));
  }

  /**
   * Como a mão do gesto fica no alto de "joinha" (no espaço do osso da mão): o toco do pulso no antebraço e a frente
   * da imagem para a frente da pessoa (e depois o GIRO do gesto); e o tamanho (as mãos são para 1,7 m).
   */
  private medirGesto() {
    const hand = this.arms.R[2], fore = this.arms.R[1];
    // o clipe levanta a mão e sacode três vezes (entre uma e outra o antebraço quase deita): os picos (antebraço bem
    // para cima), e quando ele passa de uns 27° na subida e na descida (a mão do gesto vale entre os dois)
    const subida: number[] = [];
    const d = this.duration("joinha"), dt = 0.05;
    for (let t = 0; t <= d; t += dt) {
      this.posar([["joinha", t, 1]]);
      this.mixer.update(0);
      this.root.updateMatrixWorld(true);
      subida.push(hand.getWorldPosition(V()).sub(fore.getWorldPosition(V())).normalize().y);
    }
    const picos = subida.map((y, i) => (y > 0.7 && y >= (subida[i - 1] ?? -1) && y >= (subida[i + 1] ?? -1) ? i : -1)).filter((i) => i >= 0);
    if (picos.length) {
      const p1 = picos[0], pN = picos[picos.length - 1];
      let de = p1, ate = pN;
      while (de > 0 && subida[de - 1] > 0.45) de--;
      while (ate < subida.length - 1 && subida[ate + 1] > 0.45) ate++;
      this.tempoGesto = { de: de * dt, p1: p1 * dt, pN: pN * dt, ate: (ate + 1) * dt };
    }
    this.posar([["joinha", this.tempoGesto.p1, 1]]);
    const h = hand.getWorldPosition(V()), f = fore.getWorldPosition(V());
    const Y = h.clone().sub(f).normalize();
    const frente = new THREE.Vector3(0, 0, 1).transformDirection(this.root.matrixWorld);
    const Z = frente.addScaledVector(Y, -frente.dot(Y)).normalize();
    const X = Y.clone().cross(Z);
    const alvo = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
    const q = hand.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(alvo);
    const s = this.scale / hand.getWorldScale(V()).x;
    this.posar([]);
    this.posada = false;
    return { q, s };
  }

  /**
   * Joinha e dedo do meio, no instante `t`: a subida de "joinha" até o primeiro pico, a mão parada no alto (indo
   * devagar da pose do primeiro pico para a do último, sem as sacudidas do meio) por SEGURA segundos e a descida a
   * partir do último pico. `mao`: se a mão do gesto vale; `dur`: quanto dura tudo.
   */
  poseGesto(t: number): { partes: Partes; mao: boolean; dur: number } {
    const { de, p1, pN, ate } = this.tempoGesto;
    const d = this.duration("joinha");
    const dur = d - (pN - p1) + SEGURA;
    if (t < p1) return { partes: [["joinha", t, 1]], mao: t > de, dur };
    if (t < p1 + SEGURA) {
      const k = THREE.MathUtils.smoothstep((t - p1) / SEGURA, 0, 1);
      return { partes: [["joinha", p1, 1 - k], ["joinha2", pN, k]], mao: true, dur };
    }
    const tc = Math.min(d, pN + t - p1 - SEGURA);
    return { partes: [["joinha", tc, 1]], mao: tc < ate, dur };
  }

  /**
   * onde uma junta fica na posição neutra da malha (nas medidas do modelo do editor): a junta agora, levada de volta
   * pelo que o osso dela faz com a malha
   */
  juntaRest(nome: string, mesh = this.meshes[0], out = V()): THREE.Vector3 {
    const sk = mesh.skeleton;
    const b = sk.bones.findIndex((x) => x.name === nome);
    if (b < 0) return out.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    const T = new THREE.Matrix4().multiplyMatrices(sk.bones[b].matrixWorld, sk.boneInverses[b]).premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
    return sk.bones[b].getWorldPosition(out).applyMatrix4(mesh.matrixWorld.clone().invert()).applyMatrix4(T.invert());
  }

  /** o plano (na posição neutra) depois do qual é só a pele da mão (a direita): `corte` metros do pulso, no eixo da mão */
  private medirPulso(corte: number, nome = "RightHand"): THREE.Plane {
    const mesh = this.meshes[0];
    const i = this.osso(nome);
    const pulso = this.juntaRest(nome, mesh);
    const meio = V();
    let n = 0;
    for (const m of this.meshes) {
      const r = m.geometry.attributes.rest, si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      if (!r || !si || !sw) continue;
      for (let v = 0; v < r.count; v++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (si.getComponent(v, k) === i) w += sw.getComponent(v, k);
        if (w < 0.5) continue;
        meio.x += r.getX(v);
        meio.y += r.getY(v);
        meio.z += r.getZ(v);
        n++;
      }
    }
    const eixo = meio.divideScalar(Math.max(1, n)).sub(pulso).normalize();
    return new THREE.Plane().setFromNormalAndCoplanarPoint(eixo, pulso.addScaledVector(eixo, corte));
  }

  /** posição de uma mão (no mundo) */
  hand(out = V(), lado: Lado = "R") {
    return this.arms[lado][2].getWorldPosition(out);
  }

  /** quanto as costas se curvam para a frente (radianos, por cima do clipe), como ao arrastar a cadeira */
  curva = 0;

  /** anda o tempo da animação, põe o quadril no lugar pedido e estica os braços até onde foram mandados */
  update(dt: number, quadril?: QuadrilAlvo) {
    // o mixer só escreve num osso quando o valor do clipe muda: numa pose parada, o que a IK, a curva e o encostar
    // giraram no quadro anterior ficaria e somaria quadro a quadro. Antes do clipe, os ossos voltam como ele os deixou.
    for (const [b, q] of this.tocados) b.quaternion.copy(q);
    this.tocados.clear();
    this.mixer.update(dt);
    if (this.curva) {
      const b = this.bones.getObjectByName("Spine02");
      if (b) {
        this.tocar(b);
        this.root.updateMatrixWorld(true);
        const eixo = V().set(1, 0, 0).transformDirection(this.root.matrixWorld);
        b.getWorldQuaternion(IK_Q).invert();
        b.quaternion.multiply(IK_R.setFromAxisAngle(eixo.applyQuaternion(IK_Q).normalize(), this.curva));
      }
    }
    if (quadril) this.prender(quadril);
    for (const l of LADOS) {
      const ik = this.ik[l];
      if (!ik) continue;
      this.solveArm(l, ik.target, Math.min(1, ik.w));
      if (ik.q && ik.wq > 0) {
        this.cotovelo(l, ik.q, Math.min(1, ik.wq));
        this.virarMao(l);
      }
    }
  }

  /** a mão vira como `reach` mandou (depois de qualquer coisa mexer no braço) */
  private virarMao(l: Lado) {
    const ik = this.ik[l];
    if (!ik?.q || ik.wq <= 0) return;
    const C = this.arms[l][2];
    this.tocar(C);
    C.parent!.updateWorldMatrix(true, false);
    const alvo = C.parent!.getWorldQuaternion(IK_Q).invert().multiply(ik.q);
    C.quaternion.copy(this.tocados.get(C)!).slerp(alvo, Math.min(1, ik.wq));
    C.updateMatrixWorld(true);
  }

  /**
   * O cotovelo gira em volta da linha do ombro ao pulso (o pulso fica onde está) até COTOVELO, para o antebraço ir o
   * mais perto possível da direção da mão virada `q` (o pulso dobra menos), sem subir acima do ombro.
   */
  private cotovelo(l: Lado, q: THREE.Quaternion, w: number) {
    const [A, B, C] = this.arms[l];
    this.root.updateMatrixWorld(true);
    const a = A.getWorldPosition(V()), c = C.getWorldPosition(V());
    const eixo = c.clone().sub(a).normalize();
    // a direção da mão (do pulso para os dedos) com o giro `q`: a de agora levada pelo giro que falta
    // (o antebraço como está agora em relação à mão, levado com a mão para o giro `q`)
    const agora = C.getWorldQuaternion(new THREE.Quaternion());
    const ante = c.clone().sub(B.getWorldPosition(V())).normalize();
    const mao = ante.applyQuaternion(agora.invert()).applyQuaternion(q);
    const b0 = B.getWorldPosition(V()).sub(a);
    const lc = B.getWorldPosition(V()).distanceTo(c);
    let melhor = 0, nota = -Infinity;
    for (let ang = -COTOVELO; ang <= COTOVELO + 1e-6; ang += COTOVELO / 8) {
      const b = b0.clone().applyAxisAngle(eixo, ang).add(a);
      const fore = c.clone().sub(b).divideScalar(lc);
      const n = fore.dot(mao) - Math.max(0, b.y - a.y) * 20 - Math.abs(ang) * 0.05;
      if (n > nota) [nota, melhor] = [n, ang];
    }
    if (Math.abs(melhor) < 1e-4) return;
    this.tocar(A);
    A.getWorldQuaternion(IK_Q).invert();
    A.quaternion.multiply(IK_R.setFromAxisAngle(eixo.clone().applyQuaternion(IK_Q).normalize(), melhor * w));
    this.root.updateMatrixWorld(true);
  }

  /** os ossos girados por cima do clipe neste quadro, com a rotação que o clipe deu */
  private readonly tocados = new Map<THREE.Object3D, THREE.Quaternion>();
  private tocar(b: THREE.Object3D) {
    if (!this.tocados.has(b)) this.tocados.set(b, b.quaternion.clone());
  }

  /** move o `root` para o meio do quadril ficar em `q` (sem y: o `root` no chão) */
  private prender(q: QuadrilAlvo) {
    this.root.updateMatrixWorld(true);
    const h = this.hip(HIP);
    this.root.position.x += q.x - h.x;
    this.root.position.z += q.z - h.z;
    if (q.y === undefined) this.root.position.y = 0;
    else this.root.position.y += q.y - h.y;
    this.root.updateMatrixWorld(true);
  }

  /** IK de dois ossos (ombro e cotovelo), por cima da pose do clipe */
  private solveArm(lado: Lado, target: THREE.Vector3, w: number) {
    this.solveDois(this.arms[lado], target, w);
  }

  /** IK de dois ossos (A e B; C é a ponta: a mão ou o pé), por cima da pose do clipe */
  private solveDois([A, B, C]: THREE.Object3D[], target: THREE.Vector3, w: number) {
    this.root.updateMatrixWorld(true);
    const a = A.getWorldPosition(IK_A), b = B.getWorldPosition(IK_B), c = C.getWorldPosition(IK_C);
    this.tocar(A);
    this.tocar(B);
    const qa0 = A.quaternion.clone(), qb0 = B.quaternion.clone();
    const lab = a.distanceTo(b), lcb = b.distanceTo(c);
    const t = IK_T.copy(target);
    const lat = THREE.MathUtils.clamp(a.distanceTo(t), 0.01, lab + lcb - 0.001);
    const ac = IK_X.subVectors(c, a), ab = IK_Y.subVectors(b, a);
    const acAb0 = angle(ac, ab);
    const baBc0 = angle(a.clone().sub(b), c.clone().sub(b));
    const acAb1 = Math.acos(THREE.MathUtils.clamp((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat), -1, 1));
    const baBc1 = Math.acos(THREE.MathUtils.clamp((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb), -1, 1));
    // plano do braço (o cotovelo dobra nele); esticado, para baixo
    const axis0 = ac.clone().cross(ab);
    if (axis0.lengthSq() < 1e-10) axis0.crossVectors(ac, new THREE.Vector3(0, -1, 0));
    axis0.normalize();
    const turn = (bone: THREE.Object3D, axisW: THREE.Vector3, ang: number) => {
      bone.getWorldQuaternion(IK_Q).invert();
      bone.quaternion.multiply(IK_R.setFromAxisAngle(axisW.clone().applyQuaternion(IK_Q).normalize(), ang));
    };
    turn(A, axis0, acAb1 - acAb0);
    turn(B, axis0, baBc1 - baBc0);
    this.root.updateMatrixWorld(true);
    // e gira o ombro para a mão apontar para o alvo
    const c1 = C.getWorldPosition(V()).sub(a), at = t.clone().sub(a);
    const axis1 = c1.clone().cross(at);
    if (axis1.lengthSq() > 1e-10) turn(A, axis1.normalize(), angle(c1, at));
    if (w < 1) {
      A.quaternion.copy(qa0.slerp(A.quaternion, w));
      B.quaternion.copy(qb0.slerp(B.quaternion, w));
    }
    this.root.updateMatrixWorld(true);
  }

  /** alguns vértices (até 90) presos em cada osso das mãos, dos antebraços e dos pés */
  private fazerContatos() {
    const g = this.corpo.geometry, J = g.attributes.skinIndex, W = g.attributes.skinWeight;
    const bones = this.corpo.skeleton.bones.map((b) => b.name);
    for (const nome of CONTATOS) {
      const b = bones.indexOf(nome);
      if (b < 0) continue;
      const vs: number[] = [];
      for (let v = 0; v < J.count; v++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (J.getComponent(v, k) === b) w += W.getComponent(v, k);
        if (w >= 0.6) vs.push(v);
      }
      const passo = Math.max(1, Math.ceil(vs.length / 90));
      this.contato.set(
        nome,
        vs.filter((_, i) => i % passo === 0),
      );
    }
  }

  /** as matrizes do esqueleto agora (da posição neutra da malha do corpo para o mundo) */
  private matsPele() {
    const m = this.corpo, sk = m.skeleton;
    if (this.skinMats.length !== sk.bones.length) this.skinMats = sk.bones.map(() => new THREE.Matrix4());
    m.updateMatrixWorld(true);
    const pos = new THREE.Matrix4().multiplyMatrices(m.matrixWorld, m.bindMatrixInverse);
    sk.bones.forEach((b, i) => this.skinMats[i].multiplyMatrices(b.matrixWorld, sk.boneInverses[i]).premultiply(pos).multiply(m.bindMatrix));
  }

  /** onde o vértice `v` do corpo está agora (no mundo), com as matrizes de `matsPele` */
  private pele(v: number, out: THREE.Vector3) {
    const g = this.corpo.geometry, P = g.attributes.position, J = g.attributes.skinIndex, W = g.attributes.skinWeight;
    PELE_A.fromBufferAttribute(P, v);
    out.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = W.getComponent(v, k);
      if (w) out.addScaledVector(PELE_B.copy(PELE_A).applyMatrix4(this.skinMats[J.getComponent(v, k)]), w);
    }
    return out;
  }

  /**
   * Pontos do corpo agora (no mundo), um de cada `passo` vértices, com o osso que mais leva cada um. Sem os da saia
   * que o pano mexe (a parte solta dela).
   */
  amostraCorpo(passo = 6): { p: THREE.Vector3; osso: string }[] {
    this.matsPele();
    const g = this.corpo.geometry, J = g.attributes.skinIndex, W = g.attributes.skinWeight;
    const nomes = this.corpo.skeleton.bones.map((b) => b.name);
    const pm = this.pano?.molde;
    const out: { p: THREE.Vector3; osso: string }[] = [];
    for (let v = 0; v < J.count; v += passo) {
      if (pm && pm.vw[v * 3] > 0) {
        let solto = 0;
        for (let q = 0; q < 3; q++) if (pm.vi[v * 3 + q] >= 0) solto += pm.vw[v * 3 + q] * pm.livre[pm.vi[v * 3 + q]];
        if (solto > 0.3) continue;
      }
      let bb = 0, bw = -1;
      for (let k = 0; k < 4; k++) if (W.getComponent(v, k) > bw) [bw, bb] = [W.getComponent(v, k), J.getComponent(v, k)];
      out.push({ p: this.pele(v, V()), osso: nomes[bb] });
    }
    return out;
  }

  /**
   * Depois da pose do quadro: as mãos e os antebraços saem de dentro dos móveis (o braço vai para onde não
   * encosta) e os pés ficam em cima do chão (a perna dobra mais). `corpos`: os sólidos por perto.
   */
  encostar(corpos: Corpo[], chao = true) {
    const pts: THREE.Vector3[] = [];
    const deOsso = (nomes: string[]) => {
      pts.length = 0;
      for (const n of nomes) for (const v of this.contato.get(n) ?? []) pts.push(this.pele(v, V()));
      return pts;
    };
    this.root.updateMatrixWorld(true);
    const s = this.scale;
    const N = V(), pior = V(), onde = V();
    /** o ponto mais fundo dentro dos móveis (e a direção para fora), de `pts` */
    const fundoEm = (pts: THREE.Vector3[], lista: Corpo[]) => {
      let fundo = -0.002 * s;
      for (const p of pts)
        for (const c of lista) {
          if (!c.caixa.containsPoint(p)) continue;
          const d = c.dist(p, N);
          if (d < fundo) {
            fundo = d;
            pior.copy(N);
            onde.copy(p);
          }
        }
      return fundo;
    };
    for (const l of LADOS) {
      const lado = l === "L" ? "Left" : "Right";
      const [coxa, joelho, pe] = this.legs[l];
      if (chao)
        for (let it = 0; it < 3; it++) {
          this.matsPele();
          let falta = 0;
          for (const p of deOsso([`${lado}Foot`, `${lado}ToeBase`])) falta = Math.max(falta, 0.003 * s - p.y);
          if (falta <= 1e-4) break;
          const k = joelho.getWorldPosition(V()), q = coxa.getWorldPosition(V()), a = pe.getWorldPosition(V());
          const canela = a.clone().sub(k);
          if (Math.abs(k.clone().sub(q).normalize().y) < 0.6) {
            // sentado (a coxa deitada no assento): o joelho abre e o pé vai para a frente, a coxa fica onde está
            const eixo = k.clone().sub(q).cross(canela).normalize();
            if (eixo.lengthSq() < 0.5) break;
            const sobe = (ang: number) => canela.clone().applyAxisAngle(eixo, ang).y - canela.y;
            const ang = (falta / Math.max(1e-3, canela.length())) * (sobe(0.05) > sobe(-0.05) ? 1 : -1) * 1.1;
            this.tocar(joelho);
            joelho.getWorldQuaternion(IK_Q).invert();
            joelho.quaternion.multiply(IK_R.setFromAxisAngle(eixo.applyQuaternion(IK_Q).normalize(), ang));
            this.root.updateMatrixWorld(true);
          } else this.solveDois(this.legs[l], a.add(ENC_UP.set(0, falta, 0)), 1);
        }
      // os pés não entram nos móveis (o pé sai pela perna): pela soma de todos os pontos que entram, não só o mais
      // fundo (entre duas tábuas, cada um manda para um lado)
      const soma = V();
      for (let it = 0; it < 12; it++) {
        this.matsPele();
        let fundo = -0.002 * s;
        soma.set(0, 0, 0);
        for (const p of deOsso([`${lado}Foot`, `${lado}ToeBase`]))
          for (const c of corpos) {
            if (!c.caixa.containsPoint(p)) continue;
            const d = c.dist(p, N);
            if (d >= -0.002 * s) continue;
            soma.addScaledVector(N, 0.004 * s - d);
            fundo = Math.min(fundo, d);
          }
        if (fundo >= -0.002 * s || soma.lengthSq() < 1e-12) break;
        this.solveDois(this.legs[l], pe.getWorldPosition(V()).addScaledVector(soma.normalize(), 0.004 * s - fundo), 1);
      }
    }
    for (const l of LADOS) {
      const lado = l === "L" ? "Left" : "Right";
      const ombro = this.arms[l][0];
      for (let it = 0; it < 6; it++) {
        this.matsPele();
        const fundo = fundoEm(deOsso([`${lado}Hand`, `${lado}ForeArm`]), corpos);
        if (fundo >= -0.002 * s) break;
        // (a mão sai pelo lado de onde o braço vem: por baixo do assento ou da mesa o braço não alcança)
        let passo = 0.004 * s - fundo;
        if (pior.dot(ombro.getWorldPosition(V()).sub(onde)) < 0) {
          pior.set(0, 1, 0);
          passo = Math.max(passo, 0.012 * s);
        }
        this.solveArm(l, this.arms[l][2].getWorldPosition(V()).addScaledVector(pior, passo), 1);
      }
      this.virarMao(l);
    }
  }

  /**
   * O quanto as pernas (canelas, pés) entram em `corpos` agora e a direção para fora (no mundo): para quem senta ir um
   * pouco para a frente em vez de passar a panturrilha pela beirada do assento
   */
  pernasDentro(corpos: Corpo[], fora = V()): number {
    this.matsPele();
    let fundo = 0;
    const N = V();
    for (const n of ["LeftLeg", "RightLeg"])
      for (const v of this.contato.get(n) ?? []) {
        const p = this.pele(v, V());
        for (const c of corpos) {
          if (!c.caixa.containsPoint(p)) continue;
          const d = c.dist(p, N);
          if (d < fundo) {
            fundo = d;
            fora.copy(N);
          }
        }
      }
    return fundo;
  }

  dispose() {
    this.mixer.stopAllAction();
    this.pano?.dispose();
    this.doll.dispose();
  }
}

export type { Rig };
