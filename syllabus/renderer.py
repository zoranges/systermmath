"""Build a fixed-layout PDF from the book's measured type, OCR and vector artwork."""
import argparse
import hashlib
import json
import re
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageFont
from fontTools import subset
from fontTools.ttLib import TTFont as SourceFont
from fontTools.varLib.instancer import instantiateVariableFont
from reportlab.pdfgen import canvas as pdfcanvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

HERE = Path(__file__).resolve().parent
import pymupdf
from render_covers import draw_cover
from vector_ink import make_ink_mask, draw_vector_ink

FONT_DIR = Path('C:/Windows/Fonts')
FONTS = {'Song':'simsun.ttc', 'Hei':'simhei.ttf', 'Kai':'simkai.ttf',
         'Roman':'times.ttf', 'BoldRoman':'timesbd.ttf', 'ItalicRoman':'timesi.ttf'}
SIZE = 72
SIDE = 28
IDEOGRAPH = re.compile(r'^[\u3400-\u9fff]$')
NUMERIC = re.compile(r'^[0-9]{1,4}$')
MATH_TOKEN = re.compile(r'^(?:[A-Za-zαβγδεθλμπστφωΔΦΩ=+−×÷<>∞∂]|lim|sin|cos|tan|cot|ln|log|exp|det|min|max)$')
PUNCT = set('，。；：、？！《》（）「」“”‘’')

def chinese_face(page, line):
    """Select one typeface per printed style, keeping ordinary prose consistent."""
    text=line['text'].strip()
    if (page==4 and text.startswith('目录') and line['bbox'][1]<100
            or re.match(r'^[一二三四五六七八九十]+[、．.]',text)
            or text in ('高等数学','线性代数','概率论与数理统计')
            or text in ('题型示例','参考答案','数学试题及参考答案') and page>5
            or re.match(r'^20[0-9]{2}年全国硕士研究生招生考试$',text)):
        return 'HeadingSong'
    if (text in ('考试内容','考试要求','郑重声明','读者意见反馈')
            or page in HEADERS and HEADERS[page][1] in text and line['bbox'][1]<75
            or text.startswith('数学') and len(text)<=6 and line['bbox'][3]-line['bbox'][1]>14
            or page in (4,5) and line['bbox'][3]-line['bbox'][1]>12
            or page==91 and text=='附录'):
        return 'Hei'
    return 'Song'

def register_heading_font(ocr_dir):
    characters=set()
    for data_file in ocr_dir.glob('page-*.json'):
        data=json.loads(data_file.read_text(encoding='utf8'))
        for line in data['lines']:
            if chinese_face(data['page'],line)=='HeadingSong':
                characters.update(line['text'])
    chars=''.join(sorted(characters)) or '目录'
    digest=hashlib.sha256(chars.encode()).hexdigest()[:12]
    font_path=HERE/'font-cache'/('heading-song-'+digest+'.ttf')
    if not font_path.exists():
        font_path.parent.mkdir(exist_ok=True)
        font=SourceFont(FONT_DIR/'NotoSerifSC-VF.ttf')
        options=subset.Options()
        options.layout_features=[]
        sub=subset.Subsetter(options)
        sub.populate(text=chars)
        sub.subset(font)
        font=instantiateVariableFont(font,{'wght':800},inplace=True)
        font.save(font_path)
    FONTS['HeadingSong']=font_path

@lru_cache(maxsize=None)
def face(name):
    return ImageFont.truetype(str(FONT_DIR/FONTS[name]), SIZE)

@lru_cache(maxsize=16000)
def template(name, text):
    f = face(name)
    mask, (ox,oy) = f.getmask2(text, mode='L', anchor='ls')
    im = Image.frombytes('L', mask.size, bytes(mask)) if mask.size[0]*mask.size[1] else None
    if im is None or not im.getbbox(): return None
    x0,y0,x1,y1 = im.getbbox()
    small = cv2.resize(np.asarray(im.crop((x0,y0,x1,y1))), (SIDE,SIDE),interpolation=cv2.INTER_AREA)
    shape = small >= 74
    if not shape.any(): return None
    distance = cv2.distanceTransform((~shape).astype('uint8'),cv2.DIST_L2,3)
    return (x0+ox, y0+oy, x1+ox, y1+oy), shape, distance

