"""Environment configuration for authentication."""

from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import AnyHttpUrl, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class CookieSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(Path(__file__).resolve().parents[4] / ".env", ".env"),
        extra="ignore",
    )

    auth_provider: Literal["keycloak", "local"] = "keycloak"
    auth_local_origin: AnyHttpUrl = "http://localhost:5173"
    auth_cookie_name: str = Field(default="__Host-techgium_session", pattern=r"^[-_a-zA-Z0-9]+$")
    auth_cookie_path: str = Field(default="/", pattern=r"^/(?:[-_a-zA-Z0-9]+/)*[-_a-zA-Z0-9]*$")
    auth_cookie_max_age_seconds: int = Field(default=28800, gt=0)

    @model_validator(mode="after")
    def check_host_cookie_path(self):
        if self.auth_cookie_name.startswith("__Host-") and self.auth_cookie_path != "/":
            raise ValueError("__Host- cookies require the root path")
        if self.auth_provider == "local":
            url = urlsplit(str(self.auth_local_origin))
            if url.hostname != "localhost" or url.username or url.password:
                raise ValueError("Local login requires a localhost origin")
            if url.path not in ("", "/") or url.query or url.fragment or self.auth_cookie_path != "/":
                raise ValueError("Local login requires a root origin and root cookie path")
        return self


@lru_cache
def cookie_settings() -> CookieSettings:
    return CookieSettings()


class AuthSettings(CookieSettings):
    keycloak_issuer: AnyHttpUrl
    keycloak_authorization_url: AnyHttpUrl
    keycloak_token_url: AnyHttpUrl
    keycloak_jwks_url: AnyHttpUrl
    keycloak_logout_url: AnyHttpUrl
    keycloak_client_id: str = Field(min_length=1)
    keycloak_client_secret: SecretStr = Field(min_length=1)
    keycloak_access_audience: str | None = None
    keycloak_ca_bundle: str | None = None
    keycloak_jwks_refresh_seconds: int = Field(default=300, gt=0)
    keycloak_jwks_max_age_seconds: int = Field(default=3600, gt=0)
    auth_redirect_uri: AnyHttpUrl

    @model_validator(mode="after")
    def check_cookie_path(self):
        app_path = self.auth_cookie_path.rstrip("/") + "/"
        if not (self.auth_redirect_uri.path or "/").startswith(app_path):
            raise ValueError("The cookie path must cover the OIDC callback")
        return self

    @field_validator(
        "keycloak_issuer",
        "keycloak_authorization_url",
        "keycloak_token_url",
        "keycloak_jwks_url",
        "keycloak_logout_url",
        "auth_redirect_uri",
    )
    @classmethod
    def require_https(cls, url: AnyHttpUrl) -> AnyHttpUrl:
        if url.scheme != "https" or url.username or url.password or url.fragment:
            raise ValueError("Use an HTTPS URL without credentials or a fragment")
        return url
