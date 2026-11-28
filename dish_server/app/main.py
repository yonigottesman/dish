"""ASGI entrypoint (`uvicorn app.main:app`), structured for fast cold starts.

Cloud Run scales this service to zero, so users wait for a full cold start.
Most of it is importing large libraries from a cold disk, and then the first
Firestore RPC on a fresh gRPC channel. Imported normally, those happen one
after another on uvicorn's event loop. Instead, this module:

1. Reads the files those imports need into the page cache with a pool of
   threads (app.prefetch; normally already started by app.serve).
2. Imports everything on one background thread, gRPC/google-auth first (and
   pre-fetches an access token), then Firestore, FastAPI and the app.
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
import threading
import traceback

from app import prefetch

# No-op when started by app.serve (already running); covers `uvicorn app.main:app`.
prefetch.start()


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


def _load_everything():
    """Import the whole app on one background thread, in the order that lets
    the Firestore warm-up start as early as possible.

    One thread (not two): concurrent imports of overlapping modules can
    deadlock on import locks, and the file prefetch above already makes the
    cold disk reads parallel, which is where the time goes.
    """
    try:
        # Enough to open a gRPC channel (see firestore_db.open_channel).
        import google.api_core.grpc_helpers_async
        import google.auth.transport.grpc  # noqa: F401

        from app import firestore_db

        _credentials_loaded.set_result(firestore_db.load_credentials())
    except BaseException as e:
        _credentials_loaded.set_exception(e)
        _config_loaded.set_exception(e)
        _firestore_loaded.set_exception(e)
        raise
    try:
        import app.config  # noqa: F401
    except BaseException as e:
        _config_loaded.set_exception(e)
        _firestore_loaded.set_exception(e)
        raise
    _config_loaded.set_result(None)
    # From here on the probe RPC is in flight on the event loop while we import.
    try:
        import google.cloud.firestore
        import google.cloud.firestore_v1.services.firestore.async_client
        import google.cloud.firestore_v1.services.firestore.transports.grpc_asyncio  # noqa: F401
    except BaseException as e:
        _firestore_loaded.set_exception(e)
        raise
    _firestore_loaded.set_result(None)
    from app.application import app

    return app


_firestore_loaded = concurrent.futures.Future()
_app_loaded = _in_thread(_load_everything)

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
