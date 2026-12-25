from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = "postgresql://govcareer:CHANGE_ME@localhost:5432/govcareer"
    redis_url: str = "redis://localhost:6379/0"
    gemini_api_key: str = ""
    govcareer_worker_secret: str = ""
    firebase_service_account_path: str = ""
    govcareer_app_url: str = ""
    scheduler_poll_seconds: int = 300
    max_fetch_bytes: int = 10 * 1024 * 1024  # 10 MB PDF/HTML cap

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
