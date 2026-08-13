import { describe, expect, it } from "vitest";
import "../../components/epp-grid.js";
import type { EppGrid } from "../../components/epp-grid.js";
import {
	CELL_OVERLAY_INTERFERENCE,
	CELL_ROOM_BIT,
	cellSetOverlay,
	type GridOrigin,
	initGridFromRoom,
} from "../../lib/grid.js";

function gridWithOverlay(): { grid: Uint8Array; origin: GridOrigin } {
	const { grid, origin } = initGridFromRoom(3000, 3000);
	// pick an inside cell and stamp an interference overlay on it
	const idx = grid.findIndex((b) => (b & CELL_ROOM_BIT) !== 0);
	grid[idx] = cellSetOverlay(grid[idx], CELL_OVERLAY_INTERFERENCE);
	return { grid, origin };
}

async function mount(showOverlays: boolean): Promise<EppGrid> {
	const el = document.createElement("epp-grid") as EppGrid;
	el.roomWidth = 3000;
	el.roomDepth = 3000;
	const { grid, origin } = gridWithOverlay();
	el.origin = origin;
	el.perspective = [1, 0, 0, 0, 1, 0, 0, 0, 1];
	el.grid = grid;
	el.showOverlays = showOverlays;
	document.body.appendChild(el);
	await el.updateComplete;
	return el;
}

/**
 * Cells carrying the INTERFERENCE stripe specifically. `background-image` on
 * its own no longer identifies an overlay: out-of-reach cells use the same
 * longhand for their cross-hatch (see hatchOver in lib/heatmap.ts), so the
 * stripe's own error colour is what distinguishes it.
 */
function stripedCells(el: EppGrid): number {
	return [...el.shadowRoot!.querySelectorAll(".cell")].filter((c) =>
		(c as HTMLElement).getAttribute("style")?.includes("--error-color"),
	).length;
}

describe("epp-grid showOverlays", () => {
	it("renders overlay stripes by default (true)", async () => {
		const el = await mount(true);
		expect(stripedCells(el)).toBeGreaterThan(0);
	});

	it("omits overlay stripes when showOverlays is false", async () => {
		const el = await mount(false);
		expect(stripedCells(el)).toBe(0);
	});
});
