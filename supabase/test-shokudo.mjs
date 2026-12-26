// shokudo.sql を PGlite で検証する。実行: npm i --no-save @electric-sql/pglite && node supabase/test-shokudo.mjs
import { readFileSync } from 'node:fs';
const { PGlite } = await import(process.env.PGLITE || '@electric-sql/pglite');
const dir = new URL('.', import.meta.url);
const [schema, shokudo] = ['schema.sql', 'shokudo.sql'].map((f) => readFileSync(new URL(f, dir), 'utf8'));
const db = new PGlite();
const id = (x) => `00000000-0000-0000-0000-0000000000${x}`;
const [A, B, C, X] = ['0a', '0b', '0c', '0d'].map(id); // A と B と C は仲間、X は他人
const results = [];
const ok = (n, c, d = '') => results.push(`${c ? 'PASS' : 'FAIL'}  ${n}${!c && d !== '' ? '  ' + JSON.stringify(d) : ''}`);
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon, service_role; grant execute on function auth.uid() to authenticated, anon, service_role;
  create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, unique (bucket_id, name));
  alter table storage.objects enable row level security; grant usage on schema storage to authenticated, anon; grant all on storage.objects to authenticated, anon;
  insert into auth.users values ('${A}'), ('${B}'), ('${C}'), ('${X}');`);
await db.exec(`alter default privileges in schema public grant all on tables to anon, authenticated, service_role; alter default privileges in schema public grant execute on functions to anon, authenticated, service_role; grant usage on schema public to authenticated, anon, service_role;`); // 本番と同じ、新しい表が最初から開いている状態
await db.exec(schema);
const before = JSON.stringify((await db.query(`select table_name, column_name, data_type from information_schema.columns where table_schema = 'public' order by 1, 2`)).rows);
await db.exec(shokudo); await db.exec(shokudo);
const after = (await db.query(`select table_name, column_name, data_type from information_schema.columns where table_schema = 'public' and table_name not in ('shokudo_members','nutrition_goals','meals','meal_comments','ai_usage','friend_asks') order by 1, 2`)).rows;
ok('2回流しても壊れない・既存の表は変わらない', JSON.stringify(after) === before);
async function as(uid, sql, params) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid && uid !== 'service' ? uid : ''}', false); set role ${uid === 'service' ? 'service_role' : uid ? 'authenticated' : 'anon'};`);
  try { return (await db.query(sql, params)); } finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const fails = async (...a) => { try { await as(...a); return ''; } catch (e) { return e.message; } };
const now = () => new Date().toISOString(), ago = (h) => new Date(Date.now() - h * 36e5).toISOString();
const m = (n) => `20000000-0000-0000-0000-0000000000${n}`;
for (const [u, n, name] of [[A, 'エー', true], [B, 'ビー', true], [C, 'シー', false], [X, 'エックス', true]])
  await as(u, `insert into public.profiles (display_name, join_gym, show_name, show_content) values ($1, true, $2, $3)`, [n, name, u !== C]);
