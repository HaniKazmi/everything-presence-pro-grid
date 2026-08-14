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
 * Widest origin, in whole cells, that `set_room_layout` accepts on either
 * axis. Three canvases of slack: far beyond anything a real room reaches,
 * while still rejecting junk.
 *
 * `recentreGrid` clamps its own output to this, so the panel can never hold
 * an origin the backend will reject — a rejected save would otherwise leave
 * the new origin committed to panel state with no way to retry out of it.
 * Mirrored by `ORIGIN_MAX_COL`/`ORIGIN_MAX_ROW` in `custom_components/
 * eppgrid/const.py`; the two MUST agree.
 */
export const ORIGIN_MAX_COL = 3 * GRID_COLS;
export const ORIGIN_MAX_ROW = 3 * GRID_ROWS;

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
 * One of the four edges of the fixed 20×20 canvas.
 *
 * Used to name the edge the sensor has its back to, which is the only edge
 * whose free cells are worthless: the sensor can never see behind itself, so
 * canvas spent there is canvas taken away from the room's real reach. Which
 * edge that is depends entirely on where the sensor is mounted — the wizard
 * is explicit that it "can be anywhere", and the walked rectangle's corner
 * order defines calibration space, not the mount — so it has to be derived
 * from the calibration, never assumed. See `sensorDeadEdge` in room-geometry.
 */
export type CanvasEdge = "top" | "bottom" | "left" | "right";

/**
 * The canvas edge behind the sensor, plus where the sensor itself sits on
 * that edge's axis — a fractional grid row for `top`/`bottom`, a fractional
 * grid col for `left`/`right`.
 *
 * The line matters because only free cells BEYOND the sensor are dead: on a
 * room painted away from its mount, the free cells between the sensor and the
 * room are ordinary in-cone floor the user may well want to paint.
 */
export interface DeadEdge {
	edge: CanvasEdge;
	sensorLine: number;
}

/** The historical assumption: sensor on the front wall, facing down the grid. */
const TOP_MOUNT = (origin: GridOrigin): DeadEdge => ({
	edge: "top",
	sensorLine: origin.row,
});

/**
 * Initialize a grid from room dimensions (mm), centred on the canvas except
 * along the axis the sensor is mounted on, where the walked rectangle gets a
 * single free line against the `deadEdge` instead of half the slack.
 *
 * The asymmetry is the point: the cells behind the mount are permanently out
 * of the sensor's cone, so splitting the canvas's spare rows (or columns)
 * evenly would spend most of a fixed 6m canvas on space that can never detect
 * anything, leaving too little for the room's actual reach. One line is enough
 * to make the strip beside the sensor paintable immediately; `recentreGrid`
 * grows it further, reactively, only if a save shows the user painting into it.
 *
 * `deadEdge` defaults to the top, which is the historical behaviour and the
 * right answer for the common front-wall mount — but it is only a default.
 * Pass the real edge (`sensorDeadEdge`) whenever a calibration is available.
 */
