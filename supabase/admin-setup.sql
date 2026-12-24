-- 관리자 지정: Authentication → Users 에서 계정을 만든 다음 실행하세요.
-- 아래 'admin@example.com' 을 방금 만든 계정의 이메일로 바꾸세요.
-- 결과에 이메일이 한 줄 나오면 성공입니다. 아무것도 안 나오면 이메일이 다른 것입니다.
insert into public.admins (user_id)
  select id from auth.users where email = 'admin@example.com'
  on conflict do nothing;
select u.email from public.admins a join auth.users u on u.id = a.user_id;
