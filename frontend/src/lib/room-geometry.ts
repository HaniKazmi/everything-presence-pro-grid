import {
	type CanvasEdge,
	cellCenterMm,
	cellIsInside,
	type DeadEdge,
	GRID_CELL_COUNT,
	GRID_CELL_MM,
	GRID_COLS,
	GRID_ROWS,
	type GridOrigin,
	getRawRoomBounds,
	MAX_RANGE,
} from "./grid.js";
import { applyPerspective } from "./perspective.js";

/**
 * Sensor FOV geometry in room-space.
 * sensorPos: the sensor's position (mm) in room-space.
 * dirX, dirY: unit vector in room-space pointing "ahead" from sensor.
 */
export interface SensorFov {
	sensorPos: { x: number; y: number };
	dirX: number;
	dirY: number;
}

/**
 * Compute sensor FOV geometry (position + look-direction) in room-space
 * from a perspective transform.
 *
 * The sensor sits at sensor-space origin (0,0). The "ahead" direction is
 * (0, 1000) in sensor-space. We transform both through the perspective to
 * get the room-space position and direction.
 */
export function computeSensorFov(perspective: number[]): SensorFov | null {
	const origin = applyPerspective(perspective, 0, 0);
	const ahead = applyPerspective(perspective, 0, 1000);
	const dx = ahead.x - origin.x;
	const dy = ahead.y - origin.y;
	const len = Math.sqrt(dx * dx + dy * dy);
	if (!Number.isFinite(len) || len < 1e-6) return null;
	return { sensorPos: origin, dirX: dx / len, dirY: dy / len };
}

/**
 * Which canvas edge the sensor has its back to, and where the sensor sits on
 * that edge's axis — the input `recentreGrid` and `initGridFromRoom` need in
 * order to reserve their spare line against dead canvas rather than against
 * an assumed front-wall mount.
 *
 * The wizard is explicit that the sensor "can be anywhere" (its own worked
 * example puts it in corner 2), and calibration space is defined by the
 * walked rectangle's corner order, not by the mount — so a side- or
 * corner-mounted sensor genuinely has live floor above the room and dead
 * canvas off to one side.
 *
 * The edge is the dominant axis of the direction the sensor faces away from.
 * For a diagonal mount the dead region is a corner rather than a full line, so
 * neither candidate edge is entirely dead; the tie goes to the vertical axis,
 * which is the more expensive one on a canvas whose depth carries the range.
 *
 * Returns undefined with no calibration, which leaves the callers on their
 * documented front-wall default.
 */
export function sensorFacingEdge(
	fov: SensorFov | null,
): CanvasEdge | undefined {
	if (!fov) return undefined;
	if (Math.abs(fov.dirY) >= Math.abs(fov.dirX)) {
		return fov.dirY >= 0 ? "top" : "bottom";
	}
	return fov.dirX >= 0 ? "left" : "right";
}

/**
 * `sensorFacingEdge` plus the sensor's own position along that edge's axis,
 * as a fractional grid line. Needed by `recentreGrid`, which must not count
 * free cells between the sensor and the room as dead.
 */
export function sensorDeadEdge(
	fov: SensorFov | null,
	origin: GridOrigin,
): DeadEdge | undefined {
	const edge = sensorFacingEdge(fov);
	if (!edge || !fov) return undefined;
	return edge === "top" || edge === "bottom"
		? { edge, sensorLine: origin.row + fov.sensorPos.y / GRID_CELL_MM }
		: { edge, sensorLine: origin.col + fov.sensorPos.x / GRID_CELL_MM };
}

/**
 * Get the sensor position in room-space mm by transforming sensor origin (0,0).
 * Returns null if no perspective is provided.
 */
export function getSensorRoomPosition(
	perspective: number[] | null,
): { x: number; y: number } | null {
	if (!perspective) return null;
	return applyPerspective(perspective, 0, 0);
}

