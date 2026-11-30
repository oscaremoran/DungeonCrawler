"""Slice the prologue character sheets (Peleth + the Skull-masked villain) from
~/.claude/image-cache/06fb167d-.../{1.png,2.png} into assets/.

These are AI-generated RPG-style sheets on a WHITE background. Background white is
keyed by *edge flood fill* (so interior whites — Peleth's pale breeches — survive),
then each sprite is bounding-boxed via connected-component analysis and grouped
into rows. We dump a labeled contact sheet (assets/_contact_<name>.png) plus every
frame as <prefix>_r<row>_c<col>.png so the exact poses can be picked, then copy the
chosen frames to their final names.
"""
import os, shutil
from collections import deque
from PIL import Image, ImageDraw

CACHE = os.path.expanduser("~/.claude/image-cache/06fb167d-f0ac-4a47-8620-a73540ddab54")
OUT   = os.path.join(os.path.dirname(__file__), "assets")
TMP   = os.path.join(OUT, "_proto_frames")


def edge_key_white(img, thresh=232):
    """Flood from the border over near-white pixels -> transparent."""
    img = img.convert("RGBA")
    px = img.load(); w, h = img.size
    def whiteish(x, y):
        r, g, b, a = px[x, y]
        return min(r, g, b) >= thresh
    seen = [[False] * w for _ in range(h)]
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if whiteish(x, y): q.append((x, y)); seen[y][x] = True
    for y in range(h):
        for x in (0, w - 1):
            if whiteish(x, y) and not seen[y][x]: q.append((x, y)); seen[y][x] = True
    while q:
        x, y = q.popleft()
        px[x, y] = (0, 0, 0, 0)
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx] and whiteish(nx, ny):
                seen[ny][nx] = True; q.append((nx, ny))
    return img


def components(img, min_pixels=400):
    w, h = img.size; a = img.split()[-1]
    mask = [[a.getpixel((x, y)) > 16 for x in range(w)] for y in range(h)]
    seen = [[False] * w for _ in range(h)]
    boxes = []
    for sy in range(h):
        for sx in range(w):
            if not mask[sy][sx] or seen[sy][sx]: continue
            q = deque([(sx, sy)]); seen[sy][sx] = True
            x0 = x1 = sx; y0 = y1 = sy; n = 0
            while q:
                x, y = q.popleft(); n += 1
                x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1), (1, -1), (-1, 1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < w and 0 <= ny < h and mask[ny][nx] and not seen[ny][nx]:
                        seen[ny][nx] = True; q.append((nx, ny))
            if n >= min_pixels:
                boxes.append((x0, y0, x1 + 1, y1 + 1))
    return boxes


def group_rows(boxes, y_tol=70):
    boxes = sorted(boxes, key=lambda b: (b[1] + b[3]) / 2)
    rows = []
    for b in boxes:
        cy = (b[1] + b[3]) / 2
        for row in rows:
            rcy = sum((r[1] + r[3]) / 2 for r in row) / len(row)
            if abs(rcy - cy) <= y_tol: row.append(b); break
        else:
            rows.append([b])
    for r in rows: r.sort(key=lambda b: b[0])
    rows.sort(key=lambda r: min(b[1] for b in r))
    return rows


def slice_sheet(src_path, prefix):
    img = edge_key_white(Image.open(src_path))
    rows = group_rows(components(img))
    saved = {}
    for ri, row in enumerate(rows):
        for ci, b in enumerate(row):
            crop = img.crop(b)
            bb = crop.getbbox()
            if bb: crop = crop.crop(bb)
            name = f"{prefix}_r{ri}_c{ci}"
            crop.save(os.path.join(TMP, name + ".png"))
            saved[(ri, ci)] = (b, crop.size)
    # contact sheet: each row laid out, cells labeled r,c
    cell = 110
    cols = max(len(r) for r in rows)
    sheet = Image.new("RGBA", (cols * cell, len(rows) * cell), (40, 40, 48, 255))
    dr = ImageDraw.Draw(sheet)
    for ri, row in enumerate(rows):
        for ci, b in enumerate(row):
            crop = img.crop(b); crop.thumbnail((cell - 8, cell - 8))
            ox = ci * cell + (cell - crop.width) // 2
            oy = ri * cell + (cell - crop.height) // 2
            sheet.alpha_composite(crop, (ox, oy))
            dr.text((ci * cell + 3, ri * cell + 2), f"{ri},{ci}", fill=(255, 220, 120, 255))
    sheet.save(os.path.join(OUT, f"_contact_{prefix}.png"))
    print(f"{prefix}: {len(rows)} rows, widths {[len(r) for r in rows]}")
    return saved


# Final asset names <- (row,col) on each contact sheet
FINAL = {
    "peleth": {
        "peleth_down_0": (0, 0), "peleth_down_1": (0, 1), "peleth_down_2": (0, 2),
        "peleth_left_0": (2, 0), "peleth_left_1": (2, 1), "peleth_left_2": (2, 2),
        "peleth_up_0":   (3, 0), "peleth_up_1":   (3, 1), "peleth_up_2":   (3, 2),
        "peleth_hurt":   (4, 2), "peleth_talk":   (4, 1), "peleth_dead":   (4, 6),
        "peleth_portrait": (1, 0),
    },
    "skull": {
        "skull_down_0": (0, 0),
        "skull_left_0": (2, 0), "skull_left_1": (2, 1), "skull_left_2": (2, 2),
        "skull_attack": (5, 5), "skull_dead": (5, 6),
        "skull_portrait": (1, 0),
    },
}


def export(prefix):
    for final, (r, c) in FINAL[prefix].items():
        src = os.path.join(TMP, f"{prefix}_r{r}_c{c}.png")
        shutil.copyfile(src, os.path.join(OUT, final + ".png"))
        print("wrote", final)


if __name__ == "__main__":
    os.makedirs(TMP, exist_ok=True)
    slice_sheet(os.path.join(CACHE, "1.png"), "peleth")
    slice_sheet(os.path.join(CACHE, "2.png"), "skull")
    export("peleth")
    export("skull")
    print("done")
