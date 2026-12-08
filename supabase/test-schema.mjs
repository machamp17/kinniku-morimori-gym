// schema.sql を PGlite（組み込み PostgreSQL）で検証する。auth スキーマは Supabase 相当の最小限を用意
// 実行: npm i --no-save @electric-sql/pglite && node supabase/test-schema.mjs supabase/schema.sql
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const schema = readFileSync(process.argv[2], 'utf8');
const db = new PGlite();
const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
const results = [];
const ok = (name, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);

await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon;
  grant execute on function auth.uid() to authenticated, anon;
  insert into auth.users values ('${A}'), ('${B}');
`);
await db.exec(schema);
await db.exec(schema); // 2回流しても壊れないこと
ok('schema.sql を2回実行してもエラーなし', true);
await db.exec(`grant usage on schema public to authenticated, anon;
  grant all on all tables in schema public to authenticated;`);

async function as(uid, sql, params) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid || ''}', false); set role ${uid ? 'authenticated' : 'anon'};`);
  try { return await db.query(sql, params); } finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
async function fails(uid, sql, params) {
  try { await as(uid, sql, params); return null; } catch (e) { return e.message; }
}
const today = (await db.query(`select (now() at time zone 'Asia/Tokyo')::date as d`)).rows[0].d.toISOString().slice(0, 10);

// 準備: A は名前・内容を非公開、B は公開
await as(A, `insert into public.profiles (display_name, join_gym, show_name, show_content, look) values ('エー', true, false, false, '{"type":"male"}')`);
await as(B, `insert into public.profiles (display_name, join_gym, show_name, show_content) values ('ビー', true, true, true)`);
const wa = '10000000-0000-0000-0000-00000000000a';
const wb = '10000000-0000-0000-0000-00000000000b';
await as(A, `insert into public.workouts (id, record_date, entries, public_comment, first_completed_at, version) values ($1, $2, '[{"exId":"ex_side","sets":[{"kg":"8","reps":"15","done":true}]}]', '肩いい感じ', '2000-01-01', 99)`, [wa, today]);
await as(B, `insert into public.workouts (id, record_date, entries) values ($1, $2, '[{"exId":"ex_bench","sets":[{"kg":"60","reps":"10","done":true}]}]')`, [wb, today]);
await as(A, `insert into public.body_records (record_date, weight, kcal) values ($1, 70.8, 2100)`, [today]);

// 本人のみ
let r = await as(B, `select id from public.workouts`);
ok('他人の記録は読めない（RLS）', r.rows.length === 1 && r.rows[0].id === wb, `rows=${r.rows.length}`);
r = await as(B, `select * from public.body_records`);
ok('他人のからだ記録は読めない', r.rows.length === 0);
r = await as(B, `update public.workouts set public_comment = 'x' where id = $1`, [wa]);
ok('他人の記録は書き換えられない', (r.affectedRows ?? 0) === 0);
ok('未ログインは記録を読めない', !!(await fails(null, `select * from public.workouts`)) || (await as(null, `select * from public.workouts`)).rows.length === 0);
ok('未ログインは共有ジムを呼べない', !!(await fails(null, `select * from public.gym_now()`)));

