-- 0006: one-shot intake modes set by /baru and /ulang, applied to the next note.
alter table telegram_links add column if not exists next_mode text check (next_mode in ('new'));
alter table telegram_links add column if not exists next_revoiced boolean not null default false;
