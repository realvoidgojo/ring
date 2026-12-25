alter table conversations
  add column if not exists messages jsonb,
  add column if not exists updated_at timestamptz not null default now();
