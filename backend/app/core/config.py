from pydantic_settings import BaseSettings
from pydantic import field_validator
from typing import Optional

class Settings(BaseSettings):
    APP_NAME: str = "TECHgium ECM Platform"
    DATABASE_URL: str = "sqlite:///./techgium.db"
    OPENAI_API_KEY: Optional[str] = None
    OPENAI_MODEL: str = "gpt-4o-mini"
    OPENAI_BASE_URL: str = "https://api.openai.com/v1"
    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:3000,http://localhost:8080"
    ENV: str = "development"

    @field_validator('OPENAI_MODEL', 'OPENAI_BASE_URL', mode='before')
    @classmethod
    def _empty_str_to_default(cls, v, info):
        if isinstance(v, str) and not v.strip():
            defaults = {'OPENAI_MODEL': 'gpt-4o-mini', 'OPENAI_BASE_URL': 'https://api.openai.com/v1'}
            return defaults.get(info.field_name, v)
        return v

    @field_validator('OPENAI_API_KEY', mode='before')
    @classmethod
    def _empty_key_to_none(cls, v):
        if isinstance(v, str) and not v.strip():
            return None
        return v

    class Config:
        env_file = ".env"
        extra = "ignore"

settings = Settings()
