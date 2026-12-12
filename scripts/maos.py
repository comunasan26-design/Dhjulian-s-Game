"""
Mãos da sala 3D (joinha e dedo do meio na direita, e a esquerda segurando o leque de cartas), feitas no Meshy tendo
como exemplo as mãos de cada personagem.

    python3.11 -m pip install bpy==4.4.0          (uma vez; o bpy é o Blender como módulo do Python)
    python3.11 -I scripts/maos.py ref              (fotos das mãos de hoje: .meshy/sala3d/maos/ref-<tipo>-<vista>.png)
    MESHY_API_KEY=... npx tsx scripts/sala3d.mts maos   (imagem → imagem → 3D: .meshy/sala3d/maos/<tipo>-<gesto>.glb)
    python3.11 -I scripts/maos.py preparar         (grava public/sala3d/mao-<tipo>-<gesto>.glb)

Os tipos são os do rig da sala: f (boneca), m (boneco) e n (Noite de gala). O rig do Meshy não tem ossos dos dedos,
então no gesto a pele da mão direita some (o punho, a pulseira e a luva até o pulso ficam: são do antebraço e de
um pedaço da mão) e no lugar vai uma destas mãos, presa no osso da mão. Com as cartas, o mesmo na mão esquerda
(a mão `cartas` vem vazia, na pega de leque: as cartas do jogo ficam na fenda entre o polegar e os dedos).

`ref`: a mão direita de cada personagem sozinha (os vértices do modelo do editor que o rig põe na mão), de quatro
lados, para o Meshy fazer os gestos com a mesma pele, o mesmo jeito e as mesmas proporções.

`preparar`: cada mão do Meshy vem em pé (o pulso cortado embaixo, como na imagem), com uns 2 m de altura. Aqui:
  - o eixo do toco do pulso (a normal do corte, achada pelos pontos da ponta) vira +y, e +z é a frente da imagem
    (as costas da mão no dedo do meio): no jogo o +y vai no antebraço e o +z gira para a frente (rig.ts);
  - a origem fica na articulação do pulso: onde o toco (de largura constante) começa a alargar, um pouco para trás;
  - o tamanho: o dedo do meio tem o comprimento da mão do personagem (do pulso à ponta do dedo do meio) e o joinha
    tem o pulso da largura do pulso do dedo do meio do mesmo tipo;
  - o toco é cortado 1,6 cm antes do pulso (o resto fica dentro do punho, que cobre a emenda);
  - a cor média e a aspereza ficam as da pele (ou luva) da mão do personagem, menos de metade dos triângulos e a
    textura de 1024 px;
  - nos extras da cena vai `corte`: de quantos metros depois do pulso a pele da mão do personagem some;
  - na mão `cartas`, também `pega` (9 números: o ponto no fundo da fenda, a normal das cartas, que aponta para o
    polegar, e o alto delas) e `fenda` (a espessura, em metros, que cabe entre o polegar e os dedos): a fenda é
    achada procurando, com as cartas a até 20° do plano da palma, a fatia de 7 mm vazia mais funda entre o polegar e
    o indicador.
"""
import json
import os
import sys

import bpy  # noqa: F401  (antes do bmesh e do mathutils: eles vêm do bpy)
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree

RAW = ".meshy/sala3d/maos"
OUT = "public/sala3d"
TIPOS = {"f": "boneca", "m": "boneco", "n": "noite"}
GESTOS = ["joinha", "dedo", "cartas"]
# a partir de quantos metros depois do pulso (no eixo da mão) é só pele: antes disso há o punho/pulseira
CORTE = {"f": 0.040, "m": 0.036, "n": 0.034}
# o toco vai até 1,6 cm antes do pulso; a articulação fica 0,8 cm antes de onde o toco começa a alargar
TOCO = 0.016
ARTICULACAO = 0.008
TRIANGULOS = 0.45
TEXTURA = 1024
# a fenda entre o polegar e os dedos da mão das cartas, onde vai o maço (metros, para 1,7 m)
FENDA = 0.007


def gl(v):
    """Blender (z para cima) → glTF (y para cima)"""
    return np.array([v[0], v[2], -v[1]])


B2G = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))  # Blender → glTF (o mesmo que `gl`)


def carregar(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.context.scene.objects if o.type == "MESH"]


def apagar(o, quais):
    """apaga os vértices marcados (array bool por vértice)"""
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if quais[v.index]], context="VERTS")
    bm.to_mesh(o.data)
    bm.free()
    o.data.update()


def pca_menor(P):
    w, v = np.linalg.eigh(np.cov((P - P.mean(0)).T))
    return v[:, 0]


