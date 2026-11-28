"""ASGI entrypoint (`uvicorn app.main:app`), structured for fast cold starts.

Cloud Run scales this service to zero, so users wait for a full cold start.
Most of it is importing large libraries from a cold disk, and then the first
Firestore RPC on a fresh gRPC channel. Imported normally, those happen one
after another on uvicorn's event loop. Instead, this module:

1. Reads the files those imports need into the page cache with a pool of
   threads (many small cold reads in parallel instead of one by one).
2. Imports the gRPC/google-auth/Firestore stack (and pre-fetches an access
   token) in one thread while a second thread imports pydantic/FastAPI and the
   app.
3. Leaves uvicorn's event loop free during those imports, so as soon as gRPC
   and credentials are ready it opens the Firestore channel and sends a warm-up
   probe (app.firestore_db), whose slow first round trip then overlaps with
   the rest of the imports. The Firestore client later adopts that channel.
4. Hands everything (lifespan + requests) to the real FastAPI app in
   app.application once it is loaded. uvicorn only binds the port after the
   lifespan startup completes, so no request is ever served before that.
"""

import asyncio
import concurrent.futures
import importlib
import importlib.util
import os
import threading
import traceback

# Files on the startup path (relative to the stdlib or site-packages
# directory; directories are read recursively). Cold imports are dominated by
# many small, serial disk reads; reading these concurrently up front makes the
# imports below mostly hit the page cache. Purely an optimization: missing or
# stale entries just mean less benefit. Derived from sys.modules after startup.
_PREFETCH_STDLIB = (
    "lib-dynload",
    "email",
    "http",
    "importlib",
    "urllib",
    "html",
    "zoneinfo",
    "argparse.py",
    "colorsys.py",
    "csv.py",
    "decimal.py",
    "fractions.py",
    "getpass.py",
    "hashlib.py",
    "hmac.py",
    "mimetypes.py",
    "netrc.py",
    "numbers.py",
    "pkgutil.py",
    "secrets.py",
    "stringprep.py",
    "uuid.py",
    "zipfile.py",
)
_PREFETCH_SITE_PACKAGES = (
    "grpc",
    "google/_upb",
    "google/protobuf",
    "google/api_core",
    "google/auth",
    "google/oauth2",
    "google/rpc",
    "google/longrunning",
    "google/cloud/firestore",
    "google/cloud/firestore_v1",
    "grpc_status",
    "proto",
    "pyasn1",
    "rsa",
    "cachetools",
    "requests",
    "urllib3",
    "charset_normalizer",
    "idna",
    "certifi",
    "pydantic_core",
    "pydantic",
    "pydantic_settings",
    "typing_inspection",
    "annotated_types",
    "fastapi",
    "starlette",
    "jwt",
    "itsdangerous",
    "email_validator",
    "dotenv",
    "python_multipart",
)
_PREFETCH_SKIP_DIRS = {"v1", "tests", "testing", "bundle", "firestore_admin_v1"}


def _read_file(path):
    try:
        with open(path, "rb", buffering=0) as f:
            while f.read(1 << 20):
                pass
    except OSError:
        pass


def _prefetch_path(path):
    if path.endswith(".py"):
        _read_file(importlib.util.cache_from_source(path))
        return
    for dirpath, dirnames, filenames in os.walk(path):
        dirnames[:] = [d for d in dirnames if d not in _PREFETCH_SKIP_DIRS]
        for name in filenames:
            if name.endswith((".pyc", ".so")):
                _read_file(os.path.join(dirpath, name))


def _prefetch():
    try:
        stdlib = os.path.dirname(os.__file__)
        site_packages = os.path.dirname(
            os.path.dirname(importlib.util.find_spec("uvicorn").origin)
        )
        pool = concurrent.futures.ThreadPoolExecutor(16, "prefetch")
        for rel in _PREFETCH_STDLIB:  # first: needed first (see below)
            pool.submit(_prefetch_path, os.path.join(stdlib, rel))
        for rel in _PREFETCH_SITE_PACKAGES:
            pool.submit(_prefetch_path, os.path.join(site_packages, rel))
        pool.shutdown(wait=False)
    except Exception:
        pass


_prefetch()

# Modules that BOTH import threads below would load. Import them here first so
# the threads load disjoint module sets: two threads importing the same
# not-yet-loaded modules in different orders can deadlock on import locks.
# (Found by diffing sys.modules for each thread's imports; mostly stdlib.)
_SHARED_MODULES = (
    "csv",
    "email.parser",
    "hashlib",
    "hmac",
    "http.client",
    "http.cookies",
    "idna",
    "importlib.metadata",
    "importlib.resources",
    "importlib.util",
    "mimetypes",
    "numbers",
    "unicodedata",
    "urllib.request",
    "zipfile",
)
for _name in _SHARED_MODULES:
    importlib.import_module(_name)


def _in_thread(fn) -> concurrent.futures.Future:
    future = concurrent.futures.Future()

    def run():
        try:
            future.set_result(fn())
        except BaseException as e:
            future.set_exception(e)

    threading.Thread(target=run, name=f"import-{fn.__name__}", daemon=True).start()
    return future


# Milestones published by the import threads for the lifespan to await.
_credentials_loaded = concurrent.futures.Future()  # value: credentials or None
_config_loaded = concurrent.futures.Future()


def _load_firestore():
    try:
        # Enough to open a gRPC channel (see firestore_db.open_channel).
        import google.api_core.grpc_helpers_async
        import google.auth.transport.grpc

        from app import firestore_db

        _credentials_loaded.set_result(firestore_db.load_credentials())
    except BaseException as e:
        _credentials_loaded.set_exception(e)
        raise
    # The slow part, done while the probe RPC is in flight. Also pre-import
    # the modules the client would otherwise import lazily on first use.
    import google.cloud.firestore
    import google.cloud.firestore_v1.services.firestore.async_client
    import google.cloud.firestore_v1.services.firestore.transports.grpc_asyncio  # noqa: F401


def _load_app():
    try:
        import pydantic_settings  # noqa: F401

        import app.config
    except BaseException as e:
        _config_loaded.set_exception(e)
        raise
    _config_loaded.set_result(None)
    import fastapi
    import fastapi.security  # noqa: F401

    # The app's own modules import google.cloud.firestore too; wait for the
    # other thread to finish loading it rather than importing it concurrently.
    _firestore_loaded.exception()
    from app.application import app

    return app


_firestore_loaded = _in_thread(_load_firestore)
_app_loaded = _in_thread(_load_app)

_app = None


async def _start_firestore():
    credentials = await asyncio.wrap_future(_credentials_loaded)
    await asyncio.wrap_future(_config_loaded)
    # Both already imported by the threads above.
    from app import firestore_db
    from app.config import settings

    if credentials is not None:
        firestore_db.open_channel(credentials, settings.GOOGLE_CLOUD_PROJECT)
    await asyncio.wrap_future(_firestore_loaded)
    firestore_db.start(credentials)


async def app(scope, receive, send):
    global _app
    if _app is None:
        try:
            if scope["type"] == "lifespan":
                await _start_firestore()
            _app = await asyncio.wrap_future(_app_loaded)
        except Exception:
            if scope["type"] != "lifespan":
                raise
            # uvicorn's default lifespan="auto" would just log a lifespan error
            # and serve anyway; report startup failure so the process exits, as
            # an import error at module level would have.
            await receive()  # lifespan.startup
            await send(
                {"type": "lifespan.startup.failed", "message": traceback.format_exc()}
            )
            return
    await _app(scope, receive, send)
