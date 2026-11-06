import { initGridFromRoom } from "../../lib/grid.js";

/**
 * Seed a panel's grid state from room dimensions.
 *
 * A grid is only meaningful alongside the origin it is anchored to, so the two
 * always have to be assigned together — this keeps that pairing in one place
 * instead of three lines repeated at every fixture.
 */
export function seedPanelGrid(
	host: { _grid: Uint8Array; _origin: { col: number; row: number } },
	roomWidth = 3000,
	roomDepth = 4000,
): void {
	const { grid, origin } = initGridFromRoom(roomWidth, roomDepth);
	host._grid = grid;
	host._origin = origin;
}

/** Same, for an `<epp-grid>` element (whose props drop the underscore). */
export function seedElementGrid(
	el: { grid: Uint8Array; origin: { col: number; row: number } },
	roomWidth = 3000,
	roomDepth = 4000,
): void {
	Object.assign(el, initGridFromRoom(roomWidth, roomDepth));
}
