import { describe, expect, it } from "vitest";
import "../../components/epp-grid.js";
import type { EppGrid } from "../../components/epp-grid.js";
import { clipSegmentToWindow } from "../../components/epp-grid.js";
import { initGridFromRoom } from "../../lib/grid.js";
import { solvePerspective } from "../../lib/perspective.js";
import { computeSensorFov, sensorFacingEdge } from "../../lib/room-geometry.js";

const W = 4000;
const D = 3000;
const ROOM = [
	{ x: 0, y: 0 },
	{ x: W, y: 0 },
	{ x: W, y: D },
	{ x: 0, y: D },
];

/** Perspective for a sensor mounted anywhere, facing `ahead`. */
function mounted(
	sensor: { x: number; y: number },
	ahead: { x: number; y: number },
): number[] {
	const right = { x: ahead.y, y: -ahead.x };
	const raw = ROOM.map((p) => {
		const vx = p.x - sensor.x;
		const vy = p.y - sensor.y;
		return { x: vx * right.x + vy * right.y, y: vx * ahead.x + vy * ahead.y };
	});
	return solvePerspective(raw, ROOM) as number[];
}

const FRONT_WALL = mounted({ x: W / 2, y: 0 }, { x: 0, y: 1 });
const RIGHT_WALL = mounted({ x: W, y: D / 2 }, { x: -1, y: 0 });

async function mount(
	opts: { perspective?: number[] | null; showSensor?: boolean } = {},
): Promise<EppGrid> {
	const perspective =
		opts.perspective === undefined ? FRONT_WALL : opts.perspective;
	const fov = perspective ? computeSensorFov(perspective) : null;
	const { grid, origin } = initGridFromRoom(W, D, sensorFacingEdge(fov));
	const el = document.createElement("epp-grid") as EppGrid;
	el.grid = grid;
	el.origin = origin;
	el.perspective = perspective;
	el.showSensor = opts.showSensor ?? true;
	document.body.appendChild(el);
	await el.updateComplete;
	return el;
}

const mountGlyph = (el: EppGrid) =>
	el.shadowRoot?.querySelector(".sensor-mount") as HTMLElement | null;
const coneRays = (el: EppGrid) => [
	...(el.shadowRoot?.querySelectorAll(".sensor-cone line") ?? []),
];
const cone = (el: EppGrid) => coneRays(el)[0] ?? null;
const pct = (style: string, prop: "left" | "top") =>
	Number.parseFloat(
		style.match(new RegExp(`${prop}:\\s*([-\\d.]+)%`))?.[1] ?? "NaN",
	);

