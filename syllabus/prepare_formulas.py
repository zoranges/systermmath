"""Compile verified display equations and fit their ink to the original printed boxes."""
import argparse
import json
import subprocess
from pathlib import Path

import cv2
import numpy as np

HERE = Path(__file__).resolve().parent
import pymupdf
from vector_ink import make_ink_mask

# Rectangles use top-origin PDF points, except worked examples measured in original pixels.
DISPLAYS = [
    (11, (125,371,290,402), r'\lim\limits_{x\to0}\frac{\sin x}{x}=1,\quad\lim\limits_{x\to\infty}\left(1+\frac1x\right)^x=\mathrm{e}'),
    (25, (112,403,316,421), r'F(x)=P\{X\leqslant x\}\quad(-\infty<x<+\infty)'),
    (26, (143,133,264,169), r'f(x)=\begin{cases}\lambda\mathrm{e}^{-\lambda x},&x>0,\\0,&x\leqslant 0.\end{cases}'),
    (28, (134,281,266,310), r'S^2=\frac{1}{n-1}\sum\limits_{i=1}^{n}(X_i-\overline X)^2.'),
]
EXAMPLE = [
    ((490,226,727,305), r'=\int_{\frac{\pi}{4}}^{\frac{\pi}{2}}\mathrm{d}\theta\int_0^R r\mathrm{e}^{-r^2}\,\mathrm{d}r'),
    ((495,321,958,397), r'=\frac{\pi}{4}\cdot\frac{1}{2}\left(1-\mathrm{e}^{-R^2}\right)=\frac{\pi}{8}\left(1-\mathrm{e}^{-R^2}\right).'),
    ((435,475,727,549), r"Y-y=-\frac1{y'}(X-x),"),
    ((500,634,658,709), r"Y=y+\frac{x}{y'},"),
    ((354,814,547,898), r"y+y+\frac{x}{y'}=0,"),
    ((599,840,810,876), r'2y\,\mathrm{d}y+x\,\mathrm{d}x=0,'),
    ((370,971,540,1010), r'x^2+2y^2=C'),
    ((499,1126,675,1165), r'x^2+2y^2=1.'),
    ((417,1235,728,1315), r'l=2\int_0^{\frac{\pi}{2}}\sqrt{1+\cos^2x}\,\mathrm{d}x.'),
]
DISPLAYS.extend((78, tuple(v*72/200 for v in box), tex) for box, tex in EXAMPLE)

def gray(page, scale):
    pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), colorspace=pymupdf.csGRAY, alpha=False)
    return np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width)

def bounds(mask, sx, sy, box):
    l,t,r,b = [round(v * factor) for v,factor in zip(box,(sx,sy,sx,sy))]
    ink = cv2.findNonZero(mask[t:b,l:r])
    if ink is None:
        raise ValueError(f'No ink in {box}')
    x,y,w,h = cv2.boundingRect(ink)
    return [(l+x)/sx, (t+y)/sy, (l+x+w)/sx, (t+y+h)/sy]

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--tectonic', default='tectonic')
    args = parser.parse_args()
    build = HERE/'formula-build'
    build.mkdir(exist_ok=True)
    tex = build/'displays.tex'
    tex.write_text('\n'.join([r'\documentclass{article}',r'\usepackage{amsmath,amssymb}',
        r'\pagestyle{empty}',r'\begin{document}'] +
        [r'\noindent\(\displaystyle '+formula+r'\)\clearpage' for _,_,formula in DISPLAYS] +
        [r'\end{document}']),encoding='utf8')
    subprocess.run([args.tectonic,'--outdir',str(build),str(tex)],check=True)
    native = pymupdf.open(build/'displays.pdf')
    original = pymupdf.open(args.input)
    if len(native) != len(DISPLAYS):
        raise ValueError('One math fragment per PDF page is required')
    result = []
    for i,(number,box,formula) in enumerate(DISPLAYS):
        page = original[number-1]
        mask = make_ink_mask(gray(page,200/72))
        target = bounds(mask,mask.shape[1]/page.rect.width,mask.shape[0]/page.rect.height,box)
        compiled = native[i]
        sample = gray(compiled,3)
        clip = bounds((sample < 220).astype(np.uint8),3,3,tuple(compiled.rect))
        result.append(dict(page=number, fragment=i, box=box, target=target, clip=clip, tex=formula))
    (build/'placements.json').write_text(json.dumps(result,indent=2),encoding='utf8')
    print(f'Prepared {len(result)} verified display fragments')

if __name__ == '__main__':
    main()
