-- Existing chat titles and unconfigured quotas retain their current behavior.
alter table sougpt.profiles
  drop constraint if exists profiles_role_check,
  add constraint profiles_role_check check (role in ('owner', 'admin', 'user')),
  add column if not exists request_override integer check (request_override >= 0),
  add column if not exists token_override bigint check (token_override >= 0),
  add column if not exists quota_reset_at timestamptz;
create unique index if not exists profiles_single_owner_idx
  on sougpt.profiles(role) where role = 'owner';

alter table sougpt.plans
  add column if not exists unlimited_requests boolean not null default false;
alter table sougpt.conversations
  add column if not exists title_state text not null default 'existing'
    check (title_state in ('existing', 'pending', 'generated', 'manual')),
  add column if not exists title_attempts integer not null default 0,
  add column if not exists title_claimed_at timestamptz;
alter table sougpt.messages
  add column if not exists reasoning_summary text,
  add column if not exists reasoning_ms integer;

insert into sougpt.providers(id, label) values
  ('groq', 'Groq'), ('openrouter', 'OpenRouter'), ('compatible', 'OpenAI compatible')
on conflict (id) do nothing;

alter table sougpt.models
  add column if not exists description text not null default '',
  add column if not exists base_url text,
  add column if not exists credential_id uuid,
  add column if not exists system_prompt text not null default 'You are {{model_name}}, a SouGPT assistant.',
  add column if not exists generation_parameters jsonb not null default '{}',
  add column if not exists max_output_tokens integer check (max_output_tokens > 0),
  add column if not exists context_window integer check (context_window > 0),
  add column if not exists reasoning_mode text not null default 'legacy'
    check (reasoning_mode in ('legacy', 'off', 'summary', 'bangunweb', 'effort')),
  add column if not exists include_usage boolean not null default true;

-- Supabase provides Vault. Community PostgreSQL installations can still use
-- existing server-side credentials when the extension is unavailable.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    create extension if not exists supabase_vault;
    revoke all on all tables in schema vault from public, anon, authenticated;
    revoke execute on all functions in schema vault from public, anon, authenticated;
  end if;
end
$$;

create table if not exists sougpt.prompt_versions (
  id bigint generated always as identity primary key,
  model text not null references sougpt.models(id) on delete cascade,
  content text not null,
  actor uuid,
  created_at timestamptz not null default now()
);
create index if not exists prompt_versions_model_idx on sougpt.prompt_versions(model, id desc);
alter table sougpt.prompt_versions enable row level security;
revoke all on sougpt.prompt_versions from public, anon, authenticated;
insert into sougpt.prompt_versions(model, content)
select id, system_prompt from sougpt.models m
where not exists (select 1 from sougpt.prompt_versions v where v.model = m.id);

create index if not exists usage_events_created_at_idx on sougpt.usage_events(created_at desc);
