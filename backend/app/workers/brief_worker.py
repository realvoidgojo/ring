import asyncio
import logging
from apscheduler.schedulers.blocking import BlockingScheduler
from app.services.prebrief_service import process_upcoming_briefs

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

def job_wrapper():
    """Wrapper to run async function in a synchronous scheduler job."""
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    try:
        loop.run_until_complete(process_upcoming_briefs())
    finally:
        loop.close()

def main():
    logger.info("Brief worker started. Polling calendar every 2 minutes.")
    scheduler = BlockingScheduler()
    # Poll every 2 minutes to check for upcoming 10-min briefs
    scheduler.add_job(job_wrapper, "interval", minutes=2)
    
    try:
        scheduler.start()
    except (KeyboardInterrupt, SystemExit):
        pass

if __name__ == "__main__":
    main()