def placed(c, H, text, font, bounds, color=(.085,.085,.085), embolden=0):
    """Position using font ink bearings, independently of its nominal advance."""
    proto, _, _ = template(font, text)
    left, top, right, bottom = bounds
    sx = (right-left) / (proto[2]-proto[0])
    sy = (bottom-top) / (proto[3]-proto[1])
    c.saveState()
    c.translate(left - sx*proto[0], H-bottom+sy*proto[3])
    c.scale(sx/sy, 1)
    c.setFillColorRGB(*color)
    tx=c.beginText()
    tx.setFont(font, sy*SIZE)
    if embolden:
        c.setStrokeColorRGB(*color)
        c.setLineWidth(embolden*sy*SIZE)
        c.setLineJoin(1)
        tx.setTextRenderMode(2)
    tx.textOut(text)
    c.drawText(tx)
    c.restoreState()

def read_page(page):
    pix=page.get_pixmap(matrix=pymupdf.Matrix(200/72,200/72), colorspace=pymupdf.csGRAY,alpha=False)
    return np.frombuffer(pix.samples,dtype='uint8').reshape(pix.height,pix.width).copy()

def split_at(proj, wanted, radius):
    lo=max(0,int(np.floor(wanted-radius)))
    hi=min(len(proj)-1,int(np.ceil(wanted+radius)))
    if hi<=lo: return max(0,min(len(proj)-1,round(wanted)))
    pos=np.arange(lo,hi+1)
    # A column of white between real letters is much stronger evidence
    # than a geometric division of a proportional OCR cell.
    score = proj[pos] + .12*np.abs(pos-wanted)
    return int(pos[np.argmin(score)])

def typeset_page(c, page_no, mask, data, W, H, recs):
    h,w=mask.shape
    px,py=w/W,h/H
    n_native=0
    for line in data['lines']:
        words=sorted(line.get('words',[]), key=lambda wd:wd['bbox'][0])
        if not words: continue
        font_for_line=chinese_face(page_no,line)
        ly0,ly1=line['bbox'][1],line['bbox'][3]
        if ly1-ly0>38 or ly1-ly0<2: continue
        ya=max(0,round((ly0-(ly1-ly0)*.13)*py))
        yb=min(h,round((ly1+(ly1-ly0)*.13)*py))
        if ya>=yb: continue
        proj=np.count_nonzero(mask[ya:yb],axis=0)
        for j,wd in enumerate(words):
            s=wd['text']
            if MATH_TOKEN.fullmatch(s):
                faces=('ItalicRoman','Roman') if len(s)==1 else ('Roman',)
                min_conf=.985;max_err=.39
            elif NUMERIC.fullmatch(s):
                faces=('Roman','Hei');min_conf=.97;max_err=.46
            elif IDEOGRAPH.fullmatch(s) or s in PUNCT:
                faces=(font_for_line,);min_conf=.93 if IDEOGRAPH.fullmatch(s) else .97
                max_err=.83 if IDEOGRAPH.fullmatch(s) else .46
            else:continue
            if wd.get('conf',line['conf']) < min_conf: continue
            x0,y0,x1,y1=wd['bbox']
            cw=(x1-x0)*px
            if cw<2: continue
            left=x0*px;right=x1*px
            if j and abs(x0-words[j-1]['bbox'][2])<(ly1-ly0)*.46:
                left=.5*(x0+words[j-1]['bbox'][2])*px
            if j+1<len(words) and abs(words[j+1]['bbox'][0]-x1)<(ly1-ly0)*.46:
                right=.5*(x1+words[j+1]['bbox'][0])*px
            radius=min(cw*.36,(ly1-ly0)*px*.35)
            xa=split_at(proj,left,radius);xb=split_at(proj,right,radius)
            if xb-xa<2 or proj[xa]>2 or proj[xb]>2: continue
            sub=mask[ya:yb,xa:xb]
            pts=cv2.findNonZero(sub)
            if pts is None: continue
            ax,ay,bw,bh=cv2.boundingRect(pts)
            if bw<2 or bh<2: continue
            crop=sub[ay:ay+bh,ax:ax+bw]
            shape=cv2.resize(crop,(SIDE,SIDE),interpolation=cv2.INTER_AREA)>=82
            if not shape.any(): continue
            dist=cv2.distanceTransform((~shape).astype('uint8'),cv2.DIST_L2,3)
            best=None
            for font in faces:
                if any(ord(ch) not in pdfmetrics.getFont(font).face.charWidths for ch in s):continue
                model=template(font,s)
                if model is None: continue
                metric, ink, dto=model
                ratio=(bw/bh)/((metric[2]-metric[0])/(metric[3]-metric[1]))
                if not .62<=ratio<=1.60: continue
                err=.5*(np.mean(dto[shape])+np.mean(dist[ink])) + .30*abs(np.log(ratio))
                if best is None or err<best[0]:
                    best=(err,font,shape.mean()/ink.mean())
            if best is None or best[0]>max_err: continue
            xx,yy=xa+ax,ya+ay
            bounds=(xx/px,yy/py,(xx+bw)/px,(yy+bh)/py)
            placed(c,H,s,best[1],bounds)
            crop[:]=0
            n_native+=len(s)
            recs.append({'text':s,'font':best[1],'box':[round(z,2) for z in bounds]})
    return n_native

