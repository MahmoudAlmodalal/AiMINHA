"""Phase13 regression cases for the reviewed support, SLA and AI-triage defects."""

import io
import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta
from threading import Barrier
from unittest.mock import patch
from zoneinfo import ZoneInfo

import pytest
from credits.models import GlobalAiDay, GlobalDay, LedgerEntry, Operation, Wallet
from credits.services import (
    business_day,
    create_synthetic_input,
    grant_signup,
    initialize_policy,
    reserve,
)
from django.core.management import CommandError, call_command
from django.db import connections
from django.utils import timezone
from identity.models import Account, IdentitySession
from identity.security import IdentityError, digest
from PIL import Image
from privacy.models import PrivacyAudit, PrivateAsset
from private_files import scanner
from private_files import services as file_services
from private_files.models import StorageLock
from rest_framework.test import APIClient
from support import calendar as workcal
from support import services
from support.models import SlaCycle, SupportCalendar, SupportCalendarHead, Ticket, TicketEvent

pytestmark = pytest.mark.django_db
PASSWORD = "Synthetic-support-review-passphrase-529!"  # noqa: S105 -- public synthetic fixture.
AGENT_SCOPES = ["SUPPORT", "SUPPORT_QUEUE", "SUPPORT_ASSIGNMENT", "SUPPORT_POLICY"]
DEFAULT_TARGETS = {"CRITICAL": 240, "HIGH": 480, "NORMAL": 1440, "LOW": 2880}
HEBRON = ZoneInfo("Asia/Hebron")


def csrf(client):
    response = client.get("/api/v1/session/csrf")
    assert response.status_code == 200, response.content
    return response.json()["csrf_token"]


def request(client, method, path, data=None, *, revision=None, key=None):
    headers = {
        "HTTP_X_CSRFTOKEN": csrf(client),
        "HTTP_IDEMPOTENCY_KEY": key or str(uuid.uuid4()),
    }
    if revision is not None:
        headers["HTTP_IF_MATCH"] = f'"{revision}"'
    return getattr(client, method)("/api/v1/" + path, data=data, format="json", **headers)


def sign_in(role="STUDENT", scopes=None, locale="en", mfa=True):
    user = Account.objects.create_user(
        f"review-{uuid.uuid4()}@example.invalid",
        PASSWORD,
        birth_date=date(2000, 1, 1),
        locale=locale,
        state="ACTIVE",
        role=role,
        email_verified_at=timezone.now(),
        admin_scopes=scopes or [],
    )
    client = APIClient(enforce_csrf_checks=True)
    response = request(client, "post", "session/login", {"email": user.email, "password": PASSWORD})
    assert response.status_code == 200, response.content
    if role == "ADMIN" and mfa:
        IdentitySession.objects.filter(digest=digest(client.session.session_key)).update(
            mfa_verified_at=timezone.now()
        )
    return client, user


def student():
    return sign_in("STUDENT")


def agent(scopes=None, mfa=True):
    return sign_in("ADMIN", scopes if scopes is not None else AGENT_SCOPES, mfa=mfa)


def create_ticket(
    client, *, request_human=False, message=None, subject=None, urgency=None, category="TECHNICAL"
):
    payload = {
        "category": category,
        "subject": subject or "Upload problem on the application portal",
        "message": message or "The upload failed again and the portal is not working for me.",
        "request_human": request_human,
    }
    if urgency is not None:
        payload["urgency"] = urgency
    response = request(client, "post", "tickets", payload)
    assert response.status_code == 201, response.content
    return response.json()


def assign(agent_client, agent_user, ticket, *, revision=None, agent_id=None):
    response = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/assignments",
        {"agent_id": str(agent_id or agent_user.pk), "reason_code": "Review workload"},
        revision=ticket["row_version"] if revision is None else revision,
    )
    assert response.status_code == 200, response.content
    return response.json()


def agent_reply(agent_client, ticket, body="Please upload a PNG copy of the transcript."):
    response = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/messages",
        {"body": body, "request_human": False},
    )
    assert response.status_code == 200, response.content
    return response.json()


def sla(client, ticket):
    response = client.get(f"/api/v1/tickets/{ticket['id']}/sla")
    assert response.status_code == 200, response.content
    return response.json()


@pytest.fixture(autouse=True)
def review_settings(settings):
    settings.IDENTITY_RATE_LIMIT = 1000
    settings.PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
    settings.ALLOWED_HOSTS = ["testserver"]
    initialize_policy()
    head = SupportCalendarHead.objects.select_related("policy").filter(pk=1).first()
    if head is None:
        policy = SupportCalendar.objects.create(
            version=1,
            timezone="Asia/Hebron",
            working_weekdays=[0, 1, 2, 3, 6],
            opens_local="09:00",
            closes_local="17:00",
            holidays=[],
            targets=DEFAULT_TARGETS,
            reason="Sourced default support calendar.",
        )
        SupportCalendarHead.objects.create(id=1, policy=policy)
    yield


@pytest.fixture
def private_settings(settings, tmp_path):
    StorageLock.objects.get_or_create(pk=1)
    settings.PRIVATE_FILES_ROOT = str(tmp_path / "private")
    settings.PRIVATE_FILES_STORAGE_APPROVED = True
    clean = scanner.CleanScan("ClamAV synthetic-test", "12345", timezone.now())
    with (
        patch("private_files.scanner.health", return_value=clean),
        patch("private_files.scanner.scan", return_value=clean),
    ):
        yield


def png():
    buffer = io.BytesIO()
    Image.new("RGB", (3, 3), "blue").save(buffer, format="PNG")
    return buffer.getvalue()


# --- 01: assigned-ticket actions need the scope and a live MFA proof ---------


def assigned_ticket_actions(client, ticket):
    """Every administrator-facing action on an assigned ticket."""
    return [
        ("thread", client.get(f"/api/v1/admin/tickets/{ticket['id']}/messages")),
        (
            "reply",
            request(
                client,
                "post",
                f"admin/tickets/{ticket['id']}/messages",
                {"body": "Please upload a PNG copy.", "request_human": False},
            ),
        ),
        (
            "transition",
            request(
                client,
                "post",
                f"admin/tickets/{ticket['id']}/transitions",
                {"to_state": "AWAITING_STUDENT", "reason_code": "Waiting on student"},
                revision=ticket["row_version"],
            ),
        ),
        (
            "classification",
            request(
                client,
                "put",
                f"admin/tickets/{ticket['id']}/classification",
                {"category": "TECHNICAL", "priority": "HIGH", "reason_code": "Classified"},
                revision=ticket["row_version"],
            ),
        ),
        ("sla", client.get(f"/api/v1/admin/tickets/{ticket['id']}/sla")),
    ]


def test_an_assigned_agent_without_the_support_scope_is_refused():
    client, _ = student()
    assigner_client, assigner = agent()
    target_client, target = agent()
    ticket = create_ticket(client, request_human=True)
    assign(assigner_client, assigner, ticket, agent_id=target.pk)
    Account.objects.filter(pk=target.pk).update(admin_scopes=["SUPPORT_QUEUE"])

    # Missing SUPPORT scope refuses every assigned action with ADMIN_MFA_REQUIRED
    for action_name, response in assigned_ticket_actions(target_client, ticket):
        assert response.status_code == 403, f"{action_name} returned {response.status_code}"
        assert response.json()["code"] == "ADMIN_MFA_REQUIRED", (
            f"{action_name} returned {response.json()}"
        )

    # An agent who never held the support scope at all is also refused
    never_client, never_agent = agent(scopes=["SUPPORT_QUEUE"])
    Ticket.objects.filter(pk=ticket["id"]).update(assigned_admin=never_agent)
    for action_name, response in assigned_ticket_actions(never_client, ticket):
        assert response.status_code == 403, f"{action_name} returned {response.status_code}"
        assert response.json()["code"] == "ADMIN_MFA_REQUIRED", (
            f"{action_name} returned {response.json()}"
        )

    # Missing SUPPORT_QUEUE scope refuses queue access with ADMIN_MFA_REQUIRED
    no_queue_client, _ = agent(scopes=["SUPPORT"])
    queue_resp = no_queue_client.get("/api/v1/admin/tickets")
    assert queue_resp.status_code == 403
    assert queue_resp.json()["code"] == "ADMIN_MFA_REQUIRED"


def test_an_assigned_agent_without_a_live_mfa_proof_is_refused():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    IdentitySession.objects.filter(account=agent_user).update(mfa_verified_at=None)

    # Queue access without live MFA
    queue_resp = agent_client.get("/api/v1/admin/tickets")
    assert queue_resp.status_code == 403
    assert queue_resp.json()["code"] == "ADMIN_MFA_REQUIRED"

    # Every assigned-ticket action without live MFA
    for action_name, response in assigned_ticket_actions(agent_client, ticket):
        assert response.status_code == 403, f"{action_name} returned {response.status_code}"
        assert response.json()["code"] == "ADMIN_MFA_REQUIRED", (
            f"{action_name} returned {response.json()}"
        )


def test_an_assigned_agent_with_an_expired_mfa_proof_is_refused():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    IdentitySession.objects.filter(account=agent_user).update(
        mfa_verified_at=timezone.now() - timedelta(minutes=16)
    )

    # Queue access with expired MFA proof
    queue_resp = agent_client.get("/api/v1/admin/tickets")
    assert queue_resp.status_code == 403
    assert queue_resp.json()["code"] == "ADMIN_MFA_REQUIRED"

    # Every assigned-ticket action with expired MFA proof
    for action_name, response in assigned_ticket_actions(agent_client, ticket):
        assert response.status_code == 403, f"{action_name} returned {response.status_code}"
        assert response.json()["code"] == "ADMIN_MFA_REQUIRED", (
            f"{action_name} returned {response.json()}"
        )


def test_removing_the_support_scope_revokes_the_assigned_access():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)

    # Active assigned agent with scope and live MFA has access
    assert agent_client.get(f"/api/v1/admin/tickets/{ticket['id']}/messages").status_code == 200
    assert agent_client.get(f"/api/v1/admin/tickets/{ticket['id']}/sla").status_code == 200
    assert agent_client.get("/api/v1/admin/tickets").status_code == 200

    # Removing the SUPPORT scope immediately revokes all assigned actions without reassignment
    Account.objects.filter(pk=agent_user.pk).update(admin_scopes=["SUPPORT_QUEUE"])
    for action_name, response in assigned_ticket_actions(agent_client, ticket):
        assert response.status_code == 403, f"{action_name} returned {response.status_code}"
        assert response.json()["code"] == "ADMIN_MFA_REQUIRED", (
            f"{action_name} returned {response.json()}"
        )

    # Removing SUPPORT_QUEUE immediately revokes queue access
    Account.objects.filter(pk=agent_user.pk).update(admin_scopes=[])
    queue_resp = agent_client.get("/api/v1/admin/tickets")
    assert queue_resp.status_code == 403
    assert queue_resp.json()["code"] == "ADMIN_MFA_REQUIRED"


def test_a_student_role_is_refused_for_every_admin_action():
    client, _ = student()
    assigner_client, assigner = agent()
    ticket = create_ticket(client, request_human=True)
    assign(assigner_client, assigner, ticket)

    # A student session attempting queue access
    queue_resp = client.get("/api/v1/admin/tickets")
    assert queue_resp.status_code == 403
    assert queue_resp.json()["code"] == "ADMIN_MFA_REQUIRED"

    # A student session attempting assigned-ticket admin actions
    for action_name, response in assigned_ticket_actions(client, ticket):
        assert response.status_code == 403, f"{action_name} returned {response.status_code}"
        assert response.json()["code"] == "ADMIN_MFA_REQUIRED", (
            f"{action_name} returned {response.json()}"
        )


# --- 02: a replay re-checks authorization -----------------------------------


def queue_row(agent_client, ticket_id):
    queue = agent_client.get("/api/v1/admin/tickets").json()
    return next(item for item in queue["items"] if item["id"] == ticket_id)


def test_a_replay_after_reassignment_is_refused_without_disclosing_the_ticket():
    client, _ = student()
    agent_client, agent_user = agent()
    other_agent_client, other_agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    key = str(uuid.uuid4())
    payload = {"body": "Please upload a PNG copy.", "request_human": False}
    first = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert first.status_code == 200, first.content
    assign(
        agent_client,
        other_agent_user,
        ticket,
        revision=queue_row(agent_client, ticket["id"])["row_version"],
    )
    replay = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert replay.status_code == 403
    assert "Upload problem" not in replay.content.decode()
    assert PrivacyAudit.objects.filter(
        actor_id=agent_user.pk,
        action="support_ticket_access",
        outcome="DENY",
        resource_id=ticket["id"],
    ).exists()


def test_a_replay_after_scope_removal_is_refused_and_audited():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    key = str(uuid.uuid4())
    payload = {"body": "Please upload a PNG copy.", "request_human": False}
    first = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert first.status_code == 200, first.content
    Account.objects.filter(pk=agent_user.pk).update(admin_scopes=["SUPPORT_QUEUE"])
    replay = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert replay.status_code == 403
    assert replay.json()["code"] == "ADMIN_MFA_REQUIRED"
    assert "Upload problem" not in replay.content.decode()
    assert PrivacyAudit.objects.filter(
        actor_id=agent_user.pk,
        action="support_ticket_access",
        outcome="DENY",
        resource_id=ticket["id"],
    ).exists()


