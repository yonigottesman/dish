"""The shared Firestore client and its cold-start connection warm-up.

On a cold start the first RPC on a fresh gRPC connection to Firestore is slow:
besides TCP/TLS, the first request for our database on a new connection pays a
large one-time server-side setup cost (~1s measured from us-central to our EU
database; a warm query is ~0.15s). To keep that off the user's first request,
app.main drives this module during startup:

1. load_credentials() (in a thread): resolve ADC and pre-fetch a token.
2. open_channel() (on the serving loop): as soon as grpc/google-auth are
   imported, open the exact channel the Firestore client would create and send
   a cheap probe RPC on it. This happens while google.cloud.firestore (slow to
   import) and the rest of the app are still loading.
3. start(): create the Firestore AsyncClient on top of that channel and run a
   tiny real query, which by then finds a warm connection.

No heavy imports at module level: app.main imports this module from a thread
that must not touch pydantic (app.config) or google.cloud.firestore early.
"""

import asyncio
import os
from typing import TYPE_CHECKING
from urllib.parse import quote

from app.log import get_logger

if TYPE_CHECKING:
    from google.cloud import firestore

DATABASE = "dishdbeu"

# These mirror google-cloud-firestore's own channel setup (AsyncClient.SCOPE,
# FirestoreGrpcAsyncIOTransport.DEFAULT_HOST and the keepalive option in
# BaseClient._firestore_api_helper). If they ever diverge, the pre-opened
# channel is simply not adopted (see _PreopenedChannelTransport).
_SCOPES = (
    "https://www.googleapis.com/auth/cloud-platform",
    "https://www.googleapis.com/auth/datastore",
)
_ENDPOINT = "firestore.googleapis.com"
_CHANNEL_OPTIONS = {"grpc.keepalive_time_ms": 30000}

_db: "firestore.AsyncClient | None" = None
_warm_task: asyncio.Task | None = None
_early_channel = None  # (credentials, grpc.aio.Channel) until adopted by _db
_probe_task: asyncio.Task | None = None


def load_credentials():
    """Resolve ADC and fetch an access token (blocking; call from a thread).

    Best-effort: on failure return None and let the Firestore client resolve
    credentials itself, exactly as it would without this.
    """
    try:
        import google.auth
        from google.auth.transport.requests import Request

        credentials, _ = google.auth.default(scopes=_SCOPES)
        credentials.refresh(Request())
        return credentials
    except Exception as e:
        get_logger().warning(f"Early credential fetch failed (continuing): {e}")
        return None


def _encode_get_document_request(name: str) -> bytes:
    # google.firestore.v1.GetDocumentRequest{name} in protobuf wire format
    # (field 1, length-delimited), so the probe needs no generated types.
    data = name.encode()
    size, varint = len(data), bytearray()
    while size >= 0x80:
        varint.append((size & 0x7F) | 0x80)
        size >>= 7
    varint.append(size)
    return b"\x0a" + bytes(varint) + data


async def _probe(channel, project: str):
    # A GetDocument for a reserved (so invalid) document id. Firestore rejects
    # it with INVALID_ARGUMENT without reading anything, but it reaches our
    # database's backend, which is what pays the one-time connection setup.
    db_path = f"projects/{project}/databases/{DATABASE}"
    name = f"{db_path}/documents/users/__warmup__"
    get_document = channel.unary_unary("/google.firestore.v1.Firestore/GetDocument")
    try:
        await get_document(
            _encode_get_document_request(name),
            metadata=[
                ("google-cloud-resource-prefix", db_path),
                ("x-goog-request-params", "name=" + quote(name, safe="")),
            ],
            timeout=10,
        )
    except Exception:
        pass  # expected (INVALID_ARGUMENT); this is only a warm-up


def open_channel(credentials, project: str):
    """Open the Firestore channel early and start warming it (on the loop).

    grpc.aio channels are bound to the event loop they're created on, so this
    must run on uvicorn's serving loop. Needs only grpc/google-auth/api-core,
    not google.cloud.firestore.
    """
    global _early_channel, _probe_task
    if _db is not None or _early_channel is not None:
        return
    if os.getenv("FIRESTORE_EMULATOR_HOST"):
        return  # the client would use an insecure emulator channel instead
    from google.api_core import grpc_helpers_async

    channel = grpc_helpers_async.create_channel(
        _ENDPOINT,
        credentials=credentials,
        default_scopes=_SCOPES,
        default_host=_ENDPOINT,
        options=_CHANNEL_OPTIONS.items(),
    )
    _early_channel = (credentials, channel)
    _probe_task = asyncio.create_task(_probe(channel, project))


def _adopt_early_channel(db: "firestore.AsyncClient"):
    """Make `db` use the pre-opened channel instead of creating its own.

    Goes through the library's own lazy-init helper (the same call
    AsyncClient._firestore_api makes), substituting only channel creation, and
    only when the library asks for exactly the channel we already opened.
    Anything unexpected falls back to the library's default behaviour.
    """
    global _early_channel
    early_credentials, early_channel = _early_channel
    _early_channel = None
    from google.cloud.firestore_v1.services.firestore import (
        async_client as firestore_client,
    )
    from google.cloud.firestore_v1.services.firestore.transports import (
        grpc_asyncio as firestore_grpc_transport,
    )

    adopted = False

    class _PreopenedChannelTransport(
        firestore_grpc_transport.FirestoreGrpcAsyncIOTransport
    ):
        @classmethod
        def create_channel(cls, host=_ENDPOINT, credentials=None, **kwargs):
            nonlocal adopted
            if (
                not adopted
                and host == _ENDPOINT
                and credentials is early_credentials
                and dict(kwargs.get("options", ())) == _CHANNEL_OPTIONS
                and set(kwargs) <= {"options"}
            ):
                adopted = True
                return early_channel
            return super().create_channel(host, credentials=credentials, **kwargs)

    try:
        db._firestore_api_helper(
            _PreopenedChannelTransport,
            firestore_client.FirestoreAsyncClient,
            firestore_client,
        )
    except Exception as e:
        get_logger().warning(f"Could not adopt pre-opened channel: {e}")
    if not adopted:
        _probe_task.cancel()
        asyncio.create_task(early_channel.close())


async def _warm(db: "firestore.AsyncClient"):
    """Tiny throwaway read that opens the gRPC channel. Never fails startup."""
    logger = get_logger()
    try:
        await db.collection("users").limit(1).get()
        logger.info("Firestore connection warmed")
    except Exception as e:
        logger.warning(f"Firestore warmup failed (continuing): {e}")


def start(credentials=None) -> tuple["firestore.AsyncClient", asyncio.Task]:
    """Create the client and start the warm-up on the running loop (idempotent).

    Must run on uvicorn's serving loop (see open_channel).
    """
    global _db, _warm_task
    if _db is None:
        from google.cloud import firestore

        from app.config import settings

        _db = firestore.AsyncClient(
            project=settings.GOOGLE_CLOUD_PROJECT,
            database=DATABASE,
            credentials=credentials,
        )
        if _early_channel is not None:
            _adopt_early_channel(_db)
        _warm_task = asyncio.create_task(_warm(_db))
    return _db, _warm_task