// サーバーが時刻と version を決める
r = await db.query(`select first_completed_at, version, user_id from public.workouts where id = $1`, [wa]);
ok('初回完了時刻はサーバー時刻（送った値は無視）', r.rows[0].first_completed_at.getFullYear() > 2020);
ok('version は1から', r.rows[0].version === 1);
const fc = r.rows[0].first_completed_at.getTime();
ok('version が古い更新は競合で拒否', /version_conflict/.test(await fails(A, `update public.workouts set public_comment = 'a', version = 5 where id = $1`, [wa]) || ''));
await as(A, `update public.workouts set public_comment = '更新', version = 1 where id = $1`, [wa]);
r = await db.query(`select first_completed_at, version from public.workouts where id = $1`, [wa]);
ok('正しい version なら更新でき version+1', r.rows[0].version === 2);
ok('編集しても24時間の期限（初回完了時刻）は延びない', r.rows[0].first_completed_at.getTime() === fc);
ok('未来の日付は保存できない', /future_date/.test(await fails(A, `insert into public.workouts (id, record_date, entries) values (gen_random_uuid(), current_date + 5, '[]')`) || ''));
// 同じIDの再送は重複しない（upsert）
await as(B, `insert into public.workouts (id, record_date, entries, version) values ($1, $2, '[]', 1) on conflict (id) do update set entries = excluded.entries, version = excluded.version`, [wb, today]);
r = await db.query(`select count(*)::int n from public.workouts where id = $1`, [wb]);
ok('同じ記録の再送で重複しない', r.rows[0].n === 1);
await as(B, `update public.workouts set entries = '[{"exId":"ex_bench","sets":[{"kg":"60","reps":"10","done":true}]}]', version = 2 where id = $1`, [wb]);

// 共有ジム
r = await as(B, `select * from public.gym_now()`);
const cols = r.fields.map((f) => f.name);
const ra = r.rows.find((x) => x.workout_id === wa), rb = r.rows.find((x) => x.workout_id === wb);
ok('共有ジムに2人', r.rows.length === 2, `rows=${r.rows.length}`);
ok('体重・カロリー・内部ID・メールを返さない', !cols.some((c) => /weight|kcal|user_id|email/.test(c)), cols.join(','));
ok('名前OFFは「トレーニー」', ra.display_name === 'トレーニー');
ok('内容OFFは内容を返さない', ra.entries === null);
ok('名前・内容ONは返す', rb.display_name === 'ビー' && Array.isArray(rb.entries));
ok('自分の記録に is_me', rb.is_me === true && ra.is_me === false);
ok('ひとことは返す', ra.comment === '更新');

// ナイスセット
r = await as(B, `select * from public.toggle_nice($1)`, [wa]);
ok('ナイスセットできる', r.rows[0].niced === true && r.rows[0].nice_count === 1);
r = await as(B, `select * from public.toggle_nice($1)`, [wa]);
ok('もう一度押すと取り消し（1人1回）', r.rows[0].niced === false && r.rows[0].nice_count === 0);
ok('自分の記録には押せない', /own_record/.test(await fails(B, `select * from public.toggle_nice($1)`, [wb]) || ''));
ok('ナイスセット表へ直接は書けない', !!(await fails(B, `insert into public.nice_sets (workout_id) values ($1)`, [wa])));

// 期限と日付
await db.exec(`alter table public.workouts disable trigger workouts_before_write;
  update public.workouts set first_completed_at = now() - interval '24 hours' - interval '1 second' where id = '${wa}';`);
r = await as(B, `select * from public.gym_now()`);
ok('24時間を過ぎたら共有から外れる', !r.rows.some((x) => x.workout_id === wa));
r = await db.query(`select count(*)::int n from public.workouts where id = $1`, [wa]);
ok('期限切れでも記録は残る', r.rows[0].n === 1);
ok('期限切れの記録には応援できない', /not_available/.test(await fails(B, `select * from public.toggle_nice($1)`, [wa]) || ''));
await db.exec(`update public.workouts set first_completed_at = now() - interval '23 hours 59 minutes', record_date = (now() at time zone 'Asia/Tokyo')::date - 3 where id = '${wa}';`);
r = await as(B, `select * from public.gym_now()`);
ok('3日前の日付の入力は出席にしない', !r.rows.some((x) => x.workout_id === wa));
await db.exec(`update public.workouts set record_date = (now() at time zone 'Asia/Tokyo')::date - 1 where id = '${wa}';
  alter table public.workouts enable trigger workouts_before_write;`);
r = await as(B, `select * from public.gym_now()`);
ok('前日の日付なら出席', r.rows.some((x) => x.workout_id === wa));

