"""
Prepara o personagem masculino (o "boneco": modelo feito no Meshy) para o editor de personagem.

    python3.11 -m pip install bpy==4.4.0          (uma vez; o bpy é o Blender como módulo do Python)
    python3.11 -I scripts/boneco.py [qualidade=arquivo ...]
ou, com o Blender instalado:
    blender -b -P scripts/boneco.py -- [qualidade=arquivo ...]

Três qualidades do mesmo modelo (baixa, media, alta: 10, 30 e 100 mil triângulos). Sem argumentos, usa
Modelo/boneco-baixa.glb, Modelo/boneco-media.glb e Modelo/boneco-alta.glb que existirem; com argumentos (ex.:
media=Modelo/outro.glb), só essas. Grava public/personagem/boneco-<qualidade>.glb e
src/components/avatar/boneco-arquivo.ts (endereços com o hash do conteúdo e o tamanho de cada arquivo; precisa das
três prontas). As partes que valem para os dois modelos (leitura, cores, texturas, gravação) vêm de boneca.py.

O modelo vem como uma malha só (corpo, roupa e cabelo fundidos, já com os braços para baixo) com uma textura. Aqui
ele vira um objeto "corpo", com:
  - 1,70 m, pés no chão e o eixo do tronco no centro;
  - o cabelo na mesma malha (separado, ele ganharia uma quina de luz na linha do cabelo), marcado no atributo _HAIR
    (1 no cabelo, 0,5 na volta dele, 0 no resto) para o navegador recolorir só ali (as sobrancelhas, o navegador
    acha pelas pálpebras medidas);
  - as deformações do editor como shape keys: braços finos e fortes ("arm-", "arm+") e orelhas de elfo ("elf": a
    ponta das orelhas puxada para cima, para trás e para fora).
Medidas e pontos que o navegador usa (olhos e pálpebras, para a íris e os monólidos; brilho e cor do cabelo) vão em
`extras` do nó "corpo", no mesmo formato da boneca.

Tudo em metros, pés em z = 0 e o rosto para -y (no glTF: y para cima, rosto para +z).
"""
import json
import os
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import boneca as B  # noqa: E402

HEIGHT = 1.70
# a cor do cabelo da textura: preto (a ordem das opções está em src/lib/avatar.ts)
HAIR_ORIGINAL = 2
# o brilho do cabelo recolorido: (brilho / mediana) ** expoente, amaciado pelo joelho (os reflexos do cabelo preto são
# muitas vezes mais claros que ele: sem isso, num loiro eles ficavam brancos)
HAIR_GAMMA = 0.6
HAIR_KNEE = 1.2
# pálpebras (monólidos): o raio do olho para medir os cílios (a sobrancelha fica logo acima deles), a altura do vinco,
# a grossura dos cílios (embaixo deles a íris também é escura) e quanto a pálpebra desce
LID_R = 0.0055
CREASE = 0.0035
LASH_MAX = 0.003
LID_DROP = 0.0015


def sources():
    """os modelos de cada qualidade: argumentos qualidade=arquivo ou Modelo/boneco-<qualidade>.glb"""
    a = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
    a = [x for x in a if not x.endswith(".py")]
    if "--debug" in a:
        i = a.index("--debug")
        a = a[:i] + a[i + 2 :]
    out = {}
    for x in a:
        q, _, f = x.partition("=")
        if q not in B.QUALITIES or not f:
            sys.exit(f"argumento inválido: {x} (use qualidade=arquivo, qualidade: {', '.join(B.QUALITIES)})")
        out[q] = os.path.abspath(f)
    if not a:
        for q in B.QUALITIES:
            f = os.path.join(B.ROOT, "Modelo", f"boneco-{q}.glb")
            if os.path.exists(f):
                out[q] = f
    if not out:
        sys.exit("Coloque os modelos em Modelo/ (boneco-baixa.glb, boneco-media.glb, boneco-alta.glb) ou passe qualidade=arquivo.")
    return out


