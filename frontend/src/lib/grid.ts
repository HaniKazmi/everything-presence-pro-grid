// Bit 0: room (0=outside, 1=inside)
// Bits 1-3: zone (0=room default, 1-7=named zone)
// Bits 4-5: overlay (0=none, 1=entry, 2=interference, 3=suppress)
// Bits 6-7: unused
export const CELL_ROOM_BIT = 0x01;
export const CELL_ZONE_MASK = 0x0e; // bits 1-3
export const CELL_ZONE_SHIFT = 1;
export const CELL_OVERLAY_MASK = 0x30; // bits 4-5
export const CELL_OVERLAY_SHIFT = 4;
export const CELL_ZONE_AND_OVERLAY_MASK = 0x3e; // bits 1-5
export const CELL_OVERLAY_NONE = 0;
export const CELL_OVERLAY_ENTRY = 1;
export const CELL_OVERLAY_INTERFERENCE = 2;
export const CELL_OVERLAY_SUPPRESS = 3;
export const MAX_ZONES = 7; // named zones 1-7
export const NUM_ZONE_SLOTS = 8; // zone 0 + named zones 1-7

export const GRID_COLS = 20;
export const GRID_ROWS = 20;
export const GRID_CELL_COUNT = GRID_COLS * GRID_ROWS;
export const GRID_CELL_MM = 300; // each cell represents 300mm x 300mm
export const MAX_RANGE = 6000;

/**
 * Largest integer cell size (px) that keeps a visCols×visRows grid within the
 * maxGridPx ceiling, the per-cell `maxCellPx` cap, AND the available container
 * width/height.
 *
 * - width-fit  = `availWidthPx > 0` ? floor(availWidthPx / visCols) : ceiling
 *   (`availWidthPx <= 0` means "unmeasured" → fall back to the ceiling so the
 *   desktop look is unchanged).
 * - height-fit = `availHeightPx > 0` ? floor(availHeightPx / visRows) : Infinity
 *   (`availHeightPx <= 0` / omitted means "no height cap", so desktop callers
 *   that pass 0 are unaffected).
 *
 * The cell is the largest integer ≥1 that fits both budgets and the cap:
 * `max(1, min(width-fit, height-fit, maxCellPx))`.
 */
export function fitCellPx(
	maxGridPx: number,
	availWidthPx: number,
	availHeightPx: number,
	visCols: number,
	visRows: number,
	maxCellPx = 32,
): number {
	const ceiling = Math.min(
		Math.floor(maxGridPx / visCols),
		Math.floor(maxGridPx / visRows),
		maxCellPx,
	);
	// width-fit always respects the maxGridPx/maxCellPx ceiling; when unmeasured
	// the ceiling IS the width budget (old fallback).
	const widthFit =
		availWidthPx > 0
			? Math.min(ceiling, Math.floor(availWidthPx / visCols))
			: ceiling;
	const heightFit =
		availHeightPx > 0
			? Math.floor(availHeightPx / visRows)
			: Number.POSITIVE_INFINITY;
	return Math.max(1, Math.min(widthFit, heightFit, maxCellPx));
}

export const cellIsInside = (v: number): boolean => (v & CELL_ROOM_BIT) !== 0;
export const cellZone = (v: number): number => (v >> CELL_ZONE_SHIFT) & 0x07;
export const cellSetInside = (v: number, inside: boolean): number =>
	inside ? v | CELL_ROOM_BIT : v & ~CELL_ROOM_BIT;
export const cellSetZone = (v: number, zone: number): number =>
	(v & ~CELL_ZONE_MASK) | ((zone & 0x07) << CELL_ZONE_SHIFT);
export const cellOverlay = (v: number): number =>
	(v >> CELL_OVERLAY_SHIFT) & 0x03;
export const cellSetOverlay = (v: number, kind: number): number =>
	(v & ~CELL_OVERLAY_MASK) | ((kind & 0x03) << CELL_OVERLAY_SHIFT);

/** UI-level overlay mode. null = not in overlay paint mode. */
export type OverlayMode = "entry" | "interference" | "suppress" | null;

export const OVERLAY_MODE_TO_KIND: Record<NonNullable<OverlayMode>, number> = {
	entry: CELL_OVERLAY_ENTRY,
	interference: CELL_OVERLAY_INTERFERENCE,
	suppress: CELL_OVERLAY_SUPPRESS,
};

interface GridBounds {
	minCol: number;
	maxCol: number;
	minRow: number;
	maxRow: number;
}

