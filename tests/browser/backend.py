"""Own a disposable PostgreSQL database and seed synthetic browser fixtures via CLI."""

import json
import os
import signal
import sys
import uuid
from datetime import date, timedelta
from pathlib import Path

import django
import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "apps/api"), str(ROOT / "tests/browser"), str(ROOT / "tests/api")]
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "browser_settings")


def main():
    from django.conf import settings
    from django.core.management import call_command
    from django.db import connections

    database = settings.DATABASES["default"]
    name = database["NAME"]
    if not settings.LOCAL or not name.startswith("test_minha_browser_"):
        raise SystemExit(
            "Browser fixtures require a disposable local test_minha_browser_ database."
        )

    def control():
        return psycopg.connect(
            dbname="postgres",
            host=database["HOST"],
            port=database["PORT"],
            user=database["USER"],
            password=database["PASSWORD"],
            autocommit=True,
        )

    action = sys.argv[1]
    if action == "serve":
        with control() as conn:
            conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        try:
            django.setup()
            call_command("migrate", interactive=False, verbosity=0)
            signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
            call_command("runserver", "127.0.0.1:8007", use_reloader=False, verbosity=0)
        finally:
            connections.close_all()
            with control() as conn:
                conn.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))
        return

    django.setup()
    from django.contrib.sessions.backends.db import SessionStore
    from django.contrib.sessions.models import Session
    from django.utils import timezone
    from identity.models import Account
    from privacy.models import LegalEnvelope, PrivateAsset, RetentionHead, RetentionPolicy

    def retention(days):
        head = RetentionHead.objects.select_related("policy").get(pk=1)
        envelope = LegalEnvelope.objects.create(
            approved=True, min_days=1, max_days=60, evidence_ref=uuid.uuid4()
        )
        policy = RetentionPolicy.objects.create(
            version=head.policy.version + 1, recovery_days=days, legal_envelope=envelope
        )
        head.policy = policy
        head.save(update_fields=["policy"])

    if action == "expire":
        actor = Account.objects.get(email=sys.argv[2])
        for session in Session.objects.all():
            store = SessionStore(session_key=session.session_key)
            impact = store.get("deletion_impact")
            if impact and impact["actor"] == str(actor.pk):
                store["deletion_impact"] = {
                    **impact,
                    "seen_at": (timezone.now() - timedelta(minutes=6)).isoformat(),
                }
                store.save()
        return
    if action == "policy":
        retention(21)
        return
    if action != "seed":
        raise SystemExit("Unknown synthetic fixture action")

    from credits.services import initialize_policy
    from documents.models import Document
    from test_documents import create
    from test_support_review import create_ticket, request

    initialize_policy()
    retention(30)
    locale, scenario = sys.argv[2:4]
    password = "BrowserSynthetic-42!"  # noqa: S105 -- public synthetic fixture, never an account secret.
    user = Account.objects.create_user(
        f"browser-{uuid.uuid4()}@example.invalid",
        password,
        birth_date=date(2000, 1, 1),
        locale=locale,
        state="ACTIVE",
        email_verified_at=timezone.now(),
    )
    from rest_framework.test import APIClient

    client = APIClient(enforce_csrf_checks=True)
    login = request(client, "post", "session/login", {"email": user.email, "password": password})
    assert login.status_code == 200, login.content
    data = {"email": user.email, "password": password}
    if scenario == "documents":
        for index in range(103):
            create(client, title=f"Library record {index:03}", language=locale)
        last = Document.objects.filter(owner=user).order_by("pk").last()
        data["last_document"] = last.current.title
    if scenario == "support":
        from support.models import Ticket

        for index in range(22):
            ticket = create_ticket(client, request_human=True, subject=f"Archive case {index:02}")
            if index == 1:
                Ticket.objects.filter(pk=ticket["id"]).update(
                    state="CLOSED",
                    closed_at=timezone.now(),
                    reopen_until=timezone.now() + timedelta(days=14),
                )
    if scenario in ("documents", "support"):
        base = (user.pk.int & ((1 << 96) - 1)) << 32
        PrivateAsset.objects.bulk_create(
            [
                PrivateAsset(
                    id=uuid.UUID(int=base + i),
                    owner=user,
                    state="PURGED",
                    object_version="synthetic-purged",
                )
                for i in range(1, 102)
            ]
        )
        accepted = PrivateAsset.objects.create(
            id=uuid.UUID(int=base + 1000),
            owner=user,
            state="ACCEPTED",
            object_version="synthetic-accepted",
        )
        data["accepted_file"] = str(accepted.pk)
    print(json.dumps(data))


if __name__ == "__main__":
    main()
