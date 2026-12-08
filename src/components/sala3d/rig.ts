/**
 * Personagens animados da sala 3D: o esqueleto e as animações vêm do rigging do Meshy (public/sala3d/rig-<tipo>.glb,
 * feito a partir da qualidade baixa de cada modelo do editor, scripts/sala3d.mts) e são passados para o modelo do
 * editor (src/components/avatar/boneca.ts), que continua com as escolhas do jogador: altura, cabelo, olhos, corpo.
 *
 * - Pesos: cada vértice do modelo do editor pega os pesos dos vértices mais próximos da malha do rig (na qualidade
 *   baixa é a mesma malha; nas outras, a mais detalhada, a média dos 4 mais próximos).
 * - Clipes: cada animação de mocap veio com a cadeira num lugar e numa altura; aqui todas são postas no mesmo
 *   "assento": o meio do quadril (entre as juntas das coxas) na origem, na altura do fim de "sentar", virado para +z.
 *   Assim o `root` do personagem fica no ponto do assento, virado para a mesa, e qualquer clipe senta no mesmo lugar.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { heightCm, skinOf, type Avatar } from "@/lib/avatar";
import { DollModel, loadDoll, type DollKind } from "../avatar/boneca";

export const CLIPS = ["sentar", "sentado", "falar", "aplaudir", "joinha"] as const;
export type Clip = (typeof CLIPS)[number];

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

/** meio do quadril e direção das coxas (para onde a pessoa está virada) num instante do clipe */
function pose(scene: THREE.Object3D, mixer: THREE.AnimationMixer, clip: THREE.AnimationClip, t: number) {
  const a = mixer.clipAction(clip);
  a.reset().play();
  a.time = t;
  mixer.update(0);
  scene.updateMatrixWorld(true);
  const w = (n: string) => scene.getObjectByName(n)!.getWorldPosition(V());
  const hip = w("LeftUpLeg").add(w("RightUpLeg")).multiplyScalar(0.5);
  const knee = w("LeftLeg").add(w("RightLeg")).multiplyScalar(0.5);
  a.stop();
  return { hip, yaw: Math.atan2(knee.x - hip.x, knee.z - hip.z) };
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
    const ref = name === "sentar" ? end : pose(scene, mixer, c, 0);
    // gira em volta do quadril para virar para +z e leva o quadril para a origem, na altura do fim de "sentar"
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -ref.yaw);
    // (a mesma volta, vista no espaço da armação)
    const turnLocal = armQ.clone().invert().multiply(turn).multiply(armQ);
    const lift = name === "sentar" ? 0 : end.hip.y - ref.hip.y;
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
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  return { scene, clips, pos: Float32Array.from(pos), joints, weights, center, seatY: end.hip.y };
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

/** Um personagem com esqueleto: `root` vai no ponto do assento, virado (+z) para a mesa. */
export class Personagem {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly mixer: THREE.AnimationMixer;
  readonly scale: number;
  /** altura (metros, no mundo) do meio do quadril sentado: o assento da cadeira fica um pouco abaixo */
  readonly seatY: number;
  private actions = new Map<Clip, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private bones: THREE.Object3D;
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
    this.body.add(rigScene);
    this.body.scale.setScalar(this.scale);
    this.root.add(this.body);
    this.mixer = new THREE.AnimationMixer(rigScene);
    for (const [name, clip] of rig.clips) this.actions.set(name, this.mixer.clipAction(clip));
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

  /** segura (ou solta) o clipe atual no quadro em que está */
  pause(v: boolean) {
    if (this.current) this.current.paused = v;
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

  update(dt: number) {
    this.mixer.update(dt);
  }

  dispose() {
    this.mixer.stopAllAction();
    this.doll.dispose();
  }
}

export type { Rig };
