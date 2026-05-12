import datetime
from datetime import datetime as dt_class
from zoneinfo import ZoneInfo
import logging

logger = logging.getLogger(__name__)

def get_internet_ist_time():
    """
    Returns the current Indian Standard Time (IST) using the zoneinfo library.
    This works regardless of whether the server is set to UTC or any other zone.
    """
    try:
        # Using ZoneInfo as requested by the user.
        # This relies on the system clock but correctly handles the Asia/Kolkata timezone offset.
        ist_time = dt_class.now(ZoneInfo("Asia/Kolkata"))
        logger.info(f"Current IST time (ZoneInfo): {ist_time}")
        return ist_time
    except Exception as e:
        logger.error(f"Error getting IST time with ZoneInfo: {e}")
        # Fallback to a simple manual offset if ZoneInfo fails
        from datetime import timezone, timedelta
        return dt_class.now(timezone(timedelta(hours=5, minutes=30)))
