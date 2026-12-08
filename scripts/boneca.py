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
O enfeite do lado direito da cabeça (a rosa, o laço e as fitas) sai; o do lado esquerdo fica. O buraco que ele
deixa no cabelo é tapado com cabelo, e o que ele tinha pintado na textura do cabelo em volta (e a sombra) é repintado
continuando os fios. A textura do remendo e da faixa repintada em volta dele é pintada de novo num plano, a partir
do cabelo de até 6 cm em volta: os fios de cima descem por ela até os de baixo, sem emenda com o cabelo do lado.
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


def right_ornament(V, F, col, adj, hair):
    """
    O enfeite do lado direito da cabeça (x < 0: a rosa, o laço e as fitas penduradas), que sai; o do lado esquerdo
    fica. Começa no maior pedaço vermelho desse lado (a rosa, e os pedaços vermelhos colados nela: não o vermelho
    escuro do contorno do olho) e cresce pelas faces vermelhas ou escuras (o laço e as fitas, verde-oliva bem
    escuro) que não são cabelo; leva junto as ilhas pequenas cercadas só por ele (as manchas claras pintadas nas fitas)
    e os pedacinhos que não são cabelo cercados só por ele e pelo cabelo (as beiradas rosadas das pétalas).
    """
    h, s, v = rgb_to_hsv(col)
    c = V[F].mean(1)
    side = c[:, 0] < -0.02
    red = ((h > 330) | (h < 12)) & (s > 0.45) & (v > 0.15) & (c[:, 2] > 1.4) & side
    lab, k = components(red, adj)
    if not k:
        return np.zeros(len(F), bool)
    big = np.argmax(np.bincount(lab[lab >= 0]))
    ctr = c[lab == big].mean(0)
    seed = np.zeros(len(F), bool)
    for comp in range(k):
        sel = lab == comp
        if np.linalg.norm(c[sel].mean(0) - ctr) < 0.05:
            seed |= sel
    grow = (red | (~hair & (v < 0.42))) & side & (c[:, 2] > 1.15)
    orn = seed.copy()
    stack = list(np.where(seed)[0])
    while stack:
        x = stack.pop()
        for y in adj[x]:
            if grow[y] and not orn[y]:
                orn[y] = True
                stack.append(y)
    lab, k = components(~orn, adj)
    for comp in range(k):
        sel = np.where(lab == comp)[0]
        if len(sel) >= 200:
            continue
        border = {y for x in sel for y in adj[x] if lab[y] != comp}
        if border and all(orn[y] for y in border):
            orn[sel] = True
    # e os pedacinhos que não são cabelo (beiradas rosadas das pétalas) entre ele e o cabelo
    lab, k = components(~hair & ~orn, adj)
    for comp in range(k):
        sel = np.where(lab == comp)[0]
        if len(sel) >= 50:
            continue
        border = {y for x in sel for y in adj[x] if lab[y] != comp}
        if any(orn[y] for y in border) and all(orn[y] or hair[y] for y in border):
            orn[sel] = True
    # (de longe do rosto: se pegar algo perto do meio da cabeça, a escolha errou)
    assert c[orn, 0].max() < -0.07, "o enfeite chegou perto do rosto"
    return orn


