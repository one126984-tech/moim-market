-- ════════════════════════════════════════════════════════════════
-- 모임마켓 저장 기능 설치 (Supabase → SQL Editor 에 전체를 붙여넣고 Run)
-- 여러 번 실행해도 저장된 신청은 지워지지 않습니다.
-- ════════════════════════════════════════════════════════════════

-- 한국 날짜
create or replace function public.kr_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Seoul')::date $$;

-- 1) 관리자 명단: 여기에 있는 계정만 신청 내용을 볼 수 있습니다
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;

-- 2) 신청
create table if not exists public.applications (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  kind        text not null check (kind in ('meet','interest','suggest','lead','partner','open')),
  event_key   text,
  topic       text,
  name        text not null,
  phone       text not null,
  born        int,
  age_group   text,
  gender      text,
  region      text,
  slot        text,
  avoid       text,
  job         text,
  free_time   text,
  shop        jsonb,
  status      text not null default '접수' check (status in ('접수','확인','입금','완료','취소')),
  meet_date   date,
  closed_on   date,
  memo        text,
  agreed_at   timestamptz not null default now(),
  delete_after date
);
-- 예전 파일로 설치한 경우에도 새 칸을 더합니다
alter table public.applications add column if not exists region text;
alter table public.applications add column if not exists avoid text;   -- 예전 화면에서 쓰던 칸
alter table public.applications add column if not exists place text;   -- 원하는 장소
create index if not exists applications_phone_idx on public.applications (phone, created_at);
create index if not exists applications_event_idx on public.applications (event_key) where kind = 'meet';

-- 모임개설 신청(open)을 받기 전에 설치한 경우
alter table public.applications drop constraint if exists applications_kind_check;
alter table public.applications add constraint applications_kind_check check (kind in ('meet','interest','suggest','lead','partner','open'));

-- 보관 기간: 개인정보처리방침 3번과 같습니다
create or replace function public.set_delete_after() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status in ('완료','취소') then
    new.closed_on := coalesce(new.closed_on, public.kr_today());
  else
    new.closed_on := null;
  end if;
  new.delete_after := case
    when new.kind in ('interest','suggest') then (new.created_at at time zone 'Asia/Seoul')::date + interval '6 months'
    when new.closed_on is not null          then new.closed_on + 30
    when new.kind = 'partner'               then null                       -- 제휴 중에는 보관
    when new.meet_date is not null          then new.meet_date + 30
    else (new.created_at at time zone 'Asia/Seoul')::date + interval '6 months'
  end;
  return new;
end $$;
drop trigger if exists applications_delete_after on public.applications;
create trigger applications_delete_after before insert or update on public.applications
  for each row execute function public.set_delete_after();

-- 3) 입금·환불 기록 (5년 보관, 신청이 지워져도 남습니다)
create table if not exists public.payments (
  id             uuid primary key default gen_random_uuid(),
  application_id uuid references public.applications(id) on delete set null,
  topic          text,
  payer          text not null,
  amount         int  not null check (amount > 0),
  paid_on        date not null,
  refund_amount  int check (refund_amount > 0 and refund_amount <= amount),
  refunded_on    date
);
create index if not exists payments_application_idx on public.payments (application_id);

create or replace function public.sync_payment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.applications set status = '입금' where id = new.application_id;
  elsif new.refunded_on is not null and old.refunded_on is null then
    update public.applications set status = '취소' where id = new.application_id;
  end if;
  return new;
end $$;
drop trigger if exists payments_sync on public.payments;
create trigger payments_sync after insert or update on public.payments
  for each row execute function public.sync_payment();

-- 4) 새 신청 알림 주소 (관리자 화면에서 적습니다)
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  alert_topic text check (alert_topic is null or alert_topic ~ '^[A-Za-z0-9_-]{12,64}$')
);
insert into public.settings (id) values (1) on conflict do nothing;