def test_a_replay_after_mfa_expiry_is_refused_and_audited():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    key = str(uuid.uuid4())
    payload = {"body": "Please upload a PNG copy.", "request_human": False}
    first = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert first.status_code == 200, first.content
    IdentitySession.objects.filter(account=agent_user).update(
        mfa_verified_at=timezone.now() - timedelta(minutes=20)
    )
    replay = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert replay.status_code == 403
    assert replay.json()["code"] == "ADMIN_MFA_REQUIRED"
    assert "Upload problem" not in replay.content.decode()
    assert PrivacyAudit.objects.filter(
        actor_id=agent_user.pk,
        action="support_ticket_access",
        outcome="DENY",
        resource_id=ticket["id"],
    ).exists()


def test_a_replay_after_support_scope_revocation_is_refused():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    key = str(uuid.uuid4())
    payload = {"body": "Please upload a PNG copy.", "request_human": False}
    first = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert first.status_code == 200, first.content

    # Revoking the support scope must block the replay
    Account.objects.filter(pk=agent_user.pk).update(admin_scopes=["SUPPORT_QUEUE"])
    replay = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert replay.status_code == 403
    assert replay.json()["code"] == "ADMIN_MFA_REQUIRED"


def test_a_replay_after_mfa_proof_expiration_is_refused():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    key = str(uuid.uuid4())
    payload = {"body": "Please upload a PNG copy.", "request_human": False}
    first = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert first.status_code == 200, first.content

    # Expiring the MFA proof must block the replay
    IdentitySession.objects.filter(account=agent_user).update(
        mfa_verified_at=timezone.now() - timedelta(minutes=16)
    )
    replay = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert replay.status_code == 403
    assert replay.json()["code"] == "ADMIN_MFA_REQUIRED"


def test_a_transition_and_classification_replay_after_scope_revocation_is_refused():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)

    trans_key = str(uuid.uuid4())
    trans_payload = {"to_state": "AWAITING_STUDENT", "reason_code": "Waiting on student"}
    current_rev = queue_row(agent_client, ticket["id"])["row_version"]
    trans_first = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        trans_payload,
        revision=current_rev,
        key=trans_key,
    )
    assert trans_first.status_code == 200, trans_first.content

    class_key = str(uuid.uuid4())
    class_payload = {"category": "TECHNICAL", "priority": "HIGH", "reason_code": "Classified"}
    current_rev = queue_row(agent_client, ticket["id"])["row_version"]
    class_first = request(
        agent_client,
        "put",
        f"admin/tickets/{ticket['id']}/classification",
        class_payload,
        revision=current_rev,
        key=class_key,
    )
    assert class_first.status_code == 200, class_first.content

    # Revoking support scope blocks both replays
    Account.objects.filter(pk=agent_user.pk).update(admin_scopes=["SUPPORT_QUEUE"])
    trans_replay = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        trans_payload,
        revision=current_rev,
        key=trans_key,
    )
    assert trans_replay.status_code == 403
    assert trans_replay.json()["code"] == "ADMIN_MFA_REQUIRED"

    class_replay = request(
        agent_client,
        "put",
        f"admin/tickets/{ticket['id']}/classification",
        class_payload,
        revision=current_rev,
        key=class_key,
    )
    assert class_replay.status_code == 403
    assert class_replay.json()["code"] == "ADMIN_MFA_REQUIRED"


def test_an_authorized_replay_returns_the_same_result_and_is_audited():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    key = str(uuid.uuid4())
    payload = {"body": "Please upload a PNG copy.", "request_human": False}
    first = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    replay = request(
        agent_client, "post", f"admin/tickets/{ticket['id']}/messages", payload, key=key
    )
    assert first.status_code == 200
    assert replay.status_code == 200
    assert replay.json()["id"] == first.json()["id"]
    assert (
        PrivacyAudit.objects.filter(
            actor_id=agent_user.pk,
            action="support_ticket_access",
            outcome="ALLOW",
            resource_id=ticket["id"],
        ).count()
        >= 2
    )


# --- 03: the assigned agent can list the explicit attachments --------------


def test_the_assigned_agent_lists_the_explicit_attachments(private_settings):
    client, user = student()
    agent_client, agent_user = agent()
    other_agent_client, _ = agent()
    ticket = create_ticket(client, request_human=True)
    asset = file_services.store_bytes(user.pk, "cv.png", "image/png", png(), str(uuid.uuid4()))
    unshared = file_services.store_bytes(
        user.pk, "private.png", "image/png", png(), str(uuid.uuid4())
    )
    share = request(
        client, "post", f"tickets/{ticket['id']}/attachments", {"asset_id": str(asset.pk)}
    )
    assert share.status_code == 201, share.content
    assign(agent_client, agent_user, ticket)

    # 1. Assigned agent receives list with identifier, display_name, revocation state;
    #    wider library (unshared private.png) is never in the listing.
    listing = agent_client.get(f"/api/v1/admin/tickets/{ticket['id']}/attachments")
    assert listing.status_code == 200, listing.content
    items = listing.json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == share.json()["id"]
    assert items[0]["display_name"] == "cv.png"
    assert items[0]["state"] == "SHARED"
    assert str(unshared.pk) not in [i["asset_id"] for i in items]

    # 2. Scope guard: without SUPPORT scope, listing is refused (403).
    Account.objects.filter(pk=agent_user.pk).update(admin_scopes=["SUPPORT_QUEUE"])
    assert agent_client.get(f"/api/v1/admin/tickets/{ticket['id']}/attachments").status_code == 403
    Account.objects.filter(pk=agent_user.pk).update(admin_scopes=AGENT_SCOPES)

    # 3. Live MFA guard: missing or expired MFA proof is refused (403).
    IdentitySession.objects.filter(account=agent_user).update(mfa_verified_at=None)
    assert agent_client.get(f"/api/v1/admin/tickets/{ticket['id']}/attachments").status_code == 403
    IdentitySession.objects.filter(account=agent_user).update(
        mfa_verified_at=timezone.now() - timedelta(minutes=20)
    )
    assert agent_client.get(f"/api/v1/admin/tickets/{ticket['id']}/attachments").status_code == 403
    IdentitySession.objects.filter(account=agent_user).update(mfa_verified_at=timezone.now())
    assert agent_client.get(f"/api/v1/admin/tickets/{ticket['id']}/attachments").status_code == 200

    # 4. Assignment guard: administrator not assigned to this ticket cannot list attachments (403),
    #    and inherits the denial audit from _assigned_ticket.
    refused = other_agent_client.get(f"/api/v1/admin/tickets/{ticket['id']}/attachments")
    assert refused.status_code == 403
    assert PrivacyAudit.objects.filter(
        action="support_ticket_read", outcome="DENY", reason="NOT_ASSIGNED"
    ).exists()

    # 5. Successful listing produces a support access audit entry.
    assert PrivacyAudit.objects.filter(action="support_attachments_read", outcome="ALLOW").exists()

    # 6. Revocation state update is reflected in the listing.
    revoke = request(
        client,
        "delete",
        f"tickets/{ticket['id']}/attachments/{items[0]['id']}",
        revision=f"share-{items[0]['id']}-{items[0]['version']}",
    )
    assert revoke.status_code == 202
    after_listing = agent_client.get(f"/api/v1/admin/tickets/{ticket['id']}/attachments").json()[
        "items"
    ]
    assert after_listing[0]["state"] == "REVOKED"
    assert after_listing[0]["display_name"] == "cv.png"


# --- 04: one shared global allowance ----------------------------------------


def test_a_published_allowance_above_five_is_refused():
    agent_client, _ = agent()
    current = agent_client.get("/api/v1/admin/policies/sla/current").json()
    response = request(
        agent_client,
        "post",
        "admin/policies/sla",
        {
            "timezone": "Asia/Hebron",
            "working_weekdays": [0, 1, 2, 3, 6],
            "opens_local": "09:00",
            "closes_local": "17:00",
            "holidays": [],
            "targets": DEFAULT_TARGETS,
            "ai_daily_messages": 9,
            "closure_days": 7,
            "reopen_days": 14,
            "rating_edit_days": 7,
            "warning_percent": 80,
            "effective_at": timezone.now().isoformat(),
            "reason_code": "Attempt to raise the experiment allowance.",
        },
        revision=current["version"],
    )
    assert response.status_code == 400
    assert response.json()["code"] == "INVALID_POLICY"


def test_a_reduced_allowance_is_accepted():
    agent_client, _ = agent()
    current = agent_client.get("/api/v1/admin/policies/sla/current").json()
    response = request(
        agent_client,
        "post",
        "admin/policies/sla",
        {
            "timezone": "Asia/Hebron",
            "working_weekdays": [0, 1, 2, 3, 6],
            "opens_local": "09:00",
            "closes_local": "17:00",
            "holidays": [],
            "targets": DEFAULT_TARGETS,
            "ai_daily_messages": 3,
            "closure_days": 7,
            "reopen_days": 14,
            "rating_edit_days": 7,
            "warning_percent": 80,
            "effective_at": timezone.now().isoformat(),
            "reason_code": "Reduced allowance for the resource pilot.",
        },
        revision=current["version"],
    )
    assert response.status_code == 201, response.content
    assert response.json()["ai_daily_messages"] == 3


def test_a_support_reply_and_a_credit_admission_share_one_allowance():
    client, user = student()
    day = business_day(timezone.now())
    GlobalDay.objects.get_or_create(day=day)
    GlobalAiDay.objects.get_or_create(day=day)
    global_ai = GlobalAiDay.objects.get(day=day)
    global_ai.operations = 99
    global_ai.save(update_fields=["operations"])
    ticket = create_ticket(client)
    result = request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    assert result.status_code == 200, result.content
    assert result.json()["ai"]["available"] is True
    grant_signup(user.pk)

    fixture = create_synthetic_input(user.pk)
    refused = None
    try:
        reserve(user.pk, "MATCHING_AI", str(uuid.uuid4()), fixture)
    except Exception as error:  # noqa: BLE001 -- the refusal code is asserted below.
        refused = error
    assert refused is not None
    assert getattr(refused, "code", "") == "GLOBAL_AI_CAP"

    # Financial ledger and counters: support path never debited or moved credits.
    wallet = Wallet.objects.get(owner=user)
    assert wallet.reserved_balance == 0
    assert wallet.posted_balance == 30  # Only SIGNUP_GRANT
    assert LedgerEntry.objects.filter(owner=user).count() == 1  # Only SIGNUP_GRANT
    assert GlobalDay.objects.get(day=day).admitted_operations == 0
    assert GlobalAiDay.objects.get(day=day).operations == 100


def test_a_credit_admission_followed_by_a_support_reply_share_one_allowance():
    client, user = student()
    grant_signup(user.pk)
    day = business_day(timezone.now())
    GlobalDay.objects.get_or_create(day=day)
    GlobalAiDay.objects.get_or_create(day=day)
    global_ai = GlobalAiDay.objects.get(day=day)
    global_ai.operations = 99
    global_ai.save(update_fields=["operations"])
    fixture = create_synthetic_input(user.pk)

    # First: Credit admission consumes the single remaining global slot.
    op = reserve(user.pk, "MATCHING_AI", str(uuid.uuid4()), fixture)
    assert op is not None
    assert GlobalDay.objects.get(day=day).admitted_operations == 1
    assert GlobalAiDay.objects.get(day=day).operations == 99

    # Second: Support reply in the reverse order is refused and hands off to human.
    ticket = create_ticket(client)
    result = request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    assert result.status_code == 200, result.content
    assert result.json()["ai"]["available"] is False
    assert result.json()["ai"]["reason"] == "GLOBAL_BUDGET_EXHAUSTED"
    assert result.json()["ticket"]["state"] == "AWAITING_ADMIN"

    # Financial ledger and counters: no balance movement from support.
    wallet = Wallet.objects.get(owner=user)
    assert wallet.reserved_balance == 1  # Only the credit operation hold
    assert wallet.posted_balance == 30
    assert LedgerEntry.objects.filter(owner=user).count() == 1  # Only SIGNUP_GRANT
    assert GlobalDay.objects.get(day=day).admitted_operations == 1
    assert GlobalAiDay.objects.get(day=day).operations == 99


def race(*actions):
    barrier = Barrier(len(actions))

    def run(action):
        try:
            connections.close_all()
            barrier.wait(timeout=15)
            return action()
        except IdentityError as error:
            return error.code
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=len(actions)) as pool:
        return list(pool.map(run, actions))


