// 食堂の計算だけを集めた部品（画面にも通信にも触れない）。検証は tools/test-food.mjs

/* ---------- 1日の目安 ----------
 * 基礎代謝: 国立健康・栄養研究所の式。活動の係数: 日本人の食事摂取基準（2025年版）の身体活動レベル。
 * 減らす量は「基礎代謝を下回らない」「1か月に体重の4%まで」「年代ごとの望ましい BMI の下限まで」に収める */
export function plan(x) {
  const w = +x.w, h = +x.h, a = +x.age;
  if (!(a >= 10 && a <= 99 && h >= 120 && h <= 220 && w >= 30 && w <= 250 && (x.s === 'm' || x.s === 'f'))) return null;
  if (a < 18) return { warn: '18歳未満の方は、成長に必要な量が人によって大きく違うため、目安を計算していません。食事の記録とコメントはそのまま使えます。' };
  const bmr = ((0.0481 * w + 0.0234 * h - 0.0138 * a - (x.s === 'f' ? 0.9708 : 0.4235)) * 1000) / 4.186;
  const lv = a < 65 ? [1.5, 1.75, 2] : a < 75 ? [1.5, 1.7, 1.9] : [1.4, 1.7, 1.7];
  const use = bmr * lv[{ lo: 0, mid: 1, hi: 2 }[x.act] ?? 1];
  const m2 = (h / 100) ** 2;
  const minW = Math.ceil((a < 50 ? 18.5 : a < 65 ? 20 : 21.5) * m2 * 10) / 10;
  const o = { bmr, use, cut: 0, warn: '' };
  let k = use;
  if (x.m === 'bulk') k = use + 300;
  if (x.m === 'cut') {
    const l = +x.lose || 0, mo = +x.mon || 0;
    if (w <= minW) o.warn = 'いまの体重は、この年代で望ましい範囲の下のほうです。減らす目安は出さず、維持の目安にしました。';
    else if (l > 0 && mo > 0) {
      const goalL = Math.min(l, w - minW), want = (goalL * 7000) / (mo * 30), max = Math.min(use - bmr, (w * 0.04 * 7000) / 30);
      if (goalL < l) o.warn = `${(w - l).toFixed(1)}kgは、健康の面でおすすめできる範囲を下回ります。${minW}kgまでの目安にしました。`;
      if (want > max + 1) o.warn += `${o.warn ? ' ' : ''}${mo}か月では急ぎすぎなので、無理のない上限の目安にしました。このペースなら、およそ${Math.ceil((goalL * 7000) / 30 / max)}か月で届きます。`;
      o.cut = Math.min(want, max);
      o.pace = (o.cut * 30) / 7000;
      k = use - o.cut;
    } else return { ...o, half: true };
  }
  o.k = Math.round(k / 10) * 10;
  o.p = Math.round(Math.min(w, 25 * m2) * (x.m === 'keep' ? 1.6 : 1.8));
  o.f = Math.round((o.k * 0.25) / 9);
  o.c = Math.max(0, Math.round((o.k - o.p * 4 - o.f * 9) / 4));
  return o;
}
// 自分で決めた数字を目安に重ねる。kcal は基礎代謝を下回らせない
export const OWN_RANGE = { k: [1200, 6000], p: [30, 400], f: [20, 300], c: [50, 900] };
export function goalFrom(input, own = {}) {
  const o = plan(input) || {};
  const g = { ...input };
  for (const k of ['k', 'p', 'f', 'c', 'own']) delete g[k];
  if (+input.age && +input.age < 18) return { goal: g, raised: false };
  let raised = false;
  const mine = {};
  for (const k of ['k', 'p', 'f', 'c']) {
    if (o[k]) g[k] = o[k];
    const v = +own[k];
    if (!v) continue;
    const [a, b] = OWN_RANGE[k];
    const lo = k === 'k' && o.bmr ? Math.max(a, Math.ceil(o.bmr / 10) * 10) : a;
    if (k === 'k' && v < lo) raised = true;
    mine[k] = g[k] = Math.min(b, Math.max(lo, Math.round(v)));
  }
  if (Object.keys(mine).length) g.own = mine;
  return { goal: g, raised };
}