-- 5) 권한: 방문자는 표를 직접 읽거나 쓸 수 없고, 관리자만 볼 수 있습니다
alter table public.admins       enable row level security;
alter table public.applications enable row level security;
alter table public.payments     enable row level security;
alter table public.settings     enable row level security;
revoke all on public.admins, public.applications, public.payments, public.settings from public, anon, authenticated;
grant select, update, delete         on public.applications to authenticated;
grant select, insert, update, delete on public.payments     to authenticated;
grant select, update                 on public.settings     to authenticated;

drop policy if exists admin_only on public.applications;
create policy admin_only on public.applications for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists admin_only on public.payments;
create policy admin_only on public.payments for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists admin_only on public.settings;
create policy admin_only on public.settings for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- 6) 신청 넣기: 방문자가 쓸 수 있는 유일한 쓰기 통로입니다
create or replace function public.submit_application(p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  k  text := p->>'kind';
  nm text := btrim(coalesce(p->>'name', ''));
  ph text := regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g');
  bn int  := nullif(substring(coalesce(p->>'born', '') from '^\d{4}'), '')::int;
  yr int  := extract(year from public.kr_today());
  pn text := coalesce(p->>'pin', '');
  nid uuid;
begin
  if k is null or k not in ('meet','interest','suggest','lead','partner','open') then raise exception 'invalid'; end if;
  if length(p::text) > 3000 then raise exception 'invalid'; end if;
  if (p->>'agree') is distinct from 'true' then raise exception 'invalid'; end if;
  if nm = '' or length(nm) > 20 or ph !~ '^0\d{8,10}$' then raise exception 'invalid'; end if;
  if bn is not null and (bn < 1920 or bn > yr - 19) then raise exception 'invalid'; end if;
  if k = 'meet' and (bn is null or coalesce(p->>'gender','') not in ('남자','여자')
      or coalesce(p->>'event_key','') = '' or (p->>'rules') is distinct from 'true') then raise exception 'invalid'; end if;
  if pn <> '' and pn !~ '^\d{4}$' then raise exception 'invalid'; end if;
  if k = 'partner' and (btrim(coalesce(p->>'shop','')) = '' or btrim(coalesce(p->>'area','')) = '') then raise exception 'invalid'; end if;

  if k = 'open' and (btrim(coalesce(p->>'topic','')) = '' or btrim(coalesce(p->>'descr','')) = '' or btrim(coalesce(p->>'region','')) = ''
      or (p->>'rules') is distinct from 'true') then raise exception 'invalid'; end if;

  -- 장난 신청 막기: 넘으면 화면이 문자 신청으로 안내합니다
  if (select count(*) from public.applications where phone = ph and created_at > now() - interval '1 day') >= 5
    or (select count(*) from public.applications where created_at > now() - interval '1 day') >= 200
  then raise exception 'limit'; end if;

  insert into public.applications
    (kind, event_key, topic, name, phone, born, age_group, gender, region, slot, avoid, place, job, free_time, shop)
  values (k,
    case when k = 'meet' then left(p->>'event_key', 40) end,
    left(p->>'topic', 80), nm, ph, bn, left(p->>'age', 20),
    case when k = 'meet' then p->>'gender' end,
    left(p->>'region', 30), left(p->>'slot', 120), left(p->>'avoid', 60), left(p->>'place', 20),
    left(p->>'job', 40), left(p->>'when', 60),
    case when k = 'partner' then jsonb_build_object(
      '매장', left(p->>'shop', 60), '주소', left(p->>'area', 80), '방 크기', left(p->>'room', 60),
      '방 요금', left(p->>'fee', 60), '유리창', left(p->>'window', 10))
    when k = 'open' then jsonb_build_object(
      '소개', left(p->>'descr', 200), '나눌 이야기', left(p->>'talk', 300), '함께할 연령대', left(p->>'target', 20),
      '생각해 둔 장소', left(p->>'spot', 60), '경험', left(p->>'career', 200)) end)
  returning id into nid;
  if pn <> '' then
    insert into public.application_pins values (nid, extensions.crypt(pn, extensions.gen_salt('bf', 8)));
  end if;

  -- 휴대전화 알림: 이름과 번호는 보내지 않습니다. 알림이 실패해도 신청은 저장됩니다
  perform public.send_alert(case when k = 'open' then '모임개설 신청이 들어왔습니다. 관리자 화면을 확인하세요.' else '새 신청이 들어왔습니다. 관리자 화면을 확인하세요.' end);
  return 'ok';
end $$;

-- 7) 모집 인원: 운영자가 '확인'한 신청만 세고, 3명부터 숫자만 내보냅니다
create or replace function public.seat_counts()
returns table (event_key text, gender text, applied int, paid int)
language sql stable security definer set search_path = '' as $$
  select a.event_key, a.gender, count(*)::int, (count(*) filter (where a.status = '입금'))::int
  from public.applications a
  where a.kind = 'meet' and a.status in ('확인','입금')
    and a.event_key in (select b.event_key from public.applications b
      where b.kind = 'meet' and b.status in ('확인','입금') group by b.event_key having count(*) >= 3)
  group by a.event_key, a.gender
