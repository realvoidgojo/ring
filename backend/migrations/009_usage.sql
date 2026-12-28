CREATE TABLE IF NOT EXISTS usage_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 occurred_at timestamptz NOT NULL DEFAULT now(),
 request_id uuid NOT NULL,
 category text NOT NULL,
 model text NOT NULL,
 prompt_tokens integer,
 completion_tokens integer,
 estimated_usd numeric(16,9),
 quota jsonb,
 status integer NOT NULL
);
CREATE INDEX IF NOT EXISTS usage_owner_time ON usage_events(user_id,occurred_at DESC);
CREATE INDEX IF NOT EXISTS usage_quota_time ON usage_events(model,occurred_at DESC) WHERE quota IS NOT NULL;
