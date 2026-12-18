# Execution modes in detail

Every mode ends in the same `UNodeBase.run()`. The modes differ only in how the
URunDict and the input URIs reach it.

## HTTP microservice (`upi-server`)

Server (needs the `server` extra):

```bash
uctl run upi-server -n FilterTabularToCSV:1.0.0            # several: -n A:1.0.0 -n B:2.0.0
```

- One FastAPI/uvicorn app per node (`urgap/uctl/run.py:create_app`), with these
  endpoints:
  - `POST /v1/run`: body is a JSON string with `urun_dict`, `ufiles` (URIs),
    `config` and `ucredentials`. It answers with the list of output URIs, or
    500 with an error.
  - `POST /v1/terminate`: shuts the server down.
  - `GET /livez` and `GET /readyz`: liveness and readiness probes.
- Port = `urgap.instances.unode_manager.unode_port_mapping["Name:version"]`:
  - Ports are assigned to the sorted node identifiers (test nodes skipped),
    starting at `URGAP_PORT_RANGE[0]`, default 42000.
  - Each `Name:latest` gets the next port ending in 0, e.g.
    `FilterTabularToCSV:latest` = 42080 and `FilterTabularToCSV:1.0.0` = 42081.
  - Adding or removing a node shifts later ports, so client and server **must
    run the same urgap version**.

Client:

```python
urun_dict["unode_parameters"]["remote_url"] = "http://my-host"   # no port
outputs = urgap.init_unode("FilterTabularToCSV:1.0.0").run(ufiles=[...], urun_dict=urun_dict)
```

The client sends its own `urgap.config` and its ingested credential entries.
Credential entries name where the secrets live, they do not contain them, so
the server must be able to resolve the same secret stores. The client waits
`remote_execution_timeout` seconds (default 7200).

## MCP

```bash
uctl run upi-server -n FilterTabularToCSV:1.0.0 --mcp-port 8000   # node(s) as MCP tools
uctl run mcp-server -p 8000                                       # general urgap tools
```

Node tools are registered in `urgap/uctl/mcp/`. The tool description includes
`META_INFO["parameter_examples"]`, so keep that text precise. It is what an LLM
sees when choosing parameters.

## Message bus workers

```bash
uctl run upi-server -n FilterTabularToCSV:1.0.0 --via-message-bus azure-servicebus://<ns>.servicebus.windows.net
uctl run rebase-worker --via-message-bus gcp-pubsub://<project-id> --stay-alive
```

- The cred_key scheme selects the transport: `azure-servicebus://…` or
  `gcp-pubsub://<project-id>`.
- The worker creates its topic and subscription if missing, and filters on
  `subscription_key`. A handled message is completed. A failed one is abandoned
  for redelivery.
- Message body:

```json
{
  "uuid": "correlation-id",
  "subscription_key": "FilterTabularToCSV:1.0.0",
  "consumer_kwargs": {
    "wid": "u_…",
    "unode_full_identifier": "FilterTabularToCSV:1.0.0",
    "urun_dict": {"parameters": {}, "unode_parameters": {}},
    "input_uris": ["gcs://bucket#in.csv"],
    "config": {},
    "ucredentials": []
  }
}
```

  The rebase worker uses `subscription_key: "urgap_rebase"`, and its
  `consumer_kwargs` holds `input_uris`, `storage_base_uri`, `config` and
  `ucredentials`.
- Completion events go to the completion topic: the incoming message plus
  `custom_message.output_uris`.
- Config, applying to all transports:
  - `service_bus_topic` (default `urgap_queue`).
  - `service_bus_completion_topic` (default `urgap_completed`).
  - `service_bus_exit_after_first_message` (default true, so the UNode worker
    handles one message and exits).
  - `service_bus_max_autorenewal_minutes` (0 means the transport default).
- Rebase worker options:
  - `--subscription-key` (default `urgap_rebase`), `--topic`,
    `--completion-topic`.
  - `--exit-after-first/--stay-alive` (default `stay-alive`).
  - `--max-messages N` and `--max-empty-polls M` (each poll takes about 15 s).
- Pub/Sub subscription filters are immutable. An existing subscription with
  another filter is reused as is, and the worker logs a warning.

## Orchestrators

The rule of thumb: pass `dict(urun_dict)` (JSON) and lists of URI strings
between tasks, and call `urgap.init_unode(name).run(ufiles=uris,
urun_dict=urgap.URunDict(d))` inside the task. Smart rerun makes retried or
re-submitted tasks cheap.

| helper | entry points |
|---|---|
| `urgap.uhelpers.prefect` | `parse_inputs`, `run_unode(uris, urd, unode, ucredentials, config)`, `rebase`, `filter_by_uftype`, `group_by_tag`, `import_flow` |
| `urgap.uhelpers.beam` | `parse_inputs`, `UrgapNodeExecutor` (DoFn), `FilterByUftype`, `Concat`, `OutputRenamer`, `flatten_to_list`. Needs `apache-beam` installed separately |
| `urgap.uhelpers.nextflow` | `python -m urgap.uhelpers.nextflow --unode Name:version --input_uris a.txt [b.txt …] --output_uris out.txt --config cfg.json` (one URI per line). Exit codes: 0 ok or skip, 1 error, 2 no valid inputs |

The Nextflow config JSON holds `urun_dict` plus `credentials_lookup` entries.
`setup_urgap(ucredentials, config)` in the Prefect and Nextflow helpers ingests
credentials and config inside the worker process.
