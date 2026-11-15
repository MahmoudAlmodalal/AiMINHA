"""HTTP and worker regressions for the approved review follow-up (#22)."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest.mock import patch

import pytest
from django.db import IntegrityError, connections, transaction
from django.utils import timezone
from privacy.models import TicketAccess
from support import calendar as workcal
from support import services
from support.models import SlaCycle, SupportCalendar, Ticket, TicketEvent
from test_support_review import (
    agent,
    agent_reply,
    assign,
    create_ticket,
    request,
    review_settings,  # noqa: F401 -- reuse the existing integration fixture.
    sla,
    student,
)

pytestmark = pytest.mark.django_db


def transition(client, ticket, state, *, admin=False):
    response = request(
        client,
        "post",
        f"{'admin/' if admin else ''}tickets/{ticket['id']}/transitions",
        {"to_state": state, "reason_code": "Synthetic review regression"},
        revision=ticket["row_version"],
    )
    assert response.status_code == 200, response.content
    return response.json()


def publish(client, **changes):
    current = client.get("/api/v1/admin/policies/sla/current").json()
    data = {key: value for key, value in current.items() if key not in ("id", "version")}
    data.update(effective_at=timezone.now().isoformat(), reason_code="Synthetic review policy")
    data.update(changes)
    response = request(client, "post", "admin/policies/sla", data, revision=current["version"])
    assert response.status_code == 201, response.content
    return response.json()


def test_quiet_period_and_confirmation_survive_a_new_shorter_policy():
    client, _ = student()
    admin, user = agent()
    ticket = create_ticket(client, request_human=True)
    ticket = {**ticket, **assign(admin, user, ticket)}
    resolved = transition(admin, ticket, "RESOLVED", admin=True)
    assert resolved["objection_available"] and not resolved["reopen_available"]
    deadline = resolved["objection_until"]
    denied = request(
        admin,
        "post",
        f"admin/tickets/{ticket['id']}/transitions",
        {"to_state": "CLOSED", "reason_code": "Immediate close"},
        revision=resolved["row_version"],
    )
    assert denied.status_code == 409
    confirmed = transition(client, resolved, "RESOLVED")
    assert confirmed["state"] == "RESOLVED"
    assert confirmed["resolved_at"] == resolved["resolved_at"]
    assert confirmed["objection_until"] == deadline
    publish(admin, closure_days=1)
    Ticket.objects.filter(pk=ticket["id"]).update(resolved_at=timezone.now() - timedelta(days=2))
    current = client.get(f"/api/v1/tickets/{ticket['id']}").json()
    assert current["objection_available"]
    assert services.sweep()["closed"] == 0
    reopened = transition(client, current, "AWAITING_ADMIN")
    assert reopened["state"] == "AWAITING_ADMIN"
    assert not reopened["objection_available"]


def test_negative_student_reply_and_agent_followup_keep_queue_ownership_correct():
    client, _ = student()
    admin, user = agent()
    ticket = create_ticket(client, request_human=True)
    ticket = {**ticket, **assign(admin, user, ticket)}
    waiting = transition(admin, ticket, "AWAITING_STUDENT", admin=True)
    followup = agent_reply(admin, waiting, "Please attach the missing transcript page.")
    assert followup["state"] == "AWAITING_STUDENT"
    response = request(
        client,
        "post",
        f"tickets/{ticket['id']}/messages",
        {"body": "That did not help.", "request_human": False},
    )
    assert response.status_code == 200
    assert response.json()["state"] == "AWAITING_ADMIN"


@pytest.mark.parametrize(
    "body",
    ["Noted.", "RECEIVED!", "Received your request.", "Thanks", "تمّ استلام طلبك.", "شُكراً لتواصلك"],
)
def test_receipts_do_not_complete_first_response(body):
    client, _ = student()
    admin, user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(admin, user, ticket)
    agent_reply(admin, ticket, body)
    assert sla(client, ticket)["first_human_response_at"] is None
    assert (
        TicketEvent.objects.filter(ticket_id=ticket["id"], kind="FIRST_HUMAN_RESPONSE").count() == 0
    )


@pytest.mark.parametrize(
    "body",
    [
        "Thank you for contacting support. Please upload a PNG copy.",
        "شكراً لتواصلك. يمكنك رفع نسخة بصيغة PNG من صفحة المستندات.",
    ],
)
def test_acknowledgement_prefix_does_not_hide_a_substantive_answer(body):
    client, _ = student()
    admin, user = agent()
    ticket = create_ticket(client, request_human=True)
    assign(admin, user, ticket)
    first = agent_reply(admin, ticket, body)
    second = agent_reply(admin, ticket, "Use the documents page.")
    assert first["sla"]["first_human_response_at"] == second["sla"]["first_human_response_at"]
    assert (
        TicketEvent.objects.filter(ticket_id=ticket["id"], kind="FIRST_HUMAN_RESPONSE").count() == 1
    )


def test_resolved_closed_and_previous_unanswered_cycles_remain_measurable():
    client, _ = student()
    ticket = create_ticket(client, request_human=True)
    resolved = transition(client, ticket, "RESOLVED")
    old_cycle = SlaCycle.objects.get(ticket_id=ticket["id"], cycle_no=1)
    Ticket.objects.filter(pk=ticket["id"]).update(resolved_at=timezone.now() - timedelta(days=8))
    current = client.get(f"/api/v1/tickets/{ticket['id']}").json()
    assert services.sweep()["closed"] == 1
    closed = client.get(f"/api/v1/tickets/{ticket['id']}").json()
    assert closed["reopen_available"] and not closed["objection_available"]
    reopened = transition(client, closed, "AWAITING_ADMIN")
    assert reopened["sla"]["cycle_no"] == 2
    with patch(
        "support.services.timezone.now", return_value=old_cycle.due_at + timedelta(seconds=1)
    ):
        services.sweep()
        assert services.sweep() == {"warnings": 0, "breaches": 0, "closed": 0}
    old_cycle.refresh_from_db()
    assert old_cycle.responded_at is None
    assert old_cycle.warning_at is not None and old_cycle.breached_at is not None
    assert resolved["sla"]["cycles"][0]["calendar_policy_id"] is not None
    assert current["state"] == "RESOLVED"


def test_worker_breach_is_preserved_after_late_and_repeated_replies():
    client, _ = student()
    admin, user = agent()
    publish(
        admin,
        working_weekdays=list(range(7)),
        opens_local="00:00",
        closes_local="23:59",
        targets={"CRITICAL": 1, "HIGH": 1, "NORMAL": 1, "LOW": 1},
    )
    ticket = create_ticket(client, request_human=True)
    assign(admin, user, ticket)
    due = SlaCycle.objects.get(ticket_id=ticket["id"]).due_at
    observed = due + timedelta(seconds=1)
    with patch("support.services.timezone.now", return_value=observed):
        assert services.sweep()["breaches"] == 1
    with patch("support.services.timezone.now", return_value=observed + timedelta(seconds=1)):
        agent_reply(admin, ticket)
        agent_reply(admin, ticket)
        services.sweep()
    cycle = SlaCycle.objects.get(ticket_id=ticket["id"])
    assert cycle.breached_at == observed
    assert Ticket.objects.get(pk=ticket["id"]).sla_breached_at == observed
    for kind in ("SLA_WARNING", "SLA_BREACH", "FIRST_HUMAN_RESPONSE"):
        assert TicketEvent.objects.filter(ticket_id=ticket["id"], kind=kind).count() == 1


def test_cycle_metrics_keep_original_calendar_after_reopening_and_report_unknowns():
    client, _ = student()
    admin, user = agent()
    publish(admin, working_weekdays=list(range(7)), opens_local="00:00", closes_local="23:59")
    ticket = create_ticket(client, request_human=True)
    assign(admin, user, ticket)
    started = SlaCycle.objects.get(ticket_id=ticket["id"]).started_at
    with patch("support.services.timezone.now", return_value=started + timedelta(minutes=10)):
        answered = agent_reply(admin, ticket)
    resolved = transition(client, answered, "RESOLVED")
    publish(admin, opens_local="22:00", closes_local="22:01")
    transition(client, resolved, "AWAITING_ADMIN")
    history = sla(client, ticket)["cycles"]
    assert history[0]["elapsed_business_minutes"] == 10
    assert history[0]["calendar_policy_id"] != history[1]["calendar_policy_id"]
    SlaCycle.objects.create(
        ticket_id=ticket["id"],
        cycle_no=900,
        started_at=started,
        responded_at=started + timedelta(minutes=10),
        target_minutes=60,
        due_at=started + timedelta(hours=1),
        state="COMPLETED",
    )
    metrics = admin.get("/api/v1/admin/support/metrics").json()["tickets"]
    assert metrics["average_first_response_business_minutes"] == 10
    assert metrics["completed_cycles_unknown_duration"] == 1
    assert sla(client, ticket)["cycles"][-1]["elapsed_business_minutes"] is None
    with pytest.raises(IntegrityError), transaction.atomic():
        SlaCycle.objects.filter(ticket_id=ticket["id"], cycle_no=1).update(calendar_policy=None)


def test_bounded_warning_sweeps_skip_ineligible_earlier_due_cycles_and_make_progress():
    _, owner = student()
    admin, _ = agent()
    first = publish(
        admin,
        working_weekdays=list(range(7)),
        opens_local="00:00",
        closes_local="23:59",
        warning_percent=99,
        targets={p: 10 for p in services.PRIORITIES},
    )
    second = publish(admin, warning_percent=10, targets={p: 100 for p in services.PRIORITIES})
    now = timezone.now()
    for policy_id, count, age in ((first["id"], 205, 9), (second["id"], 205, 11)):
        policy = SupportCalendar.objects.get(pk=policy_id)
        calendar = workcal.calendar_from_policy(policy)
        started = now - timedelta(minutes=age)
        for _ in range(count):
            access = TicketAccess.objects.create(owner=owner)
            ticket = Ticket.objects.create(
                access=access,
                owner=owner,
                category="TECHNICAL",
                subject="Synthetic bounded worker fixture",
            )
            SlaCycle.objects.create(
                ticket=ticket,
                cycle_no=1,
                started_at=started,
                target_minutes=policy.targets["NORMAL"],
                calendar_policy=policy,
                due_at=workcal.add_business_minutes(calendar, started, policy.targets["NORMAL"]),
                warning_due_at=workcal.add_business_seconds(
                    calendar, started, policy.targets["NORMAL"] * 60 * policy.warning_percent // 100
                ),
            )
    with patch("support.services.timezone.now", return_value=now):
        assert [services.sweep(limit=100)["warnings"] for _ in range(4)] == [100, 100, 5, 0]
    assert TicketEvent.objects.filter(kind="SLA_WARNING").count() == 205


def test_warning_deadline_keeps_fractional_seconds_until_display():
    client, _ = student()
    admin, _ = agent()
    start = timezone.now().replace(hour=12, minute=0, second=0, microsecond=0)
    publish(
        admin,
        effective_at=(start - timedelta(hours=1)).isoformat(),
        working_weekdays=list(range(7)),
        opens_local="00:00",
        closes_local="23:59",
        warning_percent=1,
        targets={p: 1 for p in services.PRIORITIES},
    )
    with patch("support.services.timezone.now", return_value=start):
        ticket = create_ticket(client, request_human=True)
    cycle = SlaCycle.objects.get(ticket_id=ticket["id"])
    assert cycle.warning_due_at == start + timedelta(seconds=0.6)
    with patch("support.services.timezone.now", return_value=start + timedelta(seconds=0.5)):
        assert services.sweep()["warnings"] == 0
    with patch("support.services.timezone.now", return_value=start + timedelta(seconds=0.6)):
        assert services.sweep()["warnings"] == 1


@pytest.mark.django_db(transaction=True)
def test_competing_workers_and_reply_record_each_obligation_once():
    client, _ = student()
    admin, user = agent()
    publish(
        admin,
        working_weekdays=list(range(7)),
        opens_local="00:00",
        closes_local="23:59",
        targets={p: 1 for p in services.PRIORITIES},
    )
    ticket = create_ticket(client, request_human=True)
    assign(admin, user, ticket)
    due = SlaCycle.objects.get(ticket_id=ticket["id"]).due_at
    barrier = Barrier(3)

    def compete(reply):
        connections.close_all()
        try:
            barrier.wait(timeout=10)
            return agent_reply(admin, ticket) if reply else services.sweep()
        finally:
            connections.close_all()

    with patch("support.services.timezone.now", return_value=due + timedelta(seconds=1)):
        with ThreadPoolExecutor(max_workers=3) as pool:
            futures = [pool.submit(compete, reply) for reply in (False, True, False)]
            for future in futures:
                future.result(timeout=30)
    assert TicketEvent.objects.filter(ticket_id=ticket["id"], kind="SLA_BREACH").count() == 1
    assert (
        TicketEvent.objects.filter(ticket_id=ticket["id"], kind="FIRST_HUMAN_RESPONSE").count() == 1
    )
    assert TicketEvent.objects.filter(ticket_id=ticket["id"], kind="SLA_WARNING").count() <= 1


@pytest.mark.django_db(transaction=True)
def test_upgrade_binds_only_cycles_proven_by_retained_projection():
    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor

    client, _ = student()
    ticket = create_ticket(client, request_human=True)
    projection = Ticket.objects.get(pk=ticket["id"])
    original_events = list(TicketEvent.objects.filter(ticket=projection).values())
    before = [("support", "0003_supportaiday_uncertain_streak_slacycle")]
    after = [("support", "0004_cycle_calendar_and_warning_deadline")]
    executor = MigrationExecutor(connection)
    executor.migrate(before)
    try:
        old = executor.loader.project_state(before).apps.get_model("support", "SlaCycle")
        old.objects.create(
            ticket_id=projection.pk,
            cycle_no=2,
            started_at=projection.human_requested_at + timedelta(minutes=1),
            target_minutes=projection.sla_target_minutes,
            due_at=projection.sla_due_at + timedelta(minutes=1),
        )
        executor = MigrationExecutor(connection)
        executor.migrate(after)
        cycles = list(SlaCycle.objects.filter(ticket=projection).order_by("cycle_no"))
        assert cycles[0].calendar_policy_id == projection.sla_policy_id
        assert cycles[0].warning_due_at is not None
        assert cycles[1].calendar_policy_id is None and cycles[1].warning_due_at is None
        assert list(TicketEvent.objects.filter(ticket=projection).values()) == original_events
    finally:
        MigrationExecutor(connection).migrate(after)