def fill_holes(V, F, gone, around):
    """
    Tapa os buracos que ficam quando as faces `gone` saem (o enfeite era colado no cabelo: não há cabelo embaixo
    dele). Para cada buraco: a triangulação da beira de menor área (feita no espaço: a beira é torta, e achatada num
    plano ela se cruzava; sem nenhuma corda que já seja aresta da malha), as arestas compridas de dentro divididas até
    ficarem do tamanho das da beira em volta, as diagonais das lascas trocadas (como em Delaunay), e os pontos de
    dentro levados para a esfera que passa pela cabeça em volta (a curva continua), mais a diferença da beira para
    ela, espalhada para dentro (sem degrau); a esfera vem das faces de cabelo (`around`) em volta da beira.
    Devolve os vértices novos (os da beira são os que já existem), as faces (índices em V + novos) e, para cada
    remendo, (primeira face, última + 1, normal para fora) — a textura é feita depois (patch_texture).
    """
    keep = ~gone
    count = {}
    for f in range(len(F)):
        for k in range(3):
            e = (min(F[f][k], F[f][(k + 1) % 3]), max(F[f][k], F[f][(k + 1) % 3]))
            count.setdefault(e, [0, 0])[0 if keep[f] else 1] += 1
    # meias-arestas da beira, no sentido das faces que ficam (a malha nova anda ao contrário)
    nxt = {}
    for f in np.where(keep)[0]:
        for k in range(3):
            a, b = F[f][k], F[f][(k + 1) % 3]
            if count[(min(a, b), max(a, b))] == [1, 1]:
                nxt.setdefault(a, []).append(b)
    if any(len(b) != 1 for b in nxt.values()):
        raise SystemExit("beira do buraco do enfeite com vértice repetido: tapar à mão")
    loops, seen = [], set()
    for a0 in nxt:
        if a0 in seen:
            continue
        loop, a = [], a0
        while a not in seen:
            seen.add(a)
            loop.append(a)
            a = nxt[a][0]
        loops.append(loop)
    corner = V[F]
    new_v, new_f, parts = [], [], []
    for loop in loops:
        L = V[loop]
        n = len(loop)
        # faces que ficam encostadas na beira (e as vizinhas delas): normal para fora e esfera
        ring = np.isin(F, loop).any(1) & keep
        ring2 = np.isin(F, np.unique(F[ring])).any(1) & keep & around
        P = V[np.unique(np.concatenate([F[ring2].ravel(), loop]))]
        tri = corner[ring]
        nrm = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]).sum(0)
        nrm /= np.linalg.norm(nrm)
        # esfera: |p|² = 2 p·c + (r² - |c|²)
        A = np.concatenate([2 * P, np.ones((len(P), 1))], 1)
        sol = np.linalg.lstsq(A, (P**2).sum(1), rcond=None)[0]
        S, r = sol[:3], math.sqrt(max(sol[3] + sol[:3] @ sol[:3], 0.0))
        if not (0.04 < r < 0.3) or (L.mean(0) - S) @ nrm < 0:
            S = None
        # triangulação de menor área (programação dinâmica sobre a beira); o sentido é o contrário do da beira
        def area(i, k, j):
            return 0.5 * np.linalg.norm(np.cross(L[k] - L[i], L[j] - L[i]))

        def taken(i, j):
            # a corda i-j (não a beira) já é aresta da malha que fica: o remendo dobraria por cima dela
            if j - i == 1 or (i, j) == (0, n - 1):
                return False
            a, b = loop[i], loop[j]
            return count.get((min(a, b), max(a, b)), [0, 0])[0] > 0

        W = np.zeros((n, n))
        K = np.zeros((n, n), int)
        for span in range(2, n):
            for i in range(n - span):
                j = i + span
                best, bk = np.inf, -1
                if not taken(i, j):
                    for k in range(i + 1, j):
                        w = W[i, k] + W[k, j] + area(i, k, j)
                        if w < best:
                            best, bk = w, k
                W[i, j], K[i, j] = best, bk
        if not np.isfinite(W[0, n - 1]):
            raise SystemExit("o buraco do enfeite não tem como ser tapado sem dobrar a malha: tapar à mão")
        tris, stack = [], [(0, n - 1)]
        while stack:
            i, j = stack.pop()
            if j - i < 2:
                continue
            k = K[i, j]
            tris.append([j, k, i])
            stack += [(i, k), (k, j)]
        # divide as arestas de dentro compridas. Cada ponto tem um tamanho (os da beira, o das arestas da beira dele;
        # os novos, a média das pontas da aresta dividida), e a aresta mais comprida em relação às pontas é dividida ao
        # meio, até todas ficarem perto do tamanho (com um tamanho só para tudo, as vizinhas de uma aresta comprida da
        # beira nunca ficavam pequenas e o remendo virava milhares de lascas)
        rim = np.linalg.norm(np.roll(L, -1, 0) - L, axis=1)
        size = list((rim + np.roll(rim, 1)) / 2)
        pos = [p for p in L]

        def edge_map():
            edges = {}
            for t, (a, b, c) in enumerate(tris):
                for u, v in ((a, b), (b, c), (c, a)):
                    edges.setdefault((min(u, v), max(u, v)), []).append(t)
            return edges

        for _ in range(20000):
            edges = edge_map()
            inner = [(np.linalg.norm(pos[u] - pos[v]) * 2 / (size[u] + size[v]), u, v) for (u, v), ts in edges.items() if len(ts) == 2]
            if not inner or max(inner)[0] < 1.3:
                break
            _, u, v = max(inner)
            m = len(pos)
            pos.append((pos[u] + pos[v]) / 2)
            size.append((size[u] + size[v]) / 2)
            for t in edges[(u, v)]:
                a, b, c = tris[t]
                # (a, b, c) com a aresta u-v: troca por dois, no mesmo sentido
                for _ in range(3):
                    if {a, b} == {u, v}:
                        break
                    a, b, c = b, c, a
                tris[t] = [a, m, c]
                tris.append([m, b, c])
        else:
            raise SystemExit("o remendo do buraco do enfeite não parou de dividir: tapar à mão")
        pos = np.array(pos)

        def angle(p, q, r):
            e1, e2 = pos[q] - pos[p], pos[r] - pos[p]
            return math.acos(np.clip(e1 @ e2 / max(np.linalg.norm(e1) * np.linalg.norm(e2), 1e-12), -1, 1))

        def turned(T, x, y):
            # o triângulo T girado para começar por x -> y (ou None, se ele não tem essa meia-aresta)
            for _ in range(3):
                if T[0] == x and T[1] == y:
                    return T
                T = [T[1], T[2], T[0]]
            return None

        def flip_all():
            # troca a diagonal de dois triângulos vizinhos quando os ângulos do lado de fora somam mais de 180° (como
            # numa triangulação de Delaunay): sem lascas finas. Nunca numa aresta que já exista (no remendo ou, entre
            # dois pontos da beira, na malha que fica)
            for _ in range(100):
                edges = edge_map()
                touched, made, flips = set(), set(), 0
                for (u, v), ts in edges.items():
                    if len(ts) != 2 or ts[0] in touched or ts[1] in touched:
                        continue
                    t1, t2 = ts
                    if turned(tris[t1], u, v) is None:
                        u, v = v, u
                    T1, T2 = turned(tris[t1], u, v), turned(tris[t2], v, u)
                    if T1 is None or T2 is None:
                        continue
                    a, b = T1[2], T2[2]
                    e = (min(a, b), max(a, b))
                    if a == b or e in edges or e in made:
                        continue
                    if a < n and b < n and count.get((min(loop[a], loop[b]), max(loop[a], loop[b])), [0, 0])[0] > 0:
                        continue
                    if angle(a, u, v) + angle(b, u, v) <= math.pi + 1e-9:
                        continue
                    tris[t1], tris[t2] = [u, b, a], [b, v, a]
                    touched.update((t1, t2))
                    made.add(e)
                    flips += 1
                if not flips:
                    return

        flip_all()
        nb = [set() for _ in range(len(pos))]
        for a, b, c in tris:
            nb[a].update((b, c))
            nb[b].update((a, c))
            nb[c].update((a, b))
        nb = [list(s) for s in nb]
        inside = range(n, len(pos))
        # pontos de dentro: alisados (média dos vizinhos) e levados para a esfera, com a diferença da beira espalhada
        if S is not None:
            off = np.zeros(len(pos))
            off[:n] = np.linalg.norm(L - S, axis=1) - r
            for _ in range(300):
                for i in inside:
                    off[i] = off[nb[i]].mean()
        for _ in range(60):
            for i in inside:
                pos[i] = pos[nb[i]].mean(0)
                if S is not None:
                    d = pos[i] - S
                    pos[i] = S + d / np.linalg.norm(d) * (r + off[i])
        flip_all()
        tris = np.array(tris)
        gid = np.concatenate([np.array(loop), len(V) + len(new_v) + np.arange(len(pos) - n)])
        new_v.extend(pos[n:])
        p3 = pos[tris]
        fn = np.cross(p3[:, 1] - p3[:, 0], p3[:, 2] - p3[:, 0])
        parts.append((len(new_f), len(new_f) + len(tris), nrm))
        new_f.extend(gid[tris])
        print(f"buraco do enfeite: beira de {n}, {len(pos) - n} pontos dentro, {len(tris)} triângulos, "
              f"esfera r={r if S is not None else 0:.3f}, virados para dentro {(fn @ nrm < 0).sum()}")
    return np.array(new_v).reshape(-1, 3), np.array(new_f, dtype=np.int64).reshape(-1, 3), parts


def uv_texels(uv, W, H, grow=0.0):
    """texels (linha, coluna; linhas de baixo para cima, como no Blender) com o centro dentro do triângulo de UV, ou a
    até `grow` texels dele"""
    p = uv * [W, H]
    lo = np.floor(p.min(0) - grow).astype(int)
    hi = np.ceil(p.max(0) + grow).astype(int)
    xs, ys = np.meshgrid(np.arange(max(lo[0], 0), min(hi[0], W - 1) + 1), np.arange(max(lo[1], 0), min(hi[1], H - 1) + 1))
    q = np.stack([xs.ravel() + 0.5, ys.ravel() + 0.5], 1)
    d = np.full(len(q), -np.inf)
    area = (p[1, 0] - p[0, 0]) * (p[2, 1] - p[0, 1]) - (p[1, 1] - p[0, 1]) * (p[2, 0] - p[0, 0])
    if abs(area) < 1e-9:
        return ys.ravel()[:0], xs.ravel()[:0]
    for k in range(3):
        a, b = p[k], p[(k + 1) % 3]
        e = b - a
        # distância (com sinal: positiva dentro) até a reta da aresta
        s = (e[0] * (q[:, 1] - a[1]) - e[1] * (q[:, 0] - a[0])) / np.hypot(*e) * np.sign(area)
        d = s if k == 0 else np.minimum(d, s)
    ok = d >= -grow
    return ys.ravel()[ok], xs.ravel()[ok]


