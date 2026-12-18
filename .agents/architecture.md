# Architecture Rules — Modular Monolith

- **Pattern**: Modular monolith within a single FastAPI backend (`backend/app/modules/<name>/`).
- **Database**: One shared database (`DATABASE_URL`), **one owning module per table**.
- **Cross-module access**: Modules must **never** import another module's models, internal services, or query another module's tables directly. All cross-module communication goes through the target module's `api.py` interface.
- **No circular dependencies**: Module dependencies must form a directed acyclic graph (DAG).