/** Get raw room bounds without padding (only actual inside cells). */
export function getRawRoomBounds(grid: Uint8Array): GridBounds {
	let minCol = GRID_COLS;
	let maxCol = 0;
	let minRow = GRID_ROWS;
	let maxRow = 0;
	for (let i = 0; i < GRID_CELL_COUNT; i++) {
		if (cellIsInside(grid[i])) {
			const col = i % GRID_COLS;
			const row = Math.floor(i / GRID_COLS);
			if (col < minCol) minCol = col;
			if (col > maxCol) maxCol = col;
			if (row < minRow) minRow = row;
			if (row > maxRow) maxRow = row;
		}
	}
	return { minCol, maxCol, minRow, maxRow };
}

/**
 * Grow raw room bounds by the one-cell ring that makes the room extendable:
 * the padding IS the "paint here to grow" affordance, so it is also the
 * render window. Empty bounds pass through untouched, keeping the
 * `minCol > maxCol` empty sentinel intact rather than padding it into a
 * bogus rectangle.
 *
 * Separate from `getRoomBounds` so callers that already hold the raw bounds
 * (see epp-grid's scan cache) can pad them without a second full-grid scan.
 */
export function padRoomBounds(bounds: GridBounds): GridBounds {
	const { minCol, maxCol, minRow, maxRow } = bounds;
	if (minCol > maxCol) return bounds;
	return {
		minCol: Math.max(0, minCol - 1),
		maxCol: Math.min(GRID_COLS - 1, maxCol + 1),
		minRow: Math.max(0, minRow - 1),
		maxRow: Math.min(GRID_ROWS - 1, maxRow + 1),
	};
}

/** Get room bounds with 1-cell padding around inside cells. */
export function getRoomBounds(grid: Uint8Array): GridBounds {
	return padRoomBounds(getRawRoomBounds(grid));
}

/** Returns true if any cell has the inside-room bit set. */
export function gridHasInsideRoom(grid: Uint8Array): boolean {
	for (let i = 0; i < GRID_CELL_COUNT; i++) {
		if (cellIsInside(grid[i])) return true;
	}
	return false;
}

/**
 * Compute the cell-space bounding-box offset between two grids' inside-room
 * footprints. Returns `(0, 0)` if either grid has no inside-room cells.
 * Callers that have already computed the `hasInsideRoom` flags for either
 * grid can pass them to avoid the redundant scans.
 */
export function computeAlignmentOffset(
	templateGrid: Uint8Array,
	currentGrid: Uint8Array,
	templateHasRoom?: boolean,
	currentHasRoom?: boolean,
): { dr: number; dc: number } {
	const tHasRoom = templateHasRoom ?? gridHasInsideRoom(templateGrid);
	const cHasRoom = currentHasRoom ?? gridHasInsideRoom(currentGrid);
	if (!tHasRoom || !cHasRoom) {
		return { dr: 0, dc: 0 };
	}
	const tBounds = getRawRoomBounds(templateGrid);
	const cBounds = getRawRoomBounds(currentGrid);
	return {
		dr: cBounds.minRow - tBounds.minRow,
		dc: cBounds.minCol - tBounds.minCol,
	};
}

/**
 * Translate template zone/overlay bits to align with the current grid's
 * inside-room footprint. Inside-room bits come from `currentGrid`; template
 * bits that fall outside the current inside-room (or out of bounds) are
 * silently dropped. The function is otherwise pure but emits a `console.warn`
 * in the two fallback branches (empty current grid, or empty template grid).
 */
export function alignTemplateGrid(
	templateGrid: Uint8Array,
	currentGrid: Uint8Array,
): Uint8Array {
	const tHasRoom = gridHasInsideRoom(templateGrid);
	const cHasRoom = gridHasInsideRoom(currentGrid);

	// Empty-current fallback: verbatim template copy.
	if (!cHasRoom) {
		console.warn(
			"[eppgrid] alignTemplateGrid: current grid has no inside-room cells; falling back to verbatim template copy",
		);
		return new Uint8Array(templateGrid);
	}

	const result = new Uint8Array(GRID_CELL_COUNT);
	for (let i = 0; i < GRID_CELL_COUNT; i++) {
		result[i] = currentGrid[i] & CELL_ROOM_BIT;
	}

	if (!tHasRoom) {
		console.warn(
			"[eppgrid] alignTemplateGrid: template has no inside-room cells; falling back to offset (0,0)",
		);
	}
	const { dr, dc } = computeAlignmentOffset(
		templateGrid,
		currentGrid,
		tHasRoom,
		cHasRoom,
	);

	for (let r = 0; r < GRID_ROWS; r++) {
		for (let c = 0; c < GRID_COLS; c++) {
			const srcIdx = r * GRID_COLS + c;
			const srcCell = templateGrid[srcIdx];
			if (tHasRoom && (srcCell & CELL_ROOM_BIT) === 0) continue;
			const tBits = srcCell & CELL_ZONE_AND_OVERLAY_MASK;
			if (tBits === 0) continue;
			const r2 = r + dr;
			const c2 = c + dc;
			if (r2 < 0 || r2 >= GRID_ROWS || c2 < 0 || c2 >= GRID_COLS) continue;
			const destIdx = r2 * GRID_COLS + c2;
			if ((result[destIdx] & CELL_ROOM_BIT) === 0) continue;
			result[destIdx] |= tBits;
		}
	}

	return result;
}

