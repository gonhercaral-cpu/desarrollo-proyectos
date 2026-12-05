"""Active Classroom Studio: inspect and edit plain PPTX shapes (OOXML, stdlib only).

Compatible elements are top-level, visible, uniquely identified shapes with a
direct ``a:xfrm`` (off + ext): flat text boxes (no fields, no groups) and
pictures. Text of a flat text box is editable even with several runs and
paragraphs: the new text is aligned with the old one and every kept character
keeps the run (style, language, hyperlink) it came from. Style fields still need
exactly one run. Any other visible top-level object (groups, tables,
placeholders, connectors, rotated shapes...) is listed with ``removeOnly`` and
can only be removed (``removeElement``), animated or not.
Edits are applied to a new ZIP; the source is never modified and every other
member (media included) is copied byte for byte with the existing ZIP helpers.
"""
from collections import Counter
from copy import deepcopy
from difflib import SequenceMatcher
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
import posixpath
import subprocess
import re
import zipfile
from xml.etree import ElementTree as ET
from builds import CT, PKG, MAX_SLIDE_EMU, NS, P, A, R, read_part, serialize_part, slide_parts
from converter import validate_office
from gifs import clone_zipinfo, copy_member

MAX_EDITS = 100
MAX_VISIBLE_ELEMENTS = 300
MAX_TEXT_CHARS = 10000
MIN_FONT_SIZE = 100  # centipoints (1 pt)
MAX_FONT_SIZE = 10000  # centipoints (100 pt)
MAX_FONT_FAMILY_CHARS = 120
MIN_LINE_SPACING = 50  # percent
MAX_LINE_SPACING = 300  # percent
STYLE_FIELDS = {"color", "fontFamily", "alignment", "lineSpacing"}
IMAGE_FIELDS = {"addImage", "removeImage", "mediaId"}
GEOMETRY_FIELDS = {"x", "y", "width", "height"}
EDIT_FIELDS = {"slideIndex", "id", "text", "fontSize", "joinLines", "removeElement"} | GEOMETRY_FIELDS | IMAGE_FIELDS | STYLE_FIELDS
CHANGE_FIELDS = EDIT_FIELDS - {"slideIndex", "id"}
HEX_COLOR = re.compile(r"#[0-9a-fA-F]{6}")
ALIGNMENTS = {"left": "l", "center": "ctr", "right": "r", "justify": "just"}
ALIGNMENT_NAMES = {value: name for name, value in ALIGNMENTS.items()}
TEXT_BODY_CHILDREN = {f"{{{A}}}bodyPr", f"{{{A}}}lstStyle", f"{{{A}}}p"}
PARAGRAPH_CHILDREN = {f"{{{A}}}pPr", f"{{{A}}}r", f"{{{A}}}br", f"{{{A}}}endParaRPr"}
ILLEGAL_TEXT = re.compile("[\x00-\x1f\x7f-\x9f\ud800-\udfff￾￿]")
ILLEGAL_TEXT_BODY = re.compile("[\x00-\x09\x0b-\x1f\x7f-\x9f\ud800-\udfff￾￿]")  # a text may hold \n (paragraph breaks)
MAX_TEXT_RUNS = 200
MAX_REMOVABLE_TEXT = 200
EFFECT_NODES = {"clickEffect", "withEffect", "afterEffect"}


def _p(tag):
    return f"{{{P}}}{tag}"


def _a(tag):
    return f"{{{A}}}{tag}"


FILL_TAGS = {_a(name) for name in ("noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill")}
AFTER_FILL = {_a(name) for name in ("effectLst", "effectDag", "highlight", "uLnTx", "uLn", "uFillTx", "uFill", "latin", "ea", "cs", "sym", "hlinkClick", "hlinkMouseOver", "rtl", "extLst")}
AFTER_LATIN = {_a(name) for name in ("ea", "cs", "sym", "hlinkClick", "hlinkMouseOver", "rtl", "extLst")}


def _is_int(value):
    return type(value) is int


def _integer(value):
    return int(value) if isinstance(value, str) and re.fullmatch(r"-?\d{1,12}", value) else None


def _parse(raw):
    # Untrusted XML: refuse any DTD/entity declaration before parsing.
    if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
        raise ValueError("invalid-office-file")
    return ET.fromstring(raw)


