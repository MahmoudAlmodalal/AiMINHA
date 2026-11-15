"""Bootstrap only: no auth models, student APIs or external integrations."""

import os
from ipaddress import ip_network
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[3]
load_dotenv(ROOT / ".env", override=False)


def required(name: str) -> str:
    value = os.environ.get(name, "")
    if not value or value.startswith("replace-with-"):
        raise ImproperlyConfigured(f"Configure {name}; run make setup for local development.")
    return value


SECRET_KEY = required("DJANGO_SECRET_KEY")
if len(SECRET_KEY) < 50:
    raise ImproperlyConfigured("DJANGO_SECRET_KEY must have at least 50 characters.")

LOCAL = os.environ.get("MINHAAI_ENV") == "local"
INGRESS_SHARED_SECRET = os.environ.get("MINHAAI_INGRESS_SECRET", "")
if INGRESS_SHARED_SECRET and (
    len(INGRESS_SHARED_SECRET) < 32 or INGRESS_SHARED_SECRET.startswith("replace-with-")
):
    raise ImproperlyConfigured(
        "MINHAAI_INGRESS_SECRET requires a generated secret of 32+ characters."
    )
try:
    TRUSTED_INGRESS_CIDRS = [
        ip_network(value.strip())
        for value in os.environ.get(
            "MINHAAI_TRUSTED_INGRESS_CIDRS", "127.0.0.1/32,::1/128" if LOCAL else ""
        ).split(",")
        if value.strip()
    ]
    if any(network.prefixlen == 0 for network in TRUSTED_INGRESS_CIDRS):
        raise ValueError("An ingress peer must be explicitly scoped")
except ValueError as exc:
    raise ImproperlyConfigured("Configure explicit MINHAAI_TRUSTED_INGRESS_CIDRS.") from exc
DEBUG = False
ALLOWED_HOSTS = required("DJANGO_ALLOWED_HOSTS").split(",")
CSRF_TRUSTED_ORIGINS = required("DJANGO_CSRF_TRUSTED_ORIGINS").split(",")
if any("*" in value for value in ALLOWED_HOSTS + CSRF_TRUSTED_ORIGINS):
    raise ImproperlyConfigured("Wildcard hosts and origins are forbidden.")
if any(
    not origin.startswith("https://")
    and (not LOCAL or origin not in {"http://localhost:3000", "http://127.0.0.1:3000"})
    for origin in CSRF_TRUSTED_ORIGINS
):
    raise ImproperlyConfigured("CSRF origins require HTTPS except explicit local web origins.")

TRUSTED_PROXIES = [
    ip.strip()
    for ip in os.environ.get("DJANGO_TRUSTED_PROXIES", os.environ.get("TRUSTED_PROXIES", "")).split(
        ","
    )
    if ip.strip()
]

INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "rest_framework",
    "drf_spectacular",
    "core",
    "identity",
    "privacy",
    "django.contrib.postgres",
    "catalog",
    "eligibility",
    "credits",
    "ai_gateway",
    "private_files",
    "documents",
    "applications",
    "notifications",
    "support",
    "extension",
]
AUTH_USER_MODEL = "identity.Account"
MIDDLEWARE = [
    "core.middleware.RequestMetadataMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.common.CommonMiddleware",
    "private_files.upload.BoundedUploadMiddleware",
    "extension.middleware.ExtensionCsrfMiddleware",
    "core.middleware.StrictCsrfMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"
APPEND_SLASH = False
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": required("POSTGRES_DB"),
        "USER": required("POSTGRES_USER"),
        "PASSWORD": required("POSTGRES_PASSWORD"),
        "HOST": required("POSTGRES_HOST"),
        "PORT": required("POSTGRES_PORT"),
        "CONN_MAX_AGE": 0,
        "OPTIONS": {"connect_timeout": 5},
    }
}
USE_TZ = True
TIME_ZONE = "UTC"
LANGUAGE_CODE = "ar"
LANGUAGES = [("ar", "العربية"), ("en", "English")]
USE_I18N = True
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 12},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
        "OPTIONS": {"user_attributes": ["email"]},
    },
]
IDENTITY_RATE_LIMIT = (
    10  # Engineering default, per operation/IP and normalized identity / 15 minutes.
)
CATALOG_PUBLIC_RATE_LIMIT = 120  # Engineering bound per server-observed IP / 15 minutes.
EMAIL_BACKEND = (
    "identity.mail.PrivateLocalMailBackend"
    if LOCAL
    else "django.core.mail.backends.smtp.EmailBackend"
)
EMAIL_HOST = os.environ.get("EMAIL_HOST", "")
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = True
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", "no-reply@minhaai.invalid")
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "")
GOOGLE_REDIRECT_URI = os.environ.get("GOOGLE_REDIRECT_URI", "")

