"""
Prepara o visual "Noite de gala" da personagem feminina (modelo feito no Meshy: vestido preto longo com correntes
douradas, luvas e o cabelo loiro comprido) para o editor de personagem. Ele é liberado por código, no editor.

    python3.11 -m pip install bpy==4.4.0          (uma vez; o bpy é o Blender como módulo do Python)
    python3.11 -I scripts/noite.py [qualidade=arquivo ...]
ou, com o Blender instalado:
    blender -b -P scripts/noite.py -- [qualidade=arquivo ...]

Três qualidades do mesmo modelo (baixa, media, alta: 10, 30 e 100 mil triângulos). Sem argumentos, usa
Modelo/noite-baixa.glb, Modelo/noite-media.glb e Modelo/noite-alta.glb que existirem; com argumentos (ex.:
media=Modelo/outro.glb), só essas. Grava public/personagem/noite-<qualidade>.glb e
src/components/avatar/noite-arquivo.ts (endereços com o hash do conteúdo e o tamanho de cada arquivo; precisa das
três prontas).

O modelo vem como o da boneca (uma malha só, em pose T, com uma textura), então o preparo é o dela (boneca.bake):
cabelo separado, braços baixados, as deformações do corpo, olhos, pálpebras e orelhas de elfo. As diferenças:
  - não há enfeite para tirar;
  - o cabelo fica sempre como veio (comprido): embaixo dele o modelo não tem as costas nem parte do colo (só cacos
    pintados de cabelo), então não há os tamanhos de cabelo;
  - o cabelo separado pela cor pegava também as correntes douradas do colo e o cordão trançado das costas (quase da
    mesma cor), que ficam no corpo (não mudam com a cor do cabelo): são os pedaços finos (um tubo de menos de 1 cm),
    dourados, na frente do peito e no meio das costas;
  - as pontas das mechas, mais claras (quase brancas), também são cabelo: os pedaços cercados de cabelo.
"""
import os
import sys

import bpy  # noqa: F401  (antes do mathutils: ele vem do bpy)
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import boneca as B  # noqa: E402

NAME = "noite"
# as correntes: mais finas que isto (m) e com o dourado puxando mais para o laranja que o loiro do cabelo (graus)
CHAIN_THICK = 0.009
CHAIN_HUE = 35.0
# onde ficam (malha com 1,70 m, pés em z = 0, rosto para -y): o colo e o meio das costas
CHEST = {"x": 0.13, "y": -0.08, "z": (1.12, 1.45)}
BACK = {"x": 0.08, "y": 0.0, "z": (1.05, 1.36)}
# o meio do colo, entre as mechas da frente: a corrente do meio nunca é cabelo, e as pontas das mechas não chegam lá
MIDDLE = {"x": 0.015, "y": -0.06, "z": (1.10, 1.44)}
CLEAR = {"x": 0.055, "y": -0.06, "z": (1.10, 1.36)}
# abaixo da gargantilha (m): onde as pontas das mechas viram cabelo. Elas são claras e quase sem cor, e não puxam
# para o rosa como a pele (matiz a partir de TIP_HUE graus; ou bem sem cor, saturação abaixo de TIP_GRAY)
LOW = 1.40
TIP_SAT = 0.2
TIP_HUE = 22
TIP_GRAY = 0.1
# até quantas faces, a partir do cabelo, as pontas que estão em ilhas só delas
TIP_RINGS = 8


def sources():
    """os modelos de cada qualidade: argumentos qualidade=arquivo ou Modelo/noite-<qualidade>.glb"""
    a = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
    a = [x for x in a if not x.endswith(".py")]
    out = {}
    for x in a:
        q, _, f = x.partition("=")
        if q not in B.QUALITIES or not f:
            sys.exit(f"argumento inválido: {x} (use qualidade=arquivo, qualidade: {', '.join(B.QUALITIES)})")
        out[q] = os.path.abspath(f)
    if not a:
        for q in B.QUALITIES:
            f = os.path.join(B.ROOT, "Modelo", f"{NAME}-{q}.glb")
            if os.path.exists(f):
                out[q] = f
    if not out:
        sys.exit(f"Coloque os modelos em Modelo/ ({NAME}-baixa.glb, {NAME}-media.glb, {NAME}-alta.glb) ou passe qualidade=arquivo.")
    return out


def thickness(V, F, faces):
    """espessura de cada face pedida: a distância, para dentro (contra a normal), até a próxima superfície"""
    tree = BVHTree.FromPolygons([tuple(p) for p in V], [tuple(f) for f in F], all_triangles=True)
    t = V[F]
    c = t.mean(1)
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    th = np.full(len(F), np.inf)
    for f in np.where(faces)[0]:
        hit = tree.ray_cast(Vector(c[f] - n[f] * 1e-5), Vector(-n[f]), 0.1)
        if hit[0] is not None:
            th[f] = hit[3]
    return th


