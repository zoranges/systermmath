# 数海漫游 (systermmath)

[Open 数海漫游 on HTTPS](https://zoranges.github.io/systermmath/)

Mathematics I past papers from 2000 through 2025, organized by the 2026 entrance exam syllabus. The site includes a topic-by-year matrix, a paper archive, searchable questions, and a multiple-choice practice reader with browser-saved progress.

The bank contains **585 questions** across **22 syllabus topics**. All **209 multiple-choice questions** include original worked solutions in Chinese with LaTeX formulas.

Open **大纲排印版** in the question bank to read the [newly typeset 2026 syllabus](site/syllabus.html) or [download its PDF](site/assets/exam-syllabus-typeset.pdf). Each topic’s **大纲考试要点** opens its first relevant page. The edition follows the dimensions, line positions and pagination of the [source scan](site/assets/exam-syllabus.pdf). The 158 supplied pages skip printed folios 128–129, 148–149 and 152–153 in the appendix.

Ten small fish swim in bright turquoise water on the home page. On a tablet, lay the screen flat to fill it with water. Stand it upright and the water and fish settle into the lower 45% of the screen. Rolling the tablet moves the water toward whichever edge is physically lowest. Use HTTPS and tap **重力感应** if the browser asks for sensor access. On a desktop, you can drag the surface or click to make ripples.

Select **数海漫游** to start practicing. Completing a distinct question adds one fish. The bank’s name returns to the ocean, and progress is saved in the browser for the site address you use.

## Run the website

The repository includes the built site. From the repository root, start it with Python 3.9 or later.

```sh
python server.py --port 5010
```

Open [the local site](http://127.0.0.1:5010/). To rebuild the static data and assets after editing the sources, run `npm ci` and `npm run build`.

## Data and source files

| Path | Contents |
| --- | --- |
| `data/questions.json` | Question text, identifiers, types, years, and booklet page references |
| `data/taxonomy.json`, `data/class-*.json` | Syllabus topics and per-question classifications |
| `data/solutions-*.json`, `data/choice-corrections.json` | Answer keys, worked explanations, and scan-verified transcription fixes |
| `site/` | Built website, all yearly question and practice files, diagrams, KaTeX assets, and the [typeset booklet PDF](site/assets/exam-papers.pdf) |
| `booklet/` | Editable Markdown and LaTeX, TikZ and SVG figures, and the [editable source ZIP](booklet/Graduate_Entrance_Exam_Math_I_2000-2022_Editable_Source.zip) |
| `sources/` | The 79 original exam pages, page-number mappings, and PaddleOCR text and layout blocks |

The 2023–2025 papers have separate web layouts. Their source and license are documented in [the supplement notes](sources/supplement-2023-2025.md).

## Rebuild the booklet and question index

Compile `booklet/main.tex` twice with XeLaTeX from the `booklet` directory. The source uses CTeX, Fandol, Libertinus, Unicode Math, and TikZ. `booklet/README.txt` documents the source files.

The question parser reads the editable Markdown and the checked-in booklet PDF together to recover the catalogue's exact page references. Install `pypdf` and run `python tools/parse_questions.py` from the repository root to regenerate `data/questions.json`. The website build applies the separate choice corrections and classifications to that data.

The [upstream exam repository](https://github.com/youngflysky/KaoYanZhenTi-PDF) supplies the original papers. `sources/source-year-pages.json` maps years to page ranges in its combined PDF. The bundled scan contains pages 43–121 of that compilation.
