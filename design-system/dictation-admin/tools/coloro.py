import math
def lch_to_rgb(L,C,h):
    a=C*math.cos(math.radians(h)); b=C*math.sin(math.radians(h))
    fy=(L+16)/116; fx=fy+a/500; fz=fy-b/200
    f=lambda t: t**3 if t**3>0.008856 else (t-16/116)/7.787
    X,Y,Z=0.95047*f(fx),1.0*f(fy),1.08883*f(fz)
    r= 3.2406*X-1.5372*Y-0.4986*Z; g=-0.9689*X+1.8758*Y+0.0415*Z; bb=0.0557*X-0.2040*Y+1.0570*Z
    def gam(c): return 12.92*c if c<=0.0031308 else 1.055*c**(1/2.4)-0.055
    rgb=[gam(c) for c in (r,g,bb)]
    return rgb
def to_hex(L,C,h):
    # reduce chroma until in gamut
    while True:
        rgb=lch_to_rgb(L,C,h)
        if all(-0.001<=c<=1.001 for c in rgb) or C<=0: break
        C-=0.5
    return '#'+''.join(f'{round(max(0,min(1,c))*255):02X}' for c in rgb), C
def lum(hx):
    v=[int(hx[i:i+2],16)/255 for i in (1,3,5)]
    v=[c/12.92 if c<=0.03928 else ((c+0.055)/1.055)**2.4 for c in v]
    return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2]
def cr(a,b):
    la,lb=sorted([lum(a),lum(b)],reverse=True); return (la+0.05)/(lb+0.05)
# Coloro code HHH-LL-CC: hue 1..160 around the circle, lightness 0..99, chroma 0..50.
# Approximation: hue angle=(H-1)*2.25, L=LL, C=CC*2 (gamut-clipped). Not official.
codes={'Luminous Blue':(125,28,38),'Energy Orange':(18,57,34),'Pop Pink':(151,73,22),'Meadowland Green':(50,61,19),'Clay':(14,60,13)}
for n,(H,L,C) in codes.items():
    hx,c=to_hex(L,C*2,(H-1)*2.25)
    print(f'{n:18} {hx}  C_used={c:.0f}  vs white {cr(hx,"#FFFFFF"):.2f}  vs #111827 {cr(hx,"#111827"):.2f}')
import sys
for pair in sys.argv[1:]:
    a,b=pair.split(':'); print(pair, f'{cr("#"+a,"#"+b):.2f}')
