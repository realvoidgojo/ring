import logging
import httpx
from app.core.config import settings

logger = logging.getLogger(__name__)

async def send_brief_email(to_email: str, subject: str, body_html: str):
    """
    Sends an email using the Brevo API.
    """
    if not settings.brevo_api_key:
        logger.error("BREVO_API_KEY is not set.")
        return False

    url = "https://api.brevo.com/v3/smtp/email"
    headers = {
        "api-key": settings.brevo_api_key,
        "Content-Type": "application/json",
        "accept": "application/json"
    }
    
    payload = {
        "sender": {"name": "Ring AI", "email": "ring@windloom.tech"},
        "to": [{"email": to_email}],
        "subject": subject,
        "htmlContent": body_html
    }

    try:
        async with httpx.AsyncClient() as client:
            response = await client.post(url, headers=headers, json=payload, timeout=10.0)
            
            if response.status_code in [201, 200, 202]:
                logger.info(f"Successfully sent briefing email to {to_email}. Brevo ID: {response.json().get('messageId')}")
                return True
            else:
                logger.error(f"Failed to send email via Brevo: {response.status_code} - {response.text}")
                return False
    except Exception as e:
        logger.error(f"Exception while sending email via Brevo: {str(e)}", exc_info=True)
        return False