// 公開OFF・非表示・運営停止
await as(A, `update public.profiles set join_gym = false`);
r = await as(B, `select * from public.gym_now()`);
ok('参加OFFで即座に外れる', !r.rows.some((x) => x.workout_id === wa));
await as(A, `update public.profiles set join_gym = true`);
await as(B, `select public.block_by_workout($1)`, [wa]);
r = await as(B, `select * from public.gym_now()`);
ok('非表示にした人は見えない', !r.rows.some((x) => x.workout_id === wa));
r = await as(A, `select * from public.gym_now()`);
ok('非表示は相手側の表示には影響しない', r.rows.some((x) => x.workout_id === wb));
await as(B, `select public.report_workout($1, 'テスト')`, [wa]);
r = await db.query(`select count(*)::int n from public.reports`);
ok('通報が運営キューに入る', r.rows[0].n === 1);
ok('通報一覧は利用者から読めない', (await as(B, `select * from public.reports`).catch(() => ({ rows: [] }))).rows.length === 0);
ok('本人は停止フラグを外せない', await (async () => { await db.query(`update public.profiles set suspended = true where user_id = $1`, [A]); await as(A, `update public.profiles set suspended = false`); return (await db.query(`select suspended from public.profiles where user_id = $1`, [A])).rows[0].suspended === true; })());

// 1日に分けて保存した記録は、まとめて1日分として出る
await db.query(`update public.profiles set suspended = false where user_id = $1`, [A]); // 前の試験で停止したのを戻す
const ins = (uid, date, exId) => as(uid, `insert into public.workouts (id, record_date, entries) values (gen_random_uuid(), $1, $2)`,
  [date, JSON.stringify([{ exId, sets: [{ kg: '20', reps: '10', done: true }] }])]);
await ins(B, (await db.query(`select ((now() at time zone 'Asia/Tokyo')::date - 1)::text d`)).rows[0].d, 'ex_yesterday');
await ins(B, today, 'ex_bench');
await ins(B, today, 'ex_walk');
r = await as(A, `select * from public.gym_now()`);
const bRow = r.rows.find((x) => x.display_name === 'ビー');
ok('同じ日に分けて保存した記録がまとまって出る', !!bRow && bRow.entries.length === 3 && bRow.entries.some((e) => e.exId === 'ex_bench') && bRow.entries.at(-1).exId === 'ex_walk', JSON.stringify(bRow && bRow.entries));
ok('別の日の記録は混ざらない', !!bRow && !bRow.entries.some((e) => e.exId === 'ex_yesterday'));
r = await as(A, `select * from public.gym_now()`);
ok('内容を非公開にしている人の分は返さない', r.rows.find((x) => x.is_me)?.entries === null);