$$;

-- 8) 보관 기간이 지난 정보 삭제 (관리자 화면을 열 때마다 실행됩니다)
create or replace function public.purge_expired() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  delete from public.applications where delete_after < public.kr_today();
  get diagnostics n = row_count;
  delete from public.payments where greatest(paid_on, refunded_on) < public.kr_today() - interval '5 years';
  return n;
end $$;

revoke all on function public.is_admin(), public.submit_application(jsonb), public.seat_counts(),
  public.purge_expired(), public.kr_today(), public.set_delete_after(), public.sync_payment() from public, anon, authenticated;
grant execute on function public.submit_application(jsonb), public.seat_counts() to anon, authenticated;
grant execute on function public.is_admin(), public.purge_expired(), public.kr_today() to authenticated;

-- 9) 알림 보내기 기능 (설치되지 않아도 신청 저장은 됩니다)
do $$ begin create extension if not exists pg_net; exception when others then raise notice 'pg_net 없음: 알림만 쓰지 못합니다'; end $$;

-- 10) 나의 신청: 전화번호와 확인용 숫자 4자리로 본인 신청을 보고, 바꾸고, 취소합니다
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

alter table public.applications add column if not exists self_note text;         -- 본인이 한 일: '본인이 변경함' 등
alter table public.applications add column if not exists self_at timestamptz;

-- 숫자 4자리는 알아볼 수 없게 바꿔서 따로 둡니다. 관리자 화면에서도 볼 수 없습니다
create table if not exists public.application_pins (
  application_id uuid primary key references public.applications(id) on delete cascade,
  pin_hash text not null
);
-- 틀린 횟수. 전화번호는 알아볼 수 없게 바꿔 적고 하루 뒤 지웁니다
create table if not exists public.pin_failures (
  phone_hash text not null,
  failed_at  timestamptz not null default now()
);
create index if not exists pin_failures_idx on public.pin_failures (phone_hash, failed_at);
alter table public.application_pins enable row level security;
alter table public.pin_failures     enable row level security;
revoke all on public.application_pins, public.pin_failures from public, anon, authenticated;

create or replace function public.send_alert(msg text) returns void
language plpgsql security definer set search_path = '' as $$
declare tp text;
begin
  select alert_topic into tp from public.settings where id = 1;
  if tp is not null then
    perform net.http_post(url := 'https://ntfy.sh/',
      body := jsonb_build_object('topic', tp, 'title', '모임마켓', 'message', msg));
  end if;
exception when others then null;
end $$;

