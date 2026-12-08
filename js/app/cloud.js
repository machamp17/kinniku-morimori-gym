// クラウド（Supabase）との通信。config.js が空なら何もしない（この端末だけのモード）。
// 私用データは本人の行だけ（RLS）。共有ジムは gym_now() が公開してよい列だけを返す。

import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { NG_MESSAGE, CONTACT_MESSAGE } from './ngwords.js';

export const enabled = !!(SUPABASE_URL && SUPABASE_KEY);
const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.116.0/+esm';
let client = null;
let session = null;
const listeners = new Set();

// 起動時に1回。確認メール・パスワード再設定のリンク（?code=）もここで処理される
export async function init() {
  if (!enabled) return null;
  try {
    const { createClient } = await import(LIB);
    client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
    });
    client.auth.onAuthStateChange((event, s) => {
      session = s;
      adminFlag = null; // 別の人がログインしたら聞き直す
      listeners.forEach((f) => f(event, s));
    });
    const { data } = await client.auth.getSession();
    session = data.session;
    // 確認リンクの ?code= を消して、画面の URL をきれいにする
    if (location.search.includes('code=')) history.replaceState(null, '', location.pathname + location.hash);
  } catch (e) {
    console.warn('cloud init failed', e);
    client = null;
  }
  return session;
}
export const ready = () => !!client;
export const user = () => session?.user || null;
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
const need = () => {
  if (!client) throw new Error('サーバーに接続できません（通信を確認してください）');
};

/* ---------- ログイン ---------- */
export async function signUp(email, password) {
  need();
  const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: redirect() } });
  if (error) throw new Error(jp(error));
  // 確認メールが必要な設定では session が null
  return { needsConfirm: !data.session };
}
export async function signIn(email, password) {
  need();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(jp(error));
}
export async function resendConfirm(email) {
  need();
  const { error } = await client.auth.resend({ type: 'signup', email, options: { emailRedirectTo: redirect() } });
  if (error) throw new Error(jp(error));
}
export async function resetPassword(email) {
  need();
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: redirect() });
  if (error) throw new Error(jp(error));
}
export async function updatePassword(password) {
  need();
  const { error } = await client.auth.updateUser({ password });
  if (error) throw new Error(jp(error));
}
export async function signOut(scope = 'local') {
  if (!client) return;
  await client.auth.signOut({ scope });
}

/* ---------- プロフィール ---------- */
export async function fetchProfile() {
  need();
  const { data, error } = await client.from('profiles').select('*').eq('user_id', user().id).maybeSingle();
  if (error) throw new Error(jp(error));
  return data;
}
export async function upsertProfile(p) {
  need();
  const { error } = await client.from('profiles').upsert({ user_id: user().id, ...p }, { onConflict: 'user_id' });
  if (error) throw new Error(/ng_word/.test(error.message) ? NG_MESSAGE : jp(error));
}

/* ---------- 記録 ---------- */
export async function fetchAll() {
  need();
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
  need();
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
  need();
  const { data, error } = await client.from('workouts').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(jp(error));
  return data;
}
export async function pushBody(row) {
  need();
  const { error } = await client.from('body_records').upsert({ user_id: user().id, ...row }, { onConflict: 'user_id,record_date' });
  if (error) throw new Error(jp(error));
}

/* ---------- 共有ジム ---------- */
export async function gymNow() {
  need();
  const { data, error } = await client.rpc('gym_now');
  if (error) throw new Error(jp(error));
  return data || [];
}
export async function toggleNice(workoutId) {
  need();
  const { data, error } = await client.rpc('toggle_nice', { p_workout: workoutId });
  if (error) throw new Error(/rate_limited/.test(error.message) ? '少し時間をおいてください' : /not_available/.test(error.message) ? 'この記録は表示期限が過ぎました' : jp(error));
  return data[0];
}
export async function block(workoutId) {
  need();
  const { error } = await client.rpc('block_by_workout', { p_workout: workoutId });
  if (error) throw new Error(jp(error));
}
export async function report(workoutId, reason) {
  need();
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
  need();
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
  need();
  const { data, error } = await client.rpc(fn, args);
  if (error) { const err = new Error(friendJp(error)); err.missing = missing(error); throw err; }
  return data;
};
export const myInviteCode = () => friendRpc('my_invite_code');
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
  need();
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
