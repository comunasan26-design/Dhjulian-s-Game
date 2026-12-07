/**
 * Personagem feminina: a boneca vitoriana (public/personagem/boneca-<qualidade>.glb, preparada por scripts/boneca.py),
 * em três qualidades (o mesmo modelo com 10, 40 e 100 mil triângulos e texturas de relevo maiores).
 *
 * O arquivo traz o corpo (pele e roupa), o cabelo separado, a nuca refeita (para o cabelo curto) e as orelhas de elfo,
 * todos com as mesmas deformações do editor (busto, cintura, quadril, coxas) como shape keys. Aqui:
 *   - as deformações são somadas na CPU e as normais recalculadas juntando os vértices repetidos nas costuras da
 *     textura (sem isso cada ilha da textura ganharia uma quina de luz);
 *   - o cabelo é cortado no shader pela altura de cada pixel na pose neutra (tamanho do cabelo), com as pontas
 *     desencontradas, e recolorido a partir do brilho da textura (o loiro é a textura original);
 *   - a íris (azul na textura) é recolorida pela cor escolhida, só perto dos olhos;
 *   - monólidos: a pálpebra de cima é desenhada mais baixa e sem o vinco, por cima da textura, a partir das curvas dos
 *     cílios medidas no preparo (a textura dos olhos é pequena: desenhada no shader, sai lisa em qualquer zoom).
 * Coordenadas do glTF: metros, y para cima, rosto para +z, pés em y = 0.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { avatarWeights, type Avatar } from "@/lib/avatar";
import { BONECA_URLS } from "./boneca-arquivo";
import { HAIR_RGB } from "./hair";

/** dados que o script de preparo grava em `extras` do nó "corpo" */
interface Extras {
  altura: number;
  /** olhos: centro (x, y, z), raio da região da íris, brilho médio da íris na textura (linear) e as pálpebras */
  olhos?: { centros: [number, number, number][]; raio: number; brilho: number; palpebras?: Lid[] };
  /** brilho médio do cabelo na textura (linear) */
  cabelo?: { brilho: number; cor?: [number, number, number]; cortes: number[] };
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

const loading = new Map<number, Promise<THREE.Group>>();

/** o arquivo de uma qualidade (0 baixa, 1 média, 2 alta), baixado uma vez só */
export function loadBoneca(quality: number): Promise<THREE.Group> {
  const q = Math.max(0, Math.min(BONECA_URLS.length - 1, Math.round(quality) || 0));
  let p = loading.get(q);
  if (!p) {
    p = new GLTFLoader().loadAsync(BONECA_URLS[q]).then((g) => g.scene);
    p.catch(() => loading.delete(q));
    loading.set(q, p);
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

/** cor do cabelo de cada opção (a primeira, loiro, é a da textura) */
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

export class DollModel {
  readonly group = new THREE.Group();
  bodyHeight = 1.7;
  eyeLevel = 1.53;
  private parts: Part[] = [];
  private extras: Extras;
  private uni = {
    uCut: { value: -1 },
    uHair: { value: new THREE.Color() },
    uHairMix: { value: 0 },
    uHairLum: { value: 0.3 },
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
  private hasLids = false;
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
      // (a linha do cabelo na nuca fica na altura do corte curto)
      if (e.cabelo.cortes[0] > 0) this.uni.uHairline.value = e.cabelo.cortes[0];
    }
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const part = new Part(o);
      this.parts.push(part);
      o.castShadow = true;
      o.receiveShadow = false;
      const kind = o.name.startsWith("cabelo") ? "hair" : o.name.startsWith("nuca") ? "nape" : o.name.startsWith("orelhas") ? "ears" : "body";
      o.material = this.material(o.material as THREE.MeshStandardMaterial, kind);
      if (kind === "hair") o.customDepthMaterial = this.depth();
    });
    this.nape = root.getObjectByName("nuca") ?? null;
    this.ears = root.getObjectByName("orelhas") ?? null;
    this.group.add(root);
  }

  private material(src: THREE.MeshStandardMaterial, kind: "body" | "hair" | "nape" | "ears"): THREE.Material {
    const m = src.clone();
    this.mats.push(m);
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
        .replace("#include <common>", "#include <common>\nattribute vec3 rest;\nvarying vec3 vRest;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = rest;");
      let f = sh.fragmentShader.replace(
        "#include <common>",
        `#include <common>
${CUT_GLSL}
uniform vec3 uHair, uHairBase, uIris, uEyeL, uEyeR;
uniform float uHairMix, uHairLum, uIrisLum, uEyeRad, uMono, uHairline;
uniform vec4 uLidS[2];
uniform vec3 uLidLow[2], uLidHigh[2], uLidLash[2], uLidSkin[2];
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
`,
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
  // íris: azul na textura, perto dos olhos -> a cor escolhida com o mesmo brilho
  float near = 1.0 - smoothstep(uEyeRad * 0.75, uEyeRad, min(distance(vRest, uEyeL), distance(vRest, uEyeR)));
  vec3 h = hsv(pow(diffuseColor.rgb, vec3(1.0 / 2.2)));
  float blue = smoothstep(0.45, 0.52, h.x) * (1.0 - smoothstep(0.7, 0.76, h.x)) * smoothstep(0.12, 0.3, h.y);
  float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb = mix(diffuseColor.rgb, uIris * (lum / uIrisLum), near * blue);
}
if (uMono > 0.5) diffuseColor.rgb = monolid(diffuseColor.rgb, vRest);`
            : /* glsl */ `
vec4 sampledDiffuseColor = texture2D(map, vMapUv);
diffuseColor *= sampledDiffuseColor;
{
  // cabelo: a cor escolhida com o brilho da textura (os reflexos um pouco menos saturados)
  float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  float k = pow(lum / uHairLum, 1.15);
  vec3 tint = mix(uHair * k, vec3(dot(uHair, vec3(0.2126, 0.7152, 0.0722)) * k), 0.25 * smoothstep(1.0, 2.0, k));
  diffuseColor.rgb = mix(diffuseColor.rgb, tint, uHairMix);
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
      sh.fragmentShader = f;
    };
    m.customProgramCacheKey = () => `boneca-${kind}`;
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
    u.uHairMix.value = a.hairColor === 0 ? 0 : 1;
    u.uHair.value.copy(HAIR_TINT[a.hairColor] ?? HAIR_TINT[0]);
    u.uIris.value.setRGB(a.iris[0] / 255, a.iris[1] / 255, a.iris[2] / 255, THREE.SRGBColorSpace);
    u.uMono.value = a.monolid && this.hasLids ? 1 : 0;
  }

  dispose() {
    for (const m of this.mats) m.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}