@pytest.mark.django_db(transaction=True)
def test_concurrent_support_reply_and_credit_admission_at_the_cap_do_not_exceed_budget():
    initialize_policy()
    client_a, user_a = student()
    session_a = IdentitySession.objects.filter(account=user_a).first()
    ticket_a = services.create_ticket(
        user_a,
        session_a,
        {
            "category": "TECHNICAL",
            "subject": "Concurrent support test",
            "message": "Application upload error details.",
            "request_human": False,
        },
        str(uuid.uuid4()),
    )

    client_b, user_b = student()
    grant_signup(user_b.pk)
    fixture_b = create_synthetic_input(user_b.pk)

    day = business_day(timezone.now())
    GlobalDay.objects.get_or_create(day=day)
    GlobalAiDay.objects.get_or_create(day=day)
    global_ai = GlobalAiDay.objects.get(day=day)
    global_ai.operations = 99
    global_ai.save(update_fields=["operations"])
    global_day = GlobalDay.objects.get(day=day)
    global_day.admitted_operations = 0
    global_day.save(update_fields=["admitted_operations"])

    key_b = str(uuid.uuid4())
    correlation_a = str(uuid.uuid4())

    outcomes = race(
        lambda: services.ai_reply(user_a, session_a, ticket_a["id"], correlation_a),
        lambda: reserve(user_b.pk, "MATCHING_AI", key_b, fixture_b),
    )

    support_res, credit_res = outcomes[0], outcomes[1]

    # Exactly one admission succeeds; the other is refused.
    support_won = (
        isinstance(support_res, dict)
        and support_res.get("ai", {}).get("available") is True
        and credit_res == "GLOBAL_AI_CAP"
    )
    credit_won = (
        isinstance(credit_res, Operation)
        and isinstance(support_res, dict)
        and support_res.get("ai", {}).get("available") is False
        and support_res.get("ai", {}).get("reason") == "GLOBAL_BUDGET_EXHAUSTED"
    )
    assert support_won or credit_won

    # Total admissions across both paths equal exactly the cap of 100.
    total = (
        GlobalDay.objects.get(day=day).admitted_operations
        + GlobalAiDay.objects.get(day=day).operations
    )
    assert total == 100

    # Financial ledger on user A is untouched:
    assert LedgerEntry.objects.filter(owner=user_a).count() == 0
    assert Wallet.objects.filter(owner=user_a).count() == 0


@pytest.mark.django_db(transaction=True)
def test_concurrent_support_replies_at_the_cap_do_not_exceed_budget():
    initialize_policy()
    client_a, user_a = student()
    session_a = IdentitySession.objects.filter(account=user_a).first()
    ticket_a = services.create_ticket(
        user_a,
        session_a,
        {
            "category": "TECHNICAL",
            "subject": "Concurrent support reply A",
            "message": "First concurrent issue.",
            "request_human": False,
        },
        str(uuid.uuid4()),
    )

    client_b, user_b = student()
    session_b = IdentitySession.objects.filter(account=user_b).first()
    ticket_b = services.create_ticket(
        user_b,
        session_b,
        {
            "category": "TECHNICAL",
            "subject": "Concurrent support reply B",
            "message": "Second concurrent issue.",
            "request_human": False,
        },
        str(uuid.uuid4()),
    )

    day = business_day(timezone.now())
    GlobalDay.objects.get_or_create(day=day)
    GlobalAiDay.objects.get_or_create(day=day)
    global_ai = GlobalAiDay.objects.get(day=day)
    global_ai.operations = 99
    global_ai.save(update_fields=["operations"])
    global_day = GlobalDay.objects.get(day=day)
    global_day.admitted_operations = 0
    global_day.save(update_fields=["admitted_operations"])

    outcomes = race(
        lambda: services.ai_reply(user_a, session_a, ticket_a["id"], str(uuid.uuid4())),
        lambda: services.ai_reply(user_b, session_b, ticket_b["id"], str(uuid.uuid4())),
    )

    available_flags = [res.get("ai", {}).get("available") for res in outcomes]
    reasons = [res.get("ai", {}).get("reason") for res in outcomes]
    assert available_flags.count(True) == 1
    assert available_flags.count(False) == 1
    assert "GLOBAL_BUDGET_EXHAUSTED" in reasons

    total = (
        GlobalDay.objects.get(day=day).admitted_operations
        + GlobalAiDay.objects.get(day=day).operations
    )
    assert total == 100


# --- 05: sensitive topics always hand off -----------------------------------


def test_a_mixed_financial_topic_hands_off_even_with_document_terms():
    client, _ = student()
    ticket = create_ticket(
        client,
        message="My payment receipt document upload failed and the file will not open.",
        subject="Payment receipt document problem",
        category="DOCUMENTS",
    )
    result = request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    assert result.status_code == 200, result.content
    assert "FINANCIAL_TOPIC" in result.json()["ai"]["reason"]
    assert result.json()["ticket"]["state"] == "AWAITING_ADMIN"
    assert result.json()["ticket"]["suggested_category"] == "DOCUMENTS"
    assert result.json()["ticket"]["suggested_priority"] == "HIGH"
    assert result.json()["ticket"]["triage_reason"] == "FINANCIAL_TOPIC"


def test_a_mixed_financial_topic_with_word_financial_hands_off():
    client, _ = student()
    ticket = create_ticket(
        client,
        message="My financial aid document upload failed and the file will not open.",
        subject="Financial aid document problem",
        category="DOCUMENTS",
    )
    result = request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    assert result.status_code == 200, result.content
    assert "FINANCIAL_TOPIC" in result.json()["ai"]["reason"]
    assert result.json()["ticket"]["state"] == "AWAITING_ADMIN"
    assert result.json()["ticket"]["suggested_category"] == "DOCUMENTS"
    assert result.json()["ticket"]["suggested_priority"] == "HIGH"


def test_a_mixed_security_topic_hands_off_even_with_document_terms():
    client, _ = student()
    ticket = create_ticket(
        client,
        message="The document upload failed and someone changed my password without permission.",
        subject="Upload and password problem",
        category="DOCUMENTS",
    )
    result = request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    assert result.status_code == 200, result.content
    assert "SECURITY_TOPIC" in result.json()["ai"]["reason"]
    assert result.json()["ticket"]["state"] == "AWAITING_ADMIN"
    assert result.json()["ticket"]["suggested_category"] == "DOCUMENTS"
    assert result.json()["ticket"]["suggested_priority"] == "HIGH"
    assert result.json()["ticket"]["triage_reason"] == "SECURITY_TOPIC"


def test_a_mixed_security_topic_with_word_security_hands_off():
    client, _ = student()
    ticket = create_ticket(
        client,
        message="The document upload failed and there is a security problem with my account.",
        subject="Document upload security problem",
        category="DOCUMENTS",
    )
    result = request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    assert result.status_code == 200, result.content
    assert "SECURITY_TOPIC" in result.json()["ai"]["reason"]
    assert result.json()["ticket"]["state"] == "AWAITING_ADMIN"
    assert result.json()["ticket"]["suggested_category"] == "DOCUMENTS"
    assert result.json()["ticket"]["suggested_priority"] == "HIGH"


def test_a_clean_documents_question_is_still_answered_by_the_ai():
    client, _ = student()
    ticket = create_ticket(
        client,
        message="The upload failed again and the portal is not working for me.",
        subject="Upload problem on the application portal",
        category="TECHNICAL",
    )
    result = request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    assert result.status_code == 200, result.content
    assert result.json()["ai"]["available"] is True
    assert result.json()["ticket"]["state"] == "AI_HANDLING"
    assert result.json()["ticket"]["suggested_category"] != ""
    assert result.json()["ticket"]["suggested_priority"] == "NORMAL"
    assert result.json()["ai"]["reason"] == ""


def test_a_low_confidence_ticket_hands_off_with_uncertainty():
    client, _ = student()
    ticket = create_ticket(client, message="???", subject="?", category="OTHER")
    result = request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    assert result.status_code == 200, result.content
    assert "LOW_CONFIDENCE" in result.json()["ai"]["reason"]
    assert result.json()["ticket"]["state"] == "AWAITING_ADMIN"
    assert result.json()["ticket"]["suggested_priority"] == "LOW"


# --- 06: two failed answers hand off ----------------------------------------


def test_two_student_reports_that_the_advice_did_not_help_hand_off():
    client, _ = student()
    ticket = create_ticket(client)
    request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    first = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "That did not help, the upload still fails.", "request_human": False},
    )
    assert first.status_code == 200, first.content
    assert first.json()["state"] != "AWAITING_ADMIN"
    second = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "It still did not work for me at all.", "request_human": False},
    )
    assert second.status_code == 200, second.content
    assert second.json()["state"] == "AWAITING_ADMIN"


def test_a_failure_on_one_ticket_does_not_hand_off_another():
    client, _ = student()
    first = create_ticket(client)
    second = create_ticket(client)
    for _ in range(2):
        request(
            client,
            "post",
            f"tickets/{first['id']}/messages",
            {"body": "That did not help at all.", "request_human": False},
        )
    other = request(
        client,
        "post",
        f"tickets/{second['id']}/messages",
        {"body": "That did not help at all.", "request_human": False},
    )
    assert other.json()["state"] != "AWAITING_ADMIN"


def test_a_successful_subsequent_answer_resets_the_counter():
    client, _ = student()
    ticket = create_ticket(client)
    request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    # One failure increments the counter
    first = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "That did not help, the upload still fails.", "request_human": False},
    )
    assert first.status_code == 200, first.content
    assert first.json()["state"] != "AWAITING_ADMIN"

    # A successful subsequent answer resets the counter
    reply = request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    assert reply.status_code == 200, reply.content
    assert reply.json()["ai"]["available"] is True
    assert reply.json()["ticket"]["state"] == "AI_HANDLING"

    # Next failure is only the first of a new streak, so it does not hand off
    after_reset = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "That did not work either.", "request_human": False},
    )
    assert after_reset.status_code == 200, after_reset.content
    assert after_reset.json()["state"] != "AWAITING_ADMIN"

    # Second consecutive failure hands off to a human
    second = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "It still did not work for me at all.", "request_human": False},
    )
    assert second.status_code == 200, second.content
    assert second.json()["state"] == "AWAITING_ADMIN"


def test_a_student_confirming_help_resets_the_counter():
    client, _ = student()
    ticket = create_ticket(client)
    request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    first = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "That did not help, the upload still fails.", "request_human": False},
    )
    assert first.status_code == 200, first.content
    assert first.json()["state"] != "AWAITING_ADMIN"

    # Student confirms advice helped, resetting the counter
    helped = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "That helped, it worked now!", "request_human": False},
    )
    assert helped.status_code == 200, helped.content
    assert helped.json()["state"] != "AWAITING_ADMIN"

    # Next failure does not hand off because counter was reset
    subsequent = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "That did not work either.", "request_human": False},
    )
    assert subsequent.status_code == 200, subsequent.content
    assert subsequent.json()["state"] != "AWAITING_ADMIN"


# --- 08, 09, 10, 11: rating and lifecycle -----------------------------------


def test_a_first_rating_can_be_given_inside_the_window():
    client, _ = student()
    ticket = create_ticket(client, request_human=True)
    closed = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "STUDENT_CONFIRMED"},
        revision=ticket["row_version"],
    ).json()
    assert closed["rating_available"] is True
    assert closed["rating_editable"] is False
    rated = request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 4},
        revision=closed["row_version"],
    )
    assert rated.status_code == 200, rated.content
    assert rated.json()["value"] == 4


def test_rating_eligibility_and_edit_deadline_lifecycle():
    client, _ = student()
    ticket = create_ticket(client, request_human=True)
    resolved = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "STUDENT_CONFIRMED"},
        revision=ticket["row_version"],
    ).json()

    # Inside rating window, unrated: eligible for first rating, not editable
    assert resolved["rating_available"] is True
    assert resolved["rating_editable"] is False
    assert resolved["rating"] is None

    # Submit first rating
    rated = request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 4},
        revision=resolved["row_version"],
    )
    assert rated.status_code == 200
    assert rated.json()["value"] == 4

    # Rated ticket: first rating no longer available, existing rating is editable
    ticket_after_rate = client.get(f"/api/v1/tickets/{ticket['id']}").json()
    assert ticket_after_rate["rating"] == 4
    assert ticket_after_rate["rating_available"] is False
    assert ticket_after_rate["rating_editable"] is True

    # Existing rating can be edited until its deadline; rating is not created twice
    from support.models import Ticket, TicketRating

    assert TicketRating.objects.filter(ticket_id=ticket["id"]).count() == 1
    edited = request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 5},
        revision=ticket_after_rate["row_version"],
    )
    assert edited.status_code == 200
    assert edited.json()["value"] == 5
    assert TicketRating.objects.filter(ticket_id=ticket["id"]).count() == 1

    # After edit deadline, second attempt / edit is refused
    TicketRating.objects.filter(ticket_id=ticket["id"]).update(
        editable_until=timezone.now() - timedelta(days=1)
    )
    ticket_expired = client.get(f"/api/v1/tickets/{ticket['id']}").json()
    assert ticket_expired["rating_available"] is False
    assert ticket_expired["rating_editable"] is False

    refused = request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 3},
        revision=ticket_expired["row_version"],
    )
    assert refused.status_code == 409
    assert refused.json()["code"] == "RATING_WINDOW_CLOSED"

    # A ticket outside the rating window offers no rating action and refuses rating
    ticket2 = create_ticket(client, request_human=True)
    request(
        client,
        "post",
        f"tickets/{ticket2['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "STUDENT_CONFIRMED"},
        revision=ticket2["row_version"],
    ).json()

    Ticket.objects.filter(pk=ticket2["id"]).update(
        rating_window_until=timezone.now() - timedelta(days=1)
    )
    ticket2_outside = client.get(f"/api/v1/tickets/{ticket2['id']}").json()
    assert ticket2_outside["rating_available"] is False
    assert ticket2_outside["rating_editable"] is False
    assert ticket2_outside["rating"] is None

    refused2 = request(
        client,
        "put",
        f"tickets/{ticket2['id']}/rating",
        {"rating": 4},
        revision=ticket2_outside["row_version"],
    )
    assert refused2.status_code == 409
    assert refused2.json()["code"] == "RATING_WINDOW_CLOSED"


