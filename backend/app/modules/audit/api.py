"""Public API for the audit module."""

def log_event(actor: str, action: str, target: str, details: dict | None = None) -> None:
    # TODO: implement
    raise NotImplementedError

def query_audit_log(limit: int = 100) -> list[dict]:
    # TODO: implement
    raise NotImplementedError

