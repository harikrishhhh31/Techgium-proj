"""Render verified decision briefs, with a deterministic template fallback."""

import ipaddress
import re
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

NUMBER = re.compile(r"[+-]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")
PLACEHOLDER = re.compile(r"\{([A-Z_]+)\}")
PRIVATE_NETWORKS = tuple(ipaddress.ip_network(network) for network in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7",
))


class BriefSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(Path(__file__).resolve().parents[4] / ".env", ".env"), extra="ignore",
    )

    openai_base_url: str | None = None
    openai_api_key: SecretStr | None = None
    openai_model: str = "local"


def _numbers(text: str) -> set[Decimal]:
    return {Decimal(token.replace(",", "")) for token in NUMBER.findall(text)}


def _verified_values(value) -> set[Decimal]:
    if isinstance(value, dict):
        items = value.values()
    elif isinstance(value, (list, tuple)):
        items = value
    elif isinstance(value, (int, float, Decimal)) and not isinstance(value, bool):
        return {Decimal(str(value))}
    else:
        return set()
    return set().union(*(_verified_values(item) for item in items))


def verify_numbers(brief: str, analysis: dict) -> bool:
    return _numbers(brief).issubset(_verified_values(analysis))


def _endpoint(url: str | None) -> str | None:
    if not url:
        return None
    try:
        value = urlsplit(url)
        if value.scheme not in {"http", "https"} or value.username or value.password or value.query or value.fragment:
            return None
        if value.hostname != "localhost":
            address = ipaddress.ip_address(value.hostname)
            if not address.is_loopback and not any(address in network for network in PRIVATE_NETWORKS):
                return None
    except (TypeError, ValueError):
        return None
    return url.rstrip("/") + "/chat/completions"


def _llm_prose(settings: BriefSettings, endpoint: str, keys: list[str]) -> str | None:
    headers = {}
    if settings.openai_api_key and settings.openai_api_key.get_secret_value():
        headers["Authorization"] = f"Bearer {settings.openai_api_key.get_secret_value()}"
    try:
        with httpx.Client(timeout=4, trust_env=False, follow_redirects=False) as client:
            response = client.post(endpoint, headers=headers, json={
                "model": settings.openai_model,
                "temperature": 0,
                "max_tokens": 180,
                "messages": [
                    {
                        "role": "system",
                        "content": (
                            "Order the approved decision-brief sentences by review priority. Return only the "
                            "supplied placeholders separated by spaces. Use each placeholder exactly once."
                        ),
                    },
                    {"role": "user", "content": " ".join("{" + key + "}" for key in keys)},
                ],
            })
            response.raise_for_status()
            body = response.json()["choices"][0]["message"]["content"]
            return body if isinstance(body, str) else None
    except (httpx.HTTPError, KeyError, IndexError, ValueError, TypeError):
        return None


def generate_brief(analysis: dict, settings: BriefSettings | None = None) -> dict:
    values = {
        "PROJECTED_NEW_PART_SHORTAGE": str(analysis["new_shortage_quantity"]),
        "NEW_PART_SHORTAGE_PROBABILITY": str(analysis["new_shortage_probability"]),
        "OLD_PART_OBSOLETE_QUANTITY": str(analysis["exposure"]["old_obsolete_quantity"]),
    }
    sentences = {
        "PROJECTED_NEW_PART_SHORTAGE": f"Projected new-part shortage is {values['PROJECTED_NEW_PART_SHORTAGE']} units.",
        "NEW_PART_SHORTAGE_PROBABILITY": (
            f"Estimated new-part shortage probability is {values['NEW_PART_SHORTAGE_PROBABILITY']}."
        ),
        "OLD_PART_OBSOLETE_QUANTITY": f"Projected obsolete old stock is {values['OLD_PART_OBSOLETE_QUANTITY']} units.",
    }
    settings = settings or BriefSettings()
    endpoint = _endpoint(settings.openai_base_url)
    source = "template"
    if endpoint:
        prose = _llm_prose(settings, endpoint, list(values))
        tokens = prose.split() if prose else []
        tags = PLACEHOLDER.findall(prose or "")
        if sorted(tags) == sorted(values) and all(PLACEHOLDER.fullmatch(token) for token in tokens):
            generated = " ".join(sentences[tag] for tag in tags)
            if verify_numbers(generated, analysis):
                return {"text": generated, "verified": True, "source": "llm"}
        source = "template_fallback"
    text = " ".join(sentences.values())
    return {"text": text, "verified": verify_numbers(text, analysis), "source": source}
