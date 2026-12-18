# Running UNodes and pipelines

For the model behind this (output naming, rerun rules), see the
[concepts.md](concepts.md).

## Minimal run

```python
import urgap

csv = urgap.UFile(
    uri=f"https://raw.githubusercontent.com/mwaskom/seaborn-data/master?uftype={urgap.uftypes.any.CSV}#iris.csv"
)
urun_dict = urgap.URunDict(
    {
        "parameters": {"FilterTabularToCSV:1.0.0": {"-q": "`species` == 'setosa'"}},
        "unode_parameters": {"storage_base_uri": "file:///tmp/urgap_out"},
    }
)
node = urgap.init_unode("FilterTabularToCSV:1.0.0")
assert node is not None, "unknown UNode, see `uctl info unodes`"
outputs = node.run(ufiles=urgap.UFileList([csv]), urun_dict=urun_dict)
print(outputs.as_uri_list(), outputs[0].path)   # .path downloads to scratch
```

## Rules that matter

1. **Identify nodes as `Name:version`** (e.g. `FilterTabularToCSV:1.0.0`).
   `init_unode` returns **None** for unknown names instead of raising. List the
   available nodes with `uctl info unodes`. Avoid `:latest` in pipelines: it
   needs `unode_parameters["latest_exe_paths"]`, and its port and name can move.
2. **Key tool parameters by the same identifier**:
   `parameters={"Name:version": {"--flag": value}}`. One URunDict can hold
   parameters for every node in a pipeline. Each node reads only its own key.
   A parameter with value `None` is usually skipped by the wrapper.
3. **Inputs** can be a `UFileList`, a list of `UFile`, a list of URI strings, or
   nested lists of earlier outputs. They are flattened and de-duplicated.
   Inputs whose uftype the node does not accept are **dropped** (only a warning
   is logged). A matched uftype with too few or too many files raises
   `ValueError`. If nothing is left, `run` raises `OSError("Input list is empty ...")`.
   Note that a required uftype with zero matching files is not caught by the
   filter. Give inputs a `?uftype=…` tag when the suffix is ambiguous.
4. **Outputs** go to `unode_parameters["storage_base_uri"]`. When it is unset,
   urgap uses the storage base shared by all inputs. With inputs from several
   bases and no `storage_base_uri`, `run` raises `TypeError`. Set it explicitly
   in pipelines.
5. **`run` returns a `UFileList`**. Pass it straight into the next node. Use
   `.as_uri_list()` when an orchestrator needs plain strings.
6. **Use one URunDict per pipeline.** The workflow ID (`urun_dict.wid`) is
   created with the dict, groups every run in UMeta, and names the scratch
   folder. `run` deep-copies the dict, so reusing it is safe.
7. **Reruns** happen only when expected outputs are missing, or when
   `force=True`. To recompute, pass `force=True`, change a result-relevant
   parameter, or delete the outputs. Changing a parameter listed in the node's
   `parameters_not_triggering_rerun` (e.g. `--threads`) does **not** rerun.
8. **Per-call overrides**: `node.run(ufiles, urun_dict, force=True)`. Keyword
   arguments are merged into `unode_parameters` for that call, with a warning.

## Chaining nodes

```python
urun_dict = urgap.URunDict(
    parameters={
        "FilterTabularToCSV:1.0.0": {"-q": "`spectrum_id` > 3000"},
    },
    unode_parameters={"storage_base_uri": "gcs://my-bucket"},
    user_dict={"project": "demo"},          # stored with every trace in UMeta
)
filtered = urgap.init_unode("FilterTabularToCSV:1.0.0").run(ufiles=["gcs://raw#data.csv"], urun_dict=urun_dict)
archive = urgap.init_unode("CompressToTar:1.0.0").run(ufiles=filtered, urun_dict=urun_dict)
```

Running the script again skips both steps. If only the filter query changes, the
filter reruns, and CompressToTar reruns too because its input hash changed.

## `unode_parameters` you will use

