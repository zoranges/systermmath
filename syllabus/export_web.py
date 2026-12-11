"""Export the RETYPESET PDF as selectable SVG pages, using only its embedded glyphs."""
import argparse
import gzip
import io
import re
from copy import deepcopy
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable
from lxml import etree as ET

HERE = Path(__file__).resolve().parent
import pymupdf

SVG = '{http://www.w3.org/2000/svg}'
HREF = '{http://www.w3.org/1999/xlink}href'


def font_ranges(values):
    ranges = []
    for code in sorted(values):
        if ranges and code == ranges[-1][1] + 1:
            ranges[-1][1] = code
        else:
            ranges.append([code, code])
    return ','.join('U+%X' % a if a == b else 'U+%X-%X' % (a,b) for a,b in ranges)


def export_fonts(doc, dest):
    styles, seen, css = {}, set(), []
    claimed = {}
    for page in doc:
        for xref, extension, kind, basename, *_ in page.get_fonts():
            if xref in seen:
                continue
            seen.add(xref)
            if extension != 'ttf' or kind != 'TrueType':
                continue
            unicode_type, unicode_ref = doc.xref_get_key(xref, 'ToUnicode')
            if unicode_type != 'xref':
                continue
            cmap = doc.xref_stream(int(unicode_ref.split()[0]))
            blocks = re.findall(rb'beginbfchar(.*?)endbfchar', cmap, re.S)
            if not blocks:
                continue
            font = TTFont(io.BytesIO(doc.extract_font(xref)[3]), recalcTimestamp=False)
            family = font['name'].getDebugName(1)
            style = (font['name'].getDebugName(2) or '').lower()
            key = family, 'bold' if 'bold' in style else 'normal', 'italic' if 'italic' in style else 'normal'
            portable = 'Syllabus-' + re.sub(r'[^A-Za-z0-9]', '', family)
            styles[key] = portable
            prior = claimed.setdefault(key, set())
            original = font['cmap'].tables[0].cmap
            mapping = {}
            for block in blocks:
                for byte, utf16 in re.findall(rb'<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>', block):
                    char = bytes.fromhex(utf16.decode()).decode('utf-16-be')
                    glyph = original.get(int(byte,16))
                    if len(char) == 1 and ord(char) >= 32 and ord(char) not in prior and glyph:
                        mapping[ord(char)] = glyph
            if not mapping:
                continue
            prior.update(mapping)
            table = CmapSubtable.newSubtable(4 if max(mapping) < 65536 else 12)
            table.platformID, table.platEncID, table.language = 3, (1 if table.format == 4 else 10), 0
            table.cmap = mapping
            font['cmap'].tables = [table]
            font.flavor = 'woff'
            name = f'font-{len(css)+1:02}.woff'
            font.save(dest/name)
            css.append(f'@font-face{{font-family:"{portable}";font-weight:{key[1]};font-style:{key[2]};'
                       f'src:url({name}) format("woff");unicode-range:{font_ranges(mapping)};}}')
    (dest/'fonts.css').write_text('\n'.join(css)+'\n', encoding='ascii', newline='\n')
    return styles


def outline_unsupported(page, root, text_elements, unsupported):
    # MuPDF emits the same display list in these two modes. Keep native text
    # for the book fonts and insert the original vector shapes for TeX glyphs
    # whose PDF encoding cannot be used as a portable Unicode OpenType font.
    outline = ET.fromstring(page.get_svg_image(text_as_path=True).encode())
    uses = [node for node in outline.iter(SVG+'use') if 'data-text' in node.attrib]
    by_id = {node.get('id'): node for node in outline.iter() if node.get('id')}
    defs = ET.Element(SVG+'defs')
    copied = set()
    i = 0
    for el in text_elements:
        wanted = ''.join(t.text or '' for t in el.iter(SVG+'tspan'))
        run, actual = [], ''
        while len(actual) < len(wanted) and i < len(uses):
            use = uses[i]
            i += 1
            actual += use.get('data-text','')
            run.append(use)
        if actual != wanted:
            raise ValueError(f'PDF/SVG font run mismatch on page {page.number+1}: {actual[:40]!r} / {wanted[:40]!r}')
        if el not in unsupported:
            continue
        parent = el.getparent()
        insertion = parent.index(el)
        for j, use in enumerate(run):
            original_id = use.get(HREF).lstrip('#')
            new_id = f'p{page.number+1}-math-{original_id}'
            if original_id not in copied:
                path = deepcopy(by_id[original_id])
                path.set('id', new_id)
                defs.append(path)
                copied.add(original_id)
            shape = deepcopy(use)
            shape.set(HREF, '#'+new_id)
            parent.insert(insertion+j,shape)
        parent.remove(el)
    if len(defs):
        root.insert(0,defs)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('input', type=Path)
    ap.add_argument('output', type=Path)
    args = ap.parse_args()
    dest = args.output
    dest.mkdir(parents=True, exist_ok=True)
    with pymupdf.open(args.input) as doc:
        styles = export_fonts(doc, dest)
        family_styles = {}
        for style in styles:
            family_styles.setdefault(style[0], []).append(style)
        native = outlined = total = 0
        for page in doc:
            root = ET.fromstring(page.get_svg_image(text_as_path=False).encode())
            elements = list(root.iter(SVG+'text'))
            unsupported = set()
            for text in elements:
                key = text.get('font-family'), text.get('font-weight','normal'), text.get('font-style','normal')
                # A PDF family named, e.g., OutlineCoverBoldsong can trigger
                # MuPDF's weight heuristic even with a Regular name table.
                # A family with exactly one embedded face is unambiguous.
                choices = family_styles.get(key[0], [])
                if key not in styles and len(choices) == 1:
                    key = choices[0]
                    text.set('font-weight', key[1])
                    text.set('font-style', key[2])
                if key in styles:
                    text.set('font-family',styles[key])
                else:
                    unsupported.add(text)
            if unsupported:
                outline_unsupported(page, root, elements, unsupported)
            native += len(elements) - len(unsupported)
            outlined += len(unsupported)
            raw = gzip.compress(ET.tostring(root, encoding='utf8'), compresslevel=9, mtime=0)
            (dest / f'{page.number+1:03}.svgz').write_bytes(raw)
            total += len(raw)
        print(f'{len(doc)} pages, {len(styles)} font styles, {native} native text runs, '
              f'{outlined} specialist text runs outlined; {total:,} compressed SVG bytes.')


if __name__ == '__main__':
    main()
