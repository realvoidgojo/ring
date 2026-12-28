-- Durable multi-turn action state, idempotent execution, and receipts per conversation.
create table if not exists conversation_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  conversation_id uuid not null,
  action text not null,
  status text not null check (
    status in (
      'drafting',
      'awaiting_fields',
      'awaiting_confirmation',
      'executing',
      'succeeded',
      'failed',
      'cancelled'
    )
  ),
  args jsonb not null default '{}'::jsonb,
  missing_fields text[] not null default '{}',
  citations jsonb not null default '[]'::jsonb,
  target text,
  idempotency_key uuid not null default gen_random_uuid(),
  provider_result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (user_id, conversation_id) references conversations(user_id, id) on delete cascade
);

create index if not exists conversation_actions_lookup
  on conversation_actions(user_id, conversation_id, updated_at desc);
