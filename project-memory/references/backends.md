# urgap backends

Four kinds of backend sit behind small interfaces. Three are discovered
automatically. UMeta comes from a fixed list.

| kind | base class | package | key attribute | shipped |
|---|---|---|---|---|
| UFile storage IO | `urgap.ufile.io._base.UIOBase` | `urgap.ufile.io` | `SCHEMA` (URI scheme) | `file`, `https`, `azure`, `az-dl`, `az-smb`, `gcs`, `smb`, `github`, `git` |
| Secret store | `urgap.ucredentials.io._base.IOBaseCreds` | `urgap.ucredentials.io` | `SCHEME` (`secret_store` value) | `env`, `akv`, `gcp`, `echo` |
| Message bus | `urgap.umessagebus.io._base.UMessageBusBase` | `urgap.umessagebus.io` | `SCHEMA` (cred_key scheme) | `azure-servicebus`, `gcp-pubsub` |
| UMeta store | `urgap.umeta.io._base.UMetaIOBase` (SQL ones via `_sqalchemy_base`) | `urgap.umeta.io` | the `available_ios` map in `UMeta.init_io_class` | `sqlite3`, `postgresql`, `gcpsql` |

## How discovery works

`UBackendManager` (`urgap/ubackend_manager.py`) imports every public module
(name not starting with `_`) of the package. It registers each class that:

- subclasses the base,
- is defined in that module (not imported into it), and
- has a non-empty key attribute.

Two classes with the same key raise `ValueError`. A module whose third-party
imports fail is skipped, so missing extras only hide that backend. The result
is in `manager.available_io_classes`:

```python
urgap.instances.ufile_io_manager.available_io_classes      # {"gcs": IOGoogleCloudStorage, ...}
urgap.instances.ucredential_manager.available_io_classes
urgap.instances.umessagebus_manager.available_io_classes
```

`uctl explain` shows which backends a given installation has. Third-party
packages can add modules to these namespace packages (PEP 420, no
`urgap/__init__.py` of their own).

## Adding a UFile storage scheme

Create `urgap/ufile/io/<name>.py` with one `UIOBase` subclass:

```python
from urgap.ufile.io._base import UIOBase
from mysdk import Client, AuthError           # import failure = backend skipped

class IOMyStore(UIOBase):
    SCHEMA = "mystore"                        # mystore://<location>#<object_name>
    CREDENTIAL_ERRORS = (AuthError,)          # retried once with fresh credentials

    def __init__(self, **kwargs):
        super().__init__(**kwargs)            # sets self.uuri
        self.client = Client(user=self.uuri.user, token=self.uuri.password)

    def download(self): ...                   # remote object -> self.scratch_path
    def upload(self, tags=None): ...          # self.scratch_path (+ tags) -> remote
    def get_remote_tags(self): ...            # dict or None
    def get_object(self): ...                 # usually: download if needed, return self.scratch_path
    def remote_object_exists(self): ...       # used by smart rerun
    def create_container(self, *args, **kwargs): ...
    def list_container_items(self, *args, **kwargs): ...  # urgap URIs, see add_storage_uri_to_container_items
    def remove_remote_object(self): ...
```

- `self.uuri` gives you `scheme`, `netloc`, `path`, `get_container_name()`,
  `get_object_name()`, `storage_uri`, `query` and the credentials
  (`user`, `password`).
- `self.scratch_path` is
  `<scratch_disk>/<session wid>/<run wid>/<container>/<object_name>`. Its parent
  folder is created for you.
- Tags must round-trip: `upload(tags)` stores them, `get_remote_tags()` returns
  them. If the store has no metadata, write a sidecar, as `file.py` does with
  `<file>.tag`.
- The methods `__init__`, `download`, `upload`, `get_object`,
  `get_remote_tags`, `remote_object_exists`, `create_container`,
  `list_container_items` and `remove_remote_object` are wrapped automatically.
  On one of `CREDENTIAL_ERRORS` (or an exception raised from one), urgap
  re-fetches the secrets, re-runs `__init__` and retries once.
- Copy the structure of the closest existing backend, e.g.
  `google_storage.py` for an object store or `file.py` for a filesystem. Add
  tests under `tests/unittests/ufile/`.

## Credentials: how a URI finds its secrets