// 応援メッセージ
const bLatest = (await as(B, `select * from public.gym_now()`)).rows.find((x) => x.is_me)?.workout_id;
const aLatest = (await as(A, `select * from public.gym_now()`)).rows.find((x) => x.is_me)?.workout_id;
await db.query(`delete from public.blocks`); // 前の試験の非表示を戻す
ok('ジムに出ている人へ応援を送れる', (await fails(A, `select public.send_cheer($1, '今日も頑張ってるね、ナイス')`, [bLatest])) === null);
r = await as(B, `select * from public.my_cheers()`);
ok('送られた人に届く', r.rows.length === 1 && r.rows[0].text === '今日も頑張ってるね、ナイス', `rows=${r.rows.length}`);
ok('名前を公開していない送り主は「トレーニー」', r.rows[0].from_name === 'トレーニー', r.rows[0].from_name);
ok('送った本人には自分あての応援は無い', (await as(A, `select * from public.my_cheers()`)).rows.length === 0);
ok('自分には送れない', /own_record/.test((await fails(B, `select public.send_cheer($1, 'ナイス')`, [bLatest])) || ''));
ok('51文字を超えると送れない', /too_long/.test((await fails(A, `select public.send_cheer($1, $2)`, [bLatest, 'あ'.repeat(51)])) || ''));
ok('空は送れない', /empty_text/.test((await fails(A, `select public.send_cheer($1, '   ')`, [bLatest])) || ''));
ok('卑猥な言葉は送れない', /ng_word/.test((await fails(A, `select public.send_cheer($1, 'ちんこ')`, [bLatest])) || ''));
ok('URL は送れない', /contact_info/.test((await fails(A, `select public.send_cheer($1, '続きは https://kintore.jp')`, [bLatest])) || ''));
ok('アカウント名は送れない', /contact_info/.test((await fails(A, `select public.send_cheer($1, 'インスタ @kin_trainee まで')`, [bLatest])) || ''));
ok('電話番号らしき数字は送れない', /contact_info/.test((await fails(A, `select public.send_cheer($1, '090-1234-5678')`, [bLatest])) || ''));
ok('ふつうの数字は送れる（100kg10回）', (await fails(A, `select public.send_cheer($1, '100kg10回すごい')`, [bLatest])) === null);
await as(A, `select public.send_cheer($1, 'その調子')`, [bLatest]);
ok('同じ相手に24時間で4件目は送れない', /too_many_to_one/.test((await fails(A, `select public.send_cheer($1, 'もう一回')`, [bLatest])) || ''));
ok('応援の表へ直接は書けない', !!(await fails(A, `insert into public.cheers (to_user, text) values ($1, 'x')`, [B])));
ok('他人あての応援は読めない', (await as(A, `select * from public.cheers`).catch(() => ({ rows: [] }))).rows.length === 0);
r = await as(B, `select * from public.my_cheers()`);
// ---- みんなにも見える応援 / ひみつ ----
const C = '00000000-0000-0000-0000-00000000000c';
await db.query(`insert into auth.users values ($1)`, [C]);
await as(C, `insert into public.profiles (display_name, join_gym, show_name, show_content) values ('シー', true, true, true)`);
await as(C, `insert into public.workouts (id, record_date, entries) values (gen_random_uuid(), $1, '[{"exId":"ex_squat","sets":[{"kg":"60","reps":"8","done":true}]}]')`, [today]);
let seen = await as(C, `select * from public.cheers_for($1)`, [bLatest]);
ok('第三者にも、相手に送られた応援が見える', seen.rows.length === 3 && seen.rows.some((x) => x.text === '今日も頑張ってるね、ナイス'), `rows=${seen.rows.length}`);
ok('送り主の名前は公開設定に従う（名前OFFは「トレーニー」）', seen.rows.every((x) => x.from_name === 'トレーニー'));
ok('自分が送った分は is_mine', (await as(A, `select * from public.cheers_for($1)`, [bLatest])).rows.every((x) => x.is_mine === true)
  && seen.rows.every((x) => x.is_mine === false));
// ひみつ: 相手にだけ届く（他の人には見えない）が、人数には数える
const cLatest = (await as(C, `select * from public.gym_now()`)).rows.find((x) => x.is_me)?.workout_id;
await as(B, `select public.send_cheer($1, 'ひみつのひとこと', true)`, [cLatest]);
ok('ひみつの応援も相手には届く', (await as(C, `select * from public.my_cheers()`)).rows.some((x) => x.text === 'ひみつのひとこと' && x.visible === false));
ok('ひみつの応援は他の人には見えない', !(await as(A, `select * from public.cheers_for($1)`, [cLatest])).rows.some((x) => x.text === 'ひみつのひとこと'));
const fifty = 'あ'.repeat(49) + 'い';
ok('50文字ちょうどは送れる', (await fails(A, `select public.send_cheer($1, $2, false)`, [cLatest, fifty])) === null);
ok('ひみつにしなければ他の人にも見える', (await as(B, `select * from public.cheers_for($1)`, [cLatest])).rows.some((x) => x.text === fifty));
// 引数を省いた呼び出し（古い画面）は、これまでどおり「みんなに見える」
ok('引数を省いた呼び出しも通り、みんなに見える', (await fails(B, `select public.send_cheer($1, '二引数のまま')`, [cLatest])) === null
  && (await as(A, `select * from public.cheers_for($1)`, [cLatest])).rows.some((x) => x.text === '二引数のまま'));
