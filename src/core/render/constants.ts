/** World-space scale: one tile is 1 x 1 units on the XZ plane; one height level is HEIGHT_STEP units up. */
export const HEIGHT_STEP = 0.35;
/** Camera elevation above the horizon (30 degrees gives the classic 2:1 dimetric look). */
export const CAMERA_ELEVATION = Math.PI / 6;
/** Pixels per world unit at the three fixed zoom levels. */
export const ZOOM_LEVELS = [14, 28, 56] as const;
export const ZOOM_MIN = 7;
export const ZOOM_MAX = 96;
