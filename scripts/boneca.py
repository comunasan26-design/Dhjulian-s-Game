"""
Prepara a personagem feminina (a "boneca": modelo comprado, feito no Meshy) para o editor de personagem.

    python3.11 -m pip install bpy==4.4.0          (uma vez; o bpy é o Blender como módulo do Python)
    python3.11 -I scripts/boneca.py [qualidade=arquivo ...]
ou, com o Blender instalado:
    blender -b -P scripts/boneca.py -- [qualidade=arquivo ...]

Três qualidades do mesmo modelo (baixa, media, alta). Sem argumentos, usa Modelo/baixa.*, Modelo/media.* e
Modelo/alta.* (.blend ou .glb) que existirem; com argumentos (ex.: media=Modelo/outro.glb), só essas. Grava
public/personagem/boneca-<qualidade>.glb e src/components/avatar/boneca-arquivo.ts (endereços com o hash do
conteúdo e o tamanho de cada arquivo; precisa das três prontas).

O modelo vem como uma malha só (corpo, roupa e cabelo fundidos, em pose T) com uma textura. Aqui ele vira:
  - "corpo": pele e roupa, com os braços baixados (pose A) e as deformações do editor como shape keys
    (busto, cintura, quadril e coxas, para menos e para mais);
  - "cabelo": as faces do cabelo separadas pela cor da textura, com as mesmas deformações (as mechas da frente
    acompanham o busto) — o tamanho do cabelo é cortado no navegador, pela altura de cada pixel;
  - "nuca": pescoço, ombros e alto das costas refeitos (o modelo não tem pele embaixo do cabelo) para os cabelos
    curto e médio, por cima dos furos e, em degradê (alfa por vértice), da pele em volta;
  - "orelhas": orelhas de elfo, que atravessam o cabelo;
  - as duas peças novas são pintadas por vértice com a pele em volta (a UV delas aponta para um ponto de pele lisa).
Medidas e pontos que o navegador usa (olhos e pálpebras, para a íris e os monólidos; cor e alturas dos cortes do
cabelo) vão em `extras` do nó "corpo".

Tudo em metros, com a boneca de 1,70 m, pés em z = 0 e o rosto para -y (no glTF: y para cima, rosto para +z).
"""
import glob
import hashlib
import json
import math
import os
import sys

import bpy  # (antes do bmesh: o bmesh vem do bpy)
import bmesh
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "personagem")
HEIGHT = 1.70

# ---------------------------------------------------------------- utilidades


