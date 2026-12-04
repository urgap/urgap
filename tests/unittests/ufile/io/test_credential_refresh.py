"""UIO classes retry once with fresh credentials when the backend rejects them."""

import pytest

from azure.core.exceptions import ClientAuthenticationError
from google.api_core.exceptions import Forbidden, Unauthorized
from google.auth.exceptions import RefreshError

import urgap

from urgap.ufile.io._base import UIOBase
from urgap.ufile.io.azure_datalake import IOAzureDL
from urgap.ufile.io.google_storage import IOGoogleCloudStorage


class RejectedError(Exception):
    """A backend rejecting the credentials."""


class FakeUUri:
    """UUri of a fake backend, which raises the queued errors one per call."""

    storage_uri = "fake://storage"

    def __init__(self, *errors):
        self.errors = list(errors)
        self.calls = 0
        self.connects = 0
        self.refreshes = 0

    def refresh_credentials(self):
        self.refreshes += 1

    def call_backend(self):
        self.calls += 1
        if self.errors:
            raise self.errors.pop(0)


class FakeIO(UIOBase):
    """UIO class for the fake backend."""

    CREDENTIAL_ERRORS = (RejectedError,)

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self.uuri.connects += 1

    def download(self):
        self.uuri.call_backend()
        return "downloaded"

    def upload(self):
        # Wraps the backend error, like the Azure UIO classes do
        try:
            self.uuri.call_backend()
        except RejectedError as exc:
            msg = "upload failed"
            raise RuntimeError(msg) from exc

    def get_remote_tags(self):
        # Calls another backend method, like most UIO classes do
        self.download()
        return {}


class ConnectingIO(FakeIO):
    """Calls the backend while being created, like the Azure UIO classes do."""

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self.uuri.call_backend()


def test_success_does_not_refresh():
    uuri = FakeUUri()
    assert FakeIO(uuri=uuri).download() == "downloaded"
    assert (uuri.calls, uuri.refreshes) == (1, 0)


def test_rejected_credentials_are_refreshed_and_the_call_retried():
    uuri = FakeUUri(RejectedError("expired"))
    assert FakeIO(uuri=uuri).download() == "downloaded"
    assert (uuri.calls, uuri.refreshes) == (2, 1)
    # Created once, then again with the fresh credentials
    assert uuri.connects == 2


def test_error_raised_from_rejected_credentials_is_retried():
    uuri = FakeUUri(RejectedError("expired"))
    FakeIO(uuri=uuri).upload()
    assert (uuri.calls, uuri.refreshes) == (2, 1)


def test_rejection_while_connecting_is_retried():
    uuri = FakeUUri(RejectedError("expired"))
    ConnectingIO(uuri=uuri)
    assert (uuri.calls, uuri.refreshes, uuri.connects) == (2, 1, 2)


def test_second_rejection_is_raised():
    uuri = FakeUUri(RejectedError("expired"), RejectedError("still expired"))
    with pytest.raises(RejectedError, match="still expired"):
        FakeIO(uuri=uuri).download()
    assert uuri.refreshes == 1


def test_other_errors_are_not_retried():
    uuri = FakeUUri(ValueError("broken"))
    with pytest.raises(ValueError, match="broken"):
        FakeIO(uuri=uuri).download()
    assert (uuri.calls, uuri.refreshes) == (1, 0)


def test_nested_backend_calls_are_retried_once_as_a_whole():
    uuri = FakeUUri(RejectedError("expired"), RejectedError("still expired"))
    with pytest.raises(RejectedError, match="still expired"):
        FakeIO(uuri=uuri).get_remote_tags()
    assert (uuri.calls, uuri.refreshes) == (2, 1)


class FakeClient:
    """Stands in for the GCS and Data Lake clients and the clients they hand out."""

    def __init__(self, error=None):
        self.error = error

    def exists(self):
        if self.error is not None:
            raise self.error
        return True

    def bucket(self, bucket_name):
        return self

    def blob(self, blob_name):
        return self

    def list_file_systems(self):
        return [{"name": "fs"}]

    def get_file_system_client(self, file_system):
        return self

    def get_directory_client(self, directory):
        return self

    def get_file_client(self, file_path):
        return self


def hand_out(monkeypatch, client_class, *clients):
    """Make client_class return the given clients, one per connection."""
    queue = list(clients)
    monkeypatch.setattr(client_class, lambda **_: queue.pop(0))


@pytest.fixture
def fetches(monkeypatch):
    """Record which credentials are fetched; they hold no keys."""
    calls = []

    def extract_credentials(cred_key, force=False):
        calls.append((cred_key, force))
        return {"user": None, "password": None}

    monkeypatch.setattr(
        urgap.instances.ucredential_manager,
        "extract_credentials",
        extract_credentials,
    )
    monkeypatch.setattr(
        "urgap.ufile.io.azure_datalake.ClientSecretCredential",
        lambda **_: None,
    )
    return calls


GCS = "gcs://my-project/my-bucket#object.txt"
GCS_CLIENT = "urgap.ufile.io.google_storage.storage.Client"
ADLS = "az-dl://account.dfs.core.windows.net/fs/dir?tenant-id=t&client-id=c#file.pdf"
ADLS_CLIENT = "urgap.ufile.io.azure_datalake.DataLakeServiceClient"


@pytest.mark.parametrize(
    ("io_class", "uri", "client_class", "error"),
    [
        (
            IOGoogleCloudStorage,
            GCS,
            GCS_CLIENT,
            RefreshError("invalid_grant: Invalid JWT Signature."),
        ),
        (IOGoogleCloudStorage, GCS, GCS_CLIENT, Unauthorized("Invalid Credentials")),
        (
            IOAzureDL,
            ADLS,
            ADLS_CLIENT,
            ClientAuthenticationError("AADSTS7000215: Invalid client secret."),
        ),
    ],
    ids=["gcs-rotated-key", "gcs-401", "adls-rotated-secret"],
)
def test_backend_is_called_again_with_fresh_credentials(
    monkeypatch,
    fetches,
    io_class,
    uri,
    client_class,
    error,
):
    hand_out(monkeypatch, client_class, FakeClient(error), FakeClient())
    uuri = urgap.UUri(uri=uri)
    assert io_class(uuri=uuri).remote_object_exists() is True
    assert (f"{uuri.scheme}://{uuri.netloc}", True) in fetches


def test_gcs_missing_permissions_are_not_retried(monkeypatch, fetches):
    hand_out(monkeypatch, GCS_CLIENT, FakeClient(Forbidden("storage.objects.get")))
    io = IOGoogleCloudStorage(uuri=urgap.UUri(uri=GCS))
    with pytest.raises(Forbidden):
        io.remote_object_exists()
    assert not any(force for _, force in fetches)
