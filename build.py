#!/usr/bin/env python3
"""Build script: copies shell, processes content, generates manifest."""

import json
import re
import shutil
import subprocess
from html import escape
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
CONTENT = ROOT / "content"
DIST = ROOT / "dist"

STATIC_MARKER = "<!-- build:static-content -->"


def clean():
    if DIST.exists():
        shutil.rmtree(DIST)


def copy_shell():
    shutil.copytree(SRC, DIST)


def extract_org_metadata(org_path: Path) -> dict:
    """Extract #+key: value lines from the top of an org file."""
    meta = {}
    with open(org_path, "r") as f:
        for line in f:
            m = re.match(r"^#\+(\w+):\s*(.+)$", line)
            if m:
                meta[m.group(1).lower()] = m.group(2).strip()
            elif line.strip() and not line.startswith("#"):
                break
    return meta


def convert_org_to_html(org_path: Path, html_path: Path):
    """Convert org file to HTML fragment via pandoc."""
    html_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "pandoc",
        "--from=org",
        "--to=html5",
        "--no-highlight",
        "--section-divs",
        "-o", str(html_path),
        str(org_path),
    ]
    subprocess.run(cmd, check=True)


def convert_yaml_to_json(yaml_path: Path, json_path: Path):
    """Convert YAML file to JSON."""
    json_path.parent.mkdir(parents=True, exist_ok=True)
    with open(yaml_path, "r") as f:
        data = yaml.safe_load(f)
    with open(json_path, "w") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)


def build_content():
    """Walk content dirs, process files, build manifest."""
    manifest = {"sections": {}}

    if not CONTENT.exists():
        print("  No content/ directory found — skipping.")
        return manifest

    for section_dir in sorted(CONTENT.iterdir()):
        if not section_dir.is_dir():
            continue

        section_name = section_dir.name
        section_out = DIST / "content" / section_name
        section_out.mkdir(parents=True, exist_ok=True)

        files = []
        has_org = False

        for file in sorted(section_dir.iterdir()):
            if file.suffix == ".org":
                has_org = True
                html_name = file.stem + ".html"
                html_path = section_out / html_name
                metadata = extract_org_metadata(file)
                convert_org_to_html(file, html_path)
                files.append({
                    "path": f"content/{section_name}/{html_name}",
                    "metadata": metadata,
                })
                print(f"  {file.relative_to(ROOT)} -> {html_path.relative_to(DIST)}")

            elif file.suffix in (".yaml", ".yml"):
                json_name = file.stem + ".json"
                json_path = section_out / json_name
                convert_yaml_to_json(file, json_path)
                files.append({
                    "path": f"content/{section_name}/{json_name}",
                })
                print(f"  {file.relative_to(ROOT)} -> {json_path.relative_to(DIST)}")

            elif file.suffix == ".json":
                dst = section_out / file.name
                shutil.copy2(file, dst)
                files.append({"path": f"content/{section_name}/{file.name}"})

            else:
                dst = section_out / file.name
                shutil.copy2(file, dst)

        section_type = "prose" if has_org else "data"
        manifest["sections"][section_name] = {
            "type": section_type,
            "files": files,
        }

    return manifest


def write_manifest(manifest):
    manifest_path = DIST / "content" / "manifest.json"
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    with open(manifest_path, "w") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
    print(f"\n  Wrote {manifest_path.relative_to(DIST)}")


# --- Static copy of the content, for readers that don't run JS -------------
#
# The page normally fetch()es each section at runtime, so anything that reads
# only the served HTML would see the nav and nothing else. These functions
# render each section as plain HTML, which write_static_content() bakes into
# dist/index.html. Visitors never see it (.static-content in shell.css).

def static_about(load):
    rolls = load("about/rolls.json")
    favorites = []
    for cat in rolls["categories"]:
        titles = "; ".join(  # titles can contain commas
            f'<a href="{escape(item["link"])}">{escape(item["title"])}</a>'
            if item.get("link") else escape(item["title"])
            for item in cat["items"]
        )
        favorites.append(f"<li>{escape(cat['name'])}: {titles}</li>")
    return (
        load("about/index.html")
        + "<h3>Some of my favorite things</h3>\n<ul>\n"
        + "\n".join(favorites)
        + "\n</ul>"
    )


