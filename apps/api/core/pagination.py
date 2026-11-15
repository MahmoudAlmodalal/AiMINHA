"""Bounded UUID cursors for owner-filtered private collections."""

from typing import Any

from django.db.models import QuerySet
from rest_framework import serializers

from core.serializers import StrictSerializer


class CursorQuerySerializer(StrictSerializer):
    cursor = serializers.UUIDField(required=False)
    page_size = serializers.IntegerField(min_value=1, max_value=100, default=100)


def cursor_page(rows: QuerySet[Any], query: Any) -> tuple[list[Any], str | None]:
    params = CursorQuerySerializer(data=query)
    params.is_valid(raise_exception=True)
    data = params.validated_data
    if "cursor" in data:
        rows = rows.filter(pk__gt=data["cursor"])
    size = data["page_size"]
    values = list(rows.order_by("pk")[: size + 1])
    return values[:size], str(values[size - 1].pk) if len(values) > size else None
