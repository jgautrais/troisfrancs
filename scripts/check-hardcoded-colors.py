#!/usr/bin/env python3
"""Fail when a colour literal (hex, rgb(), hsl(), ...) appears in the app or documentation sources.

Colours come from design/tokens.css only (see DESIGN.md). Scanned: app/src and documentation/src,
files of type css, svelte, astro, html, svg, ts, js, mjs. Skipped: the generated copy of the
tokens (app/src/web/design, kept equal to design/ by scripts/sync-design.sh) and the generated
Paraglide output. A deliberate exception is a line carrying `design-allow-color: <reason>`.

Usage: check-hardcoded-colors.py [root]   (default: the repository root)
"""
import pathlib
import re
import sys

SCAN_DIRS = ["app/src", "documentation/src"]
EXTENSIONS = {".css", ".svelte", ".astro", ".html", ".svg", ".ts", ".js", ".mjs"}
SKIP_DIRS = {"node_modules", "dist", ".astro", "paraglide"}
SKIP_PREFIXES = ["app/src/web/design/"]
ALLOW_MARKER = "design-allow-color:"

HEX = re.compile(r"(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])")
FUNCTION = re.compile(r"\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(", re.IGNORECASE)


def main() -> int:
    root = pathlib.Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent
    found = []
    for scan in SCAN_DIRS:
        base = root / scan
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            rel = path.relative_to(root).as_posix()
            if not path.is_file() or path.suffix not in EXTENSIONS:
                continue
            if SKIP_DIRS & set(path.relative_to(root).parts) or any(rel.startswith(p) for p in SKIP_PREFIXES):
                continue
            for number, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
                if ALLOW_MARKER in line:
                    continue
                match = HEX.search(line) or FUNCTION.search(line)
                if match:
                    found.append(f"{rel}:{number}: colour literal '{match.group(0)}'")
    if found:
        print("Colour literals outside design/tokens.css (use a token, see DESIGN.md):", file=sys.stderr)
        for entry in found:
            print(f"  {entry}", file=sys.stderr)
        return 1
    print("No colour literal in app/src and documentation/src.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