/**
 * Classification of a grid cell relative to the sensor:
 *  - "in_range"         — inside the 120° cone AND within the configured max range
 *  - "out_of_cone"      — outside the 60° half-angle OR beyond the sensor's
 *                         physical MAX_RANGE (a permanent blind spot)
 *  - "beyond_max_range" — inside the cone but beyond the user's configured
 *                         max range (reachable physically, limited by config)
 */
export type CellRangeStatus = "in_range" | "out_of_cone" | "beyond_max_range";

/**
 * Classify a grid cell (col, row) relative to the sensor's FOV and range.
 *
 * @param col Grid column index
 * @param row Grid row index
 * @param fov Sensor FOV geometry (null = no calibration; always "in_range")
 * @param origin Grid origin (calibration-space mm anchor)
 * @param maxRangeMm Maximum detection range in mm (user-configured)
 */
export function classifyCellInSensor(
	col: number,
	row: number,
	fov: SensorFov | null,
	origin: GridOrigin,
	maxRangeMm: number,
): CellRangeStatus {
	if (!fov) return "in_range"; // no calibration — allow all

	// Cell centre in calibration-space mm
	const { x: rx, y: ry } = cellCenterMm(col, row, origin);

	// Vector from sensor to cell in room-space
	const dx = rx - fov.sensorPos.x;
	const dy = ry - fov.sensorPos.y;
	const distSq = dx * dx + dy * dy;
	if (distSq < 1) return "in_range"; // at sensor position

	// Angle check (120° cone): dot/dist >= cos(60°) = 0.5.
	const dot = dx * fov.dirX + dy * fov.dirY;
	if (dot <= 0) return "out_of_cone"; // behind sensor
	if (dot * dot < 0.25 * distSq) return "out_of_cone"; // angle > 60°

	// Beyond physical sensor reach → also out-of-cone (permanent blind spot).
	if (distSq > MAX_RANGE * MAX_RANGE) return "out_of_cone";

	// Inside cone; compare against configured range.
	if (distSq > maxRangeMm * maxRangeMm) return "beyond_max_range";

	return "in_range";
}

/**
 * Check if a grid cell (col, row) is within the sensor's FOV and range.
 *
 * @param col Grid column index
 * @param row Grid row index
 * @param fov Sensor FOV geometry (null = no calibration, allow all)
 * @param origin Grid origin (calibration-space mm anchor)
 * @param maxRangeMm Maximum detection range in mm
 * @returns true if the cell is within the sensor's FOV and range
 */
export function isCellInSensorRange(
	col: number,
	row: number,
	fov: SensorFov | null,
	origin: GridOrigin,
	maxRangeMm: number,
): boolean {
	return classifyCellInSensor(col, row, fov, origin, maxRangeMm) === "in_range";
}

/**
 * Single scan over every inside-room cell, regardless of sensor reach — the
 * room can extend past the sensor's cone (that's the point of the room
 * outgrowing the walked calibration quad), and every room cell renders and
 * accepts paint, so none may collapse the returned bounds.
 *
 * Returns the UNPADDED cell bounds (minCol > maxCol when nothing is
 * visible). The optional `onVisibleCell` callback fires once per room cell
 * that is NOT out-of-cone, so callers (e.g. `getGridRoomMetrics`'s
 * furthest-distance fold, which answers "how far do I need Max distance to
 * reach" — a question a permanently cone-blocked cell has no meaningful
 * answer to) can piggyback per-cell work onto the same pass instead of
 * re-classifying every cell in a second loop. Cells beyond the configured
 * max range (but inside the cone) DO fire the callback — that distance is
 * exactly what the metric exists to surface.
 */
