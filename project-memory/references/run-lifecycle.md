# Life of `unode.run()` step by step

Source: `UNodeBase.run`, `_run_locally`, `_run_remotely` and `execute_rerun` in
`urgap/unode.py`; `UTrace` in `urgap/utrace.py`.

## 0. Getting a node

`urgap.init_unode("Name:version")` → `UNodeManager.init_unode`:

- Looks the identifier up in `wrapper_lookup`. That lookup is built from every
  module in the `urgap.unodes` and `urgap.wrappers` namespace packages.
- Imports the class. Sets `META_INFO["unode_version"]` and
  `META_INFO["unode_full_identifier"]` (e.g. `"Bowtie:1.3.1"`).
- Checks third-party requirements and whether the resource is available, and
  logs at debug level when something is missing.
- Returns **None** (no exception) for unknown identifiers. Always check the
  result.

`Name:latest` maps to the highest declared version, unless the class sets
`META_INFO["is_old"]`. A `:latest` node takes its executable from
`urun_dict["unode_parameters"]["latest_exe_paths"]["Name:latest"]`.

## 1. `run(ufiles, urun_dict, **kwargs)`

1. Raise `TypeError` unless `urun_dict` is a `URunDict`, then `deepcopy` it.
2. Unless `skip_pre_checks` is set, run `_pre_checks()`. It checks for required
   third-party installations and uftype specs with `min`/`max`. It only logs
   problems and never stops the run.
3. `kwargs` are merged into `urun_dict.unode_parameters`, with a warning.
4. If `remote_url` is set, go to **remote**. Otherwise go to **local**.

## 2a. Remote (`_run_remotely`)

- POST to `<remote_url>:<port>/v1/run`. The port is
  `urgap.instances.unode_manager.unode_port_mapping[unode_full_identifier]`.
- Payload: `urun_dict` (with `is_remote_run = True`), input URIs, the client's
  `urgap.config` and its ingested credential entries.
- Waits up to `remote_execution_timeout` seconds (default 7200). Returns the
  remote outputs as a UFileList.
- Ports are derived from the sorted node list, so client and server must run the
  **same urgap version**.

## 2b. Local (`_run_locally`)

1. Normalise the inputs: None becomes an empty list, a list of strings becomes
   `UFileList.from_uri_list`, and other lists become `UFileList(...)`.
   `create_flat_and_non_redundant_list()` flattens nested lists (e.g. the outputs
   of several upstream nodes) and removes duplicates.
2. `urgap.scratch_disk = urgap.scratch_disk_base / urun_dict.wid`.
3. Create the `UTrace`. It copies the URunDict, keeps the WID, and registers
   `META_INFO` under `urun_dict["unode_rinfo"]["meta_info"]`.
4. `ut.filter_input_files` keeps only inputs that match
   `META_INFO["input_uftypes"]` and `unode_parameters["additional_filters"]`:
   - Matching walks the uftype tree, so `.any.csv` satisfies `any.TABULAR`.
   - Non-matching files are dropped with a warning.
   - A matched uftype with too few or too many files raises `ValueError`.
   - When nothing is left, it raises `OSError("Input list is empty ...")`.
   - A required uftype with zero matching files is not detected here.
5. `reasons = ut.evaluate_if_rerun_is_required()`. This computes the expected
   output URIs (see `pac-and-rerun.md`) and checks the remote store.
6. **Reasons present**, so `execute_rerun`:
   1. Calls `preflight(utrace)`, `execute(utrace)`, `postflight(utrace)` in
      order, skipping any the class does not define. Each must return the
      UTrace, otherwise `TypeError`.
   2. `execute` (base class) runs `utrace.urun_dict.command_list` with
      `subprocess.run`, captures stdout and stderr, and checks the exit code.
   3. Every expected output must exist at its scratch path
      (`ufile.io.scratch_path`), otherwise `FileNotFoundError`.
   4. `fix_dynamic_output_file_names()` replaces `_of_N` with real counts.
   5. If execution took longer than `file_io_timeout`, the output UFiles are
      rebuilt so their IO clients reconnect.
   6. `upload_output_files()` adds the lineage tags (`parent_*`, `dot_str_*`)
      and uploads every output with its tags.
7. **No reasons**: the run is skipped. Existing remote outputs become the
   result and the duration is 0.
8. `ut.save_umeta_information()` records where each output ucfs lives and
   saves the UTrace.
9. If `remove_temporary_files` is set, temporary files registered by the
   wrapper are deleted.
10. Return `ut.output_files` (a `UFileList`).

## Where things are on disk

- Scratch copy of any UFile:
  `<scratch_disk_base>/<run wid>/<container_name>/<object_name>`.
- `scratch_disk_base` comes from config `scratch_disk`, plus a per-session
  folder. With `clean_scratch_at_exit` set, the session's WID folders are
  removed at interpreter exit.
- Executables: `$URGAP_HOME/resources/<exe_path>`, or the system `PATH` when
  `exe_path` starts with `$`.
