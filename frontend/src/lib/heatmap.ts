import {
	CELL_OVERLAY_ENTRY,
	CELL_OVERLAY_INTERFERENCE,
	CELL_OVERLAY_SUPPRESS,
	cellIsInside,
	cellZone,
	MAX_ZONES,
} from "./grid.js";
import type { ZoneConfig } from "./zone-defaults.js";

/**
 * CSS color strings for grid cells.
 */
export const CELL_COLOR_OUTSIDE = "var(--secondary-background-color, #e0e0e0)";
export const CELL_COLOR_ROOM = "var(--card-background-color, #fff)";
/** Flat grey backdrop for out-of-cone padding OUTSIDE the room. */
export const CELL_COLOR_OUT_OF_RANGE = "#c8c8c8";

/** The bare cross-hatch layers, sans backdrop, shared by every hatched state. */
const CROSS_HATCH =
	"repeating-linear-gradient(45deg, transparent, transparent 3px, rgba(0,0,0,0.13) 3px, rgba(0,0,0,0.13) 4px), repeating-linear-gradient(-45deg, transparent, transparent 3px, rgba(0,0,0,0.13) 3px, rgba(0,0,0,0.13) 4px)";

/** Percent of the cell's own colour kept under the out-of-cone grey wash. */
const OUT_OF_CONE_WASH_PCT = 62;

/**
 * How far out of the sensor's reach a cell is, as the grid draws it:
 * - `none` — reachable, or an unhatched fill (the overview wash, a floor plan).
 * - `range` — inside the cone, past the configured Max distance. Fixable.
 * - `cone` — outside the 120° cone. Permanent short of remounting the sensor,
 *   so it reads heavier: the same hatch over a grey-washed base.
 */
export type CellHatch = "none" | "range" | "cone";

/**
 * The complete background for one grid cell, as a CSS declaration fragment.
 *
 * The hatch always sits over the cell's OWN colour. Since the room became
 * extendable, an out-of-reach cell can be one the user deliberately painted
 * and can belong to a named zone — hatching onto a fixed backdrop would erase
 * the zone colour and make a freshly painted room cell look identical to the
 * padding it replaced. The hatch is the decoration; the colour is the data.
 *
 * Always emits BOTH longhands, `background-image: none` included, so callers
 * cannot produce a half-set background and no ordering between call sites can
 * leave a stale hatch behind. Longhands rather than the `background` shorthand
 * because the base is frequently a `var()` or `color-mix()`, and a shorthand
 * mixing those with gradient layers is dropped wholesale by jsdom's CSS
 * parser — the cells would render with no background at all under test while
 * looking correct in a browser.
 *
 * An overlay stripe is a LAYER here rather than a declaration of its own for
 * exactly the same reason the longhands are unconditional: appending a second
 * `background-image` after this one silently wins the cascade and erases the
 * hatch, which leaves a beyond-max-range overlay cell — whose only marker IS
 * the hatch — pixel-identical to a fully covered one. Stripe first so it sits
 * on top; both patterns are mostly transparent, so they read together.
 *
 * @param base The cell's own fill (from `getCellColor`).
 * @param hatch Which unreachable decoration to lay over it.
 * @param stripe Overlay stripe gradient(s), or "" for none.
 */
export function cellBackgroundCss(
	base: string,
	hatch: CellHatch = "none",
	stripe = "",
): string {
	const color =
		hatch === "cone"
			? `color-mix(in srgb, ${base} ${OUT_OF_CONE_WASH_PCT}%, #808080)`
			: base;
	const layers = [stripe, hatch === "none" ? "" : CROSS_HATCH].filter(Boolean);
	return `background-color: ${color}; background-image: ${
		layers.length > 0 ? layers.join(", ") : "none"
	};`;
}

/**
 * Fraction (percent) of neutral grey mixed into the room colour for the faded
 * "in room but no sensor coverage" fill used by the overview card. Small =
 * faint, so the room still reads as a single rectangle. Module-private: the
 * only consumer is `fadedRoomColor` below (mirrors this file's other single-use
 * internals like the stripe-colour constants).
 */
const OUT_OF_COVERAGE_WASH_PCT = 12;

