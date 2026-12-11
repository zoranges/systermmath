"""Typeset the printed covers as text and vector artwork on A5 pages."""
from functools import lru_cache
import hashlib
from pathlib import Path
import cv2
import numpy as np
from fontTools import subset
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont as PDFfont
from reportlab.graphics.barcode.eanbc import Ean13BarcodeWidget
from reportlab.graphics.shapes import Rect

ROOT = Path(__file__).resolve().parent
FONTS = Path('C:/Windows/Fonts')
BACK = [
    '2026 年全国硕士研究生招生考试思想政治理论考试大纲',
    '2026 年全国硕士研究生招生考试英语（一）考试大纲（非英语专业）',
    '2026 年全国硕士研究生招生考试英语（二）考试大纲（非英语专业）',
    '2026 年全国硕士研究生招生考试数学考试大纲',
    '2026 年全国硕士研究生招生考试临床医学综合能力（西医）考试大纲',
    '2026 年全国硕士研究生招生考试临床医学综合能力（中医）考试大纲',
    '2026 年全国硕士研究生招生考试历史学专业基础考试大纲',
    '2026 年全国硕士研究生招生考试教育专业学位硕士教育综合考试大纲',
    '2026 年全国硕士研究生招生考试教育学专业基础考试大纲',
    '2026 年全国硕士研究生招生考试心理学专业基础考试大纲',
    '2026 年全国硕士研究生招生考试计算机学科专业基础考试大纲',
    '2026 年全国硕士研究生招生考试日语考试大纲（非日语专业）',
    '2026 年全国硕士研究生招生考试俄语考试大纲（非俄语专业）',
    '2026 年全国硕士研究生招生考试法律硕士（非法学）考试大纲',
    '2026 年全国硕士研究生招生考试法律硕士（法学）考试大纲',
    '2026 年全国硕士研究生招生考试农学门类考试大纲',
    '2026 年全国硕士研究生招生考试管理类综合能力考试大纲',
    '2026 年全国硕士研究生招生考试经济类综合能力考试大纲',
    '全国硕士研究生招生考试思想政治理论考试分析（2026 年版）',
    '全国硕士研究生招生考试法律硕士（非法学）考试分析（2026 年版）',
    '全国硕士研究生招生考试英语（一）、（二）考试分析（非英语专业 · 2026 年版）',
    '全国硕士研究生招生考试数学考试分析（2026 年版）',
]
COVER_TEXT = ''.join(BACK) + '年全国硕士研究生招生考试数学大纲教育部教育考试院中国教育出版传媒集团北京人民教育出版社考研图书最新推荐定价：元· 0123456789.KAOSHI DAGANG ISBN->'

@lru_cache
def face(style):
    files = {'sans':'NotoSansSC-VF.ttf', 'heavy':'NotoSansSC-VF.ttf',
             'song':'NotoSerifSC-VF.ttf','boldsong':'NotoSerifSC-VF.ttf',
             'roman':'timesbd.ttf'}
    weight = {'sans':400, 'heavy':650, 'song':400, 'boldsong':900}
    cache = ROOT/'font-cache'
    cache.mkdir(exist_ok=True)
    # ReportLab indexes font faces by their internal PostScript name. The VF
    # instancer retains the variable font's old name across weights/subsets.
    # Without unique names, text can silently point to another subset which
    # has no outline for that character.
    digest=hashlib.sha256(COVER_TEXT.encode('utf8')).hexdigest()[:10]
    alias='OutlineCover'+style.capitalize()
    path = cache/(alias+'-'+digest+'.ttf')
    if not path.exists():
        font = TTFont(FONTS/files[style], fontNumber=0)
        options = subset.Options()
        options.layout_features = []
        s = subset.Subsetter(options)
        s.populate(text=COVER_TEXT)
        s.subset(font)
        if 'fvar' in font:
            font = instantiateVariableFont(font, {'wght':weight[style]}, inplace=True)
        naming=font['name']
        for record in list(naming.names):
            if record.nameID in (1,3,4,6,16,17):
                value='Regular' if record.nameID==17 else alias
                naming.setName(value,record.nameID,record.platformID,record.platEncID,record.langID)
        font.save(path)
    font = TTFont(path)
    registered=PDFfont(alias,str(path))
    pdfmetrics.registerFont(registered)
    if pdfmetrics.getFont(alias).face.name!=registered.face.name:
        raise ValueError('Cover face collision: '+alias)
    return font, alias, font.getGlyphSet(), font.getBestCmap()

def put(c, text, box, style, color):
    font, alias, glyphs, cmap = face(style)
    regions, advance = [], 0
    for ch in text:
        if ord(ch) not in cmap or ord(ch) not in pdfmetrics.getFont(alias).face.charWidths:
            raise ValueError('Missing '+repr(ch)+' in '+alias)
        name = cmap[ord(ch)]
        pen = BoundsPen(glyphs)
        glyphs[name].draw(pen)
        if pen.bounds:
            x0,y0,x1,y1 = pen.bounds
            regions.append((advance+x0,y0,advance+x1,y1))
        advance += font['hmtx'][name][0]
    l,b,r,t = min(v[0] for v in regions),min(v[1] for v in regions),max(v[2] for v in regions),max(v[3] for v in regions)
    x,y,x2,y2 = box
    sx = (x2-x)/(r-l) if x2 is not None else (y2-y)/(t-b)
    c.saveState()
    c.translate(x,900-y2)
    c.scale(sx, (y2-y)/(t-b))
    c.setFont(alias, font['head'].unitsPerEm)
    c.setFillColorRGB(*color)
    c.drawString(-l,-b,text)
    c.restoreState()

def rect(c, box, color):
    x,y,x2,y2=box
    c.setFillColorRGB(*color)
    c.rect(x,900-y2,x2-x,y2-y,fill=1,stroke=0)

