"""FixFlow Agent backend settings.

Secrets come only from environment variables (see backend/.env.example).
Without DATABASE_URL the app runs on local SQLite; with it, on
Supabase/PostgreSQL.
"""
import os
import sys
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlparse

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent

try:
    from dotenv import load_dotenv

    load_dotenv(BASE_DIR / ".env")
except ImportError:  # pragma: no cover - dotenv is in requirements
    pass


def env_bool(name, default=False):
    return os.environ.get(name, str(default)).strip().lower() in ("1", "true", "yes", "on")


def env_int(name, default):
    try:
        return int(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


def env_list(name, default=""):
    raw = os.environ.get(name, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


# Secure-by-default (SEC-21): DEBUG defaults to False; the insecure dev
# secret fallback and open access exist only for DEBUG/test runs. The
# Django test runner flips DEBUG later, so startup-captured flags below
# use RUNNING_TESTS to keep the local test suite usable without weakening
# any real deployment path (runserver/gunicorn never match "test").
RUNNING_TESTS = "test" in sys.argv

DEBUG = env_bool("DJANGO_DEBUG", False)

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "").strip()
if not SECRET_KEY:
    if DEBUG or RUNNING_TESTS:
        SECRET_KEY = "django-insecure-dev-only-change-me"
    else:
        raise ImproperlyConfigured(
            "DJANGO_SECRET_KEY must be set when DJANGO_DEBUG=false "
            "(refusing to start with the insecure development fallback)."
        )

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "")
if not ALLOWED_HOSTS and DEBUG:
    ALLOWED_HOSTS = ["localhost", "127.0.0.1"]

# Authentication is required by default outside DEBUG/test runs
# (FIXFLOW_REQUIRE_AUTH overrides). See fixflow.permissions.
REQUIRE_AUTH = env_bool(
    "FIXFLOW_REQUIRE_AUTH", (not DEBUG) and not RUNNING_TESTS
)

# HTTPS / header hardening (SEC-15): on whenever DEBUG is off
# (exempting the test runner, whose client speaks plain HTTP).
_HARDEN = (not DEBUG) and not RUNNING_TESTS
SECURE_SSL_REDIRECT = env_bool("DJANGO_SSL_REDIRECT", _HARDEN)
# Vercel terminates TLS at the edge and forwards the original scheme.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https") if _HARDEN else None
SESSION_COOKIE_SECURE = env_bool("DJANGO_COOKIE_SECURE", _HARDEN)
CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_HSTS_SECONDS = env_int("DJANGO_HSTS_SECONDS", 0 if DEBUG else 31536000)
SECURE_HSTS_INCLUDE_SUBDOMAINS = SECURE_HSTS_SECONDS > 0
X_FRAME_OPTIONS = "DENY"

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "rest_framework.authtoken",
    "fixflow",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]


def database_from_url(url):
    parsed = urlparse(url)
    if parsed.scheme not in ("postgres", "postgresql"):
        raise ValueError(
            "DATABASE_URL must be a PostgreSQL/Supabase URL "
            "(postgres:// or postgresql://); got scheme "
            f"{parsed.scheme!r}. Unset DATABASE_URL for local SQLite."
        )
    query = dict(parse_qsl(parsed.query))
    config = {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": parsed.path.lstrip("/") or "postgres",
        "USER": unquote(parsed.username or ""),
        "PASSWORD": unquote(parsed.password or ""),
        "HOST": parsed.hostname or "localhost",
        "PORT": str(parsed.port or 5432),
    }
    if query.get("sslmode"):
        config["OPTIONS"] = {"sslmode": query["sslmode"]}
    return config


DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
if DATABASE_URL:
    DATABASES = {"default": database_from_url(DATABASE_URL)}
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
            # Wait (up to 20s) instead of erroring when another local
            # connection holds the SQLite write lock. Postgres ignores this.
            "OPTIONS": {"timeout": 20},
        }
    }

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True
STATIC_URL = "static/"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# --- REST framework -------------------------------------------------------
REST_FRAMEWORK = {
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    # Token (per-user, `manage.py drf_create_token`) + session auth.
    # The default permission below still allows DEBUG/test demos; every
    # viewset opts into IsAuthenticatedIfRequired (SEC-02), and in
    # production REQUIRE_AUTH makes authentication mandatory.
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.TokenAuthentication",
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"],
    "DEFAULT_THROTTLE_RATES": {
        # SEC-22 intake (Gemini spend) and SEC-06 approval (email spend).
        "intake": os.environ.get("FIXFLOW_INTAKE_RATE", "100/hour"),
        "approval": os.environ.get("FIXFLOW_APPROVAL_RATE", "100/hour"),
        "auth": os.environ.get("FIXFLOW_AUTH_RATE", "5/minute"),
        "register": os.environ.get("FIXFLOW_REGISTER_RATE", "3/hour"),
        "verify_email": os.environ.get("FIXFLOW_VERIFY_EMAIL_RATE", "10/hour"),
    },
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.LimitOffsetPagination",
    "PAGE_SIZE": 25,
    "EXCEPTION_HANDLER": "fixflow.exceptions.exception_handler",
    "DATETIME_FORMAT": "%Y-%m-%dT%H:%M:%SZ",
}

# --- CORS -----------------------------------------------------------------
CORS_ALLOWED_ORIGINS = env_list(
    "CORS_ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
)
CORS_ALLOW_HEADERS = [
    "accept",
    "accept-encoding",
    "authorization",
    "content-type",
    "dnt",
    "origin",
    "user-agent",
    "x-csrftoken",
    "x-requested-with",
    "idempotency-key",
    "x-approval-token",
]

# --- External services (server-side only; never exposed to React) ---------
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.0-flash").strip()
GEMINI_TIMEOUT_SECONDS = env_int("GEMINI_TIMEOUT_SECONDS", 15)
GEMINI_MAX_RETRIES = env_int("GEMINI_MAX_RETRIES", 1)

RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "").strip()
RESEND_FROM_EMAIL = os.environ.get("RESEND_FROM_EMAIL", "onboarding@resend.dev").strip()
RESEND_TIMEOUT_SECONDS = env_int("RESEND_TIMEOUT_SECONDS", 10)
RESEND_MAX_RETRIES = env_int("RESEND_MAX_RETRIES", 2)

# Approval-endpoint guard. In production (DJANGO_DEBUG=false) approval
# endpoints REFUSE requests unless APPROVAL_API_TOKEN is set and matched;
# they can never be silently open. The open behaviour is captured once at
# startup (tests flip DEBUG later) and defaults to DEBUG, overridable with
# FIXFLOW_ALLOW_OPEN_APPROVAL_ENDPOINTS=true for local demos only.
APPROVAL_API_TOKEN = os.environ.get("APPROVAL_API_TOKEN", "").strip()
APPROVAL_OPEN_ALLOWED = env_bool(
    "FIXFLOW_ALLOW_OPEN_APPROVAL_ENDPOINTS", DEBUG or RUNNING_TESTS
)

# Technician/reporter email recipients must be at an approved campus
# domain (SEC-06). Comma-separated, matched case-insensitively.
EMAIL_ALLOWED_DOMAINS = [
    domain.lower()
    for domain in env_list("EMAIL_ALLOWED_DOMAINS", "campus.edu")
]

# --- Logging --------------------------------------------------------------
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "json": {"()": "fixflow.logging_formatter.JsonFormatter"},
    },
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "json"},
    },
    "loggers": {
        "fixflow": {"handlers": ["console"], "level": "INFO", "propagate": False},
    },
}
