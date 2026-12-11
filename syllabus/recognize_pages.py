"""Recognize the original A5 syllabus locally with Paddle PP-OCRv4 ONNX models.

All boxes are PDF points in a top-left coordinate system. Generated JSON records
the individual OCR symbols when the recognizer provides them. These are draft
recognition results; a mathematical symbol's score is not a proof of identity.
"""
import argparse
import json
import os
import time
from pathlib import Path

import cv2
import numpy as np
import pypdfium2 as pdfium
from rapidocr_onnxruntime import RapidOCR

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / 'site/assets/exam-syllabus.pdf'


def recognize_page(engine, document, number):
    page = document[number - 1]
    width, height = page.get_size()
    image = page.render(scale=200 / 72).to_pil().convert('RGB')
    bgr = cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2BGR)
    sx, sy = width / image.width, height / image.height

    def box(quad):
        xs, ys = zip(*quad)
        return [round(min(xs)*sx, 3), round(min(ys)*sy, 3),
                round(max(xs)*sx, 3), round(max(ys)*sy, 3)]

    try:
        results, _ = engine(bgr, use_cls=False, return_word_box=True)
    except (ValueError, ZeroDivisionError, IndexError):
        results, _ = engine(bgr, use_cls=False)
    lines = []
    for quad, text, score, *detail in results or []:
        line = {'text': text, 'bbox': box(quad), 'conf': round(float(score), 5)}
        if len(detail) == 3:
            boxes, words, scores = detail
            line['words'] = [{'text': word, 'bbox': box(coords), 'conf': round(float(prob), 5)}
                             for coords, word, prob in zip(boxes, words, scores)]
        lines.append(line)
    page.close()
    return {'page': number, 'width': round(width, 3), 'height': round(height, 3),
            'engine': 'PP-OCRv4 ONNX (RapidOCR)', 'lines': lines}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', type=Path, default=SOURCE)
    parser.add_argument('--output', type=Path, default=HERE / 'ocr')
    parser.add_argument('--first', type=int, default=1)
    parser.add_argument('--last', type=int, default=158)
    parser.add_argument('--step', type=int, default=1)
    parser.add_argument('--threads', type=int, default=2)
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    cv2.setNumThreads(1)
    engine = RapidOCR(intra_op_num_threads=args.threads, inter_op_num_threads=1)
    document = pdfium.PdfDocument(args.input)
    for n in range(args.first, args.last+1, args.step):
        dest = args.output / f'page-{n:03}.json'
        if dest.exists():
            continue
        start = time.monotonic()
        result = recognize_page(engine, document, n)
        temp = dest.with_suffix(f'.{os.getpid()}.tmp')
        temp.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
        temp.replace(dest)
        print(f'{n} {len(result["lines"])} lines {time.monotonic()-start:.1f}s',flush=True)
    document.close()


if __name__ == '__main__':
    main()
