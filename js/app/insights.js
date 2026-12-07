// 記録から「分かること」を計算する（読むだけ。記録そのものは一切書き換えない）。
// どの関数も workouts（store.listWorkouts() の結果）と exById を受け取るだけの純粋な計算。

const num = (v) => (v === '' || v == null ? null : Number(v));
const DOW = '日月火水木金土';

/* ---------- 1セットの強さ ---------- */
// 種目の記録のしかたごとに「大きいほど良い」点数にする。比べられないものは null
//   重量×回数: 推定1RM（Epley: 重量 × (1 + 回数/30)）。同じ点数なら重い方を上に
//   自重: 回数（追加重量があれば推定1RMと同じ考え方で上乗せ）
//   時間: 秒 / 有酸素: 距離があれば距離、なければ時間
export function setScore(method, s) {
  if (!s) return null;
  if (method === 'wr') {
    const kg = num(s.kg), r = num(s.reps);
    if (!(kg > 0) || !(r >= 1)) return null;
    return kg * (1 + r / 30) + kg / 1e4;
  }
  if (method === 'bw') {
    const r = num(s.reps), add = num(s.addKg) || 0;
    if (!(r >= 1)) return null;
    return r + add * (1 + r / 30);
  }
  if (method === 'time') return num(s.sec) > 0 ? num(s.sec) : null;
  if (method === 'cardio') {
    const km = num(s.km), min = num(s.min);
    if (km > 0) return 1e6 + km; // 距離の記録がある時は距離で比べる
    return min > 0 ? min : null;
  }
  return null; // アシストは「補助が少ないほど強い」が回数と両立しないので比べない
}
export function setLabel(method, s) {
  if (method === 'wr') return `${num(s.kg)}kg×${num(s.reps)}回`;
  if (method === 'bw') return `${num(s.reps)}回${num(s.addKg) ? `（+${num(s.addKg)}kg）` : ''}`;
  if (method === 'time') return `${num(s.sec)}秒`;
  if (method === 'cardio') return num(s.km) > 0 ? `${num(s.km)}km` : `${num(s.min)}分`;
  return '';
}
const bestSet = (method, sets) => {
  let best = null;
  for (const s of sets || []) {
    if (s.done === false) continue;
    const sc = setScore(method, s);
    if (sc != null && (!best || sc > best.score)) best = { score: sc, set: s };
  }
  return best;
};

/* ---------- 自己ベスト ---------- */
// exId → これまでの一番（excludeId の記録は除く）
export function personalBests(workouts, exById, { excludeId } = {}) {
  const out = {};
  for (const w of workouts) {
    if (w.id === excludeId || w.deletedAt) continue;
    for (const en of w.entries || []) {
      const ex = exById(en.exId, en);
      const b = ex && bestSet(ex.method, en.sets);
      if (b && (!out[en.exId] || b.score > out[en.exId].score)) out[en.exId] = { ...b, date: w.date, label: setLabel(ex.method, b.set) };
    }
  }
  return out;
}
// 今回の入力のうち、これまでの一番を超えたもの（初めての種目は「更新」に数えない）
export function newRecords(entries, workouts, exById, { excludeId } = {}) {
  const pb = personalBests(workouts, exById, { excludeId });
  const out = [];
  for (const en of entries || []) {
    const ex = exById(en.exId, en);
    if (!ex) continue;
    const b = bestSet(ex.method, (en.sets || []).filter((s) => s.done));
    const prev = pb[en.exId];
    if (b && prev && b.score > prev.score + 1e-9) out.push({ exId: en.exId, name: ex.name, label: setLabel(ex.method, b.set), prev: prev.label });
  }
  return out;
}

/* ---------- すぐ記録するための候補 ---------- */
// 最近やった種目（新しい順・重複なし）
export function recentExercises(workouts, limit = 8) {
  const seen = new Set(), out = [];
  for (const w of workouts) for (const en of w.entries || []) {
    if (!en.sets || !en.sets.length || seen.has(en.exId)) continue;
    seen.add(en.exId);
    out.push(en);
    if (out.length >= limit) return out;
  }
  return out;
}
// 最近のメニュー（1日分をまとめて1つ。同じ種目の組み合わせは1つにまとめる）
export function recentMenus(workouts, exById, limit = 3) {
  const byDate = new Map();
  for (const w of workouts) {
    if (!w.entries || !w.entries.some((e) => e.sets && e.sets.length)) continue;
    if (!byDate.has(w.date)) byDate.set(w.date, []);
    byDate.get(w.date).push(w);
  }
  const seen = new Set(), out = [];
  for (const [date, ws] of byDate) {
    // その日の種目（保存した順。同じ種目は最後の分のセットを使う）
    const ents = new Map();
    ws.slice().sort((a, b) => a.createdAt - b.createdAt).forEach((w) => w.entries.forEach((en) => { if (en.sets && en.sets.length) ents.set(en.exId, en); }));
    const key = [...ents.keys()].sort().join('|');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const list = [...ents.values()];
    const parts = [...new Set(list.map((en) => (exById(en.exId, en) || {}).part).filter(Boolean))];
    out.push({ date, entries: list, parts, names: list.map((en) => (exById(en.exId, en) || {}).name || '種目') });
    if (out.length >= limit) break;
  }
  return out;
}

