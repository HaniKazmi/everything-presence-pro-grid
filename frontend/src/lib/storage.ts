/**
 * localStorage keys and safe accessors for cross-tab panel state.
 *
 * View / sidebar-tab state is per-tab (URL fragment); only the
 * selected device mac is persisted across tabs.
 */

export const STORAGE_KEY_SELECTED_MAC = "epp_selected_mac";

export function readStoredMac(): string | null {
	try {
		return localStorage.getItem(STORAGE_KEY_SELECTED_MAC);
	} catch {
		return null;
	}
}

export function persistSelectedMac(mac: string): void {
	try {
		if (mac === "") {
			localStorage.removeItem(STORAGE_KEY_SELECTED_MAC);
		} else {
			localStorage.setItem(STORAGE_KEY_SELECTED_MAC, mac);
		}
	} catch {
		/* localStorage unavailable */
	}
}

/** JSON array of full locale codes (e.g. "pt-BR") the nudge was dismissed for. */
export const STORAGE_KEY_LANG_REQUEST_DISMISSED = "epp_lang_request_dismissed";

function readDismissedSet(): string[] {
	try {
		const raw = localStorage.getItem(STORAGE_KEY_LANG_REQUEST_DISMISSED);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((v): v is string => typeof v === "string")
			: [];
	} catch {
		return [];
	}
}

/** Whether the translation nudge was dismissed for this exact locale. */
export function isLangRequestDismissed(code: string): boolean {
	return readDismissedSet().includes(code);
}

/**
 * Remember that the user dismissed the nudge for `code`. Stores a set, so each
 * dismissed locale stays dismissed even after switching to (and dismissing)
 * another unshipped locale.
 */
export function persistDismissedLangRequest(code: string): void {
	try {
		const dismissed = readDismissedSet();
		if (dismissed.includes(code)) return;
		dismissed.push(code);
		localStorage.setItem(
			STORAGE_KEY_LANG_REQUEST_DISMISSED,
			JSON.stringify(dismissed),
		);
	} catch {
		/* localStorage unavailable */
	}
}

/**
 * Read/write a "1"/"0" boolean flag. localStorage can throw outright (Safari
 * private mode, storage disabled by policy), so every access is guarded and a
 * failed read is simply "not set".
 */
function readFlag(key: string): boolean {
	try {
		return localStorage.getItem(key) === "1";
	} catch {
		return false;
	}
}

function writeFlag(key: string, on: boolean): void {
	try {
		localStorage.setItem(key, on ? "1" : "0");
	} catch {
		/* localStorage unavailable */
	}
}

export const STORAGE_KEY_HEATMAP_ENABLED = "epp_heatmap_enabled_";

export function readHeatmapEnabled(mac: string): boolean {
	return readFlag(STORAGE_KEY_HEATMAP_ENABLED + mac);
}

export function persistHeatmapEnabled(mac: string, enabled: boolean): void {
	writeFlag(STORAGE_KEY_HEATMAP_ENABLED + mac, enabled);
}

// One-time hint shown the first time a paint stroke touches a cell outside
// the sensor's reach (out of its 120° cone, or beyond the configured max
// range) — explains that presence won't be detected there until Max
// distance is raised. Global (not per-device/per-mac): it's explaining a
// general concept, not device state, so once acknowledged it stays
// acknowledged everywhere.
export const STORAGE_KEY_UNREACHABLE_HINT_DISMISSED =
	"epp_unreachable_hint_dismissed";

export function isUnreachableHintDismissed(): boolean {
	return readFlag(STORAGE_KEY_UNREACHABLE_HINT_DISMISSED);
}

export function persistUnreachableHintDismissed(): void {
	writeFlag(STORAGE_KEY_UNREACHABLE_HINT_DISMISSED, true);
}

// Card-only, per-device heatmap preference for the "toggle on card" mode.
// Deliberately a SEPARATE key from the panel's STORAGE_KEY_HEATMAP_ENABLED
// (which is keyed by MAC): the card keeps its own preference keyed by
// device_id, so the card and panel never share heatmap state.
export const STORAGE_KEY_CARD_HEATMAP_ENABLED = "epp_card_heatmap_enabled_";

export function readCardHeatmapEnabled(deviceId: string): boolean {
	return readFlag(STORAGE_KEY_CARD_HEATMAP_ENABLED + deviceId);
}

export function persistCardHeatmapEnabled(
	deviceId: string,
	enabled: boolean,
): void {
	writeFlag(STORAGE_KEY_CARD_HEATMAP_ENABLED + deviceId, enabled);
}
