// クラウド（Supabase）との通信。config.js が空なら何もしない（この端末だけのモード）。
// 私用データは本人の行だけ（RLS）。共有ジムは gym_now() が公開してよい列だけを返す。

import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { NG_MESSAGE, CONTACT_MESSAGE } from './ngwords.js';

export const enabled = !!(SUPABASE_URL && SUPABASE_KEY);
// 外部の配信元から何本も取り寄せると遅いので、1ファイルにまとめて同梱（supabase-js 2.116.0・MIT）
const LIB = '../vendor/supabase.js';
let client = null;
let session = null;
const listeners = new Set();

// 前回のログインの控え（supabase-js がこの端末に保存しているもの）。サーバーの確認を待たずに画面を出すために使う。
// 記録の読み書きはすべてサーバーが本人確認するので、ここは表示の先出しだけに使う
let remembered = null;
export function rememberedUser() {
  if (!enabled) return null;
  try {
    const ref = new URL(SUPABASE_URL).hostname.split('.')[0];
    let raw = localStorage.getItem(`sb-${ref}-auth-token`) || '';
    if (raw.startsWith('base64-')) raw = atob(raw.slice(7).replace(/-/g, '+').replace(/_/g, '/'));
    const u = JSON.parse(raw || 'null')?.user;
    remembered = u?.id ? { id: u.id, email: u.email } : null;
  } catch (e) { remembered = null; }
  return remembered;
}

let initing = null;
export const init = () => (initing ||= connect());
// 起動時に1回。確認メール・パスワード再設定のリンク（?code=）もここで処理される
async function connect() {
  if (!enabled) return null;
  try {
    const { createClient } = await import(LIB);
    client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
    });
    client.auth.onAuthStateChange((event, s) => {
      session = s;
      if (s || event !== 'INITIAL_SESSION') remembered = null; // 本物の状態が分かったら控えは使わない
      adminFlag = null; // 別の人がログインしたら聞き直す
      listeners.forEach((f) => f(event, s));
    });
    const { data, error } = await client.auth.getSession();
    session = data.session;
    // 電波が無くて確認できなかっただけなら、ログアウト扱いにせず控えで続ける
    if (session || !error || error.name !== 'AuthRetryableFetchError') remembered = null;
    // 確認リンクの ?code= を消して、画面の URL をきれいにする
    if (location.search.includes('code=')) history.replaceState(null, '', location.pathname + location.hash);
  } catch (e) {
    console.warn('cloud init failed', e);
    client = null;
  }
  return session;
}
export const ready = () => !!client;
export const user = () => session?.user || remembered;
export const onAuth = (f) => listeners.add(f);

const redirect = () => location.origin + location.pathname;
const jp = (e) => {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/Invalid login credentials/i.test(m)) return 'メールアドレスかパスワードが違います';
  if (/Email not confirmed/i.test(m)) return 'メールアドレスの確認がまだです。届いたメールのリンクを開いてください';
  if (/already registered|already been registered/i.test(m)) return 'このメールアドレスは登録済みです。ログインしてください';
  if (/Password should be at least/i.test(m)) return 'パスワードが短すぎます';
  if (/rate limit|too many/i.test(m)) return '短時間に操作が多すぎます。少し待ってからもう一度お試しください';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return '通信できませんでした。電波の良い所でもう一度お試しください';
  return m;
};
// 起動直後は接続の準備を待ってから通信する（画面は先に出ている）
const need = async () => {
  if (!client && initing) await initing;
  if (!client) throw new Error('サーバーに接続できません（通信を確認してください）');
};

/* ---------- ログイン ---------- */
export async function signUp(email, password) {
  await need();
  const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: redirect() } });
  if (error) throw new Error(jp(error));
  // 確認メールが必要な設定では session が null
  return { needsConfirm: !data.session };
}
export async function signIn(email, password) {
  await need();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(jp(error));
}
export async function resendConfirm(email) {
  await need();
  const { error } = await client.auth.resend({ type: 'signup', email, options: { emailRedirectTo: redirect() } });
  if (error) throw new Error(jp(error));
}
export async function resetPassword(email) {
  await need();
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: redirect() });
  if (error) throw new Error(jp(error));
}
export async function updatePassword(password) {
  await need();
  const { error } = await client.auth.updateUser({ password });
  if (error) throw new Error(jp(error));
}
export async function signOut(scope = 'local') {
  if (!client) return;
  await client.auth.signOut({ scope });
}