// 人数: 24時間に何人に送ったか・何人からもらったか
let gc = (await as(C, `select * from public.gym_now()`)).rows;
const rowOf = (rows, wid) => rows.find((x) => x.workout_id === wid);
ok('もらった人数が数えられる（ひみつも含む）', rowOf(gc, cLatest).cheers_got === 2, `got=${rowOf(gc, cLatest).cheers_got}`);
ok('同じ人から何件もらっても1人と数える', rowOf(gc, bLatest).cheers_got === 1, `got=${rowOf(gc, bLatest).cheers_got}`);
ok('送った人数が数えられる', rowOf(gc, aLatest).cheers_sent === 2 && rowOf(gc, bLatest).cheers_sent === 1, `A=${rowOf(gc, aLatest).cheers_sent} B=${rowOf(gc, bLatest).cheers_sent}`);
ok('人数の列は文面や送り主を含まない', !(await as(C, `select * from public.gym_now()`)).fields.some((f) => /text|from_user|to_user/.test(f.name)));
// 以前の版で送られた分（公開前提でなかったもの）は出さない
await db.query(`insert into public.cheers (from_user, to_user, text, visible) values ($1, $2, 'むかしの応援', false)`, [A, B]);
ok('公開前提でなかった応援は出さない', !(await as(C, `select * from public.cheers_for($1)`, [bLatest])).rows.some((x) => x.text === 'むかしの応援'));
ok('表への直接アクセスはできない', (await as(C, `select * from public.cheers`).catch(() => ({ rows: [] }))).rows.length === 0);
// もらった本人が公開から外す
const hideId = seen.rows[0].id;
await as(C, `select public.hide_cheer($1)`, [hideId]);
ok('他人は公開から外せない', (await as(C, `select * from public.cheers_for($1)`, [bLatest])).rows.length === 3);
await as(B, `select public.hide_cheer($1)`, [hideId]);
ok('もらった本人は公開から外せる（他の人からは消える）', (await as(C, `select * from public.cheers_for($1)`, [bLatest])).rows.length === 2);
ok('外しても本人の「もらった応援」には残る', (await as(B, `select * from public.my_cheers()`)).rows.some((x) => x.id === hideId));
// 非表示
await db.query(`insert into public.blocks (user_id, blocked_user) values ($1, $2)`, [C, A]);
ok('見る人が非表示にした人の応援は出ない', (await as(C, `select * from public.cheers_for($1)`, [bLatest])).rows.length === 0);
await db.query(`delete from public.blocks where user_id = $1`, [C]);
await db.query(`insert into public.blocks (user_id, blocked_user) values ($1, $2)`, [B, A]);
ok('受け取った人が非表示にした人の応援は、他の人にも出ない', (await as(C, `select * from public.cheers_for($1)`, [bLatest])).rows.length === 0);
await db.query(`delete from public.blocks where user_id = $1`, [B]);
ok('ジムに出ていない記録の応援は見られない', (await as(C, `select * from public.cheers_for($1)`, ['00000000-0000-0000-0000-0000000000ff'])).rows.length === 0);
ok('未ログインは見られない', !!(await fails(null, `select * from public.cheers_for($1)`, [bLatest])));
await db.query(`update public.cheers set visible = true where text <> 'むかしの応援'`);
ok('未読のうちは read_at が空', r.rows.every((x) => x.read_at === null));
await as(B, `select public.mark_cheers_read()`);
ok('既読にできる', (await as(B, `select * from public.my_cheers()`)).rows.every((x) => x.read_at !== null));
// 非表示・通報
const cid = r.rows[0].id;
await as(B, `select public.report_cheer($1)`, [cid]);
ok('応援を通報すると運営に届き、送り主が非表示になる',
  (await db.query(`select count(*)::int n from public.reports where reason like '応援メッセージ:%'`)).rows[0].n === 1
  && (await db.query(`select count(*)::int n from public.blocks where user_id = $1 and blocked_user = $2`, [B, A])).rows[0].n === 1);
