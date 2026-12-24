-- 입장 잠금 보강: 맞는 코드를 넣어도 실패 횟수가 줄지 않는다. 실패 기록은 10분이 지나야 사라진다.
-- 첫 요청이 동시에 여러 개 와도 행을 먼저 만들고 잠가서 한 줄로 세운다.
alter table private.join_attempts add column window_start timestamptz not null default now();

create or replace function public.try_join(p_key text, p_code_hash text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a private.join_attempts;
  t public.teams;
begin
  insert into private.join_attempts as j (key) values (p_key) on conflict (key) do nothing;
  select * into a from private.join_attempts j where j.key = p_key for update;

  if a.locked_until > now() then
    return jsonb_build_object('ok', false, 'locked_until', a.locked_until);
  end if;
  if a.window_start < now() - interval '10 minutes' then
    update private.join_attempts j set fails = 0, window_start = now(), locked_until = null
    where j.key = p_key returning * into a;
  end if;

  select * into t from public.teams x where x.code_hash = p_code_hash;
  if t.id is not null then
    return jsonb_build_object('ok', true, 'team_id', t.id, 'team_name', t.name);
  end if;

  update private.join_attempts j
     set fails = j.fails + 1,
         locked_until = case when j.fails + 1 >= 5 then now() + interval '60 seconds' end
   where j.key = p_key
  returning * into a;
  return jsonb_build_object('ok', false, 'left', greatest(0, 5 - a.fails), 'locked_until', a.locked_until);
end $$;

revoke execute on function public.try_join(text, text) from public, anon, authenticated;
grant execute on function public.try_join(text, text) to service_role;

-- 팀마다 예시 대화 한 쌍. 다른 팀 코드로 들어가면 이 행이 실제로 있다는 걸 볼 수 있다.
-- 화면은 id 순서로 보여 주므로 질문 → 답 순서로 한 줄씩 넣는다.
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'user', '팀 이름은 언제 정하면 좋을까요?' from public.teams where name = 'A팀';
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'assistant', '첫 고객 다섯 명을 만난 뒤에 정해도 늦지 않아요. 고객이 문제를 설명할 때 쓰는 말에서 이름 후보를 찾아보세요.' from public.teams where name = 'A팀';
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'user', '팀원끼리 역할은 어떻게 나눌까요?' from public.teams where name = 'B팀';
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'assistant', '이번 달 목표 하나를 정하고, 그 목표에 필요한 일을 셋으로 나눠 한 사람씩 맡아 보세요. 겹치는 일은 주마다 한 번 맞춰 보세요.' from public.teams where name = 'B팀';