/* ---------- プロフィール ---------- */
export async function fetchProfile() {
  await need();
  const { data, error } = await client.from('profiles').select('*').eq('user_id', user().id).maybeSingle();
  if (error) throw new Error(jp(error));
  return data;
}
export async function upsertProfile(p) {
  await need();
  const { error } = await client.from('profiles').upsert({ user_id: user().id, ...p }, { onConflict: 'user_id' });
  if (error) throw new Error(/ng_word/.test(error.message) ? NG_MESSAGE : jp(error));
}

/* ---------- 記録 ---------- */
export async function fetchAll() {
  await need();
  const [w, b] = await Promise.all([
    client.from('workouts').select('*').order('record_date', { ascending: false }),
    client.from('body_records').select('*'),
  ]);
  if (w.error) throw new Error(jp(w.error));
  if (b.error) throw new Error(jp(b.error));
  return { workouts: w.data, body: b.data };
}
// 同じIDの再送は上書き（重複しない）。version が合わない時は 'version_conflict'
export async function pushWorkout(row) {
  await need();
  const { data, error } = await client.from('workouts').upsert(row, { onConflict: 'id' }).select().single();
  if (error) {
    const err = new Error(jp(error));
    if (/version_conflict/.test(error.message)) err.conflict = true;
    if (/future_date/.test(error.message)) err.message = '未来の日付には記録できません';
    if (/ng_word/.test(error.message)) { err.ngWord = true; err.message = NG_MESSAGE; }
    throw err;
  }
  return data;
}
export async function fetchWorkout(id) {
  await need();
  const { data, error } = await client.from('workouts').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(jp(error));
  return data;
}
export async function pushBody(row) {
  await need();
  const { error } = await client.from('body_records').upsert({ user_id: user().id, ...row }, { onConflict: 'user_id,record_date' });
  if (error) throw new Error(jp(error));
}

/* ---------- 共有ジム ---------- */
export async function gymNow() {
  await need();
  const { data, error } = await client.rpc('gym_now');
  if (error) throw new Error(jp(error));
  return data || [];
}
export async function toggleNice(workoutId) {
  await need();
  const { data, error } = await client.rpc('toggle_nice', { p_workout: workoutId });
  if (error) throw new Error(/rate_limited/.test(error.message) ? '少し時間をおいてください' : /not_available/.test(error.message) ? 'この記録は表示期限が過ぎました' : jp(error));
  return data[0];
}
export async function block(workoutId) {
  await need();
  const { error } = await client.rpc('block_by_workout', { p_workout: workoutId });
  if (error) throw new Error(jp(error));
}
export async function report(workoutId, reason) {
  await need();
  const { error } = await client.rpc('report_workout', { p_workout: workoutId, p_reason: reason || '' });
  if (error) throw new Error(/rate_limited/.test(error.message) ? '通報が多すぎます。時間をおいてください' : jp(error));
}

/* ---------- 応援メッセージ ----------
 * サーバーにまだ関数が入っていない時（SQL 未実行）は missing を立てて、画面側で黙って隠す */
const cheerJp = (e) => {
  const m = e.message || '';
  if (/Could not find the function|PGRST202|does not exist/i.test(m)) return 'この機能はまだサーバーに入っていません';
  if (/ng_word/.test(m)) return NG_MESSAGE;
  if (/contact_info/.test(m)) return CONTACT_MESSAGE;
  if (/too_long/.test(m)) return '50文字までです';
  if (/empty_text/.test(m)) return 'メッセージを入力してください';
  if (/too_many_to_one/.test(m)) return '同じ人には1日3件までです';
  if (/rate_limited/.test(m)) return '送りすぎです。少し時間をおいてください';
  if (/own_record/.test(m)) return '自分には送れません';
  if (/not_available/.test(m)) return 'いまはできません（表示期限が過ぎたか、対象が見つかりません）';
  return jp(e);
};
const missing = (e) => /Could not find the function|PGRST202/i.test(e.message || '');
const cheerRpc = async (fn, args) => {
  await need();
  const { data, error } = await client.rpc(fn, args);
  if (error) { const err = new Error(cheerJp(error)); err.missing = missing(error); throw err; }
  return data;
};
// ふつうの応援は2引数のまま呼ぶ（サーバーが古くても通る）。ひみつの時だけ p_secret を付ける
export const sendCheer = (workoutId, text, secret = false) =>
  cheerRpc('send_cheer', secret ? { p_workout: workoutId, p_text: text, p_secret: true } : { p_workout: workoutId, p_text: text });
