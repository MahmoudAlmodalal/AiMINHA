"""Business-hours arithmetic: weekends, holidays, working windows and DST."""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from support.calendar import (
    CalendarError,
    WorkingCalendar,
    add_business_minutes,
    add_business_seconds,
    business_minutes,
    business_seconds,
    calendar_from_policy,
)

HEBRON = ZoneInfo("Asia/Hebron")
# Sunday=6, Monday=0 .. Thursday=3 (Friday=4 and Saturday=5 are closed).
WEEKDAYS = (6, 0, 1, 2, 3)


def calendar(holidays=()):
    return WorkingCalendar(
        timezone="Asia/Hebron",
        working_weekdays=WEEKDAYS,
        opens_local=time(9, 0),
        closes_local=time(17, 0),
        holidays=frozenset(holidays),
    )


def local(*args):
    return datetime(*args, tzinfo=HEBRON)


def test_working_day_measures_only_the_open_window():
    value = business_minutes(calendar(), local(2026, 10, 20, 9, 0), local(2026, 10, 20, 17, 0))
    assert value == 480


def test_night_and_early_morning_contribute_nothing():
    value = business_minutes(calendar(), local(2026, 10, 20, 17, 0), local(2026, 10, 21, 9, 0))
    assert value == 0


def test_friday_and_saturday_are_closed():
    value = business_minutes(calendar(), local(2026, 10, 23, 9, 0), local(2026, 10, 25, 9, 0))
    assert value == 0


def test_a_request_after_closing_rolls_to_the_next_working_morning():
    due = add_business_minutes(calendar(), local(2026, 10, 22, 16, 0), 240)
    # Thursday closes at 17:00, Friday and Saturday are closed, Sunday opens at 09:00.
    assert due == local(2026, 10, 25, 12, 0)


def test_a_holiday_inside_the_interval_is_skipped():
    value = business_minutes(
        calendar(holidays=[date(2026, 10, 21)]),
        local(2026, 10, 19, 9, 0),
        local(2026, 10, 22, 9, 0),
    )
    # Monday and Tuesday count; Wednesday is a public holiday; Thursday is not reached.
    assert value == 960


def test_several_working_days_accumulate():
    value = business_minutes(calendar(), local(2026, 10, 19, 9, 0), local(2026, 10, 22, 9, 0))
    # Sunday, Monday and Tuesday: three full working days.
    assert value == 1440


def test_spring_forward_keeps_the_local_window_and_shifts_the_utc_instant():
    # Thursday 2026-03-26 is a working day before the Saturday night transition.
    start = local(2026, 3, 26, 16, 0)
    due = add_business_minutes(calendar(), start, 240)
    assert due.astimezone(HEBRON).date() == date(2026, 3, 29)
    assert due.astimezone(HEBRON).hour == 12
    # Sunday 2026-03-29 already runs on UTC+03:00.
    assert due.utcoffset() == timedelta(hours=3)
    assert due.astimezone(ZoneInfo("UTC")).hour == 9
    assert business_minutes(calendar(), start, due) == 240
    assert business_seconds(calendar(), start, due) == 240 * 60


def test_autumn_back_keeps_the_local_window_and_shifts_the_utc_instant():
    # Thursday 2026-10-22 is a working day before the Saturday night transition.
    start = local(2026, 10, 22, 16, 0)
    due = add_business_minutes(calendar(), start, 240)
    assert due.astimezone(HEBRON).date() == date(2026, 10, 25)
    assert due.astimezone(HEBRON).hour == 12
    # Sunday 2026-10-25 already runs on UTC+02:00.
    assert due.utcoffset() == timedelta(hours=2)
    assert due.astimezone(ZoneInfo("UTC")).hour == 10
    assert business_minutes(calendar(), start, due) == 240
    assert business_seconds(calendar(), start, due) == 240 * 60


def test_one_business_minute_added_at_seconds_boundary_keeps_seconds():
    # One business minute added at 16:59:30 lands at 09:00:30 next morning, not 09:01
    start = local(2026, 10, 19, 16, 59, 30)
    due = add_business_minutes(calendar(), start, 1)
    assert due == local(2026, 10, 20, 9, 0, 30)
    assert add_business_seconds(calendar(), start, 60) == due
    assert business_seconds(calendar(), start, due) == 60
    assert business_minutes(calendar(), start, due) == 1


def test_overnight_window_crossing_transition_produces_consistent_duration():
    # An overnight window from 00:00 to 06:00 that permits operations across the transition
    overnight_calendar = WorkingCalendar(
        timezone="Asia/Hebron",
        working_weekdays=(0, 1, 2, 3, 4, 5, 6),
        opens_local=time(0, 0),
        closes_local=time(6, 0),
        holidays=frozenset(),
    )
    # Spring transition: Saturday 2026-03-28 (02:00 -> 03:00)
    start_spring = local(2026, 3, 28, 0, 0)
    end_spring = local(2026, 3, 28, 6, 0)
    elapsed_spring = business_seconds(overnight_calendar, start_spring, end_spring)

    # Autumn transition: Saturday 2026-10-24 (02:00 -> 02:00)
    start_autumn = local(2026, 10, 24, 0, 0)
    end_autumn = local(2026, 10, 24, 6, 0)
    elapsed_autumn = business_seconds(overnight_calendar, start_autumn, end_autumn)

    # Standard non-transition overnight
    start_normal = local(2026, 5, 2, 0, 0)
    end_normal = local(2026, 5, 2, 6, 0)
    elapsed_normal = business_seconds(overnight_calendar, start_normal, end_normal)

    # All produce exact and consistent duration (6 working hours = 21600 seconds = 360 minutes)
    assert elapsed_spring == elapsed_autumn == elapsed_normal == 21600
    assert business_minutes(overnight_calendar, start_spring, end_spring) == 360
    assert business_minutes(overnight_calendar, start_autumn, end_autumn) == 360

    # Adding minutes across the overnight window lands on the exact expected time
    due_spring = add_business_minutes(overnight_calendar, start_spring, 360)
    assert due_spring == end_spring
    due_autumn = add_business_minutes(overnight_calendar, start_autumn, 360)
    assert due_autumn == end_autumn

    # Consistent duration holds whether timestamps are supplied in local time or UTC
    start_spring_utc = start_spring.astimezone(ZoneInfo("UTC"))
    end_spring_utc = end_spring.astimezone(ZoneInfo("UTC"))
    assert business_seconds(overnight_calendar, start_spring_utc, end_spring_utc) == 21600
    assert add_business_minutes(overnight_calendar, start_spring_utc, 360) == end_spring


