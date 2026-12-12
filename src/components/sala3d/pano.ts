/**
 * O pano das saias (sala 3D): a saia do vestido (a boneca e a noite) não segue só o esqueleto, é um pano que encosta
 * na cadeira, nos livros, na mesa e no chão, dobra e cai pelos lados em vez de atravessar.
 *
 * - Partículas: a saia em cubinhos de PASSO metros (na posição neutra), uma partícula (um vértice da malha) por
 *   cubinho, ligadas pelas arestas da malha (com o comprimento da posição neutra: o pano não estica, só franze).
 * - Cada partícula é puxada para onde o esqueleto a leva (a pose do clipe): presa na cintura e cada vez mais solta
 *   para baixo e longe das pernas, onde a gravidade vale mais. As pernas (cápsulas nos ossos) seguram o pano por
 *   dentro; os móveis (campos de distância, solido.ts) e o chão empurram para fora.
 * - Na placa de vídeo, cada vértice da saia anda o que as 3 partículas mais perto andaram (fora do esqueleto) e a
 *   normal gira junto: uma textura com 3 texels por partícula (o deslocamento, a mudança da normal e onde ela está, no
 *   espaço da malha), lida no shader do modelo (boneca.ts).
 * - Parado (sentado, sem mexer as pernas), o pano para de ser calculado e fica como está.
 */
import * as THREE from "three";
import type { Corpo } from "./solido";

/** lado dos cubinhos (metros na posição neutra, para 1,7 m) */
const PASSO = 0.035;
/** largura da textura (texels) */
const LARG = 1024;
/** passos por quadro e voltas das restrições em cada passo */
const SUB = 3, VOLTAS = 4;
/** folga dos móveis e do chão (metros no mundo) */
const FOLGA = 0.006, FOLGA_CHAO = 0.004;
/** puxada para a pose: a fração do caminho que a partícula anda em 1/60 s, presa e solta */
const PUXA_PRESA = 1, PUXA_SOLTA = 0.07;
/**
 * a gravidade (fraca: a pose em pé já é o vestido pendurado, armado pela anágua; ela só faz cair o que os móveis
 * levantaram)
 */
const GRAVIDADE = 9.8 * 0.2;
/** quanto da velocidade fica a cada passo (o ar) e no atrito com os móveis */
const AR = 0.985, ATRITO = 0.55;

/** ossos que levam a saia: o quadril e as pernas */
const OSSOS_SAIA = ["Hips", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"];
const PERNAS = [
  ["LeftUpLeg", "LeftLeg"],
  ["LeftLeg", "LeftFoot"],
  ["RightUpLeg", "RightLeg"],
  ["RightLeg", "RightFoot"],
] as const;

/** o molde de uma malha (dividido entre as cópias do mesmo modelo e qualidade) */
interface Molde {
  n: number;
  /** vértice de cada partícula */
  rep: Int32Array;
  /** quanto cada partícula é solta (0, presa no esqueleto) */
  livre: Float32Array;
  arestas: Int32Array;
  /** comprimento de cada aresta (na posição neutra, unidades da malha) */
  L0: Float32Array;
  /** triângulos entre partículas (para as normais) */
  tris: Int32Array;
  /** por vértice da malha: 3 partículas e os pesos delas (peso 0: o vértice não é da saia) */
  vi: Float32Array;
  vw: Float32Array;
  /** cápsulas das pernas: raio (unidades da malha) */
  raios: number[];
}

const moldes = new Map<string, Molde | null>();

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function distSeg(px: number, py: number, pz: number, a: THREE.Vector3, b: THREE.Vector3) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const l = abx * abx + aby * aby + abz * abz || 1;
  const t = Math.min(1, Math.max(0, ((px - a.x) * abx + (py - a.y) * aby + (pz - a.z) * abz) / l));
  const qx = a.x + abx * t - px, qy = a.y + aby * t - py, qz = a.z + abz * t - pz;
  return Math.sqrt(qx * qx + qy * qy + qz * qz);
}