def parse_studio_edits(value):
    """Validate the optional ``studioEdits`` request field; None when absent."""
    if value is None:
        return None
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_EDITS:
        raise ValueError("invalid-studio-edits")
    seen, edits = set(), []
    for item in value:
        if not isinstance(item, dict) or not set(item) <= EDIT_FIELDS or not set(item) & CHANGE_FIELDS:
            raise ValueError("invalid-studio-edits")
        index, shape_id = item.get("slideIndex"), item.get("id")
        if not _is_int(index) or not 0 <= index < 10000 or not isinstance(shape_id, str) or not re.fullmatch(r"\d{1,10}", shape_id):
            raise ValueError("invalid-studio-edits")
        if (index, shape_id) in seen:
            raise ValueError("invalid-studio-edits")
        seen.add((index, shape_id))
        for field in ("x", "y"):
            if field in item and (not _is_int(item[field]) or abs(item[field]) > MAX_SLIDE_EMU):
                raise ValueError("invalid-studio-edits")
        for field in ("width", "height"):
            if field in item and (not _is_int(item[field]) or not 1 <= item[field] <= MAX_SLIDE_EMU):
                raise ValueError("invalid-studio-edits")
        if "text" in item and (not isinstance(item["text"], str) or len(item["text"]) > MAX_TEXT_CHARS or ILLEGAL_TEXT_BODY.search(item["text"])):
            raise ValueError("invalid-studio-edits")
        if "fontSize" in item and (not _is_int(item["fontSize"]) or not MIN_FONT_SIZE <= item["fontSize"] <= MAX_FONT_SIZE):
            raise ValueError("invalid-studio-edits")
        if "color" in item and (not isinstance(item["color"], str) or not HEX_COLOR.fullmatch(item["color"])):
            raise ValueError("invalid-studio-edits")
        if "fontFamily" in item and (not isinstance(item["fontFamily"], str) or not item["fontFamily"].strip() or item["fontFamily"] != item["fontFamily"].strip()
                                     or len(item["fontFamily"]) > MAX_FONT_FAMILY_CHARS or ILLEGAL_TEXT.search(item["fontFamily"])):
            raise ValueError("invalid-studio-edits")
        if "alignment" in item and (not isinstance(item["alignment"], str) or item["alignment"] not in ALIGNMENTS):
            raise ValueError("invalid-studio-edits")
        if "lineSpacing" in item and (not _is_int(item["lineSpacing"]) or not MIN_LINE_SPACING <= item["lineSpacing"] <= MAX_LINE_SPACING):
            raise ValueError("invalid-studio-edits")
        if "joinLines" in item and item["joinLines"] is not True:
            raise ValueError("invalid-studio-edits")
        if any(field in item and item[field] is not True for field in ("addImage", "removeImage", "removeElement")):
            raise ValueError("invalid-studio-edits")
        if "mediaId" in item and (not isinstance(item["mediaId"], str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,200}", item["mediaId"])
                                  or set(item) - {"slideIndex", "id", "mediaId", "addImage"} - GEOMETRY_FIELDS):
            raise ValueError("invalid-studio-edits")
        if (item.get("removeImage") or item.get("removeElement")) and len(item) != 3:
            raise ValueError("invalid-studio-edits")
        if item.get("addImage") and ("mediaId" not in item or not GEOMETRY_FIELDS <= set(item) or not 0 < int(shape_id) <= 4294967295):
            raise ValueError("invalid-studio-edits")
        edits.append(dict(item))
    return edits


def _slide_size(archive):
    size = _parse(read_part(archive, "ppt/presentation.xml")).find("p:sldSz", NS)
    width, height = (_integer(size.get("cx")), _integer(size.get("cy"))) if size is not None else (None, None)
    if not width or not height or not 0 < width <= MAX_SLIDE_EMU or not 0 < height <= MAX_SLIDE_EMU:
        raise ValueError("invalid-office-file")
    return width, height


def _xfrm(shape):
    xfrm = shape.find("p:spPr/a:xfrm", NS)
    if xfrm is None or xfrm.get("rot", "0") != "0" or any(xfrm.get(key) in {"1", "true"} for key in ("flipH", "flipV")):
        return None
    off, ext = xfrm.find("a:off", NS), xfrm.find("a:ext", NS)
    if off is None or ext is None:
        return None
    values = [_integer(off.get("x")), _integer(off.get("y")), _integer(ext.get("cx")), _integer(ext.get("cy"))]
    if None in values or values[2] <= 0 or values[3] <= 0:
        return None
    return off, ext, values


def _text_info(shape, geometry_only=False):
    """Return (text, editable run or None, explicit font size or None), or None if not a flat text box."""
    properties = shape.find("p:nvSpPr/p:cNvSpPr", NS)
    body = shape.find("p:txBody", NS)
    if properties is None or body is None or shape.find("p:nvSpPr/p:nvPr/p:ph", NS) is not None:
        return None
    if not geometry_only and properties.get("txBox") not in {"1", "true"}:
        return None
    if any(child.tag not in TEXT_BODY_CHILDREN for child in body):
        return None
    paragraphs, runs, breaks = [], [], 0
    for paragraph in body.findall("a:p", NS):
        if any(child.tag not in PARAGRAPH_CHILDREN for child in paragraph):
            return None
        pieces = []
        for child in paragraph:
            if child.tag == _a("r"):
                texts = child.findall("a:t", NS)
                if len(texts) != 1 or any(item.tag not in {_a("rPr"), _a("t")} for item in child):
                    return None
                runs.append(child)
                pieces.append(texts[0].text or "")
            elif child.tag == _a("br"):
                breaks += 1
                pieces.append("\n")
        paragraphs.append("".join(pieces))
    text = "\n".join(paragraphs)
    run = runs[0] if not geometry_only and len(runs) == 1 and len(paragraphs) == 1 and not breaks else None
    size = None
    if run is not None:
        properties = run.find("a:rPr", NS)
        value = _integer(properties.get("sz")) if properties is not None else None
        if value is not None and MIN_FONT_SIZE <= value <= MAX_FONT_SIZE:
            size = value
    return text, run, size


