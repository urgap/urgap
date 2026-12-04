"""UIO submodule of urgap."""

from __future__ import annotations

import functools
import logging

from pathlib import Path
from typing import TYPE_CHECKING, Any, ParamSpec, TypeVar

import urgap

if TYPE_CHECKING:
    from collections.abc import Callable

P = ParamSpec("P")
R = TypeVar("R")
logger = logging.getLogger(__name__)

BACKEND_METHODS = (
    "__init__",
    "create_container",
    "download",
    "get_object",
    "get_remote_tags",
    "list_container_items",
    "remote_object_exists",
    "remove_remote_object",
    "upload",
)


def _raised_from(
    exc: BaseException | None,
    errors: tuple[type[Exception], ...],
) -> bool:
    """Tell whether exc, or an exception it was raised from, is one of errors.

    Args:
        exc: Exception to check.
        errors: Exception types to look for.

    Returns:
        True if exc or one of its causes is an instance of errors.
    """
    while exc is not None:
        if isinstance(exc, errors):
            return True
        exc = exc.__cause__
    return False


def _retry_with_fresh_credentials(method: Callable[..., R]) -> Callable[..., R]:
    """Retry a UIO method once if the backend rejected the credentials.

    Urgap keeps a secret once it has fetched it, so a long running process keeps
    using it after the secret was rotated. If the method raises one of the
    class's CREDENTIAL_ERRORS, or an exception raised from one, the credentials
    are fetched again, the UIO is initialized again to build its clients with
    them and the method is called once more. Only the outermost UIO method
    retries, so a method calling another one is retried once as a whole.

    Args:
        method: UIO method to wrap.

    Returns:
        The wrapped method.
    """

    @functools.wraps(method)
    def wrapper(self: UIOBase, *args: Any, **kwargs: Any) -> R:  # noqa: ANN401
        if self.__dict__.get("_calling_backend"):
            return method(self, *args, **kwargs)
        self._calling_backend = True
        try:
            return method(self, *args, **kwargs)
        except Exception as exc:
            if not _raised_from(exc, self.CREDENTIAL_ERRORS):
                raise
            logger.warning(
                "Credentials for %s were rejected (%s), fetching them again and "
                "retrying once.",
                self.uuri.storage_uri,
                exc,
            )
            self.uuri.refresh_credentials()
            if method.__name__ != "__init__":
                self.__init__(**self._init_kwargs)
            return method(self, *args, **kwargs)
        finally:
            self._calling_backend = False

    return wrapper


class UIOBase:
    """Base class for local file IO implementations in Urgap.

    All UIO (Urgap Input/Output) classes should inherit from this to
    provide a consistent interface for working with local copies of files.
    """

    SCHEMA: str | None = None
    CREDENTIAL_ERRORS: tuple[type[Exception], ...] = ()
    reported_tmp_files = set()

    def __init_subclass__(cls, **kwargs: object) -> None:
        """Make the backend methods of each UIO class retry with fresh credentials.

        Args:
            kwargs: Passed to object.__init_subclass__.
        """
        super().__init_subclass__(**kwargs)
        for name in BACKEND_METHODS:
            if name in vars(cls):
                setattr(cls, name, _retry_with_fresh_credentials(vars(cls)[name]))

    def __init__(self, **kwargs: P.kwargs) -> None:
        """Create a new UIOBase instance and set the uuri attribute from kwargs.

        Args:
            kwargs: Must include "uuri", which is the parsed UUri object.
        """
        self.uuri = kwargs["uuri"]
        self._init_kwargs = kwargs

    @property
    def scratch_path(self) -> Path:
        """Get the full local file path for the scratch file.

        The parent directory is created if it doesn't exist.

        Returns:
            The Path object pointing to the file on the local scratch disk.
        """
        _scratch_path = (
            urgap.scratch_disk
            / self.uuri.get_container_name()
            / self.uuri.get_object_name().lstrip("/")
        ).resolve()
        _scratch_path.parent.mkdir(exist_ok=True, parents=True)

        return _scratch_path

    def download(self) -> None:
        """Download the file from remote storage to local scratch disk.

        This method must be implemented in a subclass for a specific storage backend.
        Raises NotImplementedError if not overridden.
        """
        msg = "This needs to be implemented in the UIO class"
        raise NotImplementedError(msg)

    def upload(self) -> None:
        """Upload the file from local scratch disk to remote storage.

        This method must be implemented in a subclass for a specific storage backend.
        Raises NotImplementedError if not overridden.
        """
        msg = "This needs to be implemented in the UIO class"
        raise NotImplementedError(msg)

    def local_object_exists(self) -> bool:
        """Check whether the local scratch file already exists.

        Returns:
            True if the file exists on disk, False otherwise.
        """
        return self.scratch_path.exists()

    def add_storage_uri_to_container_items(self, container_items: list) -> list:
        """Add the storage URI to the container items.

        Most IO backends will not add urgap style uri to the listed container items,
        hence this function can be called to add the missing storage_uri#.

        """
        return [f"{self.uuri.storage_uri}#{file}" for file in container_items]
