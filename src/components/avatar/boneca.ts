/**
 * Os personagens feitos no Meshy, cada um em três qualidades (o mesmo modelo com 10, 30/40 e 100 mil triângulos e
 * texturas de relevo maiores):
 *   - feminino: a boneca vitoriana (public/personagem/boneca-<qualidade>.glb, preparada por scripts/boneca.py). O arquivo
 *     traz o corpo (pele e roupa), o cabelo separado, a nuca refeita (para o cabelo curto) e as orelhas de elfo, todos
 *     com as mesmas deformações do editor (busto, cintura, quadril, coxas) como shape keys;
 *   - masculino: o boneco (public/personagem/boneco-<qualidade>.glb, preparado por scripts/boneco.py), uma malha só,
 *     com o cabelo marcado por vértice (atributo _HAIR) e as deformações dos braços e das orelhas de elfo.
 * Aqui:
 *   - as deformações são somadas na CPU e as normais recalculadas juntando os vértices repetidos nas costuras da
 *     textura (sem isso cada ilha da textura ganharia uma quina de luz);
 *   - o cabelo é cortado no shader pela altura de cada pixel na pose neutra (tamanho do cabelo, só na boneca), com as
 *     pontas desencontradas, e recolorido a partir do brilho da textura (a cor da textura, loiro na boneca e preto no
 *     boneco, fica como está; no boneco, só os pontos marcados que têm cara de cabelo, e a sobrancelha);
 *   - a íris (azul na boneca, cinza no boneco) é recolorida pela cor escolhida, só perto dos olhos;
 *   - monólidos: a pálpebra de cima é desenhada mais baixa e sem o vinco, por cima da textura, a partir das curvas dos
 *     cílios medidas no preparo (a textura dos olhos é pequena: desenhada no shader, sai lisa em qualquer zoom).
 * Coordenadas do glTF: metros, y para cima, rosto para +z, pés em y = 0.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { avatarWeights, type Avatar } from "@/lib/avatar";
import { BONECA_URLS } from "./boneca-arquivo";
import { BONECO_URLS } from "./boneco-arquivo";
import { NOITE_URLS } from "./noite-arquivo";
import { HAIR_RGB } from "./hair";

/** um móvel que a pele não atravessa (sala 3D: src/components/sala3d/solido.ts) */
export interface SolidoPele {
  readonly solido: { readonly min: THREE.Vector3; readonly cel: number; readonly nx: number; readonly ny: number; readonly nz: number; textura(): THREE.Data3DTexture };
  /** do mundo para o espaço do modelo, e a matriz das normais */
  readonly inv: THREE.Matrix4;
  readonly lin: THREE.Matrix3;
}

/** dados que o script de preparo grava em `extras` do nó "corpo" */
interface Extras {
  altura: number;
  /**
   * olhos: centro (x, y, z), raio da região da íris, brilho médio da íris na textura (linear), a cor dela ("azul" na
   * boneca, o padrão; "cinza" no boneco, cinza puxando para o verde) e as pálpebras
   */
  olhos?: { centros: [number, number, number][]; raio: number; brilho: number; iris?: "azul" | "cinza"; palpebras?: Lid[] };
  /**
   * cabelo: brilho e cor medianos na textura (linear), os cortes de cada tamanho (-1: não corta), a opção de cor que é
   * a da textura (padrão 0, loiro) e a curva do brilho ao recolorir: expoente (padrão 1,15) e joelho (> 0 amacia os
   * reflexos: um cabelo preto tem reflexos muitas vezes mais claros que ele)
   */
  cabelo?: { brilho: number; cor?: [number, number, number]; cortes: number[]; original?: number; expoente?: number; joelho?: number };
}

/**
 * Pálpebra de cima de um olho, no plano do rosto a partir do centro da íris (s para fora do rosto, t para cima, em
 * metros): parábolas t = a s² + b s + c da linha de baixo e da de cima dos cílios, entre s[0] e s[1]; quanto a pálpebra
 * desce no meio, a altura do vinco acima dos cílios e as cores (lineares) dos cílios e da pele.
 */
interface Lid {
  s: [number, number];
  baixo: [number, number, number];
  cima: [number, number, number];
  desce: number;
  vinco: number;
  cilios: [number, number, number];
  pele: [number, number, number];
}

const loading = new Map<string, Promise<THREE.Group>>();

/** os modelos: f, a boneca; m, o boneco; n, o visual Noite de gala (feminino) */
export type DollKind = "f" | "m" | "n";
const URLS: Record<DollKind, readonly string[]> = { f: BONECA_URLS, m: BONECO_URLS, n: NOITE_URLS };

/** o arquivo de um modelo numa qualidade (0 baixa, 1 média, 2 alta), baixado uma vez só */
export function loadDoll(kind: DollKind, quality: number): Promise<THREE.Group> {
  const urls = URLS[kind];
  const q = Math.max(0, Math.min(urls.length - 1, Math.round(quality) || 0));
  const key = `${kind}${q}`;
  let p = loading.get(key);
  if (!p) {
    p = new GLTFLoader().loadAsync(urls[q]).then((g) => g.scene);
    p.catch(() => loading.delete(key));
    loading.set(key, p);
  }
  return p;
}

/** Uma das malhas do arquivo: posições neutras, deformações e as normais calculadas sobre os vértices soldados. */
class Part {
  readonly rest: Float32Array;
  readonly pos: Float32Array;
  private targets: { name: string; d: Float32Array }[] = [];
  /** grupo (vértice soldado) de cada vértice */
  private weld: Uint32Array;
  private groups: number;
  private acc: Float32Array;