/** a saia de uma malha: quais vértices, as partículas e como cada vértice segue elas */
function fazerMolde(mesh: THREE.SkinnedMesh, junta: (nome: string) => THREE.Vector3): Molde | null {
  const g = mesh.geometry;
  const R = g.attributes.rest as THREE.BufferAttribute, J = g.attributes.skinIndex, W = g.attributes.skinWeight;
  const idx = g.index;
  if (!R || !J || !W || !idx) return null;
  const nv = R.count;
  const bones = mesh.skeleton.bones.map((b) => b.name);
  const saia = new Set(OSSOS_SAIA.map((n) => bones.indexOf(n)).filter((i) => i >= 0));
  const j = Object.fromEntries([...OSSOS_SAIA].map((n) => [n, junta(n)]));
  const topo = (j.LeftUpLeg.y + j.RightUpLeg.y) / 2 + 0.03;
  const segs = PERNAS.map(([a, b]) => [j[a], j[b]] as const);
  const segsPe = [
    [j.LeftFoot, j.LeftToeBase],
    [j.RightFoot, j.RightToeBase],
  ] as const;

  // quanto cada vértice é solto: longe das pernas (fora do que seria a perna) e para baixo da cintura
  const livre = new Float32Array(nv);
  const regiao = new Uint8Array(nv);
  const perto = new Float32Array(nv);
  const seg = new Int8Array(nv);
  for (let v = 0; v < nv; v++) {
    const x = R.getX(v), y = R.getY(v), z = R.getZ(v);
    if (y > topo) continue;
    let w = 0;
    for (let k = 0; k < 4; k++) if (saia.has(J.getComponent(v, k))) w += W.getComponent(v, k);
    if (w < 0.6) continue;
    regiao[v] = 1;
    let d = Infinity, s = -1;
    segs.forEach(([a, b], i) => {
      const e = distSeg(x, y, z, a, b);
      if (e < d) {
        d = e;
        s = i;
      }
    });
    for (const [a, b] of segsPe) d = Math.min(d, distSeg(x, y, z, a, b));
    perto[v] = d;
    seg[v] = s;
    const desce = (topo - y) / Math.max(0.1, topo);
    livre[v] = smooth(0.055, 0.1, d) * smooth(0.06, 0.45, desce);
  }
  // a saia: os vértices soltos e os que encostam neles (onde o pano se prende)
  const viz: number[][] = Array.from({ length: nv }, () => []);
  const I = idx.array;
  for (let t = 0; t < I.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = I[t + e], b = I[t + ((e + 1) % 3)];
      viz[a].push(b);
      viz[b].push(a);
    }
  const pano = new Uint8Array(nv);
  let nPano = 0;
  for (let v = 0; v < nv; v++)
    if (livre[v] > 0.002) {
      pano[v] = 1;
      nPano++;
    }
  if (nPano < 50) return null;
  for (let v = 0; v < nv; v++) if (pano[v] === 1) for (const u of viz[v]) if (regiao[u] && !pano[u]) pano[u] = 2;

  // cubinhos
  const cel = new Map<string, number[]>();
  const chave = (x: number, y: number, z: number) => `${Math.floor(x / PASSO)},${Math.floor(y / PASSO)},${Math.floor(z / PASSO)}`;
  for (let v = 0; v < nv; v++) {
    if (!pano[v]) continue;
    const k = chave(R.getX(v), R.getY(v), R.getZ(v));
    let c = cel.get(k);
    if (!c) cel.set(k, (c = []));
    c.push(v);
  }
  const rep: number[] = [];
  const doVert = new Int32Array(nv).fill(-1);
  const deCel = new Map<string, number>();
  for (const [k, vs] of cel) {
    let cx = 0, cy = 0, cz = 0;
    for (const v of vs) {
      cx += R.getX(v);
      cy += R.getY(v);
      cz += R.getZ(v);
    }
    cx /= vs.length;
    cy /= vs.length;
    cz /= vs.length;
    let best = vs[0], bd = Infinity;
    for (const v of vs) {
      const d = (R.getX(v) - cx) ** 2 + (R.getY(v) - cy) ** 2 + (R.getZ(v) - cz) ** 2;
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    const i = rep.length;
    rep.push(best);
    deCel.set(k, i);
    for (const v of vs) doVert[v] = i;
  }
  const n = rep.length;
  const P = (i: number) => new THREE.Vector3().fromBufferAttribute(R, rep[i]);
  // arestas e triângulos entre partículas
  const ar = new Set<number>();
  const tr = new Set<string>();
  for (let t = 0; t < I.length; t += 3) {
    const a = doVert[I[t]], b = doVert[I[t + 1]], c = doVert[I[t + 2]];
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ])
      if (u >= 0 && v >= 0 && u !== v) ar.add(Math.min(u, v) * n + Math.max(u, v));
    if (a >= 0 && b >= 0 && c >= 0 && a !== b && b !== c && c !== a) {
      // (a ordem do triângulo da malha: a normal para fora)
      const m = Math.min(a, b, c);
      const k = m === a ? `${a},${b},${c}` : m === b ? `${b},${c},${a}` : `${c},${a},${b}`;
      tr.add(k);
    }
  }
  const arestas = new Int32Array(ar.size * 2), L0 = new Float32Array(ar.size);
  let e = 0;
  for (const k of ar) {
    const a = Math.floor(k / n), b = k % n;
    arestas[e * 2] = a;
    arestas[e * 2 + 1] = b;
    L0[e] = P(a).distanceTo(P(b));
    e++;
  }
  const tris = Int32Array.from([...tr].flatMap((k) => k.split(",").map(Number)));
  const lv = new Float32Array(n);
  for (let i = 0; i < n; i++) lv[i] = pano[rep[i]] === 1 ? livre[rep[i]] : 0;

  // cada vértice da saia segue as 3 partículas mais perto (nos cubinhos em volta)
  const vi = new Float32Array(nv * 3).fill(-1), vw = new Float32Array(nv * 3);
  const cand: [number, number][] = [];
  for (let v = 0; v < nv; v++) {
    if (!pano[v]) continue;
    const x = R.getX(v), y = R.getY(v), z = R.getZ(v);
    const cx = Math.floor(x / PASSO), cy = Math.floor(y / PASSO), cz = Math.floor(z / PASSO);
    cand.length = 0;
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (let c = -1; c <= 1; c++) {
          const i = deCel.get(`${cx + a},${cy + b},${cz + c}`);
          if (i === undefined) continue;
          const r = rep[i];
          cand.push([(R.getX(r) - x) ** 2 + (R.getY(r) - y) ** 2 + (R.getZ(r) - z) ** 2, i]);
        }
    cand.sort((p, q) => p[0] - q[0]);
    const k = Math.min(3, cand.length);
    let soma = 0;
    for (let q = 0; q < k; q++) soma += 1 / (cand[q][0] + 1e-5);
    for (let q = 0; q < k; q++) {
      vi[v * 3 + q] = cand[q][1];
      vw[v * 3 + q] = 1 / (cand[q][0] + 1e-5) / soma;
    }
  }
  // raio das pernas por dentro da saia (o que a saia tem de mais perto de cada osso, um pouco menos)
  const raios = PERNAS.map((_, s) => {
    const ds: number[] = [];
    for (let v = 0; v < nv; v++) if (regiao[v] && seg[v] === s) ds.push(perto[v]);
    ds.sort((a, b) => a - b);
    const p5 = ds.length ? ds[Math.floor(ds.length * 0.05)] : 0.05;
    return THREE.MathUtils.clamp(p5 * 0.85, 0.03, 0.085);
  });
  return { n, rep: Int32Array.from(rep), livre: lv, arestas, L0, tris, vi, vw, raios };
}

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), D = new THREE.Vector3(), N = new THREE.Vector3();
const M3 = new THREE.Matrix3();