export function visibleCellBounds(
	grid: Uint8Array,
	fov: SensorFov | null,
	origin: GridOrigin,
	maxRangeMm: number,
	onVisibleCell?: (col: number, row: number) => void,
): { minCol: number; maxCol: number; minRow: number; maxRow: number } {
	let minCol = GRID_COLS;
	let maxCol = 0;
	let minRow = GRID_ROWS;
	let maxRow = 0;
	for (let i = 0; i < GRID_CELL_COUNT; i++) {
		if (!cellIsInside(grid[i])) continue;
		const col = i % GRID_COLS;
		const row = Math.floor(i / GRID_COLS);
		if (col < minCol) minCol = col;
		if (col > maxCol) maxCol = col;
		if (row < minRow) minRow = row;
		if (row > maxRow) maxRow = row;
		// Classification exists only to gate the callback, so skip it entirely
		// when nobody is listening — otherwise a bounds-only caller pays for up
		// to 400 classifications (and their cellCenterMm allocations) per scan
		// and discards every result.
		if (
			onVisibleCell &&
			classifyCellInSensor(col, row, fov, origin, maxRangeMm) !== "out_of_cone"
		) {
			onVisibleCell(col, row);
		}
	}
	return { minCol, maxCol, minRow, maxRow };
}

/**
 * Convert cell-space bounds (e.g. from `getRoomBounds` or
 * `getVisibleRoomBounds`) to calibration-relative mm extents — the
 * coordinate space furniture positions live in. The caller chooses which
 * bounds to pass: physical room bounds vs FOV-aware visible bounds carry
 * different semantics (save-filtering vs drag-clamping) and must not be
 * conflated.
 */
export function boundsToRoomMm(
	bounds: { minCol: number; maxCol: number; minRow: number; maxRow: number },
	origin: GridOrigin,
): { minX: number; maxX: number; minY: number; maxY: number } {
	return {
		minX: (bounds.minCol - origin.col) * GRID_CELL_MM,
		maxX: (bounds.maxCol + 1 - origin.col) * GRID_CELL_MM,
		minY: (bounds.minRow - origin.row) * GRID_CELL_MM,
		maxY: (bounds.maxRow + 1 - origin.row) * GRID_CELL_MM,
	};
}

/**
 * Compute the effective maximum range in mm, given the current settings.
 *
 * When auto-range is enabled, uses the auto-computed range (capped at 6m).
 * Otherwise uses the manual distance.
 *
 * @param targetAutoRange Whether auto-range is enabled
 * @param autoRange Auto-computed range in metres (0 = fallback to 6m)
 * @param targetMaxDistance Manual max distance in metres
 * @returns Max range in mm
 */
export function computeMaxRangeMm(
	targetAutoRange: boolean,
	autoRange: number,
	targetMaxDistance: number,
): number {
	return (
		(targetAutoRange
			? autoRange > 0
				? Math.min(autoRange, 6)
				: 6
			: targetMaxDistance) * 1000
	);
}

/**
 * Auto-compute the detection range (in metres, rounded up to nearest 0.5m)
 * based on the furthest room cell from the sensor.
 *
 * @param roomWidth Room width in mm
 * @param roomDepth Room depth in mm
 * @param perspective Perspective coefficients (null = no calibration)
 * @param grid The grid array
 * @param origin Grid origin (calibration-space mm anchor)
 * @returns Range in metres (rounded up to nearest 0.5m), or 0 if room dimensions are invalid
 */