def test_an_expired_rating_stays_locked_after_a_re_resolution():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    ).json()
    request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 4},
        revision=resolved["row_version"],
    ).json()
    # The rating's own deadline passes, then the ticket is reopened and resolved again.
    from support.models import TicketRating

    assert TicketRating.objects.filter(ticket_id=ticket["id"]).count() == 1
    TicketRating.objects.filter(ticket_id=ticket["id"]).update(
        editable_until=timezone.now() - timedelta(days=1)
    )
    reopened = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_ADMIN", "reason_code": "STUDENT_REOPENED"},
        revision=client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"],
    ).json()
    again = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=reopened["row_version"],
    ).json()
    assert again["rating_editable"] is False
    refused = request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 2},
        revision=again["row_version"],
    )
    assert refused.status_code == 409
    assert refused.json()["code"] == "RATING_WINDOW_CLOSED"


def test_rating_remains_editable_before_deadline_after_reopen_and_re_resolution():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    ).json()
    rated = request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 3},
        revision=resolved["row_version"],
    ).json()
    assert rated["value"] == 3
    deadline = rated["editable_until"]

    # Student reopens the ticket
    reopened = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_ADMIN", "reason_code": "STUDENT_REOPENED"},
        revision=client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"],
    ).json()

    # Agent re-resolves the ticket
    again = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=reopened["row_version"],
    ).json()

    # After reopen and re-resolution, the rating's edit deadline is still in the future:
    # It must remain editable (and cannot be created anew).
    assert again["rating"] == 3
    assert again["rating_available"] is False
    assert again["rating_editable"] is True

    # Editing before the deadline succeeds and the edit is recorded
    edited = request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 5},
        revision=again["row_version"],
    )
    assert edited.status_code == 200, edited.content
    assert edited.json()["value"] == 5
    assert edited.json()["editable_until"] == deadline

    from support.models import TicketRating

    assert TicketRating.objects.filter(ticket_id=ticket["id"]).count() == 1
    assert TicketRating.objects.get(ticket_id=ticket["id"]).value == 5

    # Editability follows the rating's own deadline, not the ticket's current resolution:
    # Expire the rating's deadline while ticket's rating_window_until remains open.
    TicketRating.objects.filter(ticket_id=ticket["id"]).update(
        editable_until=timezone.now() - timedelta(days=1)
    )
    ticket_expired = client.get(f"/api/v1/tickets/{ticket['id']}").json()
    assert ticket_expired["rating_editable"] is False

    refused = request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 2},
        revision=ticket_expired["row_version"],
    )
    assert refused.status_code == 409
    assert refused.json()["code"] == "RATING_WINDOW_CLOSED"
    assert TicketRating.objects.get(ticket_id=ticket["id"]).value == 5


def test_a_student_can_object_to_an_administrator_resolution():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    ).json()
    objected = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_ADMIN", "reason_code": "STUDENT_REOPENED"},
        revision=resolved["row_version"],
    )
    assert objected.status_code == 200, objected.content
    body = objected.json()
    assert body["state"] == "AWAITING_ADMIN"
    assert body["sla"]["cycle_no"] == 2
    assert body["sla"]["human_requested_at"] is not None
    assert body["resolved_at"] is None
    assert body["closed_at"] is None


def test_a_student_can_confirm_an_administrator_resolution():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    ).json()
    assert resolved["state"] == "RESOLVED"
    assert resolved["closed_at"] is None
    assert resolved["resolved_at"] is not None
    resolution_time = resolved["resolved_at"]

    confirmed = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "STUDENT_CONFIRMED"},
        revision=resolved["row_version"],
    )
    assert confirmed.status_code == 200, confirmed.content
    body = confirmed.json()
    assert body["state"] == "RESOLVED"
    assert body["closed_at"] is None
    assert body["resolved_at"] == resolution_time
    assert body["rating_available"] is True

    rated = request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 5},
        revision=body["row_version"],
    )
    assert rated.status_code == 200, rated.content
    assert rated.json()["value"] == 5

    assert services.sweep()["closed"] == 0
    assert Ticket.objects.get(pk=ticket["id"]).state == "RESOLVED"

    Ticket.objects.filter(pk=ticket["id"]).update(resolved_at=timezone.now() - timedelta(days=8))
    assert services.sweep()["closed"] == 1
    closed_ticket = Ticket.objects.get(pk=ticket["id"])
    assert closed_ticket.state == "CLOSED"
    assert closed_ticket.closed_at is not None


def test_confirming_a_ticket_the_student_did_not_raise_is_refused():
    client_a, _ = student()
    client_b, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client_a, request_human=True)
    row = assign(agent_client, agent_user, ticket)
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    ).json()

    refused = request(
        client_b,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "STUDENT_CONFIRMED"},
        revision=resolved["row_version"],
    )
    assert refused.status_code == 404
    assert refused.json()["code"] == "TICKET_NOT_FOUND"

    current = client_a.get(f"/api/v1/tickets/{ticket['id']}").json()
    assert current["state"] == "RESOLVED"
    assert current["row_version"] == resolved["row_version"]


def test_an_objection_after_the_quiet_period_is_refused():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    ).json()
    Ticket.objects.filter(pk=ticket["id"]).update(resolved_at=timezone.now() - timedelta(days=9))
    refused = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_ADMIN", "reason_code": "STUDENT_REOPENED"},
        revision=resolved["row_version"],
    )
    assert refused.status_code == 409
    assert refused.json()["code"] == "REOPEN_WINDOW_CLOSED"


def test_a_reopened_ticket_can_be_closed_again():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)
    request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    ).json()
    reopened = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_ADMIN", "reason_code": "STUDENT_REOPENED"},
        revision=client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"],
    ).json()
    assert reopened["closed_at"] is None
    assert reopened["resolved_at"] is None
    assert reopened["reopen_until"] is None
    request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=reopened["row_version"],
    ).json()
    Ticket.objects.filter(pk=ticket["id"]).update(resolved_at=timezone.now() - timedelta(days=8))
    assert services.sweep()["closed"] == 1
    assert Ticket.objects.get(pk=ticket["id"]).state == "CLOSED"


def test_reopen_from_closed_state_runs_fresh_cycle_and_auto_closes():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    agent_reply(agent_client, ticket, "Initial substantive answer.")

    # Administrator resolves ticket
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"],
    ).json()
    assert resolved["state"] == "RESOLVED"

    # Quiet period passes and ticket is automatically closed
    Ticket.objects.filter(pk=ticket["id"]).update(resolved_at=timezone.now() - timedelta(days=8))
    assert services.sweep()["closed"] == 1
    closed_ticket = Ticket.objects.get(pk=ticket["id"])
    assert closed_ticket.state == "CLOSED"
    assert closed_ticket.closed_at is not None
    assert closed_ticket.reopen_until is not None

    # Student reopens closed ticket
    reopened = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_ADMIN", "reason_code": "STUDENT_REOPENED"},
        revision=closed_ticket.row_version,
    ).json()
    assert reopened["state"] == "AWAITING_ADMIN"
    # Reopened cycle starts with clean lifecycle timestamps (no stale closure/resolution)
    assert reopened["closed_at"] is None
    assert reopened["resolved_at"] is None
    assert reopened["reopen_until"] is None
    assert reopened["rating_window_until"] is None
    # Reopened cycle measures its own first-human-response target
    assert reopened["sla"]["cycle_no"] == 2
    assert reopened["sla"]["human_requested_at"] is not None
    assert reopened["sla"]["first_human_response_at"] is None
    assert reopened["sla"]["met"] is False

    # Second cycle is met by agent substantive reply
    agent_reply(agent_client, ticket, "Answer to reopened case.")
    cycle_2_sla = sla(client, ticket)
    assert cycle_2_sla["met"] is True
    assert cycle_2_sla["first_human_response_at"] is not None

    # Second administrator resolution
    second_resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"],
    ).json()
    assert second_resolved["state"] == "RESOLVED"
    assert second_resolved["resolved_at"] is not None
    assert second_resolved["closed_at"] is None
    assert second_resolved["reopen_until"] is None

    # Automatic closure can close the ticket again after second resolution
    Ticket.objects.filter(pk=ticket["id"]).update(resolved_at=timezone.now() - timedelta(days=8))
    assert services.sweep()["closed"] == 1
    reclosed_ticket = Ticket.objects.get(pk=ticket["id"])
    assert reclosed_ticket.state == "CLOSED"
    assert reclosed_ticket.closed_at is not None
    assert reclosed_ticket.reopen_until is not None


def test_ticket_lifecycle_full_sequence_history_is_append_only():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    agent_reply(agent_client, ticket, "First reply to help you.")

    # 1. First resolution
    resolved_1 = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"],
    ).json()
    assert resolved_1["state"] == "RESOLVED"

    # 2. Student objection during quiet period
    objected = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_ADMIN", "reason_code": "STUDENT_OBJECTED"},
        revision=resolved_1["row_version"],
    ).json()
    assert objected["state"] == "AWAITING_ADMIN"
    assert objected["closed_at"] is None
    assert objected["resolved_at"] is None
    assert objected["reopen_until"] is None

    # Agent addresses objection and resolves again
    agent_reply(agent_client, ticket, "Addressing your objection.")
    resolved_2 = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"],
    ).json()
    assert resolved_2["state"] == "RESOLVED"

    # 3. Quiet period elapses -> automatic closure
    Ticket.objects.filter(pk=ticket["id"]).update(resolved_at=timezone.now() - timedelta(days=8))
    assert services.sweep()["closed"] == 1
    closed_1 = Ticket.objects.get(pk=ticket["id"])
    assert closed_1.state == "CLOSED"

    # 4. Student reopens the closed ticket within reopen window
    reopened = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_ADMIN", "reason_code": "STUDENT_REOPENED"},
        revision=closed_1.row_version,
    ).json()
    assert reopened["state"] == "AWAITING_ADMIN"
    assert reopened["closed_at"] is None
    assert reopened["resolved_at"] is None
    assert reopened["reopen_until"] is None
    assert reopened["sla"]["cycle_no"] == 3

    # 5. Second resolution (after reopen)
    agent_reply(agent_client, ticket, "Reopened cycle response.")
    resolved_3 = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"],
    ).json()
    assert resolved_3["state"] == "RESOLVED"
    assert resolved_3["closed_at"] is None
    assert resolved_3["reopen_until"] is None

    # 6. Quiet period elapses -> automatic closure can close ticket again
    Ticket.objects.filter(pk=ticket["id"]).update(resolved_at=timezone.now() - timedelta(days=8))
    assert services.sweep()["closed"] == 1
    closed_2 = Ticket.objects.get(pk=ticket["id"])
    assert closed_2.state == "CLOSED"

    # 7. Verify append-only history sequence
    history = client.get(f"/api/v1/tickets/{ticket['id']}/history").json()["items"]
    sequences = [ev["sequence"] for ev in history]
    assert sequences == list(range(1, len(history) + 1))
    assert len(set(sequences)) == len(sequences)

    # Verify key lifecycle transitions are present in history:
    # resolution -> objection -> resolution -> auto-close -> reopen
    # -> second resolution -> auto-close
    state_transitions = [
        (ev["from_state"], ev["to_state"], ev["kind"], ev["reason"])
        for ev in history
        if ev["kind"] in ("STATE_CHANGED", "AUTO_CLOSED", "REOPENED")
    ]
    # Check that resolution, objection, closure, reopen, second resolution, closure all occurred
    assert any(to_s == "RESOLVED" for _, to_s, _, _ in state_transitions)
    assert any(
        from_s == "RESOLVED" and to_s == "AWAITING_ADMIN" and reason == "STUDENT_OBJECTED"
        for from_s, to_s, _, reason in state_transitions
    )
    assert any(kind == "AUTO_CLOSED" and to_s == "CLOSED" for _, to_s, kind, _ in state_transitions)
    assert any(
        from_s == "CLOSED" and to_s == "AWAITING_ADMIN" and reason == "STUDENT_REOPENED"
        for from_s, to_s, _, reason in state_transitions
    )
    assert any(kind == "REOPENED" for _, _, kind, _ in state_transitions)


@pytest.mark.django_db(transaction=True)
def test_concurrent_lifecycle_operations_preserve_single_winner_and_reject_stale_writer():
    client, user = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    agent_reply(agent_client, ticket, "Substantive reply.")
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"],
    ).json()

    rev = resolved["row_version"]
    session = IdentitySession.objects.filter(account=user).first()
    outcomes = race(
        lambda: services.student_transition(
            user,
            session,
            ticket["id"],
            "AWAITING_ADMIN",
            "STUDENT_OBJECTED",
            rev,
            str(uuid.uuid4()),
        ),
        lambda: services.student_transition(
            user,
            session,
            ticket["id"],
            "AWAITING_ADMIN",
            "STUDENT_OBJECTED",
            rev,
            str(uuid.uuid4()),
        ),
    )
    assert outcomes.count("STALE_REVISION") == 1
    successful = [o for o in outcomes if isinstance(o, dict)]
    assert len(successful) == 1
    assert successful[0]["state"] == "AWAITING_ADMIN"
    ticket_row = Ticket.objects.get(pk=ticket["id"])
    assert ticket_row.state == "AWAITING_ADMIN"
    assert ticket_row.row_version == rev + 1


# --- 12: the first human response clock -------------------------------------


def test_an_acknowledgement_does_not_satisfy_the_clock_but_a_short_answer_does():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    agent_reply(agent_client, ticket, "We will look into your issue and reply shortly.")
    assert sla(client, ticket)["met"] is False
    assert sla(client, ticket)["first_human_response_at"] is None
    events = list(TicketEvent.objects.filter(ticket_id=ticket["id"]).order_by("sequence"))
    ack_event = next(e for e in events if e.reason == "AGENT_ACKNOWLEDGED")
    assert ack_event.kind == "MESSAGE_ADDED"

    agent_reply(agent_client, ticket, "Please upload a PNG")
    sla_info = sla(client, ticket)
    assert sla_info["met"] is True
    assert sla_info["first_human_response_at"] is not None
    events = list(TicketEvent.objects.filter(ticket_id=ticket["id"]).order_by("sequence"))
    substantive_event = next(e for e in events if e.reason == "SUBSTANTIVE_REPLY")
    assert substantive_event.kind == "FIRST_HUMAN_RESPONSE"


