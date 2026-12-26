// 食堂の画面。main.js の部品（h・シート・キャラ描画など）を受け取って動く。通信は cloud.js、計算は foodlogic.js。
import * as L from './foodlogic.js';
import { findNgWord, NG_MESSAGE, findContactInfo, CONTACT_MESSAGE } from './ngwords.js';

const FLAG = 'kmg2.shokudo'; // サーバーに食堂が入っているか（次に開いた時、すぐタブを出すため）
const HOUR = 3600e3;
const AI_SAY = {
  day_cap: '今日のAIコーチはここまでです。記録はできています', month_cap: '今月のAIコーチはここまでです。記録はできています',
  ai_off: 'AIコーチはお休み中です。記録はできています', ai_busy: 'AIコーチが混み合っています。少しあとで、もう一度押してください',
  not_food: '食べ物が見つかりませんでした。メモを足すと分かりやすくなります',
};

export function createFood(ctx) {
  const { h, fill, view, toast, charEl, headThumb, openSheet, confirmDialog, safeLook, myLook, titleName, whenLabel, partsOf, cloud, store, reduceMotion } = ctx;
  const readFlag = () => { try { return localStorage.getItem(FLAG) === '1'; } catch (e) { return false; } };
  const S = { on: readFlag(), uid: null, rows: [], loaded: false, joined: false, goal: null, weekShared: true, reviewing: new Set(), asks: [], sent: new Set() };
  const setOn = (v) => { S.on = v; try { v ? localStorage.setItem(FLAG, '1') : localStorage.removeItem(FLAG); } catch (e) {} ctx.onSwitch(); };
  const me = () => S.rows.find((r) => r.me) || null;
  const img = (src, cls, alt = '') => (src ? h('img', { class: cls, src, alt, loading: 'lazy', decoding: 'async' }) : null);

  /* ---------- いまの食堂を読む ---------- */
  let loadSeq = 0; // 読み直しが重なった時、後から届いた古い返事で上書きしない
  async function load() {
    const my = ++loadSeq;
    const uid = cloud.user()?.id;
    if (S.uid !== uid) Object.assign(S, { uid, rows: [], loaded: false, joined: false, goal: null, asks: [], sent: new Set() }); // 別の人の分を持ち越さない
    try {
      const [rows0, asks] = await Promise.all([cloud.shokudoNow(), cloud.friendAsks().catch(() => null)]);
      const rows = rows0 || [];
      if (cloud.user()?.id !== uid || my !== loadSeq) return S.rows;
      S.rows = rows.map((r) => ({ id: r.user_id, me: r.is_me, name: r.display_name, title: titleName(r.title_id), look: r.is_me ? myLook() : safeLook(r.look),
        workoutId: r.workout_id, meals: Array.isArray(r.meals) ? r.meals : [], got: r.got | 0, unread: r.unread | 0 }));
      if (asks) { S.asks = Array.isArray(asks.got) ? asks.got : []; S.sent = new Set(asks.sent || []); }
      S.joined = !!me();
      S.thumb = await cloud.mealPhotos(S.rows.flatMap((r) => r.meals.map((m) => m.photo_path)), true).catch(() => () => '');
      S.loaded = true;
      if (!S.on) setOn(true);
      else ctx.onSwitch();
    } catch (e) {
      if (e.missing) { S.rows = []; setOn(false); }
      else if (!S.loaded) S.error = e.message;
    }
    return S.rows;
  }
  // 直した・消した・AIが答えた内容を、いま持っている一覧にもすぐ反映する（読み直しで一覧が入れ替わっていても効くよう、番号で探す）
  function patch(m, row) {
    Object.assign(m, row);
    for (const p of S.rows) for (const x of p.meals) if (x.id === m.id) Object.assign(x, row);
  }
  async function goal() {
    if (!S.goal) S.goal = await cloud.fetchGoal();
    return S.goal;
  }
  async function join(shareWeek = true) {
    await cloud.joinShokudo(shareWeek);
    S.joined = true;
    S.weekShared = shareWeek;
  }

  /* ---------- 小さな部品 ---------- */
  const kcalText = (m) => (m.kcal == null ? 'カロリー未入力' : `約${L.comma(m.kcal)} kcal`);
  // PFC の3本。目安があれば棒グラフ（目安は本人の画面だけで使う）
  function pfc(v, g) {
    return h('div', { class: 'pfc' }, ...[['p', 'P たんぱく質'], ['f', 'F 脂質'], ['c', 'C 炭水化物']].map(([k, name]) => h('div', { class: 'pfc-' + k },
      h('span', {}, name), h('b', {}, v[k] == null ? '―' : L.comma(v[k]), h('small', {}, g?.[k] ? ` / ${g[k]}g` : 'g')),
      g?.[k] ? h('u', {}, h('i', { style: `width:${Math.min(100, ((v[k] || 0) / g[k]) * 100)}%` })) : null)));
  }
  const lockLine = (text) => h('p', { class: 'lock' }, h('i', { 'aria-hidden': 'true' }), h('span', {}, text));
  // 今日の合計と目安（自分だけ）
  function todayCard(meals, g, day = '') { // day: 過ぎた日なら、その日の合計として出す
    const v = L.sum(meals), rest = g?.k ? g.k - v.kcal : null;
    return h('div', { class: 'card stack today' },
      h('div', { class: 'today-h' }, h('span', {}, day ? 'この日の合計' : '今日の合計（自分だけに見えます）'), h('b', {}, L.comma(v.kcal), h('small', {}, g?.k ? ` / ${L.comma(g.k)} kcal` : ' kcal')),
        rest == null || (day && rest >= 0) ? null : h('em', { class: rest < 0 ? 'over' : '' }, rest < 0 ? `${L.comma(-rest)} 多め` : `あと ${L.comma(rest)}`)),
      g?.k ? h('div', { class: 'bar' }, h('i', { style: `width:${Math.min(100, (v.kcal / g.k) * 100)}%` })) : null,
      pfc(v, g),
      v.blank ? h('p', { class: 'small muted', style: 'margin:0' }, `${v.blank}食は、まだ数字が入っていません。`) : null,
      g?.k ? null : h('a', { class: 'btn block', href: '#/goal' }, '1日の目安を決める'));
  }
  function bubbleRow(c, actions) {
    const ai = c.kind === 'ai';
    return h('div', { class: 'talk ' + (ai ? 'ai' : c.kind) },
      ai ? h('i', { class: 'coach', 'aria-hidden': 'true' }, 'AI') : headThumb(safeLook(c.from_look)),
      h('div', {}, h('small', {}, ai ? 'AIコーチより' : `${c.from_name || 'トレーニー'}さんより${c.is_mine ? '（あなた）' : ''}`, c.created_at ? `・${whenLabel(c.created_at)}` : ''), h('p', {}, c.text),
        c.tip ? h('p', { class: 'tip' }, h('b', {}, '次の一手 '), c.tip) : null),
      actions || null);
  }

  /* ---------- 1人分の食事（食堂でキャラを押した時・過去の日を開いた時） ---------- */
  // person: { id, me, name, isFriend } / meals: 新しい順 / range: コメントを読む期間
  function mealPane({ person, el, foot, sheet, getMeals, range, gym, sel, onChange = () => {}, direct = true }) {
    let talk = null, photo = () => '', busy = false, g = null, open = true, dead = false, opened = false;
    const pick = () => { const list = getMeals(); return list.find((m) => m.id === sel) || list[0] || null; };
    const reload = async () => {
      if (!person.id) { talk = []; draw(); return; }
      const [t, p] = await Promise.all([cloud.mealTalk(person.id, ...range()).catch(() => []), cloud.mealPhotos(getMeals().map((m) => m.photo_path)).catch(() => () => '')]);
      talk = t || []; photo = p;
      if (person.me && !g) g = await goal().catch(() => null);
      if (!dead) draw();
    };
    const input = h('input', { class: 'in', maxlength: 50, placeholder: '名前つきで届きます', 'aria-label': 'コメント' });
    async function send(text, kind = 'talk') {
      const t = text.trim();
      if (!t || busy) return;
      const ng = findNgWord(t) ? NG_MESSAGE : findContactInfo(t) ? CONTACT_MESSAGE : '';
      if (ng) { toast(ng, true); return; }
      const m = pick(), toPerson = !m || (kind === 'whip' && t.startsWith('ジム'));
      if (toPerson && person.me) return;
      busy = true;
      try {
        await cloud.sendMealComment(toPerson ? null : m.id, person.id, t, kind);
        input.value = '';
        toast('届けました');
        await reload();
        onChange();
      } catch (e) { toast(e.message, true); }
      busy = false;
    }
    async function more(c) {
      const mine = c.is_mine, got = person.me && !mine;
      const v = await confirmDialog(mine ? '自分のコメント' : `${c.from_name}さんのコメント`, c.text, [{ label: '閉じる', value: null },
        mine ? { label: '消す', value: 'remove', primary: true } : null, got ? { label: '隠す', value: 'remove' } : null, mine ? null : { label: '通報する', value: 'report', primary: true }].filter(Boolean));
      if (!v) return;
      try {
        if (v === 'remove') { await cloud.removeMealComment(c.id); toast(mine ? '消しました' : '隠しました'); }
        else { await cloud.reportShokudo(null, c.id, ''); toast('通報しました。運営が確認します'); }
        await reload();
      } catch (e) { toast(e.message, true); }
    }
    const talkRow = (c) => bubbleRow(c, h('button', { class: 'dots', 'aria-label': 'このコメントの操作', onclick: () => more(c) }, '…'));
    async function mealMenu(m) {
      const v = person.me
        ? await confirmDialog(m.name || '食事', '名前や数字はあとから直せます。消すと、写真とコメントも元に戻せません。', [{ label: '閉じる', value: null }, { label: '消す', value: 'del' }, { label: '計算し直す', value: 'redo' }, { label: '直す', value: 'edit', primary: true }])
        : await confirmDialog('この食事を通報する', '不快、不適切な内容として運営に知らせます。この人の食事を見たくない時は、設定の「仲間」から仲間をやめられます。', [{ label: 'やめる', value: null }, { label: '通報する', value: 'report', primary: true }]);
      if (v === 'edit') editMeal(m, async (row) => { patch(m, row); draw(); await onChange(); await reload(); });
      if (v === 'redo') await review(m, true);
      if (v === 'report') { try { await cloud.reportShokudo(m.id, null, ''); toast('通報しました。運営が確認します'); } catch (e) { toast(e.message, true); } }
      if (v === 'del') {
        try { await cloud.deleteMeal(m); patch(m, { gone: true }); toast('消しました'); draw(); await onChange(); if (!getMeals().length && !direct) sheet().close(); else await reload(); } catch (e) { toast(e.message, true); }
      }
    }
    function draw() {
      if (dead) return;
      const list = getMeals(), m = pick();
      const mt = m && talk ? talk.filter((c) => c.meal_id === m.id) : [];
      const pt = talk && direct ? talk.filter((c) => !c.meal_id) : [];
      const src = m && photo(m.photo_path);
      const waiting = m && S.reviewing.has(m.id);
      fill(el,
        list.length > 1 ? h('div', { class: 'strip', role: 'tablist', 'aria-label': '食事を選ぶ' }, ...list.slice().reverse().map((x) => h('button', { role: 'tab', 'aria-selected': String(x === m), onclick: () => { sel = x.id; draw(); } },
          thumb(x), h('span', {}, direct && L.dayKey(x.eaten_at) < L.dayKey(Date.now()) ? ['きのう', h('br')] : null, L.hm(x.eaten_at))))) : null,
        m ? h('article', { class: 'dish' },
          m.photo_path ? h('div', { class: 'shot' }, src ? img(src, '', m.name || '食事の写真') : null) : null,
          h('div', { class: 'dish-h' }, h('time', {}, L.hm(m.eaten_at)), h('h3', {}, m.name || (waiting ? '料理名を確認中' : '食事')),
            m.verdict ? h('span', { class: 'verdict ' + m.verdict }, L.VERDICT[m.verdict]) : null,
            h('button', { class: 'dots', 'aria-label': person.me ? 'この食事を直す・消す' : 'この食事を通報', onclick: () => mealMenu(m) }, '…')),
          h('div', { class: 'kcal' }, kcalText(m), m.shared ? null : h('span', { class: 'pill' }, '自分だけ')),
          pfc(m), m.note ? h('p', { class: 'note' }, m.note) : null, person.me ? breakdown(m) : null)
          : h('div', { class: 'card muted' }, person.me ? '今日の食事はまだです。' : person.locked || '今日の食事はまだです。'),
        m ? h('div', { class: 'talks' },
          waiting ? h('div', { class: 'talk ai' }, h('i', { class: 'coach', 'aria-hidden': 'true' }, 'AI'), h('div', {}, h('p', {}, '写真を見ています…'))) : null,
          m.review ? bubbleRow({ kind: 'ai', text: m.review, tip: m.tip }) : null,
          ...mt.map(talkRow),
          talk && !m.review && !waiting && !mt.length ? h('p', { class: 'small muted', style: 'margin:0' }, person.me ? 'まだコメントはありません。' : 'まだコメントはありません。最初の一人になってみませんか。') : null,
          person.me && !m.review && !waiting ? h('button', { class: 'btn block', onclick: () => review(m) }, 'AIコーチに見てもらう') : null) : null,
        pt.length ? h('div', { class: 'talks' }, h('h4', {}, person.me ? 'あなたへ' : `${person.name}さんへ`), ...pt.slice(-10).map(talkRow)) : null,
        person.me && direct ? todayCard(getToday(), g) : null,
        person.me && direct && !m ? h('a', { class: 'btn primary block', href: '#/meal' }, '食事を記録') : null,
        direct && (person.me || !person.locked) ? h('button', { class: 'btn ghost block', onclick: () => openPast(person) }, person.me ? '過去の食事を見る' : `${person.name}さんの過去の食事`) : null);
      if (foot) {
        foot.hidden = !!person.locked || (person.me && !m) || !open;
        const say = person.me ? [['ありがとう！', 'talk'], ['気をつけます', 'talk']] : L.sayings({ gym: gym ? gym() : true, meals: list.length });
        // 入力中は作り直さない（キーボードが閉じてしまうため）
        if (!foot.contains(document.activeElement)) fill(foot, h('div', { class: 'says' }, ...say.map(([t, k]) => h('button', { class: k === 'whip' ? 'whip' : null, type: 'button', onclick: () => send(t, k) }, t))),
          h('form', { onsubmit: (e) => { e.preventDefault(); send(input.value); } }, input, h('button', { class: 'btn primary', type: 'submit' }, '送る')));
      }
    }
    // 計算の内訳（自分の食事だけ）
    const parts = new Map();
    function breakdown(m) {
      const key = `${m.id}:${m.kcal}:${m.review?.length || 0}`;
      if (!parts.has(key)) { parts.set(key, null); cloud.mealItems(m.id).then((x) => { parts.set(key, x); if (!dead && x.length) draw(); }).catch(() => {}); }
      const list = parts.get(key);
      if (!list?.length) return null;
      return h('details', { class: 'parts', open: opened, ontoggle: (e) => { opened = e.currentTarget.open; } }, h('summary', {}, '計算の内訳'),
        ...list.map((x) => h('div', {}, h('span', {}, `${x.name} ${x.g}g${x.code ? '' : '（推定値）'}`), h('span', {}, `${Math.round(x.kcal)}kcal　P${Math.round(x.p)} F${Math.round(x.f)} C${Math.round(x.c)}`))),
        h('small', {}, '量が違う時は「…」の「直す」でメモに量を書いてから、「計算し直す」を押してください。'));
    }
    async function review(m, redo = false) {
      const r = review1(m.id, redo);
      draw();
      const x = await r;
      if (x) Object.assign(m, x);
      if (!dead) draw();
      onChange();
    }
    const getToday = () => { const t = L.dayKey(Date.now()); return getMeals().filter((m) => L.dayKey(m.eaten_at) === t); };
    draw();
    reload();
    return { draw, reload, setOpen: (v) => { open = v; draw(); }, stop: () => { dead = true; } };
  }
  const thumb = (m) => { const s = S.thumb && S.thumb(m.photo_path); return s ? img(s, 'th') : h('i', { class: 'th', 'aria-hidden': 'true' }, '食'); };

  // AI に見てもらう。画面を移っても続き、届いたら知らせる
  async function review1(id, redo = false) {
    if (S.reviewing.has(id)) return null;
    S.reviewing.add(id);
    let r;
    try { r = await cloud.reviewMeal(id, redo); } catch (e) { r = { ok: false, reason: 'ai_off' }; }
    S.reviewing.delete(id);
    if (!r.ok) { toast(AI_SAY[r.reason] || AI_SAY.ai_off, false); return null; }
    const { food, ...row } = r.meal;
    patch({ id }, row);
    return row;
  }

  /* ---------- 食事を記録する ---------- */
  const shrink = (file, max, q) => new Promise((ok, ng) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const r = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const c = h('canvas', { width: Math.max(1, Math.round(im.naturalWidth * r)), height: Math.max(1, Math.round(im.naturalHeight * r)) });
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? ok(b) : ng(new Error('この写真は変換できませんでした'))), 'image/jpeg', q);
    };
    im.onerror = () => { URL.revokeObjectURL(url); ng(new Error('この写真は開けませんでした')); };
    im.src = url;
  });
  const localInput = (t) => { const d = new Date(t); return `${L.dayKey(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const numIn = (id, label, unit, max, v) => h('label', { class: 'field', for: id }, h('span', {}, `${label}（${unit}）`), h('input', { class: 'in', id, type: 'number', inputmode: 'numeric', min: 0, max, value: v ?? null }));
  const readNum = (id, max) => { const v = document.getElementById(id).value; return v === '' ? null : Math.min(max, Math.max(0, Math.round(+v || 0))); };
  const numbers = () => ({ kcal: readNum('ml-kcal', 6000), p: readNum('ml-p', 400), f: readNum('ml-f', 400), c: readNum('ml-c', 900) });
  const numberFields = (m = {}) => h('div', { class: 'grid2' }, numIn('ml-kcal', 'カロリー', 'kcal', 6000, m.kcal), numIn('ml-p', 'P たんぱく質', 'g', 400, m.p), numIn('ml-f', 'F 脂質', 'g', 400, m.f), numIn('ml-c', 'C 炭水化物', 'g', 900, m.c));
  const textIn = (id, label, max, ph, v) => h('label', { class: 'field', for: id }, h('span', {}, label), h('input', { class: 'in', id, maxlength: max, placeholder: ph, value: v || null }));
  const val = (id) => document.getElementById(id).value.trim();
  const checkText = (t) => (findNgWord(t) ? NG_MESSAGE : '');

  let kept = null; // 送れなかった時や、別の画面を見に行った時に、書きかけを残す
  function renderMeal() {
    const box = h('div', { class: 'pad stack meal-form' });
    view.append(box);
    const d = kept && kept.uid === S.uid ? kept : (kept = { uid: S.uid, file: null, url: '', name: '', note: '', shared: true, nums: {}, copy: null, at: null });
    const file = h('input', { type: 'file', accept: 'image/*', class: 'sr', id: 'ml-file', onchange: () => {
      const f = file.files[0];
      if (!f) return;
      if (d.url) URL.revokeObjectURL(d.url);
      d.file = f; d.url = URL.createObjectURL(f); d.copy = null;
      paintShot();
      file.value = '';
    } });
    const shot = h('label', { class: 'pick', for: 'ml-file' });
    const paintShot = () => {
      const src = d.url || d.copy?.src;
      shot.classList.toggle('has', !!src);
      fill(shot, src ? img(src, '', '選んだ写真') : h('b', {}, '写真を選ぶ'), h('span', {}, src ? '撮りなおす・選びなおす' : '撮ってすぐでも、アルバムからでも'));
    };
    const time = h('input', { class: 'in', id: 'ml-at', type: 'datetime-local', value: localInput(d.at || Date.now()), max: localInput(Date.now() + 5 * 60e3), onchange: () => { d.at = time.value ? +new Date(time.value) : null; } });
    const share = h('input', { type: 'checkbox', id: 'ml-share', role: 'switch', onchange: () => { d.shared = share.checked; } });
    share.checked = d.shared;
    const past = h('div', { class: 'chips', hidden: true });
    const more = h('details', { class: 'more' }, h('summary', {}, '名前や数字を自分で入れる'), textIn('ml-name', '料理名', 60, '空のままなら、写真から入ります', d.name), numberFields(d.nums));
    more.open = !!(d.name || d.nums.kcal != null);
    const go = h('button', { class: 'btn primary lg block', onclick: save }, '記録する');
    fill(box, file, shot, past, textIn('ml-note', 'メモ（量など。なくても大丈夫です）', 200, '例: ごはん大盛り、半分残した', d.note),
      h('label', { class: 'field', for: 'ml-at' }, h('span', {}, '食べた時刻'), time), more,
      h('label', { class: 'toggle card', for: 'ml-share' }, h('span', {}, '仲間にも見せる', h('br'), h('small', { class: 'muted' }, '見られるのは仲間だけです')), share),
      h('div', { class: 'gym-cta', style: 'padding:8px 0 0' }, go));
    paintShot();
    const keep = () => { if (!document.getElementById('ml-note')) return; d.note = val('ml-note'); d.name = val('ml-name'); d.nums = numbers(); };
    box.addEventListener('input', keep);
    // 前に食べたもの: 押すと写真と数字ごと入る（AI は呼ばない）
    if (cloud.user()) cloud.mealsOf(cloud.user().id, new Date(Date.now() - 60 * 24 * HOUR), new Date(Date.now() + HOUR)).then(async (rows) => {
      const list = L.recentFoods(rows || []);
      if (!list.length || !past.isConnected) return;
      const t = await cloud.mealPhotos(list.map((m) => m.photo_path), true).catch(() => () => '');
      past.hidden = false;
      fill(past, ...list.map((m) => h('button', { type: 'button', onclick: () => {
        if (d.url) { URL.revokeObjectURL(d.url); d.url = ''; d.file = null; }
        d.copy = { path: m.photo_path, src: t(m.photo_path), name: m.name };
        document.getElementById('ml-name').value = m.name;
        for (const k of ['kcal', 'p', 'f', 'c']) document.getElementById('ml-' + k).value = m[k] ?? '';
        more.open = true; keep(); paintShot();
        toast(`${m.name} を入れました`);
      } }, m.name)));
      past.before(h('p', { class: 'small muted', style: 'margin:12px 0 0' }, '前に食べたもの'));
    }).catch(() => {});

    async function save() {
      keep();
      const at = d.at ? new Date(d.at) : new Date(); // 時刻を変えていなければ、押した瞬間
      if (!d.file && !d.copy?.path && !d.note && !d.name) { toast('写真かメモを入れてください', true); return; }
      const bad = checkText(d.name + ' ' + d.note);
      if (bad) { toast(bad, true); return; }
      if (at > Date.now() + 5 * 60e3) { toast('未来の時刻には記録できません', true); return; }
      go.disabled = true; go.textContent = '保存しています…';
      try {
        if (!S.joined) { await load(); if (!S.joined) await join(false); }
        const [big, small] = d.file ? await Promise.all([shrink(d.file, 960, 0.74), shrink(d.file, 160, 0.7)]) : [];
        const id = d.id || (d.id = crypto.randomUUID()); // 送り直しても同じ1食になる
        const row = await cloud.saveMeal({ id, eaten_at: at.toISOString(), name: d.name, note: d.note, ...d.nums, shared: d.shared, photo_path: d.copy?.path || null }, big, small);
        if (d.url) URL.revokeObjectURL(d.url);
        const same = !!d.copy; // 前と同じものなら AI は呼ばない（あとから押して見てもらえる）
        kept = null;
        ctx.go('#/shokudo');
        toast(same ? '記録しました' : '記録しました。AIコーチが見ています');
        if (!same) review1(row.id).then((x) => { if (x) toast(`AIコーチ「${L.VERDICT[x.verdict]}」`, false, { label: '見る', fn: () => ctx.openMe() }); ctx.refresh(); });
      } catch (e) {
        go.disabled = false; go.textContent = '記録する';
        toast(e.message + '（入力はそのまま残っています）', true);
      }
    }
  }
  function editMeal(m, done) {
    const share = h('input', { type: 'checkbox', id: 'ml-share', role: 'switch' });
    share.checked = m.shared;
    const body = h('div', { class: 'sheet-body stack' }, textIn('ml-name', '料理名', 60, '', m.name), numberFields(m), textIn('ml-note', 'メモ', 200, '', m.note),
      h('label', { class: 'field', for: 'ml-at' }, h('span', {}, '食べた時刻'), h('input', { class: 'in', id: 'ml-at', type: 'datetime-local', value: localInput(m.eaten_at) })),
      h('label', { class: 'toggle card', for: 'ml-share' }, h('span', {}, '仲間にも見せる'), share));
    const ok = h('button', { class: 'btn primary', style: 'flex:1', onclick: async () => {
      const row = { id: m.id, name: val('ml-name'), note: val('ml-note'), ...numbers(), shared: share.checked, eaten_at: (val('ml-at') ? new Date(val('ml-at')) : new Date(m.eaten_at)).toISOString(), photo_path: m.photo_path };
      const bad = checkText(row.name + ' ' + row.note);
      if (bad) { toast(bad, true); return; }
      ok.disabled = true;
      try { await cloud.saveMeal(row); sh.close(); toast('直しました'); done(row); } catch (e) { ok.disabled = false; toast(e.message, true); }
    } }, '保存');
    const sh = openSheet({ title: '食事を直す', body, foot: h('div', { class: 'sheet-foot' }, ok), full: true, expandable: false });
  }

  /* ---------- 過去の食事と、1日の流れ ---------- */
  function pastView(box, person) {
    let month = L.dayKey(Date.now()).slice(0, 7), day = L.dayKey(Date.now()), rows = [], first = null, loading = true, error = '', play = 0, seq = 0, g = null;
    let train = {}; // 仲間のトレーニング（見せる設定の人だけ・直近7日）
    const workouts = (d) => (person.me ? store.listWorkouts().filter((w) => w.date === d).map((w) => ({ at: w.createdAt, parts: partsOf(w.entries), names: ctx.menuOf(w.entries).map((x) => x[1]) }))
      : train[d] ? [{ at: null, parts: train[d].parts, names: [] }] : []);
    async function get() {
      const my = ++seq;
      loading = true; error = ''; draw();
      try {
        const a = L.dayStart(month + '-01'), b = L.dayStart(L.shiftMonth(month, 1) + '-01');
        const [r, f] = await Promise.all([cloud.mealsOf(person.id, a, b), first === null ? cloud.firstMealOf(person.id) : first]);
        if (my !== seq) return;
        rows = r || []; first = f || '';
        S.thumb2 = await cloud.mealPhotos(rows.map((m) => m.photo_path), true).catch(() => () => '');
        if (my !== seq) return;
      } catch (e) { error = e.message; }
      loading = false; draw();
    }
    const of = (d) => rows.filter((m) => !m.gone && L.dayKey(m.eaten_at) === d).sort((a, b) => Date.parse(a.eaten_at) - Date.parse(b.eaten_at));
    function jump(m, d) { clearInterval(play); play = 0; if (m !== month) { month = m; day = d; get(); } else { day = d; draw(); } }
    function draw() {
      if (!box.isConnected && !loading) return;
      const last = L.shiftDay(L.shiftMonth(month, 1) + '-01', -1), lead = L.dayStart(month + '-01').getDay(), today = L.dayKey(Date.now());
      const cells = Array.from({ length: +last.slice(8) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
      const list = of(day), wk = workouts(day);
      const firstMonth = first ? L.dayKey(first).slice(0, 7) : month;
      const events = [...list.map((m) => ({ at: Date.parse(m.eaten_at), m })), ...wk.map((w) => ({ at: w.at && L.dayKey(w.at) === day ? w.at : null, w }))].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
      const [y, mo] = month.split('-').map(Number), [, dm, dd] = day.split('-').map(Number);
      fill(box,
        h('div', { class: 'cal-h' }, h('button', { class: 'btn', 'aria-label': '前の月', disabled: month <= firstMonth && !person.me, onclick: () => { const p = L.shiftMonth(month, -1); jump(p, L.shiftDay(month + '-01', -1)); } }, '‹'),
          h('b', {}, `${y}年${mo}月`), h('button', { class: 'btn', 'aria-label': '次の月', disabled: month >= today.slice(0, 7), onclick: () => { const n = L.shiftMonth(month, 1); jump(n, n === today.slice(0, 7) ? today : n + '-01'); } }, '›')),
        h('div', { class: 'cal', role: 'group', 'aria-label': '日付を選ぶ' }, ...['日', '月', '火', '水', '木', '金', '土'].map((x) => h('i', {}, x)), ...Array.from({ length: lead }, () => h('span', {})),
          ...cells.map((d) => { const n = of(d).length, t = workouts(d).length; return h('button', { 'aria-pressed': String(d === day), disabled: d > today, 'aria-label': `${+d.slice(8)}日、食事${n}${t ? '、トレーニングあり' : ''}`, onclick: () => jump(month, d) }, String(+d.slice(8)), h('em', {}, n ? h('u', { class: 'f' }, n > 1 ? String(n) : '') : null, t ? h('u', { class: 't' }) : null)); })),
        h('h2', { class: 'sec', style: 'margin-top:16px' }, `${dm}月${dd}日の流れ`, events.length > 1 ? h('button', { class: 'btn small-btn', onclick: replay }, play ? '止める' : '再生') : null),
        loading ? h('div', { class: 'card muted' }, '読み込み中…') : error ? h('div', { class: 'empty' }, h('b', {}, '読み込めませんでした'), error, h('br'), h('button', { class: 'btn', onclick: get }, 'もう一度')) : null,
        !loading && !error && list.length ? (person.me ? todayCard(list, g, day === today ? '' : day) : h('p', { class: 'small muted', style: 'margin:0 0 8px' }, `${list.length}食・合計 約${L.comma(L.sum(list).kcal)} kcal`)) : null,
        !loading && !error ? h('div', { class: 'flow' }, ...(events.length ? events.map((e) => (e.m
          ? h('button', { class: 'ev f', onclick: () => openMeal(person, list, e.m.id, get) }, h('time', {}, L.hm(e.at)), photoOf(e.m), h('span', {}, h('b', {}, e.m.name || '食事'), h('small', {}, `${kcalText(e.m)}　P${e.m.p ?? '―'} F${e.m.f ?? '―'} C${e.m.c ?? '―'}`), e.m.verdict ? h('small', { class: 'v' }, L.VERDICT[e.m.verdict]) : null))
          : h('div', { class: 'ev t' }, h('time', {}, e.at ? L.hm(e.at) : ''), h('i', { class: 'th' }, e.w.parts.length ? ctx.partShort(e.w.parts[0]) : '✓'), h('span', {}, h('b', {}, e.w.parts.length ? e.w.parts.join('・') : 'トレーニング'), h('small', {}, e.w.names.length ? e.w.names.join('、') : 'トレーニングをしました')))))
          : [h('div', { class: 'card muted' }, 'この日の記録はありません。')])) : null);
    }
    const photoOf = (m) => { const s = S.thumb2 && S.thumb2(m.photo_path); return s ? img(s, 'th') : h('i', { class: 'th' }, '食'); };
    // 1日の流れを上から順に見せる（1つ2秒）
    function replay() {
      if (play) { clearInterval(play); play = 0; draw(); return; }
      let i = 0;
      const step = () => {
        const ev = [...box.querySelectorAll('.ev')];
        ev.forEach((e, k) => e.classList.toggle('on', k === i));
        if (!box.isConnected || i >= ev.length) { clearInterval(play); play = 0; box.querySelector('.flow')?.classList.remove('playing'); if (box.isConnected) draw(); return; }
        ev[i++].scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
      };
      play = setInterval(step, 2000);
      draw(); box.querySelector('.flow').classList.add('playing'); step();
    }
    get();
    if (person.me) goal().then((x) => { g = x; draw(); }).catch(() => {});
    else cloud.teamWeek(L.shiftDay(L.dayKey(Date.now()), -13), L.dayKey(Date.now())).then((r) => {
      for (const w of L.weekGrid((r || []).filter((x) => x.user_id === person.id), store.exById, ctx.partName)) for (const d of w.days) if (d.trained) train[d.day] = d;
      if (!loading) draw();
    }).catch(() => {});
    return () => { clearInterval(play); seq++; };
  }
  function openMeal(person, list, sel, changed) {
    const body = h('div', { class: 'sheet-body food-pane' }), foot = h('div', { class: 'sheet-foot say-foot', hidden: true });
    let pane = null;
    const at = Date.parse(list.find((m) => m.id === sel).eaten_at);
    const sh = openSheet({ title: person.name, body, foot, full: true, expandable: false, onClose: () => { pane?.stop(); } });
    pane = mealPane({ person, el: body, foot, sheet: () => sh, sel, direct: false, getMeals: () => list.filter((m) => !m.gone).slice().reverse(), range: () => [new Date(at - 36 * HOUR), new Date(at + 36 * HOUR)], onChange: changed });
  }
  function openPast(person) {
    const body = h('div', { class: 'sheet-body' });
    let stop = () => {};
    openSheet({ title: person.me ? '過去の食事' : `${person.name}さんの食事`, body, full: true, expandable: false, onClose: () => { stop(); } });
    stop = pastView(body, person);
  }
  function renderMeals() {
    const box = h('div', { class: 'pad' });
    view.append(box);
    return pastView(box, { id: cloud.user().id, me: true, name: ctx.myName() });
  }

  /* ---------- 1日の目安 ---------- */
  const SEG = (label, key, opts, d, draw) => h('div', { class: 'field' }, h('span', { class: 'lb' }, label), h('div', { class: 'seg' }, ...opts.map(([v, t, s]) => h('button', { type: 'button', 'aria-pressed': String(d[key] === v), onclick: () => { d[key] = v; draw(); } }, t, s ? h('small', {}, s) : null))));
  function renderGoal() {
    const box = h('div', { class: 'pad stack goal-form' }, h('div', { class: 'card muted' }, '読み込み中…'));
    view.append(box);
    goal().then((saved) => {
      if (!box.isConnected) return;
      const weights = store.listBody().filter((r) => r.weight);
      const d = { m: 'cut', act: 'mid', mon: 3, t: 'friend', a: '', ...saved };
      if (!d.w && weights.length) d.w = weights.at(-1).weight; // からだ記録があれば、いちばん新しい体重を入れておく
      const own = { ...saved.own };
      const out = h('div', { class: 'card goal-out', 'aria-live': 'polite' }), segs = h('div', { class: 'stack' }), segs2 = h('div', { class: 'stack' });
      const num = (key, label, unit, min, max, step = 1) => h('label', { class: 'field', for: 'g-' + key }, h('span', {}, label), h('span', { class: 'un' }, h('input', { class: 'in', id: 'g-' + key, type: 'number', inputmode: 'decimal', min, max, step, value: d[key] || null, oninput: (e) => { d[key] = +e.target.value || 0; paint(); } }), h('i', {}, unit)));
      const cut = h('div', { class: 'grid2' }, num('lose', '何キロ減らしたい', 'kg', 0.5, 60, 0.5), num('mon', '何か月で', 'か月', 1, 24));
      const drawSeg = () => {
        fill(segs, SEG('性別', 's', [['m', '男性'], ['f', '女性']], d, drawSeg));
        fill(segs2, SEG('どうしたいですか', 'm', [['cut', '体を絞る'], ['keep', '維持する'], ['bulk', '増やす']], d, drawSeg), cut, SEG('ふだんの動き', 'act', [['lo', '少ない', '座り仕事中心'], ['mid', 'ふつう', '通勤や家事'], ['hi', '多い', '立ち仕事や運動']], d, drawSeg));
        cut.hidden = d.m !== 'cut';
        paint();
      };
      const ownIn = (k, label) => h('label', { class: 'field', for: 'o-' + k }, h('span', {}, label), h('input', { class: 'in', id: 'o-' + k, type: 'number', inputmode: 'numeric', value: own[k] || null, oninput: (e) => { own[k] = +e.target.value || 0; } }));
      const about = (n) => `約${L.comma(Math.round(n / 10) * 10)} kcal`;
      function paint() {
        const o = L.plan(d);
        fill(out, ...(!o || o.half ? [h('p', { class: 'muted', style: 'margin:0' }, o?.half ? '何キロ減らしたいかと期間を入れると、1日の目安が出ます。' : '性別、年齢、身長、体重を入れると、ここに1日の目安が出ます。')]
          : [o.k ? h('div', {}, h('span', { class: 'muted small' }, '1日これくらいでいきましょう'), h('div', { class: 'big' }, L.comma(o.k), h('small', {}, ' kcal'))) : null,
            o.k ? pfc(o) : null,
            o.k ? h('dl', {}, h('dt', {}, '基礎代謝'), h('dd', {}, about(o.bmr)), h('dt', {}, '1日に使う量'), h('dd', {}, about(o.use)), o.cut ? [h('dt', {}, '減らす分'), h('dd', {}, about(o.cut)), h('dt', {}, 'ペース'), h('dd', {}, `月に約${o.pace.toFixed(1)}kg`)] : null) : null,
            o.warn ? h('p', { class: 'warnbox' }, o.warn) : null]));
      }
      const tone = h('select', { class: 'in', id: 'g-t', onchange: () => { d.t = tone.value; } }, ...[['friend', 'ジム仲間（ずばっと、明るく）'], ['kind', 'やさしいトレーナー'], ['hard', '熱血コーチ']].map(([v, t]) => h('option', { value: v, selected: d.t === v }, t)));
      const ask = h('input', { class: 'in', id: 'g-a', maxlength: 200, value: d.a || null, placeholder: '例: えびが苦手、夜は遅くなりがち', oninput: () => { d.a = ask.value; } });
      const save = h('button', { class: 'btn primary lg block', onclick: async () => {
        const { goal: next, raised } = L.goalFrom(d, own);
        save.disabled = true;
        try {
          await cloud.saveGoal(next);
          S.goal = next;
          toast(!next.k ? '保存しました' : raised ? `基礎代謝を下回らないよう、約${L.comma(next.k)} kcal にしました` : `1日 約${L.comma(next.k)} kcal を目安にしました`);
          ctx.go('#/shokudo');
        } catch (e) { toast(e.message, true); save.disabled = false; }
      } }, 'これでいく');
      const week = h('input', { type: 'checkbox', id: 'g-week', role: 'switch', onchange: async () => { try { await cloud.joinShokudo(week.checked); toast(week.checked ? '仲間に見えるようにしました' : '仲間に見えないようにしました'); } catch (e) { week.checked = !week.checked; toast(e.message, true); } } });
      const shareBox = h('div', { class: 'stack' });
      fill(box, h('h2', { class: 'sec' }, '1日の目安'),
        lockLine('これは公開されません。見られるのは自分だけです。AIコーチには、計算後の目安と目的だけを渡します。'),
        segs, h('div', { class: 'grid3' }, num('age', '年齢', '歳', 10, 99), num('h', '身長', 'cm', 120, 220, 0.1), num('w', 'いまの体重', 'kg', 30, 250, 0.1)), segs2, out,
        h('details', { class: 'more' }, h('summary', {}, '数字を自分で決める'), h('div', { class: 'grid2' }, ownIn('k', 'カロリー（kcal）'), ownIn('p', 'P たんぱく質（g）'), ownIn('f', 'F 脂質（g）'), ownIn('c', 'C 炭水化物（g）'))),
        h('details', { class: 'more' }, h('summary', {}, 'AIコーチの口調'), h('label', { class: 'field', for: 'g-t' }, h('span', {}, '口調'), tone), h('label', { class: 'field', for: 'g-a' }, h('span', {}, '伝えておきたいこと'), ask)),
        h('p', { class: 'small muted' }, '体重などからの推定なので、体調や体重の変化を見て調整してください。持病のある方、妊娠中や授乳中の方は、医師の指示を優先してください。'),
        save, shareBox);
      drawSeg();
      cloud.myShokudo().then((r) => {
        if (!r) return;
        week.checked = r.share_week;
        fill(shareBox, h('h2', { class: 'sec', style: 'margin-top:20px' }, '仲間に見せる範囲'),
          h('label', { class: 'toggle card', for: 'g-week' }, h('span', {}, '1週間のトレーニング', h('br'), h('small', { class: 'muted' }, '日付と部位だけ。重さや回数は出ません')), week),
          h('button', { class: 'btn ghost block', onclick: leave }, '食堂を出る'));
      }).catch(() => {});
    }).catch((e) => { if (box.isConnected) fill(box, h('div', { class: 'empty' }, h('b', {}, '読み込めませんでした'), e.message)); });
  }
  async function leave() {
    const ok = await confirmDialog('食堂を出る', '仲間から、あなたの食事が見えなくなります。記録は消えないので、いつでも戻れます。', [{ label: 'やめる', value: null }, { label: '出る', value: true, primary: true }]);
    if (!ok) return;
    try { await cloud.leaveShokudo(); S.joined = false; await load(); toast('食堂を出ました'); ctx.go('#/shokudo'); } catch (e) { toast(e.message, true); }
  }

  /* ---------- みんなの1週間 ---------- */
  function renderTeam() {
    const box = h('div', { class: 'pad' });
    view.append(box);
    let end = L.dayKey(Date.now()), rows = null, error = '', seq = 0;
    async function get() {
      const my = ++seq;
      rows = null; error = ''; draw();
      try { const r = await cloud.teamWeek(L.shiftDay(end, -6), end); if (my !== seq) return; rows = L.weekGrid(r || [], store.exById, ctx.partName); } catch (e) { error = e.message; }
      draw();
    }
    function draw() {
      const days = Array.from({ length: 7 }, (_, i) => L.shiftDay(end, i - 6)), today = L.dayKey(Date.now());
      const f = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
      fill(box, h('h2', { class: 'sec' }, 'みんなの1週間'),
        h('div', { class: 'cal-h' }, h('button', { class: 'btn', 'aria-label': '前の週', onclick: () => { end = L.shiftDay(end, -7); get(); } }, '‹'), h('b', {}, `${f(days[0])} 〜 ${f(end)}`), h('button', { class: 'btn', 'aria-label': '次の週', disabled: end >= today, onclick: () => { end = L.shiftDay(end, 7); if (end > today) end = today; get(); } }, '›')),
        error ? h('div', { class: 'empty' }, h('b', {}, '読み込めませんでした'), error) : !rows ? h('div', { class: 'card muted' }, '読み込み中…')
          : !rows.length ? h('div', { class: 'empty' }, h('b', {}, 'まだ誰もいません'), '食堂で1食記録すると、ここに並びます。')
            : h('div', { class: 'week' }, h('div', { class: 'wk hd' }, h('span', {}), ...days.map((d) => h('span', { class: d === today ? 'now' : '' }, ['日', '月', '火', '水', '木', '金', '土'][L.dayStart(d).getDay()], h('b', {}, String(+d.slice(8)))))),
              ...rows.map((p) => h('button', { class: 'wk', 'aria-label': `${p.name}さんの記録を開く`, onclick: () => openPast({ id: p.id, me: p.me, name: p.name }) }, h('span', { class: 'who' }, headThumb(p.me ? myLook() : safeLook(p.look)), h('small', {}, p.me ? 'あなた' : p.name)),
                ...p.days.map((d) => h('span', { class: 'dy' }, h('i', { class: d.trained ? 't' : '' }, d.trained ? d.parts.length ? ctx.partShort(d.parts[0]) : '✓' : ''), h('i', { class: d.meals ? 'f' : '' }, d.meals ? String(d.meals) : ''))))),
              h('p', { class: 'key' }, h('i', { class: 't' }, '胸'), '鍛えた部位', h('i', { class: 'f' }, '3'), '食事の数')),
        rows && rows.length === 1 ? h('a', { class: 'btn block', href: '#/settings/friends', style: 'margin-top:12px' }, '仲間を誘う') : null);
    }
    get();
  }

  /* ---------- 仲間の申請 ---------- */
  // 相手のシートで、名前の横に出す小さな「＋仲間」。押すと相手に申請が届く
  function buddyButton(m, after) {
    const name = m.nameVisible ? m.name : 'この人', sent = S.sent.has(m.id);
    const b = h('button', { type: 'button', class: 'buddy', disabled: sent, 'aria-label': sent ? '仲間の申請中' : `${name}さんに仲間の申請を送る`, onclick: async () => {
      b.disabled = true;
      try {
        const r = await cloud.askFriend(m.id);
        if (r !== 'friend') { S.sent.add(m.id); b.textContent = '申請中'; b.setAttribute('aria-label', '仲間の申請中'); }
        toast(r === 'friend' ? `${name}さんと仲間になりました` : '申請しました。相手がOKすると仲間です');
        after(r);
      } catch (e) { b.disabled = false; toast(e.message, true); }
    } }, sent ? '申請中' : '＋仲間');
    return b;
  }
  // 届いた申請。1件ずつ出して、OK か見送るを押すだけ
  function askCard(after) {
    const a = S.asks[0];
    if (!a) return null;
    const answer = (ok) => async (e) => {
      const box = e.currentTarget.parentNode;
      box.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      try {
        await cloud.answerFriend(a.id, ok);
        S.asks = S.asks.filter((x) => x !== a);
        toast(ok ? `${a.name}さんと仲間になりました` : '見送りました（相手には伝わりません）');
        after(ok);
      } catch (err) { box.querySelectorAll('button').forEach((x) => { x.disabled = false; }); toast(err.message, true); }
    };
    return h('div', { class: 'ask', role: 'status' }, headThumb(safeLook(a.look)), h('p', {}, h('b', {}, a.name), 'さんから仲間の申請', S.asks.length > 1 ? h('small', {}, `ほか${S.asks.length - 1}人`) : null),
      h('button', { class: 'btn', onclick: answer(false) }, '見送る'), h('button', { class: 'btn primary', onclick: answer(true) }, 'OK'));
  }

  // ジム側で、まだトレーニングしていない仲間へひと声
  function nudge(person) {
    const row = h('div', { class: 'says', style: 'margin-top:12px' }, ...[['ジム行けよ！', 'whip'], ['今日は脚の日だよ', 'whip'], ['一緒に行こう！', 'cheer'], ['頑張れー！', 'cheer']].map(([t, k]) => h('button', { type: 'button', class: k === 'whip' ? 'whip' : null, onclick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { await cloud.sendMealComment(null, person.id, t, k); toast(`${person.name}さんに届けました`); } catch (err) { b.disabled = false; toast(err.message, true); }
    } }, t)));
    return h('div', {}, row, h('p', { class: 'small muted', style: 'margin:8px 0 0' }, 'あなたの名前つきで、食堂に届きます。'));
  }

  // はじめて食堂に来た時の案内
  function welcome(done) {
    const week = h('input', { type: 'checkbox', id: 'w-week', role: 'switch' });
    week.checked = true;
    const b = h('button', { class: 'btn primary lg block', onclick: async () => { b.disabled = true; try { await join(week.checked); await load(); done(); } catch (e) { b.disabled = false; toast(e.message, true); } } }, '食堂に入る');
    return h('div', { class: 'welcome' }, h('b', {}, '筋肉もりもり食堂'), h('p', {}, '食事の写真を撮ると、カロリーとPFCが出て、AIコーチと仲間からコメントが届きます。見られるのは仲間だけです。'),
      h('label', { class: 'toggle', for: 'w-week' }, h('span', {}, '1週間のトレーニングも仲間に見せる', h('br'), h('small', { class: 'muted' }, '日付と部位だけ。あとで変えられます')), week), b);
  }

  return {
    S, load, me, thumb, nudge, buddyButton, askCard, mealPane, todayCard, goal, welcome, openPast, renderMeal, renderMeals, renderGoal, renderTeam,
    joinedOrLoading: () => S.joined || !S.loaded,
    reset: () => { Object.assign(S, { uid: null, rows: [], loaded: false, joined: false, goal: null, asks: [], sent: new Set() }); if (kept?.url) URL.revokeObjectURL(kept.url); kept = null; cloud.forgetFood(); },
  };
}
