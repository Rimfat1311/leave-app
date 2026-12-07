import pytest
from datetime import date
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock
from app.services.leave_service import calculate_working_days


@pytest.mark.asyncio
async def test_calculate_working_days_standard_week():
    # Mock db session
    mock_db = AsyncMock()
    mock_result = MagicMock()
    mock_result.fetchall.return_value = []
    mock_db.execute.return_value = mock_result

    # Monday 2026-11-02 to Friday 2026-11-06 (5 weekdays)
    start = date(2026, 11, 2)
    end = date(2026, 11, 6)

    days = await calculate_working_days(mock_db, start, end)
    assert days == Decimal("5.0")


@pytest.mark.asyncio
async def test_calculate_working_days_spanning_weekend():
    mock_db = AsyncMock()
    mock_result = MagicMock()
    mock_result.fetchall.return_value = []
    mock_db.execute.return_value = mock_result

    # Friday 2026-11-06 to Monday 2026-11-09 (Friday + Monday = 2 working days)
    start = date(2026, 11, 6)
    end = date(2026, 11, 9)

    days = await calculate_working_days(mock_db, start, end)
    assert days == Decimal("2.0")


@pytest.mark.asyncio
async def test_calculate_working_days_with_public_holiday():
    mock_db = AsyncMock()
    mock_result = MagicMock()
    # Wednesday 2026-11-04 is a public holiday
    mock_result.fetchall.return_value = [(date(2026, 11, 4),)]
    mock_db.execute.return_value = mock_result

    start = date(2026, 11, 2)
    end = date(2026, 11, 6)

    days = await calculate_working_days(mock_db, start, end)
    # 5 weekdays minus 1 public holiday = 4 working days
    assert days == Decimal("4.0")

