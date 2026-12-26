-- 筋肉もりもり食堂（食事の記録）と、仲間の申請。schema.sql のあとに、SQL Editor へ全文を貼り付けて Run。
-- 既存の表・関数・記録には手を入れず、足すだけ。何度実行しても壊れない。
-- 方針: 目標（身長・体重など）は本人だけ。食事は「食堂に入った人」の分だけ、仲間（友達）にだけ見せる。
--       AI のコメントは本人が書き換えられない（サーバー側の処理だけが書く）。

/* ------------------------------------------------------------
 * 食堂に入った人と、仲間に見せる範囲（入るまでは何も見せない）
 * ------------------------------------------------------------ */
create table if not exists public.shokudo_members (
  user_id uuid primary key default auth.uid () references auth.users (id) on delete cascade,
  share_week boolean not null default true, -- 仲間に、1週間のトレーニング（日付と部位）も見せるか
  joined_at timestamptz not null default now()
);
alter table public.shokudo_members enable row level security;
drop policy if exists "own shokudo" on public.shokudo_members;
create policy "own shokudo" on public.shokudo_members for all to authenticated
using (user_id = (select auth.uid ())) with check (user_id = (select auth.uid ()));

/* ------------------------------------------------------------
 * 1日の目安（身長・体重・年齢・目標）。本人だけ。どの関数からも他人へ返さない
 * ------------------------------------------------------------ */
create table if not exists public.nutrition_goals (
  user_id uuid primary key default auth.uid () references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 4000),
  updated_at timestamptz not null default now()
);
alter table public.nutrition_goals enable row level security;
drop policy if exists "own goal" on public.nutrition_goals;
create policy "own goal" on public.nutrition_goals for all to authenticated
using (user_id = (select auth.uid ())) with check (user_id = (select auth.uid ()));
drop trigger if exists nutrition_goals_touch on public.nutrition_goals;
create trigger nutrition_goals_touch before insert or update on public.nutrition_goals
for each row execute function public.touch_updated_at ();

/* ------------------------------------------------------------
 * 食事（1食 = 1行）
 * ------------------------------------------------------------ */
create table if not exists public.meals (
  id uuid primary key,
  user_id uuid not null default auth.uid () references auth.users (id) on delete cascade,
  eaten_at timestamptz not null default now(),
  name text not null default '' check (char_length(name) <= 60),
  note text not null default '' check (char_length(note) <= 200),
  kcal integer check (kcal between 0 and 6000),
  p integer check (p between 0 and 400),
  f integer check (f between 0 and 400),
  c integer check (c between 0 and 900),
  photo_path text check (char_length(photo_path) <= 200),
  shared boolean not null default true, -- false = 自分だけ
  verdict text check (verdict in ('good', 'ok', 'over', 'less')),
  review text check (char_length(review) <= 600),
  tip text check (char_length(tip) <= 300),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
); -- 消した食事は残さない（行ごと消える。コメントも一緒に消える）
alter table public.meals add column if not exists items jsonb; -- 計算の内訳（材料・g・kcal・PFC）。サーバーだけが書く。読めるのは本人だけ
create index if not exists meals_user_time on public.meals (user_id, eaten_at desc);
alter table public.meals enable row level security;
drop policy if exists "own meals" on public.meals;
create policy "own meals" on public.meals for all to authenticated
using (user_id = (select auth.uid ())) with check (user_id = (select auth.uid ()));

-- 作成時刻はサーバーが決める（36時間の期限を延ばせない）。AI の欄は本人からは書けない。写真は自分のフォルダだけ
create or replace function public.meals_before_write () returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.eaten_at > now() + interval '10 minutes' then raise exception 'future_date' using errcode = 'P0001'; end if;
  new.updated_at := now();
  if auth.uid () is null then return new; end if; -- サーバー側の処理（AI のコメントを書く）
  if public.has_ng_word (new.name || ' ' || new.note) then raise exception 'ng_word' using errcode = 'P0001'; end if;
  if tg_op = 'INSERT' then
    new.user_id := auth.uid ();
    new.created_at := now();
    new.verdict := null; new.review := null; new.tip := null; new.reviewed_at := null; new.items := null;
  else
    new.user_id := old.user_id;
    new.created_at := old.created_at;
    new.verdict := old.verdict; new.review := old.review; new.tip := old.tip; new.reviewed_at := old.reviewed_at; new.items := old.items;
  end if;
  if new.photo_path is not null and new.photo_path !~ ('^' || auth.uid ()::text || '/[0-9a-z-]+\.jpg$') then
    raise exception 'bad_photo' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists meals_before_write on public.meals;
