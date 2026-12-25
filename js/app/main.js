// 筋肉モリモリジム ベータ（この端末に保存）。認証・クラウド保存は Phase 2。
// 設定・見た目は 'kmg2.demo.*'、記録は store.js（'kmg2.data.v1'）。旧版の 'kmg.*' には触れない。

import { characterCanvas, stageOf, shoulderStageFromExp, shoulderExpFor, SHOULDER_STEPS, DEFAULT_LOOK, FACES, FACE_SHAPES, POSES } from '../art/character.js';
import { itemsFor, itemCanvas, flameTier, flameCanvas, ITEM_PX, FLAME_PX } from '../art/effects.js';
import { SKINS, HAIR_COLORS, HAIR_STYLES, CLOTH_COLORS, TOPS, BOTTOMS } from '../art/palette.js';
import {
  PARTS, PART_FILTERS, EXERCISES, EQUIPMENT, METHOD_COLS, DEMO_PREVIOUS, TITLES, GROWTH_PRESETS,
  levelOf, demoMembers, agoLabel,
} from './data.js';
import { mountLogo } from './logo.js';
import * as store from './store.js';
import * as cloud from './cloud.js';
import { findNgWord, NG_MESSAGE, findContactInfo, CONTACT_MESSAGE } from './ngwords.js';
import * as I from './insights.js';
import { createFood } from './foodui.js';
import { mergeField, comma, dayKey } from './foodlogic.js';

/* ---------- 部位の色（カレンダーやメニューの印） ---------- */
const PART_COLOR = { chest: '#ef6b5b', back: '#4aa3ff', shoulder: '#f2c75c', leg: '#39d9c6', arm: '#b48cff', abs: '#ff9f43', cardio: '#9aa6b1' };

/* ---------- 状態 ---------- */
const KEY = 'kmg2.demo.state';
const DRAFT_KEY = 'kmg2.demo.draft';
const fresh = () => ({
  lookVersion: 2,
  onboarded: false,
  profile: { name: '', look: { ...DEFAULT_LOOK, stages: undefined, frame: undefined }, title: 't_first' },
  privacy: { join: false, name: false, content: false },
  demo: { growth: 'real', members: 12, failSave: false, reduceMotion: false },
  dataVersion: 3,
  recordTab: 'training',
});
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && s.profile) {
      // 見本v2: 上半身の初期ウェアをタンクトップに変更（依頼者指示）。見本データのみ一度だけ移行
      if ((s.lookVersion || 1) < 2) {
        s.profile.look.top = 'tank';
        s.lookVersion = 2;
        try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
      }
      // ベータ化: 成長は実データ表示を初期にする（一度だけ）
      if ((s.dataVersion || 1) < 3) {
        s.demo = { ...(s.demo || {}), growth: 'real', failSave: false };
        s.dataVersion = 3;
        try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
      }
      const f = fresh();
      return { ...f, ...s, privacy: { ...f.privacy, ...s.privacy }, demo: { ...f.demo, ...s.demo } };
    }
  } catch (e) {}
  return fresh();
}
let state = load();
function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    toast('この端末に保存できませんでした', true);
    return false;
  }
}

const reduceMotion = () => state.demo.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
// 成長の元データ。通常は保存した記録から計算。設定で見本の段階も表示できる
function growth() {
  const p = GROWTH_PRESETS[state.demo.growth];
  if (p) {
    const total = Object.values(p.exp).reduce((a, b) => a + b, 0) + p.days * 10;
    return { ...p, total, week: Math.min(3, p.days), preview: true };
  }
  const x = store.expSummary();
  return { name: '実データ', exp: x.exp, days: x.days, total: x.total, week: x.week, preview: false };
}
function stagesFromExp(exp) {
  const st = {};
  for (const p of PARTS) st[p.id] = p.id === 'shoulder' ? shoulderStageFromExp(exp.shoulder || 0) : stageOf(p.id, levelOf(exp[p.id] || 0).lv);
  return st;
}
const myLook = (extra = {}) => ({ ...state.profile.look, stages: stagesFromExp(growth().exp), ...extra });
const titleName = (id) => (TITLES.find((t) => t.id === id) || TITLES[0]).name;

/* ---------- DOM ---------- */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
// 子要素を入れ替える。null / false は表示しない（replaceChildren は null を文字の「null」にしてしまうため）
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
}
const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');

let toastT = 0;
function toast(msg, bad = false, action) {
  const t = $('#toast');
  fill(t, msg);
  if (action) {
    const b = h('button', { class: 'btn', style: 'min-height:32px;margin-left:10px;padding:0 10px', onclick: () => { action.fn(); t.classList.remove('show'); t.style.pointerEvents = 'none'; } }, action.label);
    t.append(b);
    t.style.pointerEvents = 'auto';
  } else t.style.pointerEvents = 'none';
  t.classList.toggle('bad', bad);
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.classList.remove('show'); t.style.pointerEvents = 'none'; }, action ? 5000 : 2800); // 消えたあとに、見えないまま下のボタンをふさがない
}

/* ---------- キャラ描画とアニメーション ---------- */
const animated = new Set();
// fit: 表示の最大CSS幅。端末の画素比に対して整数倍になる大きさに合わせる（端数倍率のにじみを避ける）
function fitSize(res, maxCss) {
  const dpr = window.devicePixelRatio || 1;
  const k = Math.max(1, Math.floor((maxCss * dpr) / res));
  return (res * k) / dpr;
}
// css: 表示の高さ（CSS px）。肩が大きい時は横に広い絵になるので、幅は絵の縦横比に合わせる
function charEl(look, kind = 'detail', { animate = true, label, fit, css, posed } = {}) {
  const c = h('canvas', { class: 'px', role: 'img', 'aria-label': label || 'キャラクター' });
  const baseH = fit ? fitSize(kind === 'gym' ? 96 : 192, fit) : css || (kind === 'gym' ? 48 : 192);
  const draw = (frame) => {
    const src = characterCanvas({ ...look, frame }, kind, { posed });
    c.width = src.width;
    c.height = src.height;
    c.style.width = (baseH * src.width) / src.height + 'px';
    c.style.height = 'auto';
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0);
  };
  draw(0);
  if (animate) animated.add({ c, draw, phase: Math.floor(Math.random() * 4) });
  return c;
}
// 応援の演出。炎は背後（もらった人数）、アイテムは足元（送った人数）。ともに24時間の数
function flameEl(got) {
  const tier = flameTier(got);
  if (!tier) return null;
  const c = h('canvas', { class: 'px', 'aria-hidden': 'true' });
  const draw = (frame) => {
    const src = flameCanvas(tier, frame);
    c.width = src.width;
    c.height = src.height;
    c.style.width = src.width * FLAME_PX + 'px';
    c.style.height = src.height * FLAME_PX + 'px';
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0);
  };
  draw(0);
  animated.add({ c, draw, phase: Math.floor(Math.random() * 4) });
  return h('span', { class: 'fx fx-flame', 'aria-hidden': 'true' }, c);
}
function itemsEl(sent) {
  const list = itemsFor(sent);
  if (!list.length) return null;
  return h('span', { class: 'fx fx-items', 'aria-hidden': 'true' }, ...list.map((it) => {
    const src = itemCanvas(it.id);
    const c = h('canvas', { class: 'px', width: src.width, height: src.height });
    c.style.width = src.width * ITEM_PX + 'px';
    c.style.height = src.height * ITEM_PX + 'px';
    c.style.left = `calc(50% + ${it.x - (src.width * ITEM_PX) / 2}px)`;
    c.style.bottom = it.y + 'px';
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(src, 0, 0);
    return c;
  }));
}
// 顔まわりを切り出したサムネイル（詳細素材の 96x96 部分をそのまま使う）
function headThumb(look) {
  const src = characterCanvas({ ...look, frame: 0 }, 'detail');
  const c = h('canvas', { class: 'px', width: 96, height: 96, 'aria-hidden': 'true' });
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, 48 + (src.width - src.height) / 2, 14, 96, 96, 0, 0, 96, 96);
  return c;
}
let tick = 0;
setInterval(() => {
  tick++;
  for (const a of animated) {
    if (!a.c.isConnected) { animated.delete(a); continue; }
    if (reduceMotion()) { if (a.last !== 0) { a.draw(0); a.last = 0; } continue; }
    const f = (tick + a.phase) % 4 < 2 ? 0 : 1;
    if (f !== a.last) { a.draw(f); a.last = f; }
  }
}, 380);

/* ---------- シート ---------- */
let sheetStack = [];
function openSheet({ title, body, foot, full = false, expandable = true, onClose, labelledBy }) {
  const prevFocus = document.activeElement;
  const root = $('#sheet-root');
  const scrim = h('div', { class: 'scrim' });
  const id = 'sh' + Math.random().toString(36).slice(2, 7);
  const expandBtn = expandable
    ? h('button', { class: 'icon-btn', 'aria-label': '全画面に広げる', onclick: () => setFull(!sheet.classList.contains('full')) },
      h('svg', {}, ))
    : null;
  if (expandBtn) expandBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" style="fill:none;stroke:currentColor;stroke-width:2.2"><path d="M6 14l6-6 6 6"/></svg>';
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': '閉じる', onclick: () => close() });
  closeBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" style="fill:none;stroke:currentColor;stroke-width:2.4"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const sheet = h('div', { class: 'sheet' + (full ? ' full' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id },
    h('div', { class: 'grip', 'aria-hidden': 'true' }),
    h('div', { class: 'sheet-head' }, h('h2', { id }, title), expandBtn, closeBtn),
    body,
    foot || null,
  );
  function setFull(v) {
    sheet.classList.toggle('full', v);
    if (expandBtn) {
      expandBtn.setAttribute('aria-label', v ? '半分に戻す' : '全画面に広げる');
      expandBtn.firstChild.style.transform = v ? 'rotate(180deg)' : '';
    }
  }
  // 入力を始めたら全高へ（キーボードで保存ボタンが隠れないように）
  sheet.addEventListener('focusin', (e) => { if (e.target.matches('input, textarea, select')) setFull(true); });
  // 下向きスワイプで閉じる・上向きで広げる（ボタンでも同じ操作が可能）
  let y0 = null;
  sheet.firstChild.nextSibling.addEventListener('touchstart', (e) => (y0 = e.touches[0].clientY), { passive: true });
  sheet.firstChild.nextSibling.addEventListener('touchend', (e) => {
    if (y0 == null) return;
    const dy = e.changedTouches[0].clientY - y0;
    if (dy < -40) setFull(true);
    else if (dy > 60) sheet.classList.contains('full') && expandable ? setFull(false) : close();
    y0 = null;
  });
  scrim.addEventListener('click', () => close());
  function close(result) {
    if (onClose && onClose(result) === false) return;
    scrim.remove();
    sheet.remove();
    sheetStack = sheetStack.filter((s) => s.close !== close);
    if (!sheetStack.length) document.body.classList.remove('sheet-open');
    if (prevFocus && prevFocus.isConnected) prevFocus.focus();
  }
  root.append(scrim, sheet);
  sheetStack.push({ close, sheet });
  document.body.classList.add('sheet-open');
  const first = sheet.querySelector('.sheet-body button, .sheet-body input, .sheet-body [tabindex]') || closeBtn;
  setTimeout(() => first.focus({ preventScroll: true }), 30);
  return { close, sheet, setFull };
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sheetStack.length) sheetStack[sheetStack.length - 1].close();
  // 簡易フォーカストラップ
  if (e.key === 'Tab' && sheetStack.length) {
    const s = sheetStack[sheetStack.length - 1].sheet;
    const f = [...s.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});
document.addEventListener('focusin', (e) => {
  if (e.target.matches('input:not([type=checkbox]):not([type=file]), textarea')) document.body.classList.add('typing');
});
document.addEventListener('focusout', () => setTimeout(() => {
  if (!document.activeElement || !document.activeElement.matches('input, textarea')) document.body.classList.remove('typing');
}, 50));
// キーボード表示中の見える高さをシートへ
if (window.visualViewport) {
  const upd = () => document.documentElement.style.setProperty('--vvh', visualViewport.height + 'px');
  visualViewport.addEventListener('resize', upd);
  upd();
}

function confirmDialog(title, message, buttons) {
  return new Promise((resolve) => {
    const body = h('div', { class: 'sheet-body' }, h('p', { style: 'margin:0' }, message));
    const foot = h('div', { class: 'sheet-foot', style: 'flex-wrap:wrap' });
    const sh = openSheet({ title, body, foot, expandable: false, onClose: (r) => resolve(r ?? null) });
    sh.sheet.style.height = 'auto';
    buttons.forEach((b) => foot.append(h('button', { class: 'btn ' + (b.primary ? 'primary' : ''), style: 'flex:1', onclick: () => sh.close(b.value) }, b.label)));
  });
}

