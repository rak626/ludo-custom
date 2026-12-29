import {
  CELL, TRACK_COORDS, HOME_LANE_COORDS, COLOR_HEX, COLOR_DARK,
  absSquare, tokenGridPoint, OUTER_LAST, HOME_CENTER,
} from '../engine/index.js';

export const tokenKey = (pid, index) => `${pid}:${index}`;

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

export function buildTokenViews(state, overrides = null) {
  const views = [];
  const groups = new Map();

  for (const player of state.players) {
    const tokens = state.tokens[player.id];
    for (let i = 0; i < tokens.length; i++) {
      const pos = tokens[i];
      const view = {
        key: tokenKey(player.id, i),
        pid: player.id,
        color: player.color,
        index: i,
        pos,
      };
      if (pos >= 0 && pos <= OUTER_LAST) {
        const abs = absSquare(player.color, pos);
        if (!groups.has(abs)) groups.set(abs, []);
        groups.get(abs).push(view);
      } else {
        const [x, y] = tokenGridPoint(player.color, pos, i);
        view.x = x;
        view.y = y;
        view.scale = 1;
        view.rPx = pos === HOME_CENTER ? CELL * 0.23 : CELL * 0.34;
      }
      views.push(view);
    }
  }

  for (const [abs, list] of groups) {
    const [cx, cy] = TRACK_COORDS[abs];
    const center = [cx + 0.5, cy + 0.5];
    const n = list.length;
    const offset = n <= 1 ? 0 : n === 2 ? 0.16 : 0.19;
    list.forEach((view, idx) => {
      const angle = -Math.PI / 2 + (idx * Math.PI * 2) / n;
      view.x = center[0] + Math.cos(angle) * offset;
      view.y = center[1] + Math.sin(angle) * offset;
      view.scale = n === 1 ? 1 : n === 2 ? 0.8 : 0.7;
      view.rPx = CELL * 0.34 * view.scale;
    });
  }

  if (overrides) {
    for (const view of views) {
      const point = overrides.get(view.key);
      if (point) {
        view.x = point[0];
        view.y = point[1];
        view.scale = 1;
        view.rPx = CELL * 0.34;
      }
    }
  }
  return views;
}