  constructor(readonly mesh: THREE.Mesh) {
    const g = mesh.geometry;
    const p = g.attributes.position as THREE.BufferAttribute;
    this.rest = Float32Array.from(p.array as ArrayLike<number>);
    this.pos = new Float32Array(this.rest);
    const morph = g.morphAttributes.position ?? [];
    const names = Object.entries(mesh.morphTargetDictionary ?? {});
    for (const [name, i] of names) this.targets.push({ name, d: Float32Array.from(morph[i].array as ArrayLike<number>) });
    // (a deformação é feita aqui, não na placa de vídeo)
    g.morphAttributes = {};
    g.morphTargetsRelative = false;
    mesh.morphTargetInfluences = undefined;
    mesh.morphTargetDictionary = undefined;
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute("rest", new THREE.BufferAttribute(this.rest, 3));
    if (!g.attributes.normal) g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(this.pos.length), 3));
    // vértices na mesma posição (costuras da textura) dividem a normal
    const n = this.rest.length / 3;
    this.weld = new Uint32Array(n);
    const seen = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const k = `${this.rest[i * 3]},${this.rest[i * 3 + 1]},${this.rest[i * 3 + 2]}`;
      let id = seen.get(k);
      if (id === undefined) seen.set(k, (id = seen.size));
      this.weld[i] = id;
    }
    this.groups = seen.size;
    this.acc = new Float32Array(this.groups * 3);
  }

  update(weights: Record<string, number>) {
    const P = this.pos;
    P.set(this.rest);
    for (const { name, d } of this.targets) {
      const w = weights[name];
      if (!w) continue;
      for (let i = 0; i < P.length; i++) P[i] += d[i] * w;
    }
    const g = this.mesh.geometry;
    g.attributes.position.needsUpdate = true;
    this.normals();
    g.computeBoundingSphere();
  }

  private normals() {
    const P = this.pos, W = this.weld, A = this.acc;
    A.fill(0);
    const idx = this.mesh.geometry.index!.array;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const v of [idx[t], idx[t + 1], idx[t + 2]]) {
        const k = W[v] * 3;
        A[k] += nx;
        A[k + 1] += ny;
        A[k + 2] += nz;
      }
    }
    const N = this.mesh.geometry.attributes.normal as THREE.BufferAttribute;
    const out = N.array as Float32Array;
    for (let i = 0; i < W.length; i++) {
      const k = W[i] * 3;
      const l = Math.hypot(A[k], A[k + 1], A[k + 2]) || 1;
      out[i * 3] = A[k] / l;
      out[i * 3 + 1] = A[k + 1] / l;
      out[i * 3 + 2] = A[k + 2] / l;
    }
    N.needsUpdate = true;
  }
}

const lin = (hex: number) => new THREE.Color(hex);

/** cor do cabelo de cada opção (a da textura fica como está: loiro na boneca, preto no boneco) */
const HAIR_TINT = HAIR_RGB.map((h) => lin(h));

/** pontas desencontradas e a linha do corte um pouco mais baixa nas costas (rest: posição neutra) */
const CUT_GLSL = /* glsl */ `
uniform float uCut;
varying vec3 vRest;
float cutLine(vec3 p) {
  float a = atan(p.x, p.z);
  float jag = 0.5 * sin(a * 23.0 + p.y * 40.0) + 0.3 * sin(a * 47.0 + 1.3) + 0.2 * sin(a * 9.0 + 0.5);
  float back = smoothstep(0.02, -0.08, p.z);
  return uCut - 0.035 * back + 0.012 * jag;
}
`;

/** quanto do vértice segue os ossos de uBraco (só no personagem com esqueleto, na sala 3D) */
const BRACO_GLSL = /* glsl */ `
vBraco = 0.0;
vSemMao = vec2(0.0);
#ifdef USE_SKINNING
for (int k = 0; k < 4; k++) {
  if (any(equal(vec4(skinIndex[k]), uBraco))) vBraco += skinWeight[k];
  vSemMao += skinWeight[k] * vec2(equal(vec2(skinIndex[k]), uSemMao));
}
#endif`;

/**
 * Pronação e supinação (sala 3D): o giro da mão em volta do antebraço, em relação à posição neutra (uTwAng, um por
 * braço), é repartido ao longo do antebraço como o rádio girando em volta da ulna: os vértices presos no osso do
 * antebraço (uTwOsso) giram em volta da linha do cotovelo (uTwE) ao pulso (direção uTwA, comprimento uTwL) o tanto que
 * estão perto do pulso. No pulso o antebraço gira o mesmo que a mão e no cotovelo nada: sem isso, com a mão virada, a
 * pele do pulso (metade de cada osso) afinava como um papel de bala.
 */
const TORCAO_DECL = /* glsl */ `
uniform vec2 uTwOsso;
uniform vec3 uTwE[2], uTwA[2];
uniform float uTwL[2], uTwAng[2];
mat4 twistM(vec3 p, vec3 a, float ang) {
  float c = cos(ang), s = sin(ang), t = 1.0 - c;
  mat3 R = mat3(
    t * a.x * a.x + c, t * a.x * a.y + s * a.z, t * a.x * a.z - s * a.y,
    t * a.x * a.y - s * a.z, t * a.y * a.y + c, t * a.y * a.z + s * a.x,
    t * a.x * a.z + s * a.y, t * a.y * a.z - s * a.x, t * a.z * a.z + c);
  return mat4(vec4(R[0], 0.0), vec4(R[1], 0.0), vec4(R[2], 0.0), vec4(p - R * p, 1.0));
}`;
const TORCAO_GLSL = /* glsl */ `
#ifdef USE_SKINNING
for (int i = 0; i < 2; i++) {
  if (uTwOsso[i] < 0.0 || abs(uTwAng[i]) < 1e-4) continue;
  float twS = clamp(dot(position - uTwE[i], uTwA[i]) / uTwL[i], 0.0, 1.0);
  // (o giro em volta do antebraço no espaço em que os ossos recebem o vértice: o do bindMatrix, que só gira e anda;
  // o bindMatrixInverse do three não é o inverso dele, é o do mundo da malha)
  vec3 twE = (bindMatrix * vec4(uTwE[i], 1.0)).xyz;
  vec3 twA = normalize(mat3(bindMatrix) * uTwA[i]);
  mat4 twT = twistM(twE, twA, uTwAng[i] * twS);
  if (abs(skinIndex.x - uTwOsso[i]) < 0.5) boneMatX = boneMatX * twT;
  if (abs(skinIndex.y - uTwOsso[i]) < 0.5) boneMatY = boneMatY * twT;
  if (abs(skinIndex.z - uTwOsso[i]) < 0.5) boneMatZ = boneMatZ * twT;
  if (abs(skinIndex.w - uTwOsso[i]) < 0.5) boneMatW = boneMatW * twT;
}
#endif`;