/* ---------- ルーティング ---------- */
const routes = {
  '/onboarding': renderOnboarding,
  '/gym': renderGym,
  '/record': renderRecord,
  '/history': renderHistory,
  '/growth': renderGrowth,
  '/shokudo': () => renderGym('food'),
  '/meal': () => food.renderMeal(),
  '/meals': () => { cleanup.push(food.renderMeals()); },
  '/goal': () => food.renderGoal(),
  '/team': () => food.renderTeam(),
  '/settings': renderSettings,
  '/settings/character': renderCharacterSettings,
  '/settings/friends': renderFriends,
  '/settings/admin': renderAdmin,
  '/auth': renderAuth,
  '/auth/reset': renderPasswordReset,
};
// 上のタブ（ジム／食堂）。同じ役割の画面どうしを行き来する。#/team（みんなの1週間）は、来た側の色のまま
const PAIR = { '/gym': '/shokudo', '/record': '/meal', '/history': '/meals', '/growth': '/goal' };
const FOOD_PATHS = Object.values(PAIR);
let lens = 'gym';
function drawLens(path) {
  const main = !!PAIR[path] || FOOD_PATHS.includes(path) || path === '/team';
  if (path !== '/team') lens = FOOD_PATHS.includes(path) ? 'food' : 'gym';
  const eat = lens === 'food';
  $('#app').classList.toggle('shokudo', eat && main);
  $('#lens').hidden = !main || !food.S.on;
  $('#nav-team').hidden = !food.S.on;
  $('#nav').hidden = $('#nav').hidden || (eat && main);
  $('#nav-food').hidden = !(eat && main);
  const [a, b] = $('#lens').querySelectorAll('a');
  a.href = '#' + (eat ? Object.keys(PAIR).find((k) => PAIR[k] === path) || '/gym' : PAIR[path] ? path : '/gym');
  b.href = '#' + (eat ? (FOOD_PATHS.includes(path) ? path : '/shokudo') : PAIR[path] || '/shokudo');
  (eat ? b : a).setAttribute('aria-current', 'page');
  (eat ? a : b).removeAttribute('aria-current');
  drawLensBadge();
}
function drawLensBadge() {
  const n = food.me()?.unread || 0, el = $('#lens-new');
  el.hidden = !n;
  el.textContent = String(n);
}
let cleanup = [];
// 友達の紹介リンク（#/invite/コード）。どのタイミングで踏んでも（未ログイン・新規登録の確認メール後も）
// 忘れないように、いったんこの端末に預けておく。ログインが済んだら maybeAcceptInvite() が消費する
const INVITE_KEY = 'kmg2.pendingInvite';
function route() {
  let path = location.hash.replace(/^#/, '') || '/gym';
  const invite = path.match(/^\/invite\/([a-z0-9]+)$/i);
  if (invite) {
    try { localStorage.setItem(INVITE_KEY, invite[1]); } catch (e) {}
    location.hash = '#/gym'; // hashchange で route() がもう一度呼ばれる
    return;
  }
  const needLogin = cloud.enabled && !cloud.user(); // 記録はクラウドに保存する。ログインなしでは使わない
  if (needLogin && !path.startsWith('/auth')) path = '/auth';
  else if (!needLogin && path === '/auth') path = '/gym';
  else if (!path.startsWith('/auth') && !state.onboarded && path !== '/onboarding') path = '/onboarding';
  if (!routes[path] || ((FOOD_PATHS.includes(path) || path === '/team') && (!cloud.user() || !food.S.on))) path = '/gym';
  cleanup.forEach((f) => f());
  cleanup = [];
  sheetStack.slice().forEach((s) => s.close());
  const onb = path === '/onboarding' || path.startsWith('/auth');
  $('#top').hidden = onb;
  $('#nav').hidden = onb;
  const tab = path.split('/')[1];
  document.querySelectorAll('.nav a').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const sub = path.startsWith('/settings');
  $('#btn-back').hidden = !sub;
  $('#btn-settings').hidden = sub;
  drawLens(path);
  $('#recruit-pill').hidden = !((path === '/gym' || path === '/shokudo') && cloud.enabled && !!cloud.user());
  const tt = $('#top-title');
  const subTitle = path === '/settings' ? '設定' : path === '/settings/character' ? 'キャラクター設定' : path === '/settings/friends' ? '仲間' : path === '/settings/admin' ? '運営メニュー' : null;
  tt.classList.remove('has-logo');
  tt.querySelector('canvas')?.remove();
  const eatLogo = $('#app').classList.contains('shokudo');
  const name = eatLogo ? '筋肉もりもり食堂' : '筋肉モリモリジム';
  fill(tt, h('span', { class: 'logo-text' }, subTitle || name));
  if (!subTitle) mountLogo(tt, { heightCss: 32, text: name, warm: eatLogo });
  fill(view);
  routes[path]();
  view.scrollTop = 0;
  window.scrollTo(0, 0);
  maybeAcceptInvite();
}
// 預けておいた紹介コードがあり、ログイン済みなら友達になる（自動。驚かせないので失敗しても黙って片付ける）
let acceptingInvite = false;
async function maybeAcceptInvite() {
  if (acceptingInvite || !cloud.enabled || !cloud.user()) return;
  let code;
  try { code = localStorage.getItem(INVITE_KEY); } catch (e) { code = null; }
  if (!code) return;
  acceptingInvite = true;
  try {
    const name = await cloud.acceptInvite(code);
    try { localStorage.removeItem(INVITE_KEY); } catch (e) {}
    toast(`${name || 'トレーニー'}さんと仲間になりました`);
  } catch (e) {
    if (!e.missing) { try { localStorage.removeItem(INVITE_KEY); } catch (err) {} }
  } finally {
    acceptingInvite = false;
  }
}
window.addEventListener('hashchange', route);
$('#btn-settings').addEventListener('click', () => (location.hash = '#/settings'));
$('#btn-back').addEventListener('click', () => (location.hash = location.hash.startsWith('#/settings/') ? '#/settings' : '#/gym'));

/* ============================================================
 * 初期設定
 * ============================================================ */
function renderOnboarding() {
  let step = 0;
  const draft = { name: state.profile.name, look: { ...state.profile.look }, privacy: { ...state.privacy } };
  const wrap = h('div', { class: 'onb' });
  view.append(wrap);
  const STEPS = 4;
  function draw() {
    fill(wrap);
    window.scrollTo(0, 0);
    if (step === 0) wrap.append(heroBlock());
    const body = h('div', { class: 'pad stack' });
    body.append(h('div', { class: 'onb-steps', 'aria-label': `全${STEPS}ステップ中 ${step + 1}` }, ...Array.from({ length: STEPS }, (_, i) => h('i', { class: i <= step ? 'on' : '' }))));
    const next = h('button', { class: 'btn primary lg', style: 'flex:2' }, step === STEPS - 1 ? 'はじめる' : '次へ');
    const back = step > 0 ? h('button', { class: 'btn lg', style: 'flex:1', onclick: () => { step--; draw(); } }, '戻る') : null;
    if (step === 0) {
      const err = h('div', { class: 'err', 'aria-live': 'polite' });
      const inp = h('input', { class: 'in', id: 'onb-name', maxlength: 16, autocomplete: 'nickname', value: draft.name, placeholder: '例: ケイタ' });
      body.append(
        h('p', { class: 'muted', style: 'margin:0' }, '記録すると、ドット絵の自分が少しずつ育つ筋トレメモです。'),
        h('label', { class: 'field', for: 'onb-name' }, h('span', {}, '表示名（1〜16文字・実名でなくてOK）'), inp),
        err,
      );
      next.onclick = () => {
        const v = inp.value.trim();
        if (!v || [...v].length > 16) { err.textContent = '表示名を1〜16文字で入力してください'; inp.focus(); return; }
        if (findNgWord(v)) { err.textContent = NG_MESSAGE; inp.focus(); return; }
        draft.name = v; step++; draw();
      };
    } else if (step === 1) {
      body.append(h('h2', { class: 'sec' }, 'キャラクタータイプ', h('small', {}, 'アバターの選択です')));
      const pick = h('div', { class: 'type-pick', role: 'group', 'aria-label': 'キャラクタータイプ' });
      for (const [t, name] of [['male', '男性'], ['female', '女性']]) {
        const look = draft.look.type === t ? draft.look : { ...draft.look, ...typeDefaults(t), type: t };
        pick.append(h('button', { 'aria-pressed': String(draft.look.type === t), onclick: () => { if (draft.look.type !== t) Object.assign(draft.look, typeDefaults(t), { type: t }); draw(); } }, charEl(look, 'detail', { label: name, fit: 150 }), name));
      }
      body.append(pick, h('p', { class: 'muted small', style: 'margin:0' }, 'あとから「設定 > キャラクター設定」で変更できます。記録やEXPは変わりません。'));
      next.onclick = () => { step++; draw(); };
    } else if (step === 2) {
      body.append(h('h2', { class: 'sec' }, '見た目', h('small', {}, 'あとから着せ替えで変更できます')));
      const d = dressPanel(draft.look, () => {}, { titles: false });
      body.append(d);
      next.onclick = () => { step++; draw(); };
    } else {
      body.append(
        h('h2', { class: 'sec' }, '共有ジムへの公開'),
        h('p', { class: 'muted small', style: 'margin:0' }, '初期は非公開です。参加しなくても記録はすべて使えます。体重・カロリーは公開されません。'),
        privacyToggles(draft.privacy),
      );
      next.onclick = () => {
        state.profile.name = draft.name;
        state.profile.look = draft.look;
        state.privacy = draft.privacy;
        state.onboarded = true;
        state.onboardedAt = state.onboardedAt || new Date().toISOString();
        persist();
        store.profileChanged();
        location.hash = '#/gym';
      };
    }
    wrap.append(body, h('div', { class: 'onb-foot' }, back, next));
  }
  draw();
}
// 初期設定でタイプを選んだ時の初期外見（以後のタイプ変更では外見を保持する）
function typeDefaults(t) {
  return t === 'female'
    ? { hairStyle: 'pony', hairColor: 'brown', skin: 'skin1', top: 'tank', topColor: 'teal', bottom: 'pants', bottomColor: 'black' }
    : { hairStyle: 'short', hairColor: 'darkbrown', skin: 'skin2', top: 'tank', topColor: 'black', bottom: 'shorts', bottomColor: 'charcoal' };
}
function privacyToggles(p, onChange = () => {}) {
  const box = h('div', { class: 'card', style: 'padding:4px 14px' });
  const rows = [
    ['join', 'ジムに参加する', 'キャラ・称号・記録時刻を直近24時間表示'],
    ['name', '名前を出す', 'オフの時は「トレーニー」と表示'],
    ['content', 'トレーニング内容を出す', '種目とセットの要約。オフの時は「内容は非公開」'],
  ];
  const inputs = {};
  rows.forEach(([k, label, note]) => {
    const id = 'pv-' + k;
    const inp = h('input', { type: 'checkbox', id, role: 'switch' });
    inp.checked = !!p[k];
    inp.addEventListener('change', () => { p[k] = inp.checked; sync(); onChange(); });
    inputs[k] = inp;
    box.append(h('label', { class: 'toggle', for: id }, h('span', {}, label, h('br'), h('small', { class: 'muted' }, note)), inp));
  });
  function sync() {
    inputs.name.disabled = !p.join;
    inputs.content.disabled = !p.join;
  }
  sync();
  return box;
}

/* ============================================================
 * ジム
 * ============================================================ */
// ジムの立ち位置（背景画像に対する%。足元の位置）。背景の器具にキャラがかからない床だけを使う。
// 点は tools/gym-layout.mjs で作り、少人数でも見える所に散らばる順に並べた
const SLOTS = [[48, 59.2], [79.3, 46.7], [34.1, 46.1], [66.1, 66.6], [33, 67.4], [48.5, 48.9], [62.8, 54.9], [33.7, 56], [49.3, 69.4],
  [39.6, 86.9], [59.5, 84.7], [91.1, 81.4], [58.2, 95], [40.8, 97], [92, 92.9], [6.6, 87.7], [7.3, 98.5]];
const PER_PAGE = SLOTS.length; // 1画面の人数。超えた分は次のページ
const posOf = (i) => SLOTS[i];
// 壁の文言（依頼者指定）。どれも9文字で、縦書き3文字×3列にきれいに収まる
const POSTERS = ['こつこつひたむきに', 'あの頃を取り戻そう', 'あなたは出来る必ず'];
const POSTER_X = [31.3, 44.2, 57.1]; // 背景のポスター枠の位置（画像の幅に対する%）
// 壁のポスター1枚。3文字ずつ改行して、縦書き3文字×3列の正方形に収める
const posterEl = (text, x) => {
  const sp = h('span', {});
  (text.match(/.{1,3}/gu) || [text]).forEach((t, k) => { if (k) sp.append(h('br')); sp.append(t); });
  return h('div', { class: 'poster', style: `left:${x}%` }, sp);
};
// ログイン・初期設定の上に出すジムの絵（壁のポスターと、トレーニング中の2人）
function heroBlock() {
  const title = h('h1', {}, h('span', { class: 'logo-text' }, '筋肉モリモリジム'));
  setTimeout(() => mountLogo(title, { heightCss: 44 }), 0);
  const trainee = (type, pose, label) => charEl(
    { ...DEFAULT_LOOK, ...typeDefaults(type), type, pose, stages: { chest: 1, back: 1, shoulder: 6, arm: 1.2, leg: 1, abs: 1 } },
    'gym', { label, css: 96 });
  return h('div', { class: 'onb-hero' },
    h('div', { class: 'hero-wall' }, ...POSTER_X.map((x, i) => posterEl(POSTERS[i], x))),
    trainee('male', 'squat', 'バーベルを担ぐ男性キャラクター'),
    trainee('female', 'curl', 'ダンベルを持つ女性キャラクター'),
    title);
}

// 他人から届いた見た目は信用せず、知っている項目・範囲だけ使う
function safeLook(l) {
  const o = l && typeof l === 'object' ? l : {};
  const pick = (v, list, def) => (list.some((x) => x.id === v) ? v : def);
  const num = (v, max) => Math.max(0, Math.min(max, Number(v) || 0));
  const st = o.stages || {};
  return {
    type: o.type === 'female' ? 'female' : 'male',
    hairStyle: pick(o.hairStyle, HAIR_STYLES, 'short'),
    hairColor: pick(o.hairColor, HAIR_COLORS, 'darkbrown'),
    skin: pick(o.skin, SKINS, 'skin2'),
    top: pick(o.top, TOPS, 'tank'),
    topColor: pick(o.topColor, CLOTH_COLORS, 'black'),
    bottom: pick(o.bottom, BOTTOMS, 'shorts'),
    bottomColor: pick(o.bottomColor, CLOTH_COLORS, 'charcoal'),
    face: pick(o.face, FACES, 'smile'),
    wristband: !!o.wristband,
    stages: { chest: num(st.chest, 2), back: num(st.back, 2), shoulder: Math.round(num(st.shoulder, 60)), arm: num(st.arm, 2), leg: num(st.leg, 2), abs: num(st.abs, 2) },
  };
}
// ジムでのポーズ。その人が直近に鍛えた部位から決める（内容が非公開の人は立ち姿）
const POSE_BY_PART = { 胸: 'press', 背中: 'row', 肩: 'raise', 脚: 'squat', 腕: 'curl', 腹: 'stretch', 有酸素: 'run' };
function poseOf(m) {
  if (m.pose) return m.pose;
  const part = m.menu && m.menu.length ? m.menu[0][0] : null;
  return POSE_BY_PART[part] || 'stand';
}

function bodyTags(look) {
  const st = (look && look.stages) || {};
  const sh = Math.round(st.shoulder || 0);
  const tags = [`肩幅 ${sh}/${SHOULDER_STEPS}`];
  const t = TITLES.filter((x) => x.shoulder != null && sh >= x.shoulder).pop();
  if (t && sh >= 9) tags.push(t.name);
  const big = ['chest', 'back', 'arm', 'leg'].filter((k) => (st[k] || 0) >= 1.6).length;
  if (big >= 2) tags.push('ムキムキ');
  return h('div', { style: 'display:flex;gap:4px;flex-wrap:wrap;margin-top:6px' }, ...tags.map((t, i) => h('span', { class: 'pill' + (i ? ' reward' : '') }, t)));
}
// 同じ種目を1日に何回かに分けてやった時は、1行にまとめてセットをつなげる
const mergeEntries = (entries) => {
  const byEx = new Map();
  for (const en of Array.isArray(entries) ? entries : []) {
    const sets = Array.isArray(en.sets) ? en.sets : [];
    const prev = byEx.get(en.exId);
    if (prev) prev.sets = prev.sets.concat(sets);
    else byEx.set(en.exId, { ...en, sets: sets.slice() });
  }
  return [...byEx.values()];
};
const menuOf = (entries) => mergeEntries(entries).map((en) => {
  const ex = store.exById(en.exId, en);
  return ex ? [PART_FILTERS.find((q) => q.id === ex.part).name, ex.name, setsSummary(ex, en.sets)] : null;
}).filter(Boolean);

// 応援メッセージ。よく使う言い方はタップで入る
const CHEER_PRESETS = ['ナイスセット！', '今日もお疲れさま', 'その調子！', 'がんばってるね', '刺激もらいました', 'また明日も一緒に'];
const CHEER_MAX = 50;
const cheerError = (t) => (findNgWord(t) ? NG_MESSAGE : findContactInfo(t) ? CONTACT_MESSAGE : '');

// 相手へ応援を送るシート。送れたら true
function openCheerSheet(m) {
  return new Promise((done) => {
    let sent = false;
    const text = h('textarea', { class: 'in', id: 'ch-text', rows: 2, maxlength: CHEER_MAX, placeholder: '例: 今日も頑張ってるね、ナイス' });
    const cnt = h('span', { class: 'muted small' }, `0/${CHEER_MAX}`);
    const err = h('p', { class: 'err', role: 'alert', style: 'margin:0' });
    const check = () => {
      cnt.textContent = `${[...text.value].length}/${CHEER_MAX}`;
      err.textContent = cheerError(text.value);
    };
    text.addEventListener('input', check);
    const chips = h('div', { class: 'chips', style: 'flex-wrap:wrap' },
      ...CHEER_PRESETS.map((p) => h('button', { type: 'button', onclick: () => { text.value = p; check(); text.focus(); } }, p)));
    const secret = h('input', { type: 'checkbox', id: 'ch-secret', role: 'switch' });
    const where = h('p', { class: 'small muted', style: 'margin:0' });
    const showWhere = () => {
      where.textContent = secret.checked
        ? '相手にだけ届きます（他の人には見えません）。足元のごほうびはもらえます。'
        : 'この応援は、相手のキャラをタップした画面で、他の人にも24時間見えます。送り主の名前は、あなたの「名前を出す」設定に従います。';
    };
    secret.addEventListener('change', showWhere);
    showWhere();
    const body = h('div', { class: 'sheet-body stack' },
      h('p', { class: 'small muted', style: 'margin:0' }, `${m.nameVisible ? m.name : 'トレーニー'} さんに送ります。`),
      chips,
      h('label', { class: 'field', for: 'ch-text' }, h('span', {}, `メッセージ（${CHEER_MAX}文字まで）`), text),
      h('div', { style: 'display:flex;justify-content:space-between' },
        h('span', { class: 'small muted' }, 'リンク・連絡先は送れません'), cnt),
      h('label', { class: 'toggle', for: 'ch-secret' }, h('span', {}, 'ひみつにする', h('br'), h('small', { class: 'muted' }, '相手にだけ届く')), secret),
      where,
      err);
    const foot = h('div', { class: 'sheet-foot' });
    const sh = openSheet({ title: '応援を送る', body, foot, expandable: false, onClose: () => done(sent) });
    sh.sheet.style.height = 'auto';
    const send = h('button', { class: 'btn primary', style: 'flex:2' }, '送る');
    send.onclick = async () => {
      const t = text.value.trim();
      if (!t) { err.textContent = 'メッセージを入力してください'; return; }
      const bad = cheerError(t);
      if (bad) { err.textContent = bad; return; }
      send.disabled = true;
      try {
        await cloud.sendCheer(m.id, t, secret.checked);
        sent = true;
        sh.close();
        toast('応援を送りました');
      } catch (e) { err.textContent = e.message; send.disabled = false; }
    };
    foot.append(h('button', { class: 'btn', style: 'flex:1', onclick: () => sh.close() }, 'やめる'), send);
    setTimeout(() => text.focus(), 50);
  });
}

// ジムと食堂を行き来した時、読み直しを待たずに同じ人を同じ場所へ出すための控え
let field = { uid: null, gym: [], at: 0 };
let fieldApi = null; // 表示中のジム・食堂（食事のコメントが届いた時に更新する）
let livePane = null; // 開いている食事のシート。裏で読み直した時に描き直す
let openMine = false; // 次に食堂を開いた時、自分の食事を開く
const partShort = (name) => (name === '有酸素' ? '走' : String(name || '').slice(0, 1));
function renderGym(side0 = 'gym') {
  const eat = side0 === 'food';
  const cloudMode = cloud.enabled && !!cloud.user();
  const warm = cloudMode && field.uid === cloud.user().id && Date.now() - field.at < 10 * 60e3;
  let members = warm ? mergeField(field.gym, food.S.rows) : [];
  let loading = cloudMode && !warm;
  let loadError = '';
  let mine = null;
  if (!cloudMode) {
    // ログインなし: 見本（架空）の人と、この端末の自分
    members = demoMembers(state.demo.members);
    mine = store.listWorkouts().filter((w) => Date.now() - w.createdAt < 24 * 3600e3 && w.date >= store.ymd(new Date(Date.now() - 86400e3)))
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (state.privacy.join && mine) {
      members.unshift({
        id: 'me', me: true, name: state.profile.name, nameVisible: state.privacy.name, contentVisible: state.privacy.content,
        title: titleName(state.profile.title), recordedMinAgo: Math.floor((Date.now() - mine.createdAt) / 60000),
        comment: store.commentAlive(mine) ? mine.comment : null,
        menu: menuOf(store.entriesOfDay(mine.date)), nice: 0, look: myLook(),
      });
    }
  }
  let page = 0;
  const pages = () => Math.max(1, Math.ceil(members.length / PER_PAGE));
  let selected = null;

  const countEl = h('strong', {}, String(members.length));
  // もらった応援（サーバーに関数がまだ無い時は黙って隠す）
  let cheers = [];
  let cheersOff = false;
  const unread = () => cheers.filter((c) => !c.read_at).length;
  const cheerBtn = h('button', { class: 'cheer-badge', hidden: true, onclick: () => openCheers() });
  const drawCheerBtn = () => {
    const n = unread();
    cheerBtn.hidden = !cheers.length;
    fill(cheerBtn, '応援 ', h('b', {}, String(cheers.length)), n ? h('i', {}, String(n)) : null);
  };
  let seenCheerIds = null; // 最初の読み込みでは通知しない（開いた時に古い分で鳴らさないため）
  let cheerLoadSeq = 0; // 複数の読み込みが重なった時、後から返ってきた「古い結果」で上書きしないための通し番号
  async function loadCheers() {
    if (cheersOff || !cloudMode) return;
    const seq = ++cheerLoadSeq;
    try {
      const next = (await cloud.myCheers()) || [];
      if (seq !== cheerLoadSeq) return; // この間に、もっと新しい読み込みが先に終わっていた
      if (seenCheerIds) {
        const fresh = next.filter((c) => !seenCheerIds.has(c.id) && !c.read_at);
        // 新しく届いた応援: その場で知らせる（炎は次の更新で背後に上がる）
        if (fresh.length) toast(`応援が届きました: ${fresh[0].text}`, false, { label: '見る', fn: () => openCheers() });
      }
      seenCheerIds = new Set(next.map((c) => c.id));
      cheers = next;
    } catch (e) { if (e.missing) cheersOff = true; }
    drawCheerBtn();
  }
  // 食堂: 今日どれだけ食べたか（自分だけに見える）。押すと下の内訳へ
  const mineBtn = h('button', { class: 'cheer-badge', hidden: true, onclick: () => mineBox.scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' }) });
  const head = h('div', { class: 'gym-head' },
    h('b', {}, eat ? '今日の食堂' : '今日のジム'),
    h('span', { class: 'count' }, eat ? '24時間で ' : '直近24時間・公開中 ', countEl, ' 人'),
    eat ? mineBtn : cheerBtn);
  // 食堂がある時は、見出しの行をなくして、細いタブの行に人数と札をまとめる（ステージを広く使う）
  function placeHead() {
    head.hidden = food.S.on;
    const chip = eat ? mineBtn : cheerBtn;
    if (food.S.on) { if (chip.parentNode !== $('#lens-side')) fill($('#lens-side'), chip); } else if (chip.parentNode !== head) head.append(chip);
    $('#lens-gym').textContent = loading ? '' : `${members.filter((m) => m.gym !== false).length}人`;
    $('#lens-eat').textContent = loading || !food.S.loaded ? '' : `${members.filter((m) => m.meals?.length).length}人`;
  }
  const askBox = h('div', {}); // 届いた仲間の申請
  const stage = h('div', { class: 'gym-stage' + (eat ? ' eat' : '') });
  const sign = eat ? [h('div', { class: 'warm' }), h('div', { class: 'noren', 'aria-hidden': 'true' }, ...'筋肉もりもり食堂'.split('').map((c) => h('span', {}, c)))] : [];
  const info = h('div', { class: 'gym-info' });
  const note = h('p', { class: 'muted small', style: 'padding:0 16px;margin:0' });
  const mineBox = h('div', { class: 'pad', style: 'padding-top:0' }); // 食堂: 今日の合計（自分だけに見える）
  const cta = eat ? h('div', { class: 'gym-cta' }, h('a', { class: 'btn primary lg block', href: '#/meal' }, '食事を記録')) : h('div', { class: 'gym-cta', style: 'display:flex;gap:8px' },
    h('button', { class: 'btn lg', style: 'flex:1', onclick: () => openCommentSheet() }, 'ひとこと'),
    h('button', { class: 'btn primary lg', style: 'flex:2.4', onclick: () => goRecord() }, 'トレーニングを記録'));
  view.append(head, askBox, stage, info, eat ? mineBox : note, cta);

  let bubbleTimer = 0;
  let bag = [];
  let shown = [];
  function pageMembers() { return members.slice(page * PER_PAGE, (page + 1) * PER_PAGE); }

  let myGoal = null;
  function drawMine() {
    mineBtn.hidden = !food.S.joined;
    if (!food.S.joined) { fill(mineBox); return; }
    const t = dayKey(Date.now());
    const list = (food.me()?.meals || []).filter((m) => !m.gone && dayKey(m.eaten_at) === t);
    fill(mineBox, food.todayCard(list, myGoal));
    fill(mineBtn, '自分 ', h('b', {}, comma(list.reduce((a, m) => a + (m.kcal || 0), 0))), myGoal?.k ? ` / ${comma(myGoal.k)}` : ' kcal');
  }
  if (eat) food.goal().then((g) => { myGoal = g; drawMine(); }).catch(() => {});
  // 主役にする記録がある人（ジム=トレーニング、食堂=食事）。無い人も同じ場所に、うすく残る
  const active = (m) => (eat ? m.meals?.length > 0 : m.gym !== false);
  const sayOf = (m) => (eat ? (m.meals?.length ? `${m.meals[0].name || '食事を記録'}${m.meals[0].kcal == null ? '' : ` ${comma(m.meals[0].kcal)}kcal`}` : null) : m.comment);
  function badgeEl(m, x) {
    if (!food.S.on || !active(m)) return null;
    const cls = 'mark' + (x > 75 ? ' right' : '');
    if (eat) return h('span', { class: cls }, food.thumb(m.meals[0]), m.meals.length > 1 ? h('i', { class: 'n' }, String(m.meals.length)) : null);
    return m.contentVisible && m.menu.length ? h('span', { class: cls }, h('i', { class: 'th' }, partShort(m.menu[0][0]))) : null;
  }

  function drawNote() {
    if (eat) { drawMine(); return; }
    const meShown = members.some((m) => m.me);
    note.textContent = !state.privacy.join
      ? 'あなたは非公開です（ジムには表示されません）。設定の公開設定で変更できます。'
      : !meShown ? '記録を保存すると、24時間あなたがジムに表示されます。' : '';
    if (!cloudMode) note.textContent += ' ほかの人は見本（架空）です。ログインすると本物の共有ジムになります。';
  }
  function drawStage() {
    countEl.textContent = loading ? '…' : String(members.filter(active).length);
    placeHead();
    fill(askBox, cloudMode && food.S.on ? food.askCard((ok) => { drawStage(); if (ok) refresh(); }) : null);
    if (page >= pages()) page = pages() - 1;
    fill(stage, ...sign);
    if (eat) cta.hidden = !food.joinedOrLoading(); // 案内の「食堂に入る」に重ねない
    // ポスター（読めるテキストとして配置）
    POSTER_X.forEach((x, i) => stage.append(posterEl(POSTERS[i], x)));
    const list = pageMembers();
    if (loading) stage.append(h('div', { class: 'empty gym-empty' }, h('b', {}, '読み込み中…')));
    else if (loadError) stage.append(h('div', { class: 'empty gym-empty' }, h('b', {}, '読み込めませんでした'), loadError, h('br'), h('button', { class: 'btn', style: 'margin-top:8px', onclick: refresh }, 'もう一度')));
    else if (eat && !food.joinedOrLoading()) stage.append(food.welcome(refresh));
    else if (!list.length) stage.append(h('div', { class: 'empty gym-empty' }, h('b', {}, 'まだ誰もいません'), eat ? '食事を記録すると、24時間ここに表示されます。' : '記録を保存して公開すると、ここに表示されます。'));
    // 奥（上）の人から置き、手前の人が前に重なるようにする
    list.map((m, i) => [m, posOf(i)]).sort((a, b) => a[1][1] - b[1][1]).forEach(([m, [x, y]]) => {
      const label = `${m.nameVisible ? m.name : 'トレーニー'}、${m.title}、${eat ? `食事${m.meals?.length || 0}` : m.gym === false ? 'トレーニングはまだ' : agoLabel(m.recordedMinAgo)}${m.isFriend ? '、仲間' : ''}`;
      const b = h('button', { class: 'slot' + (m.me ? ' me' : '') + (m.isFriend ? ' friend' : '') + (active(m) ? '' : ' off') + (m.gym && m.meals.length ? ' both' : ''), style: `left:${x}%;top:${y}%`, 'aria-pressed': String(selected === m.id), 'aria-label': label, onclick: () => { selected = m.id; drawStage(); openMember(m); } },
        eat ? null : flameEl(m.cheersGot), charEl({ ...m.look, pose: poseOf(m) }, 'gym', { label }), eat ? null : itemsEl(m.cheersSent), badgeEl(m, x), cheerTag(m, x));
      stage.append(b);
    });
    drawBubbles();
    fill(info, 
      h('span', {}, food.S.on ? '24時間以内に記録した人が、ここに立ちます' : reduceMotion() ? '吹き出しは手動で切替' : '吹き出しは20秒ごとに交代'),
      reduceMotion() && candidates().length > 3 ? h('button', { class: 'btn', style: 'min-height:36px', onclick: () => { rotate(); } }, '次の吹き出し') : null,
      pages() > 1 ? h('div', { class: 'pager' },
        h('button', { class: 'btn', 'aria-label': '前のページ', disabled: page === 0, onclick: () => { page--; bag = []; rotate(); drawStage(); } }, '‹'),
        h('span', {}, `${page + 1} / ${pages()}`),
        h('button', { class: 'btn', 'aria-label': '次のページ', disabled: page === pages() - 1, onclick: () => { page++; bag = []; rotate(); drawStage(); } }, '›')) : null,
    );
    drawNote();
  }
  // 「応援が来ている」札。自分は未読があれば強調。人数は出さない（もらった数の差を見せない）
  function cheerTag(m, x) {
    if (eat) {
      const c = m.me ? food.me()?.unread || 0 : 0;
      return c ? h('span', { class: 'cheer-tag new' + (reduceMotion() ? '' : ' bob') + (x > 75 ? ' left' : '') }, `コメント ${c}`) : null;
    }
    const n = m.me ? unread() : 0;
    const got = m.cheersGot | 0;
    if (!n && !got) return null;
    return h('span', { class: 'cheer-tag' + (n ? ' new' : '') + (n && !reduceMotion() ? ' bob' : '') + (x > 75 ? ' left' : '') },
      n ? `応援が来た！${n}` : '頑張れー！');
  }
  const candidates = () => pageMembers().filter(sayOf);
  // 同時に3人まで（依頼者指示）。吹き出し同士が重ならない位置の人だけを組み合わせる。
  // シャッフルバッグで順番に回し、直前に出た人は続けない
  const MAX_BUBBLES = 3;
  const idxOf = (id) => pageMembers().findIndex((m) => m.id === id);
  const apart = (a, b) => {
    const [ax, ay] = posOf(idxOf(a)), [bx, by] = posOf(idxOf(b));
    return Math.abs(ax - bx) >= 36 || Math.abs(ay - by) >= 10;
  };
  function rotate() {
    const ids = candidates().map((m) => m.id);
    const next = [];
    const meC = candidates().find((m) => m.me);
    if (showMyBubble && meC) {
      next.push(meC.id);
      bag = bag.filter((x) => x !== meC.id);
      if (!loading) showMyBubble = false;
    }
    for (const pool of [() => bag, () => ids.filter((id) => !shown.includes(id)), () => ids]) {
      if (!bag.length) bag = ids.slice().sort(() => Math.random() - 0.5);
      for (const id of pool().slice()) {
        if (next.length >= MAX_BUBBLES) break;
        if (next.includes(id) || (shown.includes(id) && ids.length > MAX_BUBBLES)) continue;
        if (next.every((o) => apart(o, id))) {
          next.push(id);
          bag = bag.filter((x) => x !== id);
        }
      }
      if (next.length >= Math.min(MAX_BUBBLES, ids.length)) break;
    }
    shown = next;
    drawBubbles();
  }
  function drawBubbles() {
    stage.querySelectorAll('.bubble, .bubble-tail').forEach((e) => e.remove());
    const list = pageMembers();
    shown.forEach((id) => {
      const i = list.findIndex((m) => m.id === id);
      if (i < 0 || !sayOf(list[i])) return;
      const [x, y] = posOf(i);
      const top = `calc(${y}% - 52px)`;
      stage.append(h('div', { class: 'bubble-tail', style: `left:${x}%;top:${top}` }));
      // 利用者の入力は textContent で入れる（HTMLとして実行しない）
      stage.append(h('div', { class: 'bubble', style: `left:clamp(70px, ${x}%, calc(100% - 70px));top:calc(${top} - 2px)` }, sayOf(list[i])));
    });
  }
  function schedule() {
    clearInterval(bubbleTimer);
    if (reduceMotion()) return;
    bubbleTimer = setInterval(() => {
      if (document.hidden || sheetStack.length) return; // 操作中・非表示中は止める
      rotate();
    }, 20000);
  }

  // 本物の共有ジム: 表示中だけ45秒ごとに更新（常時接続はしない）
  const localMine = () => store.listWorkouts().filter((w) => Date.now() - w.createdAt < 24 * 3600e3 && w.date >= store.ymd(new Date(Date.now() - 86400e3)))
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  async function refresh() {
    if (!cloudMode) return;
    const asked = new Set(food.S.sent); // 前から申請中だった人
    const eats = food.load(); // 食事は並行して読む。ジムの表示は待たせない
    try {
      const rows = await cloud.gymNow();
      if (!eat) await loadCheers(); // 「応援が来た」の札を一緒に出す
      const lm = localMine();
      const people = rows.map((r) => ({
        id: r.workout_id, me: r.is_me, name: r.display_name, nameVisible: true, contentVisible: r.entries != null,
        title: titleName(r.title_id), recordedMinAgo: Math.max(0, Math.floor((Date.now() - Date.parse(r.recorded_at)) / 60000)),
        comment: r.is_me && lm ? (store.commentAlive(lm) ? lm.comment : null) : r.comment ? String(r.comment).slice(0, 40) : null,
        // 自分の分は、まだサーバーに届いていない記録も含めてこの端末の1日分を出す
        menu: r.entries ? menuOf(r.is_me && lm ? store.entriesOfDay(lm.date) : r.entries) : [], nice: r.nice_count, niced: r.niced,
        cheersSent: r.cheers_sent | 0, cheersGot: r.cheers_got | 0, isFriend: !!r.is_friend,
        look: r.is_me ? myLook() : safeLook(r.look),
      }));
      // サーバーにまだ届いていない自分の記録も、この端末では表示する
      if (!people.some((m) => m.me) && state.privacy.join && lm) {
        people.push({ id: 'me', me: true, name: state.profile.name, nameVisible: true, contentVisible: true, title: titleName(state.profile.title),
          recordedMinAgo: Math.max(0, Math.floor((Date.now() - lm.createdAt) / 60000)), comment: store.commentAlive(lm) ? lm.comment : null, menu: menuOf(store.entriesOfDay(lm.date)), nice: 0, look: myLook() });
      }
      // 自分を先頭に（ページ1に必ず入れる）
      people.sort((a, b) => (b.me ? 1 : 0) - (a.me ? 1 : 0));
      field = { uid: cloud.user()?.id, gym: people, at: Date.now() };
      members = mergeField(people, food.S.rows);
      loadError = '';
    } catch (e) {
      loadError = e.message;
    }
    const show = () => {
      if (!stage.isConnected) return;
      loading = false;
      if (showMyBubble || !members.some((m) => shown.includes(m.id))) rotate();
      if (!sheetStack.length) drawStage();
      else livePane?.draw();
    };
    if (!eat) show();
    await eats;
    if (loadError || !stage.isConnected) { show(); return; }
    members = mergeField(field.gym, food.S.rows);
    const joined = members.find((m) => asked.has(m.id) && m.isFriend);
    if (joined) { food.S.sent.delete(joined.id); toast(`${joined.name}さんと仲間になりました`); }
    show();
    if (eat && openMine && members.some((m) => m.me)) { openMine = false; openMember(members.find((m) => m.me)); }
  }
  rotate();
  drawStage();
  schedule();
  if (cloudMode) {
    refresh();
    const iv = setInterval(() => { if (!document.hidden && !sheetStack.length) refresh(); }, 45000);
    cleanup.push(() => clearInterval(iv));
  }
  cleanup.push(() => clearInterval(bubbleTimer));
  fieldApi = { refresh, eat };
  cleanup.push(() => { fieldApi = null; fill($('#lens-side')); });

  // もらった応援の一覧（開いたら既読にする）
  function openCheers() {
    const body = h('div', { class: 'sheet-body stack' });
    const sh = openSheet({ title: 'もらった応援', body, expandable: false });
    sh.sheet.style.height = 'auto';
    sh.sheet.style.maxHeight = '80dvh';
    // 非表示・ブロックはどれも取り消せる（すぐ元に戻せるトースト＋いつでも履歴からも戻せる）
    const act = async (fn, msg, id, undo, undoLabel) => {
      try {
        await fn(id);
        cheers = cheers.filter((c) => c.id !== id);
        toast(msg, false, undo ? { label: undoLabel || '取り消す', fn: async () => {
          try { await undo(id); await loadCheers(); draw(); refresh(); toast('元に戻しました'); } catch (e) { toast(e.message, true); }
        } } : undefined);
        drawCheerBtn();
        draw();
        refresh();
      } catch (e) { toast(e.message, true); }
    };
    function draw() {
      fill(body, ...(cheers.length ? cheers.map((c) => h('div', { class: 'card stack', style: 'gap:6px' },
        h('div', { class: 'small muted' }, `${c.from_name || 'トレーニー'}・${whenLabel(c.created_at)}`, c.read_at ? null : h('b', { class: 'new-dot' }, 'NEW'),
          h('span', { class: 'pill', style: 'margin-left:6px' }, c.visible ? 'みんなに公開中' : 'ひみつ')),
        h('div', {}, c.text),
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
          c.visible ? h('button', { class: 'btn ghost small-btn', style: 'flex:1 1 100%', onclick: async () => {
            // refresh() が裏で cheers を丸ごと差し替えることがあるので、
            // 描き直す直前に「今の配列の中の該当カード」を探して書き換える（古い参照を掴まない）
            try {
              await cloud.hideCheer(c.id);
              const cur = cheers.find((x) => x.id === c.id);
              if (cur) cur.visible = false;
              toast('他の人には見えなくしました', false, { label: '取り消す', fn: async () => {
                try {
                  await cloud.showCheer(c.id);
                  const cur2 = cheers.find((x) => x.id === c.id);
                  if (cur2) cur2.visible = true;
                  draw();
                  toast('元に戻しました');
                } catch (e) { toast(e.message, true); }
              } });
              draw();
              refresh();
            } catch (e) { toast(e.message, true); }
          } }, '他の人には見せない') : null,
          h('button', { class: 'btn ghost small-btn', style: 'flex:1', onclick: () => act(cloud.blockByCheer, '非表示にしました', c.id, cloud.unblockByCheer) }, 'この人を非表示'),
          h('button', { class: 'btn ghost small-btn', style: 'flex:1', onclick: () => act(cloud.reportCheer, '通報しました。運営が確認します', c.id, cloud.unblockByCheer, '非表示だけ取り消す') }, '通報'))))
        : [h('div', { class: 'card muted' }, 'まだ応援は届いていません。')]),
        h('p', { class: 'small muted', style: 'margin:0' }, '直近7日分。これまでもらった応援はぜんぶ「履歴」の「もらった応援」から見られます。'));
    }
    draw();
    if (unread()) {
      cloud.markCheersRead().then(() => {
        cheers = cheers.map((c) => ({ ...c, read_at: c.read_at || new Date().toISOString() }));
        drawCheerBtn();
        drawStage(); // 「応援が来た」の札を消す
      }).catch(() => {});
    }
  }

  function openMember(m) {
    let tab = 'comment';
    let busy = false;
    let pub = null; // みんなに見える応援（サーバーに機能が無い・取れない時は null のまま出さない）
    let side = side0; // シートで見せている側（gym / food）
    let pane = null;
    if (cloudMode && !cheersOff && m.gym !== false && /^[0-9a-f-]{36}$/i.test(String(m.id))) {
      cloud.cheersFor(m.id).then((rows) => { pub = rows || []; draw(); }).catch((e) => { if (e.missing) cheersOff = true; });
    }
    const both = cloudMode && food.S.on; // トレーニングと食事を、同じシートの中で行き来する
    const body = h('div', { class: 'food-pane' });
    const swap = h('div', { class: 'swap', hidden: !both });
    const foot = h('div', { class: 'sheet-foot say-foot', hidden: true });
    const sh = openSheet({ title: m.nameVisible ? m.name : 'トレーニー', body: h('div', { class: 'sheet-body' }, swap, body), foot, expandable: false, onClose: () => { pane?.stop(); livePane = null; selected = null; drawStage(); } });
    sh.sheet.style.height = 'auto';
    if (m.contentVisible && m.menu.length && both) tab = 'training';
    // 開いている間に更新されても、いつも最新のその人を見る
    const cur = () => members.find((x) => x.id === m.id || (m.eat && x.eat?.id === m.eat.id)) || m;
    const person = { id: m.eat?.id || (m.me ? cloud.user()?.id : null), me: !!m.me, name: m.nameVisible ? m.name : 'トレーニー', isFriend: m.isFriend,
      locked: m.eat || m.me ? '' : m.isFriend ? 'まだ食堂に入っていません。声をかけてみましょう。' : '食事は、仲間どうしだけに見えます。' };
    // まだ仲間でない人: 押すだけで申請できる
    if (both && !m.me && !m.isFriend && m.gym !== false) sh.sheet.querySelector('.sheet-head h2').after(food.buddyButton(m, (r) => { if (r === 'friend') { sh.close(); refresh(); } }));
    function turn(to) {
      side = to;
      pane?.stop();
      pane = livePane = null;
      foot.hidden = true;
      fill(body);
      sh.sheet.classList.toggle('eat', both && side === 'food');
      sh.sheet.classList.toggle('train', both && side === 'gym');
      sh.sheet.style.maxHeight = side === 'food' ? '90dvh' : '80dvh';
      fill(swap, ...[['gym', 'トレーニング'], ['food', '食事']].map(([k, t]) => h('button', { type: 'button', class: k, 'aria-pressed': String(side === k), onclick: () => { if (side !== k) turn(k); } }, t)));
      if (side === 'gym') { draw(); return; }
      pane = livePane = food.mealPane({ person, el: body, foot, sheet: () => sh, gym: () => cur().gym !== false, getMeals: () => (cur().meals || []).filter((x) => !x.gone),
        range: () => [new Date(Date.now() - 48 * 3600e3), new Date(Date.now() + 3600e3)], onChange: refresh });
      if (m.me && food.me()?.unread) cloud.markMealTalkRead().then(() => { if (food.me()) food.me().unread = 0; drawLensBadge(); }).catch(() => {});
    }
    async function nice() {
      if (!cloudMode) { m.niced = !m.niced; m.nice += m.niced ? 1 : -1; draw(); return; }
      if (busy) return;
      busy = true;
      try {
        const r = await cloud.toggleNice(m.id);
        m.niced = r.niced;
        m.nice = r.nice_count;
      } catch (e) { toast(e.message, true); }
      busy = false;
      draw();
    }
    async function hide() {
      if (!cloudMode) { toast('見本の人は非表示にできません'); return; }
      const ok = await confirmDialog('非表示にする', 'この人をあなたのジムに表示しないようにします（相手には通知されません）。', [{ label: 'やめる', value: null }, { label: '非表示にする', value: true, primary: true }]);
      if (!ok) return;
      try { await cloud.block(m.id); sh.close(); toast('非表示にしました'); refresh(); } catch (e) { toast(e.message, true); }
    }
    async function doReport() {
      if (!cloudMode) { toast('見本の人は通報できません'); return; }
      const reason = await confirmDialog('通報する', '不快・不適切な内容として運営に知らせます。通報した人は、あなたのジムには表示されなくなります。', [
        { label: 'やめる', value: null }, { label: 'ひとことが不適切', value: 'comment' }, { label: '名前が不適切', value: 'name' }, { label: 'その他', value: 'other', primary: true }]);
      if (!reason) return;
      try {
        await cloud.report(m.id, reason);
        await cloud.block(m.id).catch(() => {}); // 通報した相手はもう見せない
        sh.close();
        toast('通報しました。運営が確認します');
        refresh();
      } catch (e) { toast(e.message, true); }
    }
    function draw() {
      if (side !== 'gym') return;
      if (m.gym === false) { // 食堂にだけいる仲間
        fill(body, h('div', { class: 'member' },
          h('div', { class: 'portrait' }, charEl(m.look, 'detail', { label: 'キャラクター', fit: 130 })),
          h('div', {}, h('h3', {}, person.name), h('div', { class: 'title-badge', style: 'margin:4px 0' }, m.title), bodyTags(m.look))),
        h('div', { class: 'card muted', style: 'margin-top:12px' }, '今日のトレーニングはまだです。'),
        m.me ? h('a', { class: 'btn primary block', href: '#/record', style: 'margin-top:12px' }, 'トレーニングを記録') : food.nudge(person));
        return;
      }
      fill(body, 
        h('div', { class: 'member' },
          h('div', { class: 'portrait' }, charEl(m.look, 'detail', { label: 'キャラクター', fit: 130 })),
          h('div', {},
            h('h3', {}, m.nameVisible ? m.name : 'トレーニー'),
            h('div', { class: 'title-badge', style: 'margin:4px 0' }, m.title),
            h('div', { class: 'muted small' }, agoLabel(m.recordedMinAgo)),
            bodyTags(m.look))),
        h('div', { class: 'seg', role: 'tablist', style: 'margin:12px 0' },
          h('button', { role: 'tab', 'aria-selected': String(tab === 'comment'), onclick: () => { tab = 'comment'; draw(); } }, 'ひとこと'),
          h('button', { role: 'tab', 'aria-selected': String(tab === 'training'), onclick: () => { tab = 'training'; draw(); } }, 'トレーニング'),
          pub ? h('button', { role: 'tab', 'aria-selected': String(tab === 'cheer'), onclick: () => { tab = 'cheer'; draw(); } }, `応援${pub.length ? ' ' + pub.length : ''}`) : null),
        tab === 'comment'
          ? h('div', { class: 'card' }, m.comment ? m.comment : h('span', { class: 'muted' }, 'ひとことはありません'))
          : tab === 'cheer'
            ? h('div', { class: 'stack' }, ...(pub && pub.length
              ? pub.map((c) => h('div', { class: 'card stack', style: 'gap:4px' },
                h('div', { class: 'small muted' }, `${c.from_name || 'トレーニー'}${c.is_mine ? '（あなた）' : ''}・${whenLabel(c.created_at)}`),
                h('div', {}, c.text)))
              : [h('div', { class: 'card muted' }, 'まだ応援はありません。最初の一人になってみませんか。')]),
              h('p', { class: 'small muted', style: 'margin:0' }, 'この人がジムにいる24時間だけ表示されます。'))
          : m.contentVisible && m.menu.length
            ? h('ul', { class: 'menu-list card', style: 'padding:4px 14px' }, ...m.menu.map(([p, n, s]) => h('li', {}, h('b', {}, p), h('span', {}, n, h('br'), h('span', { class: 'muted small' }, s)))))
            : h('div', { class: 'card muted' }, '内容は非公開'),
        m.me
          ? h('div', { class: 'stack' },
            h('p', { class: 'muted small', style: 'margin:0' }, '自分の記録にはナイスセットできません'),
            cheersOff ? null : h('button', { class: 'btn block', onclick: () => { sh.close(); openCheers(); } },
              `もらった応援${cheers.length ? `（${cheers.length}件${unread() ? `・新着${unread()}` : ''}）` : ''}`))
          : h('div', { style: 'display:flex;gap:8px;align-items:center;margin-top:12px' },
            h('button', { class: 'btn ' + (m.niced ? 'primary' : ''), style: 'flex:1', 'aria-pressed': String(!!m.niced), disabled: busy, onclick: nice }, m.niced ? 'ナイスセット済み（取り消す）' : 'ナイスセット'),
            h('span', { class: 'muted', 'aria-label': 'ナイスセット数' }, String(m.nice || 0))),
        m.me || cheersOff ? null : h('button', { class: 'btn block', style: 'margin-top:8px', onclick: async () => {
          if (!cloudMode) { toast('見本の人には送れません'); return; }
          if (await openCheerSheet(m)) {
            // 送ったらすぐ、相手の応援一覧と、足元のアイテム（送った人数）に反映する
            try { pub = (await cloud.cheersFor(m.id)) || []; tab = 'cheer'; } catch (e) {}
            draw();
            refresh();
          }
        } }, '応援メッセージを送る'),
        m.me ? null : h('div', { style: 'display:flex;gap:8px;margin-top:8px' },
          h('button', { class: 'btn ghost', style: 'flex:1', onclick: hide }, '非表示'),
          h('button', { class: 'btn ghost', style: 'flex:1', onclick: doReport }, '通報')),
      );
    }
    turn(side);
  }
}

/* ============================================================
 * トレーニング入力
 * ============================================================ */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const uid = () => Math.random().toString(36).slice(2, 10);
function loadDraft() {
  try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); if (d && d.entries) return d; } catch (e) {}
  return { date: today(), filter: 'shoulder', entries: [], comment: '' };
}
let draftT = 0;
function saveDraftSoon(d, statusEl) {
  clearTimeout(draftT);
  if (statusEl) statusEl.textContent = '入力中…';
  draftT = setTimeout(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
      if (statusEl) statusEl.textContent = '下書き保存済み（この端末）';
    } catch (e) {
      if (statusEl) statusEl.textContent = '下書きを保存できません。画面を閉じないでください';
    }
  }, 500);
}
const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

