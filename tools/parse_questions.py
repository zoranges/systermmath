from collections import Counter, defaultdict
import json
from pathlib import Path
import re
import unicodedata

from pypdf import PdfReader


PROJECT = Path(__file__).resolve().parents[1]
HERE = PROJECT / 'data'
SOURCE = PROJECT / 'booklet' / 'papers.md'
PDF = PROJECT / 'site' / 'assets' / 'exam-papers.pdf'
STYLED_MATH = re.compile(r'\$\$.*?\$\$|\\\[.*?\\\]|\\\(.*?\\\)', re.S)
PLAIN_BLANK = re.compile(r'[_＿]{2,}')
ESCAPED_BLANK = re.compile(r'(?:\\_){2,}')
ANSWER_RULE = r'\underline{\qquad\qquad}'
ANSWER_BLANK = rf'\({ANSWER_RULE}\)'
YEAR = re.compile(r'^#{1,6}\s+(\d{4}) 年数学一\s*$')
SECTION = re.compile(r'^#{1,6}\s+[一二三]、\s*(填空题|选择题|解答题)')
KINDS = {'填空题': 'fill', '选择题': 'choice', '解答题': 'written'}
EARLY_WRITTEN = ('三、', '四、', '五、', '六、', '七、', '八、', '九、', '十、',
                 '十一、', '十二、', '十三、')
CHINESE_TITLE = re.compile(r'^#{1,6}\s+([一二三四五六七八九十]+、)\s*(.*)$')
NUMERIC_TITLE = re.compile(
    r'^(?:#{1,6}\s+)?(?P<label>[(（](?P<paren>\d{1,2})[)）]|'
    r'(?P<dot>\d{1,2})\\?[.．、])\s*(?P<body>.*)$'
)
POINTS = re.compile(r'^[(（]\s*本题满分\s*\d+\s*分\s*[)）]\s*')
IMAGE = re.compile(r'!\[([^\]]*)\]\((images/[^)]*)\)')
OPTION = re.compile(r'(?:\*\*)?[(（]([ABCD])[)）](?:\*\*)?|(?<!\S)([ABCD])[．.、]')
SCAN_FOLIO = r'\(^{37}\)'
COUNTS = {**dict.fromkeys(range(2004, 2021), 23),
          2000: 21, 2001: 20, 2002: 20, 2003: 22, 2007: 24, 2021: 22, 2022: 22}
# Corrections verified on the repository PDF pages 45, 50, 59, 63, 65, and 73.
SCAN_CORRECTIONS = {
    '2000-19': (r'\begin{pmatrix}x_{n}\end{pmatrix}',
                r'\begin{pmatrix}x_{n}\\y_{n}\end{pmatrix}'),
    '2002-15': (r'\frac{x^{5}}{6!}', r'\frac{x^{6}}{6!}'),
    '2005-14': (r'\sum\limits_{i=1}^{n}X_{i}^{2}', r'\sum\limits_{i=2}^{n}X_{i}^{2}'),
    '2006-19': ('都有\n\n证明', '都有\n\n$$\nf(tx,ty)=t^{-2}f(x,y).\n$$\n\n证明'),
    '2007-20': ('满足\n\n( I )', "满足\n\n$$\ny''-2xy'-4y=0,\\quad y(0)=0,\\quad y'(0)=1.\n$$\n\n( I )"),
    '2010-05': ('则(\n\n', '则( )\n\n'),
}


def outside_math(text, transform):
    result = []
    start = 0
    for match in STYLED_MATH.finditer(text):
        result.append(transform(text[start:match.start()]))
        result.append(match[0])
        start = match.end()
    result.append(transform(text[start:]))
    return ''.join(result)


def expected_sections(year):
    if year < 2004:
        count = 5 if year < 2003 else 6
        return [('fill', range(1, count + 1)), ('choice', range(1, count + 1)),
                ('written', EARLY_WRITTEN[:COUNTS[year] - 2 * count])]
    if year <= 2006:
        return [('fill', range(1, 7)), ('choice', range(7, 15)), ('written', range(15, 24))]
    last_choice = 10 if year in (2007, 2021, 2022) else 8
    return [('choice', range(1, last_choice + 1)), ('fill', range(last_choice + 1, last_choice + 7)),
            ('written', range(last_choice + 7, COUNTS[year] + 1))]


