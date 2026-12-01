#!/usr/bin/env python3
"""Dev server with live reload.

Serves dist/ and, whenever anything under src/ or content/ changes, re-runs
build.py and tells connected browsers to reload. Use this instead of
`python3 -m http.server` while editing:

    python3 dev.py            # http://localhost:8000

The browser side is a tiny EventSource snippet in index.html that talks to
the /__livereload endpoint below. That endpoint only exists here, so the
snippet is a harmless no-op in production (GitHub Pages).
"""

import subprocess
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
CONTENT = ROOT / "content"
DIST = ROOT / "dist"
PORT = 8000

# Bumped after every successful rebuild; SSE clients poll it.
_version = 0
_version_lock = threading.Lock()


def build():
    subprocess.run(["python3", str(ROOT / "build.py")], check=True)


def snapshot():
    """Map of path -> mtime for every watched source file."""
    snap = {}
    for base in (SRC, CONTENT):
        if not base.exists():
            continue
        for p in base.rglob("*"):
            if p.is_file():
                try:
                    snap[p] = p.stat().st_mtime
                except OSError:
                    pass
    return snap


def watch():
    """Poll src/ and content/; rebuild + bump version on any change."""
    global _version
    prev = snapshot()
    while True:
        time.sleep(0.4)
        cur = snapshot()
        if cur == prev:
            continue
        prev = cur
        print("Change detected — rebuilding...")
        try:
            build()
        except subprocess.CalledProcessError as e:
            print(f"  Build failed: {e} (fix and save again)")
            continue
        with _version_lock:
            _version += 1
        print("  Rebuilt. Reloading browsers.")


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/__livereload":
            self.serve_livereload()
            return
        super().do_GET()

    def serve_livereload(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        with _version_lock:
            last = _version
        try:
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            while True:
                time.sleep(0.5)
                with _version_lock:
                    cur = _version
                if cur != last:
                    last = cur
                    self.wfile.write(b"data: reload\n\n")
                else:
                    # Keep-alive; also surfaces a closed tab as a write error
                    # so this thread can exit.
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def end_headers(self):
        # Dev: never cache, so a reload always fetches fresh files.
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        super().end_headers()

    def log_message(self, format, *args):
        pass  # quiet; the watcher already narrates rebuilds


def main():
    print("Initial build...")
    build()
    threading.Thread(target=watch, daemon=True).start()
    handler = partial(Handler, directory=str(DIST))
    server = ThreadingHTTPServer(("", PORT), handler)
    print(f"Serving http://localhost:{PORT}  (watching src/ + content/, Ctrl-C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