ok('非表示にした人からの応援は一覧から消える', (await as(B, `select * from public.my_cheers()`)).rows.length === 0);
ok('非表示にした相手には送れない', /not_available/.test((await fails(A, `select public.send_cheer($1, 'やあ')`, [bLatest])) || ''));
ok('ジムに出ていない記録には送れない', /not_available/.test((await fails(B, `select public.send_cheer($1, 'やあ')`, ['00000000-0000-0000-0000-0000000000ff'])) || ''));

// 「この人を非表示」は取り消せる（通報による自動ブロックも含めて）
await as(B, `select public.unblock_by_cheer($1)`, [cid]);
ok('非表示(ブロック)は取り消せる', (await db.query(`select count(*)::int n from public.blocks where user_id = $1 and blocked_user = $2`, [B, A])).rows[0].n === 0);
ok('取り消すと、もらった応援の一覧に戻ってくる', (await as(B, `select * from public.my_cheers()`)).rows.some((x) => x.id === cid));
ok('自分あてでない応援からは取り消せない', /not_available/.test((await fails(C, `select public.unblock_by_cheer($1)`, [cid])) || ''));

// 「他の人には見せない」も取り消せる
await as(B, `select public.hide_cheer($1)`, [cid]);
ok('hide_cheer で非公開にできる', (await db.query(`select visible from public.cheers where id = $1`, [cid])).rows[0].visible === false);
await as(C, `select public.hide_cheer($1)`, [cid]);
ok('他人の応援は hide_cheer できない（無視される）', (await db.query(`select visible from public.cheers where id = $1`, [cid])).rows[0].visible === false);
await as(B, `select public.show_cheer($1)`, [cid]);
ok('show_cheer で公開に戻せる', (await db.query(`select visible from public.cheers where id = $1`, [cid])).rows[0].visible === true);
await as(B, `select public.hide_cheer($1)`, [cid]); // 次の確認のため、もう一度非公開に
await as(C, `select public.show_cheer($1)`, [cid]); // Cはこの応援の受取人ではないので無視されるはず
ok('他人は show_cheer もできない（無視される）', (await db.query(`select visible from public.cheers where id = $1`, [cid])).rows[0].visible === false);
await as(B, `select public.show_cheer($1)`, [cid]); // 後続の確認のため公開に戻す

// もらった応援は宝物。7日を過ぎても・相手を非表示にしていても、自分の履歴からは消えない
await db.query(`insert into public.cheers (from_user, to_user, text, visible, created_at) values ($1, $2, '10日前の応援', true, now() - interval '10 days')`, [A, B]);
let hist = await as(B, `select * from public.cheer_history()`);
ok('7日を過ぎても履歴には残る（もらった応援は宝物）', hist.rows.some((x) => x.text === '10日前の応援'));
ok('履歴には今ブロック中かが分かる（まだブロックしていない）', hist.rows.find((x) => x.text === '10日前の応援').blocked === false);
await as(B, `select public.block_by_cheer($1)`, [cid]);
hist = await as(B, `select * from public.cheer_history()`);
ok('相手を非表示にしても、履歴からは消えない', hist.rows.some((x) => x.text === '10日前の応援'));
ok('ただし blocked フラグが立つ', hist.rows.find((x) => x.text === '10日前の応援').blocked === true);
await as(B, `select public.unblock_by_cheer($1)`, [cid]);
ok('他人の履歴は見られない', !(await as(C, `select * from public.cheer_history()`)).rows.some((x) => x.text === '10日前の応援'));
ok('未ログインは履歴を見られない', !!(await fails(null, `select * from public.cheer_history()`)));
const page1 = hist.rows;
ok('一度に返すのは60件まで', page1.length <= 60);
const oldest = page1[page1.length - 1].created_at;
const page2 = await as(B, `select * from public.cheer_history($1)`, [oldest]);
ok('p_before を渡すと、それより前だけを追加で取れる（もっと見る）', page2.rows.every((x) => new Date(x.created_at) < new Date(oldest)));

