-- 시연 앱 화면을 한국어로 되돌리면서 예시 대화도 한국어로 맞춘다. 팀 이름은 입장 코드와 맞춰 Sunrise, River로 둔다.
delete from public.messages where user_id = '00000000-0000-0000-0000-000000000000';

-- 화면은 id 순서로 보여 주므로 질문 → 답 순서로 한 줄씩 넣는다.
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'user', '팀 이름은 언제 정하면 좋을까요?' from public.teams where name = 'Sunrise';
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'assistant', '첫 고객 다섯 명을 만난 뒤에 정해도 늦지 않아요. 고객이 문제를 설명할 때 쓰는 말에서 이름 후보를 찾아보세요.' from public.teams where name = 'Sunrise';
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'user', '팀원끼리 역할은 어떻게 나눌까요?' from public.teams where name = 'River';
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'assistant', '이번 달 목표 하나를 정하고, 그 목표에 필요한 일을 셋으로 나눠 한 사람씩 맡아 보세요. 겹치는 일은 주마다 한 번 맞춰 보세요.' from public.teams where name = 'River';