def repaint_stains(m, tex, gone, hair):
    """
    A textura do modelo foi pintada com o enfeite por cima: o cabelo em volta dele (até 3,5 cm) tem pedaços da rosa,
    do laço e das fitas pintados na cor e no relevo, e a sombra marrom deles, que apareciam no lugar do enfeite tirado.
    Nesses triângulos de cabelo (e na margem de 2 texels em volta, sem encostar nos de outros triângulos), os pontos
    sem cor de cabelo, e os escuros colados neles, são repintados continuando os fios do cabelo limpo em volta
    (strand_inpaint), na cor, no relevo e na rugosidade/metal. Os texels do próprio enfeite, que nenhum triângulo usa
    mais, também: senão o escuro dele vazava no cabelo do lado nas versões menores da textura (as de longe).
    Muda as imagens do material e devolve a textura de cor nova e os texels repintados.
    """
    H, W = tex.shape[:2]
    c = m.V[m.F].mean(1)
    oc = c[gone]
    cand = np.where(hair & ~gone & (np.abs(c - oc.mean(0)) < 0.15).all(1))[0]
    dmin = np.array([np.linalg.norm(oc - c[i], axis=1).min() for i in cand])
    zone = cand[dmin < 0.035]
    inside = np.zeros((H, W), bool)
    margin = np.zeros((H, W), bool)
    close = np.zeros((H, W), bool)
    for f, dist in zip(cand, dmin):
        if dist < 0.035:
            inside[uv_texels(m.UV[f], W, H)] = True
            margin[uv_texels(m.UV[f], W, H, 2.0)] = True
        if dist < 0.02:
            close[uv_texels(m.UV[f], W, H, 2.0)] = True
    dead = np.zeros((H, W), bool)
    for f in np.where(gone)[0]:
        dead[uv_texels(m.UV[f], W, H, 2.0)] = True
    dead &= ~inside
    # os texels dos outros triângulos (com 1 texel de folga) não mudam: acha os que podem encostar pela caixa da UV
    cell = 64
    hot = np.zeros((H // cell + 2, W // cell + 2), bool)
    ys, xs = np.nonzero(margin | dead)
    hot[ys // cell, xs // cell] = True
    sat = np.pad(hot.cumsum(0).cumsum(1), ((1, 0), (1, 0)))
    uvp = m.UV * [W, H]
    lo = np.clip(np.floor(uvp.min(1) / cell).astype(int) - 1, 0, hot.shape[1] - 1)
    hi = np.clip(np.floor(uvp.max(1) / cell).astype(int) + 1, 0, hot.shape[1] - 1)
    hits = sat[hi[:, 1] + 1, hi[:, 0] + 1] - sat[lo[:, 1], hi[:, 0] + 1] - sat[hi[:, 1] + 1, lo[:, 0]] + sat[lo[:, 1], lo[:, 0]]
    other = np.zeros((H, W), bool)
    is_zone = np.zeros(len(m.F), bool)
    is_zone[zone] = True
    for f in np.where((hits > 0) & ~is_zone & ~gone)[0]:
        other[uv_texels(m.UV[f], W, H, 1.0)] = True
    free = (margin | dead) & ~other
    rgb = tex[..., :3]
    stain = free & (~hairlike(rgb) | dead)
    # a sombra do enfeite (cor de cabelo, mas mais escura que o cabelo limpo mais escuro) encostada nas manchas
    v = rgb_to_hsv(rgb)[2]
    lum = rgb @ np.array([0.3, 0.59, 0.11])
    stain = flood(stain, free & (v < 0.58))
    # e a sombra mais clara, até 2 cm dele: o cabelo que, na média de 9×9 texels, é mais escuro que o de longe
    # (os vincos entre os fios são finos e somem na média; a sombra não)
    base = inside & ~stain
    ys, xs = np.nonzero(close & free)
    shade = np.ones((H, W))
    shade[ys, xs] = box_sum(v * base, 4, ys, xs) / np.maximum(box_sum(base.astype(float), 4, ys, xs), 1)
    stain = flood(stain, close & free & (shade < 0.64))
    # e as pintas escuras soltas (da sombra das folhas): mais escuras que o cabelo em volta e, ao longo do fio, mais
    # escuras que ele para os dois lados (os vincos entre os fios são escuros ao longo do fio todo, e ficam)
    rest = inside & free & ~stain
    ys, xs = np.nonzero(rest)
    near = box_sum(v * rest, 4, ys, xs) / np.maximum(box_sum(rest.astype(float), 4, ys, xs), 1)
    dk = v[ys, xs] < near - 0.12
    ys, xs = ys[dk], xs[dk]
    d = strand_dirs(lum, rest, ys, xs)
    ends = []
    for sgn in (1, -1):
        lighter = np.zeros(len(ys), bool)
        for k in range(3, 8):
            py = np.rint(ys + sgn * k * d[:, 1]).astype(int)
            px = np.rint(xs + sgn * k * d[:, 0]).astype(int)
            ok = (py >= 0) & (py < H) & (px >= 0) & (px < W)
            py, px = np.clip(py, 0, H - 1), np.clip(px, 0, W - 1)
            lighter |= ok & rest[py, px] & (v[py, px] > v[ys, xs] + 0.08)
        ends.append(lighter)
    dot = ends[0] & ends[1] & (np.abs(d).sum(1) > 0)
    stain[ys[dot], xs[dot]] = True
    # (e a franja dos traços, meio misturada)
    grown = stain.copy()
    grown[1:] |= stain[:-1]
    grown[:-1] |= stain[1:]
    grown[:, 1:] |= stain[:, :-1]
    grown[:, :-1] |= stain[:, 1:]
    stain = grown & free
    clean = inside & free & ~stain
    if not stain.any() or not clean.any():
        return tex, stain
    ys, xs = np.nonzero(stain)
    d = strand_dirs(lum, clean, ys, xs)
    tex = tex.copy()
    tex[..., :3] = strand_inpaint(rgb, stain, clean, d)
    m.base.pixels.foreach_set(tex.ravel())
    # relevo e rugosidade/metal: o mesmo, na resolução de cada imagem
    cy, cx = np.nonzero(clean)
    for img, is_normal in ((m.normal, True), (m.orm, False)):
        if img is None:
            continue
        px = pixels(img)
        h2, w2 = px.shape[:2]
        un = np.zeros((h2, w2), bool)
        un[ys * h2 // H, xs * w2 // W] = True
        kn = np.zeros((h2, w2), bool)
        kn[cy * h2 // H, cx * w2 // W] = True
        kn &= ~un
        dd = np.zeros((h2, w2, 2))
        dd[ys * h2 // H, xs * w2 // W] = d
        uy, ux = np.nonzero(un)
        px[..., :3] = strand_inpaint(px[..., :3], un, kn, dd[uy, ux])
        if is_normal:
            nv = px[uy, ux, :3] * 2 - 1
            nv /= np.maximum(np.linalg.norm(nv, axis=1, keepdims=True), 1e-6)
            px[uy, ux, :3] = (nv + 1) / 2
        img.pixels.foreach_set(px.ravel())
    return tex, stain


def flood(seed, through):
    """seed mais os pontos de `through` ligados a ela (vizinhança de 8) por dentro de `through`"""
    H, W = seed.shape
    out = seed.copy()
    fy, fx = np.nonzero(seed)
    while len(fy):
        ny, nx = [], []
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                y2, x2 = fy + dy, fx + dx
                ok = (y2 >= 0) & (y2 < H) & (x2 >= 0) & (x2 < W)
                y2, x2 = y2[ok], x2[ok]
                sel = through[y2, x2] & ~out[y2, x2]
                out[y2[sel], x2[sel]] = True
                ny.append(y2[sel])
                nx.append(x2[sel])
        fy, fx = np.concatenate(ny), np.concatenate(nx)
    return out


def box_sum(A, r, ys, xs):
    """soma de A no quadrado de lado 2r + 1 em volta de cada ponto (ys, xs)"""
    H, W = A.shape
    S = np.zeros((H + 1, W + 1))
    S[1:, 1:] = A.cumsum(0).cumsum(1)
    y0, y1 = np.clip(ys - r, 0, H), np.clip(ys + r + 1, 0, H)
    x0, x1 = np.clip(xs - r, 0, W), np.clip(xs + r + 1, 0, W)
    return S[y1, x1] - S[y0, x1] - S[y1, x0] + S[y0, x0]


def strand_dirs(lum, clean, ys, xs):
    """
    Direção dos fios (unitária, em texels: coluna, linha) em cada ponto (ys, xs): a de menor variação do brilho nos
    texels limpos em volta (tensor de estrutura, na menor janela com texels limpos que bastem). (0, 0) onde não há
    texels limpos perto ou eles não têm direção.
    """
    H, W = lum.shape
    gx = np.zeros((H, W))
    gy = np.zeros((H, W))
    gx[:, 1:-1] = (lum[:, 2:] - lum[:, :-2]) / 2
    gy[1:-1] = (lum[2:] - lum[:-2]) / 2
    ok = clean.copy()
    ok[:, 1:-1] &= clean[:, 2:] & clean[:, :-2]
    ok[1:-1] &= clean[2:] & clean[:-2]
    ok[[0, -1]] = False
    ok[:, [0, -1]] = False
    J = np.zeros((len(ys), 3))
    have = np.zeros(len(ys), bool)
    for r in (8, 16, 32, 64):
        need = np.where(~have)[0]
        if not len(need):
            break
        got = box_sum(ok.astype(float), r, ys[need], xs[need]) >= 40
        need = need[got]
        for j, a in enumerate((gx * gx, gx * gy, gy * gy)):
            J[need, j] = box_sum(a * ok, r, ys[need], xs[need])
        have[need] = True
    # θ: a direção de maior variação; os fios vão a 90° dela
    th = 0.5 * np.arctan2(2 * J[:, 1], J[:, 0] - J[:, 2]) + np.pi / 2
    coh = np.sqrt((J[:, 0] - J[:, 2]) ** 2 + 4 * J[:, 1] ** 2) / np.maximum(J[:, 0] + J[:, 2], 1e-12)
    return np.stack([np.cos(th), np.sin(th)], 1) * (have & (coh > 0.2))[:, None]


def strand_inpaint(img, unknown, known, d, alpha=0.1, iso_iters=400, iters=800):
    """
    img (H, W, C) com os pontos `unknown` preenchidos a partir dos `known`: primeiro pela média dos vizinhos
    (Laplace), depois sobretudo pela média dos dois vizinhos ao longo da direção d de cada ponto (os fios entram na
    mancha e continuam; alfa de Laplace junto, para não sobrar degrau de um fio para o outro). Pontos que não são nem
    uma coisa nem outra (de outros pedaços da textura) não entram na conta. Devolve a imagem nova.
    """
    H, W, C = img.shape
    if not known.any():
        return img
    ys, xs = np.nonzero(unknown)
    n = len(ys)
    idx = np.full((H, W), -1)
    idx[ys, xs] = np.arange(n)
    flat = img.reshape(-1, C).astype(np.float64)

    def taps(py, px):
        # cantos bilineares de (py, px): (linha da conta, coluna em vals ou -1, peso, valor conhecido)
        y0, x0 = np.floor(py).astype(int), np.floor(px).astype(int)
        fy, fx = py - y0, px - x0
        out = []
        for oy, ox, w in ((0, 0, (1 - fy) * (1 - fx)), (0, 1, (1 - fy) * fx), (1, 0, fy * (1 - fx)), (1, 1, fy * fx)):
            yy, xx = y0 + oy, x0 + ox
            inb = (yy >= 0) & (yy < H) & (xx >= 0) & (xx < W)
            yy, xx = np.clip(yy, 0, H - 1), np.clip(xx, 0, W - 1)
            j = np.where(inb, idx[yy, xx], -1)
            kn = inb & known[yy, xx]
            out.append((j, np.where((j >= 0) | kn, w, 0.0), np.where(kn[:, None], flat[yy * W + xx], 0.0)))
        return out

    def operator(groups):
        # média ponderada dos cantos de cada grupo: (linhas, colunas, pesos) da parte desconhecida, o termo
        # conhecido e se o ponto tem algum canto que conta
        tot = sum(w for g in groups for _, w, _ in g)
        rows, cols, ws = [], [], []
        b = np.zeros((n, C))
        for g in groups:
            for j, w, val in g:
                w = w / np.maximum(tot, 1e-12)
                u = (j >= 0) & (w > 0)
                rows.append(np.where(u)[0])
                cols.append(j[u])
                ws.append(w[u])
                b += w[:, None] * val
        return np.concatenate(rows), np.concatenate(cols), np.concatenate(ws), b, tot > 1e-9

    iso = operator([taps(ys + dy, xs + dx + 0.0) for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0))])
    aniso = operator([taps(ys + d[:, 1], xs + d[:, 0]), taps(ys - d[:, 1], xs - d[:, 0])])
    # mistura: (1 - alfa) ao longo do fio + alfa Laplace; sem fio, só Laplace; sem nada, fica
    use = aniso[4] & (np.abs(d).sum(1) > 0)
    a_ = np.where(use, 1 - alpha, 0.0)
    i_ = np.where(use, alpha, 1.0) * iso[4]
    mix = (
        np.concatenate([aniso[0], iso[0]]),
        np.concatenate([aniso[1], iso[1]]),
        np.concatenate([aniso[2] * a_[aniso[0]], iso[2] * i_[iso[0]]]),
        aniso[3] * a_[:, None] + iso[3] * i_[:, None],
    )
    keep = 1 - a_ - i_
    vals = np.tile(np.median(flat[known.ravel()], 0), (n, 1))

    def step(op, v, stay):
        r, cl, w, b = op[:4]
        out = b + v * stay[:, None]
        for ch in range(C):
            out[:, ch] += np.bincount(r, weights=w * v[cl, ch], minlength=n)
        return out

    stay_iso = (~iso[4]).astype(float)
    for _ in range(iso_iters):
        vals = step(iso, vals, stay_iso)
    for _ in range(iters):
        vals = step(mix, vals, keep)
    out = img.copy()
    out[ys, xs] = vals
    return out


def hairlike(rgb):
    """cor de cabelo loiro limpo (matiz 22–42, ou mais alaranjada só nos reflexos claros), não as tintas do enfeite"""
    h, s, v = rgb_to_hsv(rgb.reshape(-1, 3))
    ok = (((h >= 22) & (h < 42)) | ((h >= 15) & (h < 22) & (v > 0.75))) & (s >= 0.15) & (s <= 0.5) & (v >= 0.45)
    return ok.reshape(rgb.shape[:-1])


def down_frame(n):
    """direções no plano de normal n: para o lado e para baixo (por onde o cabelo cai)"""
    t = np.array([0.0, 0.0, -1.0]) + n[2] * n
    t /= np.linalg.norm(t)
    return np.cross(t, n), t


PATCH_PAD = 4  # texels em volta de cada pedaço novo da textura (para o filtro e as versões menores dela)
PATCH_RING = 0.06  # até onde (m, da beira do remendo) o cabelo em volta entra na pintura dele


def patch_texture(m, tex, PV, PF, parts, gone, hair, adj, redone):
    """
    A textura dos remendos (fill_holes) como continuação do cabelo em volta. O remendo e o cabelo em volta dele (até
    PATCH_RING da beira) são achatados no plano da cabeça ali, com "para baixo" na vertical, na densidade da textura
    em volta; a cor, o relevo e a rugosidade do cabelo são copiados para esse plano (o relevo girado para as direções
    do plano), e o remendo é pintado continuando os fios (strand_fill): o cabelo de cima desce por ele e encontra o
    de baixo. A faixa em volta que repaint_stains repintou (lisa, sem fios) é pintada junto, e volta para o lugar
    dela na textura; o remendo vai para um lugar livre (de preferência onde era o enfeite) e, se não couber inteiro
    num lugar só, é dividido em partes que cabem (a pintura é uma só, então a divisão não aparece). Muda as imagens
    do material; devolve a textura de cor nova e a UV de cada canto dos remendos.
    """
    H, W = tex.shape[:2]
    keep = ~gone
    V2 = np.concatenate([m.V, PV])
    occ = np.zeros((H, W), bool)
    owner = np.full((H, W), -1)  # face com o centro do texel dentro (-2: mais de uma, UV sobreposta)
    for f in np.where(keep)[0]:
        occ[uv_texels(m.UV[f], W, H, 2.0)] = True
        ys, xs = uv_texels(m.UV[f], W, H)
        owner[ys, xs] = np.where(owner[ys, xs] == -1, f, -2)
    spare = redone & ~occ
    nmap = pixels(m.normal) if m.normal is not None else None
    orm = pixels(m.orm) if m.orm is not None else None
    maps = [tex, nmap, orm]  # cor, relevo, rugosidade/metal
    c = m.V[m.F].mean(1)
    fn = np.cross(m.V[m.F[:, 1]] - m.V[m.F[:, 0]], m.V[m.F[:, 2]] - m.V[m.F[:, 0]])
    fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)
    PUV = np.zeros((len(PF), 3, 2))
    for start, end, nrm in parts:
        faces = PF[start:end]
        rim = np.unique(faces[faces < len(m.V)])
        side, down = down_frame(nrm)
        ctr = V2[faces].reshape(-1, 3).mean(0)
        # o cabelo em volta: faces de cabelo até PATCH_RING da beira, ligadas a ela por outras assim e viradas para fora
        cand = np.where(keep & hair & (np.abs(c - ctr) < 0.25).all(1) & (fn @ nrm > 0.2))[0]
        dist = np.linalg.norm(c[cand][:, None] - m.V[rim][None], axis=2).min(1)
        near = set(cand[dist < PATCH_RING].tolist())
        stack = [f for f in near if np.isin(m.F[f], rim).any()]
        ring = set(stack)
        while stack:
            x = stack.pop()
            for y in adj[x]:
                if y in near and y not in ring:
                    ring.add(y)
                    stack.append(y)
        if not ring:
            raise SystemExit("remendo do enfeite sem cabelo em volta para continuar")
        ring = np.array(sorted(ring, key=lambda f: -np.linalg.norm(c[f] - ctr)))  # (os de perto pintam por último)
        P = m.V[m.F[ring]]
        a3 = 0.5 * np.linalg.norm(np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), axis=1).sum()
        U = m.UV[ring] * [W, H]
        a2 = 0.5 * np.abs((U[:, 1, 0] - U[:, 0, 0]) * (U[:, 2, 1] - U[:, 0, 1]) - (U[:, 1, 1] - U[:, 0, 1]) * (U[:, 2, 0] - U[:, 0, 0])).sum()
        k = math.sqrt(a2 / a3)  # texels por metro

        def flat(X):
            return np.stack([(X - ctr) @ side, (X - ctr) @ down], -1) * k

        qp, qr = flat(V2[faces]), flat(P)
        lo = np.minimum(qp.reshape(-1, 2).min(0), qr.reshape(-1, 2).min(0)) - PATCH_PAD - 2
        qp, qr = qp - lo, qr - lo
        cw, ch = (np.ceil(np.maximum(qp.reshape(-1, 2).max(0), qr.reshape(-1, 2).max(0))) + PATCH_PAD + 2).astype(int)

        def raster(q, grow):
            out = np.zeros((ch, cw), bool)
            for t in q:
                out[uv_texels(t / [cw, ch], cw, ch, grow)] = True
            return out

        # o cabelo em volta copiado para o plano
        images = [np.zeros((ch, cw, 3)) for _ in maps]
        known = np.zeros((ch, cw), bool)
        fresh = np.zeros((ch, cw), bool)  # repintado por repaint_stains
        who = np.full((ch, cw), -1)  # de que face (índice em ring) veio cada ponto
        R = plane_normal_frames(P, m.UV[ring], side, down)
        for i, (f, q, Rf) in enumerate(zip(ring, qr, R)):
            ys, xs = uv_texels(q / [cw, ch], cw, ch, 0.7)
            w = barycentric(q, np.stack([xs + 0.5, ys + 0.5], 1))
            if w is None:
                continue
            uv = w @ m.UV[f]
            for img, out in zip(maps, images):
                if img is not None:
                    out[ys, xs] = sample(img[..., :3], uv)
            if nmap is not None:
                n = (images[1][ys, xs] * 2 - 1) @ Rf.T
                images[1][ys, xs] = (n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9) + 1) / 2
            fresh[ys, xs] = redone[np.clip((uv[:, 1] * H).astype(int), 0, H - 1), np.clip((uv[:, 0] * W).astype(int), 0, W - 1)]
            known[ys, xs] = True
            who[ys, xs] = i
        core, foot = raster(qp, 0.0), raster(qp, PATCH_PAD)
        valid = known | foot
        unknown = grow_mask(foot | (fresh & known), 2) & valid
        known &= ~unknown
        d = canvas_dirs(images[0] @ np.array([0.3, 0.59, 0.11]), known, unknown)
        images, lost = strand_fill(images, unknown, known, d)
        if nmap is not None:
            n = images[1] * 2 - 1
            images[1] = (n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9) + 1) / 2
        # a faixa repintada em volta volta para o lugar dela na textura
        back = [put_back(img, canvas, valid, unknown & ~core, unknown & core, redone, owner, ring, qr, who, m.F, m.UV, conv)
                for img, canvas, conv in zip(maps, images, (None, R, None)) if img is not None][0]
        # o remendo vai para um lugar livre da textura, em partes se for preciso
        pieces, todo = [], [np.arange(len(faces))]
        while todo:
            sel = todo.pop()
            fp = raster(qp[sel], PATCH_PAD) & valid
            rr, cc = np.nonzero(fp)
            r0, c0 = rr.min(), cc.min()
            fp = fp[r0:rr.max() + 1, c0:cc.max() + 1]
            spot = free_spot(occ, spare, fp)
            if spot is None:
                if len(sel) == 1:
                    raise SystemExit("o remendo do enfeite não coube em nenhum lugar livre da textura")
                cen = qp[sel].mean(1)
                ax = int(np.ptp(cen[:, 1]) > np.ptp(cen[:, 0]))
                order = np.argsort(cen[:, ax], kind="stable")
                todo += [sel[order[: len(sel) // 2]], sel[order[len(sel) // 2:]]]
                continue
            y, x = spot
            occ[y:y + fp.shape[0], x:x + fp.shape[1]] |= fp
            PUV[start + sel] = (qp[sel] + [x - c0, y - r0]) / [W, H]
            for img, px in zip(maps, images):
                if img is not None:
                    put(img, px, fp, r0, c0, y, x, W, H)
            pieces.append(len(sel))
        print(f"textura do remendo: {unknown.sum()} texels pintados continuando os fios de até {PATCH_RING * 100:.0f} cm "
              f"em volta ({lost} sem fio que chegasse), {back} da faixa repintada em volta refeitos, {k:.0f} texels/m, "
              f"em {len(pieces)} lugar(es) livre(s) da textura")
    m.base.pixels.foreach_set(tex.ravel())
    if nmap is not None:
        m.normal.pixels.foreach_set(nmap.ravel())
    if orm is not None:
        m.orm.pixels.foreach_set(orm.ravel())
    return tex, PUV


def put_back(img, canvas, valid, around, under, redone, owner, ring, qr, who, F, UV, R=None):
    """
    Grava a pintura do plano (canvas) de volta nos texels das faces do cabelo em volta (ring, cantos qr no plano)
    que caem em `around` — ou em `under` (embaixo do remendo, no plano), se eram repintados. Só texels dessas faces
    ou de nenhuma (a margem de uma ilha da UV), e só onde o ponto do plano veio (`who`) da própria face ou de uma
    vizinha: onde duas camadas de cabelo caem no mesmo lugar do plano, a de baixo fica como estava (com a pintura da
    de cima, o relevo das duas não batia e aparecia um risco). Com R, o relevo é girado de volta do plano para a UV
    de cada face. Devolve quantos texels mudaram.
    """
    h2, w2 = img.shape[:2]
    Hb, Wb = owner.shape
    ch, cw = valid.shape
    mine = np.zeros(len(UV), bool)
    mine[ring] = True
    done = np.zeros((h2, w2), bool)
    for i, (f, q) in enumerate(zip(ring, qr)):
        ys, xs = uv_texels(UV[f], w2, h2, 1.0)
        p = np.stack([xs + 0.5, ys + 0.5], 1) / [w2, h2]
        w = barycentric(UV[f], p)
        if w is None:
            continue
        cp = w @ q
        cy, cx = np.floor(cp[:, 1]).astype(int), np.floor(cp[:, 0]).astype(int)
        inb = (cy >= 0) & (cy < ch) & (cx >= 0) & (cx < cw)
        cy, cx = np.clip(cy, 0, ch - 1), np.clip(cx, 0, cw - 1)
        by, bx = np.minimum((p[:, 1] * Hb).astype(int), Hb - 1), np.minimum((p[:, 0] * Wb).astype(int), Wb - 1)
        o = owner[by, bx]
        j = who[cy, cx]
        same = (j >= 0) & np.isin(F[ring[np.maximum(j, 0)]], F[f]).any(1)
        ok = (inb & (around[cy, cx] | (under[cy, cx] & redone[by, bx])) & ((o == -1) | ((o >= 0) & mine[np.maximum(o, 0)]))
              & (same | ((j < 0) & (o == -1))))
        if not ok.any():
            continue
        v = sample_known(canvas, valid, cp[ok][:, ::-1] - 0.5)
        if R is not None:
            n = (v * 2 - 1) @ np.linalg.inv(R[i]).T
            v = (n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9) + 1) / 2
        img[ys[ok], xs[ok], :3] = v
        done[ys[ok], xs[ok]] = True
    return int(done.sum())


def plane_normal_frames(P, UVf, side, down):
    """
    Para cada triângulo (cantos P, UV UVf), a matriz que leva o relevo da textura dele (espaço tangente: x ao longo
    de u, y ao longo de v, z a normal — como o three.js lê o mapa de relevo do glTF) para o do plano (x para o lado,
    y para baixo). O mapa de relevo depende de como a UV está virada em cada pedaço; copiado sem girar, a luz ficava
    errada.
    """
    e1, e2 = P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]
    N = np.cross(e1, e2)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
    G = np.stack([np.stack([(e1 * e1).sum(1), (e1 * e2).sum(1)], 1), np.stack([(e1 * e2).sum(1), (e2 * e2).sum(1)], 1)], 1)
    G += np.eye(2) * 1e-14

    def grad(v):
        ab = np.linalg.solve(G, np.stack([v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]], 1)[..., None])[..., 0]
        return ab[:, :1] * e1 + ab[:, 1:] * e2

    def frame(T, B):
        k = 1 / np.sqrt(np.maximum(np.maximum((T * T).sum(1), (B * B).sum(1)), 1e-20))[:, None]
        return np.stack([T * k, B * k, N], -1)

    src = frame(grad(UVf[..., 0]), grad(UVf[..., 1]))
    dst = frame(side - (N @ side)[:, None] * N, down - (N @ down)[:, None] * N)
    return np.linalg.solve(dst, src)