const EIXOS = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const SAI = new THREE.Vector3(), DIR = new THREE.Vector3();

/**
 * De dentro de `c` (em `de`), a saída mais perta: pelos eixos do móvel (as tábuas são retas nele) e pela direção de
 * `salvo` (o último lugar fora; num empate, ela). Põe em `out`; sem saída a até 12 cm, false.
 */
function sair(c: Corpo, de: THREE.Vector3, salvo: THREE.Vector3, out: THREE.Vector3) {
  c.obj.matrixWorld.extractBasis(EIXOS[0], EIXOS[1], EIXOS[2]);
  let melhor = Infinity;
  const tenta = (dir: THREE.Vector3, vantagem: number) => {
    for (let t = 0.005; t <= 0.12 && t - vantagem < melhor; t += 0.005) {
      SAI.copy(de).addScaledVector(dir, t);
      if (c.dist(SAI) < FOLGA) continue;
      if (t - vantagem < melhor) {
        melhor = t - vantagem;
        out.copy(SAI);
      }
      return;
    }
  };
  DIR.subVectors(salvo, de);
  if (DIR.lengthSq() > 1e-8) tenta(DIR.normalize(), 0.01);
  for (const e of EIXOS) {
    e.normalize();
    tenta(e, 0);
    tenta(e.negate(), 0);
  }
  return melhor < Infinity;
}

