"""Install compiled LaTeX display fragments in the reconstructed PDF."""
from functools import lru_cache
import json
from pathlib import Path

import pymupdf

BUILD = Path(__file__).resolve().parent / 'formula-build'

@lru_cache
def placements():
    return json.loads((BUILD/'placements.json').read_text(encoding='utf8'))

def draw_formulas(canvas, number, mask, width, height):
    rows = [r for r in placements() if r['page'] == number]
    for row in rows:
        l,t,r,b = [round(v*s) for v,s in zip(row['box'], (mask.shape[1]/width,mask.shape[0]/height)*2)]
        mask[t:b,l:r] = 0
    return len(rows)

def finish_formulas(output, pages):
    indices = {physical: index for index,physical in enumerate(pages)}
    rows = [r for r in placements() if r['page'] in indices]
    if not rows:
        return
    temp = output.with_suffix('.fragments.pdf')
    with pymupdf.open(output) as rebuilt, pymupdf.open(BUILD/'displays.pdf') as displays:
        for row in rows:
            page = rebuilt[indices[row['page']]]
            page.show_pdf_page(pymupdf.Rect(row['target']),displays,row['fragment'],clip=pymupdf.Rect(row['clip']),
                               keep_proportion=False)
        rebuilt.save(temp,garbage=4,deflate=True)
    temp.replace(output)
