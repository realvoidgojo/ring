-- A timed claim avoids holding a pooled database connection during provider I/O.
alter table drive_documents
  add column if not exists index_attempt uuid,
  add column if not exists index_started_at timestamptz;
