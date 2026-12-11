"""Check page geometry, content objects and spatial ink alignment against the original."""
import argparse
import csv
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageOps

HERE = Path(__file__).resolve().parent
import pymupdf

def raster(page):
    p = page.get_pixmap(matrix=pymupdf.Matrix(1.5,1.5),alpha=False)
    return np.frombuffer(p.samples,np.uint8).reshape(p.height,p.width,3)

def ink(rows):
    gray = cv2.cvtColor(rows,cv2.COLOR_RGB2GRAY)
    return (gray < 160).astype(np.uint8)

def coverage(reference, match):
    # A two-point tolerance accounts for changes of typeface at the same printed position.
    expanded = cv2.dilate(match,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(7,7)))
    return round((reference & expanded).sum()/max(1,reference.sum()),4)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source',type=Path)
    p.add_argument('rebuilt',type=Path)
    p.add_argument('report',type=Path)
    args = p.parse_args()
    args.report.mkdir(exist_ok=True,parents=True)
    src = pymupdf.open(args.source)
    dst = pymupdf.open(args.rebuilt)
    assert len(src) == len(dst) == 158
    selected={1,3,6,11,25,28,78,133,158}
    output=[]
    for i,(a,b) in enumerate(zip(src,dst),1):
        assert abs(a.rect-b.rect)<.01,(i,a.rect,b.rect)
        assert not b.get_image_info(),f'Page {i} has embedded image paint operations'
        x,y=raster(a),raster(b)
        m,n=ink(x),ink(y)
        output.append(dict(page=i, text=len(b.get_text().strip()), original_ink_matched=coverage(m,n),
                           new_ink_matched=coverage(n,m)))
        if i in selected:
            tile=Image.new('RGB',(2*x.shape[1]+12,x.shape[0]+23),'#d9d9d9')
            tile.paste(Image.fromarray(x),(0,23))
            tile.paste(Image.fromarray(y),(x.shape[1]+12,23))
            d=ImageDraw.Draw(tile)
            d.text((4,4),f'Source - PDF page {i}',fill='black')
            d.text((x.shape[1]+16,4),'Re-typeset',fill='black')
            tile.save(args.report/f'comparison-{i:03}.jpg',quality=89)
    with (args.report/'layout.csv').open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=output[0]); w.writeheader();w.writerows(output)
    body=[r for r in output if r['page'] not in [1,2,158]]
    print('Pages:',len(output),'with selectable text:',sum(r['text']>0 for r in output),
          'body median scan ink within 2pt:',np.median([r['original_ink_matched'] for r in body]),
          'body median new ink within 2pt:',np.median([r['new_ink_matched'] for r in body]))
    print('Pages with lowest source-ink match:',sorted(body,key=lambda r:r['original_ink_matched'])[:7])

if __name__=='__main__':
    main()
