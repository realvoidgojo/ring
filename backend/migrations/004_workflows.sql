-- Durable bounded workflow orchestration tables.
create table if not exists workflows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  status text not null check (
    status in (
      'queued',
      'running',
      'awaiting_approval',
      'succeeded',
      'failed',
      'cancelled',
      'expired',
      'uncertain'
    )
  ),
  goal text not null,
  plan jsonb not null,
  active_approval_id uuid references pending_requests(id) on delete set null,
  waiting_step_id text,
  error_summary text,
  lease_owner text,
  lease_expires_at timestamptz,
  cancel_requested boolean not null default false,
  expires_at timestamptz not null default now() + interval '24 hours',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists workflows_user_recent
  on workflows(user_id, created_at desc);

create table if not exists workflow_steps (
  workflow_id uuid not null references workflows(id) on delete cascade,
  step_id text not null,
  user_id uuid not null references users(id) on delete cascade,
  step_order int not null,
  action text not null,
  args jsonb not null,
  depends_on text[] not null default '{}',
  mode text not null check (mode in ('read', 'write')),
  idempotency_key text not null,
  status text not null check (
    status in (
      'pending',
      'running',
      'awaiting_approval',
      'succeeded',
      'failed',
      'skipped',
      'cancelled',
      'uncertain'
    )
  ),
  attempts int not null default 0,
  approval_id uuid references pending_requests(id) on delete set null,
  result_summary jsonb,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workflow_id, step_id)
);

create index if not exists workflow_steps_user
  on workflow_steps(user_id, workflow_id, step_order);