export function autoDetectionRange(
	roomWidth: number,
	roomDepth: number,
	perspective: number[] | null,
	grid: Uint8Array,
	origin: GridOrigin,
): number {
	if (roomWidth <= 0 || roomDepth <= 0) return 0;

	// Compute max calibration-space distance from sensor to any room cell
	const sensorPos = getSensorRoomPosition(perspective);
	if (sensorPos) {
		let maxDistMm = 0;
		const raw = getRawRoomBounds(grid);
		for (let r = raw.minRow; r <= raw.maxRow; r++) {
			for (let c = raw.minCol; c <= raw.maxCol; c++) {
				const idx = r * GRID_COLS + c;
				if (!cellIsInside(grid[idx])) continue;
				const { x: rx, y: ry } = cellCenterMm(c, r, origin);
				const dx = rx - sensorPos.x;
				const dy = ry - sensorPos.y;
				const dist = Math.sqrt(dx * dx + dy * dy);
				if (dist > maxDistMm) maxDistMm = dist;
			}
		}
		if (maxDistMm > 0) {
			const m = maxDistMm / 1000;
			return Math.ceil(m * 2) / 2; // round up to nearest 0.5m
		}
	}

	// Fallback: use room dimensions
	const maxMm = Math.max(roomWidth, roomDepth);
	const m = maxMm / 1000;
	return Math.ceil(m * 2) / 2;
}

/** A wizard corner point: marked position plus optional wall offsets (mm). */
interface CornerPoint {
	raw_x: number;
	raw_y: number;
	/** Distance from the nearest side wall when the corner couldn't be reached. */
	offset_side?: number;
	/** Distance from the nearest front/back wall when the corner couldn't be reached. */
	offset_fb?: number;
}

/**
 * Compute room dimensions from wizard corner measurements.
 *
 * Width = wall-to-wall span along the front wall (corners 0↔1).
 * Depth = average of the left (0↔3) and right (1↔2) wall-to-wall spans.
 *
 * Corners may be MARKED away from the true wall intersection (offsets):
 * the raw distance between two marked points then under-measures the
 * wall span. Sensor coordinates are metric (a rigid transform of room
 * space), so we recover the span exactly: project out the cross-wall
 * offset delta, then add both corners' along-wall offsets back:
 *
 *   span = sqrt(dist² − (Δcross)²) + offsetA + offsetB
 *
 * For width the along-wall offsets are the side offsets and the cross
 * component is the fb-offset delta; for depth it's the reverse. The
 * sqrt argument is clamped at 0 so nonsense offsets degrade gracefully
 * instead of producing NaN.
 *
 * @param corners Array of 4 corner points (offsets optional, in mm)
 * @returns { width, depth } in integer mm
 */
export function autoComputeRoomDimensions(corners: CornerPoint[]): {
	width: number;
	depth: number;
} {
	const dist = (a: CornerPoint, b: CornerPoint): number =>
		Math.sqrt((a.raw_x - b.raw_x) ** 2 + (a.raw_y - b.raw_y) ** 2);

	const span = (
		a: CornerPoint,
		b: CornerPoint,
		alongA: number,
		alongB: number,
		crossA: number,
		crossB: number,
	): number => {
		const d = dist(a, b);
		const cross = crossA - crossB;
		return Math.sqrt(Math.max(d * d - cross * cross, 0)) + alongA + alongB;
	};

	const os = (c: CornerPoint) => c.offset_side ?? 0;
	const ofb = (c: CornerPoint) => c.offset_fb ?? 0;
	const [c0, c1, c2, c3] = corners;

	const width = Math.round(span(c0, c1, os(c0), os(c1), ofb(c0), ofb(c1)));
	const depthLeft = span(c0, c3, ofb(c0), ofb(c3), os(c0), os(c3));
	const depthRight = span(c1, c2, ofb(c1), ofb(c2), os(c1), os(c2));
	const depth = Math.round((depthLeft + depthRight) / 2);

	return { width, depth };
}

/**
 * Compute the median of an array of numbers.
 * For even-length arrays, returns the average of the two middle values.
 *
 * @param values Array of numbers (will be sorted internally)
 * @returns The median value, or 0 for empty arrays
 */
export function median(values: number[]): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Compute median x/y from a set of sample points.
 * Used in the wizard capture flow to get a stable position from noisy readings.
 *
 * @param samples Array of {x, y} points
 * @returns { x, y } median position, or null if no samples
 */
