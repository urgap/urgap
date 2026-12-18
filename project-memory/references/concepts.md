# How urgap works

urgap ("unified resource governance and data provenance") wraps tools as **UNodes**
that read and write **UFiles** on any storage backend. Outputs are named after what
produced them (**Provenance as Code**), so urgap knows when work has already been
done and skips it (**smart rerun**). An interactive version of this material is
served by `uctl explain` and published as the landing page of the docs site.

## Core objects

| Object | Source | Role |
|---|---|---|
| `urgap.UFile` | `urgap/ufile/ufile.py` | One file, addressed by a URI. `.path` downloads it to scratch on demand. |
| `urgap.UUri` | `urgap/ufile/uuri.py` | Parsed URI: scheme, location, query tags, fragment (= object name). |
| `urgap.UFileList` | `urgap/ufile_list.py` | List of UFiles: uftype filtering, parallel download/upload, combined input hash (`.id`). |
| `urgap.URunDict` | `urgap/urun_dict.py` | JSON-serialisable run config: tool `parameters`, `unode_parameters`, `user_dict`, `wid`. |
| `urgap.UNodeBase` | `urgap/unode.py` | Base class of every UNode (tool wrapper). |
| `urgap.UTrace` | `urgap/utrace.py` | One execution: inputs, expected outputs, rerun reasons, timing. Saved to UMeta. |
| `urgap.UMeta` | `urgap/umeta/umeta.py` | Run metadata store, interface picked by the `umeta` config key. |

Process-wide singletons live in `urgap.instances` (`unode_manager`,
`ufile_io_manager`, `ucredential_manager`, `umessagebus_manager`,
`utelemetry_manager`). `urgap.init_unode` is `unode_manager.init_unode`.

## UFiles and identity

A UFile URI is `<scheme>://<location>?<query tags>#<object_name>`.

- **scheme** picks the storage IO backend: `file`, `https`, `azure`, `az-dl`,
  `az-smb`, `gcs`, `smb`, `github`, `git` (see [backends.md](backends.md)).
- **location** says where the storage is. `<scheme>://<location>` is the
  **storage base URI**, e.g. `gcs://my-bucket` or `file:///data/runs`.
- **fragment** is the **object name**, it may contain `/`. urgap always uses `#`
  to split location from name, because "which part is the container" differs per
  backend.
- **query** carries tags, e.g. `?uftype=.any.csv`. Values are type-inferred.

**Tags** are metadata stored with the file: in native object metadata where the
backend supports it, in a JSON sidecar `<file>.tag` for `file://`. Notable tags:

- `uftype`: the urgap file type.
- The **hash tag**, named after the `hash_algorithm` config value (default
  `md5`). If it is missing, `ufile.hash` computes it from the bytes, which
  downloads the file.
- `parent_0`, `parent_1`, … and `dot_str_0`, …: lineage written at upload time.
  They hold zlib-compressed, base64-encoded strings split into 1024-character
  chunks: the sorted parent object names and a networkx node-link graph.

**ucfs** (urgap canonical file signature) is `<object_name>@<hash>`, e.g.
`iris.csv@a1b2…`. It identifies a file independently of where it is stored, so the
same ucfs in two clouds is the same asset.

**uftypes** are dotted namespace strings defined as attributes of
`types.SimpleNamespace` objects in `urgap/uftypes/*.py`, e.g.
`urgap.uftypes.any.CSV == ".any.csv"`. A UFile without a `uftype` tag gets one
guessed from its suffix, else `urgap.uftypes.unknown.UNKNOWN`.

`ufile.path` resolves to
`<scratch_disk>/<session wid>/<run wid>/<container>/<object_name>` and downloads
when the scratch copy is missing or stale. Without a `scratch_disk` config, a
temporary directory is used. `ufile.rebase(uri)` moves a
UFile to another location or name. It keeps `uftype` but drops dynamic tags such
as hashes and `parent_*`, and records nothing in UMeta.

## Provenance as Code: output names

A UNode never lets the caller choose output names. Each output URI is
(`UTrace.get_output_file_uri`, `UTrace._generate_top_level_folder_name`):

```
<storage_base_uri>?uftype=<uftype>#<Name>_<version>_w<wrapper major>_<params hash>/<input hash>_<n>_of_<N><uftype>
```

Example: `file:///out?uftype=.any.csv#FilterTabularToCSV_1.0.0_w1_220c0f59c58be8f6c34e7cecb4d8db3e/504525874b573cf5ce7119adeb0d14fe_1_of_1.any.csv`

- **params hash** (`URunDict.rerun_params_hash`): hash of this node's
  `parameters` without the keys in `META_INFO["parameters_not_triggering_rerun"]`
  (e.g. `--threads`).
- **input hash** (`UFileList.id`): hash over the sorted ucfs of all inputs.
- **resource identifier**: name, tool version and wrapper major version.
- `<N>` is a number, or `N` while a dynamic output group is still open.

