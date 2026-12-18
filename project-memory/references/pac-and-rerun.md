# PaC naming and smart rerun in detail

All examples use the default `hash_algorithm` `md5`. The values were produced
with urgap itself.

## Parameter digest (`URunDict.rerun_params_hash`)

Source: `URunDict._calculate_hash_for_params(rerun_only=True)` in
`urgap/urun_dict.py`.

1. Take `urun_dict["parameters"][<unode_full_identifier>]`, e.g. the dict under
   `"FilterTabularToCSV:1.0.0"`. If that key is missing, urgap logs a warning and
   uses the whole `parameters` dict instead.
2. Drop keys listed in `META_INFO["parameters_not_triggering_rerun"]`.
3. Build `sorted([(key, value), …])` and `json.dumps` it with urgap's JSON
   encoder. Then round-trip it with `json.loads` and dump it again with
   `sort_keys=True`. Python's default separators apply (`", "` and `": "`).
4. Hash the UTF-8 bytes.

```python
json.dumps([["-q", "`species` == 'setosa'"]])
# '[["-q", "`species` == \'setosa\'"]]'  -> md5 220c0f59c58be8f6c34e7cecb4d8db3e
```

Bowtie:1.3.1 declares `parameters_not_triggering_rerun = ["--threads"]`:

| parameters | rerun_params_hash |
|---|---|
| `{"-v": 2, "--threads": 4}` | `acde82fd634f99dda5a604e14b46b20b` |
| `{"-v": 2, "--threads": 16}` | `acde82fd634f99dda5a604e14b46b20b` (same, so skipped) |
| `{"-v": 3, "--threads": 4}` | `e6ae19a478bbd54d273bd4a5b4ed5705` (new, so run) |

`URunDict.params_hash` is the same digest over *all* parameters. It is not
used for naming.

## Input digest (`UFileList.id` / `calculate_ucfs`)

Source: `UFileList.calculate_ucfs` in `urgap/ufile_list.py`.

1. Flatten the input list and remove duplicates.
2. Sort the UFiles. Hash each ucfs (`<object_name>@<hash>`) in order: the
   digest is updated with every UTF-8 string, which equals hashing their
   concatenation.

```python
ucfs = ["iris.csv@a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6",
        "extra.csv@00112233445566778899aabbccddeeff"]
md5("".join(sorted(ucfs)))  # 504525874b573cf5ce7119adeb0d14fe
```

Consequences:

- Input order does not matter.
- Location does not matter: the same file in two buckets has the same ucfs.
- Renaming a file (a new object name) or changing a byte (a new hash) changes
  the digest.

## Object name assembly (`UTrace`)

```
folder = f"{unode_full_identifier.replace(':', '_')}_w{wrapper_version['major']}"   # FilterTabularToCSV_1.0.0_w1
folder += "_" + rerun_params_hash                      # unless skip_data_versioning
stem   = folder + "/" + (prefix or "") + input_digest  # unless override_folder_creation
name   = f"{stem}_{n}_of_{max_n}{uftype}"              # e.g. …_1_of_1.any.csv
uri    = f"{storage_base_uri}?uftype={uftype}#{name}"
```

`unode_parameters` that change naming:

| key | effect |
|---|---|
| `run_folder_name` | replaces `<Name>_<version>_w<major>` |
| `skip_data_versioning` | drops `_<params hash>` from the folder |
| `prefix` | prepended to the input digest |
| `override_folder_creation` | drops the folder entirely: `<input digest>_<n>_of_<N><uftype>` |
| `storage_base_uri` | where outputs go. When unset, the single common storage base of all inputs is used. If inputs come from several bases, a `TypeError` is raised |
| `retain_uftype` | if input and output each have exactly one uftype, outputs take the input's uftype |

The `pac_id` stored in UMeta is the stem (`folder/input_digest`).

## Output counts and `_of_N`

`UTrace.populate_minimal_output_file_list` pre-creates the expected outputs from
`META_INFO["output_uftypes"]`:

| spec | pre-created |
|---|---|
| `min == max == k` | `_1_of_k` … `_k_of_k` |
| `max == -1` (unbounded) or `min < max` | one `_1_of_N` (dynamic group) |
| `min == 0` | nothing; the wrapper adds it with `utrace.extend_output_files_by_uftype(uftype)` if it produces one |

After execution, `UFileList.complete_file_counts()` renames `_of_N` to the real
count, e.g. `_of_3`.

## Rerun decision (`UTrace.evaluate_if_rerun_is_required`)

```
if unode_parameters["force"]:      reasons = ["You used (the) Force!"]
else, per output uftype group:
  dynamic group (1_of_N):          run if fewer remote objects match
                                    #<pac_id>_<n>_of_<m><uftype> than the group's min
  fixed group:                      run if any expected object is missing remotely
```

Only existence is checked, not content. If an output was deleted or never
uploaded, the node runs again. If a stale object with the right name exists,
it is reused.

On a skip, `fix_dynamic_output_file_names` returns the remote objects that were
found. The UTrace is stored with `duration_seconds = 0`.

## Things that do **not** change names

- Parameters listed in `parameters_not_triggering_rerun`.
- Input order, or the storage location of inputs.
- `user_dict`, `wid`, and other `unode_parameters` such as `remote_url` or
  `force`.
- Wrapper minor or patch version.

## Things that **do** change names

- Any other parameter value, or a parameter added or removed.
- Different input bytes or input object names.
- Tool version (`Name:version`) or wrapper major version.
- `hash_algorithm` (all digests change).
