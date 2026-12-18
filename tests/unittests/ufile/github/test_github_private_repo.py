import os

from pathlib import Path
from urllib.parse import urlparse

import pytest

import urgap

# Private repository the test may push a branch to, e.g. github://<host>/<org>/<repo>.
# Its main branch must contain README.md, docs/DataValidationReport.html and
# configuration/parameters.json (with "tables" in it).
REPO = os.environ.get("URGAP_TEST_GITHUB_REPO", "").rstrip("/")
ORG_AND_REPO = urlparse(REPO).path.strip("/")


def test_github_private_repo():
    if not REPO:
        pytest.skip("Set URGAP_TEST_GITHUB_REPO to run this test")
    try:
        urgap.instances.ucredential_manager.get_password(REPO)
    except KeyError:
        pytest.skip("Github backend not available")
    base_folder = Path(f"{urgap._test_folder}/data")
    content = Path("test_node_data/test.txt")
    git_target_branch = "fix/new_ufile"

    uf = urgap.UFile(
        uri=f"file://{base_folder.resolve()}?target-branch={git_target_branch}#{content}",
    )
    original_content = uf.path.read_text()
    # Test uploading the file from "main" to "new_ufile"
    uf.rebase(
        uri=f"{REPO}/main",
        upload=True,
    )

    object_name = uf.object_name
    uf.purge_local()

    new_uf = urgap.UFile(
        uri=f"{REPO}/{git_target_branch}#{object_name}",
    )

    # Test the existence on remote
    assert new_uf.remote_object_exists() is True
    # Test downloading the file
    new_uf.purge_local()
    assert new_uf.io.scratch_path.exists() is False
    new_uf.path
    assert new_uf.io.scratch_path.exists() is True
    # Test the content of the uploaded
    assert new_uf.path.read_text() == original_content

    # Test reading the content of the remote file
    uf = urgap.UFile(
        uri=f"{REPO}/main#configuration/parameters.json",
    )
    uf.purge_local()
    uf.download()
    assert "tables" in uf.path.read_text()

    assert (
        uf.io.remote_path
        == f"https://api.github.com/repos/{ORG_AND_REPO}/contents/configuration/parameters.json?ref=main"
    )

    assert uf.io.get_file_properties() == "configuration/parameters.json"
    assert uf.io.get_object() == "configuration/parameters.json"
    found_uris = uf.io.list_container_items()
    assert (
        f"{REPO}/main#docs/DataValidationReport.html"
        in found_uris
    )
    assert f"{REPO}/main#README.md" in found_uris

    # Test the file that doesn't exist
    uf = urgap.UFile(
        uri=f"{REPO}/main#configuration/this_doesnt_exist.txt",
    )
    assert uf.remote_object_exists() is False

    # Test existince of file
    uf = urgap.UFile(
        uri=f"{REPO}/main#configuration/parameters.json",
    )
    assert uf.remote_object_exists() is True

    uf = urgap.UFile(
        uri=f"{REPO}/main#configuration/parameters.json",
    )
    assert uf.remote_object_exists() is True
