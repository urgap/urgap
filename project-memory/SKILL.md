---
name: project-memory
description: Authoritative knowledge about the urgap codebase - UFiles and URIs, ucfs file identity, uftypes, Provenance as Code output naming and smart rerun, the life of unode.run(), URunDict, execution modes (upi-server, MCP, message bus, orchestrators), writing UNodes, storage/secret store/message bus/UMeta backends, credentials and the uctl command line. Use when answering questions about how urgap works, when writing or debugging code that uses or changes urgap, or when a urgap run or uctl command behaves unexpectedly.
---

# urgap project memory

urgap is a file-based data engineering framework. Tools are wrapped as UNodes,
files are addressed as UFiles, and every output is named after the code,
parameters and inputs that produced it, so identical work is skipped. The files
under `references/` were written from the code, not from older docs, and name
the source files they describe.

## How to use this skill

1. Identify which topic the question falls under using the table below.
2. Read the matching file under `references/` for the authoritative detail.
3. Answer from that content. Preserve exact names, env vars, enum values, and
   config keys — do not paraphrase them loosely.
4. If a question spans topics (e.g. "why did my pipeline rerun after I moved
   the input files"), load the relevant references together.

## Topics

| Topic | Read | Use it for |
|---|---|---|
| Core model | [concepts.md](references/concepts.md) | What UFiles, UUris, ucfs, uftypes, WIDs, lineage tags and UMeta are; config keys; an overview of a run |
| Output naming and rerun | [pac-and-rerun.md](references/pac-and-rerun.md) | How output names and hashes are computed (with verified examples) and why a run was skipped or rerun |
| Inside a run | [run-lifecycle.md](references/run-lifecycle.md) | Every step of `unode.run()`, local and remote, scratch disk paths, what is uploaded and recorded |
| Running nodes and pipelines | [running-unodes.md](references/running-unodes.md) | Calling `urgap.init_unode(...).run(...)`, chaining nodes, `unode_parameters`, troubleshooting failed or skipped runs |
| URunDict | [urun-dict.md](references/urun-dict.md) | Every key of a URunDict and its default |
| Execution modes | [execution-modes.md](references/execution-modes.md) | `upi-server` endpoints and ports, MCP, message bus formats and options, Prefect, Beam and Nextflow helpers |
| Writing a UNode | [writing-a-unode.md](references/writing-a-unode.md) | Wrapping a tool: `META_INFO`, uftypes, output counts, preflight/execute/postflight, executables and resources, tests |
| Backends and credentials | [backends.md](references/backends.md) | Adding a storage scheme, secret store, message bus transport or UMeta store; `credentials_lookup.json`; access errors |
| Command line | [uctl.md](references/uctl.md) | Every `uctl` command and option, with recipes |

## When the code disagrees

The code wins. Say so in the answer, and update the reference in the same
change. `tests/unittests/test_skills.py` checks that every reference is listed
above, that links resolve, that every `urgap/....py` path exists and that every
`uctl` command mentioned exists.
