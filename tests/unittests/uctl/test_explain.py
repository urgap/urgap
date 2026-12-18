import json
import threading
import urllib.error
import urllib.request

import pytest

from click.testing import CliRunner

import urgap

import urgap.uctl.explain as explain_module

from urgap.uctl.explain import (
    EXPLAIN_ROOT,
    collect_installation_info,
    create_explain_server,
    explain,
    export_static_site,
    server_url,
)
from urgap.uctl.uctl import cli

runner = CliRunner()


@pytest.fixture
def running_server():
    """Serve the explainer on a free port with fixed installation info."""
    info = {"version": "1.2.3", "unodes": [{"name": "X", "versions": []}]}
    server = create_explain_server(host="127.0.0.1", port=0, installation_info=info)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server, info
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def _get(url):
    with urllib.request.urlopen(url, timeout=5) as response:
        return response.status, response.headers, response.read()


def test_explain_is_registered_in_cli():
    result = runner.invoke(cli, ["--help"])
    assert result.exit_code == 0
    assert "explain" in result.output


def test_explain_help():
    result = runner.invoke(cli, ["explain", "--help"])
    assert result.exit_code == 0
    for option in ["--port", "--host", "--no-browser"]:
        assert option in result.output


def test_static_assets_exist():
    index = (EXPLAIN_ROOT / "index.html").read_text()
    for asset in ["explain.css", "explain.js"]:
        assert (EXPLAIN_ROOT / asset).is_file()
        assert asset in index


def test_collect_installation_info():
    info = collect_installation_info()
    assert info["version"] == urgap.__version_str__
    assert info["hash_algorithm"] == urgap.config["hash_algorithm"]
    assert "file" in info["ufile_schemes"]
    assert "sqlite3" in info["umeta_interfaces"]
    assert "dummy" not in info["umeta_interfaces"]
    names = [unode["name"] for unode in info["unodes"]]
    assert names == sorted(names)
    assert "FilterTabularToCSV" in names
    assert not any("TestNode" in name for name in names)
    filter_node = next(u for u in info["unodes"] if u["name"] == "FilterTabularToCSV")
    versions = [v["version"] for v in filter_node["versions"]]
    assert "1.0.0" in versions
    assert "latest" not in versions
    port = urgap.instances.unode_manager.unode_port_mapping["FilterTabularToCSV:1.0.0"]
    assert {"version": "1.0.0", "port": port} in filter_node["versions"]
    assert info["docs_url"] == "https://urgap.github.io/urgap/docs/"
    json.dumps(info)


class _FakeMetadata:
    def __init__(self, urls):
        self.urls = urls

    def get_all(self, name):
        assert name == "Project-URL"
        return self.urls


@pytest.mark.parametrize(
    ("urls", "expected"),
    [
        (
            ["Documentation, https://example.org/urgap"],
            "https://example.org/urgap/docs/",
        ),
        (
            ["documentation,https://example.org/urgap/"],
            "https://example.org/urgap/docs/",
        ),
        (["Homepage, https://github.com/urgap/urgap"], None),
        (None, None),
    ],
)
def test_documentation_url(monkeypatch, urls, expected):
    monkeypatch.setattr(explain_module, "metadata", lambda _: _FakeMetadata(urls))
    assert explain_module._documentation_url() == expected


def test_documentation_url_without_package_metadata(monkeypatch):
    def missing(name):
        raise explain_module.PackageNotFoundError(name)

    monkeypatch.setattr(explain_module, "metadata", missing)
    assert explain_module._documentation_url() is None


def test_export_static_site(tmp_path):
    target = tmp_path / "docs" / "explain"
    target.mkdir(parents=True)
    (target / "keep.txt").write_text("unrelated")
    info = {"version": "1.2.3", "unodes": []}

    assert export_static_site(target, installation_info=info) == target

    for asset in ["index.html", "explain.css", "explain.js"]:
        assert (target / asset).read_bytes() == (EXPLAIN_ROOT / asset).read_bytes()
    endpoint = json.loads((target / "api" / "installation.json").read_text())
    assert endpoint == {**info, "snapshot": True}
    assert "snapshot" not in info
    assert (target / "keep.txt").read_text() == "unrelated"


def test_export_static_site_collects_info_when_omitted(tmp_path, monkeypatch):
    monkeypatch.setattr(
        explain_module, "collect_installation_info", lambda: {"version": "9.9.9"}
    )
    export_static_site(str(tmp_path / "out"))
    endpoint = json.loads((tmp_path / "out" / "api" / "installation.json").read_text())
    assert endpoint == {"version": "9.9.9", "snapshot": True}