export function medianPoint(
	samples: { x: number; y: number }[],
): { x: number; y: number } | null {
	if (samples.length === 0) return null;
	return {
		x: median(samples.map((s) => s.x)),
		y: median(samples.map((s) => s.y)),
	};
}

/**
 * Compute room dimensions and furthest point from sensor based on grid.
 *
 * widthM/depthM cover every inside-room cell, including any painted past the
 * sensor's cone — the room's true extent. furthestM is narrower: it answers
 * "how far do I need Max distance to reach", so it excludes out-of-cone cells
 * (a permanent blind spot no distance setting fixes) while still counting
 * cells that are merely beyond the *configured* max range, since that's
 * exactly the distance the metric exists to surface.
 *
 * @param grid The grid array
 * @param origin Grid origin (calibration-space mm anchor)
 * @param perspective Perspective coefficients (null = no calibration)
 * @param fov Sensor FOV geometry (null = count all inside cells)
 * @param maxRangeMm Maximum detection range in mm (ignored when fov is null)
 * @returns { widthM, depthM, furthestM } as numbers in metres,
 *          or null if grid has no visible cells
 */
export function getGridRoomMetrics(
	grid: Uint8Array,
	origin: GridOrigin,
	perspective: number[] | null,
	fov?: SensorFov | null,
	maxRangeMm?: number,
): { widthM: number; depthM: number; furthestM: number } | null {
	// Classification only applies when both fov and maxRangeMm are supplied
	// (matching isCellInSensorRange's callers); otherwise scan with fov=null,
	// which classifyCellInSensor short-circuits to "in_range" for free.
	const classifyFov = fov && maxRangeMm != null ? fov : null;
	const classifyRange = maxRangeMm ?? 0;

	// Sensor position: prefer fov (when provided), then perspective. When
	// known up-front, the furthest-distance fold rides along the bounds scan
	// so each cell is classified exactly once.
	const sensorPos = fov?.sensorPos ?? getSensorRoomPosition(perspective);

	let maxDistSq = 0;
	const foldFurthest =
		(sensorMmX: number, sensorMmY: number) => (col: number, row: number) => {
			const { x: cellMmX, y: cellMmY } = cellCenterMm(col, row, origin);
			const dx = cellMmX - sensorMmX;
			const dy = cellMmY - sensorMmY;
			const distSq = dx * dx + dy * dy;
			if (distSq > maxDistSq) maxDistSq = distSq;
		};

	const bounds = visibleCellBounds(
		grid,
		classifyFov,
		origin,
		classifyRange,
		sensorPos ? foldFurthest(sensorPos.x, sensorPos.y) : undefined,
	);
	if (bounds.minCol > bounds.maxCol) return null;

	const widthMm = (bounds.maxCol - bounds.minCol + 1) * GRID_CELL_MM;
	const depthMm = (bounds.maxRow - bounds.minRow + 1) * GRID_CELL_MM;

	if (!sensorPos) {
		// No sensor position known — its fallback (the top-centre of the
		// painted room) needs the bounds first, so fold in a second scan. fov
		// must be null here (a SensorFov always carries sensorPos), making the
		// re-scan classification-free.
		//
		// Both terms are calibration-space mm, so both go through the origin —
		// `widthMm / 2` and `0` were only the room's top-centre back when the
		// room was pinned to calibration (0,0) by a derived origin. A room
		// extended left of, or toward, the sensor now sits at negative x/y.
		const centreX =
			((bounds.minCol + bounds.maxCol + 1) / 2 - origin.col) * GRID_CELL_MM;
		const topY = (bounds.minRow - origin.row) * GRID_CELL_MM;
		visibleCellBounds(
			grid,
			classifyFov,
			origin,
			classifyRange,
			foldFurthest(centreX, topY),
		);
	}

	return {
		widthM: widthMm / 1000,
		depthM: depthMm / 1000,
		furthestM: Math.sqrt(maxDistSq) / 1000,
	};
}
