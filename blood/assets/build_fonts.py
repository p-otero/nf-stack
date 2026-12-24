"""Builds the board's fonts, icon glyphs and text metrics.

usage: python build_fonts.py <node_modules/.bun folder>
needs: fonttools, brotli, skia-pathops
"""
import json, re, sys
from pathlib import Path

import pathops
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

BUN = Path(sys.argv[1])
HERE = Path(__file__).parent
FONTS = HERE / "fonts"
LOOK = HERE.parent / "kit" / "look"
WEIGHTS = [400, 500, 600, 650]
UPM = 960

LUCIDE = {
    "LAYERS": "layers", "CHEVRONS_UP_DOWN": "chevrons-up-down", "KANBAN": "square-kanban", "INBOX": "inbox",
    "GIT_BRANCH": "git-branch", "CHART": "chart-column", "PANEL_LEFT": "panel-left", "SEARCH": "search",
    "MONITOR": "monitor", "SUN": "sun", "MOON": "moon", "CHEVRON_DOWN": "chevron-down", "X": "x", "CHECK": "check",
    "FOLDER": "folder", "EYE": "eye", "ZAP": "zap", "TRIANGLE_ALERT": "triangle-alert", "PULL_REQUEST": "git-pull-request",
    "PAPERCLIP": "paperclip", "CIRCLE_PLUS": "circle-plus", "CIRCLE_MINUS": "circle-minus", "LOADER": "loader-circle",
    "CHEVRON_UP": "chevron-up", "CHEVRON_LEFT": "chevron-left", "CHEVRON_RIGHT": "chevron-right", "ARROW_UP": "arrow-up",
    "ARROW_DOWN": "arrow-down", "ARROW_LEFT": "arrow-left", "ARROW_RIGHT": "arrow-right", "ARROW_LEFT_RIGHT": "arrow-left-right",
    "ARROW_UP_RIGHT": "arrow-up-right", "ARROW_DOWN_RIGHT": "arrow-down-right", "COPY": "copy", "MAXIMIZE": "maximize-2",
    "MINIMIZE": "minimize-2", "REFRESH": "refresh-cw", "HISTORY": "history", "LIST": "list", "ROWS": "rows-3",
    "COLUMNS": "columns-2", "WRAP_TEXT": "wrap-text", "CIRCLE_DOT": "circle-dot", "CIRCLE_CHECK": "circle-check",
    "CIRCLE_DASHED": "circle-dashed", "CLOCK": "clock", "ELLIPSIS": "ellipsis", "EXTERNAL_LINK": "external-link",
    "EYE_OFF": "eye-off", "MINUS": "minus", "ZOOM_IN": "zoom-in", "GRIP_VERTICAL": "grip-vertical",
    "CLOUD_UPLOAD": "cloud-upload", "APP_WINDOW": "app-window", "GIT_COMMIT": "git-commit-horizontal",
    "FOLDER_GIT": "folder-git-2", "FOLDER_OPEN": "folder-open", "FILE": "file", "FILE_CODE": "file-code",
    "FILE_DIFF": "file-diff", "FILE_IMAGE": "file-image", "FILE_JSON": "file-braces", "FILE_MINUS": "file-minus",
    "FILE_PLUS": "file-plus", "FILE_SYMLINK": "file-symlink", "FILE_TEXT": "file-text",
}

# After the logos, so that every icon before keeps its code.
LUCIDE_LATER = {
    "PLAY": "play", "STOP": "square", "PHONE": "smartphone", "SHARE": "share", "ADD_BOX": "square-plus",
    "UNPLUG": "unplug", "SCROLL_TEXT": "scroll-text", "VIDEO": "video", "MORE": "ellipsis-vertical",
    "LOG_IN": "log-in", "FILTER": "list-filter", "CIRCLE_X": "circle-x", "POWER": "power", "DOWNLOAD": "download",
}

