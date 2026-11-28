"""Process entrypoint: `python -m app.serve`.

Starts the startup-file prefetch (app.prefetch) before importing uvicorn, so
the cold disk reads for uvicorn, gRPC, Firestore and FastAPI overlap with the
interpreter and server start-up instead of following it.
"""

import os

from app import prefetch

prefetch.start()


def main():
    import uvicorn

    uvicorn.run(
        "app.main:app", host="0.0.0.0", port=int(os.environ.get("PORT", "8080"))
    )  # noqa: S104


if __name__ == "__main__":
    main()
