"""Explain submodule of urgap.uctl.

Hosts a small, self-contained web page with visual and interactive explanations of
how urgap works: file identity, Provenance as Code, the life of a ``unode.run()``,
smart rerun, the ways a UNode can be executed and the pluggable backends.

The page is static (HTML, CSS and JavaScript shipped with urgap, no CDN access
required) and is served with the Python standard library, so it works with a plain
``urgap`` installation without any of the ``server`` extras. A single JSON endpoint,
``/api/installation.json``, describes the local installation so the page can show
which UNodes and backends are actually available.

:func:`export_static_site` writes the same page plus a frozen copy of that endpoint
to a folder. That is how the page becomes the landing page of the GitHub Pages site,
with the Sphinx documentation under :data:`DOCS_PATH` (see
``docs/build_pages_site.py``).
"""

import collections
import functools
import json
import logging
import pkgutil
import shutil
import threading
import urllib.parse
import webbrowser

from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import PackageNotFoundError, metadata
from pathlib import Path
from typing import Any, ClassVar

import click

import urgap

from urgap.util import sort_versions

logger = logging.getLogger(__name__)

# Everything the browser loads (HTML, CSS, JavaScript) lives in this folder.
EXPLAIN_ROOT = Path(__file__).parent / "website"
INSTALLATION_ENDPOINT = "/api/installation.json"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 2001
DOCS_PATH = "docs/"
"""Where the Sphinx documentation lives relative to the published explainer page."""


def _available_schemes(manager: object) -> list[str]:
    """Return the sorted backend keys a UBackendManager discovered.

    Args:
        manager: Any urgap backend manager exposing ``available_io_classes``.

    Returns:
        Sorted list of registered schemes, empty if the manager is unavailable.
    """
    return sorted(getattr(manager, "available_io_classes", {}) or {})


def _available_umeta_interfaces() -> list[str]:
    """Return the UMeta interface modules shipped in ``urgap.umeta.io``.

    Returns:
        Sorted list of interface names (e.g. ``sqlite3``), private modules excluded.
    """
    import urgap.umeta.io

    return sorted(
        name
        for _, name, is_pkg in pkgutil.iter_modules(urgap.umeta.io.__path__)
        if not is_pkg and not name.startswith("_") and name != "dummy"
    )


def _available_unodes() -> list[dict[str, Any]]:
    """Group the discovered UNodes by name, test nodes excluded.

    Returns:
        List of ``{"name": ..., "versions": [{"version": ..., "port": ...}]}``
        sorted by name, versions sorted ascending and ``latest`` left out. The
        port is the one ``uctl run upi-server`` serves that version on.
    """
    unode_manager = urgap.instances.unode_manager
    ports = getattr(unode_manager, "unode_port_mapping", {})
    versions = collections.defaultdict(list)
    for identifier in unode_manager.wrapper_lookup:
        if ":" not in identifier or "TestNode" in identifier:
            continue
        name, version = identifier.split(":", 1)
        if version != "latest":
            versions[name].append(identifier)
    return [
        {
            "name": name,
            "versions": [
                {
                    "version": identifier.split(":", 1)[1],
                    "port": ports.get(identifier),
                }
                for identifier in sorted(versions[name], key=sort_versions)
            ],
        }
        for name in sorted(versions)
    ]


def _documentation_url() -> str | None:
    """Return the URL of the published Sphinx documentation.

    The ``Documentation`` project URL points at the GitHub Pages site, whose
    landing page is this explainer, the Sphinx docs live under :data:`DOCS_PATH`.

    Returns:
        Absolute URL of the Sphinx docs, None if the metadata has no such URL.
    """
    try:
        project_urls = metadata("urgap").get_all("Project-URL") or []
    except PackageNotFoundError:
        return None
    for entry in project_urls:
        label, _, url = entry.partition(",")
        if label.strip().lower() == "documentation" and url.strip():
            return urllib.parse.urljoin(url.strip().rstrip("/") + "/", DOCS_PATH)
    return None


def collect_installation_info() -> dict[str, Any]:
    """Describe the local urgap installation for the explainer page.

    Every part is collected independently, so one failing lookup (e.g. a broken
    third party import) only blanks that part instead of the whole page.

    Returns:
        JSON serialisable dictionary with version, config highlights, UNodes and
        the backends available for UFile IO, UMeta, credentials and message buses.
    """
    collectors = {
        "unodes": _available_unodes,
        "ufile_schemes": lambda: _available_schemes(
            urgap.instances.ufile_io_manager,
        ),
        "credential_schemes": lambda: _available_schemes(
            urgap.instances.ucredential_manager,
        ),
        "message_bus_schemes": lambda: _available_schemes(
            urgap.instances.umessagebus_manager,
        ),
        "umeta_interfaces": _available_umeta_interfaces,
    }
    info: dict[str, Any] = {
        "version": urgap.__version_str__,
        "umeta": urgap.config.get("umeta"),
        "hash_algorithm": urgap.config.get("hash_algorithm"),
        "port_range": urgap.config.get("URGAP_PORT_RANGE", [42000, 50000]),
        "docs_url": _documentation_url(),
    }
    for key, collector in collectors.items():
        try:
            info[key] = collector()
        except Exception:
            logger.exception("Could not collect %s for the explainer page", key)
            info[key] = []
    return info