The exact algorithms, worked examples and the `unode_parameters` that alter the
name are in [pac-and-rerun.md](pac-and-rerun.md).

## Smart rerun

Before executing, `UTrace.evaluate_if_rerun_is_required()` builds the expected
output URIs and checks storage. Any of these reasons triggers execution:

1. `unode_parameters["force"]` is True: reason `"You used (the) Force!"`.
2. A fixed-count output does not exist remotely.
3. A dynamic output group (`_1_of_N`) has fewer remote objects than its `min`.

With no reasons the run is **skipped**: the existing outputs are returned, the
trace is saved with duration 0, and the tool is not run. Because names come from
inputs, resource and result-relevant parameters only, a changed thread count, a
shuffled input order or a pipeline fork reuses earlier results. A change to a
relevant parameter, a different input, a new tool version or wrapper major
version produces new names, and therefore a new run.

Downstream effect: if one step reruns with different results, its outputs get new
hashes, so every consumer gets a new input hash and reruns too. Steps that are not
downstream are skipped.

## Workflow ID, lineage and UMeta

- **WID**: generated when a `URunDict` is created (`u_<adjective>_<noun>_<verb>_<adjective>_<noun>`). It
  groups everything run with that dict and names the scratch folder. Reuse one
  URunDict per pipeline. Creating a new one per node gives each node its own WID.
- **Lineage** travels with the files (`parent_*` / `dot_str_*` tags), so any
  output can be traced back to its root inputs (`UFile.parents`,
  `UFile.provenance`, `UFile.create_lineage_graph()`).
- **UMeta** records each execution: pac_id (= output file stem), WID, node,
  parameters, command, input and output files, start time, duration and
  `user_dict`. It also records where each ucfs is stored. Query it with
  `uctl describe …` (see [uctl.md](uctl.md)). Interfaces: `sqlite3`
  (default), `postgresql`, `gcpsql`.
- **Telemetry**: runs open OpenTelemetry spans when
  `opentelemetry_exporter_type` is configured.

## Life of `unode.run(ufiles, urun_dict)`

1. Deep-copy the URunDict (the caller's dict is never mutated). Run pre-checks
   (third-party tools present, uftype specs valid) unless `skip_pre_checks`.
   They only log problems.
2. If `unode_parameters["remote_url"]` is set, POST the run to a `upi-server`
   and return its result.
3. Otherwise run locally:
   1. Point scratch at `<scratch_disk_base>/<wid>`. Flatten and de-duplicate
      the inputs.
   2. Build the UTrace and filter the inputs by `input_uftypes`.
   3. Evaluate rerun reasons.
   4. If there are reasons, run `preflight` → `execute` → `postflight`. Then
      verify every expected output exists in scratch, replace `_of_N` with real
      counts, and upload the outputs with lineage tags.
   5. If there are none, mark the run as skipped.
4. Save the UTrace to UMeta and return the output `UFileList`.

Step-by-step detail with the methods involved:
[run-lifecycle.md](run-lifecycle.md).

## Configuration and home folder

`URGAP_HOME` (default `~/.urgap`) holds the following:

- `urgap.json`: config. It is read into the flat dict `urgap.config`; change
  values with `uctl set config KEY VALUE`.
- `credentials_lookup.json`: where the secrets for each storage location live.
- `resources/`: a copy of `urgap/resources`, where UNodes look up their
  executables.

Config keys that change behaviour:

| Key | Default | Effect |
|---|---|---|
| `umeta` | `sqlite3` | UMeta interface (`sqlite3`, `postgresql`, `gcpsql`); URLs in `umeta-<name>-url` |
| `hash_algorithm` | `md5` | Hash for ucfs, params and input digests (any `hashlib` name) |
| `scratch_disk` | null (temp dir) | Base folder for per-WID scratch |
| `clean_scratch_at_exit` | true | Delete this session's scratch folders at exit |
| `update_resources` | false | Force-copy `urgap/resources` into `$URGAP_HOME/resources` at import |
| `max_parallel_cores` | null | Threads for parallel file moves |
| `URGAP_PORT_RANGE` | `[42000, 50000]` when absent | Port range for `upi-server` |
| `opentelemetry_*` | null | Trace export |
| `service_bus_*` | see [execution-modes.md](execution-modes.md) | Message bus workers (all transports) |
| `mylabdata_uat_host`, `mylabdata_prod_host` | `*.example.com` placeholders | MyLabData files API hosts used by the MCP prompts and resources |

Changing `hash_algorithm` changes every ucfs and output name. Treat it as a
one-time decision per storage.

## Related references

- [running-unodes.md](running-unodes.md): calling nodes, building pipelines, execution modes.
- [writing-a-unode.md](writing-a-unode.md): wrapping a new tool.
- [backends.md](backends.md): storage, credentials, message bus and UMeta backends.
- [uctl.md](uctl.md): the command line.
