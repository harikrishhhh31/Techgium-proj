"""Environment configuration for authentication."""

from functools import lru_cache
from ipaddress import ip_address
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit, urlunsplit

from pydantic import AnyHttpUrl, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROLE_HOSTS = {"planner": "planner", "change_manager": "ecm", "resource_manager": "resource"}


class CookieSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(Path(__file__).resolve().parents[4] / ".env", ".env"),
        extra="ignore",
    )

    auth_provider: Literal["keycloak", "local"] = "keycloak"
    auth_local_origin: AnyHttpUrl = "http://localhost:5173"
    auth_public_origin: AnyHttpUrl | None = None
    auth_login_origin: AnyHttpUrl | None = None
    auth_planner_origin: AnyHttpUrl | None = None
    auth_change_origin: AnyHttpUrl | None = None
    auth_resource_origin: AnyHttpUrl | None = None
    auth_session_jwt_secret: SecretStr | None = None
    auth_cookie_name: str = Field(default="__Host-techgium_session", pattern=r"^[-_a-zA-Z0-9]+$")
    auth_cookie_path: str = Field(default="/", pattern=r"^/(?:[-_a-zA-Z0-9]+/)*[-_a-zA-Z0-9]*$")
    auth_cookie_max_age_seconds: int = Field(default=28800, gt=0)

    @model_validator(mode="after")
    def check_host_cookie_path(self):
        if self.auth_cookie_name.startswith("__Host-") and self.auth_cookie_path != "/":
            raise ValueError("__Host- cookies require the root path")
        if self.base_origin is None and any(self._origin_overrides.values()):
            raise ValueError("Set AUTH_PUBLIC_ORIGIN to enable workspace origin overrides")
        if self.base_origin is not None:
            if self.auth_cookie_path != "/":
                raise ValueError("Workspaces require a root cookie path")
            urls = [self.base_origin, self.login_origin, *self.workspace_origins.values()]
            if len(set(urls)) != len(urls):
                raise ValueError("Configure distinct origins for the base, sign-in, and each workspace")
            hosts = [urlsplit(origin).hostname for origin in urls[1:]]
            if len(set(hosts)) != len(hosts):
                raise ValueError("The authentication host and workspaces must use different hostnames or IPs")
            for origin in urls:
                url = urlsplit(origin)
                if url.username or url.password or url.path or url.query or url.fragment:
                    raise ValueError("Workspace settings must be origins without paths or credentials")
                hostname = url.hostname or ""
                if url.scheme != "https" and not (
                    self.auth_provider == "local" and (hostname == "localhost" or hostname.endswith(".localhost"))
                ):
                    raise ValueError("HTTPS is required outside local development on localhost")
        if self.auth_session_jwt_secret and len(self.auth_session_jwt_secret.get_secret_value().encode()) < 32:
            raise ValueError("AUTH_SESSION_JWT_SECRET must be at least 32 bytes")
        return self

    @property
    def base_origin(self) -> str | None:
        origin = self.auth_public_origin
        if origin is None and self.auth_provider == "local":
            origin = self.auth_local_origin
        return str(origin).rstrip("/") if origin else None

    @property
    def _origin_overrides(self) -> dict:
        return {
            "auth": self.auth_login_origin,
            "planner": self.auth_planner_origin,
            "ecm": self.auth_change_origin,
            "resource": self.auth_resource_origin,
        }

    def _service_origin(self, name: str) -> str:
        if override := self._origin_overrides[name]:
            return str(override).rstrip("/")
        base = urlsplit(self.base_origin)
        try:
            ip_address(base.hostname or "")
        except ValueError:
            port = f":{base.port}" if base.port is not None else ""
            return urlunsplit((base.scheme, f"{name}.{base.hostname}{port}", "", "", ""))
        raise ValueError("An IP base requires explicit sign-in and workspace origins")

    @property
    def login_origin(self) -> str | None:
        return self._service_origin("auth") if self.base_origin else None

    @property
    def workspace_origins(self) -> dict[str, str]:
        if self.base_origin is None:
            return {}
        return {role: self._service_origin(label) for role, label in ROLE_HOSTS.items()}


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
        callback = urlsplit(str(self.auth_redirect_uri))
        if self.login_origin and f"{callback.scheme}://{callback.netloc}" != self.login_origin:
            raise ValueError("The OIDC callback must use the authentication origin")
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