def areas(V, F):
    return 0.5 * np.linalg.norm(np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]), axis=1)


def neck_height(V):
    """altura do pescoço: a fatia mais estreita entre os ombros e o queixo"""
    best, z_best = 1e9, 1.44
    for z in np.arange(1.30, 1.56, 0.005):
        sel = np.abs(V[:, 2] - z) < 0.003
        if sel.sum() < 10:
            continue
        w = np.ptp(V[sel, 0])
        if w < best:
            best, z_best = w, z
    return z_best


def hair_faces(V, F, col, adj, neck):
    """
    Cabelo = faces escuras e sem cor (o cabelo é preto; o colete, o cinto e as botas, que também são escuros, são
    marrons) acima do pescoço, num pedaço grande. As faces mais claras no meio dele (o brilho das mechas) também são
    cabelo, se forem cinzentas e estiverem ligadas a ele.
    """
    h, s, v = B.rgb_to_hsv(col)
    cz = V[F].mean(1)[:, 2]
    A = areas(V, F)
    dark = (v < 0.33) & (s < 0.18) & (cz > neck)
    lab, k = B.components(dark, adj)
    hair = np.zeros(len(F), bool)
    for c in range(k):
        sel = lab == c
        if A[sel].sum() > 0.003:
            hair |= sel
    # o brilho das mechas: cinza mais claro, encostado no cabelo
    shine = (s < 0.18) & (v < 0.62) & (cz > neck) & ~hair
    stack = [f for f in np.where(hair)[0] if any(shine[g] for g in adj[f])]
    while stack:
        f = stack.pop()
        for g in adj[f]:
            if shine[g] and not hair[g]:
                hair[g] = True
                stack.append(g)
    return hair


def hair_tips(V, F, col, adj, hair, neck, eyes, rings=4):
    """
    As pontas e os reflexos das mechas: faces claras e sem cor (o brilho pintado nelas é branco; a pele puxa para o
    rosa) ou escuras, encostadas no cabelo (até `rings` faces de distância), longe da superfície dos olhos (o branco do
    olho também é claro e sem cor). Depois, as ilhas pequenas que sobram no meio do cabelo (pontas com a cor da pele
    pintada nelas): a pele de verdade é um pedaço grande.
    """
    h, s, v = B.rgb_to_hsv(col)
    c = V[F].mean(1)
    # (as pontas da nuca descem um pouco abaixo do pescoço)
    ok = ((s < 0.07) | (v < 0.33)) & (c[:, 2] > neck - np.where(c[:, 1] > 0, 0.06, 0.0))
    for e in eyes:
        ctr = e["centro"]
        ok &= ~((np.abs(c[:, 0] - ctr[0]) < 0.02) & (np.abs(c[:, 2] - ctr[2] - 0.003) < 0.017) & (c[:, 1] > ctr[1] - 0.008))
    out = hair.copy()
    front = np.where(hair)[0]
    for _ in range(rings):
        new = [g for f in front for g in adj[f] if ok[g] and not out[g]]
        out[new] = True
        front = new
    A = areas(V, F)
    lab, k = B.components(~out & (c[:, 2] > neck - 0.08), adj)
    small = np.bincount(lab[lab >= 0], weights=A[lab >= 0], minlength=k) < 0.0002
    isle = (lab >= 0) & small[np.maximum(lab, 0)]
    for e in eyes:
        ctr = e["centro"]
        isle &= ~((np.abs(c[:, 0] - ctr[0]) < 0.03) & (np.abs(c[:, 2] - ctr[2]) < 0.025) & (c[:, 1] > ctr[1] - 0.008))
    return out | isle


