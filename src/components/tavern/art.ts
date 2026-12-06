// Desenhos do lobby gerados como texto SVG (selo de cera, moedas, borda rasgada).
// Tudo determinístico: a mesma semente sempre desenha a mesma peça (sem diferença entre servidor e navegador).

/** Gerador pseudoaleatório simples (Lehmer). */
export function rng(seed: number) {
  let s = Math.max(1, Math.floor(seed) % 2147483646);
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Semente estável a partir de um texto (código da sala, nome…). */
export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000 + 1;
}

/** Id seguro para usar em url(#...) a partir do useId do React. */
export const safeId = (id: string) => "tv" + id.replace(/[^a-zA-Z0-9_-]/g, "");

/**
 * Borda de papel rasgado: polígono para clip-path (em px), com rasgos mais fundos de vez em quando.
 * amp = profundidade média do rasgo.
 */
export function tornPolygon(w: number, h: number, amp: number, seed: number): string {
  let s = (Math.round(w) * 7 + Math.round(h) * 13 + seed) % 997;
  const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  let deep = 0;
  let depth = 0;
  const off = () => {
    if (deep > 0) {
      deep--;
      return amp + depth * Math.sin((Math.PI * (deep + 1)) / 6) + rnd() * amp;
    }
    if (rnd() < 0.022) {
      deep = 5;
      depth = amp * (1 + rnd() * 1.6);
    }
    return rnd() * amp;
  };
  const pts: [number, number][] = [];
  const step = 7;
  for (let x = 0; x <= w; x += step) pts.push([x, off()]);
  for (let y = 0; y <= h; y += step) pts.push([w - off(), y]);
  for (let x = w; x >= 0; x -= step) pts.push([x, h - off()]);
  for (let y = h; y >= 0; y -= step) pts.push([off(), y]);
  return `polygon(${pts.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(",")})`;
}

// ---------------------------------------------------------------- selo de cera

export interface SealOpts {
  id: string;
  size: number;
  /** id de um <symbol> do sprite (ex.: "tv-i-swords") */
  icon?: string;
  /** texto em volta, no anel do selo */
  text?: string;
  /** fitas de cetim saindo por baixo */
  ribbon?: boolean;
  seed?: number;
  color?: string;
  /** só a poça de cera, sem marca (antes de carimbar) */
  plain?: boolean;
}

const SEAL_VB = [0, 0, 200, 200];
const SEAL_VB_RIBBON = [-60, -20, 320, 320];
/** Caixa do desenho do selo (left/top/width/height em px, relativa ao canto do disco); as fitas saem para fora. */
export function sealBox(size: number, ribbon = false) {
  const vb = ribbon ? SEAL_VB_RIBBON : SEAL_VB;
  const k = size / 200;
  return { left: vb[0] * k, top: vb[1] * k, width: vb[2] * k, height: vb[3] * k };
}

/**
 * Selo de cera realista: o relevo vem de um mapa de altura pintado em canais (vermelho = poça,
 * amarelo = disco do sinete, branco = desenho e letras) iluminado por filtros SVG.
 * Devolve o SVG e a caixa (left/top/width/height em px, relativa ao canto do selo).
 */
