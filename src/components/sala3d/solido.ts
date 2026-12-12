/**
 * Objetos sólidos da sala 3D: o campo de distância (com sinal) de um modelo, numa grade no espaço dele. Serve para
 * o pano das saias (que encosta e dobra em vez de atravessar) e para conferir que ninguém passa por dentro da mesa
 * e das cadeiras.
 *
 * A grade é feita das malhas do modelo: as células que os triângulos cortam são a casca; o que não se alcança de
 * fora sem passar pela casca é dentro (assim um furo menor que uma célula não vaza); a distância de cada célula até
 * a borda (de dentro para fora e de fora para dentro) sai da transformada de distância exata, eixo por eixo.
 */
import * as THREE from "three";

const GRANDE = 1e10;

/** transformada de distância (ao quadrado) numa linha: f é 0 nas células de partida e GRANDE no resto */
function linha(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** distância (em células, ao quadrado) de cada célula até a mais perto das marcadas */
function distancia(marca: Uint8Array, nx: number, ny: number, nz: number): Float32Array {
  const N = nx * ny * nz;
  const D = new Float32Array(N);
  for (let i = 0; i < N; i++) D[i] = marca[i] ? 0 : GRANDE;
  const m = Math.max(nx, ny, nz);
  const f = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  const eixo = (n: number, passo: number, inicios: number[]) => {
    for (const o of inicios) {
      for (let q = 0; q < n; q++) f[q] = D[o + q * passo];
      linha(f, n, d, v, z);
      for (let q = 0; q < n; q++) D[o + q * passo] = d[q];
    }
  };
  const ix: number[] = [], iy: number[] = [], iz: number[] = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) ix.push((k * ny + j) * nx);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) iy.push(k * ny * nx + i);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) iz.push(j * nx + i);
  eixo(nx, 1, ix);
  eixo(ny, nx, iy);
  eixo(nz, nx * ny, iz);
  return D;
}

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), P = new THREE.Vector3();

export class Solido {
  /** canto da grade (centro da primeira célula menos meia célula), tamanho da célula e quantas em cada eixo */
  readonly min: THREE.Vector3;
  readonly cel: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** distância com sinal no centro de cada célula (negativa dentro), nas medidas do modelo */
  readonly d: Float32Array;

  private constructor(min: THREE.Vector3, cel: number, nx: number, ny: number, nz: number, d: Float32Array) {
    this.min = min;
    this.cel = cel;
    this.nx = nx;
    this.ny = ny;
    this.nz = nz;
    this.d = d;
  }