def grid_components(P, cell, reach=2):
    """pedaços ligados de pontos 2D: vizinhos se caem em células da grade a até `reach` células uma da outra"""
    g = np.floor(P / cell).astype(int)
    cells = {}
    for i, key in enumerate(map(tuple, g)):
        cells.setdefault(key, []).append(i)
    lab = -np.ones(len(P), int)
    seen = {}
    k = 0
    for key in cells:
        if key in seen:
            continue
        seen[key] = k
        stack = [key]
        while stack:
            a, b = stack.pop()
            for da in range(-reach, reach + 1):
                for db in range(-reach, reach + 1):
                    nb = (a + da, b + db)
                    if nb in cells and nb not in seen:
                        seen[nb] = k
                        stack.append(nb)
        k += 1
    for key, idx in cells.items():
        lab[idx] = seen[key]
    return lab, k


def face_normals(V, F):
    return np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])


def find_eyes(V, F, UV, faces, tex):
    """
    Íris de cada olho: na textura ela é cinza puxando para o verde (a pele, mesmo na sombra, puxa para o vermelho;
    os cílios e a pupila são quase pretos; o branco do olho é claro), embaixo dos cílios. De cada lado, o maior pedaço
    ligado desses pontos na região do olho: o centro (da parte que aparece), o raio e o brilho médio (linear).
    """
    c = V[F].mean(1)
    n = face_normals(V, F)
    front = faces & (c[:, 2] > 1.50) & (c[:, 2] < 1.62) & (c[:, 1] < 0.0) & (np.abs(c[:, 0]) < 0.09) & (n[:, 1] < 0)
    _, _, col, p = B.texels(tex, UV[front], V[F[front]])
    h, s, v = B.rgb_to_hsv(col)
    iris = (s < 0.2) & (v > 0.15) & (v < 0.75) & (((h > 60) & (h < 200)) | (s < 0.02))
    eyes, lums = [], []
    for side in (1, -1):
        sx = p[:, 0] * side
        idx = np.where(iris & (sx > 0.012) & (sx < 0.065) & (p[:, 2] > 1.535) & (p[:, 2] < 1.57))[0]
        lab, _ = grid_components(p[idx][:, [0, 2]], 0.0005)
        q = idx[lab == np.argmax(np.bincount(lab))]
        ctr = p[q].mean(0)
        r = float(np.linalg.norm((p[q] - ctr)[:, [0, 2]], axis=1).max())
        eyes.append({"centro": ctr, "raio": r})
        lums.append(B.luminance(B.srgb_to_linear(col[q])))
        print(f"íris ({'esquerda' if side > 0 else 'direita'}): {len(q)} pontos, centro {np.round(ctr, 4).tolist()}, raio {r:.4f}")
    return eyes, float(np.concatenate(lums).mean())


def hair_ring(F, hair, adj, rings=1):
    """as faces em volta do cabelo (o cabelo pintado na pele da nuca, das costeletas e da testa)"""
    out = hair.copy()
    for _ in range(rings):
        grow = out.copy()
        for f in np.where(out)[0]:
            grow[adj[f]] = True
        out = grow
    return out & ~hair


