import {
  CELL, BASE_RECTS, COLOR_HEX, COLOR_DARK, TURN_TIME_MS,
} from '../engine/index.js';

// One die sits at the centre of each player's base, between their four
// resting tokens. Fixed orientation: Red top-left, Green top-right,
// Yellow bottom-right, Blue bottom-left.
export const DICE_CENTERS = Object.fromEntries(
  Object.entries(BASE_RECTS).map(([color, r]) => [
    color,
    [(r.x + r.w / 2) * CELL, (r.y + r.h / 2) * CELL],
  ]),
);

const PIPS = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

const TUMBLE_FACES = [6, 3, 5, 2, 4, 1, 6, 4];

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shade(hex, amount) {
  const [r, g, b] = rgb(hex);
  const target = amount >= 0 ? 255 : 0;
  const t = Math.abs(amount);
  const mix = (c) => Math.round(c + (target - c) * t);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawPips(ctx, size, color, value, active) {
  if (value == null || !PIPS[value]) {
    // Blank face: faint placeholder dots.
    ctx.fillStyle = 'rgba(51, 36, 77, 0.20)';
    const off = size * 0.19;
    for (const [dx, dy] of [[-off, -off], [off, -off], [-off, off], [off, off], [0, 0]]) {
      ctx.beginPath();
      ctx.arc(dx, dy, size * 0.045, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }
  for (const [gx, gy] of PIPS[value]) {
    const px = gx * size * 0.27;
    const py = gy * size * 0.27;
    const r = value === 1 ? size * 0.13 : size * 0.082;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    if (value === 1) {
      ctx.fillStyle = COLOR_DARK[color];
    } else {
      ctx.fillStyle = active ? 'rgba(43, 27, 77, 0.92)' : 'rgba(43, 27, 77, 0.5)';
    }
    ctx.fill();
    if (value !== 1) {
      ctx.beginPath();
      ctx.arc(px - r * 0.3, py - r * 0.35, r * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = active ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.22)';
      ctx.fill();
    }
  }
}

function drawDieBody(ctx, size, color, value, active, sweepPhase) {
  const half = size / 2;
  const radius = size * 0.22;

  ctx.save();
  ctx.shadowColor = active ? 'rgba(255, 170, 0, 0.45)' : 'rgba(80, 40, 20, 0.28)';
  ctx.shadowBlur = active ? 14 : 7;
  ctx.shadowOffsetY = 4;
  const grad = ctx.createLinearGradient(0, -half, 0, half);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.45, shade(COLOR_HEX[color], 0.78));
  grad.addColorStop(1, shade(COLOR_HEX[color], 0.52));
  roundRectPath(ctx, -half, -half, size, size, radius);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();

  // Clip interior effects to the die face.
  ctx.save();
  roundRectPath(ctx, -half, -half, size, size, radius);
  ctx.clip();

  if (active) {
    // Rolling shine that sweeps across the active die (common animation).
    const span = size * 2.4;
    const sx = -span / 2 + sweepPhase * span - size * 0.5;
    const band = ctx.createLinearGradient(sx, 0, sx + size * 0.55, 0);
    band.addColorStop(0, 'rgba(255,255,255,0)');
    band.addColorStop(0.5, 'rgba(255,255,255,0.55)');
    band.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save();
    ctx.transform(1, 0, -0.35, 1, 0, 0);
    ctx.fillStyle = band;
    ctx.fillRect(sx, -half, size * 0.55, size);
    ctx.restore();
  }

  // Colour strip along the bottom edge, tinted per player.
  const strip = ctx.createLinearGradient(0, half - size * 0.16, 0, half);
  strip.addColorStop(0, COLOR_HEX[color]);
  strip.addColorStop(1, COLOR_DARK[color]);
  ctx.fillStyle = strip;
  ctx.globalAlpha = active ? 0.95 : 0.7;
  ctx.fillRect(-half, half - size * 0.13, size, size * 0.13);
  ctx.globalAlpha = 1;

  // Top bevel highlight.
  roundRectPath(ctx, -half + 2, -half + 2, size - 4, size - 4, radius * 0.85);
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  drawPips(ctx, size, color, value, active);
  ctx.restore();

  roundRectPath(ctx, -half, -half, size, size, radius);
  ctx.strokeStyle = active ? COLOR_DARK[color] : 'rgba(120, 85, 50, 0.45)';
  ctx.lineWidth = active ? 3 : 1.8;
  ctx.stroke();
}

function drawTimerRect(ctx, cx, cy, size, remainingMs, now) {
  if (remainingMs == null) return;
  const inset = size * 0.16;
  const w = size + inset * 2;
  const x = cx - w / 2;
  const y = cy - w / 2;
  const r = 16;
  const fraction = Math.max(0, Math.min(1, remainingMs / TURN_TIME_MS));
  const perimeter = 4 * (w - 2 * r) + 2 * Math.PI * r;
  const low = remainingMs <= 5000;
  const pulse = low ? 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(now / 110)) : 1;
  const color = low ? '#ef3b5f' : fraction <= 0.5 ? '#ffb703' : '#12b76a';

  // Faint full rectangle track.
  roundRectPath(ctx, x, y, w, w, r);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 5;
  ctx.stroke();

  // Countdown progress along the rectangle, draining clockwise from the top.
  ctx.save();
  ctx.globalAlpha = pulse;
  roundRectPath(ctx, x, y, w, w, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.setLineDash([Math.max(0.01, fraction * perimeter), perimeter]);
  ctx.lineDashOffset = 0;
  ctx.stroke();
  ctx.restore();
}

function tumbleFace(progress, finalValue) {
  const idx = Math.min(TUMBLE_FACES.length - 1, Math.floor(progress * TUMBLE_FACES.length));
  let face = TUMBLE_FACES[idx];
  if (face === finalValue && progress < 0.8) face = (face % 6) + 1;
  return face;
}

export function drawDice(ctx, state, opts = {}) {
  const now = opts.now ?? performance.now();
  const dieAnim = opts.dieAnim || null;
  const remainingMs = opts.remainingMs ?? null;

  for (const player of state.players) {
    const [cx, cy] = DICE_CENTERS[player.color];
    if (!cx) continue;
    const isActive = player.id === state.current && state.phase !== 'gameover';

    let value;
    if (dieAnim && dieAnim.pid === player.id) {
      value = tumbleFace(dieAnim.progress, dieAnim.finalValue);
    } else if (dieAnim) {
      value = dieAnim.prevValue ?? null;
    } else {
      value = state.dice?.lastRoll ?? null;
    }

    const size = isActive ? 58 : 52;
    const sweepPhase = (now % 1600) / 1600;

    ctx.save();
    ctx.translate(cx, cy);

    if (isActive) {
      // Soft halo behind the active die.
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.78, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 190, 40, ${0.16 + 0.05 * Math.sin(now / 350)})`;
      ctx.fill();
      drawTimerRect(ctx, 0, 0, size, remainingMs, now);
      if (remainingMs != null) {
        const label = `${(remainingMs / 1000).toFixed(1)}s`;
        ctx.font = '800 13px system-ui, sans-serif';
        const tw = ctx.measureText(label).width + 18;
        const pillY = size / 2 + 25;
        roundRectPath(ctx, -tw / 2, pillY - 11, tw, 22, 11);
        ctx.fillStyle = 'rgba(43, 27, 77, 0.85)';
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, 0, pillY + 1);
      }
    }

    if (dieAnim && dieAnim.pid === player.id && dieAnim.progress < 1) {
      const p = dieAnim.progress;
      const angle = Math.sin(p * Math.PI * 3) * (1 - p) * 0.5;
      const scale = 1 + Math.sin(p * Math.PI) * 0.22;
      ctx.rotate(angle);
      ctx.scale(scale, scale);
    }

    drawDieBody(ctx, size, player.color, value, isActive, sweepPhase);
    ctx.restore();
  }
}
