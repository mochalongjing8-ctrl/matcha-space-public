-- 新的个人私有表。不会修改旧 questions/admins 表；在 Supabase SQL Editor 执行一次。
begin;
create table if not exists public.matcha_records (
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 id text not null check(length(id) between 1 and 180),
 version bigint not null default 1 check(version > 0),
 payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=8000000),
 updated_at timestamptz not null default now(),
 primary key(user_id,id)
);
alter table public.matcha_records enable row level security;
revoke all on public.matcha_records from anon,authenticated;
grant select on public.matcha_records to authenticated;
-- All writes go through version-checked RPC; authenticated users cannot bypass CAS.
create policy "matcha_owner_read" on public.matcha_records for select to authenticated using ((select auth.uid())=user_id);

create or replace function public.apply_matcha_record(p_id text,p_expected bigint,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare owner_id uuid := auth.uid(); current_row public.matcha_records; inserted boolean := false;
begin
 if owner_id is null then raise exception 'Authentication required' using errcode='28000'; end if;
 if p_id is null or length(p_id) not between 1 and 180 or p_expected is null or p_expected<0
    or p_payload is null or jsonb_typeof(p_payload)<>'object'
    or p_payload->>'id' is distinct from p_id or octet_length(p_payload::text)>8000000
    or jsonb_typeof(p_payload->'deleted') is distinct from 'boolean' then
  raise exception 'Invalid record';
 end if;
 if p_expected=0 then
  insert into public.matcha_records(user_id,id,payload) values(owner_id,p_id,p_payload)
  on conflict do nothing returning * into current_row;
  inserted:=found;
  if inserted then return jsonb_build_object('conflict',false,'record',jsonb_build_object('id',current_row.id,'version',current_row.version,'payload',current_row.payload)); end if;
 end if;
 select * into current_row from public.matcha_records where user_id=owner_id and id=p_id for update;
 if not found then raise exception 'Expected version has no record'; end if;
 if current_row.version<>p_expected then
  return jsonb_build_object('conflict',true,'record',jsonb_build_object('id',current_row.id,'version',current_row.version,'payload',current_row.payload));
 end if;
 update public.matcha_records set payload=p_payload,version=version+1,updated_at=now()
 where user_id=owner_id and id=p_id returning * into current_row;
 return jsonb_build_object('conflict',false,'record',jsonb_build_object('id',current_row.id,'version',current_row.version,'payload',current_row.payload));
end; $$;
revoke all on function public.apply_matcha_record(text,bigint,jsonb) from public,anon;
grant execute on function public.apply_matcha_record(text,bigint,jsonb) to authenticated;
commit;