export const cheersFor = (workoutId) => cheerRpc('cheers_for', { p_workout: workoutId });
export const hideCheer = (id) => cheerRpc('hide_cheer', { p_cheer: id });
export const showCheer = (id) => cheerRpc('show_cheer', { p_cheer: id });
export const myCheers = () => cheerRpc('my_cheers');
export const markCheersRead = () => cheerRpc('mark_cheers_read');
export const blockByCheer = (id) => cheerRpc('block_by_cheer', { p_cheer: id });
export const unblockByCheer = (id) => cheerRpc('unblock_by_cheer', { p_cheer: id });
export const reportCheer = (id) => cheerRpc('report_cheer', { p_cheer: id });
// もらった応援の恒久履歴（宝物。7日を過ぎても・相手を非表示にしていても残る）
export const cheerHistory = (before) => cheerRpc('cheer_history', before ? { p_before: before } : undefined);

/* ---------- 友達（ジム仲間紹介） ----------
 * 自分の紹介リンクを送り、開いた人とお互いに友達になる。サーバーに関数が無い時は missing を立てる */
const friendJp = (e) => {
  const m = e.message || '';
  if (/Could not find the function|PGRST202|does not exist/i.test(m)) return 'この機能はまだサーバーに入っていません';
  if (/own_record/.test(m)) return '自分の招待リンクです';
  if (/not_available/.test(m)) return 'この招待リンクは使えません';
  return jp(e);
};
const friendRpc = async (fn, args) => {
  await need();
  const { data, error } = await client.rpc(fn, args);
  if (error) { const err = new Error(friendJp(error)); err.missing = missing(error); throw err; }
  return data;
};
export const myInviteCode = () => friendRpc('my_invite_code');
export const resetInviteCode = () => friendRpc('reset_invite_code');
export async function acceptInvite(code) {
  const rows = await friendRpc('accept_invite', { p_code: code });
  return rows?.[0]?.friend_name || null;
}
export const myFriends = () => friendRpc('my_friends');
export const unfriend = (id) => friendRpc('unfriend', { p_friend: id });

/* ---------- 運営メニュー（管理者だけ。管理者でなければ空か forbidden） ---------- */
let adminFlag = null; // 1セッション1回だけ聞く
export async function isAdmin() {
  if (!client || !user()) return false;
  if (adminFlag !== null) return adminFlag;
  const { data, error } = await client.rpc('is_admin');
  adminFlag = !error && data === true;
  return adminFlag;
}
export const forgetAdmin = () => (adminFlag = null);
const adminRpc = async (fn, args) => {
  await need();
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(/forbidden/.test(error.message) ? '運営の権限がありません' : jp(error));
  return data;
};
export const adminReports = () => adminRpc('admin_reports');
export const adminComments = () => adminRpc('admin_comments');
export const adminClearComment = (workoutId) => adminRpc('admin_clear_comment', { p_workout: workoutId });
export const adminSetSuspended = (userId, on) => adminRpc('admin_set_suspended', { p_user: userId, p_on: on });
export const adminResolveReport = (reportId, status) => adminRpc('admin_resolve_report', { p_report: reportId, p_status: status });
export const adminNgWords = () => adminRpc('admin_ng_words');
export const adminNgWord = (word, add) => adminRpc('admin_ng_word', { p_word: word, p_add: add });

/* ---------- 食堂（食事の記録） ----------
 * supabase/shokudo.sql を入れるまでは missing が立ち、画面側はタブごと隠す（今までのジムだけで動く） */
