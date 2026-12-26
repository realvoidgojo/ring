from __future__ import annotations

import base64
import hashlib
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app.core.config import settings

_PREFIX = "enc:v1:"


def _derive_fernet_key(secret: str) -> bytes:
    digest = hashlib.sha256(f"ring-token-key:{secret}".encode("utf-8")).digest()
    return base64.urlsafe_b64encode(digest)


def _normalize_fernet_key(raw: str) -> bytes:
    cleaned = raw.strip().encode("utf-8")
    try:
        Fernet(cleaned)
        return cleaned
    except Exception:
        return _derive_fernet_key(raw.strip())


@lru_cache(maxsize=4)
def _fernet_for(primary: str | None, fallback: str | None) -> MultiFernet | None:
    keys: list[Fernet] = []
    if primary and primary.strip():
        keys.append(Fernet(_normalize_fernet_key(primary)))
    if fallback and fallback.strip() and fallback != primary:
        keys.append(Fernet(_derive_fernet_key(fallback)))
    return MultiFernet(keys) if keys else None


def _get_cipher() -> MultiFernet | None:
    return _fernet_for(settings.token_encryption_key, settings.auth_secret)


def encrypt_token(plaintext: str | None) -> str | None:
    if plaintext is None or plaintext == "":
        return plaintext
    if plaintext.startswith(_PREFIX):
        return plaintext
    cipher = _get_cipher()
    if not cipher:
        if settings.app_env == "production":
            raise RuntimeError("TOKEN_ENCRYPTION_KEY or AUTH_SECRET must be set to store OAuth tokens")
        return plaintext
    return _PREFIX + cipher.encrypt(plaintext.encode("utf-8")).decode("ascii")


def decrypt_token(stored: str | None) -> str | None:
    if stored is None or not stored.startswith(_PREFIX):
        return stored
    cipher = _get_cipher()
    if not cipher:
        raise RuntimeError("TOKEN_ENCRYPTION_KEY or AUTH_SECRET is required to decrypt stored OAuth tokens")
    token_bytes = stored[len(_PREFIX):].encode("ascii")
    try:
        return cipher.decrypt(token_bytes).decode("utf-8")
    except InvalidToken as exc:
        raise RuntimeError("Stored OAuth token could not be decrypted") from exc
