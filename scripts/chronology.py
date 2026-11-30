"""Monthly signal timing. Dates without intraday provenance are end-of-day IST."""

from datetime import date, datetime, time, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


def end_of_day(day):
    return datetime.combine(date.fromisoformat(day), time.max, IST).isoformat()


def month_after(month):
    return (date.fromisoformat(month + "-01").replace(day=28) + timedelta(days=4)).strftime("%Y-%m")


def available_by(value, cutoff):
    if not value or not cutoff:
        return False
    try:
        stamp = datetime.fromisoformat(value)
        if len(value) == 10:
            stamp = datetime.fromisoformat(end_of_day(value))
        return stamp.tzinfo is not None and stamp <= datetime.fromisoformat(cutoff)
    except (TypeError, ValueError):
        return False


def decision_calendar(months, sessions, observed_sessions, as_of, first_verified_month=None,
                      timely_sessions=None):
    """Calendar sessions must be supplied from a verified, complete exchange calendar.

    Older month buckets can be researched with a calendar-date information
    bound, but have no executable date. A calendar without the month-end
    price observation does not finalize a decision.
    """
    sessions = sorted(set(sessions))
    local_as_of = datetime.fromisoformat(as_of).astimezone(IST)
    available = {s for s in observed_sessions if s <= local_as_of.date().isoformat()}
    timely = available if timely_sessions is None else available.intersection(timely_sessions)
    latest = max(available, default=None)
    as_of_month = local_as_of.strftime("%Y-%m")
    result = {}
    for month in months:
        bucket_end = (date.fromisoformat(month_after(month) + "-01") - timedelta(days=1)).isoformat()
        this_month = [s for s in sessions if s[:7] == month]
        following = [s for s in sessions if s[:7] == month_after(month)]
        last = max(this_month, default=None)
        covered = bool(first_verified_month and month >= first_verified_month and last and following)
        finalized = covered and last in timely and available_by(end_of_day(last), as_of)
        observed = max((s for s in available if s[:7] == month), default=None)
        status = "finalized" if finalized else (
            "preview" if month >= as_of_month or (latest and month >= latest[:7]) else "unverified"
        )
        cutoff = end_of_day(last) if finalized else (
            as_of if status == "preview" else end_of_day(bucket_end)
        )
        execution = min(following) if finalized else None
        assert not execution or date.fromisoformat(execution) > datetime.fromisoformat(cutoff).date()
        result[month] = {
            "signal_month": month, "observation_date": last if finalized else observed,
            "signal_date": last if finalized else None, "information_cutoff": cutoff,
            "execution_date": execution, "decision_status": status,
            "return_measurement": "execution_open_to_next_execution_open",
        }
    return result
