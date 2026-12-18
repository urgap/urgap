"""Assemble the GitHub Pages site from the Sphinx HTML build.

The ``uctl explain`` page becomes the landing page and the Sphinx documentation
moves to ``docs/``. Every Sphinx page that used to live at the root (for example
``concepts.html``) gets a small page that redirects to its new place, so old links
and bookmarks keep working.

Usage, from the ``docs`` folder after ``sphinx-build -b html source build/html``::

    python build_pages_site.py build/html build/site
"""

import argparse
import html
import json
import os
import shutil

from pathlib import Path

from urgap.uctl.explain import DOCS_PATH, export_static_site

REDIRECT_PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Moved to the urgap documentation</title>
<meta name="robots" content="noindex">
<link rel="canonical" href="{href}">
<meta http-equiv="refresh" content="0; url={href}">
<script>location.replace({target} + location.search + location.hash);</script>
</head>
<body>
<p>This page moved to <a href="{href}">{href}</a>.</p>
</body>
</html>
"""


def redirect_page(target: str) -> str:
    """Return an HTML page that sends the browser to ``target``.

    Args:
        target: URL relative to the redirect page.

    Returns:
        HTML source; the script keeps query and anchor, the meta tag is the
        fallback without JavaScript.
    """
    return REDIRECT_PAGE.format(href=html.escape(target), target=json.dumps(target))


def build_site(sphinx_html: Path, site: Path) -> Path:
    """Put the explainer at the root of ``site`` and the Sphinx docs below it.

    Args:
        sphinx_html: Output folder of the Sphinx HTML build.
        site: Folder to assemble the site in, created if missing.

    Returns:
        The assembled site folder, ready to upload to GitHub Pages.
    """
    sphinx_html = Path(sphinx_html)
    site = Path(site)
    if not (sphinx_html / "index.html").is_file():
        msg = f"{sphinx_html} is not a Sphinx HTML build, index.html is missing"
        raise FileNotFoundError(msg)

    docs = site / DOCS_PATH
    shutil.copytree(sphinx_html, docs, dirs_exist_ok=True)
    export_static_site(site, docs_url=DOCS_PATH)
    # Artifact based Pages deployments skip Jekyll anyway, this keeps a branch
    # based deployment from hiding folders like docs/_static.
    (site / ".nojekyll").touch()

    for page in sorted(sphinx_html.rglob("*.html")):
        relative = page.relative_to(sphinx_html)
        stub = site / relative
        if stub.exists():
            # The explainer's own index.html, never overwrite real content.
            continue
        stub.parent.mkdir(parents=True, exist_ok=True)
        target = Path(os.path.relpath(docs / relative, stub.parent)).as_posix()
        stub.write_text(redirect_page(target), encoding="utf-8")
    return site


def main() -> None:
    """Command line entry point."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("sphinx_html", type=Path, help="Sphinx HTML build folder")
    parser.add_argument("site", type=Path, help="folder to assemble the site in")
    args = parser.parse_args()
    site = build_site(args.sphinx_html, args.site)
    print(f"GitHub Pages site written to {site}")  # noqa: T201


if __name__ == "__main__":
    main()
