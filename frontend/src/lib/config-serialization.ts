import type { WizardCorner } from "../types.js";
import type { FurnitureItem } from "./furniture.js";
import {
	clampTextSizeMm,
	DEFAULT_TEXT_ALIGN,
	DEFAULT_TEXT_FONT,
	DEFAULT_TEXT_SIZE_MM,
	TEXT_FONTS,
	TEXT_ICON,
	TEXT_LABEL_KEY,
	TEXT_MAX_LEN,
} from "./furniture.js";
import {
	type CanvasEdge,
	defaultOrigin,
	GRID_CELL_COUNT,
	type GridOrigin,
	initGridFromRoom,
	MAX_ZONES,
	NUM_ZONE_SLOTS,
} from "./grid.js";
import { computeSensorFov, sensorFacingEdge } from "./room-geometry.js";
import { SETTINGS_DEFAULTS } from "./settings-defaults.js";
import {
	ZONE_COLORS,
	ZONE_TYPE_KEYS,
	type Zone0Config,
	type ZoneConfig,
} from "./zone-defaults.js";

// DFRobot C4001 static-presence trigger delay ("on delay") hardware limit.
// The sensor accepts 0-2s; values up to 30 were storable under the old slider,
// so a stale stored value must be clamped on load or the set_settings schema
// (which now rejects >2) would fail a save where the slider was left untouched.
export const STATIC_ON_DELAY_MAX = 2;

// Pre-0.95 layouts stored "rest"/"thoroughfare" zone types. Map them to
// their closest modern equivalents — rest→bed (600s timeout: someone
// sleeping must not time out) and thoroughfare→transit (3s) — NOT the
// generic "default" row (10s). MUST stay an exact mirror of the backend's
// _LEGACY_ZONE_TYPE_MAP in
// custom_components/eppgrid/device_manager/_helpers.py, or the editor would
// display different timing than the device runs.
const LEGACY_ZONE_TYPE_MAP: Record<string, Zone0Config["type"]> = {
	rest: "bed",
	thoroughfare: "transit",
};

// Coerce an unknown stored `type` to a valid key. Legacy types resolve via
// LEGACY_ZONE_TYPE_MAP; anything else unrecognised falls through to
// "default" so the <select> has a matching option.
function normalizeType(raw: unknown): Zone0Config["type"] {
	const mapped =
		typeof raw === "string" && raw in LEGACY_ZONE_TYPE_MAP
			? LEGACY_ZONE_TYPE_MAP[raw]
			: (raw as Zone0Config["type"]);
	return ZONE_TYPE_KEYS.includes(mapped) ? mapped : "default";
}

// Stored zone colors are interpolated into style attributes, so a crafted
// configuration blob could otherwise inject arbitrary CSS. Only the exact
// #rrggbb shape produced by the editor is accepted; anything else falls
// back to the slot's palette default.
export const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

function normalizeColor(raw: unknown, slotIndex: number): string {
	return typeof raw === "string" && HEX_COLOR_PATTERN.test(raw)
		? raw
		: ZONE_COLORS[(slotIndex - 1) % ZONE_COLORS.length];
}

/**
 * Return the value only when it is an exact `#RRGGBB` string, else undefined.
 * Used to validate the optional text-label colour/background at every storage
 * boundary (parse on load, serialize on save) so a stray empty/malformed value
 * is never persisted or sent to the backend. Contrast {@link normalizeColor},
 * which falls back to a palette default rather than undefined.
 */
export function validHexColor(raw: unknown): string | undefined {
	return typeof raw === "string" && HEX_COLOR_PATTERN.test(raw)
		? raw
		: undefined;
}

/**
 * Parsed calibration data from config.
 */
export interface ParsedCalibration {
	perspective: number[] | null;
	roomWidth: number;
	roomDepth: number;
	/** The 4 wizard corners the perspective was solved from, display-only
	 *  (drawing the walked quad on the grid); null if never saved (a
	 *  calibration from before this field existed) or invalid. */
	corners: WizardCorner[] | null;
}

/**
 * Parsed settings data from config.
 */
export interface ParsedSettings {
	temperatureOffset: number;
	humidityOffset: number;
	illuminanceOffset: number;
	motionTimeout: number;
	targetAutoDistance: boolean;
	targetMaxDistance: number;
	stuckTargetTimeout: number;
	assistedClearEnabled: boolean;
	assistedClearTimeout: number;
	staticAutoDistance: boolean;
	staticMinDistance: number;
	staticMaxDistance: number;
	staticTriggerThreshold: number;
	staticRenewThreshold: number;
	staticTimeout: number;
	staticOnDelay: number;
	entities: Record<string, boolean>;
	logLevels: Record<string, string>;
	ledMode: string;
	ledBrightness: number;
	ledPresenceColor: string;
	relayTriggerMode: string;
	relayContactMode: string;
	targetUpdateRateMs: number;
	zoneUpdateRateMs: number;
}