@lru_cache(maxsize=1)
def _installed_font_families():
    try:
        fonts = subprocess.run(
            ["fc-list", "--format=%{family}\n"], check=True, capture_output=True,
            text=True, timeout=5,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    return {name.strip().casefold() for row in fonts.splitlines() for name in row.split(",") if name.strip()}


def _explicit_font(shape, run):
    latin = run.find("a:rPr/a:latin", NS) if run is not None else None
    family = latin.get("typeface", "") if latin is not None else ""
    if not family or family.startswith("+") or len(family) > 120:
        return {}
    installed = _installed_font_families()
    result = {"fontFamily": family}
    if installed is not None:
        result["fontAvailable"] = family.casefold() in installed
    body = shape.find("p:txBody/a:bodyPr", NS)
    if body is not None:
        result["textInsetX"] = sum(_integer(body.get(key, "91440")) or 0 for key in ("lIns", "rIns"))
    return result


def _fill_editable(run):
    """A solid or absent fill can be replaced; gradients, patterns, pictures, noFill and hyperlinks are kept."""
    properties = run.find("a:rPr", NS)
    if properties is None:
        return True
    if properties.find("a:hlinkClick", NS) is not None or properties.find("a:hlinkMouseOver", NS) is not None:
        return False
    fills = [child for child in properties if child.tag in FILL_TAGS]
    return not fills or (len(fills) == 1 and fills[0].tag == _a("solidFill"))


def _run_color(run):
    """Explicit plain sRGB colour as ``#RRGGBB``; None for theme, system or transformed colours."""
    fill = run.find("a:rPr/a:solidFill", NS)
    colors = list(fill) if fill is not None else []
    if len(colors) == 1 and colors[0].tag == _a("srgbClr") and not len(colors[0]) and HEX_COLOR.fullmatch("#" + colors[0].get("val", "")):
        return "#" + colors[0].get("val").upper()
    return None


def _alignment_state(shape):
    """(editable, explicit name or None) of the only paragraph's ``algn``."""
    properties = shape.find("p:txBody/a:p/a:pPr", NS)
    value = properties.get("algn") if properties is not None else None
    if value is None:
        return True, None
    return value in ALIGNMENT_NAMES, ALIGNMENT_NAMES.get(value)


def _spacing_state(shape):
    """(editable, exact percentage or None) of the only paragraph's proportional line spacing."""
    spacing = shape.find("p:txBody/a:p/a:pPr/a:lnSpc", NS)
    if spacing is None:
        return True, None
    percent = spacing.find("a:spcPct", NS)
    value = _integer(percent.get("val")) if percent is not None else None
    if len(spacing) != 1 or value is None:
        return False, None
    exact = value // 1000 if value % 1000 == 0 and MIN_LINE_SPACING <= value // 1000 <= MAX_LINE_SPACING else None
    return True, exact


def _style_props(shape, run):
    result = {}
    properties = run.find("a:rPr", NS)
    if properties is not None:
        for attr, field in (("b", "bold"), ("i", "italic")):
            if properties.get(attr) in {"1", "true"}:
                result[field] = True
    body = shape.find("p:txBody/a:bodyPr", NS)
    if body is not None:
        for attr, field in (("lIns", "insetLeft"), ("rIns", "insetRight"), ("tIns", "insetTop"), ("bIns", "insetBottom")):
            inset = _integer(body.get(attr))
            if inset is not None and 0 <= inset <= MAX_SLIDE_EMU:
                result[field] = inset
        anchor = {"ctr": "center", "b": "end"}.get(body.get("anchor"))
        if anchor:
            result["verticalAlign"] = anchor
    color = _run_color(run) if _fill_editable(run) else None
    if color:
        result["color"] = color
    alignable, alignment = _alignment_state(shape)
    if alignable and alignment:
        result["alignment"] = alignment
    spaceable, spacing = _spacing_state(shape)
    if spaceable and spacing:
        result["lineSpacing"] = spacing
    return result


def _run_summary(run):
    """Public description of one run, with the style fields Studio already exposes."""
    item = {"text": run.find("a:t", NS).text or ""}
    properties = run.find("a:rPr", NS)
    size = _integer(properties.get("sz")) if properties is not None else None
    if size is not None and MIN_FONT_SIZE <= size <= MAX_FONT_SIZE:
        item["fontSize"] = size
    owner = ET.Element(_p("sp"))
    item.update({key: value for key, value in _style_props(owner, run).items() if key in {"bold", "italic", "color"}})
    item.update({key: value for key, value in _explicit_font(owner, run).items() if key == "fontFamily"})
    return item


def _text_runs(shape):
    """Runs of a flat text box in reading order (None without any run); line and
    paragraph breaks appear as ``{"text": "\\n"}`` so the texts concatenate to ``text``."""
    paragraphs = shape.findall("p:txBody/a:p", NS)
    if not any(child.tag == _a("r") for paragraph in paragraphs for child in paragraph):
        return None
    runs = []
    for number, paragraph in enumerate(paragraphs):
        for child in paragraph:
            if child.tag == _a("r"):
                runs.append(_run_summary(child))
            elif child.tag == _a("br"):
                runs.append({"text": "\n"})
        if number < len(paragraphs) - 1:
            runs.append({"text": "\n"})
    return runs


def _elements(root):
    """Compatible shapes of one slide: [(public dict, xfrm parts, run or None)]."""
    tree = root.find("p:cSld/p:spTree", NS)
    if tree is None:
        return []
    ids = Counter(item.get("id") for item in root.iter(_p("cNvPr")))
    found = []
    for shape in tree:
        flat = False
        if shape.tag == _p("sp"):
            cnv, text = shape.find("p:nvSpPr/p:cNvPr", NS), _text_info(shape)
            flat = text is not None
            if text is None:
                if shape.find("p:spPr/a:prstGeom", NS) is None or shape.find("p:nvSpPr/p:nvPr/p:ph", NS) is not None or shape.find("p:nvSpPr/p:cNvSpPr", NS) is None:
                    continue
                if shape.find("p:txBody/a:p/a:fld", NS) is not None:
                    continue
                text = _text_info(shape, geometry_only=True) or ("", None, None)
        elif shape.tag == _p("pic"):
            cnv, text = shape.find("p:nvPicPr/p:cNvPr", NS), ("", None, None)
            blip = shape.find("p:blipFill/a:blip", NS)
            if blip is None or not blip.get(f"{{{R}}}embed"):
                continue
        else:
            continue
        box = _xfrm(shape)
        shape_id = cnv.get("id") if cnv is not None else None
        if box is None or not shape_id or not re.fullmatch(r"\d{1,10}", shape_id) or ids[shape_id] != 1 or cnv.get("hidden") in {"1", "true"}:
            continue
        off, ext, (x, y, width, height) = box
        item = {"id": shape_id, "x": x, "y": y, "width": width, "height": height, "text": text[0], "editable": text[1] is not None}
        runs = _text_runs(shape) if flat and text[1] is None else None
        if runs:
            # Several runs or paragraphs: the text stays editable and every kept character keeps its run.
            item["editable"] = True
            if len(runs) <= MAX_TEXT_RUNS:
                item["textRuns"] = runs
        if text[1] is not None and text[2] is not None:
            item["fontSize"] = text[2]
        if text[1] is not None:
            item.update(_style_props(shape, text[1]))
        if "\n" in text[0] and _joinable_paragraph(shape) is not None:
            item["canJoinLines"] = True
        if shape.tag == _p("sp") and not text[0] and text[1] is None:
            item["shape"] = True
        if shape.tag == _p("pic"):
            item["image"] = True
            if _timing_targets(root, shape_id):
                item["hasReveal"] = True
        found.append((item, (off, ext), text[1], shape))
    return found


REMOVABLE_KINDS = {"sp": "shape", "pic": "picture", "grpSp": "group", "cxnSp": "connector", "graphicFrame": "object"}


def _raw_box(child):
    """Offset/size of any drawing object, ignoring rotation and flips (EMU); None when absent or invalid."""
    for path in ("p:spPr/a:xfrm", "p:grpSpPr/a:xfrm", "p:xfrm"):
        xfrm = child.find(path, NS)
        off, ext = (xfrm.find("a:off", NS), xfrm.find("a:ext", NS)) if xfrm is not None else (None, None)
        if off is None or ext is None:
            continue
        x, y, width, height = _integer(off.get("x")), _integer(off.get("y")), _integer(ext.get("cx")), _integer(ext.get("cy"))
        if None not in (x, y, width, height) and abs(x) <= MAX_SLIDE_EMU and abs(y) <= MAX_SLIDE_EMU and 0 < width <= MAX_SLIDE_EMU and 0 < height <= MAX_SLIDE_EMU:
            return x, y, width, height
    return None


def _inherited_box(archive, part, child):
    """Geometry a placeholder inherits from its layout, then its master."""
    placeholder = child.find("p:nvSpPr/p:nvPr/p:ph", NS)
    if placeholder is None:
        return None
    names, current = set(archive.namelist()), part
    for kind in ("slideLayout", "slideMaster"):
        rels_path = posixpath.join(posixpath.dirname(current), "_rels", posixpath.basename(current) + ".rels")
        if rels_path not in names:
            return None
        target = next((node.get("Target") for node in _parse(read_part(archive, rels_path)) if node.get("Type", "").endswith("/" + kind) and node.get("TargetMode") != "External"), None)
        if not target:
            return None
        current = posixpath.normpath(target.lstrip("/") if target.startswith("/") else posixpath.join(posixpath.dirname(current), target))
        if current not in names:
            return None
        holders = [(sp, sp.find("p:nvSpPr/p:nvPr/p:ph", NS)) for sp in _parse(read_part(archive, current)).iter(_p("sp"))]
        holders = [(sp, ph) for sp, ph in holders if ph is not None]
        title = {"ctrTitle": "title"}
        kind_of = lambda ph: title.get(ph.get("type"), ph.get("type") or "body")
        for matches in (lambda ph: placeholder.get("idx") is not None and ph.get("idx") == placeholder.get("idx"),
                        lambda ph: kind_of(ph) == kind_of(placeholder) or (kind_of(placeholder) in {"obj", "body"} and kind_of(ph) in {"obj", "body"})):
            for sp, ph in holders:
                box = _raw_box(sp) if matches(ph) else None
                if box:
                    return box
    return None


def _removable_objects(archive, part, root):
    """Visible top-level objects Studio can only remove, keyed by element identity."""
    tree = root.find("p:cSld/p:spTree", NS)
    if tree is None:
        return {}
    ids = Counter(item.get("id") for item in root.iter(_p("cNvPr")))
    result = {}
    for child in tree:
        name = child.tag.rpartition("}")[2] if child.tag.startswith("{" + P + "}") else ""
        cnv = child.find("*/p:cNvPr", NS) if name in REMOVABLE_KINDS else None
        shape_id = cnv.get("id") if cnv is not None else None
        if not shape_id or not re.fullmatch(r"\d{1,10}", shape_id) or ids[shape_id] != 1 or cnv.get("hidden") in {"1", "true"}:
            continue
        box = _raw_box(child) or _inherited_box(archive, part, child)
        if box is None:
            continue
        paragraphs = ["".join(text.text or "" for text in paragraph.iter(_a("t"))) for paragraph in child.iter(_a("p"))]
        item = {"id": shape_id, "x": box[0], "y": box[1], "width": box[2], "height": box[3], "text": "\n".join(paragraphs)[:MAX_REMOVABLE_TEXT],
                "editable": False, "removeOnly": True, "kind": REMOVABLE_KINDS[name]}
        if any(_timing_targets(root, nested.get("id")) for nested in child.iter(_p("cNvPr"))):
            item["hasReveal"] = True
        result[id(child)] = item
    return result


def _timing_targets(root, shape_id):
    timing = root.find("p:timing", NS)
    return timing is not None and any(node.get("spid") == shape_id for node in timing.iter(_p("spTgt")))


def _joinable_paragraph(shape):
    paragraphs = shape.findall("p:txBody/a:p", NS)
    if len(paragraphs) != 1:
        return None
    paragraph = paragraphs[0]
    if paragraph.find("a:br", NS) is None or not all(child.tag in PARAGRAPH_CHILDREN for child in paragraph):
        return None
    return paragraph


def _live_text_style(shape):
    paragraph = shape.find("p:txBody/a:p", NS)
    if paragraph is None:
        return {}
    run = paragraph.find("a:r", NS)
    if run is None:
        return {}
    style = {**_style_props(shape, run), **_explicit_font(shape, run)}
    for path in ("a:r/a:rPr", "a:pPr/a:defRPr", "a:endParaRPr"):
        props = paragraph.find(path, NS)
        size = _integer(props.get("sz")) if props is not None else None
        if size is not None and MIN_FONT_SIZE <= size <= MAX_FONT_SIZE:
            style["fontSize"] = size
            break
    return style


def inspect_slide(source, slide_index):
    """Return {width, height, elements} (EMU) for the 0-based ``slide_index``."""
    if not _is_int(slide_index) or slide_index < 0:
        raise ValueError("invalid-studio-edits")
    validate_office(source, "pptx")
    with zipfile.ZipFile(source) as archive:
        width, height = _slide_size(archive)
        parts = slide_parts(archive)
        if slide_index >= len(parts):
            raise ValueError("invalid-studio-edits")
        root = _parse(read_part(archive, parts[slide_index]))
        removable = _removable_objects(archive, parts[slide_index], root)
    compatible = {id(entry[3]): entry for entry in _elements(root)}
    tree = root.find("p:cSld/p:spTree", NS)
    elements = []
    for child in tree if tree is not None else []:
        if id(child) in compatible:
            elements.append(compatible[id(child)])
        elif id(child) in removable:
            elements.append((removable[id(child)], None, None, child))
    response = []
    remaining_text = 48000
    for item, _box, run, shape in elements[:MAX_VISIBLE_ELEMENTS]:
        if item.get("removeOnly"):
            response.append(item)
            continue
        limit = min(remaining_text, 3000)
        if len(item["text"]) > limit:
            item["text"] = item["text"][:limit]
            item["editable"] = False
            run = None
            for key in ("fontSize", "textRuns", *STYLE_FIELDS):
                item.pop(key, None)
        elif item["text"] and not item.get("fontSize"):
            item["liveTextStyle"] = _live_text_style(shape)
        remaining_text -= len(item["text"])
        response.append({**item, **_explicit_font(shape, run)})
    return {"width": width, "height": height, "elements": response, "truncated": len(elements) > MAX_VISIBLE_ELEMENTS}


def _run_properties(run):
    properties = run.find("a:rPr", NS)
    if properties is None:
        properties = ET.Element(_a("rPr"))
        run.insert(0, properties)
    return properties


def _paragraph_properties(shape):
    paragraph = shape.find("p:txBody/a:p", NS)
    properties = paragraph.find("a:pPr", NS)
    if properties is None:
        properties = ET.Element(_a("pPr"))
        paragraph.insert(0, properties)
    return properties


def _insert_before(parent, child, successors):
    """Insert following the schema order: before the first sibling that must come later."""
    for index, existing in enumerate(parent):
        if existing.tag in successors:
            parent.insert(index, child)
            return
    parent.append(child)


def _set_color(properties, color):
    fill = ET.Element(_a("solidFill"))
    value = ET.SubElement(fill, _a("srgbClr"), val=color[1:].upper())
    old = properties.find("a:solidFill", NS)
    if old is None:
        _insert_before(properties, fill, AFTER_FILL)
        return
    for previous in old:  # keep transparency of the colour being replaced
        value.extend(child for child in previous if child.tag == _a("alpha"))
    properties.insert(list(properties).index(old), fill)
    properties.remove(old)


def _set_font_family(properties, family):
    latin = properties.find("a:latin", NS)
    if latin is None:
        latin = ET.Element(_a("latin"))
        _insert_before(properties, latin, AFTER_LATIN)
    for stale in ("panose", "pitchFamily", "charset"):  # describe the previous typeface
        latin.attrib.pop(stale, None)
    latin.set("typeface", family)


def _text_tokens(shape):
    """One token per character: (char, kind, source element, source paragraph).
    kind is "t" (run text), "br" (line break) or "p" (paragraph end)."""
    tokens = []
    paragraphs = shape.findall("p:txBody/a:p", NS)
    for number, paragraph in enumerate(paragraphs):
        for child in paragraph:
            if child.tag == _a("r"):
                tokens.extend((char, "t", child, paragraph) for char in child.find("a:t", NS).text or "")
            elif child.tag == _a("br"):
                tokens.append(("\n", "br", child, paragraph))
        if number < len(paragraphs) - 1:
            tokens.append(("\n", "p", None, paragraph))
    return tokens


def _set_text(shape, text):
    """Replace the text of a flat text box keeping, for every character that
    survives, the run (style, language, hyperlink) and paragraph it belongs to.
    New characters take the run of their neighbour; new line feeds split paragraphs."""
    old = _text_tokens(shape)
    if not any(token[1] == "t" for token in old):
        raise ValueError("studio-edit-unsupported")

    def anchor(position):
        """Run/paragraph new text inherits at an old position: previous character, else next, else any."""
        for index in (position - 1, position):
            if 0 <= index < len(old) and old[index][1] == "t":
                return old[index][2], old[index][3]
        near = next((token for token in old if token[1] == "t"), None)
        return near[2], near[3]

    matcher = SequenceMatcher(None, "".join(token[0] for token in old), text, autojunk=False)
    tokens = []
    for op, a0, a1, b0, b1 in matcher.get_opcodes():
        if op == "equal":
            tokens.extend(old[a0:a1])
        elif op != "delete":
            replaced = next((token for token in old[a0:a1] if token[1] == "t"), None)
            run, paragraph = (replaced[2], replaced[3]) if replaced else anchor(a0)
            tokens.extend((char, "p" if char == "\n" else "t", None if char == "\n" else run, paragraph) for char in text[b0:b1])
    body = shape.find("p:txBody", NS)
    sources = body.findall("a:p", NS)
    for paragraph in sources:
        body.remove(paragraph)
    groups, current = [], {"source": None, "items": []}
    for token in tokens:
        current["source"] = current["source"] if current["source"] is not None else token[3]
        if token[1] == "p":
            groups.append(current)
            current = {"source": None, "items": []}
        else:
            current["items"].append(token)
    groups.append(current)
    for group in groups:
        source = group["source"] if group["source"] is not None else sources[-1]
        paragraph = ET.SubElement(body, _a("p"))
        properties = source.find("a:pPr", NS)
        if properties is not None:
            paragraph.append(deepcopy(properties))
        previous = None
        for char, kind, element, _owner in group["items"]:
            if kind == "br":
                paragraph.append(deepcopy(element))
                previous = None
            elif previous is not None and previous[0] is element:
                previous[1].text += char
            else:
                clone = deepcopy(element)
                clone.find("a:t", NS).text = char
                paragraph.append(clone)
                previous = (element, clone.find("a:t", NS))
        end = source.find("a:endParaRPr", NS)
        if end is not None:
            paragraph.append(deepcopy(end))
    if next(body.iter(_a("r")), None) is None:  # fully cleared: keep an empty run so the style survives
        first = next(token for token in old if token[1] == "t")[2]
        emptied = deepcopy(first)
        emptied.find("a:t", NS).text = ""
        first_paragraph = body.find("a:p", NS)
        first_paragraph.insert(len(first_paragraph.findall("a:pPr", NS)), emptied)


def _remove_timing(root, ids):
    """Drop every animation step that targets one of ``ids`` and keep the rest of the timeline valid."""
    timing = root.find("p:timing", NS)
    if timing is None:
        return
    parents = {child: parent for parent in timing.iter() for child in parent}

    def enclosing(node, test):
        while node in parents:
            node = parents[node]
            if test(node):
                return node
        return None

    targets = [node for node in timing.iter(_p("spTgt")) if node.get("spid") in ids]
    effects = {}
    for target in targets:
        effect = enclosing(target, lambda item: item.tag == _p("cTn") and item.get("nodeType") in EFFECT_NODES)
        step = parents.get(effect)
        if step is None or step not in parents or step.tag != _p("par"):
            # Removing an object trigger would also change timing on other objects.
            raise ValueError("studio-timing-conflict")
        effects.setdefault(effect, []).append(target)

    for effect, removed_targets in effects.items():
        kept_targets = [target for target in effect.iter(_p("spTgt")) if target.get("spid") not in ids]
        if not kept_targets:
            step = parents[effect]
            parents[step].remove(step)
            continue
        # A grouped effect may apply to several objects. Remove only a behavior
        # whose targets are all removed, keeping the other behaviors and the click.
        behaviors = set()
        for target in removed_targets:
            behavior = enclosing(target, lambda node: parents.get(node) is not None and parents[node].tag == _p("childTnLst"))
            if behavior is None or any(item.get("spid") not in ids for item in behavior.iter(_p("spTgt"))):
                raise ValueError("studio-timing-conflict")
            behaviors.add(behavior)
        for behavior in behaviors:
            parents[behavior].remove(behavior)
    for list_ in timing.findall("p:bldLst", NS):
        for entry in list(list_):
            if entry.get("spid") in ids:
                list_.remove(entry)
        if not len(list_):
            timing.remove(list_)
    # A click group whose click effect was removed must start with its first remaining effect.
    for group in timing.iterfind(".//p:cTn[@nodeType='mainSeq']/p:childTnLst/p:par", NS):
        effects = [node for node in group.iter(_p("cTn")) if node.get("nodeType") in EFFECT_NODES]
        if effects and not any(node.get("nodeType") == "clickEffect" for node in effects):
            effects[0].set("nodeType", "clickEffect")
    def prune():
        """Remove one container left without children (never the sequence itself)."""
        owners = {child: parent for parent in timing.iter() for child in parent}
        for container in timing.iter(_p("par")):
            lists = container.findall("p:cTn/p:childTnLst", NS)
            if lists and not any(len(entry) for entry in lists):
                owners[container].remove(container)
                return True
        return False

    while prune():
        pass
    if timing.find(".//p:cTn[@presetClass]", NS) is None and not any(next(timing.iter(_p(tag)), None) is not None for tag in ("spTgt", "audio", "video", "cmd")):
        root.remove(timing)


def _remove_element(root, shape_id):
    """Remove one top-level object (shape, picture, group, table...) and every animation referring to it."""
    tree = root.find("p:cSld/p:spTree", NS)
    ids = Counter(item.get("id") for item in root.iter(_p("cNvPr")))
    for child in tree if tree is not None else []:
        cnv = child.find("*/p:cNvPr", NS) if child.tag.rpartition("}")[2] in REMOVABLE_KINDS else None
        if cnv is not None and cnv.get("id") == shape_id:
            if ids[shape_id] != 1:
                raise ValueError("studio-edit-unsupported")
            removed = {item.get("id") for item in child.iter(_p("cNvPr"))}
            tree.remove(child)
            _remove_timing(root, removed)
            return
    raise ValueError("studio-element-not-found")


def _apply_edit(edit, found):
    current = next((entry for entry in found if entry[0]["id"] == edit["id"]), None)
    if current is None:
        raise ValueError("studio-element-not-found")
    item, (off, ext), run, shape = current
    if "text" in edit and not item["editable"]:
        raise ValueError("studio-edit-unsupported")
    if "fontSize" in edit or STYLE_FIELDS & set(edit):
        if run is None or ("fontSize" in edit and "fontSize" not in item):
            raise ValueError("studio-edit-unsupported")
    # Refuse before touching anything when a change would overwrite formatting we cannot represent.
    if "color" in edit and not _fill_editable(run):
        raise ValueError("studio-edit-unsupported")
    if "fontFamily" in edit and edit["fontFamily"].casefold() not in (_installed_font_families() or set()):
        raise ValueError("studio-edit-unsupported")
    if "alignment" in edit and not _alignment_state(shape)[0]:
        raise ValueError("studio-edit-unsupported")
    if "lineSpacing" in edit and not _spacing_state(shape)[0]:
        raise ValueError("studio-edit-unsupported")
    if "joinLines" in edit and not item.get("canJoinLines"):
        raise ValueError("studio-edit-unsupported")
    x, y = edit.get("x", item["x"]), edit.get("y", item["y"])
    width, height = edit.get("width", item["width"]), edit.get("height", item["height"])
    off.set("x", str(x))
    off.set("y", str(y))
    ext.set("cx", str(width))
    ext.set("cy", str(height))
    if "fontSize" in edit:
        run.find("a:rPr", NS).set("sz", str(edit["fontSize"]))
    if "color" in edit:
        _set_color(_run_properties(run), edit["color"])
    if "fontFamily" in edit:
        _set_font_family(_run_properties(run), edit["fontFamily"])
    if "alignment" in edit:
        _paragraph_properties(shape).set("algn", ALIGNMENTS[edit["alignment"]])
    if "lineSpacing" in edit:
        spacing = _paragraph_properties(shape).find("a:lnSpc", NS)
        if spacing is None:
            spacing = ET.Element(_a("lnSpc"))
            _paragraph_properties(shape).insert(0, spacing)
        spacing.clear()
        ET.SubElement(spacing, _a("spcPct"), val=str(edit["lineSpacing"] * 1000))
    if "joinLines" in edit:
        paragraph = _joinable_paragraph(shape)
        for index, child in enumerate(list(paragraph)):
            if child.tag != _a("br"):
                continue
            separator = ET.Element(_a("r"))
            properties = child.find("a:rPr", NS)
            if properties is not None:
                separator.append(properties)
            ET.SubElement(separator, _a("t"), {"{http://www.w3.org/XML/1998/namespace}space": "preserve"}).text = " "
            paragraph.remove(child)
            paragraph.insert(index, separator)
    if "text" in edit:  # last: styles above are already on the runs this copies from
        _set_text(shape, edit["text"])


def _image_element(shape_id, edit):
    image = ET.Element(_p("pic"))
    properties = ET.SubElement(image, _p("nvPicPr"))
    ET.SubElement(properties, _p("cNvPr"), {"id": shape_id, "name": "Studio image"})
    ET.SubElement(properties, _p("cNvPicPr"))
    ET.SubElement(properties, _p("nvPr"))
    fill = ET.SubElement(image, _p("blipFill"))
    ET.SubElement(fill, _a("blip"))
    ET.SubElement(ET.SubElement(fill, _a("stretch")), _a("fillRect"))
    shape = ET.SubElement(image, _p("spPr"))
    transform = ET.SubElement(shape, _a("xfrm"))
    ET.SubElement(transform, _a("off"), {"x": str(edit["x"]), "y": str(edit["y"])})
    ET.SubElement(transform, _a("ext"), {"cx": str(edit["width"]), "cy": str(edit["height"])})
    ET.SubElement(ET.SubElement(shape, _a("prstGeom"), prst="rect"), _a("avLst"))
    return image


def _place_gif_safe(tree, image, is_gif, relationships):
    targets = {node.get("Id"): node.get("Target", "") for node in relationships}
    if is_gif:
        tree.append(image)
        return
    # Keep existing GIFs over the static background where Desktop composites them.
    for index, item in reversed(list(enumerate(tree))):
        blip = item.find("p:blipFill/a:blip", NS)
        if blip is None or not targets.get(blip.get(f"{{{R}}}embed"), "").lower().endswith(".gif"):
            tree.insert(index + 1, image)
            return
    tree.insert(0, image)


def _apply_image_edits(archive, part, root, edits, media_names):
    tree = root.find("p:cSld/p:spTree", NS)
    relationships_path = posixpath.join(posixpath.dirname(part), "_rels", posixpath.basename(part) + ".rels")
    relationships_raw = read_part(archive, relationships_path) if relationships_path in archive.namelist() else None
    relationships = _parse(relationships_raw) if relationships_raw else ET.Element(f"{{{PKG}}}Relationships")
    found = _elements(root)
    used = {item.get("Id") for item in relationships}
    for edit in edits:
        if not IMAGE_FIELDS & set(edit):
            _apply_edit(edit, found)
            continue
        shape_id = edit["id"]
        old = next((entry for entry in found if entry[0]["id"] == shape_id), None)
        if edit.get("addImage"):
            if any(node.get("id") == shape_id for node in root.iter(_p("cNvPr"))):
                raise ValueError("studio-edit-unsupported")
            image = _image_element(shape_id, edit)
        else:
            if not old or not old[0].get("image"):
                raise ValueError("studio-edit-unsupported")
            image = old[3]
            if edit.get("removeImage"):
                if _timing_targets(root, shape_id):
                    raise ValueError("studio-edit-unsupported")
                tree.remove(image)
                continue
            _apply_edit(edit, found)
        filename = media_names[edit["mediaId"]]
        previous_blip = image.find("p:blipFill/a:blip", NS)
        previous_rid = previous_blip.get(f"{{{R}}}embed") if previous_blip is not None else None
        was_gif = any(node.get("Id") == previous_rid and node.get("Target", "").lower().endswith(".gif") for node in relationships)
        rid = "rIdStudio" + sha256(f"{shape_id}:{filename}".encode()).hexdigest()
        if rid in used:
            raise ValueError("studio-edit-unsupported")
        used.add(rid)
        ET.SubElement(relationships, f"{{{PKG}}}Relationship", {
            "Id": rid, "Type": R + "/image", "Target": posixpath.relpath(filename, posixpath.dirname(part)),
        })
        fill = image.find("p:blipFill", NS)
        fill.clear()
        ET.SubElement(fill, _a("blip"), {f"{{{R}}}embed": rid})
        ET.SubElement(ET.SubElement(fill, _a("stretch")), _a("fillRect"))
        if edit.get("addImage") or filename.endswith(".gif") or was_gif:
            if image in list(tree):
                tree.remove(image)
            _place_gif_safe(tree, image, filename.endswith(".gif"), relationships)
    return relationships_path, serialize_part(relationships, relationships_raw) if relationships_raw else ET.tostring(relationships, encoding="utf-8", xml_declaration=True)


def apply_studio_edits(source, target, edits, media=None):
    """Write ``target`` = ``source`` with validated ``edits`` applied; ``source`` is untouched."""
    edits = parse_studio_edits(edits)
    if edits is None:
        raise ValueError("invalid-studio-edits")
    validate_office(source, "pptx")
    media = media or {}
    if set(media) != {edit["mediaId"] for edit in edits if "mediaId" in edit}:
        raise ValueError("invalid-studio-edits")
    try:
        with zipfile.ZipFile(source) as archive:
            parts = slide_parts(archive)
            if len(set(parts)) != len(parts):
                raise ValueError("invalid-office-file")
            by_part = {}
            for edit in edits:
                if edit["slideIndex"] >= len(parts):
                    raise ValueError("studio-element-not-found")
                by_part.setdefault(parts[edit["slideIndex"]], []).append(edit)
            names = {item.filename for item in archive.infolist()}
            if not set(by_part) <= names:
                raise ValueError("invalid-office-file")
            media_names = {key: f"ppt/media/classroomStudio{sha256(key.encode()).hexdigest()}{path.suffix}" for key, path in media.items()}
            if names.intersection(media_names.values()):
                raise ValueError("studio-edit-unsupported")
            replacements = {}
            if media:
                original_types = read_part(archive, "[Content_Types].xml")
                types = _parse(original_types)
                mime = {".png": "image/png", ".jpeg": "image/jpeg", ".gif": "image/gif"}
                for filename in media_names.values():
                    ET.SubElement(types, f"{{{CT}}}Override", {"PartName": "/" + filename, "ContentType": mime[posixpath.splitext(filename)[1]]})
                replacements["[Content_Types].xml"] = serialize_part(types, original_types)
            for part, part_edits in by_part.items():
                raw = read_part(archive, part)
                root = _parse(raw)
                for edit in part_edits:
                    if edit.get("removeElement"):
                        _remove_element(root, edit["id"])
                part_edits = [edit for edit in part_edits if not edit.get("removeElement")]
                if any(IMAGE_FIELDS & set(edit) for edit in part_edits):
                    rel_path, rel_data = _apply_image_edits(archive, part, root, part_edits, media_names)
                    replacements[rel_path] = rel_data
                else:
                    found = _elements(root)
                    for edit in part_edits:
                        _apply_edit(edit, found)
                replacements[part] = serialize_part(root, raw)
            with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as output:
                for item in archive.infolist():
                    if item.filename in replacements:
                        output.writestr(clone_zipinfo(item), replacements.pop(item.filename))
                    else:
                        copy_member(archive, item, output)
                for name, data in replacements.items():
                    output.writestr(name, data)
                for key, path in media.items():
                    output.write(path, media_names[key])
    except BaseException:
        Path(target).unlink(missing_ok=True)
        raise
