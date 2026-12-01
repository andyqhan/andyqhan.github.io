#!/usr/bin/env python3
"""Extract Emily Dickinson's poems from the Cristanne Miller PDF into YAML."""

import re
import yaml
import pymupdf

PDF_PATH = (
    "/Users/andyhan/Documents/calibre/Cristanne Miller (ed.)/"
    "Emily Dickinson's Poems_ As She Preserved Them (292)/"
    "Emily Dickinson's Poems_ As She Preserved - Cristanne Miller (ed.).pdf"
)

# PDF page ranges (0-indexed) for each section
# Found by inspection: poems run from page 45 (book p33) to page 748 (book p736)
FIRST_POEM_PAGE = 43
LAST_POEM_PAGE = 748

# Section title pages (0-indexed PDF pages)
SECTION_TITLES = {
    "THE FASCICLES": "The Fascicles",
    "UNBOUND SHEETS": "Unbound Sheets",
    "LOOSE POEMS": "Loose Poems",
    "POEMS TRANSCRIBED BY OTHERS": "Poems Transcribed by Others",
    "POEMS NOT RETAINED": "Poems Not Retained",
}

# Font size thresholds (with tolerance)
SZ_POEM = 10.5       # main poem text
SZ_SEPARATOR = 14.0  # separator dashes
SZ_HEADER = 10.0     # section headers like "FASCICLE ONE"
SZ_SHEET = 7.0       # sheet headers and dates
SZ_FOOTNOTE_REF = 5.5  # superscript footnote numbers
SZ_PAGE_NUM = 6.0    # page numbers
SZ_FOOTNOTE = 8.2    # footnotes and alternatives

# Running headers have spaced-out text like "FA S C I C LE  ONE"
RUNNING_HEADER_RE = re.compile(
    r"^(FA\s*S\s*C\s*I\s*C\s*LE|"
    r"UNBOUND\s+SHEETS|"
    r"LOOSE\s+POEMS|"
    r"P\s*OE\s*M\s*S\s+|"
    r"NOTE\s*S\s*|"
    r"ABBRE\s*VI|"
    r"INTRODUCTION)"
)

# Fascicle header pattern
FASCICLE_RE = re.compile(r"^FASCICLE\s+(\w+)")
SHEET_RE = re.compile(r"^SHEET\s+(\w+)\s+(.*)")

# Number words for parsing
NUMBER_WORDS = {
    "ONE": 1, "TWO": 2, "THREE": 3, "FOUR": 4, "FIVE": 5,
    "SIX": 6, "SEVEN": 7, "EIGHT": 8, "NINE": 9, "TEN": 10,
    "ELEVEN": 11, "TWELVE": 12, "THIRTEEN": 13, "FOURTEEN": 14,
    "FIFTEEN": 15, "SIXTEEN": 16, "SEVENTEEN": 17, "EIGHTEEN": 18,
    "NINETEEN": 19, "TWENTY": 20, "TWENTY-ONE": 21, "TWENTY-TWO": 22,
    "TWENTY-THREE": 23, "TWENTY-FOUR": 24, "TWENTY-FIVE": 25,
    "TWENTY-SIX": 26, "TWENTY-SEVEN": 27, "TWENTY-EIGHT": 28,
    "TWENTY-NINE": 29, "THIRTY": 30, "THIRTY-ONE": 31,
    "THIRTY-TWO": 32, "THIRTY-THREE": 33, "THIRTY-FOUR": 34,
    "THIRTY-FIVE": 35, "THIRTY-SIX": 36, "THIRTY-SEVEN": 37,
    "THIRTY-EIGHT": 38, "THIRTY-NINE": 39, "FORTY": 40,
}


def fix_ligatures(text):
    """Replace PDF ligature characters with normal text."""
    text = re.sub(r"ﬁ\s?", "fi", text)
    text = re.sub(r"ﬂ\s?", "fl", text)
    text = re.sub(r"ﬀ\s?", "ff", text)
    text = re.sub(r"ﬃ\s?", "ffi", text)
    text = re.sub(r"ﬄ\s?", "ffl", text)
    return text