function drawPawn(ctx, px, py, r, color) {
  const base = COLOR_HEX[color];
  const dark = COLOR_DARK[color];

  // Ground shadow.
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(px, py + r * 0.76, r * 0.95, r * 0.36, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(46, 18, 66, 0.28)';
  ctx.fill();
  ctx.restore();

  // Foot / base flange.
  const flange = ctx.createRadialGradient(
    px - r * 0.36, py + r * 0.38, r * 0.08,
    px, py + r * 0.5, r * 1.05,
  );
  flange.addColorStop(0, shade(base, 0.45));
  flange.addColorStop(0.55, base);
  flange.addColorStop(1, dark);
  ctx.beginPath();
  ctx.ellipse(px, py + r * 0.5, r * 0.9, r * 0.43, 0, 0, Math.PI * 2);
  ctx.fillStyle = flange;
  ctx.fill();
  ctx.strokeStyle = dark;
  ctx.lineWidth = Math.max(1.1, r * 0.13);
  ctx.stroke();

  // Pawn body + head silhouette.
  ctx.beginPath();
  ctx.moveTo(px - r * 0.8, py + r * 0.48);
  ctx.bezierCurveTo(px - r * 0.78, py + r * 0.06, px - r * 0.4, py + r * 0.04, px - r * 0.35, py - r * 0.2);
  ctx.bezierCurveTo(px - r * 0.96, py - r * 0.44, px - r * 0.82, py - r * 1.12, px, py - r * 1.12);
  ctx.bezierCurveTo(px + r * 0.82, py - r * 1.12, px + r * 0.96, py - r * 0.44, px + r * 0.35, py - r * 0.2);
  ctx.bezierCurveTo(px + r * 0.4, py + r * 0.04, px + r * 0.78, py + r * 0.06, px + r * 0.8, py + r * 0.48);
  ctx.closePath();

  const body = ctx.createRadialGradient(
    px - r * 0.36, py - r * 0.62, r * 0.08,
    px, py - r * 0.2, r * 1.55,
  );
  body.addColorStop(0, shade(base, 0.62));
  body.addColorStop(0.32, shade(base, 0.18));
  body.addColorStop(0.72, base);
  body.addColorStop(1, shade(base, -0.22));
  ctx.fillStyle = body;
  ctx.fill();
  ctx.strokeStyle = dark;
  ctx.lineWidth = Math.max(1.2, r * 0.13);
  ctx.stroke();

  // Specular highlights.
  ctx.beginPath();
  ctx.ellipse(px - r * 0.33, py - r * 0.64, r * 0.27, r * 0.18, -0.55, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(px + r * 0.34, py - r * 0.68, r * 0.1, r * 0.07, -0.55, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(px - r * 0.42, py + r * 0.4, r * 0.2, r * 0.075, -0.25, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.fill();
}

export function drawTokens(ctx, state, opts = {}) {
  const views = buildTokenViews(state, opts.overrides || null);
  const movable = opts.movable || new Set();
  const activePid = opts.activePid;
  const selected = opts.selectedKey;

  const isHighlighted = (v) => v.pid === activePid && movable.has(v.index);

  // Halos first so the pawns sit cleanly on top.
  for (const view of views) {
    if (!isHighlighted(view) && selected !== view.key) continue;
    const px = view.x * CELL;
    const py = view.y * CELL;
    const r = view.rPx;
    const isSelected = selected === view.key;
    ctx.beginPath();
    ctx.arc(px, py - r * 0.05, r * 1.38, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 210, 63, 0.34)';
    ctx.fill();
    ctx.strokeStyle = isSelected ? '#3b0764' : '#ffb703';
    ctx.lineWidth = isSelected ? 4.2 : 3.2;
    ctx.stroke();
  }

  // Draw highlighted pawns last so they sit above any neighbors.
  const ordered = [...views].sort(
    (a, b) => Number(isHighlighted(a) || selected === a.key) - Number(isHighlighted(b) || selected === b.key),
  );
  for (const view of ordered) {
    drawPawn(ctx, view.x * CELL, view.y * CELL, view.rPx, view.color);
  }
  return views;
}

export function hitTestToken(views, px, py) {
  let best = null;
  let bestDist = Infinity;
  for (let i = views.length - 1; i >= 0; i--) {
    const v = views[i];
    const dx = px - v.x * CELL;
    const dy = py - (v.y * CELL - v.rPx * 0.25);
    const dist = Math.hypot(dx, dy);
    if (dist <= Math.max(v.rPx + 8, CELL * 0.52) && dist < bestDist) {
      best = v;
      bestDist = dist;
    }
  }
  return best;
}

export function buildMovePath(state, pid, tokenIndex, move) {
  const player = state.players.find((p) => p.id === pid);
  const color = player.color;
  const pts = [tokenGridPoint(color, move.from, tokenIndex)];
  const startStep = move.from < 0 ? 0 : move.from + 1;
  for (let p = startStep; p <= move.to; p++) {
    if (p <= OUTER_LAST) {
      const [x, y] = TRACK_COORDS[absSquare(color, p)];
      pts.push([x + 0.5, y + 0.5]);
    } else if (p < HOME_CENTER) {
      const [x, y] = HOME_LANE_COORDS[color][p - 51];
      pts.push([x + 0.5, y + 0.5]);
    } else {
      pts.push(tokenGridPoint(color, HOME_CENTER, tokenIndex));
    }
  }
  return pts;
}

export function buildCapturePath(color, tokenIndex, fromPoint) {
  return [fromPoint, tokenGridPoint(color, -1, tokenIndex)];
}

export function pointOnPath(points, t) {
  const clamped = Math.max(0, Math.min(1, t));
  if (points.length === 1) return points[0];
  const scaled = clamped * (points.length - 1);
  const idx = Math.min(points.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = points[idx];
  const b = points[idx + 1];
  return [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
}