def barycentric(q, p):
    """coordenadas baricêntricas dos pontos p no triângulo q (2D); None se ele não tem área"""
    v0, v1, v2 = q[1] - q[0], q[2] - q[0], p - q[0]
    den = v0[0] * v1[1] - v1[0] * v0[1]
    if abs(den) < 1e-12:
        return None
    b1 = (v2[:, 0] * v1[1] - v1[0] * v2[:, 1]) / den
    b2 = (v0[0] * v2[:, 1] - v2[:, 0] * v0[1]) / den
    return np.stack([1 - b1 - b2, b1, b2], 1)


def sample(img, uv):
    """cor da imagem (linhas de baixo para cima, como no Blender) em cada UV, com interpolação bilinear"""
    h, w = img.shape[:2]
    x = np.clip(uv[:, 0] * w - 0.5, 0, w - 1)
    y = np.clip(uv[:, 1] * h - 0.5, 0, h - 1)
    x0, y0 = np.minimum(np.floor(x).astype(int), w - 2), np.minimum(np.floor(y).astype(int), h - 2)
    fx, fy = (x - x0)[:, None], (y - y0)[:, None]
    return ((img[y0, x0] * (1 - fx) + img[y0, x0 + 1] * fx) * (1 - fy) + (img[y0 + 1, x0] * (1 - fx) + img[y0 + 1, x0 + 1] * fx) * fy)