/**
 * Full parsed config result — pure data, no side effects.
 */
export interface ParsedConfig {
	calibration: ParsedCalibration;
	furniture: FurnitureItem[];
	grid: Uint8Array;
	origin: GridOrigin;
	zone0: Zone0Config;
	zoneConfigs: (ZoneConfig | null)[];
	settings: ParsedSettings;
}

/** Strict finite-number guard — no string coercion (cf. `toFiniteNumber`). */
function isFiniteNumber(v: unknown): v is number {
	return typeof v === "number" && Number.isFinite(v);
}

/** Validate a stored `corners` blob: exactly 4 well-shaped wizard corners. */
function parseCorners(raw: unknown): WizardCorner[] | null {
	if (!Array.isArray(raw) || raw.length !== 4) return null;
	const corners: WizardCorner[] = [];
	for (const c of raw) {
		if (
			!c ||
			typeof c !== "object" ||
			!isFiniteNumber(c.raw_x) ||
			!isFiniteNumber(c.raw_y)
		) {
			return null;
		}
		corners.push({
			raw_x: c.raw_x,
			raw_y: c.raw_y,
			offset_side: isFiniteNumber(c.offset_side) ? c.offset_side : 0,
			offset_fb: isFiniteNumber(c.offset_fb) ? c.offset_fb : 0,
		});
	}
	return corners;
}

/**
 * Parse calibration from raw config object.
 *
 * @param config Raw config object from backend
 * @returns Parsed calibration data
 */
export function parseCalibration(config: any): ParsedCalibration {
	const cal = config?.calibration;
	const persp = cal?.perspective;
	const valid =
		Array.isArray(persp) &&
		persp.length === 8 &&
		persp.every(isFiniteNumber) &&
		persp.some((c) => Math.abs(c) > 1e-9);
	if (valid && cal.room_width > 0) {
		return {
			perspective: persp,
			roomWidth: cal.room_width || 0,
			roomDepth: cal.room_depth || 0,
			corners: parseCorners(cal.corners),
		};
	}
	return { perspective: null, roomWidth: 0, roomDepth: 0, corners: null };
}

/**
 * Parse furniture items from raw layout data, applying defaults for missing fields.
 *
 * @param rawFurniture Raw furniture array from layout
 * @returns Parsed furniture items with all fields filled
 */
function toFiniteNumber(v: unknown, fallback: number): number {
	const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
	return Number.isFinite(n) ? n : fallback;
}

function toPositiveSize(v: unknown, fallback: number): number {
	const n = toFiniteNumber(v, fallback);
	return n > 0 ? n : fallback;
}

function toNonEmptyString(v: unknown, fallback: string): string {
	if (typeof v === "string" && v.length > 0) return v;
	if (typeof v === "number" && Number.isFinite(v)) return String(v);
	return fallback;
}

export function parseFurniture(rawFurniture: unknown): FurnitureItem[] {
	// Defensive: persisted config may legitimately be missing furniture
	// (undefined / null) but a corrupted blob could also hand us an object
	// or other non-array — bail to [] rather than throwing on .map().
	const arr = Array.isArray(rawFurniture) ? rawFurniture : [];
	return arr.map((f: any, i: number) => {
		const rawType = toNonEmptyString(f?.type, "icon");
		const type: "icon" | "svg" | "text" =
			rawType === "svg" ? "svg" : rawType === "text" ? "text" : "icon";
		const base: FurnitureItem = {
			id: toNonEmptyString(f?.id, `f_load_${i}`),
			type,
			icon: toNonEmptyString(f?.icon, type === "text" ? TEXT_ICON : "mdi:help"),
			label: toNonEmptyString(
				f?.label,
				type === "text" ? TEXT_LABEL_KEY : "Item",
			),
			x: toFiniteNumber(f?.x, 0),
			y: toFiniteNumber(f?.y, 0),
			width: toPositiveSize(f?.width, 600),
			height: toPositiveSize(f?.height, 600),
			rotation: toFiniteNumber(f?.rotation, 0),
			lockAspect:
				typeof f?.lockAspect === "boolean" ? f.lockAspect : type !== "svg",
		};
		if (type !== "text") return base;
		const fontKey = TEXT_FONTS.some((ft) => ft.key === f?.fontFamily)
			? (f.fontFamily as string)
			: DEFAULT_TEXT_FONT;
		const align =
			f?.align === "left" || f?.align === "right" || f?.align === "center"
				? f.align
				: DEFAULT_TEXT_ALIGN;
		return {
			...base,
			text: typeof f?.text === "string" ? f.text.slice(0, TEXT_MAX_LEN) : "",
			fontFamily: fontKey,
			fontSize: clampTextSizeMm(
				toFiniteNumber(f?.fontSize, DEFAULT_TEXT_SIZE_MM),
			),
			color: validHexColor(f?.color),
			bold: f?.bold === true,
			italic: f?.italic === true,
			align,
			background: validHexColor(f?.background),
		};
	});
}

