"""
Shared paging and search for list endpoints.

List endpoints keep returning a plain JSON array (so callers that fetch every
page keep working) and report the number of matching rows in the
`X-Total-Count` header. The count runs over the same filtered statement as the
rows — same joins, same ownership clause, same search — but without ORDER BY,
OFFSET or LIMIT, so a patient or doctor is only ever told how many rows they
may see.

Search terms are always bound parameters. LIKE wildcards typed by the user are
escaped, so "%" or "_" match literally.
"""
import re
from collections.abc import Iterable, Sequence

from fastapi import Response
from sqlalchemy import ColumnElement, Select, false, func, literal, or_
from sqlalchemy.orm import Session

TOTAL_HEADER = "X-Total-Count"
_ID_TERM = re.compile(r"^#?(\d{1,18})$")


def like_pattern(text: str) -> str:
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def clean_q(q: str | None) -> str | None:
    return (q or "").strip() or None


def full_name(first, last) -> ColumnElement:
    """first_name || ' ' || last_name, so "alice syn" finds Alice Synthetic."""
    return first + literal(" ") + last


def search_clause(q: str, text_columns: Iterable, id_columns: Iterable = ()) -> ColumnElement[bool]:
    """
    Case-insensitive substring match on any text column; "#12" or "12" also
    matches an ID column exactly.
    """
    pattern = like_pattern(q)
    conditions = [c.ilike(pattern, escape="\\") for c in text_columns]
    match = _ID_TERM.match(q)
    if match:
        number = int(match.group(1))
        if number <= 2**63 - 1:
            conditions += [c == number for c in id_columns]
    return or_(*conditions) if conditions else false()


def count_rows(db: Session, stmt: Select, pk) -> int:
    """COUNT over the filtered statement (its joins and WHERE), with no ORDER BY / LIMIT."""
    counted = stmt.with_only_columns(func.count(pk), maintain_column_froms=True).order_by(None)
    return db.scalar(counted) or 0


def page_of(
    db: Session,
    stmt: Select,
    *,
    pk,
    order_by: Sequence,
    skip: int,
    limit: int,
    options: Sequence = (),
) -> tuple[list, int]:
    """One page of `stmt` in a stable order, plus the total number of matching rows."""
    total = count_rows(db, stmt, pk)
    page = stmt.options(*options).order_by(*order_by).offset(skip).limit(limit)
    return list(db.scalars(page).all()), total


def set_total(response: Response, total: int) -> None:
    response.headers[TOTAL_HEADER] = str(total)
