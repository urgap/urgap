import pytest

from fastmcp import Client, FastMCP

import urgap

from urgap.uctl.mcp.prompts import register_prompts
from urgap.uctl.mcp.register_helpers import mylabdata_host


@pytest.fixture
def prompt_client():
    """Provide an in-memory client connected to a server with the urgap prompts."""
    server = FastMCP("urgap prompts test server")
    register_prompts(server)
    return Client(server)


def _first_text(result):
    """Extract the text of the first message of a get_prompt result."""
    assert result.messages, "Prompt has no messages"
    return result.messages[0].content.text


@pytest.mark.asyncio
async def test_register_prompts_registers_all(prompt_client):
    async with prompt_client as client:
        prompts = {prompt.name for prompt in await client.list_prompts()}

    assert {
        "mylabdata_urgap_storage_base_uri_pattern",
        "google_bucket_urgap_storage_base_uri_pattern",
        "urun_default_dict",
    }.issubset(prompts)


@pytest.mark.asyncio
async def test_prompt_arguments_are_derived_from_the_signature(prompt_client):
    """Name, description and arguments come from FastMCP, not from hand written metadata."""
    async with prompt_client as client:
        prompts = {prompt.name: prompt for prompt in await client.list_prompts()}

    mylabdata = prompts["mylabdata_urgap_storage_base_uri_pattern"]
    arguments = {argument.name: argument for argument in mylabdata.arguments}

    assert set(arguments) == {"equipment_id", "task_id", "env"}
    assert arguments["equipment_id"].required is True
    assert arguments["task_id"].required is True
    assert arguments["env"].required is False
    assert "Mylabdata equipment ID" in arguments["equipment_id"].description


@pytest.mark.asyncio
async def test_mylabdata_prompt_variants(prompt_client, monkeypatch):
    monkeypatch.setitem(urgap.config, "mylabdata_uat_host", "mld-uat.test")
    monkeypatch.setitem(urgap.config, "mylabdata_prod_host", "mld-prod.test")
    async with prompt_client as client:
        # UAT (and DEV)
        p_uat = await client.get_prompt(
            "mylabdata_urgap_storage_base_uri_pattern",
            {"equipment_id": "123456", "task_id": "24-0000001-A1", "env": "uat"},
        )
        assert _first_text(p_uat) == "mylabdata://mld-uat.test/123456/24-0000001-A1"

        p_dev = await client.get_prompt(
            "mylabdata_urgap_storage_base_uri_pattern",
            {"equipment_id": "EID", "task_id": "TID", "env": "dev"},
        )
        assert _first_text(p_dev) == "mylabdata://mld-uat.test/EID/TID"

        # PROD
        p_prod = await client.get_prompt(
            "mylabdata_urgap_storage_base_uri_pattern",
            {"equipment_id": "EID", "task_id": "TID", "env": "prod"},
        )
        assert _first_text(p_prod) == "mylabdata://mld-prod.test/EID/TID"

        p_unknown = await client.get_prompt(
            "mylabdata_urgap_storage_base_uri_pattern",
            {"equipment_id": "EID", "task_id": "TID", "env": "qa"},
        )
        txt_unknown = _first_text(p_unknown).lower()
        assert "unknown" in txt_unknown
        assert "uat" in txt_unknown
        assert "prod" in txt_unknown

        # env defaults to uat
        p_default = await client.get_prompt(
            "mylabdata_urgap_storage_base_uri_pattern",
            {"equipment_id": "EID", "task_id": "TID"},
        )
        assert _first_text(p_default) == "mylabdata://mld-uat.test/EID/TID"
        assert p_default.description == (
            "Mylabdata urgap storage base uri pattern for EID TID in uat"
        )


@pytest.mark.asyncio
async def test_google_bucket_prompt(prompt_client):
    async with prompt_client as client:
        result = await client.get_prompt(
            "google_bucket_urgap_storage_base_uri_pattern",
            {"project_id": "my-project", "bucket": "my-bucket"},
        )

    assert _first_text(result) == "gcs://my-project/my-bucket"


@pytest.mark.asyncio
async def test_urun_default_dict_prompt_contains_key_sections(prompt_client):
    async with prompt_client as client:
        result = await client.get_prompt("urun_default_dict", {})

    text = _first_text(result)
    assert "The urgap configuration dictionary" in text
    assert '"parameters": {' in text
    assert '"unode_parameters": {' in text


def test_mylabdata_host_falls_back_to_placeholders(monkeypatch):
    """Installs whose urgap.json predates the mylabdata_*_host keys."""
    monkeypatch.delitem(urgap.config, "mylabdata_uat_host", raising=False)
    monkeypatch.setitem(urgap.config, "mylabdata_prod_host", None)

    assert mylabdata_host("uat") == "mylabdata-files.uat.example.com"
    assert mylabdata_host("prod") == "mylabdata-files.example.com"