/**
 * Respiração (sala 3D): com o peito cheio (uResp de 0 a 1), o tórax (os vértices dos ossos uRespOssos.x, o alto das
 * costas, e uRespOssos.y, o meio) cresce em volta do eixo do tronco (uRespC, na posição neutra): mais para a frente
 * (o esterno vai para a frente e para cima), um pouco para os lados e quase nada para trás (as costas ficam na
 * cadeira); a barriga (uRespOssos.z e parte do meio) vai para a frente. Uns milímetros: é a respiração calma.
 */
const RESPIRA_DECL = /* glsl */ `
uniform float uResp, uRespK;
uniform vec3 uRespOssos, uRespC;`;
const RESPIRA_GLSL = /* glsl */ `
#ifdef USE_SKINNING
if (uResp > 0.0) {
  float rPeito = 0.0, rBarriga = 0.0;
  for (int k = 0; k < 4; k++) {
    float rI = skinIndex[k], rW = skinWeight[k];
    if (abs(rI - uRespOssos.x) < 0.5) rPeito += rW;
    else if (abs(rI - uRespOssos.y) < 0.5) {
      rPeito += 0.6 * rW;
      rBarriga += 0.4 * rW;
    } else if (abs(rI - uRespOssos.z) < 0.5) rBarriga += rW;
  }
  vec3 rr = transformed - uRespC;
  float rFrente = max(rr.z, 0.0), rTras = min(rr.z, 0.0);
  vec3 rD = vec3(rr.x * 0.009, 0.0012 * uRespK, rFrente * 0.022 + rTras * 0.003) * rPeito
    + vec3(rr.x * 0.004, 0.0, rFrente * 0.025) * rBarriga;
  transformed += rD * uResp;
}
#endif`;

/**
 * A pele e a roupa não entram nos móveis (sala 3D): os sólidos (até 6: a mesa, a cadeira e os livros de quem senta)
 * são campos de distância com sinal em texturas 3D (uSolA, uSolB, uSolC: um por modelo; uSolMin e uSolTam, a grade no
 * espaço do modelo; uSolCel, a célula). Cada um leva do mundo para o espaço do modelo (uSolInv), e uSolLin é a matriz
 * das normais (a escala pode mudar por eixo). Depois do esqueleto e do pano, o vértice que fica dentro de um sólido (ou
 * a menos de uSolFolga dele) sai pela direção em que a distância cresce: o pano encosta na madeira, a coxa no assento.
 * E nada fica abaixo do chão (uChao).
 */
const SOLIDO_DECL = /* glsl */ `
uniform highp sampler3D uSolA, uSolB, uSolC;
uniform float uSolT[6];
uniform mat4 uSolInv[6];
uniform mat3 uSolLin[6];
uniform vec3 uSolMin[3], uSolTam[3];
uniform float uSolCel[3];
uniform float uSolFolga, uChao;
float solD(int k, vec3 q) {
  if (k == 0) return textureLod(uSolA, q, 0.0).r;
  if (k == 1) return textureLod(uSolB, q, 0.0).r;
  return textureLod(uSolC, q, 0.0).r;
}
// a distância (no espaço do modelo) do ponto w do mundo ao sólido i, de modelo k (fora da grade: longe)
float solDe(int i, int k, vec3 w) {
  vec3 q = ((uSolInv[i] * vec4(w, 1.0)).xyz - uSolMin[k]) / uSolTam[k];
  if (any(lessThan(q, vec3(0.0))) || any(greaterThan(q, vec3(1.0)))) return 1.0;
  return solD(k, q);
}`;
const SOLIDO_GLSL = /* glsl */ `
#ifdef USE_SKINNING
{
  vec3 solW = (modelMatrix * vec4(transformed, 1.0)).xyz;
  // (o pano: onde as partículas dele estão, fora dos móveis. No meio de uma tábua fina a distância não diz para que
  // lado sair, e mais fundo que a metade dela, ela manda sair do outro lado: o vértice vai para junto delas)
  bool solPano = uPanoOn > 0.5 && panoW.x > 0.0;
  vec3 solCola = solPano ? (modelMatrix * vec4(panoMix(2.0), 1.0)).xyz : vec3(0.0);
  vec3 solUma = solPano ? (modelMatrix * vec4(panoTex(panoI.x, 2.0).xyz, 1.0)).xyz : vec3(0.0);
  bool solMexeu = false;
  for (int i = 0; i < 6; i++) {
    if (uSolT[i] < 0.5) continue;
    int k = int(uSolT[i] + 0.5) - 1;
    vec3 solQ = ((uSolInv[i] * vec4(solW, 1.0)).xyz - uSolMin[k]) / uSolTam[k];
    if (any(lessThan(solQ, vec3(0.0))) || any(greaterThan(solQ, vec3(1.0)))) continue;
    float d = solD(k, solQ);
    if (d > 0.03) continue;
    vec3 e = vec3(uSolCel[k]) / uSolTam[k];
    vec3 g = vec3(
      solD(k, solQ + vec3(e.x, 0.0, 0.0)) - solD(k, solQ - vec3(e.x, 0.0, 0.0)),
      solD(k, solQ + vec3(0.0, e.y, 0.0)) - solD(k, solQ - vec3(0.0, e.y, 0.0)),
      solD(k, solQ + vec3(0.0, 0.0, e.z)) - solD(k, solQ - vec3(0.0, 0.0, e.z)));
    float gl = length(g);
    vec3 nw = uSolLin[i] * (g / max(gl, 1e-9));
    float sl = length(nw);
    float dw = d / max(sl, 1e-9);
    if (dw >= uSolFolga) continue;
    vec3 sai = solW + nw * ((uSolFolga - dw) / max(sl, 1e-9));
    // (o pano: se a saída fica do outro lado da tábua, longe das partículas, ou não há saída, vai para junto delas; na
    // quina, a média delas pode cair dentro: então para junto da mais perto)
    vec3 alvo = solDe(i, k, solCola) > 0.0 ? solCola : solUma;
    bool cola = solPano && solDe(i, k, alvo) > 0.0 && (gl < 1.2 * uSolCel[k] || solDe(i, k, 0.5 * (sai + alvo)) < 0.0);
    if (cola) solW = alvo;
    else if (gl < 1e-6) continue;
    else solW = sai;
    solMexeu = true;
  }
  // e o chão (na sala, y = uChao no mundo)
  if (solW.y < uChao + 0.001) {
    solW.y = uChao + 0.001;
    solMexeu = true;
  }
  if (solMexeu) transformed = (inverse(modelMatrix) * vec4(solW, 1.0)).xyz;
}
#endif`;