export function initGridFromRoom(
	roomWidth: number,
	roomDepth: number,
	deadEdge: CanvasEdge = "top",
): { grid: Uint8Array; origin: GridOrigin } {
	const grid = new Uint8Array(GRID_CELL_COUNT);

	const roomCols = Math.ceil(roomWidth / GRID_CELL_MM);
	const roomRows = Math.ceil(roomDepth / GRID_CELL_MM);
	const centredCol = Math.floor((GRID_COLS - roomCols) / 2);
	const centredRow = Math.floor((GRID_ROWS - roomRows) / 2);
	// One free line against the dead edge; the far side keeps the rest.
	const against = (slack: number, atFarEnd: boolean): number =>
		slack >= 1 ? (atFarEnd ? slack - 1 : 1) : 0;
	const hSlack = GRID_COLS - roomCols;
	const vSlack = GRID_ROWS - roomRows;

	const startCol =
		deadEdge === "left" || deadEdge === "right"
			? against(hSlack, deadEdge === "right")
			: centredCol;
	const startRow =
		deadEdge === "top" || deadEdge === "bottom"
			? against(vSlack, deadEdge === "bottom")
			: Math.max(0, centredRow);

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
 * Shorten `delta` so `origin + delta` lands inside ±`max`, without ever
 * flipping its sign or lengthening it. An origin already outside the bound
 * (only reachable from a hand-edited store) yields 0 rather than a corrective
 * shift, since a shift is only proven safe against the room's free margins —
 * moving cells to repair the origin could push painted cells off the canvas.
 */
function limitToOriginBound(
	origin: number,
	delta: number,
	max: number,
): number {
	if (delta > 0) return Math.max(0, Math.min(delta, max - origin));
	if (delta < 0) return Math.min(0, Math.max(delta, -max - origin));
	return 0;
}

/**
 * Shorten a shift so the free margin against the dead edge ends up at one
 * cell: `away` is the sign of the delta that grows that margin. A shift may
 * only be shortened, never lengthened or reversed — this decides how much of
 * an already-justified rebalance to keep, it never manufactures one.
 */
function capDeadMargin(delta: number, freeDead: number, away: number): number {
	const toward = away * delta;
	if (toward > 0) return away * Math.min(toward, Math.max(0, 1 - freeDead));
	if (toward < 0 && freeDead >= 1) return away * Math.max(toward, 1 - freeDead);
	return delta;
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
 * The `deadEdge` axis is further asymmetric on purpose. Free cells behind the
 * mount are permanently out-of-cone, but exactly one of them is what makes the
 * strip beside the sensor paintable, so shifts along that axis are capped in
 * BOTH directions to hold the count at one; the other axis has no such notion
 * and rebalances freely. WHICH edge that is comes from the calibration, not
 * from an assumption about where the sensor hangs — the default is only the
 * common front-wall mount. Both axes are additionally clamped so the resulting
 * origin stays inside `ORIGIN_MAX_COL`/`ORIGIN_MAX_ROW` — the shifts
 * accumulate, and are self-limiting only while the room grows.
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
	dead: DeadEdge = TOP_MOUNT(origin),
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
	let dc = squeezedX ? Math.floor((freeRight - freeLeft) / 2) : 0;
	let dr = squeezedY ? Math.floor((freeBottom - freeTop) / 2) : 0;

	// Cells behind the mount are outside the 120° cone whatever the sensor is
	// pointed at, so FREE ones are dead canvas — but exactly ONE of them is
	// what makes the strip beside the sensor paintable, which is the whole
	// point of a room that can grow back toward it. Both directions along the
	// dead axis are therefore capped to hold that count at one:
	//
	// - A shift AWAY from the dead edge creates them, and the halfway rule
	//   alone would happily create several: painting one line behind the
	//   sensor in a shallow room asks for elbow room there and would
	//   otherwise be answered with five dead lines, paid for out of reach on
	//   a fixed 6 m canvas.
	// - A shift TOWARD it consumes them, and the halfway rule would take the
	//   last one. A room deep enough to leave exactly one spare line (19 rows
	//   = 5401-5700 mm on a front-wall mount) comes out of `initGridFromRoom`
	//   already flush against the opposite edge, so the axis is squeezed on
	//   the wizard's own first apply — with no cap that apply silently
	//   relocates the reserved line to the far side, beyond most configured
	//   ranges, and the strip by the sensor can never be painted.
	//
	// Only free cells BEYOND the sensor count: on a room painted away from
	// its mount, the cells between the two are ordinary in-cone floor.
	// Neither branch may ever manufacture or reverse a shift, only shorten one.
	const line = Math.floor(dead.sensorLine);
	const freeDead = Math.max(
		0,
		dead.edge === "top"
			? Math.min(bounds.minRow, line)
			: dead.edge === "bottom"
				? Math.min(GRID_ROWS - 1 - bounds.maxRow, GRID_ROWS - 1 - line)
				: dead.edge === "left"
					? Math.min(bounds.minCol, line)
					: Math.min(GRID_COLS - 1 - bounds.maxCol, GRID_COLS - 1 - line),
	);
	// +1 when a POSITIVE delta on that axis moves the room away from the dead
	// edge (growing the dead margin), -1 when a negative one does.
	const away = dead.edge === "top" || dead.edge === "left" ? 1 : -1;
	if (dead.edge === "top" || dead.edge === "bottom") {
		dr = capDeadMargin(dr, freeDead, away);
	} else {
		dc = capDeadMargin(dc, freeDead, away);
	}

	// Never hand back an origin `set_room_layout` would reject. The shifts
	// accumulate onto the previous origin, and they are only self-limiting
	// while the room GROWS — a room repeatedly repainted flush against one
	// edge and trimmed on the other keeps a full free margin to shift into
	// forever, so the origin ratchets one half-margin per apply. Shortening
	// the shift here (rather than only validating at the wire) keeps the
	// clamp on the producer: the alternative is a save the backend rejects
	// with the offending origin already in panel state, which no retry can
	// clear because the re-run recentre is a no-op on the balanced grid.
	dc = limitToOriginBound(origin.col, dc, ORIGIN_MAX_COL);
	dr = limitToOriginBound(origin.row, dr, ORIGIN_MAX_ROW);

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