  /** a grade das malhas de `obj` (no espaço dele), com células de `cel` */
  static deModelo(obj: THREE.Object3D, cel: number): Solido {
    obj.updateMatrixWorld(true);
    const para = obj.matrixWorld.clone().invert();
    const tris: number[] = [];
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const M = para.clone().multiply(m.matrixWorld);
      const pos = m.geometry.attributes.position;
      const idx = m.geometry.index;
      const n = idx ? idx.count : pos.count;
      for (let i = 0; i < n; i++) {
        P.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(M);
        tris.push(P.x, P.y, P.z);
      }
    });
    const box = new THREE.Box3();
    for (let i = 0; i < tris.length; i += 3) box.expandByPoint(P.set(tris[i], tris[i + 1], tris[i + 2]));
    const borda = 3 * cel;
    const min = box.min.clone().subScalar(borda);
    const tam = box.getSize(new THREE.Vector3()).addScalar(2 * borda);
    const nx = Math.ceil(tam.x / cel), ny = Math.ceil(tam.y / cel), nz = Math.ceil(tam.z / cel);
    const N = nx * ny * nz;
    const casca = new Uint8Array(N);
    const marcar = (p: THREE.Vector3) => {
      const i = Math.floor((p.x - min.x) / cel), j = Math.floor((p.y - min.y) / cel), k = Math.floor((p.z - min.z) / cel);
      if (i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz) casca[(k * ny + j) * nx + i] = 1;
    };
    // a casca: pontos em cada triângulo, mais perto que meia célula uns dos outros
    for (let t = 0; t < tris.length; t += 9) {
      A.fromArray(tris, t);
      B.fromArray(tris, t + 3);
      C.fromArray(tris, t + 6);
      const n = Math.max(1, Math.ceil(Math.max(A.distanceTo(B), B.distanceTo(C), C.distanceTo(A)) / (cel * 0.45)));
      for (let a = 0; a <= n; a++)
        for (let b = 0; a + b <= n; b++) {
          const u = a / n, v = b / n;
          marcar(P.set(0, 0, 0).addScaledVector(A, 1 - u - v).addScaledVector(B, u).addScaledVector(C, v));
        }
    }
    // fora: o que se alcança da borda da grade sem passar pela casca
    const fora = new Uint8Array(N);
    const fila = new Int32Array(N);
    let ini = 0, fim = 0;
    const entra = (i: number, j: number, k: number) => {
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return;
      const c = (k * ny + j) * nx + i;
      if (fora[c] || casca[c]) return;
      fora[c] = 1;
      fila[fim++] = c;
    };
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++) {
        entra(0, j, k);
        entra(nx - 1, j, k);
      }
    for (let k = 0; k < nz; k++)
      for (let i = 0; i < nx; i++) {
        entra(i, 0, k);
        entra(i, ny - 1, k);
      }
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        entra(i, j, 0);
        entra(i, j, nz - 1);
      }
    while (ini < fim) {
      const c = fila[ini++];
      const i = c % nx, j = Math.floor(c / nx) % ny, k = Math.floor(c / (nx * ny));
      entra(i + 1, j, k);
      entra(i - 1, j, k);
      entra(i, j + 1, k);
      entra(i, j - 1, k);
      entra(i, j, k + 1);
      entra(i, j, k - 1);
    }
    const dentro = new Uint8Array(N);
    for (let c = 0; c < N; c++) dentro[c] = fora[c] ? 0 : 1;
    // (a superfície fica entre as células de dentro e as de fora: meia célula de cada lado)
    const ateDentro = distancia(dentro, nx, ny, nz), ateFora = distancia(fora, nx, ny, nz);
    const d = new Float32Array(N);
    for (let c = 0; c < N; c++) d[c] = (fora[c] ? Math.sqrt(ateDentro[c]) - 0.5 : 0.5 - Math.sqrt(ateFora[c])) * cel;
    return new Solido(min, cel, nx, ny, nz, d);
  }

  private tex: THREE.Data3DTexture | null = null;
  /** o campo numa textura 3D (meia precisão, interpolada pela placa de vídeo), para a pele não entrar no sólido */
  textura(): THREE.Data3DTexture {
    if (this.tex) return this.tex;
    const h = new Uint16Array(this.d.length);
    for (let c = 0; c < h.length; c++) h[c] = THREE.DataUtils.toHalfFloat(this.d[c]);
    const t = new THREE.Data3DTexture(h, this.nx, this.ny, this.nz);
    t.format = THREE.RedFormat;
    t.type = THREE.HalfFloatType;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    return (this.tex = t);
  }

  dispose() {
    this.tex?.dispose();
    this.tex = null;
  }

  private at(i: number, j: number, k: number) {
    return this.d[(k * this.ny + j) * this.nx + i];
  }

  /**
   * distância com sinal de `p` (no espaço do modelo) até a superfície, negativa dentro; com `n`, a direção em que ela
   * cresce (para fora), da interpolação
   */
  dist(p: THREE.Vector3, n?: THREE.Vector3): number {
    const { cel, min, nx, ny, nz } = this;
    const gx = (p.x - min.x) / cel - 0.5, gy = (p.y - min.y) / cel - 0.5, gz = (p.z - min.z) / cel - 0.5;
    const cx = THREE.MathUtils.clamp(gx, 0, nx - 1.001), cy = THREE.MathUtils.clamp(gy, 0, ny - 1.001), cz = THREE.MathUtils.clamp(gz, 0, nz - 1.001);
    const i = Math.floor(cx), j = Math.floor(cy), k = Math.floor(cz);
    const u = cx - i, v = cy - j, w = cz - k;
    const d000 = this.at(i, j, k), d100 = this.at(i + 1, j, k), d010 = this.at(i, j + 1, k), d110 = this.at(i + 1, j + 1, k);
    const d001 = this.at(i, j, k + 1), d101 = this.at(i + 1, j, k + 1), d011 = this.at(i, j + 1, k + 1), d111 = this.at(i + 1, j + 1, k + 1);
    const a = d000 + (d100 - d000) * u, b = d010 + (d110 - d010) * u;
    const c = d001 + (d101 - d001) * u, e = d011 + (d111 - d011) * u;
    const f0 = a + (b - a) * v, f1 = c + (e - c) * v;
    let r = f0 + (f1 - f0) * w;
    // fora da grade: mais a distância até ela
    const fx = (gx - cx) * cel, fy = (gy - cy) * cel, fz = (gz - cz) * cel;
    const longe = fx || fy || fz ? Math.sqrt(fx * fx + fy * fy + fz * fz) : 0;
    r += longe;
    if (n) {
      if (longe > 1e-6) n.set(fx, fy, fz).divideScalar(longe);
      else {
        const ddu = ((d100 - d000) * (1 - v) + (d110 - d010) * v) * (1 - w) + ((d101 - d001) * (1 - v) + (d111 - d011) * v) * w;
        const ddv = (b - a) * (1 - w) + (e - c) * w;
        const ddw = f1 - f0;
        n.set(ddu, ddv, ddw);
        const l = n.length();
        if (l > 1e-9) n.divideScalar(l);
        else n.set(0, 1, 0);
      }
    }
    return r;
  }
}

