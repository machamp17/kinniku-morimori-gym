// insights.js（記録から分かること）の試験。記録を書き換えないことも確かめる
import { EXERCISES } from '../js/app/exercises.js';
const I = await import('../js/app/insights.js');
const results = [];
const ok = (name, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
const exById = (id, en) => EXERCISES.find((x) => x.id === id) || (en && en.custom ? { id, ...en.custom } : null);
const S = (kg, reps, done = true) => ({ kg: String(kg), reps: String(reps), done });
const W = (id, date, entries, createdAt = Date.parse(date + 'T10:00')) => ({ id, date, entries, createdAt, comment: '' });
// 新しい順（store.listWorkouts() と同じ並び）
const ws = [
  W('w4', '2026-12-05', [{ exId: 'ex_bench', sets: [S(80, 8), S(80, 6)] }, { exId: 'ex_walk', sets: [{ min: '30', km: '3.2', done: true }] }]),
  W('w3', '2026-12-03', [{ exId: 'ex_squat', sets: [S(100, 5)] }]),
  W('w2', '2026-12-01', [{ exId: 'ex_bench', sets: [S(80, 6), S(75, 8)] }, { exId: 'ex_incline', sets: [S(50, 10)] }]),
  W('w1', '2026-11-24', [{ exId: 'ex_bench', sets: [S(75, 8)] }]),
];
const frozen = JSON.stringify(ws);

const pb = I.personalBests(ws, exById);
ok('自己ベスト: 80kg×8 が80kg×6や75kg×8より上', pb.ex_bench.label === '80kg×8回', pb.ex_bench.label);
ok('自己ベストは日付付き', pb.ex_bench.date === '2026-12-05');
ok('有酸素は距離で比べる', pb.ex_walk.label === '3.2km');
let nr = I.newRecords([{ exId: 'ex_bench', sets: [S(82.5, 8)] }], ws, exById);
ok('ベスト更新を見つける', nr.length === 1 && nr[0].label === '82.5kg×8回' && nr[0].prev === '80kg×8回');
nr = I.newRecords([{ exId: 'ex_bench', sets: [S(80, 8)] }], ws, exById);
ok('同じ記録は更新にしない', nr.length === 0);
nr = I.newRecords([{ exId: 'ex_bench', sets: [S(100, 10, false)] }], ws, exById);
ok('完了していないセットは数えない', nr.length === 0);
nr = I.newRecords([{ exId: 'ex_deadlift', sets: [S(120, 5)] }], ws, exById);
ok('初めての種目は更新に数えない', nr.length === 0);
nr = I.newRecords([{ exId: 'ex_bench', sets: [S(80, 8)] }], ws, exById, { excludeId: 'w4' });
ok('編集中の記録自身とは比べない', nr.length === 1, JSON.stringify(nr));

const rx = I.recentExercises(ws, 8);
ok('最近の種目は新しい順・重複なし', rx.map((e) => e.exId).join(',') === 'ex_bench,ex_walk,ex_squat,ex_incline', rx.map((e) => e.exId).join(','));
const menus = I.recentMenus(ws, exById, 3);
ok('最近のメニューは1日ずつ・同じ組み合わせは1つ', menus.length === 3 && menus[0].date === '2026-12-05' && menus[1].date === '2026-12-03', menus.map((m) => m.date).join(','));
ok('メニューには種目名が入る', menus[0].names.join('・') === 'ベンチプレス・ウォーキング', menus[0].names.join('・'));
const split = [W('a2', '2026-12-06', [{ exId: 'ex_row', sets: [S(50, 10)] }], 2), W('a1', '2026-12-06', [{ exId: 'ex_deadlift', sets: [S(100, 5)] }], 1)];
ok('分けて保存した日も1つのメニュー', I.recentMenus(split, exById)[0].names.join('・') === 'デッドリフト・ベントオーバーロウ');

ok('週は月曜はじまり', I.weekStart('2026-12-06') === '2026-11-30' && I.weekStart('2026-12-07') === '2026-12-07');
ok('今週の記録日数（同じ日は1日）', I.weekProgress(ws.concat([W('w5', '2026-12-05', [{ exId: 'ex_row', sets: [S(50, 10)] }])]), '2026-12-06') === 3);
ok('目標を満たした週の連続（今週＋先週）', I.weekStreak(ws, 1, '2026-12-06') === 2, String(I.weekStreak(ws, 1, '2026-12-06')));
ok('目標に届かない週で途切れる', I.weekStreak(ws, 3, '2026-12-06') === 1, String(I.weekStreak(ws, 3, '2026-12-06')));
ok('今週がまだでも先週までは数える', I.weekStreak(ws, 1, '2026-12-08') === 2, String(I.weekStreak(ws, 1, '2026-12-08')));
const sum = I.periodSummary(ws, exById, '2026-12-01', '2026-12-06');
ok('期間のまとめ（日数・セット・総重量・有酸素）', sum.days === 3 && sum.sets === 7 && sum.volume === 80 * 8 + 80 * 6 + 100 * 5 + 80 * 6 + 75 * 8 + 50 * 10 && sum.cardioMin === 30, JSON.stringify(sum));
const series = I.exerciseSeries(ws, 'ex_bench', exById);
ok('種目の伸び: 日ごとの一番を古い順', series.map((p) => p.label).join(',') === '75kg×8回,80kg×6回,80kg×8回', series.map((p) => p.label).join(','));
ok('種目の伸び: 推定1RM', series[2].value === 101.3, String(series[2].value));
ok('記録がある種目（回数の多い順）', I.doneExercises(ws, exById)[0].exId === 'ex_bench');
// 古い形式・壊れた入力でも落ちない
const odd = [W('x', '2026-12-01', [{ exId: 'ex_bench', sets: [{ kg: '', reps: '' }, { kg: null }] }, { exId: 'c_unknown', sets: [S(10, 1)] }, { exId: 'ex_bench' }])];
let threw = false;
try { I.personalBests(odd, exById); I.recentMenus(odd, exById); I.periodSummary(odd, exById, '0', '9'); I.exerciseSeries(odd, 'ex_bench', exById); I.doneExercises(odd, exById); } catch (e) { threw = e.message; }
ok('空欄・知らない種目・セットの無い記録でも落ちない', !threw, threw || '');
ok('計算しても記録は書き換わらない', JSON.stringify(ws) === frozen);

console.log(results.join('\n'));
console.log(`\n${results.filter((x) => x.startsWith('PASS')).length}/${results.length} passed`);