def smooth(a, b, x):
    t = np.clip((np.asarray(x, dtype=np.float64) - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def bump(c, r, x):
    """1 em c, 0 a partir de c ± r (cosseno)"""
    t = np.clip(np.abs(np.asarray(x, dtype=np.float64) - c) / r, 0.0, 1.0)
    return 0.5 + 0.5 * np.cos(np.pi * t)


QUALITIES = ("baixa", "media", "alta")
# texturas de cada qualidade: (relevo, rugosidade/metal, qualidade do WebP); a cor fica em 2048 em todas
TEXTURES = {"baixa": (1024, 512, 88), "media": (2048, 1024, 90), "alta": (2048, 2048, 92)}


def sources():
    """
    Os modelos de cada qualidade: argumentos qualidade=arquivo (baixa, media, alta) ou, sem argumentos, os arquivos
    Modelo/baixa.*, Modelo/media.* e Modelo/alta.* (.blend ou .glb) que existirem.
    """
    a = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
    a = [x for x in a if not x.endswith(".py")]
    out = {}
    for x in a:
        q, _, f = x.partition("=")
        if q not in QUALITIES or not f:
            sys.exit(f"argumento inválido: {x} (use qualidade=arquivo, qualidade: {', '.join(QUALITIES)})")
        out[q] = os.path.abspath(f)
    if not a:
        for q in QUALITIES:
            found = [f for ext in ("blend", "glb") for f in glob.glob(os.path.join(ROOT, "Modelo", f"{q}.{ext}"))]
            if found:
                out[q] = found[0]
    if not out:
        sys.exit("Coloque os modelos em Modelo/ (baixa.blend ou baixa.glb, media.glb, alta.glb) ou passe qualidade=arquivo.")
    return out


def pixels(img):
    w, h = img.size
    a = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(h, w, 4)


def rgb_to_hsv(c):
    """c: (..., 3) em 0..1 -> h (graus), s, v"""
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    mx, mn = c.max(-1), c.min(-1)
    d = mx - mn
    h = np.zeros_like(mx)
    m = d > 1e-6
    rr = m & (mx == r)
    gg = m & (mx == g) & ~rr
    bb = m & ~rr & ~gg
    h[rr] = (60 * ((g - b)[rr] / d[rr]) + 360) % 360
    h[gg] = 60 * ((b - r)[gg] / d[gg]) + 120
    h[bb] = 60 * ((r - g)[bb] / d[bb]) + 240
    s = np.where(mx > 1e-6, d / np.maximum(mx, 1e-6), 0)
    return h, s, mx


# ---------------------------------------------------------------- leitura


class Model:
    """A malha original: vértices (n, 3), triângulos (m, 3), UV por canto (m, 3, 2) e as imagens do material."""

    def __init__(self, path):
        if path.lower().endswith((".glb", ".gltf")):
            bpy.ops.wm.read_factory_settings(use_empty=True)
            bpy.ops.import_scene.gltf(filepath=path)
        else:
            bpy.ops.wm.open_mainfile(filepath=path, load_ui=False, use_scripts=False)
        obj = max((o for o in bpy.data.objects if o.type == "MESH"), key=lambda o: len(o.data.polygons))
        me = obj.data
        me.transform(obj.matrix_world)
        obj.matrix_world.identity()
        bm = bmesh.new()
        bm.from_mesh(me)
        # (o glTF repete os vértices nas costuras da textura: aqui eles voltam a ser um só, como no .blend)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
        bm.to_mesh(me)
        bm.free()
        self.V = np.array([v.co[:] for v in me.vertices], dtype=np.float64)
        self.F = np.array([p.vertices[:] for p in me.polygons], dtype=np.int64)
        uv = np.empty(len(me.loops) * 2, np.float32)
        me.uv_layers.active.data.foreach_get("uv", uv)
        loops = np.array([p.loop_indices[:] for p in me.polygons])
        self.UV = uv.reshape(-1, 2)[loops].astype(np.float64)
        self.material = me.materials[0]
        nodes = self.material.node_tree
        bsdf = next(n for n in nodes.nodes if n.type == "BSDF_PRINCIPLED")

        def image_into(sock):
            stack = [sock]
            while stack:
                s = stack.pop()
                for link in s.links:
                    n = link.from_node
                    if n.type == "TEX_IMAGE":
                        return n.image
                    stack.extend(i for i in n.inputs if i.is_linked)
            return None

        self.base = image_into(bsdf.inputs["Base Color"])
        self.normal = image_into(bsdf.inputs["Normal"])
        self.orm = image_into(bsdf.inputs["Roughness"])
        self.obj = obj


# ---------------------------------------------------------------- classificação das faces


def face_colors(m: Model, tex):
    """cor mediana de 4 pontos de cada triângulo na textura (sRGB 0..1)"""
    h, w = tex.shape[:2]
    pts = []
    for wts in [(1 / 3, 1 / 3, 1 / 3), (0.6, 0.2, 0.2), (0.2, 0.6, 0.2), (0.2, 0.2, 0.6)]:
        p = (m.UV * np.array(wts)[None, :, None]).sum(1)
        x = np.clip((p[:, 0] * w).astype(int), 0, w - 1)
        y = np.clip((p[:, 1] * h).astype(int), 0, h - 1)
        pts.append(tex[y, x, :3])
    return np.median(np.stack(pts), axis=0)


def face_adjacency(F):
    edges = {}
    adj = [[] for _ in range(len(F))]
    for f, tri in enumerate(F):
        for k in range(3):
            a, b = sorted((tri[k], tri[(k + 1) % 3]))
            if (a, b) in edges:
                g = edges[(a, b)]
                adj[f].append(g)
                adj[g].append(f)
            else:
                edges[(a, b)] = f
    return adj


def components(mask, adj):
    lab = -np.ones(len(mask), int)
    k = 0
    for i in np.where(mask)[0]:
        if lab[i] >= 0:
            continue
        st = [i]
        lab[i] = k
        while st:
            x = st.pop()
            for y in adj[x]:
                if mask[y] and lab[y] < 0:
                    lab[y] = k
                    st.append(y)
        k += 1
    return lab, k


def hair_faces(m: Model, col, adj):
    """
    Cabelo = faces cor de palha (loiro), num pedaço grande e ligado à cabeça. Ilhas pequenas de outra cor no meio
    do cabelo (sombra entre as mechas) também são cabelo; os enfeites (rosa, fitas) e os debruns dourados da saia não.
    """
    h, s, v = rgb_to_hsv(col)
    blond = (h > 22) & (h < 58) & (s > 0.15) & (v > 0.3)
    cz = m.V[m.F].mean(1)[:, 2]
    lab, k = components(blond, adj)
    keep = np.zeros(len(m.F), bool)
    for c in range(k):
        sel = lab == c
        if sel.sum() > 20 and cz[sel].max() > 1.40:
            keep |= sel
    lab, k = components(~keep, adj)
    for c in range(k):
        sel = lab == c
        if sel.sum() < 60 and cz[sel].min() > 0.8:
            border = {y for x in np.where(sel)[0] for y in adj[x] if not sel[y]}
            if all(keep[y] for y in border):
                keep |= sel
    return keep


def hair_tips(V, F, col, adj, hair, holes):
    """
    Mechas soltas: pedacinhos cor de cabelo deitados na pele (pontas encostadas nos ombros, no peito, nas costas) que
    não se ligam ao resto do cabelo. Ficavam no corpo e apareciam como riscos no cabelo curto. São os pequenos (até
    10 cm²) que estão em cima de onde falta pele (onde o cabelo encostava), acima do espartilho (a renda e o debrum do
    alto dele, cor de creme, também ficam perto dos furos nas costas) e mais saturados que a renda.
    """
    from mathutils import Vector
    from mathutils.kdtree import KDTree

    h, s, v = rgb_to_hsv(col)
    blond = (h > 22) & (h < 58) & (s > 0.26) & (v > 0.3) & ~hair & (V[F][..., 2].min(1) > 1.22)
    lab, k = components(blond, adj)
    if not k or not len(holes):
        return np.zeros(len(F), bool)
    t = V[F]
    area = 0.5 * np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1)
    kd = KDTree(len(holes))
    for i, p in enumerate(holes):
        kd.insert(Vector(p), i)
    kd.balance()
    idx = np.where(blond)[0]
    near = np.array([kd.find(Vector(p))[2] for p in t[idx].mean(1)])
    comp_area = np.bincount(lab[idx], weights=area[idx], minlength=k)
    comp_near = np.full(k, np.inf)
    np.minimum.at(comp_near, lab[idx], near)
    tip = (comp_area < 0.001) & (comp_near < 0.015)
    return blond & tip[np.maximum(lab, 0)]


# ---------------------------------------------------------------- pose: braços para baixo


ARM_DOWN = math.radians(52)


def arm_rig(V, F, hair):
    """Ombro e eixo do braço (pose T: braço ao longo de x) medidos nos vértices do antebraço."""
    body_v = np.zeros(len(V), bool)
    body_v[F[~hair].ravel()] = True
    rig = {}
    for side in (1, -1):
        sel = body_v & (V[:, 0] * side > 0.42) & (V[:, 2] > 1.0)
        y, z = V[sel, 1].mean(), V[sel, 2].mean()
        rig[side] = np.array([0.17 * side, y, z])
    return rig


def arm_weights(V, rig, frozen):
    """peso do braço em cada vértice: 0 no tronco, 1 do ombro para fora (com transição na cava)"""
    w = np.zeros(len(V))
    for side, piv in rig.items():
        ax = V[:, 0] * side
        d = np.hypot(V[:, 1] - piv[1], V[:, 2] - piv[2])
        near = 1 - smooth(0.085, 0.14, d)
        far = (ax > 0.27) & (V[:, 2] > 1.0)
        ws = smooth(0.115, 0.235, ax) * np.where(far, 1.0, near)
        w = np.where(ax > 0, ws, w)
    w[frozen] = 0
    return w


def pose_arms(V, rig, w):
    out = V.copy()
    for side, piv in rig.items():
        a = ARM_DOWN * side
        c, s = math.cos(a), math.sin(a)
        # rotação em torno de y: x' = x cos + z sin, z' = -x sin + z cos (o braço desce)
        R = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
        sel = (V[:, 0] * side > 0) & (w > 0)
        p = V[sel] - piv
        rot = p @ R.T + piv
        out[sel] = V[sel] + (rot - V[sel]) * w[sel, None]
    return out


# ---------------------------------------------------------------- deformações do editor (campos no espaço)


class Body:
    """Medidas tiradas da malha posada (alturas da cintura e do quadril, bico do busto, eixos das coxas)."""

    def __init__(self, V, F, hair, arm_w, col):
        self.V = V
        # tronco: as faces de pele e roupa longe dos braços. As medidas saem de fatias da malha (os pontos onde as
        # arestas cruzam cada altura), e não dos vértices: assim dão o mesmo nas três qualidades, com poucos ou muitos
        # vértices
        c = V[F].mean(1)
        torso = (~hair) & (arm_w[F].max(1) < 0.01) & (np.abs(c[:, 0]) < 0.2)
        tri = V[F[torso]]

        def cut(z):
            pts = []
            for a, b in ((0, 1), (1, 2), (2, 0)):
                za, zb = tri[:, a, 2], tri[:, b, 2]
                x = (za - z) * (zb - z) < 0
                t = (z - za[x]) / (zb[x] - za[x])
                pts.append(tri[x, a] + t[:, None] * (tri[x, b] - tri[x, a]))
            return np.concatenate(pts)

        # cintura: a fatia mais estreita do espartilho entre o busto e o quadril
        zs = np.arange(0.95, 1.20, 0.005)
        widths = [np.ptp(cut(z)[:, 0]) for z in zs]
        self.waist = float(zs[int(np.argmin(widths))])
        sl = cut(self.waist)
        self.axis_y = (sl[:, 1].max() + sl[:, 1].min()) / 2
        # busto: o ponto mais à frente de cada lado, entre a cintura e os ombros (a 5 cm ou mais do meio: no meio
        # fica o laço do espartilho, que é mais saliente que o peito)
        self.bust = {}
        for side in (1, -1):
            best = None
            for z in np.arange(self.waist + 0.05, self.waist + 0.22, 0.005):
                p = cut(z)
                p = p[(p[:, 0] * side > 0.05) & (p[:, 0] * side < 0.13)]
                if len(p) and (best is None or p[:, 1].min() < best[1]):
                    best = p[np.argmin(p[:, 1])].copy()
            self.bust[side] = best
        # pernas: pele e meias por dentro da saia, abaixo do quadril
        h, s, v = rgb_to_hsv(col)
        skin = ((h < 25) | (h > 330)) & (s > 0.08) & (v > 0.6)
        fc = V[F].mean(1)
        leg_f = skin & (fc[:, 2] < self.waist - 0.2) & (fc[:, 2] > 0.35) & (np.abs(fc[:, 0]) < 0.2) & (arm_w[F].max(1) == 0)
        self.legs = {}
        for side in (1, -1):
            c = V[F[leg_f]].mean(1)
            c = c[c[:, 0] * side > 0.01]
            top = c[c[:, 2] > np.percentile(c[:, 2], 70)].mean(0)
            low = c[c[:, 2] < np.percentile(c[:, 2], 30)].mean(0)
            self.legs[side] = (top, low)
        self.hip = self.waist - 0.19

    def describe(self):
        return {
            "cintura": round(self.waist, 3),
            "quadril": round(self.hip, 3),
            "busto": {k: np.round(v, 3).tolist() for k, v in self.bust.items()},
            "pernas": {k: [np.round(a, 3).tolist() for a in v] for k, v in self.legs.items()},
        }

    def fields(self, P, arm_w):
        """deslocamento de cada ponto em cada shape key (os braços ficam fora de tudo)"""
        out = {}
        free = 1 - smooth(0.0, 0.3, arm_w)
        x, y, z = P[:, 0], P[:, 1], P[:, 2]
        ay = self.axis_y
        r_axis = np.hypot(x, y - ay)

        # busto: o peito cresce para frente e um tiquinho para baixo/para os lados, a partir de um centro dentro dele
        for sign, name in ((1, "bust+"), (-1, "bust-")):
            d = np.zeros_like(P)
            for side, apex in self.bust.items():
                c = apex + np.array([0.0, 0.055, 0.0])
                q = (P - c) / np.array([0.075, 0.07, 0.07])
                wgt = 1 - smooth(0.55, 1.15, np.linalg.norm(q, axis=1))
                # só para a frente do peito (as costas não mudam)
                wgt *= smooth(c[1] + 0.03, c[1] - 0.005, y)
                if sign > 0:
                    v = (P - c) * np.array([0.22, 0.42, 0.16]) + np.array([0.0, -0.006, -0.010])
                else:
                    v = -(P - c) * np.array([0.12, 0.55, 0.10])
                d += v * wgt[:, None]
            out[name] = d * free[:, None]

        # cintura: aperta/solta em volta do eixo do tronco, mais no meio do espartilho
        wz = bump(self.waist, 0.16, z) * (1 - smooth(0.24, 0.34, r_axis))
        for k, name in ((-0.16, "waist-"), (0.2, "waist+")):
            d = np.zeros_like(P)
            d[:, 0] = x * k * wz
            d[:, 1] = (y - ay) * k * 0.8 * wz
            out[name] = d * free[:, None]

        # quadril: alarga do alto do quadril para baixo; a saia acompanha (cada vez menos até a barra)
        wq = smooth(self.waist + 0.02, self.hip + 0.04, z) * (0.55 + 0.45 * smooth(0.15, self.hip - 0.05, z))
        for kx, ky, name in ((-0.13, -0.07, "hips-"), (0.2, 0.1, "hips+")):
            d = np.zeros_like(P)
            d[:, 0] = x * kx * wq
            d[:, 1] = (y - ay) * ky * wq
            out[name] = d * free[:, None]

        # coxas: engrossam em volta do eixo de cada coxa (quadril -> joelho)
        for k, name in ((-0.18, "thigh-"), (0.3, "thigh+")):
            d = np.zeros_like(P)
            for side, (top, low) in self.legs.items():
                a, b = top + np.array([0, 0, 0.06]), low
                ab = b - a
                t = np.clip(((P - a) @ ab) / (ab @ ab), -0.3, 1.3)
                q = a + t[:, None] * ab
                r = P - q
                dist = np.linalg.norm(r, axis=1)
                wgt = (1 - smooth(0.075, 0.12, dist)) * bump(0.25, 0.75, t) * (P[:, 0] * side > -0.01)
                d += r * (k * wgt)[:, None]
            out[name] = d * free[:, None]
        return out


# ---------------------------------------------------------------- textura: olhos e cabelo


def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def luminance(c):
    return c[..., 0] * 0.2126 + c[..., 1] * 0.7152 + c[..., 2] * 0.0722


def texels(tex, uv, pos):
    """
    Os pixels da textura dentro de cada triângulo (uv: (m, 3, 2)) e a posição 3D de cada um (pos: (m, 3, 3)).
    Devolve (x, y, cor, ponto 3D) de todos.
    """
    h, w = tex.shape[:2]
    out_x, out_y, out_p = [], [], []
    for t in range(len(uv)):
        a, b, c = uv[t] * np.array([w, h])
        x0, x1 = int(np.floor(min(a[0], b[0], c[0]))), int(np.ceil(max(a[0], b[0], c[0])))
        y0, y1 = int(np.floor(min(a[1], b[1], c[1]))), int(np.ceil(max(a[1], b[1], c[1])))
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        px, py = xs.ravel() + 0.5, ys.ravel() + 0.5
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-9:
            continue
        wa = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (py - c[1])) / d
        wb = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / d
        wc = 1 - wa - wb
        inside = (wa >= -0.02) & (wb >= -0.02) & (wc >= -0.02)
        if not inside.any():
            continue
        W = np.stack([wa, wb, wc], 1)[inside]
        out_x.append(xs.ravel()[inside])
        out_y.append(ys.ravel()[inside])
        out_p.append(W @ pos[t])
    x = np.clip(np.concatenate(out_x), 0, w - 1)
    y = np.clip(np.concatenate(out_y), 0, h - 1)
    return x, y, tex[y, x, :3], np.concatenate(out_p)