def test_export_static_site_overrides_docs_url(tmp_path):
    info = {"version": "1.2.3", "docs_url": "https://example.org/docs/"}
    export_static_site(tmp_path, installation_info=info, docs_url="docs/")
    endpoint = json.loads((tmp_path / "api" / "installation.json").read_text())
    assert endpoint["docs_url"] == "docs/"
    assert info["docs_url"] == "https://example.org/docs/"


def test_page_has_snapshot_hooks():
    """The script rewrites these elements when it shows an exported snapshot."""
    index = (EXPLAIN_ROOT / "index.html").read_text()
    script = (EXPLAIN_ROOT / "explain.js").read_text()
    for hook in [
        'id="snapshot-note"',
        'id="ports-title"',
        'id="served-by"',
        "data-where",
        "data-docs",
    ]:
        assert hook in index
    for selector in [
        "#snapshot-note",
        "#ports-title",
        "#served-by",
        "[data-where]",
        "[data-docs]",
    ]:
        assert selector in script
    assert "INSTALL.snapshot" in script
    assert "INSTALL.docs_url" in script


def test_collect_installation_info_survives_failing_collector(monkeypatch):
    def boom():
        raise RuntimeError("broken backend")

    monkeypatch.setattr(explain_module, "_available_umeta_interfaces", boom)
    info = collect_installation_info()
    assert info["umeta_interfaces"] == []
    assert info["ufile_schemes"]


def test_server_serves_page_assets_and_api(running_server):
    server, info = running_server
    url = server_url(server)

    status, headers, body = _get(url)
    assert status == 200
    assert "text/html" in headers["Content-Type"]
    assert headers["Cache-Control"] == "no-store"
    assert b"How urgap works" in body

    for asset in ["explain.css", "explain.js"]:
        status, _, body = _get(url + asset)
        assert status == 200
        assert body

    status, headers, body = _get(url + "api/installation.json?x=1")
    assert status == 200
    assert headers["Content-Type"].startswith("application/json")
    assert json.loads(body) == info


def test_server_does_not_serve_files_outside_the_page(running_server):
    server, _ = running_server
    url = server_url(server)
    for path in ["../explain.py", "..%2Fexplain.py", "does-not-exist.html"]:
        with pytest.raises(urllib.error.HTTPError) as exc_info:
            _get(url + path)
        assert exc_info.value.code == 404


@pytest.mark.parametrize(
    ("address", "expected"),
    [
        (("127.0.0.1", 2001), "http://127.0.0.1:2001/"),
        (("0.0.0.0", 80), "http://localhost:80/"),
        (("::1", 8080, 0, 0), "http://[::1]:8080/"),
    ],
)
def test_server_url(address, expected):
    class FakeServer:
        server_address = address

    assert server_url(FakeServer()) == expected


class _FakeServer:
    server_address = ("127.0.0.1", 4242)

    def __init__(self):
        self.closed = False

    def serve_forever(self):
        raise KeyboardInterrupt

    def server_close(self):
        self.closed = True


def test_explain_command_serves_until_interrupted(monkeypatch):
    server = _FakeServer()
    calls = {}

    def fake_create(host, port):
        calls["bind"] = (host, port)
        return server

    class FakeTimer:
        def __init__(self, delay, func, args):
            calls["browser"] = args

        def start(self):
            calls["started"] = True

    monkeypatch.setattr(explain_module, "create_explain_server", fake_create)
    monkeypatch.setattr(explain_module.threading, "Timer", FakeTimer)

    result = runner.invoke(explain, ["--port", "4242"])

    assert result.exit_code == 0
    assert calls["bind"] == ("127.0.0.1", 4242)
    assert calls["browser"] == ("http://127.0.0.1:4242/",)
    assert calls["started"] is True
    assert "http://127.0.0.1:4242/" in result.output
    assert "Stopping" in result.output
    assert server.closed is True


def test_explain_command_no_browser(monkeypatch):
    server = _FakeServer()
    monkeypatch.setattr(
        explain_module, "create_explain_server", lambda host, port: server
    )

    def fail_timer(*_args, **_kwargs):
        raise AssertionError("browser must not be opened")

    monkeypatch.setattr(explain_module.threading, "Timer", fail_timer)

    result = runner.invoke(explain, ["--no-browser", "--host", "0.0.0.0"])
    assert result.exit_code == 0
    assert server.closed is True


def test_explain_command_reports_busy_port(monkeypatch):
    def busy(host, port):
        raise OSError("Address already in use")

    monkeypatch.setattr(explain_module, "create_explain_server", busy)
    result = runner.invoke(explain, ["--no-browser", "--port", "2001"])
    assert result.exit_code != 0
    assert "Address already in use" in result.output


def test_explain_command_rejects_invalid_port():
    result = runner.invoke(explain, ["--no-browser", "--port", "70000"])
    assert result.exit_code != 0