/**
 * The grid's coordinate anchor: the calibration-space mm coordinate of grid
 * cell (0,0)'s top-left corner is `(-origin.col * GRID_CELL_MM, -origin.row *
 * GRID_CELL_MM)`. Equivalently, `origin.col`/`origin.row` are the grid
 * col/row at which calibration-space (0,0) — the walked rectangle's front-left
 * corner — falls. Always a whole number of cells: every origin that can exist
 * is a multiple of GRID_CELL_MM, since it only ever moves by painting or by
 * the auto-recentre shifting the grid by whole cells.
 *
 * This is the single source of the cell-space ↔ calibration-space offset —
 * every conversion between grid cells and calibration-relative mm must go
 * through a value of this shape, mirrored on the backend by
 * `room_layout["origin"]` and pushed to the device as `origin_x`/`origin_y`
 * (see `device_manager/_connection.py`).
 */
export interface GridOrigin {
	col: number;
	row: number;
}

/**
 * Placeholder anchor for a component that has not been handed a real origin
 * yet (nothing loaded, or an uncalibrated device). Deliberately the canvas
 * corner rather than `defaultOrigin(someWidth)`: a half-initialised component
 * should draw somewhere obviously untrue, not somewhere plausibly wrong, and
 * every consumer should agree on the same placeholder.
 */
export const ORIGIN_UNSET: GridOrigin = Object.freeze({ col: 0, row: 0 });

/**
 * The origin used for a freshly-calibrated room with no stored origin yet:
 * the walked rectangle centered horizontally, front edge at row 0 (the
 * sensor wall). Also the fallback the backend derives when an older install
 * has never saved an explicit origin — the two MUST stay in sync (mirrored
 * in `device_manager/_connection.py`'s absent-origin branch).
 */
export function defaultOrigin(roomWidthMm: number): GridOrigin {
	const roomCols = Math.ceil(roomWidthMm / GRID_CELL_MM);
	return { col: Math.floor((GRID_COLS - roomCols) / 2), row: 0 };
}

/**
 * Centre of grid cell (col, row) in calibration-space mm, given the grid's
 * origin. Can be negative or beyond the room for cells outside the walked
 * rectangle — that's expected once the room extends past it.
 */
export function cellCenterMm(
	col: number,
	row: number,
	origin: GridOrigin,
): { x: number; y: number } {
	return {
		x: (col - origin.col + 0.5) * GRID_CELL_MM,
		y: (row - origin.row + 0.5) * GRID_CELL_MM,
	};
}

/**
 * Initialize a grid from room dimensions (mm): centered horizontally (no
 * physical anchor favours either side), but only a single free row above the
 * walked rectangle vertically — not centered. Row 0 is the sensor's own row
 * (calibration-space y=0); rows above it are permanently out of the sensor's
 * cone (behind the mount), so unlike columns, splitting the canvas's spare
 * rows evenly would waste most of a fixed 6m canvas on space that can never
 * detect anything, leaving too little for the room's actual depth. One row
 * is enough to make the near-sensor strip paintable immediately; `recentreGrid`
 * grows it further, reactively, only if a save shows the user painting into
 * it (see there for why that's safe to rebalance symmetrically once it
 * happens).
 */
export function initGridFromRoom(
	roomWidth: number,
	roomDepth: number,
): { grid: Uint8Array; origin: GridOrigin } {
	const grid = new Uint8Array(GRID_CELL_COUNT);

	const roomCols = Math.ceil(roomWidth / GRID_CELL_MM);
	const roomRows = Math.ceil(roomDepth / GRID_CELL_MM);
	const startCol = defaultOrigin(roomWidth).col;
	const verticalSlack = GRID_ROWS - roomRows;
	const startRow = verticalSlack >= 1 ? 1 : 0;

	for (let r = 0; r < GRID_ROWS; r++) {
		for (let c = 0; c < GRID_COLS; c++) {
			const idx = r * GRID_COLS + c;
			const inRoom =
				c >= startCol &&
				c < startCol + roomCols &&
				r >= startRow &&
				r < startRow + roomRows;

			if (inRoom) {
				grid[idx] = CELL_ROOM_BIT; // inside room, zone 0
			}
		}
	}

	return { grid, origin: { col: startCol, row: startRow } };
}