create trigger meals_before_write before insert or update on public.meals
for each row execute function public.meals_before_write ();

/* ------------------------------------------------------------
 * 見てよい相手か（自分、または「お互いに友達・どちらも非表示にしていない・停止されていない・食堂に入っている」）
 * ------------------------------------------------------------ */
create or replace function public.shokudo_can_see (p_owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid () is not null and (p_owner = auth.uid () or (
    exists (select 1 from public.friends f where f.user_id = auth.uid () and f.friend_id = p_owner)
    and exists (select 1 from public.shokudo_members s where s.user_id = p_owner)
    and exists (select 1 from public.profiles p where p.user_id = p_owner and not p.suspended)
    and not exists (select 1 from public.blocks b
      where (b.user_id = auth.uid () and b.blocked_user = p_owner) or (b.user_id = p_owner and b.blocked_user = auth.uid ()))
  ))
$$;

/* ------------------------------------------------------------
 * コメント（食事あて、または本人あて）。50文字。kind: cheer = 応援 / whip = 愛のムチ / talk = 自由に書いたもの
 * ------------------------------------------------------------ */
create table if not exists public.meal_comments (
  id uuid primary key default gen_random_uuid (),
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  meal_id uuid references public.meals (id) on delete cascade, -- null = 本人あて（「ジム行けよ！」など）
  text text not null check (char_length(text) between 1 and 50),
  kind text not null default 'talk' check (kind in ('cheer', 'whip', 'talk')),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  hidden_at timestamptz
);
create index if not exists meal_comments_to on public.meal_comments (to_user, created_at desc);
create index if not exists meal_comments_meal on public.meal_comments (meal_id, created_at);
alter table public.meal_comments enable row level security; -- 関数経由だけ

-- p_meal があれば食事あて、なければ p_to あて。同じ人へは24時間に10件、全部で1時間に30件まで
create or replace function public.send_meal_comment (p_meal uuid, p_to uuid, p_text text, p_kind text default 'talk')
returns uuid language plpgsql security definer set search_path = '' as $$
declare owner uuid; msg text; new_id uuid;
begin
  if auth.uid () is null then raise exception 'login_required'; end if;
  msg := btrim(coalesce(p_text, ''));
  if char_length(msg) = 0 then raise exception 'empty_text'; end if;
  if char_length(msg) > 50 then raise exception 'too_long'; end if;
  if public.has_ng_word (msg) then raise exception 'ng_word'; end if;
  if public.has_contact_info (msg) then raise exception 'contact_info'; end if;
  if p_meal is not null then
    select m.user_id into owner from public.meals m
    where m.id = p_meal and (m.shared or m.user_id = auth.uid ());
  else
    owner := p_to;
  end if;
  if owner is null or not public.shokudo_can_see (owner) then raise exception 'not_available'; end if;
  if p_meal is null and owner = auth.uid () then raise exception 'own_record'; end if;
  if exists (select 1 from public.profiles p where p.user_id = auth.uid () and p.suspended) then raise exception 'not_available'; end if;
  if (select count(*) from public.meal_comments where from_user = auth.uid () and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'rate_limited';
  end if;
  if owner <> auth.uid () and (select count(*) from public.meal_comments
      where from_user = auth.uid () and to_user = owner and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'too_many_to_one';
  end if;
  insert into public.meal_comments (from_user, to_user, meal_id, text, kind, read_at)
  values (auth.uid (), owner, p_meal, msg, case when p_kind in ('cheer', 'whip') then p_kind else 'talk' end,
    case when owner = auth.uid () then now() end)
  returning id into new_id;
  return new_id;
end $$;

-- ある人に届いたコメント（期間内）。食事あては、その食事を見てよい時だけ
create or replace function public.meal_talk (p_owner uuid, p_from timestamptz, p_to timestamptz)
returns table (id uuid, meal_id uuid, text text, kind text, created_at timestamptz, from_name text, from_look jsonb, is_mine boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, t.meal_id, t.text, t.kind, t.created_at,
    case when s.show_name then s.display_name else 'トレーニー' end, s.look, t.from_user = auth.uid ()
  from public.meal_comments t
  join public.profiles s on s.user_id = t.from_user
  left join public.meals m on m.id = t.meal_id
  where t.to_user = p_owner and public.shokudo_can_see (p_owner) and t.hidden_at is null and not s.suspended
    and (t.meal_id is null or ((m.shared or m.user_id = auth.uid ())))
    and coalesce(m.eaten_at, t.created_at) >= p_from and coalesce(m.eaten_at, t.created_at) < p_to
    and not exists (select 1 from public.blocks b where b.blocked_user = t.from_user and b.user_id in (auth.uid (), p_owner))
  order by t.created_at
  limit 1000
$$;

-- 書いた本人は消せる。届いた本人は隠せる
create or replace function public.remove_meal_comment (p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid () is null then raise exception 'login_required'; end if;
  delete from public.meal_comments where id = p_id and from_user = auth.uid ();
  update public.meal_comments set hidden_at = now() where id = p_id and to_user = auth.uid ();
end $$;
create or replace function public.mark_meal_talk_read ()
returns void language sql security definer set search_path = '' as $$
  update public.meal_comments set read_at = now() where to_user = auth.uid () and read_at is null
$$;

/* ------------------------------------------------------------
 * いまの食堂: 自分と仲間の、記録から36時間以内の食事。同じ場所に立たせるため、ジムに出ている記録の番号も返す
 * ------------------------------------------------------------ */
create or replace function public.shokudo_now ()
returns table (user_id uuid, is_me boolean, display_name text, title_id text, look jsonb, workout_id uuid, meals jsonb, got integer, unread integer)
language sql stable security definer set search_path = '' as $$
  with people as (
    select p.user_id, p.display_name, p.show_name, p.title_id, p.look, p.join_gym, p.suspended
    from public.profiles p
    join public.shokudo_members s on s.user_id = p.user_id
    where public.shokudo_can_see (p.user_id)
  )
  select q.user_id, q.user_id = auth.uid (),
    case when q.show_name or q.user_id = auth.uid () then q.display_name else 'トレーニー' end, q.title_id, q.look,
    case when q.join_gym and not q.suspended then (
      select w.id from public.workouts w
      where w.user_id = q.user_id and w.deleted_at is null and w.first_completed_at > now() - interval '36 hours'
        and w.record_date >= (w.first_completed_at at time zone w.timezone)::date - 1
      order by w.first_completed_at desc limit 1) end,
    (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'eaten_at', m.eaten_at, 'created_at', m.created_at, 'name', m.name, 'note', m.note,
        'kcal', m.kcal, 'p', m.p, 'f', m.f, 'c', m.c, 'photo_path', m.photo_path, 'shared', m.shared,
        'verdict', m.verdict, 'review', m.review, 'tip', m.tip) order by m.eaten_at desc, m.created_at desc), '[]'::jsonb)
      from public.meals m
      where m.user_id = q.user_id and (m.shared or m.user_id = auth.uid ())
        and m.created_at > now() - interval '36 hours' and m.eaten_at > now() - interval '48 hours'),
    (select count(distinct t.from_user)::integer from public.meal_comments t
      where t.to_user = q.user_id and t.from_user <> q.user_id and t.hidden_at is null and t.created_at > now() - interval '24 hours'),
    case when q.user_id = auth.uid () then (select count(*)::integer from public.meal_comments t
      where t.to_user = q.user_id and t.read_at is null and t.hidden_at is null) else 0 end
  from people q
  order by (q.user_id = auth.uid ()) desc, q.user_id
  limit 100
$$;

-- 過去の食事（自分と仲間。期間で取り出す）
create or replace function public.meals_of (p_owner uuid, p_from timestamptz, p_to timestamptz)
returns table (id uuid, eaten_at timestamptz, created_at timestamptz, name text, note text, kcal integer, p integer, f integer, c integer,
  photo_path text, shared boolean, verdict text, review text, tip text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.eaten_at, m.created_at, m.name, m.note, m.kcal, m.p, m.f, m.c, m.photo_path, m.shared, m.verdict, m.review, m.tip
  from public.meals m
  where m.user_id = p_owner and (m.shared or m.user_id = auth.uid ()) and public.shokudo_can_see (p_owner)
    and m.eaten_at >= p_from and m.eaten_at < p_to
  order by m.eaten_at desc, m.created_at desc
  limit 1000
$$;
-- いちばん最初の食事の時刻（さかのぼれる終点）
create or replace function public.first_meal_of (p_owner uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select min(m.eaten_at) from public.meals m
  where m.user_id = p_owner and (m.shared or m.user_id = auth.uid ()) and public.shokudo_can_see (p_owner)
$$;

/* ------------------------------------------------------------
 * みんなの1週間: 自分と仲間の、日ごとの食事の数とトレーニング
 * トレーニングは、ジムに参加ON・1週間を見せる設定ONの人だけ。種目は内容公開ONの人だけ（OFF なら「した」だけ）
 * ------------------------------------------------------------ */
create or replace function public.team_week (p_from date, p_to date)
returns table (user_id uuid, is_me boolean, display_name text, look jsonb, day date, meals integer, trained boolean, entries jsonb)
language sql stable security definer set search_path = '' as $$
  with people as (
    select p.*, s.share_week from public.profiles p join public.shokudo_members s on s.user_id = p.user_id
    where public.shokudo_can_see (p.user_id)
  ), days as (select d::date as day from generate_series(p_from, least(p_to, p_from + 13), interval '1 day') d)
  select q.user_id, q.user_id = auth.uid (),
    case when q.show_name or q.user_id = auth.uid () then q.display_name else 'トレーニー' end, q.look, d.day,
    (select count(*)::integer from public.meals m where m.user_id = q.user_id and (m.shared or m.user_id = auth.uid ())
      and (m.eaten_at at time zone q.timezone)::date = d.day),
    coalesce(w.n > 0, false),
    case when q.user_id = auth.uid () or q.show_content then w.e end
  from people q cross join days d
  left join lateral (
    select count(*) as n, jsonb_agg(jsonb_build_object('exId', el.e -> 'exId', 'custom', el.e -> 'custom')) as e
    from public.workouts x cross join lateral jsonb_array_elements(x.entries) as el (e)
    where x.user_id = q.user_id and x.record_date = d.day and x.deleted_at is null
      and (q.user_id = auth.uid () or (q.join_gym and q.share_week))
  ) w on true
  order by (q.user_id = auth.uid ()) desc, q.user_id, d.day
$$;

/* ------------------------------------------------------------
 * 通報（仲間の食事・コメント）。既存の通報一覧に入る
 * ------------------------------------------------------------ */
create or replace function public.report_shokudo (p_meal uuid, p_comment uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare owner uuid; what text;
begin
  if auth.uid () is null then raise exception 'login_required'; end if;
  if (select count(*) from public.reports where reporter = auth.uid () and created_at > now() - interval '1 hour') >= 10 then raise exception 'rate_limited'; end if;
  if p_comment is not null then
    select t.from_user, '食堂のコメント「' || t.text || '」' into owner, what from public.meal_comments t where t.id = p_comment and public.shokudo_can_see (t.to_user);
  else
    select m.user_id, '食堂の食事「' || m.name || ' ' || m.note || '」' into owner, what from public.meals m where m.id = p_meal and m.shared and public.shokudo_can_see (m.user_id);
  end if;
  if owner is null or owner = auth.uid () then raise exception 'not_available'; end if;
  insert into public.reports (reporter, target_user, reason) values (auth.uid (), owner, left(what || ' ' || coalesce(p_reason, ''), 200));
end $$;

/* ------------------------------------------------------------
 * 仲間の申請: ジムにいる人を押して申請 → 相手が OK すると、お互いに仲間（friends）になる。
 * 紹介リンクで仲間になる今までのやり方も、そのまま使える。見送ったことは、申請した人には伝えない
 * ------------------------------------------------------------ */
create table if not exists public.friend_asks (
  id uuid primary key default gen_random_uuid (),
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  passed_at timestamptz, -- 見送った時刻
  unique (from_user, to_user),
  check (from_user <> to_user)
);
create index if not exists friend_asks_to on public.friend_asks (to_user, created_at desc);
alter table public.friend_asks enable row level security; -- 関数経由だけ

create or replace function public.make_friends (a uuid, b uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.friends (user_id, friend_id) values (a, b), (b, a) on conflict do nothing;
  delete from public.friend_asks where (from_user = a and to_user = b) or (from_user = b and to_user = a);
$$;

-- 申請する。相手は「いまジムに出ている記録」から決める（応援と同じ）。相手からも申請が来ていたら、その場で仲間になる
create or replace function public.ask_friend (p_workout uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare owner uuid;
begin
  if auth.uid () is null then raise exception 'login_required'; end if;
  select w.user_id into owner from public.workouts w join public.profiles p on p.user_id = w.user_id
  where w.id = p_workout and w.deleted_at is null and p.join_gym and not p.suspended and w.first_completed_at > now() - interval '36 hours';
  if owner is null then raise exception 'not_available'; end if;
  if owner = auth.uid () then raise exception 'own_record'; end if;
  if exists (select 1 from public.blocks b where (b.user_id = auth.uid () and b.blocked_user = owner) or (b.user_id = owner and b.blocked_user = auth.uid ()))
    or exists (select 1 from public.profiles p where p.user_id = auth.uid () and p.suspended) then raise exception 'not_available'; end if;
  if exists (select 1 from public.friends f where f.user_id = auth.uid () and f.friend_id = owner) then return 'friend'; end if;
  if exists (select 1 from public.friend_asks q where q.from_user = owner and q.to_user = auth.uid ()) then
    perform public.make_friends (auth.uid (), owner);
    return 'friend';
  end if;
  if (select count(*) from public.friend_asks q where q.from_user = auth.uid () and q.created_at > now() - interval '24 hours') >= 20 then raise exception 'rate_limited'; end if;
  insert into public.friend_asks (from_user, to_user) values (auth.uid (), owner) on conflict do nothing;
  return 'asked';
end $$;

-- 届いている申請（got）と、自分が申請した人の「いまジムに出ている記録」（sent。申請中と出すため）
create or replace function public.friend_ask_list ()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when auth.uid () is null then null else jsonb_build_object(
    'got', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'name', case when p.show_name then p.display_name else 'トレーニー' end, 'title_id', p.title_id, 'look', p.look) order by q.created_at), '[]'::jsonb)
      from public.friend_asks q join public.profiles p on p.user_id = q.from_user
      where q.to_user = auth.uid () and q.passed_at is null and not p.suspended
        and not exists (select 1 from public.blocks b where (b.user_id = auth.uid () and b.blocked_user = q.from_user) or (b.user_id = q.from_user and b.blocked_user = auth.uid ()))),
    'sent', (select coalesce(jsonb_agg(w.id), '[]'::jsonb) from public.friend_asks q join public.workouts w on w.user_id = q.to_user
      where q.from_user = auth.uid () and w.deleted_at is null and w.first_completed_at > now() - interval '36 hours')) end
$$;

-- 返事をする（届いた本人だけ）
create or replace function public.answer_friend (p_id uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare sender uuid;
begin
  if auth.uid () is null then raise exception 'login_required'; end if;
  select q.from_user into sender from public.friend_asks q where q.id = p_id and q.to_user = auth.uid ();
  if sender is null then raise exception 'not_available'; end if;
  if p_ok then perform public.make_friends (auth.uid (), sender);
  else update public.friend_asks set passed_at = now() where id = p_id; end if;
end $$;

/* ------------------------------------------------------------
 * AI コーチの使いすぎ防止。1人1日・全員1か月の上限を、サーバー側の処理が毎回確かめてから使う
 * ------------------------------------------------------------ */
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  count integer not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security; -- ポリシーなし＝利用者からは読めない・書けない
create or replace function public.claim_ai (p_user uuid, p_day_cap integer, p_month_cap integer)
returns text language plpgsql security definer set search_path = '' as $$
declare d date := (now() at time zone 'Asia/Tokyo')::date; n integer;
begin
  perform pg_advisory_xact_lock(hashtext('claim_ai')); -- 同時に押されても数え漏れない
  if (select coalesce(sum(u.count), 0) from public.ai_usage u where u.day >= date_trunc('month', d)::date) >= p_month_cap then return 'month_cap'; end if;
  select u.count into n from public.ai_usage u where u.user_id = p_user and u.day = d;
  if coalesce(n, 0) >= p_day_cap then return 'day_cap'; end if;
  insert into public.ai_usage (user_id, day, count) values (p_user, d, 1)
  on conflict (user_id, day) do update set count = public.ai_usage.count + 1;
  return 'ok';
end $$;

/* ------------------------------------------------------------
 * 食事の写真（非公開の置き場。1枚1.5MBまで・JPEGだけ）。自分のフォルダだけ書ける。仲間は見せている食事の分だけ読める
-- 一覧用の小さい写真は、同じ名前の末尾に _s を付けて置く（abc.jpg と abc_s.jpg）
 * ------------------------------------------------------------ */
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('meals', 'meals', false, 1500000, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create or replace function public.can_see_meal_photo (p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.meals m where m.photo_path = replace(p_path, '_s.jpg', '.jpg')
    and (m.user_id = auth.uid () or (m.shared and public.shokudo_can_see (m.user_id))))
$$;
create index if not exists meals_photo on public.meals (photo_path);
drop policy if exists "meal photo insert" on storage.objects;
create policy "meal photo insert" on storage.objects for insert to authenticated
with check (bucket_id = 'meals' and name like (select auth.uid ())::text || '/%');
drop policy if exists "meal photo delete" on storage.objects;
create policy "meal photo delete" on storage.objects for delete to authenticated
using (bucket_id = 'meals' and name like (select auth.uid ())::text || '/%');
drop policy if exists "meal photo read" on storage.objects;
create policy "meal photo read" on storage.objects for select to authenticated
using (bucket_id = 'meals' and (name like (select auth.uid ())::text || '/%' or public.can_see_meal_photo (name)));

/* ------------------------------------------------------------
 * 呼べるのはログイン中の利用者だけ。AI の回数はサーバー側の処理だけ
 * 表も、本人が使う3つだけを開ける（行の範囲は上のポリシーが絞る）。残りは関数経由だけ
 * ------------------------------------------------------------ */
revoke all on public.shokudo_members, public.nutrition_goals, public.meals, public.meal_comments, public.friend_asks, public.ai_usage from anon, authenticated;
grant select, insert, update, delete on public.shokudo_members, public.nutrition_goals, public.meals to authenticated;
do $$
declare fn text;
begin
  foreach fn in array array[
    'shokudo_can_see (uuid)', 'send_meal_comment (uuid, uuid, text, text)', 'meal_talk (uuid, timestamptz, timestamptz)',
    'remove_meal_comment (uuid)', 'mark_meal_talk_read ()', 'shokudo_now ()', 'meals_of (uuid, timestamptz, timestamptz)',
    'first_meal_of (uuid)', 'team_week (date, date)', 'report_shokudo (uuid, uuid, text)', 'can_see_meal_photo (text)',
    'ask_friend (uuid)', 'friend_ask_list ()', 'answer_friend (uuid, boolean)'] loop
    execute 'revoke all on function public.' || fn || ' from public, anon';
    execute 'grant execute on function public.' || fn || ' to authenticated';
  end loop;
  revoke all on function public.make_friends (uuid, uuid) from public, anon, authenticated; -- 上の関数の中からだけ
  revoke all on function public.claim_ai (uuid, integer, integer) from public, anon, authenticated;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on public.shokudo_members, public.nutrition_goals, public.meals, public.meal_comments, public.friend_asks, public.ai_usage to service_role;
    grant execute on function public.claim_ai (uuid, integer, integer) to service_role;
  end if;
end $$;