def canvas_dirs(lum, known, unknown):
    """
    Direção dos fios em cada ponto `unknown`: tensor de estrutura do brilho nos `known` em volta (janela de 13×13),
    espalhado para dentro (Laplace) onde não há `known` perto, com um empurrão para baixo (o cabelo cai: onde os fios
    em volta não dizem nada, eles descem). Unitária (coluna, linha), sempre descendo.
    """
    H, W = lum.shape
    gx = np.zeros((H, W))
    gy = np.zeros((H, W))
    gx[:, 1:-1] = (lum[:, 2:] - lum[:, :-2]) / 2
    gy[1:-1] = (lum[2:] - lum[:-2]) / 2
    ok = known.copy()
    ok[:, 1:-1] &= known[:, 2:] & known[:, :-2]
    ok[1:-1] &= known[2:] & known[:-2]
    ok[[0, -1]] = False
    ok[:, [0, -1]] = False
    ys, xs = np.nonzero(known | unknown)
    cnt = box_sum(ok.astype(float), 6, ys, xs)
    J = np.zeros((H, W, 3))
    J[ys, xs] = np.stack([box_sum(a * ok, 6, ys, xs) for a in (gx * gx, gx * gy, gy * gy)], 1) / np.maximum(cnt, 1)[:, None]
    have = np.zeros((H, W), bool)
    have[ys, xs] = cnt >= 20
    if have.any():
        miss = (known | unknown) & ~have
        J = strand_inpaint(J, miss, have, np.zeros((miss.sum(), 2)), iters=0, iso_iters=600)
        bias = 0.15 * np.median(J[have][:, 0] + J[have][:, 2])
    else:
        bias = 1.0
    uy, ux = np.nonzero(unknown)
    Jxx, Jxy, Jyy = J[uy, ux, 0] + bias, J[uy, ux, 1], J[uy, ux, 2]
    th = 0.5 * np.arctan2(2 * Jxy, Jxx - Jyy) + np.pi / 2
    d = np.stack([np.cos(th), np.sin(th)], 1)
    return d * np.where(d[:, 1] < 0, -1.0, 1.0)[:, None]


