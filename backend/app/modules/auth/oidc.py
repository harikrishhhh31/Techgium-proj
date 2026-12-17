"""Keycloak transport, JWKS caching and signed token validation."""

import base64
import hashlib
import hmac
import ssl
from functools import lru_cache
from threading import Lock
from time import monotonic
from typing import Any

import httpx
import jwt
from fastapi import HTTPException
from pydantic import ValidationError

from .config import AuthSettings, cookie_settings


class TokenRejected(Exception):
    pass


class ProviderUnavailable(Exception):
    pass


def sha256_urlsafe(value: str) -> str:
    digest = hashlib.sha256(value.encode()).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


class Keycloak:
    def __init__(self, settings: AuthSettings):
        self.settings = settings
        verify = ssl.create_default_context(cafile=settings.keycloak_ca_bundle)
        self.http = httpx.Client(verify=verify, trust_env=False, timeout=5.0)
        self.keys: dict[str, jwt.PyJWK] = {}
        self.loaded_at: float | None = None
        self.next_fetch = 0.0
        self.lock = Lock()

    @property
    def credentials(self) -> dict[str, str]:
        return {
            "client_id": self.settings.keycloak_client_id,
            "client_secret": self.settings.keycloak_client_secret.get_secret_value(),
        }

    def _fetch_keys(self) -> dict[str, jwt.PyJWK]:
        response = self.http.get(str(self.settings.keycloak_jwks_url))
        response.raise_for_status()
        keys = {
            item["kid"]: jwt.PyJWK.from_dict(item, algorithm="RS256")
            for item in response.json()["keys"]
            if item.get("kty") == "RSA"
            and item.get("use", "sig") == "sig"
            and item.get("alg", "RS256") == "RS256"
        }
        if not keys:
            raise ValueError("No RS256 signing keys")
        return keys

    def _signing_key(self, kid: str) -> jwt.PyJWK:
        with self.lock:
            now = monotonic()
            max_age = self.settings.keycloak_jwks_max_age_seconds
            interval = min(self.settings.keycloak_jwks_refresh_seconds, max_age)
            if now >= self.next_fetch and (
                self.loaded_at is None or now - self.loaded_at >= interval or kid not in self.keys
            ):
                self.next_fetch = now + min(interval, 5)
                try:
                    self.keys = self._fetch_keys()
                    self.loaded_at = monotonic()
                except (httpx.HTTPError, jwt.PyJWTError, ValueError, KeyError, TypeError, AttributeError):
                    # Keep the last verified key set for the configured outage window.
                    pass

            if self.loaded_at is None or monotonic() - self.loaded_at >= max_age:
                raise ProviderUnavailable
            if kid not in self.keys:
                raise TokenRejected
            return self.keys[kid]

    def claims(self, token: str, *, access: bool) -> dict[str, Any]:
        client_id = self.settings.keycloak_client_id
        audience = (self.settings.keycloak_access_audience or client_id) if access else client_id
        try:
            header = jwt.get_unverified_header(token)
            kid = header.get("kid")
            if header.get("alg") != "RS256" or not isinstance(kid, str) or not kid:
                raise TokenRejected
            claims = jwt.decode(
                token,
                self._signing_key(kid),
                algorithms=["RS256"],
                issuer=str(self.settings.keycloak_issuer),
                audience=audience,
                options={
                    "require": ["iss", "aud", "exp", "iat", "sub"],
                    "enforce_minimum_key_length": True,
                },
            )
        except jwt.ExpiredSignatureError:
            raise
        except (jwt.PyJWTError, TypeError, ValueError, OverflowError) as exc:
            raise TokenRejected from exc

        if not isinstance(claims["sub"], str) or not claims["sub"]:
            raise TokenRejected
        if access:
            if claims.get("typ") != "Bearer" or claims.get("azp") != client_id:
                raise TokenRejected
        elif claims.get("typ", "ID") != "ID" or claims.get("azp", client_id) != client_id:
            raise TokenRejected
        elif isinstance(claims["aud"], list) and claims["aud"] != [client_id]:
            raise TokenRejected
        return claims

    def _post(self, url: AnyHttpUrl, data: dict[str, str]) -> httpx.Response:
        try:
            return self.http.post(str(url), data={**data, **self.credentials})
        except httpx.HTTPError as exc:
            raise ProviderUnavailable from exc

    def tokens(self, grant: dict[str, str]) -> dict[str, Any]:
        response = self._post(self.settings.keycloak_token_url, grant)
        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderUnavailable from exc
        if response.status_code == 400 and isinstance(data, dict) and data.get("error") == "invalid_grant":
            raise TokenRejected
        if not response.is_success or not isinstance(data, dict):
            raise ProviderUnavailable
        return data

    def validate_tokens(
        self, tokens: dict[str, Any], *, nonce: str, subject: str | None = None
    ) -> dict[str, Any]:
        try:
            access_token = tokens["access_token"]
            id_token = tokens.get("id_token")
            if not isinstance(access_token, str):
                raise TokenRejected
            access = self.claims(access_token, access=True)
            if subject is not None and access["sub"] != subject:
                raise TokenRejected

            # OIDC permits refresh responses to omit the ID token.
            if "id_token" in tokens or subject is None:
                if not isinstance(id_token, str):
                    raise TokenRejected
                identity = self.claims(id_token, access=False)
                if identity["sub"] != access["sub"]:
                    raise TokenRejected
                if subject is None or "nonce" in identity:
                    if identity.get("nonce") != nonce:
                        raise TokenRejected
                if "at_hash" in identity:
                    # at_hash encodes the first 16 bytes of the SHA-256 digest.
                    expected = base64.urlsafe_b64encode(
                        hashlib.sha256(access_token.encode()).digest()[:16]
                    ).rstrip(b"=").decode()
                    supplied = identity["at_hash"]
                    if not isinstance(supplied, str) or not hmac.compare_digest(supplied, expected):
                        raise TokenRejected
        except (KeyError, jwt.ExpiredSignatureError) as exc:
            raise TokenRejected from exc
        return access

    def logout(self, refresh_token: str) -> None:
        response = self._post(self.settings.keycloak_logout_url, {"refresh_token": refresh_token})
        if not response.is_success:
            raise ProviderUnavailable


@lru_cache
def get_keycloak() -> Keycloak | None:
    try:
        if cookie_settings().auth_provider == "local":
            return None
        return Keycloak(AuthSettings())
    except (ValidationError, OSError) as exc:
        raise HTTPException(503, "OIDC configuration is unavailable") from exc
