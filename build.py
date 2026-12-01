#!/usr/bin/env python3
"""Build script: copies shell, processes content, generates manifest."""

import json
import re
import shutil
import subprocess
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
CONTENT = ROOT / "content"
DIST = ROOT / "dist"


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

    print(f"\nDone. Output in {DIST.relative_to(ROOT)}/")


if __name__ == "__main__":
    main()