def grow_mask(mask, r):
    """a máscara crescida r texels (quadrado)"""
    ys, xs = np.nonzero(np.ones_like(mask))
    return (box_sum(mask.astype(float), r, ys, xs) > 0).reshape(mask.shape)


def masked_blur(img, mask, r, passes=2):
    """img borrada (média no quadrado de lado 2r + 1, `passes` vezes) só com os pontos `mask`; fora deles, igual"""
    H, W = mask.shape
    ys, xs = np.nonzero(np.ones_like(mask))
    m = mask.astype(float)
    cnt = np.maximum(box_sum(m, r, ys, xs).reshape(H, W), 1e-9)
    out = img.copy()
    for _ in range(passes):
        new = np.stack([box_sum(out[..., ch] * m, r, ys, xs).reshape(H, W) for ch in range(img.shape[2])], -1) / cnt[..., None]
        out = np.where(mask[..., None], new, out)
    return out


STRAND_RUN = 8  # texels de fio de onde strand_fill tira o desenho que leva para dentro


def strand_fill(images, unknown, known, d):
    """
    Preenche os pontos `unknown` das imagens continuando os fios dos `known`. Cada imagem é separada em tom (ela
    borrada) e desenho (o resto: os fios claros e escuros). O tom é preenchido pela média dos vizinhos e depois ao
    longo dos fios (strand_inpaint), suave de um lado ao outro. O desenho é levado ao longo dos fios: de cada ponto,
    anda pela direção d dele (para baixo e para cima) até os `known`, tira a média do desenho num trecho de fio dali
    para dentro (STRAND_RUN texels: os fios, que vão nessa direção, ficam; um vinco ou uma mancha atravessada no
    caminho não vem junto, ou viria tracejado) e mistura os dois lados pela distância (o fio que entra por cima sai
    por baixo; a mistura mantém o contraste dos fios). Devolve as imagens e quantos pontos não acharam fio de nenhum
    lado (esses ficam só com o tom).
    """
    H, W = unknown.shape
    ys, xs = np.nonzero(unknown)
    n = len(ys)
    hits = []
    for sgn in (1, -1):
        alive = np.ones(n, bool)
        at = np.full((n, 2), np.nan)
        dist = np.zeros(n)
        for step in range(1, 4 * max(H, W)):
            if not alive.any():
                break
            a = np.where(alive)[0]
            t = 0.5 * step
            py, px = ys[a] + sgn * t * d[a, 1], xs[a] + sgn * t * d[a, 0]
            iy, ix = np.rint(py).astype(int), np.rint(px).astype(int)
            inb = (iy >= 0) & (iy < H) & (ix >= 0) & (ix < W)
            hit = inb & known[np.clip(iy, 0, H - 1), np.clip(ix, 0, W - 1)]
            at[a[hit]] = np.stack([py[hit], px[hit]], 1)
            dist[a[hit]] = t
            alive[a[hit | ~inb]] = False
        hits.append((at, dist, sgn))
    (at1, d1, _), (at2, d2, _) = hits
    g1, g2 = ~np.isnan(at1[:, 0]), ~np.isnan(at2[:, 0])
    w1 = np.where(g1 & g2, d2 / np.maximum(d1 + d2, 1e-9), g1.astype(float))
    w2 = np.where(g1 & g2, d1 / np.maximum(d1 + d2, 1e-9), g2.astype(float))
    norm = np.maximum(np.sqrt(w1 ** 2 + w2 ** 2), 1e-9)
    out = []
    for img in images:
        tone = masked_blur(img, known, 3)
        tone = strand_inpaint(tone, unknown, known, d, iso_iters=500, iters=200)
        detail = img - tone
        v = np.zeros((n, img.shape[2]))
        for (at, _, sgn), w, g in zip(hits, (w1, w2), (g1, g2)):
            acc, cnt = np.zeros((g.sum(), img.shape[2])), np.zeros(g.sum())
            for t in range(STRAND_RUN):
                p = at[g] + sgn * t * d[g][:, ::-1]
                iy, ix = np.rint(p[:, 0]).astype(int), np.rint(p[:, 1]).astype(int)
                inb = (iy >= 0) & (iy < H) & (ix >= 0) & (ix < W)
                ok = inb & known[np.clip(iy, 0, H - 1), np.clip(ix, 0, W - 1)]
                acc[ok] += sample_known(detail, known, p[ok])
                cnt[ok] += 1
            v[g] += w[g, None] * acc / np.maximum(cnt, 1)[:, None]
        res = img.copy()
        res[ys, xs] = tone[ys, xs] + v / norm[:, None]
        out.append(res)
    return out, int((~g1 & ~g2).sum())