await db.exec(`delete from public.blocks; delete from public.cheers; delete from public.reports where reason like '応援メッセージ:%';`);
ok('準備: 応援の試験あと片付け', !!aLatest);

// 友達紹介
r = await as(C, `select * from public.gym_now()`);
ok('友達になる前は is_friend が偽', rowOf(r.rows, aLatest)?.is_friend === false, JSON.stringify(rowOf(r.rows, aLatest)));

const codeA = (await as(A, `select public.my_invite_code() as v`)).rows[0].v;
ok('紹介コードが作られる', typeof codeA === 'string' && codeA.length > 0, codeA);
ok('もう一度呼んでも同じコードのまま', (await as(A, `select public.my_invite_code() as v`)).rows[0].v === codeA);
ok('未ログインはコードを作れない', !!(await fails(null, `select public.my_invite_code()`)));
ok('自分のコードでは友達になれない', /own_record/.test((await fails(A, `select * from public.accept_invite($1)`, [codeA])) || ''));
ok('存在しないコードは使えない', /not_available/.test((await fails(C, `select * from public.accept_invite($1)`, ['nosuchcode1'])) || ''));

r = await as(C, `select * from public.accept_invite($1)`, [codeA]);
ok('コードを踏むと友達になる', r.rows.length === 1, JSON.stringify(r.rows));
ok('紹介してくれた人の名前が返る（非公開なので「トレーニー」）', r.rows[0].friend_name === 'トレーニー', r.rows[0].friend_name);
ok('もう一度踏んでもエラーにならない（何度でも踏める）', (await fails(C, `select * from public.accept_invite($1)`, [codeA])) === null);

let fr = await as(A, `select * from public.my_friends()`);
ok('友達一覧に相手が出る', fr.rows.some((x) => x.friend_id === C), JSON.stringify(fr.rows));
fr = await as(C, `select * from public.my_friends()`);
ok('お互いに友達になる', fr.rows.some((x) => x.friend_id === A));

const codeC = (await as(C, `select public.my_invite_code() as v`)).rows[0].v;
await as(B, `select * from public.accept_invite($1)`, [codeC]);
fr = await as(B, `select * from public.my_friends()`);
ok('名前を公開している人はその名前が出る', fr.rows.find((x) => x.friend_id === C)?.display_name === 'シー', JSON.stringify(fr.rows));
ok('友達の表は利用者から直接は読めない', (await as(B, `select * from public.friends`).catch(() => ({ rows: [] }))).rows.length === 0);
ok('友達の表へ直接は書けない', !!(await fails(B, `insert into public.friends (friend_id) values ($1)`, [A])));
ok('未ログインは友達一覧を見られない', !!(await fails(null, `select * from public.my_friends()`)));

r = await as(C, `select * from public.gym_now()`);
ok('友達になると is_friend が真になる', rowOf(r.rows, aLatest)?.is_friend === true, JSON.stringify(rowOf(r.rows, aLatest)));
r = await as(A, `select * from public.gym_now()`);
ok('相手側から見ても is_friend が真（お互い）', rowOf(r.rows, cLatest)?.is_friend === true, JSON.stringify(rowOf(r.rows, cLatest)));

await as(A, `select public.unfriend($1)`, [C]);
fr = await as(A, `select * from public.my_friends()`);
ok('友達をやめると自分の一覧から消える', !fr.rows.some((x) => x.friend_id === C));
fr = await as(C, `select * from public.my_friends()`);
ok('やめると相手の一覧からも消える（お互い）', !fr.rows.some((x) => x.friend_id === A));
fr = await as(B, `select * from public.my_friends()`);
ok('関係のない人の友達には影響しない', fr.rows.some((x) => x.friend_id === C));

