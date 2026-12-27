import {
  CELL, TRACK_COORDS, HOME_LANE_COORDS, BASE_SLOTS, COLOR_HEX, COLOR_DARK,
  absSquare, tokenGridPoint, OUTER_LAST, HOME_CENTER,
} from '../engine/index.js';

export const tokenKey = (pid, index) => `${pid}:${index}`;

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

export function drawTokens(ctx, state, opts = {}) {
  const views = buildTokenViews(state, opts.overrides || null);
  const movable = opts.movable || new Set();
  const activePid = opts.activePid;
  const selected = opts.selectedKey;

  for (const view of views) {
    const px = view.x * CELL;
    const py = view.y * CELL;
    const r = view.rPx;
    const highlighted = view.pid === activePid && movable.has(view.index);
    const isSelected = selected === view.key;

    if (highlighted) {
      ctx.beginPath();
      ctx.arc(px, py, r + 4.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.28)';
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#0f172a' : '#f59e0b';
      ctx.lineWidth = isSelected ? 4 : 3;
      ctx.stroke();
    } else if (isSelected) {
      ctx.beginPath();
      ctx.arc(px, py, r + 4, 0, Math.PI * 2);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(px, py + 2.5, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = COLOR_HEX[view.color];
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, r - 1, 0, Math.PI * 2);
    ctx.strokeStyle = COLOR_DARK[view.color];
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = view.color === 'Yellow' ? '#422006' : '#ffffff';
    ctx.font = `700 ${Math.max(9, Math.round(r * 0.95))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(view.index + 1), px, py + 0.5);
  }
  return views;
}

export function hitTestToken(views, px, py) {
  let best = null;
  let bestDist = Infinity;
  for (let i = views.length - 1; i >= 0; i--) {
    const v = views[i];
    const dx = px - v.x * CELL;
    const dy = py - v.y * CELL;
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