/** Validate a stored `origin` blob: two finite integers, or null. */
export function parseOrigin(raw: unknown): GridOrigin | null {
	const o = raw as { col?: unknown; row?: unknown } | null | undefined;
	if (o && Number.isInteger(o.col) && Number.isInteger(o.row)) {
		return { col: o.col as number, row: o.row as number };
	}
	return null;
}

/**
 * Parse the grid (and its origin) from layout data, or initialize from room
 * dimensions.
 *
 * @param layout Raw layout object
 * @param roomWidth Room width in mm
 * @param roomDepth Room depth in mm
 * @param deadEdge Canvas edge the sensor backs onto, for the initial
 *   rectangle's reserved line; omitted falls back to a front-wall mount.
 * @returns The grid Uint8Array plus the origin it's anchored to
 */
export function parseGrid(
	layout: any,
	roomWidth: number,
	roomDepth: number,
	deadEdge?: CanvasEdge,
): { grid: Uint8Array; origin: GridOrigin } {
	if (layout?.grid_bytes && Array.isArray(layout.grid_bytes)) {
		// Normalize wrong-length blobs into a fresh full-size grid (copy +
		// zero-pad / truncate, mirroring the firmware's load_from_bytes).
		// Building the Uint8Array directly from a short array would yield a
		// short grid that every grid[i] consumer downstream reads as
		// undefined. Note the asymmetry with saved configurations:
		// GridStateController.loadConfiguration fail-closes on a wrong-length
		// grid (user-visible error, user re-saves), while this path is the
		// device's own stored layout where there's no re-save recourse — so
		// we repair instead of reject.
		const grid = new Uint8Array(GRID_CELL_COUNT);
		const src = layout.grid_bytes as unknown[];
		const n = Math.min(src.length, GRID_CELL_COUNT);
		for (let i = 0; i < n; i++) {
			// Uint8Array assignment coerces non-numeric entries to 0.
			grid[i] = src[i] as number;
		}
		// A grid saved before the origin field existed (or never re-saved
		// since) has no stored origin — fall back to the historical
		// room_width-derived placement, mirroring the backend's absent-origin
		// fallback in device_manager/_connection.py.
		return {
			grid,
			origin: parseOrigin(layout.origin) ?? defaultOrigin(roomWidth),
		};
	}
	if (roomWidth > 0 && roomDepth > 0) {
		return initGridFromRoom(roomWidth, roomDepth, deadEdge);
	}
	return {
		grid: new Uint8Array(GRID_CELL_COUNT),
		origin: defaultOrigin(roomWidth),
	};
}

/**
 * Parsed zone configurations: zone 0 (room boundary) and named zones 1-7.
 */
export interface ParsedZoneConfigs {
	zone0: Zone0Config;
	zones: (ZoneConfig | null)[];
}

/**
 * Parse zone configurations from layout data.
 *
 * `zone_slots` is a length-8 array: index 0 holds zone 0's settings
 * (`{ type, trigger?, renew?, timeout?, handoff_timeout? }`, no name/color);
 * indices 1-7 hold named zones (`ZoneConfig | null`).
 *
 * Fail-closed at the storage boundary: if the incoming data isn't exactly
 * length NUM_ZONE_SLOTS or slot 0 isn't an object, return the default shape
 * rather than risk silently shifting zone indices (e.g. legacy length-7
 * arrays where slot 0 was a named zone, not zone 0).
 *
 * @param layout Raw layout object (should contain a `zone_slots` array)
 * @returns Parsed zone 0 config plus MAX_ZONES named zone configs
 */
