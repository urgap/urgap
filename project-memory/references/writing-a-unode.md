# Writing a UNode

A UNode is a thin class that turns a tool into a standard urgap step. urgap
handles downloading inputs, naming and uploading outputs, smart rerun and
metadata. The wrapper only declares what goes in and out, and builds the
command line. Start from `urgap/unodes/filter_tabular_to_csv/filter_tabular_to_csv.py`.

## Checklist

1. Create `urgap/unodes/<snake_name>/__init__.py` (docstring only) and
   `urgap/unodes/<snake_name>/<snake_name>.py`. Group related tools in a
   subfolder, as in `urgap/unodes/transcriptomics/bowtie/`.
2. Define **exactly one class** in the module, a subclass of
   `urgap.unode.UNodeBase`. Discovery takes the alphabetically first class
   whose `__module__` is that module. Put helpers in a `_private.py` module:
   modules starting with `_` are skipped.
3. Fill in `META_INFO` (table below). Set `name` to the class name.
4. Implement `preflight` to build `utrace.urun_dict.command_list`. Add
   `postflight` only if outputs need fixing up.
5. Make the executable resolvable: on `PATH` (`"$tool"`) or shipped under
   `urgap/resources/`.
6. Check that `urgap.init_unode("<Name>:<version>")` works and that
   `uctl info unodes` lists the node. Add a test.

## Template

```python
"""Urgap MyTool wrapper."""

import urgap


class MyTool(urgap.unode.UNodeBase):
    """Urgap wrapper for mytool, which scores rows of tabular files."""

    META_INFO = {
        "name": "MyTool",
        "wrapper_version": {"major": 1, "minor": 0, "patch": 0},
        "versions": [
            {"version": "2.1.0", "exe_path": "$mytool"},                    # binary on PATH
            {"version": "1.0.0", "exe_path": "MyTool/1_0_0/mytool.py"},     # under urgap/resources
        ],
        "parameters_not_triggering_rerun": ["--threads"],
        "input_uftypes": {
            urgap.uftypes.any.CSV: {"min": 1, "max": -1},
        },
        "output_uftypes": {
            urgap.uftypes.any.CSV: {"min": 1, "max": 1},
        },
        "engine": None,
        "engine_type": ("io",),
        "citation": "Doe J. et al. MyTool (2024). https://doi.org/...",
        "parameter_examples": """
            {"--min-score": "0.5", "--threads": "4"}
            Use "--min-score" (float as string) to drop rows below that score.
        """,
    }

    def preflight(self, utrace: urgap.UTrace) -> urgap.UTrace:
        """Build the mytool command line."""
        params = utrace.urun_dict.parameters[self.META_INFO["unode_full_identifier"]]
        cmd = [str(self.exe_path)]                    # for a .py resource: ["python", str(self.exe_path)]
        for input_file in utrace.input_files:
            cmd.extend(["-i", str(input_file.path)])
        cmd.extend(["-o", str(utrace.output_files[0].path)])
        for key, value in params.items():
            if value is not None:
                cmd.extend([key, str(value)])
        utrace.urun_dict.command_list = cmd
        return utrace
```

## META_INFO keys

| key | required | meaning |
|---|---|---|
| `name` | yes | Same as the class name. Used in identifiers and output names |
| `wrapper_version` | yes | `{"major", "minor", "patch"}`. **Only `major` enters output names**: bump it when the wrapper changes results |
| `versions` | yes | `[{"version": "x.y.z", "exe_path": …}]`. Each becomes `Name:x.y.z`, and the highest is also `Name:latest` (unless `is_old`). Versions are parsed with `packaging.version.Version` |
| `input_uftypes` | yes | `{uftype: {"min": int, "max": int or -1}}` |
| `output_uftypes` | yes | Same format, using concrete uftypes |
| `parameters_not_triggering_rerun` | no | Parameter keys left out of the params hash (threads, memory, log level…) |
| `engine_type` | yes | Tuple of category strings, e.g. `("aligner", "ngs")`. Used to group nodes |
| `engine` | yes | `None` for versioned nodes |
| `citation` | yes | Listed in the docs' third-party page |
| `parameter_examples` | for MCP | Text shown to LLMs in the MCP tool description. Name the exact parameter keys |
| `requires` | no | Third-party requirements, e.g. `{"other_uftypes": {"python_packages": ["a2a-sdk"]}}`. Shown by `uctl info unodes`. When they are missing, the pre-checks only log it and the run goes on, so expect the tool call to fail |

urgap adds `unode_version` and `unode_full_identifier` at init time. Do not set
them yourself.

## uftypes

- Defined in `urgap/uftypes/<namespace>.py` as attributes of a
  `types.SimpleNamespace` named after the module, e.g.
  `compression.TAR = ".compression.tar"`. A new module is picked up
  automatically by `urgap/uftypes/__init__.py`.
