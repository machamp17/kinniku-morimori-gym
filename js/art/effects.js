// ジム画面の演出ドット絵（応援）。
//   足元のアイテム: 24時間に応援を送った「人数」で増える（1人につき1個、おにぎりと肉。最大10個）
//   背後の炎      : 24時間に応援をもらった「人数」で大きくなる
// 小さく表示しても何か分かるよう、輪郭は濃く・形は単純にしてある。

const mk = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

/* ---------- 足元のアイテム ---------- */
const PAL = {
  K: '#2a1a10', // 輪郭
  M: '#c2561f', m: '#ee9a4a', D: '#7f3413', // 肉
  W: '#f6f1e4', // ごはん・骨
  N: '#1f3b2c', // のり
};
const SPRITES = {
  meat: [
    '.........KK..',
    '........KWWK.',
    '....KKK.KWWWK',
    '..KKMMMKWWKK.',
    '.KMMmmMMWK...',
    'KMmmmMMMMK...',
    'KMmmMMMMMK...',
    'KMMMMMMMDK...',
    '.KMMMMMDDK...',
    '..KDDDDDK....',
    '...KKKKK.....',
  ],
  onigiri: [
    '....KK....',
    '...KWWK...',
    '..KWWWWK..',
    '.KWWWWWWK.',
    'KWWWWWWWWK',
    'KWWNNNNWWK',
    'KWNNNNNNWK',
    'KWNNNNNNWK',
    '.KKKKKKKK.',
  ],
};
// 送った人数 → 足元に置かれるもの。1人につき1個、おにぎりと肉が交互に積まれていく（最大10個）
export const ITEM_STEPS = [
  { id: 'onigiri', name: 'おにぎり' },
  { id: 'meat', name: '骨つき肉' },
];
export const ITEM_MAX = 10;
// 置き場所（右側。x = 体の中心から品の中心まで、y = 足元からの高さ。CSS px）。左側は左右反転
const SPOTS = [[20, 1], [32, 3], [25, 13], [37, 14], [29, 24]];
export function itemsFor(sent) {
  const n = Math.min(ITEM_MAX, Math.max(0, sent | 0));
  return Array.from({ length: n }, (_, i) => {
    const [x, y] = SPOTS[Math.floor(i / 2)];
    return { ...ITEM_STEPS[(i + Math.floor(i / 2)) % 2], x: i % 2 ? -x : x, y }; // 右・左の順。両側とも種類がまざる
  }).sort((p, q) => q.y - p.y); // 奥（上）から描いて、手前を重ねる
}

export function itemCanvas(id) {
  const rows = SPRITES[id];
  const c = mk(rows[0].length, rows.length);
  const ctx = c.getContext('2d');
  rows.forEach((r, y) => [...r].forEach((ch, x) => {
    if (PAL[ch]) { ctx.fillStyle = PAL[ch]; ctx.fillRect(x, y, 1, 1); }
  }));
  return c;
}

/* ---------- 背後の炎 ---------- */
// 応援をもらった人数 → 炎の大きさ（0 は炎なし）
export const flameTier = (got) => ((got || 0) >= 6 ? 3 : (got || 0) >= 3 ? 2 : (got || 0) >= 1 ? 1 : 0);
const FLAME = ['#fff08a', '#ffb52e', '#ff7a1f', '#d9381e'];
const SIZE = [null, [22, 18], [28, 26], [34, 34]]; // 炎の幅・高さ（ドット数）

// frame 0/1 でゆらぐ。キャラの左右と頭の上に炎が立ち上がり、中央は体で隠れる形
export function flameCanvas(tier, frame = 0) {
  const [W, H] = SIZE[tier];
  const c = mk(W, H);
  const ctx = c.getContext('2d');
  const mid = (W - 1) / 2;
  for (let x = 0; x < W; x++) {
    const d = Math.abs(x - mid) / (W / 2); // 0 中央 … 1 端
    const edge = d > 0.82 ? Math.max(0, (1 - d) / 0.18) : 1; // 端はすぼめる
    const body = (0.42 + 0.58 * d) * edge; // 中央は低く、左右が高い
    const wave = 0.62 + 0.38 * Math.abs(Math.sin((x + frame * 1.9 + tier * 2) * 1.25));
    const top = Math.round(H * body * wave);
    for (let y = 0; y < top; y++) {
      const t = y / Math.max(1, top - 1); // 0 根もと … 1 先
      const s = t * 0.75 + d * 0.5;
      ctx.fillStyle = s < 0.22 ? FLAME[0] : s < 0.5 ? FLAME[1] : s < 0.8 ? FLAME[2] : FLAME[3];
      ctx.fillRect(x, H - 1 - y, 1, 1);
    }
  }
  // 火の粉
  ctx.fillStyle = FLAME[0];
  for (let k = 0; k < tier + 1; k++) {
    const x = (k * 9 + frame * 5 + 3) % W;
    const y = (k * 6 + frame * 4) % Math.max(4, Math.floor(H / 3));
    ctx.fillRect(x, y, 1, 1);
  }
  return c;
}