export function parseZoneConfigs(layout: any): ParsedZoneConfigs {
	const defaultResult: ParsedZoneConfigs = {
		zone0: { type: "default" },
		zones: Array(MAX_ZONES).fill(null),
	};
	const slots = layout?.zone_slots;
	if (!Array.isArray(slots) || slots.length !== NUM_ZONE_SLOTS) {
		return defaultResult;
	}
	if (!slots[0] || typeof slots[0] !== "object") {
		return defaultResult;
	}
	const zone0: Zone0Config = {
		type: normalizeType(slots[0].type),
		trigger: slots[0].trigger,
		renew: slots[0].renew,
		timeout: slots[0].timeout,
		handoff_timeout: slots[0].handoff_timeout,
	};
	const zones = Array.from({ length: MAX_ZONES }, (_, i) => {
		const s = slots[i + 1];
		if (!s || typeof s !== "object") return null;
		return {
			...s,
			type: normalizeType(s.type),
			color: normalizeColor(s.color, i + 1),
		} as ZoneConfig;
	});
	return { zone0, zones };
}

/**
 * Parse settings from raw config object, applying defaults.
 *
 * @param raw Raw settings object (may be undefined)
 * @param entities Entity states from backend (may be undefined)
 * @returns Parsed settings with defaults applied
 */
export function parseSettings(
	raw: any,
	entities?: any,
	logLevels?: any,
): ParsedSettings {
	const s = raw || {};
	// Fallbacks come from SETTINGS_DEFAULTS — the canonical defaults map —
	// rather than hard-coded copies of the same values, so a default change
	// can never leave this parser silently disagreeing with sparse-save /
	// restore. (entities/logLevels arrive as separate arguments and default
	// to empty maps by design: "no data" rather than "canonical defaults".)
	const d = SETTINGS_DEFAULTS;
	return {
		temperatureOffset: s.temperature_offset ?? d.temperature_offset,
		humidityOffset: s.humidity_offset ?? d.humidity_offset,
		illuminanceOffset: s.illuminance_offset ?? d.illuminance_offset,
		motionTimeout: s.motion_timeout ?? d.motion_timeout,
		targetAutoDistance: s.target_auto_distance ?? d.target_auto_distance,
		targetMaxDistance: s.target_max_distance ?? d.target_max_distance,
		stuckTargetTimeout: s.stuck_target_timeout ?? d.stuck_target_timeout,
		assistedClearEnabled: s.assisted_clear_enabled ?? d.assisted_clear_enabled,
		assistedClearTimeout: s.assisted_clear_timeout ?? d.assisted_clear_timeout,
		staticAutoDistance: s.static_auto_distance ?? d.static_auto_distance,
		staticMinDistance: s.static_min_distance ?? d.static_min_distance,
		staticMaxDistance: s.static_max_distance ?? d.static_max_distance,
		staticTriggerThreshold:
			s.static_trigger_threshold ?? d.static_trigger_threshold,
		staticRenewThreshold: s.static_renew_threshold ?? d.static_renew_threshold,
		staticTimeout: s.static_timeout ?? d.static_timeout,
		staticOnDelay: Math.min(
			Math.max(s.static_on_delay ?? d.static_on_delay, 0),
			STATIC_ON_DELAY_MAX,
		),
		entities: entities || {},
		logLevels: logLevels ?? {},
		ledMode: s.led_mode ?? d.led_mode,
		ledBrightness: s.led_brightness ?? d.led_brightness,
		ledPresenceColor: s.led_presence_color ?? d.led_presence_color,
		relayTriggerMode: s.relay_trigger_mode ?? d.relay_trigger_mode,
		relayContactMode: s.relay_contact_mode ?? d.relay_contact_mode,
		targetUpdateRateMs: s.target_update_rate_ms ?? d.target_update_rate_ms,
		zoneUpdateRateMs: s.zone_update_rate_ms ?? d.zone_update_rate_ms,
	};
}

/**
 * Parse the full config object into structured data.
 * This is a pure function: no side effects, no DOM, no `this`.
 *
 * @param config Raw config from the backend
 * @returns ParsedConfig with all fields populated
 */
export function parseConfig(config: any): ParsedConfig {
	const calibration = parseCalibration(config);
	const layout = config?.room_layout || {};

	const furniture = parseFurniture(layout.furniture);
	const { grid, origin } = parseGrid(
		layout,
		calibration.roomWidth,
		calibration.roomDepth,
		sensorFacingEdge(
			calibration.perspective
				? computeSensorFov(calibration.perspective)
				: null,
		),
	);
	const { zone0, zones: zoneConfigs } = parseZoneConfigs(layout);

	return {
		calibration,
		furniture,
		grid,
		origin,
		zone0,
		zoneConfigs,
		settings: parseSettings(
			config?.settings,
			config?.entities,
			config?.log_levels,
		),
	};
}
