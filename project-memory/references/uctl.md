# uctl command reference

Entry point: `urgap.uctl.uctl:cli`. Every command supports `--help`. Commands
log through the urgap logger, whose verbosity is set by the `logging_level`
config key.

## Installation and config

| command | does |
|---|---|
| `uctl info version` | Installed urgap version |
| `uctl info unodes` | Every UNode identifier with availability of its executable and third-party requirements |
| `uctl info umeta` | Statistics of the configured UMeta interface |
| `uctl set config KEY VALUE [-d]` | Write a key to `$URGAP_HOME/urgap.json`. List values are comma-separated. `-d` is a dry run |
| `uctl explain [--port 2001] [--host 127.0.0.1] [--no-browser]` | Serve the interactive "How urgap works" page for this installation |

Useful config keys include `umeta`, `hash_algorithm`, `scratch_disk`,
`update_resources` and `logging_level` (see [concepts.md](concepts.md)).

## Credentials

| command | does |
|---|---|
| `uctl set credentials CRED_KEY -s SCHEME -h HOST -u USER_ID -p PASSWORD_ID -b STORE [-x SECURE] [-d]` | Add or update an entry in `$URGAP_HOME/credentials_lookup.json`. `-u` and `-p` take the **names** of the secrets in the store (e.g. env var names), not the values |
| `uctl show CRED_KEY` | Show the entry for `{scheme}://{host}` |

How cred_keys are matched is described in [backends.md](backends.md).

## UMeta lookups

| command | does |
|---|---|
| `uctl describe wid WID` | Everything recorded for one workflow run |
| `uctl describe pac_id PAC_ID` | One execution, by its output file stem (`<Name>_<version>_w<major>_<params hash>/<input hash>`) |
| `uctl describe object OBJECT_NAME` | Executions that produced or used an object name |
| `uctl describe ucfs [-u UCFS] [-o OBJECT_NAME] [-s STORAGE_BASE_URI]` | Where a ucfs (`object_name@hash`) is stored |
| `uctl describe history UNODE [-l N]` | Last N files produced by `Name:version` (default 10) |

`uctl describe info` and `uctl describe credentials` exist but do nothing yet.
`uctl run dashboard` is an empty group in this version.

## Moving files

| command | does |
|---|---|
| `uctl upload folder FOLDER STORAGE_BASE_URI BUCKET_STRUCTURE` | Upload a local folder. Objects become `STORAGE_BASE_URI#BUCKET_STRUCTURE/<filename>` |
| `uctl rebase uris STORAGE_BASE_URI URI [URI …]` | Copy files to another location under the same object name. Keeps `uftype`, drops hashes and lineage tags, records nothing in UMeta. Files pass through the local scratch disk |

## Serving UNodes

| command | does |
|---|---|
| `uctl run upi-server -n Name:version [-n …]` | One HTTP server per node on its derived port (default range from 42000) with `POST /v1/run`, `POST /v1/terminate`, `GET /livez` and `GET /readyz`. Needs the `server` extra |
| `uctl run upi-server -n Name:version --mcp-port 8000` | Also expose the nodes as MCP tools |
| `uctl run upi-server -n Name:version --via-message-bus CRED_KEY` | Run as a message bus worker. `CRED_KEY` is `azure-servicebus://<ns>.servicebus.windows.net` or `gcp-pubsub://<project-id>`. `--via-servicebus` is an alias |
| `uctl run mcp-server [-p PORT]` | MCP server with the general urgap tools |
| `uctl run rebase-worker --via-message-bus CRED_KEY [--subscription-key urgap_rebase] [--topic T] [--completion-topic T] [--exit-after-first/--stay-alive] [--max-messages N] [--max-empty-polls M]` | Relocate files requested over a message bus. Stays alive by default. `--max-messages` counts only successful rebases. Each empty poll takes about 15 s |

Client and server must run the same urgap version, because ports are derived
from the sorted list of installed nodes. Message formats are described in
[execution-modes.md](execution-modes.md).

## Recipes

```bash
# Which nodes can I run here, and is their tool installed?
uctl info unodes

# Switch UMeta to Postgres
uctl set config umeta postgresql
uctl set config umeta-postgresql-url postgresql://db.example.com:5432

# Register a GCS bucket whose service account JSON is in an env var
uctl set credentials gcs://my-bucket -s gcs -h my-bucket -p U_GCS_SA_JSON -b env

# Copy results to another cloud without renaming them
uctl rebase uris azure://acct.blob.core.windows.net/archive gcs://my-bucket#run_42/result.csv

# What happened in a workflow? (WIDs look like u_<adjective>_<noun>_<verb>_<adjective>_<noun>)
uctl describe wid <WID>
```