- Input matching walks the **uftype tree** (`urgap.instances.utree_querier`). A
  file matches an input key if that key is its own uftype or an ancestor, e.g.
  `.any.csv` matches `any.TABULAR`, `any.ANY` and `.ANY`. Use broad parents for
  inputs and concrete types for outputs.
- Lookups inside the wrapper are **exact**: `utrace.input_files.get_path_objects_by_uftype(urgap.uftypes.any.CSV)`
  returns only files tagged `.any.csv`. If your input key is a parent type
  (e.g. `TABULAR`), iterate `utrace.input_files` instead.

## Inputs and outputs inside the flight methods

- `utrace.input_files`: a filtered `UFileList`. `uf.path` downloads to scratch.
- `utrace.output_files`: the expected outputs, already named by PaC. Write to
  `uf.path` and urgap uploads afterwards. Every expected output **must exist**
  after `postflight`, otherwise `FileNotFoundError`.
- `utrace.urun_dict.parameters[self.META_INFO["unode_full_identifier"]]`: this
  node's parameters.
- `self.exe_path`: the resolved executable (`Path`).

Output count specs:

| spec | what you get | what the wrapper does |
|---|---|---|
| `min == max == k` | `k` files `_1_of_k` … `_k_of_k` | write them all |
| `max == -1` or `min < max` | one `_1_of_N` | write it; for each extra file call `utrace.extend_output_files_by_uftype(uftype)` and write `utrace.output_files[-1].path`. urgap renames `_of_N` to the final count |
| `min == 0` | nothing | if produced, call `utrace.extend_output_files_by_uftype(uftype)` first (Bowtie does this for `--un`) |

## The three stages

- `preflight(utrace)`: prepare the inputs (symlinks, config files) and set
  `utrace.urun_dict.command_list`. It must return `utrace`.
- `execute(utrace)`: the base class runs `command_list` with `subprocess.run`,
  logs stdout and stderr, and raises on a non-zero exit (when
  `crash_on_resource_crash` is set). Only override it for work that is not a
  subprocess. Return `utrace`. Do not leave `command_list` empty: the base
  `execute` then crashes with `TypeError`. See `urgap/unodes/a2a_caller/a2a_caller.py`
  for an override.
- `postflight(utrace)`: optional. Move or rename what the tool wrote to the
  expected `uf.path`, create optional empty files, or compress. It must return
  `utrace`.

## Executables and resources

- `"exe_path": "$tool"`: resolved with `shutil.which("tool")`. The node counts
  as unavailable if the tool is not on `PATH`.
- `"exe_path": "MyTool/1_0_0/mytool.py"`: relative to
  `$URGAP_HOME/resources` (default `~/.urgap/resources`). The files are copied
  there from `urgap/resources/` at import, **only if they are missing**. While
  editing a resource, run `uctl set config update_resources true` (or delete
  the copy), otherwise the old script keeps running.

## Effects of changes on existing data

- Changing the command, defaults or wrapper behaviour in a way that changes
  results: bump `wrapper_version["major"]`. New output names mean everything
  reruns. Otherwise old outputs are silently reused.
- Adding a version entry: new identifier `Name:new`, and `:latest` moves.
- Adding or renaming nodes shifts `upi-server` ports for nodes sorted after it.
  Remote clients and servers must upgrade together.
- Adding a key to `parameters_not_triggering_rerun` changes the params hash of
  every run that sets that parameter, so their existing outputs are no longer
  found.

## Tests

- `tests/unittests/wrappers/` runs sanity checks over every node in
  `wrapper_lookup`. They must keep passing.
- Add a focused test that runs the node on tiny data, e.g. with the `tmp_dir`
  fixture from `tests/conftest.py` and data in `tests/data/`:

```python
def test_mytool_runs(tmp_dir):
    node = urgap.init_unode("MyTool:2.1.0")
    infile = urgap.UFile(uri=f"file://{urgap._test_folder}/data?uftype={urgap.uftypes.any.CSV}#unified_csvs/demo.csv")
    urd = urgap.URunDict(
        parameters={"MyTool:2.1.0": {"--min-score": "0.5"}},
        unode_parameters={"storage_base_uri": f"file://{tmp_dir}"},
    )
    out = node.run(ufiles=[infile], urun_dict=urd)
    assert out[0].path.exists()
    again = node.run(ufiles=[infile], urun_dict=urd)            # smart rerun: skipped
    assert again.as_uri_list() == out.as_uri_list()
```

- If the tool is not installed in CI, skip the test when
  `node.has_all_required_installations()` is False or `node.exe_path` is None.

## Third-party packages

UNodes are discovered in the `urgap.unodes` and `urgap.wrappers` namespace
packages. A separate distribution can ship
`urgap/unodes/<pkg>/<module>.py` without a top-level `urgap/__init__.py` (PEP
420), and its nodes appear in `wrapper_lookup`. The same pattern extends
`urgap.uftypes`, `urgap.ufile.io`, `urgap.ucredentials.io` and
`urgap.umessagebus.io`.