def gltf(p):
    """Blender (z para cima, rosto para -y) -> glTF (y para cima, rosto para +z)"""
    p = np.asarray(p, dtype=np.float64)
    return np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)


def find_eyes(V, F, UV, body_faces, tex):
    """íris (azul) nas faces da frente da cabeça: centro 3D de cada olho, raio e brilho médio (linear)"""
    c = V[F].mean(1)
    face = body_faces & (c[:, 2] > 1.45) & (c[:, 2] < 1.62) & (c[:, 1] < -0.02) & (np.abs(c[:, 0]) < 0.1)
    x, y, col, p = texels(tex, UV[face], V[F[face]])
    h, s, v = rgb_to_hsv(col)
    blue = (h > 185) & (h < 255) & (s > 0.3) & (v > 0.2)
    eyes = []
    for side in (1, -1):
        sel = blue & (p[:, 0] * side > 0)
        q = p[sel]
        ctr = q.mean(0)
        r = np.percentile(np.linalg.norm(q - ctr, axis=1), 95)
        eyes.append({"centro": ctr, "raio": r, "px": (x[sel], y[sel])})
    lum = float(luminance(srgb_to_linear(col[blue])).mean())
    return eyes, lum


# ---------------------------------------------------------------- malhas de saída


def build_object(name, V, F, UV, material, keys=None, colors=None):
    """
    objeto novo com os triângulos F (índices em V), UV por canto, shape keys {nome: deslocamento por vértice} e,
    se vier, cor (linear) por vértice
    """
    used = np.unique(F)
    remap = -np.ones(len(V), int)
    remap[used] = np.arange(len(used))
    me = bpy.data.meshes.new(name)
    me.from_pydata(V[used].tolist(), [], remap[F].tolist())
    uv = me.uv_layers.new(name="UVMap")
    uv.data.foreach_set("uv", UV.reshape(-1).astype(np.float32))
    me.materials.append(material)
    if colors is not None:
        ca = me.color_attributes.new("Cor", "FLOAT_COLOR", "POINT")
        c = colors[used]
        rgba = c if c.shape[1] == 4 else np.concatenate([c, np.ones((len(used), 1))], 1)
        ca.data.foreach_set("color", rgba.astype(np.float32).ravel())
        me.color_attributes.active_color = ca
    for p in me.polygons:
        p.use_smooth = True
    me.validate()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    if keys:
        obj.shape_key_add(name="Basis", from_mix=False)
        for k, d in keys.items():
            sk = obj.shape_key_add(name=k, from_mix=False)
            co = (V[used] + d[used]).astype(np.float32).ravel()
            sk.data.foreach_set("co", co)
    return obj, used