/**
 * Rebalance a grid whose painted room has drifted flush against a canvas
 * edge, using free rows/cols on the OPPOSITE edge — so repeatedly painting
 * toward one wall doesn't run the room out of canvas on that side while the
 * far side sits empty and unreachable. Shifts by whole cells only, and only
 * ever INTO free space, so it can never drop a painted cell: run at apply
 * time, not continuously, so it only reacts to genuine, already-painted
 * pressure against an edge rather than pre-emptively guessing.
 *
 * The trigger is per-axis edge pressure — a zero margin on one side — not
 * mere imbalance. An unconditional halfway-shift would fire on the first
 * apply after every calibration and immediately undo `initGridFromRoom`'s
 * deliberately asymmetric row placement, which is the difference between
 * "one spare row near the sensor" and "a third of the canvas stranded
 * behind the sensor wall". The initial buffer is a *default*, not a
 * ceiling, but it takes a painted cell against row 0 to raise it.
 *
 * Rows are further asymmetric on purpose. Free rows behind the sensor wall
 * are permanently out-of-cone, so a downward shift is capped at leaving one
 * of them; horizontal shifts have no such notion and are uncapped.
 *
 * Returns the SAME grid/origin references (not copies) when there's nothing
 * to shift, so callers can use reference equality to skip work that only
 * needs to happen on an actual shift (e.g. resetting the on-device heatmap,
 * whose cells are indexed by position and would otherwise silently point at
 * the wrong patch of floor after a shift).
 */
export function recentreGrid(
	grid: Uint8Array,
	origin: GridOrigin,
): { grid: Uint8Array; origin: GridOrigin } {
	if (!gridHasInsideRoom(grid)) return { grid, origin };
	const bounds = getRawRoomBounds(grid);

	const freeLeft = bounds.minCol;
	const freeRight = GRID_COLS - 1 - bounds.maxCol;
	const freeTop = bounds.minRow;
	const freeBottom = GRID_ROWS - 1 - bounds.maxRow;

	// Only EDGE PRESSURE triggers a shift: one margin on the axis has to be
	// zero, i.e. the user has actually painted right up against that edge and
	// has nowhere left to grow. Without this gate the rebalance fires on every
	// apply — including the very first one after calibration, where it would
	// undo `initGridFromRoom`'s deliberately asymmetric row placement and dump
	// several rows of the fixed canvas behind the sensor wall, where they are
	// out-of-cone by construction and can never be useful.
	const squeezedX = freeLeft === 0 || freeRight === 0;
	const squeezedY = freeTop === 0 || freeBottom === 0;

	// Halfway toward balanced, floor-rounded. Provably bounded by the smaller
	// of the two free margins on that axis (both are >= 0 by construction),
	// so shifting by this amount can never push a painted cell past either
	// edge — the loop below's bounds check is defense-in-depth, not a
	// silent-drop path that should ever actually trigger.
	const dc = squeezedX ? Math.floor((freeRight - freeLeft) / 2) : 0;
	let dr = squeezedY ? Math.floor((freeBottom - freeTop) / 2) : 0;

	// Rows behind the sensor wall (grid row < origin.row, i.e. negative
	// calibration y) are always outside the 120° cone, so FREE ones are dead
	// canvas. A downward shift creates them, and the halfway rule alone would
	// happily create several: painting one row behind the sensor in a shallow
	// room asks for elbow room there and would otherwise be answered with five
	// dead rows, paid for out of forward reach on a fixed 6 m canvas. Cap the
	// free behind-sensor rows at one. Only positive (downward) shifts are
	// capped — this must never manufacture a shift, only shorten one.
	if (dr > 0) {
		const freeBehindSensor = Math.min(bounds.minRow, origin.row);
		dr = Math.min(dr, Math.max(0, 1 - freeBehindSensor));
	}
	if (dc === 0 && dr === 0) return { grid, origin };

	const shifted = new Uint8Array(GRID_CELL_COUNT);
	for (let r = 0; r < GRID_ROWS; r++) {
		for (let c = 0; c < GRID_COLS; c++) {
			const val = grid[r * GRID_COLS + c];
			if (val === 0) continue;
			const nr = r + dr;
			const nc = c + dc;
			if (nr < 0 || nr >= GRID_ROWS || nc < 0 || nc >= GRID_COLS) continue;
			shifted[nr * GRID_COLS + nc] = val;
		}
	}
	return {
		grid: shifted,
		origin: { col: origin.col + dc, row: origin.row + dr },
	};
}