describe("epp-grid sensor marker", () => {
	it("is hidden unless the editor asks for it", async () => {
		const el = await mount({ showSensor: false });
		expect(mountGlyph(el)).toBeNull();
		expect(cone(el)).toBeNull();
	});

	it("is hidden on an uncalibrated device", async () => {
		const el = await mount({ perspective: null });
		expect(mountGlyph(el)).toBeNull();
	});

	it("draws the mount and its cone once calibrated", async () => {
		const el = await mount();
		expect(mountGlyph(el)).not.toBeNull();
		expect(cone(el)).not.toBeNull();
	});

	it("puts a front-wall sensor at the top of the room, centred", async () => {
		const el = await mount();
		const style = mountGlyph(el)?.getAttribute("style") ?? "";
		// Room spans the full width of the window, so the sensor at x=W/2
		// lands mid-width; y=0 is the room's own top edge.
		expect(pct(style, "left")).toBeGreaterThan(40);
		expect(pct(style, "left")).toBeLessThan(60);
		expect(pct(style, "top")).toBeLessThan(20);
	});

	it("puts a right-wall sensor on the right, halfway down", async () => {
		const el = await mount({ perspective: RIGHT_WALL });
		const style = mountGlyph(el)?.getAttribute("style") ?? "";
		expect(pct(style, "left")).toBeGreaterThan(80);
		expect(pct(style, "top")).toBeGreaterThan(40);
		expect(pct(style, "top")).toBeLessThan(60);
	});

	it("draws the cone as two rays that never leave the render window", async () => {
		// The map's overlay svg is NOT the size of the cell area, so neither
		// overflow:hidden nor an svg clipPath actually crops this — an
		// unclipped cone painted across the caption and the editor chrome
		// below the map. The truncation is geometric for that reason.
		const rays = coneRays(await mount());
		expect(rays.length).toBe(2);
		for (const ray of rays) {
			for (const attr of ["x1", "y1", "x2", "y2"]) {
				const v = Number(ray.getAttribute(attr));
				expect(Number.isFinite(v)).toBe(true);
				expect(v).toBeGreaterThanOrEqual(-0.001);
				expect(v).toBeLessThanOrEqual(100.001);
			}
		}
	});

	it("clamps an off-window sensor to the boundary and flags it", async () => {
		// Erase the room back to a patch in the bottom-left, so the render
		// window no longer contains the mount up at y=0.
		const el = await mount();
		const shrunk = new Uint8Array(el.grid.length);
		for (let r = 12; r <= 15; r++) {
			for (let c = 1; c <= 4; c++) shrunk[r * 20 + c] = 1;
		}
		el.grid = shrunk;
		await el.updateComplete;

		const glyph = mountGlyph(el);
		expect(glyph?.classList.contains("off-grid")).toBe(true);
		const style = glyph?.getAttribute("style") ?? "";
		// Clamped into the window rather than drawn outside it, where the svg
		// would paint over the surrounding editor chrome.
		expect(pct(style, "left")).toBeGreaterThanOrEqual(0);
		expect(pct(style, "left")).toBeLessThanOrEqual(100);
		expect(pct(style, "top")).toBeGreaterThanOrEqual(0);
		expect(pct(style, "top")).toBeLessThanOrEqual(100);
	});

	it("labels the two states differently for screen readers", async () => {
		const onGrid = mountGlyph(await mount())?.getAttribute("aria-label");
		const el = await mount();
		const shrunk = new Uint8Array(el.grid.length);
		for (let r = 12; r <= 15; r++) {
			for (let c = 1; c <= 4; c++) shrunk[r * 20 + c] = 1;
		}
		el.grid = shrunk;
		await el.updateComplete;
		const offGrid = mountGlyph(el)?.getAttribute("aria-label");

		expect(onGrid).toBeTruthy();
		expect(offGrid).toBeTruthy();
		expect(onGrid).not.toBe(offGrid);
	});

	it("points the glyph along the sensor's facing", async () => {
		// A front-wall sensor looks down the grid (+y screen) => ~90deg;
		// a right-wall sensor looks left => ~180deg.
		const front = mountGlyph(await mount())?.getAttribute("style") ?? "";
		const side =
			mountGlyph(await mount({ perspective: RIGHT_WALL }))?.getAttribute(
				"style",
			) ?? "";
		const angle = (s: string) =>
			Number.parseFloat(
				s.match(/--sensor-angle:\s*([-\d.]+)deg/)?.[1] ?? "NaN",
			);
		expect(angle(front)).toBeCloseTo(90, 0);
		expect(Math.abs(angle(side))).toBeCloseTo(180, 0);
	});
});

describe("clipSegmentToWindow", () => {
	it("leaves a fully-inside segment alone", () => {
		const seg = clipSegmentToWindow({ x: 10, y: 10 }, { x: 90, y: 80 });
		expect(seg).toEqual([
			{ x: 10, y: 10 },
			{ x: 90, y: 80 },
		]);
	});

	it("truncates at the edge it leaves through", () => {
		const seg = clipSegmentToWindow({ x: 50, y: 50 }, { x: 250, y: 50 });
		expect(seg?.[0]).toEqual({ x: 50, y: 50 });
		expect(seg?.[1].x).toBeCloseTo(100, 6);
		expect(seg?.[1].y).toBeCloseTo(50, 6);
	});

	it("truncates both ends when the segment crosses right through", () => {
		const seg = clipSegmentToWindow({ x: -100, y: 50 }, { x: 200, y: 50 });
		expect(seg?.[0].x).toBeCloseTo(0, 6);
		expect(seg?.[1].x).toBeCloseTo(100, 6);
	});

	it("drops a segment that misses the window entirely", () => {
		expect(
			clipSegmentToWindow({ x: 150, y: 10 }, { x: 200, y: 90 }),
		).toBeNull();
		expect(
			clipSegmentToWindow({ x: 10, y: -50 }, { x: 90, y: -10 }),
		).toBeNull();
	});

	it("handles axis-parallel segments outside the window", () => {
		// p === 0 branch: parallel to the edge being tested.
		expect(clipSegmentToWindow({ x: -5, y: 10 }, { x: -5, y: 90 })).toBeNull();
		expect(
			clipSegmentToWindow({ x: 10, y: 105 }, { x: 90, y: 105 }),
		).toBeNull();
	});

	it("keeps a segment that runs exactly along an edge", () => {
		const seg = clipSegmentToWindow({ x: 0, y: 10 }, { x: 0, y: 90 });
		expect(seg).toEqual([
			{ x: 0, y: 10 },
			{ x: 0, y: 90 },
		]);
	});
});
