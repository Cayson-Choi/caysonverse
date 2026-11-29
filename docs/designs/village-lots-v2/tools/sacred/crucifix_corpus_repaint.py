# Step 0 of the crucifix fix (2026-11-29, owner: "다리가 아니라 나무가 보이네"): the scan's albedo took the cross's dark oak on the corpus
# where the left shin lay against the cross when it was scanned. Decode the albedo (row 0 = v 0), then
#   python crucifix_corpus_repaint.py <geo.json: P, T, I of the statue primitive> <albedo.png> <out.png> - 2.45
#   node node/crucifix_albedo_swap.mjs <crucifix.glb> <out.png> <crucifix_fixed.glb> _albedo   (then the feet steps on it)
# The crucifix scan's corpus took some of the cross's dark oak in its colour where the leg lay against the cross when it was
# scanned (the figure's left shin): those texels of the corpus's own UV islands, painted dark brown, are repainted limewood
# (the corpus's own limewood tile at the local tone). Usage: python repaint.py geo.json albedo.png out.png [preview.png]
import json, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
geo, albp, outp = sys.argv[1:4]
g = json.load(open(geo)); P = np.array(g['P']).reshape(-1, 3); T = np.array(g['T']).reshape(-1, 2); I = np.array(g['I']).reshape(-1, 3)
alb = Image.open(albp).convert('RGB'); W, H = alb.size
a = np.asarray(alb).astype(float)
mask = Image.new('L', (W, H), 0); d = ImageDraw.Draw(mask)
YMAX = float(sys.argv[5]) if len(sys.argv) > 5 else 1.6
n = 0
for t in I:
    p = P[t]
    if (p[:, 2] > -0.082).all() and (p[:, 1] < YMAX).all() and (np.abs(p[:, 0]) < (0.3 if YMAX < 1.7 else 0.82)).all() and (p[:, 1] > 0.38).all():
        d.polygon([(T[i, 0] * W, T[i, 1] * H) for i in t], fill=255); n += 1
m = np.asarray(mask.filter(ImageFilter.MaxFilter(3))) > 0
mx = a.max(2); mn = a.min(2); s = (mx - mn) / np.maximum(mx, 1); v = mx / 255
brown = m & (s > 0.50) & (v < 0.70)
print('corpus tris', n, 'corpus texels', m.sum(), 'brown', brown.sum())
tile = np.asarray(Image.open('feet_albedo.png').convert('RGB')).astype(float)[:, :256]
tile = tile / tile.reshape(-1, 3).mean(0)
ys, xs = np.mgrid[0:H, 0:W]
lime = tile[(ys * 256 // max(H, 1024)) % 256 if False else ys % 256, xs % 256]
# the local tone: the corpus's non-brown texels around (a wide blur of them)
good = (m & ~brown).astype(float)
def blur(x, r):
    from scipy.ndimage import gaussian_filter
    return gaussian_filter(x.astype(np.float32), r)
tone = np.dstack([blur(a[:, :, k] * good, 24) for k in range(3)]) / np.maximum(blur(good, 24), 1e-3)[:, :, None]
fallback = np.array([210.9, 170.5, 120.9])
tone = np.where(blur(good, 24)[:, :, None] > 0.05, tone, fallback)
new = lime * tone
w = blur(brown.astype(float), 1.0)[:, :, None]
w = np.clip(w * 1.6, 0, 1) * m[:, :, None]
out = a * (1 - w) + new * w
Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(outp)
if len(sys.argv) > 4 and sys.argv[4] != '-':
    pv = a.copy(); pv[brown] = [0, 255, 0]
    Image.fromarray(pv.astype(np.uint8)).resize((1024, 1024)).save(sys.argv[4])
