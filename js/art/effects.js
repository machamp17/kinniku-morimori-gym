// ジム画面の演出ドット絵（応援）。
//   足元のアイテム: 24時間に応援を送った「人数」で増える（1人につき1個、おにぎりと肉。最大10個）
//   背後の炎      : 24時間に応援をもらった「人数」で大きくなる
// アイテムはキャラと同じ細かさ（1ドット = 0.5 CSS px）で、陰影を付けて描く。

export const ITEM_PX = 0.5; // アイテム1ドットの表示サイズ（CSS px）
export const FLAME_PX = 1; // 炎1ドットの表示サイズ（CSS px）

const mk = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

/* ---------- 足元のアイテム ---------- */
// 画素ごとに色を決めてから、外側に1ドットの輪郭を付ける
function sprite(W, H, outline, colorAt) {
  const px = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => colorAt(x + 0.5, y + 0.5)));
  const c = mk(W, H);
  const ctx = c.getContext('2d');
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let col = px[y][x];
      if (!col && (px[y][x - 1] || px[y][x + 1] || px[y - 1]?.[x] || px[y + 1]?.[x])) col = outline;
      if (col) { ctx.fillStyle = col; ctx.fillRect(x, y, 1, 1); }
    }
  return c;
}
// 楕円（角度つき）の中心からの遠さ（1未満が内側）
const oval = (x, y, cx, cy, rx, ry, deg = 0) => {
  const t = (deg * Math.PI) / 180, dx = x - cx, dy = y - cy;
  const u = dx * Math.cos(t) + dy * Math.sin(t), v = -dx * Math.sin(t) + dy * Math.cos(t);
  return Math.hypot(u / rx, v / ry);
};
// 線分からの距離
const seg = (x, y, ax, ay, bx, by) => {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(x - ax - vx * t, y - ay - vy * t);
};

function onigiri() {
  // 角の丸い三角: 内側の三角形の中か、辺から R 以内
  const A = [22, 10], B = [10, 30], C = [34, 30], R = 7;
  const side = (x, y, p, q) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
  const shape = (x, y) => {
    const s = [side(x, y, A, B), side(x, y, B, C), side(x, y, C, A)];
    if (s.every((v) => v <= 0) || s.every((v) => v >= 0)) return true;
    return Math.min(seg(x, y, ...A, ...B), seg(x, y, ...B, ...C), seg(x, y, ...C, ...A)) <= R;
  };
  return sprite(44, 40, '#4a3424', (x, y) => {
    if (!shape(x, y)) return null;
    // のり（下の中央を巻く）
    if (x > 14 && x < 30 && y > 25) {
      if (x < 17.5 && y < 35) return '#3f6b50';
      if (x > 27 || y > 35) return '#112419';
      return (Math.floor(x) * 5 + Math.floor(y) * 3) % 11 === 0 ? '#35543f' : '#1f3b2c';
    }
    if (!shape(x + 3, y + 2)) return '#d6cdb6'; // 右下のふちの影
    const grain = (Math.floor(x / 2) * 7 + Math.floor(y / 2) * 11) % 13 === 0; // ごはん粒
    if ((x - 22) * 0.9 + (y - 24) * 0.7 > 9) return grain ? '#d6cdb6' : '#e8e1ce';
    if (oval(x, y, 17, 15, 4.5, 6.5, 32) < 1) return '#ffffff';
    return grain ? '#e6dfcb' : '#faf7ee';
  });
}

function meat() {
  const bone = (x, y) =>
    seg(x, y, 29, 19, 41, 10) <= 3.4 || oval(x, y, 42, 6.5, 4.2, 4.2) < 1 || oval(x, y, 46, 11, 4.2, 4.2) < 1;
  return sprite(52, 44, '#2f1307', (x, y) => {
    const d = oval(x, y, 20, 27, 18, 14, -36); // 肉のかたまり
    if (d < 1) {
      if (oval(x, y, 13, 21, 6.5, 3.6, -38) < 1) return oval(x, y, 11.5, 20.5, 2.6, 1.4, -38) < 1 ? '#ffd9a0' : '#f0a352';
      if (d > 0.76 && x + y * 1.4 > 60) return '#7c2f10'; // 下側の影
      if (oval(x, y, 17, 24, 13, 9.5, -36) < 1) return (Math.floor(x) * 7 + Math.floor(y) * 5) % 23 === 0 ? '#e9893c' : '#d2661f';
      if (Math.floor(x + y * 0.8) % 9 < 2 && y > 24) return '#8f3a13'; // 焼き目
      return '#b64d19';
    }
    if (bone(x, y)) {
      if (oval(x, y, 41, 5.5, 1.8, 1.8) < 1) return '#ffffff';
      return bone(x - 1.6, y + 1.8) ? '#f6f1e4' : '#cabfa3';
    }
    return null;
  });
}

