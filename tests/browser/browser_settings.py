"""Synthetic browser tests only; never selected by the application entry points."""

from config.settings import *  # noqa: F403

ALLOWED_HOSTS = ["127.0.0.1", "localhost", "testserver"]
CSRF_TRUSTED_ORIGINS = ["http://127.0.0.1:3007"]
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
IDENTITY_RATE_LIMIT = 50
CATALOG_PUBLIC_RATE_LIMIT = 5
LOGGING = {"version": 1, "disable_existing_loggers": True}
