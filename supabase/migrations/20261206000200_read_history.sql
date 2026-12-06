-- The custom schema stays outside the PostgREST exposed-schema list.
grant usage on schema sougpt to authenticated;
grant select (id, owner, title, updated_at) on sougpt.conversations to authenticated;

create or replace function sougpt.account_can_read()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select auth.uid() is not null and not exists (
    select 1 from sougpt.profiles where id = auth.uid() and suspended
  );
$$;
revoke all on function sougpt.account_can_read() from public, anon, authenticated;
grant execute on function sougpt.account_can_read() to authenticated;

drop policy if exists sougpt_history_own on sougpt.conversations;
create policy sougpt_history_own on sougpt.conversations
  for select to authenticated
  using (owner = (select auth.uid()) and (select sougpt.account_can_read()));

create or replace function public.sougpt_list_conversations(
  page_offset integer default 0,
  search_text text default ''
)
returns table (id uuid, title text, updated_at timestamptz)
language sql stable security invoker
set search_path = ''
as $$
  select c.id, c.title, c.updated_at
  from sougpt.conversations c
  where c.owner = (select auth.uid())
    and strpos(lower(c.title), lower(left(coalesce(search_text, ''), 100))) > 0
  order by c.updated_at desc, c.id
  limit 40 offset greatest(coalesce(page_offset, 0), 0);
$$;
revoke all on function public.sougpt_list_conversations(integer, text) from public, anon, authenticated;
grant execute on function public.sougpt_list_conversations(integer, text) to authenticated;

-- Even a broad Storage policy for another bucket must not expose SouGPT files.
drop policy if exists sougpt_storage_edge_only on storage.objects;
create policy sougpt_storage_edge_only on storage.objects as restrictive
  for all to anon, authenticated
  using (bucket_id <> 'sougpt-private')
  with check (bucket_id <> 'sougpt-private');
update storage.buckets set public = false where id = 'sougpt-private';

-- Cron uses a short-lived, single-use ticket. No maintenance API key is stored.
create table if not exists sougpt.retention_ticket (
  slot integer primary key check (slot = 1),
  digest text not null,
  expires_at timestamptz not null
);
alter table sougpt.retention_ticket enable row level security;
revoke all on sougpt.retention_ticket from public, anon, authenticated;