/**
 * O pano da saia: cada vértice anda o que as 3 partículas mais perto andaram (panoI, panoW: quais e quanto; peso 0,
 * não é da saia) e a normal gira junto. A textura uPano tem, por partícula, o deslocamento e a mudança da normal (no
 * espaço da malha, depois do esqueleto).
 */
const PANO_GLSL = /* glsl */ `
uniform highp sampler2D uPano;
uniform float uPanoOn;
attribute vec3 panoI;
attribute vec3 panoW;
vec4 panoTex(float i, float o) {
  float k = max(i, 0.0) * 3.0 + o;
  return texelFetch(uPano, ivec2(int(mod(k, 1024.0)), int(k / 1024.0)), 0);
}
vec3 panoMix(float o) {
  return panoW.x * panoTex(panoI.x, o).xyz + panoW.y * panoTex(panoI.y, o).xyz + panoW.z * panoTex(panoI.z, o).xyz;
}`;
const PANO_NORMAL_GLSL = /* glsl */ `
#ifdef USE_SKINNING
if (uPanoOn > 0.5 && panoW.x > 0.0) objectNormal = normalize(objectNormal) + panoMix(1.0);
#endif`;
const PANO_POS_GLSL = /* glsl */ `
#ifdef USE_SKINNING
if (uPanoOn > 0.5 && panoW.x > 0.0) transformed += panoMix(0.0);
#endif`;

/**
 * Onde recolorir o cabelo do boneco (o cabelo está na mesma malha do corpo). vHair: 1 nas faces do cabelo (todas: as
 * pontas das mechas têm a cor da pele pintada nelas), 0,5 em volta dele, onde só os pontos com cara de cabelo (escuros,
 * ou cinzentos e não claros; a pele puxa para o rosa e é clara) mudam. Menos nos olhos (cílios e a pele deles,
 * na superfície do rosto: as mechas da franja passam na frente); mais a sobrancelha, o escuro logo acima dos cílios. Os
 * cílios e a sobrancelha vêm das pálpebras medidas (uLidS, uLidHigh). h: hsv do ponto.
 */
const HAIR_MASK_GLSL = /* glsl */ `
float hairMask(vec3 h, vec3 p) {
  int i = eyeOf(p);
  vec3 st = eyeST(p, i);
  vec4 S = uLidS[i];
  float lt = dot(uLidHigh[i], vec3(st.x * st.x, st.x, 1.0));
  float face = (1.0 - smoothstep(0.005, 0.009, st.z)) * smoothstep(-0.03, -0.022, st.z);
  float eye = smoothstep(S.x - 0.006, S.x - 0.002, st.x) * (1.0 - smoothstep(S.y + 0.001, S.y + 0.004, st.x))
    * smoothstep(-0.016, -0.012, st.y) * (1.0 - smoothstep(lt + 0.001, lt + 0.0025, st.y));
  float brow = smoothstep(S.x - 0.014, S.x - 0.009, st.x) * (1.0 - smoothstep(S.y + 0.01, S.y + 0.015, st.x))
    * smoothstep(lt + 0.0025, lt + 0.0035, st.y) * (1.0 - smoothstep(lt + 0.017, lt + 0.022, st.y));
  float dark = 1.0 - smoothstep(0.22, 0.36, h.z);
  float gray = (1.0 - smoothstep(0.12, 0.2, h.y)) * (1.0 - smoothstep(0.66, 0.8, h.z));
  float hair = max(smoothstep(0.75, 0.95, vHair), smoothstep(0.2, 0.45, vHair) * max(dark, gray));
  return max(hair * (1.0 - eye * face), brow * dark);
}
`;

