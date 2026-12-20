from pathlib import Path
from typing import Optional

from pydantic_settings import BaseSettings

_ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"  # repo root


class Settings(BaseSettings):
    APP_NAME: str = "TECM Platform"
    DATABASE_URL: str = "sqlite:///./techgium.db"
    OPENAI_API_KEY: Optional[str] = None
    OPENAI_MODEL: str = "gpt-4o-mini"
    OPENAI_BASE_URL: str = "https://api.openai.com/v1"
    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:3000,http://localhost:8080"
    PLANNING_CURRENCY: Optional[str] = None
    JUSTIFICATION_DIR: str = "./justifications"
    ENV: str = "development"

    class Config:
        env_file = str(_ROOT_ENV)
        extra = "ignore"


settings = Settings()
