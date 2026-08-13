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
export const CELL_BG_OUT_OF_RANGE =
	"repeating-linear-gradient(45deg, transparent, transparent 3px, rgba(0,0,0,0.13) 3px, rgba(0,0,0,0.13) 4px), repeating-linear-gradient(-45deg, transparent, transparent 3px, rgba(0,0,0,0.13) 3px, rgba(0,0,0,0.13) 4px), #c8c8c8";
/** The bare cross-hatch layers, sans backdrop, shared by every hatched state. */
const CROSS_HATCH =
	"repeating-linear-gradient(45deg, transparent, transparent 3px, rgba(0,0,0,0.13) 3px, rgba(0,0,0,0.13) 4px), repeating-linear-gradient(-45deg, transparent, transparent 3px, rgba(0,0,0,0.13) 3px, rgba(0,0,0,0.13) 4px)";

/** Percent of the cell's own colour kept under the out-of-cone grey wash. */
const OUT_OF_CONE_WASH_PCT = 62;

/**
 * Cross-hatch an inside-room cell over its OWN colour rather than a fixed
 * white. Since the room became extendable, an inside-room cell can sit out of
 * the sensor's reach and still be one the user deliberately painted, and still
 * belong to a named zone — hatching it onto a hardcoded backdrop would erase
 * the zone colour and make a freshly painted room cell look identical to the
 * padding it replaced. The hatch is the decoration; the colour is the data.
 *
 * Emitted as `background-color` + `background-image` longhands rather than the
 * `background` shorthand: the base is frequently a `var()` or `color-mix()`,
 * and a shorthand mixing those with gradient layers is dropped wholesale by
 * jsdom's CSS parser, so the cells would render with no background at all
 * under test while looking correct in a browser.
 *
 * @param base The cell's own fill (from `getCellColor`).
 * @returns A CSS declaration fragment, semicolon-terminated.
 */
export function hatchOver(base: string): string {
	return `background-color: ${base}; background-image: ${CROSS_HATCH};`;
}

/**
 * Same idea for cells outside the sensor's 120° cone, but washed toward grey
 * first. Out-of-cone is the *permanent* limitation — no setting reaches it,
 * only remounting the sensor — so it reads heavier than the merely
 * configured-out hatch while still showing the cell's zone colour through.
 */
export function coneShadeOver(base: string): string {
	return hatchOver(
		`color-mix(in srgb, ${base} ${OUT_OF_CONE_WASH_PCT}%, #808080)`,
	);
}

/** Wrap a plain colour (or the legacy compound values) as the same fragment. */
export function backgroundCss(value: string): string {
	return `background: ${value};`;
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
