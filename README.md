# 数海漫游 (systermmath)

[Open 数海漫游 on HTTPS](https://zoranges.xyz/)

Mathematics I past papers from 2000 through 2025, organized by the 2026 entrance exam syllabus. The site includes a topic-by-year matrix, a paper archive, searchable questions, and a multiple-choice practice reader with account-based progress.

The bank contains **585 questions** across **22 syllabus topics**. All **209 multiple-choice questions** include original worked solutions in Chinese with LaTeX formulas.

Open **大纲** in the question bank to read the [newly typeset 2026 syllabus](site/syllabus.html) or [download its PDF](site/assets/exam-syllabus-typeset.pdf). Each topic’s **大纲考试要点** opens its first relevant page. The edition follows the dimensions, line positions and pagination of the [source scan](site/assets/exam-syllabus.pdf). The 158 supplied pages skip printed folios 128–129, 148–149 and 152–153 in the appendix.

Click or tap anywhere on the animated cover to start practicing. Select **数海漫游** in the question bank to return to the cover.

## Accounts

Use **登录 / 注册** in the bank header. Registration signs in immediately. A session lasts seven days or until sign-out. The browser keeps an opaque HttpOnly session cookie. The site writes no learning records to localStorage, sessionStorage or IndexedDB. Guest activity lives in the current page and disappears on reload or navigation. The static Pages mirror links to the HTTPS bank for accounts.

For local account testing, run `python server.py` from the project root and open `http://127.0.0.1:5010/bank.html`. The default local account directory is `.bank-state/`. For the hosted service install `deploy/accounts.conf` as a systemd drop-in for `systermmath.service` alongside the existing Caddy configuration. The API requires the loopback HTTPS proxy and the configured origin. Back up `/var/lib/systermmath/accounts.sqlite3` separately using SQLite backup. Keep this directory outside web roots and releases.

## Cloud storage and migration

* Signed-in users store attempts, status, collections, comments, notebooks, unfinished notes, review lists, ink and per-question draft sheets in the server database. Personal API responses use `Cache-Control: no-store`. Practice and review skip the notebook bodies.
* The next signed-in visit to each original browser and origin uploads its account-scoped legacy records. The migration checks the uploaded content and rechecks the source before removing each local record. Old answers without timestamps remain visible without adding artificial practice rounds. Unclaimed visitor records require confirmation through **我的账号 → 导入这台设备的旧访客记录**.
* Concurrent edits use version checks. Open **我的账号 → 查看云端副本** to recover conflicting drawings or an older imported draft. Wait for sync before closing a tab. Unsynced edits have no offline copy on disk.
* Cloud documents support up to 16 MiB each and 256 MiB combined per account, counted before compression. SQLite uses WAL. Use the SQLite backup API to capture a consistent online snapshot.

## Learning and review

* **笔记本** stores plain text with Markdown and KaTeX previews. Use **保存** or Ctrl+S. **错题本** and **有待研究本** are independent collections for questions only. **我的评论** collects private comments.
* Select an option to grade it immediately. Change it to update the answer. For written and fill-in questions, compare your work to the solution and self-grade. Five seconds after each answer the status changes to **熟悉** or **不会**. A manual selection, including **有待记忆**, cancels that pending change.
* Attempts within 12 hours of the first answer in a round replace its result. At the boundary a new round begins. Mastery is the weighted percent correct across rounds with weights 1 through n, newest last. Manual status and collections never change the score.
* **复习** filters by mastery, status, collection, last result, year, topic or question type. The selected order is fixed for that review and previous answers are hidden until you answer.
* Run `python -B -m unittest test_accounts test_learning test_cloud` against temporary databases for API tests.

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