const code = (await as(A, `select public.my_invite_code() as c`)).rows[0].c;
await as(B, `select * from public.accept_invite($1)`, [code]); await as(C, `select * from public.accept_invite($1)`, [code]);
const put = (u, mid, extra = {}) => { const o = { id: mid, eaten_at: now(), name: 'カレー', kcal: 800, p: 25, f: 20, c: 100, ...extra }; const k = Object.keys(o); return as(u, `insert into public.meals (${k}) values (${k.map((_, i) => '$' + (i + 1))})`, Object.values(o)); };
// 食堂に入る前は見えない
await put(A, m('01'), { photo_path: A + '/1.jpg' });
await as(A, `insert into storage.objects (bucket_id, name) values ('meals', $1)`, [A + '/1.jpg']);
await as(B, `insert into public.shokudo_members default values`);
let r = await as(B, `select * from public.shokudo_now()`);
ok('食堂に入っていない人の食事は、仲間にも見えない', r.rows.length === 1 && r.rows[0].is_me, r.rows);
ok('写真も見えない', (await as(B, `select * from storage.objects`)).rows.length === 0);
await as(A, `insert into public.shokudo_members default values`); await as(C, `insert into public.shokudo_members (share_week) values (false)`); await as(X, `insert into public.shokudo_members default values`);
await as(A, `insert into storage.objects (bucket_id, name) values ('meals', $1), ('meals', $2)`, [A + '/1_s.jpg', A + '/orphan.jpg']);
r = await as(B, `select * from public.shokudo_now()`); const a = r.rows.find((x) => x.user_id === A);
ok('入ると仲間に見える（食事と写真）', a?.meals.length === 1 && a.meals[0].kcal === 800 && a.display_name === 'エー' && (await as(B, `select name from storage.objects order by 1`)).rows.map((x) => x.name.slice(37)).join() === '1.jpg,1_s.jpg', r.rows);
ok('他人には見えない（食堂・過去・写真・1週間）', !(await as(X, `select * from public.shokudo_now()`)).rows.some((x) => x.user_id === A) && (await as(X, `select * from public.meals_of($1, $2, $3)`, [A, ago(999), now()])).rows.length === 0 && (await as(X, `select * from storage.objects`)).rows.length === 0 && !(await as(X, `select * from public.team_week(current_date - 6, current_date)`)).rows.some((x) => x.user_id !== X));
ok('BとCは直接の仲間ではないので、互いに見えない', !(await as(B, `select * from public.shokudo_now()`)).rows.some((x) => x.user_id === C));
ok('未ログインは何も呼べない', !!(await fails(null, `select * from public.shokudo_now()`)) && !!(await fails(null, `select * from public.meals_of('${A}', now() - interval '1 day', now())`)));
ok('表を直接読んでも自分の分だけ', (await as(B, `select * from public.meals`)).rows.length === 0);
// 自分だけの食事
await put(A, m('02'), { name: 'ひみつ', shared: false, photo_path: A + '/2.jpg' }); await as(A, `insert into storage.objects (bucket_id, name) values ('meals', $1)`, [A + '/2.jpg']);
ok('「自分だけ」は仲間に出ない（本人には出る）', !JSON.stringify((await as(B, `select * from public.shokudo_now()`)).rows).includes('ひみつ') && (await as(B, `select * from public.meals_of($1, $2, $3)`, [A, ago(99), ago(-1)])).rows.length === 1 && (await as(A, `select * from public.meals_of($1, $2, $3)`, [A, ago(99), ago(-1)])).rows.length === 2);
ok('「自分だけ」の写真も見えない', !(await as(B, `select * from storage.objects`)).rows.some((x) => /2\.jpg/.test(x.name)));
ok('「自分だけ」には仲間からコメントできない', /not_available/.test(await fails(B, `select public.send_meal_comment($1, null, 'x')`, [m('02')])));
// 目標は本人だけ
await as(A, `insert into public.nutrition_goals (data) values ('{"w":70,"h":170,"k":2330}')`);
ok('目標（身長・体重）は仲間にも読めない', (await as(B, `select * from public.nutrition_goals`)).rows.length === 0 && (await as(A, `select * from public.nutrition_goals`)).rows.length === 1);
const all = JSON.stringify([(await as(B, `select * from public.shokudo_now()`)).rows, (await as(B, `select * from public.team_week(current_date - 6, current_date)`)).rows]);
ok('どの一覧にも目標の数字が混ざらない', !/2330|"h":170/.test(all));
// 書き込みのルール
await put(A, m('03'), { name: '偽', created_at: ago(-100), review: 'AIのふり', verdict: 'good' });
r = (await db.query(`select * from public.meals where id = $1`, [m('03')])).rows[0];
ok('AIのコメントは本人が書けない・作成時刻はサーバー', r.review === null && r.verdict === null && Math.abs(r.created_at - Date.now()) < 6e4, r);
await as('service', `update public.meals set review = '良い', verdict = 'good', name = '焼き鮭' where id = $1`, [m('03')]);
await as(A, `update public.meals set review = '改ざん', name = '焼き鮭定食' where id = $1`, [m('03')]);
r = (await db.query(`select * from public.meals where id = $1`, [m('03')])).rows[0]; ok('サーバー側の処理だけが書ける・本人は名前だけ直せる', r.review === '良い' && r.name === '焼き鮭定食' && r.user_id === A, r);
ok('他人の食事は直せない・消せない', !(await as(B, `update public.meals set name = 'x' where id = $1`, [m('01')])).affectedRows && !(await as(B, `delete from public.meals where id = $1`, [m('01')])).affectedRows);
ok('他人になりすまして書けない', !(await db.query(`select 1 from public.meals where user_id = $1`, [B])).rows.length && (await fails(B, `insert into public.meals (id, user_id, name) values ($1, $2, 'x')`, [m('09'), A]), (await db.query(`select user_id from public.meals where id = $1`, [m('09')])).rows[0]?.user_id !== A));
ok('他人のフォルダの写真は使えない・置けない', /bad_photo/.test(await fails(B, `insert into public.meals (id, photo_path) values ($1, $2)`, [m('0a'), A + '/1.jpg'])) && !!(await fails(B, `insert into storage.objects (bucket_id, name) values ('meals', $1)`, [A + '/9.jpg'])));
await put(A, m('0c')); await as(B, `select public.send_meal_comment($1, null, 'けす')`, [m('0c')]).catch(() => 0); await as(A, `delete from public.meals where id = $1`, [m('0c')]); ok('消すと、行もコメントも残らない', !(await db.query(`select 1 from public.meals where id = $1 union all select 1 from public.meal_comments where meal_id = $1`, [m('0c')])).rows.length);
ok('未来の食事・ひどい言葉は断る', /future_date/.test(await fails(A, `insert into public.meals (id, eaten_at) values ($1, $2)`, [m('0b'), ago(-2)])) && /ng_word/.test(await fails(A, `insert into public.meals (id, note) values ($1, '死ね')`, [m('0b')])));
// 24時間
await db.query(`update public.meals set created_at = now() - interval '36 hours 1 minute' where id = $1`, [m('01')]);
r = (await as(B, `select * from public.shokudo_now()`)).rows.find((x) => x.user_id === A);
ok('36時間で食堂から消え、過去には残る', !r.meals.some((x) => x.id === m('01')) && (await as(B, `select * from public.meals_of($1, $2, $3)`, [A, ago(99), ago(-1)])).rows.some((x) => x.id === m('01')));
await as(A, `update public.meals set items = '[{"g":1}]'::jsonb where id = $1`, [m('02')]);
ok('計算の内訳は本人からは書けない', (await db.query(`select items from public.meals where id = $1`, [m('02')])).rows[0]?.items == null);
// コメント
await as(B, `select public.send_meal_comment($1, null, 'うまそう！', 'cheer')`, [m('03')]); await as(B, `select public.send_meal_comment(null, $1, 'ジム行けよ！', 'whip')`, [A]); await as(A, `select public.send_meal_comment($1, null, 'ありがとう')`, [m('03')]);
const talk = (u) => as(u, `select * from public.meal_talk($1, $2, $3)`, [A, ago(99), ago(-1)]).then((x) => x.rows);
r = await talk(A); ok('コメントが名前つきで届く', r.length === 3 && r[0].from_name === 'ビー' && r[1].kind === 'whip' && r[1].meal_id === null && r[2].is_mine, r);
ok('仲間の仲間にも同じ会話が見える・他人には見えない', (await talk(C)).length === 3 && (await talk(X)).length === 0);
ok('名前を出さない設定の人は「トレーニー」', (await as(C, `select public.send_meal_comment($1, null, 'ナイス')`, [m('03')]), (await talk(A)).at(-1).from_name === 'トレーニー'));
ok('未読の数', (await as(A, `select unread from public.shokudo_now() where is_me`)).rows[0].unread === 3 && (await as(A, `select public.mark_meal_talk_read()`), (await as(A, `select unread from public.shokudo_now() where is_me`)).rows[0].unread === 0));
ok('他人には送れない・自分あてのムチは送れない', /not_available/.test(await fails(X, `select public.send_meal_comment(null, $1, 'x')`, [A])) && /own_record/.test(await fails(A, `select public.send_meal_comment(null, $1, 'x')`, [A])));
ok('ひどい言葉・連絡先・長すぎは断る', /ng_word/.test(await fails(B, `select public.send_meal_comment($1, null, '死ね')`, [m('03')])) && /contact_info/.test(await fails(B, `select public.send_meal_comment($1, null, 'a@example.com')`, [m('03')])) && /too_long/.test(await fails(B, `select public.send_meal_comment($1, null, $2)`, [m('03'), 'あ'.repeat(51)])));
for (let i = 0; i < 8; i++) await as(B, `select public.send_meal_comment($1, null, $2)`, [m('03'), '応援' + i]);
ok('同じ人へは24時間10件まで', /too_many_to_one/.test(await fails(B, `select public.send_meal_comment($1, null, 'もう1件')`, [m('03')])));
let t = await talk(A); await as(X, `select public.remove_meal_comment($1)`, [t[0].id]); ok('関係ない人は消せない', (await talk(A)).length === t.length);
await as(A, `select public.remove_meal_comment($1)`, [t[1].id]); await as(B, `select public.remove_meal_comment($1)`, [t[0].id]); ok('届いた人は隠せる・書いた人は消せる', (await talk(A)).length === t.length - 2);
await as(X, `insert into public.meal_comments (from_user, to_user, text) values ('${X}', '${A}', 'x')`).then(() => ok('表へ直接は書けない', false), () => ok('表へ直接は書けない', true));
// 1週間
const wk = `insert into public.workouts (id, record_date, entries) values (gen_random_uuid(), (now() at time zone 'Asia/Tokyo')::date, '[{"exId":"ex_bench","sets":[{"kg":60,"reps":10,"done":true}]}]')`;
for (const u of [A, B, C]) await as(u, wk);
r = (await as(A, `select * from public.team_week((now() at time zone 'Asia/Tokyo')::date - 6, (now() at time zone 'Asia/Tokyo')::date)`)).rows;
const last = (u) => r.filter((x) => x.user_id === u).at(-1);
ok('1週間：7日分×人数、部位の元データつき', r.length === 21 && last(B).trained && last(B).entries[0].exId === 'ex_bench' && last(A).meals === 3, last(A));
ok('1週間を見せない設定の人は、トレーニングが出ない', last(C).trained === false && last(C).entries === null, last(C));
ok('重量や回数は1週間に含めない', !JSON.stringify(r).includes('reps'));
r = (await as(B, `select workout_id from public.shokudo_now() where user_id = $1`, [A])).rows[0]; ok('ジムと同じ人だと分かる番号が一致', r.workout_id && (await as(B, `select workout_id from public.gym_now()`)).rows.some((x) => x.workout_id === r.workout_id));
// 非表示・友達をやめる・停止
await as(A, `insert into public.blocks (blocked_user) values ($1)`, [B]);
ok('非表示にすると、お互いに見えない・送れない', !(await as(B, `select * from public.shokudo_now()`)).rows.some((x) => x.user_id === A) && !(await as(A, `select * from public.shokudo_now()`)).rows.some((x) => x.user_id === B) && (await as(B, `select * from storage.objects`)).rows.length === 0 && /not_available/.test(await fails(B, `select public.send_meal_comment(null, $1, 'x')`, [A])));
await as(A, `delete from public.blocks`); await as(A, `select public.unfriend($1)`, [C]); ok('友達をやめると見えない', !(await as(C, `select * from public.shokudo_now()`)).rows.some((x) => x.user_id === A));
await db.query(`update public.profiles set suspended = true where user_id = $1`, [A]); ok('停止された人は仲間からも見えない', !(await as(B, `select * from public.shokudo_now()`)).rows.some((x) => x.user_id === A)); await db.query(`update public.profiles set suspended = false`);
// 仲間の申請
await as(X, wk); const wid = async (u) => (await db.query(`select id from public.workouts where user_id = $1 order by first_completed_at desc limit 1`, [u])).rows[0].id;
const list = async (u) => (await as(u, `select public.friend_ask_list() as v`)).rows[0].v, ask = async (u, t) => (await as(u, `select public.ask_friend($1) as v`, [await wid(t)])).rows[0].v;
const sees = async (u, t) => (await as(u, `select * from public.shokudo_now()`)).rows.some((x) => x.user_id === t);
ok('申請すると相手に届く（名前つき・利用者の番号は出ない）', (await ask(X, A)) === 'asked' && (r = await list(A)).got.length === 1 && r.got[0].name === 'エックス' && !JSON.stringify(r).includes(X), r);
ok('申請した人には「申請中」と分かる', (await list(X)).sent.includes(await wid(A)) && (await list(B)).got.length === 0);
ok('OKするまでは、食事は見えない', !(await sees(X, A)) && !(await sees(A, X)));
const aid = r.got[0].id; ok('届いた本人しか返事できない', /not_available/.test(await fails(X, `select public.answer_friend($1, true)`, [aid])) && /not_available/.test(await fails(B, `select public.answer_friend($1, true)`, [aid])) && !(await sees(X, A)));
await as(A, `select public.answer_friend($1, false)`, [aid]); await ask(X, A);
ok('見送ると消え、申請した人には「申請中」のまま（何度押しても再通知しない）', (await list(A)).got.length === 0 && (await list(X)).sent.length === 1 && !(await sees(X, A)));
ok('あとから自分も申請すると、その場で仲間になる', (await ask(A, X)) === 'friend' && (await sees(X, A)) && (await sees(A, X)) && (await list(X)).sent.length === 0);
ok('もう仲間なら、何も起きない', (await ask(X, A)) === 'friend' && (await list(A)).got.length === 0); await as(A, `select public.unfriend($1)`, [X]); ok('仲間をやめると見えなくなる', !(await sees(X, A)));
await ask(X, A); await as(A, `select public.answer_friend($1, true)`, [(await list(A)).got[0].id]); ok('OKすると、お互いに見える', (await sees(X, A)) && (await sees(A, X)) && (await db.query(`select 1 from public.friend_asks where from_user = $1`, [X])).rows.length === 0); await as(A, `select public.unfriend($1)`, [X]);
ok('自分・未ログインは申請できない', /own_record/.test(await fails(A, `select public.ask_friend($1)`, [await wid(A)])) && !!(await fails(null, `select public.ask_friend($1)`, [await wid(A)])) && !!(await fails(null, `select public.friend_ask_list()`)));
await as(A, `insert into public.blocks (blocked_user) values ($1)`, [X]); ok('非表示にした相手からは申請できない', /not_available/.test(await fails(X, `select public.ask_friend($1)`, [await wid(A)]))); await as(A, `delete from public.blocks`);
ok('裏口がない（表・仲間にする関数は直接使えない）', !!(await fails(X, `select * from public.friend_asks`)) && !!(await fails(X, `select * from public.meal_comments`)) && !!(await fails(null, `select * from public.meals`)) && !!(await fails(X, `insert into public.friend_asks (from_user, to_user) values ($1, $2)`, [A, X])) && !!(await fails(X, `select public.make_friends($1, $2)`, [X, A])) && !(await sees(X, A)));
// 通報
await as(B, `select public.report_shokudo($1, null, 'other')`, [m('03')]); await db.query(`insert into public.admins values ('${X}')`);
r = (await as(X, `select * from public.admin_reports()`)).rows; ok('通報が、いまの運営メニューに出る', r.length === 1 && /食堂の食事「焼き鮭定食/.test(r[0].reason), r);
// AIの上限
const claim = (u, d, mo) => as('service', `select public.claim_ai($1, $2, $3) as v`, [u, d, mo]).then((x) => x.rows[0].v);
ok('AIは1人1日の上限で止まる', (await claim(A, 2, 99)) === 'ok' && (await claim(A, 2, 99)) === 'ok' && (await claim(A, 2, 99)) === 'day_cap' && (await claim(B, 2, 99)) === 'ok');
ok('AIは全員1か月の上限で止まる', (await claim(B, 9, 3)) === 'month_cap');
ok('利用者は上限の仕組みを触れない', !!(await fails(A, `select public.claim_ai($1, 99, 99)`, [A])) && !!(await fails(A, `select * from public.ai_usage`)) && !!(await fails(A, `insert into public.ai_usage values ('${A}', current_date, 0)`)));
// 既存のジムが変わっていないか
r = (await as(B, `select * from public.gym_now()`)).rows; ok('共有ジムは今までどおり', r.length === 4 && !('meals' in r[0]), r.length);
console.log(results.join('\n')); const f = results.filter((x) => x.startsWith('FAIL')).length; console.log(`\n${results.length - f}/${results.length} passed`); process.exit(f ? 1 : 0);