RING = ("circle", 8, 8, 6)
DISC = ("circle", 8, 8, 6.5)
STATUS = {
    "STATUS_PROPOSED": [("stroke", RING, [2.4, 2.3])],
    "STATUS_TODO": [("stroke", RING, None)],
    "STATUS_WORKING": [("stroke", RING, None), ("fill", "M8 4.5a3.5 3.5 0 0 1 0 7Z", None)],
    "STATUS_REVIEW": [("stroke", RING, None), ("fill", "M8 4.5a3.5 3.5 0 1 1-3.5 3.5H8Z", None)],
    "STATUS_BLOCKED": [("fill", DISC, None), ("cut", "M5.25 8h5.5", None)],
    "STATUS_DONE": [("fill", DISC, None), ("cut", "m5.25 8.1 1.8 1.8 3.7-3.7", None)],
    "STATUS_CANCELLED": [("stroke", RING, None), ("stroke", "m4 12 8-8", None)],
}
UNASSIGNED = [
    ("stroke", ("circle", 10, 10, 9), [2.5, 2]), ("stroke", ("circle", 10, 8, 2.75), None),
    ("stroke", "M5 15.5a5.5 5.5 0 0 1 10 0", None),
]


def circle(cx, cy, r):
    return f"M{cx + r} {cy}A{r} {r} 0 1 1 {cx - r} {cy}A{r} {r} 0 1 1 {cx + r} {cy}Z"


def path_of(d):
    if isinstance(d, tuple):
        d = circle(*d[1:])
    path = pathops.Path()
    parse_path(d, path.getPen())
    return path


def stroked(d, width, dash=None):
    path = path_of(d)
    if dash:
        path.stroke(width, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4, dash_array=dash, dash_offset=0)
    else:
        path.stroke(width, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4)
    path.convertConicsToQuads()
    return path


def drawn(steps, width):
    out = pathops.Path()
    for kind, d, dash in steps:
        if kind == "stroke":
            out = pathops.op(out, stroked(d, width, dash), pathops.PathOp.UNION)
        elif kind == "fill":
            out = pathops.op(out, path_of(d), pathops.PathOp.UNION)
        else:
            out = pathops.op(out, stroked(d, width), pathops.PathOp.DIFFERENCE)
    return out


def lucide_shapes(name):
    icons = next(BUN.glob("lucide-react*/node_modules/lucide-react/dist/esm/icons"))
    text = (icons / f"{name}.mjs").read_text("utf8")
    alias = re.search(r"from '\./([a-z0-9-]+)\.mjs'", text)
    if "node:" not in text and alias:
        return lucide_shapes(alias.group(1))
    node = text[text.index("node:"): text.index("__iconData.node")]
    out = []
    for tag, attrs in re.findall(r'\[\s*"(\w+)",\s*(\{[^}]*\})', node):
        a = json.loads(re.sub(r"(\w+):(?= )", r'"\1":', attrs))
        f = {k: float(v) for k, v in a.items() if re.fullmatch(r"-?[\d.]+", str(v))}
        if tag == "path":
            out.append(a["d"])
        elif tag == "circle":
            out.append(circle(f["cx"], f["cy"], f["r"]))
        elif tag == "line":
            out.append(f"M{f['x1']} {f['y1']}L{f['x2']} {f['y2']}")
        elif tag == "polyline":
            pts = a["points"].split()
            out.append("M" + " L".join(p.replace(",", " ") for p in pts) if "," in a["points"]
                       else "M" + " L".join(f"{pts[i]} {pts[i + 1]}" for i in range(0, len(pts), 2)))
        elif tag == "rect":
            x, y, w, h, r = f["x"], f["y"], f["width"], f["height"], f.get("rx", 0)
            out.append(f"M{x + r} {y}H{x + w - r}A{r} {r} 0 0 1 {x + w} {y + r}V{y + h - r}A{r} {r} 0 0 1 {x + w - r} {y + h}"
                       f"H{x + r}A{r} {r} 0 0 1 {x} {y + h - r}V{y + r}A{r} {r} 0 0 1 {x + r} {y}Z")
        else:
            raise SystemExit(f"{name}: unknown shape {tag}")
    return out


