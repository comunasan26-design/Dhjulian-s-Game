// Placa pendurada do lobby: duas tábuas de carvalho velho com veio procedural, letreiro pintado à mão
// (letra creme, sombra em bloco vermelha, contorno escuro) com lascas e rachaduras, pregos forjados com
// ferrugem escorrendo, olhais e correntes de ferro. Gera o SVG como texto (sempre igual: sementes fixas).
// Depois de montar, o componente ajusta a largura do título (#sg-title) e a posição dos naipes (.suitL/.suitR).

interface Plank {
  x: number;
  y: number;
  w: number;
  h: number;
  seed: number;
  tone: number;
  d: string;
}

/** Área do desenho (as correntes sobem acima da placa). */
export const SIGN_BOX = { x: -22, y: -66, w: 566, h: 234 };
/** Centro do subtítulo (para posicionar os naipes depois de medir o texto). */
export const SIGN_SUB = { x: 261, y: 121.5 };
/** caixa do desenho da placa (as correntes sobem acima do topo) */
export const SIGN_VIEW = { x: -22, y: -66, w: 566, h: 234 };

export function signMarkup(): string {
  let s = 20231;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const j = (a: number) => (rnd() - 0.5) * a;
  const f1 = (v: number) => v.toFixed(1);

  const BW = 520, BH = 142;
  const planks: Plank[] = [
    { x: 2, y: 0, w: 516, h: 86, seed: 5, tone: 1.0, d: "" },
    { x: 6, y: 88.5, w: 509, h: 53.5, seed: 29, tone: 0.92, d: "" },
  ];

  // contorno irregular da tábua: pontas serradas tortas, quinas gastas e lascas
  const plankPath = (p: Plank) => {
    const pts: [number, number][] = [], sl = j(5), sr = j(5), step = 8;
    const run = (from: number, to: number, y: number, sign: number) => {
      let chip = 0;
      const dir = from < to ? 1 : -1;
      for (let x = from; dir > 0 ? x <= to : x >= to; x += step * dir) {
        if (chip <= 0 && rnd() < 0.07) chip = 2 + Math.floor(rnd() * 3);
        const d = chip-- > 0 ? 1.2 + rnd() * 2.4 : j(0.7);
        pts.push([p.x + x, y + sign * d]);
      }
    };
    run(4, p.w - 4, p.y, 1);
    pts.push([p.x + p.w - 1.2 - sr * 0.5, p.y + 1.2]);
    for (let t = 0.12; t < 0.95; t += 0.16) pts.push([p.x + p.w + sr * (t - 0.5) + j(1.6), p.y + p.h * t]);
    pts.push([p.x + p.w - 1.4 + sr * 0.5, p.y + p.h - 1.3]);
    run(p.w - 4, 4, p.y + p.h, -1);
    pts.push([p.x + 1.4 + sl * 0.5, p.y + p.h - 1.3]);
    for (let t = 0.88; t > 0.05; t -= 0.16) pts.push([p.x + sl * (t - 0.5) + j(1.6), p.y + p.h * t]);
    pts.push([p.x + 1.2 - sl * 0.5, p.y + 1.2]);
    return "M" + pts.map(([a, b]) => f1(a) + " " + f1(b)).join(" L") + " Z";
  };
  planks.forEach((p) => (p.d = plankPath(p)));

  // anéis de crescimento: dente de serra (linha escura fina, lenho claro largo)
  const ring = (cycles: number) => {
    const v: string[] = [];
    for (let i = 0; i <= 180; i++) { const f = ((i / 180) * cycles) % 1; v.push((1 - 0.82 * Math.pow(1 - f, 6)).toFixed(3)); }
    return v.join(" ");
  };
  const RING = ring(9);
  const a1 = "1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1";
  const gray = "1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1";
  const grain = (p: Plank) => `
    <feTurbulence type="fractalNoise" baseFrequency="0.0026 0.05" numOctaves="4" seed="${p.seed}" result="t0"/>
    <feColorMatrix in="t0" type="matrix" values="${a1}" result="t"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.011 0.045" numOctaves="2" seed="${p.seed + 1}" result="w0"/>
    <feColorMatrix in="w0" type="matrix" values="${a1}" result="w"/>
    <feDisplacementMap in="t" in2="w" scale="26" xChannelSelector="R" yChannelSelector="G" result="tw"/>
    <feComponentTransfer in="tw" result="gs"><feFuncR type="linear" slope="2.7" intercept="-0.85"/></feComponentTransfer>
    <feComponentTransfer in="gs" result="rg"><feFuncR type="table" tableValues="${RING}"/></feComponentTransfer>
    <feColorMatrix in="rg" type="matrix" values="${gray}" result="rings"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.004 0.75" numOctaves="2" seed="${p.seed + 2}" result="f0"/>
    <feColorMatrix in="f0" type="matrix" values="${gray}" result="fib"/>
    <feColorMatrix in="t" type="matrix" values="${gray}" result="tone"/>`;

  const region = (p: Plank) => `filterUnits="userSpaceOnUse" x="${p.x - 10}" y="${p.y - 10}" width="${p.w + 20}" height="${p.h + 20}" color-interpolation-filters="sRGB"`;
  // cor do carvalho envelhecido (mapa de gradiente)
  const ramp = (p: Plank) => {
    const c = [[0.09, 0.06, 0.035], [0.2, 0.13, 0.075], [0.32, 0.215, 0.13], [0.43, 0.31, 0.205], [0.52, 0.4, 0.28]];
    const ch = (k: number) => c.map((v) => (v[k] * p.tone).toFixed(3)).join(" ");
    return `<feFuncR type="table" tableValues="${ch(0)}"/><feFuncG type="table" tableValues="${ch(1)}"/><feFuncB type="table" tableValues="${ch(2)}"/>`;
  };
  const albedo = (p: Plank, i: number) => `<filter id="sg-wa${i}" ${region(p)}>${grain(p)}
    <feComposite in="rings" in2="fib" operator="arithmetic" k2=".55" k3=".8" k4="-.36" result="v0"/>
    <feComposite in="v0" in2="tone" operator="arithmetic" k2="1.08" k3=".4" k4="-.2" result="v"/>
    <feComponentTransfer in="v">${ramp(p)}</feComponentTransfer>
    <feComposite in2="SourceAlpha" operator="in"/>
  </filter>`;
  // relevo do veio + quinas arredondadas -> luz difusa (aplicada em multiply sobre madeira e tinta)
  const light = (p: Plank, i: number) => `<filter id="sg-wl${i}" ${region(p)}>${grain(p)}
    <feComposite in="rings" in2="fib" operator="arithmetic" k2=".1" k3=".75" result="g00"/>
    <feGaussianBlur in="g00" stdDeviation=".5" result="g0"/>
    <feColorMatrix in="g0" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 0 0 0 0" result="ga"/>
    <feGaussianBlur in="SourceAlpha" stdDeviation="2.2" result="sb"/>
    <feComposite in="sb" in2="ga" operator="arithmetic" k2=".85" k3=".2" result="h"/>
    <feDiffuseLighting in="h" surfaceScale="3.2" diffuseConstant="1.3" lighting-color="#fff" result="L"><feDistantLight azimuth="258" elevation="40"/></feDiffuseLighting>
    <feComposite in="L" in2="SourceAlpha" operator="in"/>
  </filter>`;

  // ferro: corrente com elos alternados (de frente e de perfil) e olhal aparafusado na tábua
  const chain = (x: number, top: number) => {
    let g = "", k = 0;
    for (let cy = -18; cy > top - 12; cy -= 10.6, k++) {
      const dx = j(0.8);
      if (k % 2 === 0) {
        g += `<rect x="${f1(x - 1.5 + dx)}" y="${f1(cy - 8.4)}" width="3" height="16.8" rx="1.5" fill="url(#sg-ironEdge)"/>
              <path d="M${f1(x - 0.4 + dx)} ${f1(cy - 6.2)} V${f1(cy + 5.8)}" stroke="rgba(230,215,195,.35)" stroke-width=".6"/>`;
      } else {
        g += `<rect x="${f1(x - 4.3 + dx)}" y="${f1(cy - 8.2)}" width="8.6" height="16.4" rx="4.3" fill="none" stroke="url(#sg-ironFace)" stroke-width="2.4"/>
              <path d="M${f1(x - 4.3 + dx)} ${f1(cy + 2)} V${f1(cy - 3.9)} A4.3 4.3 0 0 1 ${f1(x + 0.4 + dx)} ${f1(cy - 8.2)}" fill="none" stroke="rgba(230,215,195,.4)" stroke-width=".7"/>`;
      }
      if (rnd() < 0.5) g += `<ellipse cx="${f1(x + j(3))}" cy="${f1(cy + j(6))}" rx="2.2" ry="3" fill="rgba(120,52,18,.45)"/>`;
    }
    return `<g>${g}</g>
      <circle cx="${x}" cy="-9.5" r="5.4" fill="none" stroke="url(#sg-ironFace)" stroke-width="2.6"/>
      <path d="M${x - 4.4} -8 A5.4 5.4 0 0 1 ${x + 0.8} -14.7" fill="none" stroke="rgba(230,215,195,.4)" stroke-width=".7"/>
      <rect x="${x - 1.7}" y="-4.6" width="3.4" height="6" fill="url(#sg-ironEdge)"/>
      <ellipse cx="${x}" cy="1.4" rx="4.6" ry="1.6" fill="rgba(0,0,0,.55)"/>`;
  };

  // prego forjado de cabeça quadrada, com halo e escorrido de ferrugem
  const nail = (x: number, y: number) => {
    const r = 3.3 + rnd() * 0.7, rot = j(50), len = 10 + rnd() * 22, bend = j(4);
    return `<path d="M${f1(x - 1.6)} ${f1(y + 2)} Q${f1(x - 1.4 + bend)} ${f1(y + len * 0.6)} ${f1(x + bend * 0.6)} ${f1(y + len)} Q${f1(x + 1.6 + bend)} ${f1(y + len * 0.6)} ${f1(x + 1.8)} ${f1(y + 2)} Z" fill="url(#sg-rustDrip)" opacity="${(0.45 + rnd() * 0.35).toFixed(2)}"/>
      <circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r * 2.4)}" fill="url(#sg-rustHalo)"/>
      <g transform="translate(${f1(x)} ${f1(y)}) rotate(${f1(rot)})">
        <rect x="${f1(-r + 0.8)}" y="${f1(-r + 1.2)}" width="${f1(2 * r)}" height="${f1(2 * r)}" rx="${f1(r * 0.4)}" fill="rgba(0,0,0,.6)"/>
        <rect x="${f1(-r)}" y="${f1(-r)}" width="${f1(2 * r)}" height="${f1(2 * r)}" rx="${f1(r * 0.4)}" fill="url(#sg-nailHead)"/>
        <path d="M${f1(-r * 0.7)} ${f1(-r * 0.1)} L${f1(-r * 0.1)} ${f1(-r * 0.7)}" stroke="rgba(235,215,190,.4)" stroke-width=".7" stroke-linecap="round"/>
      </g>`;
  };
  let nails = "";
  planks.forEach((p) => {
    const cy = p.y + p.h / 2;
    if (p.h > 60) nails += nail(p.x + 17 + j(4), p.y + 20 + j(4)) + nail(p.x + 16 + j(4), p.y + p.h - 20 + j(4)) + nail(p.x + p.w - 17 + j(4), p.y + 21 + j(4)) + nail(p.x + p.w - 18 + j(4), p.y + p.h - 19 + j(4));
    else nails += nail(p.x + 17 + j(4), cy + j(6)) + nail(p.x + p.w - 17 + j(4), cy + j(6));
  });
  nails += nail(38 + j(4), 112 + j(4)) + nail(482 + j(4), 116 + j(4));

  // naipes pintados ao lado do subtítulo
  const heart = "M0 4.6 C-6.6 -0.6 -7.4 -5.8 -3.7 -7.4 C-1.8 -8.2 -0.4 -7.1 0 -5.6 C0.4 -7.1 1.8 -8.2 3.7 -7.4 C7.4 -5.8 6.6 -0.6 0 4.6 Z";
  const spade = "M0 -8.4 C-6.4 -3.2 -7.6 0.8 -3.8 2.4 C-1.9 3.1 -0.6 2.1 0 0.9 C0.6 2.1 1.9 3.1 3.8 2.4 C7.6 0.8 6.4 -3.2 0 -8.4 Z M0 0.6 Q-0.6 4.4 -2.8 6.2 H2.8 Q0.6 4.4 0 0.6 Z";

  const T = { x: 260, y: 62 }, S = { x: 261, y: 121.5 };
  const shadeSteps = 7, sdx = 0.42, sdy = 0.5;
  let outline = "", shade = "";
  for (let k = 0; k <= shadeSteps; k++) outline += `<use href="#sg-title" x="${f1(k * sdx)}" y="${f1(k * sdy)}"/>`;
  for (let k = 1; k <= shadeSteps; k++) shade += `<use href="#sg-title" x="${f1(k * sdx)}" y="${f1(k * sdy)}"/>`;
  let subOut = "", subShade = "";
  for (let k = 0; k <= 4; k++) subOut += `<use href="#sg-sub" x="${f1(k * 0.35)}" y="${f1(k * 0.4)}"/>`;
  for (let k = 1; k <= 4; k++) subShade += `<use href="#sg-sub" x="${f1(k * 0.35)}" y="${f1(k * 0.4)}"/>`;

  // tinta: borda irregular de pincel + lascas (com a base clara aparecendo na borda da lasca)
  const paintFilter = (id: string, freq: string, seed: number, c1: number, c2: number) => `<filter id="${id}" filterUnits="userSpaceOnUse" x="0" y="0" width="${BW}" height="${BH}" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="1" seed="3" result="rn"/>
      <feDisplacementMap in="SourceGraphic" in2="rn" scale="1.5" xChannelSelector="R" yChannelSelector="G" result="d"/>
      <feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="2" seed="${seed}" result="n0"/>
      <feColorMatrix in="n0" type="matrix" values="${a1}" result="n1"/>
      <feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="1" seed="${seed + 1}" result="d0"/>
      <feColorMatrix in="d0" type="matrix" values="${a1}" result="d1"/>
      <feComposite in="n1" in2="d1" operator="arithmetic" k2="1" k3=".2" k4="-.1" result="m"/>
      <feColorMatrix in="m" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  -220 0 0 0 ${(220 * c1).toFixed(2)}" result="mP"/>
      <feColorMatrix in="m" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  -220 0 0 0 ${(220 * c2).toFixed(2)}" result="mU"/>
      <feComposite in="d" in2="mP" operator="in" result="paint"/>
      <feFlood flood-color="#a3967c" result="pc"/>
      <feComposite in="pc" in2="d" operator="in" result="pr0"/>
      <feComposite in="pr0" in2="mU" operator="in" result="primer"/>
      <feMerge><feMergeNode in="primer"/><feMergeNode in="paint"/></feMerge>
    </filter>`;

  const allPlanks = planks.map((p) => `<path d="${p.d}"/>`).join("");
  const V = SIGN_VIEW;

  return `<svg viewBox="${V.x} ${V.y} ${V.w} ${V.h}" width="${V.w}" height="${V.h}">
  <defs>
    <text id="sg-title" x="${T.x}" y="${T.y}" text-anchor="middle" style="font-family:var(--tv-abril),Georgia,serif" font-size="60" word-spacing="9" letter-spacing=".6">Dhjulian's Game</text>
    <text id="sg-sub" x="${S.x}" y="${S.y}" text-anchor="middle" style="font-family:var(--tv-playfair),Georgia,serif" font-weight="900" font-size="18" letter-spacing="5.5">MASMORRA DE CARTAS</text>
    <clipPath id="sg-clip">${allPlanks}</clipPath>
    ${planks.map(albedo).join("")}${planks.map(light).join("")}
    <linearGradient id="sg-ironEdge" x1="0" x2="1"><stop offset="0" stop-color="#0c0a08"/><stop offset=".3" stop-color="#4d4640"/><stop offset=".42" stop-color="#7d756c"/><stop offset=".7" stop-color="#28221e"/><stop offset="1" stop-color="#0a0807"/></linearGradient>
    <linearGradient id="sg-ironFace" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6c645b"/><stop offset=".45" stop-color="#2f2924"/><stop offset="1" stop-color="#0d0b09"/></linearGradient>
    <linearGradient id="sg-nailHead" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8d8377"/><stop offset=".42" stop-color="#5a4f45"/><stop offset=".5" stop-color="#3a322b"/><stop offset="1" stop-color="#1c1612"/></linearGradient>
    <radialGradient id="sg-rustHalo"><stop offset="0" stop-color="rgba(70,28,8,.55)"/><stop offset=".55" stop-color="rgba(90,38,12,.22)"/><stop offset="1" stop-color="rgba(90,38,12,0)"/></radialGradient>
    <linearGradient id="sg-rustDrip" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgba(96,38,10,.8)"/><stop offset=".5" stop-color="rgba(110,48,14,.4)"/><stop offset="1" stop-color="rgba(110,48,14,0)"/></linearGradient>
    <radialGradient id="sg-lamp" gradientUnits="userSpaceOnUse" cx="230" cy="10" r="340" fx="220" fy="0" gradientTransform="translate(230 10) scale(1 .62) translate(-230 -10)">
      <stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#e7dccd"/><stop offset=".8" stop-color="#8c7c6c"/><stop offset="1" stop-color="#4a4038"/></radialGradient>
    <linearGradient id="sg-low" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#f2ece4"/><stop offset="1" stop-color="#8f8172"/></linearGradient>
    <filter id="sg-crackf" filterUnits="userSpaceOnUse" x="0" y="0" width="${BW}" height="${BH}" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency=".11 .07" numOctaves="3" seed="12" result="c0"/>
      <feColorMatrix in="c0" type="matrix" values="${a1}" result="c1"/>
      <feComponentTransfer in="c1"><feFuncR type="table" tableValues="${Array.from({ length: 97 }, (_, i) => (i % 12 === 6 ? 1 : 0)).join(" ")}"/></feComponentTransfer>
      <feColorMatrix type="matrix" values="0 0 0 0 .07  0 0 0 0 .03  0 0 0 0 .015  .3 0 0 0 0"/>
    </filter>
    <mask id="sg-titlem" maskUnits="userSpaceOnUse" x="0" y="0" width="${BW}" height="${BH}"><use href="#sg-title" fill="#fff"/></mask>
    ${paintFilter("sg-paint1", ".034 .07", 23, 0.655, 0.672)}
    ${paintFilter("sg-paint2", ".05 .09", 31, 0.69, 0.703)}
    <filter id="sg-dirtf" filterUnits="userSpaceOnUse" x="0" y="0" width="${BW}" height="${BH}" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency=".045 .14" numOctaves="4" seed="17" result="n0"/>
      <feColorMatrix in="n0" type="matrix" values="1.1 0 0 0 .38  1.1 0 0 0 .35  1.1 0 0 0 .3  0 0 0 0 1"/>
    </filter>
    <filter id="sg-grimef" filterUnits="userSpaceOnUse" x="0" y="0" width="${BW}" height="${BH}" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency=".02 .06" numOctaves="4" seed="41" result="n0"/>
      <feColorMatrix in="n0" type="matrix" values="${a1}" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 .06  0 0 0 0 .035  0 0 0 0 .02  5 0 0 0 -2.1"/>
    </filter>
    <radialGradient id="sg-edge" gradientUnits="userSpaceOnUse" cx="260" cy="70" r="300" gradientTransform="translate(260 70) scale(1 .32) translate(-260 -70)">
      <stop offset=".45" stop-color="#000"/><stop offset=".85" stop-color="#777"/><stop offset="1" stop-color="#fff"/></radialGradient>
    <mask id="sg-edgem" maskUnits="userSpaceOnUse" x="0" y="0" width="${BW}" height="${BH}"><rect width="${BW}" height="${BH}" fill="url(#sg-edge)"/></mask>
  </defs>

  ${chain(112, V.y)}${chain(408, V.y)}

  <!-- fundo escuro que aparece nas frestas entre as tábuas -->
  <rect x="26" y="3" width="468" height="${BH - 6}" fill="#060302"/>
  <!-- espessura das tábuas (face de cima, pegando luz) -->
  ${planks.map((p) => `<path d="${p.d}" transform="translate(1.2 -2.6)" fill="#5a4129"/>`).join("")}

  <!-- madeira -->
  ${planks.map((p, i) => `<path d="${p.d}" fill="#000" filter="url(#sg-wa${i})"/>`).join("")}

  <!-- letreiro pintado -->
  <g clip-path="url(#sg-clip)">
    <g filter="url(#sg-paint1)">
      <g fill="#100503" stroke="#100503" stroke-width="3.2" stroke-linejoin="round">${outline}</g>
      <g fill="#5c170e">${shade}</g>
      <use href="#sg-title" fill="#c4a874"/>
      <g mask="url(#sg-titlem)"><rect width="${BW}" height="${BH}" filter="url(#sg-crackf)"/></g>
    </g>
    <g filter="url(#sg-paint2)">
      <g fill="#100503" stroke="#100503" stroke-width="2" stroke-linejoin="round">${subOut}
        <g class="suitL"><path d="${spade}"/></g><g class="suitR"><path d="${heart}"/></g></g>
      <g fill="#5c170e">${subShade}</g>
      <use href="#sg-sub" fill="#c2a571"/>
      <g class="suitL"><path d="${spade}" fill="#c2a571"/></g>
      <g class="suitR"><path d="${heart}" fill="#8e2416"/></g>
    </g>
    <!-- sujeira acumulada nas pontas e embaixo -->
    <g mask="url(#sg-edgem)"><rect width="${BW}" height="${BH}" filter="url(#sg-grimef)"/></g>
  </g>

  <!-- tinta e madeira encardidas (fumaça de lampião e mãos sujas) -->
  <g style="mix-blend-mode:multiply" clip-path="url(#sg-clip)"><rect width="${BW}" height="${BH}" filter="url(#sg-dirtf)"/></g>
  ${nails}

  <!-- relevo do veio e quinas: luz difusa sobre madeira e tinta -->
  <g style="mix-blend-mode:multiply">${planks.map((p, i) => `<path d="${p.d}" fill="#fff" filter="url(#sg-wl${i})"/>`).join("")}</g>
  <!-- luz do lampião vindo de cima, cantos e base mais escuros -->
  <g style="mix-blend-mode:multiply" clip-path="url(#sg-clip)"><rect x="-4" y="-4" width="${BW + 8}" height="${BH + 8}" fill="url(#sg-lamp)"/><rect x="-4" y="-4" width="${BW + 8}" height="${BH + 8}" fill="url(#sg-low)"/></g>
  </svg>`;
}
