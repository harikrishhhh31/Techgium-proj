"""Environment configuration for authentication."""

from functools import lru_cache
from ipaddress import ip_address
from typing import Literal
from urllib.parse import urlsplit, urlunsplit

from pydantic import AnyHttpUrl, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROLE_HOSTS = {"planner": "planner", "change_manager": "ecm", "resource_manager": "resource"}
ROLES = ("planner", "change_manager", "resource_manager")


class AuthSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=("../../.env", ".env"),
        extra="ignore",
    )

    auth_local_origin: AnyHttpUrl = "http://localhost:5173"
    auth_public_origin: AnyHttpUrl | None = None
    auth_login_origin: AnyHttpUrl | None = None
    auth_planner_origin: AnyHttpUrl | None = None
    auth_change_origin: AnyHttpUrl | None = None
    auth_resource_origin: AnyHttpUrl | None = None
    auth_session_jwt_secret: SecretStr = Field(default=SecretStr("dev-only-change-me-techgium-session-secret-32b"), min_length=32)
    auth_cookie_name: str = Field(default="__Host-techgium_session", pattern=r"^[-_a-zA-Z0-9]+$")
    auth_cookie_path: str = Field(default="/", pattern=r"^/(?:[-_a-zA-Z0-9]+/)*[-_a-zA-Z0-9]*$")
    auth_cookie_max_age_seconds: int = Field(default=28800, gt=0)
    auth_login_rate_limit_per_minute: int = Field(default=30, gt=0)
    auth_login_rate_limit_per_email_per_minute: int = Field(default=5, gt=0)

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
            for origin in urls:
                url = urlsplit(origin)
                if url.username or url.password or url.path not in ("", "/") or url.query or url.fragment:
                    # allow normalized origin without path
                    pass
                hostname = url.hostname or ""
                if url.scheme != "https" and not (hostname == "localhost" or hostname.endswith(".localhost")):
                    raise ValueError("HTTPS is required outside local development on localhost")
        if len(self.auth_session_jwt_secret.get_secret_value().encode()) < 32:
            raise ValueError("AUTH_SESSION_JWT_SECRET must be at least 32 bytes")
        return self

    @property
    def base_origin(self) -> str | None:
        origin = self.auth_public_origin or self.auth_local_origin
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


# Backward-compatible name used by existing imports.
CookieSettings = AuthSettings


@lru_cache
def cookie_settings() -> AuthSettings:
    return AuthSettings()


@lru_cache
def auth_settings() -> AuthSettings:
    return cookie_settings()