def test_reply_classification_by_author_or_agreed_rule():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    session = IdentitySession.objects.filter(account=agent_user).first()
    assert session is not None

    # Author explicitly marks as substantive:
    services.admin_post_message(
        agent_user,
        session,
        ticket["id"],
        "We are reviewing your application and need you to upload a PNG.",
        request_human=False,
        correlation=uuid.uuid4(),
        substantive=True,
    )
    sla_info = sla(client, ticket)
    assert sla_info["met"] is True
    assert sla_info["first_human_response_at"] is not None
    event = TicketEvent.objects.filter(ticket_id=ticket["id"], kind="FIRST_HUMAN_RESPONSE").first()
    assert event is not None
    assert event.reason == "SUBSTANTIVE_REPLY"

    # Subsequent substantive reply records SUBSTANTIVE_REPLY on MESSAGE_ADDED,
    # not duplicate FIRST_HUMAN_RESPONSE.
    services.admin_post_message(
        agent_user,
        session,
        ticket["id"],
        "Also confirm your student ID number.",
        request_human=False,
        correlation=uuid.uuid4(),
        substantive=True,
    )
    first_human_events = TicketEvent.objects.filter(
        ticket_id=ticket["id"], kind="FIRST_HUMAN_RESPONSE"
    )
    assert first_human_events.count() == 1
    second_substantive = TicketEvent.objects.filter(
        ticket_id=ticket["id"], kind="MESSAGE_ADDED", reason="SUBSTANTIVE_REPLY"
    ).first()
    assert second_substantive is not None


def test_a_late_first_reply_records_the_breach_immediately():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    Ticket.objects.filter(pk=ticket["id"]).update(sla_due_at=timezone.now() - timedelta(minutes=5))
    agent_reply(agent_client, ticket, "Please upload a PNG")
    value = sla(client, ticket)
    assert value["met"] is True
    assert value["breached"] is True
    assert value["first_human_response_at"] is not None
    metrics = agent_client.get("/api/v1/admin/support/metrics").json()["tickets"]
    assert metrics["sla_breaches"] >= 1

    # Verify TicketEvent records the breach immediately with reason FIRST_HUMAN_RESPONSE_OVERDUE
    breach_event = TicketEvent.objects.filter(ticket_id=ticket["id"], kind="SLA_BREACH").first()
    assert breach_event is not None
    assert breach_event.reason == "FIRST_HUMAN_RESPONSE_OVERDUE"

    # SlaCycle also records breached_at and state COMPLETED
    cycle = SlaCycle.objects.filter(ticket_id=ticket["id"], cycle_no=1).first()
    assert cycle is not None
    assert cycle.breached_at is not None
    assert cycle.state == "COMPLETED"


def test_automated_answer_never_satisfies_clock_and_waiting_student_preserves_result():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=False)
    # AI automated reply
    ai_response = request(client, "post", f"tickets/{ticket['id']}/ai-replies", {})
    assert ai_response.status_code == 200, ai_response.content
    ai_result = ai_response.json()
    assert ai_result["ai"]["available"] is True
    clock_state = sla(client, ticket)
    assert clock_state["first_human_response_at"] is None
    assert clock_state["met"] is False

    # Now human is requested, starting the measured clock
    msg_response = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "I would like to speak to a human.", "request_human": True},
    )
    assert msg_response.status_code == 200
    ticket = client.get(f"/api/v1/tickets/{ticket['id']}").json()
    clock_state = sla(client, ticket)
    assert clock_state["human_requested_at"] is not None
    assert clock_state["first_human_response_at"] is None
    assert clock_state["met"] is False

    # Human agent replies with substantive answer
    assign(agent_client, agent_user, ticket)
    replied = agent_reply(agent_client, ticket, "Please upload a PNG")
    responded_sla = sla(client, ticket)
    first_resp_at = responded_sla["first_human_response_at"]
    assert first_resp_at is not None
    assert responded_sla["met"] is True
    elapsed_orig = responded_sla["elapsed_business_minutes"]

    # Transition to waiting for student
    transition_resp = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_STUDENT", "reason_code": "WAITING_ON_STUDENT"},
        revision=replied["row_version"],
    )
    assert transition_resp.status_code == 200, transition_resp.content
    assert transition_resp.json()["state"] == "AWAITING_STUDENT"
    assert Ticket.objects.get(pk=ticket["id"]).state == "AWAITING_STUDENT"

    # Student waits, then posts a message afterwards
    reply_resp = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "I have uploaded the file.", "request_human": False},
    )
    assert reply_resp.status_code == 200, reply_resp.content
    assert reply_resp.json()["state"] == "AWAITING_ADMIN"
    assert Ticket.objects.get(pk=ticket["id"]).state == "AWAITING_ADMIN"
    after_wait_sla = sla(client, ticket)
    # Recorded result has NOT changed
    assert after_wait_sla["first_human_response_at"] == first_resp_at
    assert after_wait_sla["elapsed_business_minutes"] == elapsed_orig
    assert after_wait_sla["met"] is True


def test_student_confirming_resolution_does_not_prematurely_close_before_quiet_period():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    ).json()
    assert resolved["state"] == "RESOLVED"
    confirmed = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "STUDENT_CONFIRMED"},
        revision=resolved["row_version"],
    )
    assert confirmed.status_code == 200, confirmed.content
    assert confirmed.json()["state"] == "RESOLVED"
    # Ticket remains in RESOLVED; sweep does not close it until quiet period has elapsed.
    assert services.sweep()["closed"] == 0
    assert Ticket.objects.get(pk=ticket["id"]).state == "RESOLVED"


def test_admin_cannot_prematurely_close_resolved_ticket_before_quiet_period():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    ).json()
    refused = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "CLOSED", "reason_code": "PREMATURE_CLOSE"},
        revision=resolved["row_version"],
    )
    assert refused.status_code == 409
    assert refused.json()["code"] == "QUIET_PERIOD_ACTIVE"


def test_admin_acknowledgement_sets_queue_ownership_and_followup_preserves_it():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assert ticket["state"] == "AWAITING_ADMIN"
    assign(agent_client, agent_user, ticket)
    # Admin acknowledges receipt: does not complete SLA, but queue ownership moves to student.
    first = agent_reply(agent_client, ticket, "We will look into your issue shortly.")
    assert first["state"] == "AWAITING_STUDENT"
    assert sla(client, ticket)["met"] is False
    # Admin sends follow-up substantive answer: keeps AWAITING_STUDENT state and completes SLA.
    followup = agent_reply(agent_client, ticket, "Please upload a PNG copy of the transcript.")
    assert followup["state"] == "AWAITING_STUDENT"
    assert sla(client, ticket)["met"] is True
    # Student replies: moves ticket back to AWAITING_ADMIN.
    student_reply = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "I have uploaded the PNG file.", "request_human": False},
    )
    assert student_reply.status_code == 200
    assert student_reply.json()["state"] == "AWAITING_ADMIN"


def test_admin_consecutive_followups_keep_awaiting_student_state():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    first = agent_reply(agent_client, ticket, "Initial substantive answer.")
    assert first["state"] == "AWAITING_STUDENT"
    second = agent_reply(agent_client, ticket, "Second admin follow-up message.")
    assert second["state"] == "AWAITING_STUDENT"
    third = agent_reply(agent_client, ticket, "Third admin follow-up note.")
    assert third["state"] == "AWAITING_STUDENT"


def test_late_first_reply_preserves_earlier_breach_timestamp():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    breach_instant = timezone.now() - timedelta(minutes=10)
    Ticket.objects.filter(pk=ticket["id"]).update(
        sla_due_at=timezone.now() - timedelta(minutes=15),
        sla_breached_at=breach_instant,
    )
    SlaCycle.objects.filter(ticket_id=ticket["id"]).update(breached_at=breach_instant)
    current_head = Ticket.objects.get(pk=ticket["id"]).head_sequence
    TicketEvent.objects.create(
        ticket_id=ticket["id"],
        sequence=current_head + 1,
        from_state="AWAITING_ADMIN",
        to_state="AWAITING_ADMIN",
        kind="SLA_BREACH",
        reason="FIRST_HUMAN_RESPONSE_OVERDUE",
        observed_at=breach_instant,
        recorded_at=breach_instant,
    )
    Ticket.objects.filter(pk=ticket["id"]).update(head_sequence=current_head + 1)
    # Admin replies late:
    agent_reply(agent_client, ticket, "Late substantive human response.")
    value = sla(client, ticket)
    assert value["met"] is True
    assert value["breached"] is True
    # The breach timestamp must be preserved, not overwritten by reply instant:
    t = Ticket.objects.get(pk=ticket["id"])
    assert t.sla_breached_at == breach_instant
    cycle = SlaCycle.objects.get(ticket_id=ticket["id"], cycle_no=1)
    assert cycle.breached_at == breach_instant
    assert cycle.state == "COMPLETED"
    # Only one SLA_BREACH event exists:
    assert TicketEvent.objects.filter(ticket_id=ticket["id"], kind="SLA_BREACH").count() == 1


def test_unanswered_sla_cycle_breaches_after_ticket_is_resolved():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)
    # Admin resolves without replying:
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "RESOLVED_WITHOUT_REPLY"},
        revision=row["row_version"],
    )
    assert resolved.status_code == 200
    assert resolved.json()["state"] == "RESOLVED"
    # Unanswered cycle has due date in past:
    Ticket.objects.filter(pk=ticket["id"]).update(sla_due_at=timezone.now() - timedelta(minutes=5))
    SlaCycle.objects.filter(ticket_id=ticket["id"]).update(
        due_at=timezone.now() - timedelta(minutes=5)
    )
    # Sweep processes unanswered cycle candidates even in RESOLVED state:
    result = services.sweep()
    assert result["breaches"] == 1
    t = Ticket.objects.get(pk=ticket["id"])
    assert t.sla_breached_at is not None
    cycle = SlaCycle.objects.get(ticket_id=ticket["id"], cycle_no=1)
    assert cycle.breached_at is not None


# --- 13: exact business-hour arithmetic -------------------------------------


def test_one_business_minute_added_at_a_second_boundary_keeps_the_seconds():
    calendar = workcal.WorkingCalendar(
        timezone="Asia/Hebron",
        working_weekdays=(6, 0, 1, 2, 3),
        opens_local=time(9, 0),
        closes_local=time(17, 0),
        holidays=frozenset(),
    )
    start = datetime(2026, 10, 19, 16, 59, 30, tzinfo=HEBRON)
    due = workcal.add_business_seconds(calendar, start, 60)
    assert due == datetime(2026, 10, 20, 9, 0, 30, tzinfo=HEBRON)
    assert workcal.business_seconds(calendar, start, due) == 60


def test_a_transition_window_keeps_the_elapsed_duration_exact():
    calendar = workcal.WorkingCalendar(
        timezone="Asia/Hebron",
        working_weekdays=(0, 1, 2, 3, 4, 5, 6),
        opens_local=time(0, 0),
        closes_local=time(23, 59),
        holidays=frozenset(),
    )
    start = datetime(2026, 3, 28, 0, 0, tzinfo=HEBRON)
    end = datetime(2026, 3, 30, 0, 0, tzinfo=HEBRON)
    elapsed = workcal.business_seconds(calendar, start, end)
    # Two working days, each open until 23:59, across the spring-forward night.
    assert elapsed == 172800 - 120 - 3600


# --- 14: a policy applies from its effective date ---------------------------


def test_a_future_policy_does_not_change_todays_tickets():
    client, _ = student()
    agent_client, _ = agent()
    ticket = create_ticket(client, request_human=True)
    before = sla(client, ticket)
    current = agent_client.get("/api/v1/admin/policies/sla/current").json()
    response = request(
        agent_client,
        "post",
        "admin/policies/sla",
        {
            "timezone": "Asia/Hebron",
            "working_weekdays": [0, 1, 2, 3, 6],
            "opens_local": "08:00",
            "closes_local": "16:00",
            "holidays": [],
            "targets": {**DEFAULT_TARGETS, "NORMAL": 60},
            "ai_daily_messages": 5,
            "closure_days": 7,
            "reopen_days": 14,
            "rating_edit_days": 7,
            "warning_percent": 80,
            "effective_at": (timezone.now() + timedelta(days=30)).isoformat(),
            "reason_code": "Next season working hours.",
        },
        revision=current["version"],
    )
    assert response.status_code == 201, response.content
    after = sla(client, ticket)
    assert after["computed_due_at"] == before["computed_due_at"]
    fresh = create_ticket(client, request_human=True)
    assert sla(client, fresh)["target_business_minutes"] == 1440