def sample_known(img, known, at):
    """valor da imagem nos pontos at (linha, coluna), bilinear só entre os pontos `known` (o mais perto, se nenhum)"""
    H, W = known.shape
    y0, x0 = np.floor(at[:, 0]).astype(int), np.floor(at[:, 1]).astype(int)
    fy, fx = at[:, 0] - y0, at[:, 1] - x0
    acc = np.zeros((len(at), img.shape[2]))
    wsum = np.zeros(len(at))
    for oy, ox, w in ((0, 0, (1 - fy) * (1 - fx)), (0, 1, (1 - fy) * fx), (1, 0, fy * (1 - fx)), (1, 1, fy * fx)):
        yy, xx = np.clip(y0 + oy, 0, H - 1), np.clip(x0 + ox, 0, W - 1)
        w = w * known[yy, xx]
        acc += img[yy, xx] * w[:, None]
        wsum += w
    iy, ix = np.clip(np.rint(at[:, 0]).astype(int), 0, H - 1), np.clip(np.rint(at[:, 1]).astype(int), 0, W - 1)
    return np.where(wsum[:, None] > 1e-6, acc / np.maximum(wsum, 1e-6)[:, None], img[iy, ix])


def free_spot(occ, spare, fp):
    """canto (linha, coluna) onde a máscara fp cabe na textura sem encostar em `occ`, cobrindo o máximo de `spare`"""
    H, W = occ.shape
    fh, fw = fp.shape
    if fh > H or fw > W:
        return None
    shape = (H + fh, W + fw)
    ff = np.conj(np.fft.rfft2(fp, shape))

    def corr(a):
        return np.fft.irfft2(np.fft.rfft2(a, shape) * ff, shape)[: H - fh + 1, : W - fw + 1]

    ok = corr(occ) < 0.5
    if not ok.any():
        return None
    score = np.where(ok, corr(spare), -1)
    y, x = np.unravel_index(int(np.argmax(score)), score.shape)
    return int(y), int(x)