/** O pano de uma malha de um personagem. */
export class Pano {
  readonly molde: Molde;
  readonly textura: THREE.DataTexture;
  private dados: Float32Array;
  /** posições (no mundo), as do passo anterior, velocidades e a pose (alvo) */
  private x: Float32Array;
  private xp: Float32Array;
  private v: Float32Array;
  private G: Float32Array;
  private Gant: Float32Array;
  /** onde cada partícula esteve fora dos móveis pela última vez (no meio de uma tábua fina ela volta para lá) */
  private salvo: Float32Array;
  private ng: Float32Array;
  /** comprimento de cada aresta agora: o da posição neutra ou o da pose, se o esqueleto esticou mais */
  private Lg: Float32Array;
  private ns: Float32Array;
  private mats: THREE.Matrix4[];
  private raiz = new THREE.Matrix4();
  private iniciado = false;
  /** parado: há quanto tempo nada se mexe; congelado: não calcula mais */
  private quieto = 0;
  congelado = false;
  /** ligado: o pano mexe (desligado, a saia segue o esqueleto) */
  ligado = true;

  constructor(
    readonly mesh: THREE.SkinnedMesh,
    molde: Molde,
    private readonly root: THREE.Object3D,
  ) {
    this.molde = molde;
    const n = molde.n;
    this.x = new Float32Array(n * 3);
    this.xp = new Float32Array(n * 3);
    this.v = new Float32Array(n * 3);
    this.G = new Float32Array(n * 3);
    this.Gant = new Float32Array(n * 3);
    this.salvo = new Float32Array(n * 3);
    this.ng = new Float32Array(n * 3);
    this.Lg = new Float32Array(molde.L0.length);
    this.ns = new Float32Array(n * 3);
    const h = Math.ceil((3 * n) / LARG);
    this.dados = new Float32Array(LARG * h * 4);
    this.textura = new THREE.DataTexture(this.dados, LARG, h, THREE.RGBAFormat, THREE.FloatType);
    this.textura.magFilter = this.textura.minFilter = THREE.NearestFilter;
    this.textura.needsUpdate = true;
    this.mats = mesh.skeleton.bones.map(() => new THREE.Matrix4());
    const g = mesh.geometry;
    g.setAttribute("panoI", new THREE.BufferAttribute(molde.vi, 3));
    g.setAttribute("panoW", new THREE.BufferAttribute(molde.vw, 3));
  }

  /** a saia da malha (ou nada, se ela não tem saia); `junta`: onde fica cada junta na posição neutra */
  static criar(mesh: THREE.SkinnedMesh, chave: string, root: THREE.Object3D, junta: (nome: string) => THREE.Vector3): Pano | null {
    let m = moldes.get(chave);
    if (m === undefined) moldes.set(chave, (m = fazerMolde(mesh, junta)));
    return m ? new Pano(mesh, m, root) : null;
  }

  /** a escala da malha no mundo (das unidades da posição neutra para metros) */
  private escala() {
    return Math.hypot(this.mats[0].elements[0], this.mats[0].elements[1], this.mats[0].elements[2]) || 1;
  }

