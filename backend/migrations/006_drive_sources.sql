-- A new OAuth grant invalidates the previous Drive namespace. Ordinary
-- access-token refreshes leave the connection ID alone.
alter table google_tokens add column if not exists drive_connection_id uuid not null default gen_random_uuid();
alter table conversations
  add column if not exists sources_enabled boolean not null default false,
  add column if not exists source_request_id uuid;
create unique index if not exists conversation_source_requests on conversations(user_id, source_request_id);

create table if not exists drive_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references google_tokens(user_id) on delete cascade,
  connection_id uuid not null,
  file_id text not null,
  name text not null,
  mime_type text not null,
  web_link text,
  modified_time timestamptz not null,
  content_hash text,
  status text not null default 'pending' check (status in ('pending','indexing','ready','failed')),
  error text,
  indexed_at timestamptz,
  staged_at timestamptz not null default now(),
  unique(user_id, connection_id, file_id),
  unique(user_id, id)
);

create table if not exists drive_chunks (
  document_id uuid not null references drive_documents(id) on delete cascade,
  chunk_number int not null check (chunk_number >= 0),
  content text not null,
  embedding vector(768) not null,
  page int,
  heading text,
  primary key(document_id, chunk_number)
);

create table if not exists conversation_sources (
  user_id uuid not null,
  conversation_id uuid not null,
  document_id uuid not null,
  position int not null,
  primary key(conversation_id, document_id),
  foreign key(user_id, conversation_id) references conversations(user_id,id) on delete cascade,
  foreign key(user_id, document_id) references drive_documents(user_id,id) on delete cascade
);
create index if not exists source_document_refs on conversation_sources(document_id);

create or replace function reset_drive_connection() returns trigger language plpgsql as $$
begin
  delete from drive_documents where user_id = old.user_id;
  new.drive_connection_id := gen_random_uuid();
  return new;
end $$;
drop trigger if exists rotate_drive_grant on google_tokens;
create trigger rotate_drive_grant before update of refresh_token on google_tokens
  for each row execute function reset_drive_connection();
drop trigger if exists disable_drive on google_tokens;
create trigger disable_drive before update of enabled_drive on google_tokens
  for each row when (old.enabled_drive and not new.enabled_drive) execute function reset_drive_connection();

create or replace function detach_drive_source() returns trigger language plpgsql as $$
begin
  delete from drive_documents d where d.id = old.document_id
    and not exists (select from conversation_sources s where s.document_id = d.id);
  update conversations c set sources_enabled = false where c.id = old.conversation_id
    and c.sources_enabled and not exists (select from conversation_sources s where s.conversation_id = c.id);
  return null;
end $$;
drop trigger if exists detach_drive_source on conversation_sources;
create trigger detach_drive_source after delete on conversation_sources
  for each row execute function detach_drive_source();