// 使ってほしくない言葉
await db.query(`update public.profiles set suspended = false where user_id = $1`, [A]);
const badIns = (uid, text) => fails(uid, `insert into public.workouts (id, record_date, entries, public_comment) values (gen_random_uuid(), $1, '[]', $2)`, [today, text]);
ok('卑猥な言葉のひとことは保存できない', /ng_word/.test((await badIns(B, 'ちんこ最高')) || ''));
ok('伏せ字・全角・カタカナでも弾く', /ng_word/.test((await badIns(B, 'ﾁ*ﾝ*ｺ')) || '') && /ng_word/.test((await badIns(B, 'ＦＵＣＫ')) || ''));
ok('ふつうのひとことは保存できる', (await badIns(B, '今日は21世紀最高の胸の日。田中くんに勝った')) === null);
ok('卑猥な表示名は保存できない', /ng_word/.test((await fails(A, `update public.profiles set display_name = 'まんこ'`)) || ''));
ok('言葉の一覧は利用者から読めない', (await as(B, `select * from public.ng_words`).catch(() => ({ rows: [] }))).rows.length === 0);

// 運営メニュー
ok('管理者でなければ is_admin は偽', (await as(B, `select public.is_admin() as v`)).rows[0].v === false);
ok('管理者でなければ通報一覧は空', (await as(B, `select * from public.admin_reports()`)).rows.length === 0);
ok('管理者でなければひとことを消せない', /forbidden/.test((await fails(B, `select public.admin_clear_comment($1)`, [wa])) || ''));
ok('管理者表は利用者から読めない', (await as(B, `select * from public.admins`).catch(() => ({ rows: [] }))).rows.length === 0);
ok('管理者は利用者からは増やせない', !!(await fails(B, `insert into public.admins (user_id) values ($1)`, [B])));
await db.query(`insert into public.admins (user_id) values ($1)`, [B]); // 運営がダッシュボードで登録
ok('登録した人は is_admin が真', (await as(B, `select public.is_admin() as v`)).rows[0].v === true);
r = await as(B, `select * from public.admin_reports()`);
ok('管理者は通報一覧を見られる', r.rows.length === 1 && r.rows[0].target_user === A, `rows=${r.rows.length}`);
ok('通報一覧に相手のひとことが載る', !!r.rows[0].comment);
const rid = r.rows[0].report_id;
await as(B, `select public.admin_clear_comment($1)`, [wa]);
ok('管理者はひとことを消せる（記録は残る）', (await db.query(`select public_comment, entries from public.workouts where id = $1`, [wa])).rows[0].public_comment === null
  && (await db.query(`select count(*)::int n from public.workouts where id = $1`, [wa])).rows[0].n === 1);
r = await as(A, `select * from public.gym_now()`);
ok('消したひとことは共有ジムからも消える', !r.rows.some((x) => x.workout_id === wa && x.comment));
await as(B, `select public.admin_set_suspended($1, true)`, [A]);
ok('管理者は共有ジムから外せる', (await db.query(`select suspended from public.profiles where user_id = $1`, [A])).rows[0].suspended === true);
await as(A, `update public.profiles set display_name = 'エー'`);
ok('外された本人は自分で戻せない', (await db.query(`select suspended from public.profiles where user_id = $1`, [A])).rows[0].suspended === true);
await as(B, `select public.admin_set_suspended($1, false)`, [A]);
ok('管理者は戻せる', (await db.query(`select suspended from public.profiles where user_id = $1`, [A])).rows[0].suspended === false);
await as(B, `select public.admin_resolve_report($1, 'resolved')`, [rid]);
ok('対応済みにすると通報一覧から消える', (await as(B, `select * from public.admin_reports()`)).rows.length === 0);
await as(B, `select public.admin_ng_word('あばれんぼう', true)`);
ok('管理者は言葉を足せる', /ng_word/.test((await badIns(A, 'あばれんぼう参上')) || ''));
ok('足した言葉は一覧に出る', (await as(B, `select * from public.admin_ng_words()`)).rows.some((x) => x.word === 'あばれんぼう'));
await as(B, `select public.admin_ng_word('あばれんぼう', false)`);
ok('管理者は言葉を外せる', (await badIns(A, 'あばれんぼう参上')) === null);

console.log(results.join('\n'));
console.log(`\n${results.filter((x) => x.startsWith('PASS')).length}/${results.length} passed`);