// タイマー（終了予定時刻で計算するので画面切替やスリープでずれない）
const timer = { preset: 60, endAt: 0, remain: 60, running: false };
try { Object.assign(timer, { preset: Number(localStorage.getItem('kmg2.demo.timer')) || 60 }); timer.remain = timer.preset; } catch (e) {}
function timerRemain() { return timer.running ? Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000)) : timer.remain; }
const timerOpts = () => ({ auto: state.timerAuto !== false, sound: state.timerSound !== false });
function startTimer(sec = timer.preset) {
  timer.remain = sec;
  timer.endAt = Date.now() + sec * 1000;
  timer.running = true;
  unlockAudio();
}
// 休憩の終わり: 音（3回ピッ）と振動。画面が裏にある時も、戻った時に一度だけ知らせる
let audioCtx = null;
function unlockAudio() {
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) {}
}
function beep() {
  if (!audioCtx) return;
  try {
    [0, 0.25, 0.5].forEach((t) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'square'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, audioCtx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.12, audioCtx.currentTime + t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + t + 0.16);
      o.connect(g).connect(audioCtx.destination);
      o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + 0.18);
    });
  } catch (e) {}
}
setInterval(() => {
  if (!timer.running || timerRemain() > 0) return;
  timer.running = false;
  timer.remain = 0;
  if (timerOpts().sound) beep();
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) {}
  toast('休憩終了！次のセットへ');
}, 250);

