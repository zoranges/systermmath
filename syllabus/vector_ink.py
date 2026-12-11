"""Trace a monochrome math/illustration mask into a ReportLab PDF content stream.

The source and mask are top-origin. Thin fractions, dots, glyph counters and
holes in diagrams are retained. The output contains only filled vector paths.
"""
import math

import cv2
import numpy as np


def make_ink_mask(gray):
    """Return 255 for printed ink, 0 for paper. Accept grayscale or RGB input."""
    gray = np.asarray(gray, dtype=np.uint8)
    if gray.ndim == 3:
        gray = cv2.cvtColor(gray, cv2.COLOR_RGB2GRAY)
    # The shadowed paper in these scans is much lighter than the printed ink.
    # Otsu adapts to the impression on each page. Retain one-pixel punctuation.
    cutoff, _ = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    cutoff = min(210, max(135, cutoff + 6))
    return cv2.threshold(gray, cutoff, 255, cv2.THRESH_BINARY_INV)[1]


def _segment_commands(points):
    """Round gentle turns with a quadratic through the measured contour sample."""
    x, y = points[0]
    result = [f'{x} {y} m']
    n = len(points)
    i = 0
    while i < n - 1:
        ax, ay = points[i]
        bx, by = points[i + 1]
        if i + 2 < n:
            cx, cy = points[i + 2]
            dx, dy = bx - ax, by - ay
            ux, uy = cx - bx, cy - by
            d, u = math.hypot(dx, dy), math.hypot(ux, uy)
            # Keep sharp serif corners and straight rules exact. Bound the size
            # and turning angle so no interpolated arc can overshoot a fine stem.
            if 3 <= d <= 14 and 3 <= u <= 14 and .55*d*u < dx*ux + dy*uy < .985*d*u:
                t = d/(d+u)
                s = 1 - t
                qx = (bx - s*s*ax - t*t*cx) / (2*s*t)
                qy = (by - s*s*ay - t*t*cy) / (2*s*t)
                x1, y1 = ax + (qx-ax)*2/3, ay + (qy-ay)*2/3
                x2, y2 = cx + (qx-cx)*2/3, cy + (qy-cy)*2/3
                result.append(f'{x1:.1f} {y1:.1f} {x2:.1f} {y2:.1f} {cx} {cy} c')
                i += 2
                continue
        result.append(f'{bx} {by} l')
        i += 1
    result.append('h')
    return result


def draw_vector_ink(canvas, mask, page_width, page_height):
    """Paint a 2D uint8 (255 = ink) mask into the current ReportLab page.

    The source spans the full page; page_width and page_height are PDF points.
    Returns contour and vertex counts. No image is embedded in the PDF.
    """
    mask = np.asarray(mask)
    if mask.ndim != 2:
        raise ValueError('Expected one monochrome mask for this page')
    height, width = mask.shape
    if not width or not height or not np.any(mask):
        return {'contours': 0, 'vertices': 0}
    mask = np.asarray(mask, dtype=np.uint8)
    # The fourfold grid preserves the thinnest dots and diagonal rules after
    # re-rasterizing. Fractional vertices cost nothing in the PDF: its CTM
    # maps this integer grid back to physical print dimensions.
    enlarged = cv2.resize(mask, (width * 4, height * 4), interpolation=cv2.INTER_LINEAR)
    _, outline = cv2.threshold(enlarged, 128, 255, cv2.THRESH_BINARY)
    del enlarged
    # findContours follows pixel centres. The 2x2 compensation makes
    # filled boundaries coincide with the original pixel edges, including holes.
    outline = cv2.dilate(outline, np.ones((2, 2), np.uint8))
    contours, _ = cv2.findContours(outline, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    path = []
    vertices = 0
    count = 0
    for contour in contours:
        if len(contour) < 3:
            continue
        points = cv2.approxPolyDP(contour, 1.84, True).reshape(-1, 2)
        if len(points) < 3:
            points = contour.reshape(-1, 2)
        if len(points) < 3:
            continue
        path.extend(_segment_commands(points.tolist()))
        vertices += len(points)
        count += 1
    if path:
        canvas.saveState()
        canvas.translate(0, page_height)
        canvas.scale(page_width/(4*width), -page_height/(4*height))
        canvas.setFillColorRGB(0, 0, 0)
        # All nested contours share one even-odd fill. Drawing each separately
        # would plug counters in letters and mathematical zeros.
        canvas.addLiteral('\n'.join(path) + '\nf*')
        canvas.restoreState()
    return {'contours': count, 'vertices': vertices}