-- 맞으면 'ok', 틀리면 'wrong', 여러 번 틀리면 'locked' (30분에 5번, 하루에 10번까지)
create or replace function public.check_pin(ph text, pin text) returns text
language plpgsql security definer set search_path = '' as $$
declare h text := encode(extensions.digest('moim' || ph, 'sha256'), 'hex');
begin
  perform pg_advisory_xact_lock(hashtext(h));
  delete from public.pin_failures where failed_at < now() - interval '1 day';
  if (select count(*) from public.pin_failures where phone_hash = h and failed_at > now() - interval '30 minutes') >= 5
    or (select count(*) from public.pin_failures where phone_hash = h) >= 10
    or (select count(*) from public.pin_failures where failed_at > now() - interval '1 hour') >= 300
  then return 'locked'; end if;
  if ph ~ '^0\d{8,10}$' and pin ~ '^\d{4}$' and exists (
    select 1 from public.applications a join public.application_pins p on p.application_id = a.id
    where a.phone = ph and p.pin_hash = extensions.crypt(pin, p.pin_hash)) then return 'ok'; end if;
  insert into public.pin_failures (phone_hash) values (h);
  return 'wrong';
end $$;

create or replace function public.my_applications(p_phone text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ph text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  st text := public.check_pin(ph, coalesce(p_pin, ''));
begin
  if st <> 'ok' then return jsonb_build_object('status', st); end if;
  return jsonb_build_object('status', 'ok', 'items', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'kind', a.kind, 'event_key', a.event_key, 'topic', a.topic, 'name', left(a.name, 1) || '**',
      'region', a.region, 'slot', a.slot, 'avoid', a.avoid, 'place', a.place, 'free_time', a.free_time, 'status', a.status,
      'meet_date', a.meet_date, 'self_note', a.self_note,
      'applied_on', (a.created_at at time zone 'Asia/Seoul')::date,
      'today', public.kr_today()) order by a.created_at desc), '[]'::jsonb)
    from public.applications a join public.application_pins p on p.application_id = a.id
    where a.phone = ph and p.pin_hash = extensions.crypt(p_pin, p.pin_hash)));
end $$;