def static_research(load):
    items = []
    for pub in load("research/research.json")["publications"]:
        # The link sits in running text because some extractors drop headings
        # and paragraphs that are nothing but a link.
        desc = pub.get("description") or ""
        if pub.get("url"):
            desc += f' Link: <a href="{pub["url"]}">{pub["url"]}</a>'
        venue = pub.get("venue")
        if venue and pub.get("venue_url"):
            venue = f'<a href="{pub["venue_url"]}">{venue}</a>'
        meta = " ".join(str(x) for x in (venue, pub.get("year")) if x)
        lines = [pub.get("authors"), meta, desc.strip()]
        items.append(
            f"<h3>{pub['title']}</h3>\n" + "\n".join(f"<p>{x}</p>" for x in lines if x)
        )
    return "\n".join(items)


def static_blog(load):
    url = escape(load("blog/blog.json")["url"])
    return f'<p>My blog is at <a href="{url}">{url}</a>.</p>'


def static_lifecal(load):
    data = load("lifecal/data.json")
    eras = [
        f"<li>{e['start'][:4]}–{e['end'][:4]}: {escape(e['label'])}</li>"
        for e in data["eras"]
    ]
    notes = []
    for a in data["annotations"]:
        when = f"Age {a['age_years']}" if "age_years" in a else a["date"][:4]
        sub = f" ({escape(a['sub'])})" if a.get("sub") else ""
        estimate = " [estimate]" if a.get("is_estimate") else ""
        notes.append(f"<li>{when}: {escape(a['title'])}{sub}{estimate}</li>")
    return (
        "<p>An interactive grid of my life in weeks.</p>\n"
        "<h3>Eras of my life</h3>\n<ul>\n" + "\n".join(eras) + "\n</ul>\n"
        "<h3>Marked on the calendar: what others had done by a given age, "
        "and events in my lifetime</h3>\n<ul>\n" + "\n".join(notes) + "\n</ul>"
    )


def static_potd(load):
    # The poem texts ship ROT47-encoded on purpose; don't decode them here.
    return "<p>A random Emily Dickinson poem on each visit (needs JavaScript).</p>"


# Section name -> (heading, renderer), in the order of the nav tiles.
STATIC_SECTIONS = {
    "about": ("About Me", static_about),
    "research": ("Research", static_research),
    "blog": ("Blog", static_blog),
    "lifecal": ("Life Calendar", static_lifecal),
    "potd": ("Poem of the Day", static_potd),
}


def write_static_content(manifest):
    missing = set(manifest["sections"]) - set(STATIC_SECTIONS)
    if missing:
        raise SystemExit(
            f"No static renderer for section(s): {', '.join(sorted(missing))}. "
            "Add them to STATIC_SECTIONS in build.py."
        )

    def load(rel):
        text = (DIST / "content" / rel).read_text(encoding="utf-8")
        return json.loads(text) if rel.endswith(".json") else text

    index = DIST / "index.html"
    page = index.read_text(encoding="utf-8")

    # Only sections with a nav tile; an unlinked one stays out of the copy too.
    html = "\n".join(
        f"<section>\n<h2>{heading}</h2>\n{render(load)}\n</section>"
        for name, (heading, render) in STATIC_SECTIONS.items()
        if name in manifest["sections"] and f'data-section="{name}"' in page
    )

    if page.count(STATIC_MARKER) != 1:
        raise SystemExit(f"Expected exactly one {STATIC_MARKER} in src/index.html")
    index.write_text(page.replace(STATIC_MARKER, html), encoding="utf-8")
    print("  Baked static content into index.html")


def main():
    print("Building site...\n")

    print("1. Cleaning dist/")
    clean()

    print("2. Copying shell")
    copy_shell()

    print("3. Processing content")
    manifest = build_content()

    print("4. Writing manifest")
    write_manifest(manifest)

    print("5. Baking static content")
    write_static_content(manifest)

    print(f"\nDone. Output in {DIST.relative_to(ROOT)}/")


if __name__ == "__main__":
    main()