1. For `mystore://acct.example.com/container#obj`, `UUri` builds the cred_key
   `mystore://acct.example.com` (`scheme://netloc`). For `github` and `git`,
   `/<org>/<repo>` is appended. `file` and `https` URIs skip this step.
2. `UCredentialManager` looks the key up among the entries in
   `$URGAP_HOME/credentials_lookup.json`. An entry's key is its `base_url`, or
   `"{scheme}://{host}"` (deprecated).
3. For `user` and `password`, the entry stores the **name** of a secret. It
   resolves them with the entry's `secret_store` backend. `env` reads an
   environment variable of that name; `akv` and `gcp` read cloud secret
   managers.
4. When no entry exists, urgap logs a warning and continues with the OS user and
   no password.

```json
{
  "description": "analysis bucket",
  "scheme": "gcs",
  "host": "my-bucket",
  "base_url": "gcs://my-bucket",
  "user": null,
  "password": "U_GCS_SERVICE_ACCOUNT_JSON",
  "secure": true,
  "secret_store": "env"
}
```

The required fields are `description`, `scheme`, `host`, `user`, `password`,
`secure` and `secret_store`. Extra fields (e.g. a project id) are passed to the
secret store class. Manage entries with:

- `uctl set credentials <cred_key> -s <scheme> -h <host> -u <user secret id> -p <password secret id> -b <store>`
- `uctl show <cred_key>`

Remote runs and message bus workers receive the client's credential
**entries**, not the secrets.

## Adding a secret store

```python
from urgap.ucredentials.io._base import IOBaseCreds

class IOVaultCreds(IOBaseCreds):
    SCHEME = "vault"                 # value of "secret_store" in an entry; required
    def __init__(self, **kwargs):
        super().__init__(**kwargs)   # requires secret_id; extra entry fields arrive as kwargs
    def get_secret(self):
        ...                          # return the secret, or None if it does not exist
```

## Adding a message bus transport

Subclass `UMessageBusBase` in `urgap/umessagebus/io/<name>.py`. Set `SCHEMA`
(e.g. `"rabbitmq"` for `rabbitmq://host`), and optionally
`DEFAULT_LEASE_SECONDS`. Implement these methods:

- `connect` and `close`
- `ensure_entities`: create the topic, the subscription and a filter on
  `subscription_key`
- `receive(max_wait_time, max_messages)`
- `get_body(message)`: returns a JSON string
- `complete(message)` and `abandon(message)`
- `renew(message, duration)`
- `publish_completion(event)`

The workers in `urgap/umessagebus/worker.py` only use this interface. Message
format and config keys are in
[execution-modes.md](execution-modes.md).

## Adding a UMeta store

UMeta is not auto-discovered:

1. Add `urgap/umeta/io/<name>.py` with a class named `UMeta`. Subclass
   `_sqalchemy_base.SQLAlchemyBaseUMeta` for SQL databases, or `UMetaIOBase`.
   Implement `save`, `load`, `find_wid_members`, `find_pac_ids`,
   `find_pac_ids_of_producers`, `find_pac_ids_of_consumers`,
   `retrieve_interface_statistics`, `find_last_processed_files` and
   `find_pac_id_details`, plus whatever `UTrace.save_umeta_information` and
   `uctl describe` call (follow `sqlite3.py`).
2. Register it in the `available_ios` dict of `UMeta.init_io_class`
   (`urgap/umeta/umeta.py`).
3. Select it with `uctl set config umeta <name>`, plus a `umeta-<name>-url`
   config key if needed.

## Debugging access problems

- Warning `No credentials entry found in .urgap/credentials_lookup.json for <cred_key>`:
  the URI is accessed without credentials, and the backend then usually fails
  with its own auth error. There are two causes:
  - No entry matches: compare `base_url` with `scheme://netloc` of the URI.
  - The entry exists but its secret store returned None (e.g. the env var is
    not set).

  To see which, call
  `urgap.instances.ucredential_manager.extract_credentials("<cred_key>")`. It
  raises `KeyError` with `… could not be extracted - is missing!` (no entry) or
  `<secret_id> for <cred_key> is missing!` (no secret).
- A scheme is missing from `available_io_classes`: its SDK is not installed.
  Install the extra (`uv sync --extra cloud` or `pip install "urgap[cloud]"`).