def section_split(V, F, z, sg, near=None, lo=0.10, hi=0.24):
    """
    O corte da malha no plano de altura z, do lado sg (1: x positivo): o x que separa o tronco do braço. Embaixo há uma
    folga entre os dois (o meio do maior trecho de x que o contorno não cobre); perto do sovaco eles se encostam e o
    corte fica com uma cintura entre os dois (o x onde o contorno é mais fino em y, perto de `near`, a separação da
    fatia de baixo). None se nem isso (o ombro).
    """
    a = V[F][..., 2] - z
    cross = (a.min(1) < 0) & (a.max(1) > 0)
    T, A = V[F[cross]], a[cross]
    ends = []
    for k in range(3):
        i, j = k, (k + 1) % 3
        e = A[:, i] * A[:, j] < 0
        t = A[:, i] / np.where(e, A[:, i] - A[:, j], 1)
        ends.append(np.where(e[:, None], T[:, i] + (T[:, j] - T[:, i]) * t[:, None], np.nan))
    E = np.stack(ends, 1)
    seg = np.stack([E[i, ~np.isnan(E[i, :, 0])][:2] for i in range(len(E))])
    u = np.linspace(0, 1, 6)[None, :, None]
    P = (seg[:, :1] + (seg[:, 1:] - seg[:, :1]) * u).reshape(-1, 3)
    X, Y = P[:, 0] * sg, P[:, 1]
    step = 0.002
    n = int(round((hi - lo) / step))
    ext = np.zeros(n)
    for i in range(n):
        sel = (X >= lo + i * step) & (X < lo + (i + 1) * step)
        if sel.any():
            ext[i] = np.ptp(Y[sel])
    empty = ext == 0
    best, run, at = 0, 0, None
    for i, e in enumerate(empty):
        run = run + 1 if e else 0
        if run > best:
            best, at = run, lo + (i - run / 2 + 0.5) * step
    if best >= 3 and (near is None or abs(at - near) < 0.03):
        return at
    if near is None:
        return None
    # a cintura: bem mais fina que o braço e que o tronco dos dois lados dela
    xs = lo + (np.arange(n) + 0.5) * step
    win = np.where(np.abs(xs - near) < 0.012)[0]
    i = win[np.argmin(ext[win])]
    if ext[i] < 0.65 * min(ext[:i].max(initial=0), ext[i + 1 :].max(initial=0)):
        return float(xs[i])
    return None


def arm_keys(V, F, col, hair):
    """
    Braços finos e fortes ("arm-", "arm+"): o braço (manga e bracelete) engorda ou afina em volta do seu eixo, fatia
    por fatia de altura. O braço é o que fica para fora do tronco (section_split); a deformação some no ombro e no punho
    (a mão fica como está) e é menor do lado de dentro, encostado no tronco.
    """
    h, s, v = B.rgb_to_hsv(col)
    c = V[F].mean(1)
    skin = ~hair & ((h < 30) | (h > 330)) & (s > 0.05) & (v > 0.5)
    zs = np.arange(0.80, 1.40, 0.01)
    d = np.zeros_like(V)
    for sg in (1, -1):
        # subindo da cintura, cada fatia procura a separação perto da de baixo; o alto do braço é a última achada
        cut = {z: section_split(V, F, z, sg) for z in zs if z < 1.0}
        top = 1.0
        for z in zs[zs >= 1.0]:
            cut[z] = section_split(V, F, z, sg, cut[top] if top in cut else None)
            if cut[z] is None:
                break
            top = z
        ok = [z for z in zs if cut.get(z) is not None and z <= top]
        X = V[:, 0] * sg
        split = np.interp(V[:, 2], ok, [cut[z] for z in ok])
        arm = (X > split) & (V[:, 2] < top + 0.06)
        # o punho: o alto da mão (pele do lado de fora, abaixo da cintura)
        hand = skin & (c[:, 0] * sg > np.interp(c[:, 2], ok, [cut[z] for z in ok])) & (c[:, 2] < 1.0)
        wrist = float(np.percentile(c[hand, 2], 98))
        # eixo de cada fatia: o meio da caixa do braço nela
        ctr = []
        for z in zs:
            sel = arm & (np.abs(V[:, 2] - z) < 0.008)
            if sel.sum() < 4:
                ctr.append(ctr[-1] if ctr else (0.2, 0.0))
                continue
            ctr.append(((X[sel].min() + X[sel].max()) / 2, (V[sel, 1].min() + V[sel, 1].max()) / 2))
        ctr = np.array(ctr)
        cx = np.interp(V[:, 2], zs, ctr[:, 0])
        cy = np.interp(V[:, 2], zs, ctr[:, 1])
        w = B.smooth(wrist, wrist + 0.06, V[:, 2]) * (1 - B.smooth(top - 0.07, top + 0.05, V[:, 2]))
        w *= arm * B.smooth(split, split + 0.025, X)
        d[:, 0] += (X - cx) * sg * w
        d[:, 1] += (V[:, 1] - cy) * w
        print(f"braço ({'esquerdo' if sg > 0 else 'direito'}): punho em {wrist:.3f} m, separado do tronco até {top:.3f} m, {int((w > 0).sum())} vértices")
    return {"arm-": -0.25 * d, "arm+": 0.4 * d}