/**
 * Faded fill for an in-room cell the sensor can't cover (outside the 120° cone
 * or beyond the configured max range). The rest-of-room colour tinted toward a
 * neutral grey — the room reads as one clean rectangle while the cell clearly
 * carries no coverage. Fades the room base, never a painted zone colour.
 *
 * Mixing toward a fixed neutral grey darkens a light room and lightens a dark
 * room, reading as "inactive" in either theme.
 *
 * @param roomColor Rest-of-room fill (defaults to the theme card background).
 */
export function fadedRoomColor(roomColor: string = CELL_COLOR_ROOM): string {
	return `color-mix(in srgb, ${roomColor} ${100 - OUT_OF_COVERAGE_WASH_PCT}%, #808080)`;
}

/**
 * Get the CSS color for a grid cell.
 *
 * - Outside cells: secondary background color
 * - Zone 0 (room default / rest-of-room): `roomColor`
 * - Zone 1-7: the zone's configured color
 *
 * @param cellValue The cell byte value from the grid
 * @param zoneConfigs Array of zone configurations
 * @param roomColor Fill for unpainted rest-of-room (zone 0) cells; defaults to
 *   the theme card background. Painted zones and outside cells ignore it.
 * @returns CSS color string
 */
export function getCellColor(
	cellValue: number,
	zoneConfigs: (ZoneConfig | null)[],
	roomColor: string = CELL_COLOR_ROOM,
): string {
	if (!cellIsInside(cellValue)) return CELL_COLOR_OUTSIDE;

	const zone = cellZone(cellValue);
	if (zone > 0 && zone <= MAX_ZONES) {
		const config = zoneConfigs[zone - 1];
		if (config) return config.color;
	}
	return roomColor;
}

// Canonical overlay-stripe colors: theme error-color for interference and
// suppress, neutral dark for entry/exit. Both the grid cells and the
// overlay-sidebar swatches must derive from these — they had silently
// diverged (hardcoded rgba in the sidebar vs theme var on the cells).
const ENTRY_STRIPE_COLOR = "rgba(60,60,60,0.7)";
const ERROR_STRIPE_COLOR = "var(--error-color, #cc3333)";

function stripe(angleDeg: number, color: string, gapPx: number): string {
	// 2px-wide stripes separated by gapPx of transparency.
	return `repeating-linear-gradient(${angleDeg}deg, transparent, transparent ${gapPx}px, ${color} ${gapPx}px, ${color} ${gapPx + 2}px)`;
}

/**
 * Single source for the entry / interference / suppress stripe patterns.
 * Returns a repeating-linear-gradient list usable as background(-image).
 * The stripe pitch is the caller's: grid cells use 5-6px, the
 * overlay-sidebar's 16px swatches use 4px. Returns "" for unknown kinds.
 */
export function overlayStripeGradient(kind: number, gapPx: number): string {
	switch (kind) {
		case CELL_OVERLAY_ENTRY:
			return stripe(45, ENTRY_STRIPE_COLOR, gapPx);
		case CELL_OVERLAY_INTERFERENCE:
			return stripe(-45, ERROR_STRIPE_COLOR, gapPx);
		case CELL_OVERLAY_SUPPRESS:
			return `${stripe(-45, ERROR_STRIPE_COLOR, gapPx)}, ${stripe(45, ERROR_STRIPE_COLOR, gapPx)}`;
		default:
			return "";
	}
}

// Fixed domain colour ramp for the activity heatmap (reads the same in light/dark).
const HEAT_STOPS: Array<[number, number, number]> = [
	[255, 224, 130], // amber (low)
	[255, 138, 0], // orange (mid)
	[221, 44, 0], // red (high)
];

/** Map a 0..255 activity value to an rgba heat colour; transparent when empty. */
export function heatCellColor(value: number): string {
	if (value <= 0) return "transparent";
	const t = Math.min(1, Math.max(0, value / 255));
	// log-scaled so faint cells stay visible without swamping the peaks
	const s = Math.log1p(t * 9) / Math.log(10); // 0..1
	const seg = s >= 0.5 ? 1 : 0;
	const f = seg === 1 ? (s - 0.5) * 2 : s * 2;
	const [r0, g0, b0] = HEAT_STOPS[seg];
	const [r1, g1, b1] = HEAT_STOPS[seg + 1];
	const r = Math.round(r0 + (r1 - r0) * f);
	const g = Math.round(g0 + (g1 - g0) * f);
	const b = Math.round(b0 + (b1 - b0) * f);
	const alpha = Math.min(1, 0.15 + s * 0.7);
	return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}
