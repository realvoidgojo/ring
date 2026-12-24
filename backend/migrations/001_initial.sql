-- Ring PostgreSQL + pgvector baseline schema (Prisma Postgres compatible).
create extension if not exists vector;

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  google_sub text unique not null,
  email text unique not null,
  display_name text,
  avatar_url text,
  onboarded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  transcript text not null,
  summary text,
  duration_seconds int,
  tags text[],
  created_at timestamptz not null default now(),
  unique(user_id, id)
);

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  description text,
  due_date date,
  priority text not null default 'medium',
  status text not null default 'todo',
  source_conversation_id uuid,
  created_at timestamptz not null default now(),
  foreign key (user_id, source_conversation_id)
    references conversations(user_id, id) on delete cascade
);

create table if not exists reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  body text,
  remind_at timestamptz not null,
  status text not null default 'pending',
  source_conversation_id uuid,
  created_at timestamptz not null default now(),
  foreign key (user_id, source_conversation_id)
    references conversations(user_id, id) on delete cascade
);

create index if not exists reminders_due
  on reminders(user_id, remind_at)
  where status = 'pending';

create table if not exists briefings (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  event_id text,
  brief_text text,
  attendees jsonb,
  created_at timestamptz not null default now()
);

create table if not exists google_tokens (
  user_id uuid primary key references users(id) on delete cascade,
  access_token text,
  refresh_token text,
  scopes text[],
  expiry timestamptz,
  enabled_calendar boolean not null default false,
  enabled_drive boolean not null default false,
  enabled_mail boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists notion_tokens (
  user_id uuid primary key references users(id) on delete cascade,
  access_token text,
  workspace_id text,
  workspace_name text,
  workspace_icon text,
  bot_id text,
  owner jsonb,
  duplicated_template_id text
);

create table if not exists pending_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  kind text not null,
  payload jsonb not null,
  expires_at timestamptz not null default now() + interval '10 minutes'
);

create index if not exists pending_expiry on pending_requests(expires_at);

create table if not exists memory_profiles (
  user_id uuid primary key references users(id) on delete cascade,
  profile jsonb not null
);

create table if not exists memory_vectors (
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('chunk', 'node')),
  id text not null,
  payload jsonb not null,
  embedding vector(768) not null,
  created_at timestamptz not null default now(),
  primary key (user_id, kind, id)
);

create or replace function match_vectors(
  owner_id uuid,
  category text,
  query_embedding vector,
  max_rows int
)
returns table(id text, payload jsonb, score double precision)
language sql stable as $$
  select
    v.id,
    v.payload,
    coalesce(1 - (v.embedding <=> query_embedding), 0)
  from memory_vectors v
  where v.user_id = owner_id
    and v.kind = category
  order by v.embedding <=> query_embedding, v.created_at desc
  limit greatest(1, least(max_rows, 100))
$$;
