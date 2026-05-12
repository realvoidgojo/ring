from __future__ import annotations

from datetime import datetime, timezone

from apscheduler.schedulers.blocking import BlockingScheduler
from app.services.redis_bus import publish_notification


def dispatch_due_reminders() -> None:
    from app.services.supabase_service import SupabaseService
    now = datetime.now(timezone.utc)
    
    # Query pending reminders that are due
    res = SupabaseService.select(
        "reminders", 
        filters={"status": "pending"},
    )
    
    for reminder in res.data:
        remind_at = datetime.fromisoformat(reminder["remind_at"].replace("Z", "+00:00"))
        if remind_at <= now:
            # Mark as sent
            SupabaseService.upsert("reminders", {"id": reminder["id"], "status": "sent"})
            
            publish_notification(
                {
                    "type": "reminder",
                    "user_id": str(reminder["user_id"]),
                    "reminder_id": str(reminder["id"]),
                    "title": reminder["title"],
                    "remind_at": reminder["remind_at"],
                }
            )


def main() -> None:
    scheduler = BlockingScheduler()
    scheduler.add_job(dispatch_due_reminders, "interval", minutes=1)
    scheduler.start()


if __name__ == "__main__":
    main()