-- 바꾸기와 취소. 결과: changed, cancelled, refund(환불 요청), noshow(당일 취소), closed(처리할 수 없음)
create or replace function public.my_update(p_phone text, p_pin text, p_id uuid, p_action text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ph text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  st text := public.check_pin(ph, coalesce(p_pin, ''));
  a  public.applications;
  r  text;
begin
  if st <> 'ok' then return jsonb_build_object('status', st); end if;
  select x.* into a from public.applications x join public.application_pins q on q.application_id = x.id
    where x.id = p_id and x.phone = ph and q.pin_hash = extensions.crypt(p_pin, q.pin_hash) for update of x;
  if a.id is null or a.kind not in ('meet','interest','suggest') or a.status in ('취소','완료')
    or (a.meet_date is not null and a.meet_date < public.kr_today()) then return jsonb_build_object('status', 'closed'); end if;

  if p_action = 'change' then
    if a.status not in ('접수','확인') then return jsonb_build_object('status', 'closed'); end if;
    if btrim(coalesce(p->>'slot','') || coalesce(p->>'when','')) = '' then return jsonb_build_object('status', 'closed'); end if;
    update public.applications set slot = left(p->>'slot', 120), avoid = nullif(left(p->>'avoid', 60), ''),
      place = coalesce(nullif(left(p->>'place', 20), ''), place),
      free_time = left(p->>'when', 60), self_note = '본인이 변경함', self_at = now() where id = a.id;
    r := 'changed';
  elsif p_action = 'cancel' then
    if a.status <> '입금' then
      update public.applications set status = '취소', self_note = '본인이 취소함', self_at = now() where id = a.id;
      r := 'cancelled';
    elsif a.meet_date = public.kr_today() then
      update public.applications set status = '취소', self_note = '당일 취소 (환불 없음)', self_at = now() where id = a.id;
      r := 'noshow';
    else
      update public.applications set self_note = '환불 요청', self_at = now() where id = a.id;
      r := 'refund';
    end if;
    perform public.send_alert(case r when 'refund' then '입금하신 분이 취소와 환불을 요청했습니다. 관리자 화면을 확인하세요.' else '신청을 취소한 분이 있습니다. 관리자 화면을 확인하세요.' end);
  else return jsonb_build_object('status', 'closed');
  end if;
  return jsonb_build_object('status', r);
end $$;

revoke all on function public.send_alert(text), public.check_pin(text, text),
  public.my_applications(text, text), public.my_update(text, text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.my_applications(text, text), public.my_update(text, text, uuid, text, jsonb) to anon, authenticated;

-- 11) 모임 개설: 관리자 화면에서 열고 고친 모임이 사이트에 나옵니다
create table if not exists public.meetings (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique default 'm-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
  status      text not null default '숨김' check (status in ('모집','희망자','마감','숨김')),
  emoji       text not null default '💬' check (length(emoji) <= 8),
  title       text not null check (length(title) between 1 and 40),
  descr       text not null check (length(descr) between 1 and 200),
  area        text not null check (length(area) between 1 and 20),
  ages        text not null check (length(ages) between 1 and 20),
  born_from   int  not null check (born_from between 1920 and 2010),
  born_to     int  not null check (born_to between 1920 and 2010),
  place       text not null default '미정' check (place in ('미정','카페','대관모임공간')),
  meet_date   date,
  start_time  time,
  talk        jsonb not null default '[]' check (jsonb_typeof(talk) = 'array'),
  notes       jsonb not null default '[]' check (jsonb_typeof(notes) = 'array'),
  ask_job     boolean not null default false,
  sort        int not null default 0,
  created_at  timestamptz not null default now(),
  check (born_from <= born_to),
  check ((meet_date is null) = (start_time is null))
);
alter table public.meetings enable row level security;
revoke all on public.meetings from public, anon, authenticated;
grant select, insert, update on public.meetings to authenticated;
drop policy if exists admin_only on public.meetings;
create policy admin_only on public.meetings for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- 방문자에게 보이는 목록. 숨긴 모임은 빼고, 날짜가 지난 모임은 마감으로 바꿔 일주일 뒤 내립니다
create or replace function public.list_meetings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', m.key, 'emoji', m.emoji, 'title', m.title, 'descr', m.descr, 'area', m.area, 'ages', m.ages,
    'born_from', m.born_from, 'born_to', m.born_to, 'place', m.place, 'meet_date', m.meet_date, 'start_time', m.start_time,
    'talk', m.talk, 'notes', m.notes, 'ask_job', m.ask_job,
    'status', case when m.status = '모집' and m.meet_date < public.kr_today() then '마감' else m.status end)
    order by m.sort, m.created_at desc), '[]'::jsonb)
  from public.meetings m
  where m.status <> '숨김' and (m.meet_date is null or m.status = '희망자' or m.meet_date >= public.kr_today() - 7)
$$;
revoke all on function public.list_meetings() from public, anon, authenticated;
grant execute on function public.list_meetings() to anon, authenticated;

