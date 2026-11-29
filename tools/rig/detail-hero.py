"""
The hero's texture made more detailed (the user 2026-11-29), its shapes kept exactly: the artist's outlines, sizes and
places stay, only the drawing inside them gets richer (shading, muscle lines, highlights).

  python3 tools/rig/detail-hero.py tiles   → tools/rig/source/v2/_detail/tile-<n>.png (the bare hero put together, in
                                             two overlapping tiles, ≤1024 px — the input of the image edits)
  (the image edits: tile-<n>-edit.png next to them, the same framing)
  python3 tools/rig/detail-hero.py apply   → tools/rig/source/v2-detail/<part>.png: each part's own picture with the
                                             detail of the edit moved onto it — inside its own outline only (its alpha
                                             untouched), on the places where it is seen in the put-together hero; where
                                             another part covers it, it keeps its own drawing
Then copy v2-detail over v2 (after a look; the originals are kept in v2/pre-detail/) and run build-rig.py, build-hand.py, build-look.py.
"""
import os, sys
import numpy as np, cv2
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "source", "v2")
DET = os.path.join(SRC, "_detail")
OUT = os.path.join(HERE, "source", "v2-detail")
W, H = 2000, 2800
# the drawing order of the rig (rig.tsx): the torso (with the legs), the arms, the forearms (the right hand on its
# forearm), the head
ORDER = ["torso", "armUL", "foreL", "armUR", "foreR", "handR", "head"]
# two tiles over the figure (x0, y0, x1, y1) on the canvas, 3:2 — the edits come back 1536×1024
TILES = [(0, 60, 2000, 1393), (0, 1340, 2000, 2673)]
BG = (255, 0, 255)


# the artist's own (not yet detailed) parts: kept in v2/pre-detail once v2 got the detailed ones
ORIG = os.path.join(SRC, "pre-detail") if os.path.isdir(os.path.join(SRC, "pre-detail")) else SRC


def raw(p): return np.array(Image.open(os.path.join(ORIG, p + ".png")).convert("RGBA"))


def load(p):
    a = raw(p)
    a[a[..., 3] < 40] = 0
    return a


def compose(L):
    c = np.zeros((H, W, 3), np.float32) + np.array(BG, np.float32)
    top = np.full((H, W), -1, np.int16)  # which part is seen at each pixel
    for i, p in enumerate(ORDER):
        a = L[p][..., 3:4].astype(np.float32) / 255
        c = c * (1 - a) + L[p][..., :3].astype(np.float32) * a
        top[L[p][..., 3] > 128] = i
    return c.astype(np.uint8), top


def tiles():
    os.makedirs(DET, exist_ok=True)
    L = {p: load(p) for p in ORDER}
    c, _ = compose(L)
    for n, (x0, y0, x1, y1) in enumerate(TILES):
        Image.fromarray(c[y0:y1, x0:x1]).resize((1024, 683), Image.LANCZOS).save(os.path.join(DET, f"tile-{n}.png"))
        print("tile", n)


def lab(x): return cv2.cvtColor(x, cv2.COLOR_RGB2LAB).astype(np.float32)


def apply():
    os.makedirs(OUT, exist_ok=True)
    L = {p: load(p) for p in ORDER}
    c, top = compose(L)
    # the edit put back on the canvas (the tiles blended across their overlap)
    ed = np.zeros((H, W, 3), np.float32); wsum = np.zeros((H, W, 1), np.float32)
    for n, (x0, y0, x1, y1) in enumerate(TILES):
        e = np.array(Image.open(os.path.join(DET, f"tile-{n}-edit.png")).convert("RGB").resize((x1 - x0, y1 - y0), Image.LANCZOS)).astype(np.float32)
        # the edit may drift a few px: aligned onto the original tile (an ECC shift + scale)
        o = c[y0:y1, x0:x1]
        g1 = cv2.cvtColor(o, cv2.COLOR_RGB2GRAY).astype(np.float32); g2 = cv2.cvtColor(e.astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
        warp = np.eye(2, 3, dtype=np.float32)
        try:
            _, warp = cv2.findTransformECC(cv2.GaussianBlur(g1, (0, 0), 3), cv2.GaussianBlur(g2, (0, 0), 3), warp, cv2.MOTION_AFFINE,
                                           (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-5), None, 5)
        except cv2.error:
            pass
        e = cv2.warpAffine(e, warp, (x1 - x0, y1 - y0), flags=cv2.INTER_LINEAR + cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
        yy = np.arange(y1 - y0, dtype=np.float32)[:, None]
        ramp = np.clip(np.minimum(yy, (y1 - y0) - yy) / 120, 0.02, 1)[..., None] * np.ones((1, x1 - x0, 1), np.float32)
        ed[y0:y1, x0:x1] += e * ramp; wsum[y0:y1, x0:x1] += ramp
        print("tile", n, "shift", warp.round(3).tolist())
    ed = np.where(wsum > 0, ed / np.maximum(wsum, 1e-6), c.astype(np.float32)).astype(np.uint8)
    lo, le = lab(c), lab(ed)
    # the detail: the edit's lightness and colour, the overall colour of each part kept (a wide blur of the difference
    # is taken out — the shading and the lines come in, the tone stays the artist's)
    diff = le - lo
    keep = diff - cv2.GaussianBlur(diff, (0, 0), 40)
    keep[..., 1:] *= 0.6
    for i, p in enumerate(ORDER):
        part = raw(p)
        seen = (top == i).astype(np.float32)
        # not next to a part drawn over it either: the hands and forearms move and get swapped (a hand with a knife), and
        # the edit's own outline of them would stay printed on what lies under (the thigh under the hand)
        over = np.zeros((H, W), np.uint8)
        for q in ORDER[i + 1:]: over |= (L[q][..., 3] > 20).astype(np.uint8)
        seen *= 1 - cv2.dilate(over, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (41, 41))).astype(np.float32)
        seen = cv2.GaussianBlur(cv2.erode(seen, np.ones((5, 5), np.uint8)), (0, 0), 6)[..., None]
        pl = lab(part[..., :3])
        new = np.clip(pl + keep * seen, 0, 255).astype(np.uint8)
        part[..., :3] = cv2.cvtColor(new, cv2.COLOR_LAB2RGB)
        Image.fromarray(part).save(os.path.join(OUT, p + ".png"))
        print("part", p)
    # a look: the put-together hero before | after
    L2 = {p: np.array(Image.open(os.path.join(OUT, p + ".png"))) for p in ORDER}
    c2, _ = compose(L2)
    side = np.concatenate([c, c2], 1)
    Image.fromarray(side).resize((1000, 700), Image.LANCZOS).save(os.path.join(DET, "compare.png"))


if __name__ == "__main__":
    {"tiles": tiles, "apply": apply}[sys.argv[1]]()