export class DollModel {
  readonly group = new THREE.Group();
  bodyHeight = 1.7;
  eyeLevel = 1.53;
  private parts: Part[] = [];
  private extras: Extras;
  private uni = {
    uCut: { value: -1 },
    /** primeira pessoa: some tudo acima desta altura (posição neutra; -1, nada) */
    uTopo: { value: -1 },
    /** e o que fica mesmo acima dela: os vértices desses ossos (antebraços e mãos; índices do esqueleto) */
    uBraco: { value: new THREE.Vector4(-1, -1, -1, -1) },
    /**
     * mãos trocadas por outra malha (num gesto, segurando as cartas): os vértices desses dois ossos somem, só do lado
     * de fora do plano de cada um em uMaoPlano (na posição neutra: normal em xyz, distância em w; o punho e a pulseira,
     * antes dele, ficam)
     */
    uSemMao: { value: new THREE.Vector2(-1, -1) },
    /** o giro da mão repartido pelo antebraço (TORCAO_GLSL) */
    uTwOsso: { value: new THREE.Vector2(-1, -1) },
    uTwE: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uTwA: { value: [new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -1, 0)] },
    uTwL: { value: [1, 1] },
    uTwAng: { value: [0, 0] },
    /** a respiração (RESPIRA_GLSL) */
    uResp: { value: 0 },
    uRespK: { value: 1 },
    uRespOssos: { value: new THREE.Vector3(-1, -1, -1) },
    uRespC: { value: new THREE.Vector3() },
    uMaoPlano: { value: [new THREE.Vector4(0, 0, 0, -1), new THREE.Vector4(0, 0, 0, -1)] },
    /** o pano da saia (sala 3D, src/components/sala3d/pano.ts): 3 texels por partícula, o deslocamento, a normal e onde ela está */
    uPano: { value: null as THREE.Texture | null },
    uPanoOn: { value: 0 },
    /** os móveis sólidos (sala 3D): veja SOLIDO_GLSL */
    uSolA: { value: null as THREE.Data3DTexture | null },
    uSolB: { value: null as THREE.Data3DTexture | null },
    uSolC: { value: null as THREE.Data3DTexture | null },
    uSolT: { value: [0, 0, 0, 0, 0, 0] },
    uSolInv: { value: Array.from({ length: 6 }, () => new THREE.Matrix4()) },
    uSolLin: { value: Array.from({ length: 6 }, () => new THREE.Matrix3()) },
    uSolMin: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
    uSolTam: { value: [new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1)] },
    uSolCel: { value: [1, 1, 1] },
    uSolFolga: { value: 0.003 },
    /** o chão (no mundo): nada fica abaixo dele; bem embaixo, nenhum */
    uChao: { value: -1e6 },
    uHair: { value: new THREE.Color() },
    uHairMix: { value: 0 },
    uHairLum: { value: 0.3 },
    uHairGamma: { value: 1.15 },
    uHairKnee: { value: 0 },
    uHairBase: { value: new THREE.Color(0.5, 0.35, 0.15) },
    uHairline: { value: 9 },
    uIris: { value: new THREE.Color() },
    uIrisLum: { value: 0.1 },
    uEyeL: { value: new THREE.Vector3() },
    uEyeR: { value: new THREE.Vector3() },
    uEyeRad: { value: 0 },
    uMono: { value: 0 },
    // por olho (esquerdo, direito): [s0, s1, desce, vinco], parábolas de baixo e de cima, cor dos cílios e da pele
    uLidS: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    uLidLow: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uLidHigh: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uLidLash: { value: [new THREE.Color(), new THREE.Color()] },
    uLidSkin: { value: [new THREE.Color(), new THREE.Color()] },
  };
  private hairCuts = [-1, -1, -1, -1];
  /** a opção de cor do cabelo que é a da textura */
  private hairOriginal = 0;
  private hasLids = false;
  private grayIris = false;
  private nape: THREE.Object3D | null = null;
  private ears: THREE.Object3D | null = null;
  private mats: THREE.Material[] = [];

  constructor(scene: THREE.Group) {
    // (a cena do arquivo é compartilhada entre os palcos: cada um trabalha numa cópia)
    const root = scene.clone(true);
    root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry = o.geometry.clone();
    });
    const corpo = root.getObjectByName("corpo");
    this.extras = JSON.parse((corpo?.userData.boneca as string | undefined) ?? "{}") as Extras;
    const e = this.extras;
    if (e.olhos) {
      const [l, r] = e.olhos.centros;
      this.uni.uEyeL.value.set(...l);
      this.uni.uEyeR.value.set(...r);
      this.uni.uEyeRad.value = e.olhos.raio;
      this.uni.uIrisLum.value = e.olhos.brilho;
      this.grayIris = e.olhos.iris === "cinza";
      this.eyeLevel = (l[1] + r[1]) / 2;
      const lids = e.olhos.palpebras;
      if (lids?.length === 2) {
        const u = this.uni;
        lids.forEach((d, i) => {
          u.uLidS.value[i].set(d.s[0], d.s[1], d.desce, d.vinco);
          u.uLidLow.value[i].set(...d.baixo);
          u.uLidHigh.value[i].set(...d.cima);
          u.uLidLash.value[i].setRGB(...d.cilios);
          u.uLidSkin.value[i].setRGB(...d.pele);
        });
        this.hasLids = true;
      }
    }
    if (e.cabelo) {
      this.uni.uHairLum.value = e.cabelo.brilho;
      this.hairCuts = e.cabelo.cortes;
      if (e.cabelo.cor) this.uni.uHairBase.value.setRGB(...e.cabelo.cor);
      this.hairOriginal = e.cabelo.original ?? 0;
      if (e.cabelo.expoente) this.uni.uHairGamma.value = e.cabelo.expoente;
      if (e.cabelo.joelho) this.uni.uHairKnee.value = e.cabelo.joelho;
      // (a linha do cabelo na nuca fica na altura do corte curto)
      if (e.cabelo.cortes[0] > 0) this.uni.uHairline.value = e.cabelo.cortes[0];
    }
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      // (o atributo _HAIR do boneco chega como "_hair": renomeado, um nome com _ no começo não vai bem no shader)
      const g = o.geometry as THREE.BufferGeometry;
      if (g.attributes._hair) {
        g.setAttribute("hairw", g.attributes._hair);
        g.deleteAttribute("_hair");
      }
      const part = new Part(o);
      this.parts.push(part);
      o.castShadow = true;
      o.receiveShadow = false;
      const kind = o.name.startsWith("cabelo") ? "hair" : o.name.startsWith("nuca") ? "nape" : o.name.startsWith("orelhas") ? "ears" : "body";
      o.material = this.material(o.material as THREE.MeshStandardMaterial, kind, !!g.attributes.hairw);
      if (kind === "hair") o.customDepthMaterial = this.depth();
    });
    this.nape = root.getObjectByName("nuca") ?? null;
    this.ears = root.getObjectByName("orelhas") ?? null;
    this.group.add(root);
  }

  private material(src: THREE.MeshStandardMaterial, kind: "body" | "hair" | "nape" | "ears", hairAttr = false): THREE.Material {
    const m = src.clone();
    this.mats.push(m);
    // HAIR_ATTR: o cabelo na mesma malha, marcado por vértice (boneco); IRIS_GRAY: a íris cinza da textura (boneco)
    m.defines = { ...m.defines, ...(hairAttr ? { HAIR_ATTR: "" } : {}), ...(this.grayIris ? { IRIS_GRAY: "" } : {}) };
    if (kind === "hair") m.side = THREE.DoubleSide;
    // (o relevo segue a convenção do glTF, com o sinal que o GLTFLoader já acerta: o rosto tem as duas metades
    // espelhadas na textura, e com o verde invertido cada metade pegava a luz de um lado, uma emenda no meio do nariz
    // e da boca)
    // as peças novas (pescoço, orelhas) têm a UV toda num ponto só de pele: sem variação de UV não há relevo a aplicar
    // (as derivadas zeradas davam um chuvisco)
    if (kind === "nape" || kind === "ears") m.normalMap = null;
    // o pescoço refeito vem pintado por vértice (a pele de volta do buraco, esticada para dentro), e em volta dos
    // buracos cobre a pele que existe cada vez mais transparente (o alfa da cor): por cima dela, sem brigar
    if (kind === "nape") {
      m.map = null;
      m.transparent = true;
      m.depthWrite = true;
      m.polygonOffset = true;
      m.polygonOffsetFactor = -1;
      m.polygonOffsetUnits = -4;
    }
    // (o GLTFLoader liga o sombreamento chapado quando o arquivo vem sem normais; elas são calculadas aqui)
    m.flatShading = false;
    const u = this.uni;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader
        .replace(
          "#include <common>",
          `#include <common>\nattribute vec3 rest;\nvarying vec3 vRest;\nuniform vec4 uBraco;\nuniform vec2 uSemMao;\nvarying float vBraco;\nvarying vec2 vSemMao;\n#ifdef HAIR_ATTR\nattribute float hairw;\nvarying float vHair;\n#endif\n${PANO_GLSL}\n${SOLIDO_DECL}\n${TORCAO_DECL}\n${RESPIRA_DECL}`,
        )
        .replace("#include <skinbase_vertex>", `#include <skinbase_vertex>\n${TORCAO_GLSL}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\nvRest = rest;\n${BRACO_GLSL}\n${RESPIRA_GLSL}\n#ifdef HAIR_ATTR\nvHair = hairw;\n#endif`)
        .replace("#include <skinnormal_vertex>", `#include <skinnormal_vertex>\n${PANO_NORMAL_GLSL}`)
        .replace("#include <skinning_vertex>", `#include <skinning_vertex>\n${PANO_POS_GLSL}\n${SOLIDO_GLSL}`);
      let f = sh.fragmentShader.replace(
        "#include <common>",
        `#include <common>
${CUT_GLSL}
uniform vec3 uHair, uHairBase, uIris, uEyeL, uEyeR;
uniform float uTopo;
uniform vec4 uMaoPlano[2];
varying float vBraco;
varying vec2 vSemMao;
uniform float uHairMix, uHairLum, uHairGamma, uHairKnee, uIrisLum, uEyeRad, uMono, uHairline;
uniform vec4 uLidS[2];
uniform vec3 uLidLow[2], uLidHigh[2], uLidLash[2], uLidSkin[2];
const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);
// cabelo recolorido: a cor escolhida com o brilho da textura (os reflexos um pouco menos saturados)
vec3 hairTint(vec3 rgb) {
  float k = pow(dot(rgb, LUM) / uHairLum, uHairGamma);
  if (uHairKnee > 0.0) k = k * (1.0 + uHairKnee) / (k + uHairKnee);
  return mix(uHair * k, vec3(dot(uHair, LUM) * k), 0.25 * smoothstep(1.0, 2.0, k));
}
// o olho do lado de p (0: uEyeL) e p a partir do centro da íris: s para fora, t para cima, d para a frente
int eyeOf(vec3 p) {
  return (p.x > 0.0) == (uEyeL.x > 0.0) ? 0 : 1;
}
vec3 eyeST(vec3 p, int i) {
  vec3 e = i == 0 ? uEyeL : uEyeR;
  return vec3((p.x - e.x) * sign(e.x), p.y - e.y, p.z - e.z);
}
// monólido: pálpebra mais baixa (cílios redesenhados) e pele lisa no lugar do vinco
vec3 monolid(vec3 rgb, vec3 p) {
  int i = (p.x > 0.0) == (uEyeL.x > 0.0) ? 0 : 1;
  vec3 e = i == 0 ? uEyeL : uEyeR;
  vec4 S = uLidS[i];
  float s = (p.x - e.x) * sign(e.x), t = p.y - e.y;
  if (p.z < e.z - 0.02 || s < S.x - 0.006 || s > S.y + 0.005 || t < -0.004 || t > 0.03) return rgb;
  float lb = dot(uLidLow[i], vec3(s * s, s, 1.0));
  float lt = dot(uLidHigh[i], vec3(s * s, s, 1.0));
  float mid = 0.5 * (S.x + S.y), hw = 0.5 * (S.y - S.x);
  float q = (s - mid) / hw;
  float nb = lb - S.z * max(0.0, 1.0 - q * q);
  // cílios um pouco mais grossos para fora, afinando nas pontas
  float th = max(lt - lb, 0.0009) * mix(0.9, 1.25, smoothstep(S.x, S.y, s)) * smoothstep(1.08, 0.8, abs(q));
  float nt = nb + th;
  float aa = fwidth(t) + 1e-5;
  float hx = smoothstep(S.x - 0.005, S.x - 0.001, s) * (1.0 - smoothstep(S.y + 0.001, S.y + 0.004, s));
  // dos cílios novos até os antigos: pele; no vinco, só clareia o que for mais escuro que a pele (sem remendo claro)
  float lid = smoothstep(nt - aa, nt + aa, t) * (1.0 - smoothstep(lt, lt + 0.0012, t)) * hx;
  float fold = smoothstep(lt - 0.0005, lt + 0.0005, t) * (1.0 - smoothstep(lt + S.w - 0.0025, lt + S.w, t)) * hx;
  float lash = smoothstep(nb - aa, nb + aa, t) * (1.0 - smoothstep(nt - aa, nt + aa, t)) * smoothstep(1.06, 0.92, abs(q));
  rgb = mix(rgb, max(rgb, uLidSkin[i]), fold);
  rgb = mix(rgb, uLidSkin[i], lid);
  return mix(rgb, uLidLash[i], lash);
}
vec3 hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
${hairAttr ? `varying float vHair;\n${HAIR_MASK_GLSL}` : ""}`,
      );
      if (kind === "hair") {
        f = f.replace("void main() {", "void main() {\n  if (uCut > 0.0 && vRest.y < cutLine(vRest)) discard;");
      }

      if (kind === "body" || kind === "hair") {
        f = f.replace(
          "#include <map_fragment>",
          kind === "body"
            ? /* glsl */ `
vec4 sampledDiffuseColor = texture2D(map, vMapUv);
diffuseColor *= sampledDiffuseColor;
{
  vec3 base = diffuseColor.rgb;
  vec3 h = hsv(pow(base, vec3(1.0 / 2.2)));
  float lum = dot(base, LUM);
  // íris, perto dos olhos -> a cor escolhida com o mesmo brilho
#ifdef IRIS_GRAY
  // cinza puxando para o verde (a pele puxa para o vermelho), nem preta (cílios, pupila) nem clara (o branco do olho),
  // na superfície do olho (as mechas da franja passam na frente)
  int i = eyeOf(vRest);
  vec3 e = i == 0 ? uEyeL : uEyeR;
  float near = (1.0 - smoothstep(uEyeRad * 0.8, uEyeRad, distance(vRest.xy, e.xy)))
    * (1.0 - smoothstep(0.004, 0.007, vRest.z - e.z)) * smoothstep(-0.014, -0.01, vRest.z - e.z);
  float green = max(smoothstep(0.14, 0.18, h.x) * (1.0 - smoothstep(0.54, 0.58, h.x)), 1.0 - smoothstep(0.015, 0.03, h.y));
  float iris = near * green * smoothstep(0.13, 0.18, h.z) * (1.0 - smoothstep(0.72, 0.8, h.z)) * (1.0 - smoothstep(0.16, 0.22, h.y));
#else
  // azul
  float near = 1.0 - smoothstep(uEyeRad * 0.75, uEyeRad, min(distance(vRest, uEyeL), distance(vRest, uEyeR)));
  float iris = near * smoothstep(0.45, 0.52, h.x) * (1.0 - smoothstep(0.7, 0.76, h.x)) * smoothstep(0.12, 0.3, h.y);
#endif
  diffuseColor.rgb = mix(base, uIris * (lum / uIrisLum), iris);
#ifdef HAIR_ATTR
  diffuseColor.rgb = mix(diffuseColor.rgb, hairTint(base), uHairMix * hairMask(h, vRest) * (1.0 - iris));
#endif
}
if (uMono > 0.5) diffuseColor.rgb = monolid(diffuseColor.rgb, vRest);`
            : /* glsl */ `
vec4 sampledDiffuseColor = texture2D(map, vMapUv);
diffuseColor *= sampledDiffuseColor;
{
  diffuseColor.rgb = mix(diffuseColor.rgb, hairTint(diffuseColor.rgb), uHairMix);
  // o avesso das mechas: no corte é a ponta delas, quase da cor do cabelo (bem escuro virava uma risca marrom); mais
  // para dentro, na sombra
  if (!gl_FrontFacing) diffuseColor.rgb *= uCut > 0.0 ? mix(0.78, 0.45, smoothstep(0.015, 0.07, vRest.y - cutLine(vRest))) : 0.45;
}`,
        );
      }
      if (kind === "nape") {
        // da linha do cabelo para cima (só aparece pelas frestas entre as mechas) é a raiz do cabelo, na sombra
        f = f.replace(
          "#include <color_fragment>",
          `#include <color_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb, mix(uHairBase, uHair, uHairMix) * 0.45, smoothstep(uHairline - 0.03, uHairline + 0.006, vRest.y));`,
        );
      }
      f = f.replace("void main() {", `void main() {\n  if ((uTopo > 0.0 && vRest.y > uTopo && vBraco < 0.5) || (vSemMao.x > 0.5 && dot(vRest, uMaoPlano[0].xyz) > uMaoPlano[0].w) || (vSemMao.y > 0.5 && dot(vRest, uMaoPlano[1].xyz) > uMaoPlano[1].w)) discard;`);
      sh.fragmentShader = f;
    };
    m.customProgramCacheKey = () => `boneca-${kind}${hairAttr ? "-cabelo" : ""}${this.grayIris ? "-cinza" : ""}`;
    return m;
  }

  /** sombra do cabelo: com o mesmo corte */
  private depth(): THREE.Material {
    const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    this.mats.push(d);
    d.onBeforeCompile = (sh) => {
      sh.uniforms.uCut = this.uni.uCut;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec3 rest;\nvarying vec3 vRest;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = rest;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", `#include <common>\n${CUT_GLSL}`)
        .replace("void main() {", "void main() {\n  if (uCut > 0.0 && vRest.y < cutLine(vRest)) discard;");
    };
    d.customProgramCacheKey = () => "boneca-hair-depth";
    return d;
  }

  update(a: Avatar) {
    const w = avatarWeights(a);
    let top = 0;
    for (const p of this.parts) {
      p.update(w);
      for (let i = 1; i < p.pos.length; i += 3) top = Math.max(top, p.pos[i]);
    }
    this.bodyHeight = top;
    const u = this.uni;
    const cut = this.hairCuts[a.hairLength] ?? -1;
    u.uCut.value = cut;
    if (this.nape) this.nape.visible = cut > 0;
    if (this.ears) this.ears.visible = a.elf;
    u.uHairMix.value = a.hairColor === this.hairOriginal ? 0 : 1;
    u.uHair.value.copy(HAIR_TINT[a.hairColor] ?? HAIR_TINT[0]);
    u.uIris.value.setRGB(a.iris[0] / 255, a.iris[1] / 255, a.iris[2] / 255, THREE.SRGBColorSpace);
    u.uMono.value = a.monolid && this.hasLids ? 1 : 0;
  }

  /** primeira pessoa: esconde a cabeça (tudo acima de `y`, na altura do modelo sem escala; `null` volta tudo) */
  semCabeca(y: number | null, bracos: number[] = []) {
    this.uni.uTopo.value = y ?? -1;
    this.uni.uBraco.value.set(bracos[0] ?? -1, bracos[1] ?? -1, bracos[2] ?? -1, bracos[3] ?? -1);
  }

  /**
   * troca as mãos desses ossos (índices do esqueleto; até duas) por outra malha: as do modelo somem, só o que fica do
   * lado de fora do plano de cada uma (na posição neutra: normal e distância); `[]` volta
   */
  semMao(maos: { osso: number; plano: THREE.Plane }[]) {
    const [a, b] = maos;
    this.uni.uSemMao.value.set(a?.osso ?? -1, b?.osso ?? -1);
    this.uni.uMaoPlano.value.forEach((v, i) => {
      const p = maos[i]?.plano;
      if (p) v.set(p.normal.x, p.normal.y, p.normal.z, -p.constant);
      else v.set(0, 0, 0, -1);
    });
  }

  /**
   * o antebraço de cada lado (sala 3D) na posição neutra: o osso, o cotovelo, a direção até o pulso e o comprimento
   * (para repartir o giro da mão ao longo dele, `torcaoAng`)
   */
  torcao(lados: { osso: number; e: THREE.Vector3; a: THREE.Vector3; l: number }[]) {
    const u = this.uni;
    lados.slice(0, 2).forEach((x, i) => {
      if (i === 0) u.uTwOsso.value.x = x.osso;
      else u.uTwOsso.value.y = x.osso;
      u.uTwE.value[i].copy(x.e);
      u.uTwA.value[i].copy(x.a);
      u.uTwL.value[i] = Math.max(1e-4, x.l);
    });
  }

  /** o giro da mão em volta do antebraço agora (rad, em relação à posição neutra), na esquerda e na direita */
  torcaoAng(l: number, r: number) {
    this.uni.uTwAng.value[0] = l;
    this.uni.uTwAng.value[1] = r;
  }

  /**
   * a respiração (sala 3D): os ossos do alto das costas, do meio e de baixo (o peito, o peito e a barriga, a barriga),
   * o eixo do tronco (na posição neutra) e a escala do modelo (1 para 1,7 m)
   */
  respiracao(ossos: number[], centro: THREE.Vector3, k: number) {
    this.uni.uRespOssos.value.set(ossos[0] ?? -1, ossos[1] ?? -1, ossos[2] ?? -1);
    this.uni.uRespC.value.copy(centro);
    this.uni.uRespK.value = k;
  }

  /** o quanto o peito está cheio agora (0 a 1) */
  respirar(b: number) {
    this.uni.uResp.value = b;
  }

  /** liga o pano da saia (a textura dele) ou desliga (`null`: a saia segue o esqueleto) */
  pano(tex: THREE.Texture | null) {
    this.uni.uPano.value = tex;
    this.uni.uPanoOn.value = tex ? 1 : 0;
  }

  /**
   * os móveis que a pele e a roupa não atravessam (até 6; os primeiros valem): cada um com o campo do modelo dele (até 3
   * modelos diferentes) e as matrizes do mundo para o modelo (`inv`) e das normais (`lin`); `[]`, nenhum
   */
  solidos(lista: readonly SolidoPele[]) {
    const u = this.uni;
    const campos: SolidoPele["solido"][] = [];
    for (let i = 0; i < 6; i++) {
      const c = lista[i];
      let k = c ? campos.indexOf(c.solido) : -1;
      if (c && k < 0 && campos.length < 3) {
        k = campos.push(c.solido) - 1;
        const t = c.solido.textura();
        if (k === 0) u.uSolA.value = t;
        else if (k === 1) u.uSolB.value = t;
        else u.uSolC.value = t;
        u.uSolMin.value[k].copy(c.solido.min);
        u.uSolTam.value[k].set(c.solido.nx, c.solido.ny, c.solido.nz).multiplyScalar(c.solido.cel);
        u.uSolCel.value[k] = c.solido.cel;
      }
      if (!c || k < 0) {
        u.uSolT.value[i] = 0;
        continue;
      }
      u.uSolT.value[i] = k + 1;
      u.uSolInv.value[i].copy(c.inv);
      u.uSolLin.value[i].copy(c.lin);
    }
    this.solidosPele = lista.slice(0, 6);
  }
  /** os móveis de agora (para conferir) */
  solidosPele: readonly SolidoPele[] = [];

  /** a altura do chão no mundo (nada da pele e da roupa fica abaixo dela); `null`, sem chão */
  chao(y: number | null) {
    this.uni.uChao.value = y ?? -1e6;
  }

  dispose() {
    for (const m of this.mats) m.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}
