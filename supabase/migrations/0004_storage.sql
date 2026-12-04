insert into storage.buckets (id, name, public) values
  ('audio-temp','audio-temp', false),   -- raw voice notes, deleted after ASR, purged hourly
  ('quotes','quotes', false),           -- PDFs; served via signed URLs (10 min)
  ('imports','imports', false),         -- rate card photos/CSV; deleted after confirm or 24 h
  ('brand','brand', true)               -- logos only
on conflict (id) do nothing;
-- No storage.objects policies for audio-temp / quotes / imports: secret-key server client only.
create policy brand_read on storage.objects for select using (bucket_id = 'brand');
create policy brand_owner_write on storage.objects for insert to authenticated
  with check (bucket_id = 'brand' and private.has_role((storage.foldername(name))[1]::uuid, '{owner}'));
create policy brand_owner_update on storage.objects for update to authenticated   -- re-uploading logo.png (upsert)
  using (bucket_id = 'brand' and private.has_role((storage.foldername(name))[1]::uuid, '{owner}'))
  with check (bucket_id = 'brand' and private.has_role((storage.foldername(name))[1]::uuid, '{owner}'));
