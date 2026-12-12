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
 * - Braço: `reach` leva a mão direita até um ponto (IK de dois ossos por cima do clipe), para pôr cartas na mesa.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { heightCm, skinOf, type Avatar } from "@/lib/avatar";
import { DollModel, loadDoll, type DollKind } from "../avatar/boneca";

export const CLIPS = ["andar", "parado", "sentar", "sentado", "palmas", "joinha"] as const;
export type Clip = (typeof CLIPS)[number];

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

/**
 * Mão fechada feita com cápsulas, em metros para 1,7 m, no espaço do corpo: +y para cima, +z para a frente.
 * "joinha": o punho de lado (os nós dos dedos em fila na vertical, para a frente) e o polegar em pé em cima.
 * "dedo": as costas da mão para a frente, os dedos dobrados e o do meio em pé.
 */
function maoProcedural(g: GestoMao, cor: THREE.Color): THREE.Group {
  const mat = new THREE.MeshStandardMaterial({ color: cor, roughness: 0.72 });
  const grupo = new THREE.Group();
  const parte = (geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, 0, rz);
    m.castShadow = true;
    grupo.add(m);
  };
  const dedo = (r: number, len: number) => new THREE.CapsuleGeometry(r, len, 4, 10);
  const palma = (w: number, h: number, d: number) => {
    const geo = new THREE.SphereGeometry(0.5, 16, 12);
    geo.scale(w, h, d);
    return geo;
  };
  if (g === "joinha") {
    parte(palma(0.05, 0.085, 0.07), 0, 0, 0);
    // os quatro dedos dobrados na frente do punho (de cima para baixo)
    for (let i = 0; i < 4; i++) parte(dedo(0.0115, 0.03), 0.002, 0.026 - i * 0.019, 0.03, 0, Math.PI / 2);
    // o polegar em pé
    parte(dedo(0.012, 0.036), -0.004, 0.06, 0.012);
  } else {
    parte(palma(0.085, 0.075, 0.05), 0, 0, 0);
    // indicador, anelar e mindinho dobrados em cima, do lado da palma (que fica virada para quem faz)
    for (const x of [-0.03, 0.016, 0.034]) parte(dedo(0.0105, 0.022), x, 0.034, -0.012, Math.PI / 2);
    // o polegar deitado por cima deles
    parte(dedo(0.011, 0.034), -0.012, 0.012, -0.026, 0, Math.PI / 2);
    // o dedo do meio
    parte(dedo(0.0105, 0.06), -0.006, 0.075, 0);
  }
  return grupo;
}
const LADOS: Lado[] = ["L", "R"];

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
  private ik: Record<Lado, { target: THREE.Vector3; w: number } | null> = { L: null, R: null };
  private actions = new Map<Clip, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  /** pose montada com clipes parados (`posar`) em vez de um clipe tocando */
  private posada = false;
  private bones: THREE.Object3D;
  private gestosMao: Partial<Record<GestoMao, THREE.Object3D>> = {};
  private gestoRef: { q: THREE.Quaternion; p: THREE.Vector3; s: number };
  /** malhas do personagem (para esconder na primeira pessoa) */
  readonly meshes: THREE.SkinnedMesh[] = [];

  private constructor(
    readonly doll: DollModel,
    rig: Rig,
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
    this.body.add(rigScene);
    this.body.scale.setScalar(this.scale);
    this.root.add(this.body);
    this.mixer = new THREE.AnimationMixer(rigScene);
    for (const [name, clip] of rig.clips) this.actions.set(name, this.mixer.clipAction(clip));
    this.gestoRef = this.medirGesto();
  }

  /** carrega o modelo (com a qualidade escolhida, ou a baixa) e o rig */
  static async create(avatar: Avatar, quality = avatar.quality): Promise<Personagem> {
    const kind = dollKind(avatar);
    const [scene, rig] = await Promise.all([loadDoll(kind, quality).catch(() => loadDoll(kind, 0)), loadRig(kind)]);
    return new Personagem(new DollModel(scene), rig, `${kind}${quality}`, avatar);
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
  posar(parts: [Clip, number, number][]) {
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
    for (const [name, a] of this.actions) if (a === this.current) return name;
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

  /** leva uma mão (a direita, se não disser) até `target` (no mundo), com peso `w` de 0 (o clipe) a 1; null solta */
  reach(target: THREE.Vector3 | null, w = 1, lado: Lado = "R") {
    const ik = this.ik[lado];
    if (!target || w <= 0) this.ik[lado] = null;
    else if (ik) {
      ik.target.copy(target);
      ik.w = w;
    } else this.ik[lado] = { target: target.clone(), w };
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
   * Gesto com os dedos (o rig não tem ossos dos dedos e a mão do modelo tem os dedos colados): a mão direita do modelo
   * some e no lugar dela vai uma mão feita aqui, fechada, com o polegar para cima ("joinha") ou o dedo do meio
   * ("dedo"). Ela é presa no osso da mão, virada como a mão fica no alto de "joinha" (o clipe do Meshy que levanta a
   * mão); `null` volta a mão do modelo.
   */
  maoGesto(g: GestoMao | null) {
    if (g && !this.gestosMao[g]) this.gestosMao[g] = this.fazerMao(g);
    for (const [k, m] of Object.entries(this.gestosMao)) m.visible = k === g;
    this.doll.semMao(g ? [this.osso("RightHand")] : []);
  }

  private osso(nome: string) {
    return this.meshes[0]?.skeleton.bones.findIndex((b) => b.name === nome) ?? -1;
  }

  private fazerMao(g: GestoMao): THREE.Object3D {
    const hand = this.arms.R[2];
    const ref = this.gestoRef;
    const mao = maoProcedural(g, this.corPele());
    // (feita em metros para 1,7 m, com o polegar ou o dedo para cima e a frente do punho para a frente do corpo)
    mao.quaternion.copy(ref.q);
    mao.position.copy(ref.p);
    mao.scale.setScalar(ref.s);
    mao.visible = false;
    hand.add(mao);
    return mao;
  }

  /** onde e como a mão fica (no espaço do osso da mão) no alto de "joinha" (no começo, sem nenhum clipe tocando) */
  private medirGesto() {
    const hand = this.arms.R[2], fore = this.arms.R[1];
    this.posar([["joinha", 1.6, 1]]);
    this.mixer.update(0);
    this.root.updateMatrixWorld(true);
    const qRoot = this.root.getWorldQuaternion(new THREE.Quaternion());
    // (no espaço do `root` a pessoa olha para +z e o alto é +y: a mão procedural já é feita assim)
    const q = hand.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(qRoot);
    const h = hand.getWorldPosition(V()), f = fore.getWorldPosition(V());
    const p = hand.worldToLocal(h.clone().addScaledVector(h.clone().sub(f).normalize(), 0.04 * this.scale));
    const s = this.scale / hand.getWorldScale(V()).x;
    this.posar([]);
    this.posada = false;
    return { q, p, s };
  }

  /** a cor da pele: a média da textura nos vértices da mão direita */
  private corPele(): THREE.Color {
    const cor = new THREE.Color(0.86, 0.66, 0.55);
    try {
      const m = this.meshes.find((x) => x.name.startsWith("corpo")) ?? this.meshes[0];
      const mat = m.material as THREE.MeshStandardMaterial;
      const img = mat.map?.image as CanvasImageSource & { width: number; height: number };
      const uv = m.geometry.attributes.uv, si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      if (!img || !uv || !si) return cor;
      const W = img.width, H = img.height;
      const cv = document.createElement("canvas");
      cv.width = W;
      cv.height = H;
      const g = cv.getContext("2d", { willReadFrequently: true });
      if (!g) return cor;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, W, H).data;
      const osso = this.osso("RightHand");
      let r = 0, gr = 0, b = 0, n = 0;
      for (let i = 0; i < uv.count && n < 400; i++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === osso) w += sw.getComponent(i, k);
        if (w < 0.9) continue;
        const x = Math.min(W - 1, Math.max(0, Math.floor(uv.getX(i) * W)));
        const y = Math.min(H - 1, Math.max(0, Math.floor(uv.getY(i) * H)));
        const o = (y * W + x) * 4;
        r += px[o];
        gr += px[o + 1];
        b += px[o + 2];
        n++;
      }
      if (n) cor.setRGB(r / n / 255, gr / n / 255, b / n / 255, THREE.SRGBColorSpace);
    } catch {
      // (sem a textura: um tom de pele qualquer)
    }
    return cor;
  }

  /** posição de uma mão (no mundo) */
  hand(out = V(), lado: Lado = "R") {
    return this.arms[lado][2].getWorldPosition(out);
  }

  /** anda o tempo da animação, põe o quadril no lugar pedido e estica os braços até onde foram mandados */
  update(dt: number, quadril?: QuadrilAlvo) {
    this.mixer.update(dt);
    if (quadril) this.prender(quadril);
    for (const l of LADOS) {
      const ik = this.ik[l];
      if (ik) this.solveArm(l, ik.target, Math.min(1, ik.w));
    }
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
    const [A, B, C] = this.arms[lado];
    this.root.updateMatrixWorld(true);
    const a = A.getWorldPosition(IK_A), b = B.getWorldPosition(IK_B), c = C.getWorldPosition(IK_C);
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

  dispose() {
    this.mixer.stopAllAction();
    this.doll.dispose();
  }
}

export type { Rig };
