"""Observable regressions for the approved cross-project review repairs."""

from unittest.mock import patch
from uuid import UUID

import pytest
from ai_gateway.adapters import MockAdapter
from credits import services as credits
from credits.models import GlobalAiDay, LedgerEntry, Wallet
from django.contrib.auth.hashers import pbkdf2
from django.utils import timezone
from identity.models import IdentitySession
from identity.security import digest
from privacy.models import PrivateAsset
from test_ai_gateway import prepared, run, student
from test_credits import replacement_policy
from test_documents import PASSWORD, create, mutate, signed_client
from test_documents import document_settings as document_settings

pytestmark = pytest.mark.django_db


def test_unknown_and_existing_password_failures_do_equal_expensive_work(settings):
    client, user = signed_client()
    settings.PASSWORD_HASHERS = ["django.contrib.auth.hashers.PBKDF2PasswordHasher"]
    user.set_password(PASSWORD)
    user.save(update_fields=["password"])
    work = []
    for email in (user.email, "unknown-review@example.invalid"):
        with patch("django.contrib.auth.hashers.pbkdf2", wraps=pbkdf2) as expensive:
            response = mutate(client, "session/login", {"email": email, "password": "wrong"})
        assert response.status_code == 401
        assert response.json()["code"] == "INVALID_CREDENTIALS"
        work.append(expensive.call_count)
    assert work == [1, 1]


def test_every_document_is_reachable_after_one_hundred_records():
    client, _ = signed_client()
    expected = {create(client, title=f"Review document {i}")["id"] for i in range(103)}
    stranger, _ = signed_client()
    foreign = create(stranger)["id"]
    found = []
    cursor = None
    while True:
        query = {"page_size": 40, **({"cursor": cursor} if cursor else {})}
        response = client.get("/api/v1/documents", query)
        assert response.status_code == 200, response.content
        data = response.json()
        assert len(data["items"]) <= 40
        found.extend(row["id"] for row in data["items"])
        cursor = data["next_cursor"]
        if cursor is None:
            break
    assert set(found) == expected and len(found) == len(expected)
    assert foreign not in found


def test_purged_metadata_does_not_hide_later_owned_files():
    client, owner = signed_client()
    PrivateAsset.objects.bulk_create(
        [
            PrivateAsset(id=UUID(int=i), owner=owner, object_version="synthetic", state="PURGED")
            for i in range(1, 102)
        ]
    )
    last = PrivateAsset.objects.create(id=UUID(int=1000), owner=owner, object_version="synthetic")
    _, stranger = signed_client()
    PrivateAsset.objects.create(owner=stranger, object_version="synthetic")
    first = client.get("/api/v1/files").json()
    assert len(first["items"]) == 100 and first["next_cursor"]
    second = client.get("/api/v1/files", {"cursor": first["next_cursor"]}).json()
    assert {row["id"] for row in second["items"]} == {str(UUID(int=101)), str(last.pk)}
    assert second["next_cursor"] is None


@pytest.mark.parametrize("path", ["files", "documents"])
@pytest.mark.parametrize(
    "query", [{"page_size": 0}, {"page_size": 101}, {"cursor": "invalid"}, {"owner_id": "injected"}]
)
def test_collection_queries_reject_invalid_or_owner_supplied_inputs(path, query):
    client, _ = signed_client()
    assert client.get(f"/api/v1/{path}", query).status_code == 400


def test_wallet_projects_support_and_credit_admissions_together():
    client, owner = signed_client()
    credits.initialize_policy()
    credits.grant_signup(owner.pk)
    fixture = credits.create_synthetic_input(owner.pk)
    credits.reserve(owner.pk, "MATCHING_AI", "review-wallet-operation", fixture)
    GlobalAiDay.objects.filter(day=credits.business_day(timezone.now())).update(operations=2)
    proof = IdentitySession.objects.get(digest=digest(client.session.session_key))
    data = credits.read_wallet(owner, proof)
    assert data["global_daily"]["admitted_operations"] == 3
    assert data["global_daily"]["remaining"] == 97
    assert data["posted_balance"] == 30 and data["reserved_balance"] == 1
    assert not LedgerEntry.objects.filter(owner=owner, kind="DEBIT").exists()


@pytest.mark.django_db(transaction=True)
def test_lowered_dispatch_cap_includes_support_and_never_invokes_adapter():
    credits.initialize_policy()
    owner = student()
    request = prepared(owner)
    GlobalAiDay.objects.filter(day=credits.business_day(timezone.now())).update(operations=2)
    replacement_policy(global_ai_cap=1)
    adapter = MockAdapter()
    result = run(owner, request, adapter)
    assert result.state == "RELEASED"
    assert adapter.calls == 0
    assert not LedgerEntry.objects.filter(owner=owner, kind="DEBIT").exists()
    wallet = Wallet.objects.get(owner=owner)
    assert wallet.posted_balance == 30 and wallet.reserved_balance == 0
