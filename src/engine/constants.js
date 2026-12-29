export const COLORS = ['Red', 'Green', 'Yellow', 'Blue'];

export const COLOR_HEX = {
  Red: '#ff4b57',
  Green: '#16c784',
  Yellow: '#ffc233',
  Blue: '#2196f3',
};

export const COLOR_DARK = {
  Red: '#c81e3a',
  Green: '#0b8f5e',
  Yellow: '#c98a00',
  Blue: '#1466b8',
};

// Absolute indexes on the 52-square outer track.
export const START = { Red: 0, Green: 13, Yellow: 26, Blue: 39 };

// 8 safe squares: 4 starting squares + their midpoints (start + 8).
export const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export const TRACK_LENGTH = 52;
export const TOKENS_PER_PLAYER = 4;
export const BASE_POS = -1;

// Relative positions per player:
// 0..50   -> outer track (51 squares before turning into home column)
// 51..55  -> home column (5 cells)
// 56      -> center / home
export const OUTER_LAST = 50;
export const HOME_FIRST = 51;
export const HOME_CENTER = 56;
export const PATH_LENGTH = 57;

export const TURN_TIME_MS = 15000;
