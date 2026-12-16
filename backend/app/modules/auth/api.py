"""Public API for the auth module."""

def get_current_user(session_id: str) -> dict:
    # TODO: implement
    raise NotImplementedError

def require_role(user: dict, role: str) -> bool:
    # TODO: implement
    raise NotImplementedError

def logout(session_id: str) -> None:
    # TODO: implement
    raise NotImplementedError

