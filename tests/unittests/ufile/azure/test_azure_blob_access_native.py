import os

from urllib.parse import urlparse

import pytest

import urgap

# Storage base the test may write to, e.g. azure://<account>/<container>.
TARGET = os.environ.get("URGAP_TEST_AZURE_BLOB_URI")


def test_azure_native_io(tmp_file):
    if not TARGET:
        pytest.skip("Set URGAP_TEST_AZURE_BLOB_URI to run this test")
    parsed = urlparse(TARGET)
    try:
        urgap.instances.ucredential_manager.get_user(f"{parsed.scheme}://{parsed.netloc}")
    except KeyError:
        pytest.skip("Azure backend not available")
    with open(tmp_file, "w") as f:
        print("Tea, Earl Grey, hot.", file=f)
    uf = urgap.UFile.from_path_object(path_object=tmp_file, query="temp=hot")
    uf.rebase(uri=TARGET, upload=True)
    object_name = uf.object_name
    uf.purge_local()

    new_uf = urgap.UFile(uri=f"{TARGET}#{object_name}")
    assert "Earl Grey" in new_uf.path.read_text()
    assert new_uf.tags.get("temp", None) == "hot"
