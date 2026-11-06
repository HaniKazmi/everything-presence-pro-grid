import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	isLangRequestDismissed,
	isUnreachableHintDismissed,
	persistCardHeatmapEnabled,
	persistDismissedLangRequest,
	persistHeatmapEnabled,
	persistSelectedMac,
	persistUnreachableHintDismissed,
	readCardHeatmapEnabled,
	readHeatmapEnabled,
	readStoredMac,
	STORAGE_KEY_CARD_HEATMAP_ENABLED,
	STORAGE_KEY_LANG_REQUEST_DISMISSED,
	STORAGE_KEY_SELECTED_MAC,
	STORAGE_KEY_UNREACHABLE_HINT_DISMISSED,
} from "../../lib/storage.js";

describe("lib/storage", () => {
	beforeEach(() => {
		localStorage.clear();
	});

	describe("readStoredMac", () => {
		it("returns null when nothing is stored", () => {
			expect(readStoredMac()).toBeNull();
		});

		it("returns the stored mac", () => {
			localStorage.setItem(STORAGE_KEY_SELECTED_MAC, "aa:bb:cc");
			expect(readStoredMac()).toBe("aa:bb:cc");
		});

		it("returns null when localStorage throws", () => {
			const spy = vi.spyOn(localStorage, "getItem").mockImplementation(() => {
				throw new Error("blocked");
			});
			expect(readStoredMac()).toBeNull();
			spy.mockRestore();
		});
	});

	describe("persistSelectedMac", () => {
		it("writes the mac", () => {
			persistSelectedMac("aa:bb:cc");
			expect(localStorage.getItem(STORAGE_KEY_SELECTED_MAC)).toBe("aa:bb:cc");
		});

		it("removes the key when passed an empty string", () => {
			localStorage.setItem(STORAGE_KEY_SELECTED_MAC, "aa:bb:cc");
			persistSelectedMac("");
			expect(localStorage.getItem(STORAGE_KEY_SELECTED_MAC)).toBeNull();
		});

		it("swallows errors when localStorage is unavailable", () => {
			const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
				throw new Error("blocked");
			});
			expect(() => persistSelectedMac("aa:bb:cc")).not.toThrow();
			spy.mockRestore();
		});
	});

	describe("language-request dismissal", () => {
		it("reports nothing dismissed initially", () => {
			expect(isLangRequestDismissed("fr")).toBe(false);
		});

		it("round-trips a dismissed locale code", () => {
			persistDismissedLangRequest("pt-BR");
			expect(isLangRequestDismissed("pt-BR")).toBe(true);
		});

		it("remembers multiple dismissed locales independently", () => {
			persistDismissedLangRequest("fr");
			persistDismissedLangRequest("de");
			expect(isLangRequestDismissed("fr")).toBe(true);
			expect(isLangRequestDismissed("de")).toBe(true);
			expect(isLangRequestDismissed("es")).toBe(false);
		});

		it("does not duplicate a re-dismissed locale", () => {
			persistDismissedLangRequest("fr");
			persistDismissedLangRequest("fr");
			expect(
				JSON.parse(
					localStorage.getItem(STORAGE_KEY_LANG_REQUEST_DISMISSED) ?? "[]",
				),
			).toEqual(["fr"]);
		});

		it("reports false when localStorage throws on read", () => {
			const spy = vi.spyOn(localStorage, "getItem").mockImplementation(() => {
				throw new Error("blocked");
			});
			expect(isLangRequestDismissed("fr")).toBe(false);
			spy.mockRestore();
		});

		it("swallows errors when localStorage throws on write", () => {
			const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
				throw new Error("blocked");
			});
			expect(() => persistDismissedLangRequest("fr")).not.toThrow();
			spy.mockRestore();
		});

		it("returns false for a non-array stored value", () => {
			localStorage.setItem(STORAGE_KEY_LANG_REQUEST_DISMISSED, "null");
			expect(isLangRequestDismissed("fr")).toBe(false);
		});
	});

	describe("heatmap-enabled persistence", () => {
		beforeEach(() => localStorage.clear());

		it("defaults to false when unset", () => {
			expect(readHeatmapEnabled("AA:BB")).toBe(false);
		});

		it("round-trips per mac", () => {
			persistHeatmapEnabled("AA:BB", true);
			expect(readHeatmapEnabled("AA:BB")).toBe(true);
			expect(readHeatmapEnabled("CC:DD")).toBe(false);
			persistHeatmapEnabled("AA:BB", false);
			expect(readHeatmapEnabled("AA:BB")).toBe(false);
		});

		it("returns false when localStorage throws on read", () => {
			const spy = vi.spyOn(localStorage, "getItem").mockImplementation(() => {
				throw new Error("blocked");
			});
			expect(readHeatmapEnabled("AA:BB")).toBe(false);
			spy.mockRestore();
		});

		it("swallows errors when localStorage throws on write", () => {
			const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
				throw new Error("blocked");
			});
			expect(() => persistHeatmapEnabled("AA:BB", true)).not.toThrow();
			spy.mockRestore();
		});

		it("writes '0' for false when localStorage is available", () => {
			persistHeatmapEnabled("AA:BB", false);
			expect(localStorage.getItem("epp_heatmap_enabled_AA:BB")).toBe("0");
		});
	});

	describe("card heatmap preference", () => {
		it("returns false when nothing is stored", () => {
			expect(readCardHeatmapEnabled("dev-1")).toBe(false);
		});

		it("round-trips a per-device preference", () => {
			persistCardHeatmapEnabled("dev-1", true);
			expect(readCardHeatmapEnabled("dev-1")).toBe(true);
			expect(
				localStorage.getItem(`${STORAGE_KEY_CARD_HEATMAP_ENABLED}dev-1`),
			).toBe("1");
		});

		it("keeps preferences separate per device", () => {
			persistCardHeatmapEnabled("dev-1", true);
			expect(readCardHeatmapEnabled("dev-2")).toBe(false);
		});

		it("is independent of the panel heatmap key", () => {
			persistCardHeatmapEnabled("dev-1", true);
			// panel key is epp_heatmap_enabled_<mac>; must not be touched
			expect(localStorage.getItem("epp_heatmap_enabled_dev-1")).toBeNull();
		});

		it("returns false when localStorage throws on read", () => {
			const spy = vi.spyOn(localStorage, "getItem").mockImplementation(() => {
				throw new Error("blocked");
			});
			expect(readCardHeatmapEnabled("dev-1")).toBe(false);
			spy.mockRestore();
		});

		it("swallows write errors", () => {
			const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
				throw new Error("blocked");
			});
			expect(() => persistCardHeatmapEnabled("dev-1", true)).not.toThrow();
			spy.mockRestore();
		});

		it("writes '0' for false when localStorage is available", () => {
			persistCardHeatmapEnabled("dev-1", false);
			expect(
				localStorage.getItem(`${STORAGE_KEY_CARD_HEATMAP_ENABLED}dev-1`),
			).toBe("0");
		});
	});

	describe("unreachable-paint hint dismissal", () => {
		it("returns false when nothing is stored", () => {
			expect(isUnreachableHintDismissed()).toBe(false);
		});

		it("round-trips the dismissal", () => {
			persistUnreachableHintDismissed();
			expect(isUnreachableHintDismissed()).toBe(true);
			expect(localStorage.getItem(STORAGE_KEY_UNREACHABLE_HINT_DISMISSED)).toBe(
				"1",
			);
		});

		it("is global, not keyed per device", () => {
			// The hint explains a general concept (out-of-reach cells take
			// paint but won't detect), so one dismissal covers every device.
			persistUnreachableHintDismissed();
			expect(localStorage.length).toBe(1);
		});

		it("treats any other stored value as not dismissed", () => {
			localStorage.setItem(STORAGE_KEY_UNREACHABLE_HINT_DISMISSED, "0");
			expect(isUnreachableHintDismissed()).toBe(false);
		});

		it("returns false when localStorage throws on read", () => {
			const spy = vi.spyOn(localStorage, "getItem").mockImplementation(() => {
				throw new Error("blocked");
			});
			expect(isUnreachableHintDismissed()).toBe(false);
			spy.mockRestore();
		});

		it("swallows write errors", () => {
			const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
				throw new Error("blocked");
			});
			expect(() => persistUnreachableHintDismissed()).not.toThrow();
			spy.mockRestore();
		});
	});

	afterEach(() => {
		localStorage.clear();
	});
});