def rot47(text):
    """Apply ROT47 cipher: rotate printable ASCII 33-126 by 47."""
    result = []
    for ch in text:
        code = ord(ch)
        if 33 <= code <= 126:
            result.append(chr(33 + (code - 33 + 47) % 94))
        else:
            result.append(ch)
    return "".join(result)


def word_to_num(word):
    """Convert a number word like 'TWENTY-THREE' to int."""
    return NUMBER_WORDS.get(word.upper(), None)


STANZA_GAP_THRESHOLD = 17  # pixels; within-stanza ~14px, stanza break ~20px


def extract_page_lines(page):
    """Extract poem lines from a single page, filtering out non-poem content.

    Returns a list of dicts with keys: type, text
    type is one of: 'poem', 'separator', 'fascicle', 'sheet', 'section_title'
    """
    blocks = page.get_text("dict")["blocks"]
    lines = []
    prev_poem_y = None  # track y of last poem line for stanza gap detection

    for block in blocks:
        if "lines" not in block:
            continue
        for line in block["lines"]:
            spans = line["spans"]
            if not spans:
                continue

            x0 = line["bbox"][0]
            y0 = line["bbox"][1]
            first_size = spans[0]["size"]

            # Build the text, filtering out superscript footnote refs
            text_parts = []
            for s in spans:
                if s["size"] < SZ_FOOTNOTE_REF:
                    continue  # skip superscript numbers
                text_parts.append(s["text"])
            text = "".join(text_parts).rstrip()

            if not text.strip():
                # Preserve blank lines that are part of poem indentation
                # but only if they're at poem-text size
                if abs(first_size - SZ_POEM) < 1.0:
                    lines.append({"type": "poem", "text": ""})
                continue

            # Skip page numbers (small, positioned far right)
            if abs(first_size - SZ_PAGE_NUM) < 0.5:
                # Could be a page number or a running header
                if RUNNING_HEADER_RE.match(text.strip()):
                    continue  # running header
                # Standalone number = page number
                if re.match(r"^\d+$", text.strip()):
                    continue
                continue  # skip all small header text

            # Skip footnotes and right-side alternatives (size ~8.2)
            if abs(first_size - SZ_FOOTNOTE) < 0.5:
                # These are either bottom footnotes or right-side alternatives
                continue

            # Separator
            if text.strip() in ("-", "°") and abs(first_size - SZ_SEPARATOR) < 1.5:
                lines.append({"type": "separator", "text": ""})
                prev_poem_y = None
                continue

            # Also catch ° at poem size (sometimes it appears that way)
            if text.strip() == "°" and abs(first_size - SZ_POEM) < 1.5:
                lines.append({"type": "separator", "text": ""})
                prev_poem_y = None
                continue

            # Section headers (FASCICLE ONE etc.) - size ~10.0, all caps
            if abs(first_size - SZ_HEADER) < 0.5 or (
                abs(first_size - SZ_POEM) < 1.0
                and FASCICLE_RE.match(text.strip())
            ):
                m = FASCICLE_RE.match(text.strip())
                if m:
                    lines.append(
                        {"type": "fascicle", "text": text.strip()}
                    )
                    prev_poem_y = None
                    continue

            # Large section titles (THE FASCICLES, UNBOUND SHEETS, etc.)
            if first_size > 12 and text.strip() in SECTION_TITLES:
                lines.append(
                    {"type": "section_title", "text": SECTION_TITLES[text.strip()]}
                )
                prev_poem_y = None
                continue

            # Sheet headers and dates (size ~7.0)
            if abs(first_size - SZ_SHEET) < 0.5 and x0 < 280:
                text_stripped = text.strip()
                m = SHEET_RE.match(text_stripped)
                if m:
                    lines.append({"type": "sheet", "text": text_stripped})
                elif re.match(r"^(c\.|[A-Z][a-z]+ \d|MLT|About|\d{4})", text_stripped):
                    # Date or transcriber annotation
                    lines.append({"type": "date", "text": text_stripped})
                elif re.match(r"^\d+ [A-Z]", text_stripped):
                    # Date like "4 March 1850"
                    lines.append({"type": "date", "text": text_stripped})
                else:
                    lines.append({"type": "date", "text": text_stripped})
                continue

            # Skip right-side content (alternatives) - high x position
            if x0 > 280:
                continue

            # Main poem text (size ~10.5)
            if abs(first_size - SZ_POEM) < 1.5:
                # Check for section title text at poem size
                if text.strip() in SECTION_TITLES:
                    lines.append(
                        {"type": "section_title",
                         "text": SECTION_TITLES[text.strip()]}
                    )
                    continue
                m = FASCICLE_RE.match(text.strip())
                if m:
                    lines.append({"type": "fascicle", "text": text.strip()})
                    continue
                # Detect stanza breaks via y-position gap
                if prev_poem_y is not None:
                    gap = y0 - prev_poem_y
                    if gap > STANZA_GAP_THRESHOLD:
                        lines.append({"type": "poem", "text": ""})
                prev_poem_y = y0
                lines.append({"type": "poem", "text": text})
                continue

    return lines