def test_the_same_local_deadline_maps_to_different_instants_across_transitions():
    spring = add_business_minutes(calendar(), local(2026, 3, 26, 16, 0), 240)
    autumn = add_business_minutes(calendar(), local(2026, 10, 22, 16, 0), 240)
    assert spring.astimezone(HEBRON).hour == autumn.astimezone(HEBRON).hour == 12
    assert spring != autumn
    assert spring.utcoffset() != autumn.utcoffset()


def test_the_working_day_length_is_stable_across_a_transition():
    spring = business_minutes(calendar(), local(2026, 3, 29, 0, 0), local(2026, 3, 30, 0, 0))
    autumn = business_minutes(calendar(), local(2026, 10, 25, 0, 0), local(2026, 10, 26, 0, 0))
    assert spring == autumn == 480


def test_elapsed_and_added_business_minutes_are_inverses():
    start = local(2026, 10, 19, 11, 15)
    for minutes in (1, 60, 240, 1440, 2880):
        due = add_business_minutes(calendar(), start, minutes)
        assert business_minutes(calendar(), start, due) == minutes


def test_adding_zero_minutes_returns_the_same_instant():
    start = local(2026, 10, 19, 11, 15)
    assert add_business_minutes(calendar(), start, 0) == start


def test_naive_timestamps_are_refused():
    with pytest.raises(CalendarError):
        business_minutes(calendar(), datetime(2026, 10, 19, 9, 0), local(2026, 10, 19, 17, 0))


def test_a_closed_calendar_is_refused():
    empty = WorkingCalendar(
        timezone="Asia/Hebron",
        working_weekdays=(),
        opens_local=time(9, 0),
        closes_local=time(17, 0),
        holidays=frozenset(),
    )
    with pytest.raises(CalendarError):
        add_business_minutes(empty, local(2026, 10, 19, 9, 0), 60)


def test_a_policy_projection_builds_the_same_calendar():
    class Policy:
        timezone = "Asia/Hebron"
        working_weekdays = [6, 0, 1, 2, 3]
        opens_local = "09:00"
        closes_local = "17:00"
        holidays = ["2026-10-21"]

    built = calendar_from_policy(Policy())
    assert built.working_weekdays == tuple(sorted(WEEKDAYS))
    assert business_minutes(built, local(2026, 10, 19, 9, 0), local(2026, 10, 22, 9, 0)) == 960


def test_spring_forward_exact_seconds_arithmetic_across_transition():
    # Thursday 2026-03-26 16:59:30 is 30 seconds before closing.
    # 60 seconds of business time rolls 30s into Thursday, skips Fri/Sat,
    # resumes Sunday 09:00:00+03:00.
    start = local(2026, 3, 26, 16, 59, 30)
    due = add_business_seconds(calendar(), start, 60)
    assert due.astimezone(HEBRON).date() == date(2026, 3, 29)
    assert due.astimezone(HEBRON).hour == 9
    assert due.astimezone(HEBRON).minute == 0
    assert due.astimezone(HEBRON).second == 30
    assert due.utcoffset() == timedelta(hours=3)
    assert business_seconds(calendar(), start, due) == 60


def test_autumn_back_exact_seconds_arithmetic_across_transition():
    # Thursday 2026-10-22 16:59:30 is 30 seconds before closing.
    # 60 seconds of business time rolls 30s into Thursday, skips Fri/Sat,
    # resumes Sunday 09:00:00+02:00.
    start = local(2026, 10, 22, 16, 59, 30)
    due = add_business_seconds(calendar(), start, 60)
    assert due.astimezone(HEBRON).date() == date(2026, 10, 25)
    assert due.astimezone(HEBRON).hour == 9
    assert due.astimezone(HEBRON).minute == 0
    assert due.astimezone(HEBRON).second == 30
    assert due.utcoffset() == timedelta(hours=2)
    assert business_seconds(calendar(), start, due) == 60


def test_dst_spring_and_autumn_seconds_roundtrip_inverses():
    cal = calendar()
    spring_start = local(2026, 3, 26, 16, 30, 45)
    autumn_start = local(2026, 10, 22, 16, 30, 45)
    for seconds in (1, 15, 30, 60, 1800, 3600, 7200, 14400, 28800):
        spring_due = add_business_seconds(cal, spring_start, seconds)
        assert business_seconds(cal, spring_start, spring_due) == seconds
        autumn_due = add_business_seconds(cal, autumn_start, seconds)
        assert business_seconds(cal, autumn_start, autumn_due) == seconds


def test_add_business_seconds_naive_refused():
    with pytest.raises(CalendarError):
        add_business_seconds(calendar(), datetime(2026, 10, 19, 9, 0), 60)