def put(img, canvas, fp, r0, c0, y, x, W, H):
    """grava os pontos fp do pedaço do plano (a partir de r0, c0) na imagem, com o canto em (y, x) da textura de cor"""
    h2, w2 = img.shape[:2]
    fh, fw = fp.shape
    if (h2, w2) == (H, W):
        rr, cc = np.nonzero(fp)
        img[y + rr, x + cc, :3] = canvas[r0 + rr, c0 + cc]
        return
    yy, xx = np.meshgrid(np.arange(int(y * h2 / H), int(np.ceil((y + fh) * h2 / H))), np.arange(int(x * w2 / W), int(np.ceil((x + fw) * w2 / W))), indexing="ij")
    yy, xx = yy.ravel(), xx.ravel()
    ry = np.rint((yy + 0.5) * H / h2 - 0.5).astype(int) - y
    rx = np.rint((xx + 0.5) * W / w2 - 0.5).astype(int) - x
    ok = (ry >= 0) & (ry < fh) & (rx >= 0) & (rx < fw) & (yy < h2) & (xx < w2)
    ok[ok] = fp[ry[ok], rx[ok]]
    img[yy[ok], xx[ok], :3] = canvas[r0 + ry[ok], c0 + rx[ok]]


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


def eyelids(V, F, UV, tex, faces, eyes, crease=0.0065, lash_max=None, drop=None):
    """
    Monólidos: medidas da pálpebra de cada olho, para o navegador desenhar por cima da textura uma pálpebra mais baixa
    e sem o vinco da pálpebra dupla (a textura dos olhos é pequena e está picada em várias ilhas de UV: desenhar no
    shader sai liso em qualquer zoom). No plano do rosto, a partir do centro da íris (s para fora, t para cima, em
    metros), a linha dos cílios de cima é medida coluna por coluna (o escuro acima da íris) e vira duas parábolas
    t = a s² + b s + c: a de baixo e a de cima dos cílios. Vão junto a cor dos cílios e a da pele logo acima do vinco
    (crease: a altura do vinco da pálpebra dupla acima dos cílios; lash_max: a grossura máxima dos cílios, onde o escuro
    embaixo deles é a íris; drop: quanto a pálpebra desce, se não 15% do raio).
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
        if lash_max:
            bots = np.maximum(bots, tops - lash_max)
        low = np.polyfit(ss, bots, 2)
        high = np.polyfit(ss, tops, 2)
        s0, s1 = float(ss.min()), float(ss.max())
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
                "desce": round(drop or 0.15 * R0, 4),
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


def bake(quality, src, name="boneca", ornament=True, cut=True, hair_fn=None, cover_fn=None):
    """
    Prepara e grava public/personagem/<name>-<quality>.glb. Para outro modelo feito do mesmo jeito (o visual Noite de
    gala, scripts/noite.py): ornament, tirar o enfeite do lado direito da cabeça; cut, os quatro tamanhos de cabelo
    (com a nuca refeita; sem, o cabelo fica sempre como veio); hair_fn(m, col, adj), as faces do cabelo (padrão:
    hair_faces); cover_fn(V, F, col, adj, hair), faces do corpo que vão junto com o cabelo (cobertas por ele).
    """
    print(f"== {quality}: {src}")
    m = Model(src)

    # 1,70 m, pés no chão, centrado no eixo do tronco
    zmin, zmax = m.V[:, 2].min(), m.V[:, 2].max()
    s = HEIGHT / (zmax - zmin)
    m.V = (m.V - np.array([0.0, 0.0, zmin])) * s
    tex = pixels(m.base)
    col = face_colors(m, tex)
    adj = face_adjacency(m.F)
    hair = (hair_fn or hair_faces)(m, col, adj)
    print(f"cabelo: {hair.sum()} de {len(m.F)} triângulos")

    # sem o enfeite do lado direito da cabeça (a rosa, o laço e as fitas): só o do lado esquerdo fica. O buraco que
    # ele deixa no cabelo é tapado com cabelo
    orn = right_ornament(m.V, m.F, col, adj, hair) if ornament else np.zeros(len(m.F), bool)
    if orn.any():
        tex, redone = repaint_stains(m, tex, orn, hair)
        print(f"textura: {redone.sum()} pontos repintados (o enfeite pintado no cabelo em volta e o próprio enfeite)")
        PV, PF, parts = fill_holes(m.V, m.F, orn, hair)
        tex, PUV = patch_texture(m, tex, PV, PF, parts, orn, hair, adj, redone)
        keep = ~orn
        m.V = np.concatenate([m.V, PV])
        F = np.concatenate([m.F[keep], PF])
        used = np.unique(F)
        remap = -np.ones(len(m.V), int)
        remap[used] = np.arange(len(used))
        m.V, m.F = m.V[used], remap[F]
        m.UV = np.concatenate([m.UV[keep], PUV])
        hair = np.concatenate([hair[keep], np.ones(len(PF), bool)])
        col = face_colors(m, tex)
        adj = face_adjacency(m.F)
        print(f"enfeite do lado direito: {orn.sum()} triângulos saem, {len(PF)} de cabelo tapam o buraco")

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
    cuts = [1.40, 1.265, 1.13, -1] if cut else [-1, -1, -1, -1]
    uv0 = skin_uv(V, m.F, m.UV, col, ~hair)
    neck = nape(V, m.F, m.UV, tex, ~hair, col, w, cuts[0] + 0.025) if cut else None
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

    # (as medidas do cabelo e dos olhos não mudam com as faces do corpo que vão junto com o cabelo)
    with_hair = hair | cover_fn(V, m.F, col, adj, hair) if cover_fn else hair
    if cover_fn:
        print(f"corpo coberto pelo cabelo: {(with_hair & ~hair).sum()} triângulos vão junto com ele")
    corpo, _ = build_object("corpo", Vb, m.F[~with_hair], m.UV[~with_hair], mat_body, keys)
    print("furos tapados:", fill_small_holes(corpo))
    cabelo, _ = build_object("cabelo", V, m.F[with_hair], m.UV[with_hair], mat_hair, keys)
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
    out = os.path.join(OUT, f"{name}-{quality}.glb")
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
    print(f"{name}-{quality}.glb: {os.path.getsize(out) // 1024} KB, {len(m.F)} triângulos")


def write_urls(name="boneca", what="da personagem"):
    """endereços dos arquivos de cada qualidade (com o hash do conteúdo, para nunca ficar arquivo velho em cache)
    e o tamanho de cada um (o editor mostra quanto pesa baixar); name: boneca ou boneco"""
    urls, sizes = [], []
    for q in QUALITIES:
        path = os.path.join(OUT, f"{name}-{q}.glb")
        if not os.path.exists(path):
            sys.exit(f"falta {os.path.relpath(path, ROOT)}: prepare essa qualidade também")
        data = open(path, "rb").read()
        urls.append(f'  "/personagem/{name}-{q}.glb?v={hashlib.sha1(data).hexdigest()[:10]}",')
        sizes.append(f"{len(data) / 1e6:.1f}")
    with open(os.path.join(ROOT, "src", "components", "avatar", f"{name}-arquivo.ts"), "w") as f:
        f.write(
            f"// gerado por scripts/{name}.py (não editar): endereços do modelo {what} em cada qualidade\n"
            "// (baixa, média, alta), com a versão do conteúdo, e quanto cada um pesa (MB)\n"
            f"export const {name.upper()}_URLS = [\n" + "\n".join(urls) + "\n] as const;\n"
            f"export const {name.upper()}_MB = [{', '.join(sizes)}] as const;\n"
        )


def main():
    for quality, src in sources().items():
        bake(quality, src)
    write_urls()


if __name__ == "__main__":
    main()
