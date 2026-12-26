// AI の受け口の検証（本物の AI は呼ばない）。実行: node supabase/test-review.mjs
import { handle } from './functions/meal-review/index.ts';
const U = '00000000-0000-0000-0000-00000000000a', M = '20000000-0000-0000-0000-000000000001', results = [];
const ok = (n, c, d = '') => results.push(`${c ? 'PASS' : 'FAIL'}  ${n}${!c ? '  ' + JSON.stringify(d) : ''}`);
const meal = { id: M, user_id: U, eaten_at: '2026-12-23T03:30:00Z', name: '', note: 'ごはん大盛り', photo_path: U + '/1.jpg' };
function world({ claim = 'ok', ai = { food: true, name: 'カツカレー', items: [{ code: '', name: 'カツカレー', grams: 1000, kcal100: 118.04, p100: 3.4, f100: 4.6, c100: 15.5 }], verdict: 'over', review: 'うまそう。', tip: '夜は魚を。' }, status = 200, stop = 'end_turn', m = meal, msg = '' } = {}) {
  const w = { saved: null, sent: null, claims: 0 };
  const q = (t) => { const o = { t, f: {} }; const p = new Proxy({}, { get: (_, k) => {
    if (k === 'then') return (r) => r(o.up ? (w.saved = { ...o.up, _f: o.f }, { error: null }) : { data: [{ id: 'x', eaten_at: '2026-12-22T22:00:00Z', name: '卵', kcal: 420, p: 28, f: 24, c: 20 }, m] });
    if (k === 'maybeSingle') return async () => (t === 'meals' ? { data: o.f.user_id === m.user_id && o.f.id === m.id ? m : null } : { data: { data: { k: 2330, p: 126, f: 65, c: 310, m: 'cut', t: 'hard', w: 70, h: 170, age: 30, a: 'えび苦手' } } });
    return (...a) => { if (k === 'eq') o.f[a[0]] = a[1]; if (k === 'update') o.up = a[0]; return p; }; } }); return p; };
  w.db = { auth: { getUser: async (t) => ({ data: { user: t === 'good' ? { id: U } : t === 'other' ? { id: 'zzz' } : null } }) }, from: q,
    rpc: async (n, a) => { w.claims++; w.caps = a; return { data: claim }; }, storage: { from: () => ({ download: async (p) => ({ data: p === meal.photo_path ? new Blob(['JPEGDATA']) : null }) }) } };
  w.call = async (url, o) => { w.sent = { url, headers: o.headers, body: JSON.parse(o.body), raw: o.body }; return new Response(JSON.stringify(status === 200 ? { stop_reason: stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(ai) }] } : { error: { type: 'x', message: msg } }), { status }); };
  return w;
}
const env = (o = {}) => (k) => ({ ANTHROPIC_API_KEY: 'sk-test', ...o })[k];
const run = async (w, { token = 'good', id = M, e = env(), origin = 'https://machamp17.github.io', method = 'POST' } = {}) => { const r = await handle(new Request('http://f/', { method, headers: { origin, ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: method === 'POST' ? JSON.stringify({ meal_id: id }) : undefined }), w.db, e, w.call); return { s: r.status, h: r.headers, b: method === 'POST' ? await r.json() : null }; };
let w = world(), r = await run(w);
ok('写真とメモを渡して、結果を保存する', r.s === 200 && w.saved.kcal === 1180 && w.saved.verdict === 'over' && w.saved._f.user_id === U && r.b.name === 'カツカレー', [r, w.saved]);
const b = w.sent.body, text = b.messages[0].content.at(-1).text;
ok('軽いモデル・形の決まった返事・控えめな思考', b.model === 'claude-haiku-5-5' && b.output_config.effort === 'low' && b.output_config.format.type === 'json_schema' && !('temperature' in b));
ok('写真は1枚だけ添える', b.messages[0].content[0].type === 'image' && atob(b.messages[0].content[0].source.data) === 'JPEGDATA');
ok('目安・口調・メモ・その日の食事が伝わる', /2330kcal/.test(text) && /熱血/.test(text) && /大盛り/.test(text) && /07:00 卵 420kcal/.test(text) && /12:30/.test(text), text);
ok('身長・体重・年齢・利用者の番号は AI に渡らない', !/170|70kg|"w"|30歳/.test(text) && !w.sent.raw.includes(U));
ok('鍵は返事に含まれない', !JSON.stringify(r.b).includes('sk-test'));
w = world(); r = await run(w, { token: '' }); ok('ログインしていないと断る', r.s === 401 && !w.sent && !w.claims);
w = world(); r = await run(w, { token: 'bad' }); ok('でたらめな合言葉は断る', r.s === 401 && !w.sent);
w = world(); r = await run(w, { token: 'other' }); ok('他人の食事は扱わない（回数も減らない）', r.s === 404 && !w.sent && !w.claims);
w = world(); r = await run(w, { id: "1' or 1=1" }); ok('変な番号は断る', r.s === 400 && !w.sent);
for (const c of ['day_cap', 'month_cap']) { w = world({ claim: c }); r = await run(w); ok(`上限（${c}）なら AI を呼ばない`, r.s === 429 && r.b.error === c && !w.sent); }
w = world(); await run(w, { e: env({ AI_DAY_CAP: '3', AI_MONTH_CAP: '50' }) }); ok('上限は設定で変えられる・初期値がある', w.caps.p_day_cap === 3 && w.caps.p_month_cap === 50 && (w = world(), await run(w), w.caps.p_day_cap === 8 && w.caps.p_month_cap === 2000));
w = world(); r = await run(w, { e: () => undefined }); ok('鍵がまだ無ければ「お休み中」', r.s === 503 && r.b.error === 'ai_off' && !w.sent);
w = world({ status: 400, msg: 'Your credit balance is too low' }); r = await run(w); ok('残高切れは「お休み中」', r.b.error === 'ai_off' && !w.saved);
w = world({ status: 529 }); r = await run(w); ok('混雑は「混み合い」', r.b.error === 'ai_busy' && !w.saved);
w = world({ stop: 'max_tokens' }); r = await run(w); ok('途中で切れた返事は保存しない', r.b.error === 'ai_busy' && !w.saved);
w = world({ ai: { food: false, name: '', items: [], verdict: 'ok', review: '', tip: '' } }); r = await run(w); ok('食べ物でなければ保存しない', r.b.food === false && !w.saved);
w = world({ ai: { food: true, name: 'あ'.repeat(99), items: Array(9).fill({ code: '', name: 'x', grams: 1e9, kcal100: 99999, p100: -5, f100: 'x', c100: 1e9 }), verdict: 'zzz', review: 'い'.repeat(999), tip: 'う'.repeat(999) } }); r = await run(w); ok('はみ出した値は範囲に収める', w.saved.name.length === 60 && w.saved.kcal === 6000 && w.saved.p === 0 && w.saved.f === 0 && w.saved.c === 900 && w.saved.verdict === 'ok' && w.saved.review.length === 600, w.saved);
w = world({ m: { ...meal, name: '母のカレー', kcal: 700 } }); r = await run(w); ok('本人が入れた名前と数字は書き換えない（残りだけ埋める）', w.saved.name === '母のカレー' && w.saved.kcal === 700 && w.saved.p === 34 && /入れた数字：kcal 700/.test(w.sent.raw), w.saved);
w = world({ ai: { food: true, name: '丼', items: [{ code: '12004', name: '卵', grams: 126, kcal100: 999, p100: 0, f100: 0, c100: 0 }, { code: '01088', name: 'ごはん', grams: 200, kcal100: 0, p100: 0, f100: 0, c100: 0 }, { code: '11220', name: '鶏むね', grams: 100, kcal100: 0, p100: 0, f100: 0, c100: 0 }], verdict: 'good', review: 'よい。', tip: '野菜を。' } }); r = await run(w);
ok('合計は成分表から計算する（卵S3個・ごはん200g・鶏むね100g）', w.saved.kcal === 596 && w.saved.p === 44 && w.saved.f === 15 && w.saved.c === 75 && w.saved.items.length === 3, w.saved);
w = world({ m: { ...meal, kcal: 780, p: 50, f: 24, c: 90 } }); await run(w); const kept = w.saved.kcal; w = world({ m: { ...meal, kcal: 780, p: 50, f: 24, c: 90 } });
await handle(new Request('http://f/', { method: 'POST', headers: { authorization: 'Bearer good' }, body: JSON.stringify({ meal_id: M, redo: true }) }), w.db, env(), w.call);
ok('「計算し直す」は前の数字を使わない', kept === 780 && w.saved.kcal === 1180, [kept, w.saved.kcal]);
w = world(); r = await run(w, { origin: 'https://evil.example' }); ok('よそのサイトからは使えない', r.h.get('access-control-allow-origin') === 'https://machamp17.github.io');
w = world(); r = await run(w, { method: 'OPTIONS' }); ok('事前確認に答える', r.s === 200);
{
  const { measure } = await import('./functions/meal-review/index.ts');
  const ai = [{ code: '01088', name: 'ごはん', grams: 200 }, { code: '12004', name: '卵', grams: 111 }, { code: '11288', name: '鶏むね', grams: 100 }];
  const pick = (r) => [r.kcal, r.p, r.f, r.c].join('/');
  const check = (name, got, want) => { console.log((got === want ? 'PASS  ' : 'FAIL  ') + name + (got === want ? '' : ' ' + got)); if (got !== want) process.exitCode = 1; };
  check('メモの卵サイズと肉の生の重さで直す', pick(measure(ai, '雑自炊、卵s3こ、ごはん200、鶏胸肉100g、調理油なし')), '596/44/15/75');
  check('全角でも同じ', pick(measure(ai, '卵Ｓ３個、鶏胸肉１００ｇ')), '596/44/15/75');
  check('焼いた後と書けば焼き後のまま', measure(ai, '鶏胸肉は焼いた後で100g').list.find((x) => x.name === '鶏むね').code, '11288');
  check('重さの記載がなければAIの選択のまま', pick(measure(ai, '')), '647/57/15/75');
  check('うずらの卵は対象外', pick(measure(ai, 'うずら卵3個')), '647/57/15/75');
}
console.log(results.join('\n')); const f = results.filter((x) => x.startsWith('FAIL')).length; console.log(`\n${results.length - f}/${results.length} passed`); process.exit(f ? 1 : 0);
