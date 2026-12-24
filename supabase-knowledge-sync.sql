-- 抹茶学习空间 Phase 3 增量扩展：知识网络与学习路径云端同步（独立于阶段一 supabase.sql，不影响 matcha_records）
-- 使用前提：请先在 Supabase SQL Editor 执行根目录 supabase.sql；
-- 本脚本为可选增量扩展，仅当用户在设置页显式开启「知识网络与学习路径增量云同步」开关时访问。

create table if not exists public.matcha_knowledge_sync (
  user_id uuid primary key references auth.users (id) on delete cascade,
  version bigint not null default 1 check (version >= 1),
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  constraint matcha_knowledge_payload_object check (jsonb_typeof(payload) = 'object')
);

alter table public.matcha_knowledge_sync enable row level security;

drop policy if exists "matcha_knowledge_select_own" on public.matcha_knowledge_sync;
create policy "matcha_knowledge_select_own" on public.matcha_knowledge_sync
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "matcha_knowledge_insert_own" on public.matcha_knowledge_sync;
create policy "matcha_knowledge_insert_own" on public.matcha_knowledge_sync
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "matcha_knowledge_update_own" on public.matcha_knowledge_sync;
create policy "matcha_knowledge_update_own" on public.matcha_knowledge_sync
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.apply_matcha_knowledge(
  p_expected bigint,
  p_payload jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.matcha_knowledge_sync;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  if p_expected is null or p_expected < 0 then
    raise exception 'Invalid expected version';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid knowledge payload';
  end if;

  select * into v_row
  from public.matcha_knowledge_sync
  where user_id = v_uid
  for update;

  if not found then
    if p_expected <> 0 then
      return jsonb_build_object('applied', false, 'conflict', true, 'record', null);
    end if;
    insert into public.matcha_knowledge_sync (user_id, version, payload, updated_at)
    values (v_uid, 1, p_payload, now())
    returning * into v_row;
    return jsonb_build_object(
      'applied', true,
      'conflict', false,
      'record', jsonb_build_object('version', v_row.version, 'payload', v_row.payload, 'updated_at', v_row.updated_at)
    );
  end if;

  if v_row.version <> p_expected then
    return jsonb_build_object(
      'applied', false,
      'conflict', true,
      'record', jsonb_build_object('version', v_row.version, 'payload', v_row.payload, 'updated_at', v_row.updated_at)
    );
  end if;

  update public.matcha_knowledge_sync
  set version = v_row.version + 1,
      payload = p_payload,
      updated_at = now()
  where user_id = v_uid
  returning * into v_row;

  return jsonb_build_object(
    'applied', true,
    'conflict', false,
    'record', jsonb_build_object('version', v_row.version, 'payload', v_row.payload, 'updated_at', v_row.updated_at)
  );
end;
$$;

revoke all on function public.apply_matcha_knowledge(bigint, jsonb) from public;
grant execute on function public.apply_matcha_knowledge(bigint, jsonb) to authenticated;
