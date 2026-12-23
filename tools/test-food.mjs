// 食堂の計算（js/app/foodlogic.js）の検証。実行: node tools/test-food.mjs
import * as L from '../js/app/foodlogic.js';
const out = [], ok = (n, c, d = '') => out.push(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + JSON.stringify(d)}`);
const base = { s: 'm', age: 30, h: 170, w: 70, act: 'mid', m: 'cut', lose: 5, mon: 3 };
let o = L.plan(base); ok('30歳男性170cm70kg・3か月で5kg', o.k === 2330 && o.p === 126 && o.f === 65 && o.c === 310 && Math.round(o.bmr / 10) * 10 === 1550, o);
ok('数字が足りない時は出さない', L.plan({ ...base, h: 0 }) === null && L.plan({ ...base, s: undefined }) === null && L.plan({ ...base, lose: 0 }).half);
o = L.plan({ ...base, lose: 20, mon: 1 }); ok('急ぎすぎは上限で止め、かかる月数を伝える', o.k >= o.bmr - 5 && /急ぎすぎ/.test(o.warn) && /下回ります/.test(o.warn), o);
o = L.plan({ ...base, w: 53 }); ok('やせ型には減らす目安を出さない', o.cut === 0 && /維持/.test(o.warn) && Math.abs(o.k - o.use) < 10, o);
o = L.plan({ ...base, age: 16 }); ok('18歳未満には計算しない', !o.k && o.warn);
let bad = 0; for (const s of ['m', 'f']) for (const age of [18, 35, 60, 70, 80]) for (const h of [145, 160, 185]) for (const w of [40, 60, 90, 140]) for (const act of ['lo', 'mid', 'hi']) for (const lose of [1, 10, 40]) for (const mon of [1, 6, 24]) { const x = L.plan({ s, age, h, w, act, m: 'cut', lose, mon }); if (!(x.k >= x.bmr - 5.01) || x.cut < 0 || (x.pace || 0) > w * 0.04 + 0.01 || Math.abs(x.p * 4 + x.f * 9 + x.c * 4 - x.k) > 12) bad++; }
ok('どの組み合わせでも、基礎代謝を下回らず、月4%を超えず、PFCの合計がカロリーと合う（1,080通り）', bad === 0, bad);
let g = L.goalFrom(base, { k: 800, p: 9999 }); ok('自分で決めた数字も、基礎代謝と範囲で止める', g.goal.k === Math.ceil(L.plan(base).bmr / 10) * 10 && g.goal.p === 400 && g.raised, g);
ok('18歳未満は、数字を保存しない', !L.goalFrom({ ...base, age: 16 }, { k: 1500 }).goal.k);
const gym = [{ id: 'w1', me: false }, { id: 'w2', me: true }], rows = [{ id: 'u1', workoutId: 'w1', meals: [{ id: 1 }] }, { id: 'u2', me: true, workoutId: null, meals: [] }, { id: 'u3', workoutId: null, meals: [{ id: 2 }], name: 'C' }, { id: 'u4', workoutId: null, meals: [] }];
const f = L.mergeField(gym, rows); ok('同じ人は1人にまとめ、食事だけの仲間を足し、自分は先頭', f.length === 3 && f[0].me && f[0].eat.id === 'u2' && f[1].meals.length === 1 && f[2].id === 'f:u3' && f[2].gym === false, f);
ok('食堂が無い時は、ジムの人だけ', L.mergeField(gym, []).length === 2);
ok('まだジムに行っていない人には「ジム行けよ！」が先頭', L.sayings({ gym: false, meals: 1 })[0][0] === 'ジム行けよ！' && L.sayings({ gym: true, meals: 0 })[0][0] === 'ちゃんと食べた？');
ok('月と日の計算', L.shiftMonth('2026-01', -1) === '2025-12' && L.shiftDay('2026-03-01', -1) === '2026-02-28' && L.dayKey(L.dayStart('2028-02-29')) === '2028-02-29');
ok('前に食べたもの：同じ名前は1つ・数字なしは出さない', L.recentFoods([{ name: 'A', kcal: 1, eaten_at: '2026-01-01' }, { name: 'A', kcal: 2, eaten_at: '2026-01-02' }, { name: 'B', eaten_at: '2026-01-03' }]).map((x) => x.kcal).join() === '2');
console.log(out.join('\n')); const n = out.filter((x) => x.startsWith('FAIL')).length; console.log(`\n${out.length - n}/${out.length} passed`); process.exit(n ? 1 : 0);