| key | default | meaning |
|---|---|---|
| `storage_base_uri` | None | Where outputs are uploaded, e.g. `gcs://bucket`, `file:///abs/path` |
| `force` | False | Execute even if outputs exist |
| `remote_url` | None | Run on a `upi-server` at this base URL (no port) |
| `remote_execution_timeout` | 7200 | Seconds to wait for a remote run |
| `skip_pre_checks` | False | Skip the check that third-party tools are installed |
| `additional_filters` | None | Extra input filter by uftype and tags, e.g. `{uftype: {"tags": {"QC": "good"}}}` |
| `prefix`, `run_folder_name`, `skip_data_versioning`, `override_folder_creation` | | Change the output object name (see [pac-and-rerun.md](pac-and-rerun.md)) |
| `retain_uftype` | False | Outputs take the input's uftype when both are unique |
| `remove_temporary_files` | False | Delete temp files the wrapper registered |
| `file_io_timeout` | None | After a run longer than this many seconds, rebuild output IO clients before upload |
| `latest_exe_paths` | {} | Executable per `Name:latest` identifier |
| `crash_on_resource_crash` | True | Raise `RuntimeError` when the tool exits non-zero. When False, the run is marked crashed and returns `UFileList([None])` |

The full URunDict structure, including the runtime-only keys, is in
[urun-dict.md](urun-dict.md).

## Other ways to execute the same node

All of them run the identical `run()` code. Only the transport changes.

| mode | how | notes |
|---|---|---|
| Local | `node.run(...)` | Default; the tool runs in this process via subprocess |
| HTTP microservice | server: `uctl run upi-server -n Name:version`; client: `unode_parameters["remote_url"] = "http://host"` | POSTs to `<remote_url>:<port>/v1/run`. The port comes from the sorted node list starting at 42000, so client and server need the same urgap version |
| MCP tools | `uctl run upi-server -n Name:version --mcp-port 8000`, or `uctl run mcp-server -p 8000` for general urgap tools | Tool descriptions include `META_INFO["parameter_examples"]` |
| Message bus worker | `uctl run upi-server -n Name:version --via-message-bus <cred_key>` | Azure Service Bus or GCP Pub/Sub; one message is one run |
| Orchestrators | `urgap.uhelpers.prefect`, `urgap.uhelpers.beam`, `urgap.uhelpers.nextflow` | Pass `dict(urun_dict)` as JSON and URIs as strings between tasks |

Message formats, worker options and port rules:
[execution-modes.md](execution-modes.md).

## Inspecting results

- `outputs[i].as_uri()`, `.object_name`, `.ucfs`, `.tags`, `.path`, `.parents`.
- `uctl describe wid <WID>`, `pac_id <pac_id>`, `object <object_name>`,
  `ucfs -u <ucfs>` and `history <Name:version> --last 10` look up runs in UMeta
  (see [uctl.md](uctl.md)).
- The log line `Finished execution of <Name> node with utrace.id …` ends each
  run. Rerun reasons are logged by `UTrace.info()`.

## Troubleshooting

| symptom | cause / fix |
|---|---|
| `AttributeError: 'NoneType' object has no attribute 'run'` | `init_unode` got an unknown identifier. Check `uctl info unodes` |
| `TypeError: UNode.run() function requires URunDict.` | Pass a `urgap.URunDict`, not a plain dict |
| `ValueError: Received only N files with datatype …` / `OSError: Input list is empty` | Wrong uftypes or counts. Inspect `[f.uftype for f in inputs]` and the node's `META_INFO["input_uftypes"]`. Look for "Filtered … UFile" warnings |
| `TypeError: … storage_base_uri must be defined explicitly` | Inputs from several storage bases. Set `storage_base_uri` |
| `FileNotFoundError: Expected output file not found in scratch path` | The tool did not write an expected output. Check the command (`utrace.urun_dict.command_list`) and the tool's stdout |
| Run skipped but you expected a run | Outputs with the same PaC name already exist. Use `force=True`, or check whether the changed parameter is in `parameters_not_triggering_rerun` |
| Run repeated every time | Outputs never reach storage (upload fails or wrong `storage_base_uri`), or a parameter value is not stable (e.g. a timestamp or random path) |
| Each node has a different WID | A new URunDict is created per node. Reuse one |
| Remote run hits the wrong node or port | Client and `upi-server` run different urgap versions |
| Missing credentials for `azure://…` or `gcs://…` | Register the storage in `credentials_lookup.json` (see [backends.md](backends.md)) |