def logos():
    source = (HERE.parents[1] / "packages/board/src/components/nf/provider-logo.tsx").read_text("utf8")
    block = source[source.index("const LOGOS"): source.index("} as const satisfies")]
    out = {}
    for key in ["claudeAgent", "openai", "pi", "opencode", "deepseek", "zai"]:
        body = block[block.index(f"  {key}: {{"):]
        end = body.find("\n  },\n")
        body = body[:end]
        box = [float(v) for v in re.search(r'viewBox: "([^"]+)"', body).group(1).split()]
        paths = re.findall(r'd: "([^"]+)"', body)
        even = "evenodd" in body
        name = "LOGO_" + {"claudeAgent": "CLAUDE"}.get(key, key.upper())
        if key == "opencode":
            out["LOGO_OPENCODE_INNER"] = (box, paths[:1], False)
            out[name] = (box, paths[1:], True)
        else:
            out[name] = (box, paths, even)
    return out


def glyph(path, box, even=False):
    x, y, w, h = box
    scale = UPM / max(w, h)
    dx = (UPM - w * scale) / 2 - x * scale
    dy = UPM - (UPM - h * scale) / 2 + y * scale
    path.fillType = pathops.FillType.EVEN_ODD if even else pathops.FillType.WINDING
    path.simplify(fix_winding=True, keep_starting_points=False)
    pen = TTGlyphPen(None)
    path.draw(TransformPen(Cu2QuPen(pen, 0.6, reverse_direction=False), (scale, 0, 0, -scale, dx, dy)))
    return pen.glyph()


def lucide(name):
    path = pathops.Path()
    for d in lucide_shapes(name):
        path = pathops.op(path, stroked(d, 2), pathops.PathOp.UNION)
    return glyph(path, (0, 0, 24, 24))