def skin_uv(V, F, UV, col, faces):
    """UV de um pedaço de pele lisa do colo (cor de pele mediana), para pintar peças novas com a mesma pele"""
    h, s, v = rgb_to_hsv(col)
    c = V[F].mean(1)
    skin = faces & ((h < 25) | (h > 330)) & (s > 0.08) & (v > 0.6) & (c[:, 2] > 1.28) & (c[:, 2] < 1.4) & (np.abs(c[:, 0]) < 0.1)
    idx = np.where(skin)[0]
    med = np.median(col[idx], 0)
    best = idx[np.argmin(np.linalg.norm(col[idx] - med, axis=1))]
    return UV[best].mean(0)


def laplace(R, known, iters=3000):
    """preenche R onde known é falso com a média dos vizinhos (θ periódico nas colunas; derivada zero nas pontas de z)"""
    R = R.copy()
    R[~known] = R[known].mean(0)
    for _ in range(iters):
        up = np.concatenate([R[1:2], R[:-1]])
        dn = np.concatenate([R[1:], R[-2:-1]])
        avg = (np.roll(R, 1, 1) + np.roll(R, -1, 1) + up + dn) / 4
        R = np.where(known if R.ndim == 2 else known[..., None], R, avg)
    return R


def nape(V, F, UV, tex, faces, col, arm_w, cut_top):
    """
    Pescoço, ombros e alto das costas embaixo do cabelo (o modelo não tem pele ali: o cabelo é a superfície).
    Em volta do eixo do pescoço, para cada ângulo e altura, um raio de dentro para fora acha a pele que existe (a
    primeira superfície que ele atravessa saindo do corpo; se o que ele acha está virado para dentro, é outra coisa
    vista por um furo, como o braço). Onde não há pele, o raio vem da média dos vizinhos (equação de Laplace na grade).
    A malha nova cobre esses lugares e, cada vez mais transparente, a pele em volta deles (sem emenda). A cor de cada
    vértice vem do mesmo jeito: a da pele pintada em volta, esticada para dentro do buraco; o alfa diz quanto cobre.
    """
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree

    c = V[F].mean(1)
    h, s, v = rgb_to_hsv(col)
    skin = ((h < 25) | (h > 330)) & (s > 0.08) & (v > 0.6)
    # (os enfeites do cabelo e as fitas penduradas do lado da cabeça não contam)
    # (os braços contam: saindo de dentro, o raio acha o ombro e o lado do tronco antes deles; o braço só aparece
    # pelos furos, e virado para dentro)
    use = faces & ~((np.abs(c[:, 0]) > 0.075) & (c[:, 2] > 1.3) & ~skin)
    fidx = np.where(use)[0]
    tree = BVHTree.FromPolygons([tuple(p) for p in V], [tuple(f) for f in F[use]])
    th_, tw_ = tex.shape[:2]
    # eixo: do meio do tronco (y = 0) ao meio do pescoço
    neck = (V[:, 2] > 1.37) & (V[:, 2] < 1.41) & (np.abs(V[:, 0]) < 0.02) & (arm_w == 0)
    neck_y = V[neck & np.isin(np.arange(len(V)), F[use].ravel()), 1].min() + 0.045
    z0, z1, dz = 1.04, cut_top, 0.006
    zs = np.arange(z0, z1 + 1e-6, dz)
    T = 144
    th = np.arange(T) / T * 2 * np.pi
    axis_y = lambda z: neck_y * smooth(1.22, 1.38, z)
    R = np.zeros((len(zs), T))
    C = np.zeros((len(zs), T, 3))
    known = np.zeros((len(zs), T), bool)
    known_c = np.zeros((len(zs), T), bool)
    # pele com a sombra do cabelo pintada na textura (manchas cor de palha onde o cabelo encostava): nem entra na cor
    # da cobertura nem a impede de cobrir (o colar e a cruz, linhas mais escuras, e a renda do espartilho, mais clara
    # e menos saturada, ficam de fora)
    tan = np.zeros((len(zs), T), bool)
    for i, z in enumerate(zs):
        ay = float(axis_y(z))
        for j, t in enumerate(th):
            d = Vector((math.sin(t), -math.cos(t), 0.0))
            loc, nor, fi, dist = tree.ray_cast(Vector((0.0, ay, z)), d, 0.6)
            if loc is None or nor.dot(d) < 0.05:
                continue
            R[i, j] = math.hypot(loc.x, loc.y - ay)
            known[i, j] = True
            # cor da textura no ponto (coordenadas baricêntricas no triângulo)
            f = fidx[fi]
            a, b, cc = (V[k] for k in F[f])
            m = np.array([b - a, cc - a]).T
            wb, wc = np.linalg.lstsq(m, np.array(loc) - a, rcond=None)[0]
            uv = UV[f][0] * (1 - wb - wc) + UV[f][1] * wb + UV[f][2] * wc
            px = tex[int(np.clip(uv[1] * th_, 0, th_ - 1)), int(np.clip(uv[0] * tw_, 0, tw_ - 1)), :3]
            hh, ss, vv = rgb_to_hsv(px[None])
            # (a pele é rosada, matiz até uns 20; a mancha de sombra é cor de palha, 21 a 35)
            if ((hh < 21) | (hh > 330))[0] and ss[0] > 0.05 and vv[0] > 0.6:
                C[i, j] = srgb_to_linear(px)
                known_c[i, j] = True
            elif 21 <= hh[0] < 35 and 0.24 < ss[0] < 0.45 and vv[0] > 0.62:
                tan[i, j] = True
            # (no alto dos ombros, longe do colar, a mancha é mais escura)
            elif abs(math.sin(t)) > 0.7 and R[i, j] > 0.12 and 21 <= hh[0] < 40 and 0.24 < ss[0] < 0.6 and vv[0] > 0.4:
                tan[i, j] = True
    # o corpo é simétrico e os enfeites não: um ponto bem mais longe que o do outro lado (a fita pendurada do lado da
    # cabeça) não é pele, e virava um espinho saindo da nuca
    mirror = (-np.arange(T)) % T
    Rm = np.where(known[:, mirror], R[:, mirror], np.inf)
    odd = known & (R > Rm + 0.03)
    known &= ~odd
    known_c &= ~odd
    tan &= ~odd
    if not (~known).any():
        return None
    # no alto (o pescoço, já dentro do cabelo) o que falta é do tamanho do pescoço que existe na mesma altura: sem isso
    # a média puxava a largura dos ombros para cima e a nuca virava uma corcunda
    fixed = known.copy()
    for i, z in enumerate(zs):
        if z >= cut_top - 0.035 and known[i].any() and not known[i].all():
            R[i, ~known[i]] = np.median(R[i, known[i]])
            fixed[i] = True
    R = laplace(R, fixed)
    # costas chapadas: subindo, nenhum ponto refeito fica mais para trás que a fileira de baixo, e perto do pescoço
    # as costas descem até ele em rampa (sem degrau); depois, uma suavizada de lado a lado (sem sulco no meio)
    def flatten():
        for j, t in enumerate(th):
            back = -math.cos(t)
            if back < 0.5:
                continue
            for i in range(1, len(zs)):
                if known[i, j]:
                    continue
                ay0, ay1 = float(axis_y(zs[i - 1])), float(axis_y(zs[i]))
                slope = 0.9 * smooth(1.28, 1.38, zs[i])
                limit = ay0 + back * R[i - 1, j] - slope * dz
                # (nunca mais fino que um pescoço)
                R[i, j] = max(min(R[i, j], (limit - ay1) / back), 0.04)

    # alisa e aplaina juntos até assentar (sem quinas onde a trava das costas pega)
    for _ in range(400):
        up = np.concatenate([R[1:2], R[:-1]])
        dn = np.concatenate([R[1:], R[-2:-1]])
        R = np.where(fixed, R, (np.roll(R, 1, 1) + np.roll(R, -1, 1) + up + dn) / 4)
        flatten()
    C = laplace(C, known_c)
    AY = np.array([float(axis_y(z)) for z in zs])[:, None]
    P = np.stack([np.sin(th)[None] * R, AY - np.cos(th)[None] * R, np.broadcast_to(zs[:, None], R.shape)], -1)
    # normais da grade (para fora; uma orientação só para a grade toda: no alto dos ombros a normal é quase vertical e
    # o sinal ponto a ponto erraria)
    around = np.roll(P, -1, 1) - np.roll(P, 1, 1)
    vert = np.concatenate([P[1:2] - P[0:1], P[2:] - P[:-2], P[-1:] - P[-2:-1]])
    n = np.cross(around, vert)
    out_dir = np.stack([np.sin(th)[None] * np.ones_like(R), -np.cos(th)[None] * np.ones_like(R), np.zeros_like(R)], -1)
    n *= np.sign((n * out_dir).sum())
    n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-12
    # quanto a malha cobre (alfa de cada vértice): tudo nos furos; em volta, por cima da pele que existe, cada vez
    # menos até sumir a 4 cm. Assim a beira serrilhada do furo (os triângulos de onde o cabelo encostava) e as sombras
    # de cabelo pintadas ali na textura somem num degradê, em vez de uma emenda em zigue-zague. Nunca por cima do que
    # não é pele (roupa, o colar), a não ser na beira do furo.
    hole = ~known
    flat = P.reshape(-1, 3)
    hp = flat[hole.ravel()]
    dist = np.zeros(R.size)
    idx = np.where(known.ravel())[0]
    for part in np.array_split(idx, max(1, len(idx) // 400)):
        dist[part] = np.sqrt(((flat[part, None, :] - hp[None]) ** 2).sum(-1)).min(1)
    dist = dist.reshape(R.shape)
    alpha = np.where(hole, 1.0, 1 - smooth(0.008, 0.04, dist))
    # as manchas de sombra do cabelo mais longe dos furos (no alto do ombro, onde o cabelo comprido caía) também somem:
    # cobertas, com meia casa de degradê em volta
    near_tan = tan | np.roll(tan, 1, 1) | np.roll(tan, -1, 1) | np.concatenate([tan[1:], tan[-1:]]) | np.concatenate([tan[:1], tan[:-1]])
    alpha = np.maximum(alpha, np.where(tan, 1.0, np.where(near_tan & known, 0.5, 0.0)))
    # a grade é horizontal: no alto dos ombros (quase deitado) a reta entre duas fileiras passa por cima da pele, e a
    # cobertura ficava solta no ar (uma lâmina clara na silhueta). Onde a pele já existe e a folga passa de 1,5 mm, a
    # cobertura some
    gap = np.zeros(R.shape)
    for i in range(len(zs)):
        for j in range(T):
            if not known[i, j]:
                continue
            for i2, j2, zm, tm in ((i + 1, j, zs[i] + dz / 2, th[j]), (i, (j + 1) % T, zs[i], th[j] + math.pi / T)):
                if i2 >= len(zs) or not known[i2, j2]:
                    continue
                ay = float(axis_y(zm))
                d = Vector((math.sin(tm), -math.cos(tm), 0.0))
                loc, nor, _, _ = tree.ray_cast(Vector((0.0, ay, zm)), d, 0.6)
                if loc is None or nor.dot(d) < 0.05:
                    continue
                nn = n[i, j] + n[i2, j2]
                g = ((R[i, j] + R[i2, j2]) / 2 - math.hypot(loc.x, loc.y - ay)) * float(np.dot(d, nn) / (np.linalg.norm(nn) + 1e-12))
                gap[i, j] = max(gap[i, j], g)
                gap[i2, j2] = max(gap[i2, j2], g)
    # (longe dos furos: colada neles ela tem que ser opaca, senão o avesso do modelo aparece pelo furo)
    alpha = np.where(known, alpha * (1 - smooth(0.0015, 0.004, gap) * smooth(0.012, 0.02, dist)), alpha)
    # o que não é pele fica descoberto, e uma casa em volta também, com mais meia de degradê (o colar é fino: a grade
    # passa ao lado dele, e a cobertura por cima o deixava borrado). Colado no furo, o que não tem cor de pele é a
    # beira dele (os triângulos onde o cabelo encostava): esse é coberto
    def grow(m):
        return m | np.roll(m, 1, 1) | np.roll(m, -1, 1) | np.concatenate([m[1:], m[-1:]]) | np.concatenate([m[:1], m[:-1]])

    keep = known & ~known_c & ~tan & (dist > 0.012)
    k1 = grow(keep)
    hold = np.where(k1, 1.0, np.where(grow(k1), 0.5, 0.0))
    alpha = np.where(known & (dist > 0.012), alpha * (1 - hold), alpha)
    # um tico para fora da pele (a beira do furo fica por baixo; o material ainda puxa a profundidade para a frente)
    P = P + n * 0.0015
    verts, colors, ids = [], [], -np.ones((len(zs), T), int)
    for i in range(len(zs)):
        for j in range(T):
            ids[i, j] = len(verts)
            verts.append(tuple(P[i, j]))
            colors.append((*C[i, j], alpha[i, j]))
    faces_out = []
    for i in range(len(zs) - 1):
        for j in range(T):
            k = (j + 1) % T
            if max(alpha[i, j], alpha[i, k], alpha[i + 1, j], alpha[i + 1, k]) > 0.002:
                a, b, cc, d = ids[i, j], ids[i, k], ids[i + 1, k], ids[i + 1, j]
                faces_out += [(a, cc, b), (a, d, cc)]
    print(f"nuca: {int((~known).sum())} pontos refeitos, {len(faces_out)} triângulos")

    def tuck(Vb, which, cloth=False):
        """
        A pele que existe embaixo da cobertura, onde ela já é quase opaca, vai para 1 mm por dentro da superfície
        medida: a beira dos furos sobe junto com o cabelo e furava a cobertura em risquinhos (até 8 mm acima dela, ou
        16 mm onde ela já é opaca). A roupa (cloth) só se ajeita se encosta nela (até 5 mm por fora): a beira de cima
        do espartilho, nas costas, furava a cobertura em lasquinhas; a manga bufante, bem por fora da pele, fica.
        """
        idx = np.where(which & (Vb[:, 2] > zs[0]) & (Vb[:, 2] < zs[-1]))[0]
        p = Vb[idx]
        ay = axis_y(p[:, 2])
        t = np.arctan2(p[:, 0], -(p[:, 1] - ay)) % (2 * np.pi)
        r = np.hypot(p[:, 0], p[:, 1] - ay)
        fi = (p[:, 2] - zs[0]) / dz
        i0 = np.clip(np.floor(fi).astype(int), 0, len(zs) - 2)
        a = np.clip(fi - i0, 0, 1)[:, None]
        fj = t / (2 * np.pi) * T
        j0 = np.floor(fj).astype(int) % T
        j1 = (j0 + 1) % T
        b = (fj - np.floor(fj))[:, None]

        def at(A):
            A = A.reshape(len(zs), T, -1)
            return A[i0, j0] * (1 - a) * (1 - b) + A[i0, j1] * (1 - a) * b + A[i0 + 1, j0] * a * (1 - b) + A[i0 + 1, j1] * a * b

        nn = at(n)
        nn /= np.linalg.norm(nn, axis=1, keepdims=True) + 1e-12
        u = np.stack([np.sin(t), -np.cos(t), np.zeros_like(t)], 1)
        # distância até a superfície medida, na direção da normal
        dn = (r - at(R)[:, 0]) * (u * nn).sum(1)
        al = at(alpha)[:, 0]
        if cloth:
            go = (al > 0.3) & (dn > -0.001) & (dn < 0.005)
        else:
            go = (al > 0.5) & (dn > -0.001) & (dn < np.where(al > 0.9, 0.016, 0.008))
        Vb[idx[go]] -= nn[go] * (dn[go] + 0.001)[:, None]
        return int(go.sum())

    return np.array(verts), np.array(faces_out), np.array(colors), tuck, P[hole] - n[hole] * 0.0015


def elf_ears(V, F, col, faces, eyes):
    """
    Orelhas de elfo (o modelo não tem orelhas: o cabelo cobre os lados da cabeça). Uma lâmina pontuda saindo de
    dentro da cabeça, atrás dos olhos, para fora, para trás e para cima; a ponta atravessa o cabelo. A cor é a pele do
    rosto, com a concha de dentro um pouco mais escura e rosada.
    """
    c = V[F].mean(1)
    h, s, v = rgb_to_hsv(col)
    skin = faces & ((h < 25) | (h > 330)) & (s > 0.08) & (v > 0.6)
    eye_z = np.mean([e["centro"][2] for e in eyes])
    eye_y = np.mean([e["centro"][1] for e in eyes])
    face = skin & (np.abs(c[:, 2] - eye_z) < 0.04) & (c[:, 1] > eye_y - 0.03)
    half = np.percentile(np.abs(c[face, 0]), 95)
    tone = np.median(srgb_to_linear(col[face]), 0)
    # (as bochechas têm rubor: um pouco menos de saturação, para bater com a pele de volta)
    tone = 0.65 * tone + 0.35 * luminance(tone)
    base = np.array([half - 0.008, eye_y + 0.055, eye_z - 0.03])
    L, W, D, T = 0.15, 0.024, 0.006, 0.006
    e1 = np.array([0.8, 0.4, 0.45])
    e1 /= np.linalg.norm(e1)
    e3 = np.array([0.3, -1.0, 0.1])
    e3 -= (e3 @ e1) * e1
    e3 /= np.linalg.norm(e3)
    e2 = np.cross(e3, e1)
    nu, nv = 16, 9
    us = np.linspace(0, 1, nu)
    vs = np.linspace(-1, 1, nv)
    verts, colors, ids = [], [], {}
    for side in ("f", "b"):
        for i, u in enumerate(us):
            w = W * (1 - u ** 1.6) ** 0.9 * (1 - 0.3 * u) * (1 + 0.25 * math.sin(math.pi * u))
            for j, vv in enumerate(vs):
                rim = j in (0, nv - 1) or i == nu - 1
                if side == "b" and rim:
                    ids[("b", i, j)] = ids[("f", i, j)]
                    continue
                cup = (1 - vv * vv) * math.sin(math.pi * min(1.0, u * 1.15)) ** 0.7
                # a borda de cima enrola um pouco para a frente
                curl = 0.004 * max(0.0, vv) ** 3 * (1 - u)
                off = -D * cup + curl if side == "f" else -D * cup - T * (1 - vv * vv) * (1 - 0.7 * u)
                p = base + e1 * (u * L) + e2 * (vv * w) + e3 * off
                ids[(side, i, j)] = len(verts)
                verts.append(p)
                shade = 1.0 - (0.16 * cup if side == "f" else 0.04)
                colors.append(tone * shade * (np.array([1.04, 0.95, 0.95]) if side == "f" and cup > 0.3 else 1))
    tris = []
    for i in range(nu - 1):
        for j in range(nv - 1):
            for side in ("f", "b"):
                a, b, cc, d = ids[(side, i, j)], ids[(side, i + 1, j)], ids[(side, i + 1, j + 1)], ids[(side, i, j + 1)]
                q = [(a, b, cc), (a, cc, d)] if side == "f" else [(a, cc, b), (a, d, cc)]
                tris += [t for t in q if len(set(t)) == 3]
    P = np.array(verts)
    Fe = np.array(tris)
    # a frente da lâmina (concha) tem de olhar para e3
    n = np.cross(P[Fe[:, 1]] - P[Fe[:, 0]], P[Fe[:, 2]] - P[Fe[:, 0]])
    if (n @ e3).mean() < 0:
        Fe = Fe[:, ::-1]
    # o outro lado: espelho em x (com a ordem dos cantos invertida)
    M = P * np.array([-1, 1, 1])
    allP = np.concatenate([P, M])
    allF = np.concatenate([Fe, Fe[:, ::-1] + len(P)])
    allC = np.concatenate([colors, colors])
    print(f"orelhas: base {np.round(base, 3).tolist()}, ponta {np.round(base + e1 * L, 3).tolist()}")
    return allP, allF, np.array(allC)


def eyelids(V, F, UV, tex, faces, eyes):
    """
    Monólidos: medidas da pálpebra de cada olho, para o navegador desenhar por cima da textura uma pálpebra mais baixa
    e sem o vinco da pálpebra dupla (a textura dos olhos é pequena e está picada em várias ilhas de UV: desenhar no
    shader sai liso em qualquer zoom). No plano do rosto, a partir do centro da íris (s para fora, t para cima, em
    metros), a linha dos cílios de cima é medida coluna por coluna (o escuro acima da íris) e vira duas parábolas
    t = a s² + b s + c: a de baixo e a de cima dos cílios. Vão junto a cor dos cílios e a da pele logo acima do vinco.
    """
    c = V[F].mean(1)
    n = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    out = []
    for e in eyes:
        ctr = e["centro"]
        sg = 1 if ctr[0] > 0 else -1
        R0 = e["raio"]
        near = faces & (np.abs(c[:, 0] - ctr[0]) < 0.045) & (np.abs(c[:, 2] - ctr[2]) < 0.045) & (n[:, 1] < 0)
        near &= c[:, 1] < ctr[1] + 0.03
        _, _, col, p = texels(tex, UV[near], V[F[near]])
        st = np.stack([(p[:, 0] - ctr[0]) * sg, p[:, 2] - ctr[2]], 1)
        h, sat, val = rgb_to_hsv(col)
        dark = (val < 0.42) & (st[:, 1] > 0) & (st[:, 1] < 2.2 * R0) & (np.abs(st[:, 0]) < 3 * R0)
        step = 0.0005
        bins = np.round(st[dark, 0] / step).astype(int)
        ss, tops, bots = [], [], []
        for b in np.unique(bins):
            tt = st[dark, 1][bins == b]
            if len(tt) >= 2:
                ss.append(b * step)
                tops.append(tt.max())
                bots.append(tt.min())
        ss, tops, bots = np.array(ss), np.array(tops), np.array(bots)
        low = np.polyfit(ss, bots, 2)
        high = np.polyfit(ss, tops, 2)
        s0, s1 = float(ss.min()), float(ss.max())
        crease = 0.0065
        lt = np.polyval(high, st[:, 0])
        lash = (val < 0.25) & dark
        above = (st[:, 1] > lt + crease) & (st[:, 1] < lt + crease + 0.003) & (st[:, 0] > s0) & (st[:, 0] < s1)
        above &= (val > 0.75) & (sat < 0.3)
        # (sem pele limpa acima do vinco, a franja pintada na textura: vale a do outro olho)
        skin = np.median(srgb_to_linear(col[above]), 0) if above.sum() >= 5 else None
        out.append(
            {
                "s": [round(s0, 4), round(s1, 4)],
                "baixo": np.round(low, 3).tolist(),
                "cima": np.round(high, 3).tolist(),
                "desce": round(0.15 * R0, 4),
                "vinco": crease,
                "cilios": np.round(np.median(srgb_to_linear(col[lash]), 0), 4).tolist(),
                "pele": None if skin is None else np.round(skin, 4).tolist(),
            }
        )
    for lid in out:
        lid["pele"] = lid["pele"] or next(o["pele"] for o in out if o["pele"])
        print("pálpebra:", lid)
    return out


def fill_small_holes(obj, max_edges=40):
    """tapa os furos pequenos que o cabelo deixou no corpo (pontas encostadas nas costas), com a cor de uma face vizinha"""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uvl = bm.loops.layers.uv.active
    boundary = [e for e in bm.edges if e.is_boundary]
    seen = set()
    filled = 0
    for e0 in boundary:
        if e0 in seen:
            continue
        loop, st = [], [e0]
        seen.add(e0)
        while st:
            e = st.pop()
            loop.append(e)
            for v in e.verts:
                for e2 in v.link_edges:
                    if e2.is_boundary and e2 not in seen:
                        seen.add(e2)
                        st.append(e2)
        if len(loop) > max_edges:
            continue
        ref = loop[0].link_faces[0]
        c = sum((l[uvl].uv for l in ref.loops), ref.loops[0][uvl].uv * 0) / 3
        res = bmesh.ops.holes_fill(bm, edges=loop, sides=0)
        tri = bmesh.ops.triangulate(bm, faces=res["faces"])
        for f in tri["faces"]:
            f.smooth = True
            for l in f.loops:
                l[uvl].uv = c
        filled += 1
    bm.to_mesh(me)
    bm.free()
    return filled


# ---------------------------------------------------------------- principal


def bake(quality, src):
    print(f"== {quality}: {src}")
    m = Model(src)

    # 1,70 m, pés no chão, centrado no eixo do tronco
    zmin, zmax = m.V[:, 2].min(), m.V[:, 2].max()
    s = HEIGHT / (zmax - zmin)
    m.V = (m.V - np.array([0.0, 0.0, zmin])) * s
    tex = pixels(m.base)
    col = face_colors(m, tex)
    adj = face_adjacency(m.F)
    hair = hair_faces(m, col, adj)
    print(f"cabelo: {hair.sum()} de {len(m.F)} triângulos")

    # braços para baixo (o cabelo não se mexe), depois o eixo do tronco (meio da cintura) em y = 0
    hair_v = np.zeros(len(m.V), bool)
    hair_v[m.F[hair].ravel()] = True
    rig = arm_rig(m.V, m.F, hair)
    w = arm_weights(m.V, rig, hair_v)
    V = pose_arms(m.V, rig, w)
    body = Body(V, m.F, hair, w, col)
    V[:, 1] -= body.axis_y
    for side in body.bust:
        body.bust[side][1] -= body.axis_y
    body.legs = {k: (a - [0, body.axis_y, 0], b - [0, body.axis_y, 0]) for k, (a, b) in body.legs.items()}
    body.axis_y = 0.0
    keys = body.fields(V, w)
    print("medidas:", json.dumps(body.describe()))

    mat_body = m.material
    mat_body.name = "corpo"
    mat_hair = m.material.copy()
    mat_hair.name = "cabelo"
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    # pescoço/ombros/costas por baixo do cabelo, para os cortes curtos (antes do corpo: a pele embaixo dela se ajeita)
    cuts = [1.40, 1.265, 1.13, -1]
    uv0 = skin_uv(V, m.F, m.UV, col, ~hair)
    neck = nape(V, m.F, m.UV, tex, ~hair, col, w, cuts[0] + 0.025)
    if neck is not None:
        tips = hair_tips(V, m.F, col, adj, hair, neck[4])
        if tips.any():
            zt = V[m.F[tips]][..., 2]
            print(f"mechas soltas: {tips.sum()} triângulos (alturas {zt.min():.2f} a {zt.max():.2f}) passam para o cabelo")
            hair = hair | tips
            neck = nape(V, m.F, m.UV, tex, ~hair, col, w, cuts[0] + 0.025)
    Vb = V
    if neck is not None:
        Vb = V.copy()
        body_v = np.zeros(len(V), bool)
        body_v[m.F[~hair].ravel()] = True
        # (a roupa cor de creme, a manga e a renda, só se encosta na cobertura)
        hh, ss, vv = rgb_to_hsv(col)
        cream_v = np.zeros(len(V), bool)
        cream_v[m.F[~hair & (hh >= 25) & (hh <= 50) & (ss < 0.24) & (vv > 0.55)].ravel()] = True
        body_v &= ~cream_v
        print("pele ajeitada embaixo da nuca:", neck[3](Vb, body_v), "vértices;", "roupa:", neck[3](Vb, cream_v, cloth=True))

    corpo, _ = build_object("corpo", Vb, m.F[~hair], m.UV[~hair], mat_body, keys)
    print("furos tapados:", fill_small_holes(corpo))
    cabelo, _ = build_object("cabelo", V, m.F[hair], m.UV[hair], mat_hair, keys)
    if neck is not None:
        NV, NF, NC = neck[:3]
        NUV = np.broadcast_to(uv0, (len(NF), 3, 2)).copy()
        build_object("nuca", NV, NF, NUV, mat_body, body.fields(NV, np.zeros(len(NV))), NC)

    eyes, iris_lum = find_eyes(V, m.F, m.UV, ~hair, tex)
    lids = eyelids(V, m.F, m.UV, tex, ~hair, eyes)
    EP, EF, EC = elf_ears(V, m.F, col, ~hair, eyes)
    build_object("orelhas", EP, EF, np.broadcast_to(uv0, (len(EF), 3, 2)).copy(), mat_body, None, EC)
    hair_lin = srgb_to_linear(col[hair])
    hair_lum = float(np.median(luminance(hair_lin)))
    hair_rgb = np.median(hair_lin, 0)
    print("olhos:", [np.round(e["centro"], 3).tolist() for e in eyes], "raio", [round(e["raio"], 4) for e in eyes])
    extras = {
        "altura": HEIGHT,
        "medidas": body.describe(),
        "olhos": {
            "centros": [np.round(gltf(e["centro"]), 4).tolist() for e in eyes],
            "raio": round(max(e["raio"] for e in eyes) * 1.6, 4),
            "brilho": round(iris_lum, 4),
            "palpebras": lids,
        },
        # cortes (altura, em y, de onde o cabelo acaba) de cada tamanho: curto (começo do pescoço), médio (ombros),
        # longo (meio das costas) e grande (o do modelo, até o quadril)
        "cabelo": {"brilho": round(hair_lum, 4), "cor": np.round(hair_rgb, 4).tolist(), "cortes": cuts},
    }
    corpo["boneca"] = json.dumps(extras)

    # texturas: cor como veio (2048); relevo e rugosidade/metal conforme a qualidade
    normal_px, orm_px, webp = TEXTURES[quality]
    for img, px in ((m.normal, normal_px), (m.orm, orm_px)):
        if img.size[0] > px:
            img.scale(px, px)
    os.makedirs(OUT, exist_ok=True)
    out = os.path.join(OUT, f"boneca-{quality}.glb")
    for o in bpy.data.objects:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=webp,
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_morph=True,
        export_morph_normal=False,
        export_try_sparse_sk=True,
        export_extras=True,
        export_animations=False,
        export_skins=False,
    )
    print(f"boneca-{quality}.glb: {os.path.getsize(out) // 1024} KB, {len(m.F)} triângulos")


def write_urls():
    """endereços dos arquivos de cada qualidade (com o hash do conteúdo, para nunca ficar arquivo velho em cache)
    e o tamanho de cada um (o editor mostra quanto pesa baixar)"""
    urls, sizes = [], []
    for q in QUALITIES:
        path = os.path.join(OUT, f"boneca-{q}.glb")
        if not os.path.exists(path):
            sys.exit(f"falta {os.path.relpath(path, ROOT)}: prepare essa qualidade também")
        data = open(path, "rb").read()
        urls.append(f'  "/personagem/boneca-{q}.glb?v={hashlib.sha1(data).hexdigest()[:10]}",')
        sizes.append(f"{len(data) / 1e6:.1f}")
    with open(os.path.join(ROOT, "src", "components", "avatar", "boneca-arquivo.ts"), "w") as f:
        f.write(
            "// gerado por scripts/boneca.py (não editar): endereços do modelo da personagem em cada qualidade\n"
            "// (baixa, média, alta), com a versão do conteúdo, e quanto cada um pesa (MB)\n"
            "export const BONECA_URLS = [\n" + "\n".join(urls) + "\n] as const;\n"
            f"export const BONECA_MB = [{', '.join(sizes)}] as const;\n"
        )


def main():
    for quality, src in sources().items():
        bake(quality, src)
    write_urls()


main()
