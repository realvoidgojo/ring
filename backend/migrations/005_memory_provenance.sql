alter table conversations
  add column if not exists index_status text not null default 'pending',
  add column if not exists index_error text,
  add column if not exists persona_status text not null default 'pending',
  add column if not exists indexed_at timestamptz;