def build_icons():
    glyphs = {}
    glyphs |= {const: lucide(name) for const, name in LUCIDE.items()}
    for const, steps in STATUS.items():
        glyphs[const] = glyph(drawn(steps, 1.5), (0, 0, 16, 16))
    glyphs["UNASSIGNED"] = glyph(drawn(UNASSIGNED, 1.25), (0, 0, 20, 20))
    for const, (box, paths, even) in logos().items():
        path = pathops.Path()
        for d in paths:
            parse_path(d, path.getPen())
        glyphs[const] = glyph(path, box, even)
    glyphs |= {const: lucide(name) for const, name in LUCIDE_LATER.items()}

    vertical = TTFont(FONTS / "geist-600.ttf")
    cmap, source = vertical.getBestCmap(), vertical.getGlyphSet()
    turned = {}
    for ch in sorted(set("ProposedTodoWorkingReviewBlockedDoneCancelled ")):
        pen = TTGlyphPen(None)
        k = UPM / 1000
        shape = DecomposingRecordingPen(source)
        source[cmap[ord(ch)]].draw(shape)
        shape.replay(TransformPen(pen, (0, -k, k, 0, 130, UPM)))
        turned[ch] = pen.glyph()

    order = [".notdef"] + list(glyphs) + [f"v{ord(c)}" for c in turned]
    table = {".notdef": TTGlyphPen(None).glyph(), **glyphs, **{f"v{ord(c)}": g for c, g in turned.items()}}
    codes = {0xE000 + i: name for i, name in enumerate(glyphs)}
    codes |= {0xF000 + ord(c): f"v{ord(c)}" for c in turned}
    fb = FontBuilder(UPM, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap(codes)
    fb.setupGlyf(table)
    fb.setupHorizontalMetrics({n: (UPM, table[n].xMin if hasattr(table[n], "xMin") else 0) for n in order})
    fb.setupHorizontalHeader(ascent=UPM, descent=0)
    fb.setupNameTable({"familyName": "NF Icons", "styleName": "Regular", "psName": "NFIcons-Regular"})
    fb.setupOS2(sTypoAscender=UPM, sTypoDescender=0, sTypoLineGap=0, usWinAscent=UPM, usWinDescent=0, sCapHeight=UPM, sxHeight=UPM // 2, fsSelection=0x80 | 0x40, version=4)
    fb.setupPost()
    fb.font["head"].created = fb.font["head"].modified = 0
    fb.save(FONTS / "nf-icons.ttf")
    lines = [f'pub const {n}: str = "\\u{{{0xE000 + i:X}}}"' for i, n in enumerate(glyphs)]
    (LOOK / "icons.blood").write_text("namespace nf.page.icon\n\n" + "\n".join(lines) + "\n", "utf8", newline="\n")
    return len(glyphs)


def pair_adjustments(font):
    names = list(dict.fromkeys(font.getBestCmap().values()))
    pairs = {}
    for lookup in font["GPOS"].table.LookupList.Lookup:
        for sub in lookup.SubTable:
            if sub.LookupType == 9:
                sub = sub.ExtSubTable
            if sub.LookupType != 2:
                continue
            for i, a in enumerate(sub.Coverage.glyphs):
                if sub.Format == 1:
                    for r in sub.PairSet[i].PairValueRecord:
                        pairs.setdefault((a, r.SecondGlyph), getattr(r.Value1, "XAdvance", 0) or 0)
                else:
                    row = sub.Class1Record[sub.ClassDef1.classDefs.get(a, 0)].Class2Record
                    for b in names:
                        pairs.setdefault((a, b), getattr(row[sub.ClassDef2.classDefs.get(b, 0)].Value1, "XAdvance", 0) or 0)
    return pairs


def build_text():
    base = next(BUN.glob("@fontsource-variable+geist@*")) / "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"
    mono = next(BUN.glob("@fontsource-variable+geist-mono@*")) / "node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2"
    fonts = []
    for weight in WEIGHTS:
        font = instancer.instantiateVariableFont(TTFont(base, recalcTimestamp=False), {"wght": weight})
        font.flavor = None
        name = f"Geist {weight}"
        for record in font["name"].names:
            if record.nameID in (1, 4, 16):
                record.string = name
        font["OS/2"].usWeightClass = weight
        font.save(FONTS / f"geist-{weight}.ttf")
        fonts.append(font)
    code = instancer.instantiateVariableFont(TTFont(mono, recalcTimestamp=False), {"wght": 400})
    code.flavor = None
    for table in code["cmap"].tables:
        table.cmap[9] = table.cmap[32]
    code.save(FONTS / "geist-mono-400.ttf")

    chars = sorted(c for c in fonts[0].getBestCmap() if c >= 32 and not 0x300 <= c <= 0x36F)
    advances, kerning = [], []
    for font in fonts:
        cmap = font.getBestCmap()
        advances.append([font["hmtx"][cmap[c]][0] for c in chars])
        pairs = pair_adjustments(font)
        kerning.append({(a, b): pairs.get((cmap[a], cmap[b]), 0) for a in chars for b in chars})
    rows = {c: tuple(k[(c, b)] for k in kerning for b in chars) for c in chars}
    cols = {c: tuple(k[(a, c)] for k in kerning for a in chars) for c in chars}
    row_ids, col_ids = {}, {}
    left = [row_ids.setdefault(rows[c], len(row_ids)) for c in chars]
    right = [col_ids.setdefault(cols[c], len(col_ids)) for c in chars]
    row_char = {i: c for c, i in reversed(list(zip(chars, left)))}
    col_char = {i: c for c, i in reversed(list(zip(chars, right)))}
    cells = [k[(row_char[r], col_char[c])] for k in kerning for r in range(len(row_ids)) for c in range(len(col_ids))]

    def array(name, kind, values):
        body = ",\n    ".join(", ".join(f"{v}{kind}" for v in values[i:i + 24]) for i in range(0, len(values), 24))
        return f"const {name}: [{kind}; {len(values)}] = [\n    {body},\n]\n"

    text = "namespace nf.page.metrics\n\n" + "\n".join([
        f"const KERN_ROWS: u64 = {len(row_ids)}u64\nconst KERN_COLS: u64 = {len(col_ids)}u64\n",
        array("CHARS", "u32", chars), array("KERN_LEFT", "u8", left), array("KERN_RIGHT", "u8", right),
        array("ADVANCES", "u16", [v for a in advances for v in a]), array("KERNING", "i16", cells),
    ])
    (LOOK / "metrics_data.blood").write_text(text, "utf8", newline="\n")
    print(len(chars), "characters,", len(row_ids), "x", len(col_ids), "kerning classes")


FONTS.mkdir(exist_ok=True)
LOOK.mkdir(exist_ok=True)
build_text()
print(build_icons(), "icons")
