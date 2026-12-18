"""Keep the project-memory skill consistent with the code it describes."""

import re

from pathlib import Path

import click
import pytest

from urgap.uctl.uctl import cli

REPO_ROOT = Path(__file__).parents[2]
MEMORY_ROOT = REPO_ROOT / "project-memory"
SKILL_FILE = MEMORY_ROOT / "SKILL.md"
REFERENCES = sorted((MEMORY_ROOT / "references").glob("*.md"))
MARKDOWN_FILES = sorted(MEMORY_ROOT.rglob("*.md"))

SOURCE_PATH = re.compile(r"\burgap/[\w/]+\.py\b")
MARKDOWN_LINK = re.compile(r"\]\(([^)#\s]+)(?:#[^)]*)?\)")
# Commands written as code: inside backticks or at the start of a code block line.
UCTL_COMMAND = re.compile(r"(?:^|`)uctl ([a-z][\w-]*)(?: ([a-z][\w-]*))?", re.MULTILINE)


def _frontmatter(text):
    lines = text.splitlines()
    assert lines[0] == "---", "SKILL.md must start with a --- frontmatter block"
    end = lines.index("---", 1)
    fields = {}
    for line in lines[1:end]:
        key, _, value = line.partition(":")
        fields[key.strip()] = value.strip()
    return fields


def test_skill_frontmatter():
    fields = _frontmatter(SKILL_FILE.read_text())
    assert fields.get("name") == MEMORY_ROOT.name
    assert re.fullmatch(r"[a-z0-9-]{1,64}", fields["name"])
    assert 50 < len(fields.get("description", "")) <= 1024
    assert "Use when" in fields["description"]


def test_every_reference_is_in_the_topic_table():
    assert REFERENCES, "project-memory/references is empty"
    linked = set(MARKDOWN_LINK.findall(SKILL_FILE.read_text()))
    missing = [p.name for p in REFERENCES if f"references/{p.name}" not in linked]
    assert not missing, f"not listed in SKILL.md: {missing}"


def test_references_are_plain_markdown():
    for reference in REFERENCES:
        assert not reference.read_text().startswith("---"), reference.name


@pytest.mark.parametrize(
    "md_file",
    MARKDOWN_FILES,
    ids=lambda p: str(p.relative_to(MEMORY_ROOT)),
)
def test_relative_links_resolve(md_file):
    for target in MARKDOWN_LINK.findall(md_file.read_text()):
        if "://" in target:
            continue
        assert (md_file.parent / target).is_file(), f"broken link {target}"


@pytest.mark.parametrize(
    "md_file",
    MARKDOWN_FILES,
    ids=lambda p: str(p.relative_to(MEMORY_ROOT)),
)
def test_referenced_source_files_exist(md_file):
    for path in SOURCE_PATH.findall(md_file.read_text()):
        assert (REPO_ROOT / path).is_file(), f"{path} does not exist"


@pytest.mark.parametrize(
    "md_file",
    MARKDOWN_FILES,
    ids=lambda p: str(p.relative_to(MEMORY_ROOT)),
)
def test_mentioned_uctl_commands_exist(md_file):
    ctx = click.Context(cli)
    for first, second in UCTL_COMMAND.findall(md_file.read_text()):
        command = cli.get_command(ctx, first)
        assert command is not None, f"uctl {first} does not exist"
        if second and isinstance(command, click.Group):
            sub = command.get_command(ctx, second)
            assert sub is not None, f"uctl {first} {second} does not exist"