HEADERS = {6:('I','考试性质'),7:('II','考查目标'),8:('III','试卷分类及使用专业'),
           10:('IV','考试形式和试卷结构'),11:('V','考试内容和考试要求'),
           54:('VI','题型示例及参考答案')}

def page_furniture(c, number, gray, mask, data, W, H, records):
    h,w=mask.shape; px,py=w/W,h/H
    # Bound edges of the printing, omitting the scan-bed shadow at the gutter.
    mask[:,:round(13*px)]=0
    mask[:,round((W-3)*px):]=0
    count=0
    if number==91:
        # The appendix tab uses two overlapping circles, each with a shared
        # lower-left shadow. Its label and the fine rule are separately drawn.
        mask[round(43*py):round(72*py),round(50*px):round((W-3)*px)]=0
        for shift_x,shift_y,shade in [(-.90,.92,.18),(0,0,.92)]:
            c.setFillGray(shade)
            for center in (65.4,82.7):
                c.circle(center+shift_x,H-56.4-shift_y,12.1,fill=1,stroke=0)
        for glyph,bounds in [('附',(57.5,49.4,71.4,63.3)),('录',(75.6,49.7,90.1,63.2))]:
            placed(c,H,glyph,'Hei',bounds)
            records.append({'text':glyph,'font':'Hei','box':list(bounds)})
        count+=2
        c.setStrokeGray(.52);c.setLineWidth(.56)
        c.line(98.4,H-58.7,415.4,H-58.7)
    if number in HEADERS:
        roman, title=HEADERS[number]
        lines=[line for line in data['lines'] if abs(line['bbox'][1]-50)<15 and title in line['text']]
        if lines:
            x,y,x1,y1=lines[0]['bbox']
            # The pale badge and thin horizontal rule should remain lighter than the type.
            l,r=round(33*px),round((x-5)*px);t,b=round((y-5)*py),round((y1+7)*py)
            if r>l and b>t:
                body=gray[t:b,l:r]
                dark=cv2.findNonZero((body<174).astype('uint8'))
                if dark is not None:
                    dx,dy,gwide,ghigh=cv2.boundingRect(dark)
                    cx=(l+dx+gwide*.5)/px; cy=(t+dy+ghigh*.45)/py
                    radius=(y1-y)*.64
                    mask[t:b,l:r]=0
                    c.setFillGray(.28);c.circle(cx-.45,H-cy-.35,radius,fill=1,stroke=0)
                    c.setFillGray(.925);c.circle(cx+.30,H-cy+.45,radius,fill=1,stroke=0)
                    glyphW=min(2*radius*.84, (.53*radius*len(roman)+.36*radius))
                    bounds=(cx-glyphW/2,cy-.59*radius,cx+glyphW/2,cy+.60*radius)
                    placed(c,H,roman,'Roman',bounds);count+=len(roman)
                    records.append({'text':roman,'font':'Roman','box':list(bounds)})
            start=max(0,round((x-3)*px)); end=min(w,round((W-5)*px))
            t=round((y1+.5)*py); b=min(h,round((y1+13)*py))
            if b>t and end>start:
                strip=gray[t:b, max(start,round(.60*w)):end]
                means=strip.mean(axis=1);row=int(means.argmin())
                if means[row]<246:
                    yy=(t+row+.5)/py
                    mask[max(0,t+row-4):min(h,t+row+5),start:end]=0
                    c.setStrokeGray(.71);c.setLineWidth(.48)
                    c.line(start/px,H-yy,end/px,H-yy)
    if number<4:return count
    for line in data['lines']:
        x,y,x1,y1=line['bbox']
        if not (560<y<588 and x1-x>23):continue
        # Read the printed folio itself. The supplied scan omits three pairs
        # of printed pages in the appendix, so a physical-page offset is wrong.
        label=line['text'].replace('／','/')
        folio_match=re.search(r'^\s*([0-9]{1,3})\s*/',label) if number%2 else re.search(r'/\s*([0-9]{1,3})\s*$',label)
        if not folio_match:continue
        folio=folio_match.group(1)
        if number==4:s=f'目录 / {folio}'
        elif number%2:s=f'{folio} / 2026 年全国硕士研究生招生考试数学考试大纲'
        elif number>=92:s=f'附录 / {folio}'
        else:
            roman,title=HEADERS[max(idx for idx in HEADERS if idx<=number)]
            s=f'{roman}　{title} / {folio}'
        # The printed footer at this edition's edge has one line. Do not replace
        # a fragment if OCR marked only part of it.
        if number%2 and x1-x<130:continue
        if number%2==0 and number<92 and number>4 and x1-x<40:continue
        xa,xb=round((x-2)*px),round((x1+2)*px)
        ya,yb=round((y-1.5)*py),round((y1+1.5)*py)
        area=mask[ya:yb,xa:xb]
        ink=cv2.findNonZero(area)
        if ink is None:continue
        ax,ay,cw,ch=cv2.boundingRect(ink)
        bounds=((xa+ax)/px,(ya+ay)/py,(xa+ax+cw)/px,(ya+ay+ch)/py)
        placed(c,H,s,'Hei',bounds); area[:]=0;count+=len(s)
        records.append({'text':s,'font':'Hei','box':list(bounds)})
        break
    return count

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--input',type=Path,required=True)
    p.add_argument('--output',type=Path,required=True)
    p.add_argument('--ocr-dir',type=Path,default=HERE/'ocr')
    p.add_argument('--pages',help='Comma-separated one-based pages or ranges')
    p.add_argument('--records',type=Path,help='Optional visible-text coordinates and type inventory JSON')
    args=p.parse_args()
    register_heading_font(args.ocr_dir)
    for name,filename in FONTS.items():
        pdfmetrics.registerFont(TTFont(name,str(FONT_DIR/filename),subfontIndex=0))
    source=pymupdf.open(args.input)
    pages=list(range(1,len(source)+1))
    if args.pages:
        pages=[]
        for item in args.pages.split(','):
            lo,sep,hi=item.partition('-');pages.extend(range(int(lo),int(hi or lo)+1))
    args.output.parent.mkdir(parents=True,exist_ok=True)
    c=pdfcanvas.Canvas(str(args.output),pageCompression=1)
    c.setTitle('2026 年全国硕士研究生招生考试数学考试大纲（原版式重排）')
    c.setSubject('依据原扫描件重新排版：正文为可选文字，复杂算式和图示保留矢量形状')
    toc=source.get_toc()
    records=[]
    try:
        from render_formula_overrides import draw_formulas
    except ImportError:
        draw_formulas=None
    for number in pages:
        page=source[number-1];W,H=page.rect.width,page.rect.height
        c.setPageSize((W,H))
        anchor='original-page-'+str(number);c.bookmarkPage(anchor)
        for level,title,index in toc:
            if index==number:c.addOutlineEntry(title,anchor,level=0,closed=False)
        detail={'page':number,'type':[]}
        if number in [1,2,158]:
            pix=page.get_pixmap(matrix=pymupdf.Matrix(200/72,200/72),alpha=False)
            art=Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
            draw_cover(c,number,art,W,H)
            detail['cover']=True
        else:
            raw=read_page(page)
            mask=make_ink_mask(raw)
            layout=json.loads((args.ocr_dir/f'page-{number:03}.json').read_text(encoding='utf8'))
            detail['characters']=page_furniture(c,number,raw,mask,layout,W,H,detail['type'])
            if draw_formulas:detail['typeset_formulas']=draw_formulas(c,number,mask,W,H)
            detail['characters']+=typeset_page(c,number,mask,layout,W,H,detail['type'])
            detail.update(draw_vector_ink(c,mask,W,H))
        records.append(detail)
        c.showPage()
        if number%10==0:print('Rendered',number,flush=True)
    c.save()
    if draw_formulas:
        from render_formula_overrides import finish_formulas
        finish_formulas(args.output,pages)
    if args.records:args.records.write_text(json.dumps(records,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    print('Pages',len(records),'interior typeset characters',sum(x.get('characters',0) for x in records),flush=True)

if __name__=='__main__':main()
