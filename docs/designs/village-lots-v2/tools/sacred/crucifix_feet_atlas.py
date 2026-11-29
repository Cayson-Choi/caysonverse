# The feet's own small atlas (512x256): left half the corpus's limewood (a crop of the scan's own albedo, rendered flat from the
# front of the abdomen, its broad shading flattened to the shins' mean colour), right half the cross's oak with an iron corner.
# Normal atlas from the albedo's grain (a mild height field).
from PIL import Image, ImageFilter
import numpy as np
cf = np.asarray(Image.open('corpus_front.png').convert('RGBA')).astype(float)
crf = np.asarray(Image.open('cross_front.png').convert('RGBA')).astype(float)
def flat(a, sig):
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    lo = np.asarray(im.filter(ImageFilter.GaussianBlur(sig))).astype(float)
    return a - lo
lime = cf[60:280, 360:580, :3]            # the abdomen, 220 px (0.21 m)
shin = cf[880:1060, 300:400, :3]; shin_a = cf[880:1060, 300:400, 3]
legmean = shin[shin_a > 200].mean(0)
print('leg mean', legmean.round(1), 'abdomen mean', lime.reshape(-1, 3).mean(0).round(1))
lime = flat(lime, 18) + legmean
lime = np.asarray(Image.fromarray(np.clip(lime, 0, 255).astype(np.uint8)).resize((256, 256), Image.LANCZOS)).astype(float)
oak = crf[40:250, 20:190, :3]
oakm = oak.reshape(-1, 3).mean(0)
oak = flat(oak, 14) * 1.4 + oakm
oak = np.asarray(Image.fromarray(np.clip(oak, 0, 255).astype(np.uint8)).resize((256, 256), Image.LANCZOS)).astype(float)
rng = np.random.default_rng(3)
iron = np.array([58, 56, 58], float) + rng.normal(0, 6, (40, 40, 1))
oak[0:40, 216:256] = iron                   # the nail's iron, the oak half's top right corner
alb = np.concatenate([lime, oak], axis=1)
Image.fromarray(np.clip(alb, 0, 255).astype(np.uint8)).save('feet_albedo.png')
lum = alb.mean(axis=2)
h = np.asarray(Image.fromarray(lum.astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))).astype(float) / 255.0
s = np.array([4.0] * 256 + [2.0] * 256)[None, :]
dx = np.zeros_like(h); dy = np.zeros_like(h)
for x0 in (0, 256):
    hh = np.pad(h[:, x0:x0 + 256], 1, mode='edge')
    dx[:, x0:x0 + 256] = (hh[1:-1, 2:] - hh[1:-1, :-2]) * s[:, x0:x0 + 256]
    dy[:, x0:x0 + 256] = (hh[2:, 1:-1] - hh[:-2, 1:-1]) * s[:, x0:x0 + 256]
n = np.dstack([-dx, dy, np.ones_like(h)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
n[0:40, 472:512] = [0, 0, 1]
Image.fromarray(((n * 0.5 + 0.5) * 255).astype(np.uint8)).save('feet_normal.png')
s2 = Image.new('RGB', (512, 512)); s2.paste(Image.open('feet_albedo.png'), (0, 0)); s2.paste(Image.open('feet_normal.png'), (0, 256)); s2.save('atlas_preview.png')
