"""Tests for docs/build_pages_site.py, which assembles the GitHub Pages site."""

import importlib.util
import json

from pathlib import Path

import pytest

import urgap.uctl.explain as explain_module

from urgap.uctl.explain import EXPLAIN_ROOT

SCRIPT = Path(__file__).parents[2] / "docs" / "build_pages_site.py"


@pytest.fixture(scope="module")
def pages():
    spec = importlib.util.spec_from_file_location("build_pages_site", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def sphinx_html(tmp_path):
    """A tiny stand-in for a Sphinx HTML build."""
    root = tmp_path / "html"
    pages = {
        "index.html": "sphinx index",
        "concepts.html": "concepts",
        "search.html": "search",
        "urgap/uctl.html": "uctl api",
        "_static/basic.css": "css",
        ".nojekyll": "",
    }
    for name, content in pages.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    return root


@pytest.fixture(autouse=True)
def fixed_installation_info(monkeypatch):
    monkeypatch.setattr(
        explain_module,
        "collect_installation_info",
        lambda: {"version": "1.2.3", "docs_url": "https://example.org/docs/"},
    )


def _redirect_target(page):
    text = page.read_text()
    marker = 'http-equiv="refresh" content="0; url='
    return text.split(marker, 1)[1].split('"', 1)[0]


def test_explainer_is_the_landing_page(pages, sphinx_html, tmp_path):
    site = pages.build_site(sphinx_html, tmp_path / "site")

    assert (site / "index.html").read_bytes() == (
        EXPLAIN_ROOT / "index.html"
    ).read_bytes()
    for asset in ["explain.css", "explain.js"]:
        assert (site / asset).is_file()
    endpoint = json.loads((site / "api" / "installation.json").read_text())
    assert endpoint["snapshot"] is True
    assert endpoint["docs_url"] == "docs/"
    assert (site / ".nojekyll").is_file()


def test_sphinx_docs_move_below_docs(pages, sphinx_html, tmp_path):
    site = pages.build_site(sphinx_html, tmp_path / "site")

    for name in ["index.html", "concepts.html", "urgap/uctl.html", "_static/basic.css"]:
        assert (site / "docs" / name).read_bytes() == (sphinx_html / name).read_bytes()


def test_old_sphinx_urls_redirect(pages, sphinx_html, tmp_path):
    site = pages.build_site(sphinx_html, tmp_path / "site")

    assert _redirect_target(site / "concepts.html") == "docs/concepts.html"
    assert _redirect_target(site / "search.html") == "docs/search.html"
    assert _redirect_target(site / "urgap" / "uctl.html") == "../docs/urgap/uctl.html"
    assert not (site / "_static").exists()
    assert not (site / "docs" / "docs").exists()


def test_rebuilding_into_the_same_folder(pages, sphinx_html, tmp_path):
    site = pages.build_site(sphinx_html, tmp_path / "site")
    pages.build_site(sphinx_html, site)

    assert (site / "index.html").read_bytes() == (
        EXPLAIN_ROOT / "index.html"
    ).read_bytes()
    assert _redirect_target(site / "concepts.html") == "docs/concepts.html"


def test_requires_a_sphinx_build(pages, tmp_path):
    with pytest.raises(FileNotFoundError, match="index.html is missing"):
        pages.build_site(tmp_path / "empty", tmp_path / "site")
    assert not (tmp_path / "site").exists()


def test_redirect_page_escapes_target(pages):
    page = pages.redirect_page('docs/a"b<c>.html')
    assert 'url=docs/a&quot;b&lt;c&gt;.html"' in page
    assert 'location.replace("docs/a\\"b<c>.html"' in page
