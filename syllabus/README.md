# Typeset mathematics syllabus

This edition reconstructs all 158 pages of the supplied 2026 syllabus at the original page size. The source PDF is in [site/assets/exam-syllabus.pdf](../site/assets/exam-syllabus.pdf). The question bank links to physical PDF pages. Printed page 6 is physical page 11. The appendix jumps from printed 127 to 130, 147 to 150 and 151 to 154 in the supplied copy.

The [recognition records](ocr-pages.zip) contain PaddleOCR character positions and confidences for each page. The renderer matches the shapes of recognized glyphs before setting text with embedded fonts. It traces unconfirmed glyphs, complex mathematical material and diagrams as vector paths. The front and back covers are drawn separately. The 13 independently transcribed display formulas and their positions can be edited in [prepare_formulas.py](prepare_formulas.py).

## Rebuild

From the repository root, use Python 3.12 with PyMuPDF, Pillow, numpy, OpenCV, ReportLab, fontTools and lxml. The font configuration uses Windows SimSun, SimHei, KaiTi, Times New Roman, Noto Sans SC Variable and Noto Serif SC Variable from the Windows Fonts directory. Tectonic compiles the display formulas. Install your fonts and Tectonic locally before rebuilding.

```sh
python -m zipfile -e syllabus/ocr-pages.zip syllabus/ocr
python syllabus/prepare_formulas.py --input site/assets/exam-syllabus.pdf
python syllabus/renderer.py --input site/assets/exam-syllabus.pdf --output site/assets/exam-syllabus-typeset.pdf
python syllabus/export_web.py site/assets/exam-syllabus-typeset.pdf site/assets/syllabus-pages
python syllabus/check_layout.py site/assets/exam-syllabus.pdf site/assets/exam-syllabus-typeset.pdf syllabus/proofs
```

Pass `--tectonic PATH` to select a specific executable. To regenerate the OCR records, install rapidocr-onnxruntime and pypdfium2 and run `python syllabus/recognize_pages.py --output DIRECTORY` with an empty output directory. Pass that directory to the renderer with `--ocr-dir DIRECTORY`.