def test_the_moment_the_future_policy_takes_effect():
    client, student_user = student()
    agent_client, agent_user = agent()
    ticket_bound = create_ticket(client, request_human=True)
    sla_bound_before = sla(client, ticket_bound)
    assert sla_bound_before["target_business_minutes"] == 1440

    ticket_unbound = create_ticket(client, request_human=False)
    assert sla(client, ticket_unbound)["target_business_minutes"] is None

    current = agent_client.get("/api/v1/admin/policies/sla/current").json()
    effective_moment = timezone.now() + timedelta(days=30)
    response = request(
        agent_client,
        "post",
        "admin/policies/sla",
        {
            "timezone": "Asia/Hebron",
            "working_weekdays": [0, 1, 2, 3, 6],
            "opens_local": "08:00",
            "closes_local": "16:00",
            "holidays": [],
            "targets": {**DEFAULT_TARGETS, "NORMAL": 60},
            "ai_daily_messages": 5,
            "closure_days": 7,
            "reopen_days": 14,
            "rating_edit_days": 7,
            "warning_percent": 80,
            "effective_at": effective_moment.isoformat(),
            "reason_code": "Next season working hours.",
        },
        revision=current["version"],
    )
    assert response.status_code == 201, response.content

    # Advance to the moment the future policy takes effect.
    with patch("django.utils.timezone.now", return_value=effective_moment):
        reauth = request(
            client,
            "post",
            "session/login",
            {"email": student_user.email, "password": PASSWORD},
        )
        assert reauth.status_code == 200, reauth.content

        # 1. Fresh ticket created at the effective moment uses the new policy.
        fresh_future = create_ticket(client, request_human=True)
        assert sla(client, fresh_future)["target_business_minutes"] == 60

        # 2. Ticket created earlier without target, handled at the moment, uses new policy.
        msg_response = request(
            client,
            "post",
            f"tickets/{ticket_unbound['id']}/messages",
            {"body": "Need human support now", "request_human": True},
        )
        assert msg_response.status_code == 200, msg_response.content
        assert sla(client, ticket_unbound)["target_business_minutes"] == 60

        # 3. Ticket bound before effective date stays bound to its original policy.
        sla_bound_after = sla(client, ticket_bound)
        assert sla_bound_after["target_business_minutes"] == 1440
        assert sla_bound_after["computed_due_at"] == sla_bound_before["computed_due_at"]


def test_a_present_or_past_policy_takes_effect_immediately():
    client, _ = student()
    agent_client, _ = agent()

    ticket_initial = create_ticket(client, request_human=True)
    assert sla(client, ticket_initial)["target_business_minutes"] == 1440

    # Publish a present policy.
    current = agent_client.get("/api/v1/admin/policies/sla/current").json()
    response_present = request(
        agent_client,
        "post",
        "admin/policies/sla",
        {
            "timezone": "Asia/Hebron",
            "working_weekdays": [0, 1, 2, 3, 6],
            "opens_local": "09:00",
            "closes_local": "17:00",
            "holidays": [],
            "targets": {**DEFAULT_TARGETS, "NORMAL": 120},
            "ai_daily_messages": 5,
            "closure_days": 7,
            "reopen_days": 14,
            "rating_edit_days": 7,
            "warning_percent": 80,
            "effective_at": timezone.now().isoformat(),
            "reason_code": "Present working policy.",
        },
        revision=current["version"],
    )
    assert response_present.status_code == 201, response_present.content

    ticket_present = create_ticket(client, request_human=True)
    assert sla(client, ticket_present)["target_business_minutes"] == 120
    assert sla(client, ticket_initial)["target_business_minutes"] == 1440

    # Publish a policy with a past effective date.
    current = agent_client.get("/api/v1/admin/policies/sla/current").json()
    response_past = request(
        agent_client,
        "post",
        "admin/policies/sla",
        {
            "timezone": "Asia/Hebron",
            "working_weekdays": [0, 1, 2, 3, 6],
            "opens_local": "09:00",
            "closes_local": "17:00",
            "holidays": [],
            "targets": {**DEFAULT_TARGETS, "NORMAL": 180},
            "ai_daily_messages": 5,
            "closure_days": 7,
            "reopen_days": 14,
            "rating_edit_days": 7,
            "warning_percent": 80,
            "effective_at": (timezone.now() - timedelta(days=5)).isoformat(),
            "reason_code": "Past effective policy.",
        },
        revision=current["version"],
    )
    assert response_past.status_code == 201, response_past.content

    ticket_past = create_ticket(client, request_human=True)
    assert sla(client, ticket_past)["target_business_minutes"] == 180
    assert sla(client, ticket_initial)["target_business_minutes"] == 1440
    assert sla(client, ticket_present)["target_business_minutes"] == 120


def test_policy_at_selection_resolution():
    now = timezone.now()
    t_past = now - timedelta(days=10)
    t_future = now + timedelta(days=10)

    SupportCalendar.objects.create(
        version=8001,
        effective_at=t_past,
        working_weekdays=[0, 1, 2, 3, 6],
        opens_local="09:00",
        closes_local="17:00",
        targets={**DEFAULT_TARGETS, "NORMAL": 100},
        reason="P1",
    )
    SupportCalendar.objects.create(
        version=8002,
        effective_at=t_future,
        working_weekdays=[0, 1, 2, 3, 6],
        opens_local="09:00",
        closes_local="17:00",
        targets={**DEFAULT_TARGETS, "NORMAL": 200},
        reason="P2",
    )

    # Before future date arrives, p1 is used
    assert services.policy_at(now).version == 8001
    assert services.policy_at(t_past).version == 8001

    # Once future date arrives, p2 is used
    assert services.policy_at(t_future).version == 8002
    assert services.policy_at(t_future + timedelta(days=1)).version == 8002

    # A policy published with past date takes effect immediately
    SupportCalendar.objects.create(
        version=8003,
        effective_at=now - timedelta(days=5),
        working_weekdays=[0, 1, 2, 3, 6],
        opens_local="09:00",
        closes_local="17:00",
        targets={**DEFAULT_TARGETS, "NORMAL": 300},
        reason="P3",
    )
    assert services.policy_at(now).version == 8003


# --- 15: the closure sweep closes every due ticket --------------------------


def test_the_sweep_closes_every_due_ticket_whatever_its_closure_policy():
    client, _ = student()
    agent_client, agent_user = agent()
    long_policy = create_ticket(client, request_human=True)
    short_policy = create_ticket(client, request_human=True)
    for ticket in (long_policy, short_policy):
        row = assign(agent_client, agent_user, ticket)
        resolved = request(
            agent_client,
            "post",
            f"admin/tickets/{ticket['id']}/transitions",
            {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
            revision=row["row_version"],
        )
        assert resolved.status_code == 200, resolved.content
    # The long-policy ticket captured a 30 day quiet period; the other keeps 7.
    long_calendar = SupportCalendar.objects.create(
        version=900,
        timezone="Asia/Hebron",
        working_weekdays=[0, 1, 2, 3, 6],
        opens_local="09:00",
        closes_local="17:00",
        holidays=[],
        targets=DEFAULT_TARGETS,
        ai_daily_messages=5,
        closure_days=30,
        reopen_days=14,
        rating_edit_days=7,
        warning_percent=80,
        reason="Long quiet period fixture.",
    )
    Ticket.objects.filter(pk=long_policy["id"]).update(
        resolved_at=timezone.now() - timedelta(days=8), sla_policy=long_calendar
    )
    Ticket.objects.filter(pk=short_policy["id"]).update(
        resolved_at=timezone.now() - timedelta(days=8)
    )
    result = services.sweep()
    assert result["closed"] == 1
    assert Ticket.objects.get(pk=short_policy["id"]).state == "CLOSED"
    assert Ticket.objects.get(pk=long_policy["id"]).state == "RESOLVED"
    assert services.sweep()["closed"] == 0


def test_sweep_closes_due_ticket_regardless_of_older_unelapsed_tickets():
    client, _ = student()
    agent_client, agent_user = agent()
    default_calendar = SupportCalendarHead.objects.get(pk=1).policy

    long_calendar = SupportCalendar.objects.create(
        version=910,
        timezone="Asia/Hebron",
        working_weekdays=[0, 1, 2, 3, 6],
        opens_local="09:00",
        closes_local="17:00",
        holidays=[],
        targets=DEFAULT_TARGETS,
        ai_daily_messages=5,
        closure_days=30,
        reopen_days=14,
        rating_edit_days=7,
        warning_percent=80,
        reason="30-day quiet period fixture.",
    )

    # 10 older tickets with 30-day closure policy, resolved 10 days ago (not due).
    older_ticket_ids = []
    for _ in range(10):
        t = create_ticket(client, request_human=True)
        row = assign(agent_client, agent_user, t)
        request(
            agent_client,
            "post",
            f"admin/tickets/{t['id']}/transitions",
            {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
            revision=row["row_version"],
        )
        older_ticket_ids.append(t["id"])

    Ticket.objects.filter(pk__in=older_ticket_ids).update(
        resolved_at=timezone.now() - timedelta(days=10), sla_policy=long_calendar
    )

    # 1 newer ticket with standard 7-day closure policy, resolved 8 days ago (due).
    newer = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, newer)
    request(
        agent_client,
        "post",
        f"admin/tickets/{newer['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    )
    Ticket.objects.filter(pk=newer["id"]).update(
        resolved_at=timezone.now() - timedelta(days=8), sla_policy=default_calendar
    )

    # Even with limit=5 (smaller than the number of older tickets), the sweep must not
    # starve the newer ticket by filling the batch with older non-due tickets.
    result = services.sweep(limit=5)
    assert result["closed"] == 1
    assert Ticket.objects.get(pk=newer["id"]).state == "CLOSED"
    for old_id in older_ticket_ids:
        assert Ticket.objects.get(pk=old_id).state == "RESOLVED"

    # Repeated sweep closes nothing twice.
    repeated = services.sweep(limit=5)
    assert repeated["closed"] == 0


def test_sweep_mixed_set_differing_policies_and_null_policy():
    client, _ = student()
    agent_client, agent_user = agent()
    default_calendar = SupportCalendarHead.objects.get(pk=1).policy

    cal_long = SupportCalendar.objects.create(
        version=920,
        timezone="Asia/Hebron",
        working_weekdays=[0, 1, 2, 3, 6],
        opens_local="09:00",
        closes_local="17:00",
        holidays=[],
        targets=DEFAULT_TARGETS,
        ai_daily_messages=5,
        closure_days=30,
        reopen_days=14,
        rating_edit_days=7,
        warning_percent=80,
        reason="30-day policy",
    )
    cal_short = SupportCalendar.objects.create(
        version=921,
        timezone="Asia/Hebron",
        working_weekdays=[0, 1, 2, 3, 6],
        opens_local="09:00",
        closes_local="17:00",
        holidays=[],
        targets=DEFAULT_TARGETS,
        ai_daily_messages=5,
        closure_days=3,
        reopen_days=7,
        rating_edit_days=7,
        warning_percent=80,
        reason="3-day policy",
    )

    tickets = {}
    for key in (
        "long_due",
        "long_not_due",
        "short_due",
        "short_not_due",
        "default_due",
        "default_not_due",
        "null_due",
        "null_not_due",
    ):
        t = create_ticket(client, request_human=True)
        row = assign(agent_client, agent_user, t)
        request(
            agent_client,
            "post",
            f"admin/tickets/{t['id']}/transitions",
            {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
            revision=row["row_version"],
        )
        tickets[key] = t["id"]

    now = timezone.now()
    # Long policy (30 days): resolved 35 days ago (due) vs 15 days ago (not due)
    Ticket.objects.filter(pk=tickets["long_due"]).update(
        resolved_at=now - timedelta(days=35), sla_policy=cal_long
    )
    Ticket.objects.filter(pk=tickets["long_not_due"]).update(
        resolved_at=now - timedelta(days=15), sla_policy=cal_long
    )
    # Short policy (3 days): resolved 5 days ago (due) vs 1 day ago (not due)
    Ticket.objects.filter(pk=tickets["short_due"]).update(
        resolved_at=now - timedelta(days=5), sla_policy=cal_short
    )
    Ticket.objects.filter(pk=tickets["short_not_due"]).update(
        resolved_at=now - timedelta(days=1), sla_policy=cal_short
    )
    # Default policy (7 days): resolved 9 days ago (due) vs 4 days ago (not due)
    Ticket.objects.filter(pk=tickets["default_due"]).update(
        resolved_at=now - timedelta(days=9), sla_policy=default_calendar
    )
    Ticket.objects.filter(pk=tickets["default_not_due"]).update(
        resolved_at=now - timedelta(days=4), sla_policy=default_calendar
    )
    # Null policy (fallback to active head): resolved 8 days ago (due) vs 2 days ago (not due)
    Ticket.objects.filter(pk=tickets["null_due"]).update(
        resolved_at=now - timedelta(days=8), sla_policy=None
    )
    Ticket.objects.filter(pk=tickets["null_not_due"]).update(
        resolved_at=now - timedelta(days=2), sla_policy=None
    )

    # First sweep closes exactly the 4 due tickets
    result = services.sweep(limit=50)
    assert result["closed"] == 4

    # Check each due ticket is closed with reopen_until and event
    due_keys = ["long_due", "short_due", "default_due", "null_due"]
    not_due_keys = ["long_not_due", "short_not_due", "default_not_due", "null_not_due"]

    for k in due_keys:
        t = Ticket.objects.get(pk=tickets[k])
        assert t.state == "CLOSED"
        assert t.closed_at is not None
        assert t.reopen_until is not None
        events = list(TicketEvent.objects.filter(ticket=t, kind="AUTO_CLOSED"))
        assert len(events) == 1
        assert events[0].reason == "QUIET_PERIOD_ELAPSED"

    for k in not_due_keys:
        t = Ticket.objects.get(pk=tickets[k])
        assert t.state == "RESOLVED"
        assert t.closed_at is None

    # Repeated sweep closes nothing
    repeated = services.sweep(limit=50)
    assert repeated["closed"] == 0


def test_process_support_tickets_management_command_and_limit_validation():
    # Test sweep limit validation
    with pytest.raises(ValueError, match="Sweep limit must be positive"):
        services.sweep(limit=0)
    with pytest.raises(ValueError, match="Sweep limit must be positive"):
        services.sweep(limit=-1)

    # Test management command limit validation
    with pytest.raises(CommandError, match="Sweep limit must be positive"):
        call_command("process_support_tickets", limit=0)
    with pytest.raises(CommandError, match="Sweep limit must be positive"):
        call_command("process_support_tickets", limit=-5)

    # Test successful command execution
    out = io.StringIO()
    call_command("process_support_tickets", limit=100, stdout=out)
    payload = json.loads(out.getvalue())
    assert set(payload.keys()) == {"breaches", "closed", "warnings"}
    assert isinstance(payload["closed"], int)


# --- 16: the initial priority binds the target ------------------------------


def test_the_declared_urgency_binds_the_first_response_target():
    client, _ = student()
    ticket = create_ticket(client, request_human=True, urgency="CRITICAL")
    value = sla(client, ticket)
    assert value["target_business_minutes"] == 240


@pytest.mark.parametrize(
    ("priority", "expected_target"),
    [
        ("CRITICAL", 240),
        ("HIGH", 480),
        ("NORMAL", 1440),
        ("LOW", 2880),
    ],
)
def test_first_contact_classification_binds_target_for_each_priority(priority, expected_target):
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    before_sla = sla(client, ticket)
    assert before_sla["target_business_minutes"] == 1440
    original_requested_at = before_sla["human_requested_at"]

    row = assign(agent_client, agent_user, ticket)
    response = request(
        agent_client,
        "put",
        f"admin/tickets/{ticket['id']}/classification",
        {"category": "TECHNICAL", "priority": priority, "reason_code": "FIRST_CONTACT"},
        revision=row["row_version"],
    )
    assert response.status_code == 200, response.content
    classified = response.json()
    assert classified["priority"] == priority
    assert classified["sla"]["target_business_minutes"] == expected_target

    after_sla = sla(client, ticket)
    assert after_sla["target_business_minutes"] == expected_target
    assert after_sla["human_requested_at"] == original_requested_at
    assert len(after_sla["cycles"]) == 1
    assert after_sla["cycles"][0]["target_business_minutes"] == expected_target
    assert after_sla["cycles"][0]["started_at"] == original_requested_at
    assert after_sla["cycles"][0]["computed_due_at"] == after_sla["computed_due_at"]


def test_first_contact_classification_on_unrequested_ticket_measures_from_assignment():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=False)
    assert sla(client, ticket)["human_requested_at"] is None

    row = assign(agent_client, agent_user, ticket)
    assigned_sla = sla(client, ticket)
    assignment_clock_start = assigned_sla["human_requested_at"]
    assert assignment_clock_start is not None
    assert assigned_sla["target_business_minutes"] == 1440

    response = request(
        agent_client,
        "put",
        f"admin/tickets/{ticket['id']}/classification",
        {"category": "TECHNICAL", "priority": "CRITICAL", "reason_code": "FIRST_CONTACT"},
        revision=row["row_version"],
    )
    assert response.status_code == 200, response.content
    after_sla = sla(client, ticket)
    assert after_sla["target_business_minutes"] == 240
    assert after_sla["human_requested_at"] == assignment_clock_start


def test_a_later_reclassification_does_not_rewrite_cycle_after_first_contact_classification():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)

    # First contact classification to HIGH
    first_res = request(
        agent_client,
        "put",
        f"admin/tickets/{ticket['id']}/classification",
        {"category": "TECHNICAL", "priority": "HIGH", "reason_code": "FIRST_CONTACT"},
        revision=row["row_version"],
    )
    assert first_res.status_code == 200, first_res.content
    first_sla = sla(client, ticket)
    assert first_sla["target_business_minutes"] == 480
    first_due = first_sla["computed_due_at"]

    # Later re-classification to LOW
    reclass_res = request(
        agent_client,
        "put",
        f"admin/tickets/{ticket['id']}/classification",
        {"category": "TECHNICAL", "priority": "LOW", "reason_code": "LATER_RECLASSIFICATION"},
        revision=first_res.json()["row_version"],
    )
    assert reclass_res.status_code == 200, reclass_res.content
    reclass_ticket = reclass_res.json()
    assert reclass_ticket["priority"] == "LOW"

    # Measured cycle and target recorded on ticket must match priority in force when cycle started
    after_sla = sla(client, ticket)
    assert after_sla["target_business_minutes"] == 480
    assert after_sla["computed_due_at"] == first_due
    assert after_sla["cycles"][0]["target_business_minutes"] == 480
    assert after_sla["cycles"][0]["computed_due_at"] == first_due


def test_a_later_reclassification_does_not_rewrite_an_already_measured_cycle():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)

    # Agent replies substantively, completing the measured cycle
    agent_reply(agent_client, ticket, "Please upload a PNG copy of the transcript.")
    measured_sla = sla(client, ticket)
    assert measured_sla["cycles"][0]["state"] == "COMPLETED"
    assert measured_sla["cycles"][0]["responded_at"] is not None
    assert measured_sla["cycles"][0]["target_business_minutes"] == 1440
    due_at = measured_sla["cycles"][0]["computed_due_at"]

    # Re-classifying later does not rewrite the completed cycle
    current_ticket = client.get(f"/api/v1/tickets/{ticket['id']}").json()
    reclass_res = request(
        agent_client,
        "put",
        f"admin/tickets/{ticket['id']}/classification",
        {"category": "TECHNICAL", "priority": "CRITICAL", "reason_code": "POST_REPLY_REVIEW"},
        revision=current_ticket["row_version"],
    )
    assert reclass_res.status_code == 200, reclass_res.content
    after_sla = sla(client, ticket)
    assert after_sla["target_business_minutes"] == 1440
    assert after_sla["cycles"][0]["target_business_minutes"] == 1440
    assert after_sla["cycles"][0]["computed_due_at"] == due_at
    assert after_sla["cycles"][0]["state"] == "COMPLETED"


