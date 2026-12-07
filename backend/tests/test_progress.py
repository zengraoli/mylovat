from datetime import datetime, timedelta, timezone

import pytest

from app.progress import EDIT_BASE, GENERATE_BASE, estimate_seconds, progress_at
from app.sizes import RATIO_SIZES


def test_generate_estimate_table():
    expected = {
        "1:1": (17, 22, 31),
        "3:2": (18, 24, 34),
        "2:3": (18, 24, 34),
        "4:3": (19, 24, 34),
        "3:4": (19, 24, 34),
        "16:9": (19, 25, 35),
        "9:16": (19, 25, 35),
    }
    for ratio, values in expected.items():
        width, height = RATIO_SIZES[ratio]
        actual = tuple(estimate_seconds(width, height, quality) for quality in ("low", "medium", "high"))
        assert actual == values
        assert estimate_seconds(width, height, "auto") == values[2]


def test_edit_bases_and_4k():
    for quality, base in EDIT_BASE.items():
        assert estimate_seconds(1024, 1024, quality, "edit") == base
    assert estimate_seconds(3840, 2160, "high") == 47
    assert estimate_seconds(1024, 1024, "unknown") == GENERATE_BASE["auto"]


@pytest.mark.parametrize("width,height", [(0, 100), (100, -1), (None, 100), ("bad", 100)])
def test_invalid_dimensions(width, height):
    with pytest.raises(ValueError, match="尺寸无效"):
        estimate_seconds(width, height)


def test_queued_does_not_start_progress():
    assert progress_at({"status": "queued", "started_at": None, "estimated_seconds": 22})["progress"] == 0


def test_running_progress_and_overtime_threshold():
    started = datetime(2026, 1, 1, tzinfo=timezone.utc)
    job = {"status": "running", "started_at": started.isoformat(), "estimated_seconds": 20}
    assert progress_at(job, started + timedelta(seconds=8.9))["progress"] == 44
    assert progress_at(job, started + timedelta(seconds=34.9))["overtime"] is False
    result = progress_at(job, started + timedelta(seconds=35))
    assert result["overtime"] is True
    assert result["progress"] == 99
    assert progress_at({**job, "status": "succeeded"}, started + timedelta(seconds=90))["progress"] == 100


def test_legacy_job_falls_back_to_item_created_at():
    created = datetime(2026, 1, 1, tzinfo=timezone.utc)
    job = {"status": "running", "started_at": None, "estimated_seconds": 20}
    result = progress_at(job, created + timedelta(seconds=10), created.isoformat())
    assert result["progress"] == 50