-- 처음 한 번만: 사이트에 있던 주제를 옮깁니다. 이미 있으면 건드리지 않습니다
insert into public.meetings (key, status, emoji, title, descr, area, ages, born_from, born_to, place, talk, notes, ask_job, sort) values
  ('retire-1', '모집', '🌿', '은퇴 뒤 무엇을 하며 지낼까', '은퇴했거나 준비하는 분들이 하루 보내는 법과 새로 해 보고 싶은 일을 나눕니다.', '김포', '50~60대', 1957, 1977, '미정', '[{"title": "하루 보내기", "items": ["은퇴한 뒤의 하루", "혼자 있는 시간 잘 보내기"]}, {"title": "일과 배움", "items": ["다시 해 보고 싶은 일", "새로 배워 보고 싶은 것"]}, {"title": "몸과 마음", "items": ["꾸준히 하는 운동", "요즘 나를 웃게 한 일"]}, {"title": "서로 나누는 정보", "items": ["다녀 보니 좋았던 강좌", "이용해 본 지원 제도"]}]'::jsonb, '[]'::jsonb, false, 1),
  ('alone-1', '희망자', '🏠', '혼자 사는 이야기', '혼자 지내며 좋은 점과 불편한 점, 살림 요령을 나눕니다.', '김포', '50~60대', 1957, 1977, '미정', '[{"title": "밥과 살림", "items": ["혼자 먹는 밥", "간단한 반찬과 장보기"]}, {"title": "저녁과 주말", "items": ["긴 저녁 보내기", "혼자 가기 좋은 곳"]}, {"title": "걱정되는 일", "items": ["아플 때", "집에 고장이 났을 때"]}, {"title": "서로 나누는 정보", "items": ["혼자 가기 편한 식당", "도움이 된 동네 서비스"]}]'::jsonb, '[]'::jsonb, false, 2),
  ('parents-1', '희망자', '🤲', '부모님 돌보는 이야기', '부모님을 돌보는 분들이 힘든 점과 도움이 된 정보를 나눕니다.', '김포', '50~60대', 1957, 1977, '미정', '[{"title": "돌보는 하루", "items": ["돌보며 힘든 점", "고마웠던 순간"]}, {"title": "가족과 나누기", "items": ["형제끼리 역할 나누기", "부모님과 이야기하는 법"]}, {"title": "나를 챙기기", "items": ["잠깐 쉬는 법", "내 몸 돌보기"]}, {"title": "서로 나누는 정보", "items": ["이용해 본 돌봄 서비스", "집 안을 안전하게 바꾼 경험"]}]'::jsonb, '[]'::jsonb, false, 3),
  ('work-1', '희망자', '🧰', '같은 업종 이야기', '가게, 운전, 돌봄처럼 같은 일을 하는 분들이 경험과 요령을 나눕니다.', '김포', '50~60대', 1957, 1977, '미정', '[{"title": "요즘 일 이야기", "items": ["요즘 달라진 점", "보람 있던 일"]}, {"title": "사람 대하기", "items": ["어려운 손님을 만났을 때", "함께 일하는 사람들"]}, {"title": "쉬는 법", "items": ["쉬는 날 보내기", "몸이 덜 힘든 요령"]}, {"title": "서로 나누는 정보", "items": ["일하며 알게 된 요령", "도움이 된 교육과 제도"]}]'::jsonb, '["가격을 함께 정하는 이야기나 사람 빼가기를 하지 않습니다."]'::jsonb, true, 4),
  ('fun-1', '희망자', '🎈', '재미있게 사는 법', '취미, 나들이, 배우는 즐거움처럼 요즘 사는 재미를 나눕니다.', '김포', '50~60대', 1957, 1977, '미정', '[{"title": "취미", "items": ["요즘 빠져 있는 것", "다시 해 보고 싶은 취미"]}, {"title": "나들이", "items": ["가 보고 싶은 곳", "다녀와서 좋았던 곳"]}, {"title": "노래와 추억", "items": ["내 인생의 노래 한 곡", "젊은 날 즐겨 듣던 음악"]}, {"title": "서로 나누는 정보", "items": ["돈이 적게 드는 취미", "가까운 볼거리"]}]'::jsonb, '[]'::jsonb, false, 5),
  ('prepare-1', '희망자', '🌱', '노후, 지금 무엇을 준비할까', '노후를 미리 준비하려는 40~50대가 일, 건강, 집, 사람 이야기를 나눕니다.', '김포', '40~50대', 1967, 1987, '미정', '[{"title": "일", "items": ["언제까지 일하고 싶은지", "은퇴 뒤에 해 보고 싶은 일"]}, {"title": "건강과 집", "items": ["지금 챙기는 건강 습관", "나이 들어 살고 싶은 곳"]}, {"title": "사람", "items": ["부부, 자녀, 친구와의 거리", "혼자가 될 때를 위한 준비"]}, {"title": "서로 나누는 정보", "items": ["미리 해 보니 좋았던 준비", "도움이 된 강좌와 제도"]}]'::jsonb, '["서로의 경험을 나누는 자리입니다. 투자, 연금, 보험 상담을 하지 않습니다.", "보험과 투자 상품을 권하거나 명함을 돌리지 않습니다. 지키지 않으면 바로 퇴장입니다."]'::jsonb, false, 6)
on conflict (key) do nothing;
