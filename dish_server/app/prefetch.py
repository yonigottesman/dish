"""Read the files needed at startup into the page cache, in parallel.

A cold start is dominated by Python opening and reading ~2000 small .pyc/.so
files one after another from a cold disk. Reading the same files up front on
a pool of threads turns that into parallel I/O, so the imports that follow
mostly hit the page cache. This only reads bytes; it imports nothing, so it is
safe to run concurrently with any import.

The file list is a manifest generated at image build time
(`python -m app.prefetch --write`, see the Dockerfile) from the modules that
are actually loaded at startup, so it cannot go stale. Without a manifest
(local development) this is a no-op.

Keep this module's own imports minimal: it runs before everything else.
"""

import os
import sys
import threading

MANIFEST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prefetch.manifest")
_THREADS = 16
_started = False

# Imported when generating the manifest: everything on the path from process
# start to the first answered request. Includes modules the libraries import
# lazily on first use.
_STARTUP_MODULES = (
    "uvicorn",
    "uvicorn.lifespan.on",
    "uvicorn.loops.auto",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.logging",
    "google.api_core.grpc_helpers_async",
    "google.auth.transport.grpc",
    "google.auth.transport.requests",
    "google.auth.compute_engine",
    "google.cloud.firestore",
    "google.cloud.firestore_v1.services.firestore.async_client",
    "google.cloud.firestore_v1.services.firestore.transports.grpc_asyncio",
    "app.serve",
    "app.firestore_db",
    "app.application",
)


def _read(paths):
    for path in paths:
        try:
            with open(path, "rb", buffering=0) as f:
                while f.read(1 << 20):
                    pass
        except OSError:
            pass


def start():
    """Start reading the manifest's files in background threads (idempotent)."""
    global _started
    if _started:
        return
    _started = True
    try:
        with open(MANIFEST) as f:
            paths = f.read().splitlines()
    except OSError:
        return
    for i in range(_THREADS):
        threading.Thread(
            target=_read, args=(paths[i::_THREADS],), name="prefetch", daemon=True
        ).start()


def write_manifest():
    import importlib

    for name in _STARTUP_MODULES:
        importlib.import_module(name)
    paths = []
    for module in list(sys.modules.values()):
        path = getattr(module, "__cached__", None) or getattr(module, "__file__", None)
        if path and path.endswith((".pyc", ".so")) and os.path.exists(path):
            paths.append(path)
    # Biggest first, so the large native extensions start loading right away.
    paths.sort(key=os.path.getsize, reverse=True)
    with open(MANIFEST, "w") as f:
        f.write("\n".join(paths) + "\n")
    print(
        f"prefetch manifest: {len(paths)} files, {sum(map(os.path.getsize, paths)) >> 20} MB"
    )


if __name__ == "__main__":
    if "--write" in sys.argv:
        write_manifest()