def srgb_lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def imagens(o):
    """as imagens da cor e de metal/aspereza do material de `o`"""
    cor = mr = None
    for m in o.data.materials:
        if not m or not m.node_tree:
            continue
        for n in m.node_tree.nodes:
            if n.type != "TEX_IMAGE" or not n.image:
                continue
            for link in n.outputs["Color"].links:
                if link.to_socket.name == "Base Color":
                    cor = n.image
                elif link.to_node.type in ("SEPARATE_COLOR", "SEPRGB", "SEPARATE_RGB"):
                    mr = n.image
    return cor, mr


def pixels(img):
    a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)


def amostra(img, uvs):
    px = pixels(img)
    h, w = px.shape[:2]
    x = np.clip((uvs[:, 0] % 1) * w, 0, w - 1).astype(int)
    y = np.clip((uvs[:, 1] % 1) * h, 0, h - 1).astype(int)
    return px[y, x, :3]


def uv_dos(o, sel):
    """uv de cada canto (loop) dos vértices marcados em `sel` (array bool por vértice)"""
    uv = o.data.uv_layers.active.data
    vi = np.empty(len(o.data.loops), np.int32)
    o.data.loops.foreach_get("vertex_index", vi)
    u = np.empty(len(uv) * 2, np.float32)
    uv.foreach_get("uv", u)
    u = u.reshape(-1, 2)
    return u[sel[vi]]


# ------------------------------------------------------------------ a mão de hoje de cada personagem


def mao_original(k, qualidade="alta"):
    """vértices da mão direita do modelo do editor (pelo rig), o pulso, o eixo da mão e a pele depois do punho"""
    carregar(f"{OUT}/rig-{k}.glb")
    objs = list(bpy.context.scene.objects)
    rm = next(o for o in objs if o.type == "MESH" and o.vertex_groups)
    arm = next(o for o in objs if o.type == "ARMATURE")
    gi = rm.vertex_groups["RightHand"].index
    kd = KDTree(len(rm.data.vertices))
    peso = np.zeros(len(rm.data.vertices))
    for v in rm.data.vertices:
        kd.insert(rm.matrix_world @ v.co, v.index)
        peso[v.index] = sum(g.weight for g in v.groups if g.group == gi)
    kd.balance()
    def caixa(os_):
        # (dos vértices: a caixa do objeto com o esqueleto é a da pose)
        P = np.concatenate([np.array([o.matrix_world @ v.co for v in o.data.vertices]) for o in os_])
        return P.min(0), P.max(0)

    lo, hi = caixa([rm])
    centro_rig = (lo + hi) / 2
    pulso_rig = arm.matrix_world @ arm.data.bones["RightHand"].head_local
    malhas = carregar(f"public/personagem/{TIPOS[k]}-{qualidade}.glb")
    lo, hi = caixa([o for o in malhas if o.name.split(".")[0] in ("corpo", "cabelo")])
    # o Meshy centralizou em x/y (do Blender) o corpo com o cabelo: o rig está deslocado do modelo do editor
    d = Vector(((lo[0] + hi[0]) / 2 - centro_rig[0], (lo[1] + hi[1]) / 2 - centro_rig[1], 0))
    pulso = pulso_rig + d
    partes = []
    for o in malhas:
        P = np.array([o.matrix_world @ v.co for v in o.data.vertices])
        w = np.array([peso[kd.find(Vector(p) - d)[1]] for p in P])
        partes.append((o, P, w >= 0.5))
    todos = np.concatenate([P[m] for _, P, m in partes])
    eixo = todos.mean(0) - np.array(pulso)
    eixo /= np.linalg.norm(eixo)
    return {"pulso": np.array(pulso), "eixo": eixo, "partes": partes, "comprimento": float(((todos - pulso) @ eixo).max())}


def ref():
    os.makedirs(RAW, exist_ok=True)
    for k in TIPOS:
        h = mao_original(k)
        w, f = Vector(h["pulso"]), Vector(h["eixo"])
        for o, P, m in h["partes"]:
            apagar(o, ~m)
        sc = bpy.context.scene
        sc.render.engine = "CYCLES"
        sc.cycles.samples = 48
        sc.cycles.device = "CPU"
        sc.render.resolution_x = sc.render.resolution_y = 768
        sc.view_settings.view_transform = "Standard"
        mundo = bpy.data.worlds.new("w")
        sc.world = mundo
        mundo.use_nodes = True
        mundo.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
        cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
        sc.collection.objects.link(cam)
        sc.camera = cam
        cam.data.type = "ORTHO"
        cam.data.ortho_scale = h["comprimento"] * 1.5
        luz = bpy.data.objects.new("luz", bpy.data.lights.new("luz", "SUN"))
        luz.data.energy = 2.0
        sc.collection.objects.link(luz)
        meio = w + f * h["comprimento"] * 0.5
        # (no Blender a frente do personagem é -y; a mão direita fica em -x)
        for nome, d in {"fora": Vector((-1, 0, 0)), "frente": Vector((0, -1, 0)), "tras": Vector((0, 1, 0)), "dentro": Vector((1, 0, 0))}.items():
            d = (d - f * d.dot(f)).normalized()
            rot = Matrix((d.cross(-f).normalized(), -f, d)).transposed().to_4x4()
            cam.matrix_world = Matrix.Translation(meio + d) @ rot
            luz.matrix_world = Matrix.Translation(meio + d) @ Matrix.Rotation(0.4, 4, "X") @ rot
            sc.render.filepath = os.path.abspath(f"{RAW}/ref-{k}-{nome}.png")
            bpy.ops.render.render(write_still=True)
        print(f"ref {k}: pulso {np.round(h['pulso'], 3)}, mão de {h['comprimento']:.3f} m")


