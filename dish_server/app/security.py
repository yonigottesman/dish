from datetime import datetime, timedelta, timezone

import jwt

from app.config import settings

_pwd_context = None


def _get_pwd_context():
    # passlib/bcrypt are only needed for password login/signup, never for the
    # cold-start path (Google login, token verification), so build lazily.
    global _pwd_context
    if _pwd_context is None:
        from passlib.context import CryptContext

        _pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
    return _pwd_context


def create_access_token(data: dict, expires_delta: timedelta | None = None):
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(minutes=15)
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(
        to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM
    )
    return encoded_jwt


def verify_password(plain_password, hashed_password):
    return _get_pwd_context().verify(plain_password, hashed_password)


def get_password_hash(password):
    return _get_pwd_context().hash(password)