export function waxSealMarkup(o: SealOpts): { svg: string; box: { left: number; top: number; width: number; height: number } } {
  const { id, size, icon = "tv-i-swords", text = "", ribbon = false, color = "#3a0705", plain = false } = o;
  let seed = o.seed ?? 7;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const R = 72, cx = 100, cy = 100;
  const p1 = rnd() * 6.28, p2 = rnd() * 6.28, p3 = rnd() * 6.28;
  const lobes = [0, 1, 2, 3, 4].map(() => [rnd() * 6.28, 3 + rnd() * 10, 0.08 + rnd() * 0.16]);
  const pts: string[] = [];
  for (let k = 0; k < 140; k++) {
    const t = (k / 140) * Math.PI * 2;
    let r = R * (1 + 0.028 * Math.sin(3 * t + p1) + 0.018 * Math.sin(5 * t + p2) + 0.01 * Math.sin(13 * t + p3));
    for (const [a, amp, w] of lobes) {
      const d = Math.atan2(Math.sin(t - a), Math.cos(t - a));
      r += amp * Math.exp(-(d * d) / (2 * w * w));
    }
    pts.push(`${(cx + r * Math.cos(t)).toFixed(1)} ${(cy + r * Math.sin(t)).toFixed(1)}`);
  }
  const blob = "M" + pts.join(" L") + " Z";
  const sx = cx + (rnd() - 0.5) * 6, sy = cy + (rnd() - 0.5) * 6, rr = R * 0.68;
  const tr = rr * 0.74, ic = text ? rr * 0.95 : rr * 1.25;
  const ring = `M ${sx - tr} ${sy} a ${tr} ${tr} 0 1 1 ${2 * tr} 0 a ${tr} ${tr} 0 1 1 ${-2 * tr} 0`;

  let rib = "";
  if (ribbon) {
    const tail = (ang: number, len: number) => `
      <g transform="translate(${cx} ${cy}) rotate(${ang})" filter="url(#${id}-rs)">
        <path d="M-15 -10 L15 -10 L15 ${len} L0 ${len - 15} L-15 ${len} Z" fill="url(#${id}-sat)"/>
        <path d="M-15 ${len * 0.5} L15 ${len * 0.42} L15 ${len * 0.5} L-15 ${len * 0.6} Z" fill="rgba(0,0,0,.38)"/>
        <path d="M-15 ${len * 0.6} L15 ${len * 0.5}" stroke="rgba(255,170,150,.22)" stroke-width="1.2"/>
        <path d="M-15 -10 V${len}" stroke="rgba(0,0,0,.35)" stroke-width="1"/>
        <path d="M15 -10 V${len}" stroke="rgba(0,0,0,.45)" stroke-width="1"/>
        <path d="M0 ${len - 15} l-3 7 M-8 ${len - 4} l-2 6 M7 ${len - 7} l1 6 M12 ${len - 2} l3 5" stroke="#9a3a30" stroke-width=".8" opacity=".8"/>
      </g>`;
    rib = tail(26 + rnd() * 6, 150) + tail(-30 - rnd() * 6, 140);
  }

  const box = sealBox(size, ribbon);
  const vb = ribbon ? SEAL_VB_RIBBON : SEAL_VB;
  const svg = `<svg viewBox="${vb.join(" ")}" width="${box.width}" height="${box.height}" style="position:absolute;left:${box.left}px;top:${box.top}px;overflow:visible" aria-hidden="true">
    <defs>
      <linearGradient id="${id}-sat" gradientUnits="userSpaceOnUse" x1="-15" y1="0" x2="15" y2="0">
        <stop offset="0" stop-color="#170302"/><stop offset=".16" stop-color="#3a0907"/><stop offset=".36" stop-color="#6a1c16"/>
        <stop offset=".5" stop-color="#420c09"/><stop offset=".82" stop-color="#280504"/><stop offset="1" stop-color="#120202"/>
      </linearGradient>
      <filter id="${id}-rs" x="-50%" y="-10%" width="200%" height="130%"><feDropShadow dx="3" dy="5" stdDeviation="2.5" flood-color="#000" flood-opacity=".6"/></filter>
      <filter id="${id}-f" x="-15%" y="-15%" width="130%" height="130%" color-interpolation-filters="sRGB">
        <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  1 0 0 0 0" result="r"/>
        <feGaussianBlur in="r" stdDeviation="7" result="rb"/>
        <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 1 0 0 0" result="g"/>
        <feGaussianBlur in="g" stdDeviation="2.2" result="gb"/>
        <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1 0 0" result="b"/>
        <feGaussianBlur in="b" stdDeviation="0.9" result="bb"/>
        <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="3" seed="${(o.seed ?? 7) % 97}" result="nz"/>
        <feColorMatrix in="nz" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0.16 0 0 0 0" result="n"/>
        <feComposite in="rb" in2="gb" operator="arithmetic" k2="1" k3="-0.42" result="h1"/>
        <feComposite in="h1" in2="bb" operator="arithmetic" k2="1" k3="0.34" result="h2"/>
        <feComposite in="h2" in2="n" operator="arithmetic" k2="1" k3="1" k4="-0.06" result="h"/>
        <feDiffuseLighting in="h" surfaceScale="7" diffuseConstant="1.05" lighting-color="#fff" result="dif"><feDistantLight azimuth="235" elevation="48"/></feDiffuseLighting>
        <feSpecularLighting in="h" surfaceScale="7" specularConstant=".85" specularExponent="30" lighting-color="#ffd2b8" result="spec"><feDistantLight azimuth="235" elevation="50"/></feSpecularLighting>
        <feFlood flood-color="${color}" result="base"/>
        <feComposite in="base" in2="dif" operator="arithmetic" k1="1.2" result="lit"/>
        <feComposite in="spec" in2="spec" operator="arithmetic" k2="0.55" result="sp"/>
        <feComposite in="lit" in2="sp" operator="arithmetic" k2="1" k3="1" result="all"/>
        <feGaussianBlur in="r" stdDeviation=".6" result="mask"/>
        <feComposite in="all" in2="mask" operator="in" result="wax"/>
        <feDropShadow in="wax" dx="2" dy="4" stdDeviation="2.4" flood-color="#000" flood-opacity=".7"/>
      </filter>
    </defs>
    ${rib}
    <g filter="url(#${id}-f)">
      <path d="${blob}" fill="#f00"/>
      ${
        plain
          ? ""
          : `<circle cx="${sx}" cy="${sy}" r="${rr}" fill="#ff0"/>
      <g fill="#fff" stroke="none">
        <circle cx="${sx}" cy="${sy}" r="${rr - 5}" fill="none" stroke="#fff" stroke-width="2.4"/>
        ${
          text
            ? `<path id="${id}-tp" d="${ring}" fill="none"/><text style="font-family:var(--tv-cinzel),Georgia,serif" font-weight="800" font-size="12.5" letter-spacing="1.2"><textPath href="#${id}-tp" startOffset="0" textLength="${(2 * Math.PI * tr - 8).toFixed(1)}" lengthAdjust="spacing">${escapeXml(text)}</textPath></text>`
            : ""
        }
        <use href="#${icon}" x="${sx - ic / 2}" y="${sy - ic / 2}" width="${ic}" height="${ic}"/>
      </g>`
      }
    </g>
  </svg>`;
  return { svg, box };
}