def pele(k):
    """cor média (linear), aspereza e metal da pele (ou da luva) da mão de hoje, depois do punho"""
    h = mao_original(k)
    w = np.array(Vector(h["pulso"]))
    cores, mrs = [], []
    for o, P, m in h["partes"]:
        sel = m & ((P - w) @ h["eixo"] >= CORTE[k])
        if not sel.any():
            continue
        cor, mr = imagens(o)
        uvs = uv_dos(o, sel)
        if cor:
            cores.append(srgb_lin(amostra(cor, uvs)))
        if mr:
            mrs.append(amostra(mr, uvs))
    c = np.concatenate(cores).mean(0)
    r = np.concatenate(mrs).mean(0) if mrs else np.array([0, 0.8, 0])
    return {"cor": c, "aspereza": float(r[1]), "metal": float(r[2]), "comprimento": h["comprimento"]}


# ------------------------------------------------------------------ as mãos do Meshy


def medir(P, gesto):
    """o corte do toco, o eixo (+y para dentro da mão), a frente (+z) e onde o toco começa a alargar"""
    n = np.array([0.55, -0.83, 0]) if gesto == "joinha" else np.array([0, -1.0, 0])
    n /= np.linalg.norm(n)
    for _ in range(4):
        d = P @ n
        sel = P[d > d.max() - 0.06]
        m = pca_menor(sel)
        n = m if m @ n > 0 else -m
    c = sel.mean(0)
    Y = -n
    Z = np.array([0, 0, 1.0]) - Y * Y[2]
    Z /= np.linalg.norm(Z)
    X = np.cross(Y, Z)
    t = (P - c) @ Y
    x = (P - c) @ X
    z = (P - c) @ Z

    def largura(a, b):
        s = (t > a) & (t < b)
        return float(x[s].max() - x[s].min()), float(z[s].max() - z[s].min())

    toco = largura(0.04, 0.16)
    alarga = 0.16
    while alarga < 1.0 and largura(alarga - 0.02, alarga + 0.02)[0] < toco[0] * 1.05:
        alarga += 0.02
    return {"c": c, "X": X, "Y": Y, "Z": Z, "toco": toco, "alarga": alarga - 0.02, "fim": float(t.max())}


def girar(eixo, a):
    e = np.asarray(eixo, float) / np.linalg.norm(eixo)
    K = np.array([[0, -e[2], e[1]], [e[2], 0, -e[0]], [-e[1], e[0], 0]])
    return np.eye(3) + np.sin(a) * K + (1 - np.cos(a)) * K @ K


def pega(P, W=FENDA):
    """
    Onde a mão das cartas (a esquerda, preparada: pulso na origem, +y para os dedos, +z a palma, o polegar em -x)
    prende o maço: a fatia de largura W entre o polegar e os dedos que fica vazia mais para baixo (até a membrana entre
    o polegar e o indicador) com o polegar e os dedos subindo bastante dos dois lados. Procura a normal da fatia perto
    de -x (girando até 20°). Devolve o ponto de baixo da fatia (no meio dela, onde o polegar e o indicador apertam), a
    normal `n` (para o polegar: a frente das cartas) e o alto `u`.
    """
    melhor = None
    for a in np.radians(np.arange(-20, 21, 5)):
        for b in np.radians(np.arange(-20, 21, 5)):
            n = girar([0, 1, 0], a) @ girar([0, 0, 1], b) @ np.array([-1.0, 0, 0])
            u = np.array([0, 1.0, 0]) - n * n[1]
            u /= np.linalg.norm(u)
            d, y = P @ n, P @ u
            for c in np.arange(d.min() + 0.01, d.max() - 0.01, 0.0005):
                fatia = np.abs(d - c) < W / 2
                fundo = y[fatia].max() if fatia.any() else -1
                pol, ded = y[d > c + W / 2], y[d < c - W / 2]
                if not len(pol) or not len(ded):
                    continue
                nota = min(pol.max(), ded.max()) - fundo
                if melhor is None or nota > melhor[0]:
                    melhor = (nota, fundo, n, u, c)
    nota, fundo, n, u, c = melhor
    w = np.cross(n, u)
    d, y, h = P @ n, P @ u, P @ w
    perto = (y > fundo) & (y < fundo + 0.05)
    pol = perto & (d > c + W / 2) & (d < c + W / 2 + 0.004)
    ded = perto & (d < c - W / 2) & (d > c - W / 2 - 0.004)
    meio = (h[pol].mean() + h[ded].mean()) / 2 if pol.any() and ded.any() else 0.0
    p = n * c + u * fundo + w * meio
    return p, n, u, nota