def uv_islands(F, UV):
    """as ilhas da textura: faces vizinhas com a aresta comum nos mesmos pontos da textura"""
    first = {}
    adj = [[] for _ in range(len(F))]
    for f, tri in enumerate(F):
        for k in range(3):
            a, b = tri[k], tri[(k + 1) % 3]
            ua, ub = UV[f, k], UV[f, (k + 1) % 3]
            key, uv = ((a, b), (ua, ub)) if a < b else ((b, a), (ub, ua))
            if key in first:
                g, vg = first[key]
                if np.allclose(vg[0], uv[0], atol=1e-6) and np.allclose(vg[1], uv[1], atol=1e-6):
                    adj[f].append(g)
                    adj[g].append(f)
            else:
                first[key] = (f, uv)
    return B.components(np.ones(len(F), bool), adj)


def in_box(c, r):
    side = c[:, 1] < r["y"] if r["y"] < 0 else c[:, 1] > r["y"]
    return (np.abs(c[:, 0]) < r["x"]) & side & (c[:, 2] > r["z"][0]) & (c[:, 2] < r["z"][1])


def hair_faces(m, col, adj):
    """
    O cabelo da boneca (pela cor), acertado por ilha da textura (cada mecha, cada pedaço de corrente é uma ou mais
    ilhas; a cor de uma face só varia muito):
      - as correntes do colo e o cordão das costas (ilhas no colo ou no meio das costas, alaranjadas e finas, ou
        soltas na frente de um furo, ou que descem até o meio do colo) saem do cabelo;
      - no meio do colo não há cabelo;
      - abaixo da gargantilha, nas ilhas com um quinto ou mais de cabelo, os pontos claros, quase sem cor e sem o rosa
        da pele (as pontas das mechas) também são cabelo, e os assim ligados ao cabelo;
      - pedaços cercados de cabelo também são cabelo (as pontas das mechas que caem na frente do quadril).
    """
    hair = B.hair_faces(m, col, adj)
    V, F = m.V, m.F
    c = V[F].mean(1)
    h, s, v = B.rgb_to_hsv(col)
    lab, k = uv_islands(F, m.UV)
    boxes = in_box(c, CHEST) | in_box(c, BACK)
    th = thickness(V, F, hair & boxes)
    n_gold = 0
    for i in np.unique(lab[hair]):
        isl = lab == i
        hh = isl & hair
        t = th[hh & boxes]
        fin = t[np.isfinite(t)]
        thin = len(t) and ((len(fin) and np.median(fin) < CHAIN_THICK) or np.isinf(t).mean() > 0.5)
        hue = np.median(h[hh])
        # (uma corrente que desce até o meio do colo, onde nenhuma mecha chega, pode ser um pouco menos laranja)
        middle = (hh & in_box(c, CLEAR)).sum() >= 0.25 * hh.sum()
        if (hh & boxes).sum() >= hh.sum() / 2 and ((hue >= CHAIN_HUE and thin) or (hue >= CHAIN_HUE - 1 and middle)):
            hair &= ~isl
            n_gold += isl.sum()
            continue
        if hh.sum() >= 0.2 * isl.sum():
            tip = (s < TIP_SAT) & (v > 0.45) & ((h >= TIP_HUE) | (s < TIP_GRAY))
            hair |= isl & tip & (c[:, 2] < LOW) & ~in_box(c, CLEAR)
    # (e as pontas em ilhas só delas, ligadas ao cabelo)
    tip = (s < TIP_SAT) & (v > 0.45) & (h >= TIP_HUE) & (c[:, 2] < LOW) & ~in_box(c, CLEAR)
    edge = hair
    for _ in range(TIP_RINGS):
        grow = np.zeros(len(F), bool)
        for f in np.where(edge)[0]:
            for g in adj[f]:
                if tip[g] and not hair[g]:
                    grow[g] = True
        if not grow.any():
            break
        hair = hair | grow
        edge = grow
    hair &= ~in_box(c, MIDDLE)
    print(f"correntes: {n_gold} triângulos ficam no corpo")
    # (o que sobrou solto das correntes: pedaços de cabelo que não chegam na cabeça)
    lab, k = B.components(hair, adj)
    for i in range(k):
        sel = lab == i
        if c[sel, 2].max() < 1.40:
            hair &= ~sel
    t = V[F]
    area = 0.5 * np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1)
    lab, k = B.components(~hair, adj)
    for i in range(k):
        sel = lab == i
        if c[sel, 2].max() < LOW and area[sel].sum() < 0.03 and all(hair[g] for f in np.where(sel)[0] for g in adj[f] if not sel[g]):
            hair |= sel
    return hair


def main():
    for quality, src in sources().items():
        B.bake(quality, src, name=NAME, ornament=False, cut=False, hair_fn=hair_faces)
    if "--debug" not in sys.argv:
        B.write_urls(NAME, "do visual Noite de gala")


if __name__ == "__main__":
    main()