class ExplainRequestHandler(SimpleHTTPRequestHandler):
    """Serve the explainer page and the installation endpoint.

    Static files are served from ``directory`` only, the standard library handler
    already rejects paths escaping it.
    """

    installation_info: ClassVar[dict[str, Any]] = {}

    def do_GET(self) -> None:  # noqa: N802 - name required by BaseHTTPRequestHandler
        """Answer the installation endpoint or fall back to static files."""
        if self.path.split("?", 1)[0] == INSTALLATION_ENDPOINT:
            self._send_json(self.installation_info)
            return
        super().do_GET()

    def end_headers(self) -> None:
        """Disable caching so an upgraded urgap never shows a stale page."""
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _send_json(self, data: dict[str, Any]) -> None:
        body = json.dumps(data).encode("utf-8")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        """Route access logs to the urgap logger instead of stderr."""
        logger.debug("%s - %s", self.address_string(), format % args)


def create_explain_server(
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
    installation_info: dict[str, Any] | None = None,
) -> ThreadingHTTPServer:
    """Create (but do not start) the HTTP server for the explainer page.

    Args:
        host: Interface to bind to.
        port: Port to bind to, 0 picks a free port.
        installation_info: Data for the installation endpoint, collected from
            the running urgap if omitted.

    Returns:
        Bound server, call ``serve_forever()`` to start serving.
    """
    if installation_info is None:
        installation_info = collect_installation_info()
    handler = type(
        "BoundExplainRequestHandler",
        (ExplainRequestHandler,),
        {"installation_info": installation_info},
    )
    return ThreadingHTTPServer(
        (host, port),
        functools.partial(handler, directory=str(EXPLAIN_ROOT)),
    )


def export_static_site(
    target_dir: Path | str,
    installation_info: dict[str, Any] | None = None,
    docs_url: str | None = None,
) -> Path:
    """Write the explainer page to ``target_dir`` so any static host can serve it.

    The installation endpoint becomes a plain ``api/installation.json`` file,
    marked with ``"snapshot": true`` so the page says it describes the urgap
    build it was exported from rather than the reader's own installation.

    Args:
        target_dir: Folder to write to, created if missing. Existing files with
            the same names are overwritten, others are left alone.
        installation_info: Data for the installation file, collected from the
            running urgap if omitted.
        docs_url: Where the page links to for the full documentation, e.g.
            :data:`DOCS_PATH` when the Sphinx docs are published next to it.
            Defaults to the ``docs_url`` of ``installation_info``.

    Returns:
        The folder the page was written to.
    """
    target = Path(target_dir)
    shutil.copytree(
        EXPLAIN_ROOT,
        target,
        dirs_exist_ok=True,
        ignore=shutil.ignore_patterns("__pycache__", ".*"),
    )
    if installation_info is None:
        installation_info = collect_installation_info()
    snapshot = {**installation_info, "snapshot": True}
    if docs_url is not None:
        snapshot["docs_url"] = docs_url
    endpoint = target / INSTALLATION_ENDPOINT.lstrip("/")
    endpoint.parent.mkdir(parents=True, exist_ok=True)
    endpoint.write_text(json.dumps(snapshot, indent=1), encoding="utf-8")
    return target


def server_url(server: ThreadingHTTPServer) -> str:
    """Return the URL a browser can use to reach ``server``.

    Args:
        server: A bound explainer server.

    Returns:
        ``http://host:port/`` with wildcard hosts replaced by localhost.
    """
    host, port = server.server_address[:2]
    if host in {"0.0.0.0", "::", ""}:
        host = "localhost"
    if ":" in host:
        host = f"[{host}]"
    return f"http://{host}:{port}/"


@click.command()
@click.option(
    "--host",
    default=DEFAULT_HOST,
    show_default=True,
    help="Interface to bind to. Use 0.0.0.0 to share the page on your network.",
)
@click.option(
    "--port",
    "-p",
    default=DEFAULT_PORT,
    show_default=True,
    type=click.IntRange(0, 65535),
    help="Port to serve on, 0 picks a free port.",
)
@click.option(
    "--no-browser",
    is_flag=True,
    default=False,
    help="Do not open the page in a web browser.",
)
def explain(host: str, port: int, no_browser: bool) -> None:
    """Host a web page with visual explanations of how urgap works."""
    try:
        server = create_explain_server(host=host, port=port)
    except OSError as e:
        msg = f"Could not start the explainer on {host}:{port}: {e}"
        raise click.ClickException(msg) from e

    url = server_url(server)
    click.secho(f"Serving the urgap explainer on {url}", fg="bright_green")
    click.echo("Press Ctrl+C to stop.")
    if not no_browser:
        threading.Timer(0.5, webbrowser.open_new_tab, args=(url,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        click.echo("\nStopping the urgap explainer.")
    finally:
        server.server_close()
