import os

from pathlib import Path
from urllib.parse import urlparse

import pytest

import urgap

# Storage base the test may write to, including any query it needs, e.g.
# az-dl://<account>/<path>?tenant-id=<tenant id>&client-id=<client id>.
TARGET = os.environ.get("URGAP_TEST_AZURE_DATALAKE_URI")


def test_azure_datalake_native_io():
    if not TARGET:
        pytest.skip("Set URGAP_TEST_AZURE_DATALAKE_URI to run this test")
    parsed = urlparse(TARGET)
    try:
        urgap.instances.ucredential_manager.get_user(f"{parsed.scheme}://{parsed.netloc}")
    except KeyError:
        pytest.skip("Azure backend not available")
    base_folder = Path(f"{urgap._test_folder}/data")
    content = Path("test_node_data/test.txt")

    uf = urgap.UFile(uri=f"file://{base_folder.resolve()}?temp=hot#{content}")
    separator = "&" if parsed.query else "?"
    uf.rebase(uri=f"{TARGET}{separator}temp=hot", upload=True)

    object_name = uf.object_name
    uf.purge_local()

    new_uf = urgap.UFile(uri=f"{TARGET}#{object_name}")

    assert new_uf.remote_object_exists() is True

    assert new_uf.path.read_text() in uf.path.read_text()

    new_uf.purge_local()
    assert new_uf.io.scratch_path.exists() is False
    new_uf.path
    assert new_uf.io.scratch_path.exists() is True

    assert new_uf.tags.get("temp", None) == "hot"