const foodErr = (e) => {
  const m = e.message || '';
  const err = new Error(/too_many_to_one/.test(m) ? '同じ人には1日10件までです' : /future_date/.test(m) ? '未来の時刻には記録できません'
    : /bad_photo|mime|exceeded the maximum/i.test(m) ? 'この写真は保存できませんでした' : /not_available/.test(m) ? '相手が見つからないか、いまは送れません' : cheerJp(e));
  err.missing = missing(e) || /PGRST205|Could not find the table/i.test(`${e.code} ${m}`);
  return err;
};
const foodRpc = async (fn, args) => {
  await need();
  const { data, error } = await client.rpc(fn, args);
  if (error) throw foodErr(error);
  return data;
};
export const shokudoNow = () => foodRpc('shokudo_now');
export const mealsOf = (owner, from, to) => foodRpc('meals_of', { p_owner: owner, p_from: from.toISOString(), p_to: to.toISOString() });
export const firstMealOf = (owner) => foodRpc('first_meal_of', { p_owner: owner });
export const mealTalk = (owner, from, to) => foodRpc('meal_talk', { p_owner: owner, p_from: from.toISOString(), p_to: to.toISOString() });
export const sendMealComment = (mealId, to, text, kind) => foodRpc('send_meal_comment', { p_meal: mealId, p_to: to, p_text: text, p_kind: kind });
export const removeMealComment = (id) => foodRpc('remove_meal_comment', { p_id: id });
export const markMealTalkRead = () => foodRpc('mark_meal_talk_read');
export const teamWeek = (from, to) => foodRpc('team_week', { p_from: from, p_to: to });
export const reportShokudo = (mealId, commentId, reason) => foodRpc('report_shokudo', { p_meal: mealId, p_comment: commentId, p_reason: reason });
// 仲間の申請
export const askFriend = (workoutId) => foodRpc('ask_friend', { p_workout: workoutId });
export const friendAsks = () => foodRpc('friend_ask_list');
export const answerFriend = (id, ok) => foodRpc('answer_friend', { p_id: id, p_ok: ok });
const ownRow = async (table, row) => {
  await need();
  const { error } = await client.from(table).upsert({ user_id: user().id, ...row }, { onConflict: 'user_id' });
  if (error) throw foodErr(error);
};
export const joinShokudo = (shareWeek) => ownRow('shokudo_members', { share_week: shareWeek });
export async function myShokudo() {
  await need();
  const { data, error } = await client.from('shokudo_members').select('*').eq('user_id', user().id).maybeSingle();
  if (error) throw foodErr(error);
  return data;
}
export async function leaveShokudo() {
  await need();
  const { error } = await client.from('shokudo_members').delete().eq('user_id', user().id);
  if (error) throw foodErr(error);
}
// 1日の目安（身長・体重など）。本人だけが読める
export async function fetchGoal() {
  await need();
  const { data, error } = await client.from('nutrition_goals').select('data').eq('user_id', user().id).maybeSingle();
  if (error) throw foodErr(error);
  return data?.data || {};
}
export const saveGoal = (data) => ownRow('nutrition_goals', { data });

const thumbOf = (path) => path.replace(/\.jpg$/, '_s.jpg');
export async function saveMeal(row, photo, thumb) {
  await need();
  const box = client.storage.from('meals');
  if (photo) {
    const path = `${user().id}/${crypto.randomUUID()}.jpg`;
    const up = await Promise.all([box.upload(path, photo, { contentType: 'image/jpeg' }), box.upload(thumbOf(path), thumb, { contentType: 'image/jpeg' })]);
    const bad = up.find((x) => x.error);
    if (bad) throw foodErr(bad.error);
    row = { ...row, photo_path: path };
  }
  const { data, error } = await client.from('meals').upsert(row, { onConflict: 'id' }).select().single();
  if (error) {
    if (photo) box.remove([row.photo_path, thumbOf(row.photo_path)]).catch(() => {});
    throw foodErr(error);
  }
  return data;
}
export async function deleteMeal(meal) {
  await need();
  const { error } = await client.from('meals').delete().eq('id', meal.id);
  if (error) throw foodErr(error);
  if (!meal.photo_path) return;
  // 同じ写真を使い回している記録がなければ、写真も消す
  const { data } = await client.from('meals').select('id').eq('photo_path', meal.photo_path).limit(1);
  if (data && !data.length) await client.storage.from('meals').remove([meal.photo_path, thumbOf(meal.photo_path)]);
}
// 写真は非公開の置き場にあるので、見てよい人にだけ期限つきの URL が出る。1時間は使い回す
const signed = new Map();
export async function mealPhotos(paths, small = false) {
  const want = [...new Set(paths.filter(Boolean).map((p) => (small ? thumbOf(p) : p)))];
  const ask = want.filter((p) => !(signed.get(p)?.until > Date.now()));
  if (ask.length) {
    await need();
    const { data, error } = await client.storage.from('meals').createSignedUrls(ask, 3600);
    if (error) throw foodErr(error);
    for (const x of data) if (x.signedUrl) signed.set(x.path, { url: x.signedUrl, until: Date.now() + 50 * 60e3 });
  }
  return (path) => (path && signed.get(small ? thumbOf(path) : path)?.url) || '';
}
// AI コーチ。鍵はサーバー側にだけある。戻り値: { ok, reason }
export async function reviewMeal(id, redo = false) {
  await need();
  const { data, error } = await client.functions.invoke('meal-review', { body: { meal_id: id, redo } });
  if (!error) return { ok: !!data?.food, reason: data?.food ? '' : 'not_food', meal: data };
  let reason = '';
  try { reason = (await error.context.json()).error; } catch (e) { /* 受け口が未設置・電波なし */ }
  return { ok: false, reason: reason || 'ai_off' };
}
// 計算の内訳は本人の分だけ読める（表の行は本人にしか見えない）。無ければ空
export async function mealItems(id) {
  await need();
  const { data } = await client.from('meals').select('items').eq('id', id).maybeSingle();
  return Array.isArray(data?.items) ? data.items : [];
}
export const forgetFood = () => signed.clear();
