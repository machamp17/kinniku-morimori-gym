// ジムの立ち位置を作る。背景の器具にキャラがかからない床だけに、格子に見えないバラバラな配置で置く。
// 座標は背景画像（768x1152）に対する %。(x, y) はキャラの足元。
// 使い方: node tools/gym-layout.mjs
// 器具の範囲 [x0, y0, x1, y1]（assets/gym-bg.webp を見て測った値。背景を替えたら測り直す）
export const MACHINES = [
  [2, 17, 27, 38], // 左のラックとベンチ
  [35, 16, 62, 36], // 中央のラック
  [69, 16, 97, 36], // 右のラック
  [1, 40, 26, 56], // ダンベルラック
  [86, 38.5, 99, 55], // プレート掛け
  [3, 54, 23, 66], // ベンチ（左上）
  [72, 56, 92, 68], // ベンチ（右）
  [4, 65.5, 21, 78], // ベンチ（左下）
  [13, 69.5, 33, 95], // ケーブルマシンの左の柱と持ち手
  [66, 69.5, 84, 95], // ケーブルマシンの右の柱と持ち手
  [25, 69.5, 74, 75], // ケーブルマシン上の横棒
];
// キャラ1人が占める大きさ（足元から上へ）。小さい画面ほど割合が大きくなるので少し広めに取る
export const BODY_W = 11, BODY_H = 9.5;
const DX = 14, DY = 9.6; // 2人は「横にDX以上」か「縦にDY以上」離れる

export const clearOfMachines = ([x, y]) => {
  const a = x - BODY_W / 2, b = x + BODY_W / 2, c = y - BODY_H, d = y;
  return MACHINES.every(([x0, y0, x1, y1]) => b <= x0 || a >= x1 || d <= y0 || c >= y1);
};
const far = (p, q) => Math.abs(p[0] - q[0]) >= DX || Math.abs(p[1] - q[1]) >= DY;

let s = 7;
const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);

let best = [], bestScore = -1;
for (let attempt = 0; attempt < 4000; attempt++) {
  const pts = [];
  for (let t = 0; t < 4000; t++) {
    const p = [6 + rnd() * 88, 44 + rnd() * 55];
    if (clearOfMachines(p) && pts.every((q) => far(p, q))) pts.push(p);
  }
  // 人数が多いほど良い。同じなら、高さがそろって並んでいない方を選ぶ
  const rows = pts.filter((p) => pts.filter((q) => Math.abs(q[1] - p[1]) < 1.5).length >= 3).length;
  const score = pts.length * 100 - rows;
  if (score > bestScore) { best = pts; bestScore = score; }
}
// 埋める順: ジムの真ん中から始めて、すでに置いた人から遠い所を順に（少人数でも散らばるように）
const order = [best.reduce((m, p) => (Math.hypot(p[0] - 50, (p[1] - 60) * 1.5) < Math.hypot(m[0] - 50, (m[1] - 60) * 1.5) ? p : m))];
const rest = best.filter((p) => p !== order[0]);
while (rest.length) {
  // 画面の下のほうは最初の表示に入らないので、少し後回しにする
  const gain = (p) => Math.min(...order.map((q) => Math.hypot(p[0] - q[0], (p[1] - q[1]) * 1.5))) - Math.max(0, p[1] - 70) * 0.8 - (p[0] < 12 || p[0] > 88 ? 12 : 0);
  let k = 0;
  for (let i = 1; i < rest.length; i++) if (gain(rest[i]) > gain(rest[k])) k = i;
  order.push(rest.splice(k, 1)[0]);
}
console.log(JSON.stringify(order.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10])));
console.error(`${order.length} 人分`);