def main():
    doc = pymupdf.open(PDF_PATH)
    print(f"Opened PDF: {doc.page_count} pages")

    # State tracking
    current_section = None
    current_fascicle = None
    current_sheet = None
    current_date = None

    poems = []
    current_poem_lines = []

    def flush_poem():
        """Save the current accumulated poem lines as a poem entry."""
        nonlocal current_poem_lines
        if not current_poem_lines:
            return

        # Clean up: strip trailing blank lines
        while current_poem_lines and not current_poem_lines[-1].strip():
            current_poem_lines.pop()
        # Strip leading blank lines
        while current_poem_lines and not current_poem_lines[0].strip():
            current_poem_lines.pop(0)

        if not current_poem_lines:
            return

        # Fix ligatures in all lines
        cleaned = [fix_ligatures(line) for line in current_poem_lines]

        # Build the poem text preserving internal blank lines
        text = "\n".join(cleaned)

        # Get first line for identification
        first_line = cleaned[0].strip()

        poem = {
            "first_line": first_line,
            "text": rot47(text),
        }
        if current_section:
            poem["section"] = current_section
        if current_fascicle is not None:
            poem["fascicle"] = current_fascicle
        if current_sheet is not None:
            poem["sheet"] = current_sheet
        if current_date:
            poem["date"] = current_date

        poems.append(poem)
        current_poem_lines = []

    for page_num in range(FIRST_POEM_PAGE, LAST_POEM_PAGE + 1):
        page = doc[page_num]
        lines = extract_page_lines(page)

        for item in lines:
            if item["type"] == "section_title":
                flush_poem()
                current_section = item["text"]
                current_fascicle = None
                current_sheet = None
                current_date = None

            elif item["type"] == "fascicle":
                flush_poem()
                m = FASCICLE_RE.match(item["text"])
                if m:
                    num = word_to_num(m.group(1))
                    current_fascicle = num
                    current_sheet = None
                    current_date = None

            elif item["type"] == "sheet":
                flush_poem()
                m = SHEET_RE.match(item["text"])
                if m:
                    num = word_to_num(m.group(1))
                    current_sheet = num
                    current_date = m.group(2).strip() if m.group(2) else None

            elif item["type"] == "date":
                # Date/annotation between poems - associate with next poem
                if not current_poem_lines:
                    current_date = item["text"]

            elif item["type"] == "separator":
                flush_poem()

            elif item["type"] == "poem":
                current_poem_lines.append(item["text"])

    # Flush last poem
    flush_poem()

    doc.close()

    print(f"Extracted {len(poems)} poems")

    # Write YAML
    output_path = "/Users/andyhan/Documents/personal-coding/andyqhan.github.io/content/potd/potds.yaml"

    # Custom YAML representer to use literal block style for multiline strings
    def str_representer(dumper, data):
        if "\n" in data:
            return dumper.represent_scalar("tag:yaml.org,2002:str", data, style="|")
        return dumper.represent_scalar("tag:yaml.org,2002:str", data)

    yaml.add_representer(str, str_representer)

    with open(output_path, "w", encoding="utf-8") as f:
        yaml.dump(
            poems,
            f,
            default_flow_style=False,
            allow_unicode=True,
            sort_keys=False,
            width=1000,  # prevent line wrapping
        )

    print(f"Wrote {output_path}")


if __name__ == "__main__":
    main()
