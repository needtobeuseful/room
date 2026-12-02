// Модели мебели. Каждая собирается кодом из простых фигур - никаких
// файлов моделей скачивать не нужно, и стиль получается единым low-poly.
//
// Договорённость для всех моделей:
//  - одна клетка = 1 единица, размер модели берётся из catalog.json (w, d, h);
//  - мебель для пола: центр основания в (0, 0, 0), лицом к +z;
//  - мебель для стены: центр в (0, 0, 0), задней стороной на плоскости z = 0, лицом к +z.
// Чтобы добавить предмет: запись в catalog.json и функция-строитель ниже
// с тем же id. Без строителя предмет нарисуется простым блоком.
// Обоям и полу строители не нужны: их образец собирается по их цветам.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { applyFinish, DEFAULT_THEME, floorMaterial, floorTexture, wallTexture } from './finish.js';

const C = {
  dark: 0x2c303b,
  darker: 0x1d2028,
  wood: 0x9c6b47,
  woodLight: 0xc08a5c,
  woodDark: 0x6e4a33,
  red: 0xd9443d,
  white: 0xeef0f4,
  blue: 0x5577e8,
  blueLight: 0x7d97f0,
  green: 0x4fae6c,
  greenDark: 0x2f8653,
  pot: 0xc9724b,
  metal: 0x3b404c,
  rug: 0x8a97ad,
  rugInner: 0xa3aec1,
  cyan: 0x3ff0de,
  warm: 0xffb45c,
};

// --- кэш материалов и форм: одинаковые детали не создаются заново ---

const materials = new Map();
export function mat(color, { rough = 0.78, metal = 0.04, emissive = 0x000000, glow = 0, flat = false } = {}) {
  const key = [color, rough, metal, emissive, glow, flat].join('|');
  if (!materials.has(key)) {
    materials.set(key, new THREE.MeshStandardMaterial({
      color, roughness: rough, metalness: metal, emissive, emissiveIntensity: glow, flatShading: flat,
    }));
  }
  return materials.get(key);
}

const geometries = new Map();
function roundedBox(w, h, d, r) {
  const radius = Math.max(0, Math.min(r, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002));
  const key = `${w}|${h}|${d}|${radius.toFixed(3)}`;
  if (!geometries.has(key)) {
    geometries.set(key, radius > 0.006 ? new RoundedBoxGeometry(w, h, d, 2, radius) : new THREE.BoxGeometry(w, h, d));
  }
  return geometries.get(key);
}

function place(g, geometry, material, x, y, z) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  return m;
}

const box = (g, w, h, d, material, x = 0, y = 0, z = 0, r = 0.035) => place(g, roundedBox(w, h, d, r), material, x, y, z);
const cylinder = (g, rTop, rBottom, h, material, x = 0, y = 0, z = 0, segments = 18) =>
  place(g, new THREE.CylinderGeometry(rTop, rBottom, h, segments), material, x, y, z);
function blob(g, radius, material, x, y, z, sx = 1, sy = 1, sz = 1, detail = 0) {
  const m = place(g, new THREE.IcosahedronGeometry(radius, detail), material, x, y, z);
  m.scale.set(sx, sy, sz);
  return m;
}

// Мягкое свечение вместо настоящих источников света: лампы и неон
// светятся, но сцене не нужно пересобирать шейдеры при каждой покупке
let glowTexture = null;
function makeGlowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function glow(g, color, size, x, y, z, opacity = 0.5) {
  glowTexture ??= makeGlowTexture();
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  sprite.scale.set(size, size, 1);
  sprite.position.set(x, y, z);
  sprite.renderOrder = 10;
  sprite.userData.glow = { base: opacity };
  g.add(sprite);
  return sprite;
}

// Пятно света на полу или стене - та же текстура, но плоская
function lightPool(g, color, size, x, y, z, opacity = 0.35, rotateX = -Math.PI / 2) {
  glowTexture ??= makeGlowTexture();
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({
    map: glowTexture, color, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  m.rotation.x = rotateX;
  m.position.set(x, y, z);
  m.renderOrder = 9;
  m.userData.glow = { base: opacity };
  g.add(m);
  return m;
}

// Детерминированный «случайный» генератор: книги на полке всегда одинаковые
function seeded(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// --- мебель для пола ---

function bed(g, t) {
  const W = t.w - 0.12, D = t.d - 0.12;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    box(g, 0.14, 0.12, 0.14, mat(C.woodDark), sx * (W / 2 - 0.1), 0.06, sz * (D / 2 - 0.1));
  }
  box(g, W, 0.28, D, mat(C.wood), 0, 0.26, 0, 0.05);
  // Матрас: верх - на 0.65, от изголовья до края в ногах
  box(g, W - 0.1, 0.26, D - 0.18, mat(C.white), 0, 0.52, 0.04, 0.08);
  duvet(g, { w: W - 0.1, top: 0.65, z0: -D / 2 + 0.8, z1: D / 2 - 0.015, color: C.blue, fold: C.blueLight, cells: 4 });
  box(g, 0.78, 0.17, 0.42, mat(C.white, { rough: 0.9 }), -0.42, 0.72, -D / 2 + 0.42, 0.085);
  box(g, 0.78, 0.17, 0.42, mat(C.white, { rough: 0.9 }), 0.42, 0.72, -D / 2 + 0.42, 0.085);
  box(g, W, 1.05, 0.14, mat(C.wood), 0, 0.55, -D / 2 + 0.07, 0.05);
}

// Стёганое одеяло: сверху - пухлые квадратики с прострочкой между ними, по
// бокам гладкое. Свой материал, непрозрачный (canvasMaterial - прозрачный,
// он для вывесок)
const quilts = new Map();
function quiltMaterial(color, cells) {
  const key = `${color}|${cells}`;
  if (!quilts.has(key)) {
    const size = 256, step = size / cells;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const base = new THREE.Color(color);
    const css = (c) => `#${c.getHexString()}`;
    const light = base.clone().lerp(new THREE.Color(0xffffff), 0.18), dark = base.clone().multiplyScalar(0.82);
    for (let i = 0; i < cells; i++) {
      for (let j = 0; j < cells; j++) {
        const cx = (i + 0.5) * step, cy = (j + 0.5) * step;
        const puff = ctx.createRadialGradient(cx - step * 0.12, cy - step * 0.14, step * 0.05, cx, cy, step * 0.74);
        puff.addColorStop(0, css(light));
        puff.addColorStop(0.55, css(base));
        puff.addColorStop(1, css(dark));
        ctx.fillStyle = puff;
        ctx.fillRect(i * step, j * step, step, step);
      }
    }
    ctx.strokeStyle = css(base.clone().multiplyScalar(0.68));
    ctx.lineWidth = 2.4;
    ctx.setLineDash([7, 5]);
    for (let k = 0; k <= cells; k++) {
      ctx.beginPath(); ctx.moveTo(k * step, 0); ctx.lineTo(k * step, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k * step); ctx.lineTo(size, k * step); ctx.stroke();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    quilts.set(key, new THREE.MeshStandardMaterial({ map: texture, roughness: 0.95 }));
  }
  return quilts.get(key);
}

// Одеяло на кровати. Матрас шириной w, его верх - на высоте top; одеяло
// лежит на нём от z0 (у подушек) до z1 (в ногах) и мягко свешивается с
// боков на hang - не шире матраса больше чем на пару сантиметров, как
// настоящее. У изголовья край отогнут: валик светлой изнанкой вверх
function duvet(g, { w, top, z0, z1, color, fold, cells = 3, hang = 0.13 }) {
  const W = w + 0.07, thick = 0.055;
  const side = mat(color, { rough: 0.95 });
  // Грани коробки: справа, слева, сверху, снизу, спереди, сзади - стёжка только сверху
  const body = place(g, roundedBox(W, thick + hang, z1 - z0, 0.06), [side, side, quiltMaterial(color, cells), side, side, side],
    0, top + (thick - hang) / 2, (z0 + z1) / 2);
  body.userData.duvet = true;
  box(g, W + 0.012, 0.075, 0.21, mat(fold, { rough: 0.9 }), 0, top + thick + 0.012, z0 + 0.1, 0.036).userData.duvet = true;
}

function desk(g, t) {
  const W = t.w - 0.1, D = t.d - 0.1;
  box(g, W, 0.08, D, mat(C.dark), 0, 0.78, 0, 0.03);
  box(g, W, 0.025, 0.03, mat(C.red, { emissive: C.red, glow: 0.35 }), 0, 0.78, D / 2);
  for (const sx of [-1, 1]) {
    box(g, 0.08, 0.74, D - 0.1, mat(C.darker), sx * (W / 2 - 0.12), 0.37, 0);
    box(g, 0.09, 0.5, 0.03, mat(C.red), sx * (W / 2 - 0.12), 0.42, D / 2 - 0.1);
  }
  const screen = mat(0x16223a, { emissive: 0x5c8cff, glow: 0.55 });
  [[-0.92, 0.34], [0, 0], [0.92, -0.34]].forEach(([x, angle]) => {
    const monitor = new THREE.Group();
    box(monitor, 0.86, 0.5, 0.05, mat(C.darker), 0, 0, 0, 0.02);
    box(monitor, 0.8, 0.44, 0.01, screen, 0, 0, 0.03, 0);
    monitor.position.set(x, 1.24, -D / 2 + 0.2 + Math.abs(angle) * 0.35);
    monitor.rotation.y = angle;
    g.add(monitor);
    box(g, 0.05, 0.36, 0.05, mat(C.metal), x, 0.98, -D / 2 + 0.16 + Math.abs(angle) * 0.35);
  });
  box(g, 0.28, 0.02, 0.18, mat(C.metal), 0, 0.83, -D / 2 + 0.17);
  box(g, 0.95, 0.03, 0.26, mat(0x2b2b30, { emissive: 0xff8a3d, glow: 0.9 }), 0, 0.835, 0.12, 0.01);
  box(g, 0.08, 0.03, 0.12, mat(C.darker, { emissive: C.red, glow: 0.4 }), 0.66, 0.835, 0.16, 0.015);
  glow(g, 0xff9a4d, 0.9, 0, 0.9, 0.15, 0.35);
}

function chair(g) {
  for (let i = 0; i < 5; i++) {
    const leg = box(g, 0.36, 0.04, 0.06, mat(C.metal), 0, 0.07, 0);
    leg.rotation.y = (i * Math.PI * 2) / 5;
    leg.position.set(Math.cos(-leg.rotation.y) * 0.16, 0.07, Math.sin(-leg.rotation.y) * 0.16);
  }
  cylinder(g, 0.04, 0.05, 0.3, mat(C.metal), 0, 0.26, 0);
  box(g, 0.7, 0.14, 0.66, mat(C.darker), 0, 0.46, 0.02, 0.06);
  box(g, 0.66, 0.9, 0.13, mat(C.darker), 0, 0.98, -0.28, 0.06);
  for (const sx of [-1, 1]) {
    box(g, 0.08, 0.84, 0.14, mat(C.red), sx * 0.18, 0.98, -0.28, 0.03);
    box(g, 0.06, 0.26, 0.06, mat(C.metal), sx * 0.36, 0.64, 0.02);
    box(g, 0.1, 0.05, 0.42, mat(C.darker), sx * 0.36, 0.78, 0.02, 0.02);
  }
  box(g, 0.34, 0.14, 0.1, mat(C.red), 0, 1.33, -0.21, 0.05);
}

function bookshelf(g, t) {
  const W = t.w - 0.1, D = t.d - 0.2, H = t.height - 0.1;
  box(g, W, H, 0.05, mat(C.woodDark), 0, H / 2, -D / 2 + 0.025, 0.01);
  for (const sx of [-1, 1]) box(g, 0.08, H, D, mat(C.wood), sx * (W / 2 - 0.04), H / 2, 0, 0.02);
  const shelves = 4;
  const gap = (H - 0.08) / shelves;
  for (let k = 0; k <= shelves; k++) box(g, W, 0.06, D, mat(C.wood), 0, 0.04 + k * gap, 0, 0.015);

  const random = seeded(7);
  const colors = [0xe35d5b, 0x5577e8, 0xf2b544, 0x57b894, 0x9b6bd6, 0xeef0f4, 0x2c303b];
  for (let k = 0; k < shelves; k++) {
    let x = -W / 2 + 0.12;
    const bottom = 0.07 + k * gap;
    while (x < W / 2 - 0.2) {
      if (random() < 0.12) { x += 0.18; continue; }
      const bw = 0.06 + random() * 0.07;
      const bh = gap * (0.55 + random() * 0.3);
      box(g, bw, bh, D * 0.8, mat(colors[Math.floor(random() * colors.length)]), x + bw / 2, bottom + bh / 2, 0.02, 0.01);
      x += bw + 0.012;
    }
  }
}

function tvstand(g, t) {
  const W = t.w - 0.1, D = t.d - 0.12;
  box(g, W, 0.66, D, mat(C.dark), 0, 0.4, 0, 0.03);
  for (const x of [-(W / 2 - 0.2), W / 2 - 0.2]) box(g, 0.1, 0.08, D - 0.2, mat(C.darker), x, 0.04, 0);
  [-0.95, 0, 0.95].forEach((x) => {
    box(g, 0.88, 0.5, 0.02, mat(C.darker), x, 0.4, D / 2);
    box(g, 0.24, 0.035, 0.035, mat(C.woodLight), x, 0.52, D / 2 + 0.02, 0.01);
  });
  box(g, W + 0.04, 0.05, D + 0.04, mat(C.wood), 0, 0.755, 0, 0.02);
  box(g, 0.5, 0.03, 0.24, mat(C.metal), 0, 0.795, -0.05);
  box(g, 0.08, 0.2, 0.06, mat(C.metal), 0, 0.9, -0.08);
  box(g, 2.3, 1.3, 0.07, mat(C.darker), 0, 1.66, -0.12, 0.02);
  box(g, 2.2, 1.2, 0.01, mat(0x0f1828, { emissive: 0x2a58b8, glow: 0.45, rough: 0.35 }), 0, 1.66, -0.08, 0);
  glow(g, 0x4f86ff, 2.6, 0, 1.66, 0.05, 0.18);
}

function drawers(g, t) {
  const W = t.w - 0.14, D = t.d - 0.18;
  box(g, W, 0.84, D, mat(C.dark), 0, 0.46, 0, 0.03);
  box(g, W + 0.05, 0.06, D + 0.05, mat(C.wood), 0, 0.91, 0, 0.02);
  [0.2, 0.46, 0.72].forEach((y) => {
    box(g, W - 0.08, 0.22, 0.02, mat(C.darker), 0, y, D / 2);
    box(g, 0.22, 0.03, 0.03, mat(C.woodLight), 0, y + 0.02, D / 2 + 0.02, 0.01);
  });
  cylinder(g, 0.05, 0.07, 0.14, mat(C.white), 0.18, 1.01, -0.1, 12);
  blob(g, 0.1, mat(C.green, { flat: true }), 0.18, 1.14, -0.1, 1, 1.1, 1);
}

function beanbag(g) {
  const fabric = mat(0x3d4252, { flat: true, rough: 0.95 });
  blob(g, 0.5, fabric, 0, 0.3, 0.02, 0.9, 0.6, 0.92, 1);
  blob(g, 0.42, fabric, 0, 0.56, -0.24, 0.85, 0.72, 0.5, 1);
  blob(g, 0.3, mat(0x4b5163, { flat: true, rough: 0.95 }), 0, 0.52, 0.1, 0.9, 0.35, 0.8, 1);
}

function plant(g) {
  cylinder(g, 0.25, 0.19, 0.42, mat(C.pot), 0, 0.21, 0, 16);
  cylinder(g, 0.28, 0.28, 0.06, mat(0xb5623f), 0, 0.44, 0, 16);
  cylinder(g, 0.24, 0.24, 0.02, mat(0x4a3526), 0, 0.46, 0, 16);
  const leaf = mat(C.green, { flat: true });
  const leafDark = mat(C.greenDark, { flat: true });
  blob(g, 0.24, leafDark, 0, 0.72, 0, 1, 1.3, 1);
  blob(g, 0.2, leaf, 0.15, 0.95, 0.05, 1, 1.2, 1);
  blob(g, 0.19, leaf, -0.15, 0.9, -0.06, 1, 1.25, 1);
  blob(g, 0.17, leafDark, 0.02, 1.15, -0.1, 1, 1.2, 1);
  blob(g, 0.14, leaf, -0.04, 1.33, 0.05, 1, 1.3, 1);
}

function lamp(g) {
  cylinder(g, 0.2, 0.24, 0.05, mat(C.darker), 0, 0.025, 0, 20);
  cylinder(g, 0.025, 0.025, 1.7, mat(C.metal, { metal: 0.4, rough: 0.4 }), 0, 0.88, 0, 10);
  cylinder(g, 0.17, 0.3, 0.38, mat(0xffe3b8, { emissive: C.warm, glow: 0.85 }), 0, 1.9, 0, 20);
  glow(g, C.warm, 1.9, 0, 1.9, 0, 0.6);
  lightPool(g, C.warm, 2.6, 0, 0.012, 0, 0.3);
}

function rug(g, t) {
  const W = t.w - 0.12, D = t.d - 0.12;
  const outer = box(g, W, 0.03, D, mat(C.rug, { rough: 1 }), 0, 0.015, 0, 0.012);
  const inner = box(g, W - 0.3, 0.032, D - 0.3, mat(C.rugInner, { rough: 1 }), 0, 0.016, 0, 0.012);
  outer.castShadow = inner.castShadow = false;
}

// --- мебель для стен ---

function neon(g, t) {
  const panel = mat(C.cyan, { emissive: C.cyan, glow: 1.4, rough: 0.4 });
  const hex = new THREE.CylinderGeometry(0.2, 0.2, 0.05, 6);
  const spots = [[-0.14, 0.62], [0.14, 0.24], [-0.14, -0.14], [0.14, -0.52]];
  for (const [x, y] of spots) {
    const m = place(g, hex, panel, x, y, 0.03);
    m.rotation.x = Math.PI / 2;
    m.castShadow = false;
  }
  glow(g, C.cyan, 1.9, 0, 0.05, 0.12, 0.45);
  lightPool(g, C.cyan, 2.4, 0, 0.05, 0.015, 0.2, 0);
}

let posterTexture = null;
function makePosterTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f1e6d2';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#e35d5b';
  ctx.beginPath();
  ctx.arc(160, 100, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2c303b';
  ctx.fillRect(34, 150, 150, 64);
  ctx.fillStyle = '#5577e8';
  for (let i = 0; i < 4; i++) ctx.fillRect(34, 40 + i * 22, 70, 10);
  ctx.fillStyle = '#f2b544';
  ctx.beginPath();
  ctx.arc(200, 190, 26, 0, Math.PI * 2);
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function poster(g, t) {
  posterTexture ??= makePosterTexture();
  box(g, t.w - 0.14, t.h - 0.14, 0.04, mat(C.darker), 0, 0, 0.02, 0.01);
  const art = new THREE.Mesh(new THREE.PlaneGeometry(t.w - 0.26, t.h - 0.26),
    new THREE.MeshStandardMaterial({ map: posterTexture, roughness: 0.9 }));
  art.position.set(0, 0, 0.045);
  art.receiveShadow = true;
  g.add(art);
}

function wallshelf(g, t) {
  const W = t.w - 0.1;
  box(g, W, 0.06, 0.34, mat(C.wood), 0, -0.3, 0.17, 0.015);
  for (const sx of [-1, 1]) box(g, 0.05, 0.18, 0.05, mat(C.metal), sx * (W / 2 - 0.2), -0.4, 0.05);
  cylinder(g, 0.08, 0.06, 0.16, mat(C.white), -W / 2 + 0.25, -0.19, 0.17, 12);
  blob(g, 0.12, mat(C.green, { flat: true }), -W / 2 + 0.25, -0.03, 0.17, 1, 1.2, 1);
  const colors = [0xe35d5b, 0x5577e8, 0xf2b544, 0x57b894];
  colors.forEach((color, i) => box(g, 0.07, 0.3 - i * 0.03, 0.24, mat(color), 0.1 + i * 0.08, -0.12 - i * 0.015, 0.16, 0.01));
  box(g, 0.2, 0.14, 0.2, mat(C.woodLight), W / 2 - 0.25, -0.2, 0.17, 0.02);
}

// --- магазины NPC: лавка Светливки (светлая, пастельная) и лавка Темнивки
// (тёмное дерево, бархат, свечи). Эта мебель только для комнат NPC - игрокам
// она не достаётся (configs/minimap_game.yaml → npc_only) ---

const L = {
  wood: 0xe8c497, woodDark: 0xc5935f, cream: 0xfff3e2, pink: 0xf5a3bb, pinkDeep: 0xe0718f,
  mint: 0x93d9bf, sky: 0xa9d4f5, butter: 0xffe08a, lilac: 0xc9b2f0, gold: 0xe9b949,
};
const D = {
  wood: 0x3b2733, woodDark: 0x271a24, velvet: 0x5d2a7c, velvetDark: 0x3f1b57, gold: 0xd8a84a,
  candle: 0xf4e6c8, flame: 0xffb347, violet: 0xa678ff, green: 0x7dffb0, teal: 0x5ee6e0,
};

const sphere = (g, radius, material, x = 0, y = 0, z = 0, segments = 18) =>
  place(g, new THREE.SphereGeometry(radius, segments, Math.max(8, segments * 0.6 | 0)), material, x, y, z);
const torus = (g, radius, tube, material, x = 0, y = 0, z = 0, arc = Math.PI * 2) =>
  place(g, new THREE.TorusGeometry(radius, tube, 10, 32, arc), material, x, y, z);
const cone = (g, radius, h, material, x = 0, y = 0, z = 0, segments = 12) =>
  place(g, new THREE.ConeGeometry(radius, h, segments), material, x, y, z);

// Сердечко - выдавленная фигура, лежит в плоскости xy лицом к +z
let heartGeometry = null;
function heart(g, size, material, x, y, z) {
  if (!heartGeometry) {
    const s = new THREE.Shape();
    s.moveTo(0, -0.5);
    s.bezierCurveTo(-0.15, -0.35, -0.55, -0.1, -0.5, 0.18);
    s.bezierCurveTo(-0.45, 0.48, -0.08, 0.5, 0, 0.25);
    s.bezierCurveTo(0.08, 0.5, 0.45, 0.48, 0.5, 0.18);
    s.bezierCurveTo(0.55, -0.1, 0.15, -0.35, 0, -0.5);
    heartGeometry = new THREE.ExtrudeGeometry(s, { depth: 0.18, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 3, curveSegments: 12 });
    heartGeometry.translate(0, 0, -0.09);
  }
  const m = place(g, heartGeometry, material, x, y, z);
  m.scale.setScalar(size);
  return m;
}

// Картинка на холсте: вывески, узор ковра
function canvasMaterial(width, height, draw, { rough = 0.85, emissive = false } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: rough, transparent: true });
  if (emissive) {
    material.emissiveMap = texture;
    material.emissive = new THREE.Color(0xffffff);
    material.emissiveIntensity = 0.35;
  }
  return material;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawHeart(ctx, x, y, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + size * 0.5);
  ctx.bezierCurveTo(x - size * 0.15, y + size * 0.35, x - size * 0.55, y + size * 0.1, x - size * 0.5, y - size * 0.18);
  ctx.bezierCurveTo(x - size * 0.45, y - size * 0.48, x - size * 0.08, y - size * 0.5, x, y - size * 0.25);
  ctx.bezierCurveTo(x + size * 0.08, y - size * 0.5, x + size * 0.45, y - size * 0.48, x + size * 0.5, y - size * 0.18);
  ctx.bezierCurveTo(x + size * 0.55, y + size * 0.1, x + size * 0.15, y + size * 0.35, x, y + size * 0.5);
  ctx.fill();
}

function drawStar(ctx, x, y, r, color, points = 5) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 ? r * 0.45 : r;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    ctx.lineTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
  }
  ctx.closePath();
  ctx.fill();
}

// Свеча с огоньком
function candle(g, x, y, z, height = 0.22, radius = 0.045) {
  cylinder(g, radius, radius * 1.05, height, mat(D.candle, { rough: 0.6 }), x, y + height / 2, z, 12);
  const flame = sphere(g, 0.03, mat(0xfff1c2, { emissive: D.flame, glow: 2.2 }), x, y + height + 0.04, z, 8);
  flame.scale.set(1, 1.7, 1);
  glow(g, D.flame, 0.5, x, y + height + 0.05, z, 0.55);
}

// Сложенная вещь в стопке на полке
function folded(g, w, color, x, y, z) {
  box(g, w, 0.07, 0.24, mat(color, { rough: 0.95 }), x, y, z, 0.025);
}

// Лавка Светливки: прилавок с розовыми филёнками и сердечками,
// касса, колокольчик и ваза с цветами
function counter_light(g, t) {
  const W = t.w - 0.08, Dp = t.d - 0.16;
  box(g, W - 0.04, 0.1, Dp - 0.02, mat(L.woodDark), 0, 0.05, 0, 0.02);
  box(g, W, 0.92, Dp, mat(L.cream), 0, 0.55, 0, 0.04);
  box(g, W + 0.1, 0.08, Dp + 0.12, mat(L.wood, { rough: 0.6 }), 0, 1.05, 0.02, 0.03);
  [-1, 0, 1].forEach((k) => {
    box(g, W / 3 - 0.16, 0.62, 0.03, mat(L.pink), k * (W / 3), 0.55, Dp / 2 + 0.005, 0.04);
    heart(g, 0.22, mat(k ? L.cream : L.pinkDeep, { rough: 0.5 }), k * (W / 3), 0.58, Dp / 2 + 0.04);
  });
  // Касса
  const register = new THREE.Group();
  register.position.set(-W / 2 + 0.45, 1.09, -0.04);
  register.rotation.y = 0.25;
  g.add(register);
  box(register, 0.46, 0.18, 0.34, mat(L.mint), 0, 0.09, 0, 0.05);
  const top = box(register, 0.42, 0.14, 0.18, mat(L.mint), 0, 0.22, -0.05, 0.04);
  top.rotation.x = -0.4;
  box(register, 0.3, 0.08, 0.02, mat(0x2f4f4f, { emissive: 0x7fffd4, glow: 0.5 }), 0, 0.24, 0.035, 0.01);
  for (let i = 0; i < 6; i++) box(register, 0.06, 0.025, 0.06, mat(L.cream), -0.12 + (i % 3) * 0.12, 0.19, 0.08 + (i > 2 ? 0.07 : 0), 0.01);
  // Колокольчик для покупателей
  cylinder(g, 0.1, 0.11, 0.03, mat(L.woodDark), 0.25, 1.105, 0.12, 16);
  sphere(g, 0.085, mat(L.gold, { metal: 0.7, rough: 0.3 }), 0.25, 1.15, 0.12, 16).scale.y = 0.8;
  sphere(g, 0.022, mat(L.gold, { metal: 0.7, rough: 0.3 }), 0.25, 1.23, 0.12, 8);
  // Ваза с цветами
  cylinder(g, 0.09, 0.07, 0.24, mat(L.sky, { rough: 0.3 }), W / 2 - 0.3, 1.21, -0.05, 14);
  [[0, 0.42, 0, L.pink], [-0.08, 0.38, 0.05, L.butter], [0.08, 0.37, 0.04, L.cream], [0.02, 0.4, -0.08, L.pinkDeep]].forEach(([dx, dy, dz, color]) => {
    cylinder(g, 0.008, 0.008, 0.2, mat(C.greenDark), W / 2 - 0.3 + dx * 0.5, 1.28 + dy * 0.2, -0.05 + dz * 0.5, 5);
    blob(g, 0.06, mat(color, { flat: true }), W / 2 - 0.3 + dx, 1.12 + dy, -0.05 + dz, 1, 0.8, 1);
  });
}

// Высокая стеклянная витрина: светлое дерево, на полках - стопки одежды,
// шляпка и тапочки, внутри тёплая подсветка
function showcase_light(g, t) {
  const W = t.w - 0.1, Dp = t.d - 0.2, H = t.height - 0.1;
  const frame = mat(L.wood);
  box(g, W, 0.12, Dp + 0.04, mat(L.woodDark), 0, 0.06, 0, 0.02);
  box(g, W, 0.08, Dp + 0.06, frame, 0, H - 0.04, 0, 0.02);
  box(g, W - 0.06, H - 0.2, 0.04, mat(L.cream), 0, H / 2, -Dp / 2 + 0.02, 0.01);
  for (const sx of [-1, 1]) box(g, 0.07, H, Dp + 0.02, frame, sx * (W / 2 - 0.035), H / 2, 0, 0.02);
  const shelves = [0.55, 1.2, 1.85];
  for (const y of shelves) box(g, W - 0.1, 0.04, Dp - 0.04, mat(L.cream), 0, y, 0, 0.01);
  const palette = [L.pink, L.sky, L.mint, L.butter, L.lilac, 0xffffff, 0xff9d6b];
  // Нижняя полка - стопки
  [-0.5, -0.12, 0.28, 0.6].forEach((x, i) => {
    for (let k = 0; k < 3 + (i % 2); k++) folded(g, 0.3, palette[(i * 2 + k) % palette.length], x, 0.6 + k * 0.075, 0.02);
  });
  // Средняя - шляпка и тапочки
  cylinder(g, 0.24, 0.24, 0.02, mat(L.butter), -0.38, 1.24, 0.02, 20);
  cylinder(g, 0.13, 0.15, 0.16, mat(L.butter), -0.38, 1.33, 0.02, 20);
  cylinder(g, 0.152, 0.152, 0.04, mat(L.pinkDeep), -0.38, 1.28, 0.02, 20);
  for (const dx of [0.22, 0.48]) {
    box(g, 0.2, 0.1, 0.28, mat(L.pink, { rough: 0.95 }), dx, 1.27, 0.02, 0.05);
    sphere(g, 0.035, mat(L.pink, { rough: 0.95 }), dx - 0.04, 1.34, 0.12, 8);
    sphere(g, 0.035, mat(L.pink, { rough: 0.95 }), dx + 0.04, 1.34, 0.12, 8);
  }
  // Верхняя - стопки поменьше и коробочка с бантом
  [-0.45, -0.1].forEach((x, i) => {
    for (let k = 0; k < 2; k++) folded(g, 0.26, palette[(i + k + 3) % palette.length], x, 1.9 + k * 0.075, 0.02);
  });
  box(g, 0.3, 0.22, 0.24, mat(L.lilac), 0.4, 1.98, 0.02, 0.03);
  box(g, 0.32, 0.04, 0.26, mat(L.pinkDeep), 0.4, 2.0, 0.02, 0.01);
  heart(g, 0.12, mat(L.pinkDeep), 0.4, 2.14, 0.02);
  // Стекло и подсветка
  const glass = new THREE.MeshStandardMaterial({ color: 0xd8f0ff, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.16, depthWrite: false });
  const pane = place(g, new THREE.PlaneGeometry(W - 0.12, H - 0.16), glass, 0, H / 2, Dp / 2 + 0.01);
  pane.castShadow = false;
  box(g, W - 0.12, 0.03, 0.03, mat(L.gold, { metal: 0.6, rough: 0.3 }), 0, H - 0.12, Dp / 2, 0.01);
  glow(g, 0xfff0c8, 1.6, 0, H - 0.3, Dp / 2 - 0.1, 0.25);
}

// Манекен на круглой подставке. В магазине мини-игры на нём - товар
// (виджет одевает его настоящей одеждой, см. room_pages/js/view.js)
function mannequin(g) {
  const shell = mat(0xf6efe6, { rough: 0.35 });
  cylinder(g, 0.34, 0.38, 0.06, mat(L.woodDark), 0, 0.03, 0, 24);
  cylinder(g, 0.3, 0.3, 0.03, mat(L.gold, { metal: 0.6, rough: 0.3 }), 0, 0.075, 0, 24);
  cylinder(g, 0.025, 0.025, 0.5, mat(L.gold, { metal: 0.6, rough: 0.3 }), 0, 0.33, 0, 8);
  for (const sx of [-1, 1]) box(g, 0.17, 0.48, 0.2, shell, sx * 0.1, 0.62, 0, 0.07);
  box(g, 0.46, 0.5, 0.29, shell, 0, 1.08, 0, 0.12);
  for (const sx of [-1, 1]) {
    const arm = box(g, 0.12, 0.42, 0.13, shell, sx * 0.3, 1.04, 0, 0.055);
    arm.rotation.z = sx * 0.13;
  }
  cylinder(g, 0.08, 0.09, 0.12, shell, 0, 1.37, 0, 12);
  const head = sphere(g, 0.36, shell, 0, 1.68, 0, 24);
  head.scale.set(1, 0.94, 0.97);
}

// Стойка-вешалка: золотистая перекладина, на плечиках - яркие кофточки
function clothes_rack(g, t) {
  const W = t.w - 0.2;
  const metal = mat(L.gold, { metal: 0.55, rough: 0.35 });
  for (const sx of [-1, 1]) {
    cylinder(g, 0.03, 0.03, 1.8, metal, sx * W / 2, 0.92, 0, 10);
    box(g, 0.08, 0.04, 0.6, metal, sx * W / 2, 0.03, 0, 0.015);
  }
  const bar = cylinder(g, 0.025, 0.025, W + 0.06, metal, 0, 1.8, 0, 10);
  bar.rotation.z = Math.PI / 2;
  const colors = [L.pink, L.mint, L.sky, L.butter, L.lilac, 0xff9d6b];
  colors.forEach((color, i) => {
    const x = -W / 2 + 0.2 + i * ((W - 0.4) / (colors.length - 1));
    const hanger = new THREE.Group();
    hanger.position.set(x, 1.76, 0);
    hanger.rotation.y = 1.25 + (i % 2 ? 0.12 : -0.08);
    g.add(hanger);
    const hook = torus(hanger, 0.035, 0.008, metal, 0, 0.05, 0, Math.PI * 1.3);
    hook.rotation.y = Math.PI / 2;
    const cloth = mat(color, { rough: 0.95 });
    box(hanger, 0.36, 0.5, 0.08, cloth, 0, -0.27, 0, 0.04);
    for (const sx of [-1, 1]) {
      const sleeve = box(hanger, 0.12, 0.26, 0.07, cloth, sx * 0.2, -0.12, 0, 0.03);
      sleeve.rotation.z = sx * 0.6;
    }
  });
}

// Зеркало в рост на деревянной подставке
function mirror_stand(g) {
  const wood = mat(L.wood);
  for (const sx of [-1, 1]) {
    box(g, 0.06, 0.06, 0.5, mat(L.woodDark), sx * 0.3, 0.03, 0, 0.02);
    box(g, 0.05, 1.3, 0.05, wood, sx * 0.36, 0.7, 0, 0.02);
  }
  const frame = torus(g, 0.38, 0.045, mat(L.pink, { rough: 0.45 }), 0, 1.45, 0);
  frame.scale.set(0.82, 1.18, 1);
  const glass = place(g, new THREE.CircleGeometry(0.38, 32), new THREE.MeshStandardMaterial({ color: 0xcfe6f7, metalness: 0.9, roughness: 0.08, emissive: 0x9fc6e8, emissiveIntensity: 0.25 }), 0, 1.45, 0.005);
  glass.scale.set(0.82, 1.18, 1);
  // Блик
  const shine = place(g, new THREE.PlaneGeometry(0.06, 0.5), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 }), -0.12, 1.55, 0.01);
  shine.rotation.z = -0.5;
  heart(g, 0.14, mat(L.pinkDeep), 0, 1.98, 0.02);
}

// Деревянный ящик с цветами
function flower_box(g) {
  box(g, 0.74, 0.42, 0.62, mat(L.wood), 0, 0.21, 0, 0.03);
  for (const y of [0.11, 0.3]) box(g, 0.76, 0.05, 0.64, mat(L.woodDark), 0, y, 0, 0.015);
  const leaf = mat(C.green, { flat: true });
  blob(g, 0.32, leaf, 0, 0.55, 0, 1.1, 0.5, 0.95, 1);
  const colors = [L.pink, L.cream, L.butter, L.pinkDeep, L.lilac, L.pink, L.cream];
  colors.forEach((color, i) => {
    const a = i * 2.4, r = i ? 0.18 + (i % 2) * 0.06 : 0;
    blob(g, 0.085, mat(color, { flat: true }), Math.cos(a) * r, 0.7 + (i % 3) * 0.06, Math.sin(a) * r * 0.85, 1, 0.75, 1, 1);
    sphere(g, 0.03, mat(L.butter), Math.cos(a) * r, 0.75 + (i % 3) * 0.06, Math.sin(a) * r * 0.85, 8);
  });
}

// Ковёр-облачко: пушистые круги, розовые, с белым краем
function rug_cloud(g, t) {
  const W = t.w - 0.15, Dp = t.d - 0.15;
  const puffs = [[-0.32, 0.05, 0.42], [0, -0.12, 0.5], [0.32, 0.05, 0.42], [-0.12, 0.2, 0.38], [0.16, 0.2, 0.38]];
  for (const [layer, color, extra] of [[0, 0xffffff, 0.07], [1, L.pink, 0]]) {
    for (const [px, pz, pr] of puffs) {
      const disc = cylinder(g, 1, 1, 0.03, mat(color, { rough: 1 }), px * W, 0.015 + layer * 0.004, pz * Dp * 1.3, 32);
      disc.scale.set(pr * W * 0.62 + extra, 1, pr * Dp * 0.9 + extra);
      disc.castShadow = false;
    }
  }
}

// Вывеска «Лавка» с сердечком на двух верёвочках
function sign_light(g, t) {
  const W = t.w - 0.2;
  const art = canvasMaterial(640, 192, (ctx, w, h) => {
    ctx.fillStyle = '#fff3e2';
    roundRect(ctx, 6, 6, w - 12, h - 12, 46);
    ctx.fill();
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#f5a3bb';
    ctx.stroke();
    ctx.fillStyle = '#fde2dd';
    ctx.beginPath(); ctx.arc(94, h / 2, 58, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#e797aa';
    ctx.stroke();
    drawHeart(ctx, 94, h / 2, 70, '#df708e');
    ctx.fillStyle = '#9a5a3c';
    ctx.font = "800 102px 'Rubik', 'Segoe UI', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ЛАВКА', 392, h / 2 + 6, 394);
  });
  box(g, W, 0.58, 0.06, mat(L.wood), 0, -0.12, 0.05, 0.03);
  place(g, new THREE.PlaneGeometry(W - 0.06, 0.52), art, 0, -0.12, 0.085);
  for (const sx of [-1, 1]) {
    box(g, 0.05, 0.05, 0.22, mat(L.gold, { metal: 0.6, rough: 0.3 }), sx * (W / 2 - 0.25), 0.34, 0.11, 0.01);
    const rope = cylinder(g, 0.008, 0.008, 0.2, mat(0x9a7a5c), sx * (W / 2 - 0.25), 0.25, 0.2, 5);
    rope.rotation.x = -0.6;
  }
}

// Гирлянда: провод провисает дугой, на нём лампочки и флажки
function garland(g, t) {
  const W = t.w - 0.1;
  const colors = [L.pink, L.butter, L.mint, L.sky, L.lilac];
  const sag = (x) => 0.25 - 0.32 * (1 - Math.pow((2 * x) / W, 2));
  const points = [];
  for (let i = 0; i <= 24; i++) {
    const x = -W / 2 + (W * i) / 24;
    points.push(new THREE.Vector3(x, sag(x), 0.06));
  }
  place(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 40, 0.008, 5), mat(0x5b4a3a), 0, 0, 0);
  for (let i = 0; i < 9; i++) {
    const x = -W / 2 + 0.17 + i * ((W - 0.34) / 8);
    const color = colors[i % colors.length];
    if (i % 2) {
      const flag = place(g, new THREE.ConeGeometry(0.1, 0.2, 3), mat(color, { rough: 0.9 }), x, sag(x) - 0.11, 0.07);
      flag.rotation.set(Math.PI, Math.PI / 6, 0);
      flag.scale.z = 0.25;
    } else {
      sphere(g, 0.05, mat(0xfff6dc, { emissive: color, glow: 1.4 }), x, sag(x) - 0.06, 0.08, 10);
      glow(g, color, 0.42, x, sag(x) - 0.06, 0.12, 0.5);
    }
  }
}

// Лавка Темнивки: тёмный резной прилавок с бархатной дорожкой,
// хрустальный шар, свечи и стопка старых книг
function counter_dark(g, t) {
  const W = t.w - 0.08, Dp = t.d - 0.16;
  const gold = mat(D.gold, { metal: 0.6, rough: 0.35 });
  box(g, W - 0.04, 0.1, Dp - 0.02, mat(D.woodDark), 0, 0.05, 0, 0.02);
  box(g, W, 0.92, Dp, mat(D.wood), 0, 0.55, 0, 0.04);
  [-1, 0, 1].forEach((k) => {
    box(g, W / 3 - 0.18, 0.6, 0.03, mat(D.woodDark), k * (W / 3), 0.55, Dp / 2 + 0.005, 0.03);
    box(g, W / 3 - 0.26, 0.02, 0.02, gold, k * (W / 3), 0.84, Dp / 2 + 0.02, 0.005);
    box(g, W / 3 - 0.26, 0.02, 0.02, gold, k * (W / 3), 0.27, Dp / 2 + 0.02, 0.005);
  });
  box(g, W + 0.1, 0.08, Dp + 0.12, mat(D.woodDark, { rough: 0.5 }), 0, 1.05, 0.02, 0.03);
  box(g, W + 0.12, 0.02, Dp + 0.14, gold, 0, 1.005, 0.02, 0.01);
  // Бархатная дорожка свисает спереди
  box(g, 0.9, 0.03, Dp + 0.16, mat(D.velvet, { rough: 1 }), 0, 1.1, 0.02, 0.01);
  box(g, 0.9, 0.36, 0.03, mat(D.velvet, { rough: 1 }), 0, 0.93, Dp / 2 + 0.09, 0.01);
  for (let i = 0; i < 6; i++) cone(g, 0.035, 0.08, gold, -0.38 + i * 0.152, 0.71, Dp / 2 + 0.09, 6).rotation.x = Math.PI;
  // Хрустальный шар на подставке
  cylinder(g, 0.1, 0.14, 0.08, gold, 0, 1.15, 0, 16);
  const ball = sphere(g, 0.2, new THREE.MeshStandardMaterial({ color: 0xc7a6ff, emissive: D.violet, emissiveIntensity: 0.55, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.85 }), 0, 1.38, 0, 28);
  ball.castShadow = false;
  sphere(g, 0.07, mat(0xffffff, { emissive: 0xe6d6ff, glow: 1.2 }), 0, 1.38, 0, 12);
  glow(g, D.violet, 1.2, 0, 1.38, 0.05, 0.45);
  // Свечи и книги
  candle(g, -W / 2 + 0.25, 1.09, -0.08, 0.26);
  candle(g, -W / 2 + 0.42, 1.09, 0.02, 0.18);
  [[0x6b2f3a, 0.09], [0x2f4a6b, 0.08], [0x3f6b3a, 0.07]].forEach(([color, h], i) => {
    const book = box(g, 0.34, h, 0.24, mat(color), W / 2 - 0.35, 1.13 + i * 0.085, -0.02, 0.015);
    book.rotation.y = (i - 1) * 0.2;
  });
}

// Бархатный подиум. В магазине мини-игры на нём стоит товар - мебель
// в уменьшенном виде (см. room_pages/js/view.js)
function pedestal(g, t) {
  const r = Math.min(t.w, t.d) / 2 - 0.12;
  cylinder(g, r, r + 0.06, 0.32, mat(0x2e2438, { rough: 0.7 }), 0, 0.16, 0, 8);
  torus(g, r + 0.01, 0.025, mat(D.gold, { metal: 0.6, rough: 0.3 }), 0, 0.32, 0).rotation.x = Math.PI / 2;
  cylinder(g, r - 0.04, r - 0.04, 0.05, mat(D.velvet, { rough: 1 }), 0, 0.345, 0, 8);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    sphere(g, 0.035, mat(D.gold, { metal: 0.6, rough: 0.3 }), Math.cos(a) * (r + 0.05), 0.05, Math.sin(a) * (r + 0.05), 8);
  }
  lightPool(g, D.violet, r * 2.6, 0, 0.375, 0, 0.18);
}

// Шкаф с зельями: на полках светятся склянки
function potion_shelf(g, t) {
  const W = t.w - 0.1, Dp = t.d - 0.2, H = t.height - 0.1;
  const wood = mat(D.wood);
  box(g, W, H, 0.05, mat(D.woodDark), 0, H / 2, -Dp / 2 + 0.025, 0.01);
  for (const sx of [-1, 1]) box(g, 0.09, H, Dp, wood, sx * (W / 2 - 0.045), H / 2, 0, 0.02);
  for (let k = 0; k <= 4; k++) box(g, W, 0.06, Dp, wood, 0, 0.05 + k * ((H - 0.1) / 4), 0, 0.015);
  box(g, W + 0.12, 0.1, Dp + 0.08, mat(D.woodDark), 0, H + 0.02, 0, 0.02);
  const random = seeded(19);
  const liquids = [D.green, D.violet, 0xff6fae, D.teal, 0xffc14d];
  for (let k = 0; k < 4; k++) {
    const y = 0.08 + k * ((H - 0.1) / 4);
    let x = -W / 2 + 0.2;
    while (x < W / 2 - 0.2) {
      const color = liquids[Math.floor(random() * liquids.length)];
      const kind = random();
      const glass = mat(color, { emissive: color, glow: 0.7, rough: 0.2 });
      if (kind < 0.4) {
        sphere(g, 0.1, glass, x, y + 0.1, 0, 12);
        cylinder(g, 0.03, 0.035, 0.1, mat(0xdcd2ff, { rough: 0.2 }), x, y + 0.23, 0, 8);
        x += 0.28;
      } else if (kind < 0.75) {
        cylinder(g, 0.06, 0.07, 0.24, glass, x, y + 0.13, 0, 10);
        cylinder(g, 0.035, 0.035, 0.05, mat(0x8a5a3a), x, y + 0.27, 0, 8);
        x += 0.2;
      } else {
        box(g, 0.14, 0.18, 0.1, glass, x, y + 0.1, 0, 0.03);
        cone(g, 0.04, 0.08, mat(0xdcd2ff, { rough: 0.2 }), x, y + 0.23, 0, 8);
        x += 0.22;
      }
    }
    glow(g, liquids[k % liquids.length], 1.3, 0, y + 0.18, 0.12, 0.2);
  }
}

// Канделябр: подставка, стержень и три свечи на изогнутых рожках
function candelabra(g) {
  const gold = mat(D.gold, { metal: 0.65, rough: 0.3 });
  cylinder(g, 0.2, 0.26, 0.06, gold, 0, 0.03, 0, 16);
  cylinder(g, 0.035, 0.05, 1.5, gold, 0, 0.8, 0, 10);
  sphere(g, 0.07, gold, 0, 0.6, 0, 12);
  sphere(g, 0.06, gold, 0, 1.2, 0, 12);
  for (const sx of [-1, 1]) {
    const arm = torus(g, 0.2, 0.02, gold, sx * 0.2, 1.55, 0, Math.PI / 2);
    arm.rotation.z = sx > 0 ? -Math.PI / 2 : Math.PI;
    cylinder(g, 0.06, 0.04, 0.05, gold, sx * 0.4, 1.57, 0, 12);
    candle(g, sx * 0.4, 1.6, 0, 0.24, 0.04);
  }
  cylinder(g, 0.06, 0.04, 0.05, gold, 0, 1.57, 0, 12);
  candle(g, 0, 1.6, 0, 0.32, 0.045);
}

// Котёл на ножках: внутри булькает светящееся зелье
function cauldron(g) {
  const iron = mat(0x24212b, { metal: 0.5, rough: 0.45 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const leg = cylinder(g, 0.03, 0.04, 0.26, iron, Math.cos(a) * 0.26, 0.13, Math.sin(a) * 0.26, 6);
    leg.rotation.set(Math.sin(a) * 0.25, 0, -Math.cos(a) * 0.25);
  }
  const pot = place(g, new THREE.SphereGeometry(0.42, 24, 16, 0, Math.PI * 2, Math.PI * 0.3, Math.PI * 0.7), iron, 0, 0.62, 0);
  pot.scale.y = 0.9;
  torus(g, 0.35, 0.045, iron, 0, 0.92, 0).rotation.x = Math.PI / 2;
  const brew = place(g, new THREE.CircleGeometry(0.33, 28), mat(D.green, { emissive: D.green, glow: 1.1, rough: 0.3 }), 0, 0.9, 0);
  brew.rotation.x = -Math.PI / 2;
  brew.castShadow = false;
  [[0.1, 0.94, 0.05, 0.06], [-0.12, 0.93, -0.06, 0.045], [0.02, 0.95, -0.15, 0.035]].forEach(([x, y, z, r]) => {
    sphere(g, r, mat(0xb9ffd6, { emissive: D.green, glow: 0.9, rough: 0.2 }), x, y, z, 10);
  });
  glow(g, D.green, 1.4, 0, 1.05, 0, 0.45);
  for (const sx of [-1, 1]) torus(g, 0.06, 0.015, iron, sx * 0.4, 0.84, 0).rotation.y = Math.PI / 2;
}

// Друза светящихся кристаллов
function crystals(g) {
  cylinder(g, 0.32, 0.36, 0.1, mat(0x3a3344, { flat: true, rough: 0.9 }), 0, 0.05, 0, 7);
  const shards = [[0, 0, 1.0, 0.13, 0], [0.16, 0.06, 0.62, 0.09, 0.35], [-0.15, 0.04, 0.72, 0.1, -0.3], [0.05, -0.16, 0.5, 0.08, 0.25], [-0.07, 0.17, 0.45, 0.07, -0.2]];
  shards.forEach(([x, z, h, r, tilt], i) => {
    const color = i % 2 ? D.teal : D.violet;
    const shard = new THREE.Group();
    shard.position.set(x, 0.08, z);
    shard.rotation.set(z * 1.5, 0, -tilt);
    g.add(shard);
    const glass = mat(color, { emissive: color, glow: 0.6, rough: 0.15, flat: true });
    cylinder(shard, r, r * 1.05, h, glass, 0, h / 2, 0, 6);
    cone(shard, r, r * 2.2, glass, 0, h + r * 1.1, 0, 6);
  });
  glow(g, D.violet, 1.5, 0, 0.7, 0, 0.4);
}

// Круглый звёздный ковёр: тёмно-синий, золотая кайма, луна и звёзды
function rug_stars(g, t) {
  const r = Math.min(t.w, t.d) / 2 - 0.08;
  const art = canvasMaterial(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#d8a84a';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1f1d3d';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2 - 18, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(216, 168, 74, 0.7)';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2 - 44, 0, Math.PI * 2); ctx.stroke();
    // Месяц
    ctx.fillStyle = '#f3dd9a';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 92, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1f1d3d';
    ctx.beginPath(); ctx.arc(w / 2 + 40, h / 2 - 26, 84, 0, Math.PI * 2); ctx.fill();
    const random = seeded(5);
    for (let i = 0; i < 26; i++) {
      const a = random() * Math.PI * 2, d = 120 + random() * 95;
      drawStar(ctx, w / 2 + Math.cos(a) * d, h / 2 + Math.sin(a) * d, 6 + random() * 9, i % 3 ? '#e9d28f' : '#b9a0ff');
    }
  }, { rough: 1 });
  const top = place(g, new THREE.CircleGeometry(r, 48), art, 0, 0.02, 0);
  top.rotation.x = -Math.PI / 2;
  top.castShadow = false;
  // У канта только боковая поверхность. Верх ковра целиком занимает рисунок.
  const rim = place(g, new THREE.CylinderGeometry(r, r, 0.02, 48, 1, true),
    mat(0x1a1830, { rough: 1 }), 0, 0.01, 0);
  rim.castShadow = false;
}

// Вывеска с луной: тёмная доска в золотой рамке
function sign_dark(g, t) {
  const W = t.w - 0.2;
  const art = canvasMaterial(512, 220, (ctx, w, h) => {
    ctx.fillStyle = '#2a1d33';
    roundRect(ctx, 6, 6, w - 12, h - 12, 22);
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#d8a84a';
    ctx.stroke();
    // Луна - в круглом медальоне с золотым ободком и звёздочкой: это картинка,
    // а не буква. Раньше полумесяц стоял вплотную к слову и читался как «С» -
    // «СЛАВКА». Теперь он наклонён рожками вверх и отделён от слова
    const mx = 86, my = h / 2;
    ctx.fillStyle = '#3e2a55';
    ctx.beginPath(); ctx.arc(mx, my, 58, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#d8a84a';
    ctx.stroke();
    ctx.save();
    ctx.beginPath(); ctx.arc(mx, my, 52, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#f3dd9a';
    ctx.beginPath(); ctx.arc(mx - 6, my + 6, 36, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3e2a55';
    ctx.beginPath(); ctx.arc(mx + 9, my - 9, 31, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    drawStar(ctx, mx + 20, my - 20, 10, '#c9a8ff');
    drawStar(ctx, 488, 40, 8, '#c9a8ff');
    drawStar(ctx, 478, 184, 6, '#e9d28f');
    ctx.fillStyle = '#c9a8ff';
    ctx.font = "800 90px 'Rubik', 'Segoe UI', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ЛАВКА', 322, h / 2 + 6);
  }, { emissive: true });
  box(g, W, 0.58, 0.06, mat(D.woodDark), 0, -0.05, 0.05, 0.02);
  place(g, new THREE.PlaneGeometry(W - 0.06, 0.52), art, 0, -0.05, 0.085);
  glow(g, D.violet, 1.6, 0, -0.05, 0.2, 0.18);
}

// Бархатные шторы с ламбрекеном и золотыми подхватами
function curtains(g, t) {
  const W = t.w - 0.1, H = t.h - 0.1;
  const velvet = mat(D.velvet, { rough: 1 });
  const fold = mat(D.velvetDark, { rough: 1 });
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = sx * (W / 2 - 0.08 - i * 0.12);
      const panel = cylinder(g, 0.07, 0.1 + i * 0.01, H - 0.3, i % 2 ? fold : velvet, x, -0.12, 0.09, 10);
      panel.scale.z = 0.6;
    }
    const tie = torus(g, 0.16, 0.025, mat(D.gold, { metal: 0.6, rough: 0.3 }), sx * (W / 2 - 0.26), -0.25, 0.12);
    tie.scale.set(1, 0.4, 1);
  }
  box(g, W + 0.08, 0.32, 0.12, velvet, 0, H / 2 - 0.12, 0.08, 0.05);
  for (let i = 0; i < 6; i++) cone(g, 0.04, 0.1, mat(D.gold, { metal: 0.6, rough: 0.3 }), -W / 2 + 0.15 + i * ((W - 0.3) / 5), H / 2 - 0.33, 0.14, 6).rotation.x = Math.PI;
  const rod = cylinder(g, 0.025, 0.025, W + 0.2, mat(D.gold, { metal: 0.6, rough: 0.3 }), 0, H / 2 + 0.06, 0.1, 8);
  rod.rotation.z = Math.PI / 2;
}

// --- ещё мебель для комнат игроков: уют, музыка, игры, растения ---

const P = {
  teal: 0x2f9e94, tealLight: 0x4cb9ad, mustard: 0xe7b041, coral: 0xe8735a, terracotta: 0xc8643c,
  cream: 0xf3ead8, navy: 0x2b3a67, brass: 0xd4a94a, stone: 0xbdb3a6, stoneDark: 0x9a8f82,
  black: 0x1b1d24, purple: 0x3a2a63, pink: 0xff5fae, mint: 0x9fdccb, orange: 0xf0a04b,
};

// Картинки на холсте рисуются один раз на модель - дальше берутся готовые
const painted = new Map();
function paintedMaterial(key, width, height, draw, options) {
  if (!painted.has(key)) painted.set(key, canvasMaterial(width, height, draw, options));
  return painted.get(key);
}

// Стекло: прозрачное, тени не отбрасывает
function glass(g, geometry, x, y, z, { color = 0xcdeeff, opacity = 0.2 } = {}) {
  const m = place(g, geometry, new THREE.MeshStandardMaterial({
    color, transparent: true, opacity, roughness: 0.06, metalness: 0.1, depthWrite: false,
  }), x, y, z);
  m.castShadow = false;
  return m;
}

// Палка от точки a до точки b: ножки штативов, стебли, перекладины
function rod(g, a, b, r, material, segments = 8) {
  const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b);
  const dir = to.clone().sub(from);
  const m = place(g, new THREE.CylinderGeometry(r, r, dir.length(), segments), material, 0, 0, 0);
  m.position.copy(from).add(to).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return m;
}

// Тренога: три ножки от точки top до пола
function tripod(g, top, spread, material, r = 0.022) {
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 2 + (i * Math.PI * 2) / 3 + Math.PI / 3;
    rod(g, top, [Math.cos(a) * spread, 0.01, Math.sin(a) * spread], r, material);
  }
}

// Диван: подушки сиденья и спинки, подлокотники, жёлтая подушечка
function sofa(g, t) {
  const W = t.w - 0.12, Dp = t.d - 0.06;
  const fabric = mat(P.teal, { rough: 0.95 });
  const cushion = mat(P.tealLight, { rough: 0.95 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    cylinder(g, 0.035, 0.025, 0.12, mat(C.woodDark), sx * (W / 2 - 0.12), 0.06, sz * (Dp / 2 - 0.12), 8);
  }
  box(g, W, 0.3, Dp, fabric, 0, 0.27, 0, 0.07);
  box(g, W, 0.62, 0.24, fabric, 0, 0.73, -Dp / 2 + 0.12, 0.1);
  for (const sx of [-1, 1]) box(g, 0.22, 0.52, Dp, fabric, sx * (W / 2 - 0.11), 0.5, 0, 0.09);
  const seatW = (W - 0.44) / 3;
  for (let i = 0; i < 3; i++) {
    const x = -W / 2 + 0.22 + seatW * (i + 0.5);
    box(g, seatW - 0.03, 0.16, Dp - 0.3, cushion, x, 0.5, 0.11, 0.07);
    const back = box(g, seatW - 0.05, 0.44, 0.16, cushion, x, 0.8, -Dp / 2 + 0.3, 0.07);
    back.rotation.x = -0.14;
  }
  const pillow = box(g, 0.34, 0.32, 0.12, mat(P.mustard, { rough: 0.95 }), -W / 2 + 0.42, 0.72, -0.02, 0.06);
  pillow.rotation.set(-0.3, 0.35, 0.18);
}

// Мягкое кресло на деревянных ножках
function armchair(g) {
  const fabric = mat(P.terracotta, { rough: 0.95 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const leg = cylinder(g, 0.035, 0.022, 0.2, mat(C.woodLight), sx * 0.3, 0.1, sz * 0.27, 8);
    leg.rotation.set(sz * 0.18, 0, -sx * 0.18);
  }
  box(g, 0.8, 0.26, 0.74, fabric, 0, 0.32, 0, 0.08);
  box(g, 0.52, 0.14, 0.58, mat(0xdb7a52, { rough: 0.95 }), 0, 0.5, 0.06, 0.06);
  const back = box(g, 0.8, 0.66, 0.2, fabric, 0, 0.78, -0.29, 0.1);
  back.rotation.x = -0.12;
  for (const sx of [-1, 1]) box(g, 0.15, 0.4, 0.72, fabric, sx * 0.33, 0.52, 0, 0.07);
}

// Журнальный столик: кружка, книги, пульт
function coffee_table(g, t) {
  const W = t.w - 0.24, Dp = t.d - 0.3;
  box(g, W, 0.07, Dp, mat(C.woodLight), 0, 0.48, 0, 0.03);
  box(g, W - 0.12, 0.04, Dp - 0.1, mat(C.wood), 0, 0.16, 0, 0.02);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    cylinder(g, 0.035, 0.025, 0.46, mat(C.woodDark), sx * (W / 2 - 0.08), 0.23, sz * (Dp / 2 - 0.07), 8);
  }
  cylinder(g, 0.06, 0.055, 0.12, mat(C.white), 0.38, 0.575, 0.06, 14);
  const handle = torus(g, 0.035, 0.011, mat(C.white), 0.445, 0.58, 0.06);
  handle.rotation.y = Math.PI / 2;
  cylinder(g, 0.05, 0.05, 0.01, mat(0x5a3a26), 0.38, 0.63, 0.06, 14);
  box(g, 0.34, 0.05, 0.24, mat(0x5577e8), -0.3, 0.54, 0.02, 0.01);
  const top = box(g, 0.3, 0.05, 0.22, mat(0xe35d5b), -0.28, 0.59, 0.02, 0.01);
  top.rotation.y = 0.25;
  const remote = box(g, 0.06, 0.025, 0.2, mat(C.darker), 0.08, 0.525, -0.08, 0.01);
  remote.rotation.y = -0.5;
  box(g, 0.6, 0.06, 0.3, mat(0xf2b544), 0, 0.21, 0, 0.02);
}

// Платяной шкаф: две дверцы, ящик внизу, чемодан наверху
function wardrobe(g, t) {
  const W = t.w - 0.1, Dp = t.d - 0.12;
  const wood = mat(0xb07a52);
  box(g, W - 0.04, 0.1, Dp - 0.04, mat(C.woodDark), 0, 0.05, 0, 0.02);
  box(g, W, 2.96, Dp, wood, 0, 1.58, 0, 0.03);
  box(g, W + 0.08, 0.1, Dp + 0.06, mat(C.woodDark), 0, 3.1, 0, 0.02);
  const front = Dp / 2 + 0.012;
  const door = mat(0xc8946a);
  for (const sx of [-1, 1]) {
    box(g, W / 2 - 0.08, 2.3, 0.03, door, sx * (W / 4 - 0.005), 1.88, front, 0.02);
    box(g, W / 2 - 0.24, 1.9, 0.02, mat(0xd4a47c), sx * (W / 4 - 0.005), 1.92, front + 0.02, 0.02);
    cylinder(g, 0.016, 0.016, 0.3, mat(P.brass, { metal: 0.6, rough: 0.3 }), sx * 0.07, 1.75, front + 0.05, 8);
  }
  box(g, W - 0.12, 0.38, 0.03, door, 0, 0.38, front, 0.02);
  box(g, 0.3, 0.04, 0.04, mat(P.brass, { metal: 0.6, rough: 0.3 }), 0, 0.38, front + 0.03, 0.01);
  box(g, 0.9, 0.36, 0.5, mat(0x7d4f9e), -0.3, 3.33, 0, 0.05);
  box(g, 0.9, 0.06, 0.52, mat(0xf2b544), -0.3, 3.33, 0, 0.01);
}

// Мини-холодильник в стиле ретро, на нём банки газировки
function minifridge(g) {
  const body = mat(P.mint, { rough: 0.45 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    cylinder(g, 0.04, 0.03, 0.08, mat(C.metal), sx * 0.28, 0.04, sz * 0.26, 8);
  }
  box(g, 0.76, 1.0, 0.7, body, 0, 0.58, 0, 0.12);
  box(g, 0.7, 0.012, 0.02, mat(0x6fb3a1), 0, 0.82, 0.355, 0.002);
  box(g, 0.035, 0.38, 0.04, mat(0xdfe4ea, { metal: 0.7, rough: 0.25 }), 0.28, 0.55, 0.37, 0.015);
  box(g, 0.035, 0.12, 0.04, mat(0xdfe4ea, { metal: 0.7, rough: 0.25 }), 0.28, 0.93, 0.37, 0.015);
  box(g, 0.22, 0.06, 0.01, mat(0xe35d5b), -0.14, 0.95, 0.356, 0.01);
  const cans = [[0xe35d5b, -0.16, 0.05], [0x5577e8, 0.02, -0.08], [0xf2b544, 0.17, 0.1]];
  for (const [color, x, z] of cans) {
    cylinder(g, 0.055, 0.055, 0.17, mat(color, { metal: 0.5, rough: 0.35 }), x, 1.165, z, 14);
    cylinder(g, 0.045, 0.055, 0.015, mat(0xd8dde4, { metal: 0.8, rough: 0.3 }), x, 1.257, z, 14);
  }
}

// Аквариум на тумбе: песок, водоросли, камни, рыбки и пузырьки
function aquarium(g, t) {
  const W = t.w - 0.14, Dp = t.d - 0.2;
  box(g, W, 0.74, Dp + 0.06, mat(0x3a2e2a), 0, 0.37, 0, 0.03);
  box(g, W + 0.04, 0.05, Dp + 0.1, mat(C.wood), 0, 0.765, 0, 0.02);
  const y0 = 0.79, h = 0.92, inner = W - 0.08;
  box(g, inner, 0.1, Dp - 0.04, mat(0xe6d3a3, { rough: 1 }), 0, y0 + 0.05, 0, 0.03);
  const water = place(g, new THREE.BoxGeometry(inner, h - 0.2, Dp - 0.05), new THREE.MeshStandardMaterial({
    color: 0x45c8f0, transparent: true, opacity: 0.5, roughness: 0.1, emissive: 0x1f8fc4, emissiveIntensity: 0.55, depthWrite: false,
  }), 0, y0 + 0.1 + (h - 0.2) / 2, 0);
  water.castShadow = false;
  glass(g, new THREE.BoxGeometry(W, h, Dp), 0, y0 + h / 2, 0);
  for (const [x, z, s] of [[-0.6, -0.08, 1.1], [-0.42, 0.06, 0.8], [0.55, -0.06, 1.25], [0.66, 0.08, 0.7]]) {
    blob(g, 0.07, mat(C.greenDark, { flat: true }), x, y0 + 0.14 + 0.16 * s, z, 0.6, 2.6 * s, 0.6);
    blob(g, 0.06, mat(C.green, { flat: true }), x + 0.06, y0 + 0.12 + 0.12 * s, z + 0.03, 0.6, 2 * s, 0.6);
  }
  blob(g, 0.1, mat(0x8c8f99, { flat: true }), 0.15, y0 + 0.13, 0.02, 1.4, 0.7, 1);
  blob(g, 0.07, mat(0x6f727c, { flat: true }), 0.3, y0 + 0.12, -0.06, 1.2, 0.8, 1);
  const fish = (x, y, z, color, dir) => {
    blob(g, 0.06, mat(color, { rough: 0.5 }), x, y, z, 1.5, 1, 0.6, 1);
    const tail = cone(g, 0.045, 0.08, mat(color), x - dir * 0.11, y, z, 6);
    tail.rotation.z = (-dir * Math.PI) / 2;
    sphere(g, 0.012, mat(C.darker), x + dir * 0.06, y + 0.015, z + 0.03, 6);
  };
  fish(-0.2, y0 + 0.5, 0.05, 0xff8a2a, 1);
  fish(0.3, y0 + 0.36, -0.02, 0xffd23f, -1);
  fish(-0.5, y0 + 0.64, -0.04, 0xff5f8a, 1);
  for (const [x, y] of [[0.42, 0.42], [0.44, 0.55], [0.41, 0.66], [0.43, 0.75]]) {
    sphere(g, 0.016 + y * 0.01, mat(0xe8fbff, { emissive: 0x9fe8ff, glow: 0.4 }), x, y0 + y, 0.08, 8);
  }
  // Рамка по верху и лампа
  for (const sz of [-1, 1]) box(g, W + 0.04, 0.04, 0.05, mat(0x2b2f38), 0, y0 + h, sz * (Dp / 2), 0.01);
  for (const sx of [-1, 1]) box(g, 0.05, 0.04, Dp, mat(0x2b2f38), sx * (W / 2), y0 + h, 0, 0.01);
  box(g, W * 0.6, 0.03, 0.08, mat(0xe8fbff, { emissive: 0x9fe8ff, glow: 1.2 }), 0, y0 + h + 0.02, -Dp / 2 + 0.08, 0.01);
  glow(g, 0x5fd8ff, 2.2, 0, y0 + h / 2, 0.1, 0.25);
}

// Игровой автомат: светящийся экран с пришельцами, джойстик и кнопки
function arcade(g) {
  const body = mat(P.purple, { rough: 0.6 });
  box(g, 0.78, 2.18, 0.62, body, 0, 1.09, -0.06, 0.03);
  for (const sx of [-1, 1]) box(g, 0.02, 1.8, 0.5, mat(P.pink, { emissive: P.pink, glow: 0.6 }), sx * 0.4, 1.1, -0.02, 0.01);
  const screen = paintedMaterial('arcade', 256, 200, (ctx, w, h) => {
    ctx.fillStyle = '#0b0820';
    ctx.fillRect(0, 0, w, h);
    const invader = ['00100000100', '00010001000', '00111111100', '01101110110', '11111111111', '10111111101', '10100000101', '00011011000'];
    const draw = (x0, y0, color, px = 4) => {
      ctx.fillStyle = color;
      invader.forEach((row, y) => [...row].forEach((c, x) => { if (c === '1') ctx.fillRect(x0 + x * px, y0 + y * px, px, px); }));
    };
    draw(26, 30, '#3ff0de');
    draw(100, 30, '#ff5fae');
    draw(174, 30, '#ffd23f');
    draw(62, 82, '#7dff8a');
    draw(138, 82, '#3ff0de');
    ctx.fillStyle = '#ff5fae';
    ctx.fillRect(116, 168, 24, 10);
    ctx.fillRect(124, 160, 8, 8);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(127, 136, 3, 12);
    ctx.font = "bold 16px 'Rubik', monospace";
    ctx.fillText('1UP 0420', 10, 196);
  }, { emissive: true, rough: 0.3 });
  screen.emissiveIntensity = 0.9;
  box(g, 0.66, 0.56, 0.05, mat(C.darker), 0, 1.62, 0.255, 0.02);
  place(g, new THREE.PlaneGeometry(0.58, 0.46), screen, 0, 1.62, 0.283);
  const marquee = paintedMaterial('arcade-top', 256, 72, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, w, 0);
    gradient.addColorStop(0, '#ff5fae');
    gradient.addColorStop(1, '#7a5cff');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff6c2';
    ctx.font = "800 44px 'Rubik', 'Segoe UI', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ИГРА', w / 2, h / 2 + 2);
  }, { emissive: true });
  box(g, 0.78, 0.26, 0.2, body, 0, 2.06, 0.17, 0.02);
  place(g, new THREE.PlaneGeometry(0.7, 0.2), marquee, 0, 2.06, 0.272);
  const panel = box(g, 0.78, 0.1, 0.34, mat(C.darker), 0, 1.18, 0.33, 0.03);
  panel.rotation.x = 0.22;
  cylinder(g, 0.014, 0.014, 0.12, mat(C.metal), -0.18, 1.29, 0.36, 8);
  sphere(g, 0.045, mat(0xe35d5b, { rough: 0.3 }), -0.18, 1.36, 0.36, 12);
  [[0.06, 0x3ff0de], [0.16, 0xffd23f], [0.26, 0xff5fae]].forEach(([x, color], i) => {
    const b = cylinder(g, 0.034, 0.034, 0.04, mat(color, { emissive: color, glow: 0.5 }), x, 1.25 + (i % 2) * 0.01, 0.37 - (i % 2) * 0.05, 12);
    b.rotation.x = 0.22;
  });
  box(g, 0.16, 0.2, 0.03, mat(C.darker), 0, 0.6, 0.25, 0.01);
  box(g, 0.04, 0.1, 0.01, mat(0xffb13d, { emissive: 0xffb13d, glow: 1 }), 0, 0.62, 0.268, 0.004);
  glow(g, 0x7a5cff, 1.6, 0, 1.62, 0.4, 0.35);
}

// Синтезатор на X-стойке
function synth(g, t) {
  const W = t.w - 0.2;
  const metal = mat(C.metal, { metal: 0.5, rough: 0.4 });
  for (const sx of [-1, 1]) {
    for (const lean of [-1, 1]) {
      const leg = box(g, 0.04, 0.95, 0.04, metal, sx * (W / 2 - 0.25), 0.4, 0, 0.01);
      leg.rotation.x = lean * 0.55;
    }
  }
  rod(g, [-(W / 2 - 0.25), 0.4, 0], [W / 2 - 0.25, 0.4, 0], 0.02, metal);
  box(g, W, 0.11, 0.42, mat(C.darker), 0, 0.84, 0, 0.03);
  const keys = paintedMaterial('synth-keys', 512, 64, (ctx, w, h) => {
    const n = 29, kw = w / n;
    ctx.fillStyle = '#f4f2ee';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#9a9aa2';
    for (let i = 1; i < n; i++) ctx.fillRect(i * kw - 1, 0, 2, h);
    ctx.fillStyle = '#16161c';
    for (let i = 0; i < n - 1; i++) if (![2, 6].includes(i % 7)) ctx.fillRect((i + 1) * kw - kw * 0.3, 0, kw * 0.6, h * 0.6);
  }, { rough: 0.5 });
  const keyboard = place(g, new THREE.PlaneGeometry(W - 0.1, 0.22), keys, 0, 0.897, 0.08);
  keyboard.rotation.x = -Math.PI / 2;
  for (let i = 0; i < 6; i++) {
    cylinder(g, 0.022, 0.022, 0.03, mat(i < 3 ? 0xe35d5b : C.white), -W / 2 + 0.2 + i * 0.1, 0.905, -0.12, 10);
  }
  box(g, 0.32, 0.01, 0.08, mat(0x103020, { emissive: 0x3dffa0, glow: 0.8 }), 0.35, 0.897, -0.12, 0.005);
}

// Гитара на стойке: корпус «санбёрст», гриф, колки
function guitar(g) {
  const metal = mat(C.darker, { metal: 0.4, rough: 0.5 });
  rod(g, [-0.22, 0.01, 0.12], [0, 0.55, -0.14], 0.016, metal);
  rod(g, [0.22, 0.01, 0.12], [0, 0.55, -0.14], 0.016, metal);
  rod(g, [0, 0.01, -0.3], [0, 0.55, -0.14], 0.016, metal);
  rod(g, [-0.2, 0.12, 0.1], [0.2, 0.12, 0.1], 0.016, metal);
  const instrument = new THREE.Group();
  instrument.position.set(0, 0.12, 0.08);
  instrument.rotation.x = -0.24;
  g.add(instrument);
  const wood = mat(0xd9702a, { rough: 0.35 });
  const edge = mat(0x5a2a12, { rough: 0.4 });
  for (const [r, y] of [[0.27, 0.34], [0.2, 0.66]]) {
    const outer = cylinder(instrument, r + 0.015, r + 0.015, 0.1, edge, 0, y, 0, 28);
    outer.rotation.x = Math.PI / 2;
    const face = cylinder(instrument, r, r, 0.105, wood, 0, y, 0, 28);
    face.rotation.x = Math.PI / 2;
  }
  const hole = cylinder(instrument, 0.075, 0.075, 0.11, mat(0x1a0f08), 0, 0.6, 0.002, 20);
  hole.rotation.x = Math.PI / 2;
  box(instrument, 0.16, 0.035, 0.03, mat(0x3a2412), 0, 0.26, 0.055, 0.008);
  box(instrument, 0.07, 0.7, 0.04, mat(0x5a3a22), 0, 1.13, 0.02, 0.01);
  box(instrument, 0.1, 0.18, 0.035, mat(0x2a1a10), 0, 1.55, 0.02, 0.02);
  for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) {
    const peg = cylinder(instrument, 0.012, 0.012, 0.06, mat(0xe8e2d6, { metal: 0.6 }), sx * 0.07, 1.5 + i * 0.05, 0.02, 6);
    peg.rotation.z = Math.PI / 2;
  }
  for (let i = 0; i < 6; i++) {
    box(instrument, 0.003, 1.3, 0.003, mat(0xeae6dc, { metal: 0.8 }), -0.025 + i * 0.01, 0.93, 0.06, 0);
  }
}

// Домик для кота: когтеточки, будка, лежанка, спящий котик
function cat_tree(g) {
  const carpet = mat(0xd9cdb8, { rough: 1 });
  const rope = mat(0xc9a46c, { rough: 1, flat: true });
  box(g, 0.9, 0.08, 0.9, carpet, 0, 0.04, 0, 0.03);
  box(g, 0.5, 0.5, 0.5, carpet, -0.18, 0.33, -0.18, 0.05);
  const door = cylinder(g, 0.13, 0.13, 0.02, mat(0x3a3028), -0.18, 0.32, 0.075, 18);
  door.rotation.x = Math.PI / 2;
  cylinder(g, 0.08, 0.08, 1.6, rope, 0.26, 0.88, 0.26, 10);
  cylinder(g, 0.08, 0.08, 1.3, rope, -0.22, 1.23, -0.22, 10);
  box(g, 0.66, 0.07, 0.6, carpet, 0.1, 1.2, 0.1, 0.03);
  box(g, 0.6, 0.07, 0.6, carpet, -0.12, 1.88, -0.12, 0.03);
  const bed = cylinder(g, 0.3, 0.27, 0.12, mat(0x8b7bff, { rough: 1 }), -0.12, 1.97, -0.12, 20);
  bed.castShadow = true;
  cylinder(g, 0.24, 0.24, 0.06, mat(0xb2a7ff, { rough: 1 }), -0.12, 2.02, -0.12, 20);
  // Котик свернулся клубком
  const fur = mat(P.orange, { rough: 0.95 });
  blob(g, 0.17, fur, -0.12, 2.1, -0.1, 1.2, 0.62, 1, 1);
  blob(g, 0.1, fur, 0.02, 2.13, 0.02, 1, 0.9, 1, 1);
  for (const sx of [-1, 1]) {
    const ear = cone(g, 0.035, 0.07, fur, 0.02 + sx * 0.05, 2.22, 0.0, 4);
    ear.rotation.z = -sx * 0.3;
  }
  const tail = torus(g, 0.16, 0.035, fur, -0.12, 2.08, -0.1, Math.PI * 1.1);
  tail.rotation.x = Math.PI / 2;
  // Игрушка на верёвочке
  cylinder(g, 0.005, 0.005, 0.3, mat(C.white), 0.4, 1.02, 0.3, 4);
  sphere(g, 0.05, mat(P.pink, { rough: 0.8 }), 0.4, 0.86, 0.3, 10);
}

// Камин из камня: огонь, поленья, полка со свечами и рамкой
function fireplace(g, t) {
  const W = t.w - 0.1, Dp = t.d - 0.3;
  const stone = mat(P.stone, { rough: 1, flat: true });
  box(g, W, 1.24, Dp, stone, 0, 0.62, -0.08, 0.03);
  box(g, W + 0.1, 0.1, Dp + 0.12, mat(0x5a3a26), 0, 1.29, -0.04, 0.02);
  box(g, W * 0.7, 0.76, Dp - 0.12, stone, 0, 1.72, -0.14, 0.03);
  for (const [x, y] of [[-0.3, 1.5], [0.18, 1.62], [-0.08, 1.86], [0.34, 1.95], [-0.36, 2.0]]) {
    box(g, 0.2, 0.09, 0.02, mat(P.stoneDark, { rough: 1 }), x, y, Dp / 2 - 0.19, 0.02);
  }
  box(g, W + 0.06, 0.08, 0.3, mat(P.stoneDark, { rough: 1 }), 0, 0.04, 0.24, 0.02);
  const random = seeded(19);
  for (let i = 0; i < 9; i++) {
    const x = -W / 2 + 0.12 + random() * (W - 0.24), y = 0.15 + random() * 1.0;
    if (Math.abs(x) < 0.46 && y < 0.85) continue;
    box(g, 0.18 + random() * 0.1, 0.1, 0.02, mat(P.stoneDark, { rough: 1 }), x, y, Dp / 2 - 0.07, 0.02);
  }
  box(g, 0.86, 0.72, 0.05, mat(0x1b1412, { rough: 1 }), 0, 0.44, Dp / 2 - 0.07, 0.04);
  for (const [x, r] of [[-0.12, 0.3], [0.12, -0.3]]) {
    const log = cylinder(g, 0.055, 0.055, 0.5, mat(0x6e4a33, { flat: true }), x, 0.17, Dp / 2 - 0.02, 8);
    log.rotation.set(0, r, Math.PI / 2);
  }
  const flame = (x, h, color, k) => {
    const f = cone(g, 0.09 * k, h, mat(color, { emissive: color, glow: 1.8 }), x, 0.2 + h / 2, Dp / 2 - 0.02, 7);
    f.castShadow = false;
  };
  flame(0, 0.42, 0xff7a1a, 1.2);
  flame(-0.14, 0.3, 0xffa531, 1);
  flame(0.15, 0.32, 0xffa531, 1);
  flame(0.02, 0.24, 0xffe27a, 0.8);
  glow(g, 0xff8a2a, 1.6, 0, 0.42, Dp / 2 + 0.05, 0.6);
  lightPool(g, 0xff9a4d, 1.8, 0, 0.012, Dp / 2 + 0.5, 0.35);
  candle(g, -W / 2 + 0.22, 1.34, -0.02, 0.2);
  candle(g, -W / 2 + 0.36, 1.34, 0.02, 0.14);
  box(g, 0.32, 0.38, 0.04, mat(P.brass, { metal: 0.6, rough: 0.35 }), W / 2 - 0.35, 1.53, -0.06, 0.01);
  box(g, 0.24, 0.3, 0.01, mat(0x9fc6e8), W / 2 - 0.35, 1.53, -0.035, 0);
}

// Студийный микрофон на стойке с поп-фильтром
function mic_stand(g) {
  const metal = mat(C.darker, { metal: 0.5, rough: 0.4 });
  tripod(g, [0, 0.42, 0], 0.32, metal);
  cylinder(g, 0.018, 0.018, 1.0, metal, 0, 0.9, 0, 8);
  rod(g, [0, 1.36, 0], [0, 1.52, 0.42], 0.014, metal);
  const mic = new THREE.Group();
  mic.position.set(0, 1.52, 0.42);
  g.add(mic);
  mic.scale.setScalar(1.45);
  cylinder(mic, 0.055, 0.05, 0.22, mat(0x3a3f4a, { metal: 0.6, rough: 0.35 }), 0, 0.06, 0, 16);
  sphere(mic, 0.058, mat(0xc4c9d2, { metal: 0.8, rough: 0.45 }), 0, 0.2, 0, 14);
  cylinder(mic, 0.058, 0.058, 0.08, mat(0xc4c9d2, { metal: 0.8, rough: 0.45 }), 0, 0.15, 0, 16);
  torus(mic, 0.085, 0.008, metal, 0, 0.1, 0).rotation.x = Math.PI / 2;
  const filter = torus(mic, 0.12, 0.012, metal, 0, 0.16, 0.2);
  filter.rotation.x = -0.2;
  glass(mic, new THREE.CircleGeometry(0.115, 24), 0, 0.16, 0.2, { color: 0x111318, opacity: 0.55 }).rotation.x = -0.2;
  sphere(mic, 0.014, mat(0xff3b3b, { emissive: 0xff3b3b, glow: 1.5 }), 0.045, 0.06, 0.04, 8);
}

// Кольцевая лампа для стрима
function ring_light(g) {
  const metal = mat(C.darker, { metal: 0.5, rough: 0.4 });
  tripod(g, [0, 0.5, 0], 0.34, metal);
  cylinder(g, 0.018, 0.018, 1.2, metal, 0, 1.08, 0, 8);
  const ring = torus(g, 0.36, 0.045, mat(0xffffff, { emissive: 0xfff4e0, glow: 1.6, rough: 0.4 }), 0, 1.72, 0.04);
  ring.castShadow = false;
  torus(g, 0.36, 0.055, metal, 0, 1.72, 0.0);
  rod(g, [0, 1.36, 0.02], [0, 1.66, 0.02], 0.012, metal);
  box(g, 0.11, 0.2, 0.015, mat(C.darker), 0, 1.72, 0.04, 0.012);
  glow(g, 0xfff4e0, 1.7, 0, 1.72, 0.1, 0.5);
}

// Кактус в горшке, с розовым цветком
function cactus(g) {
  cylinder(g, 0.22, 0.17, 0.34, mat(P.terracotta), 0, 0.17, 0, 16);
  cylinder(g, 0.24, 0.24, 0.06, mat(0xb5623f), 0, 0.35, 0, 16);
  cylinder(g, 0.2, 0.2, 0.02, mat(0xd8c19a, { rough: 1 }), 0, 0.37, 0, 16);
  const green = mat(0x4f9a52, { flat: true, rough: 0.8 });
  cylinder(g, 0.11, 0.12, 0.7, green, 0, 0.72, 0, 8);
  sphere(g, 0.11, green, 0, 1.07, 0, 8);
  for (const [sx, y0, h] of [[-1, 0.62, 0.3], [1, 0.78, 0.22]]) {
    rod(g, [0, y0, 0], [sx * 0.2, y0, 0], 0.055, green, 8);
    cylinder(g, 0.06, 0.06, h, green, sx * 0.2, y0 + h / 2, 0, 8);
    sphere(g, 0.06, green, sx * 0.2, y0 + h, 0, 8);
  }
  blob(g, 0.05, mat(0xff7fb0, { flat: true }), 0.03, 1.17, 0.02, 1, 0.7, 1);
}

// Монстера: большие резные листья на длинных черешках
let monsteraLeaf = null;
function makeMonsteraLeaf() {
  const shape = new THREE.Shape();
  const slits = [0.55, 0.95, 1.35, 1.8, 2.2, 2.6];
  for (let i = 0; i <= 72; i++) {
    const a = -Math.PI / 2 + (i / 72) * Math.PI * 2;
    let r = 1;
    const side = Math.abs(((a + Math.PI / 2) % (Math.PI * 2)) - Math.PI);
    if (slits.some((s) => Math.abs(side - s) < 0.05)) r = 0.45;
    const x = Math.cos(a) * 0.3 * r, y = 0.36 + Math.sin(a) * 0.36 * r;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  const geometry = new THREE.ShapeGeometry(shape);
  return geometry;
}

function monstera(g) {
  monsteraLeaf ??= makeMonsteraLeaf();
  cylinder(g, 0.26, 0.2, 0.42, mat(C.white, { rough: 0.5 }), 0, 0.31, 0, 18);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    rod(g, [Math.cos(a) * 0.17, 0.12, Math.sin(a) * 0.17], [Math.cos(a) * 0.26, 0, Math.sin(a) * 0.26], 0.018, mat(C.woodLight));
  }
  cylinder(g, 0.23, 0.23, 0.02, mat(0x4a3526), 0, 0.52, 0, 16);
  const stem = mat(0x3e8a4a);
  const leaves = [
    [0.2, 0.55, 1.15, 0x2f8a4a], [2.3, 0.65, 1.3, 0x3a9a55], [4.2, 0.6, 1.05, 0x2a7d43],
    [1.2, 0.2, 1.6, 0x36925a], [3.3, 0.35, 1.45, 0x2f8a4a], [5.4, 0.3, 1.5, 0x3a9a55],
  ];
  for (const [az, lean, height, color] of leaves) {
    const end = [Math.cos(az) * lean * 0.75, height, Math.sin(az) * lean * 0.75];
    rod(g, [0, 0.5, 0], end, 0.016, stem, 6);
    const leaf = new THREE.Mesh(monsteraLeaf, new THREE.MeshStandardMaterial({ color, roughness: 0.6, side: THREE.DoubleSide }));
    leaf.castShadow = leaf.receiveShadow = true;
    leaf.position.set(...end);
    // Лист растёт от черешка наружу и чуть свисает
    leaf.rotation.order = 'YXZ';
    leaf.rotation.y = Math.PI / 2 - az;
    leaf.rotation.x = -1.0 - lean * 0.5;
    leaf.scale.setScalar(1.25);
    g.add(leaf);
  }
}

// Пуфик с пуговкой
function pouf(g) {
  const fabric = mat(P.mustard, { rough: 1 });
  cylinder(g, 0.32, 0.3, 0.34, fabric, 0, 0.2, 0, 24);
  const top = torus(g, 0.27, 0.06, fabric, 0, 0.37, 0);
  top.rotation.x = Math.PI / 2;
  cylinder(g, 0.28, 0.28, 0.08, fabric, 0, 0.38, 0, 24);
  cylinder(g, 0.04, 0.04, 0.02, mat(0xc4892a), 0, 0.425, 0, 12);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    box(g, 0.012, 0.3, 0.012, mat(0xc4892a), Math.cos(a) * 0.32, 0.2, Math.sin(a) * 0.32, 0);
  }
}

// Глобус на деревянной подставке
function globe(g) {
  const wood = mat(C.woodDark);
  cylinder(g, 0.24, 0.28, 0.06, wood, 0, 0.03, 0, 20);
  cylinder(g, 0.04, 0.06, 0.48, wood, 0, 0.3, 0, 12);
  const map = paintedMaterial('globe', 512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#4f9bd8';
    ctx.fillRect(0, 0, w, h);
    const random = seeded(53);
    ctx.fillStyle = '#7cc46a';
    for (let i = 0; i < 9; i++) {
      const cx = random() * w, cy = 50 + random() * (h - 100), rx = 30 + random() * 60, ry = 18 + random() * 40;
      for (let k = 0; k < 6; k++) {
        ctx.beginPath();
        ctx.ellipse(cx + (random() - 0.5) * rx, cy + (random() - 0.5) * ry, rx * 0.6, ry * 0.6, random() * 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.fillStyle = '#e8d9a8';
    for (let i = 0; i < 14; i++) {
      ctx.beginPath();
      ctx.arc(random() * w, 60 + random() * (h - 120), 6 + random() * 10, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#f4f8fb';
    ctx.fillRect(0, 0, w, 14);
    ctx.fillRect(0, h - 14, w, 14);
  }, { rough: 0.55 });
  const ball = place(g, new THREE.SphereGeometry(0.3, 32, 20), map, 0, 0.88, 0);
  ball.rotation.set(0.1, 0.8, 0.41);
  const ring = torus(g, 0.34, 0.016, mat(P.brass, { metal: 0.6, rough: 0.3 }), 0, 0.88, 0, Math.PI * 1.25);
  ring.rotation.set(0, Math.PI / 2, -Math.PI / 2 - 0.41 + Math.PI * 0.12);
  cylinder(g, 0.025, 0.025, 0.1, mat(P.brass, { metal: 0.6, rough: 0.3 }), 0, 0.55, 0, 8);
}

// Телескоп на треноге смотрит в потолок
function telescope(g) {
  const wood = mat(C.wood);
  tripod(g, [0, 0.95, 0], 0.4, wood, 0.03);
  cylinder(g, 0.07, 0.07, 0.12, mat(C.darker), 0, 1.0, 0, 12);
  const tube = new THREE.Group();
  tube.position.set(0, 1.12, 0);
  tube.rotation.x = -0.75;
  g.add(tube);
  const body = cylinder(tube, 0.1, 0.085, 1.1, mat(P.navy, { rough: 0.4, metal: 0.2 }), 0, 0, 0.1, 20);
  body.rotation.x = Math.PI / 2;
  for (const z of [-0.35, 0.3, 0.62]) {
    const band = cylinder(tube, 0.108, 0.108, 0.05, mat(P.brass, { metal: 0.7, rough: 0.3 }), 0, 0, z, 20);
    band.rotation.x = Math.PI / 2;
  }
  const lens = cylinder(tube, 0.09, 0.09, 0.01, mat(0x9fd8ff, { emissive: 0x3a7fb0, glow: 0.5, rough: 0.05 }), 0, 0, 0.656, 20);
  lens.rotation.x = Math.PI / 2;
  const eye = cylinder(tube, 0.03, 0.035, 0.16, mat(C.darker), 0, 0, -0.52, 10);
  eye.rotation.x = Math.PI / 2;
  const finder = cylinder(tube, 0.025, 0.025, 0.32, mat(C.white), 0, 0.14, 0.15, 10);
  finder.rotation.x = Math.PI / 2;
}

// Лава-лампа на круглом столике
function lava_lamp(g) {
  const wood = mat(C.woodLight);
  cylinder(g, 0.18, 0.2, 0.03, wood, 0, 0.015, 0, 18);
  cylinder(g, 0.03, 0.03, 0.42, wood, 0, 0.24, 0, 8);
  cylinder(g, 0.28, 0.28, 0.04, wood, 0, 0.47, 0, 22);
  const chrome = mat(0xd8dde4, { metal: 0.8, rough: 0.25 });
  cylinder(g, 0.07, 0.12, 0.16, chrome, 0, 0.57, 0, 16);
  glass(g, new THREE.CylinderGeometry(0.06, 0.1, 0.36, 18), 0, 0.83, 0, { color: 0xff5fae, opacity: 0.4 });
  const lava = mat(0xffa531, { emissive: 0xff7a1a, glow: 1.4 });
  for (const [x, y, r] of [[0, 0.71, 0.06], [0.015, 0.84, 0.04], [-0.01, 0.95, 0.032], [0.01, 0.76, 0.045]]) sphere(g, r, lava, x, y, 0, 10).castShadow = false;
  cylinder(g, 0.045, 0.06, 0.08, chrome, 0, 1.05, 0, 16);
  glow(g, 0xff5fae, 1.1, 0, 0.83, 0, 0.5);
}

// Напольная колонка
function speaker(g) {
  box(g, 0.56, 1.28, 0.5, mat(0x24262e, { rough: 0.7 }), 0, 0.66, -0.05, 0.04);
  const driver = (y, r) => {
    const ring = cylinder(g, r + 0.03, r + 0.03, 0.03, mat(0x3a3d46, { metal: 0.4 }), 0, y, 0.205, 24);
    ring.rotation.x = Math.PI / 2;
    const membrane = cylinder(g, r, r * 0.4, 0.04, mat(0x15161b, { rough: 0.9 }), 0, y, 0.21, 24);
    membrane.rotation.x = Math.PI / 2;
    sphere(g, r * 0.25, mat(0x2b2e36, { metal: 0.5 }), 0, y, 0.21, 12);
  };
  driver(0.46, 0.19);
  driver(0.92, 0.12);
  driver(1.16, 0.05);
  box(g, 0.56, 0.02, 0.02, mat(0x3ff0de, { emissive: 0x3ff0de, glow: 1.4 }), 0, 0.06, 0.205, 0.005);
  glow(g, 0x3ff0de, 0.9, 0, 0.06, 0.25, 0.3);
}

// Игровой компьютер: за стеклянным боком - вентиляторы с подсветкой,
// видеокарта и планки памяти
function gaming_pc(g) {
  const shell = mat(0x17181e, { rough: 0.5 });
  box(g, 0.5, 0.06, 0.88, mat(C.darker), 0, 0.03, 0, 0.02);
  box(g, 0.46, 0.06, 0.84, shell, 0, 0.09, 0, 0.02);
  box(g, 0.46, 0.06, 0.84, shell, 0, 1.07, 0, 0.02);
  box(g, 0.46, 1.04, 0.06, shell, 0, 0.58, -0.39, 0.02);
  box(g, 0.46, 1.04, 0.06, shell, 0, 0.58, 0.39, 0.02);
  box(g, 0.06, 1.04, 0.84, shell, -0.2, 0.58, 0, 0.02);
  box(g, 0.02, 0.92, 0.72, mat(0x0b0c12), -0.16, 0.58, 0, 0.005);
  // Всё внутри - пониже и ближе к задней стенке: сверху и спереди корпус
  // закрывает полость от камеры
  [[0xff5fae, 0.64], [0x3ff0de, 0.38]].forEach(([color, y]) => {
    const fan = torus(g, 0.1, 0.018, mat(color, { emissive: color, glow: 1.8 }), -0.13, y, -0.18);
    fan.rotation.y = Math.PI / 2;
    fan.castShadow = false;
    const hub = cylinder(g, 0.035, 0.035, 0.02, mat(0x2b2e36), -0.13, y, -0.18, 10);
    hub.rotation.z = Math.PI / 2;
    glow(g, color, 0.55, -0.06, y, -0.18, 0.45);
  });
  box(g, 0.22, 0.08, 0.5, mat(0x2b2e36, { metal: 0.5 }), -0.03, 0.18, -0.1, 0.01);
  box(g, 0.01, 0.02, 0.46, mat(0x7dff8a, { emissive: 0x7dff8a, glow: 1.4 }), 0.085, 0.2, -0.1, 0.004);
  for (let i = 0; i < 3; i++) box(g, 0.08, 0.16, 0.02, mat(0xffd23f, { emissive: 0xffd23f, glow: 0.9 }), -0.11, 0.66, 0.02 + i * 0.035, 0.004);
  glass(g, new THREE.PlaneGeometry(0.76, 0.96), 0.232, 0.58, 0, { color: 0xb8c4ff, opacity: 0.12 }).rotation.y = Math.PI / 2;
  box(g, 0.02, 0.9, 0.02, mat(0xff5fae, { emissive: 0xff5fae, glow: 1.2 }), 0.12, 0.58, 0.425, 0.005);
}

// Круглый коврик: кольца пастельных цветов
function rug_round(g, t) {
  const r = Math.min(t.w, t.d) / 2 - 0.08;
  const art = paintedMaterial('rug-round', 512, 512, (ctx, w, h) => {
    const rings = ['#e8735a', '#f3ead8', '#e7b041', '#f3ead8', '#2f9e94', '#f3ead8', '#e8735a'];
    rings.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, (w / 2) * (1 - i / rings.length), 0, Math.PI * 2);
      ctx.fill();
    });
  }, { rough: 1 });
  const mesh = place(g, new THREE.CircleGeometry(r, 48), art, 0, 0.022, 0);
  mesh.rotation.x = -Math.PI / 2;
  mesh.castShadow = false;
  cylinder(g, r, r, 0.02, mat(0xb85a45, { rough: 1 }), 0, 0.01, 0, 48).castShadow = false;
}

// Полосатый ковёр с бахромой
function rug_stripes(g, t) {
  const W = t.w - 0.16, Dp = t.d - 0.3;
  const art = paintedMaterial('rug-stripes', 256, 384, (ctx, w, h) => {
    const stripes = ['#2b3a67', '#f3ead8', '#e8735a', '#f3ead8', '#2f9e94', '#f3ead8', '#e7b041', '#f3ead8', '#2b3a67'];
    const sh = h / stripes.length;
    stripes.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, i * sh, w, sh + 1);
    });
    ctx.fillStyle = 'rgba(0, 0, 0, 0.06)';
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
  }, { rough: 1 });
  const top = place(g, new THREE.PlaneGeometry(W, Dp), art, 0, 0.026, 0);
  top.rotation.x = -Math.PI / 2;
  top.castShadow = false;
  box(g, W, 0.024, Dp, mat(0x2b3a67, { rough: 1 }), 0, 0.012, 0, 0.008).castShadow = false;
  for (const sz of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      box(g, 0.025, 0.012, 0.12, mat(P.cream, { rough: 1 }), -W / 2 + 0.06 + i * ((W - 0.12) / 11), 0.008, sz * (Dp / 2 + 0.06), 0).castShadow = false;
    }
  }
}

// --- ещё для стен ---

// Настенные часы
function clock(g) {
  const face = paintedMaterial('clock', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#fbf6ec';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2c303b';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r1 = i % 3 ? 100 : 92;
      ctx.save();
      ctx.translate(w / 2 + Math.sin(a) * r1, h / 2 - Math.cos(a) * r1);
      ctx.rotate(a);
      ctx.fillRect(-3, 0, 6, i % 3 ? 14 : 22);
      ctx.restore();
    }
  }, { rough: 0.6 });
  const rim = cylinder(g, 0.38, 0.38, 0.08, mat(0xe35d5b), 0, 0, 0.05, 32);
  rim.rotation.x = Math.PI / 2;
  const dial = place(g, new THREE.CircleGeometry(0.32, 32), face, 0, 0, 0.092);
  dial.castShadow = false;
  const hour = box(g, 0.03, 0.17, 0.012, mat(C.darker), 0.04, 0.06, 0.1, 0.005);
  hour.rotation.z = -0.7;
  const minute = box(g, 0.02, 0.25, 0.012, mat(C.darker), -0.06, 0.09, 0.106, 0.005);
  minute.rotation.z = 0.6;
  cylinder(g, 0.025, 0.025, 0.02, mat(0xe35d5b), 0, 0, 0.11, 12).rotation.x = Math.PI / 2;
}

// Окно в ночь: луна и звёзды, на подоконнике цветок
function windowNight(g, t) {
  const W = t.w - 0.16, H = t.h - 0.2;
  const frame = mat(C.white, { rough: 0.6 });
  const sky = paintedMaterial('window-sky', 256, 256, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, '#141a45');
    gradient.addColorStop(1, '#4b3a8a');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    const random = seeded(61);
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(255, 255, 255, ${0.4 + random() * 0.6})`;
      ctx.fillRect(random() * w, random() * h * 0.8, 2, 2);
    }
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(180, 70, 30, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1c2152';
    ctx.beginPath(); ctx.arc(194, 60, 27, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#211a3d';
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 32) ctx.lineTo(x, h - 30 - Math.sin(x * 0.05) * 14 - (x % 64 ? 10 : 30));
    ctx.lineTo(w, h);
    ctx.fill();
  }, { emissive: true, rough: 0.2 });
  box(g, W, H, 0.06, frame, 0, 0, 0.03, 0.02);
  place(g, new THREE.PlaneGeometry(W - 0.16, H - 0.16), sky, 0, 0, 0.065);
  box(g, 0.06, H - 0.12, 0.05, frame, 0, 0, 0.08, 0.01);
  box(g, W - 0.12, 0.06, 0.05, frame, 0, 0.1, 0.08, 0.01);
  box(g, W + 0.14, 0.07, 0.24, frame, 0, -H / 2 - 0.02, 0.12, 0.02);
  cylinder(g, 0.08, 0.06, 0.14, mat(P.terracotta), W / 2 - 0.22, -H / 2 + 0.085, 0.13, 12);
  blob(g, 0.11, mat(C.green, { flat: true }), W / 2 - 0.22, -H / 2 + 0.22, 0.13, 1, 1.1, 1);
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const fold = cylinder(g, 0.06, 0.08, H + 0.1, mat(i % 2 ? 0xd8c6f0 : 0xe8dcf7, { rough: 1 }), sx * (W / 2 + 0.02 - i * 0.07), 0.02, 0.12, 8);
      fold.scale.z = 0.6;
    }
  }
  const rod2 = cylinder(g, 0.02, 0.02, W + 0.4, mat(P.brass, { metal: 0.6, rough: 0.3 }), 0, H / 2 + 0.08, 0.14, 8);
  rod2.rotation.z = Math.PI / 2;
  glow(g, 0x8a7bff, 2.2, 0, 0, 0.15, 0.16);
}

// Картина с горами в золотой раме
function painting(g, t) {
  const W = t.w - 0.24, H = t.h - 0.24;
  const art = paintedMaterial('painting', 384, 192, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#ffc98a');
    sky.addColorStop(0.6, '#ff8f7a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff1c2';
    ctx.beginPath(); ctx.arc(250, 78, 26, 0, Math.PI * 2); ctx.fill();
    const ridge = (color, base, peaks) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, h);
      ctx.lineTo(0, base);
      for (const [x, y] of peaks) ctx.lineTo(x, y);
      ctx.lineTo(w, base);
      ctx.lineTo(w, h);
      ctx.fill();
    };
    ridge('#8a6aa8', 120, [[60, 70], [120, 110], [190, 52], [270, 118], [330, 80]]);
    ridge('#5b4a86', 150, [[40, 128], [110, 92], [170, 140], [240, 100], [320, 150]]);
    ctx.fillStyle = '#f6f2ff';
    ctx.beginPath(); ctx.moveTo(190, 52); ctx.lineTo(176, 70); ctx.lineTo(205, 70); ctx.fill();
    ctx.fillStyle = '#3f8fb0';
    ctx.fillRect(0, 160, w, 32);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
    for (let i = 0; i < 6; i++) ctx.fillRect(30 + i * 60, 170 + (i % 2) * 8, 26, 3);
  }, { rough: 0.9 });
  box(g, W + 0.14, H + 0.14, 0.06, mat(P.brass, { metal: 0.55, rough: 0.35 }), 0, 0, 0.03, 0.02);
  place(g, new THREE.PlaneGeometry(W, H), art, 0, 0, 0.062);
}

// Неоновое сердце на прозрачной пластине
let heartCurve = null;
function neon_heart(g) {
  if (!heartCurve) {
    const points = [];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const x = 16 * Math.sin(a) ** 3;
      const y = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
      points.push(new THREE.Vector3(x * 0.022, y * 0.022 + 0.03, 0));
    }
    heartCurve = new THREE.CatmullRomCurve3(points, true);
  }
  glass(g, new THREE.BoxGeometry(0.86, 0.8, 0.02), 0, 0, 0.02, { color: 0xffffff, opacity: 0.12 });
  const tube = place(g, new THREE.TubeGeometry(heartCurve, 96, 0.025, 8, true), mat(0xff7ac4, { emissive: 0xff3ea5, glow: 2.2, rough: 0.3 }), 0, 0, 0.06);
  tube.castShadow = false;
  glow(g, 0xff3ea5, 1.6, 0, 0.02, 0.12, 0.55);
  lightPool(g, 0xff3ea5, 1.8, 0, 0, 0.012, 0.25, 0);
}

// Дартс: мишень и два дротика
function darts(g) {
  const board = paintedMaterial('darts', 256, 256, (ctx, w, h) => {
    const cx = w / 2, cy = h / 2;
    ctx.fillStyle = '#1b1d24';
    ctx.beginPath(); ctx.arc(cx, cy, 128, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 20; i++) {
      const a0 = (i / 20) * Math.PI * 2 - Math.PI / 20, a1 = a0 + Math.PI / 10;
      const ring = (r0, r1, color) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx, cy, r1, a0, a1);
        ctx.arc(cx, cy, r0, a1, a0, true);
        ctx.fill();
      };
      ring(12, 104, i % 2 ? '#f1e3c4' : '#1b1d24');
      ring(62, 70, i % 2 ? '#2f8a4a' : '#d9443d');
      ring(96, 104, i % 2 ? '#2f8a4a' : '#d9443d');
    }
    ctx.fillStyle = '#2f8a4a';
    ctx.beginPath(); ctx.arc(cx, cy, 12, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#d9443d';
    ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2); ctx.fill();
  }, { rough: 0.9 });
  const back = cylinder(g, 0.4, 0.4, 0.06, mat(0x2b2e36), 0, 0, 0.03, 32);
  back.rotation.x = Math.PI / 2;
  place(g, new THREE.CircleGeometry(0.37, 32), board, 0, 0, 0.062);
  const dart = (x, y, color) => {
    rod(g, [x, y, 0.06], [x + 0.03, y + 0.02, 0.24], 0.008, mat(0xd8dde4, { metal: 0.8 }));
    const flight = cone(g, 0.035, 0.07, mat(color), x + 0.034, y + 0.023, 0.26, 3);
    flight.rotation.x = Math.PI / 2 + 0.2;
  };
  dart(0.02, 0.03, 0xffd23f);
  dart(-0.12, -0.09, 0x5fb4ff);
}

// Гирлянда с лампочками: провод провисает, лампочки светятся
function bulb_lights(g, t) {
  const W = t.w - 0.1;
  const points = [];
  for (let i = 0; i <= 24; i++) {
    const x = -W / 2 + (i / 24) * W;
    const sag = Math.abs(Math.sin((i / 24) * Math.PI * 2)) * 0.22;
    points.push(new THREE.Vector3(x, 0.2 - sag, 0.06));
  }
  const curve = new THREE.CatmullRomCurve3(points);
  place(g, new THREE.TubeGeometry(curve, 64, 0.008, 5, false), mat(0x2b2e36), 0, 0, 0);
  const colors = [0xffd23f, 0xff5fae, 0x3ff0de, 0x7dff8a, 0xff8a2a];
  for (let i = 0; i < 11; i++) {
    const p = curve.getPoint((i + 0.5) / 11);
    const color = colors[i % colors.length];
    cylinder(g, 0.016, 0.016, 0.04, mat(0x2b2e36), p.x, p.y - 0.03, p.z, 6);
    const bulb = sphere(g, 0.04, mat(color, { emissive: color, glow: 1.8, rough: 0.3 }), p.x, p.y - 0.08, p.z + 0.01, 10);
    bulb.scale.y = 1.3;
    bulb.castShadow = false;
    glow(g, color, 0.42, p.x, p.y - 0.08, p.z + 0.05, 0.6);
  }
}

// Табличка «В ЭФИРЕ» - горит красным
function onair(g, t) {
  const W = t.w - 0.3, H = t.h - 0.45;
  const sign = paintedMaterial('onair', 384, 128, (ctx, w, h) => {
    ctx.fillStyle = '#e8213a';
    roundRect(ctx, 0, 0, w, h, 24);
    ctx.fill();
    ctx.strokeStyle = '#ffd1d6';
    ctx.lineWidth = 6;
    roundRect(ctx, 10, 10, w - 20, h - 20, 16);
    ctx.stroke();
    ctx.fillStyle = '#fff4f5';
    ctx.font = "800 64px 'Rubik', 'Segoe UI', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('В ЭФИРЕ', w / 2, h / 2 + 4);
  }, { emissive: true });
  sign.emissiveIntensity = 0.8;
  box(g, W + 0.08, H + 0.08, 0.1, mat(0x1b1d24), 0, 0, 0.05, 0.03);
  place(g, new THREE.PlaneGeometry(W, H), sign, 0, 0, 0.102);
  glow(g, 0xff2a44, 1.8, 0, 0, 0.2, 0.4);
  lightPool(g, 0xff2a44, 2.2, 0, 0, 0.012, 0.22, 0);
}

// Кубки с открытыми чашами, фигурными ручками и медалями на пьедесталах.
function trophy_shelf(g, t) {
  const W = t.w - 0.08;
  const enamel = mat(0x224b66, { rough: 0.34 });
  const brass = mat(0xffc861, { metal: 0.35, rough: 0.27 });
  box(g, W, 0.085, 0.49, mat(0x8c4d31), 0, -0.34, 0.245, 0.024);
  box(g, W - 0.025, 0.018, 0.485, brass, 0, -0.351, 0.251, 0.008);
  for (const side of [-1, 1]) {
    const x = side * (W / 2 - 0.17);
    slat(g, [x, -0.47, 0.035], [x, -0.368, 0.32], 0.055, 0.045, brass);
  }
  const trophy = (x, scale, podium, color, ribbon, facets) => {
    const cup = new THREE.Group();
    cup.position.set(x, -0.298, 0.245);
    cup.scale.setScalar(scale);
    g.add(cup);
    const metal = mat(color, { metal: 0.35, rough: 0.28 });
    box(cup, 0.266, podium, 0.248, enamel, 0, podium / 2, 0, 0.018);
    box(cup, 0.27, 0.021, 0.252, metal, 0, podium - 0.006, 0, 0.008);
    box(cup, 0.118, 0.039, 0.009, metal, 0, podium * 0.47, 0.125, 0.005);
    const bowl = new THREE.Group();
    bowl.position.y = podium;
    cup.add(bowl);
    lathe(bowl, [[0, 0], [0.09, 0], [0.093, 0.018], [0.077, 0.035], [0.034, 0.053],
      [0.023, 0.104], [0.039, 0.13], [0.048, 0.151], [0.095, 0.176], [0.131, 0.212],
      [0.156, 0.259], [0.165, 0.327], [0.174, 0.34], [0.174, 0.352], [0.159, 0.352],
      [0.148, 0.305], [0.135, 0.257], [0.105, 0.211], [0.061, 0.179], [0, 0.172]],
    metal, 0, 0, 0, facets);
    lathe(bowl, [[0.153, 0.248], [0.163, 0.27], [0.165, 0.286]], mat(ribbon, { rough: 0.32 }), 0, 0, 0, facets);
    for (const side of [-1, 1]) {
      const handle = [[0.156, 0.311], [0.204, 0.343], [0.239, 0.326], [0.24, 0.295],
        [0.225, 0.261], [0.184, 0.22], [0.12, 0.204]];
      tube(bowl, handle.map(([r, y]) => [side * r, y, 0]), 0.014, metal, { segments: 16, radial: 6 });
    }
    star(bowl, 0.068, brass, 0, 0.266, 0.162);
  };
  trophy(-0.59, 1.12, 0.12, 0xd5e8fb, 0x3c79b9, 24);
  trophy(0, 1.39, 0.16, 0xffbf36, 0xbd334a, 32);
  trophy(0.59, 1.01, 0.1, 0xe18b58, 0x2b847d, 12);
}

// Карта сокровищ: пергамент, остров, пунктир и крестик
function treasure_map(g, t) {
  const W = t.w - 0.3, H = t.h - 0.3;
  const art = paintedMaterial('treasure-map', 384, 192, (ctx, w, h) => {
    ctx.fillStyle = '#e9d3a2';
    ctx.beginPath();
    const random = seeded(67);
    ctx.moveTo(6, 6);
    for (let x = 6; x < w - 6; x += 18) ctx.lineTo(x, 4 + random() * 8);
    for (let y = 6; y < h - 6; y += 18) ctx.lineTo(w - 4 - random() * 8, y);
    for (let x = w - 6; x > 6; x -= 18) ctx.lineTo(x, h - 4 - random() * 8);
    for (let y = h - 6; y > 6; y -= 18) ctx.lineTo(4 + random() * 8, y);
    ctx.fill();
    ctx.fillStyle = 'rgba(140, 90, 40, 0.18)';
    for (let i = 0; i < 30; i++) {
      ctx.beginPath(); ctx.arc(random() * w, random() * h, 6 + random() * 18, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#b7c97a';
    ctx.strokeStyle = '#7a5a2a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(120, 50);
    ctx.bezierCurveTo(200, 20, 300, 50, 290, 100);
    ctx.bezierCurveTo(285, 150, 190, 170, 130, 150);
    ctx.bezierCurveTo(70, 130, 70, 70, 120, 50);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#7a3a1a';
    ctx.setLineDash([8, 7]);
    ctx.beginPath();
    ctx.moveTo(30, 160);
    ctx.bezierCurveTo(90, 170, 120, 90, 170, 110);
    ctx.bezierCurveTo(210, 125, 220, 80, 245, 88);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#c8302a';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(240, 78); ctx.lineTo(258, 98); ctx.moveTo(258, 78); ctx.lineTo(240, 98);
    ctx.stroke();
    ctx.fillStyle = '#7a5a2a';
    drawStar(ctx, 340, 40, 18, '#7a5a2a', 4);
  }, { rough: 1 });
  place(g, new THREE.PlaneGeometry(W, H), art, 0, 0, 0.012);
  for (const [sx, sy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    sphere(g, 0.025, mat(0xd9443d, { rough: 0.4 }), sx * (W / 2 - 0.08), sy * (H / 2 - 0.08), 0.03, 8);
  }
}

// --- ещё мебель: хобби, спорт, уют и Новый год ---

const H = {
  taupe: 0xa39586, plastic: 0x26282f, pine: 0x2f7d4b, pineLight: 0x3f9a5c, wicker: 0xf4f0e8, pink: 0xf5c3cf,
  sage: 0x9cc2b6, sageDark: 0x7ea89b, clay: 0xa86a45, lilac: 0x9d88d8, steel: 0xc9ced6,
};

// Тело вращения по профилю [[радиус, высота], ...]: вазы, чашки, горшки.
// Снаружи профиль идёт снизу вверх, а внутри стенки - обратно вниз: так у
// сосуда видна толщина края
function lathe(g, profile, material, x = 0, y = 0, z = 0, segments = 24) {
  return place(g, new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), segments), material, x, y, z);
}

// Трубка через точки: изогнутые стойки, леска, ремешки, прутья плетёнки
function tube(g, points, r, material, { closed = false, segments = 40, radial = 8 } = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed);
  return place(g, new THREE.TubeGeometry(curve, segments, r, radial, closed), material, 0, 0, 0);
}

// Брусок от точки a до точки b: ножки мольберта
function slat(g, a, b, w, d, material) {
  const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b);
  const dir = to.clone().sub(from);
  const m = place(g, roundedBox(w, dir.length(), d, 0.012), material, 0, 0, 0);
  m.position.copy(from).add(to).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return m;
}

// Цветок: розетка из n лепестков лицом вверх - ромашки в вазе, цветы на ковре
const flowerGeometries = new Map();
function flower(g, size, petals, middle, x, y, z, { n = 12, tiltX = 0, tiltZ = 0, turn = 0 } = {}) {
  if (!flowerGeometries.has(n)) {
    const s = new THREE.Shape();
    const steps = n * 10;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const r = 0.3 + 0.7 * Math.pow(Math.abs(Math.cos((a * n) / 2)), 0.6);
      if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r); else s.moveTo(r, 0);
    }
    const geometry = new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false });
    geometry.rotateX(-Math.PI / 2);
    flowerGeometries.set(n, geometry);
  }
  const head = new THREE.Group();
  head.position.set(x, y, z);
  head.rotation.set(tiltX, turn, tiltZ, 'YXZ');
  g.add(head);
  place(head, flowerGeometries.get(n), petals, 0, 0, 0).scale.setScalar(size);
  sphere(head, size * 0.32, middle, 0, size * 0.08, 0, 10).scale.y = 0.6;
  return head;
}

// Пятиконечная выпуклая звезда лицом к +z: на ёлку и на подушку
let starGeometry = null;
function star(g, size, material, x, y, z) {
  if (!starGeometry) {
    const s = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 0.21 : 0.5;
      const a = Math.PI / 2 + (i * Math.PI) / 5;
      if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r); else s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    s.closePath();
    starGeometry = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.06, bevelSegments: 2 });
    starGeometry.translate(0, 0, -0.06);
  }
  const m = place(g, starGeometry, material, x, y, z);
  m.scale.setScalar(size);
  return m;
}

// Маленькая кровать: узкая, с изголовьем на столбиках, плед и подушка
function bed_small(g, t) {
  const W = t.w - 0.16, D = t.d - 0.12;
  const frame = mat(C.woodLight), post = mat(C.wood);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    box(g, 0.11, 0.12, 0.11, mat(C.woodDark), sx * (W / 2 - 0.08), 0.06, sz * (D / 2 - 0.08));
  }
  box(g, W, 0.24, D, frame, 0, 0.24, 0, 0.05);
  // Матрас: верх - на 0.59. Одеяло - до спинки в ногах, а не поверх неё,
  // и уже, чем расстояние между столбиками
  box(g, W - 0.08, 0.24, D - 0.16, mat(C.white), 0, 0.47, 0.02, 0.08);
  duvet(g, { w: W - 0.08, top: 0.59, z0: -D / 2 + 0.56, z1: D / 2 - 0.095, color: P.coral, fold: 0xf6b39e, hang: 0.12 });
  const pillow = box(g, 0.56, 0.15, 0.34, mat(C.white, { rough: 0.9 }), 0, 0.66, -D / 2 + 0.34, 0.08);
  pillow.rotation.x = -0.12;
  // Изголовье и спинка в ногах - на столбиках с шариками. Спинка выше
  // матраса: одеяло кончается у неё
  box(g, W - 0.08, 0.66, 0.08, frame, 0, 0.62, -D / 2 + 0.05, 0.035);
  box(g, W - 0.08, 0.44, 0.07, frame, 0, 0.5, D / 2 - 0.04, 0.03).userData.footboard = true;
  for (const [z, h] of [[-D / 2 + 0.05, 1.0], [D / 2 - 0.04, 0.8]]) {
    for (const sx of [-1, 1]) {
      cylinder(g, 0.045, 0.05, h, post, sx * (W / 2 - 0.045), h / 2, z, 12);
      sphere(g, 0.062, post, sx * (W / 2 - 0.045), h + 0.03, z, 12);
    }
  }
}

// Письменный стол: светлая столешница, белая тумба с ящиками, один монитор,
// клавиатура, мышка, кружка и настольная лампа
function desk_monitor(g, t) {
  const W = t.w - 0.12, Dp = t.d - 0.16, top = 0.76;
  const white = mat(0xe8e5de, { rough: 0.6 });
  box(g, W, 0.06, Dp, mat(C.woodLight), 0, top, 0, 0.025);
  const cx = -W / 2 + 0.27;
  box(g, 0.5, top - 0.03, Dp - 0.04, white, cx, (top - 0.03) / 2, 0, 0.03);
  for (const y of [0.2, 0.5]) {
    box(g, 0.44, 0.24, 0.02, mat(0xf6f4ef, { rough: 0.6 }), cx, y, Dp / 2 - 0.01, 0.015);
    box(g, 0.16, 0.03, 0.03, mat(C.woodLight), cx, y + 0.05, Dp / 2 + 0.01, 0.01);
  }
  for (const sz of [-1, 1]) box(g, 0.06, top - 0.03, 0.06, white, W / 2 - 0.07, (top - 0.03) / 2, sz * (Dp / 2 - 0.07), 0.02);
  box(g, 0.05, 0.05, Dp - 0.16, white, W / 2 - 0.07, 0.14, 0, 0.015);
  // Монитор: на экране - рабочий стол с окошком
  const screen = paintedMaterial('desk-monitor', 256, 150, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#7fb8ff');
    sky.addColorStop(1, '#ffc9a8');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(196, 50, 17, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#6fbf8a';
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.quadraticCurveTo(70, 72, 150, 112);
    ctx.quadraticCurveTo(210, 88, w, 102);
    ctx.lineTo(w, h);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    roundRect(ctx, 22, 18, 108, 74, 6);
    ctx.fill();
    ctx.fillStyle = '#5577e8';
    ctx.fillRect(22, 18, 108, 11);
    ctx.fillStyle = '#c3c8d4';
    for (let i = 0; i < 4; i++) ctx.fillRect(31, 38 + i * 12, 58 + (i % 2) * 26, 5);
    ctx.fillStyle = 'rgba(30, 34, 48, 0.6)';
    ctx.fillRect(0, h - 12, w, 12);
  }, { emissive: true, rough: 0.35 });
  screen.emissiveIntensity = 0.6;
  const mx = 0.1, mz = -Dp / 2 + 0.17;
  cylinder(g, 0.15, 0.16, 0.025, mat(C.darker), mx, top + 0.042, mz, 20).scale.z = 0.65;
  box(g, 0.06, 0.34, 0.04, mat(C.darker), mx, top + 0.2, mz - 0.02, 0.015);
  const monitor = new THREE.Group();
  monitor.position.set(mx, top + 0.47, mz);
  monitor.rotation.x = -0.06;
  g.add(monitor);
  box(monitor, 0.98, 0.58, 0.05, mat(C.darker), 0, 0, 0, 0.025);
  place(monitor, new THREE.PlaneGeometry(0.92, 0.5), screen, 0, 0.012, 0.027);
  glow(g, 0x9fc4ff, 1.5, mx, top + 0.47, mz + 0.22, 0.2);
  // Клавиатура, мышка на коврике, кружка
  const keys = paintedMaterial('desk-keys', 256, 80, (ctx, w, h) => {
    ctx.fillStyle = '#d7dae2';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 14; k++) ctx.fillRect(6 + k * 17.6, 6 + row * 18, 14, 14);
    }
  }, { rough: 0.6 });
  box(g, 0.62, 0.025, 0.2, mat(0xe9ebf0, { rough: 0.6 }), mx - 0.05, top + 0.043, 0.13, 0.01);
  place(g, new THREE.PlaneGeometry(0.58, 0.17), keys, mx - 0.05, top + 0.0565, 0.13).rotation.x = -Math.PI / 2;
  box(g, 0.28, 0.008, 0.24, mat(0x3d4252, { rough: 1 }), mx + 0.5, top + 0.034, 0.12, 0.004);
  box(g, 0.07, 0.04, 0.11, mat(0xf6f4ef, { rough: 0.5 }), mx + 0.5, top + 0.056, 0.12, 0.03);
  cylinder(g, 0.055, 0.05, 0.12, mat(P.mustard), cx + 0.04, top + 0.09, 0.12, 14);
  torus(g, 0.035, 0.011, mat(P.mustard), cx + 0.1, top + 0.095, 0.12).rotation.y = Math.PI / 2;
  cylinder(g, 0.046, 0.046, 0.01, mat(0x5a3a26), cx + 0.04, top + 0.145, 0.12, 14);
  // Настольная лампа светит на стол
  const lx = W / 2 - 0.2, lz = -Dp / 2 + 0.15;
  const lampMat = mat(P.teal, { rough: 0.45 });
  cylinder(g, 0.09, 0.1, 0.03, lampMat, lx, top + 0.045, lz, 16);
  rod(g, [lx, top + 0.05, lz], [lx - 0.02, top + 0.4, lz + 0.02], 0.014, mat(C.darker));
  rod(g, [lx - 0.02, top + 0.4, lz + 0.02], [lx - 0.14, top + 0.44, lz + 0.18], 0.014, mat(C.darker));
  const shade = cylinder(g, 0.035, 0.085, 0.13, lampMat, lx - 0.16, top + 0.4, lz + 0.21, 16);
  shade.rotation.set(0.5, 0, 0.35);
  sphere(g, 0.04, mat(0xfff4d6, { emissive: C.warm, glow: 1.6 }), lx - 0.17, top + 0.36, lz + 0.23, 10);
  glow(g, C.warm, 0.7, lx - 0.17, top + 0.34, lz + 0.25, 0.5);
  lightPool(g, C.warm, 0.9, lx - 0.25, top + 0.035, lz + 0.32, 0.3);
}

// Офисный стул (по фото стримера): серо-бежевая ткань, высокая спинка
// со скруглённым верхом, подлокотники-петли, газлифт и пятилучье на колёсиках
let officeBackGeometry = null;
function office_chair(g) {
  const plastic = mat(H.plastic, { rough: 0.55 });
  const fabric = mat(H.taupe, { rough: 1 });
  for (let i = 0; i < 5; i++) {
    const a = Math.PI / 2 + (i * Math.PI * 2) / 5;
    const leg = box(g, 0.32, 0.05, 0.07, plastic, Math.cos(a) * 0.16, 0.1, Math.sin(a) * 0.16, 0.02);
    leg.rotation.y = -a;
    leg.rotation.z = -0.12;
    const wheel = cylinder(g, 0.042, 0.042, 0.045, plastic, Math.cos(a) * 0.31, 0.042, Math.sin(a) * 0.31, 12);
    wheel.rotation.set(0, Math.PI / 2 - a, Math.PI / 2, 'YXZ');
  }
  cylinder(g, 0.07, 0.08, 0.08, plastic, 0, 0.12, 0, 14);
  cylinder(g, 0.05, 0.05, 0.16, plastic, 0, 0.22, 0, 12);
  cylinder(g, 0.03, 0.03, 0.18, mat(0x3b404c, { metal: 0.5, rough: 0.35 }), 0, 0.36, 0, 10);
  box(g, 0.3, 0.06, 0.28, plastic, 0, 0.45, 0, 0.02);
  rod(g, [0.12, 0.45, 0.06], [0.3, 0.43, 0.14], 0.012, plastic);
  sphere(g, 0.025, plastic, 0.3, 0.43, 0.14, 8);
  // Сиденье
  box(g, 0.64, 0.1, 0.6, plastic, 0, 0.5, 0.02, 0.045);
  box(g, 0.66, 0.13, 0.62, fabric, 0, 0.58, 0.03, 0.065);
  // Спинка на изогнутой планке
  if (!officeBackGeometry) {
    const w = 0.58, h = 0.72, r = 0.25, rb = 0.08;
    const s = new THREE.Shape();
    s.moveTo(-w / 2 + rb, 0);
    s.lineTo(w / 2 - rb, 0);
    s.quadraticCurveTo(w / 2, 0, w / 2, rb);
    s.lineTo(w / 2, h - r);
    s.quadraticCurveTo(w / 2, h, w / 2 - r, h);
    s.lineTo(-w / 2 + r, h);
    s.quadraticCurveTo(-w / 2, h, -w / 2, h - r);
    s.lineTo(-w / 2, rb);
    s.quadraticCurveTo(-w / 2, 0, -w / 2 + rb, 0);
    officeBackGeometry = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelSize: 0.035, bevelThickness: 0.035, bevelSegments: 3, curveSegments: 10 });
    officeBackGeometry.translate(0, 0, -0.025);
  }
  const back = place(g, officeBackGeometry, fabric, 0, 0.7, -0.27);
  back.rotation.x = -0.1;
  slat(g, [0, 0.48, -0.2], [0, 0.82, -0.36], 0.08, 0.04, plastic);
  // Подлокотники-петли
  for (const sx of [-1, 1]) {
    const x = sx * 0.37;
    tube(g, [[x, 0.82, 0.13], [x, 0.76, 0.19], [x, 0.62, 0.18], [x, 0.55, 0.08], [x, 0.56, -0.08], [x, 0.68, -0.16], [x, 0.8, -0.14], [x, 0.84, 0.0]],
      0.026, plastic, { closed: true, segments: 48 });
    box(g, 0.08, 0.05, 0.3, plastic, sx * 0.31, 0.53, 0.0, 0.015);
  }
}

// Бонсай (по фото стримера): изогнутый ствол, плоские «облака» хвои и
// длинная ветка, свисающая влево, низкий горшок со мхом на подставке
function bonsai(g) {
  const stand = mat(0x5a3d2b);
  box(g, 0.86, 0.06, 0.62, stand, 0, 0.33, 0, 0.02);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, 0.07, 0.3, 0.07, stand, sx * 0.36, 0.15, sz * 0.24, 0.015);
  for (const sz of [-1, 1]) box(g, 0.66, 0.04, 0.04, stand, 0, 0.08, sz * 0.24, 0.01);
  // Горшок на ножках, земля и мох
  const pot = mat(0x9e9385, { rough: 0.85 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, 0.08, 0.03, 0.06, pot, sx * 0.3, 0.375, sz * 0.18, 0.01);
  box(g, 0.74, 0.16, 0.5, pot, 0, 0.47, 0, 0.03);
  box(g, 0.78, 0.035, 0.54, mat(0x8f8477, { rough: 0.85 }), 0, 0.555, 0, 0.012);
  box(g, 0.7, 0.02, 0.46, mat(0x4a3a2a, { rough: 1 }), 0, 0.565, 0, 0.008);
  const moss = [mat(0x5d7d36, { flat: true, rough: 1 }), mat(0x6f8f3e, { flat: true, rough: 1 })];
  const tufts = seeded(5);
  for (let i = 0; i < 14; i++) {
    blob(g, 0.05 + tufts() * 0.04, moss[i % 2], (tufts() - 0.5) * 0.6, 0.575, (tufts() - 0.5) * 0.36, 1.3, 0.45, 1.2, 1);
  }
  // Ствол и ветви: гранёные палки с утолщениями в изгибах
  const bark = mat(0x7d6957, { rough: 0.95, flat: true });
  const limb = (points, r0, r1) => points.forEach((p, i) => {
    const r = r0 + ((r1 - r0) * i) / (points.length - 1);
    sphere(g, r * 1.08, bark, ...p, 8);
    if (i) rod(g, points[i - 1], p, r, bark, 8);
  });
  limb([[0.14, 0.56, 0.02], [0.24, 0.7, 0.03], [0.2, 0.84, 0.0], [0.04, 0.94, -0.02], [-0.02, 1.08, 0.0], [0.06, 1.2, 0.02], [0.0, 1.3, 0.0]], 0.09, 0.035);
  limb([[0.2, 0.84, 0.0], [0.0, 0.8, 0.06], [-0.18, 0.78, 0.08], [-0.3, 0.72, 0.08], [-0.36, 0.66, 0.06]], 0.05, 0.022);
  limb([[-0.02, 1.08, 0.0], [-0.16, 1.1, 0.03], [-0.28, 1.06, 0.04]], 0.035, 0.02);
  limb([[0.06, 1.2, 0.02], [0.2, 1.18, 0.04], [0.34, 1.12, 0.02]], 0.03, 0.018);
  limb([[0.24, 0.7, 0.03], [0.34, 0.86, 0.06]], 0.03, 0.02);
  // Хвоя - плоские подушки-облачка: снизу ровные, сверху бугристые, между
  // ярусами виден ствол
  const leaves = [mat(H.pine, { flat: true }), mat(H.pineLight, { flat: true }), mat(C.greenDark, { flat: true })];
  const pads = [[0.0, 1.37, 0.0, 0.24, 0.18], [-0.27, 1.12, 0.04, 0.15, 0.14], [0.27, 1.17, 0.03, 0.14, 0.13],
    [0.3, 0.93, 0.08, 0.11, 0.11], [-0.32, 0.74, 0.08, 0.15, 0.13]];
  const random = seeded(11);
  pads.forEach(([x, y, z, rx, rz], i) => {
    const count = 5 + Math.round(rx * 10);
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + random();
      const d = k ? 0.45 + random() * 0.45 : 0;
      const r = (k ? 0.075 : 0.1) + random() * 0.03;
      blob(g, r, leaves[(i + k) % 3], x + Math.cos(a) * rx * d, y + (k ? random() * 0.025 : 0.03), z + Math.sin(a) * rz * d, 1.5, 0.62, 1.4, 0);
    }
  });
}

// Ваза с ромашками (по фото стримера): прозрачная бутыль с водой на белом
// столике, зелёные стебли видно сквозь стекло, два длинных листа
function flower_vase(g) {
  const white = mat(0xf2f0eb, { rough: 0.5 });
  cylinder(g, 0.2, 0.24, 0.04, white, 0, 0.02, 0, 24);
  cylinder(g, 0.035, 0.035, 0.5, white, 0, 0.29, 0, 10);
  cylinder(g, 0.3, 0.3, 0.05, white, 0, 0.565, 0, 32);
  const y0 = 0.59;
  const outside = [[0.001, 0], [0.12, 0.004], [0.17, 0.05], [0.185, 0.12], [0.16, 0.21], [0.09, 0.29], [0.055, 0.35], [0.058, 0.41], [0.066, 0.42]];
  const inside = [[0.05, 0.42], [0.045, 0.36], [0.075, 0.29], [0.145, 0.21], [0.165, 0.12], [0.155, 0.06], [0.11, 0.025], [0.001, 0.02]];
  glass(g, new THREE.LatheGeometry([...outside, ...inside].map(([r, h]) => new THREE.Vector2(r, h)), 28), 0, y0, 0, { color: 0xe6f6ff, opacity: 0.32 });
  const water = [[0.001, 0.02], [0.11, 0.025], [0.155, 0.06], [0.165, 0.12], [0.145, 0.2], [0.001, 0.2]];
  glass(g, new THREE.LatheGeometry(water.map(([r, h]) => new THREE.Vector2(r, h)), 28), 0, y0, 0, { color: 0x9fd6e8, opacity: 0.35 });
  // Стебли сходятся в горлышке и расходятся букетом
  const stem = mat(0x7aa85a, { rough: 0.7 });
  const heads = [[0.02, 1.32, 0.03], [-0.2, 1.22, 0.05], [0.22, 1.2, 0.02], [-0.08, 1.12, 0.17], [0.13, 1.06, 0.16], [-0.27, 1.02, -0.06], [0.28, 1.0, -0.08]];
  heads.forEach(([x, y, z], i) => {
    const bx = (i % 3 - 1) * 0.06, bz = ((i + 1) % 3 - 1) * 0.05;
    tube(g, [[bx, y0 + 0.04, bz], [bx * 0.3, y0 + 0.36, bz * 0.3], [x * 0.55, (y0 + 0.4 + y) / 2 + 0.05, z * 0.55], [x, y - 0.02, z]], 0.009, stem, { segments: 16, radial: 5 });
    flower(g, 0.1, mat(0xfcfbf6, { rough: 0.6 }), mat(0xf2b233, { rough: 0.6 }), x, y, z, { tiltX: z * 2.2, tiltZ: -x * 2.2 });
  });
  const leaf = new THREE.MeshStandardMaterial({ color: 0x3f7a3f, roughness: 0.6, side: THREE.DoubleSide });
  for (const [sx, h, turn] of [[-1, 0.5, 0.4], [1, 0.36, -0.5]]) {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.quadraticCurveTo(0.07, h * 0.45, 0, h);
    s.quadraticCurveTo(-0.05, h * 0.45, 0, 0);
    const m = place(g, new THREE.ShapeGeometry(s, 8), leaf, sx * 0.03, y0 + 0.38, 0.02);
    m.rotation.set(0.15, turn, sx * -0.85, 'YXZ');
  }
}

// Футбольный мяч: 12 чёрных пятиугольников и 20 белых шестиугольников,
// узор посчитан прямо на сфере - швы ровные со всех сторон
function football(g) {
  const skin = paintedMaterial('football', 768, 384, (ctx, w, h) => {
    const phi = (1 + Math.sqrt(5)) / 2;
    const unit = (v) => { const l = Math.hypot(...v); return v.map((c) => c / l); };
    // Грани усечённого икосаэдра: пятиугольники - над вершинами
    // икосаэдра, шестиугольники - над его гранями; до пятиугольников
    // от центра чуть дальше (2.3274 против 2.2673 при ребре 1)
    const faces = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) {
      for (const n of [[0, a, b * phi], [a, b * phi, 0], [b * phi, 0, a]]) faces.push([unit(n), 0.97418, true]);
      for (const n of [[0, a * phi, b / phi], [a * phi, b / phi, 0], [b / phi, 0, a * phi]]) faces.push([unit(n), 1, false]);
      for (const c of [-1, 1]) faces.push([unit([a, b, c]), 1, false]);
    }
    const image = ctx.createImageData(w, h);
    for (let py = 0; py < h; py++) {
      const theta = ((py + 0.5) / h) * Math.PI;
      const st = Math.sin(theta), ct = Math.cos(theta);
      for (let px = 0; px < w; px++) {
        const p = ((px + 0.5) / w) * Math.PI * 2;
        const dx = -Math.cos(p) * st, dy = ct, dz = Math.sin(p) * st;
        let best = -2, second = -2, dark = false;
        for (const [n, k, pentagon] of faces) {
          const s = (dx * n[0] + dy * n[1] + dz * n[2]) * k;
          if (s > best) { second = best; best = s; dark = pentagon; } else if (s > second) second = s;
        }
        const edge = Math.min(1, Math.max(0, (best - second - 0.004) / 0.006));
        const panel = dark ? 40 : 246;
        const v = 92 + (panel - 92) * edge;
        const i = (py * w + px) * 4;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  }, { rough: 0.45 });
  const ball = sphere(g, 0.27, skin, 0, 0.27, 0, 48);
  ball.rotation.set(0.35, 0.6, 0.15);
}

// Мольберт (по фото стримера): тренога из светлого дерева в пятнах краски,
// на полочке - стаканы с кистями, на холсте начат букет
function easel(g) {
  const wood = mat(0xc99c6a);
  const front = (y) => 0.24 - 0.135 * y;
  slat(g, [-0.36, 0, front(0)], [-0.04, 2.0, front(2.0)], 0.06, 0.04, wood);
  slat(g, [0.36, 0, front(0)], [0.04, 2.0, front(2.0)], 0.06, 0.04, wood);
  slat(g, [0, 0, -0.42], [0, 1.86, front(1.86) - 0.05], 0.05, 0.04, wood);
  slat(g, [0, 0.42, front(0.42) + 0.02], [0, 2.26, front(2.26) + 0.02], 0.07, 0.045, wood);
  box(g, 0.56, 0.05, 0.04, wood, 0, 0.42, front(0.42) + 0.01, 0.012);
  // Полочка с краской и стаканами
  const ty = 0.98, tz = front(ty) + 0.07;
  box(g, 0.94, 0.05, 0.2, wood, 0, ty, tz, 0.015);
  box(g, 0.94, 0.06, 0.025, wood, 0, ty + 0.04, tz + 0.09, 0.01);
  const paints = [0xe35d5b, 0xf2b544, 0x5577e8, 0xff7fb0, 0x57b894, 0x9b6bd6];
  const random = seeded(23);
  for (let i = 0; i < 16; i++) {
    const spot = cylinder(g, 0.012 + random() * 0.02, 0.012 + random() * 0.02, 0.004, mat(paints[i % paints.length]), -0.44 + random() * 0.88, ty + 0.027, tz - 0.08 + random() * 0.16, 8);
    spot.castShadow = false;
  }
  for (let i = 0; i < 10; i++) {
    const y = 0.15 + random() * 1.6, sx = i % 2 ? 1 : -1;
    const x = sx * (0.36 - (0.32 * y) / 2.0);
    sphere(g, 0.012 + random() * 0.01, mat(paints[(i + 2) % paints.length]), x, y, front(y) + 0.022, 6).scale.z = 0.3;
  }
  // Стаканы с кистями
  for (const [cx, color, seed] of [[-0.34, 0xf3ead8, 3], [0.34, 0xdfe8f2, 9]]) {
    cylinder(g, 0.055, 0.05, 0.14, mat(color, { rough: 0.5 }), cx, ty + 0.095, tz, 14);
    cylinder(g, 0.056, 0.056, 0.03, mat(paints[seed % paints.length]), cx, ty + 0.13, tz, 14);
    const r = seeded(seed);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + r(), lean = 0.1 + r() * 0.18;
      const tip = [cx + Math.cos(a) * lean * 0.6, ty + 0.34 + r() * 0.12, tz + Math.sin(a) * lean * 0.5];
      rod(g, [cx + Math.cos(a) * 0.02, ty + 0.08, tz + Math.sin(a) * 0.02], tip, 0.008, mat([0xe35d5b, 0x2c303b, 0xc08a5c, 0x5577e8][k % 4]), 5);
      sphere(g, 0.016, mat(0xd8b88a, { rough: 1 }), ...tip, 6).scale.y = 1.8;
    }
  }
  // Холст: начатый букет в вазе, мягкими мазками
  const art = paintedMaterial('easel-canvas', 256, 240, (ctx, w, h) => {
    ctx.fillStyle = '#f6f1e6';
    ctx.fillRect(0, 0, w, h);
    const r = seeded(41);
    const dab = (x, y, rad, color, alpha) => {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, y, rad, rad * (0.6 + r() * 0.5), r() * 3, 0, Math.PI * 2);
      ctx.fill();
    };
    for (let i = 0; i < 26; i++) dab(170 + r() * 80, 40 + r() * 160, 10 + r() * 16, i % 2 ? '#f2d38a' : '#e9dfc8', 0.45);
    for (let i = 0; i < 22; i++) dab(60 + r() * 120, 30 + r() * 90, 8 + r() * 14, ['#f39a86', '#f6b8a8', '#f7cf8e', '#e88a8a'][i % 4], 0.6);
    for (let i = 0; i < 12; i++) dab(70 + r() * 100, 60 + r() * 80, 5 + r() * 8, '#8db58a', 0.55);
    ctx.globalAlpha = 0.7;
    ctx.strokeStyle = '#8c7a6a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(98, 138); ctx.quadraticCurveTo(80, 170, 100, 200); ctx.lineTo(140, 200); ctx.quadraticCurveTo(160, 170, 142, 138);
    ctx.stroke();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#9a9aa8';
    ctx.fillRect(20, 205, 120, 22);
    ctx.globalAlpha = 1;
  }, { rough: 0.9 });
  const canvasGroup = new THREE.Group();
  canvasGroup.position.set(0, ty + 0.44, front(ty + 0.44) + 0.07);
  canvasGroup.rotation.x = -0.135;
  g.add(canvasGroup);
  box(canvasGroup, 0.86, 0.8, 0.045, mat(0xe9e2d4), 0, 0, 0, 0.01);
  place(canvasGroup, new THREE.PlaneGeometry(0.84, 0.78), art, 0, 0, 0.024);
  box(g, 0.16, 0.06, 0.07, wood, 0, ty + 0.86, front(ty + 0.86) + 0.06, 0.012);
}

// Свёрнутый коврик для йоги стоит торцом: сверху видна спираль, вокруг -
// ремешок для переноски
function yoga_mat(g) {
  const R = 0.17, len = 0.82;
  const spiral = paintedMaterial('yoga-spiral', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#7b66c2';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#d2c6f4';
    ctx.lineWidth = 7;
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 2 * 6.2; a += 0.05) {
      const r = 8 + (a / (Math.PI * 2)) * 19;
      const x = w / 2 + Math.cos(a) * r, y = h / 2 + Math.sin(a) * r;
      if (a) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.stroke();
  }, { rough: 0.9 });
  const side = mat(H.lilac, { rough: 0.95 });
  const roll = new THREE.Mesh(new THREE.CylinderGeometry(R, R, len, 32), [side, spiral, spiral]);
  roll.position.y = len / 2;
  roll.castShadow = roll.receiveShadow = true;
  g.add(roll);
  // Край последнего витка
  const edge = box(g, 0.035, len - 0.004, 0.06, side, Math.cos(0.5) * (R - 0.012), len / 2, Math.sin(0.5) * (R - 0.012), 0.015);
  edge.rotation.y = -0.5;
  // Ремешок: два кольца и лямка
  const strap = mat(0x3d4252, { rough: 0.9 });
  for (const y of [0.18, 0.64]) torus(g, R + 0.008, 0.016, strap, 0, y, 0).rotation.x = Math.PI / 2;
  tube(g, [[R * 0.7, 0.18, R * 0.7], [0.27, 0.3, 0.27], [0.29, 0.41, 0.29], [0.27, 0.52, 0.27], [R * 0.7, 0.64, R * 0.7]], 0.02, strap, { segments: 24 });
}

// Велосипед на велостанке: заднее колесо держит подставка с роликом,
// переднее стоит на ступеньке
function bike(g) {
  const frame = mat(0xe35d5b, { rough: 0.4, metal: 0.2 });
  const black = mat(0x22242b, { rough: 0.75 });
  const steel = mat(H.steel, { metal: 0.8, rough: 0.3 });
  const R = 0.31, y = 0.4;
  const RA = [-0.56, y, 0], FA = [0.58, y, 0], BB = [-0.1, 0.33, 0], ST = [-0.22, 0.86, 0];
  const HTt = [0.36, 0.88, 0], HTb = [0.41, 0.74, 0];
  for (const [x, wy] of [RA, FA]) {
    torus(g, R, 0.032, black, x, wy, 0);
    torus(g, R - 0.036, 0.012, steel, x, wy, 0);
    cylinder(g, 0.028, 0.028, 0.12, steel, x, wy, 0, 10).rotation.x = Math.PI / 2;
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      rod(g, [x, wy, i % 2 ? 0.04 : -0.04], [x + Math.cos(a) * (R - 0.04), wy + Math.sin(a) * (R - 0.04), 0], 0.004, steel, 4);
    }
  }
  // Рама
  rod(g, BB, ST, 0.024, frame);
  rod(g, ST, HTt, 0.022, frame);
  rod(g, BB, HTb, 0.028, frame);
  rod(g, HTb, HTt, 0.032, frame);
  for (const sz of [-1, 1]) {
    rod(g, [BB[0], BB[1], sz * 0.03], [RA[0], RA[1], sz * 0.05], 0.014, frame);
    rod(g, [ST[0], ST[1] - 0.03, sz * 0.02], [RA[0], RA[1], sz * 0.05], 0.012, frame);
    rod(g, [HTb[0], HTb[1], sz * 0.025], [FA[0], FA[1], sz * 0.05], 0.015, frame);
  }
  // Седло, руль
  rod(g, ST, [-0.25, 1.0, 0], 0.016, steel);
  box(g, 0.26, 0.05, 0.12, black, -0.26, 1.03, 0, 0.025);
  box(g, 0.1, 0.04, 0.06, black, -0.12, 1.025, 0, 0.02);
  rod(g, HTt, [0.34, 1.0, 0], 0.018, steel);
  rod(g, [0.34, 1.0, -0.25], [0.34, 1.0, 0.25], 0.014, steel);
  for (const sz of [-1, 1]) rod(g, [0.34, 1.0, sz * 0.17], [0.34, 1.0, sz * 0.26], 0.022, black);
  // Шатуны, педали, звёздочки и цепь
  torus(g, 0.085, 0.012, steel, BB[0], BB[1], 0.06);
  for (const sz of [-1, 1]) {
    const end = [BB[0] + sz * 0.05, BB[1] - sz * 0.14, sz * 0.09];
    rod(g, [BB[0], BB[1], sz * 0.08], end, 0.014, steel);
    box(g, 0.08, 0.025, 0.1, black, end[0], end[1], sz * 0.14, 0.008);
  }
  cylinder(g, 0.045, 0.045, 0.02, steel, RA[0], RA[1], 0.06, 14).rotation.x = Math.PI / 2;
  const chain = mat(0x3b404c, { metal: 0.6, rough: 0.4 });
  rod(g, [BB[0], BB[1] + 0.085, 0.06], [RA[0], RA[1] + 0.045, 0.06], 0.006, chain, 4);
  rod(g, [BB[0], BB[1] - 0.085, 0.06], [RA[0], RA[1] - 0.045, 0.06], 0.006, chain, 4);
  // Станок под задним колесом: стойки к оси, ролик сзади
  const stand = mat(C.darker, { metal: 0.4, rough: 0.5 });
  for (const sz of [-1, 1]) {
    rod(g, [RA[0] - 0.26, 0.02, sz * 0.3], [RA[0], RA[1], sz * 0.08], 0.018, stand);
    rod(g, [RA[0] + 0.22, 0.02, sz * 0.3], [RA[0], RA[1], sz * 0.08], 0.018, stand);
    rod(g, [RA[0] - 0.28, 0.02, sz * 0.3], [RA[0] + 0.24, 0.02, sz * 0.3], 0.02, stand);
  }
  rod(g, [RA[0] - 0.26, 0.02, -0.3], [RA[0] - 0.26, 0.02, 0.3], 0.02, stand);
  const roller = cylinder(g, 0.05, 0.05, 0.12, mat(0x8a8f99, { metal: 0.6, rough: 0.35 }), RA[0] - 0.22, 0.08, 0, 14);
  roller.rotation.x = Math.PI / 2;
  box(g, 0.12, 0.12, 0.16, mat(0xffb13d, { rough: 0.5 }), RA[0] - 0.33, 0.1, 0, 0.03);
  // Ступенька под передним колесом
  box(g, 0.3, 0.06, 0.26, stand, FA[0], 0.03, 0, 0.02);
}

// Гончарный круг: на круге - ваза из мокрой глины, рядом миска с водой,
// справа на полочке - готовые изделия под глазурью
function pottery_wheel(g, t) {
  const W = t.w - 0.1;
  const x0 = -W / 2 + 0.38;
  const body = mat(H.sage, { rough: 0.55 }), bodyDark = mat(H.sageDark, { rough: 0.55 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cylinder(g, 0.03, 0.025, 0.08, mat(C.darker), x0 + sx * 0.24, 0.04, sz * 0.2, 8);
  box(g, 0.62, 0.3, 0.56, body, x0, 0.23, 0, 0.06);
  // Поддон от брызг и сам круг
  lathe(g, [[0.001, 0], [0.31, 0], [0.33, 0.12], [0.3, 0.13], [0.28, 0.025], [0.001, 0.025]], bodyDark, x0, 0.38, 0, 32);
  cylinder(g, 0.035, 0.035, 0.05, mat(C.metal), x0, 0.42, 0, 10);
  cylinder(g, 0.2, 0.2, 0.03, mat(H.steel, { metal: 0.8, rough: 0.3 }), x0, 0.455, 0, 32);
  // Ваза из мокрой глины
  const wet = mat(H.clay, { rough: 0.35 });
  lathe(g, [[0.001, 0], [0.11, 0], [0.135, 0.06], [0.14, 0.13], [0.11, 0.22], [0.065, 0.28], [0.06, 0.32], [0.075, 0.355],
    [0.06, 0.355], [0.045, 0.32], [0.05, 0.28], [0.095, 0.22], [0.12, 0.13], [0.001, 0.12]], wet, x0, 0.47, 0, 28);
  // Миска с водой и губка, педаль
  lathe(g, [[0.001, 0], [0.07, 0], [0.1, 0.07], [0.09, 0.07], [0.065, 0.015], [0.001, 0.015]], mat(0xf3ead8), x0 + 0.2, 0.38, 0.17, 18);
  const water = cylinder(g, 0.085, 0.085, 0.01, mat(0x8ab6c8, { rough: 0.2 }), x0 + 0.2, 0.43, 0.17, 18);
  water.castShadow = false;
  box(g, 0.07, 0.04, 0.05, mat(0xf2d16b, { rough: 1 }), x0 - 0.22, 0.4, 0.17, 0.015);
  const pedal = box(g, 0.16, 0.05, 0.24, mat(C.darker), x0 + 0.38, 0.04, 0.12, 0.02);
  pedal.rotation.x = -0.12;
  tube(g, [[x0 + 0.31, 0.15, 0.06], [x0 + 0.36, 0.05, 0.05], [x0 + 0.38, 0.05, 0.02]], 0.01, mat(C.darker), { segments: 12, radial: 5 });
  // Полочка с готовыми изделиями
  const sx = W / 2 - 0.33;
  const wood = mat(C.woodLight);
  for (const dx of [-0.26, 0.26]) for (const dz of [-0.17, 0.17]) box(g, 0.05, 0.98, 0.05, wood, sx + dx, 0.49, dz, 0.012);
  for (const y of [0.32, 0.72]) box(g, 0.62, 0.04, 0.44, wood, sx, y, 0, 0.012);
  const glaze = (color) => mat(color, { rough: 0.3 });
  lathe(g, [[0.001, 0], [0.07, 0], [0.13, 0.08], [0.12, 0.085], [0.06, 0.015], [0.001, 0.015]], glaze(0x4f7fae), sx - 0.12, 0.34, 0.04, 20);
  lathe(g, [[0.001, 0], [0.05, 0], [0.06, 0.1], [0.05, 0.1], [0.04, 0.015], [0.001, 0.015]], glaze(0xe8735a), sx + 0.14, 0.34, 0.06, 16);
  lathe(g, [[0.001, 0], [0.07, 0], [0.1, 0.08], [0.095, 0.17], [0.05, 0.25], [0.055, 0.28], [0.042, 0.28], [0.038, 0.25], [0.08, 0.17], [0.001, 0.16]], glaze(0xf3ead8), sx - 0.12, 0.74, 0.0, 20);
  cylinder(g, 0.101, 0.101, 0.03, glaze(0x4f7fae), sx - 0.12, 0.84, 0.0, 20);
  lathe(g, [[0.001, 0], [0.06, 0], [0.11, 0.07], [0.09, 0.14], [0.06, 0.15], [0.05, 0.14], [0.08, 0.07], [0.001, 0.05]], glaze(0x57b894), sx + 0.14, 0.74, 0.02, 20);
}

// Швейная машинка на столике: мятная машинка, катушка ниток, под лапкой
// розовая ткань, рядом подушечка с булавками и катушки
function sewing_machine(g) {
  const wood = mat(C.woodLight), top = 0.74;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const leg = cylinder(g, 0.035, 0.022, top - 0.03, mat(C.wood), sx * 0.36, (top - 0.03) / 2, sz * 0.24, 8);
    leg.rotation.set(sz * 0.06, 0, -sx * 0.06);
  }
  box(g, 0.82, 0.12, 0.56, mat(C.wood), 0, top - 0.09, 0, 0.02);
  box(g, 0.3, 0.08, 0.02, wood, 0, top - 0.09, 0.285, 0.01);
  sphere(g, 0.02, mat(P.brass, { metal: 0.6, rough: 0.3 }), 0, top - 0.09, 0.3, 8);
  box(g, 0.9, 0.05, 0.66, wood, 0, top, 0, 0.02);
  const cloth = box(g, 0.46, 0.012, 0.34, mat(0xf5a3bb, { rough: 1 }), -0.14, top + 0.031, 0.1, 0.004);
  cloth.rotation.y = 0.12;
  // Машинка лицом к +z: платформа, колонна справа, рукав, голова слева
  const shell = mat(0xbfe6dc, { rough: 0.4 }), white = mat(0xf7f5ef, { rough: 0.45 });
  const y0 = top + 0.025;
  box(g, 0.6, 0.08, 0.26, shell, 0, y0 + 0.04, -0.06, 0.03);
  box(g, 0.18, 0.32, 0.22, shell, 0.2, y0 + 0.22, -0.07, 0.05);
  box(g, 0.6, 0.14, 0.2, shell, 0, y0 + 0.38, -0.07, 0.05);
  box(g, 0.13, 0.26, 0.19, white, -0.24, y0 + 0.31, -0.07, 0.04);
  box(g, 0.58, 0.035, 0.205, white, 0, y0 + 0.43, -0.07, 0.015);
  cylinder(g, 0.007, 0.007, 0.12, mat(H.steel, { metal: 0.8, rough: 0.3 }), -0.24, y0 + 0.14, -0.03, 6);
  box(g, 0.05, 0.015, 0.06, mat(H.steel, { metal: 0.8, rough: 0.3 }), -0.24, y0 + 0.09, -0.02, 0.005);
  const wheel = cylinder(g, 0.085, 0.085, 0.045, white, 0.32, y0 + 0.35, -0.07, 20);
  wheel.rotation.z = Math.PI / 2;
  box(g, 0.1, 0.07, 0.01, mat(0x16223a, { emissive: 0x7fffd4, glow: 0.6 }), 0.2, y0 + 0.27, 0.045, 0.005);
  for (const dy of [0.15, 0.2]) cylinder(g, 0.02, 0.02, 0.02, white, 0.2, y0 + dy, 0.045, 12).rotation.x = Math.PI / 2;
  // Катушка на штырьке и нитка к игле
  cylinder(g, 0.005, 0.005, 0.1, mat(H.steel), 0.1, y0 + 0.48, -0.07, 6);
  cylinder(g, 0.035, 0.035, 0.07, mat(0xe35d5b, { rough: 0.8 }), 0.1, y0 + 0.49, -0.07, 14);
  rod(g, [0.1, y0 + 0.52, -0.035], [-0.24, y0 + 0.44, -0.02], 0.003, mat(0xe35d5b), 4);
  // Подушечка с булавками и катушки ниток
  const pin = sphere(g, 0.07, mat(0xe35d5b, { rough: 0.8 }), 0.32, top + 0.07, 0.2, 14);
  pin.scale.y = 0.65;
  [[0.02, 0.06, 0xf2b544], [-0.03, -0.02, 0x5577e8], [0.04, -0.04, 0xeef0f4], [-0.04, 0.03, 0x57b894]].forEach(([dx, dz, color]) => {
    rod(g, [0.32 + dx * 0.6, top + 0.09, 0.2 + dz * 0.6], [0.32 + dx * 1.6, top + 0.15, 0.2 + dz * 1.6], 0.004, mat(H.steel), 4);
    sphere(g, 0.012, mat(color), 0.32 + dx * 1.6, top + 0.155, 0.2 + dz * 1.6, 6);
  });
  [[0.12, 0.22, 0x9b6bd6], [0.2, 0.26, 0x57b894], [-0.38, 0.22, 0xf2b544]].forEach(([x, z, color]) => {
    cylinder(g, 0.03, 0.03, 0.012, wood, x, top + 0.031, z, 12);
    cylinder(g, 0.024, 0.024, 0.06, mat(color, { rough: 0.8 }), x, top + 0.067, z, 12);
    cylinder(g, 0.03, 0.03, 0.012, wood, x, top + 0.103, z, 12);
  });
}

// Фотоаппарат на штативе: тренога, колонна, головка с ручкой и зеркалка
function camera(g) {
  const metal = mat(C.darker, { metal: 0.5, rough: 0.4 });
  tripod(g, [0, 0.92, 0], 0.36, metal, 0.02);
  cylinder(g, 0.055, 0.05, 0.1, metal, 0, 0.94, 0, 12);
  cylinder(g, 0.02, 0.02, 0.4, mat(0x8a8f99, { metal: 0.7, rough: 0.3 }), 0, 1.15, 0, 8);
  sphere(g, 0.05, metal, 0, 1.36, 0, 12);
  rod(g, [0.03, 1.37, -0.03], [0.22, 1.3, -0.24], 0.012, metal);
  cylinder(g, 0.02, 0.02, 0.09, mat(0x3b404c, { rough: 0.8 }), 0.24, 1.29, -0.26, 8).rotation.set(0.7, 0, 0.3);
  box(g, 0.16, 0.03, 0.12, metal, 0, 1.4, 0, 0.01);
  const cam = new THREE.Group();
  cam.position.set(0, 1.54, 0);
  cam.scale.setScalar(1.2);
  g.add(cam);
  const body = mat(0x23252c, { rough: 0.6 });
  box(cam, 0.36, 0.2, 0.15, body, 0, 0, 0, 0.035);
  box(cam, 0.09, 0.21, 0.18, mat(0x18191e, { rough: 0.9 }), 0.15, -0.005, 0.02, 0.04);
  box(cam, 0.13, 0.09, 0.11, body, -0.01, 0.13, -0.01, 0.025);
  box(cam, 0.06, 0.02, 0.05, mat(0x3b404c), -0.01, 0.185, -0.01, 0.006);
  cylinder(cam, 0.035, 0.035, 0.025, mat(0x3b404c, { metal: 0.5 }), -0.12, 0.112, -0.01, 14);
  cylinder(cam, 0.016, 0.016, 0.02, mat(0xd9443d, { rough: 0.4 }), 0.15, 0.11, 0.04, 10);
  // Объектив
  const lens = cylinder(cam, 0.085, 0.08, 0.18, mat(0x1b1d24, { rough: 0.7 }), -0.03, -0.01, 0.16, 24);
  lens.rotation.x = Math.PI / 2;
  const ring = cylinder(cam, 0.088, 0.088, 0.04, mat(0x3b404c, { rough: 0.9 }), -0.03, -0.01, 0.15, 24);
  ring.rotation.x = Math.PI / 2;
  torus(cam, 0.07, 0.008, mat(0xd9443d), -0.03, -0.01, 0.251);
  const glassFront = cylinder(cam, 0.066, 0.066, 0.01, mat(0x2a4a7a, { emissive: 0x3a6fb0, glow: 0.4, rough: 0.05, metal: 0.3 }), -0.03, -0.01, 0.25, 24);
  glassFront.rotation.x = Math.PI / 2;
  sphere(cam, 0.02, mat(0xffffff, { rough: 0.1 }), -0.06, 0.015, 0.252, 8).scale.z = 0.3;
  sphere(cam, 0.012, mat(0xff3b3b, { emissive: 0xff3b3b, glow: 1.6 }), 0.1, 0.06, 0.077, 8);
  // Ремешок свисает
  tube(cam, [[-0.18, 0.04, 0.0], [-0.2, -0.12, 0.03], [-0.1, -0.24, 0.05], [0.08, -0.24, 0.05], [0.18, -0.1, 0.03], [0.18, 0.04, 0.0]], 0.012, mat(0x5a3a26, { rough: 0.9 }), { segments: 30, radial: 5 });
}

// Шахматный столик: доска на столешнице, партия в самом разгаре
function chess_table(g) {
  const top = 0.68;
  const wood = mat(C.woodDark);
  for (let i = 0; i < 4; i++) {
    const foot = box(g, 0.5, 0.05, 0.08, wood, 0, 0.025, 0, 0.02);
    foot.rotation.y = (i * Math.PI) / 2 + Math.PI / 4;
    foot.position.set(Math.cos(foot.rotation.y) * 0.17, 0.035, -Math.sin(foot.rotation.y) * 0.17);
  }
  cylinder(g, 0.06, 0.08, top - 0.06, wood, 0, (top - 0.06) / 2 + 0.03, 0, 14);
  cylinder(g, 0.12, 0.08, 0.06, wood, 0, top - 0.05, 0, 14);
  box(g, 0.86, 0.06, 0.86, mat(C.wood), 0, top, 0, 0.025);
  const B = 0.74, margin = 16 / 256;
  const board = paintedMaterial('chess-board', 256, 256, (ctx, w, h) => {
    const m = margin * w, s = (w - 2 * m) / 8;
    ctx.fillStyle = '#5a3a26';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      ctx.fillStyle = (i + j) % 2 ? '#8a5a3a' : '#f1dfbf';
      ctx.fillRect(m + i * s, m + j * s, s, s);
    }
    ctx.strokeStyle = '#e8c27a';
    ctx.lineWidth = 3;
    ctx.strokeRect(m - 2, m - 2, w - 2 * m + 4, h - 2 * m + 4);
  }, { rough: 0.45 });
  place(g, new THREE.PlaneGeometry(B, B), board, 0, top + 0.031, 0).rotation.x = -Math.PI / 2;
  // Фигуры: белые ближе к зрителю (клетки - от a8 в дальнем левом углу)
  const sq = (B * (1 - 2 * margin)) / 8;
  const light = mat(0xf6eedc, { rough: 0.4 }), dark = mat(0x2c2a33, { rough: 0.4 });
  const k = 1.15;
  const piece = (kind, white, file, rank) => {
    const p = new THREE.Group();
    p.position.set(-B / 2 + B * margin + (file + 0.5) * sq, top + 0.031, -B / 2 + B * margin + (7 - rank + 0.5) * sq);
    p.scale.setScalar(k);
    p.rotation.y = white ? 0 : Math.PI;
    g.add(p);
    const m = white ? light : dark;
    cylinder(p, 0.026, 0.03, 0.014, m, 0, 0.007, 0, 12);
    if (kind === 'p') {
      cylinder(p, 0.011, 0.022, 0.04, m, 0, 0.034, 0, 10);
      sphere(p, 0.018, m, 0, 0.066, 0, 10);
    } else if (kind === 'r') {
      cylinder(p, 0.019, 0.023, 0.06, m, 0, 0.044, 0, 10);
      cylinder(p, 0.025, 0.025, 0.024, m, 0, 0.084, 0, 10);
    } else if (kind === 'n') {
      cylinder(p, 0.016, 0.023, 0.04, m, 0, 0.034, 0, 10);
      const head = box(p, 0.026, 0.06, 0.05, m, 0, 0.07, 0.006, 0.01);
      head.rotation.x = 0.35;
      box(p, 0.024, 0.024, 0.04, m, 0, 0.078, 0.03, 0.008).rotation.x = 0.9;
      cone(p, 0.008, 0.02, m, 0, 0.108, -0.006, 5);
    } else if (kind === 'b') {
      cylinder(p, 0.01, 0.022, 0.06, m, 0, 0.044, 0, 10);
      sphere(p, 0.018, m, 0, 0.086, 0, 10).scale.y = 1.35;
      sphere(p, 0.007, m, 0, 0.115, 0, 6);
    } else {
      const tall = kind === 'k' ? 0.085 : 0.078;
      cylinder(p, 0.012, 0.025, tall, m, 0, 0.014 + tall / 2, 0, 12);
      cylinder(p, 0.022, 0.014, 0.022, m, 0, 0.022 + tall, 0, 12);
      if (kind === 'q') sphere(p, 0.011, m, 0, 0.042 + tall, 0, 8);
      else {
        box(p, 0.008, 0.034, 0.008, m, 0, 0.05 + tall, 0, 0.002);
        box(p, 0.024, 0.008, 0.008, m, 0, 0.054 + tall, 0, 0.002);
      }
    }
  };
  [['k', 6, 0], ['r', 5, 0], ['p', 5, 1], ['p', 6, 1], ['p', 7, 2], ['q', 3, 2], ['n', 5, 2], ['b', 2, 3], ['p', 4, 3]].forEach(([kind, f, r]) => piece(kind, true, f, r));
  [['k', 6, 7], ['r', 5, 7], ['p', 5, 6], ['p', 6, 6], ['p', 7, 5], ['q', 4, 6], ['n', 2, 5], ['b', 6, 3], ['p', 4, 4], ['p', 3, 5]].forEach(([kind, f, r]) => piece(kind, false, f, r));
}

// Фишка настольной игры
let meepleGeometry = null;
function meeple(g, size, material, x, y, z, turn = 0) {
  if (!meepleGeometry) {
    const s = new THREE.Shape();
    s.moveTo(-0.45, 0);
    s.lineTo(-0.12, 0);
    s.lineTo(0, 0.2);
    s.lineTo(0.12, 0);
    s.lineTo(0.45, 0);
    s.lineTo(0.24, 0.42);
    s.lineTo(0.5, 0.48);
    s.quadraticCurveTo(0.58, 0.58, 0.48, 0.64);
    s.lineTo(0.16, 0.66);
    s.absarc(0, 0.82, 0.19, -0.6, Math.PI + 0.6, false);
    s.lineTo(-0.48, 0.64);
    s.quadraticCurveTo(-0.58, 0.58, -0.5, 0.48);
    s.lineTo(-0.24, 0.42);
    s.closePath();
    meepleGeometry = new THREE.ExtrudeGeometry(s, { depth: 0.22, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 8 });
    meepleGeometry.translate(0, 0.05, -0.11);
  }
  const m = place(g, meepleGeometry, material, x, y, z);
  m.scale.setScalar(size);
  m.rotation.y = turn;
  return m;
}

// Игральный кубик: видны пятёрка сверху, тройка спереди и двойка сбоку
function die(g, x, y, z, turn = 0) {
  const d = new THREE.Group();
  d.position.set(x, y, z);
  d.rotation.y = turn;
  g.add(d);
  const s = 0.09;
  box(d, s, s, s, mat(0xfbf7ee, { rough: 0.5 }), 0, s / 2, 0, 0.018);
  const pip = mat(0x2c303b);
  const o = 0.022;
  for (const [u, v] of [[0, 0], [-o, -o], [o, o], [-o, o], [o, -o]]) sphere(d, 0.009, pip, u, s + 0.001, v, 6).scale.y = 0.4;
  for (const [u, v] of [[-o, o], [0, 0], [o, -o]]) sphere(d, 0.009, pip, u, s / 2 + v, s / 2 + 0.001, 6).scale.z = 0.4;
  for (const [u, v] of [[-o, o], [o, -o]]) sphere(d, 0.009, pip, s / 2 + 0.001, s / 2 + v, u, 6).scale.x = 0.4;
}

// Тумбочка с настолками: на открытых полках - стопки коробок, одна полка с
// коробками «корешками», сверху ещё коробки, кубики и фишки
function board_games(g, t) {
  const W = t.w - 0.14, Dp = t.d - 0.22, Hh = 0.84, T = 0.05, y0 = 0.08;
  const wood = mat(C.wood), inner = mat(C.woodDark);
  box(g, W - 0.06, y0, Dp - 0.04, inner, 0, y0 / 2, 0, 0.015);
  box(g, W, Hh, 0.03, inner, 0, y0 + Hh / 2, -Dp / 2 + 0.015, 0.01);
  box(g, W, T, Dp, wood, 0, y0 + T / 2, 0, 0.015);
  for (const sx of [-1, 1]) box(g, T, Hh, Dp, wood, sx * (W / 2 - T / 2), y0 + Hh / 2, 0, 0.015);
  box(g, T, Hh - 2 * T, Dp - 0.02, wood, 0, y0 + Hh / 2, 0, 0.01);
  box(g, W - 2 * T, 0.04, Dp - 0.02, wood, 0, y0 + Hh / 2, 0, 0.01);
  box(g, W + 0.04, 0.06, Dp + 0.04, mat(C.woodLight), 0, y0 + Hh - 0.02, 0, 0.02);
  const lids = [0xe35d5b, 0x5577e8, 0xf2b544, 0x57b894, 0x9b6bd6, 0xe8735a, 0x2f9e94, 0xeef0f4];
  const random = seeded(31);
  const label = mat(0xfbf7ee, { rough: 0.8 });
  const gameBox = (w, h, d, x, y, z, turn = 0) => {
    const b = new THREE.Group();
    b.position.set(x, y + h / 2, z);
    b.rotation.y = turn;
    g.add(b);
    box(b, w, h, d, mat(lids[Math.floor(random() * lids.length)], { rough: 0.7 }), 0, 0, 0, 0.01);
    box(b, w * 0.5, h * 0.42, 0.004, label, -w * 0.12, 0, d / 2 + 0.002, 0.001);
  };
  const cellW = (W - 3 * T) / 2, cellX = cellW / 2 + T / 2;
  const floorY = [y0 + T, y0 + Hh / 2 + 0.02];
  // Внизу слева и вверху справа - стопки, внизу справа - коробки стоят
  let y = floorY[0];
  for (const h of [0.1, 0.08, 0.11]) { gameBox(cellW - 0.12 - random() * 0.08, h, Dp - 0.12, -cellX + (random() - 0.5) * 0.04, y, 0.01, (random() - 0.5) * 0.08); y += h; }
  y = floorY[1];
  for (const h of [0.09, 0.12]) { gameBox(cellW - 0.1 - random() * 0.1, h, Dp - 0.14, cellX, y, 0.01, (random() - 0.5) * 0.1); y += h; }
  let x = 0.06;
  while (x < cellW - 0.12) {
    const bw = 0.07 + random() * 0.05;
    gameBox(bw, 0.3 - random() * 0.05, Dp - 0.14, T / 2 + x + bw / 2, floorY[0], 0.01);
    x += bw + 0.01;
  }
  y = floorY[1];
  for (const h of [0.07, 0.07]) { gameBox(cellW * 0.6, h, Dp - 0.2, -cellX - 0.08, y, 0.02, 0.05); y += h; }
  die(g, -cellX + 0.24, floorY[1], 0.12, 0.3);
  // Сверху
  const lidY = y0 + Hh + 0.01;
  gameBox(0.6, 0.1, 0.5, -0.36, lidY, -0.02, 0.12);
  gameBox(0.5, 0.08, 0.42, -0.34, lidY + 0.1, 0.0, -0.18);
  die(g, 0.2, lidY, 0.12, 0.4);
  die(g, 0.36, lidY, 0.02, -0.3);
  meeple(g, 0.16, mat(0xe35d5b, { rough: 0.6 }), 0.6, lidY, 0.06, -0.4);
  meeple(g, 0.16, mat(0xf2b544, { rough: 0.6 }), 0.74, lidY, -0.06, 0.3);
}

// Удочка на стене: на деревянной доске с двумя крючками, катушка снизу,
// с кончика свисает леска с поплавком, а на крючке - рыбка
function fishing_rod(g, t) {
  const W = t.w - 0.24, y = 0.16, z = 0.17;
  const wood = mat(C.wood);
  box(g, W - 0.5, 0.3, 0.05, mat(C.woodLight), -0.15, y - 0.04, 0.025, 0.02);
  for (const sx of [-1, 1]) cylinder(g, 0.018, 0.018, 0.02, mat(P.brass, { metal: 0.6, rough: 0.3 }), -0.15 + sx * (W / 2 - 0.36), y - 0.04, 0.055, 8).rotation.x = Math.PI / 2;
  for (const x of [-0.6, 0.62]) {
    rod(g, [x, y - 0.08, 0.05], [x, y - 0.05, z + 0.06], 0.024, mat(C.woodDark));
    sphere(g, 0.034, mat(C.woodDark), x, y - 0.035, z + 0.07, 10);
  }
  const x0 = -W / 2, x1 = W / 2;
  const along = (from, to, r0, r1, material, segments = 12) => {
    const m = place(g, new THREE.CylinderGeometry(r1, r0, to - from, segments), material, (from + to) / 2, y, z);
    m.rotation.z = -Math.PI / 2;
    return m;
  };
  along(x0, x0 + 0.06, 0.045, 0.045, mat(C.darker));
  along(x0 + 0.06, x0 + 0.46, 0.042, 0.038, mat(0xc9a46c, { rough: 1 }));
  along(x0 + 0.46, x0 + 0.6, 0.034, 0.034, mat(H.steel, { metal: 0.7, rough: 0.3 }));
  along(x0 + 0.6, x0 + 0.76, 0.034, 0.03, mat(0xc9a46c, { rough: 1 }));
  along(x0 + 0.76, x1, 0.024, 0.009, mat(P.navy, { rough: 0.35 }));
  const wrap = mat(0xd9443d);
  for (const k of [1.0, 1.45, 1.85, 2.2, 2.5]) {
    const x = x0 + k, r = 0.024 - (0.015 * (k - 0.76)) / (W - 0.76);
    along(x - 0.025, x + 0.025, r + 0.004, r + 0.004, wrap, 10);
    torus(g, 0.024, 0.005, mat(H.steel, { metal: 0.8 }), x, y - r - 0.03, z).rotation.y = Math.PI / 2;
  }
  // Катушка
  const rx = x0 + 0.53;
  box(g, 0.04, 0.1, 0.03, mat(C.darker), rx, y - 0.08, z, 0.01);
  const reel = cylinder(g, 0.07, 0.07, 0.08, mat(C.darker, { metal: 0.4, rough: 0.5 }), rx, y - 0.17, z, 18);
  reel.rotation.z = Math.PI / 2;
  const spool = cylinder(g, 0.056, 0.056, 0.06, mat(0xe8735a, { rough: 0.45 }), rx + 0.07, y - 0.17, z, 18);
  spool.rotation.z = Math.PI / 2;
  box(g, 0.025, 0.11, 0.025, mat(C.darker), rx - 0.02, y - 0.2, z + 0.07, 0.008);
  sphere(g, 0.026, mat(0xc9a46c, { rough: 1 }), rx - 0.02, y - 0.26, z + 0.09, 8);
  // Леска, поплавок, крючок и рыбка на нём
  const line = mat(0xf4f6f8, { rough: 0.3 });
  const bob = [x1 - 0.12, y - 0.33, z + 0.02];
  rod(g, [x1, y, z], [bob[0], bob[1] + 0.07, bob[2]], 0.004, line, 4);
  place(g, new THREE.SphereGeometry(0.062, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat(0xe8213a, { rough: 0.4 }), ...bob);
  place(g, new THREE.SphereGeometry(0.062, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), mat(0xf6f4ef, { rough: 0.4 }), ...bob);
  cylinder(g, 0.008, 0.008, 0.07, mat(0xe8213a), bob[0], bob[1] + 0.09, bob[2], 6);
  rod(g, [bob[0], bob[1] - 0.06, bob[2]], [bob[0], bob[1] - 0.12, bob[2]], 0.004, line, 4);
  const fish = new THREE.Group();
  fish.position.set(bob[0] + 0.01, bob[1] - 0.2, bob[2] + 0.01);
  fish.rotation.set(0, 0.3, -1.25);
  g.add(fish);
  const scales = mat(0xff9f43, { rough: 0.5 });
  blob(fish, 0.07, scales, 0, 0, 0, 1.55, 0.95, 0.6, 1);
  const tail = cone(fish, 0.055, 0.09, scales, -0.14, 0, 0, 6);
  tail.rotation.z = Math.PI / 2;
  tail.scale.z = 0.4;
  cone(fish, 0.03, 0.05, mat(0xffc56b), 0.0, 0.07, 0, 5).scale.z = 0.4;
  sphere(fish, 0.013, mat(C.darker), 0.07, 0.02, 0.035, 6);
}

// Ковёр-яичница: белок неровной кляксой с румяным краем и выпуклый желток
function rug_egg(g, t) {
  const W = t.w - 0.2, Dp = t.d - 0.2;
  const blot = (scale) => {
    const s = new THREE.Shape();
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      const r = (1 + 0.07 * Math.sin(3 * a + 0.6) + 0.05 * Math.sin(5 * a + 2.1) + 0.03 * Math.sin(7 * a + 0.3)) / 1.15;
      const x = Math.cos(a) * r * (W / 2) * scale, y = Math.sin(a) * r * (Dp / 2) * scale;
      if (i) s.lineTo(x, y); else s.moveTo(x, y);
    }
    return s;
  };
  const layer = (scale, depth, color, bevel) => {
    const geometry = new THREE.ExtrudeGeometry(blot(scale), { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 });
    geometry.rotateX(-Math.PI / 2);
    const m = place(g, geometry, mat(color, { rough: 1 }), 0, 0, 0);
    m.castShadow = false;
    return m;
  };
  layer(1, 0.018, 0xe2b874, 0);
  layer(0.93, 0.022, 0xfbf8f0, 0.012);
  const yolk = place(g, new THREE.SphereGeometry(0.36, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat(0xf7b52c, { rough: 0.35 }), 0.3, 0.035, -0.05);
  yolk.scale.y = 0.28;
  const shine = sphere(g, 0.08, mat(0xfff3c4, { rough: 0.2, emissive: 0xfff3c4, glow: 0.3 }), 0.2, 0.128, -0.13, 12);
  shine.scale.set(1.4, 0.2, 0.8);
  shine.castShadow = false;
}

// Новогодняя ёлка: ярусы хвои, шары, гирлянда огоньков, звезда сверху,
// под ёлкой - подарки
function xmas_tree(g) {
  cylinder(g, 0.2, 0.16, 0.26, mat(0xd9443d, { rough: 0.5 }), 0, 0.13, 0, 16);
  cylinder(g, 0.206, 0.206, 0.05, mat(C.white), 0, 0.21, 0, 16);
  cylinder(g, 0.05, 0.06, 0.2, mat(C.woodDark), 0, 0.34, 0, 8);
  const tiers = [[0.46, 0.7, 0.4], [0.39, 0.62, 0.78], [0.3, 0.54, 1.13], [0.2, 0.46, 1.45]];
  tiers.forEach(([r, h, y], i) => {
    cone(g, r, h, mat(i % 2 ? H.pine : H.pineLight, { flat: true, rough: 0.85 }), 0, y + h / 2, 0, 8).rotation.y = i * 0.4;
  });
  star(g, 0.24, mat(0xffd84a, { emissive: 0xffb52a, glow: 1.1, rough: 0.3 }), 0, 2.03, 0).rotation.y = Math.PI / 4;
  glow(g, 0xffd36b, 0.9, 0, 2.03, 0.05, 0.6);
  // Шары - на поверхности ярусов, больше всего с той стороны, что видна
  const surface = (tier, f, a, out = 0.03) => {
    const [r, h, y] = tiers[tier];
    const rr = r * (1 - f) + out;
    return [Math.cos(a) * rr, y + f * h, Math.sin(a) * rr];
  };
  const balls = [[0, 0.18, 0.6, 0xd9443d], [0, 0.2, 1.7, 0xf2b544], [0, 0.25, -0.4, 0x5577e8], [0, 0.15, 2.7, 0xc9d1dc],
    [1, 0.22, 0.15, 0xf2b544], [1, 0.2, 1.2, 0xd9443d], [1, 0.25, 2.2, 0x5577e8], [2, 0.22, 0.75, 0xd9443d], [2, 0.25, 1.9, 0xf2b544],
    [3, 0.25, 1.0, 0x5577e8]];
  for (const [tier, f, a, color] of balls) sphere(g, 0.05, mat(color, { rough: 0.25, metal: 0.3 }), ...surface(tier, f, a, 0.035), 12);
  // Гирлянда - огоньки по спирали
  const lights = [0xffe27a, 0xff8a5c, 0x8fdcff, 0xffe27a];
  for (let i = 0; i < 26; i++) {
    const k = i / 26;
    const tier = Math.min(3, Math.floor(k * 4));
    const f = 0.12 + ((k * 4) % 1) * 0.6;
    const p = surface(tier, f, k * Math.PI * 7, 0.025);
    const color = lights[i % lights.length];
    sphere(g, 0.022, mat(color, { emissive: color, glow: 1.6 }), ...p, 6).castShadow = false;
    if (i % 3 === 0) glow(g, color, 0.28, p[0], p[1], p[2], 0.45);
  }
  // Подарки
  const gift = (w, h, color, ribbon, x, z, turn) => {
    const b = new THREE.Group();
    b.position.set(x, 0, z);
    b.rotation.y = turn;
    g.add(b);
    box(b, w, h, w, mat(color, { rough: 0.6 }), 0, h / 2, 0, 0.015);
    box(b, w + 0.006, h + 0.006, 0.035, mat(ribbon), 0, h / 2, 0, 0.004);
    box(b, 0.035, h + 0.006, w + 0.006, mat(ribbon), 0, h / 2, 0, 0.004);
    for (const sx of [-1, 1]) sphere(b, 0.03, mat(ribbon), sx * 0.025, h + 0.02, 0, 8).scale.set(1.2, 0.7, 0.7);
  };
  gift(0.22, 0.18, 0x5577e8, 0xf2b544, 0.22, 0.24, 0.3);
  gift(0.17, 0.13, 0xff7fb0, 0xfbf7ee, -0.2, 0.28, -0.4);
}

// Нота-восьмушка: головка, штиль и флажок - светится
function note(g, color, x, y, z, turn = 0, size = 1) {
  const n = new THREE.Group();
  n.position.set(x, y, z);
  n.rotation.set(0, turn, 0.18);
  n.scale.setScalar(size);
  g.add(n);
  const material = mat(color, { emissive: color, glow: 1.0, rough: 0.4 });
  const head = sphere(n, 0.05, material, 0, 0, 0, 12);
  head.scale.set(1.35, 0.95, 0.7);
  head.rotation.z = 0.45;
  box(n, 0.022, 0.24, 0.022, material, 0.056, 0.12, 0, 0.008);
  box(n, 0.022, 0.12, 0.022, material, 0.09, 0.2, 0, 0.008).rotation.z = 0.95;
  glow(g, color, 0.5, x + 0.04, y + 0.08, z + 0.04, 0.42);
}

// Проигрыватель-сундучок: деревянный короб с решёткой динамика, сверху
// пластинка и тонарм, над ней пляшут светящиеся ноты
function record_player(g) {
  const wood = mat(C.wood), dark = mat(C.woodDark);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cylinder(g, 0.045, 0.04, 0.05, dark, sx * 0.34, 0.025, sz * 0.3, 10);
  box(g, 0.84, 0.66, 0.74, wood, 0, 0.38, 0, 0.04);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, 0.08, 0.68, 0.08, dark, sx * 0.39, 0.38, sz * 0.34, 0.02);
  box(g, 0.86, 0.05, 0.76, dark, 0, 0.7, 0, 0.02);
  const grille = paintedMaterial('record-grille', 256, 180, (ctx, w, h) => {
    ctx.fillStyle = '#3a2a22';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255, 220, 180, 0.1)';
    for (let x = 0; x < w; x += 6) ctx.fillRect(x, 0, 2, h);
    ctx.fillStyle = '#2a1d17';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 62, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#d4a94a';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 34, 0, Math.PI * 2); ctx.stroke();
  }, { rough: 0.9 });
  place(g, new THREE.PlaneGeometry(0.6, 0.42), grille, 0, 0.4, 0.371);
  for (const sx of [-1, 1]) cylinder(g, 0.035, 0.035, 0.03, mat(P.brass, { metal: 0.6, rough: 0.3 }), sx * 0.22, 0.13, 0.38, 14).rotation.x = Math.PI / 2;
  // Пластинка на диске и тонарм
  box(g, 0.74, 0.02, 0.64, mat(0x2b2e36), 0, 0.733, 0, 0.01);
  cylinder(g, 0.29, 0.29, 0.03, mat(H.steel, { metal: 0.7, rough: 0.3 }), -0.06, 0.758, 0.03, 40);
  const vinyl = paintedMaterial('vinyl', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#16161b';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let r = 40; r < 124; r += 4) { ctx.beginPath(); ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
    for (const a of [0.6, 0.6 + Math.PI]) {
      ctx.beginPath(); ctx.moveTo(w / 2, h / 2); ctx.arc(w / 2, h / 2, 124, a - 0.25, a + 0.25); ctx.fill();
    }
    ctx.fillStyle = '#ff8a3d';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 36, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 36, Math.PI, Math.PI * 1.5); ctx.lineTo(w / 2, h / 2); ctx.fill();
    ctx.fillStyle = '#0b0b0e';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 4, 0, Math.PI * 2); ctx.fill();
  }, { rough: 0.3 });
  const record = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.012, 40), [mat(0x16161b), vinyl, mat(0x16161b)]);
  record.position.set(-0.06, 0.779, 0.03);
  record.castShadow = record.receiveShadow = true;
  g.add(record);
  cylinder(g, 0.008, 0.008, 0.04, mat(H.steel), -0.06, 0.79, 0.03, 6);
  cylinder(g, 0.05, 0.055, 0.04, mat(H.steel, { metal: 0.7, rough: 0.3 }), 0.29, 0.765, -0.22, 14);
  rod(g, [0.29, 0.8, -0.22], [0.27, 0.81, 0.1], 0.01, mat(H.steel, { metal: 0.7, rough: 0.3 }));
  rod(g, [0.27, 0.81, 0.1], [0.17, 0.81, 0.17], 0.01, mat(H.steel, { metal: 0.7, rough: 0.3 }));
  box(g, 0.05, 0.03, 0.08, mat(C.darker), 0.15, 0.8, 0.18, 0.008).rotation.y = 0.9;
  // Ноты
  note(g, 0x3ff0de, -0.2, 1.02, 0.12, 0.3, 0.95);
  note(g, 0xff5fae, 0.12, 1.15, -0.04, -0.2, 0.85);
  note(g, 0xffd23f, -0.28, 1.24, -0.18, 0.5, 0.75);
}

// Ковёр-поляна: сиреневая кайма, зелёная трава, посередине - густая клумба
// жёлтых цветов
function rug_meadow(g, t) {
  const W = t.w - 0.16, Dp = t.d - 0.16;
  [[1, 0x6f6a93, 0.02], [0.9, 0xc9c3e6, 0.026], [0.76, 0x4cae52, 0.032]].forEach(([k, color, h]) => {
    const disc = cylinder(g, 1, 1, h, mat(color, { rough: 1 }), 0, h / 2, 0, 48);
    disc.scale.set((W / 2) * k, 1, (Dp / 2) * k);
    disc.castShadow = false;
  });
  const random = seeded(77);
  const grass = mat(0x3f9a46, { flat: true, rough: 1 });
  for (let i = 0; i < 18; i++) {
    const a = random() * Math.PI * 2, d = 0.55 + random() * 0.35;
    const x = Math.cos(a) * d * (W / 2) * 0.7, z = Math.sin(a) * d * (Dp / 2) * 0.7;
    const tuft = cone(g, 0.035, 0.07, grass, x, 0.065, z, 4);
    tuft.castShadow = false;
  }
  const leaves = [mat(0x3a8f3f, { flat: true, rough: 1 }), mat(0x2f7a37, { flat: true, rough: 1 })];
  const petals = [mat(0xffd23f, { rough: 0.7 }), mat(0xf5c518, { rough: 0.7 }), mat(0xffe27a, { rough: 0.7 })];
  const middle = mat(0xd98a1c, { rough: 0.7 });
  // Клумба - овал посередине: листья снизу, сверху плотно цветы
  const spot = () => {
    const a = random() * Math.PI * 2, d = Math.sqrt(random());
    return [Math.cos(a) * d * 0.68, Math.sin(a) * d * 0.4];
  };
  for (let i = 0; i < 16; i++) {
    const [x, z] = spot();
    blob(g, 0.14, leaves[i % 2], x, 0.045, z, 1.4, 0.32, 1.2);
  }
  for (let i = 0; i < 46; i++) {
    const [x, z] = spot();
    flower(g, 0.085 + random() * 0.035, petals[i % 3], middle, x, 0.07 + random() * 0.03, z,
      { n: 8, tiltX: (random() - 0.5) * 0.5, tiltZ: (random() - 0.5) * 0.5, turn: random() * 3 });
  }
}

// Качели-яйцо (по фото стримера): белая плетёнка на изогнутой стойке,
// внутри - розовые подушки: котик, звёздочка и голубая
function egg_chair(g) {
  const wicker = mat(H.wicker, { rough: 0.65 });
  const white = mat(0xf7f5f0, { rough: 0.45, metal: 0.1 });
  cylinder(g, 0.4, 0.42, 0.05, white, 0, 0.025, 0, 32);
  tube(g, [[0, 0.04, -0.44], [0, 0.9, -0.45], [0, 1.6, -0.43], [0, 1.95, -0.33], [0, 2.1, -0.15], [0, 2.12, 0.02]], 0.032, white, { segments: 48, radial: 10 });
  sphere(g, 0.034, white, 0, 2.12, 0.02, 10);
  const steel = mat(H.steel, { metal: 0.8, rough: 0.3 });
  for (let i = 0; i < 8; i++) {
    const link = torus(g, 0.026, 0.006, steel, 0, 2.06 - i * 0.065, 0.02);
    link.scale.y = 1.45;
    if (i % 2) link.rotation.y = Math.PI / 2;
  }
  // Яйцо: обручи и рёбра, спереди - большой вход с толстым краем
  const yb = 0.3, Hh = 1.18;
  const R = (s) => 0.37 * Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, s))), 0.62) * (1 - 0.12 * (s - 0.45));
  const at = (s, a, out = 0) => [(R(s) + out) * Math.sin(a), yb + s * Hh, (R(s) + out) * Math.cos(a)];
  const opening = (s) => 1.2 * Math.sqrt(Math.max(0, 1 - ((s - 0.56) / 0.32) ** 2));
  for (const s of [0.05, 0.13, 0.22, 0.31, 0.4, 0.49, 0.58, 0.67, 0.76, 0.85, 0.93]) {
    const open = opening(s);
    const points = [];
    if (open > 0) {
      for (let i = 0; i <= 24; i++) points.push(at(s, open + ((Math.PI * 2 - 2 * open) * i) / 24));
      tube(g, points, 0.011, wicker, { segments: 48, radial: 5 });
    } else {
      for (let i = 0; i < 24; i++) points.push(at(s, (Math.PI * 2 * i) / 24));
      tube(g, points, 0.011, wicker, { closed: true, segments: 48, radial: 5 });
    }
  }
  for (let j = 0; j < 18; j++) {
    const a = (Math.PI * 2 * j) / 18;
    const wrapped = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
    let run = [];
    const flush = () => { if (run.length > 1) tube(g, run, 0.011, wicker, { segments: run.length * 2, radial: 5 }); run = []; };
    for (let s = 0.02; s <= 0.985; s += 0.035) {
      if (wrapped < opening(s)) flush(); else run.push(at(s, a));
    }
    flush();
  }
  const rim = [];
  for (let i = 0; i <= 20; i++) { const s = 0.24 + (0.64 * i) / 20; rim.push(at(s, opening(s), 0.005)); }
  for (let i = 19; i > 0; i--) { const s = 0.24 + (0.64 * i) / 20; rim.push(at(s, -opening(s), 0.005)); }
  tube(g, rim, 0.028, wicker, { closed: true, segments: 96, radial: 8 });
  torus(g, 0.03, 0.01, steel, 0, yb + Hh + 0.02, 0).rotation.y = Math.PI / 2;
  // Подушки
  const pink = mat(H.pink, { rough: 1 });
  blob(g, 0.3, pink, 0, yb + 0.27 * Hh, 0.02, 0.95, 0.3, 0.9, 2);
  blob(g, 0.3, pink, 0, yb + 0.52 * Hh, -0.2, 0.9, 1.05, 0.38, 2);
  const starPillow = star(g, 0.3, mat(0xfbe3a0, { rough: 1 }), -0.13, yb + 0.47 * Hh, -0.02);
  starPillow.rotation.set(-0.15, 0.25, 0.2);
  const blue = box(g, 0.24, 0.2, 0.1, mat(0xbcd9f2, { rough: 1 }), 0.02, yb + 0.5 * Hh, -0.1, 0.05);
  blue.rotation.set(-0.2, -0.1, -0.1);
  const cat = new THREE.Group();
  cat.position.set(0.15, yb + 0.45 * Hh, 0.0);
  cat.rotation.set(-0.15, -0.35, -0.1);
  g.add(cat);
  const fur = mat(0xfff0c8, { rough: 1 });
  blob(cat, 0.12, fur, 0, 0, 0, 1.05, 0.95, 0.55, 2);
  for (const sx of [-1, 1]) {
    cone(cat, 0.04, 0.07, fur, sx * 0.075, 0.11, 0, 4).rotation.z = -sx * 0.35;
    sphere(cat, 0.012, mat(0x2c303b), sx * 0.045, 0.015, 0.064, 6);
    sphere(cat, 0.018, mat(0xffb3c4, { rough: 1 }), sx * 0.075, -0.03, 0.058, 6).scale.z = 0.4;
  }
}

// --- ещё мебель: украшения для стен, уютные мелочи и отсылки к любимым играм ---

// Много одинаковых деталей (листья, колёса машинок, огоньки) - один общий
// меш на все: рисуется за один раз. matrices - где стоит каждая деталь,
// colors - цвет каждой (тогда материал белый)
function instanced(g, geometry, material, matrices, colors = null) {
  const m = new THREE.InstancedMesh(geometry, material, matrices.length);
  matrices.forEach((matrix, i) => m.setMatrixAt(i, matrix));
  if (colors) colors.forEach((color, i) => m.setColorAt(i, new THREE.Color(color)));
  m.castShadow = m.receiveShadow = true;
  g.add(m);
  return m;
}

// Сдвиг, поворот и масштаб детали одной матрицей - для instanced
const _at = new THREE.Vector3(), _size = new THREE.Vector3(), _angles = new THREE.Euler(), _turn = new THREE.Quaternion();
function pose(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx, order = 'XYZ') {
  _angles.set(rx, ry, rz, order);
  return new THREE.Matrix4().compose(_at.set(x, y, z), _turn.setFromEuler(_angles), _size.set(sx, sy, sz));
}

// Единичные формы для instanced: размер детали задаёт масштаб
const unitShapes = new Map();
function unitShape(name) {
  if (!unitShapes.has(name)) {
    unitShapes.set(name, {
      box: () => new THREE.BoxGeometry(1, 1, 1),
      rounded: () => new RoundedBoxGeometry(1, 1, 1, 2, 0.2),
      ball: () => new THREE.SphereGeometry(1, 12, 8),
      pebble: () => new THREE.IcosahedronGeometry(1, 1),
      wheel: () => new THREE.CylinderGeometry(1, 1, 1, 14),
      spike: () => new THREE.ConeGeometry(1, 1, 5),
    }[name]());
  }
  return unitShapes.get(name);
}

// Лист-сердечко, как у потоса и плюща: черешок в (0, 0), кончик - в (0, 1)
let heartLeafGeometry = null;
function heartLeaf() {
  if (!heartLeafGeometry) {
    const s = new THREE.Shape();
    s.moveTo(0, 0.1);
    s.bezierCurveTo(0.2, -0.08, 0.56, 0.1, 0.44, 0.44);
    s.bezierCurveTo(0.34, 0.72, 0.1, 0.9, 0, 1);
    s.bezierCurveTo(-0.1, 0.9, -0.34, 0.72, -0.44, 0.44);
    s.bezierCurveTo(-0.56, 0.1, -0.2, -0.08, 0, 0.1);
    heartLeafGeometry = new THREE.ShapeGeometry(s, 6);
  }
  return heartLeafGeometry;
}
// Заострённый лист-лодочка, так же: черешок в (0, 0), кончик - в (0, 1)
let pointedLeafGeometry = null;
function pointedLeaf() {
  if (!pointedLeafGeometry) {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.bezierCurveTo(0.34, 0.2, 0.32, 0.65, 0, 1);
    s.bezierCurveTo(-0.32, 0.65, -0.34, 0.2, 0, 0);
    pointedLeafGeometry = new THREE.ShapeGeometry(s, 6);
  }
  return pointedLeafGeometry;
}
let leafMaterial = null;
const leafMat = () => (leafMaterial ??= new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, side: THREE.DoubleSide }));

// Гирлянда со звёздочками (по фото стримера): верёвочка с тёплыми огоньками
// провисает между двумя гвоздиками, на нитях разной длины висят золотые
// звёзды и ажурные серебряные, по нитям сбегают огоньки-капельки
let starFrameGeometry = null;
function starOutline(g, size, material, x, y, z) {
  if (!starFrameGeometry) {
    const points = (k) => Array.from({ length: 10 }, (_, i) => {
      const r = (i % 2 ? 0.21 : 0.5) * k, a = Math.PI / 2 + (i * Math.PI) / 5;
      return new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
    });
    const s = new THREE.Shape(points(1));
    s.holes.push(new THREE.Path(points(0.5)));
    starFrameGeometry = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.025, bevelSegments: 2 });
    starFrameGeometry.translate(0, 0, -0.025);
  }
  const m = place(g, starFrameGeometry, material, x, y, z);
  m.scale.setScalar(size);
  return m;
}

function star_garland(g, t) {
  const W = t.w - 0.2, top = t.h / 2 - 0.14;
  const sag = (x) => top - 0.3 * (1 - ((2 * x) / W) ** 2);
  const brass = mat(P.brass, { metal: 0.6, rough: 0.3 });
  const thread = mat(0xe6dccb, { rough: 0.8 });
  for (const sx of [-1, 1]) {
    rod(g, [(sx * W) / 2, top + 0.02, 0], [(sx * W) / 2, top + 0.02, 0.06], 0.008, brass, 6);
    sphere(g, 0.022, brass, (sx * W) / 2, top + 0.02, 0.06, 10);
  }
  const line = [];
  for (let i = 0; i <= 20; i++) {
    const x = -W / 2 + (W * i) / 20;
    line.push([x, sag(x), 0.05]);
  }
  tube(g, line, 0.007, mat(0x9a7e5e, { rough: 0.9 }), { segments: 60, radial: 5 });
  const lights = [];
  for (let i = 1; i < 18; i++) {
    const x = -W / 2 + (W * i) / 18;
    lights.push([x, sag(x) - 0.018, 0.058, 0.02]);
  }
  const gold = mat(0xf2c35a, { metal: 0.55, rough: 0.3, emissive: 0xffb340, glow: 0.12 });
  const silver = mat(0xe3e7ee, { metal: 0.6, rough: 0.28 });
  const random = seeded(47);
  const strands = [
    [-1.12, 0.5, 0.3, true], [-0.8, 0.98, 0.26, false], [-0.46, 0.34, 0.22, true], [-0.1, 0.84, 0.32, true],
    [0.26, 0.48, 0.26, false], [0.62, 1.02, 0.27, true], [1.0, 0.64, 0.28, false],
  ];
  strands.forEach(([x, length, size, solid], i) => {
    const y = sag(x), tip = y - length;
    rod(g, [x, y, 0.052], [x, tip, 0.075], 0.003, thread, 4);
    const s = (solid ? star : starOutline)(g, size, solid ? gold : silver, x, tip - size * 0.47, 0.08);
    s.rotation.set(0, (random() - 0.5) * 0.8, (random() - 0.5) * 0.16);
    if (i % 2 === 0) for (let k = 1; k <= 2; k++) lights.push([x, y - (length * k) / 3, 0.065, 0.016]);
  });
  // Ниточки из одних огоньков, без звёзд
  for (const [x, length] of [[-0.97, 0.7], [0.08, 0.56], [0.82, 0.86]]) {
    const y = sag(x);
    rod(g, [x, y, 0.052], [x, y - length, 0.06], 0.003, thread, 4);
    for (let k = 1; k <= 4; k++) lights.push([x, y - (length * k) / 4, 0.064, 0.017]);
  }
  instanced(g, unitShape('ball'), mat(0xfff3cc, { emissive: 0xffc560, glow: 1.7, rough: 0.3 }),
    lights.map(([x, y, z, r]) => pose(x, y, z, 0, 0, 0, r))).castShadow = false;
  lights.forEach(([x, y, z], i) => { if (i % 2 === 0) glow(g, 0xffcf70, 0.28, x, y, z + 0.03, 0.5); });
}

// Карточки строятся синхронно и только один раз: текстуры нужны до первого buildModel.
const [stainedGlassTexture, lenivkaAtlas, generalsTexture] = await Promise.all(
  ['stained-glass.webp', 'lenivka-collection.webp', 'generals-poster.png'].map((name) =>
    new THREE.TextureLoader().loadAsync(new URL(name, import.meta.url).href).catch(() => null)),
);
if (generalsTexture) {
  generalsTexture.colorSpace = THREE.SRGBColorSpace;
  generalsTexture.anisotropy = 4;
}
const posterPrint = new THREE.MeshBasicMaterial({ map: generalsTexture, toneMapped: false });

function generals_poster(g, t) {
  if (!generalsTexture) return;
  const { width, height } = generalsTexture.image;
  const rim = 0.038, bevel = 0.007;
  const scale = Math.min((t.w - 0.04 - 2 * rim) / width, (t.h - 0.04 - 2 * rim) / height);
  const w = width * scale, h = height * scale;
  const graphite = mat(0x41454a, { metal: 0.23, rough: 0.62 });
  box(g, w + 2 * (rim - 0.005), h + 2 * (rim - 0.005), 0.030, graphite, 0, 0, 0.018, 0.008);

  // Фаски образуют цельный бортик вокруг слегка утопленного отпечатка.
  const corners = (margin) => {
    const x = w / 2 + margin, y = h / 2 + margin;
    return [new THREE.Vector2(-x, -y), new THREE.Vector2(-x, y),
      new THREE.Vector2(x, y), new THREE.Vector2(x, -y)];
  };
  const outline = new THREE.Shape(corners(rim - bevel));
  outline.holes.push(new THREE.Path(corners(bevel).reverse()));
  const frame = new THREE.ExtrudeGeometry(outline, {
    depth: 0.017, bevelEnabled: true, bevelThickness: 0.008, bevelSize: bevel, bevelSegments: 1,
  });
  place(g, frame, [mat(0x89919b, { metal: 0.30, rough: 0.52 }),
    mat(0xb7bdc4, { metal: 0.32, rough: 0.45 })], 0, 0, 0.039);
  place(g, new THREE.PlaneGeometry(w, h), posterPrint, 0, 0, 0.043);
}

// Линии гибки стекла: первая точка, затем прямые (2 координаты)
// и кривые Безье (4 или 6). Координаты отсчитываются вверх от базовой линии.
const neonBowl = [[5, 3.4], [5, 6.8, 2.5, 6.8], [0, 6.8, 0, 3.4],
  [0, 0, 2.5, 0], [5, 0, 5, 3.4]];
const neonLetters = {
  L: [5.4, [[0, 10.6], [0, 1], [0, 0, 1, 0], [5.4, 0]]],
  o: [5, neonBowl],
  u: [5.2, [[0, 6.8], [0, 2.6], [0, -0.5, 2.7, 0.1], [5.2, 0.6, 5.2, 3.5], [5.2, 6.8]]],
  d: [5, neonBowl, [[5, 3.4], [5, 10.7]]],
  G: [7.3, [[7, 9.2], [5.9, 10.6, 3.9, 10.6], [0.1, 10.6, 0, 6.7], [0, 4.1],
    [0, 0, 3.9, 0], [7.3, 0, 7.3, 3.1], [7.3, 4.6], [7.3, 5, 6.9, 5], [4.1, 5]]],
  a: [5, neonBowl, [[5, 3.4], [5, 0.1]]],
  m: [8.4, [[0, 0.1], [0, 6.6]], [[0, 4], [0.8, 6.8, 2.4, 6.8],
    [4.2, 6.8, 4.2, 4.3], [4.2, 0.1]], [[4.2, 4], [5, 6.8, 6.5, 6.8], [8.4, 6.8, 8.4, 4.3], [8.4, 0.1]]],
  e: [5.3, [[0.4, 3.3], [4.7, 3.3], [5.3, 3.3, 5.2, 4.3],
    [4.9, 7, 2.6, 6.8], [0, 6.8, 0, 3.5], [0, -0.2, 2.9, 0], [4.2, 0, 5.1, 1]]],
  s: [4.7, [[4.6, 6.1], [3.8, 6.9, 2.3, 6.8], [-0.3, 6.8, -0.5, 4.4, 2, 3.6],
    [2.8, 3.3], [5.8, 2.4, 4.9, 0, 2.4, 0], [0.9, 0, 0, 1]]],
  S: [6.5, [[6.2, 9.4], [5.1, 10.7, 3.3, 10.6], [-0.6, 10.6, -1.2, 6.8, 2.6, 5.7],
    [3.9, 5.2], [8.4, 3.9, 6.7, 0, 3.2, 0], [1.2, 0, 0, 1.4]]],
  t: [4.3, [[1.4, 9.4], [1.4, 2.1], [1.4, -0.4, 4.3, 0.3]], [[0, 6.5], [4.1, 6.5]]],
  i: [0.8, [[0.4, 0.1], [0.4, 6.5]], [[0.4, 9.1], [0.4, 9.5]]],
};

function makeStudioNeon() {
  const sign = new THREE.Group();
  const width = 4.3, height = 2.2, pixels = 240;
  const canvas = document.createElement('canvas');
  canvas.width = width * pixels;
  canvas.height = height * pixels;
  const ctx = canvas.getContext('2d');
  ctx.lineCap = ctx.lineJoin = 'round';
  const glass = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const rose = { edge: '#ef1463', core: '#fff2d6', light: '#ff2878' };
  const aqua = { edge: '#008bba', core: '#d9ffff', light: '#00e9ff' };
  const ends = new Map([[rose, []], [aqua, []]]);

  function tintGlass(geometry, color) {
    // У стеклянной трубки насыщенный обод и узкая светлая сердцевина.
    const normals = geometry.getAttribute('normal'), colors = [];
    const edge = new THREE.Color(color.edge), core = new THREE.Color(color.core), tint = new THREE.Color();
    for (let i = 0; i < normals.count; i++) {
      tint.copy(edge).lerp(core, Math.max(0, normals.getZ(i)) ** 7);
      colors.push(tint.r, tint.g, tint.b);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return geometry;
  }

  function bend(commands, x, y, scale, radius, color) {
    const point = (a, b) => new THREE.Vector3(x + a * scale, y + b * scale, 0);
    let start = point(...commands[0]);
    const path = new THREE.CurvePath();
    for (const coords of commands.slice(1)) {
      const end = point(...coords.slice(-2));
      if (coords.length === 2) path.add(new THREE.LineCurve3(start, end));
      else if (coords.length === 4) path.add(new THREE.QuadraticBezierCurve3(start, point(...coords), end));
      else path.add(new THREE.CubicBezierCurve3(start, point(...coords), point(...coords.slice(2)), end));
      start = end;
    }
    const steps = Math.max(8, Math.ceil(path.getLength() * 100));
    const closed = path.getPoint(0).distanceToSquared(path.getPoint(1)) < 1e-10;
    const geometry = tintGlass(new THREE.TubeGeometry(path, steps, radius, 16, closed), color);
    place(sign, geometry, glass, 0, 0, 0.115).castShadow = false;
    if (!closed) {
      for (const p of [path.getPoint(0), path.getPoint(1)]) {
        ends.get(color).push(new THREE.Matrix4().makeScale(radius, radius, radius).setPosition(p.x, p.y, 0.115));
      }
    }

    // На стену проецируется только рассеянный свет вдоль этой же трубки.
    ctx.beginPath();
    path.getSpacedPoints(steps).forEach((p, i) => {
      const px = (width / 2 + p.x) * pixels, py = (height / 2 - p.y) * pixels;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = color.light;
    for (const [blur, opacity] of [[17, 0.58], [5, 0.85]]) {
      ctx.filter = 'blur(' + blur + 'px)';
      ctx.globalAlpha = opacity;
      ctx.lineWidth = radius * pixels * 3.6;
      ctx.stroke();
    }
  }

  function row(word, span, spacing, baseline, radius, color) {
    const units = [...word].reduce((sum, c) => sum + neonLetters[c][0] + spacing, -spacing);
    const scale = span / units;
    let x = -span / 2;
    for (const c of word) {
      const [advance, ...strokes] = neonLetters[c];
      for (const stroke of strokes) bend(stroke, x, baseline, scale, radius, color);
      x += (advance + spacing) * scale;
    }
  }
  row('LoudGames', 3.64, 1.8, 0.035, 0.025, rose);
  row('Studio', 1.66, 3.3, -0.63, 0.021, aqua);
  for (const side of [-1, 1]) {
    bend([[0.98 * side, -0.37], [1.46 * side, -0.37], [1.54 * side, -0.37, 1.60 * side, -0.30],
      [1.67 * side, -0.22], [1.72 * side, -0.16, 1.82 * side, -0.16]], 0, 0, 1, 0.018, aqua);
    bend([[1.09 * side, -0.52], [1.50 * side, -0.52], [1.63 * side, -0.52, 1.70 * side, -0.43]],
      0, 0, 1, 0.014, aqua);
  }
  for (const [color, matrices] of ends) {
    const caps = new THREE.InstancedMesh(tintGlass(new THREE.SphereGeometry(1, 16, 10), color), glass, matrices.length);
    matrices.forEach((matrix, i) => caps.setMatrixAt(i, matrix));
    sign.add(caps);
  }
  const mount = mat(0x655966, { metal: 0.7, rough: 0.35 });
  for (const [x, y] of [[-1.82, 0.19], [1.33, 0.22], [-1.46, -0.37], [1.46, -0.37]]) {
    rod(sign, [x, y, 0.008], [x, y, 0.024], 0.033, mount, 12);
    rod(sign, [x, y, 0.024], [x, y, 0.107], 0.018, mount, 10);
  }
  const spill = new THREE.CanvasTexture(canvas);
  spill.colorSpace = THREE.SRGBColorSpace;
  const reflection = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({
    map: spill, transparent: true, depthWrite: false, toneMapped: false,
  }));
  reflection.position.z = 0.014;
  reflection.userData.glow = { base: 1 };
  sign.add(reflection);
  return sign;
}

let studioNeon = null;
function loudgames_neon(g) {
  studioNeon ??= makeStudioNeon();
  g.add(studioNeon.clone());
}

if (stainedGlassTexture) {
  stainedGlassTexture.colorSpace = THREE.SRGBColorSpace;
  stainedGlassTexture.anisotropy = 4;
}
const stainedGlassMaterial = new THREE.MeshStandardMaterial({
  map: stainedGlassTexture, color: 0x909090, emissiveMap: stainedGlassTexture,
  emissive: stainedGlassTexture ? 0xffffff : 0x7f6547, emissiveIntensity: 0.9, roughness: 0.25,
});

// Витраж: рисунок лежит на стекле той же стрельчатой формы, что и проём рамы.
function stained_glass(g, t) {
  const { width, height } = stainedGlassTexture?.image ?? { width: 441, height: 591 };
  // Оставляем место для рамы с подоконником. Одинаковый масштаб по обеим осям
  // сохраняет пропорции и всю высоту рисунка за вычетом каймы самого оригинала.
  const inset = 8, imageW = width - 2 * inset, imageH = height - 2 * inset;
  const pixelsPerUnit = Math.max(imageW / (t.w - 0.28), imageH / (t.h - 0.28));
  const halfW = imageW / (2 * pixelsPerUnit), top = imageH / (2 * pixelsPerUnit), bottom = -top;
  const spring = 0.24 * top, rise = (top - spring) / Math.sin(Math.PI / 3);
  const arch = (path, border = 0) => {
    const rx = 2 * halfW + border, ry = rise + border, angle = Math.acos(halfW / rx);
    path.moveTo(-halfW - border, bottom - border);
    path.lineTo(halfW + border, bottom - border);
    path.lineTo(halfW + border, spring);
    path.absellipse(-halfW, spring, rx, ry, 0, angle, false);
    path.absellipse(halfW, spring, rx, ry, Math.PI - angle, Math.PI, false);
    path.closePath();
    return path;
  };
  const outline = arch(new THREE.Shape(), 0.075);
  outline.holes.push(arch(new THREE.Path()));
  place(g, new THREE.ExtrudeGeometry(outline, { depth: 0.06, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 18 }),
    mat(0x3d3340, { rough: 0.6 }), 0, 0, 0.014);
  box(g, 2 * halfW + 0.28, 0.06, 0.16, mat(0xcfc6b8, { rough: 0.9 }), 0, bottom - 0.105, 0.08, 0.02);

  const pane = new THREE.ShapeGeometry(arch(new THREE.Shape()), 18);
  const uv = pane.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const x = uv.getX(i), y = uv.getY(i);
    uv.setXY(i, 0.5 + x * pixelsPerUnit / width, 1 - (inset + (top - y) * pixelsPerUnit) / height);
  }
  place(g, pane, stainedGlassMaterial, 0, 0, 0.03).castShadow = false;
  glow(g, 0xffd08a, 1.6, 0, 0.15, 0.25, 0.2);
  lightPool(g, 0xffc27a, 2.4, 0, 0, 0.012, 0.15, 0);
}

// Ловец снов: обруч в замше, паутинка с бусиной, на трёх нитях - бусины
// и перья
let featherGeometry = null;
function feather(g, length, material, x, y, z, tilt = 0) {
  if (!featherGeometry) {
    const s = new THREE.Shape();
    s.moveTo(0.5, 1);
    s.bezierCurveTo(0.95, 0.85, 1.0, 0.3, 0.5, 0);
    s.bezierCurveTo(0.0, 0.3, 0.05, 0.85, 0.5, 1);
    featherGeometry = new THREE.ShapeGeometry(s, 10);   // UV - сами координаты 0..1
    featherGeometry.translate(-0.5, -1, 0);             // висит от точки крепления вниз
  }
  const m = place(g, featherGeometry, material, x, y, z);
  m.scale.set(length * 0.34, length, 1);
  m.rotation.z = tilt;
  return m;
}

function featherMaterial(key, tip) {
  const material = paintedMaterial(key, 64, 256, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, '#fbf6ec');
    gradient.addColorStop(0.5, '#efe3cf');
    gradient.addColorStop(1, tip);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(110, 80, 50, 0.22)';
    ctx.lineWidth = 1;
    for (let y = -24; y < h; y += 7) {
      ctx.beginPath(); ctx.moveTo(w / 2, y); ctx.lineTo(0, y + 22); ctx.moveTo(w / 2, y); ctx.lineTo(w, y + 22); ctx.stroke();
    }
    ctx.fillStyle = '#fffaf0';
    ctx.fillRect(w / 2 - 1.5, 0, 3, h);
  }, { rough: 0.95 });
  material.side = THREE.DoubleSide;
  return material;
}

function dreamcatcher(g) {
  const cy = 0.42, R = 0.3;
  torus(g, R, 0.026, mat(0xb37a4c, { rough: 0.95 }), 0, cy, 0.05);
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    // Виток обмотки - поперёк обруча
    torus(g, 0.03, 0.006, mat(0x8a5734, { rough: 1 }), Math.cos(a) * R, cy + Math.sin(a) * R, 0.05).rotation.set(0, Math.PI / 2, a + Math.PI / 2, 'ZYX');
  }
  const cord = mat(0x8a5a3a, { rough: 0.9 });
  for (const sx of [-1, 1]) rod(g, [sx * 0.035, cy + R + 0.01, 0.05], [0, cy + R + 0.2, 0.02], 0.006, cord, 4);
  sphere(g, 0.018, mat(P.brass, { metal: 0.6, rough: 0.3 }), 0, cy + R + 0.2, 0.02, 8);
  // Паутинка: каждый виток цепляется за середины предыдущего
  const web = paintedMaterial('dreamcatcher-web', 256, 256, (ctx, w) => {
    const c = w / 2, n = 8;
    ctx.strokeStyle = '#f6efe2';
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    let ring = Array.from({ length: n }, (_, i) => {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      return [c + Math.cos(a) * (c - 2), c + Math.sin(a) * (c - 2)];
    });
    for (let round = 0; round < 6; round++) {
      const next = ring.map(([x, y], i) => {
        const [x2, y2] = ring[(i + 1) % n];
        return [c + ((x + x2) / 2 - c) * 0.82, c + ((y + y2) / 2 - c) * 0.82];
      });
      ctx.beginPath();
      ring.forEach(([x, y], i) => { ctx.moveTo(x, y); ctx.lineTo(...next[i]); ctx.lineTo(...ring[(i + 1) % n]); });
      ctx.stroke();
      ring = next;
    }
  }, { rough: 0.8 });
  web.alphaTest = 0.25;
  web.transparent = false;
  place(g, new THREE.CircleGeometry(R - 0.012, 40), web, 0, cy, 0.05).castShadow = false;
  sphere(g, 0.026, mat(0x3fc1b0, { rough: 0.3 }), 0.07, cy - 0.05, 0.056, 10);
  // Нити с бусинами и перьями
  const brown = featherMaterial('feather-brown', '#6b4a2e');
  const teal = featherMaterial('feather-teal', '#2f8f8a');
  [[-0.62, 0.3, 0.36], [0, 0.48, 0.44], [0.62, 0.3, 0.36]].forEach(([d, length, plume], i) => {
    const a = -Math.PI / 2 + d;
    const x = Math.cos(a) * R, y = cy + Math.sin(a) * R;
    const end = [x * 1.1, y - length, 0.06];
    rod(g, [x, y, 0.05], end, 0.005, cord, 4);
    [[0.35, 0x3fc1b0, 0.026], [0.62, 0xd9443d, 0.02], [0.86, 0xf3ead8, 0.022]].forEach(([k, color, r]) => {
      sphere(g, r, mat(color, { rough: 0.35 }), x + (end[0] - x) * k, y - length * k, 0.056, 10);
    });
    feather(g, plume, i === 1 ? teal : brown, ...end, (i - 1) * 0.1);
  });
}

// Паутина: спицы и провисающие витки, а на ниточке висит паучок-глазастик
function cobweb(g) {
  const silk = new THREE.MeshStandardMaterial({ color: 0xf3f5fa, roughness: 0.35, emissive: 0xffffff, emissiveIntensity: 0.2, transparent: true, opacity: 0.85 });
  const cx = 0.02, cy = 0.1, z = 0.04, n = 11;
  const random = seeded(29);
  const spokes = Array.from({ length: n }, (_, i) => ({ a: (i / n) * Math.PI * 2 + (random() - 0.5) * 0.3, r: 0.84 + random() * 0.12 }));
  const at = (s, f) => [cx + Math.cos(s.a) * s.r * f, cy + Math.sin(s.a) * s.r * f, z];
  for (const s of spokes) rod(g, at(s, 0.02), at(s, 1), 0.0045, silk, 4);
  for (let k = 0; k < 9; k++) {
    const f = 0.16 + k * 0.098;
    const points = [];
    spokes.forEach((s, i) => {
      const p = at(s, f), q = at(spokes[(i + 1) % n], f);
      points.push(p, [cx + ((p[0] + q[0]) / 2 - cx) * 0.9, cy + ((p[1] + q[1]) / 2 - cy) * 0.9, z]);
    });
    tube(g, points, 0.004, silk, { closed: true, segments: points.length * 3, radial: 4 });
  }
  // Паучок висит вниз головой и смотрит на зрителя
  const sx = 0.44, sy = -0.58;
  rod(g, [cx + Math.cos(-0.95) * 0.6, cy + Math.sin(-0.95) * 0.6, z], [sx, sy + 0.1, 0.075], 0.003, silk, 4);
  const shell = mat(0x2d2536, { rough: 0.4 });
  sphere(g, 0.085, shell, sx, sy + 0.03, 0.08, 16).scale.set(1, 1.12, 0.9);
  sphere(g, 0.056, shell, sx, sy - 0.08, 0.1, 14);
  sphere(g, 0.03, mat(0x8f5ad6, { rough: 0.4 }), sx, sy + 0.05, 0.155, 10).scale.z = 0.4;
  for (const ex of [-1, 1]) {
    sphere(g, 0.022, mat(0xffffff, { rough: 0.3 }), sx + ex * 0.025, sy - 0.075, 0.148, 10);
    sphere(g, 0.011, mat(0x15121a), sx + ex * 0.025, sy - 0.078, 0.167, 8);
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const y = sy - 0.06 + i * 0.04;
      const knee = [sx + side * 0.13, y + 0.07 - i * 0.012, 0.11];
      rod(g, [sx + side * 0.03, y, 0.09], knee, 0.008, shell, 5);
      rod(g, knee, [sx + side * 0.19, y - 0.05 - i * 0.025, 0.09], 0.007, shell, 5);
    }
  }
}

// Катана на настенной стойке: сверху - клинок с волной закалки, снизу -
// ножны чёрным лаком с золотыми цветами сакуры и шнуром-сагэо
function katana(g) {
  const x0 = -0.66, x1 = 1.24, rise = 0.07, yb = 0.1, ys = -0.3, z = 0.15;
  const curve = (x) => rise * ((x - x0) / (x1 - x0)) ** 2;
  const width = (x) => 0.07 - (0.016 * (x - x0)) / (x1 - x0);
  const gold = mat(0xe0b44e, { metal: 0.7, rough: 0.28 });
  const lacquer = mat(0x18131a, { rough: 0.2, metal: 0.25 });
  // Полоса по изгибу: снизу обух, сверху лезвие, кончик скруглён
  const strip = (y0, w, from, to, roundTip) => {
    const s = new THREE.Shape();
    const n = 20, xk = to - roundTip;
    s.moveTo(from, y0 + curve(from));
    for (let i = 1; i <= n; i++) { const x = from + ((to - from) * i) / n; s.lineTo(x, y0 + curve(x)); }
    s.quadraticCurveTo(to + roundTip * 0.05, y0 + curve(to) + w(to) * 0.95, xk, y0 + curve(xk) + w(xk));
    for (let i = n - 1; i >= 0; i--) { const x = from + ((xk - from) * i) / n; s.lineTo(x, y0 + curve(x) + w(x)); }
    return s;
  };
  // Клинок: сталь темнее к обуху, светлая линия ребра, волна закалки у лезвия
  const span = rise + 0.08;
  const steel = paintedMaterial('katana-blade', 512, 64, (ctx, w, h) => {
    const image = ctx.createImageData(w, h);
    const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
    const back = [138, 148, 162], body = [178, 188, 200], edge = [238, 243, 247], ridge = [226, 233, 240];
    for (let px = 0; px < w; px++) {
      const u = (px + 0.5) / w, x = x0 + u * (x1 - x0);
      const wave = 0.6 + 0.06 * Math.sin(u * 95) + 0.035 * Math.sin(u * 41 + 1);
      for (let py = 0; py < h; py++) {
        const f = ((1 - (py + 0.5) / h) * span - curve(x)) / width(x);
        let c = f < 0.3 ? mix(back, body, Math.max(0, f) / 0.3) : body;
        if (Math.abs(f - 0.32) < 0.03) c = ridge;
        c = mix(c, edge, Math.min(1, Math.max(0, (f - wave) / 0.06)));
        image.data.set([c[0], c[1], c[2], 255], (py * w + px) * 4);
      }
    }
    ctx.putImageData(image, 0, 0);
  }, { rough: 0.3 });
  steel.metalness = 0.45;
  steel.transparent = false;
  steel.map.repeat.set(1 / (x1 - x0), 1 / span);
  steel.map.offset.set(-x0 / (x1 - x0), -yb / span);
  const blade = new THREE.ExtrudeGeometry(strip(yb, width, x0, x1, 0.19), { depth: 0.014, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.005, bevelSegments: 1, curveSegments: 8 });
  blade.translate(0, 0, -0.007);
  place(g, blade, steel, 0, 0, z);
  // Муфта, гарда-цуба и рукоять в ромбиках оплётки
  const mid = yb + 0.035;
  box(g, 0.05, 0.085, 0.034, gold, x0 + 0.02, mid, z, 0.008);
  cylinder(g, 0.075, 0.075, 0.022, mat(0x2a2522, { metal: 0.5, rough: 0.4 }), x0 - 0.012, mid, z, 22).rotation.z = Math.PI / 2;
  torus(g, 0.072, 0.008, gold, x0 - 0.012, mid, z).rotation.y = Math.PI / 2;
  box(g, 0.035, 0.078, 0.058, gold, x0 - 0.04, mid, z, 0.01);
  const grip = paintedMaterial('katana-grip', 512, 64, (ctx, w, h) => {
    ctx.fillStyle = '#efe9dc';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#1d2236';
    ctx.lineWidth = 13;
    for (let x = -h; x < w + h; x += 38) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + h * 0.9, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + h * 0.9, 0); ctx.lineTo(x, h); ctx.stroke();
    }
  }, { rough: 0.85 });
  grip.transparent = false;
  const handle = place(g, new RoundedBoxGeometry(0.6, 0.07, 0.052, 2, 0.022), grip, x0 - 0.36, mid, z);
  handle.rotation.z = -0.02;
  box(g, 0.045, 0.08, 0.06, lacquer, x0 - 0.68, mid - 0.006, z, 0.018);
  box(g, 0.012, 0.082, 0.062, gold, x0 - 0.655, mid - 0.005, z, 0.004);
  sphere(g, 0.02, gold, x0 - 0.36, mid, z + 0.03, 8).scale.set(2, 0.8, 0.5);
  // Ножны
  const saya = new THREE.ExtrudeGeometry(strip(ys, () => 0.08, x0 - 0.02, x1 + 0.06, 0.05), { depth: 0.026, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 3, curveSegments: 8 });
  saya.translate(0, 0, -0.013);
  place(g, saya, lacquer, 0, 0, z);
  box(g, 0.032, 0.104, 0.064, gold, x0 - 0.01, ys + curve(x0) + 0.04, z, 0.01);
  box(g, 0.08, 0.104, 0.064, gold, x1 + 0.03, ys + curve(x1 + 0.03) + 0.04, z, 0.025).rotation.z = (2 * rise) / (x1 - x0);
  for (const x of [0.1, 0.32, 0.56]) {
    flower(g, 0.032, gold, mat(0xd9443d, { rough: 0.5 }), x, ys + curve(x) + 0.04, z + 0.04, { n: 5, tiltX: Math.PI / 2 });
  }
  const knot = x0 + 0.2;
  box(g, 0.05, 0.03, 0.032, lacquer, knot, ys + curve(knot) - 0.01, z, 0.008);
  tube(g, [[knot, ys - 0.02, z + 0.01], [knot - 0.04, ys - 0.15, z + 0.02], [knot + 0.1, ys - 0.25, z + 0.03],
    [knot + 0.3, ys - 0.21, z + 0.03], [knot + 0.38, ys - 0.08, z + 0.03], [knot + 0.32, ys + curve(knot + 0.32) + 0.02, z + 0.04]],
  0.012, mat(0x6e2a5c, { rough: 0.9 }), { segments: 40, radial: 6 });
  // Стойка: две лаковые планки с рожками
  const stand = mat(0x2b1c19, { rough: 0.45 });
  for (const hx of [-0.4, 0.72]) {
    const lo = ys - 0.1, hi = yb + 0.07;
    box(g, 0.1, hi - lo, 0.05, stand, hx, (hi + lo) / 2, 0.025, 0.02);
    for (const y of [hi, lo]) box(g, 0.12, 0.03, 0.06, gold, hx, y, 0.03, 0.01);
    for (const top of [yb + curve(hx) - 0.005, ys + curve(hx) - 0.012]) {
      box(g, 0.07, 0.05, 0.25, stand, hx, top - 0.025, 0.125, 0.015);
      box(g, 0.07, 0.08, 0.04, stand, hx, top + 0.005, 0.23, 0.015);
    }
  }
}

// Лианы (по фото стримера): плеть тянется по верху и свешивается прядями
// разной длины, листья-сердечки становятся меньше к концу пряди
function ivy_vines(g, t) {
  const W = t.w - 0.14, top = t.h / 2 - 0.12;
  const random = seeded(83);
  const vine = mat(0x5a7a3a, { rough: 0.85 });
  const greens = [0x3f8f3a, 0x4fa144, 0x2f7a35, 0x5fae4c, 0x367f3c];
  const leaves = [], colors = [];
  // Кончик листа всегда отогнут от стены, а не в неё
  const leafAt = (x, y, z, size, spin) => {
    const tilt = (0.1 + random() * 0.4) * Math.sign(Math.cos(spin));
    leaves.push(pose(x, y, z + 0.02, tilt, (random() - 0.5) * 0.7, spin, size, size, size, 'YXZ'));
    colors.push(greens[Math.floor(random() * greens.length)]);
  };
  const crown = [];
  for (let i = 0; i <= 16; i++) {
    crown.push([-W / 2 + (W * i) / 16, top - 0.03 * Math.sin(i * 1.7) - 0.02 * random(), 0.05 + 0.03 * random()]);
  }
  tube(g, crown, 0.012, vine, { segments: 64, radial: 5 });
  crown.forEach(([x, y, z], i) => {
    leafAt(x, y, z + 0.01, 0.13 + random() * 0.04, (i % 2 ? 1 : -1) * (0.6 + random() * 0.8));
    leafAt(x + 0.05, y - 0.02, z + 0.02, 0.11 + random() * 0.03, Math.PI + (random() - 0.5) * 1.4);
  });
  const strands = [[-1.24, 1.25], [-1.0, 0.62], [-0.77, 1.62], [-0.5, 0.9], [-0.25, 0.5], [0.0, 1.38],
    [0.26, 0.78], [0.53, 1.68], [0.8, 1.05], [1.04, 0.56], [1.24, 1.2]];
  for (const [x0, length] of strands) {
    const sway = (random() - 0.5) * 0.2, phase = random() * 6;
    const points = [];
    for (let i = 0; i <= 10; i++) {
      const k = i / 10;
      points.push([x0 + Math.sin(phase + k * 3) * 0.04 + sway * k * k, top - 0.02 - length * k, 0.05 + 0.03 * Math.sin(phase + k * 4) + 0.02 * k]);
    }
    tube(g, points, 0.007, vine, { segments: 40, radial: 4 });
    const path = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    const count = Math.round(length / 0.085);
    for (let i = 1; i <= count; i++) {
      const p = path.getPoint(i / count), side = i % 2 ? 1 : -1;
      leafAt(p.x + side * 0.012, p.y, p.z + 0.012, 0.13 - (0.05 * i) / count + random() * 0.02, Math.PI + side * (0.55 + random() * 0.5));
    }
  }
  instanced(g, heartLeaf(), leafMat(), leaves, colors);
}

// Прямоугольник со скруглёнными углами с центром в (cx, cy); border -
// ширина рамки (дырка внутри), 0 - сплошной
function roundedFrame(w, h, r, border = 0, cx = 0, cy = 0) {
  const rect = (path, x0, y0, x1, y1, rr) => {
    path.moveTo(x0 + rr, y0);
    path.lineTo(x1 - rr, y0); path.quadraticCurveTo(x1, y0, x1, y0 + rr);
    path.lineTo(x1, y1 - rr); path.quadraticCurveTo(x1, y1, x1 - rr, y1);
    path.lineTo(x0 + rr, y1); path.quadraticCurveTo(x0, y1, x0, y1 - rr);
    path.lineTo(x0, y0 + rr); path.quadraticCurveTo(x0, y0, x0 + rr, y0);
    return path;
  };
  const shape = rect(new THREE.Shape(), cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, r);
  if (border) {
    shape.holes.push(rect(new THREE.Path(), cx - w / 2 + border, cy - h / 2 + border, cx + w / 2 - border, cy + h / 2 - border, Math.max(0.006, r - border)));
  }
  return shape;
}

// Высокое прямоугольное зеркало в тонкой латунной раме, за раму заткнута
// фотокарточка
function mirror_tall(g, t) {
  const W = t.w - 0.3, H = t.h - 0.4, border = 0.055;
  place(g, new THREE.ExtrudeGeometry(roundedFrame(W, H, 0.08, border), { depth: 0.035, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 6 }),
    mat(P.brass, { metal: 0.6, rough: 0.3 }), 0, 0, 0.012);
  const reflection = paintedMaterial('mirror-tall', 128, 448, (ctx, w, h) => {
    const base = ctx.createLinearGradient(0, 0, w * 0.6, h);
    base.addColorStop(0, '#f2f7fb');
    base.addColorStop(0.45, '#c3d6e6');
    base.addColorStop(1, '#dbe7f0');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const floor = ctx.createLinearGradient(0, h * 0.76, 0, h);
    floor.addColorStop(0, 'rgba(214, 170, 120, 0)');
    floor.addColorStop(1, 'rgba(214, 170, 120, 0.38)');
    ctx.fillStyle = floor;
    ctx.fillRect(0, h * 0.76, w, h * 0.24);
    const streak = (y, size, alpha) => {
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(0, y + w * 0.9); ctx.lineTo(w, y); ctx.lineTo(w, y + size); ctx.lineTo(0, y + w * 0.9 + size);
      ctx.fill();
    };
    streak(h * 0.1, 26, 0.55);
    streak(h * 0.1 + 40, 10, 0.42);
    streak(h * 0.52, 18, 0.3);
  }, { emissive: true, rough: 0.12 });
  reflection.emissiveIntensity = 0.3;
  reflection.metalness = 0.2;
  reflection.transparent = false;
  place(g, new THREE.PlaneGeometry(W - 2 * border + 0.02, H - 2 * border + 0.02), reflection, 0, 0, 0.03).castShadow = false;
  const photo = new THREE.Group();
  photo.position.set(W / 2 - 0.11, -H / 2 + 0.2, 0.074);
  photo.rotation.z = -0.2;
  g.add(photo);
  box(photo, 0.2, 0.24, 0.006, mat(0xfbfaf6, { rough: 0.7 }), 0, 0, 0, 0.004);
  place(photo, new THREE.PlaneGeometry(0.17, 0.16), paintedMaterial('mirror-photo', 64, 64, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#ffb38a');
    sky.addColorStop(1, '#ff7aa8');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(w * 0.6, h * 0.55, 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4f6fb8';
    ctx.fillRect(0, h * 0.68, w, h * 0.32);
  }, { rough: 0.8 }), 0, 0.025, 0.0035);
}

// Кристалл-столбик: шестигранная призма с острой верхушкой
function crystalPoint(g, x, y, z, h, r, color, tilt = 0, turn = 0) {
  const p = new THREE.Group();
  p.position.set(x, y, z);
  p.rotation.set(0, turn, tilt);
  g.add(p);
  const m = mat(color, { flat: true, rough: 0.18, emissive: color, glow: 0.22 });
  cylinder(p, r, r * 1.08, h * 0.72, m, 0, h * 0.36, 0, 6);
  cone(p, r, h * 0.28, m, 0, h * 0.86, 0, 6);
  return p;
}

// Треугольная полка с минералами (по фото стримера): тёмное дерево, внутри -
// перевёрнутый треугольник; на полочках кристаллы-столбики, шар из розового
// кварца, галька, бутылочки с камушками, друза аметиста и нефритовая сова
function crystal_shelf(g) {
  const B = 0.86, y0 = -0.82, apex = 0.84, T = 0.055, Dp = 0.24, z = 0.12, mid = 0.01;
  const wood = mat(0x4a2f22, { rough: 0.7 });
  const half = (y) => (B * (apex - y)) / (apex - y0);             // полуширина рамы на высоте y
  const inner = (y) => (half(mid) * (y - y0)) / (mid - y0);       // и внутреннего треугольника
  box(g, 2 * B, T, Dp, wood, 0, y0 + T / 2, Dp / 2, 0.012);
  for (const sx of [-1, 1]) {
    slat(g, [sx * (B - 0.035), y0 + 0.01, Dp / 2], [0, apex, Dp / 2], T * 1.15, Dp, wood);
    slat(g, [0, y0 + T, Dp / 2], [sx * half(mid), mid, Dp / 2], T, Dp - 0.01, wood);
    const y = -0.4, a = half(y), b = inner(y);
    box(g, a - b + 0.02, T, Dp - 0.01, wood, (sx * (a + b)) / 2, y, Dp / 2, 0.01);
  }
  box(g, 2 * half(mid), T, Dp - 0.01, wood, 0, mid, Dp / 2, 0.01);
  box(g, 2 * half(0.43) - 0.04, T, Dp - 0.01, wood, 0, 0.43, Dp / 2, 0.01);
  box(g, 2 * inner(-0.55) + 0.02, T, Dp - 0.01, wood, 0, -0.55, Dp / 2, 0.01);
  const floor = { bottom: y0 + T, side: -0.4 + T / 2, nook: -0.55 + T / 2, middle: mid + T / 2, top: 0.43 + T / 2 };
  // Галька и камушки в бутылочках - один общий меш
  const stones = [], stoneColors = [];
  const pebble = (x, y, r, color) => {
    stones.push(pose(x, y + r * 0.55, z, 0.3 * x, 2 * x, 0.2, r, r * 0.62, r * 0.85));
    stoneColors.push(color);
  };
  const bottle = (x, y, h, color) => {
    glass(g, new THREE.CylinderGeometry(0.042, 0.046, h, 14), x, y + h / 2, z, { color: 0xe8f6ff, opacity: 0.32 });
    cylinder(g, 0.03, 0.028, 0.045, mat(0xb68a5a, { rough: 1 }), x, y + h + 0.012, z, 10);
    for (let i = 0; i < 7; i++) {
      stones.push(pose(x + Math.cos(i * 2.4) * 0.018, y + 0.025 + i * 0.016, z + Math.sin(i * 2.4) * 0.018, i, i * 2, 0, 0.02));
      stoneColors.push(color);
    }
  };
  // Наверху - шар из розового кварца на подставке
  torus(g, 0.045, 0.012, mat(0x1d1f26), 0, floor.top + 0.012, z).rotation.x = Math.PI / 2;
  sphere(g, 0.082, mat(0xf4b8c8, { rough: 0.2, emissive: 0xf08aa8, glow: 0.18 }), 0, floor.top + 0.09, z, 24);
  // Посередине - кристаллы-столбики и бутылочка
  [[-0.25, 0.22, 0.042, 0x9fdbe8], [-0.11, 0.3, 0.048, 0x5b7fd6], [0.03, 0.33, 0.05, 0x8fd0f0], [0.16, 0.25, 0.044, 0x7fcf8f]]
    .forEach(([x, h, r, color], i) => crystalPoint(g, x, floor.middle, z, h, r, color, (i - 1.5) * 0.06, i));
  bottle(0.27, floor.middle, 0.13, 0x57b894);
  // Внизу слева - бутылочка с розовыми камушками и галька
  bottle(-0.52, floor.bottom, 0.2, 0xf09ab0);
  [[-0.68, 0.05, 0xe0773a], [-0.37, 0.055, 0x3f5fae], [-0.25, 0.045, 0x5fb37a], [-0.13, 0.04, 0xf2c14e]]
    .forEach(([x, r, color]) => pebble(x, floor.bottom, r, color));
  // Внизу справа - друза аметиста
  blob(g, 0.09, mat(0x6f6a78, { flat: true, rough: 0.9 }), 0.46, floor.bottom + 0.02, z, 1.3, 0.5, 1);
  [[0.4, 0.17, 0.035, 0.3], [0.48, 0.21, 0.04, -0.1], [0.55, 0.13, 0.03, -0.45], [0.44, 0.12, 0.028, 0.6]]
    .forEach(([x, h, r, tilt]) => crystalPoint(g, x, floor.bottom, z + (x - 0.47) * 0.4, h, r, 0x9b6bd6, tilt));
  pebble(0.22, floor.bottom, 0.05, 0xd9e4ea);
  pebble(0.7, floor.bottom, 0.042, 0x2f9e94);
  // Выше по бокам - кристалл-«аура» и бутылочка с голубыми камушками
  crystalPoint(g, -0.43, floor.side, z, 0.24, 0.045, 0xe0a8ff);
  pebble(-0.33, floor.side, 0.035, 0xffd27a);
  bottle(0.43, floor.side, 0.17, 0x5fb4ff);
  // В перевёрнутом треугольнике - нефритовая сова
  const jade = mat(0x7fa77a, { rough: 0.3 });
  sphere(g, 0.075, jade, 0, floor.nook + 0.07, z, 14).scale.set(1, 1.05, 0.9);
  sphere(g, 0.058, jade, 0, floor.nook + 0.165, z, 14);
  for (const sx of [-1, 1]) {
    cone(g, 0.022, 0.05, jade, sx * 0.035, floor.nook + 0.225, z, 4).rotation.z = -sx * 0.3;
    sphere(g, 0.02, mat(0xf3ead8), sx * 0.024, floor.nook + 0.17, z + 0.05, 8);
    sphere(g, 0.01, mat(0x1d1f26), sx * 0.024, floor.nook + 0.17, z + 0.066, 6);
  }
  cone(g, 0.012, 0.03, mat(0xd9a03a), 0, floor.nook + 0.145, z + 0.058, 4).rotation.x = Math.PI / 2;
  instanced(g, unitShape('pebble'), mat(0xffffff, { flat: true, rough: 0.35 }), stones, stoneColors);
  glow(g, 0xc9a8ff, 1.6, 0, 0, 0.2, 0.12);
}

// Полка-сетка с машинками (по фото стримера): белые ячейки, в каждой -
// игрушечная машинка: седаны, джипы, грузовики, автобус, полиция, такси, скорая
function car_shelf(g, t) {
  const W = t.w - 0.14, H = t.h - 0.22, T = 0.035, Dp = 0.27, cols = 4, rows = 4;
  const white = mat(0xf4f2ee, { rough: 0.55 });
  box(g, W, H, 0.02, mat(0xe4e0d8, { rough: 0.7 }), 0, 0, 0.01, 0.005);
  for (let i = 0; i <= rows; i++) box(g, W, T, Dp, white, 0, -H / 2 + T / 2 + (i * (H - T)) / rows, Dp / 2, 0.008);
  for (let i = 0; i <= cols; i++) box(g, T, H, Dp, white, -W / 2 + T / 2 + (i * (W - T)) / cols, 0, Dp / 2, 0.008);
  // Корпуса, стёкла и колёса всех машинок - тремя общими мешами
  const bodies = [], bodyColors = [], windows = [], wheels = [];
  const kinds = [
    ['sedan', 0xe0453a], ['suv', 0x2a2d35], ['sport', 0xf5c13a], ['bus', 0xf07f2a],
    ['truck', 0x3fae5a], ['sedan', 0x3f6fd8], ['police', 0xf4f4f4], ['suv', 0xb8bec8],
    ['sport', 0xe0453a], ['taxi', 0xf5c13a], ['suv', 0x2f8a5a], ['truck', 0x3f6fd8],
    ['van', 0xf4f4f4], ['sedan', 0x8a5ad6], ['sport', 0x2fb3a8], ['suv', 0xd9443d],
  ];
  const cellW = (W - T) / cols, cellH = (H - T) / rows;
  kinds.forEach(([kind, color], i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = -W / 2 + T / 2 + cellW * (col + 0.5), y = -H / 2 + T + (rows - 1 - row) * cellH;
    const turn = -0.25 - (i % 3) * 0.07;
    const base = pose(x, y, 0.155, 0, turn, 0);
    const part = (list, lx, ly, sx, sy, sz, rx = 0, lz = 0) => list.push(base.clone().multiply(pose(lx, ly, lz, rx, 0, 0, sx, sy, sz)));
    const shell = (lx, ly, sx, sy, c = color, sz = 0.15) => { part(bodies, lx, ly, sx, sy, sz); bodyColors.push(c); };
    let axle = 0.1, roof = 0;
    if (kind === 'bus') {
      shell(0, 0.105, 0.36, 0.13);
      part(windows, 0.01, 0.13, 0.33, 0.04, 0.153);
      axle = 0.12;
    } else if (kind === 'truck') {
      shell(0.11, 0.09, 0.12, 0.11);
      shell(-0.06, 0.105, 0.2, 0.13, 0xf4f2ee);
      part(windows, 0.125, 0.115, 0.07, 0.04, 0.152);
      axle = 0.11;
    } else if (kind === 'van') {
      shell(0, 0.105, 0.32, 0.13);
      shell(0, 0.105, 0.322, 0.026, 0xe0453a, 0.153);
      part(windows, 0.1, 0.13, 0.09, 0.045, 0.152);
    } else {
      const low = kind === 'sport', tall = kind === 'suv';
      const by = low ? 0.058 : tall ? 0.072 : 0.066, bh = low ? 0.055 : tall ? 0.085 : 0.07;
      const ch = low ? 0.04 : tall ? 0.075 : 0.06, cw = low ? 0.13 : tall ? 0.2 : 0.17, cx = low ? -0.03 : -0.02;
      shell(0, by, low ? 0.33 : 0.32, bh);
      part(windows, cx, by + bh / 2 + ch / 2 - 0.004, cw, ch, low ? 0.12 : 0.13);
      shell(cx, by + bh / 2 + ch - 0.002, cw - 0.012, 0.016, color, low ? 0.115 : 0.125);
      roof = by + bh / 2 + ch + 0.006;
    }
    const r = 0.036;
    for (const wx of [-axle, axle]) for (const wz of [-0.068, 0.068]) part(wheels, wx, r, r, 0.035, r, Math.PI / 2, wz);
    if (kind === 'police' || kind === 'taxi') {
      const car = new THREE.Group();
      car.position.set(x, y, 0.155);
      car.rotation.y = turn;
      g.add(car);
      if (kind === 'police') {
        box(car, 0.03, 0.018, 0.05, mat(0xff4a5a, { emissive: 0xff2a3a, glow: 0.9 }), -0.035, roof + 0.004, 0, 0.006);
        box(car, 0.03, 0.018, 0.05, mat(0x4a7aff, { emissive: 0x2a5aff, glow: 0.9 }), -0.005, roof + 0.004, 0, 0.006);
        box(car, 0.322, 0.016, 0.152, mat(0x2a5ad8), 0, 0.066, 0, 0.004);
      } else {
        box(car, 0.06, 0.022, 0.035, mat(0xfff4c2, { emissive: 0xffd86b, glow: 0.5 }), -0.02, roof + 0.006, 0, 0.006);
        box(car, 0.322, 0.012, 0.152, mat(0x2a2d35), 0, 0.07, 0, 0.003);
      }
    }
  });
  instanced(g, unitShape('rounded'), mat(0xffffff, { rough: 0.35, metal: 0.15 }), bodies, bodyColors);
  instanced(g, unitShape('rounded'), mat(0x2b3a55, { rough: 0.15, metal: 0.3 }), windows);
  instanced(g, unitShape('wheel'), mat(0x1f2026, { rough: 0.8 }), wheels);
}

// Оригиналы из ленбокса задают рисунок и силуэт каждой фигурки.
// Все 15 вариантов лежат в одном атласе в порядке витрины, слева направо.
let collectionFigures = null;
const collectionX = (col) => (col - 2) * 0.381;
const collectionShelfY = (row) => 0.35 - row * 0.659;
function lenivkaFigures() {
  if (!lenivkaAtlas || collectionFigures) return collectionFigures;
  lenivkaAtlas.colorSpace = THREE.SRGBColorSpace;
  lenivkaAtlas.anisotropy = 4;
  const sheet = document.createElement('canvas');
  sheet.width = lenivkaAtlas.image.width;
  sheet.height = lenivkaAtlas.image.height;
  const ctx = sheet.getContext('2d');
  ctx.drawImage(lenivkaAtlas.image, 0, 0);
  const pixels = ctx.getImageData(0, 0, sheet.width, sheet.height).data;
  const cellW = sheet.width / 5, cellH = sheet.height / 3, step = 4;
  const nx = cellW / step, ny = cellH / step;
  // Расстояние до ближайшего края: обе стороны тонких ушей, пальцев и нимбов
  // сходятся в одном контуре. У широких частей тела остаётся округлая середина.
  const width = sheet.width;
  const distance = new Float32Array(width * sheet.height);
  for (let i = 0; i < distance.length; i++) distance[i] = pixels[4 * i + 3] > 95 ? 60 : 0;
  for (let i = width; i < distance.length - 1; i++) {
    if (distance[i]) distance[i] = Math.min(distance[i], 1 + distance[i - 1], 1 + distance[i - width],
      Math.SQRT2 + distance[i - width - 1], Math.SQRT2 + distance[i - width + 1]);
  }
  for (let i = distance.length - width - 2; i > 0; i--) {
    if (distance[i]) distance[i] = Math.min(distance[i], 1 + distance[i + 1], 1 + distance[i + width],
      Math.SQRT2 + distance[i + width - 1], Math.SQRT2 + distance[i + width + 1]);
  }
  const positions = [], uvs = [], indices = [];
  for (let i = 0; i < 15; i++) {
    const col = i % 5, row = Math.floor(i / 5);
    const left = col * cellW, top = row * cellH;
    const opaque = (x, y) => x >= 0 && x < cellW && y >= 0 && y < cellH &&
      pixels[((top + y) * sheet.width + left + x) * 4 + 3] > 70;
    const vertices = new Int32Array((nx + 1) * (ny + 1)).fill(-1);
    const vertex = (gx, gy) => {
      const at = gy * (nx + 1) + gx;
      if (vertices[at] !== -1) return vertices[at];
      const x = gx * step, y = gy * step;
      const inset = distance[(top + y) * width + left + x] || 0;
      const depth = 0.038 * THREE.MathUtils.smoothstep(inset, 3, 30);
      const unit = 0.507 / cellH;
      const px = collectionX(col) + (x - cellW / 2) * unit;
      const py = collectionShelfY(row) + 0.0555 + (cellH - 2 - y) * unit;
      const u = (left + x) / sheet.width, v = 1 - (top + y) / sheet.height;
      vertices[at] = positions.length / 3;
      positions.push(px, py, 0.175 + depth, px, py, 0.175 - depth);
      uvs.push(u, v, u, v);
      return vertices[at];
    };
    for (let gy = 0; gy < ny; gy++) {
      for (let gx = 0; gx < nx; gx++) {
        let visible = false;
        for (let y = gy * step; y < (gy + 1) * step && !visible; y++) {
          for (let x = gx * step; x < (gx + 1) * step; x++) {
            if (opaque(x, y)) { visible = true; break; }
          }
        }
        if (!visible) continue;
        const a = vertex(gx, gy), b = vertex(gx + 1, gy);
        const c = vertex(gx, gy + 1), d = vertex(gx + 1, gy + 1);
        indices.push(a, c, b, b, c, d, a + 1, b + 1, c + 1, b + 1, d + 1, c + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // В рисунках уже есть свет и тени. Мягкая подсветка сохраняет детали лиц
  // даже на стене, повёрнутой от основного света комнаты.
  const material = new THREE.MeshStandardMaterial({ map: lenivkaAtlas, color: 0xc0c0c0, emissiveMap: lenivkaAtlas,
    emissive: 0x909090, alphaTest: 0.39, roughness: 0.94 });
  collectionFigures = { geometry, material };
  return collectionFigures;
}

function lenivka_collection(g, t) {
  const bases = [];
  for (let row = 0; row < 3; row++) {
    const y = collectionShelfY(row);
    box(g, t.w - 0.045, 0.057, 0.281, mat(0xc6c5d5), 0, y, 0.1405, 0.014);
    for (let col = 0; col < 5; col++) bases.push(pose(collectionX(col), y + 0.042, 0.175, 0, 0, 0, 0.115, 0.027, 0.088));
  }
  instanced(g, unitShape('wheel'), mat(0xf6f5fa, { rough: 0.52 }), bases);
  const figures = lenivkaFigures();
  if (figures) place(g, figures.geometry, figures.material, 0, 0, 0).receiveShadow = false;
}

// Подвесное растение (по фото стримера): на кованом кронштейне висит горшок
// в верёвочках-макраме, плети с листьями-сердечками свешиваются вниз
function hanging_plant(g) {
  const iron = mat(0x2b2e36, { metal: 0.4, rough: 0.5 });
  const top = 0.88, hz = 0.36, potY = 0.12;
  box(g, 0.07, 0.26, 0.03, iron, 0, top - 0.07, 0.015, 0.012);
  rod(g, [0, top, 0.02], [0, top, hz + 0.04], 0.014, iron);
  rod(g, [0, top - 0.17, 0.02], [0, top - 0.005, hz - 0.12], 0.01, iron);
  sphere(g, 0.022, iron, 0, top, hz + 0.05, 8);
  torus(g, 0.022, 0.006, iron, 0, top - 0.03, hz).rotation.y = Math.PI / 2;
  // Макраме: три верёвочки от узла обнимают горшок снизу
  const rope = mat(0xeadfc8, { rough: 1 });
  const knot = [0, top - 0.11, hz];
  rod(g, [0, top - 0.05, hz], knot, 0.008, rope, 5);
  sphere(g, 0.026, rope, ...knot, 8);
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 2 + 0.3 + (i * Math.PI * 2) / 3;
    const ox = Math.cos(a), oz = Math.sin(a);
    const rim = [ox * 0.205, potY + 0.18, hz + oz * 0.205];
    rod(g, knot, rim, 0.006, rope, 4);
    tube(g, [rim, [ox * 0.215, potY + 0.06, hz + oz * 0.215], [ox * 0.09, potY - 0.04, hz + oz * 0.09], [0, potY - 0.05, hz]], 0.006, rope, { segments: 12, radial: 4 });
  }
  sphere(g, 0.022, rope, 0, potY - 0.055, hz, 8);
  lathe(g, [[0.001, 0], [0.12, 0], [0.17, 0.05], [0.2, 0.15], [0.215, 0.2], [0.19, 0.2], [0.178, 0.17], [0.001, 0.15]], mat(P.terracotta, { rough: 0.8 }), 0, potY - 0.02, hz, 22);
  // Шапка листвы над горшком
  const leafy = [mat(0x2f7a35, { flat: true }), mat(0x3f8f3a, { flat: true })];
  blob(g, 0.17, leafy[0], 0, potY + 0.22, hz, 1.25, 0.55, 1.2, 1);
  [[0.1, 0.27, 0.06], [-0.11, 0.26, -0.02], [0.02, 0.3, -0.1], [-0.04, 0.29, 0.1]]
    .forEach(([dx, dy, dz], i) => blob(g, 0.1, leafy[i % 2], dx, potY + dy, hz + dz, 1.2, 0.8, 1.1, 1));
  // Плети: перегибаются через край горшка и свисают
  const random = seeded(17);
  const greens = [0x2f7a35, 0x3a8a3c, 0x26652d, 0x4a9a44];
  const leaves = [], colors = [];
  const stem = mat(0x4a7a36, { rough: 0.8 });
  for (let s = 0; s < 9; s++) {
    const a = (s / 9) * Math.PI * 2 + 0.4, ox = Math.cos(a), oz = Math.sin(a);
    const length = 0.45 + random() * 0.55;
    const points = [[ox * 0.19, potY + 0.2, hz + oz * 0.19], [ox * 0.25, potY + 0.12, hz + oz * 0.25], [ox * 0.27, potY - 0.05, hz + oz * 0.26]];
    for (let k = 1; k <= 4; k++) {
      points.push([ox * (0.27 + 0.02 * k) + (random() - 0.5) * 0.06, potY - 0.05 - (length * k) / 4, hz + oz * (0.26 + 0.015 * k)]);
    }
    tube(g, points, 0.006, stem, { segments: 30, radial: 4 });
    const path = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    const count = 6 + Math.round(length * 8);
    for (let i = 1; i <= count; i++) {
      const p = path.getPoint(i / count), side = i % 2 ? 1 : -1, size = 0.1 - (0.035 * i) / count;
      leaves.push(pose(p.x, p.y, p.z, -0.2 + random() * 0.4, Math.atan2(ox, oz) + (random() - 0.5) * 0.6, Math.PI + side * (0.6 + random() * 0.5), size, size, size, 'YXZ'));
      colors.push(greens[Math.floor(random() * greens.length)]);
    }
  }
  instanced(g, heartLeaf(), leafMat(), leaves, colors);
}

// Полка с мягкими игрушками: мишка с бантиком, зайка, котик и цыплёнок
function plush_shelf(g, t) {
  const W = t.w - 0.1, y0 = -0.3, z = 0.19;
  box(g, W, 0.06, 0.36, mat(C.woodLight), 0, y0 - 0.03, 0.18, 0.015);
  for (const sx of [-1, 1]) {
    const x = sx * (W / 2 - 0.25);
    box(g, 0.04, 0.22, 0.03, mat(C.metal), x, y0 - 0.16, 0.015, 0.01);
    rod(g, [x, y0 - 0.25, 0.02], [x, y0 - 0.07, 0.3], 0.013, mat(C.metal));
  }
  const fabric = (color) => mat(color, { rough: 1 });
  const dark = mat(0x2a2326, { rough: 0.35 });
  const eyes = (x, y, zz, gap) => { for (const s of [-1, 1]) sphere(g, 0.016, dark, x + s * gap, y, zz, 8); };
  // Мишка
  {
    const x = -0.64, fur = fabric(0xb8875a), light = fabric(0xecd3ad), bow = fabric(0xe35d5b);
    sphere(g, 0.135, fur, x, y0 + 0.13, z, 16).scale.set(1, 1.02, 0.85);
    sphere(g, 0.115, fur, x, y0 + 0.33, z + 0.01, 16);
    for (const s of [-1, 1]) {
      sphere(g, 0.045, fur, x + s * 0.085, y0 + 0.43, z - 0.01, 10);
      sphere(g, 0.026, light, x + s * 0.085, y0 + 0.43, z + 0.025, 8).scale.z = 0.5;
      const arm = sphere(g, 0.05, fur, x + s * 0.13, y0 + 0.15, z + 0.04, 10);
      arm.scale.set(0.9, 1.5, 0.9);
      arm.rotation.z = s * 0.5;
      sphere(g, 0.06, fur, x + s * 0.075, y0 + 0.05, z + 0.09, 10).scale.set(1, 0.9, 1.4);
      sphere(g, 0.034, light, x + s * 0.075, y0 + 0.05, z + 0.172, 8).scale.z = 0.4;
      sphere(g, 0.034, bow, x + s * 0.045, y0 + 0.235, z + 0.11, 10).scale.set(1.2, 0.8, 0.5);
    }
    sphere(g, 0.05, light, x, y0 + 0.305, z + 0.1, 12).scale.set(1.1, 0.85, 0.7);
    sphere(g, 0.018, dark, x, y0 + 0.322, z + 0.135, 8);
    eyes(x, y0 + 0.36, z + 0.11, 0.042);
    box(g, 0.05, 0.036, 0.03, bow, x, y0 + 0.235, z + 0.115, 0.012);
  }
  // Зайка
  {
    const x = -0.2, fur = fabric(0xf6eff1), pink = fabric(0xf5b3c4);
    sphere(g, 0.12, fur, x, y0 + 0.12, z, 16).scale.set(1, 1.05, 0.85);
    sphere(g, 0.1, fur, x, y0 + 0.3, z + 0.01, 16);
    for (const s of [-1, 1]) {
      const ear = sphere(g, 0.036, fur, x + s * 0.04, y0 + 0.46, z, 10);
      ear.scale.set(1, 3, 0.6);
      ear.rotation.z = -s * 0.15;
      const inside = sphere(g, 0.02, pink, x + s * 0.042, y0 + 0.46, z + 0.018, 8);
      inside.scale.set(1, 3.6, 0.4);
      inside.rotation.z = -s * 0.15;
      sphere(g, 0.045, fur, x + s * 0.11, y0 + 0.14, z + 0.05, 10).scale.set(0.9, 1.4, 0.9);
      sphere(g, 0.05, fur, x + s * 0.065, y0 + 0.04, z + 0.09, 10).scale.set(1, 0.8, 1.4);
      sphere(g, 0.022, pink, x + s * 0.06, y0 + 0.27, z + 0.09, 8).scale.set(1.3, 0.8, 0.4);
    }
    sphere(g, 0.016, pink, x, y0 + 0.29, z + 0.112, 8);
    eyes(x, y0 + 0.32, z + 0.095, 0.036);
  }
  // Котик
  {
    const x = 0.24, fur = fabric(0x9aa3b0), light = fabric(0xf1efe9);
    sphere(g, 0.125, fur, x, y0 + 0.125, z, 16).scale.set(1, 1.05, 0.85);
    sphere(g, 0.105, fur, x, y0 + 0.31, z + 0.01, 16).scale.set(1.08, 0.95, 1);
    for (const s of [-1, 1]) {
      cone(g, 0.042, 0.085, fur, x + s * 0.065, y0 + 0.41, z, 4).rotation.set(0, Math.PI / 4, -s * 0.3, 'ZYX');
      sphere(g, 0.045, fur, x + s * 0.06, y0 + 0.04, z + 0.09, 10).scale.set(1, 0.8, 1.4);
    }
    sphere(g, 0.045, light, x, y0 + 0.285, z + 0.085, 12).scale.set(1.3, 0.8, 0.7);
    sphere(g, 0.014, fabric(0xf08aa0), x, y0 + 0.302, z + 0.115, 8);
    eyes(x, y0 + 0.33, z + 0.1, 0.04);
    torus(g, 0.09, 0.022, fur, x + 0.12, y0 + 0.12, z - 0.03, Math.PI * 1.1).rotation.set(0, -0.4, -0.6);
  }
  // Цыплёнок
  {
    const x = 0.66, down = fabric(0xffd84a), orange = mat(0xf59a2a, { rough: 0.6 });
    sphere(g, 0.135, down, x, y0 + 0.13, z, 16).scale.set(1, 0.98, 0.9);
    sphere(g, 0.095, down, x, y0 + 0.3, z + 0.01, 16);
    for (const s of [-1, 1]) {
      const wing = sphere(g, 0.06, down, x + s * 0.13, y0 + 0.15, z + 0.01, 10);
      wing.scale.set(0.5, 1.1, 0.9);
      wing.rotation.z = s * 0.4;
      box(g, 0.05, 0.02, 0.08, orange, x + s * 0.05, y0 + 0.01, z + 0.1, 0.008);
      sphere(g, 0.02, fabric(0xffb3a0), x + s * 0.065, y0 + 0.28, z + 0.075, 8).scale.set(1.2, 0.8, 0.4);
    }
    cone(g, 0.026, 0.06, orange, x, y0 + 0.29, z + 0.11, 8).rotation.x = Math.PI / 2;
    eyes(x, y0 + 0.33, z + 0.09, 0.04);
    for (let i = 0; i < 3; i++) sphere(g, 0.02, down, x - 0.02 + i * 0.02, y0 + 0.39 + (i % 2) * 0.02, z, 8).scale.y = 1.6;
  }
}

// Большой интерьерный веер (по фото стримера): розовая бумага в складку,
// ветка сакуры, столбики иероглифов и красная печать; бамбуковые спицы
// сходятся к заклёпке, внизу - кисточка
function wall_fan(g) {
  const R1 = 1.58, R0 = 0.5, A = 1.25, N = 24, pivot = -0.78;
  // Бумага: складки-гармошка, рисунок наложен ровно, как видно спереди
  const positions = [], uvs = [];
  const vertex = (i, r) => {
    const a = -A + (A * i) / N, x = Math.sin(a) * r, y = Math.cos(a) * r;
    positions.push(x, pivot + y, 0.03 + (i % 2) * 0.05 * (r / R1));
    uvs.push(x / (2 * R1) + 0.5, y / R1);
  };
  for (let i = 0; i < 2 * N; i++) {
    // Вершины у граней не общие - грани плоские, складки видно
    vertex(i, R0); vertex(i + 1, R0); vertex(i, R1);
    vertex(i, R1); vertex(i + 1, R0); vertex(i + 1, R1);
  }
  const paper = new THREE.BufferGeometry();
  paper.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  paper.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  paper.computeVertexNormals();
  const art = paintedMaterial('wall-fan', 1024, 512, (ctx, w, h) => {
    const cx = w / 2, cy = h, R = h;
    const tint = ctx.createRadialGradient(cx, cy, R * 0.3, cx, cy, R);
    tint.addColorStop(0, '#efb3bc');
    tint.addColorStop(1, '#fbe0e0');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = 20;
    ctx.strokeStyle = '#c95468';
    ctx.beginPath(); ctx.arc(cx, cy, R - 10, Math.PI, 2 * Math.PI); ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#e9b949';
    ctx.beginPath(); ctx.arc(cx, cy, R - 24, Math.PI, 2 * Math.PI); ctx.stroke();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#c95468';
    ctx.beginPath(); ctx.arc(cx, cy, (R * R0) / R1 + 6, Math.PI, 2 * Math.PI); ctx.stroke();
    // Ветка сакуры
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#3b2a28';
    const branch = (points, width) => {
      for (let i = 1; i < points.length; i++) {
        ctx.lineWidth = Math.max(2, width * (1 - (i - 1) / points.length));
        ctx.beginPath(); ctx.moveTo(...points[i - 1]); ctx.lineTo(...points[i]); ctx.stroke();
      }
    };
    branch([[140, 430], [205, 352], [280, 292], [345, 258], [425, 212], [520, 176], [600, 128], [690, 98], [760, 84]], 26);
    branch([[280, 292], [300, 215], [348, 152], [380, 104]], 14);
    branch([[425, 212], [468, 150], [498, 92]], 11);
    branch([[520, 176], [585, 205], [652, 222], [722, 206]], 12);
    branch([[600, 128], [638, 72], [660, 40]], 9);
    branch([[205, 352], [170, 290], [160, 236]], 10);
    branch([[345, 258], [390, 300], [450, 318]], 9);
    // Цветы: пять лепестков, тёмная серединка, жёлтые тычинки
    const random = seeded(91);
    const petals = ['#d8344a', '#e85d72', '#f28b9c', '#c42a3e'];
    const blossom = (x, y, s) => {
      ctx.fillStyle = petals[Math.floor(random() * petals.length)];
      const turn = random() * 6;
      for (let i = 0; i < 5; i++) {
        const a = turn + (i * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.ellipse(x + Math.cos(a) * s * 0.55, y + Math.sin(a) * s * 0.55, s * 0.52, s * 0.4, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#7a1f2c';
      ctx.beginPath(); ctx.arc(x, y, s * 0.24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f6d36b';
      for (let i = 0; i < 5; i++) {
        const a = turn + 0.6 + (i * Math.PI * 2) / 5;
        ctx.beginPath(); ctx.arc(x + Math.cos(a) * s * 0.32, y + Math.sin(a) * s * 0.32, 1.8, 0, Math.PI * 2); ctx.fill();
      }
    };
    const spots = [[300, 215], [348, 152], [380, 104], [468, 150], [498, 92], [585, 205], [652, 222], [722, 206], [638, 72], [660, 40],
      [170, 290], [160, 236], [390, 300], [450, 318], [520, 176], [425, 212], [690, 98], [760, 84], [280, 292], [600, 128]];
    for (const [x, y] of spots) {
      const count = 2 + Math.floor(random() * 3);
      for (let i = 0; i < count; i++) blossom(x + (random() - 0.5) * 50, y + (random() - 0.5) * 40, 11 + random() * 9);
    }
    ctx.fillStyle = '#a3243a';
    for (let i = 0; i < 26; i++) {
      const [x, y] = spots[Math.floor(random() * spots.length)];
      ctx.beginPath(); ctx.arc(x + (random() - 0.5) * 70, y + (random() - 0.5) * 50, 3 + random() * 3, 0, Math.PI * 2); ctx.fill();
    }
    // Иероглифы в два столбика и печать
    ctx.fillStyle = '#2a2023';
    ctx.font = "600 40px 'Yu Mincho', 'MS Mincho', 'SimSun', 'Microsoft YaHei', 'Yu Gothic', serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    [...'花鳥風月'].forEach((c, i) => ctx.fillText(c, 812, 190 + i * 46));
    [...'春眠暁'].forEach((c, i) => ctx.fillText(c, 760, 214 + i * 46));
    ctx.fillStyle = '#c8283c';
    roundRect(ctx, 742, 352, 36, 36, 5);
    ctx.fill();
    ctx.strokeStyle = '#fbe0e0';
    ctx.lineWidth = 3;
    ctx.strokeRect(749, 359, 22, 22);
    ctx.beginPath(); ctx.moveTo(760, 359); ctx.lineTo(760, 381); ctx.moveTo(749, 370); ctx.lineTo(771, 370); ctx.stroke();
  }, { rough: 0.9 });
  art.side = THREE.DoubleSide;
  art.transparent = false;
  place(g, paper, art, 0, 0, 0);
  // Спицы сходятся к заклёпке, крайние - толще и темнее
  const sticks = [];
  for (let i = 0; i <= 16; i++) {
    const a = -A + (2 * A * i) / 16, rc = (R0 + 0.02) / 2;
    sticks.push(pose(Math.sin(a) * rc, pivot + Math.cos(a) * rc, 0.02 + i * 0.0012, 0, 0, -a, 0.034, R0 + 0.06, 0.012));
  }
  instanced(g, unitShape('box'), mat(0xdcbf8f, { rough: 0.6 }), sticks);
  const lacquer = mat(0x7a3326, { rough: 0.4 });
  for (const s of [-1, 1]) {
    const a = s * A;
    slat(g, [Math.sin(a) * -0.02, pivot - Math.cos(a) * 0.02, 0.1], [Math.sin(a) * (R1 + 0.02), pivot + Math.cos(a) * (R1 + 0.02), 0.1], 0.05, 0.022, lacquer);
  }
  cylinder(g, 0.04, 0.04, 0.05, mat(P.brass, { metal: 0.6, rough: 0.3 }), 0, pivot, 0.1, 16).rotation.x = Math.PI / 2;
  const red = mat(0xc8283c, { rough: 0.9 });
  rod(g, [0, pivot - 0.03, 0.1], [0.02, pivot - 0.16, 0.11], 0.006, red, 4);
  sphere(g, 0.026, red, 0.02, pivot - 0.17, 0.11, 10);
  cone(g, 0.04, 0.12, red, 0.02, pivot - 0.25, 0.11, 10);
}

// Виниловая пластинка на полочке: конверт с закатом в стиле синтвейв и
// пластинка, наполовину вынутая из него
function vinyl_wall(g) {
  const wood = mat(C.woodLight);
  box(g, 0.96, 0.035, 0.13, wood, 0, -0.41, 0.065, 0.01);
  box(g, 0.96, 0.06, 0.016, wood, 0, -0.38, 0.125, 0.006);
  for (const sx of [-1, 1]) box(g, 0.03, 0.1, 0.03, mat(C.metal), sx * 0.36, -0.46, 0.015, 0.008);
  const sleeve = new THREE.Group();
  sleeve.position.set(-0.13, -0.06, 0.055);
  sleeve.rotation.x = -0.09;
  g.add(sleeve);
  box(sleeve, 0.64, 0.64, 0.016, mat(0x2a1d4a), 0, 0, 0, 0.006);
  place(sleeve, new THREE.PlaneGeometry(0.62, 0.62), paintedMaterial('vinyl-sleeve', 256, 256, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.78);
    sky.addColorStop(0, '#1d1145');
    sky.addColorStop(0.6, '#7a2a7f');
    sky.addColorStop(1, '#ff7a59');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    const random = seeded(3);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    for (let i = 0; i < 22; i++) ctx.fillRect(random() * w, random() * h * 0.4, 2, 2);
    const sun = ctx.createLinearGradient(0, 70, 0, 200);
    sun.addColorStop(0, '#ffe066');
    sun.addColorStop(1, '#ff5f8f');
    ctx.fillStyle = sun;
    ctx.beginPath(); ctx.arc(128, 150, 66, Math.PI, 0); ctx.lineTo(194, 200); ctx.lineTo(62, 200); ctx.fill();
    ctx.fillStyle = '#7a2a7f';
    for (let i = 0; i < 5; i++) ctx.fillRect(56, 156 + i * 9, 144, 2 + i * 1.3);
    ctx.fillStyle = '#1d1145';
    ctx.fillRect(0, 200, w, h - 200);
    ctx.strokeStyle = 'rgba(255, 95, 210, 0.9)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 5; i++) { const y = 204 + i * i * 2.6; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    for (let i = -6; i <= 6; i++) { ctx.beginPath(); ctx.moveTo(128 + i * 8, 200); ctx.lineTo(128 + i * 40, h); ctx.stroke(); }
  }, { rough: 0.6 }), 0, 0, 0.0085);
  const record = new THREE.Group();
  record.position.set(0.17, -0.09, 0.085);
  record.rotation.x = -0.09;
  g.add(record);
  cylinder(record, 0.29, 0.29, 0.012, mat(0x141418, { rough: 0.35 }), 0, 0, 0, 48).rotation.x = Math.PI / 2;
  place(record, new THREE.CircleGeometry(0.288, 48), paintedMaterial('vinyl-wall', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#16161b';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let r = 40; r < 124; r += 4) { ctx.beginPath(); ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    for (const a of [0.7, 0.7 + Math.PI]) {
      ctx.beginPath(); ctx.moveTo(w / 2, h / 2); ctx.arc(w / 2, h / 2, 124, a - 0.25, a + 0.25); ctx.fill();
    }
    ctx.fillStyle = '#ff5fae';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 36, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3ff0de';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 36, 0, Math.PI / 2); ctx.lineTo(w / 2, h / 2); ctx.fill();
    ctx.fillStyle = '#0b0b0e';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 4, 0, Math.PI * 2); ctx.fill();
  }, { rough: 0.3 }), 0, 0, 0.0065);
}

// Мудборд (по фото стримера): золотая проволочная сетка, на зажимах -
// полароиды и карточки, стикеры, два горшочка с суккулентами
function moodboard(g) {
  const W = 1.66, H = 1.6, z = 0.035;
  const wire = mat(0xd9ae55, { metal: 0.7, rough: 0.3 });
  for (const s of [-1, 1]) {
    rod(g, [-W / 2, (s * H) / 2, z], [W / 2, (s * H) / 2, z], 0.012, wire, 6);
    rod(g, [(s * W) / 2, -H / 2, z], [(s * W) / 2, H / 2, z], 0.012, wire, 6);
    torus(g, 0.035, 0.007, wire, (s * W) / 2, H / 2 + 0.04, z);
    sphere(g, 0.016, mat(0x9aa1ad, { metal: 0.6 }), (s * W) / 2, H / 2 + 0.07, 0.01, 8);
  }
  for (let i = 1; i < 6; i++) {
    rod(g, [-W / 2 + (i * W) / 6, -H / 2, z], [-W / 2 + (i * W) / 6, H / 2, z], 0.006, wire, 5);
    rod(g, [-W / 2, -H / 2 + (i * H) / 6, z], [W / 2, -H / 2 + (i * H) / 6, z], 0.006, wire, 5);
  }
  // Карточка с картинкой; clip - чёрный зажим сверху
  const card = (x, y, w, h, color, turn, art = null, clip = true) => {
    const c = new THREE.Group();
    c.position.set(x, y, z + 0.022);
    c.rotation.z = turn;
    g.add(c);
    box(c, w, h, 0.006, mat(color, { rough: 0.85 }), 0, 0, 0, 0.003);
    if (art) place(c, new THREE.PlaneGeometry(art[1], art[2]), art[0], 0, art[3], 0.0038);
    if (clip) {
      box(c, 0.07, 0.04, 0.024, mat(0x1d1f26, { rough: 0.4 }), 0, h / 2 - 0.01, 0.012, 0.006);
      for (const sx of [-1, 1]) rod(c, [sx * 0.02, h / 2 + 0.01, 0.022], [sx * 0.02, h / 2 + 0.05, 0.004], 0.004, mat(0xc9ced6, { metal: 0.8 }), 4);
    }
    return c;
  };
  const photo = (key, draw) => paintedMaterial(key, 96, 88, draw, { rough: 0.8 });
  card(-0.42, 0.26, 0.28, 0.33, 0xfbfaf6, 0.05, [photo('mood-photo-1', (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#8fc8f0');
    sky.addColorStop(1, '#d9f0ff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(w * 0.75, h * 0.28, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#7fbf7a';
    ctx.beginPath(); ctx.moveTo(0, h); ctx.quadraticCurveTo(w * 0.3, h * 0.42, w * 0.62, h * 0.74); ctx.quadraticCurveTo(w * 0.82, h * 0.58, w, h * 0.68); ctx.lineTo(w, h); ctx.fill();
    ctx.fillStyle = '#e35d5b';
    ctx.fillRect(w * 0.26, h * 0.6, 14, 12);
    ctx.beginPath(); ctx.moveTo(w * 0.26 - 3, h * 0.6); ctx.lineTo(w * 0.26 + 7, h * 0.6 - 9); ctx.lineTo(w * 0.26 + 17, h * 0.6); ctx.fill();
  }), 0.24, 0.22, 0.03]);
  card(0.48, 0.42, 0.26, 0.31, 0xfbfaf6, -0.06, [photo('mood-photo-2', (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#ffb37a');
    sky.addColorStop(1, '#ff7a9a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(w * 0.45, h * 0.58, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#5a7fd0';
    ctx.fillRect(0, h * 0.62, w, h * 0.38);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    for (let i = 0; i < 5; i++) ctx.fillRect(10 + i * 17, h * 0.72 + (i % 2) * 8, 10, 2);
  }), 0.22, 0.2, 0.03]);
  card(-0.5, -0.4, 0.34, 0.46, 0xfbf6ea, -0.03, [paintedMaterial('mood-list', 128, 176, (ctx, w) => {
    ctx.fillStyle = '#fbf6ea';
    ctx.fillRect(0, 0, w, 176);
    ctx.fillStyle = '#3d4252';
    ctx.strokeStyle = '#3d4252';
    ctx.font = "700 20px 'Segoe Print', 'Comic Sans MS', cursive";
    ctx.textAlign = 'center';
    ctx.fillText('ПЛАНЫ', w / 2, 34);
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const y = 58 + i * 19;
      ctx.strokeRect(14, y - 8, 9, 9);
      if (i < 3) { ctx.beginPath(); ctx.moveTo(15, y - 4); ctx.lineTo(18, y); ctx.lineTo(25, y - 11); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(30, y - 2); ctx.lineTo(30 + 46 + ((i * 37) % 40), y - 2); ctx.stroke();
    }
  }, { rough: 0.9 }), 0.32, 0.44, 0]);
  card(0.06, -0.38, 0.36, 0.48, 0xf7c9d6, 0.04, [paintedMaterial('mood-dream', 128, 170, (ctx, w, h) => {
    ctx.fillStyle = '#f7c9d6';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#3d2a35';
    ctx.textAlign = 'center';
    ctx.font = "800 25px 'Georgia', 'Times New Roman', serif";
    ctx.fillText('МЕЧТАЙ', w / 2, 62);
    ctx.font = "italic 16px 'Georgia', 'Times New Roman', serif";
    ctx.fillText('и делай', w / 2, 88);
    drawHeart(ctx, w / 2, 126, 34, '#e0718f');
  }, { rough: 0.9 }), 0.34, 0.46, 0]);
  // Стикеры
  for (const [x, y, color, turn] of [[0.02, 0.58, 0xf7a8c4, 0.1], [0.12, 0.2, 0xf6e27a, -0.08], [-0.12, 0.42, 0xf9c39b, 0.06],
    [0.62, -0.02, 0xa8e6cf, -0.05], [0.55, -0.62, 0xf6e27a, 0.08], [-0.08, 0.04, 0xd0b8f0, 0.12]]) {
    card(x, y, 0.15, 0.15, color, turn, null, false);
  }
  heart(g, 0.12, mat(0xe85d72, { rough: 0.6 }), 0.7, -0.3, z + 0.03);
  // Горшочки с суккулентами висят на сетке
  for (const [x, y] of [[-0.62, 0.6], [0.32, 0.0]]) {
    for (const sx of [-1, 1]) rod(g, [x + sx * 0.06, y + 0.06, z + 0.08], [x, y + 0.2, z + 0.008], 0.004, wire, 4);
    cylinder(g, 0.07, 0.055, 0.12, mat(0xf4f2ee, { rough: 0.5 }), x, y, z + 0.08, 16);
    blob(g, 0.06, mat(0x6fae7a, { flat: true }), x - 0.03, y + 0.08, z + 0.08, 1, 0.8, 1);
    blob(g, 0.05, mat(0x8cc59a, { flat: true }), x + 0.035, y + 0.09, z + 0.09, 1, 1, 1);
    blob(g, 0.04, mat(0x5a9a6a, { flat: true }), x, y + 0.11, z + 0.06, 1, 1.2, 1);
  }
}

// Грань кубика: группа, у которой +z смотрит наружу из центра грани
const CUBE_FACES = [[0, 0], [0, Math.PI / 2], [0, Math.PI], [0, -Math.PI / 2], [-Math.PI / 2, 0]];
function cubeFace(g, rx, ry, y0) {
  const face = new THREE.Group();
  face.position.set(0, y0, 0);
  face.rotation.set(rx, ry, 0, 'YXZ');
  face.updateMatrix();
  g.add(face);
  return face;
}

// Кубик-компаньон (отсылка к Portal): белые угловые блоки, серые желобки
// между ними, на каждой грани - круглая панель с розовым сердечком и
// розовые полоски
function companion_cube(g) {
  const S = 0.8, c = 0.3, y0 = S / 2;
  const shell = mat(0xe7eaee, { rough: 0.42 });
  box(g, S - 0.05, S - 0.05, S - 0.05, mat(0x7d858f, { rough: 0.5, metal: 0.25 }), 0, y0, 0, 0.02);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    box(g, c, c, c, shell, sx * (S / 2 - c / 2), y0 + sy * (S / 2 - c / 2), sz * (S / 2 - c / 2), 0.05);
  }
  const ring = mat(0xb4bbc4, { rough: 0.45, metal: 0.2 });
  const plate = mat(0xf2f3f5, { rough: 0.35 });
  const pink = mat(0xf58fbd, { rough: 0.35, emissive: 0xff5fa8, glow: 0.25 });
  const stripes = [];
  for (const [rx, ry] of CUBE_FACES) {
    const face = cubeFace(g, rx, ry, y0);
    cylinder(face, 0.14, 0.14, 0.03, ring, 0, 0, S / 2 - 0.004, 32).rotation.x = Math.PI / 2;
    cylinder(face, 0.112, 0.112, 0.034, plate, 0, 0, S / 2 - 0.002, 32).rotation.x = Math.PI / 2;
    heart(face, 0.13, pink, 0, -0.005, S / 2 + 0.018);
    const along = (0.14 + S / 2) / 2, length = S / 2 - 0.15;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      stripes.push(face.matrix.clone().multiply(pose(dx * along, dy * along, S / 2 - 0.023, 0, 0, 0, dx ? length : 0.014, dy ? length : 0.014, 0.006)));
    }
  }
  instanced(g, unitShape('box'), mat(0xff8cc6, { emissive: 0xff5fa8, glow: 0.9, rough: 0.4 }), stripes).castShadow = false;
}

// Большой дорожный конус (отсылка к Yakuza): оранжевый, на квадратном
// основании
function traffic_cone(g) {
  const orange = mat(0xf26a1f, { rough: 0.55 });
  const deep = mat(0xd4501a, { rough: 0.7 });
  box(g, 0.84, 0.07, 0.84, deep, 0, 0.035, 0, 0.05);
  box(g, 0.7, 0.03, 0.7, orange, 0, 0.08, 0, 0.02);
  cylinder(g, 0.33, 0.35, 0.06, deep, 0, 0.11, 0, 28);
  cylinder(g, 0.065, 0.31, 1.38, orange, 0, 0.83, 0, 28);
  cylinder(g, 0.312, 0.318, 0.05, deep, 0, 0.165, 0, 28);
  sphere(g, 0.066, orange, 0, 1.52, 0, 16);
}

// Блок со знаком вопроса (отсылка к Super Mario): жёлтый кубик с заклёпками
// по углам граней, на боках - выпуклые белые «?»
let questionGeometry = null;
function makeQuestion() {
  // Средняя линия знака: дуга крючка, изгиб к середине и ножка;
  // контур - она же, раздвинутая на полширины в обе стороны
  const hw = 0.085, line = [];
  for (let i = 0; i <= 20; i++) {
    const a = ((170 - 10 * i) * Math.PI) / 180;
    line.push([Math.cos(a) * 0.21, 0.66 + Math.sin(a) * 0.21]);
  }
  const p0 = line[20], p1 = [p0[0] - 0.06, p0[1] - 0.104], p2 = [0, 0.44], p3 = [0, 0.34];
  for (let i = 1; i <= 8; i++) {
    const t = i / 8, u = 1 - t;
    line.push([0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]));
  }
  line.push([0, 0.26]);
  const left = [], right = [];
  line.forEach((p, i) => {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
    left.push(new THREE.Vector2(p[0] + nx * hw, p[1] + ny * hw));
    right.push(new THREE.Vector2(p[0] - nx * hw, p[1] - ny * hw));
  });
  const geometry = new THREE.ExtrudeGeometry([new THREE.Shape([...left, ...right.reverse()]), roundedFrame(0.17, 0.15, 0.04, 0, 0, 0.135)],
    { depth: 0.05, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.025, bevelSegments: 3, curveSegments: 6 });
  geometry.translate(0, -0.508, -0.025);
  geometry.scale(0.62, 0.62, 0.62);
  return geometry;
}

function question_block(g) {
  questionGeometry ??= makeQuestion();
  const S = 0.8, y0 = S / 2;
  box(g, S, S, S, mat(0xf6b91d, { rough: 0.38, metal: 0.05 }), 0, y0, 0, 0.07);
  const white = mat(0xfcfcf8, { rough: 0.3 });
  const rivets = [];
  for (const [rx, ry] of CUBE_FACES) {
    const face = cubeFace(g, rx, ry, y0);
    if (!rx) place(face, questionGeometry, white, 0, 0, S / 2 + 0.012);
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      rivets.push(face.matrix.clone().multiply(pose(sx * 0.29, sy * 0.29, S / 2 - 0.004, 0, 0, 0, 0.032, 0.032, 0.016)));
    }
  }
  instanced(g, unitShape('ball'), mat(0x8f5a10, { rough: 0.5 }), rivets);
}

// Статуэтка Джунимо (отсылка к Stardew Valley): круглый зелёный дух леса с
// росточком на макушке, румяными щёчками и ручками-пеньками - на деревянной
// подставке с травкой
function junimo(g) {
  cylinder(g, 0.3, 0.33, 0.07, mat(C.woodLight), 0, 0.035, 0, 28);
  cylinder(g, 0.31, 0.31, 0.014, mat(0x8fbf5a, { rough: 1 }), 0, 0.077, 0, 28);
  const green = mat(0x74bd3f, { rough: 0.5 }), light = mat(0xb2df6a, { rough: 0.5 }), dark = mat(0x4f8a2e, { rough: 0.6 });
  const by = 0.4, R = 0.28;
  const body = sphere(g, R, green, 0, by, 0, 28);
  body.scale.set(1.04, 0.96, 0.96);
  place(g, new THREE.SphereGeometry(R + 0.003, 28, 10, 0, Math.PI * 2, 0, 0.78), light, 0, by, 0).scale.copy(body.scale);
  // Росток: стебелёк завивается колечком, сверху - листик
  tube(g, [[0, by + R * 0.9, 0], [0, by + 0.31, 0.01], [0.04, by + 0.37, 0.02], [0.09, by + 0.37, 0.02], [0.1, by + 0.33, 0.02], [0.07, by + 0.31, 0.02]],
    0.014, dark, { segments: 24, radial: 6 });
  blob(g, 0.045, mat(0x8fd64a, { flat: true }), -0.01, by + 0.4, 0, 1.4, 0.55, 0.9).rotation.z = 0.5;
  for (const s of [-1, 1]) {
    sphere(g, 0.034, mat(0x1d1f26, { rough: 0.3 }), s * 0.085, by - 0.005, 0.25, 12).scale.set(0.85, 1.3, 0.55);
    sphere(g, 0.01, mat(0xffffff, { rough: 0.3 }), s * 0.085 + 0.01, by + 0.02, 0.268, 6);
    sphere(g, 0.038, mat(0xf6a5a5, { rough: 0.6 }), s * 0.155, by - 0.065, 0.212, 10).scale.set(1.2, 0.7, 0.45);
    const arm = sphere(g, 0.05, green, s * 0.29, by - 0.03, 0.02, 12);
    arm.scale.set(1.7, 0.8, 0.8);
    arm.rotation.z = -s * 0.35;
    sphere(g, 0.06, dark, s * 0.1, 0.11, 0.05, 12).scale.set(1, 0.55, 1.35);
  }
}

// Мягкий пуфик-тетрис: фигурка «L» из четырёх подушек-кубиков. На каждой
// открытой стороне - выпуклый квадратик, как у блоков в игре, спереди и
// сзади - пуговки. На нижний кубик можно сесть
function tetris_pouf(g) {
  const b = 0.46;
  const fabric = mat(0xf6c52a, { rough: 1 }), panel = mat(0xffdb5c, { rough: 1 }), button = mat(0xd39a12, { rough: 0.8 });
  const cells = [[-0.5, 0], [-0.5, 1], [-0.5, 2], [0.5, 0]];
  const filled = new Set(cells.map(([cx, row]) => `${cx}|${row}`));
  for (const [cx, row] of cells) {
    const x = cx * b, y = b / 2 + row * b, k = b / 2 - 0.004, inset = b - 0.13;
    box(g, b - 0.012, b - 0.012, b - 0.012, fabric, x, y, 0, 0.1);
    for (const [dx, dy, dz] of [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0]]) {
      if (!dz && filled.has(`${cx + dx}|${row + dy}`)) continue;
      box(g, dx ? 0.024 : inset, dy ? 0.024 : inset, dz ? 0.024 : inset, panel, x + dx * k, y + dy * k, dz * k, 0.035);
      if (dz) cylinder(g, 0.022, 0.022, 0.02, button, x, y, dz * (b / 2 + 0.012), 10).rotation.x = Math.PI / 2;
    }
  }
}

// Пиксельная текстура по строкам: каждая буква - цвет из palette, пиксели
// без сглаживания, как в Minecraft
function pixelMaterial(key, rows, palette, emissive = 0) {
  if (!painted.has(key)) {
    const canvas = document.createElement('canvas');
    canvas.width = rows[0].length;
    canvas.height = rows.length;
    const ctx = canvas.getContext('2d');
    rows.forEach((row, y) => [...row].forEach((c, x) => { ctx.fillStyle = palette[c]; ctx.fillRect(x, y, 1, 1); }));
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.9 });
    if (emissive) {
      material.emissiveMap = texture;
      material.emissive = new THREE.Color(0xffffff);
      material.emissiveIntensity = emissive;
    }
    painted.set(key, material);
  }
  return painted.get(key);
}

// Факел (отсылка к Minecraft): палочка 2 × 10 пикселей наклонена от стены,
// верхушка горит, над ней - пиксельный огонёк и дымок
function mc_torch(g) {
  const p = 0.08, lean = 0.4, foot = [0, -0.45, 0.085];
  const torch = new THREE.Group();
  torch.position.set(...foot);
  torch.rotation.x = lean;
  g.add(torch);
  const block = (material, h, y) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(2 * p, h, 2 * p), material);
    m.position.y = y;
    m.castShadow = m.receiveShadow = true;
    torch.add(m);
  };
  block(pixelMaterial('mc-torch-stick', ['ab', 'ba', 'bc', 'ab', 'ba', 'cb', 'bc', 'cb'], { a: '#a07c48', b: '#7c5a2f', c: '#56391c' }), 8 * p, 4 * p);
  block(pixelMaterial('mc-torch-head', ['yw', 'oy'], { y: '#ffd84a', w: '#fffbd0', o: '#ff9a1f' }, 1.4), 2 * p, 9 * p);
  // Огонёк и дымок поднимаются прямо вверх от верхушки
  const tip = [0, foot[1] + 10 * p * Math.cos(lean), foot[2] + 10 * p * Math.sin(lean)];
  for (const [x, y, z, s, color] of [[0, 0.02, 0, 1, 0xffe066], [0.035, 0.07, 0.01, 0.8, 0xffa531], [-0.03, 0.11, -0.01, 0.7, 0xffcf40], [0.015, 0.16, 0, 0.55, 0xff7a1a]]) {
    place(g, roundedBox(p * s, p * s, p * s, 0), mat(color, { emissive: color, glow: 1.6 }), tip[0] + x, tip[1] + y, tip[2] + z).castShadow = false;
  }
  const smoke = new THREE.MeshStandardMaterial({ color: 0x9a9aa2, transparent: true, opacity: 0.55, roughness: 1 });
  for (const [x, y, s] of [[0.02, 0.22, 0.6], [-0.015, 0.28, 0.5]]) place(g, roundedBox(p * s, p * s, p * s, 0), smoke, tip[0] + x, tip[1] + y, tip[2]).castShadow = false;
  glow(g, 0xffb347, 1.3, tip[0], tip[1] + 0.02, tip[2], 0.6);
  lightPool(g, 0xff9a3c, 2.1, 0, tip[1] - 0.12, 0.012, 0.3, 0);
}

// Маска Лешего (отсылка к Inscryption): резное деревянное лицо с круглыми
// светящимися глазами и завитками на лбу, вокруг - косматая грива из
// корней и мха, на макушке - ветки, в гриве застряли осенние листья
function leshy_mask(g) {
  const cy = 0.12, z = 0.13, rx = 0.264, ry = 0.372, rz = 0.135;
  const random = seeded(37);
  // Грива: острые пряди во все стороны, вниз - длинная борода
  const hair = [], hairColors = [];
  const browns = [0x2e2118, 0x3d2b1d, 0x4b3a22, 0x52582a, 0x3a3020];
  const strand = (a, extra, depth, width) => {
    const down = Math.max(0, -Math.sin(a));
    const dx = Math.cos(a), dy = Math.sin(a) - 0.6 * down * down;
    const l = Math.hypot(dx, dy), ux = dx / l, uy = dy / l;
    const length = extra + 0.12;
    const bx = Math.cos(a) * rx * 0.8, by = cy + Math.sin(a) * ry * 0.8;
    hair.push(pose(bx + (ux * length) / 2, by + (uy * length) / 2, depth, (random() - 0.5) * 0.1, 0, Math.atan2(uy, ux) - Math.PI / 2, width, length, width * 0.5));
    hairColors.push(browns[Math.floor(random() * browns.length)]);
  };
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2 + (random() - 0.5) * 0.12, down = Math.max(0, -Math.sin(a));
    strand(a, 0.16 + 0.52 * down * down + 0.1 * random(), 0.09 + random() * 0.03, 0.07 + random() * 0.03);
  }
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + 0.1, down = Math.max(0, -Math.sin(a));
    strand(a, 0.08 + 0.3 * down * down + 0.06 * random(), 0.12 + random() * 0.03, 0.05 + random() * 0.02);
  }
  instanced(g, unitShape('spike'), mat(0xffffff, { flat: true, rough: 1 }), hair, hairColors);
  // Лицо
  const wood = mat(0x9c7650, { rough: 0.85, flat: true });
  sphere(g, 0.3, wood, 0, cy, z, 14).scale.set(rx / 0.3, ry / 0.3, rz / 0.3);
  const surface = (x, y) => z + rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2 - ((y - cy) / ry) ** 2));
  const carve = mat(0x3a2618, { rough: 0.9 });
  const groove = (points, r = 0.008) => tube(g, points.map(([x, y]) => [x, y, surface(x, y) + 0.002]), r, carve, { segments: points.length * 3, radial: 5 });
  for (const k of [0.05, 0.09, 0.13]) {
    const arc = [];
    for (let i = 0; i <= 12; i++) { const t = 0.25 + (i / 12) * (Math.PI - 0.5); arc.push([Math.cos(t) * k * 1.3, cy + 0.16 + Math.sin(t) * k * 0.8]); }
    groove(arc);
  }
  for (const s of [-1, 1]) {
    const spiral = [];
    for (let i = 0; i <= 14; i++) { const t = (i / 14) * Math.PI * 3, r = 0.01 + (0.045 * i) / 14; spiral.push([s * (0.15 + Math.cos(t) * r), cy - 0.1 + Math.sin(t) * r]); }
    groove(spiral, 0.006);
  }
  // Глаза: тёмная глазница, светящийся диск, зрачок
  for (const s of [-1, 1]) {
    const ex = s * 0.1, ey = cy + 0.04, ez = surface(ex, ey);
    sphere(g, 0.072, mat(0x1a120c, { rough: 1 }), ex, ey, ez - 0.012, 14).scale.set(1, 1, 0.35);
    cylinder(g, 0.054, 0.054, 0.02, mat(0xf3e9b0, { emissive: 0xffe9a0, glow: 1.2 }), ex, ey, ez + 0.004, 20).rotation.x = Math.PI / 2;
    torus(g, 0.058, 0.01, carve, ex, ey, ez + 0.008);
    sphere(g, 0.02, mat(0x14100c), ex, ey, ez + 0.016, 10).scale.z = 0.5;
    glow(g, 0xfff0a8, 0.42, ex, ey, ez + 0.04, 0.55);
  }
  // Нос, рот и усы
  box(g, 0.06, 0.2, 0.07, mat(0x8a6644, { rough: 0.85, flat: true }), 0, cy - 0.05, surface(0, cy - 0.05) + 0.005, 0.025);
  sphere(g, 0.07, mat(0x1a120c, { rough: 1 }), 0, cy - 0.21, surface(0, cy - 0.21) - 0.008, 12).scale.set(1.2, 0.35, 0.4);
  for (const s of [-1, 1]) cone(g, 0.035, 0.22, mat(0x3d2b1d, { flat: true, rough: 1 }), s * 0.1, cy - 0.19, surface(s * 0.1, cy - 0.19) + 0.02, 5).rotation.z = -s * 2.09;
  // Ветки-рожки на макушке
  const twig = mat(0x4a3426, { rough: 0.9 });
  for (const s of [-1, 1]) {
    const base = [s * 0.08, cy + 0.33, z - 0.02], knee = [s * 0.2, cy + 0.62, z - 0.04];
    rod(g, base, knee, 0.022, twig, 6);
    sphere(g, 0.022, twig, ...knee, 6);
    rod(g, knee, [s * 0.3, cy + 0.86, z - 0.06], 0.015, twig, 6);
    rod(g, knee, [s * 0.08, cy + 0.82, z - 0.04], 0.012, twig, 6);
    rod(g, [s * 0.26, cy + 0.76, z - 0.05], [s * 0.4, cy + 0.84, z - 0.06], 0.01, twig, 5);
  }
  // Осенние листья в гриве
  const leaves = [], colors = [];
  [[-0.32, cy + 0.26, 0.4, 0xd9822b], [0.33, cy + 0.2, -0.5, 0xb4532a], [-0.36, cy - 0.22, 2.4, 0xc9a03a], [0.34, cy - 0.36, -2.2, 0xe0a040],
    [-0.16, cy - 0.62, 2.9, 0xb4532a], [0.18, cy - 0.74, -2.8, 0xd9822b], [0.02, cy + 0.44, 0.1, 0xc9a03a]].forEach(([x, y, spin, color]) => {
    leaves.push(pose(x, y, 0.17, -0.3 * Math.sign(Math.cos(spin)), 0, spin, 0.17, 0.17, 0.17, 'YXZ'));
    colors.push(color);
  });
  instanced(g, pointedLeaf(), leafMat(), leaves, colors);
}

// Ветвистое деревце с одним красным яблоком (отсылка к The Witness):
// каменный горшок, ствол делится надвое и ещё раз надвое - как дерево на
// панели-головоломке, которая воткнута тут же, в землю
function apple_tree(g) {
  const stone = mat(0xb9b0a4, { rough: 0.95, flat: true });
  box(g, 0.64, 0.4, 0.64, stone, 0, 0.2, 0, 0.04);
  box(g, 0.7, 0.06, 0.7, mat(0xa59c90, { rough: 0.95, flat: true }), 0, 0.41, 0, 0.02);
  box(g, 0.58, 0.02, 0.58, mat(0x4a3a2a, { rough: 1 }), 0, 0.435, 0, 0.008);
  const bark = mat(0x8a7a6c, { rough: 0.9, flat: true });
  const limb = (points, r0, r1) => points.forEach((p, i) => {
    const r = r0 + ((r1 - r0) * i) / (points.length - 1);
    sphere(g, r * 1.06, bark, ...p, 8);
    if (i) rod(g, points[i - 1], p, r, bark, 8);
  });
  limb([[0, 0.44, 0], [0.02, 0.75, 0.01], [0, 1.02, 0]], 0.075, 0.055);
  limb([[0, 1.02, 0], [-0.16, 1.24, 0.03], [-0.27, 1.42, 0.02]], 0.05, 0.035);
  limb([[0, 1.02, 0], [0.15, 1.22, -0.03], [0.26, 1.4, -0.01]], 0.05, 0.035);
  for (const [from, a, b] of [[[-0.27, 1.42, 0.02], [-0.42, 1.6, 0.06], [-0.13, 1.66, -0.04]], [[0.26, 1.4, -0.01], [0.42, 1.58, -0.05], [0.12, 1.66, 0.05]]]) {
    limb([from, a], 0.034, 0.022);
    limb([from, b], 0.034, 0.022);
  }
  // Крона: пышные клубки листвы
  const foliage = [mat(0x8fc63f, { flat: true }), mat(0xa9d34b, { flat: true }), mat(0x74ad38, { flat: true }), mat(0xc2dc55, { flat: true })];
  const random = seeded(13);
  [[-0.42, 1.68, 0.06, 0.2], [-0.13, 1.76, -0.04, 0.22], [0.12, 1.76, 0.05, 0.22], [0.42, 1.66, -0.05, 0.2], [0, 1.98, 0, 0.24],
    [-0.3, 1.9, -0.1, 0.18], [0.3, 1.9, 0.1, 0.18], [-0.24, 1.62, 0.22, 0.16], [0.26, 1.6, 0.2, 0.16], [0, 1.72, -0.22, 0.18], [0, 1.68, 0.24, 0.16]]
    .forEach(([x, y, z, r], i) => {
      blob(g, r, foliage[i % 4], x, y, z, 1.15, 0.9, 1.1, 1);
      for (let k = 0; k < 2; k++) {
        blob(g, r * 0.6, foliage[(i + k + 1) % 4], x + (random() - 0.5) * r * 1.4, y + r * 0.5 + random() * r * 0.3, z + (random() - 0.5) * r * 1.2, 1, 0.85, 1, 1);
      }
    });
  // Одно-единственное яблоко
  sphere(g, 0.075, mat(0xd8262a, { rough: 0.32 }), 0.25, 1.39, 0.27, 18).scale.set(1, 0.92, 1);
  rod(g, [0.25, 1.455, 0.27], [0.24, 1.52, 0.25], 0.008, mat(0x5a3a26), 5);
  blob(g, 0.03, mat(0x4f9a3a, { flat: true }), 0.27, 1.49, 0.26, 1.5, 0.4, 0.8);
  // Панель-головоломка на колышке
  rod(g, [0.17, 0.44, 0.17], [0.2, 0.56, 0.2], 0.012, mat(0x5a5f68), 6);
  const panel = new THREE.Group();
  panel.position.set(0.21, 0.66, 0.21);
  panel.rotation.set(-0.25, Math.PI / 4, 0, 'YXZ');
  g.add(panel);
  box(panel, 0.26, 0.26, 0.04, mat(0x8f949c, { rough: 0.5, metal: 0.3 }), 0, 0, 0, 0.02);
  place(panel, new THREE.PlaneGeometry(0.21, 0.21), paintedMaterial('witness-panel', 128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#a8e63c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#3f7a1c';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(64, 110); ctx.lineTo(64, 74); ctx.lineTo(40, 50); ctx.lineTo(28, 22);
    ctx.moveTo(40, 50); ctx.lineTo(52, 22);
    ctx.moveTo(64, 74); ctx.lineTo(88, 50); ctx.lineTo(76, 22);
    ctx.moveTo(88, 50); ctx.lineTo(100, 22);
    ctx.stroke();
    ctx.fillStyle = '#3f7a1c';
    ctx.beginPath(); ctx.arc(64, 112, 11, 0, Math.PI * 2); ctx.fill();
  }, { emissive: true, rough: 0.4 }), 0, 0, 0.021);
}

// Солнце из OneShot: круглая янтарная колба с витой светящейся нитью.
function sun_lamp(g) {
  const socket = mat(0xac7963, { metal: 0.5, rough: 0.38 });
  const rim = mat(0xffecd3, { emissive: 0xffd6a1, glow: 0.38, metal: 0.3, rough: 0.35 });
  lathe(g, [[0.001, 0], [0.15, 0], [0.194, 0.045], [0.198, 0.22], [0.181, 0.238]], socket, 0, 0, 0, 48);
  for (const y of [0.062, 0.144, 0.223]) torus(g, 0.195, 0.013, rim, 0, y, 0).rotation.x = Math.PI / 2;

  // Шар с коротким сужением к цоколю. Через стекло видны петли нити.
  const profile = [[0.18, 0.218], [0.185, 0.25], [0.215, 0.274]];
  const r = 0.46, cy = 0.68;
  for (let i = 0; i <= 30; i++) {
    const angle = -1.05 + (Math.PI / 2 + 1.05) * i / 30;
    profile.push([r * Math.cos(angle), cy + r * Math.sin(angle)]);
  }
  const amber = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec3 vNormal;
      void main() {
        vNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec3 vNormal;
      void main() {
        float edge = 1.0 - abs(normalize(vNormal).z);
        float rim = smoothstep(0.70, 0.94, edge);
        vec3 sun = mix(vec3(1.0, 0.86, 0.025), vec3(0.92, 0.42, 0.038), smoothstep(0.08, 0.8, edge));
        gl_FragColor = vec4(mix(sun, vec3(1.0, 0.94, 0.76), rim), 0.93 + 0.07 * rim);
        #include <colorspace_fragment>
      }`,
  });
  const globe = lathe(g, profile, amber, 0, 0, 0, 56);
  globe.castShadow = globe.receiveShadow = false;
  globe.renderOrder = 1;

  const filament = new THREE.Group();
  filament.rotation.y = Math.PI / 4;
  g.add(filament);
  const hot = new THREE.MeshBasicMaterial({ color: 0xfffaed, toneMapped: false, transparent: true, depthWrite: false });
  const thread = tube(filament, [
    [-0.105, 0.22, 0], [-0.12, 0.34, 0.05], [-0.225, 0.46, 0.08], [-0.263, 0.59, 0.075],
    [-0.23, 0.665, 0.05], [-0.162, 0.658, 0.04], [-0.097, 0.59, 0.048], [-0.10, 0.54, 0.055],
    [-0.148, 0.57, 0.055], [-0.162, 0.65, 0.035], [-0.10, 0.723, 0.012], [0, 0.74, -0.01],
    [0.09, 0.684, 0.015], [0.111, 0.583, 0.044], [0.08, 0.552, 0.054], [0.072, 0.603, 0.054],
    [0.136, 0.669, 0.037], [0.209, 0.679, 0.052], [0.25, 0.617, 0.075],
    [0.231, 0.49, 0.085], [0.128, 0.351, 0.055], [0.11, 0.22, 0],
  ], 0.014, hot, { segments: 110, radial: 7 });
  thread.castShadow = false;
  thread.renderOrder = 2;
  const halo = glow(g, 0xffb247, 1.65, 0, cy, 0, 0.72);
  halo.material.blending = THREE.NormalBlending;
  halo.renderOrder = 0;
  lightPool(g, 0xffc357, 1.45, 0, 0.006, 0, 0.3);
}

// Неоновая пальма (отсылка к Hotline Miami): розовый ствол-лесенка,
// бирюзовые листья и кокосы - неоновые трубки на прозрачной пластине
function neon_palm(g) {
  glass(g, new THREE.BoxGeometry(1.74, 1.78, 0.02), 0, 0, 0.02, { color: 0xffffff, opacity: 0.1 });
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    cylinder(g, 0.025, 0.025, 0.05, mat(0xd8dde4, { metal: 0.8, rough: 0.25 }), sx * 0.8, sy * 0.82, 0.035, 12).rotation.x = Math.PI / 2;
  }
  const pink = mat(0xff7ac8, { emissive: 0xff2ea0, glow: 2.2, rough: 0.3 });
  const cyan = mat(0x8ffcf0, { emissive: 0x1fe6d6, glow: 2.2, rough: 0.3 });
  const z = 0.06;
  // Кривая Безье по трём точкам и нормаль к ней
  const bezier = (a, b, c) => ({
    at: (s) => [0, 1].map((k) => (1 - s) ** 2 * a[k] + 2 * (1 - s) * s * b[k] + s * s * c[k]),
    normal: (s) => {
      const d = [0, 1].map((k) => 2 * (1 - s) * (b[k] - a[k]) + 2 * s * (c[k] - b[k]));
      const l = Math.hypot(...d);
      return [-d[1] / l, d[0] / l];
    },
  });
  // Ствол: два края и галочки между ними
  const trunk = bezier([0.26, -0.8], [0.34, -0.1], [-0.06, 0.4]);
  const width = (s) => 0.07 * (1 - s) + 0.035 * s;
  const side = (k, s) => { const p = trunk.at(s), n = trunk.normal(s); return [p[0] + n[0] * width(s) * k, p[1] + n[1] * width(s) * k, z]; };
  for (const k of [-1, 1]) tube(g, Array.from({ length: 13 }, (_, i) => side(k, i / 12)), 0.016, pink, { segments: 48, radial: 6 });
  for (let i = 0; i < 8; i++) {
    const s = 0.06 + i * 0.115, p = trunk.at(s);
    tube(g, [side(1, s), [p[0], p[1] - 0.03, z], side(-1, s)], 0.012, pink, { segments: 8, radial: 5 });
  }
  // Листья: контур и жилка, концы свисают
  const crown = trunk.at(1);
  for (const [a, length, droop] of [[2.75, 0.68, -0.3], [2.1, 0.6, -0.12], [1.45, 0.52, 0.05], [0.85, 0.62, -0.1], [0.25, 0.7, -0.32]]) {
    const tip = [crown[0] + Math.cos(a) * length, crown[1] + Math.sin(a) * length + droop];
    const leaf = bezier(crown, [crown[0] + Math.cos(a) * length * 0.55, crown[1] + Math.sin(a) * length * 0.55 + 0.12], tip);
    const edge = (k, s) => { const p = leaf.at(s), n = leaf.normal(s), w = 0.11 * Math.sin(Math.PI * s) ** 0.8; return [p[0] + n[0] * w * k, p[1] + n[1] * w * k, z]; };
    const outline = [];
    for (let i = 0; i <= 10; i++) outline.push(edge(1, i / 10));
    for (let i = 9; i > 0; i--) outline.push(edge(-1, i / 10));
    tube(g, outline, 0.014, cyan, { closed: true, segments: 60, radial: 5 });
    tube(g, Array.from({ length: 7 }, (_, i) => [...leaf.at(0.12 + i * 0.12), z]), 0.009, cyan, { segments: 20, radial: 4 });
  }
  for (const [x, y] of [[-0.1, -0.08], [0.0, -0.06], [-0.05, -0.15]]) {
    torus(g, 0.042, 0.011, mat(0xffc46b, { emissive: 0xff9a2a, glow: 2 }), crown[0] + x, crown[1] + y, z);
  }
  glow(g, 0xff3ea5, 1.5, 0.15, -0.3, 0.12, 0.4);
  glow(g, 0x2ff0e0, 1.8, -0.05, 0.55, 0.12, 0.42);
  lightPool(g, 0xff3ea5, 2.0, 0.15, -0.35, 0.012, 0.22, 0);
  lightPool(g, 0x2ff0e0, 2.4, -0.05, 0.5, 0.012, 0.22, 0);
}

// Кристалл Жизни (отсылка к Legend of Grimrock 2): над каменной консолью с
// чашей парит голубой кристалл и мягко освещает комнату
function life_crystal(g) {
  const stone = mat(0x77736e, { rough: 0.95, flat: true }), stoneDark = mat(0x5c5955, { rough: 0.95, flat: true });
  const rune = mat(0x7fe8ff, { emissive: 0x3fd0ff, glow: 1.6, rough: 0.4 });
  [[0.66, 0.1, 0.44, -0.4], [0.5, 0.14, 0.36, -0.52], [0.36, 0.14, 0.27, -0.66], [0.22, 0.14, 0.17, -0.8]].forEach(([w, h, d, y], i) => {
    box(g, w, h, d, i % 2 ? stoneDark : stone, 0, y, d / 2, 0.02);
  });
  for (const [y, d, w] of [[-0.52, 0.36, 0.3], [-0.66, 0.27, 0.18]]) box(g, w, 0.015, 0.01, rune, 0, y, d + 0.003, 0.004);
  cylinder(g, 0.17, 0.2, 0.07, stoneDark, 0, -0.315, 0.22, 6);
  torus(g, 0.16, 0.012, rune, 0, -0.28, 0.22).rotation.x = Math.PI / 2;
  // Кристалл: вытянутый восьмигранник, внутри - яркая сердцевина
  const crystal = new THREE.Group();
  crystal.position.set(0, 0.18, 0.22);
  crystal.rotation.y = 0.3;
  g.add(crystal);
  const shell = new THREE.MeshStandardMaterial({ color: 0x4fc3ff, emissive: 0x1e8fff, emissiveIntensity: 0.85, roughness: 0.12, metalness: 0.1, flatShading: true, transparent: true, opacity: 0.88 });
  const core = mat(0xe8fbff, { emissive: 0x9fe8ff, glow: 2.2 });
  for (const [r, h, y, material] of [[0.2, 0.56, 0.28, shell], [0.2, 0.36, -0.18, shell], [0.07, 0.28, 0.14, core], [0.07, 0.18, -0.09, core]]) {
    const half = place(crystal, new THREE.ConeGeometry(r, h, 6), material, 0, y, 0);
    if (y < 0) half.rotation.x = Math.PI;
    half.castShadow = false;
  }
  for (const [x, y, z, s] of [[-0.28, 0.24, 0.25, 0.05], [0.27, 0.52, 0.2, 0.04], [0.23, 0.04, 0.32, 0.035]]) {
    const shard = place(g, new THREE.OctahedronGeometry(s), shell, x, y, z);
    shard.scale.y = 1.8;
    shard.rotation.set(0.3, x * 3, 0.2);
    shard.castShadow = false;
  }
  glow(g, 0x3fb4ff, 1.9, 0, 0.22, 0.3, 0.42);
  glow(g, 0x9fe8ff, 0.8, 0, 0.24, 0.34, 0.5);
  lightPool(g, 0x3fbfff, 2.8, 0, 0, 0.012, 0.3, 0);
  lightPool(g, 0x3fbfff, 1.0, 0, -0.278, 0.22, 0.35);
}

// Силуэт с референса: конь скачет влево, всадник развёрнут с луком вправо.
// Координаты контура сохранены в пропорциях рисунка.
function drawHorseArcher(ctx, x, y, scale, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.translate(-148, -314);
  ctx.fillStyle = ctx.strokeStyle = color;
  ctx.lineCap = ctx.lineJoin = 'round';
  const horse = new Path2D(`
    M 43 286 Q 49 268 63 256 L 69 247 L 73 258 L 80 252 L 81 261
    Q 96 266 110 288 Q 118 302 125 284 L 121 269 L 117 261 L 99 262
    Q 95 258 98 251 Q 105 247 119 245 Q 119 235 125 226 Q 129 217 136 222
    Q 142 225 146 236 L 150 238 L 151 242 L 195 241 Q 200 241 201 246
    Q 201 251 197 253 L 162 255 Q 150 266 159 285 Q 163 291 175 292
    Q 194 295 210 309 Q 229 293 244 302 Q 257 312 254 328 L 257 341
    L 250 338 L 248 344 L 241 337 L 237 339 Q 235 326 228 317
    Q 221 310 215 319 L 211 347 Q 222 362 223 383 Q 222 392 230 396
    L 238 401 L 232 406 L 220 403 Q 215 401 215 393 L 210 375 L 204 369
    Q 201 377 192 382 L 181 390 L 174 401 L 172 414 L 165 416 L 165 407
    Q 166 398 173 389 L 185 374 Q 180 360 174 348 L 169 346 L 163 351
    L 159 361 L 148 370 L 139 372 L 142 365 L 146 358 Q 134 361 124 359
    L 117 370 Q 118 384 130 401 L 144 417 L 150 421 L 150 431 L 143 427
    L 137 418 L 121 402 L 106 383 L 102 379 L 99 386 L 106 397 L 119 404
    L 130 405 L 134 411 L 124 414 L 112 409 L 101 408 L 94 399 L 86 388
    Q 82 383 86 377 L 92 360 Q 82 341 79 321 L 74 291 L 69 285 L 60 294
    Q 54 300 46 295 Q 39 293 43 286 Z
    M 102 373 Q 110 367 117 365 L 112 373 L 110 381 Z`);
  ctx.fill(horse, 'evenodd');
  // Изогнутое древко, натянутая тетива и выпущенная вправо стрела.
  ctx.lineWidth = 3.8;
  ctx.stroke(new Path2D('M 173 198 C 179 212 202 223 200 245 C 201 262 185 278 174 293'));
  ctx.lineWidth = 1.8;
  ctx.stroke(new Path2D('M 173 198 L 140 243 L 174 293 M 138 244 L 209 244'));
  ctx.fill(new Path2D('M 216 244 L 206 240 L 207 248 Z'));
  ctx.restore();
}

// Знамя, покорившее мир (отсылка к Mount & Blade II: Bannerlord): длинное
// бирюзовое знамя в складках на древке с золотыми навершиями
function banner(g, t) {
  const W = 0.78, top = t.h / 2 - 0.2, bottom = -t.h / 2 + 0.2, L = top - bottom;
  const cloth = new THREE.PlaneGeometry(W, L, 10, 20);
  const position = cloth.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), k = (L / 2 - position.getY(i)) / L;   // 0 у древка, 1 внизу
    position.setZ(i, 0.06 + 0.022 * Math.sin(x * 10 + 0.6) * (0.4 + 0.6 * k) + 0.015 * k);
  }
  cloth.computeVertexNormals();
  const art = paintedMaterial('banner', 512, 1704, (ctx, w, h) => {
    ctx.fillStyle = '#429081';
    ctx.fillRect(0, 0, w, h);
    const random = seeded(59);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    for (let i = 0; i < 260; i++) ctx.fillRect(random() * w, random() * h, 1 + random() * 30, 1);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.05)';
    for (let i = 0; i < 200; i++) ctx.fillRect(random() * w, random() * h, 1, 1 + random() * 30);
    drawHorseArcher(ctx, w / 2, h / 2, w / 293, '#edc880');
  }, { rough: 0.95 });
  art.side = THREE.DoubleSide;
  art.transparent = false;
  place(g, cloth, art, 0, (top + bottom) / 2, 0);
  // Древко с навершиями и шнур к гвоздику
  const wood = mat(0x4a3426, { rough: 0.6 }), gold = mat(0xd8a84a, { metal: 0.65, rough: 0.3 });
  cylinder(g, 0.034, 0.034, W + 0.02, mat(0x429081, { rough: 0.95 }), 0, top - 0.005, 0.06, 14).rotation.z = Math.PI / 2;
  cylinder(g, 0.022, 0.022, W + 0.22, wood, 0, top + 0.01, 0.06, 10).rotation.z = Math.PI / 2;
  for (const sx of [-1, 1]) {
    sphere(g, 0.035, gold, sx * (W / 2 + 0.11), top + 0.01, 0.06, 12);
    cone(g, 0.022, 0.06, gold, sx * (W / 2 + 0.165), top + 0.01, 0.06, 8).rotation.z = -sx * Math.PI / 2;
    rod(g, [sx * (W / 2 + 0.05), top + 0.02, 0.06], [0, top + 0.17, 0.015], 0.006, mat(0xb8955a, { rough: 1 }), 4);
  }
  sphere(g, 0.02, gold, 0, top + 0.17, 0.015, 8);
}

// --- отделка: обои и пол. В комнате они меняют стены и пол, а на карточках
// и на подиуме в лавке видно их образец ---

// --- награды за ачивки: этих вещей больше никак не получить ---

// Сейф: тяжёлый стальной шкаф на ножках, дверца с кодовым диском и
// штурвалом, латунная табличка
function safe(g) {
  const steel = mat(0x55627a, { metal: 0.35, rough: 0.42 });
  const steelDark = mat(0x2c3340, { metal: 0.3, rough: 0.5 });
  const brass = mat(0xd9b35c, { metal: 0.7, rough: 0.3 });
  const W = 0.84, H = 1.04, Dp = 0.78, y0 = 0.09;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    box(g, 0.13, y0, 0.13, steelDark, sx * 0.31, y0 / 2, sz * 0.29, 0.02);
  }
  box(g, W, H, Dp, steel, 0, y0 + H / 2, 0, 0.07);
  const front = Dp / 2;
  const cy = y0 + H / 2;
  // Дверца: тёмный паз по краю и выпуклая плита
  box(g, W - 0.1, H - 0.12, 0.03, steelDark, 0, cy, front + 0.005, 0.02);
  box(g, W - 0.18, H - 0.2, 0.05, mat(0x637189, { metal: 0.4, rough: 0.36 }), 0.01, cy, front + 0.025, 0.03);
  for (const y of [cy - 0.3, cy + 0.3]) cylinder(g, 0.032, 0.032, 0.17, steelDark, -W / 2 + 0.06, y, front + 0.04, 10);
  // Кодовый диск с делениями и ручкой
  const dial = paintedMaterial('safe-dial', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#e8cf8a';
    ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#3a2e1a';
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const long = i % 5 === 0;
      ctx.lineWidth = long ? 6 : 3;
      ctx.beginPath();
      ctx.moveTo(w / 2 + Math.sin(a) * 118, h / 2 - Math.cos(a) * 118);
      ctx.lineTo(w / 2 + Math.sin(a) * (long ? 92 : 104), h / 2 - Math.cos(a) * (long ? 92 : 104));
      ctx.stroke();
    }
    ctx.fillStyle = '#c0392b';
    ctx.beginPath(); ctx.moveTo(w / 2, 4); ctx.lineTo(w / 2 - 10, 24); ctx.lineTo(w / 2 + 10, 24); ctx.fill();
  }, { rough: 0.35 });
  const dy = cy + 0.2, dx = 0.06;
  cylinder(g, 0.16, 0.16, 0.035, brass, dx, dy, front + 0.065, 32).rotation.x = Math.PI / 2;
  place(g, new THREE.CircleGeometry(0.15, 32), dial, dx, dy, front + 0.084).castShadow = false;
  cylinder(g, 0.05, 0.06, 0.06, steelDark, dx, dy, front + 0.11, 16).rotation.x = Math.PI / 2;
  // Штурвал: втулка и три спицы с шариками
  const hy = cy - 0.2;
  cylinder(g, 0.05, 0.05, 0.08, brass, dx, hy, front + 0.09, 16).rotation.x = Math.PI / 2;
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 2 + (i * Math.PI * 2) / 3 + 0.3;
    const tip = [dx + Math.cos(a) * 0.15, hy + Math.sin(a) * 0.15, front + 0.12];
    rod(g, [dx, hy, front + 0.12], tip, 0.014, brass);
    sphere(g, 0.032, brass, ...tip, 10);
  }
  // Табличка и заклёпки по углам
  box(g, 0.24, 0.06, 0.012, brass, dx, cy + 0.41, front + 0.055, 0.005);
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    sphere(g, 0.018, brass, dx + sx * 0.29, cy + sy * 0.4, front + 0.055, 8);
  }
}

// Фигурка Ленивки в стиле Minecraft: сидит на подставке, ноги вперёд.
// Бирюзовые волосы с кошачьими ушками, белое лицо, большие тёмные глаза,
// жёлтая куртка с фиолетовым воротником, белые тапочки. Всё - кубики с
// пиксельными текстурами, как в самой игре
const LENIVKA = {
  h: '#2bb7c6', H: '#178695', q: '#22a2b2', L: '#47cbd6', w: '#eeebef', s: '#d9d3dc', k: '#100d14', g: '#1d6a56', m: '#e79a96',
  y: '#e8b52f', Y: '#c98a1f', o: '#a8641a', p: '#6c4ea3', P: '#4a3378', t: '#3fc4b1', T: '#8ff4e3',
  i: '#f2d8e2',
};
function lenivkaBlock(g, key, size, faces, x, y, z) {
  // faces: [+x, -x, +y, -y, +z, -z] - строки пикселей каждой грани
  const materials = faces.map((rows, n) => pixelMaterial(`lenivka-${key}-${n}`, rows, LENIVKA));
  const m = new THREE.Mesh(new THREE.BoxGeometry(...size), materials);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  g.add(m);
  return m;
}
const pixRows = (c, w, h) => Array.from({ length: h }, () => c.repeat(w));

function lenivka_figure(g) {
  const p = 0.055;
  cylinder(g, 0.45, 0.47, 0.05, mat(0x2a2433, { rough: 0.5 }), 0, 0.025, 0, 40);
  torus(g, 0.445, 0.012, mat(0x3fc4b1, { emissive: 0x3fc4b1, glow: 0.9 }), 0, 0.05, 0).rotation.x = Math.PI / 2;
  const y0 = 0.05, bz = -0.12;
  // Ноги: фиолетовые штаны, чуть врозь
  const pants = [pixRows('p', 7, 3), pixRows('p', 7, 3), pixRows('p', 4, 7), pixRows('P', 4, 7), ['pppp', 'pPPp', 'PPPP'], pixRows('P', 4, 3)];
  const slipper = mat(0xf7f5f3, { rough: 0.95 });
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(s * 2.1 * p, y0, bz);
    leg.rotation.y = s * 0.14;
    g.add(leg);
    lenivkaBlock(leg, 'leg', [4 * p, 3 * p, 7 * p], pants, 0, 1.5 * p, 3.5 * p);
    box(leg, 4.4 * p, 3.8 * p, 3.8 * p, slipper, 0, 1.9 * p, 7.6 * p, 0);
  }
  // Тело: жёлтая куртка нараспашку, бирюзовая футболка, фиолетовый воротник
  const bodyFront = ['ypppppppy', 'yyppppPyy', 'yYtttttYy', 'yYtttttYy', 'yYtttttYy', 'yYttTttYy', 'yYTTTTTYy', 'ooooooooo'];
  const bodySide = ['yyyyy', 'yyyyY', 'yyyYY', 'yyyyY', 'Yyyyy', 'yyyYy', 'yyyyy', 'ooooo'];
  const bodyTop = ['yypppppyy', 'ypppppppy', 'ypppppppy', 'ypppppppy', 'yypppppyy'];
  const bodyBack = ['ypppppppy', 'yyyyyyyyy', 'yYyyyyyYy', 'yyyyyyyyy', 'yyYyyyyyy', 'yyyyyyYyy', 'yyyyyyyyy', 'ooooooooo'];
  lenivkaBlock(g, 'body', [9 * p, 8 * p, 5 * p], [bodySide, bodySide, bodyTop, pixRows('o', 9, 5), bodyFront, bodyBack],
    0, y0 + 4 * p, bz);
  // Руки: жёлтые рукава, белые ладошки, лежат на коленях
  const sleeve = ['yyy', 'yyy', 'yYy', 'yyy', 'yyy', 'oYo', 'www'];
  const sleeveSide = ['yyy', 'yYy', 'yyy', 'Yyy', 'yyy', 'ooo', 'www'];
  for (const s of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(s * 5.8 * p, y0 + 7.6 * p, bz);
    arm.rotation.x = -0.5;
    arm.rotation.z = s * 0.1;
    g.add(arm);
    lenivkaBlock(arm, 'arm', [3.2 * p, 7 * p, 3.2 * p], [sleeveSide, sleeveSide, pixRows('y', 3, 3), pixRows('w', 3, 3), sleeve, sleeve],
      0, -3.1 * p, 0);
  }
  // Голова: лицо спереди, волосы со всех сторон
  const face = [
    'hhhhhhhhhh',
    'hhhhhhhhhh',
    'hhhhhhhhhh',
    'hwhwwwwhwh',
    'hwwwwwwwwh',
    'hwkkwwkkwh',
    'hwkkwwkkwh',
    'hwggwwggwh',
    'hwwwwmwwwh',
    'hswwwwwwsh',
  ];
  // Волосы - прядями сверху вниз: светлее у макушки, темнее к концам
  const hairSide = [
    'hhhhhhhhhh', 'hhhhhhhhhh', 'hhhhhhhhhh', 'hhhqhhhhqh', 'hhhqhhhhqh',
    'hqhhhhqhhh', 'hqhhhhqhhh', 'hhhhqhhhhq', 'qhhhqhhhhq', 'qhqhhqhqhq',
  ];
  const hairTop = [
    'hhhhhhhhhh', 'hhhhhhhhhh', 'hhhhLLhhhh', 'hhhLLLLhhh', 'hhhLLLLhhh',
    'hhhhLLhhhh', 'hhhhhhhhhh', 'hhhhhhhhhh', 'hhhhhhhhhh', 'hhhhhhhhhh',
  ];
  const hairBack = [
    'hhhhhhhhhh', 'hhhhhhhhhh', 'hhhhhhhhhh', 'hhqhhhhqhh', 'hhqhhhhqhh',
    'hhhhqhhhhh', 'qhhhqhhhqh', 'qhhhhhhhqh', 'hhqhhqhhhh', 'qhqhqhqhqq',
  ];
  const headY = y0 + 8 * p + 5 * p;
  const head = new THREE.Group();
  head.position.set(0, headY, bz);
  head.rotation.y = 0.16;
  head.rotation.z = 0.04;
  g.add(head);
  lenivkaBlock(head, 'head', [10 * p, 10 * p, 10 * p], [hairSide, hairSide, hairTop, pixRows('w', 10, 10), face, hairBack],
    0, 0, 0);
  // Чёлка и пряди по бокам лица - чуть впереди головы
  const front = 5 * p + 0.25 * p;
  lenivkaBlock(head, 'fringe', [10.4 * p, 1.6 * p, 0.6 * p], [pixRows('h', 1, 2), pixRows('h', 1, 2), pixRows('h', 10, 1),
    pixRows('q', 10, 1), ['hhhhhhhhhh', 'hhqhhhhqhh'], pixRows('h', 10, 2)], 0, 3.9 * p, front);
  for (const [x, top, length] of [[-4.6, 3.2, 8.4], [4.6, 3.2, 7]]) {
    const lock = Array.from({ length: Math.round(length) }, (_, i) => (i > length - 3 ? 'q' : 'h'));
    lenivkaBlock(head, `lock-${length}`, [1.4 * p, length * p, 0.9 * p], [pixRows('h', 1, lock.length), pixRows('h', 1, lock.length),
      ['h'], ['H'], lock, lock], x * p, (top - length / 2) * p, front);
  }
  for (const x of [-1.6, 2.4]) {
    lenivkaBlock(head, 'strand', [1 * p, 2 * p, 0.6 * p], [['h', 'h'], ['h', 'h'], ['h'], ['q'], ['h', 'q'], ['h', 'h']],
      x * p, 2.4 * p, front);
  }
  // Кошачьи ушки: ступеньками, изнутри светлые, кончики - наружу
  for (const s of [-1, 1]) {
    const ear = new THREE.Group();
    ear.position.set(s * 2.9 * p, 5 * p, 0.6 * p);
    ear.rotation.z = -s * 0.1;
    head.add(ear);
    [[4, 'hiih'], [3, 'hih'], [2, 'ih'], [1, 'h']].forEach(([w, inner], i) => {
      const row = s < 0 ? inner : [...inner].reverse().join('');
      lenivkaBlock(ear, `ear-${s}-${w}`, [w * p, 1.05 * p, 1.6 * p], [['hh'], ['hh'], [pixRows('h', w, 1)[0], pixRows('q', w, 1)[0]],
        pixRows('h', w, 2), [row], [pixRows('q', w, 1)[0]]], s * (i * 0.5) * p, (i + 0.5) * p, 0);
    });
  }
}

// Настенный компас: латунный корпус на деревянной дощечке, под стеклом -
// роза ветров (С, В, Ю, З) и стрелка
function wall_compass(g) {
  const brass = mat(0xd7ad55, { metal: 0.75, rough: 0.28 });
  const plaque = paintedMaterial('compass-plaque', 128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#6e4a33';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(40, 22, 10, 0.35)';
    ctx.lineWidth = 2;
    for (let y = 6; y < h; y += 11) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.bezierCurveTo(w * 0.3, y + 4, w * 0.7, y - 4, w, y + 2); ctx.stroke();
    }
  }, { rough: 0.8 });
  const board = new THREE.Mesh(roundedBox(0.8, 0.8, 0.05, 0.04), plaque);
  board.position.set(0, 0, 0.025);
  board.rotation.z = Math.PI / 4;
  board.scale.setScalar(0.92);
  board.castShadow = board.receiveShadow = true;
  g.add(board);
  const rim = cylinder(g, 0.33, 0.34, 0.07, brass, 0, 0, 0.085, 40);
  rim.rotation.x = Math.PI / 2;
  torus(g, 0.315, 0.022, brass, 0, 0, 0.12);
  const rose = paintedMaterial('compass-rose', 512, 512, (ctx, w, h) => {
    const cx = w / 2, cy = h / 2;
    ctx.fillStyle = '#f3e7c8';
    ctx.beginPath(); ctx.arc(cx, cy, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#8a6a3a';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(cx, cy, w / 2 - 34, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const r0 = w / 2 - (i % 9 === 0 ? 34 : 22);
      ctx.lineWidth = i % 9 === 0 ? 4 : 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0);
      ctx.lineTo(cx + Math.sin(a) * (w / 2 - 8), cy - Math.cos(a) * (w / 2 - 8));
      ctx.stroke();
    }
    // Роза ветров: длинные лучи по сторонам света, короткие - между ними
    const ray = (a, length, width, light, dark) => {
      for (const [side, color] of [[-1, light], [1, dark]]) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.sin(a) * length, cy - Math.cos(a) * length);
        ctx.lineTo(cx + Math.sin(a + side * Math.PI / 2) * width, cy - Math.cos(a + side * Math.PI / 2) * width);
        ctx.closePath();
        ctx.fill();
      }
    };
    for (let i = 0; i < 4; i++) ray(Math.PI / 4 + (i * Math.PI) / 2, 120, 26, '#b9934f', '#7d5c2e');
    for (let i = 0; i < 4; i++) ray((i * Math.PI) / 2, 190, 34, '#3c4f7a', '#24324f');
    ctx.fillStyle = '#2a2018';
    ctx.font = 'bold 54px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ['С', 'В', 'Ю', 'З'].forEach((letter, i) => {
      const a = (i * Math.PI) / 2;
      ctx.fillText(letter, cx + Math.sin(a) * 210, cy - Math.cos(a) * 210 + 2);
    });
  }, { rough: 0.6 });
  place(g, new THREE.CircleGeometry(0.3, 48), rose, 0, 0, 0.122).castShadow = false;
  // Стрелка: синяя половина - на север, красная - на юг, чуть повёрнута
  const needle = new THREE.Group();
  needle.position.set(0, 0, 0.135);
  needle.rotation.z = -0.35;
  g.add(needle);
  const half = (color, dir) => {
    const s = new THREE.Shape();
    s.moveTo(0, dir * 0.24); s.lineTo(0.035, 0); s.lineTo(-0.035, 0); s.closePath();
    const m = place(needle, new THREE.ExtrudeGeometry(s, { depth: 0.01, bevelEnabled: false }), mat(color, { metal: 0.3, rough: 0.4 }), 0, 0, 0);
    m.castShadow = false;
  };
  half(0x2f5fb8, 1);
  half(0xd23b32, -1);
  cylinder(g, 0.022, 0.022, 0.03, brass, 0, 0, 0.145, 12).rotation.x = Math.PI / 2;
  glass(g, new THREE.CylinderGeometry(0.31, 0.31, 0.01, 40).rotateX(Math.PI / 2), 0, 0, 0.16, { opacity: 0.16 });
  // Колечко сверху - на нём компас висит
  torus(g, 0.05, 0.014, brass, 0, 0.39, 0.06);
}

// Шипованный ковёр: тёмный, с красной каймой, весь в стальных шипах
function spiked_rug(g, t) {
  const W = t.w - 0.16, Dp = t.d - 0.16;
  const art = paintedMaterial('rug-spiked', 384, 256, (ctx, w, h) => {
    ctx.fillStyle = '#2b2233';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#b8262f';
    ctx.lineWidth = 16;
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.strokeStyle = '#e0b04a';
    ctx.lineWidth = 3;
    ctx.strokeRect(30, 30, w - 60, h - 60);
    ctx.fillStyle = '#3a2d44';
    for (let x = 40; x < w - 30; x += 24) {
      for (let y = 40; y < h - 30; y += 24) {
        ctx.beginPath(); ctx.moveTo(x, y - 6); ctx.lineTo(x + 6, y); ctx.lineTo(x, y + 6); ctx.lineTo(x - 6, y); ctx.fill();
      }
    }
  }, { rough: 1 });
  const top = place(g, new THREE.PlaneGeometry(W, Dp), art, 0, 0.026, 0);
  top.rotation.x = -Math.PI / 2;
  top.castShadow = false;
  box(g, W, 0.024, Dp, mat(0x1f1826, { rough: 1 }), 0, 0.012, 0, 0.008).castShadow = false;
  const matrices = [];
  const nx = 9, nz = 5;
  const random = seeded(139);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x = -W / 2 + 0.26 + (i * (W - 0.52)) / (nx - 1) + (j % 2 ? 0.08 : -0.04);
      const z = -Dp / 2 + 0.26 + (j * (Dp - 0.52)) / (nz - 1);
      const h = 0.1 + random() * 0.04;
      matrices.push(pose(x, 0.028 + h / 2, z, 0, random() * Math.PI, 0, 0.035, h, 0.035));
    }
  }
  instanced(g, unitShape('spike'), mat(0xc7ccd6, { metal: 0.8, rough: 0.25 }), matrices);
  for (const sz of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      box(g, 0.025, 0.012, 0.11, mat(0xb8262f, { rough: 1 }), -W / 2 + 0.06 + i * ((W - 0.12) / 11), 0.008, sz * (Dp / 2 + 0.055), 0).castShadow = false;
    }
  }
}

// Большой гардероб: трёхстворчатый, с резным карнизом и зеркалом на средней
// дверце.
function grand_wardrobe(g, t) {
  const W = t.w - 0.1, Dp = t.d - 0.14;
  const wood = mat(0x8c5a3a), woodDark = mat(0x5b3824), woodLight = mat(0xa8714b);
  const brass = mat(0xd9b35c, { metal: 0.7, rough: 0.3 });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) cylinder(g, 0.07, 0.05, 0.14, woodDark, sx * (W / 2 - 0.12), 0.07, sz * (Dp / 2 - 0.1), 12);
  }
  box(g, W, 0.18, Dp + 0.04, woodDark, 0, 0.23, 0, 0.03);
  const bodyH = 3.12, y0 = 0.32;
  box(g, W, bodyH, Dp, wood, 0, y0 + bodyH / 2, 0, 0.03);
  // Карниз и арка над средней дверцей
  const top = y0 + bodyH;
  box(g, W + 0.12, 0.1, Dp + 0.12, woodDark, 0, top + 0.05, 0.02, 0.02);
  box(g, W + 0.04, 0.08, Dp + 0.06, woodLight, 0, top + 0.14, 0.01, 0.02);
  const arch = new THREE.Shape();
  arch.moveTo(-0.55, 0);
  arch.lineTo(-0.55, 0.06);
  arch.quadraticCurveTo(0, 0.42, 0.55, 0.06);
  arch.lineTo(0.55, 0);
  arch.closePath();
  place(g, new THREE.ExtrudeGeometry(arch, { depth: 0.06, bevelEnabled: false }), woodDark, 0, top + 0.18, Dp / 2 - 0.02);
  heart(g, 0.14, brass, 0, top + 0.31, Dp / 2 + 0.06);
  // Ящики внизу
  const front = Dp / 2 + 0.012;
  for (const sx of [-1, 1]) {
    box(g, W / 2 - 0.1, 0.34, 0.03, woodLight, sx * (W / 4), y0 + 0.24, front, 0.02);
    box(g, 0.26, 0.04, 0.04, brass, sx * (W / 4), y0 + 0.24, front + 0.03, 0.01);
  }
  // Три дверцы: по бокам - резные филёнки, посередине - зеркало
  const doorW = (W - 0.16) / 3, doorH = 2.5, doorY = y0 + 0.5 + doorH / 2;
  for (const i of [-1, 0, 1]) {
    const x = i * (doorW + 0.02);
    box(g, doorW, doorH, 0.03, woodLight, x, doorY, front, 0.02);
    if (i === 0) {
      box(g, doorW - 0.16, doorH - 0.24, 0.02, woodDark, x, doorY, front + 0.02, 0.02);
      const mirror = place(g, new THREE.PlaneGeometry(doorW - 0.24, doorH - 0.32),
        mat(0xbfd9ec, { metal: 0.6, rough: 0.08, emissive: 0x6b8fb0, glow: 0.25 }), x, doorY, front + 0.032);
      mirror.castShadow = false;
      for (const [w, h, dx, dy] of [[0.05, 0.9, -0.12, 0.4], [0.03, 0.6, -0.02, 0.5]]) {
        const shine = box(g, w, h, 0.004, mat(0xffffff, { emissive: 0xffffff, glow: 0.5 }), x + dx, doorY + dy, front + 0.036, 0);
        shine.rotation.z = 0.5;
        shine.castShadow = false;
      }
    } else {
      for (const [h, dy] of [[1.45, 0.42], [0.68, -0.77]]) {
        box(g, doorW - 0.18, h, 0.025, wood, x, doorY + dy, front + 0.02, 0.02);
        box(g, doorW - 0.3, h - 0.12, 0.02, woodLight, x, doorY + dy, front + 0.035, 0.02);
      }
    }
    if (i !== 0) cylinder(g, 0.035, 0.035, 0.05, brass, x - i * (doorW / 2 - 0.1), doorY, front + 0.04, 12).rotation.x = Math.PI / 2;
  }
}

// Лестница на второй этаж: ступени вдоль стены поднимаются под самый
// потолок, по ним - красная дорожка, с открытой стороны - перила. Под
// лестницей - маленькая дверца в каморку
function staircase(g, t) {
  const W = t.w - 0.08, Dp = t.d - 0.1, n = 11;
  const run = W / n, rise = 4.1 / n;
  const paint = mat(0xf1e7d6), tread = mat(0xa86f45), runner = mat(0xb8343f, { rough: 0.95 });
  // Ступени поднимаются к -x: у правой стены (без поворота) - в угол комнаты
  const x0 = W / 2;
  const stepX = (i) => x0 - run * (i + 0.5);
  for (let i = 0; i < n; i++) {
    const x = stepX(i), h = rise * (i + 1);
    box(g, run + 0.002, h, Dp, paint, x, h / 2, 0, 0.004);
    box(g, run + 0.05, 0.05, Dp + 0.02, tread, x + 0.02, h + 0.02, 0, 0.012);
    box(g, run - 0.02, 0.012, Dp * 0.5, runner, x + 0.01, h + 0.05, 0, 0.004);
    box(g, 0.012, rise - 0.04, Dp * 0.5, runner, x + run / 2 + 0.004, h - rise / 2, 0, 0.004);
  }
  // Боковая доска с открытой стороны идёт вдоль ступеней
  const side = new THREE.Shape();
  side.moveTo(x0, 0);
  for (let i = 0; i < n; i++) {
    side.lineTo(x0 - run * i, rise * (i + 1) - 0.08);
    side.lineTo(x0 - run * (i + 1), rise * (i + 1) - 0.08);
  }
  side.lineTo(x0 - W, 0);
  side.closePath();
  place(g, new THREE.ExtrudeGeometry(side, { depth: 0.03, bevelEnabled: false }), mat(0xe2d2bb), 0, 0, Dp / 2 - 0.005);
  // Каморка под лестницей
  const door = paintedMaterial('stairs-door', 128, 192, (ctx, w, h) => {
    ctx.fillStyle = '#7a4f33';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#5a3824';
    ctx.lineWidth = 6;
    ctx.strokeRect(14, 14, w - 28, h * 0.42);
    ctx.strokeRect(14, h * 0.52, w - 28, h * 0.42);
  }, { rough: 0.8 });
  const doorX = x0 - W * 0.72;
  box(g, 0.7, 1.28, 0.02, mat(0x5a3824), doorX, 0.64, Dp / 2 + 0.02, 0.01);
  place(g, new THREE.PlaneGeometry(0.62, 1.2), door, doorX, 0.62, Dp / 2 + 0.035);
  sphere(g, 0.035, mat(0xd9b35c, { metal: 0.7, rough: 0.3 }), doorX - 0.22, 0.6, Dp / 2 + 0.06, 10);
  // Перила: столбики на каждой ступени, поручень по наклону, тумбы внизу и вверху
  const railZ = Dp / 2 - 0.08, railH = 0.62;
  const baluster = mat(0xf6efe4), rail = mat(0x6e4a33);
  for (let i = 0; i < n; i++) {
    const h = rise * (i + 1) + 0.045;
    cylinder(g, 0.018, 0.018, railH, baluster, stepX(i), h + railH / 2, railZ, 8);
  }
  const first = [stepX(0), rise + railH + 0.05, railZ], last = [stepX(n - 1), rise * n + railH + 0.05, railZ];
  rod(g, first, last, 0.035, rail, 10);
  box(g, 0.12, rise + railH + 0.14, 0.12, rail, stepX(0), (rise + railH + 0.14) / 2, railZ, 0.02);
  sphere(g, 0.07, rail, stepX(0), rise + railH + 0.18, railZ, 12);
  box(g, 0.12, railH + 0.08, 0.12, rail, last[0], rise * n + 0.045 + (railH + 0.08) / 2, railZ, 0.02);
  sphere(g, 0.07, rail, last[0], rise * n + railH + 0.17, railZ, 12);
}

// Коробка для хранения: картонная, створки раскрыты, на боку - наклейка
// «РАЗНОЕ», а изнутри торчит всякое: плакат в рулоне, книжка, плюшевый мишка
function storage_box(g) {
  const kraft = mat(0xc99a62, { rough: 0.95 }), kraftDark = mat(0xa87a46, { rough: 0.95 });
  const W = 0.74, H = 0.58, Dp = 0.66, T = 0.02;
  // Коробка пустая внутри: дно и четыре стенки, а внутри, чуть ниже края, -
  // тёмная «начинка», на которой лежат вещи. Раньше тёмная «внутренность»
  // лежала крышкой прямо в плоскости верха коробки, и они мерцали полосами
  box(g, W, T, Dp, kraft, 0, T / 2, 0, 0.006);
  for (const sz of [-1, 1]) box(g, W, H, T, kraft, 0, H / 2, sz * (Dp / 2 - T / 2), 0.006);
  for (const sx of [-1, 1]) box(g, T, H, Dp - 2 * T, kraft, sx * (W / 2 - T / 2), H / 2, 0, 0.006);
  box(g, W - 2 * T - 0.004, 0.03, Dp - 2 * T - 0.004, mat(0x5a4130, { rough: 1 }), 0, H - 0.085, 0, 0.01);
  // Створки откинуты наружу
  for (const [sx, sz, w, d] of [[1, 0, 0.36, Dp], [-1, 0, 0.36, Dp], [0, 1, W, 0.3], [0, -1, W, 0.3]]) {
    const flap = new THREE.Group();
    flap.position.set(sx * W / 2, H, sz * Dp / 2);
    flap.rotation.set(-sz * 0.55, 0, sx * 0.55);
    g.add(flap);
    box(flap, sx ? w : w - 0.02, 0.012, sz ? d : d - 0.02, sx ? kraft : kraftDark, sx * w / 2, 0, sz * d / 2, 0.004);
  }
  // Скотч и наклейка - чуть над стенкой, не в её плоскости
  box(g, 0.1, H - 0.01, 0.004, mat(0xd8c49a, { rough: 0.5 }), 0, H / 2, Dp / 2 + 0.003, 0).castShadow = false;
  const label = paintedMaterial('storage-label', 256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#fbf7ec';
    roundRect(ctx, 4, 4, w - 8, h - 8, 12);
    ctx.fill();
    ctx.fillStyle = '#2b2f3a';
    ctx.font = 'bold 58px "Comic Sans MS", "Segoe Print", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('РАЗНОЕ', w / 2, h / 2 + 4);
  }, { rough: 0.8 });
  const sticker = place(g, new THREE.PlaneGeometry(0.4, 0.2), label, W / 2 + 0.005, H * 0.5, 0.05);
  sticker.rotation.y = Math.PI / 2;
  sticker.rotation.x = 0.06;
  sticker.castShadow = false;
  // Что торчит из коробки
  const poster = cylinder(g, 0.05, 0.05, 0.62, mat(0x5aa6d8), -0.18, H + 0.12, -0.12, 14);
  poster.rotation.set(0.35, 0, 0.42);
  cylinder(g, 0.052, 0.052, 0.02, mat(0xf2ead8), -0.31, H + 0.36, -0.03, 14).rotation.set(0.35, 0, 0.42);
  const book = box(g, 0.32, 0.4, 0.07, mat(0x7c4fb3), 0.14, H + 0.06, -0.16, 0.015);
  book.rotation.set(-0.25, 0.3, 0.08);
  const bear = new THREE.Group();
  bear.position.set(0.08, H - 0.03, 0.12);
  bear.rotation.set(-0.15, -0.35, 0.12);
  g.add(bear);
  const fur = mat(0xb07a4c, { rough: 1 }), muzzle = mat(0xe9c79c, { rough: 1 });
  sphere(bear, 0.14, fur, 0, 0.1, 0, 16);
  for (const s of [-1, 1]) {
    sphere(bear, 0.05, fur, s * 0.11, 0.21, 0, 10);
    sphere(bear, 0.025, muzzle, s * 0.11, 0.21, 0.03, 8);
    sphere(bear, 0.016, mat(0x1d1a1a), s * 0.05, 0.13, 0.125, 6);
  }
  sphere(bear, 0.055, muzzle, 0, 0.06, 0.12, 10).scale.set(1.2, 0.85, 0.7);
  sphere(bear, 0.02, mat(0x1d1a1a), 0, 0.08, 0.165, 6);
}

// Карта подвала: лист с боксами, проходами и значками - сердечки, ключ,
// сундук, котик, «?» и крестик, - пришпилен к стене, нижний уголок загнулся
function wall_map(g, t) {
  const W = t.w - 0.24, H = t.h - 0.26;
  const art = paintedMaterial('basement-map', 512, 512, (ctx, w, h) => {
    const random = seeded(143);
    ctx.fillStyle = '#ead8ad';
    ctx.beginPath();
    ctx.moveTo(8, 8);
    for (let x = 8; x < w - 8; x += 22) ctx.lineTo(x, 5 + random() * 8);
    for (let y = 8; y < h - 8; y += 22) ctx.lineTo(w - 5 - random() * 8, y);
    for (let x = w - 8; x > 70; x -= 22) ctx.lineTo(x, h - 5 - random() * 8);
    ctx.lineTo(8, h - 70);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(140, 92, 40, 0.16)';
    for (let i = 0; i < 26; i++) {
      ctx.beginPath(); ctx.arc(random() * w, random() * h, 8 + random() * 26, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#4b3826';
    ctx.font = 'bold 40px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.fillText('ПОДВАЛ', w / 2, 58);
    // Боксы 4 × 4 и проходы между ними
    const cell = 94, ox = 72, oy = 96, size = 62;
    const at = (c, r) => [ox + c * cell, oy + r * cell];
    const boxes = [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [3, 1], [1, 2], [2, 2], [3, 2], [3, 0], [0, 2],
      [0, 3], [2, 3], [3, 3]];
    const links = [[[0, 0], [1, 0]], [[1, 0], [2, 0]], [[2, 0], [3, 0]], [[3, 0], [3, 1]], [[0, 0], [0, 1]], [[1, 0], [1, 1]],
      [[1, 1], [1, 2]], [[1, 2], [2, 2]], [[2, 2], [3, 2]], [[3, 1], [3, 2]], [[0, 1], [0, 2]], [[0, 2], [0, 3]],
      [[2, 2], [2, 3]], [[2, 3], [3, 3]]];
    ctx.strokeStyle = '#5a4430';
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    for (const [a, b] of links) {
      const [x1, y1] = at(...a), [x2, y2] = at(...b);
      ctx.beginPath();
      ctx.moveTo(x1 + size / 2, y1 + size / 2);
      ctx.lineTo(x2 + size / 2, y2 + size / 2);
      ctx.stroke();
    }
    for (const [c, r] of boxes) {
      const [x, y] = at(c, r);
      ctx.fillStyle = '#f6ead0';
      roundRect(ctx, x, y, size, size, 12);
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    const mid = (c, r) => at(c, r).map((v) => v + size / 2);
    drawHeart(ctx, ...mid(1, 0), 34, '#d6455c');
    drawHeart(ctx, ...mid(3, 2), 34, '#d6455c');
    // Ключ
    {
      const [x, y] = mid(0, 1);
      ctx.strokeStyle = '#c99a2e'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(x - 12, y, 9, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 3, y); ctx.lineTo(x + 18, y); ctx.lineTo(x + 18, y + 8); ctx.moveTo(x + 10, y); ctx.lineTo(x + 10, y + 7); ctx.stroke();
    }
    // Сундук
    {
      const [x, y] = mid(2, 2);
      ctx.fillStyle = '#8a5a2b'; ctx.fillRect(x - 18, y - 8, 36, 22);
      ctx.fillStyle = '#a8703a'; ctx.beginPath(); ctx.ellipse(x, y - 8, 18, 9, 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#e1b54a'; ctx.fillRect(x - 3, y - 4, 6, 8);
    }
    // Котик
    {
      const [x, y] = mid(3, 1);
      ctx.fillStyle = '#5a4430';
      ctx.beginPath(); ctx.arc(x, y + 4, 15, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x - 14, y - 2); ctx.lineTo(x - 11, y - 18); ctx.lineTo(x - 3, y - 9); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x + 14, y - 2); ctx.lineTo(x + 11, y - 18); ctx.lineTo(x + 3, y - 9); ctx.fill();
      ctx.fillStyle = '#f6ead0';
      ctx.fillRect(x - 7, y + 1, 4, 4); ctx.fillRect(x + 3, y + 1, 4, 4);
    }
    // Фонтан - капля, ловушка - шипы
    {
      const [x, y] = mid(0, 3);
      ctx.fillStyle = '#4f9fd8';
      ctx.beginPath(); ctx.moveTo(x, y - 18); ctx.bezierCurveTo(x + 6, y - 6, x + 14, y, x + 14, y + 7);
      ctx.arc(x, y + 7, 14, 0, Math.PI); ctx.bezierCurveTo(x - 14, y, x - 6, y - 6, x, y - 18); ctx.fill();
    }
    {
      const [x, y] = mid(3, 3);
      ctx.fillStyle = '#6b6f7a';
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath(); ctx.moveTo(x + i * 14 - 7, y + 12); ctx.lineTo(x + i * 14, y - 12); ctx.lineTo(x + i * 14 + 7, y + 12); ctx.fill();
      }
    }
    // Неизвестные боксы - «?»
    ctx.fillStyle = '#5a4430';
    ctx.font = 'bold 40px Georgia, "Times New Roman", serif';
    ctx.textBaseline = 'middle';
    for (const [c, r] of [[3, 0], [0, 2], [1, 2], [2, 3]]) ctx.fillText('?', ...mid(c, r));
    // Крестик и путь к нему пунктиром
    {
      const [x, y] = mid(2, 0);
      ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(x - 13, y - 13); ctx.lineTo(x + 13, y + 13); ctx.moveTo(x + 13, y - 13); ctx.lineTo(x - 13, y + 13); ctx.stroke();
      ctx.strokeStyle = 'rgba(192, 57, 43, 0.75)'; ctx.lineWidth = 4; ctx.setLineDash([9, 8]);
      const [sx, sy] = mid(0, 0);
      ctx.beginPath(); ctx.moveTo(sx, sy + 20); ctx.bezierCurveTo(sx + 60, sy + 70, x - 70, y + 50, x - 6, y + 18); ctx.stroke();
      ctx.setLineDash([]);
    }
    // Стартовый бокс - кружок
    {
      const [x, y] = mid(1, 1);
      ctx.strokeStyle = '#3f7d5a'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(x, y, 14, 0, Math.PI * 2); ctx.stroke();
    }
  }, { rough: 1 });
  place(g, new THREE.PlaneGeometry(W, H), art, 0, 0, 0.014);
  // Загнутый уголок внизу слева
  const fold = new THREE.Shape();
  fold.moveTo(0, 0); fold.lineTo(0.2, 0); fold.lineTo(0, 0.2); fold.closePath();
  const corner = place(g, new THREE.ShapeGeometry(fold), mat(0xd9c38e, { rough: 1 }), -W / 2 + 0.005, -H / 2 + 0.005, 0.03);
  corner.rotation.y = -0.6;
  corner.castShadow = false;
  for (const [sx, sy] of [[-1, 1], [1, 1], [1, -1]]) {
    sphere(g, 0.032, mat(0xd9443d, { rough: 0.4 }), sx * (W / 2 - 0.07), sy * (H / 2 - 0.07), 0.035, 10);
  }
}

// --- награды за ачивки (2026-11-19) ---

// Окованный короб без крышки: дно и четыре стенки толщиной T, на ножках
// высотой y0. Внутри пусто - туда кладут начинку (пасть, золото)
function chestBox(g, W, H, Dp, T, y0, wood, trim) {
  box(g, W, T, Dp, wood, 0, y0 + T / 2, 0, 0.01);
  for (const sz of [-1, 1]) box(g, W, H, T, wood, 0, y0 + H / 2, sz * (Dp / 2 - T / 2), 0.02);
  for (const sx of [-1, 1]) box(g, T, H, Dp - 2 * T, wood, sx * (W / 2 - T / 2), y0 + H / 2, 0, 0.02);
  // Уголки оковки - чуть шире стенок
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    box(g, 0.075, H + 0.012, 0.075, trim, sx * (W / 2 - 0.03), y0 + H / 2, sz * (Dp / 2 - 0.03), 0.015);
  }
}

// Сундук с зубами (награда за «Ну откройся же!»): мимик всё-таки
// раскрылся - крышка откинута, по краям пасти белые клыки, внутри тёмно-
// красное нутро и розовый язык свисает наружу. Глазки - на передней стенке
function teeth_chest(g) {
  const wood = mat(0xa5683c, { rough: 0.72 }), woodDark = mat(0x6b3f24, { rough: 0.8 });
  const iron = mat(0x4b4655, { metal: 0.45, rough: 0.42 }), gold = mat(0xe3b54e, { metal: 0.6, rough: 0.3 });
  const fang = mat(0xfbf6ea, { rough: 0.35 }), flesh = mat(0x5e1528, { rough: 0.9 }), tongue = mat(0xf27f9b, { rough: 0.5 });
  const W = 0.78, Dp = 0.56, H = 0.4, T = 0.05, y0 = 0.06;
  const top = y0 + H;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    sphere(g, 0.06, woodDark, sx * (W / 2 - 0.09), 0.045, sz * (Dp / 2 - 0.09), 10).scale.set(1.1, 0.75, 1.1);
  }
  chestBox(g, W, H, Dp, T, y0, wood, iron);
  box(g, W + 0.012, 0.05, Dp + 0.012, iron, 0, y0 + 0.07, 0, 0.012);
  // Нутро: тёмная пасть чуть ниже края и язык - лежит в ней и свисает спереди
  box(g, W - 2 * T - 0.004, 0.03, Dp - 2 * T - 0.004, flesh, 0, top - 0.12, 0, 0.01);
  const lick = blob(g, 0.12, tongue, 0.04, top - 0.06, 0.02, 0.8, 0.24, 1.5, 1);
  lick.rotation.y = -0.25;
  const tip = blob(g, 0.085, tongue, 0.1, top + 0.005, Dp / 2 - 0.005, 0.85, 0.24, 0.95, 1);
  tip.rotation.x = 0.55;
  box(g, 0.012, 0.012, 0.2, mat(0xc95273, { rough: 0.6 }), 0.06, top - 0.022, 0.08, 0.005).rotation.set(0.12, -0.25, 0);
  // Нижние клыки - по краю короба, торчат вверх; по бокам - пара побольше,
  // а где язык свешивается через край, клыков нет
  const lowFangs = [-0.3, -0.19, -0.08, 0.21, 0.31];
  lowFangs.forEach((x, i) => {
    const big = i === 1 || i === 3;
    cone(g, big ? 0.04 : 0.028, big ? 0.13 : 0.08, fang, x, top + (big ? 0.06 : 0.035), Dp / 2 - T / 2, 8);
  });
  for (const sx of [-1, 1]) for (const z of [-0.12, 0.06]) cone(g, 0.025, 0.07, fang, sx * (W / 2 - T / 2), top + 0.03, z, 8);
  box(g, 0.12, 0.13, 0.03, gold, 0, y0 + 0.16, Dp / 2 + 0.008, 0.012);
  box(g, 0.026, 0.05, 0.02, mat(0x3a2a14), 0, y0 + 0.15, Dp / 2 + 0.024, 0.006);
  // Крышка на петлях сзади, откинута; по её краю - верхние клыки
  const lid = new THREE.Group();
  lid.position.set(0, top, -Dp / 2);
  lid.rotation.x = -1.05;
  g.add(lid);
  box(lid, W, 0.15, Dp, wood, 0, 0.075, Dp / 2, 0.04);
  box(lid, W - 2 * T, 0.02, Dp - 2 * T, flesh, 0, -0.004, Dp / 2, 0.008);
  for (const x of [-0.24, 0.24]) box(lid, 0.07, 0.158, Dp + 0.012, iron, x, 0.075, Dp / 2, 0.012);
  // Глаза в торце верхней створки, прямо над верхними клыками.
  for (const sx of [-1, 1]) {
    sphere(lid, 0.061, fang, sx * 0.15, 0.073, Dp, 16).scale.z = 0.57;
    sphere(lid, 0.032, mat(0x211924), sx * 0.145, 0.069, Dp + 0.03, 12).scale.z = 0.55;
    sphere(lid, 0.011, mat(0xffffff), sx * 0.145 - 0.009, 0.083, Dp + 0.044, 8);
    box(lid, 0.104, 0.018, 0.024, woodDark, sx * 0.15, 0.134, Dp + 0.004, 0.007).rotation.z = sx * 0.26;
  }
  [-0.3, -0.18, -0.06, 0.06, 0.18, 0.3].forEach((x, i) => {
    const big = i === 2 || i === 3;
    const c = cone(lid, big ? 0.036 : 0.026, big ? 0.11 : 0.075, fang, x, -(big ? 0.05 : 0.032), Dp - T / 2, 8);
    c.rotation.x = Math.PI;
  });
}

// Пряжа: нитки намотаны крест-накрест полосами - на клубке они ложатся
// спиралями. Свой материал на каждый цвет
const yarns = new Map();
function yarnMaterial(color) {
  if (!yarns.has(color)) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const base = new THREE.Color(color);
    const css = (c) => `#${c.getHexString()}`;
    ctx.fillStyle = css(base);
    ctx.fillRect(0, 0, size, size);
    ctx.lineWidth = 3;
    for (let pass = 0; pass < 2; pass++) {
      for (let k = -size; k < size * 2; k += 9) {
        ctx.strokeStyle = css(base.clone().multiplyScalar(pass ? 0.8 : 1.12));
        ctx.beginPath();
        ctx.moveTo(k, 0);
        ctx.lineTo(k + (pass ? -size * 0.6 : size * 0.6), size);
        ctx.stroke();
      }
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(2, 1);
    yarns.set(color, new THREE.MeshStandardMaterial({ map: texture, roughness: 1 }));
  }
  return yarns.get(color);
}

// Клубок: шар пряжи и пара витков поверх - видно, что намотан
function yarnBall(g, r, color, x, y, z, turn = 0) {
  const ball = new THREE.Group();
  ball.position.set(x, y, z);
  ball.rotation.set(0.4, turn, 0.3);
  g.add(ball);
  sphere(ball, r, yarnMaterial(color), 0, 0, 0, 20);
  const strand = mat(new THREE.Color(color).multiplyScalar(1.08).getHex(), { rough: 1 });
  for (const [rx, rz] of [[0, 0], [1.1, 0.5], [-0.7, 1.2]]) {
    const ring = torus(ball, r * 1.005, r * 0.06, strand, 0, 0, 0);
    ring.rotation.set(rx, 0, rz);
  }
  return ball;
}

// Клубки ниток (награда «Кошатнику»): плетёная корзинка с клубками разных
// цветов, в розовом торчат спицы. Ещё один клубок укатился на пол, и за ним
// тянется нитка - котики такое любят
function yarn_balls(g) {
  const wicker = mat(0xc89a5f, { rough: 0.9 }), wickerDark = mat(0x9c7140, { rough: 0.95 });
  const bx = -0.08, bz = -0.08;
  lathe(g, [[0, 0.01], [0.2, 0.01], [0.25, 0.04], [0.29, 0.2], [0.3, 0.27], [0.275, 0.27], [0.265, 0.2], [0.225, 0.05], [0, 0.05]],
    wicker, bx, 0, bz, 32);
  for (const y of [0.08, 0.13, 0.18, 0.23]) {
    const ring = torus(g, 0.245 + (y - 0.05) * 0.26, 0.012, wickerDark, bx, y, bz);
    ring.rotation.x = Math.PI / 2;
  }
  const rim = torus(g, 0.29, 0.022, wickerDark, bx, 0.27, bz);
  rim.rotation.x = Math.PI / 2;
  // Клубки в корзинке - горкой
  yarnBall(g, 0.13, 0xf28ab0, bx - 0.09, 0.27, bz - 0.06, 0.3);
  yarnBall(g, 0.12, 0x8fd6c0, bx + 0.11, 0.25, bz - 0.04, 1.2);
  yarnBall(g, 0.115, 0xf6d26b, bx + 0.01, 0.3, bz + 0.12, 2.1);
  yarnBall(g, 0.1, 0xb59ce8, bx + 0.03, 0.4, bz - 0.02, 0.8);
  // Спицы в розовом клубке
  const needle = mat(0xd8dde6, { metal: 0.6, rough: 0.3 });
  for (const [dx, tilt] of [[-0.02, 0.35], [0.03, -0.25]]) {
    const from = [bx - 0.09 + dx, 0.27, bz - 0.06], to = [bx - 0.09 + dx + Math.sin(tilt) * 0.34, 0.27 + 0.3, bz - 0.06 - 0.1];
    rod(g, from, to, 0.01, needle);
    sphere(g, 0.022, mat(0xe8735a, { rough: 0.5 }), ...to, 10);
  }
  // Укатившийся клубок и нитка к нему - по краю корзинки и по полу
  yarnBall(g, 0.11, 0x6fa7e8, 0.3, 0.11, 0.28, 0.6);
  tube(g, [[bx + 0.06, 0.39, bz + 0.12], [bx + 0.2, 0.31, bz + 0.2], [bx + 0.27, 0.22, bz + 0.25], [0.22, 0.03, 0.22],
    [0.14, 0.012, 0.36], [0.22, 0.012, 0.42], [0.3, 0.05, 0.36]], 0.008, mat(0x6fa7e8, { rough: 1 }), { segments: 60, radial: 6 });
}

// Сундук с сокровищами (награда «Ключнику»): окованный, полукруглая крышка
// откинута, внутри - горка золотых монет, в ней самоцветы, корона и нитка
// жемчуга, свисающая через край. Пара монет рассыпалась по полу
function treasure_chest(g, t) {
  const W = t.w - 0.42, Dp = t.d - 0.36, H = 0.5, T = 0.05, y0 = 0.05;
  const wood = mat(0x8a5230, { rough: 0.7 }), gold = mat(0xf2c14e, { metal: 0.65, rough: 0.28 });
  const goldDark = mat(0xc9962e, { metal: 0.6, rough: 0.34 });
  const top = y0 + H;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    box(g, 0.11, y0 + 0.02, 0.11, goldDark, sx * (W / 2 - 0.06), (y0 + 0.02) / 2, sz * (Dp / 2 - 0.06), 0.02);
  }
  chestBox(g, W, H, Dp, T, y0, wood, gold);
  // Оковка: обручи вокруг короба
  for (const x of [-W / 2 + 0.24, W / 2 - 0.24]) box(g, 0.07, H + 0.014, Dp + 0.014, gold, x, y0 + H / 2, 0, 0.012);
  // Нижний пояс - поверх обручей и уголков, а не в их плоскости (иначе мерцал бы)
  box(g, W + 0.026, 0.05, Dp + 0.026, goldDark, 0, y0 + 0.06, 0, 0.012);
  // Замок спереди
  box(g, 0.15, 0.17, 0.03, gold, 0, top - 0.13, Dp / 2 + 0.01, 0.02);
  box(g, 0.03, 0.06, 0.02, mat(0x2a1d10), 0, top - 0.14, Dp / 2 + 0.027, 0.006);
  // Горка монет - золотой холм над краем короба, по нему - монетки
  const hill = sphere(g, 0.5, goldDark, 0, top - 0.05, 0, 24);
  hill.scale.set(W - 2 * T, 0.26, Dp - 2 * T);
  const rnd = seeded(146);
  const coins = [];
  for (let i = 0; i < 150; i++) {
    const a = rnd() * Math.PI * 2, k = Math.sqrt(rnd()) * 0.97;
    const x = Math.cos(a) * k * (W / 2 - T - 0.02), z = Math.sin(a) * k * (Dp / 2 - T - 0.015);
    const y = top - 0.05 + 0.13 * Math.sqrt(Math.max(0, 1 - k * k)) + 0.006;
    coins.push(pose(x, y, z, (rnd() - 0.5) * 1.1, rnd() * 3, (rnd() - 0.5) * 1.1, 0.055, 0.012, 0.055));
  }
  // ...и рассыпанные по полу перед сундуком
  for (const [x, z, ry] of [[-0.42, Dp / 2 + 0.16, 0.3], [-0.3, Dp / 2 + 0.24, 1.2], [0.38, Dp / 2 + 0.12, 2], [0.5, Dp / 2 + 0.22, 0.6],
    [0.16, Dp / 2 + 0.26, 1.7]]) {
    coins.push(pose(x, 0.008, z, 0, ry, 0, 0.055, 0.012, 0.055));
  }
  instanced(g, unitShape('wheel'), gold, coins);
  // Самоцветы
  const gems = [[-0.32, 0.06, 0xe5384f], [0.28, -0.04, 0x3f8bff], [0.02, 0.09, 0x3ccf7a], [-0.12, -0.1, 0xb05cff], [0.46, 0.06, 0xe5384f]];
  for (const [x, z, color] of gems) {
    const gem = place(g, new THREE.OctahedronGeometry(0.06), mat(color, { rough: 0.15, metal: 0.2, emissive: color, glow: 0.25 }),
      x, top + 0.09, z);
    gem.scale.y = 1.3;
    gem.rotation.set(0.3, x * 3, 0.2);
  }
  // Корона набекрень
  const crown = new THREE.Group();
  crown.position.set(-0.08, top + 0.1, -0.02);
  crown.rotation.set(-0.2, 0.4, 0.25);
  g.add(crown);
  cylinder(crown, 0.11, 0.1, 0.07, gold, 0, 0.035, 0, 16);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    cone(crown, 0.025, 0.07, gold, Math.sin(a) * 0.1, 0.1, Math.cos(a) * 0.1, 6);
    sphere(crown, 0.018, mat(i % 2 ? 0x3f8bff : 0xe5384f, { rough: 0.2 }), Math.sin(a) * 0.105, 0.035, Math.cos(a) * 0.105, 8);
  }
  // Нитка жемчуга - из горки через край наружу
  const pearl = mat(0xf7f2ea, { rough: 0.2, metal: 0.05 });
  const path = new THREE.CatmullRomCurve3([[0.3, top + 0.05, 0.02], [0.4, top + 0.02, Dp / 2 - 0.04], [0.43, top - 0.02, Dp / 2 + 0.03],
    [0.45, top - 0.16, Dp / 2 + 0.05], [0.5, top - 0.24, Dp / 2 + 0.04]].map((p) => new THREE.Vector3(...p)));
  const pearls = path.getSpacedPoints(16).map((p) => pose(p.x, p.y, p.z, 0, 0, 0, 0.022));
  instanced(g, unitShape('ball'), pearl, pearls);
  // Полукруглая крышка на петлях сзади - откинута назад
  const lid = new THREE.Group();
  lid.position.set(0, top, -Dp / 2);
  lid.rotation.x = -1.9;
  g.add(lid);
  // Полуцилиндр: ось - вдоль ширины сундука, выпуклостью вверх (пока
  // крышка закрыта), плоской стороной - на петлях к коробу
  const r = Dp / 2;
  const vault = place(lid, new THREE.CylinderGeometry(r, r, W, 28, 1, false, 0, Math.PI), wood, 0, 0, r);
  vault.rotation.z = Math.PI / 2;
  const inner = place(lid, new THREE.PlaneGeometry(W - 0.02, Dp - 0.02), mat(0x5c3418, { rough: 0.9 }), 0, -0.004, r);
  inner.rotation.x = Math.PI / 2;
  for (const x of [-W / 2 + 0.03, -W / 2 + 0.24, W / 2 - 0.24, W / 2 - 0.03]) {
    const band = place(lid, new THREE.CylinderGeometry(r + 0.012, r + 0.012, 0.065, 28, 1, false, 0, Math.PI), gold, x, 0, r);
    band.rotation.z = Math.PI / 2;
  }
}

// Ковёр-сердце (награда «Сердечному богачу»): мягкий, в три слоя -
// малиновый край, светло-розовая середина с маленькими сердечками и красное
// сердце посередине. Смотрит острым концом к зрителю
function rug_heart(g, t) {
  const S = Math.min(t.w, t.d) - 0.3;
  const shape = (k) => {
    const s = new THREE.Shape();
    const p = (x, y) => [x * S * k, y * S * k];
    s.moveTo(...p(0, -0.5));
    s.bezierCurveTo(...p(-0.13, -0.38), ...p(-0.52, -0.12), ...p(-0.5, 0.17));
    s.bezierCurveTo(...p(-0.47, 0.47), ...p(-0.08, 0.52), ...p(0, 0.26));
    s.bezierCurveTo(...p(0.08, 0.52), ...p(0.47, 0.47), ...p(0.5, 0.17));
    s.bezierCurveTo(...p(0.52, -0.12), ...p(0.13, -0.38), ...p(0, -0.5));
    return s;
  };
  const rug = new THREE.Group();
  rug.rotation.y = Math.PI / 4;
  g.add(rug);
  const layer = (k, depth, color, bevel = 0) => {
    const geometry = new THREE.ExtrudeGeometry(shape(k), { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel,
      bevelSegments: 2, curveSegments: 24 });
    geometry.rotateX(-Math.PI / 2);
    const m = place(rug, geometry, mat(color, { rough: 1 }), 0, 0, 0);
    m.castShadow = false;
    return m;
  };
  layer(1, 0.02, 0xd23f6e, 0.012);
  layer(0.86, 0.03, 0xffc7d6, 0.008);
  layer(0.42, 0.04, 0xe8365f, 0.01);
  // Пушистая кайма по краю - валик чуть светлее
  const edge = shape(1).getSpacedPoints(90).map((v) => [v.x, 0.022, -v.y]);
  tube(rug, edge, 0.026, mat(0xe85c88, { rough: 1 }), { closed: true, segments: 120, radial: 8 }).castShadow = false;
  // Маленькие сердечки по светлой середине
  for (const [x, y, k] of [[-0.26, 0.2, 1], [0.26, 0.2, 1], [-0.17, -0.12, 0.8], [0.17, -0.12, 0.8], [0, 0.36, 0.7], [0, -0.33, 0.6]]) {
    const small = heart(rug, 0.13 * k, mat(0xf26d95, { rough: 0.8 }), x * S, 0.045, -y * S);
    small.rotation.x = -Math.PI / 2;
    small.scale.z = 0.12 * k;
    small.castShadow = false;
  }
}

// Игровая консоль (награда за «Конами-код»): ретро-приставка с картриджем,
// кнопками и красным огоньком, а перед ней на полу - два геймпада на
// проводах, с крестовиной и кнопками
function game_console(g) {
  const shell = mat(0xdcd8e2, { rough: 0.55 }), shellDark = mat(0x8c8799, { rough: 0.6 }), black = mat(0x27252e, { rough: 0.5 });
  const cz = -0.16;
  box(g, 0.6, 0.13, 0.4, shell, 0, 0.065, cz, 0.03);
  box(g, 0.6, 0.03, 0.4, shellDark, 0, 0.015, cz, 0.01);
  box(g, 0.44, 0.012, 0.26, mat(0xc9c4d1, { rough: 0.5 }), 0, 0.131, cz + 0.02, 0.005);
  // Картридж в щели
  box(g, 0.28, 0.024, 0.07, black, 0, 0.14, cz - 0.07, 0.006);
  box(g, 0.24, 0.19, 0.045, mat(0x7b4fd6, { rough: 0.55 }), 0, 0.235, cz - 0.07, 0.012);
  const label = paintedMaterial('console-cart', 256, 192, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#3b2a6b');
    sky.addColorStop(1, '#ff6fb0');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffe27a';
    ctx.beginPath(); ctx.arc(w / 2, h * 0.62, 46, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#2b1f4f';
    for (let i = 0; i < 6; i++) ctx.fillRect(0, h * 0.62 + i * 11, w, 4);
    ctx.fillStyle = '#ffffff';
    ctx.font = "900 34px 'Rubik', 'Segoe UI', sans-serif";
    ctx.textAlign = 'center';
    ctx.fillText('ПОДВАЛ', w / 2, 44);
  }, { rough: 0.6 });
  place(g, new THREE.PlaneGeometry(0.19, 0.14), label, 0, 0.245, cz - 0.07 + 0.0235).castShadow = false;
  // Кнопки и огонёк
  box(g, 0.07, 0.02, 0.05, shellDark, -0.2, 0.135, cz + 0.12, 0.008);
  box(g, 0.07, 0.02, 0.05, shellDark, 0.2, 0.135, cz + 0.12, 0.008);
  sphere(g, 0.014, mat(0xff4d5e, { emissive: 0xff2a3a, glow: 1.6 }), -0.24, 0.1, cz + 0.2, 8);
  glow(g, 0xff4d5e, 0.18, -0.24, 0.1, cz + 0.21, 0.55);
  for (const x of [-0.12, 0.12]) box(g, 0.08, 0.035, 0.012, black, x, 0.055, cz + 0.2, 0.004);
  // Геймпады с проводами
  const pad = (x, z, turn, cable) => {
    const p = new THREE.Group();
    p.position.set(x, 0, z);
    p.rotation.y = turn;
    g.add(p);
    box(p, 0.24, 0.035, 0.1, shell, 0, 0.02, 0, 0.016);
    box(p, 0.1, 0.008, 0.07, black, 0.005, 0.039, 0.0, 0.003);
    box(p, 0.055, 0.012, 0.018, black, -0.07, 0.042, 0, 0.004);
    box(p, 0.018, 0.012, 0.055, black, -0.07, 0.042, 0, 0.004);
    for (const [bx, color] of [[0.055, 0xe5384f], [0.088, 0x3f8bff]]) cylinder(p, 0.014, 0.014, 0.014, mat(color, { rough: 0.4 }), bx, 0.043, 0.012, 12);
    for (const sx of [-1, 1]) box(p, 0.02, 0.006, 0.008, shellDark, sx * 0.016, 0.046, -0.022, 0.003);
    tube(g, cable, 0.008, black, { segments: 50, radial: 6 });
  };
  pad(-0.2, 0.26, 0.35, [[-0.08, 0.05, cz + 0.2], [-0.1, 0.012, 0.12], [-0.3, 0.012, 0.2], [-0.27, 0.02, 0.24]]);
  pad(0.22, 0.3, -0.5, [[0.08, 0.05, cz + 0.2], [0.12, 0.012, 0.1], [0.32, 0.012, 0.14], [0.3, 0.02, 0.24]]);
}

// Обои: уголок комнаты, оклеенный ими, и рулон перед ним
function wallpaper(g, t) {
  const theme = applyFinish(DEFAULT_THEME, t);
  const W = 1.0, H = 1.15, T = 0.07, y0 = 0.08;
  box(g, W + T, y0, W + T, mat(0x9aa1ad), -T / 2, y0 / 2, -T / 2, 0.02);
  box(g, T, H, W + T, mat(theme.wallLeft), -W / 2 - T / 2, y0 + H / 2, -T / 2, 0.01);
  box(g, W, H, T, mat(theme.wallRight), 0, y0 + H / 2, -W / 2 - T / 2, 0.01);
  const paper = (color) => {
    const material = new THREE.MeshStandardMaterial({
      map: wallTexture(theme, { background: color, repeat: [W / 0.7, H / 0.7] }), roughness: 0.9,
    });
    if (theme.patternGlow) {
      material.emissiveMap = material.map;
      material.emissive = new THREE.Color(0xffffff);
      material.emissiveIntensity = theme.patternGlow * 0.6;
    }
    return material;
  };
  const left = place(g, new THREE.PlaneGeometry(W, H), paper(theme.wallLeft), -W / 2 + 0.003, y0 + H / 2, 0);
  left.rotation.y = Math.PI / 2;
  place(g, new THREE.PlaneGeometry(W, H), paper(theme.wallRight), 0, y0 + H / 2, -W / 2 + 0.003);
  // Торцы и плинтус
  box(g, T + 0.02, 0.05, W + T + 0.02, mat(theme.trim), -W / 2 - T / 2, y0 + H + 0.025, -T / 2, 0.01);
  box(g, W + 0.02, 0.05, T + 0.02, mat(theme.trim), 0, y0 + H + 0.025, -W / 2 - T / 2, 0.01);
  box(g, 0.03, 0.08, W, mat(theme.baseboard), -W / 2 + 0.015, y0 + 0.04, 0, 0.005);
  box(g, W, 0.08, 0.03, mat(theme.baseboard), 0, y0 + 0.04, -W / 2 + 0.015, 0.005);
  // Рулон обоев
  const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.72, 24), [
    new THREE.MeshStandardMaterial({ map: wallTexture(theme, { background: theme.wallLeft, repeat: [1.6, 1.4] }), roughness: 0.9 }),
    mat(0xf3ede2), mat(0xf3ede2),
  ]);
  roll.rotation.z = Math.PI / 2;
  roll.rotation.y = -0.35;
  roll.position.set(0.12, y0 + 0.11, 0.3);
  roll.castShadow = roll.receiveShadow = true;
  g.add(roll);
}

// Пол: кусок пола 2×2 клетки на подставке
const floorSamples = new Map();
function flooring(g, t) {
  const theme = applyFinish(DEFAULT_THEME, t);
  const key = JSON.stringify([theme.floor, theme.floor2, theme.floor3, theme.floorStyle]);
  if (!floorSamples.has(key)) {
    const texture = floorTexture(theme).clone();
    texture.repeat.set(0.25, 0.25);
    texture.offset.set(0.375, 0.375);
    texture.needsUpdate = true;
    floorSamples.set(key, texture);
  }
  const S = 1.2;
  box(g, S + 0.1, 0.12, S + 0.1, mat(theme.base), 0, 0.06, 0, 0.03);
  const [h, s, l] = theme.floor;
  const side = mat(new THREE.Color().setHSL(h / 360, s / 100, (l / 100) * 0.72).getHex());
  const top = floorMaterial(theme, floorSamples.get(key));
  const slab = new THREE.Mesh(new THREE.BoxGeometry(S, 0.1, S), [side, side, top, side, side, side]);
  slab.position.y = 0.17;
  slab.castShadow = slab.receiveShadow = true;
  g.add(slab);
}

// Предмет без своей модели - просто блок нужного размера
function fallback(g, t) {
  if (t.surface === 'wall') box(g, t.w - 0.1, t.h - 0.1, 0.1, mat(C.white), 0, 0, 0.05);
  else box(g, t.w - 0.1, t.height || 1, t.d - 0.1, mat(C.white), 0, (t.height || 1) / 2, 0);
}

const BUILDERS = {
  bed, desk, chair, bookshelf, tvstand, drawers, beanbag, plant, lamp, rug, neon, poster, wallshelf,
  counter_light, showcase_light, mannequin, clothes_rack, mirror_stand, flower_box, rug_cloud, sign_light, garland,
  counter_dark, pedestal, potion_shelf, candelabra, cauldron, crystals, rug_stars, sign_dark, curtains,
  sofa, armchair, coffee_table, wardrobe, minifridge, aquarium, arcade, synth, guitar, cat_tree, fireplace,
  mic_stand, ring_light, cactus, monstera, pouf, globe, telescope, lava_lamp, speaker, gaming_pc, rug_round, rug_stripes,
  clock, window: windowNight, painting, neon_heart, darts, bulb_lights, onair, trophy_shelf, treasure_map,
  bed_small, desk_monitor, office_chair, bonsai, flower_vase, football, easel, yoga_mat, bike, pottery_wheel,
  sewing_machine, camera, chess_table, board_games, fishing_rod, rug_egg, xmas_tree, record_player, rug_meadow, egg_chair,
  star_garland, stained_glass, dreamcatcher, cobweb, katana, ivy_vines, mirror_tall, crystal_shelf, car_shelf, hanging_plant,
  plush_shelf, lenivka_collection, wall_fan, vinyl_wall, moodboard, companion_cube, traffic_cone, question_block, junimo, tetris_pouf, mc_torch,
  leshy_mask, apple_tree, sun_lamp, neon_palm, life_crystal, banner,
  safe, lenivka_figure, wall_compass, spiked_rug, grand_wardrobe, staircase, storage_box, wall_map,
  teeth_chest, yarn_balls, treasure_chest, rug_heart, game_console, generals_poster, loudgames_neon,
};

// Обои и пол - образцы по их цветам, у всех одинаковые
const SURFACE_BUILDERS = { wallpaper, flooring };

export function buildModel(type) {
  const group = new THREE.Group();
  (BUILDERS[type.id] || SURFACE_BUILDERS[type.surface] || fallback)(group, type);
  group.userData.typeId = type.id;
  return group;
}

// Есть ли у предмета своя модель - без неё он рисуется белым блоком
export function hasModel(type) {
  return Boolean(BUILDERS[type.id] || SURFACE_BUILDERS[type.surface]);
}