// ---------------------------------------------------------------- moedas

export type Metal = "gold" | "silver" | "bronze" | "iron";

const METALS: Record<Metal, { ramp: string[]; spec: string; edge: string; ks: number; tarn: [number, number]; pol: number }> = {
  gold: { ramp: ["#0b0702", "#2a1c06", "#563d10", "#835f22", "#a8823c"], spec: "#f6cf80", edge: "#1c1204", ks: 1.0, tarn: [0.32, 0.85], pol: 0.2 },
  silver: { ramp: ["#060607", "#19191b", "#363534", "#5d5b57", "#86827b"], spec: "#dfe4ee", edge: "#141415", ks: 0.95, tarn: [0.3, 0.85], pol: 0.24 },
  bronze: { ramp: ["#070302", "#200f07", "#41210f", "#663b1f", "#875534"], spec: "#f0b27c", edge: "#180b05", ks: 0.8, tarn: [0.32, 0.85], pol: 0.2 },
  iron: { ramp: ["#040303", "#110e0d", "#26211d", "#3d362f", "#574d43"], spec: "#a89a86", edge: "#0d0b0a", ks: 0.6, tarn: [0.35, 0.8], pol: 0.3 },
};

export const metalForRank = (rank: number): Metal => (rank === 1 ? "gold" : rank === 2 ? "silver" : rank === 3 ? "bronze" : "iron");

/**
 * Moeda antiga cunhada a martelo: disco irregular, cunho descentrado, legenda e contas gastas,
 * metal escurecido com pátina; o número em relevo fica mais claro (polido pelo uso).
 */