# Same browser origin through the web rewrite. No CORS middleware or access grants.
# Only explicit local mode permits non-Secure cookies for loopback HTTP.
SESSION_COOKIE_NAME = "minhaai_session_local" if LOCAL else "__Host-minhaai_session"
SESSION_SAVE_EVERY_REQUEST = True
CSRF_COOKIE_NAME = "minhaai_csrf_local" if LOCAL else "__Host-minhaai_csrf"
SESSION_COOKIE_SECURE = not LOCAL
CSRF_COOKIE_SECURE = not LOCAL
SESSION_COOKIE_HTTPONLY = True
CSRF_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_PATH = CSRF_COOKIE_PATH = "/"
SESSION_COOKIE_DOMAIN = CSRF_COOKIE_DOMAIN = None
SECURE_SSL_REDIRECT = not LOCAL
SECURE_HSTS_SECONDS = 0 if LOCAL else 31536000
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"

# Phase11: private bytes have no public MEDIA_URL. Storage and real scanning are
# unavailable unless an operator explicitly configures an approved private root.
PRIVATE_FILES_ROOT = os.environ.get("PRIVATE_FILES_ROOT", "")
PRIVATE_FILES_STORAGE_APPROVED = os.environ.get("PRIVATE_FILES_STORAGE_APPROVED") == "1"
PRIVATE_FILES_SCANNER_HOST = os.environ.get("PRIVATE_FILES_SCANNER_HOST", "127.0.0.1")
PRIVATE_FILES_SCANNER_PORT = int(os.environ.get("PRIVATE_FILES_SCANNER_PORT", "3310"))
PRIVATE_FILES_SCANNER_TIMEOUT_SECONDS = 30
PRIVATE_FILES_SCANNER_MAX_SIGNATURE_AGE_HOURS = 168
# All supported file sizes use decimal MB, consistent with the existing R16 design.
FILE_UPLOAD_MAX_MEMORY_SIZE = 5_000_000
DATA_UPLOAD_MAX_MEMORY_SIZE = 5_100_000
DATA_UPLOAD_MAX_NUMBER_FILES = 1
CSRF_FAILURE_VIEW = "core.errors.csrf_failure"

REST_FRAMEWORK = {
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_PERMISSION_CLASSES": ["core.permissions.DenyAll"],
    "UNAUTHENTICATED_USER": "django.contrib.auth.models.AnonymousUser",
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "EXCEPTION_HANDLER": "core.errors.exception_handler",
}
SPECTACULAR_SETTINGS = {
    "TITLE": "MinhaAI implemented API",
    "DESCRIPTION": (
        "Bounded Phase 05–12 runtime: health, identity/privacy, catalog, "
        "eligibility, credits, private files, documents, application tracking and inbox. "
        "Live private AI execution is unavailable."
    ),
    "VERSION": "0.1.0",
    "OAS_VERSION": "3.1.0",
    "COMPONENT_SPLIT_REQUEST": True,
    "ENUM_NAME_OVERRIDES": {
        "EducationLevelEnum": "eligibility.serializers.DEGREES",
        "EligibilityProfileFieldEnum": "eligibility.serializers.FIELDS",
        "CreditEntryKindEnum": "credits.serializers.ENTRY_KINDS",
        "DocumentKindEnum": "documents.serializers.KINDS",
        "ApplicationStateEnum": "applications.models.STATES",
        "ApplicationReportOriginEnum": ["VERIFIED_OFFICIAL", "SYNTHETIC_LOCAL"],
        "ApplicationRequirementStatusEnum": ["MISSING", "COMPLETE"],
        "SupportStateEnum": "support.models.STATES",
        "SupportPriorityEnum": "support.models.PRIORITIES",
        "OriginEnum": ["MANUAL", "IMPORT"],
        "LocaleEnum": ["ar", "en"],
        "CatalogDeadlineKindEnum": ["UNKNOWN", "ROLLING", "DATE_ONLY", "CONFIRMED"],
        "PortalStatusEnum": "extension.models.PermittedPortal.Status",
    },
    "SERVE_INCLUDE_SCHEMA": False,
    "POSTPROCESSING_HOOKS": [
        "drf_spectacular.hooks.postprocess_schema_enums",
        "core.schema.strict_objects",
    ],
}
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"metadata": {"()": "core.middleware.MetadataFormatter"}},
    "handlers": {
        "metadata": {"class": "logging.StreamHandler", "formatter": "metadata"},
        "discard": {"class": "logging.NullHandler"},
    },
    "root": {"handlers": ["discard"], "level": "WARNING"},
    "loggers": {
        "minhaai.http": {"handlers": ["metadata"], "level": "INFO", "propagate": False},
        # Default request/server logging can expose URL queries or exception contents.
        "django": {"handlers": ["discard"], "propagate": False},
        "django.server": {"handlers": ["discard"], "propagate": False},
    },
}