def poly(c, points, color):
    path=c.beginPath()
    path.moveTo(points[0][0],900-points[0][1])
    for x,y in points[1:]: path.lineTo(x,900-y)
    path.close()
    c.setFillColorRGB(*color)
    c.drawPath(path,stroke=0,fill=1)

def emblem(c, image, box, color, inverse=False):
    # Preserve publisher calligraphy and its registered logo as compound paths.
    x,y,r,b=box
    w,h=image.size
    bounds=(round(x*w/637),round(y*h/900),round(r*w/637),round(b*h/900))
    patch=np.array(image.crop(bounds).convert('L'))
    mode=cv2.THRESH_BINARY if inverse else cv2.THRESH_BINARY_INV
    _,mask=cv2.threshold(patch,0,255,mode+cv2.THRESH_OTSU)
    contours,_=cv2.findContours(mask,cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)
    path=c.beginPath()
    for contour in contours:
        points=contour[:,0,:]
        if len(points)<3: continue
        for i,(xx,yy) in enumerate(points):
            px=(bounds[0]+xx)*637/w
            py=900-(bounds[1]+yy)*900/h
            (path.moveTo if i==0 else path.lineTo)(px,py)
        path.close()
    c.setFillColorRGB(*color)
    c.drawPath(path,fill=1,stroke=0,fillMode=0)

def barcode(c, color):
    isbn='9787107404689'
    left,right=444.6,552.0
    module=(right-left)/95
    symbol=Ean13BarcodeWidget(isbn[:12],x=left,y=900-805.4,quiet=False,
                              barWidth=module,barHeight=87.6,fontSize=7.2)
    assert symbol._checkdigit(isbn[:12])==isbn[-1]
    c.setFillColorRGB(*color)
    for element in symbol.draw().contents:
        if isinstance(element,Rect) and element.fillColor is not None:
            c.rect(element.x,element.y,element.width,element.height,fill=1,stroke=0)
    put(c,'ISBN 978-7-107-40468-9',(435.8,709.7,561.7,715.9),'heavy',color)
    for digits,start in ((isbn[0],434.6),(isbn[1:7],450.0),(isbn[7:],503.3),('>',553.1)):
        for i,ch in enumerate(digits):
            x=start+i*7*module
            put(c,ch,(x,798.9,x+4.5,805.8),'heavy',color)

def draw_cover(c, page_number, image, width, height):
    if page_number not in (1,2,158): return False
    if not hasattr(image,'crop'):
        from PIL import Image
        image=Image.fromarray(image)
    c.saveState()
    c.scale(width/637, height/900)
    white=(1,1,1)
    black=(.09,.09,.085)
    green=(.32,.75,.40)
    blue=(.015,.55,.86)
    if page_number==158:
        rect(c,(9,8,628,891),green)
        rect(c,(10,47,628,869),blue)
        emblem(c,image,(79,78,135,130),white,True)
        # Anchor each line to its printed ink box; successive lines share a left margin.
        for i,line in enumerate(BACK):
            y=164+i*24.3
            put(c,line,(80,y,None,y+12.0),'sans',(.91,.97,1))
        put(c,'2026 年',(79,714,156,732),'heavy',white)
        put(c,'人民教育出版社考研图书最新推荐',(78,747,395,768),'heavy',white)
        rect(c,(416,694,579,861),white)
        barcode(c,black)
        put(c,'定价：29.00 元',(444,828,548,842),'song',black)
    else:
        grey=page_number==2
        stripe=(.60,)*3 if grey else green
        field=(.41,)*3 if grey else blue
        beige=(.80,)*3 if grey else (.88,.79,.68)
        ink=(.25,)*3 if grey else (.075,.57,.82)
        mid,outer,upper=(237,247,616) if grey else (228,238,624)
        tip=111 if grey else 110
        poly(c,[(8,7),(upper,7),(upper,49),(outer,49),(outer,132),(tip,179),(8,139)],stripe)
        poly(c,[(8,151),(tip,191),(mid,148),(mid,890),(8,890)],field)
        rect(c,(8,873,outer,891),(.55,)*3 if grey else green)
        for y in range(155,882,30):
            rect(c,(mid,y,outer,y+15),(.49,)*3 if grey else green)
        rect(c,(outer,48,upper,196),beige)
        put(c,'2026',(27 if grey else 11,75 if grey else 70,163 if grey else 155,130 if grey else 127),'roman',white)
        put(c,'年',(168 if grey else 161,77 if grey else 72,219 if grey else 216,131 if grey else 126),'boldsong',white)
        put(c,'全国硕士研究生',(284 if grey else 276,75,575 if grey else 588,116),'heavy',black)
        put(c,'招生考试',(346 if grey else 343,128,514 if grey else 522,169),'heavy',black)
        for s,y in [('数',275),('学',385 if grey else 402)]:
            put(c,s,(159 if grey else 142,y,212 if grey else 203,y+(50 if grey else 59)),'boldsong',white)
        put(c,'考试',(303,275,561,390),'boldsong',ink)
        put(c,'大纲',(302,401,561,517),'boldsong',ink)
        put(c,'KAOSHI DAGANG',(315 if grey else 306,532 if grey else 541,562 if grey else 553,551 if grey else 559),'roman',(.5,)*3 if grey else green)
        put(c,'教育部教育考试院',(335,603,526,625),'sans',black)
        y=803 if grey else 836
        put(c,'中国教育出版传媒集团',(363,y,497,y+12),'heavy',black)
        emblem(c,image,(360,y+16,501,y+40),black)
        if grey: put(c,'· 北京 ·',(405,846,460,860),'song',black)
    c.restoreState()
    return True
