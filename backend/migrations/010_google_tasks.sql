-- Google Tasks two-way synchronization schema extensions.

alter table google_tokens
  add column if not exists enabled_tasks boolean not null default false,
  add column if not exists tasks_selected_list_ids text[] not null default '{}',
  add column if not exists tasks_default_list_id text,
  add column if not exists tasks_last_synced_at timestamptz,
  add column if not exists tasks_last_sync_error text;

alter table tasks
  add column if not exists google_task_id text,
  add column if not exists google_tasklist_id text,
  add column if not exists google_tasklist_title text,
  add column if not exists google_updated_at timestamptz,
  add column if not exists last_synced_at timestamptz,
  add column if not exists sync_status text not null default 'local'
    check (sync_status in ('local', 'synced', 'pending', 'failed')),
  add column if not exists source text not null default 'ring'
    check (source in ('ring', 'google')),
  add column if not exists google_etag text,
  add column if not exists sync_error text,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz;

create unique index if not exists tasks_user_google_task_unique
  on tasks(user_id, google_tasklist_id, google_task_id)
  where google_task_id is not null;

create index if not exists tasks_user_active_idx
  on tasks(user_id, status, due_date)
  where deleted_at is null;

create index if not exists tasks_user_sync_idx
  on tasks(user_id, sync_status);
