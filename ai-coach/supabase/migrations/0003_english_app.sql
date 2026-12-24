-- 시연 앱 화면을 영어로 바꾸면서 팀 이름과 예시 대화도 영어로 맞춘다.
update public.teams set name = 'Sunrise' where name = 'A팀';
update public.teams set name = 'River' where name = 'B팀';

delete from public.messages where user_id = '00000000-0000-0000-0000-000000000000';

-- 화면은 id 순서로 보여 주므로 질문 → 답 순서로 한 줄씩 넣는다.
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'user', 'When should we pick our team name?' from public.teams where name = 'Sunrise';
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'assistant', 'After you meet your first five customers. Listen to the words they use to describe the problem and pick a name from those.' from public.teams where name = 'Sunrise';
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'user', 'How should we split roles in the team?' from public.teams where name = 'River';
insert into public.messages (team_id, user_id, role, content)
  select id, '00000000-0000-0000-0000-000000000000', 'assistant', 'Pick one goal for this month and break it into three jobs, one owner each. Check the overlaps once a week.' from public.teams where name = 'River';