def parse_questions(markdown):
    result = []
    question = None
    body_lines = []
    sections = None
    kind = None
    labels = None

    def finish_question():
        nonlocal question, body_lines
        if question is None:
            return
        body = '\n'.join(line.rstrip() for line in body_lines).strip()
        body = re.sub(r'\n{3,}', '\n\n', body)
        if question['kind'] == 'fill':
            body = STYLED_MATH.sub(lambda formula: ESCAPED_BLANK.sub(lambda _: ANSWER_RULE, formula[0]), body)
            body = outside_math(body, lambda part: PLAIN_BLANK.sub(lambda _: ANSWER_BLANK, part))
        if question['kind'] == 'choice':
            body = outside_math(body, lambda part: re.sub(r'\\q?quad\b', ' ', part))
        if question['id'] == '2010-07':
            # This source-page folio was already removed in the polished PDF.
            assert body.count(SCAN_FOLIO) == 1
            body = body.replace(SCAN_FOLIO, '')
        correction = SCAN_CORRECTIONS.get(question['id'])
        if correction:
            before, after = correction
            assert body.count(before) == 1, (question['id'], before)
            body = body.replace(before, after)
        assert body, question
        result.append({**question, 'text': body})
        question = None
        body_lines = []

    def finish_section():
        finish_question()
        assert not labels, (year, kind, labels)

    def advance_section(next_kind):
        nonlocal kind, labels
        finish_section()
        assert sections and sections[0][0] == next_kind, (year, next_kind, sections)
        kind, section_labels = sections.pop(0)
        labels = list(section_labels)

    for line_number, line in enumerate(markdown.splitlines(), 1):
        line = line.lstrip()
        year_match = YEAR.fullmatch(line)
        if year_match:
            finish_section()
            assert not sections, (year, sections)
            year = int(year_match[1])
            sections = expected_sections(year)
            ordinal = 0
            kind = None
            continue
        section_match = SECTION.match(line)
        if section_match:
            advance_section(KINDS[section_match[1]])
            continue
        if line.startswith('### 底本校勘'):
            finish_section()
            continue
        title = CHINESE_TITLE.match(line)
        if title and sections and kind != 'written':
            advance_section('written')
        expected = labels[0] if labels else None
        label = None
        if title and expected == title[1]:
            label, beginning = title.groups()
        elif expected is not None:
            numeric = NUMERIC_TITLE.match(line)
            if numeric and expected == int(numeric['paren'] or numeric['dot']):
                label = numeric['label'].replace('\\', '')
                beginning = numeric['body']
        if label:
            finish_question()
            labels.pop(0)
            ordinal += 1
            question = {'id': f'{year}-{ordinal:02d}', 'year': year, 'number': ordinal,
                        'label': label, 'kind': kind}
            body_lines.append(POINTS.sub('', beginning))
        elif question is not None:
            assert not line.startswith('#'), (line_number, line, question)
            body_lines.append(line)

    finish_section()
    assert not sections, (year, sections)
    assert Counter(question['year'] for question in result) == COUNTS
    assert len({question['id'] for question in result}) == 519
    return result


def plain_options(body):
    return [match[1] or match[2] for match in OPTION.finditer(STYLED_MATH.sub('', body))]


def make_digest(question):
    body = question['text']
    if question['kind'] == 'choice':
        masked = STYLED_MATH.sub(lambda match: ' ' * len(match[0]), body)
        match = OPTION.search(masked)
        if match:
            stem = body[:match.start()].strip()
            # Keep the options when the stem refers to unnamed objects or statements.
            plain_stem = STYLED_MATH.sub('', stem)
            if len(stem) > 85 and not re.search(r'下列|以下|则\s*[（(]?\s*[)）]?\s*$', plain_stem):
                body = stem
    body = IMAGE.sub('[图]', body)
    body = re.sub(r'[ \t\n]+', ' ', body).strip()
    return f"{question['id']} {question['kind']} {question['label']} {body}"


def locate_pdf_pages(questions):
    pdf = PdfReader(PDF)
    chapters = [(int(item.title[:4]), pdf.get_destination_page_number(item)) for item in pdf.outline]
    sections = re.compile(r'^[一二三]、\s*(填空题|选择题|解答题)$')
    chinese_label = re.compile(r'^([一二三四五六七八九十]+、)\s*[(]本题满分')
    numeric_label = re.compile(r'^(\(\d{1,2}\)|\d{1,2}\.)\s*(.*)')
    assert [year for year, _ in chapters] == sorted(COUNTS), chapters
    year_ends = [start for _, start in chapters[1:]] + [len(pdf.pages)]
    for (year, start), end in zip(chapters, year_ends, strict=True):
        found = []
        kind = None
        for page in range(start, end):
            full_text = unicodedata.normalize('NFKC', pdf.pages[page].extract_text())
            assert f'{year} 年试卷' in full_text, (year, page + 1)
            for line in map(str.strip, full_text.splitlines()):
                section = sections.match(line)
                if section:
                    kind = KINDS[section[1]]
                    continue
                chinese = chinese_label.match(line)
                if year < 2004 and chinese:
                    kind = 'written'
                    found.append((kind, chinese[1], page + 1))
                    continue
                label = numeric_label.match(line)
                if not label or not kind:
                    continue
                mark, rest = label.groups()
                if mark.endswith('.') != (year == 2022):
                    continue
                if kind == 'written':
                    if year < 2004 or (year != 2020 and not rest.startswith('(本题满分')):
                        continue
                    if year == 2020 and int(mark[1:-1]) < 15:
                        continue
                found.append((kind, mark, page + 1))
        paper = [q for q in questions if q['year'] == year]
        match = [(q['kind'], unicodedata.normalize('NFKC', q['label'])) for q in paper]
        assert [(kind, label) for kind, label, _ in found] == match, (year, found, match)
        for q, (_, _, page) in zip(paper, found, strict=True):
            q['page'] = page


def main():
    markdown = SOURCE.read_text(encoding='utf-8')
    questions = parse_questions(markdown)
    by_year = defaultdict(list)
    for question in questions:
        by_year[question['year']].append(make_digest(question))
    for year, lines in by_year.items():
        (HERE / f'question-digest-{year}.txt').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    locate_pdf_pages(questions)
    (HERE / 'questions.json').write_text(json.dumps(questions, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    body = '\n'.join(question['text'] for question in questions)
    assert sorted(IMAGE.findall(markdown)) == sorted(IMAGE.findall(body))
    for _, relative_path in IMAGE.findall(body):
        assert (SOURCE.parent / relative_path).is_file(), relative_path
    assert re.findall(r'^\|.*$', markdown, re.M) == re.findall(r'^\|.*$', body, re.M)
    assert '底本校勘' not in body and SCAN_FOLIO not in body
    for question in questions:
        if question['kind'] == 'choice':
            assert plain_options(question['text']) == list('ABCD'), question['id']
        if question['kind'] == 'fill':
            assert r'\underline' in question['text'], question['id']
    print(len(questions), dict(sorted(Counter(q['kind'] for q in questions).items())),
          len(IMAGE.findall(body)), 'figures')


if __name__ == '__main__':
    main()