const DRAW = { onigiri, meat };
// 送った人数 → 足元に置かれるもの。1人につき1個、おにぎりと肉が交互に積まれていく（最大10個）
export const ITEM_STEPS = [
  { id: 'onigiri', name: 'おにぎり' },
  { id: 'meat', name: '骨つき肉' },
];
export const ITEM_MAX = 10;
// 置き場所（右側。x = 体の中心から品の中心まで、y = 足元からの高さ。CSS px）。左側は左右反転
const SPOTS = [[19, 1], [30, 3], [23, 13], [34, 14], [27, 24]];
export function itemsFor(sent) {
  const n = Math.min(ITEM_MAX, Math.max(0, sent | 0));
  return Array.from({ length: n }, (_, i) => {
    const [x, y] = SPOTS[Math.floor(i / 2)];
    return { ...ITEM_STEPS[(i + Math.floor(i / 2)) % 2], x: i % 2 ? -x : x, y }; // 右・左の順。両側とも種類がまざる
  }).sort((p, q) => q.y - p.y); // 奥（上）から描いて、手前を重ねる
}

const cache = {};
export function itemCanvas(id) {
  return (cache[id] ||= DRAW[id]());
}

/* ---------- 背後の炎 ---------- */
// 応援をもらった人数 → 炎の大きさ（0 は炎なし）。もらうほど大きくなる
export const flameTier = (got) => ((got || 0) >= 6 ? 3 : (got || 0) >= 3 ? 2 : (got || 0) >= 1 ? 1 : 0);
const FLAME = ['#fff6b0', '#ffd23f', '#ff9a22', '#f25c19', '#c92a1a'];
const SIZE = [null, [44, 36], [56, 52], [68, 68]]; // 炎の幅・高さ（ドット数）

// frame 0/1 でゆらぐ。キャラの左右と頭の上に炎が立ち上がり、中央は体で隠れる形
export function flameCanvas(tier, frame = 0) {
  const [W, H] = SIZE[tier];
  const c = mk(W, H);
  const ctx = c.getContext('2d');
  const mid = (W - 1) / 2;
  for (let x = 0; x < W; x++) {
    const d = Math.abs(x - mid) / (W / 2); // 0 中央 … 1 端
    const edge = d > 0.8 ? Math.max(0, (1 - d) / 0.2) : 1; // 端はすぼめる
    const body = (0.4 + 0.5 * d) * edge; // 中央は低く、左右が高い
    // 大きな舌のうねりに、細かいゆらぎを重ねる
    const wave = 0.76 + 0.3 * Math.sin((x + frame * 4) * 0.52 + tier) + 0.1 * Math.sin((x - frame * 3) * 1.35);
    const top = Math.min(H, Math.round(H * body * Math.min(1.08, wave)));
    for (let y = 0; y < top; y++) {
      const t = y / Math.max(1, top - 1); // 0 根もと … 1 先
      const s = t * 0.8 + d * 0.45;
      ctx.fillStyle = s < 0.2 ? FLAME[0] : s < 0.4 ? FLAME[1] : s < 0.62 ? FLAME[2] : s < 0.88 ? FLAME[3] : FLAME[4];
      ctx.fillRect(x, H - 1 - y, 1, 1);
    }
  }
  // 火の粉
  ctx.fillStyle = FLAME[1];
  for (let k = 0; k < tier * 3 + 2; k++) {
    const x = (k * 17 + frame * 9 + 5) % W;
    const y = (k * 11 + frame * 7) % Math.max(6, Math.floor(H / 3));
    ctx.fillRect(x, y, 1, 2);
  }
  return c;
}
