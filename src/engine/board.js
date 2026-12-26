import { START, SAFE, OUTER_LAST } from './constants.js';

// 15x15 grid coordinates [x, y], clockwise. Index 0 = Red start.
export const TRACK_COORDS = [
  [1, 6], [2, 6], [3, 6], [4, 6], [5, 6],
  [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0],
  [7, 0],
  [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
  [9, 6], [10, 6], [11, 6], [12, 6], [13, 6], [14, 6],
  [14, 7],
  [14, 8], [13, 8], [12, 8], [11, 8], [10, 8], [9, 8],
  [8, 9], [8, 10], [8, 11], [8, 12], [8, 13], [8, 14],
  [7, 14],
  [6, 14], [6, 13], [6, 12], [6, 11], [6, 10], [6, 9],
  [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  [0, 7],
  [0, 6],
];

// Home column cells for relative positions 51..55 (5 cells each).
export const HOME_LANE_COORDS = {
  Red:    [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  Green:  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  Yellow: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
  Blue:   [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
};

export const BASE_RECTS = {
  Red:    { x: 0, y: 0, w: 6, h: 6 },
  Green:  { x: 9, y: 0, w: 6, h: 6 },
  Yellow: { x: 9, y: 9, w: 6, h: 6 },
  Blue:   { x: 0, y: 9, w: 6, h: 6 },
};

// Grid-center coordinates [x, y] for the 4 resting slots in each base.
export const BASE_SLOTS = {
  Red:    [[1.5, 1.5], [4.5, 1.5], [1.5, 4.5], [4.5, 4.5]],
  Green:  [[10.5, 1.5], [13.5, 1.5], [10.5, 4.5], [13.5, 4.5]],
  Yellow: [[10.5, 10.5], [13.5, 10.5], [10.5, 13.5], [13.5, 13.5]],
  Blue:   [[1.5, 10.5], [4.5, 10.5], [1.5, 13.5], [4.5, 13.5]],
};

// Four packed slots inside each center triangle (grid-center coordinates).
export const HOME_CENTER_SLOTS = {
  Red:    [[6.55, 6.95], [6.55, 7.65], [6.98, 7.12], [6.98, 7.88]],
  Green:  [[6.95, 6.55], [7.65, 6.55], [7.12, 6.98], [7.88, 6.98]],
  Yellow: [[8.45, 6.95], [8.45, 7.65], [8.02, 7.12], [8.02, 7.88]],
  Blue:   [[6.95, 8.45], [7.65, 8.45], [7.12, 8.02], [7.88, 8.02]],
};

export const CENTER_GRID = [7.5, 7.5];
export const CELL = 40; // canvas logical px per grid cell (15 * 40 = 600)
export const BOARD_PX = 600;

export function absSquare(color, pos) {
  if (pos < 0 || pos > OUTER_LAST) return null;
  return (START[color] + pos) % 52;
}

export function isSafeAbs(abs) {
  return SAFE.has(abs);
}

// Grid-center coordinates [x, y] for a token at relative position `pos`.
// `slot` is the token index (used for base and center resting slots).
export function tokenGridPoint(color, pos, slot = 0, stackOffset = null) {
  let p;
  if (pos < 0) {
    p = BASE_SLOTS[color][slot] || BASE_SLOTS[color][0];
  } else if (pos <= OUTER_LAST) {
    const [x, y] = TRACK_COORDS[absSquare(color, pos)];
    p = [x + 0.5, y + 0.5];
  } else if (pos < 56) {
    const [x, y] = HOME_LANE_COORDS[color][pos - 51];
    p = [x + 0.5, y + 0.5];
  } else {
    p = HOME_CENTER_SLOTS[color][slot] || CENTER_GRID;
  }
  if (stackOffset) return [p[0] + stackOffset[0], p[1] + stackOffset[1]];
  return p;
}

export function gridToPx(point, cell = CELL) {
  return [point[0] * cell, point[1] * cell];
}
