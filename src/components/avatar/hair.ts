/**
 * Cabelos: malhas prontas (geradas por `npm run personagem` em public/personagem/cabelo.bin), uma por sexo e tamanho.
 * Cada vértice segue o vértice da cabeça/tronco mais próximo (o deslocamento dele em relação ao corpo neutro do sexo),
 * então o cabelo acompanha a cabeça (e os ombros, no cabelo longo) quando o corpo muda.
 */
import * as THREE from "three";
import type { Avatar } from "@/lib/avatar";

export const HAIR_RGB = [0xb8904f, 0x4e321f, 0x15110e] as const;

interface HairMesh {
  /** posições sobre o corpo neutro do sexo (m) */
  pos: Float32Array;
  index: Uint16Array;
  /** vértice do corpo que cada vértice do cabelo segue */
  bind: Uint16Array;
}

export interface HairData {
  meshes: Record<string, HairMesh>;
}

let loading: Promise<HairData> | null = null;

export function loadHair(url = "/personagem/cabelo.bin"): Promise<HairData> {
  loading ??= fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error("cabelo.bin não encontrado");
      return r.arrayBuffer();
    })
    .then(parseHair);
  loading.catch(() => (loading = null));
  return loading;
}

export function parseHair(buf: ArrayBuffer): HairData {
  const dv = new DataView(buf);
  const headLen = dv.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, headLen - 8)).replace(/\0+$/, "")) as Record<
    string,
    { verts: number; tris: number; pos: number; index: number; bind: number }
  >;
  const at = (o: number) => headLen + o;
  const meshes: Record<string, HairMesh> = {};
  for (const [k, h] of Object.entries(header)) {
    const q = new Int16Array(buf, at(h.pos), h.verts * 3);
    meshes[k] = {
      pos: Float32Array.from(q, (v) => v * 1e-4),
      index: new Uint16Array(buf, at(h.index), h.tris * 3),
      bind: new Uint16Array(buf, at(h.bind), h.verts),
    };
  }
  return { meshes };
}

export const hairKey = (a: Avatar) => `${a.female ? "f" : "m"}${a.hairLength}`;

/** O cabelo do personagem: troca a malha quando muda sexo/tamanho e a cor pelo material. */
export class HairSet {
  readonly group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private key = "";
  private mat = new THREE.MeshPhysicalMaterial({ roughness: 0.6, sheen: 0.6, sheenRoughness: 0.5, side: THREE.DoubleSide });
  private pos: Float32Array | null = null;

  constructor(private data: HairData | null) {}

  /** `body`: corpo atual; `neutral`: corpo do mesmo sexo com os controles no meio (onde o cabelo foi feito) */
  update(a: Avatar, body: Float32Array, neutral: Float32Array) {
    this.mat.color.setHex(HAIR_RGB[a.hairColor] ?? HAIR_RGB[0]);
    this.mat.sheenColor.setHex(HAIR_RGB[a.hairColor] ?? HAIR_RGB[0]).offsetHSL(0, -0.1, 0.25);
    const key = hairKey(a);
    const m = this.data?.meshes[key];
    if (!m) return;
    if (key !== this.key) {
      this.key = key;
      if (this.mesh) {
        this.group.remove(this.mesh);
        this.mesh.geometry.dispose();
      }
      const g = new THREE.BufferGeometry();
      this.pos = new Float32Array(m.pos.length);
      g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
      g.setIndex(new THREE.BufferAttribute(m.index, 1));
      this.mesh = new THREE.Mesh(g, this.mat);
      this.mesh.castShadow = true;
      this.group.add(this.mesh);
    }
    // cada vértice anda junto com o vértice do corpo a que está preso
    const p = this.pos!;
    for (let i = 0; i < m.bind.length; i++) {
      const b = m.bind[i] * 3;
      for (let k = 0; k < 3; k++) p[i * 3 + k] = m.pos[i * 3 + k] + body[b + k] - neutral[b + k];
    }
    const g = this.mesh!.geometry;
    g.attributes.position.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }

  dispose() {
    this.mesh?.geometry.dispose();
    this.mat.dispose();
  }
}
