from fastapi import APIRouter, Depends, Response
from app.api.deps import get_current_user_id
from app.core.config import settings
from app.services.db import DatabaseService as DB

router = APIRouter()


@router.get("/usage")
def usage(response: Response, user_id=Depends(get_current_user_id)):
    response.headers["Cache-Control"] = "private, no-store"
    uid = str(user_id)
    daily = DB.query("""
        SELECT (occurred_at AT TIME ZONE 'UTC')::date::text AS day,
               category, count(*) AS calls, count(DISTINCT request_id) AS requests,
               coalesce(sum(prompt_tokens),0) AS input, coalesce(sum(completion_tokens),0) AS output,
               sum(estimated_usd)::float AS cost,
               count(*) FILTER (WHERE status=200 AND prompt_tokens IS NULL) AS missing
        FROM usage_events WHERE user_id=%s AND occurred_at >= now()-interval '366 days'
        GROUP BY 1,2 ORDER BY 1 DESC
    """, (uid,))
    recent = DB.query("""
        SELECT request_id, max(occurred_at) AS time, string_agg(DISTINCT model, ', ') AS models,
               sum(prompt_tokens) AS input, sum(completion_tokens) AS output,
               sum(estimated_usd)::float AS cost, max(status) AS status
        FROM usage_events WHERE user_id=%s AND category='chat'
        GROUP BY request_id ORDER BY time DESC LIMIT 12
    """, (uid,))
    session = DB.query("""
        WITH gaps AS (
            SELECT request_id, occurred_at,
                lag(occurred_at,1,now()) OVER (ORDER BY occurred_at DESC) - occurred_at AS gap
            FROM usage_events WHERE user_id=%s AND category='chat'
        )
        SELECT count(DISTINCT request_id) AS requests FROM gaps
        WHERE occurred_at > coalesce((SELECT max(occurred_at) FROM gaps WHERE gap > interval '30 minutes'), '-infinity')
    """, (uid,))[0]["requests"]
    limits = []
    if settings.usage_owner_id and uid == settings.usage_owner_id:
        limits = DB.query("""
            SELECT DISTINCT ON (model) model, quota, status FROM usage_events
            WHERE quota IS NOT NULL AND occurred_at > now()-interval '24 hours'
            ORDER BY model, occurred_at DESC
        """)
    vapi = DB.query("""SELECT count(*) AS n FROM conversations WHERE user_id=%s
                       AND 'vapi'=ANY(tags) AND created_at >= date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'""", (uid,))[0]["n"]
    return dict(vapi=vapi, daily=daily, recent=recent, session=session, limits=limits,
                daily_target=settings.daily_token_warning)