def test_a_later_reclassification_does_not_rewrite_a_measured_cycle():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True, urgency="HIGH")
    row = assign(agent_client, agent_user, ticket)
    before = sla(client, ticket)
    classified = request(
        agent_client,
        "put",
        f"admin/tickets/{ticket['id']}/classification",
        {"category": "TECHNICAL", "priority": "LOW", "reason_code": "LATER_REVIEW"},
        revision=row["row_version"],
    )
    assert classified.status_code == 200, classified.content
    after = sla(client, ticket)
    assert after["target_business_minutes"] == before["target_business_minutes"]
    assert after["computed_due_at"] == before["computed_due_at"]


# --- 17: a completed cycle stays measurable ---------------------------------


def test_a_completed_cycle_stays_readable_after_a_reopen():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)
    agent_reply(agent_client, ticket, "Please upload a PNG")
    first = sla(client, ticket)
    assert first["cycles"] and first["cycles"][0]["state"] == "COMPLETED"
    assert first["cycles"][0]["started_at"] is not None
    assert first["cycles"][0]["responded_at"] is not None
    assert first["cycles"][0]["target_business_minutes"] is not None
    assert first["cycles"][0]["computed_due_at"] is not None

    closed = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "STUDENT_CONFIRMED"},
        revision=client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"],
    ).json()
    reopened = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_ADMIN", "reason_code": "STUDENT_REOPENED"},
        revision=closed["row_version"],
    ).json()
    after = sla(client, ticket)
    assert len(after["cycles"]) == 2
    first_target = first["cycles"][0]["target_business_minutes"]
    # Earlier cycle start, response, target and deadline remain readable
    assert after["cycles"][0]["cycle_no"] == 1
    assert after["cycles"][0]["started_at"] == first["cycles"][0]["started_at"]
    assert after["cycles"][0]["responded_at"] == first["cycles"][0]["responded_at"]
    assert after["cycles"][0]["target_business_minutes"] == first_target
    assert after["cycles"][0]["computed_due_at"] == first["cycles"][0]["computed_due_at"]
    assert after["cycles"][0]["state"] == "COMPLETED"

    # New cycle is open with fresh start and deadline
    assert after["cycles"][1]["cycle_no"] == 2
    assert after["cycles"][1]["started_at"] is not None
    assert after["cycles"][1]["computed_due_at"] is not None
    assert after["cycles"][1]["target_business_minutes"] == first_target
    assert after["cycles"][1]["responded_at"] is None
    assert after["cycles"][1]["state"] == "OPEN"
    assert reopened["sla"]["cycle_no"] == 2

    # Snapshot of the completed cycle at the moment it finished
    cycle_1_snapshot = SlaCycle.objects.filter(ticket_id=ticket["id"], cycle_no=1).first()
    assert cycle_1_snapshot is not None
    assert cycle_1_snapshot.started_at is not None
    assert cycle_1_snapshot.responded_at is not None
    assert cycle_1_snapshot.target_minutes is not None
    assert cycle_1_snapshot.due_at is not None
    assert cycle_1_snapshot.state == "COMPLETED"

    # Event log recorded the cycle completion and reopening
    events = list(TicketEvent.objects.filter(ticket_id=ticket["id"]).order_by("sequence"))
    event_kinds = [e.kind for e in events]
    assert "FIRST_HUMAN_RESPONSE" in event_kinds
    assert "REOPENED" in event_kinds

    metrics = agent_client.get("/api/v1/admin/support/metrics").json()["tickets"]
    assert metrics["measured_cycles"] >= 2
    assert metrics["first_human_responses"] >= 1


def test_aggregate_metrics_include_finished_and_current_cycles_after_reopen():
    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(agent_client, agent_user, ticket)

    # Simulate SLA warning and overdue deadline on Cycle 1
    now = timezone.now()
    cycle_1 = SlaCycle.objects.filter(ticket_id=ticket["id"], cycle_no=1).first()
    assert cycle_1 is not None
    past_due = now - timedelta(minutes=10)
    warning_time = now - timedelta(minutes=20)
    cycle_1.warning_at = warning_time
    cycle_1.due_at = past_due
    cycle_1.save(update_fields=["warning_at", "due_at"])
    Ticket.objects.filter(pk=ticket["id"]).update(
        sla_warning_at=warning_time,
        sla_due_at=past_due,
    )

    # Substantive reply after deadline -> finishes cycle 1 with breach
    agent_reply(agent_client, ticket, "Cycle 1 late substantive response.")
    cycle_1.refresh_from_db()
    assert cycle_1.state == "COMPLETED"
    assert cycle_1.breached_at is not None
    assert cycle_1.warning_at is not None

    # Student confirms resolution (RESOLVED)
    rev = client.get(f"/api/v1/tickets/{ticket['id']}").json()["row_version"]
    closed = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "STUDENT_CONFIRMED"},
        revision=rev,
    ).json()

    # Student reopens ticket (AWAITING_ADMIN) -> starts Cycle 2
    reopened = request(
        client,
        "post",
        f"tickets/{ticket['id']}/transitions",
        {"to_state": "AWAITING_ADMIN", "reason_code": "STUDENT_REOPENED"},
        revision=closed["row_version"],
    ).json()
    assert reopened["sla"]["cycle_no"] == 2

    # While Cycle 2 is OPEN, aggregate metrics must still include Cycle 1's warning and breach
    metrics_open = agent_client.get("/api/v1/admin/support/metrics").json()["tickets"]
    assert metrics_open["sla_breaches"] >= 1
    assert metrics_open["sla_warnings"] >= 1
    assert metrics_open["measured_cycles"] >= 2
    assert metrics_open["first_human_responses"] >= 1
    assert metrics_open["average_first_response_business_minutes"] is not None

    # In Cycle 2, simulate a warning on Cycle 2
    cycle_2 = SlaCycle.objects.filter(ticket_id=ticket["id"], cycle_no=2).first()
    assert cycle_2 is not None
    cycle_2_warning = timezone.now()
    cycle_2.warning_at = cycle_2_warning
    cycle_2.save(update_fields=["warning_at"])
    Ticket.objects.filter(pk=ticket["id"]).update(sla_warning_at=cycle_2_warning)

    # Agent replies on time for Cycle 2 (before its due_at) -> finishes cycle 2 without breach
    agent_reply(agent_client, ticket, "Cycle 2 on time substantive response.")
    cycle_2.refresh_from_db()
    assert cycle_2.state == "COMPLETED"
    assert cycle_2.breached_at is None
    assert cycle_2.warning_at is not None

    # Final aggregate metrics:
    # - sla_warnings must include BOTH cycle 1 and cycle 2 warnings (>= 2)
    # - sla_breaches must include cycle 1 breach, and not falsely double-count cycle 2
    # - first_human_responses must include both cycles (>= 2)
    # - average_first_response_business_minutes averages both cycles
    metrics_final = agent_client.get("/api/v1/admin/support/metrics").json()["tickets"]
    assert metrics_final["sla_warnings"] >= 2
    assert metrics_final["sla_breaches"] >= 1
    assert metrics_final["measured_cycles"] >= 2
    assert metrics_final["first_human_responses"] >= 2
    assert metrics_final["average_first_response_business_minutes"] is not None


# --- 18: impossible calendar values are refused ------------------------------


