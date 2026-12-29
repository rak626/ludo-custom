import {
  CELL, BOARD_PX, TRACK_COORDS, HOME_LANE_COORDS, BASE_RECTS, BASE_SLOTS,
  START, SAFE, COLORS, COLOR_HEX, COLOR_DARK,
} from '../engine/index.js';

const START_SET = new Set(Object.values(START));
const rgbCache = new Map();

function rgb(hex) {
  let v = rgbCache.get(hex);
  if (!v) {
    const n = parseInt(hex.slice(1), 16);
    v = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    rgbCache.set(hex, v);
  }
  return v;
}

function shade(hex, amount) {
  const [r, g, b] = rgb(hex);
  const target = amount >= 0 ? 255 : 0;
  const t = Math.abs(amount);
  const mix = (c) => Math.round(c + (target - c) * t);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

function rgba(hex, alpha) {
  const [r, g, b] = rgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function star(ctx, cx, cy, outer, inner, points = 5) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / points;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function chevron(ctx, cx, cy, dx, dy, size, color, lineWidth) {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const tipX = cx + ux * size * 0.45;
  const tipY = cy + uy * size * 0.45;
  const baseX = cx - ux * size * 0.35;
  const baseY = cy - uy * size * 0.35;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(baseX + px * size * 0.42, baseY + py * size * 0.42);
  ctx.lineTo(tipX, tipY);
  ctx.lineTo(baseX - px * size * 0.42, baseY - py * size * 0.42);
  ctx.stroke();
  ctx.restore();
}

function drawBases(ctx) {
  for (const color of COLORS) {
    const { x, y, w, h } = BASE_RECTS[color];
    const px = x * CELL + 6;
    const py = y * CELL + 6;
    const pw = w * CELL - 12;
    const ph = h * CELL - 12;

    ctx.save();
    ctx.shadowColor = 'rgba(110, 55, 25, 0.30)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    const grad = ctx.createLinearGradient(px, py, px, py + ph);
    grad.addColorStop(0, shade(COLOR_HEX[color], 0.22));
    grad.addColorStop(0.5, COLOR_HEX[color]);
    grad.addColorStop(1, COLOR_DARK[color]);
    roundRect(ctx, px, py, pw, ph, 22);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundRect(ctx, px, py, pw, ph, 22);
    ctx.clip();
    const gloss = ctx.createLinearGradient(px, py, px + pw * 0.6, py + ph * 0.55);
    gloss.addColorStop(0, 'rgba(255,255,255,0.40)');
    gloss.addColorStop(0.45, 'rgba(255,255,255,0.07)');
    gloss.addColorStop(1, 'rgba(0,0,0,0.07)');
    ctx.fillStyle = gloss;
    ctx.fillRect(px, py, pw, ph);
    ctx.restore();

    roundRect(ctx, px + 1.5, py + 1.5, pw - 3, ph - 3, 21);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    const inset = 17;
    const tx = px + inset;
    const ty = py + inset + 2;
    const tw = pw - inset * 2;
    const th = ph - inset * 2 - 2;
    ctx.save();
    ctx.shadowColor = 'rgba(65, 25, 35, 0.28)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    const tray = ctx.createLinearGradient(tx, ty, tx, ty + th);
    tray.addColorStop(0, shade(COLOR_HEX[color], 0.80));
    tray.addColorStop(1, shade(COLOR_HEX[color], 0.66));
    roundRect(ctx, tx, ty, tw, th, 16);
    ctx.fillStyle = tray;
    ctx.fill();
    ctx.restore();

    roundRect(ctx, tx + 1.5, ty + 1.5, tw - 3, th - 3, 15);
    ctx.strokeStyle = 'rgba(255,255,255,0.62)';
    ctx.lineWidth = 2;
    ctx.stroke();

    for (const [gx, gy] of BASE_SLOTS[color]) {
      const cx = gx * CELL;
      const cy = gy * CELL;
      const r = CELL * 0.56;
      ctx.save();
      ctx.shadowColor = rgba(COLOR_DARK[color], 0.35);
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = shade(COLOR_HEX[color], 0.52);
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(cx, cy, r - 4, 0, Math.PI * 2);
      ctx.fillStyle = rgba(COLOR_HEX[color], 0.20);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, r - 1.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}

function drawTrack(ctx) {
  TRACK_COORDS.forEach(([gx, gy], abs) => {
    const x = gx * CELL;
    const y = gy * CELL;
    const pad = 1.4;
    const s = CELL - pad * 2;
    const owner = COLORS.find((c) => START[c] === abs);
    const safe = SAFE.has(abs);
    const cx = x + CELL / 2;
    const cy = y + CELL / 2;

    if (owner) {
      ctx.save();
      ctx.shadowColor = rgba(COLOR_DARK[owner], 0.35);
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 2;
      const grad = ctx.createLinearGradient(x, y, x, y + CELL);
      grad.addColorStop(0, shade(COLOR_HEX[owner], 0.28));
      grad.addColorStop(1, COLOR_HEX[owner]);
      roundRect(ctx, x + pad, y + pad, s, s, 8);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();

      roundRect(ctx, x + pad + 1, y + pad + 1, s - 2, s - 2, 7);
      ctx.strokeStyle = 'rgba(255,255,255,0.72)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      star(ctx, cx, cy, CELL * 0.30, CELL * 0.135);
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.fill();
      return;
    }

    const grad = ctx.createLinearGradient(x, y, x, y + CELL);
    grad.addColorStop(0, '#fffdf8');
    grad.addColorStop(1, safe ? '#fff3d6' : '#f9eedf');
    roundRect(ctx, x + pad, y + pad, s, s, 7);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = safe ? '#e6bb72' : '#dec7ae';
    ctx.lineWidth = safe ? 1.8 : 1.3;
    ctx.stroke();

    if (safe) {
      ctx.save();
      ctx.shadowColor = 'rgba(180, 110, 15, 0.32)';
      ctx.shadowBlur = 3;
      ctx.shadowOffsetY = 1.5;
      star(ctx, cx, cy, CELL * 0.30, CELL * 0.135);
      ctx.fillStyle = '#f4ae2f';
      ctx.fill();
      ctx.restore();
      star(ctx, cx, cy - 1, CELL * 0.13, CELL * 0.06);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fill();
    }
  });
}

function drawHomeLanes(ctx) {
  for (const color of COLORS) {
    const lane = HOME_LANE_COORDS[color];
    lane.forEach(([gx, gy], i) => {
      const x = gx * CELL;
      const y = gy * CELL;
      const pad = 1.4;
      const s = CELL - pad * 2;
      const cx = x + CELL / 2;
      const cy = y + CELL / 2;

      ctx.save();
      ctx.shadowColor = rgba(COLOR_DARK[color], 0.28);
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 2;
      const grad = ctx.createLinearGradient(x, y, x + CELL, y + CELL);
      grad.addColorStop(0, shade(COLOR_HEX[color], 0.26));
      grad.addColorStop(0.55, COLOR_HEX[color]);
      grad.addColorStop(1, shade(COLOR_HEX[color], -0.06));
      roundRect(ctx, x + pad, y + pad, s, s, 8);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();

      roundRect(ctx, x + pad + 1.2, y + pad + 1.2, s - 2.4, s - 2.4, 7);
      ctx.strokeStyle = 'rgba(255,255,255,0.58)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      const next = lane[i + 1];
      const dx = next ? next[0] + 0.5 - (gx + 0.5) : 7.5 - (gx + 0.5);
      const dy = next ? next[1] + 0.5 - (gy + 0.5) : 7.5 - (gy + 0.5);
      chevron(ctx, cx, cy, dx, dy, CELL * 0.46, 'rgba(255,255,255,0.42)', 3.2);
    });
  }
}

function drawCenter(ctx) {
  const x0 = 6 * CELL;
  const y0 = 6 * CELL;
  const x1 = 9 * CELL;
  const y1 = 9 * CELL;
  const mx = 7.5 * CELL;
  const my = 7.5 * CELL;

  const triangles = [
    { color: 'Red', pts: [[x0, y0], [x0, y1], [mx, my]], from: [x0, my] },
    { color: 'Green', pts: [[x0, y0], [x1, y0], [mx, my]], from: [mx, y0] },
    { color: 'Yellow', pts: [[x1, y0], [x1, y1], [mx, my]], from: [x1, my] },
    { color: 'Blue', pts: [[x0, y1], [x1, y1], [mx, my]], from: [mx, y1] },
  ];

  ctx.save();
  ctx.shadowColor = 'rgba(80, 40, 20, 0.28)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  roundRect(ctx, x0, y0, x1 - x0, y1 - y0, 12);
  ctx.fillStyle = '#fff8ec';
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRect(ctx, x0, y0, x1 - x0, y1 - y0, 12);
  ctx.clip();
  for (const tri of triangles) {
    const grad = ctx.createLinearGradient(tri.from[0], tri.from[1], mx, my);
    grad.addColorStop(0, shade(COLOR_HEX[tri.color], 0.26));
    grad.addColorStop(0.55, COLOR_HEX[tri.color]);
    grad.addColorStop(1, shade(COLOR_HEX[tri.color], -0.08));
    ctx.beginPath();
    ctx.moveTo(tri.pts[0][0], tri.pts[0][1]);
    ctx.lineTo(tri.pts[1][0], tri.pts[1][1]);
    ctx.lineTo(tri.pts[2][0], tri.pts[2][1]);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.88)';
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  const glow = ctx.createRadialGradient(mx - 14, my - 18, 4, mx, my, 78);
  glow.addColorStop(0, 'rgba(255,255,255,0.30)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(mx, my, 7, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

export function drawBoard(ctx) {
  ctx.save();
  roundRect(ctx, 0, 0, BOARD_PX, BOARD_PX, 20);
  ctx.clip();

  const bg = ctx.createLinearGradient(0, 0, 0, BOARD_PX);
  bg.addColorStop(0, '#fffbf2');
  bg.addColorStop(1, '#f7ead8');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, BOARD_PX, BOARD_PX);

  drawBases(ctx);
  drawTrack(ctx);
  drawHomeLanes(ctx);
  drawCenter(ctx);

  roundRect(ctx, 2.5, 2.5, BOARD_PX - 5, BOARD_PX - 5, 18);
  ctx.strokeStyle = 'rgba(140, 88, 45, 0.30)';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();
}