def elf_key(V, F, col, hair):
    """
    Orelhas de elfo ("elf"): a parte de cima da orelha (pele do lado da cabeça, entre o rosto e a nuca) puxada para
    cima, para trás e um pouco para fora, mais quanto mais alta e mais longe da cabeça (a raiz fica presa), afinando numa
    ponta. A ponta atravessa o cabelo.
    """
    h, s, v = B.rgb_to_hsv(col)
    c = V[F].mean(1)
    skin = ~hair & ((h < 40) | (h > 330)) & (s > 0.05) & (v > 0.35)
    d = np.zeros_like(V)
    adj = B.face_adjacency(F)
    for sg in (1, -1):
        box = skin & (c[:, 0] * sg > 0.062) & (c[:, 2] > 1.50) & (c[:, 2] < 1.60) & (c[:, 1] > -0.04) & (c[:, 1] < 0.07)
        lab, k = B.components(box, adj)
        ear = lab == np.argmax(np.bincount(lab[lab >= 0]))
        vi = np.unique(F[ear].ravel())
        P = V[vi]
        X = P[:, 0] * sg
        z0, z1 = np.percentile(P[:, 2], [5, 99.5])
        root, rim = np.percentile(X, [5, 99])
        zm = z0 + 0.45 * (z1 - z0)
        up = np.clip((P[:, 2] - zm) / (z1 - zm), 0, 1)
        out = np.clip((X - root) / (rim - root), 0, 1)
        wgt = up ** 1.8 * out ** 0.8
        dirv = np.array([0.42 * sg, 0.62, 0.66])
        dirv /= np.linalg.norm(dirv)
        L = 0.04
        tip = np.array([rim * sg, np.percentile(P[:, 1], 70), z1]) + dirv * L
        # andando para a ponta, o resto da orelha se aproxima do eixo (afina)
        moved = P + wgt[:, None] * dirv * L
        pull = wgt[:, None] ** 2 * 0.45
        moved = moved + pull * (tip - moved) * np.array([0.6, 1.0, 0.0])
        d[vi] = moved - P
        print(f"orelha ({'esquerda' if sg > 0 else 'direita'}): {ear.sum()} triângulos, de {z0:.3f} a {z1:.3f} m, ponta {np.round(tip, 3).tolist()}")
    return d