def test_an_invalid_calendar_value_is_a_client_error():
    agent_client, _ = agent()
    current = agent_client.get("/api/v1/admin/policies/sla/current").json()
    base = {
        "timezone": "Asia/Hebron",
        "working_weekdays": [0, 1, 2, 3, 6],
        "opens_local": "09:00",
        "closes_local": "17:00",
        "holidays": [],
        "targets": DEFAULT_TARGETS,
        "ai_daily_messages": 5,
        "closure_days": 7,
        "reopen_days": 14,
        "rating_edit_days": 7,
        "warning_percent": 80,
        "effective_at": timezone.now().isoformat(),
        "reason_code": "Invalid clock value probe.",
    }
    for field, value in (
        ("opens_local", "not-a-time"),
        ("opens_local", "25:00"),
        ("opens_local", "09:60"),
        ("closes_local", "not-a-time"),
        ("closes_local", "25:00"),
        ("closes_local", "17:99"),
        ("holidays", ["2026-02-31"]),
        ("holidays", ["2026-13-01"]),
        ("holidays", ["not-a-date"]),
        ("working_weekdays", []),
    ):
        payload = {**base, field: value}
        response = request(
            agent_client, "post", "admin/policies/sla", payload, revision=current["version"]
        )
        assert response.status_code == 400, (field, value, response.content)
        assert response.json()["code"] in {"INVALID_POLICY", "INVALID_REQUEST"}


def test_working_week_leaving_no_working_time_is_refused():
    agent_client, _ = agent()
    current = agent_client.get("/api/v1/admin/policies/sla/current").json()
    base = {
        "timezone": "Asia/Hebron",
        "working_weekdays": [0, 1, 2, 3, 6],
        "opens_local": "09:00",
        "closes_local": "17:00",
        "holidays": [],
        "targets": DEFAULT_TARGETS,
        "ai_daily_messages": 5,
        "closure_days": 7,
        "reopen_days": 14,
        "rating_edit_days": 7,
        "warning_percent": 80,
        "effective_at": timezone.now().isoformat(),
        "reason_code": "Zero working time probe.",
    }
    # Zero minutes per day (opens == closes)
    payload_zero = {**base, "opens_local": "09:00", "closes_local": "09:00"}
    resp_zero = request(
        agent_client, "post", "admin/policies/sla", payload_zero, revision=current["version"]
    )
    assert resp_zero.status_code == 400, resp_zero.content
    assert resp_zero.json()["code"] in {"INVALID_POLICY", "INVALID_REQUEST"}

    # Negative window (opens > closes)
    payload_inverted = {**base, "opens_local": "17:00", "closes_local": "09:00"}
    resp_inv = request(
        agent_client, "post", "admin/policies/sla", payload_inverted, revision=current["version"]
    )
    assert resp_inv.status_code == 400, resp_inv.content
    assert resp_inv.json()["code"] in {"INVALID_POLICY", "INVALID_REQUEST"}

    # No working weekdays at all
    payload_no_days = {**base, "working_weekdays": []}
    resp_no_days = request(
        agent_client, "post", "admin/policies/sla", payload_no_days, revision=current["version"]
    )
    assert resp_no_days.status_code == 400, resp_no_days.content
    assert resp_no_days.json()["code"] in {"INVALID_POLICY", "INVALID_REQUEST"}


def test_policy_serializer_names_field_for_each_invalid_shape():
    from support.serializers import PolicyInputSerializer

    base = {
        "timezone": "Asia/Hebron",
        "working_weekdays": [0, 1, 2, 3, 6],
        "opens_local": "09:00",
        "closes_local": "17:00",
        "holidays": [],
        "targets": DEFAULT_TARGETS,
        "ai_daily_messages": 5,
        "closure_days": 7,
        "reopen_days": 14,
        "rating_edit_days": 7,
        "warning_percent": 80,
        "effective_at": timezone.now().isoformat(),
        "reason_code": "Serializer field naming probe.",
    }

    # Opening time not a time
    for bad_opens in ("not-a-time", "25:00", "09:60"):
        s = PolicyInputSerializer(data={**base, "opens_local": bad_opens})
        assert not s.is_valid(), bad_opens
        assert "opens_local" in s.errors

    # Closing time not a time
    for bad_closes in ("not-a-time", "25:00", "17:99"):
        s = PolicyInputSerializer(data={**base, "closes_local": bad_closes})
        assert not s.is_valid(), bad_closes
        assert "closes_local" in s.errors

    # Holiday not a real date
    for bad_holiday in ("2026-02-31", "2026-13-01", "not-a-date"):
        s = PolicyInputSerializer(data={**base, "holidays": [bad_holiday]})
        assert not s.is_valid(), bad_holiday
        assert "holidays" in s.errors

    # Working week with no working time (opens == closes or opens > closes)
    s_zero = PolicyInputSerializer(data={**base, "opens_local": "09:00", "closes_local": "09:00"})
    assert not s_zero.is_valid()
    assert "closes_local" in s_zero.errors

    s_inv = PolicyInputSerializer(data={**base, "opens_local": "17:00", "closes_local": "09:00"})
    assert not s_inv.is_valid()
    assert "closes_local" in s_inv.errors

    # Working week with no working days
    s_no_days = PolicyInputSerializer(data={**base, "working_weekdays": []})
    assert not s_no_days.is_valid()
    assert "working_weekdays" in s_no_days.errors


def test_a_valid_policy_publish_succeeds_with_shipped_defaults():
    agent_client, _ = agent()
    current = agent_client.get("/api/v1/admin/policies/sla/current").json()
    valid_payload = {
        "timezone": "Asia/Hebron",
        "working_weekdays": [6, 0, 1, 2, 3],
        "opens_local": "09:00",
        "closes_local": "17:00",
        "holidays": ["2026-12-25"],
        "targets": DEFAULT_TARGETS,
        "ai_daily_messages": 5,
        "closure_days": 7,
        "reopen_days": 14,
        "rating_edit_days": 7,
        "warning_percent": 80,
        "effective_at": timezone.now().isoformat(),
        "reason_code": "Valid working calendar publish.",
    }
    response = request(
        agent_client,
        "post",
        "admin/policies/sla",
        valid_payload,
        revision=current["version"],
    )
    assert response.status_code == 201, response.content
    published = response.json()
    assert published["version"] == current["version"] + 1
    assert published["opens_local"] == "09:00"
    assert published["closes_local"] == "17:00"
    assert published["working_weekdays"] == [0, 1, 2, 3, 6]
    assert "2026-12-25" in published["holidays"]


# --- 19: the student attach journey and the ledger stay untouched -----------


def test_the_student_attach_journey_and_the_unchanged_ledger(private_settings):
    client, user = student()
    ticket = create_ticket(client, request_human=True)
    grant_signup(user.pk)
    asset = file_services.store_bytes(user.pk, "cv.png", "image/png", png(), str(uuid.uuid4()))

    # Student fetches owned files from their library to select an owned file
    files_res = client.get("/api/v1/files")
    assert files_res.status_code == 200, files_res.content
    owned_files = files_res.json()["items"]
    assert any(f["id"] == str(asset.pk) for f in owned_files)
    selected_file = next(
        f for f in owned_files if f["id"] == str(asset.pk) and f["state"] == "ACCEPTED"
    )

    # Student confirms and attaches the selected owned file to the ticket
    share = request(
        client, "post", f"tickets/{ticket['id']}/attachments", {"asset_id": selected_file["id"]}
    )
    assert share.status_code == 201, share.content

    # The attachment appears on the ticket
    listed = client.get(f"/api/v1/tickets/{ticket['id']}/attachments").json()["items"]
    assert listed[0]["id"] == share.json()["id"]
    assert listed[0]["asset_id"] == selected_file["id"]
    assert listed[0]["display_name"] == "cv.png"
    assert listed[0]["state"] == "SHARED"
    assert LedgerEntry.objects.filter(owner=user, kind="DEBIT").count() == 0


def test_first_rating_journey_from_newly_resolved_ticket():
    from support.models import TicketRating

    client, _ = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    row = assign(agent_client, agent_user, ticket)

    # Agent resolves the ticket
    resolved = request(
        agent_client,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "RESOLVED", "reason_code": "ANSWERED"},
        revision=row["row_version"],
    )
    assert resolved.status_code == 200, resolved.content
    assert resolved.json()["state"] == "RESOLVED"
    assert resolved.json()["resolved_at"] is not None

    # Student inspects the newly resolved ticket: rating is available for first rating
    ticket_detail = client.get(f"/api/v1/tickets/{ticket['id']}").json()
    assert ticket_detail["state"] == "RESOLVED"
    assert ticket_detail["rating"] is None
    assert ticket_detail["rating_available"] is True
    assert ticket_detail["rating_editable"] is False
    assert ticket_detail["rating_window_until"] is not None

    # Student gives their first rating
    rated = request(
        client,
        "put",
        f"tickets/{ticket['id']}/rating",
        {"rating": 5},
        revision=ticket_detail["row_version"],
    )
    assert rated.status_code == 200, rated.content
    assert rated.json()["value"] == 5

    # Verification: rating is recorded, no longer available for first rating, now editable
    after = client.get(f"/api/v1/tickets/{ticket['id']}").json()
    assert after["rating"] == 5
    assert after["rating_available"] is False
    assert after["rating_editable"] is True
    assert TicketRating.objects.filter(ticket_id=ticket["id"]).count() == 1
    assert TicketRating.objects.get(ticket_id=ticket["id"]).value == 5


def test_a_student_cannot_share_another_students_file(private_settings):
    client, _ = student()
    other, other_user = student()
    ticket = create_ticket(client, request_human=True)
    asset = file_services.store_bytes(
        other_user.pk, "cv.png", "image/png", png(), str(uuid.uuid4())
    )
    refused = request(
        client, "post", f"tickets/{ticket['id']}/attachments", {"asset_id": str(asset.pk)}
    )
    assert refused.status_code in (403, 404)


def test_student_cannot_attach_unvalidated_or_quarantined_file(private_settings):
    client, user = student()
    ticket = create_ticket(client, request_human=True)
    quarantined = PrivateAsset.objects.create(
        owner=user,
        object_version="1",
        state="QUARANTINED",
        declared_size=len(png()),
    )
    refused = request(
        client, "post", f"tickets/{ticket['id']}/attachments", {"asset_id": str(quarantined.pk)}
    )
    assert refused.status_code in (403, 404)


def test_student_cannot_attach_file_outside_library(private_settings):
    client, user = student()
    ticket = create_ticket(client, request_human=True)
    refused = request(
        client, "post", f"tickets/{ticket['id']}/attachments", {"asset_id": str(uuid.uuid4())}
    )
    assert refused.status_code in (403, 404)


def test_student_cannot_attach_to_another_students_ticket(private_settings):
    client, user = student()
    other_client, _ = student()
    other_ticket = create_ticket(other_client, request_human=True)
    asset = file_services.store_bytes(user.pk, "cv.png", "image/png", png(), str(uuid.uuid4()))
    refused = request(
        client, "post", f"tickets/{other_ticket['id']}/attachments", {"asset_id": str(asset.pk)}
    )
    assert refused.status_code in (403, 404)


def test_student_attachment_display_name_and_revocation_stops_agent(private_settings):
    client, user = student()
    agent_client, agent_user = agent()
    ticket = create_ticket(client, request_human=True)
    asset = file_services.store_bytes(user.pk, "cv.png", "image/png", png(), str(uuid.uuid4()))
    share_res = request(
        client, "post", f"tickets/{ticket['id']}/attachments", {"asset_id": str(asset.pk)}
    )
    assert share_res.status_code == 201
    assign(agent_client, agent_user, ticket)

    # Agent obtains attachment identifier through assigned agent's own listing,
    # NOT through the student's share-creation response
    agent_listing = agent_client.get(f"/api/v1/admin/tickets/{ticket['id']}/attachments")
    assert agent_listing.status_code == 200, agent_listing.content
    agent_items = agent_listing.json()["items"]
    assert len(agent_items) == 1
    share_id = agent_items[0]["id"]

    # Agent can read metadata before revocation
    pre = agent_client.get(f"/api/v1/tickets/{ticket['id']}/attachments/{share_id}")
    assert pre.status_code == 200
    assert pre.json()["display_name"] == "cv.png"
    assert pre.json()["state"] == "SHARED"

    # Student discovers attachment to revoke via their own ticket listing
    student_items = client.get(f"/api/v1/tickets/{ticket['id']}/attachments").json()["items"]
    student_share = student_items[0]
    assert student_share["id"] == share_id
    revoke = request(
        client,
        "delete",
        f"tickets/{ticket['id']}/attachments/{student_share['id']}",
        revision=f"share-{student_share['id']}-{student_share['version']}",
    )
    assert revoke.status_code == 202

    # Listing on ticket now shows REVOKED and preserves display_name
    listed = client.get(f"/api/v1/tickets/{ticket['id']}/attachments").json()["items"]
    assert listed[0]["state"] == "REVOKED"
    assert listed[0]["display_name"] == "cv.png"

    # Agent is immediately denied metadata and grant
    denied_meta = agent_client.get(f"/api/v1/tickets/{ticket['id']}/attachments/{share_id}")
    assert denied_meta.status_code == 403

    denied_grant = request(
        agent_client,
        "post",
        f"tickets/{ticket['id']}/attachments/{share_id}/access-grants",
        {},
    )
    assert denied_grant.status_code == 403

    # Re-sharing the same file on this ticket is refused (409)
    reshare = request(
        client, "post", f"tickets/{ticket['id']}/attachments", {"asset_id": str(asset.pk)}
    )
    assert reshare.status_code == 409
