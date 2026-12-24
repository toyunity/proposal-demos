-- 팀 코드 입장 · 팀별 데이터 분리(RLS) · 팀별 사용량 한도
-- 쓰기는 모두 Edge Function(서버)만 한다. 브라우저는 자기 팀 행 읽기만 된다.

create schema if not exists private;

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code_hash text not null unique,          -- sha256(대문자 코드), 원문은 저장하지 않는다
  per_minute_limit int not null default 5 check (per_minute_limit > 0)
);

create table public.messages (
  id bigint generated always as identity primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index messages_team_created on public.messages (team_id, created_at desc);

-- 팀 번호는 서버가 사용자를 만들 때 app_metadata에 넣는다. 사용자는 app_metadata를 바꿀 수 없다.
alter table public.teams enable row level security;
alter table public.messages enable row level security;

create policy "own team row" on public.teams
  for select to authenticated
  using (id = ((select auth.jwt()) -> 'app_metadata' ->> 'team_id')::uuid);

create policy "own team messages" on public.messages
  for select to authenticated
  using (team_id = ((select auth.jwt()) -> 'app_metadata' ->> 'team_id')::uuid);

revoke all on public.teams from anon, authenticated;
grant select (id, name, per_minute_limit) on public.teams to authenticated;   -- code_hash는 안 보임
revoke all on public.messages from anon, authenticated;
grant select on public.messages to authenticated;

-- 사용량: 팀 × 1분 창. 브라우저에서 보이지 않는 private 스키마.
create table private.usage (
  team_id uuid not null references public.teams(id) on delete cascade,
  window_start timestamptz not null,
  used int not null,
  primary key (team_id, window_start)
);

-- 한도를 넘지 않을 때만 1 올린다. 동시에 여러 요청이 와도 행 잠금으로 정확히 한도만큼만 통과한다.
create function public.consume_quota(p_team uuid)
returns table (allowed boolean, used_now int, lim int, reset_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  w timestamptz := date_trunc('minute', now());
  l int;
  c int;
begin
  select t.per_minute_limit into l from public.teams t where t.id = p_team;
  if l is null then
    return query select false, 0, 0, w + interval '1 minute';
    return;
  end if;
  insert into private.usage as u (team_id, window_start, used) values (p_team, w, 1)
  on conflict (team_id, window_start) do update set used = u.used + 1 where u.used < l
  returning u.used into c;
  if c is null then
    return query select false, l, l, w + interval '1 minute';
  else
    return query select true, c, l, w + interval '1 minute';
  end if;
end $$;

-- 팀 코드 확인 + 반복 실패 잠금(5회 → 60초). 키는 접속 IP.
create table private.join_attempts (
  key text primary key,
  fails int not null default 0,
  locked_until timestamptz
);

create function public.try_join(p_key text, p_code_hash text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a private.join_attempts;
  t public.teams;
begin
  select * into a from private.join_attempts j where j.key = p_key for update;
  if a.locked_until is not null and a.locked_until > now() then
    return jsonb_build_object('ok', false, 'locked_until', a.locked_until);
  end if;
  if a.locked_until is not null then          -- 잠금이 풀렸으면 처음부터 센다
    delete from private.join_attempts j where j.key = p_key;
  end if;

  select * into t from public.teams x where x.code_hash = p_code_hash;
  if t.id is not null then
    delete from private.join_attempts j where j.key = p_key;
    return jsonb_build_object('ok', true, 'team_id', t.id, 'team_name', t.name);
  end if;

  insert into private.join_attempts as j (key, fails) values (p_key, 1)
  on conflict (key) do update set fails = j.fails + 1
  returning * into a;
  if a.fails >= 5 then
    update private.join_attempts j set locked_until = now() + interval '60 seconds'
    where j.key = p_key returning * into a;
  end if;
  return jsonb_build_object('ok', false, 'left', greatest(0, 5 - a.fails), 'locked_until', a.locked_until);
end $$;

-- 두 함수는 서버(service_role)만 부른다.
revoke execute on function public.consume_quota(uuid) from public, anon, authenticated;
revoke execute on function public.try_join(text, text) from public, anon, authenticated;
grant execute on function public.consume_quota(uuid) to service_role;
grant execute on function public.try_join(text, text) to service_role;

-- 시연용 팀 2개 (코드는 시연 화면에 공개)
insert into public.teams (name, code_hash) values
  ('A팀', encode(sha256('SUNRISE-24'::bytea), 'hex')),
  ('B팀', encode(sha256('RIVER-17'::bytea), 'hex'));