def bake(quality, src, out_dir=None):
    print(f"== {quality}: {src}")
    m = B.Model(src)
    zmin, zmax = m.V[:, 2].min(), m.V[:, 2].max()
    m.V = (m.V - [0.0, 0.0, zmin]) * (HEIGHT / (zmax - zmin))
    # o meio da caixa em x; em y, o meio do tronco na cintura
    waist = (np.abs(m.V[:, 2] - 1.0) < 0.05) & (np.abs(m.V[:, 0]) < 0.12)
    m.V -= [(m.V[:, 0].min() + m.V[:, 0].max()) / 2, (m.V[waist, 1].min() + m.V[waist, 1].max()) / 2, 0.0]
    V, F = m.V, m.F
    tex = B.pixels(m.base)
    col = B.face_colors(m, tex)
    adj = B.face_adjacency(F)
    neck = neck_height(V)
    hair = hair_faces(V, F, col, adj, neck)
    print(f"pescoço em {neck:.3f} m; cabelo: {hair.sum()} de {len(F)} triângulos")

    eyes, iris_lum = find_eyes(V, F, m.UV, ~hair, tex)
    tips = hair_tips(V, F, col, adj, hair, neck, eyes)
    print(f"pontas e reflexos das mechas: mais {(tips & ~hair).sum()} triângulos de cabelo")
    hair = tips
    lids = B.eyelids(V, F, m.UV, tex, ~hair, [{"centro": e["centro"], "raio": LID_R} for e in eyes], CREASE, LASH_MAX, LID_DROP)
    keys = arm_keys(V, F, col, hair)
    keys["elf"] = elf_key(V, F, col, hair)

    # o cabelo (1) e a volta dele (0,5: cabelo pintado na pele da nuca, das costeletas e da testa), para o navegador
    # recolorir: o cabelo inteiro (as pontas das mechas têm a mesma cor da pele pintada nelas); na volta, só o que tiver
    # cara de cabelo. As faces do cabelo ganham vértices só delas na beira dele (na mesma posição: o navegador junta os
    # vértices iguais para as normais), para a marca não se espalhar pela pele vizinha
    ring = hair_ring(F, hair, adj)
    on_hair = np.zeros(len(V), bool)
    on_hair[F[hair].ravel()] = True
    on_rest = np.zeros(len(V), bool)
    on_rest[F[~hair].ravel()] = True
    edge = np.where(on_hair & on_rest)[0]
    remap = np.arange(len(V))
    remap[edge] = len(V) + np.arange(len(edge))
    V = np.concatenate([V, V[edge]])
    F = F.copy()
    F[hair] = remap[F[hair]]
    keys = {k: np.concatenate([d, d[edge]]) for k, d in keys.items()}
    hair_v = np.zeros(len(V))
    hair_v[F[ring].ravel()] = 0.5
    hair_v[F[hair].ravel()] = 1.0

    hair_lin = B.srgb_to_linear(col[hair])
    hair_lum = float(np.median(B.luminance(hair_lin)))
    extras = {
        "altura": HEIGHT,
        "olhos": {
            "centros": [np.round(B.gltf(e["centro"]), 4).tolist() for e in eyes],
            "raio": round(max(e["raio"] for e in eyes) * 1.15, 4),
            "brilho": round(iris_lum, 4),
            "iris": "cinza",
            "palpebras": lids,
        },
        "cabelo": {
            "brilho": round(hair_lum, 4),
            "cor": np.round(np.median(hair_lin, 0), 4).tolist(),
            "cortes": [-1, -1, -1, -1],
            "original": HAIR_ORIGINAL,
            "expoente": HAIR_GAMMA,
            "joelho": HAIR_KNEE,
        },
    }
    print("extras:", json.dumps(extras))

    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    mat = m.material
    mat.name = "corpo"
    corpo, used = B.build_object("corpo", V, F, m.UV, mat, keys)
    attr = corpo.data.attributes.new("_HAIR", "FLOAT", "POINT")
    attr.data.foreach_set("value", hair_v[used].astype(np.float32))
    corpo["boneca"] = json.dumps(extras)

    normal_px, orm_px, webp = B.TEXTURES[quality]
    for img, px in ((m.normal, normal_px), (m.orm, orm_px)):
        if img.size[0] > px:
            img.scale(px, px)
    os.makedirs(out_dir or B.OUT, exist_ok=True)
    out = os.path.join(out_dir or B.OUT, f"boneco-{quality}.glb")
    corpo.select_set(True)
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
        export_vertex_color="NONE",
        export_attributes=True,
        export_morph=True,
        export_morph_normal=False,
        export_try_sparse_sk=True,
        export_extras=True,
        export_animations=False,
        export_skins=False,
    )
    print(f"boneco-{quality}.glb: {os.path.getsize(out) // 1024} KB, {len(F)} triângulos")


def main():
    out_dir = sys.argv[sys.argv.index("--debug") + 1] if "--debug" in sys.argv else None
    for quality, src in sources().items():
        bake(quality, src, out_dir)
    if not out_dir:
        B.write_urls("boneco", "do personagem masculino")


if __name__ == "__main__":
    main()