/* ---------- 日付（この端末の時計） ---------- */
export const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const dayStart = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
export const shiftDay = (key, n) => { const d = dayStart(key); d.setDate(d.getDate() + n); return dayKey(d); };
export const shiftMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); return dayKey(new Date(y, m - 1 + n, 1)).slice(0, 7); };
export const hm = (t) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

/* ---------- 食事 ---------- */
export const VERDICT = { good: 'いい感じ', ok: 'まあまあ', over: '食べ過ぎ注意', less: '足りないかも' };
export const CHEER = ['ナイス！', 'うまそう！', 'いい食事してるね', 'たんぱく質バッチリ'];
export const WHIP = ['食べ過ぎじゃない？', 'このメニュー微妙かも', '野菜も食べよう', 'たんぱく質足りてる？'];
// 相手のいまの様子に合う一言を先頭に出す
export function sayings({ gym, meals }) {
  const top = !gym ? [['ジム行けよ！', 'whip']] : !meals ? [['ちゃんと食べた？', 'whip']] : [['両方そろってるね！', 'cheer']];
  return [...top, ...(meals ? CHEER.map((x) => [x, 'cheer']) : [['その調子！', 'cheer'], ['頑張れー！', 'cheer']]), ...(meals ? WHIP.map((x) => [x, 'whip']) : [])];
}
export function sum(meals) {
  const o = { kcal: 0, p: 0, f: 0, c: 0, n: meals.length, blank: 0 };
  for (const m of meals) { if (m.kcal == null) { o.blank++; continue; } for (const k of ['kcal', 'p', 'f', 'c']) o[k] += +m[k] || 0; }
  return o;
}
export const comma = (n) => Math.round(+n || 0).toLocaleString('ja-JP');

/* ---------- 同じ場所に立つ人 ----------
 * ジムに出ている人のうしろに、食事だけの仲間を足す。ジムでも食堂でもこの並びを使うので、立ち位置が変わらない */
export function mergeField(gym, rows) {
  const left = new Set(rows);
  const out = gym.map((m) => {
    const r = rows.find((x) => (m.me ? x.me : x.workoutId && x.workoutId === m.id));
    if (r) left.delete(r);
    return { ...m, gym: true, eat: r || null, meals: r ? r.meals : [] };
  });
  for (const r of left) if (r.meals.length) out.push({ id: 'f:' + r.id, me: r.me, name: r.name, nameVisible: true, title: r.title, look: r.look, isFriend: !r.me, gym: false, eat: r, meals: r.meals, menu: [], cheersGot: 0, cheersSent: 0, comment: null, contentVisible: false });
  return out.sort((a, b) => (b.me ? 1 : 0) - (a.me ? 1 : 0));
}

// 前に食べたもの（同じ名前は新しい1件だけ。数字が入っているものを出す）
export function recentFoods(meals, n = 8) {
  const seen = new Set(), out = [];
  for (const m of meals.slice().sort((a, b) => Date.parse(b.eaten_at) - Date.parse(a.eaten_at))) {
    if (!m.name || m.kcal == null || seen.has(m.name)) continue;
    seen.add(m.name); out.push(m);
    if (out.length >= n) break;
  }
  return out;
}

// みんなの1週間: 人ごとに7日分へまとめる
export function weekGrid(rows, exById, partName) {
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.user_id)) by.set(r.user_id, { id: r.user_id, me: r.is_me, name: r.display_name, look: r.look, days: [] });
    const parts = [...new Set((Array.isArray(r.entries) ? r.entries : []).map((e) => partName(exById(e.exId, e))).filter(Boolean))];
    by.get(r.user_id).days.push({ day: String(r.day instanceof Date ? r.day.toISOString() : r.day).slice(0, 10), meals: r.meals | 0, trained: !!r.trained, parts });
  }
  return [...by.values()];
}
