# Usage: python glass_unbar.py  (in a folder with map_glass_church_clear_color.png: the church_clear albedo decoded from its KTX2,
# bottom-up rows) -> color_retouched.png; then node node/glass_swaptex.mjs <church_clear glb> color_retouched.png <out glb> _color
# Remove the photographed saddle bars (two pairs) from the grisaille: clone one clean lattice block over each pair,
# with a thin lead came line at the block's top and bottom joins (a panel join, as in a real leaded window).
from PIL import Image
import numpy as np
src=Image.open('map_glass_church_clear_color.png').convert('RGBA')
im=np.asarray(src).astype(float); out=im.copy()
h,w,_=im.shape
X0,X1=46,722
zones=[(594,714),(1262,1383)]
def bad(blk):
    return (((blk[:,:,0]-blk[:,:,1])>60)|((blk[:,:,2]-blk[:,:,0])>40)).mean()>0.002
for (a,b) in zones:
    H=b-a
    best=None
    for dy in range(-a+12, h-b-13):
        if abs(dy)<H+10: continue
        sa,sb=a+dy,b+dy
        if any(not (sb+12<c or sa-12>d) for (c,d) in zones): continue
        if sb+13>1850: continue
        for dx in range(-10,11,2):
            blk=im[sa:sb, X0+dx:X1+dx,:3]
            if blk.shape[1]!=X1-X0 or bad(blk): continue
            e=((im[a-8:a,X0:X1]-im[sa-8:sa,X0+dx:X1+dx])**2).mean()+((im[b:b+8,X0:X1]-im[sb:sb+8,X0+dx:X1+dx])**2).mean()
            if best is None or e<best[0]: best=(e,dy,dx)
    e,dy,dx=best; print((a,b),"dy",dy,"dx",dx,"err",round(e))
    xs=np.arange(X0,X1); wx=np.clip(np.minimum(xs-X0,X1-1-xs)/4.0,0,1)[:,None]
    for y in range(a,b):
        out[y,X0:X1]=out[y,X0:X1]*(1-wx)+im[y+dy,X0+dx:X1+dx]*wx
    # lead came lines at the joins
    lead=np.array([38,36,40,255],float)
    for yc in (a,b-1):
        for y in range(yc-2,yc+3):
            k=1.0 if abs(y-yc)<=1 else 0.5
            out[y,X0:X1]=out[y,X0:X1]*(1-k*wx)+lead*(k*wx)
Image.fromarray(np.clip(out,0,255).astype(np.uint8),'RGBA').save('color_retouched.png')
a=Image.open('color_retouched.png').convert('RGB')
s=Image.new('RGB',(768*2,1000)); s.paste(src.convert('RGB').resize((768,2000)).crop((0,500,768,1500)),(0,0)); s.paste(a.crop((0,500,768,1500)),(768,0)); s.resize((768,500)).save('retouch_cmp.png')
s=Image.new('RGB',(768,360)); s.paste(src.convert('RGB').crop((0,560,768,740)),(0,0)); s.paste(a.crop((0,560,768,740)),(0,180)); s.save('zoom.png')