// セットの要約（例: 60kg×10 / 60kg×9）
const nf = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? v : String(Number(v)));
function setsSummary(ex, sets) {
  const f = (x) => ({
    wr: `${nf(x.kg)}kg×${nf(x.reps)}`,
    bw: `${nf(x.reps)}回${x.addKg ? `(+${nf(x.addKg)}kg)` : ''}`,
    assist: `補助${nf(x.assistKg)}kg×${nf(x.reps)}`,
    time: `${nf(x.sec)}秒`,
    cardio: `${nf(x.min)}分${x.km ? ` ${nf(x.km)}km` : ''}`,
  })[ex.method];
  return sets.map(f).join(' / ');
}

// editId: 保存済み記録の編集
function trainingForm({ inSheet, editId, onSaved }) {
  const editing = editId ? store.getWorkout(editId) : null;
  const d = editing
    ? { date: editing.date, filter: 'chest', comment: editing.comment || '', entries: JSON.parse(JSON.stringify(editing.entries)).map((en) => ({ ...en, sets: en.sets.map((x) => ({ ...x, done: true })) })) }
    : loadDraft();
  const body = h('div', { class: inSheet ? 'sheet-body' : 'pad' });
  const status = h('span', { class: 'sync', 'aria-live': 'polite' }, d.entries.length ? '下書き保存済み（この端末）' : '');
  const saveBtn = h('button', { class: 'btn primary lg', style: 'flex:1' }, editing ? '変更を保存' : '記録を保存');
  const restChip = h('button', { class: 'rest-chip', hidden: true, onclick: () => document.getElementById('rest-timer')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) });
  const foot = h('div', { class: 'sheet-foot' }, h('div', { style: 'flex:1;min-width:0' }, status, restChip), saveBtn);
  let footSeen = false; // 画面に出たあと外れたら止める
  const chipIv = setInterval(() => {
    if (foot.isConnected) footSeen = true;
    else { if (footSeen) clearInterval(chipIv); return; }
    const r = timerRemain();
    restChip.hidden = !timer.running;
    if (timer.running) restChip.textContent = `休憩 ${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
  }, 250);
  const errors = {};
  let query = '';
  let searchOpen = !d.entries.length;

  function changed() { if (!editing) saveDraftSoon(d, status); else status.textContent = '未保存の変更があります'; }
  let pbs = {};
  function draw() {
    const focusId = document.activeElement && document.activeElement.id;
    pbs = I.personalBests(store.listWorkouts(), store.exById, { excludeId: editId });
    fill(body);
    const dateIn = h('input', { class: 'in', type: 'date', id: 'tr-date', value: d.date, max: today(), onchange: (e) => { d.date = e.target.value; changed(); } });
    body.append(h('label', { class: 'field', for: 'tr-date', style: 'margin-bottom:10px' }, h('span', {}, '日付'), dateIn));
    if (!editing) body.append(weekBar());
    if (!editing) { const q = quickStart(); if (q) body.append(q); }
    body.append(h('div', { class: 'chips', role: 'group', 'aria-label': '部位で絞り込み', style: 'margin-bottom:10px' },
      ...PART_FILTERS.concat([{ id: 'bwonly', name: '自重' }]).map((p) => h('button', { 'aria-pressed': String(d.filter === p.id), onclick: () => { d.filter = p.id; query = ''; searchOpen = true; changed(); draw(); } }, p.name))));

    d.entries.forEach((en) => body.append(entryCard(en)));

    // 種目の検索と追加
    const box = h('div', { class: 'card', style: 'margin-top:12px' });
    if (searchOpen) {
      const q = h('input', { class: 'in', id: 'ex-q', type: 'search', placeholder: '種目を検索（ひらがな・カタカナ可）', value: query, autocomplete: 'off',
        oninput: (e) => { query = e.target.value; drawResults(); } });
      const res = h('ul', { class: 'ex-results', role: 'listbox', 'aria-label': '種目' });
      const addBox = h('div');
      function drawResults() {
        const nq = norm(query);
        const pool = EXERCISES.concat(store.customExercises());
        const inFilter = (x) => (d.filter === 'bwonly' ? x.method === 'bw' || x.method === 'time' || x.eq === 'bw' : x.part === d.filter);
        const list = pool.filter((x) => (!nq ? inFilter(x) : true) && (!nq || norm(x.name).includes(nq) || x.alias.some((a) => norm(a).includes(nq))));
        const partName = (x) => PART_FILTERS.find((p) => p.id === x.part).name;
        // 器具ごとに見出しを付ける（自分の種目は先頭）
        // 「自重」やキーワード検索の時は部位ごと、部位で絞った時は器具ごと
        const byPart = d.filter === 'bwonly' || !!nq;
        const groups = [{ id: 'mine', name: '自分の種目', items: list.filter((x) => x.custom) }].concat(byPart
          ? PART_FILTERS.map((p) => ({ ...p, items: list.filter((x) => !x.custom && x.part === p.id) }))
          : EQUIPMENT.map((e) => ({ ...e, items: list.filter((x) => !x.custom && x.eq === e.id) })));
        const rows = [];
        groups.filter((g) => g.items.length).forEach((g) => {
          rows.push(h('li', { class: 'ex-group', 'aria-hidden': 'true' }, `${g.name}（${g.items.length}）`));
          g.items.forEach((x) => rows.push(h('li', {}, h('button', { onclick: () => addEntry(x) }, x.name,
            h('small', {}, byPart ? (EQUIPMENT.find((e) => e.id === x.eq) || {}).name || '' : x.method === 'time' ? '秒' : x.method === 'assist' ? '補助' : x.method === 'bw' ? '回数' : '')))));
        });
        fill(res, rows);
        if (!list.length) res.append(h('li', { class: 'muted small', style: 'padding:10px 12px' }, '見つかりません。下の「自分の種目を追加」から登録できます。'));
        drawAdd();
      }
      // 自分の種目を追加（名前・部位・記録のしかた）
      let adding = false;
      const METHOD_NAMES = [['wr', '重量×回数'], ['bw', '自重（回数）'], ['assist', 'アシスト'], ['time', '時間（秒）']];
      function drawAdd() {
        fill(addBox);
        if (!adding) {
          addBox.append(h('button', { class: 'btn block', style: 'margin-top:8px', onclick: () => { adding = true; drawAdd(); addBox.querySelector('input')?.focus(); } },
            query.trim() ? `＋「${query.trim().slice(0, 30)}」を自分の種目として追加` : '＋ 自分の種目を追加'));
          return;
        }
        const def = { name: query.trim().slice(0, 30), part: d.filter === 'bwonly' ? 'chest' : d.filter, method: d.filter === 'cardio' ? 'cardio' : d.filter === 'bwonly' ? 'bw' : 'wr' };
        const nameIn = h('input', { class: 'in', id: 'cx-name', maxlength: 30, value: def.name, placeholder: '例: ケーブルクロスオーバー', oninput: (e) => (def.name = e.target.value) });
        const err = h('p', { class: 'err', role: 'alert', style: 'margin:0' });
        const partChips = h('div', { class: 'chips' });
        const methodChips = h('div', { class: 'chips' });
        const paint = () => {
          fill(partChips, ...PART_FILTERS.map((p) => h('button', { 'aria-pressed': String(def.part === p.id), onclick: () => { def.part = p.id; if (p.id === 'cardio') def.method = 'cardio'; else if (def.method === 'cardio') def.method = 'wr'; paint(); } }, p.name)));
          fill(methodChips, ...(def.part === 'cardio' ? [['cardio', '時間（分）・距離']] : METHOD_NAMES).map(([k, n]) => h('button', { 'aria-pressed': String(def.method === k), onclick: () => { def.method = k; paint(); } }, n)));
        };
        paint();
        addBox.append(h('div', { class: 'card stack', style: 'margin-top:8px;background:#1a1d21' },
          h('b', {}, '自分の種目を追加'),
          h('label', { class: 'field', for: 'cx-name' }, h('span', {}, '種目名（30文字まで）'), nameIn),
          h('div', {}, h('div', { class: 'small muted', style: 'margin-bottom:4px' }, '鍛える部位（EXPが入る部位）'), partChips),
          h('div', {}, h('div', { class: 'small muted', style: 'margin-bottom:4px' }, '記録のしかた'), methodChips),
          err,
          h('div', { style: 'display:flex;gap:8px' },
            h('button', { class: 'btn', style: 'flex:1', onclick: () => { adding = false; drawAdd(); } }, 'やめる'),
            h('button', { class: 'btn primary', style: 'flex:2', onclick: () => {
              try {
                const ex = store.addCustomExercise(def);
                adding = false;
                toast(ex.custom ? `「${ex.name}」を追加しました` : `「${ex.name}」はすでにあります`);
                addEntry(ex);
              } catch (e) { err.textContent = e.message; }
            } }, '追加して記録する'))));
      }
      drawResults();
      box.append(h('label', { class: 'field', for: 'ex-q' }, h('span', {}, '種目を追加'), q), res, addBox);
    } else {
      box.append(h('button', { class: 'btn block', onclick: () => { searchOpen = true; draw(); $('#ex-q')?.focus(); } }, '＋ 種目を追加'));
    }
    body.append(box);

    body.append(timerCard());

    // ひとことはジムの「ひとこと」ボタンから投稿する（依頼者指示で記録画面のコメント欄は置かない）
    body.append(h('p', { class: 'small muted', style: 'margin:12px 0 0' }, 'ひとことは、ジムの「ひとこと」ボタンから投稿できます。'));
    if (errors.form) body.append(h('p', { class: 'err', role: 'alert' }, errors.form));
    if (focusId) document.getElementById(focusId)?.focus();
  }
  let cnt;

  function addEntry(x) {
    // 前回の重さ・回数を最初から入れておく（完了はオフ。やった分だけチェックを付ける）
    const prev = store.previousFor(x.id, d.date, editId);
    const sets = prev && prev.sets.length ? prev.sets.map(copySet) : [{ id: uid(), done: false }];
    d.entries.push({ id: uid(), exId: x.id, sets, ...(x.custom ? { custom: { name: x.name, part: x.part, method: x.method } } : {}) });
    if (x.part && PART_FILTERS.some((p) => p.id === x.part)) d.filter = x.part;
    query = '';
    searchOpen = false;
    changed();
    draw();
  }

  function startMenu(menu) {
    d.entries = d.entries.concat(menu.entries.map((en) => ({ id: uid(), exId: en.exId, sets: en.sets.map(copySet), ...(en.custom ? { custom: en.custom } : {}) })));
    if (menu.parts[0]) d.filter = menu.parts[0];
    searchOpen = false;
    changed();
    draw();
    toast(`${md(menu.date)}のメニューを入れました（完了はオフ）`);
  }
  // すぐ記録するための候補（記録画面の上）
  function quickStart() {
    const all = store.listWorkouts();
    const menus = I.recentMenus(all.filter((w) => w.date !== d.date), store.exById, 3);
    const recent = I.recentExercises(all, 8).filter((en) => !d.entries.some((e) => e.exId === en.exId));
    if (!menus.length && !recent.length) return null;
    const card = h('div', { class: 'card quick' });
    if (!d.entries.length && menus.length) {
      card.append(h('div', { class: 'q-h' }, '前回のメニューで始める'),
        ...menus.map((m) => h('button', { class: 'menu-btn', onclick: () => startMenu(m) },
          h('span', { class: 'menu-date' }, `${md(m.date)}（${I.dowOf(m.date)}）`),
          h('span', { class: 'menu-parts' }, ...m.parts.map((p) => h('i', { class: 'part-dot', style: `background:${PART_COLOR[p] || '#9aa6b1'}` }))),
          h('span', { class: 'menu-names' }, m.names.join('・')))));
    }
    if (recent.length) {
      card.append(h('div', { class: 'q-h' }, d.entries.length ? '最近の種目を追加' : 'または、最近の種目から'),
        h('div', { class: 'chips wrap' }, ...recent.map((en) => {
          const ex = store.exById(en.exId, en);
          return h('button', { onclick: () => addEntry(ex) }, ex.name);
        })));
    }
    return card;
  }

  function entryCard(en) {
    const ex = store.exById(en.exId, en);
    const cols = METHOD_COLS[ex.method];
    const prev = store.previousFor(en.exId, d.date, editId);
    const card = h('div', { class: 'ex-card' });
    card.append(h('div', { class: 'ex-top' },
      h('h3', {}, ex.name),
      h('span', { class: 'pill' }, PART_FILTERS.find((p) => p.id === ex.part).name),
      h('button', { class: 'del', 'aria-label': `${ex.name}を削除`, onclick: () => { const i = d.entries.indexOf(en); d.entries.splice(i, 1); changed(); draw(); toast('種目を削除しました', false, { label: '取り消す', fn: () => { d.entries.splice(i, 0, en); changed(); draw(); } }); } }, '×')));
    const best = pbs[en.exId];
    if (best) card.append(h('div', { class: 'best' }, h('span', { class: 'best-k' }, '自己ベスト'), `${best.label}（${md(best.date)}）`));
    if (prev) {
      const sum = setsSummary(ex, prev.sets);
      card.append(h('div', { class: 'prev' }, h('span', {}, `前回（${prev.date.slice(5).replace('-', '/')}）${sum}`),
        h('button', { class: 'btn', style: 'min-height:36px;flex:none', onclick: () => copyPrev(en, prev) }, '前回をコピー')));
    }
    const table = h('table', { class: 'sets' });
    table.append(h('thead', {}, h('tr', {}, h('th', {}, 'セット'), ...cols.map((c) => h('th', {}, c.label + (c.optional ? '（任意）' : ''))), h('th', {}, '完了'), h('th', {}, h('span', { class: 'sr' }, '削除')))));
    const tb = h('tbody');
    en.sets.forEach((s, i) => {
      const sc = I.setScore(ex.method, s);
      const isPr = s.done && best && sc != null && sc > best.score + 1e-9;
      const tr = h('tr', { class: (s.done ? 'done' : '') + (isPr ? ' pr' : '') });
      tr.append(h('td', { class: 'no', title: isPr ? '自己ベスト更新' : '' }, isPr ? '★' : String(i + 1)));
      cols.forEach((c) => {
        const id = `in-${s.id}-${c.k}`;
        tr.append(h('td', {}, h('div', { class: 'cell' },
          h('input', { class: 'in', id, inputmode: c.step === '1' ? 'numeric' : 'decimal', 'aria-label': `${i + 1}セット目の${c.label}（${c.unit}）`, value: s[c.k] ?? '',
            oninput: (e) => { s[c.k] = e.target.value; changed(); } }),
          h('span', { class: 'unit' }, c.unit))));
      });
      const chk = h('button', { class: 'check', 'aria-pressed': String(!!s.done), 'aria-label': `${i + 1}セット目を完了`, onclick: () => {
        s.done = !s.done;
        if (s.done && timerOpts().auto && ex.method !== 'cardio') startTimer();
        changed(); draw();
      } });
      chk.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
      tr.append(h('td', {}, chk));
      tr.append(h('td', {}, h('button', { class: 'del', 'aria-label': `${i + 1}セット目を削除`, onclick: () => {
        en.sets.splice(i, 1); changed(); draw();
        toast('セットを削除しました', false, { label: '取り消す', fn: () => { en.sets.splice(i, 0, s); changed(); draw(); } });
      } }, '×')));
      tb.append(tr);
      if (errors[s.id]) tb.append(h('tr', {}, h('td', { colspan: cols.length + 3, class: 'err', style: 'text-align:left' }, errors[s.id])));
    });
    table.append(tb);
    card.append(table);
    card.append(h('button', { class: 'btn block', style: 'margin-top:8px', onclick: () => {
      const last = en.sets[en.sets.length - 1] || {};
      const n = { id: uid(), done: false };
      cols.forEach((c) => (n[c.k] = last[c.k]));
      en.sets.push(n); changed(); draw();
    } }, '＋ セット追加'));
    return card;
  }

  async function copyPrev(en, prev) {
    const hasInput = en.sets.some((s) => s.done || Object.keys(s).some((k) => !['id', 'done'].includes(k) && s[k] !== '' && s[k] != null));
    let mode = 'replace';
    if (hasInput) {
      mode = await confirmDialog('前回をコピー', '入力済みのセットがあります。どうしますか？', [
        { label: 'キャンセル', value: null }, { label: '追加', value: 'add' }, { label: '置き換え', value: 'replace', primary: true }]);
      if (!mode) return;
    }
    // 新しいIDで値だけを写す（完了はオフ）
    const copies = prev.sets.map(copySet);
    en.sets = mode === 'add' ? en.sets.concat(copies) : copies;
    changed();
    draw();
    toast(`${prev.date.slice(5).replace('-', '/')}の記録をコピーしました（完了はオフ）`);
  }

  function timerCard() {
    const t = h('span', { class: 't', 'aria-live': 'off' });
    const card = h('div', { class: 'card timer', style: 'margin-top:12px' });
    const stateLbl = h('span', { class: 'small muted', 'aria-live': 'polite' });
    function fmt(n) { return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; }
    let lastRun = timer.running;
    function paint() {
      const r = timerRemain();
      t.textContent = fmt(r);
      const done = !timer.running && timer.remain === 0;
      card.classList.toggle('done', done);
      if (done) stateLbl.textContent = '休憩終了';
      if (lastRun !== timer.running) { lastRun = timer.running; drawBtns(); }
    }
    const btns = h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;width:100%' });
    function drawBtns() {
      fill(btns, 
        ...[30, 60, 90, 120, 180].map((sec) => h('button', { class: 'btn', style: 'min-height:40px;padding:0 10px', 'aria-pressed': String(timer.preset === sec),
          onclick: () => { timer.preset = sec; timer.running = false; timer.remain = sec; try { localStorage.setItem('kmg2.demo.timer', sec); } catch (e) {} stateLbl.textContent = ''; paint(); drawBtns(); } }, `${sec}秒`)),
        h('button', { class: 'btn primary', style: 'min-height:40px', onclick: () => {
          if (timer.running) { timer.remain = timerRemain(); timer.running = false; stateLbl.textContent = '一時停止中'; }
          else { startTimer(timer.remain > 0 ? timer.remain : timer.preset); stateLbl.textContent = ''; }
          paint(); drawBtns();
        } }, timer.running ? '一時停止' : timer.remain < timer.preset && timer.remain > 0 ? '再開' : '開始'),
        h('button', { class: 'btn', style: 'min-height:40px', onclick: () => { if (timer.running) timer.endAt += 30000; else timer.remain += 30; paint(); } }, '+30秒'),
        h('button', { class: 'btn ghost', style: 'min-height:40px', onclick: () => { timer.running = false; timer.remain = timer.preset; stateLbl.textContent = ''; paint(); drawBtns(); } }, 'リセット'),
      );
    }
    drawBtns();
    const opt = (key, label) => {
      const inp = h('input', { type: 'checkbox', role: 'switch', id: 'tm-' + key });
      inp.checked = state[key] !== false;
      inp.onchange = () => { state[key] = inp.checked; persist(); if (inp.checked) unlockAudio(); };
      return h('label', { class: 'toggle mini', for: 'tm-' + key }, h('span', {}, label), inp);
    };
    card.id = 'rest-timer';
    card.append(h('b', {}, '休憩'), t, stateLbl, btns,
      h('div', { class: 'timer-opts' }, opt('timerAuto', 'セット完了で自動スタート'), opt('timerSound', '終わったら音で知らせる（振動も）')));
    paint();
    const iv = setInterval(() => { if (!card.isConnected) return clearInterval(iv); paint(); }, 250);
    return card;
  }

  saveBtn.onclick = () => {
    // 検証（完了セットが1つ以上、値の範囲）
    for (const k of Object.keys(errors)) delete errors[k];
    let valid = 0;
    const gained = {};
    d.entries.forEach((en) => {
      const ex = store.exById(en.exId, en);
      en.sets.forEach((s) => {
        if (!s.done) return;
        const num = (k) => (s[k] === '' || s[k] == null ? null : Number(s[k]));
        let err = null;
        if (ex.method === 'wr' && !(num('kg') >= 0 && Number.isInteger(num('reps')) && num('reps') >= 1)) err = 'kgは0以上、回数は1以上の整数を入力してください';
        if (ex.method === 'bw' && !(Number.isInteger(num('reps')) && num('reps') >= 1)) err = '回数は1以上の整数を入力してください';
        if (ex.method === 'assist' && !(num('assistKg') >= 0 && Number.isInteger(num('reps')) && num('reps') >= 1)) err = '補助kgは0以上、回数は1以上の整数を入力してください';
        if (ex.method === 'time' && !(num('sec') >= 1)) err = '秒は1以上を入力してください';
        if (ex.method === 'cardio' && !(num('min') > 0)) err = '分は0より大きい値を入力してください';
        if (err) errors[s.id] = err;
        else {
          valid++;
          if (ex.part !== 'cardio') gained[ex.part] = Math.min(30, (gained[ex.part] || 0) + 5);
        }
      });
    });
    if (Object.keys(errors).length) { errors.form = '入力を確認してください（他の入力はそのままです）'; draw(); return; }
    if (!valid) { errors.form = '完了チェックの付いたセットが1つ以上必要です'; draw(); return; }
    if (d.date > today()) { errors.form = '未来の日付には記録できません'; draw(); return; }
    const { gain, bonus } = store.expGainOf(d.entries, d.date, editId);
    const prs = I.newRecords(d.entries, store.listWorkouts(), store.exById, { excludeId: editId });
    const savedDate = d.date;
    const saved = store.saveWorkout({ id: editId, date: d.date, entries: d.entries });
    if (!saved) { errors.form = 'この端末に保存できませんでした（容量不足の可能性）。入力はそのまま残っています'; draw(); return; }
    const dropped = d.entries.some((en) => en.sets.some((x) => !x.done));
    if (editing) {
      toast('変更を保存しました');
    } else {
      try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
      Object.assign(d, { date: today(), entries: [], comment: '' });
      searchOpen = true;
      status.textContent = '';
      draw();
    }
    store.profileChanged();
    if (onSaved) onSaved(saved);
    // シートで記録した時は画面の描き直しでシートが閉じるので、そのあとに出す
    if (!editing) setTimeout(() => openCelebration({ gain, bonus, prs, date: savedDate, dropped }), 60);
    else if (prs.length) toast(`自己ベスト更新！ ${prs[0].name} ${prs[0].label}`);
  };

  draw();
  return { body, foot };
}

function openTrainingSheet({ editId } = {}) {
  let sh = null;
  const { body, foot } = trainingForm({ inSheet: true, editId, onSaved: () => { if (sh) sh.close(); route(); } });
  sh = openSheet({ title: editId ? '記録を編集' : 'トレーニングを記録', body, foot, full: !!editId });
}
let showMyBubble = false; // ひとこと投稿直後は自分の吹き出しを最初に出す
// 記録ページ（トレーニング）へ。入力中にジムの絵が出ないよう、重ねて開かずにページを切り替える
function goRecord() {
  state.recordTab = 'training';
  persist();
  if (location.hash === '#/record') route();
  else location.hash = '#/record';
}

// ひとことだけ投稿（トレーニングの記録なしでもOK）
function openCommentSheet() {
  const text = h('textarea', { class: 'in', id: 'cm-text', rows: 2, maxlength: 40, placeholder: '例: 今日は軽めにストレッチ' });
  const cnt = h('span', { class: 'muted small' }, '0/40');
  const err = h('p', { class: 'err', role: 'alert', style: 'margin:0' });
  // 打っている途中で教える（投稿ボタンを押すまで分からないと直しにくいため）
  text.addEventListener('input', () => {
    cnt.textContent = `${[...text.value].length}/40`;
    err.textContent = findNgWord(text.value) ? NG_MESSAGE : '';
  });
  const joinBox = h('input', { type: 'checkbox', id: 'cm-join', role: 'switch' });
  joinBox.checked = true;
  const body = h('div', { class: 'sheet-body stack' },
    h('label', { class: 'field', for: 'cm-text' }, h('span', {}, 'ひとこと（40文字まで）'), text),
    h('div', { style: 'display:flex;justify-content:space-between' }, h('span', { class: 'small muted' }, '共有ジムの全員に24時間表示されます'), cnt),
    state.privacy.join ? null : h('label', { class: 'toggle', for: 'cm-join' }, h('span', {}, 'ジムに参加して表示する', h('br'), h('small', { class: 'muted' }, 'オフのままだと自分にしか見えません')), joinBox),
    err);
  const foot = h('div', { class: 'sheet-foot' });
  const sh = openSheet({ title: 'ひとこと', body, foot, expandable: false });
  sh.sheet.style.height = 'auto';
  foot.append(h('button', { class: 'btn', style: 'flex:1', onclick: () => sh.close() }, 'やめる'),
    h('button', { class: 'btn primary', style: 'flex:2', onclick: () => {
      try {
        if (!state.privacy.join && joinBox.checked) { state.privacy.join = true; persist(); store.profileChanged(); }
        if (!store.postComment(text.value, today())) { err.textContent = '保存できませんでした'; return; }
      } catch (e) { err.textContent = e.message; return; }
      sh.close();
      showMyBubble = true;
      toast('ひとことを投稿しました');
      // ログイン中はサーバーに届いてから描き直す（届かなくても、自分の画面にはすぐ出す）
      Promise.race([store.flush(), new Promise((r) => setTimeout(r, 4000))]).finally(() => route());
    } }, '投稿する'));
}

const copySet = ({ id, done, ...vals }) => ({ ...Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v == null ? '' : String(v)])), id: uid(), done: false });
// 保存済みのメニューを今日の下書きへコピー（新しいID・完了オフ・コメントはコピーしない）
async function copyMenuToDraft(w) {
  const cur = loadDraft();
  let mode = 'replace';
  if (cur.entries.length) {
    mode = await confirmDialog('メニューをコピー', '書きかけの記録があります。どうしますか？', [
      { label: 'キャンセル', value: null }, { label: '追加', value: 'add' }, { label: '置き換え', value: 'replace', primary: true }]);
    if (!mode) return;
  }
  const copied = w.entries.map((en) => ({ id: uid(), exId: en.exId, sets: en.sets.map(copySet), ...(en.custom ? { custom: en.custom } : {}) }));
  const next = { date: today(), filter: cur.filter, comment: mode === 'add' ? cur.comment : '', entries: mode === 'add' ? cur.entries.concat(copied) : copied };
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(next)); } catch (e) {}
  goRecord();
  toast(`${w.date.slice(5).replace('-', '/')}のメニューをコピーしました（完了はオフ）`);
}

/* ---------- 今週の目標（週に何日やるか）。この端末の設定 ---------- */
const weekGoal = () => Math.min(7, Math.max(1, Number(state.weekGoal) || 3));
function weekBar() {
  const all = store.listWorkouts();
  const n = I.weekProgress(all, today()), goal = weekGoal();
  const streak = I.weekStreak(all, goal, today());
  return h('div', { class: 'week-bar', role: 'img', 'aria-label': `今週の目標 ${goal}日のうち ${n}日` },
    h('span', { class: 'wk-l' }, '今週'),
    h('span', { class: 'wk-dots' }, ...Array.from({ length: Math.max(goal, n) }, (_, i) => h('i', { class: i < n ? 'on' : '' }))),
    h('b', {}, `${n}/${goal}日`),
    n >= goal ? h('span', { class: 'wk-ok' }, '達成！') : h('span', { class: 'wk-l' }, `あと${goal - n}日`),
    streak >= 2 ? h('span', { class: 'wk-streak' }, `${streak}週連続`) : null);
}

// 保存したあとのまとめ（EXP・自己ベスト・今週の目標）
function openCelebration({ gain, bonus, prs, date, dropped }) {
  const all = store.listWorkouts();
  const n = I.weekProgress(all, today()), goal = weekGoal();
  const streak = I.weekStreak(all, goal, today());
  const chips = Object.entries(gain).map(([q, v]) => h('span', { class: 'pill reward' }, `${PARTS.find((x) => x.id === q).name} +${v}EXP`))
    .concat(bonus ? [h('span', { class: 'pill reward' }, `継続 +${bonus}EXP`)] : []);
  const body = h('div', { class: 'sheet-body stack celebrate' },
    h('div', { class: 'cel-char' }, charEl({ ...myLook(), face: prs.length ? 'sparkle' : 'joy', pose: 'stand' }, 'detail', { label: 'あなたのキャラクター', css: 150 })),
    prs.length ? h('div', { class: 'card pr-card' }, h('b', {}, '自己ベスト更新！'),
      ...prs.map((r) => h('div', { class: 'pr-row' }, h('span', {}, r.name), h('b', {}, r.label), h('small', { class: 'muted' }, `前回のベスト ${r.prev}`)))) : null,
    chips.length ? h('div', { class: 'chips wrap' }, ...chips) : null,
    date === today() ? h('div', { class: 'card' }, weekBar(), n >= goal ? h('p', { class: 'small', style: 'margin:6px 0 0' }, streak >= 2 ? `今週の目標を達成。${streak}週続いています！` : '今週の目標を達成しました！') : null) : null,
    dropped ? h('p', { class: 'small muted', style: 'margin:0' }, '完了のチェックが付いていないセットは保存していません。') : null);
  const foot = h('div', { class: 'sheet-foot' });
  const sh = openSheet({ title: prs.length ? 'おつかれさま！ベスト更新！' : 'おつかれさま！', body, foot, expandable: false });
  sh.sheet.style.height = 'auto';
  foot.append(h('button', { class: 'btn', style: 'flex:1', onclick: () => sh.close() }, '閉じる'),
    h('button', { class: 'btn primary', style: 'flex:1.4', onclick: () => { sh.close(); location.hash = '#/gym'; } }, 'ジムを見る'));
}

/* ============================================================
 * 記録タブ
 * ============================================================ */
function renderRecord() {
  const seg = h('div', { class: 'seg', role: 'tablist', 'aria-label': '記録の種類' });
  const host = h('div');
  view.append(h('div', { class: 'pad', style: 'padding-bottom:0' }, seg), host);
  function draw() {
    fill(seg, 
      h('button', { role: 'tab', 'aria-selected': String(state.recordTab === 'training'), onclick: () => { state.recordTab = 'training'; persist(); draw(); } }, 'トレーニング'),
      h('button', { role: 'tab', 'aria-selected': String(state.recordTab === 'body'), onclick: () => { state.recordTab = 'body'; persist(); draw(); } }, 'からだ'));
    fill(host);
    if (state.recordTab === 'training') {
      const { body, foot } = trainingForm({ inSheet: false });
      foot.style.position = 'sticky';
      foot.style.bottom = 'calc(var(--nav-h) + env(safe-area-inset-bottom))';
      host.append(body, foot);
    } else host.append(bodyForm());
  }
  draw();
}

function bodyForm() {
  const wrap = h('div', { class: 'pad stack' });
  const v = { date: today(), weight: '', kcal: '', p: '', f: '', c: '' };
  const err = h('p', { class: 'err', role: 'alert' });
  const saved = h('p', { class: 'small muted', style: 'margin:0' });
  let pfcOpen = false;
  const w = h('input', { class: 'in', id: 'bw', inputmode: 'decimal', placeholder: '未記録', 'aria-label': '体重（kg）', oninput: (e) => (v.weight = e.target.value) });
  const kcal = h('input', { class: 'in', id: 'kcal', inputmode: 'numeric', placeholder: '未記録', style: 'font-size:22px;font-weight:800;text-align:center', oninput: (e) => (v.kcal = e.target.value) });
  const pin = {};
  const stepW = (d) => {
    // 空欄の時は前回値を勝手に使わない（前回値は明示ボタンでのみ入れる）
    if (v.weight === '') { err.textContent = '先に体重を入力するか「前回を入れる」を押してください'; w.focus(); return; }
    const base = Number(v.weight);
    if (!isFinite(base)) return;
    err.textContent = '';
    v.weight = (Math.round(base * 10 + d) / 10).toFixed(1); // 0.1kg単位の整数で計算
    w.value = v.weight;
  };
  const pfc = h('div', { class: 'card', hidden: true });
  ['p', 'f', 'c'].forEach((k) => {
    const id = 'pfc-' + k;
    pin[k] = h('input', { class: 'in', id, inputmode: 'decimal', placeholder: '未記録', oninput: (e) => (v[k] = e.target.value) });
    pfc.append(h('label', { class: 'field', for: id, style: 'margin-bottom:8px' }, h('span', {}, { p: 'たんぱく質 P（g）', f: '脂質 F（g）', c: '炭水化物 C（g）' }[k]), pin[k]));
  });
  const pfcBtn = h('button', { class: 'btn block', 'aria-expanded': 'false', onclick: () => { pfcOpen = !pfcOpen; pfc.hidden = !pfcOpen; pfcBtn.setAttribute('aria-expanded', String(pfcOpen)); pfcBtn.textContent = pfcOpen ? 'PFC を閉じる' : 'PFC を入力（任意）'; } }, 'PFC を入力（任意）');
  const prevBtn = h('button', { class: 'btn', style: 'min-height:36px' });
  // その日の保存済みの値を入れる（朝の体重に夜カロリーを追記しても体重が残る）
  function loadDate() {
    const r = store.getBody(v.date) || {};
    const str = (x) => (x == null ? '' : String(x));
    Object.assign(v, { weight: r.weight != null ? Number(r.weight).toFixed(1) : '', kcal: str(r.kcal), p: str(r.p), f: str(r.f), c: str(r.c) });
    w.value = v.weight; kcal.value = v.kcal; ['p', 'f', 'c'].forEach((k) => (pin[k].value = v[k]));
    if (v.p || v.f || v.c) { pfcOpen = false; pfcBtn.click(); }
    const prev = store.listBody().filter((x) => x.date < v.date && x.weight != null).pop();
    prevBtn.hidden = !prev;
    if (prev) {
      prevBtn.textContent = `前回 ${Number(prev.weight).toFixed(1)}kg を入れる`;
      prevBtn.onclick = () => { v.weight = Number(prev.weight).toFixed(1); w.value = v.weight; };
    }
    saved.textContent = r.updatedAt ? `この日の記録は保存済み（${new Date(r.updatedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}）。変更して保存し直せます` : '';
  }
  wrap.append(
    h('label', { class: 'field', for: 'bd-date' }, h('span', {}, '日付'), h('input', { class: 'in', type: 'date', id: 'bd-date', value: v.date, max: today(), onchange: (e) => { v.date = e.target.value; loadDate(); } })),
    saved,
    h('div', { class: 'card' },
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px' }, h('b', {}, '体重'), prevBtn),
      h('div', { class: 'big-num' }, h('button', { class: 'btn step', 'aria-label': '0.1kg減らす', onclick: () => stepW(-1) }, '−0.1'), w, h('span', { class: 'unit' }, 'kg'), h('button', { class: 'btn step', 'aria-label': '0.1kg増やす', onclick: () => stepW(1) }, '+0.1'))),
    h('div', { class: 'card' }, h('label', { class: 'field', for: 'kcal' }, h('span', {}, '摂取カロリー（kcal）'), kcal)),
    pfcBtn, pfc, err,
    h('p', { class: 'muted small', style: 'margin:0' }, 'すべて任意です。空欄は「未記録」、0は「0を入力」として区別します。からだ記録は他の人に公開されません。'),
    h('button', { class: 'btn primary lg block', onclick: () => {
      err.textContent = '';
      const chk = (x, int, pos) => (x === '' ? null : /^\d+(\.\d)?$/.test(x) && (!int || /^\d+$/.test(x)) && isFinite(Number(x)) && (!pos || Number(x) > 0) && x.length <= 7 ? Number(x) : NaN);
      const vals = { weight: chk(v.weight, false, true), kcal: chk(v.kcal, true), p: chk(v.p), f: chk(v.f), c: chk(v.c) };
      if (Object.values(vals).some((x) => Number.isNaN(x))) { err.textContent = '体重は正の数（小数1桁まで）、kcalは0以上の整数、PFCは0以上（小数1桁まで）で入力してください'; return; }
      const had = store.getBody(v.date);
      if (!had && Object.values(vals).every((x) => x === null)) { err.textContent = '入力がありません（全て空欄の記録は保存しません）'; return; }
      // 空欄にした項目は「未記録」に戻す（保存済みの日を編集した時）
      const fields = {};
      for (const [k, x] of Object.entries(vals)) if (x !== null || (had && had[k] != null)) fields[k] = x;
      if (!store.upsertBody(v.date, fields)) { err.textContent = 'この端末に保存できませんでした。入力はそのまま残っています'; return; }
      toast('保存しました（この端末）');
      loadDate();
    } }, '保存'),
  );
  loadDate();
  return wrap;
}

/* ============================================================
 * 履歴・グラフ
 * ============================================================ */
const PERIODS = [['1m', '1ヶ月', 30], ['3m', '3ヶ月', 91], ['6m', '6ヶ月', 182], ['1y', '1年', 365], ['all', '全期間', 0]];
let histTab = 'training';
let histPeriod = '1m';
let histMonth = null; // カレンダーで見ている月（YYYY-MM）
let histEx = null; // 「伸び」で見ている種目
let cheerHist = { rows: [], done: false, loading: false, missing: false }; // もらった応援の恒久履歴（画面を開くたびに読み直す）
const md = (d) => d.slice(5).replace('-', '/');

function renderHistory() {
  const box = h('div', { class: 'pad stack' });
  view.append(box);
  cheerHist = { rows: [], done: false, loading: false, missing: false };
  const cloudMode = cloud.enabled && !!cloud.user();
  function draw() {
    const [, , days] = PERIODS.find((x) => x[0] === histPeriod);
    const from = days ? store.ymd(new Date(Date.now() - (days - 1) * 86400e3)) : '0000-00-00';
    const to = today();
    fill(box,
      h('div', { class: 'seg', role: 'tablist' }, ...[['training', '記録'], ['progress', '伸び'], ['weight', '体重'], ['kcal', 'カロリー'], ['pfc', 'PFC']]
        .concat(cloudMode ? [['cheers', 'もらった応援']] : []).map(([k, n]) =>
        h('button', { role: 'tab', 'aria-selected': String(histTab === k), onclick: () => { histTab = k; draw(); } }, n))));
    if (histTab === 'cheers') { cheerHistoryView(box, draw); return; }
    if (histTab === 'progress') { box.append(...progressView(draw)); return; }
    if (histTab === 'training') box.append(calendarCard(draw));
    box.append(
      h('div', { class: 'chips' }, ...PERIODS.map(([k, n]) => h('button', { 'aria-pressed': String(histPeriod === k), onclick: () => { histPeriod = k; draw(); } }, n))),
      h('p', { class: 'small muted', style: 'margin:0' }, days ? `${md(from)} 〜 ${md(to)}` : '全期間'),
    );
    if (histTab === 'training') box.append(...trainingHistory(from, to));
    else box.append(...bodyHistory(histTab, from, to));
  }
  draw();
  cleanup.push(() => {});
}

// もらった応援の恒久履歴（宝物。7日を過ぎても・相手を非表示にしていても残る。ここからいつでも元に戻せる）
function cheerHistoryView(box, redraw) {
  const list = h('div', { class: 'stack' });
  const foot = h('div', {});
  box.append(h('p', { class: 'small muted', style: 'margin:0 0 10px' }, 'これまでにもらった応援はぜんぶ残ります。非表示にしても・相手を非表示にしても、ここからいつでも元に戻せます。'), list, foot);
  function drawList() {
    fill(list, ...(cheerHist.rows.length ? cheerHist.rows.map((c) => h('div', { class: 'card stack', style: 'gap:6px' },
      h('div', { class: 'small muted' }, `${c.from_name || 'トレーニー'}・${whenLabel(c.created_at)}`,
        !c.visible ? h('span', { class: 'pill', style: 'margin-left:6px' }, 'ひみつ・非公開') : null,
        c.blocked ? h('span', { class: 'pill', style: 'margin-left:6px' }, '非表示中') : null),
      h('div', {}, c.text),
      c.blocked || !c.visible ? h('div', { style: 'display:flex;gap:8px' },
        c.blocked ? h('button', { class: 'btn ghost small-btn', style: 'flex:1', onclick: async () => {
          try { await cloud.unblockByCheer(c.id); c.blocked = false; drawList(); toast('表示に戻しました'); } catch (e) { toast(e.message, true); }
        } }, '表示に戻す') : null,
        !c.visible ? h('button', { class: 'btn ghost small-btn', style: 'flex:1', onclick: async () => {
          try { await cloud.showCheer(c.id); c.visible = true; drawList(); toast('公開に戻しました'); } catch (e) { toast(e.message, true); }
        } }, '公開に戻す') : null) : null))
      : cheerHist.loading ? [h('div', { class: 'card muted' }, '読み込み中…')]
      : cheerHist.missing ? [h('div', { class: 'empty' }, h('b', {}, 'この機能はまだ使えません'))]
      : [h('div', { class: 'empty' }, h('b', {}, 'まだ応援は届いていません'), '共有ジムで誰かから応援をもらうと、ここに残ります。')]));
    fill(foot, cheerHist.done || !cheerHist.rows.length ? null
      : h('button', { class: 'btn block', disabled: cheerHist.loading, onclick: loadMore }, cheerHist.loading ? '読み込み中…' : 'もっと見る'));
  }
  async function loadMore() {
    cheerHist.loading = true;
    drawList();
    try {
      const before = cheerHist.rows.length ? cheerHist.rows[cheerHist.rows.length - 1].created_at : undefined;
      const rows = (await cloud.cheerHistory(before)) || [];
      if (rows.length < 60) cheerHist.done = true;
      cheerHist.rows = cheerHist.rows.concat(rows);
    } catch (e) {
      cheerHist.done = true;
      if (e.missing) cheerHist.missing = true;
      else toast(e.message, true);
    }
    cheerHist.loading = false;
    drawList();
  }
  if (!cheerHist.rows.length && !cheerHist.done) loadMore();
  else drawList();
}

// 月のカレンダー。やった日に部位の色の印。押すとその日の記録
function calendarCard(redraw) {
  const all = store.listWorkouts();
  const parts = I.partsByDate(all, store.exById);
  const ym = histMonth || today().slice(0, 7);
  const [Y, M] = ym.split('-').map(Number);
  const first = new Date(Y, M - 1, 1), daysIn = new Date(Y, M, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // 月曜はじまり
  const shift = (k) => { const d = new Date(Y, M - 1 + k, 1); histMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; redraw(); };
  const monthDays = Object.keys(parts).filter((d) => d.startsWith(ym)).length;
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(h('span', { class: 'cal-c empty' }));
  for (let dd = 1; dd <= daysIn; dd++) {
    const ds = `${ym}-${String(dd).padStart(2, '0')}`;
    const p = parts[ds];
    const cls = 'cal-c' + (p ? ' on' : '') + (ds === today() ? ' today' : '');
    const inner = [h('span', { class: 'cal-n' }, String(dd)), p ? h('span', { class: 'cal-dots' }, ...[...p].slice(0, 3).map((q) => h('i', { style: `background:${PART_COLOR[q] || '#9aa6b1'}` }))) : null];
    cells.push(p
      ? h('button', { class: cls, 'aria-label': `${M}月${dd}日の記録`, onclick: () => { const w = all.find((x) => x.date === ds && x.entries.length); if (w) openWorkoutDetail(w); } }, ...inner)
      : h('span', { class: cls }, ...inner));
  }
  return h('div', { class: 'card cal' },
    h('div', { class: 'cal-h' },
      h('button', { class: 'icon-btn', 'aria-label': '前の月', onclick: () => shift(-1) }, '‹'),
      h('b', {}, `${Y}年${M}月`), h('span', { class: 'small muted' }, `${monthDays}日 記録`),
      h('button', { class: 'icon-btn', 'aria-label': '次の月', disabled: ym >= today().slice(0, 7), onclick: () => shift(1) }, '›')),
    h('div', { class: 'cal-g' }, ...'月火水木金土日'.split('').map((c) => h('span', { class: 'cal-w' }, c)), ...cells),
    h('div', { class: 'cal-legend' }, ...PART_FILTERS.map((p) => h('span', {}, h('i', { style: `background:${PART_COLOR[p.id]}` }), p.name))));
}

// 種目ごとの伸び（日ごとの一番をグラフに）
function progressView(redraw) {
  const all = store.listWorkouts();
  const list = I.doneExercises(all, store.exById);
  if (!list.length) return [h('div', { class: 'empty' }, h('b', {}, 'まだ記録がありません'), '記録すると、種目ごとの伸びがここに出ます。')];
  if (!histEx || !list.some((x) => x.exId === histEx)) histEx = list[0].exId;
  const cur = list.find((x) => x.exId === histEx);
  const ex = cur.ex;
  const series = I.exerciseSeries(all, histEx, store.exById);
  const pb = I.personalBests(all, store.exById)[histEx];
  const sel = h('select', { class: 'in', id: 'pg-ex', onchange: (e) => { histEx = e.target.value; redraw(); } },
    ...list.map((x) => { const o = h('option', { value: x.exId }, `${x.ex.name}（${x.n}回）`); if (x.exId === histEx) o.selected = true; return o; }));
  const unit = ex.method === 'wr' ? 'kg' : ex.method === 'time' ? '秒' : ex.method === 'cardio' ? (series.some((p) => p.label.endsWith('km')) ? 'km' : '分') : '回';
  const what = ex.method === 'wr' ? '推定1RM（その日いちばん強かったセットから計算）' : ex.method === 'cardio' ? 'その日いちばん長かった記録' : 'その日いちばんの記録';
  const first = series[0], last = series[series.length - 1];
  const diff = series.length >= 2 ? Math.round((last.value - first.value) * 10) / 10 : null;
  return [
    h('label', { class: 'field', for: 'pg-ex' }, h('span', {}, '種目'), sel),
    h('div', { class: 'stats' },
      h('div', {}, h('b', { class: 'sm' }, pb ? pb.label : '—'), h('span', {}, pb ? `自己ベスト（${md(pb.date)}）` : '自己ベスト')),
      h('div', {}, h('b', {}, diff == null ? '—' : `${diff > 0 ? '+' : ''}${diff}${unit}`), h('span', {}, '最初→最新')),
      h('div', {}, h('b', {}, `${series.length}日`), h('span', {}, '記録した日'))),
    series.length >= 2
      ? h('div', { class: 'card chart' }, h('div', { class: 'small muted' }, what), lineChart(series, unit))
      : h('p', { class: 'small muted', style: 'margin:0' }, '2日以上記録すると、グラフが出ます。'),
    h('div', { class: 'card', style: 'padding:4px 14px' }, h('ul', { class: 'unlock-list' },
      ...series.slice().reverse().slice(0, 12).map((p) => h('li', {}, h('span', {}, `${md(p.date)}（${I.dowOf(p.date)}）`),
        h('span', {}, p.label, pb && p.date === pb.date && p.label === pb.label ? h('span', { class: 'pill reward', style: 'margin-left:6px' }, 'ベスト') : null))))),
  ];
}
// 折れ線（古い→新しい）。点の数が少なくても見やすいよう、上下に余白をとる
function lineChart(points, unit) {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const W = 340, H = 170, L = 40, R = 10, T = 12, B = 22;
  const vals = points.map((p) => p.value);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * 0.15, hi * 0.02, 0.5);
  lo -= pad; hi += pad;
  const t0 = new Date(points[0].date + 'T00:00').getTime(), t1 = Math.max(new Date(points[points.length - 1].date + 'T00:00').getTime(), t0 + 86400e3);
  const x = (d) => L + ((new Date(d + 'T00:00').getTime() - t0) / (t1 - t0)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': '記録の推移' });
  for (let i = 0; i <= 3; i++) {
    const v = lo + ((hi - lo) * i) / 3;
    svg.append(el('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#333a42', 'stroke-width': 1 }));
    const t = el('text', { x: L - 4, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 10, fill: '#b9c2ca' });
    t.textContent = `${Math.round(v * 10) / 10}`;
    svg.append(t);
  }
  [points[0].date, points[points.length - 1].date].forEach((d, i) => {
    const t = el('text', { x: i ? W - R : L, y: H - 6, 'text-anchor': i ? 'end' : 'start', 'font-size': 10, fill: '#b9c2ca' });
    t.textContent = md(d);
    svg.append(t);
  });
  svg.append(el('polyline', { points: points.map((p) => `${x(p.date)},${y(p.value)}`).join(' '), fill: 'none', stroke: '#39d9c6', 'stroke-width': 2 }));
  let best = points[0];
  points.forEach((p) => { if (p.value >= best.value) best = p; });
  points.forEach((p) => svg.append(el('circle', { cx: x(p.date), cy: y(p.value), r: p === best ? 4.5 : 3, fill: p === best ? '#f2c75c' : '#39d9c6' })));
  const u = el('text', { x: W - R, y: 9, 'text-anchor': 'end', 'font-size': 10, fill: '#b9c2ca' });
  u.textContent = unit;
  svg.append(u);
  return svg;
}

function trainingHistory(from, to) {
  const list = store.listWorkouts().filter((w) => w.date >= from && w.date <= to);
  if (!list.length) return [h('div', { class: 'empty' }, h('b', {}, 'この期間の記録はありません'), '記録タブかジムの「トレーニングを記録」から保存できます。')];
  const sum = I.periodSummary(list, store.exById, from, to);
  const byDate = {};
  list.forEach((w) => (byDate[w.date] = byDate[w.date] || []).push(w));
  const tiles = h('div', { class: 'stats' },
    h('div', {}, h('b', {}, `${sum.days}日`), h('span', {}, '記録した日')),
    h('div', {}, h('b', {}, `${sum.sets}`), h('span', {}, 'セット')),
    h('div', {}, h('b', {}, sum.volume >= 1000 ? `${(sum.volume / 1000).toFixed(1)}t` : `${sum.volume}kg`), h('span', {}, '挙げた重さの合計')));
  return [tiles].concat(Object.entries(byDate).map(([date, ws]) => h('div', { class: 'card' },
    h('b', {}, `${md(date)}（${'日月火水木金土'[new Date(date + 'T00:00').getDay()]}）`),
    ...ws.map((w) => h('button', { class: 'hist-item', onclick: () => openWorkoutDetail(w) },
      ...w.entries.map((en) => {
        const ex = store.exById(en.exId, en);
        return h('div', { class: 'hist-row' }, h('span', { class: 'pill' }, PART_FILTERS.find((q) => q.id === ex.part).name), h('span', {}, ex.name), h('small', { class: 'muted' }, setsSummary(ex, en.sets)));
      }),
      w.entries.length ? null : h('div', { class: 'small muted' }, 'ひとことのみ'),
      w.comment ? h('div', { class: 'small muted' }, '「' + w.comment + '」') : null)))));
}

function openWorkoutDetail(w) {
  const body = h('div', { class: 'sheet-body' },
    ...w.entries.map((en) => {
      const ex = store.exById(en.exId, en);
      return h('div', { class: 'card', style: 'margin-bottom:8px' }, h('b', {}, ex.name), h('div', { class: 'small muted' }, setsSummary(ex, en.sets)));
    }),
    w.comment ? h('p', { class: 'small' }, 'ひとこと: ' + w.comment) : null,
    h('p', { class: 'small muted' }, `保存 ${new Date(w.createdAt).toLocaleString('ja-JP')}${w.updatedAt !== w.createdAt ? ` ／ 更新 ${new Date(w.updatedAt).toLocaleString('ja-JP')}` : ''}`));
  const foot = h('div', { class: 'sheet-foot', style: 'flex-wrap:wrap' });
  const sh = openSheet({ title: `${md(w.date)} の記録`, body, foot, expandable: false });
  sh.sheet.style.height = 'auto';
  sh.sheet.style.maxHeight = '85dvh';
  foot.append(
    h('button', { class: 'btn primary', style: 'flex:1', onclick: () => { sh.close(); copyMenuToDraft(w); } }, 'このメニューで記録'),
    h('button', { class: 'btn', style: 'flex:1', onclick: () => { sh.close(); openTrainingSheet({ editId: w.id }); } }, '編集'),
    h('button', { class: 'btn ghost', style: 'flex:1', onclick: async () => {
      const ok = await confirmDialog('記録を削除', `${md(w.date)} の記録を削除します。EXP も計算し直されます。`, [{ label: 'やめる', value: null }, { label: '削除する', value: true, primary: true }]);
      if (!ok) return;
      store.deleteWorkout(w.id);
      sh.close();
      route();
      toast('削除しました', false, { label: '取り消す', fn: () => { store.restoreWorkout(w.id); route(); } });
    } }, '削除'),
  );
}

// 体重は折れ線（未記録の日で線を切る）、カロリーは棒。値の一覧も出す
function bodyHistory(kind, from, to) {
  const rows = store.listBody().filter((r) => r.date >= from && r.date <= to);
  if (kind === 'pfc') {
    const pr = rows.filter((r) => r.p != null || r.f != null || r.c != null);
    if (!pr.length) return [h('div', { class: 'empty' }, h('b', {}, 'PFC の記録はありません'), 'からだ記録で PFC を入力すると表示されます。')];
    const full = pr.filter((r) => r.p != null && r.f != null && r.c != null);
    const e = full.reduce((a, r) => ({ p: a.p + r.p * 4, f: a.f + r.f * 9, c: a.c + r.c * 4 }), { p: 0, f: 0, c: 0 });
    const sum = e.p + e.f + e.c;
    return [
      sum ? h('div', { class: 'card' }, h('b', {}, 'エネルギー比率（P/F/C すべて入力した日）'),
        h('div', { class: 'pfc-bar' }, ...[['p', '#3b82f6'], ['f', '#f08a3c'], ['c', '#e8b93c']].map(([k, c]) => h('i', { style: `width:${(e[k] / sum) * 100}%;background:${c}` }))),
        h('div', { class: 'small' }, `P ${Math.round((e.p / sum) * 100)}% ／ F ${Math.round((e.f / sum) * 100)}% ／ C ${Math.round((e.c / sum) * 100)}%（${full.length}日）`))
        : h('p', { class: 'small muted' }, 'P・F・C の3つがそろった日がないため、比率は出していません'),
      valueTable(pr.slice().reverse(), (r) => ['p', 'f', 'c'].map((k) => (r[k] == null ? '—' : `${r[k]}g`)).join(' / ')),
    ];
  }
  const key = kind === 'weight' ? 'weight' : 'kcal';
  const pts = rows.filter((r) => r[key] != null);
  if (!pts.length) return [h('div', { class: 'empty' }, h('b', {}, kind === 'weight' ? '体重の記録はありません' : 'カロリーの記録はありません'), '記録タブの「からだ」から入力できます。')];
  const vals = pts.map((r) => Number(r[key]));
  const out = [];
  if (kind === 'weight') {
    const last = pts[pts.length - 1];
    const diff = pts.length >= 2 ? (Math.round((Number(last.weight) - Number(pts[0].weight)) * 10) / 10) : null;
    out.push(h('div', { class: 'stats' },
      h('div', {}, h('b', {}, `${Number(last.weight).toFixed(1)}`), h('span', {}, `最新（${md(last.date)}）kg`)),
      h('div', {}, h('b', {}, diff == null ? '—' : `${diff > 0 ? '+' : ''}${diff.toFixed(1)}`), h('span', {}, diff == null ? '比較する記録がありません' : '期間の最初→最後 kg')),
      h('div', {}, h('b', {}, `${pts.length}日`), h('span', {}, '記録した日'))));
  } else {
    const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    out.push(h('div', { class: 'stats' },
      h('div', {}, h('b', {}, avg.toLocaleString()), h('span', {}, '平均 kcal')),
      h('div', {}, h('b', {}, Math.max(...vals).toLocaleString()), h('span', {}, '最高 kcal')),
      h('div', {}, h('b', {}, Math.min(...vals).toLocaleString()), h('span', {}, `最低 kcal（${pts.length}日）`))));
  }
  out.push(h('div', { class: 'card chart' }, chartSvg(kind, rows, key, from, to)));
  out.push(valueTable(pts.slice().reverse(), (r) => (kind === 'weight' ? `${Number(r.weight).toFixed(1)} kg` : `${Number(r.kcal).toLocaleString()} kcal`)));
  return out;
}

function valueTable(list, fmt) {
  return h('div', { class: 'card', style: 'padding:4px 14px' }, h('ul', { class: 'unlock-list' }, ...list.slice(0, 60).map((r) => h('li', {}, h('span', {}, md(r.date)), h('span', {}, fmt(r))))));
}

function chartSvg(kind, rows, key, from, to) {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const W = 340, H = 180, L = 40, R = 8, T = 10, B = 24;
  const pts = rows.filter((r) => r[key] != null);
  const first = from === '0000-00-00' ? pts[0].date : from;
  const t0 = new Date(first + 'T00:00').getTime(), t1 = Math.max(new Date(to + 'T00:00').getTime(), t0 + 86400e3);
  const vals = pts.map((r) => Number(r[key]));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (kind === 'kcal') lo = 0;
  const pad = kind === 'weight' ? Math.max(0.5, (hi - lo) * 0.15) : hi * 0.1;
  lo = kind === 'weight' ? lo - pad : 0; hi += pad;
  if (hi === lo) hi = lo + 1;
  const x = (d) => L + ((new Date(d + 'T00:00').getTime() - t0) / (t1 - t0)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': kind === 'weight' ? '体重の推移' : '摂取カロリー' });
  for (let i = 0; i <= 3; i++) {
    const v = lo + ((hi - lo) * i) / 3;
    svg.append(el('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#333a42', 'stroke-width': 1 }));
    const t = el('text', { x: L - 4, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 10, fill: '#b9c2ca' });
    t.textContent = kind === 'weight' ? v.toFixed(1) : Math.round(v).toLocaleString();
    svg.append(t);
  }
  [first, to].forEach((d, i) => {
    const t = el('text', { x: i ? W - R : L, y: H - 6, 'text-anchor': i ? 'end' : 'start', 'font-size': 10, fill: '#b9c2ca' });
    t.textContent = md(d);
    svg.append(t);
  });
  if (kind === 'kcal') {
    const bw = Math.max(2, Math.min(14, ((W - L - R) / Math.max(1, (t1 - t0) / 86400e3)) * 0.7));
    pts.forEach((r) => svg.append(el('rect', { x: x(r.date) - bw / 2, y: y(Number(r.kcal)), width: bw, height: y(0) - y(Number(r.kcal)), fill: '#39d9c6', rx: 1 })));
  } else {
    // 連続した日だけ線でつなぐ（未記録の日で線を切る）
    let seg = [];
    const flush = () => { if (seg.length > 1) svg.append(el('polyline', { points: seg.map(([a, b]) => `${a},${b}`).join(' '), fill: 'none', stroke: '#39d9c6', 'stroke-width': 2 })); seg = []; };
    let prev = null;
    pts.forEach((r) => {
      const gap = prev && (new Date(r.date + 'T00:00') - new Date(prev + 'T00:00')) / 86400e3 > 1;
      if (gap) flush();
      seg.push([x(r.date), y(Number(r.weight))]);
      prev = r.date;
    });
    flush();
    pts.forEach((r) => svg.append(el('circle', { cx: x(r.date), cy: y(Number(r.weight)), r: 3, fill: '#39d9c6' })));
  }
  return svg;
}

/* ============================================================
 * 成長
 * ============================================================ */
function renderGrowth() {
  const gr = growth();
  const look = myLook();
  const total = gr.total;
  const tl = levelOf(total);
  const shoulderLv = levelOf(gr.exp.shoulder).lv;
  view.append(
    h('div', { class: 'hero-char' }, h('div', { class: 'plate', 'aria-hidden': 'true' }), charEl(look, 'detail', { label: 'あなたのキャラクター', posed: true })),
    h('div', { class: 'name-row' }, h('h2', {}, state.profile.name || 'あなた'), h('span', { class: 'title-badge' }, titleName(state.profile.title))),
    h('div', { class: 'pad stack' },
      gr.preview ? h('p', { class: 'small', style: 'margin:0;text-align:center;color:var(--reward)' }, `見本の成長段階「${gr.name}」を表示中（設定で「実データ」に戻せます）`) : null,
      h('div', { class: 'stats' },
        h('div', {}, h('b', {}, `Lv.${tl.lv}`), h('span', {}, `総EXP ${total.toLocaleString()}`)),
        h('div', {}, h('b', {}, `${gr.days}日`), h('span', {}, '累計記録日')),
        h('div', {}, h('b', {}, `${gr.preview ? gr.week : I.weekProgress(store.listWorkouts(), today())}日`), h('span', {}, '今週の記録'))),
      gr.preview ? null : h('div', { class: 'card stack', style: 'gap:8px' },
        h('div', { style: 'display:flex;justify-content:space-between;align-items:baseline' }, h('b', {}, '今週の目標'), h('small', { class: 'muted' }, '週に何日やるか')),
        weekBar(),
        h('div', { class: 'chips' }, ...[1, 2, 3, 4, 5, 6, 7].map((n) => h('button', { 'aria-pressed': String(weekGoal() === n), onclick: () => { state.weekGoal = n; persist(); route(); } }, `週${n}日`)))),
      h('button', { class: 'btn primary lg block', onclick: openDressSheet }, '着せ替え'),
      h('h2', { class: 'sec' }, '部位の成長', h('small', {}, '鍛えた分だけ、少しずつ変わる')),
      h('div', { class: 'parts' }, ...PARTS.map((p) => {
        const l = levelOf(gr.exp[p.id]);
        const hot = p.id === 'shoulder' && shoulderStageFromExp(gr.exp.shoulder || 0) >= 3;
        return h('div', { class: 'part' + (hot ? ' hot' : '') },
          h('div', { class: 'h' }, h('b', {}, p.name), h('span', {}, `Lv.${l.lv}`)),
          h('div', { class: 'bar', role: 'progressbar', 'aria-label': `${p.name}の次のレベルまで`, 'aria-valuemin': 0, 'aria-valuemax': l.need, 'aria-valuenow': l.cur }, h('i', { style: `width:${Math.round((l.cur / l.need) * 100)}%` })),
          h('div', { class: 'n' }, `${l.cur} / ${l.need} EXP`),
          hot ? h('div', { class: 'tag' }, (TITLES.filter((x) => x.shoulder != null && shoulderStageFromExp(gr.exp.shoulder || 0) >= x.shoulder).pop() || {}).name || '肩幅成長中') : null,
          p.id === 'shoulder' ? (() => {
            const n = shoulderStageFromExp(gr.exp.shoulder || 0);
            return h('div', { class: 'n', style: 'color:var(--reward)' }, n >= SHOULDER_STEPS ? `肩幅 ${n}/${SHOULDER_STEPS}（最大）` : `肩幅 ${n}/${SHOULDER_STEPS}・次まで ${shoulderExpFor(n + 1) - (gr.exp.shoulder || 0)}EXP`);
          })() : null);
      })),
      h('h2', { class: 'sec' }, '解放'),
      h('ul', { class: 'unlock-list card', style: 'padding:4px 14px' },
        ...[['称号「コツコツ見習い」', 3], ['リストバンド', 7], ['称号「習慣の達人」', 30]].map(([n, days]) => h('li', {}, h('span', {}, n), gr.days >= days ? h('span', { class: 'pill reward' }, '解放済み') : h('span', { class: 'pill' }, `記録日 ${days}日で解放（あと${days - gr.days}日）`)))),
    ),
  );
}

/* ---------- 着せ替えパネル（着せ替えシートと初期設定で共用） ---------- */
function dressPanel(look, onChange, { titles = true, titleState } = {}) {
  let tab = 'hair';
  const wrap = h('div');
  const preview = h('div', { class: 'dress-preview' });
  const tabs = h('div', { class: 'seg', role: 'tablist', style: 'margin:10px 0' });
  const panel = h('div', { role: 'tabpanel' });
  wrap.append(preview, tabs, panel);
  const gr = growth();
  const unlockedBand = gr.days >= 7;
  function drawPreview() {
    fill(preview, charEl({ ...look, stages: stagesFromExp(gr.exp) }, 'detail', { label: '着せ替えのプレビュー', posed: true }));
  }
  function set(k, v) { look[k] = v; onChange(); drawPreview(); drawPanel(); }
  const sw = (list, key, colorOf) => h('div', { class: 'swatches' }, ...list.map((c) => h('button', { class: 'sw', 'aria-pressed': String(look[key] === c.id), onclick: () => set(key, c.id) }, h('i', { style: `background:${colorOf(c)}` }), c.name)));
  function drawPanel() {
    const T = [['hair', '髪'], ['face', '顔'], ['pose', 'ポーズ'], ['skin', '肌'], ['wear', 'ウェア']].concat(titles ? [['title', '称号']] : []);
    fill(tabs, ...T.map(([k, n]) => h('button', { role: 'tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; drawPanel(); } }, n)));
    fill(panel);
    if (tab === 'hair') {
      panel.append(h('div', { class: 'dress-sub' }, '髪型'),
        h('div', { class: 'opt-grid' }, ...HAIR_STYLES.map((s) => h('button', { class: 'opt', 'aria-pressed': String(look.hairStyle === s.id), onclick: () => set('hairStyle', s.id) }, headThumb({ ...look, hairStyle: s.id }), s.name))),
        h('div', { class: 'dress-sub' }, '髪色'), sw(HAIR_COLORS, 'hairColor', (c) => c.ramp[3]));
    } else if (tab === 'face') {
      panel.append(h('div', { class: 'dress-sub' }, '顔立ち（目の形・大きさ）'),
        h('div', { class: 'opt-grid' }, ...FACE_SHAPES.map((fs) => h('button', { class: 'opt', 'aria-pressed': String((look.faceShape || 'round') === fs.id), onclick: () => set('faceShape', fs.id) }, headThumb({ ...look, faceShape: fs.id }), fs.name))),
        h('div', { class: 'dress-sub' }, '表情（ジムや成長画面でこの顔になります）'),
        h('div', { class: 'opt-grid' }, ...FACES.map((f) => h('button', { class: 'opt', 'aria-pressed': String((look.face || 'smile') === f.id), onclick: () => set('face', f.id) }, headThumb({ ...look, face: f.id }), f.name))));
    } else if (tab === 'pose') {
      panel.append(h('div', { class: 'dress-sub' }, 'ポーズ（成長・着せ替え画面だけに反映されます。共有ジムでは種目に応じたポーズになります）'),
        h('div', { class: 'opt-grid' }, ...POSES.map((p) => h('button', { class: 'opt', 'aria-pressed': String((look.pose || 'stand') === p.id), onclick: () => set('pose', p.id) },
          charEl({ ...look, pose: p.id, stages: stagesFromExp(gr.exp) }, 'detail', { label: p.name, posed: true, fit: 64 }), p.name))));
    } else if (tab === 'skin') {
      panel.append(h('div', { class: 'dress-sub' }, '肌色（すべて最初から選べます）'), sw(SKINS, 'skin', (c) => c.ramp[3]));
    } else if (tab === 'wear') {
      panel.append(h('div', { class: 'dress-sub' }, 'トップス'),
        h('div', { class: 'opt-grid' }, ...TOPS.map((t) => h('button', { class: 'opt', 'aria-pressed': String(look.top === t.id), onclick: () => set('top', t.id) }, t.name))),
        h('div', { class: 'dress-sub' }, 'トップスの色'), sw(CLOTH_COLORS, 'topColor', (c) => c.hex),
        h('div', { class: 'dress-sub' }, 'ボトムス'),
        h('div', { class: 'opt-grid' }, ...BOTTOMS.map((t) => h('button', { class: 'opt', 'aria-pressed': String(look.bottom === t.id), onclick: () => set('bottom', t.id) }, t.name))),
        h('div', { class: 'dress-sub' }, 'ボトムスの色'), sw(CLOTH_COLORS, 'bottomColor', (c) => c.hex),
        h('div', { class: 'dress-sub' }, '小物'),
        h('div', { class: 'opt-grid' },
          h('button', { class: 'opt', 'aria-pressed': String(!look.wristband), onclick: () => set('wristband', false) }, 'なし'),
          h('button', { class: 'opt', 'aria-pressed': String(!!look.wristband), disabled: !unlockedBand, onclick: () => set('wristband', true) }, 'リストバンド', unlockedBand ? null : h('br'), unlockedBand ? null : h('small', { class: 'muted' }, '記録日7日で解放'))));
    } else if (tab === 'title' && titleState) {
      panel.append(h('ul', { class: 'unlock-list', style: 'padding:0' }, ...TITLES.map((t) => {
        const shSt = shoulderStageFromExp(gr.exp.shoulder || 0);
        const ok = t.id === 't_first' || (t.id === 't_3days' && gr.days >= 3) || (t.id === 't_30days' && gr.days >= 30) || (t.shoulder != null && shSt >= t.shoulder);
        return h('li', {}, h('span', {}, t.name, h('br'), h('small', { class: 'muted' }, ok ? '解放済み' : `解放条件: ${t.cond}`)),
          h('button', { class: 'btn ' + (titleState.id === t.id ? 'primary' : ''), disabled: !ok, 'aria-pressed': String(titleState.id === t.id), onclick: () => { titleState.id = t.id; onChange(); drawPanel(); } }, titleState.id === t.id ? '選択中' : '選ぶ'));
      })));
    }
  }
  drawPreview();
  drawPanel();
  return wrap;
}

function openDressSheet() {
  const look = { ...state.profile.look };
  const titleState = { id: state.profile.title };
  const unsaved = h('span', { class: 'unsaved', 'aria-live': 'polite' });
  const body = h('div', { class: 'sheet-body', style: 'padding-top:0' });
  let dirty = false;
  const panel = dressPanel(look, () => { dirty = true; unsaved.textContent = '未保存の変更があります'; }, { titleState });
  // プレビューはスクロールしても見えるように固定
  panel.firstChild.style.cssText = 'position:sticky;top:0;z-index:2;margin:0 -16px';
  body.append(panel);
  const cancel = h('button', { class: 'btn', onclick: () => sh.close('cancel') }, 'キャンセル');
  const apply = h('button', { class: 'btn primary', style: 'flex:1', onclick: () => {
    if (state.demo.failSave) {
      unsaved.textContent = '保存できませんでした。選択はそのままです。もう一度「適用」を押してください';
      unsaved.style.color = 'var(--error)';
      return;
    }
    state.profile.look = { ...look };
    state.profile.title = titleState.id;
    if (!persist()) return;
    store.profileChanged();
    dirty = false;
    sh.close('applied');
    toast('着せ替えを保存しました（この端末）');
    route();
  } }, '適用');
  const foot = h('div', { class: 'sheet-foot', style: 'flex-wrap:wrap' }, h('div', { style: 'width:100%' }, unsaved), cancel, apply);
  const sh = openSheet({ title: '着せ替え', body, foot, full: true, expandable: false });
}

/* ============================================================
 * 設定
 * ============================================================ */
function renderSettings() {
  const p = state.privacy;
  // 運営メニューは管理者だけに出す（サーバーに聞いてから足す）
  const adminBox = h('div', {});
  cloud.isAdmin().then((yes) => {
    if (!yes || !adminBox.isConnected) return;
    fill(adminBox, h('h2', { class: 'sec' }, '運営', h('small', {}, '管理者にだけ表示されます')),
      h('div', { class: 'list' }, h('a', { href: '#/settings/admin' }, h('span', {}, '運営メニュー'), h('span', { class: 'v' }, '通報・ひとこと・言葉 ›'))));
  }).catch(() => {});
  view.append(h('div', { class: 'pad stack' },
    h('div', { class: 'list' },
      h('a', { href: '#/settings/character' }, h('span', {}, 'キャラクター設定'), h('span', { class: 'v' }, `タイプ: ${state.profile.look.type === 'female' ? '女性' : '男性'} ›`)),
      cloud.enabled && cloud.user() ? h('a', { href: '#/settings/friends' }, h('span', {}, '仲間'), h('span', { class: 'v' }, '申請を見る・誘う ›')) : null,
      ...accountRows()),
    h('h2', { class: 'sec' }, '記録のデータ', h('small', {}, cloud.user() ? 'クラウドに保存（この端末にも控え）' : 'この端末のブラウザだけに保存')),
    dataCard(),
    h('h2', { class: 'sec' }, '共有ジムの公開', h('small', {}, '初期は非公開')),
    privacyToggles(p, () => { persist(); store.profileChanged(); }),
    h('h2', { class: 'sec' }, '表示'),
    h('div', { class: 'card', style: 'padding:4px 14px' }, (() => {
      const inp = h('input', { type: 'checkbox', id: 'rm', role: 'switch' });
      inp.checked = state.demo.reduceMotion;
      inp.onchange = () => { state.demo.reduceMotion = inp.checked; persist(); };
      return h('label', { class: 'toggle', for: 'rm' }, h('span', {}, '動きを減らす', h('br'), h('small', { class: 'muted' }, '端末の設定でも自動で有効')), inp);
    })()),
    h('h2', { class: 'sec' }, '契約'),
    h('div', { class: 'card small' }, '年会費 1,000円。税表示・更新方式・返金などの販売条件は未承認のため、課金は実装していません（Phase 4）。'),
    h('h2', { class: 'sec' }, '見た目の確認', h('small', {}, '記録には影響しません')),
    h('div', { class: 'card stack' },
      h('div', {}, h('div', { class: 'small muted', style: 'margin-bottom:4px' }, '成長の表示'),
        h('div', { class: 'seg' }, h('button', { 'aria-pressed': String(state.demo.growth === 'real'), onclick: () => { state.demo.growth = 'real'; persist(); route(); } }, '実データ'),
          ...Object.entries(GROWTH_PRESETS).map(([k, g]) => h('button', { 'aria-pressed': String(state.demo.growth === k), onclick: () => { state.demo.growth = k; persist(); route(); } }, '見本:' + g.name)))),
      h('div', {}, h('div', { class: 'small muted', style: 'margin-bottom:4px' }, 'ジムの見本参加者'),
        h('div', { class: 'seg' }, ...[0, 12, 20, 23].map((n) => h('button', { 'aria-pressed': String(state.demo.members === n), onclick: () => { state.demo.members = n; persist(); route(); } }, `${n}人`)))),
      h('a', { class: 'btn block', href: 'art-sheet.html' }, 'キャラ見本シートを開く'),
      h('button', { class: 'btn block', onclick: () => { state.onboarded = false; persist(); location.hash = '#/onboarding'; } }, '初期設定をやり直す'),
    ),
    adminBox,
  ));
}

/* ============================================================
 * 運営メニュー（管理者だけ。誰が管理者かはサーバーの admins 表で決まる）
 * ============================================================ */
const REASON_LABEL = { comment: 'ひとことが不適切', name: '名前が不適切', other: 'その他' };
const whenLabel = (iso) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 1 ? 'たった今' : m < 60 ? `${m}分前` : m < 1440 ? `${Math.floor(m / 60)}時間前` : `${Math.floor(m / 1440)}日前`;
};

function renderAdmin() {
  const box = h('div', { class: 'pad stack' });
  view.append(box);
  let tab = 'reports';
  let busy = false;

  // fn が false を返したら「取りやめ」として何もしない
  const run = async (fn, okMsg) => {
    if (busy) return;
    busy = true;
    try {
      if ((await fn()) === false) return;
      if (okMsg) toast(okMsg);
      await draw();
    } catch (e) { toast(e.message || 'できませんでした', true); } finally { busy = false; }
  };
  const clearComment = (row) => run(async () => {
    const ok = await confirmDialog('ひとことを削除', `「${row.comment}」を消します。トレーニングの記録そのものは本人のものなので残ります。`,
      [{ label: 'やめる', value: null }, { label: '削除する', value: true, primary: true }]);
    if (!ok) return false;
    await cloud.adminClearComment(row.workout_id);
  }, 'ひとことを削除しました');
  const suspend = (row) => run(async () => {
    const on = !row.suspended;
    const ok = await confirmDialog(on ? '共有ジムから外す' : '共有ジムに戻す',
      on ? 'この人のキャラとひとことを、全員のジムに表示しないようにします。本人の記録は消えません。' : 'この人を全員のジムに表示できるようにします。',
      [{ label: 'やめる', value: null }, { label: on ? '外す' : '戻す', value: true, primary: true }]);
    if (!ok) return false;
    await cloud.adminSetSuspended(row.target_user, on);
  }, '変更しました');

  function rowCard(row, extra) {
    return h('div', { class: 'card stack', style: 'gap:6px' },
      h('div', { class: 'small muted' }, `${row.display_name || '名前なし'}・${whenLabel(row.created_at || row.posted_at)}`,
        row.suspended ? h('b', { style: 'color:var(--danger,#e06)' }, '（停止中）') : null),
      h('div', {}, row.comment ? row.comment : h('span', { class: 'muted' }, 'ひとことなし')),
      extra,
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
        row.comment ? h('button', { class: 'btn', onclick: () => clearComment(row) }, 'ひとことを削除') : null,
        h('button', { class: 'btn ghost', onclick: () => suspend(row) }, row.suspended ? '共有ジムに戻す' : '共有ジムから外す')));
  }

  async function drawReports() {
    const rows = await cloud.adminReports();
    if (!rows.length) return [h('div', { class: 'card muted' }, '未対応の通報はありません。')];
    return rows.map((r) => {
      const card = rowCard(r, h('div', { class: 'small' }, `理由: ${REASON_LABEL[r.reason] || r.reason || '未記入'}　この人への通報 ${r.reports_total} 件`));
      card.append(h('div', { style: 'display:flex;gap:8px' },
        h('button', { class: 'btn ghost', style: 'flex:1', onclick: () => run(() => cloud.adminResolveReport(r.report_id, 'resolved'), '対応済みにしました') }, '対応済み'),
        h('button', { class: 'btn ghost', style: 'flex:1', onclick: () => run(() => cloud.adminResolveReport(r.report_id, 'rejected'), '問題なしにしました') }, '問題なし')));
      return card;
    });
  }
  async function drawComments() {
    const rows = await cloud.adminComments();
    if (!rows.length) return [h('div', { class: 'card muted' }, 'この7日間のひとことはありません。')];
    return rows.map((r) => rowCard(r, null));
  }
  async function drawWords() {
    const rows = await cloud.adminNgWords();
    const inp = h('input', { class: 'in', style: 'flex:1', placeholder: '例: ばかやろう', maxlength: 40 });
    const add = () => run(async () => {
      if (!inp.value.trim()) throw { quiet: true };
      await cloud.adminNgWord(inp.value, true);
    }, '追加しました');
    return [
      h('p', { class: 'small muted', style: 'margin:0' }, 'ここに入れた言葉は、ひとことと表示名に使えなくなります（全角・カタカナ・伏せ字にしても弾きます）。'),
      h('div', { style: 'display:flex;gap:8px' }, inp, h('button', { class: 'btn primary', onclick: add }, '追加')),
      h('div', { class: 'card', style: 'display:flex;flex-wrap:wrap;gap:6px' },
        ...rows.map((w) => h('button', {
          class: 'btn ghost', style: 'padding:4px 10px', title: '外す',
          onclick: () => run(async () => {
            const ok = await confirmDialog('言葉を外す', `「${w.word}」を使えるように戻します。`, [{ label: 'やめる', value: null }, { label: '外す', value: true, primary: true }]);
            if (!ok) throw { quiet: true };
            await cloud.adminNgWord(w.word, false);
          }, '外しました'),
        }, w.word, ' ✕'))),
    ];
  }

  async function draw() {
    const tabs = h('div', { class: 'seg', role: 'tablist' },
      ...[['reports', '通報'], ['comments', 'ひとこと'], ['words', '使えない言葉']].map(([id, name]) =>
        h('button', { role: 'tab', 'aria-selected': String(tab === id), onclick: () => { tab = id; draw(); } }, name)));
    fill(box, tabs, h('div', { class: 'card muted' }, '読み込み中…'));
    if (!(await cloud.isAdmin())) {
      fill(box, h('div', { class: 'card' }, '運営の権限がありません。'));
      return;
    }
    let items;
    try {
      items = tab === 'reports' ? await drawReports() : tab === 'comments' ? await drawComments() : await drawWords();
    } catch (e) {
      items = [h('div', { class: 'card' }, h('span', { class: 'err' }, e.message || '読み込めませんでした'))];
    }
    if (location.hash !== '#/settings/admin') return;
    fill(box, tabs, ...items);
  }
  draw();
}

function dataCard() {
  const st = store.stats();
  const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const r = store.importData(await f.text());
      toast(`読み込みました（トレーニング ${r.added} 件を追加）`);
      route();
    } catch (err) { toast(err.message || '読み込めませんでした', true); }
  } });
  return h('div', { class: 'card stack' },
    h('p', { class: 'small', style: 'margin:0' }, `トレーニング ${st.workouts} 件 ／ からだ記録 ${st.bodyDays} 日 ／ 約 ${Math.max(1, Math.round(st.bytes / 1024))} KB`),
    h('p', { class: 'small muted', style: 'margin:0' }, cloud.user() ? 'ログインすれば別の端末でも同じ記録が見られます。念のため、ときどき書き出して保管してください。' : '機種変更やブラウザのデータ削除で消えます。ときどき書き出して保管してください。'),
    h('button', { class: 'btn block', onclick: () => {
      const blob = new Blob([store.exportData({ name: state.profile.name, look: state.profile.look, title: state.profile.title })], { type: 'application/json' });
      const a = h('a', { href: URL.createObjectURL(blob), download: `kinniku-morimori-${today()}.json` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } }, 'バックアップを書き出す（JSON）'),
    h('button', { class: 'btn block', onclick: () => file.click() }, 'バックアップから読み込む'), file,
    h('button', { class: 'btn ghost block', onclick: async () => {
      const ok = await confirmDialog('すべて消去', 'この端末の記録・見た目・設定をすべて消します。元に戻せません。先に書き出しをおすすめします。', [{ label: 'やめる', value: null }, { label: 'すべて消去', value: true, primary: true }]);
      if (!ok) return;
      store.wipeAll();
      try { localStorage.removeItem(KEY); localStorage.removeItem(DRAFT_KEY); localStorage.removeItem('kmg2.demo.timer'); } catch (e) {}
      state = fresh(); location.hash = '#/onboarding'; route();
    } }, 'この端末のデータをすべて消去'));
}

function renderCharacterSettings() {
  const cur = state.profile.look.type;
  let next = cur;
  const box = h('div', { class: 'pad stack' });
  view.append(box);
  function draw() {
    const look = myLook();
    fill(box, 
      h('h2', { class: 'sec' }, 'キャラクタータイプ'),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'タイプ' },
        ...[['male', '男性'], ['female', '女性']].map(([t, n]) => h('button', { 'aria-pressed': String(next === t), onclick: () => { next = t; draw(); } }, n))),
      h('div', { class: 'card type-compare' },
        h('div', {}, charEl(look, 'detail', { label: '現在', fit: 140 }), h('div', { class: 'small muted' }, '現在')),
        h('div', { 'aria-hidden': 'true', style: 'font-size:20px;color:var(--sub)' }, '→'),
        h('div', {}, charEl({ ...look, type: next }, 'detail', { label: '変更後', fit: 140 }), h('div', { class: 'small muted' }, '変更後'))),
      h('p', { class: 'muted small', style: 'margin:0' }, '記録・EXP・称号・解放・髪型・色はそのまま引き継ぎます。何度でも無料で変更できます。'),
      h('button', { class: 'btn primary lg block', disabled: next === cur, onclick: async () => {
        const ok = await confirmDialog('タイプを変更', `${next === 'female' ? '女性' : '男性'}タイプに変更します。記録や外見の設定は消えません。`, [{ label: 'やめる', value: null }, { label: '変更する', value: true, primary: true }]);
        if (!ok) return;
        state.profile.look.type = next;
        persist();
        store.profileChanged();
        toast('タイプを変更しました');
        location.hash = '#/growth';
      } }, '変更する'),
    );
  }
  draw();
}

/* ============================================================
 * 友達（ジム仲間紹介）
 * 自分の紹介リンクを送り、開いた人とお互いに友達になる。友達かどうかで共有ジムの表示範囲は変えない（印だけ）。
 * ============================================================ */
function renderFriends() {
  const box = h('div', { class: 'pad stack' });
  view.append(box);
  let code = null;
  let friends = [];
  let loading = true;
  let missing = false;
  function draw() {
    const url = code ? location.origin + location.pathname + '#/invite/' + code : '';
    const asks = food.S.on ? food.askCard((ok) => { draw(); if (ok) reload(); }) : null;
    fill(box,
      asks,
      h('h2', { class: 'sec' }, '仲間を増やす'),
      food.S.on ? h('div', { class: 'card way' }, h('b', {}, 'ジムにいる人'), h('p', {}, 'その人を押して、名前の横の「＋仲間」。相手がOKすると仲間です。'), h('a', { class: 'btn block', href: '#/gym' }, 'ジムへ行く')) : null,
      h('div', { class: 'card way' }, h('b', {}, 'まだアプリを使っていない人'), h('p', {}, 'リンクを送ります。リンクを開いた人は、申請なしで仲間になります。'),
        h('button', { class: 'btn primary block', disabled: !code, onclick: () => shareInvite(url) }, 'リンクを送る'),
        h('button', { class: 'btn ghost block', disabled: !code, style: 'margin-top:8px', onclick: resetLink }, 'リンクを作り直す')),
      h('h2', { class: 'sec' }, '仲間の一覧', h('small', {}, friends.length ? `${friends.length}人` : '')),
      ...(loading ? [h('div', { class: 'card muted' }, '読み込み中…')]
        : missing ? [h('div', { class: 'empty' }, h('b', {}, 'この機能はまだ使えません'))]
        : friends.length ? friends.map((f) => h('div', { class: 'card buddy-row' },
            headThumb(safeLook(f.look)),
            h('div', { style: 'flex:1' }, h('div', {}, f.display_name), h('div', { class: 'small muted' }, titleName(f.title_id))),
            h('button', { class: 'btn ghost small-btn', onclick: () => removeFriend(f) }, '仲間をやめる')))
        : [h('div', { class: 'card muted' }, 'まだ仲間はいません。')]));
  }
  async function shareInvite(url) {
    const text = '一緒に筋肉モリモリジムで続けよう！このリンクから仲間になれます。';
    try {
      if (navigator.share) { await navigator.share({ title: '筋肉モリモリジム', text, url }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); toast('リンクをコピーしました'); } catch (e) { toast('コピーできませんでした', true); }
  }
  async function resetLink() {
    const ok = await confirmDialog('リンクを作り直す', '前に送ったリンクは使えなくなります。今の仲間はそのままです。', [{ label: 'やめる', value: null }, { label: '作り直す', value: true, primary: true }]);
    if (!ok) return;
    try { code = await cloud.resetInviteCode(); draw(); toast('新しいリンクにしました'); } catch (e) { toast(e.message, true); }
  }
  async function removeFriend(f) {
    const ok = await confirmDialog('仲間をやめる', `${f.display_name} さんを仲間から外します。お互いの食事は見えなくなります。`, [{ label: 'やめる', value: null }, { label: '外す', value: true, primary: true }]);
    if (!ok) return;
    try {
      await cloud.unfriend(f.friend_id);
      friends = friends.filter((x) => x.friend_id !== f.friend_id);
      draw();
      toast('仲間から外しました');
    } catch (e) { toast(e.message, true); }
  }
  const reload = async () => { try { friends = (await cloud.myFriends()) || []; } catch (e) {} draw(); };
  draw();
  (async () => {
    if (food.S.on) await food.load();
    try { code = await cloud.myInviteCode(); } catch (e) { if (e.missing) missing = true; }
    try { friends = (await cloud.myFriends()) || []; } catch (e) { if (e.missing) missing = true; }
    loading = false;
    draw();
  })();
}

/* ============================================================
 * ログイン（Supabase Auth）
 * ============================================================ */
// メールアドレスだけ端末に覚える（パスワードは覚えない。パスワードはブラウザの保存機能に任せる）
const MAIL_KEY = 'kmg2.auth.email';
const savedMail = () => { try { return localStorage.getItem(MAIL_KEY) || ''; } catch (e) { return ''; } };
const rememberMail = (mail, on) => { try { on && mail ? localStorage.setItem(MAIL_KEY, mail) : localStorage.removeItem(MAIL_KEY); } catch (e) {} };

let loggingIn = false; // ログインが通ってから画面が切り替わるまで
function renderAuth() {
  loggingIn = false;
  let mode = savedMail() ? 'login' : 'signup'; // signup | login | forgot | sent
  let sentTo = savedMail();
  let remember = true; // 初期はオン。切ると次回から空欄で開く
  const wrap = h('div', { class: 'onb' });
  view.append(wrap);
  function draw(msg = '', bad = false) {
    fill(wrap);
    const hero = heroBlock();
    const body = h('div', { class: 'pad stack' });
    const email = h('input', { class: 'in', id: 'au-mail', type: 'email', autocomplete: 'email', inputmode: 'email', placeholder: 'you@example.com', value: sentTo });
    const pw = h('input', { class: 'in', id: 'au-pw', type: 'password', autocomplete: mode === 'signup' ? 'new-password' : 'current-password', placeholder: '8文字以上' });
    const note = h('p', { class: bad ? 'err' : 'small muted', role: bad ? 'alert' : 'status', style: 'margin:0' }, msg);
    const btn = h('button', { class: 'btn primary lg block' });
    const run = async (fn) => {
      btn.disabled = true;
      const label = btn.textContent;
      if (mode === 'login') btn.textContent = 'ログインしています…';
      else if (mode !== 'sent') btn.textContent = '送信しています…';
      try { await fn(); } catch (e) { draw(e.message, true); } finally { btn.disabled = false; if (!loggingIn) btn.textContent = label; }
    };
    if (mode === 'sent') {
      body.append(h('h2', { class: 'sec' }, '確認メールを送りました'),
        h('p', { style: 'margin:0' }, `${sentTo} に届いたメールのリンクを開くと登録が完了します。届かない時は迷惑メールフォルダも確認してください。`),
        note,
        h('button', { class: 'btn block', onclick: () => run(async () => { await cloud.resendConfirm(sentTo); draw('もう一度送りました'); }) }, '確認メールを再送'),
        h('button', { class: 'btn ghost block', onclick: () => { mode = 'login'; draw(); } }, 'ログイン画面へ'));
      wrap.append(hero, body);
      return;
    }
    body.append(h('div', { class: 'seg', role: 'tablist' },
      h('button', { role: 'tab', 'aria-selected': String(mode === 'signup'), onclick: () => { mode = 'signup'; draw(); } }, 'はじめる'),
      h('button', { role: 'tab', 'aria-selected': String(mode === 'login' || mode === 'forgot'), onclick: () => { mode = 'login'; draw(); } }, 'ログイン')));
    const keep = h('input', { type: 'checkbox', id: 'au-keep', role: 'switch' });
    keep.checked = remember;
    keep.onchange = () => (remember = keep.checked);
    const form = h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); btn.click(); } },
      h('label', { class: 'field', for: 'au-mail' }, h('span', {}, 'メールアドレス'), email),
      mode !== 'forgot' ? h('label', { class: 'field', for: 'au-pw' }, h('span', {}, 'パスワード（8文字以上）'), pw) : null,
      mode !== 'forgot' ? h('label', { class: 'toggle', for: 'au-keep' },
        h('span', {}, 'メールアドレスを覚える', h('br'), h('small', { class: 'muted' }, '次から入力しなくて済みます')), keep) : null,
      note, btn);
    body.append(form);
    const valid = () => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) { draw('メールアドレスの形式を確認してください', true); return false; }
      if (mode !== 'forgot' && pw.value.length < 8) { sentTo = email.value.trim(); draw('パスワードは8文字以上にしてください', true); return false; }
      return true;
    };
    if (mode === 'signup') {
      btn.textContent = 'アカウントを作る';
      btn.onclick = () => valid() && run(async () => {
        sentTo = email.value.trim();
        const r = await cloud.signUp(sentTo, pw.value);
        rememberMail(sentTo, remember);
        if (r.needsConfirm) { mode = 'sent'; draw(); }
      });
      body.append(h('p', { class: 'small muted', style: 'margin:0' },
        '記録はクラウドに保存されるので、機種変更してもそのまま続けられます。共有ジムで他の人と一緒に続けるにもアカウントが要ります。'),
        h('p', { class: 'small muted', style: 'margin:0' }, '登録後に届く確認メールのリンクを開いてください。ログイン状態はこの端末に保持されます（共有の端末では使い終わったらログアウトしてください）。'));
    } else if (mode === 'login') {
      btn.textContent = 'ログイン';
      btn.onclick = () => valid() && run(async () => { sentTo = email.value.trim(); loggingIn = true; try { await cloud.signIn(sentTo, pw.value); } catch (e) { loggingIn = false; throw e; } rememberMail(sentTo, remember); });
      body.append(h('button', { class: 'btn ghost block', onclick: () => { sentTo = email.value.trim(); mode = 'forgot'; draw(); } }, 'パスワードを忘れた'),
        h('p', { class: 'small muted', style: 'margin:0' }, '一度ログインすれば、ログアウトするまでこの端末では入力なしで開けます。パスワードはブラウザの「パスワードを保存しますか？」で保存すると、次から自動で入ります。'));
    } else {
      btn.textContent = '再設定のメールを送る';
      btn.onclick = () => valid() && run(async () => { sentTo = email.value.trim(); await cloud.resetPassword(sentTo); draw('再設定のメールを送りました。リンクを開くと新しいパスワードを設定できます'); });
    }
    wrap.append(hero, body);
    if (msg && mode !== 'forgot') pw.value = '';
  }
  draw();
  // 接続の準備は裏で進む。だめだった時だけ知らせる（入力中の内容は消さない）
  cloud.init().then(() => {
    if (cloud.ready() || !wrap.isConnected) return;
    const n = wrap.querySelector('form [role="status"]');
    if (n) { n.className = 'err'; n.textContent = 'サーバーに接続できません。通信を確認して、ページを読み込み直してください'; }
  });
}

function renderPasswordReset() {
  const box = h('div', { class: 'pad stack' });
  view.append(box);
  const pw = h('input', { class: 'in', id: 'np', type: 'password', autocomplete: 'new-password', placeholder: '8文字以上' });
  const msg = h('p', { class: 'err', role: 'alert' });
  box.append(h('h2', { class: 'sec' }, '新しいパスワード'), h('label', { class: 'field', for: 'np' }, h('span', {}, '新しいパスワード（8文字以上）'), pw), msg,
    h('button', { class: 'btn primary lg block', onclick: async () => {
      if (pw.value.length < 8) { msg.textContent = '8文字以上にしてください'; return; }
      try { await cloud.updatePassword(pw.value); toast('パスワードを変更しました'); location.hash = '#/gym'; } catch (e) { msg.textContent = e.message; }
    } }, '変更する'));
}

// クラウドに送るプロフィール（体型は記録から計算した段階を添える。他の人のジムでの見た目になる）
function profileRow() {
  const x = store.expSummary();
  const { stages, frame, ...look } = state.profile.look;
  return {
    display_name: (state.profile.name || 'トレーニー').slice(0, 16),
    look: { ...look, stages: stagesFromExp(x.exp) },
    title_id: state.profile.title || 't_first',
    join_gym: !!state.privacy.join,
    show_name: !!state.privacy.name,
    show_content: !!state.privacy.content,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tokyo',
    onboarded_at: state.onboarded ? state.onboardedAt || new Date().toISOString() : null,
  };
}
store.setProfileSource(profileRow);

// ログイン直後: 記録とプロフィールを取り込み、ログインなしの記録があれば移すか確認
let afterLoginRunning = false;
let loadedUser = null; // クラウドから読み込み済みの利用者
async function afterLogin() {
  const u = cloud.user();
  if (!u || afterLoginRunning) return;
  afterLoginRunning = true;
  try {
    if (state.userId && state.userId !== u.id) {
      // 別の人に切り替わった: 前の人の見た目・設定を持ち込まない
      const keep = { demo: state.demo };
      state = { ...fresh(), ...keep };
    }
    state.userId = u.id;
    store.setUser(u.id);
    const [prof] = await Promise.all([cloud.fetchProfile(), store.pull()]);
    loadedUser = u.id;
    if (prof) {
      const { stages, ...look } = prof.look || {};
      state.profile = { name: prof.display_name, look: { ...DEFAULT_LOOK, stages: undefined, frame: undefined, ...look }, title: prof.title_id };
      state.privacy = { join: prof.join_gym, name: prof.show_name, content: prof.show_content };
      state.onboarded = !!prof.onboarded_at;
      state.onboardedAt = prof.onboarded_at;
      store.profileChanged(); // 体つき（成長段階）を最新の計算で送り直す
    } else if (state.onboarded) {
      store.profileChanged(); // ログインなしで作ったキャラをアカウントへ
    }
    persist();
    const g = store.guestSummary();
    if (g) {
      const ok = await confirmDialog('この端末の記録を移しますか？', `ログインなしで保存した記録（トレーニング ${g.workouts} 件・からだ ${g.bodyDays} 日）があります。このアカウントに移しますか？ 元のデータは消しません。`,
        [{ label: 'あとで', value: null }, { label: '移す', value: true, primary: true }]);
      if (ok) toast(`${store.migrateGuest()} 件の記録を移しました`);
    }
    store.flush(); // 送信は裏で行い、画面を待たせない
  } catch (e) {
    toast('クラウドから読み込めませんでした: ' + e.message, true);
  } finally {
    afterLoginRunning = false;
  }
}

async function logout() {
  const st = store.syncStatus();
  if (st.pending) {
    const c = await confirmDialog('送信していない記録があります', `まだクラウドに送れていない変更が ${st.pending} 件あります。`, [
      { label: 'やめる', value: null }, { label: '送ってから', value: 'send', primary: true }, { label: '書き出してから', value: 'export' }, { label: '捨ててログアウト', value: 'discard' }]);
    if (!c) return;
    if (c === 'send') { await store.flush(); if (store.syncStatus().pending) { toast('送信できませんでした。電波の良い所でもう一度', true); return; } }
    if (c === 'export') exportBackup();
  }
  const uid = cloud.user()?.id;
  await cloud.signOut();
  if (uid) store.clearUserCache(uid); // 別の人に前の記録を見せない
  try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
  store.setUser(null);
  food.reset();
  field = { uid: null, gym: [], at: 0 };
  loadedUser = null;
  const keep = { demo: state.demo };
  state = { ...fresh(), ...keep };
  persist();
  location.hash = '#/auth';
  route();
}

function accountRows() {
  if (!cloud.enabled) return [h('div', {}, h('span', {}, 'アカウント'), h('span', { class: 'v' }, 'ログインなし（この端末だけ）'))];
  const u = cloud.user();
  if (!u) return [h('div', {}, h('span', {}, 'アカウント'), h('span', { class: 'v' }, 'ログインなし')),
    h('button', { onclick: () => { location.hash = '#/auth'; route(); } }, h('span', {}, 'ログイン・アカウント作成'), h('span', { class: 'v' }, '›'))];
  const st = store.syncStatus();
  return [
    h('div', {}, h('span', {}, 'アカウント'), h('span', { class: 'v' }, u.email)),
    h('div', {}, h('span', {}, '同期'), h('span', { class: 'v' }, syncLabel(st))),
    ...store.conflicts().map((c) => h('div', { style: 'flex-wrap:wrap' },
      h('span', { class: 'small' }, `${c.local.date} の記録が別の端末と食い違っています`),
      h('span', { style: 'display:flex;gap:6px' },
        h('button', { class: 'btn', style: 'min-height:36px', onclick: () => { store.resolveConflict(c.id, 'remote'); route(); } }, 'クラウドを使う'),
        h('button', { class: 'btn', style: 'min-height:36px', onclick: () => { store.resolveConflict(c.id, 'local'); route(); } }, 'この端末を使う')))),
    h('button', { onclick: logout }, h('span', {}, 'ログアウト'), h('span', { class: 'v' }, '›')),
  ];
}
function syncLabel(st) {
  if (st.state === 'local') return 'この端末だけ';
  if (st.conflicts) return `食い違い ${st.conflicts} 件`;
  if (st.state === 'syncing') return '送信中…';
  if (st.state === 'offline') return `オフライン（${st.pending} 件あとで送信）`;
  if (st.state === 'error') return `送信待ち ${st.pending} 件（再試行します）`;
  if (st.pending) return `送信待ち ${st.pending} 件`;
  return 'クラウドに保存済み';
}
function exportBackup() {
  const blob = new Blob([store.exportData({ name: state.profile.name, look: state.profile.look, title: state.profile.title })], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `kinniku-morimori-${today()}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// 画面上部の帯に同期の状態を出す（保存がサーバーで確定する前に「保存済み」と言わない）
// 送信が遅れている・オフライン・食い違いがある時だけ、右上に小さく出す（保存済みの時は何も出さない）
store.onSync((st) => {
  const pill = document.getElementById('sync-pill');
  if (!pill) return;
  const show = cloud.enabled && cloud.user() && (st.conflicts || st.pending || st.state === 'offline' || st.state === 'error');
  pill.hidden = !show;
  if (!show) return;
  pill.textContent = st.conflicts ? `食い違い ${st.conflicts}` : st.state === 'offline' ? `オフライン・未送信 ${st.pending}` : st.state === 'syncing' ? '送信中…' : `未送信 ${st.pending}`;
  pill.classList.toggle('warn', !!st.conflicts || st.state === 'error');
});

// 画面に出している内容の目印。クラウドから読んで変わった時だけ描き直す
const viewStamp = () => JSON.stringify([state.onboarded, state.profile, state.privacy, store.listWorkouts().map((w) => [w.id, w.updatedAt, w.version]), store.listBody()]);
// 入力中・シートを開いている時は描き直さない（記録や入力が消えたように見えるため）
const busyNow = () => sheetStack.length > 0 || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
async function refreshFromCloud(before = viewStamp()) {
  await afterLogin();
  if (!cloud.user()) { store.setUser(null); route(); return; }
  if (viewStamp() !== before && !busyNow()) route();
}

/* ---------- 食堂（食事の記録） ---------- */
const partName = (ex) => PART_FILTERS.find((q) => q.id === ex.part)?.name || '';
const food = createFood({
  h, fill, view, toast, charEl, headThumb, openSheet, confirmDialog, safeLook, myLook, titleName, whenLabel, menuOf, cloud, store, reduceMotion, partName, partShort,
  partsOf: (entries) => [...new Set((entries || []).map((e) => partName(store.exById(e.exId, e))))].filter(Boolean),
  myName: () => state.profile.name,
  go: (hash) => { if (location.hash === hash) route(); else location.hash = hash; },
  refresh: () => fieldApi?.refresh(),
  openMe: () => { openMine = true; if (fieldApi?.eat) fieldApi.refresh(); else location.hash = '#/shokudo'; },
  // 食堂がサーバーに入っているかが分かった時・コメントが届いた時に、上のタブへ反映する
  onSwitch: () => {
    const path = location.hash.replace(/^#/, '') || '/gym';
    if (!food.S.on && (FOOD_PATHS.includes(path) || path === '/team')) { location.hash = '#/gym'; return; }
    if (!$('#top').hidden && (PAIR[path] || FOOD_PATHS.includes(path) || path === '/team')) $('#lens').hidden = !food.S.on;
    $('#nav-team').hidden = !food.S.on;
    drawLensBadge();
  },
});

async function boot() {
  let early = false;
  if (cloud.enabled) {
    // 前にログインした端末なら、控えの記録で先に画面を出す。サーバーの確認と最新の取り込みは裏で行う
    const u = cloud.rememberedUser?.();
    const connecting = cloud.init(); // 画面を出す前に接続を始めておく（ジムの読み込みはこれを待つ）
    early = !!u && state.userId === u.id && state.onboarded;
    const quick = early || !u; // ログインしたことがない端末は、すぐログイン画面を出す
    if (early) store.setUser(u.id);
    const mailLink = /[?&](code|error)=/.test(location.search); // 確認メール・再設定のリンクから来た時は結果を待つ
    if (quick && !mailLink) route();
    else fill(view, h('div', { class: 'empty', style: 'padding-top:40vh' }, h('b', {}, '読み込んでいます…')));
    const before = viewStamp();
    let recovery = false;
    cloud.onAuth((event) => {
      if (event === 'PASSWORD_RECOVERY') { recovery = true; location.hash = '#/auth/reset'; route(); return; }
      // 画面に戻るたびにも SIGNED_IN が届くので、同じ人なら読み直さない（入力中の画面が閉じるのを防ぐ）
      if (event === 'SIGNED_IN' && booted && cloud.user()?.id !== loadedUser) afterLogin().then(() => route());
      if (event === 'SIGNED_OUT' && booted) route();
    });
    let booted = false;
    await connecting;
    booted = true;
    if (cloud.ready()) {
      if (cloud.user()) {
        if (early && !mailLink) refreshFromCloud(before);
        else { await afterLogin(); if (!recovery) route(); }
      } else {
        store.setUser(null);
        if (early || !quick || mailLink) route(); // ログインの期限が切れていた
      }
    } else if (!early) route();
  } else route();
  // 画面に戻った時に送信待ちを再送
  document.addEventListener('visibilitychange', () => { if (!document.hidden) store.flushSoon(200); });
}
boot();
