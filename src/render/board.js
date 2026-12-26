import {
  CELL, BOARD_PX, TRACK_COORDS, HOME_LANE_COORDS, BASE_RECTS, BASE_SLOTS,
  START, SAFE, COLORS, COLOR_HEX, COLOR_DARK,
} from '../engine/index.js';

function rgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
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

function star(ctx, cx, cy, outer, inner, fill) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outer : inner;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

const START_OWNER = Object.fromEntries(COLORS.map((c) => [START[c], c]));

export function drawBoard(ctx) {
  ctx.clearRect(0, 0, BOARD_PX, BOARD_PX);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, BOARD_PX, BOARD_PX);
  ctx.lineJoin = 'round';

  // Bases
  for (const color of COLORS) {
    const { x, y, w, h } = BASE_RECTS[color];
    const px = x * CELL, py = y * CELL, pw = w * CELL, ph = h * CELL;
    ctx.fillStyle = COLOR_HEX[color];
    roundRect(ctx, px + 4, py + 4, pw - 8, ph - 8, 22);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    roundRect(ctx, px + CELL * 0.9, py + CELL * 0.9, pw - CELL * 1.8, ph - CELL * 1.8, 18);
    ctx.fill();
    ctx.strokeStyle = rgba(COLOR_DARK[color], 0.35);
    ctx.lineWidth = 2;
    ctx.stroke();

    for (const [sx, sy] of BASE_SLOTS[color]) {
      ctx.beginPath();
      ctx.arc(sx * CELL, sy * CELL, CELL * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = rgba(COLOR_HEX[color], 0.14);
      ctx.fill();
      ctx.strokeStyle = rgba(COLOR_HEX[color], 0.55);
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // Home lanes
  for (const color of COLORS) {
    for (const [x, y] of HOME_LANE_COORDS[color]) {
      const px = x * CELL, py = y * CELL;
      ctx.fillStyle = COLOR_HEX[color];
      ctx.fillRect(px, py, CELL, CELL);
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 1, py + 1, CELL - 2, CELL - 2);
    }
  }

  // Outer track
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  TRACK_COORDS.forEach(([x, y], abs) => {
    const px = x * CELL, py = y * CELL;
    const owner = START_OWNER[abs];
    const isSafe = SAFE.has(abs);
    ctx.fillStyle = owner ? rgba(COLOR_HEX[owner], 0.22) : isSafe ? '#fef9c3' : '#ffffff';
    ctx.fillRect(px, py, CELL, CELL);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 0.75, py + 0.75, CELL - 1.5, CELL - 1.5);
    if (owner) {
      star(ctx, px + CELL / 2, py + CELL / 2, CELL * 0.27, CELL * 0.12, COLOR_DARK[owner]);
    } else if (isSafe) {
      star(ctx, px + CELL / 2, py + CELL / 2, CELL * 0.25, CELL * 0.11, '#b45309');
    }
  });

  // Center triangles
  const c0 = 6 * CELL, c1 = 9 * CELL, mid = 7.5 * CELL;
  const triangles = [
    ['Red',    [[c0, c0], [c0, c1], [mid, mid]]],
    ['Green',  [[c0, c0], [c1, c0], [mid, mid]]],
    ['Yellow', [[c1, c0], [c1, c1], [mid, mid]]],
    ['Blue',   [[c0, c1], [c1, c1], [mid, mid]]],
  ];
  for (const [color, pts] of triangles) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[1][0], pts[1][1]);
    ctx.lineTo(pts[2][0], pts[2][1]);
    ctx.closePath();
    ctx.fillStyle = COLOR_HEX[color];
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Board frame
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 5;
  ctx.strokeRect(2.5, 2.5, BOARD_PX - 5, BOARD_PX - 5);
}