const L = new THREE.Vector3(), N = new THREE.Vector3();

/**
 * Um sólido colocado na cena: o campo de um modelo e o objeto que o leva (as cópias de um modelo dividem o campo). A
 * escala pode ser diferente em cada eixo (os livros mais finos): a distância é corrigida na direção da superfície.
 */
export class Corpo {
  /** do mundo para o espaço do objeto, e a matriz das normais dele */
  readonly inv = new THREE.Matrix4();
  readonly lin = new THREE.Matrix3();
  /** a caixa dele no mundo (para descartar de longe) */
  readonly caixa = new THREE.Box3();
  private local: THREE.Box3;

  constructor(
    readonly solido: Solido,
    readonly obj: THREE.Object3D,
    readonly nome: string,
  ) {
    const s = solido;
    this.local = new THREE.Box3(s.min.clone(), s.min.clone().add(new THREE.Vector3(s.nx, s.ny, s.nz).multiplyScalar(s.cel)));
    this.fixar();
  }

  /** depois de mexer no objeto (a cadeira arrastada): guarda a matriz dele */
  fixar() {
    this.obj.updateWorldMatrix(true, false);
    this.inv.copy(this.obj.matrixWorld).invert();
    this.lin.getNormalMatrix(this.obj.matrixWorld);
    this.caixa.copy(this.local).applyMatrix4(this.obj.matrixWorld);
  }

  /** distância (no mundo) de `p` até o corpo, negativa dentro; com `n`, também a direção para fora (no mundo) */
  dist(p: THREE.Vector3, n?: THREE.Vector3): number {
    L.copy(p).applyMatrix4(this.inv);
    const d = this.solido.dist(L, N);
    // (a escala na direção da superfície: a normal vai para o mundo pela inversa transposta)
    N.applyMatrix3(this.lin);
    const s = N.length() || 1;
    if (n) n.copy(N).divideScalar(s);
    return d / s;
  }
}