export function coinMarkup(id: string, n: number, metal: Metal, size: number, seedBase = n): string {
  const M = METALS[metal];
  const label = String(n);
  let sd = (seedBase + 3) * 7919;
  const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const ph = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28], cutA = rnd() * 6.28;
  const pts: string[] = [];
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * Math.PI * 2;
    let r = 44 + 1.5 * Math.sin(3 * a + ph[0]) + 0.9 * Math.sin(5 * a + ph[1]) + 0.5 * Math.sin(9 * a + ph[2]);
    const da = Math.abs(((a - cutA + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (da < 0.5) r = Math.min(r, 41.5 / Math.cos(da));
    pts.push(`${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`);
  }
  const blank = "M" + pts.join(" L") + " Z";
  const ox = 50 + (rnd() - 0.5) * 6, oy = 50 + (rnd() - 0.5) * 6;
  let beads = "";
  for (let k = 0; k < 44; k++) {
    const a = (k / 44) * Math.PI * 2;
    beads += `<circle cx="${(ox + 41.5 * Math.cos(a)).toFixed(2)}" cy="${(oy + 41.5 * Math.sin(a)).toFixed(2)}" r="1.45"/>`;
  }
  const tr = 33.5, ring = `M ${ox - tr} ${oy} a ${tr} ${tr} 0 1 1 ${2 * tr} 0 a ${tr} ${tr} 0 1 1 ${-2 * tr} 0`;
  const fs = label.length > 2 ? 24 : label.length > 1 ? 31 : 40;
  const ramp = (k: number) => M.ramp.map((c) => (parseInt(c.slice(1 + k * 2, 3 + k * 2), 16) / 255).toFixed(3)).join(" ");
  let scr = "";
  for (let k = 0; k < 3; k++) {
    const x = 22 + rnd() * 50, y = 22 + rnd() * 50, l = 10 + rnd() * 18, a = rnd() * 3.14;
    scr += `<path d="M${x.toFixed(1)} ${y.toFixed(1)} q${(Math.cos(a) * l * 0.5).toFixed(1)} ${(Math.sin(a) * l * 0.5 + 2).toFixed(1)} ${(Math.cos(a) * l).toFixed(1)} ${(Math.sin(a) * l).toFixed(1)}"/>`;
  }
  const seedN = (seedBase * 5 + 2) % 997;
  return `<svg viewBox="0 0 100 100" width="${size}" height="${size}" style="display:block;overflow:visible" aria-hidden="true">
    <defs>
      <clipPath id="${id}-c"><path d="${blank}"/></clipPath>
      <filter id="${id}-s" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="1.6" dy="3" stdDeviation="1.8" flood-color="#000" flood-opacity=".75"/></filter>
      <filter id="${id}" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
        <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  1 0 0 0 0" result="r"/>
        <feGaussianBlur in="r" stdDeviation="1.8" result="rb"/>
        <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 1 0 0 0" result="g"/>
        <feGaussianBlur in="g" stdDeviation=".75" result="gb"/>
        <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1 0 0" result="b"/>
        <feGaussianBlur in="b" stdDeviation=".7" result="bb"/>
        <feTurbulence type="fractalNoise" baseFrequency=".42" numOctaves="2" seed="${seedN}" result="nz"/>
        <feColorMatrix in="nz" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  .14 0 0 0 0" result="n"/>
        <feComposite in="rb" in2="gb" operator="arithmetic" k2=".55" k3=".26" result="h1"/>
        <feComposite in="h1" in2="bb" operator="arithmetic" k2="1" k3=".34" result="h2"/>
        <feComposite in="h2" in2="n" operator="arithmetic" k2="1" k3="1" k4="-.07" result="h"/>
        <feColorMatrix in="h" type="matrix" values="0 0 0 1 0  0 0 0 1 0  0 0 0 1 0  0 0 0 0 1" result="hg"/>
        <feComponentTransfer in="hg" result="alb"><feFuncR type="table" tableValues="${ramp(0)}"/><feFuncG type="table" tableValues="${ramp(1)}"/><feFuncB type="table" tableValues="${ramp(2)}"/></feComponentTransfer>
        <feTurbulence type="fractalNoise" baseFrequency=".07" numOctaves="3" seed="${(seedBase * 11 + 5) % 997}" result="t0"/>
        <feColorMatrix in="t0" type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1" result="tn"/>
        <feComposite in="alb" in2="tn" operator="arithmetic" k1="${M.tarn[1]}" k2="${M.tarn[0]}" result="alb2"/>
        <feDiffuseLighting in="h" surfaceScale="3.6" diffuseConstant="1" lighting-color="#fff" result="dif"><feDistantLight azimuth="235" elevation="46"/></feDiffuseLighting>
        <feSpecularLighting in="h" surfaceScale="3.6" specularConstant="${M.ks}" specularExponent="30" lighting-color="${M.spec}" result="sp"><feDistantLight azimuth="235" elevation="48"/></feSpecularLighting>
        <feComposite in="alb2" in2="dif" operator="arithmetic" k1="1.2" k2=".08" result="lit"/>
        <feComposite in="sp" in2="tn" operator="arithmetic" k1="1.1" result="sp2"/>
        <feComposite in="lit" in2="sp2" operator="arithmetic" k2="1" k3=".8" result="all0"/>
        <feComposite in="bb" in2="gb" operator="arithmetic" k2="1" k3=".35" result="hi"/>
        <feFlood flood-color="${M.spec}" result="pc"/>
        <feComposite in="pc" in2="hi" operator="in" result="pol"/>
        <feComposite in="all0" in2="pol" operator="arithmetic" k2="1" k3="${M.pol}" result="all"/>
        <feComposite in="all" in2="r" operator="in"/>
      </filter>
    </defs>
    <g filter="url(#${id}-s)">
      <path d="${blank}" transform="translate(.9 1.8)" fill="${M.edge}"/>
      <g filter="url(#${id})">
        <path d="${blank}" fill="#f00"/>
        <g clip-path="url(#${id}-c)">
          <g fill="#ff0">${beads}</g>
          <circle cx="${ox}" cy="${oy}" r="28" fill="none" stroke="#ff0" stroke-width="1.3"/>
          <path id="${id}-tp" d="${ring}" fill="none"/>
          <text style="font-family:var(--tv-cinzel),Georgia,serif" font-weight="700" font-size="8.2" letter-spacing=".6" fill="#f0f"><textPath href="#${id}-tp" textLength="${(2 * Math.PI * tr - 6).toFixed(1)}" lengthAdjust="spacing">DHJVLIANVS · REX · TABVLAE · HEROVM ·</textPath></text>
          <text x="${ox}" y="${oy + fs * 0.35}" text-anchor="middle" style="font-family:var(--tv-cinzel),Georgia,serif" font-weight="900" font-size="${fs}" fill="#f0f">${label}</text>
        </g>
      </g>
      <g clip-path="url(#${id}-c)" fill="none" stroke="rgba(255,240,215,.16)" stroke-width=".55">${scr}</g>
    </g></svg>`;
}

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}