/* ---------- 日・週のまとめ ---------- */
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day0 = (s) => new Date(s + 'T00:00');
export const weekStart = (dateStr) => { const d = day0(dateStr); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); }; // 月曜はじまり
// 記録した日（種目が1つ以上ある日）
export function trainingDays(workouts) {
  const s = new Set();
  for (const w of workouts) if (!w.deletedAt && (w.entries || []).some((e) => e.sets && e.sets.length)) s.add(w.date);
  return s;
}
export function weekProgress(workouts, today) {
  const ws = weekStart(today);
  return [...trainingDays(workouts)].filter((d) => d >= ws && d <= today).length;
}
// 目標を満たした週が何週続いているか（今週は満たしていれば数える。まだなら先週までで数える）
export function weekStreak(workouts, goal, today) {
  const days = trainingDays(workouts);
  const per = {};
  for (const d of days) per[weekStart(d)] = (per[weekStart(d)] || 0) + 1;
  let w = weekStart(today), n = 0;
  if ((per[w] || 0) >= goal) n++;
  for (;;) {
    const d = day0(w); d.setDate(d.getDate() - 7); w = ymd(d);
    if ((per[w] || 0) >= goal) n++; else break;
  }
  return n;
}
// 期間のまとめ: 記録日数・セット数・総重量（重量×回数の合計）・有酸素の分数
export function periodSummary(workouts, exById, from, to) {
  let sets = 0, volume = 0, cardioMin = 0;
  const days = new Set();
  for (const w of workouts) {
    if (w.deletedAt || w.date < from || w.date > to) continue;
    for (const en of w.entries || []) {
      const ex = exById(en.exId, en);
      if (!ex || !en.sets || !en.sets.length) continue;
      days.add(w.date);
      for (const s of en.sets) {
        sets++;
        if (ex.method === 'wr') volume += (num(s.kg) || 0) * (num(s.reps) || 0);
        if (ex.method === 'cardio') cardioMin += num(s.min) || 0;
      }
    }
  }
  return { days: days.size, sets, volume: Math.round(volume), cardioMin: Math.round(cardioMin) };
}
// その日にやった部位（カレンダーの色分け用）
export function partsByDate(workouts, exById) {
  const out = {};
  for (const w of workouts) {
    if (w.deletedAt) continue;
    for (const en of w.entries || []) {
      const ex = exById(en.exId, en);
      if (!ex || !en.sets || !en.sets.length) continue;
      (out[w.date] = out[w.date] || new Set()).add(ex.part);
    }
  }
  return out;
}

/* ---------- 種目ごとの伸び ---------- */
// 記録がある種目（回数の多い順）
export function doneExercises(workouts, exById) {
  const cnt = new Map();
  for (const w of workouts) for (const en of w.entries || []) {
    if (!en.sets || !en.sets.length) continue;
    const c = cnt.get(en.exId) || { en, n: 0, last: w.date };
    c.n++;
    if (w.date > c.last) c.last = w.date;
    cnt.set(en.exId, c);
  }
  return [...cnt.values()].map((c) => ({ exId: c.en.exId, ex: exById(c.en.exId, c.en), n: c.n, last: c.last }))
    .filter((x) => x.ex).sort((a, b) => b.n - a.n || (a.last < b.last ? 1 : -1));
}
// 日ごとの一番（古い順）。value は表示用の数値（重量×回数は推定1RM、それ以外はそのまま）
export function exerciseSeries(workouts, exId, exById) {
  const byDate = new Map();
  for (const w of workouts) for (const en of w.entries || []) {
    if (en.exId !== exId) continue;
    const ex = exById(en.exId, en);
    const b = ex && bestSet(ex.method, en.sets);
    if (!b) continue;
    const cur = byDate.get(w.date);
    if (!cur || b.score > cur.score) {
      const s = b.set;
      const value = ex.method === 'wr' ? Math.round(num(s.kg) * (1 + num(s.reps) / 30) * 10) / 10
        : ex.method === 'cardio' ? (num(s.km) > 0 ? num(s.km) : num(s.min))
        : ex.method === 'time' ? num(s.sec) : b.score;
      byDate.set(w.date, { date: w.date, score: b.score, value, label: setLabel(ex.method, s) });
    }
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}
export const dowOf = (dateStr) => DOW[day0(dateStr).getDay()];