def preparar():
    os.makedirs(OUT, exist_ok=True)
    peles = {k: pele(k) for k in TIPOS}
    pulso = {}
    for k in TIPOS:
        for g in ["dedo", "joinha", "cartas"]:  # (o dedo primeiro: os outros usam a largura do pulso dele)
            src = f"{RAW}/{k}-{g}.glb"
            if not os.path.exists(src):
                print(f"falta {src}")
                continue
            malhas = carregar(src)
            o = malhas[0]
            P = np.array([gl(o.matrix_world @ v.co) for v in o.data.vertices])
            m = medir(P, g)
            if g == "dedo":
                s = (peles[k]["comprimento"] - ARTICULACAO) / (m["fim"] - m["alarga"])
                pulso[k] = (m["toco"][0] * s, m["toco"][1] * s)
            else:
                ref = pulso.get(k)
                s = np.sqrt(ref[0] * ref[1] / (m["toco"][0] * m["toco"][1])) if ref else 0.1
            origem = m["c"] + m["Y"] * m["alarga"] - m["Y"] * (ARTICULACAO / s)
            R = np.array([m["X"], m["Y"], m["Z"]])
            M = np.eye(4)
            M[:3, :3] = R * s
            M[:3, 3] = -(R @ origem) * s
            o.data.transform(B2G.inverted() @ Matrix(M.tolist()) @ B2G @ o.matrix_world)
            o.matrix_world = Matrix.Identity(4)
            o.data.update()
            # o toco até TOCO antes do pulso; o resto vai embora
            apagar(o, np.array([v.co.z < -TOCO for v in o.data.vertices]))  # (z do Blender = y do glTF)
            bpy.context.view_layer.objects.active = o
            mod = o.modifiers.new("menos", "DECIMATE")
            mod.ratio = TRIANGULOS
            bpy.ops.object.modifier_apply(modifier=mod.name)
            # cor e aspereza da mão de hoje
            cor, _ = imagens(o)
            uvs = uv_dos(o, np.ones(len(o.data.vertices), bool))
            ganho = peles[k]["cor"] / srgb_lin(amostra(cor, uvs)).mean(0)
            cor.scale(TEXTURA, TEXTURA)
            px = pixels(cor)
            px[..., :3] = lin_srgb(srgb_lin(px[..., :3]) * ganho)
            cor.pixels.foreach_set(px.ravel())
            cor.pack()
            for mat in o.data.materials:
                mat.use_backface_culling = True
                b = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
                b.inputs["Roughness"].default_value = peles[k]["aspereza"]
                b.inputs["Metallic"].default_value = peles[k]["metal"]
            bpy.context.scene["corte"] = CORTE[k]
            if g == "cartas":
                p, n, u, nota = pega(np.array([gl(v.co) for v in o.data.vertices]))
                bpy.context.scene["pega"] = [round(float(x), 5) for x in [*p, *n, *u]]
                bpy.context.scene["fenda"] = FENDA
                print(f"  pega: ponto {np.round(p * 100, 2)} cm, normal {np.round(n, 3)}, alto {np.round(u, 3)}, fundo {nota * 100:.1f} cm")
            out = f"{OUT}/mao-{k}-{g}.glb"
            bpy.ops.export_scene.gltf(
                filepath=os.path.abspath(out),
                export_format="GLB",
                export_image_format="JPEG",
                export_jpeg_quality=86,
                export_extras=True,
                export_yup=True,
                export_animations=False,
            )
            tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
            print(
                f"{out}: {os.path.getsize(out) // 1024} KB, {tris} triângulos, escala {s:.4f}, pulso "
                f"{m['toco'][0] * s * 100:.1f} x {m['toco'][1] * s * 100:.1f} cm, ganho {np.round(ganho, 2)}"
            )
    print(json.dumps({k: {"aspereza": round(p["aspereza"], 2), "metal": round(p["metal"], 2)} for k, p in peles.items()}))


argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
if argv[:1] == ["ref"]:
    ref()
elif argv[:1] == ["preparar"]:
    preparar()
else:
    print(__doc__)