  /** a pose (onde o esqueleto leva cada partícula, no mundo) */
  private alvos() {
    const m = this.mesh, sk = m.skeleton;
    const pre = m.bindMatrix, pos = new THREE.Matrix4().multiplyMatrices(m.matrixWorld, m.bindMatrixInverse);
    for (let b = 0; b < sk.bones.length; b++) this.mats[b].multiplyMatrices(sk.bones[b].matrixWorld, sk.boneInverses[b]).premultiply(pos).multiply(pre);
    const g = m.geometry, P = g.attributes.position, J = g.attributes.skinIndex, W = g.attributes.skinWeight;
    const { rep, n } = this.molde;
    const G = this.G;
    for (let i = 0; i < n; i++) {
      const r = rep[i];
      A.fromBufferAttribute(P, r);
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 4; k++) {
        const w = W.getComponent(r, k);
        if (!w) continue;
        B.copy(A).applyMatrix4(this.mats[J.getComponent(r, k)]);
        x += B.x * w;
        y += B.y * w;
        z += B.z * w;
      }
      G[i * 3] = x;
      G[i * 3 + 1] = y;
      G[i * 3 + 2] = z;
    }
  }

  /**
   * começa (de novo) na pose do esqueleto, parado. Com `corpos` (os móveis em volta), se a pose deixa o pano dentro
   * deles (quem já chega sentado), ele cai de cima: a pose sobe até nada ficar dentro e desce devagar, com o pano
   * encostando no assento e caindo pela frente e pelos lados (sem a mesa: em cima do colo, ela pegaria o pano subindo).
   */
  reiniciar(corpos: Corpo[] = []) {
    this.root.updateMatrixWorld(true);
    this.alvos();
    this.x.set(this.G);
    this.xp.set(this.G);
    this.Gant.set(this.G);
    this.salvo.set(this.G);
    this.v.fill(0);
    this.raiz.copy(this.root.matrixWorld);
    this.iniciado = true;
    this.congelado = false;
    this.quieto = 0;
    this.assentar(corpos.filter((c) => c.nome !== "mesa"));
    this.normais();
    this.enviar();
  }

  private assentar(todos: Corpo[]) {
    const corpos = this.perto(todos);
    if (!corpos.length) return;
    const n = this.molde.n, s = this.escala(), G = this.G, x = this.x;
    // quanto subir: o que falta para a partícula mais funda sair por cima
    const dentro = (p: THREE.Vector3) => corpos.some((c) => c.caixa.containsPoint(p) && c.dist(p) < FOLGA);
    let alto = 0;
    for (let i = 0; i < n; i++) {
      A.fromArray(G, i * 3);
      if (!dentro(A)) continue;
      let dy = 0;
      while (dy < 0.4 && dentro(A.setY(G[i * 3 + 1] + dy))) dy += 0.005;
      alto = Math.max(alto, dy);
    }
    if (alto <= 0) return;
    alto += 0.02;
    const G0 = G.slice();
    const caps0 = this.capsulas();
    const dt = 1 / 30, h = dt / SUB;
    const desce = Math.ceil(alto / (0.3 * dt));
    for (let i = 0; i < n; i++) x[i * 3 + 1] = G0[i * 3 + 1] + alto;
    this.xp.set(x);
    this.salvo.set(x);
    for (let q = 0; q < n; q++) this.Gant[q * 3 + 1] = G0[q * 3 + 1] + alto;
    for (let i = 0; i < n * 3; i++) if (i % 3 !== 1) this.Gant[i] = G0[i];
    for (let f = 1; f <= desce + 24; f++) {
      const y = alto * Math.max(0, 1 - f / desce);
      if (f > 1) this.Gant.set(G);
      for (let i = 0; i < n * 3; i++) G[i] = G0[i] + (i % 3 === 1 ? y : 0);
      const caps = caps0.map(([a, b, r]) => [a.clone().setY(a.y + y), b.clone().setY(b.y + y), r] as [THREE.Vector3, THREE.Vector3, number]);
      const { arestas, L0 } = this.molde;
      for (let e = 0; e < L0.length; e++) {
        const a = arestas[e * 2] * 3, b = arestas[e * 2 + 1] * 3;
        this.Lg[e] = Math.max(L0[e] * s, Math.hypot(G[a] - G[b], G[a + 1] - G[b + 1], G[a + 2] - G[b + 2]));
      }
      for (let k = 0; k < SUB; k++) this.sub(h, (k + 1) / SUB, corpos, caps);
    }
    this.Gant.set(G);
  }

  /**
   * Um quadro: o pano anda com a pessoa, vai para a pose e encosta nos móveis. `corpos`: os sólidos por perto.
   * Chame depois de o esqueleto estar na pose do quadro.
   */
  passo(dt: number, corpos: Corpo[]) {
    if (!this.ligado) return;
    if (!this.iniciado) return this.reiniciar(corpos);
    // (um quadro sem tempo não anda nada)
    if (!(dt > 1e-5)) return;
    this.root.updateMatrixWorld(true);
    this.Gant.set(this.G);
    this.alvos();
    const n = this.molde.n;
    const s = this.escala();
    // o pano vai junto quando a pessoa anda ou vira (a raiz), sem ficar para trás
    const rel = new THREE.Matrix4().multiplyMatrices(this.root.matrixWorld, this.raiz.clone().invert());
    this.raiz.copy(this.root.matrixWorld);
    const e = rel.elements;
    const andou = Math.abs(e[12]) + Math.abs(e[13]) + Math.abs(e[14]) + Math.abs(e[0] - 1) + Math.abs(e[5] - 1) + Math.abs(e[10] - 1);
    if (andou > 0.5) return this.reiniciar(corpos);
    if (andou > 1e-7) {
      M3.setFromMatrix4(rel);
      // (a última posição fora dos móveis fica onde estava: levada junto, ela podia ir para dentro da cadeira)
      for (const arr of [this.x, this.xp, this.Gant]) for (let i = 0; i < n; i++) A.fromArray(arr, i * 3).applyMatrix4(rel).toArray(arr, i * 3);
      for (let i = 0; i < n; i++) A.fromArray(this.v, i * 3).applyMatrix3(M3).toArray(this.v, i * 3);
    }
    // parado? (a pose e o pano sem mexer)
    let mexe = 0;
    for (let i = 0; i < n * 3; i++) mexe = Math.max(mexe, Math.abs(this.G[i] - this.Gant[i]));
    if (this.congelado) {
      if (mexe < 0.001 * s) return;
      this.congelado = false;
      this.quieto = 0;
    }
    dt = Math.min(dt, 1 / 30);
    const h = dt / SUB;
    // (o pano não fica mais curto que o esqueleto deixa: onde a pose estica a saia, a aresta vale o que a pose diz)
    const { arestas, L0 } = this.molde, G = this.G;
    for (let e = 0; e < L0.length; e++) {
      const a = arestas[e * 2] * 3, b = arestas[e * 2 + 1] * 3;
      this.Lg[e] = Math.max(L0[e] * s, Math.hypot(G[a] - G[b], G[a + 1] - G[b + 1], G[a + 2] - G[b + 2]));
    }
    let vmax = 0;
    const perto = this.perto(corpos);
    const caps = this.capsulas();
    for (let sub = 0; sub < SUB; sub++) vmax = Math.max(vmax, this.sub(h, (sub + 1) / SUB, perto, caps));
    this.normais();
    this.enviar();
    this.quieto = mexe < 0.0005 * s && vmax < 0.01 ? this.quieto + dt : 0;
    if (this.quieto > 0.6) this.congelado = true;
  }

  /** os móveis que a saia pode tocar (pelas caixas) */
  private perto(corpos: Corpo[]): Corpo[] {
    const caixa = new THREE.Box3();
    const G = this.G;
    for (let i = 0; i < this.molde.n; i++) caixa.expandByPoint(A.fromArray(G, i * 3));
    caixa.expandByScalar(0.35);
    return corpos.filter((c) => c.caixa.intersectsBox(caixa));
  }

  /** as pernas: [a, b, raio] no mundo */
  private capsulas(): [THREE.Vector3, THREE.Vector3, number][] {
    const sk = this.mesh.skeleton, s = this.escala();
    return PERNAS.map(([a, b], i) => {
      const pa = sk.getBoneByName(a)!.getWorldPosition(new THREE.Vector3());
      const pb = sk.getBoneByName(b)!.getWorldPosition(new THREE.Vector3());
      return [pa, pb, this.molde.raios[i] * s];
    });
  }

  /** um passo de `h` segundos; `k`: quanto do quadro já foi (a pose vai da anterior para a nova) */
  private sub(h: number, k: number, corpos: Corpo[], caps: [THREE.Vector3, THREE.Vector3, number][]) {
    const { n, livre, arestas } = this.molde;
    const x = this.x, xp = this.xp, v = this.v, G = this.G, Ga = this.Gant, Lg = this.Lg;
    const g = GRAVIDADE * h * h;
    const f60 = h * 60;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const gx = Ga[o] + (G[o] - Ga[o]) * k, gy = Ga[o + 1] + (G[o + 1] - Ga[o + 1]) * k, gz = Ga[o + 2] + (G[o + 2] - Ga[o + 2]) * k;
      const f = livre[i];
      xp[o] = x[o];
      xp[o + 1] = x[o + 1];
      xp[o + 2] = x[o + 2];
      if (f <= 0) {
        x[o] = gx;
        x[o + 1] = gy;
        x[o + 2] = gz;
        continue;
      }
      x[o] += v[o] * h * AR;
      x[o + 1] += v[o + 1] * h * AR - g * f;
      x[o + 2] += v[o + 2] * h * AR;
      const puxa = 1 - Math.pow(1 - THREE.MathUtils.lerp(PUXA_PRESA, PUXA_SOLTA, Math.sqrt(f)), f60);
      x[o] += (gx - x[o]) * puxa;
      x[o + 1] += (gy - x[o + 1]) * puxa;
      x[o + 2] += (gz - x[o + 2]) * puxa;
    }
    const ne = Lg.length;
    for (let volta = 0; volta < VOLTAS; volta++) {
      // o pano não estica (e franze só até 70%)
      for (let e = 0; e < ne; e++) {
        const a = arestas[e * 2], b = arestas[e * 2 + 1];
        const wa = livre[a] > 0 ? 1 : 0, wb = livre[b] > 0 ? 1 : 0;
        if (!wa && !wb) continue;
        const oa = a * 3, ob = b * 3;
        const dx = x[ob] - x[oa], dy = x[ob + 1] - x[oa + 1], dz = x[ob + 2] - x[oa + 2];
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        const l0 = Lg[e];
        let c = 0;
        if (l > l0) c = (l - l0) / l;
        else if (l < 0.7 * l0) c = (l - 0.7 * l0) / l;
        else continue;
        const ka = (wa / (wa + wb)) * c, kb = (wb / (wa + wb)) * c;
        x[oa] += dx * ka;
        x[oa + 1] += dy * ka;
        x[oa + 2] += dz * ka;
        x[ob] -= dx * kb;
        x[ob + 1] -= dy * kb;
        x[ob + 2] -= dz * kb;
      }
      // as pernas por dentro
      for (const [pa, pb, r] of caps) {
        const abx = pb.x - pa.x, aby = pb.y - pa.y, abz = pb.z - pa.z;
        const l2 = abx * abx + aby * aby + abz * abz || 1;
        for (let i = 0; i < n; i++) {
          if (livre[i] <= 0) continue;
          const o = i * 3;
          const t = Math.min(1, Math.max(0, ((x[o] - pa.x) * abx + (x[o + 1] - pa.y) * aby + (x[o + 2] - pa.z) * abz) / l2));
          const qx = x[o] - (pa.x + abx * t), qy = x[o + 1] - (pa.y + aby * t), qz = x[o + 2] - (pa.z + abz * t);
          const d2 = qx * qx + qy * qy + qz * qz;
          if (d2 >= r * r || d2 < 1e-12) continue;
          const d = Math.sqrt(d2), m = (r - d) / d;
          x[o] += qx * m;
          x[o + 1] += qy * m;
          x[o + 2] += qz * m;
        }
      }
    }
    // os móveis e o chão (por último: o que vale mais)
    let vmax = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      if (livre[i] <= 0) {
        v[o] = v[o + 1] = v[o + 2] = 0;
        continue;
      }
      let toca = false, preso = false;
      A.fromArray(x, o);
      for (const c of corpos) {
        const b = c.caixa;
        if (A.x < b.min.x || A.y < b.min.y || A.z < b.min.z || A.x > b.max.x || A.y > b.max.y || A.z > b.max.z) continue;
        const d = c.dist(A, N);
        if (d < FOLGA) {
          B.copy(A);
          A.addScaledVector(N, FOLGA - d);
          toca = true;
          // (fundo, onde a distância não diz o lado, continua dentro: sai pelo caminho mais curto ou volta para onde
          // estava fora)
          if (d < -0.008 && c.dist(A) < 0 && !sair(c, B, C.fromArray(this.salvo, o), A)) preso = true;
        }
      }
      if (preso) A.fromArray(this.salvo, o);
      else if (A.y >= FOLGA_CHAO) A.toArray(this.salvo, o);
      if (A.y < FOLGA_CHAO) {
        A.y = FOLGA_CHAO;
        toca = true;
      }
      A.toArray(x, o);
      let vx = (x[o] - xp[o]) / h, vy = (x[o + 1] - xp[o + 1]) / h, vz = (x[o + 2] - xp[o + 2]) / h;
      if (toca) {
        vx *= ATRITO;
        vy *= ATRITO;
        vz *= ATRITO;
      }
      v[o] = vx;
      v[o + 1] = vy;
      v[o + 2] = vz;
      vmax = Math.max(vmax, Math.abs(vx), Math.abs(vy), Math.abs(vz));
    }
    return vmax;
  }

  /** normais das partículas: na pose e no pano */
  private normais() {
    const { tris, n } = this.molde;
    for (const [P, out] of [
      [this.G, this.ng],
      [this.x, this.ns],
    ] as const) {
      out.fill(0);
      for (let t = 0; t < tris.length; t += 3) {
        const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
        A.fromArray(P, a);
        B.fromArray(P, b).sub(A);
        C.fromArray(P, c).sub(A);
        D.crossVectors(B, C);
        for (const q of [a, b, c]) {
          out[q] += D.x;
          out[q + 1] += D.y;
          out[q + 2] += D.z;
        }
      }
      for (let i = 0; i < n; i++) {
        const o = i * 3;
        const l = Math.hypot(out[o], out[o + 1], out[o + 2]) || 1;
        out[o] /= l;
        out[o + 1] /= l;
        out[o + 2] /= l;
      }
    }
  }

  /** o deslocamento e a mudança da normal de cada partícula, no espaço da malha, para a textura */
  private enviar() {
    const n = this.molde.n, D4 = this.dados;
    const inv = new THREE.Matrix3().setFromMatrix4(this.mesh.matrixWorld).invert();
    const invP = this.mesh.matrixWorld.clone().invert();
    const s = Math.cbrt(Math.abs(new THREE.Matrix3().setFromMatrix4(this.mesh.matrixWorld).determinant())) || 1;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      A.set(this.x[o] - this.G[o], this.x[o + 1] - this.G[o + 1], this.x[o + 2] - this.G[o + 2]).applyMatrix3(inv);
      B.set(this.ns[o] - this.ng[o], this.ns[o + 1] - this.ng[o + 1], this.ns[o + 2] - this.ng[o + 2]).applyMatrix3(inv).multiplyScalar(s);
      C.fromArray(this.x, o).applyMatrix4(invP);
      const t = i * 12;
      D4[t] = A.x;
      D4[t + 1] = A.y;
      D4[t + 2] = A.z;
      D4[t + 3] = 1;
      D4[t + 4] = B.x;
      D4[t + 5] = B.y;
      D4[t + 6] = B.z;
      D4[t + 7] = 0;
      D4[t + 8] = C.x;
      D4[t + 9] = C.y;
      D4[t + 10] = C.z;
      D4[t + 11] = 1;
    }
    this.textura.needsUpdate = true;
  }

  /** posição de uma partícula e da pose dela (no mundo), para conferir */
  particula(i: number, out: THREE.Vector3, pose = false) {
    return out.fromArray(pose ? this.G : this.x, i * 3);
  }

  dispose() {
    this.textura.dispose();
  }
}
