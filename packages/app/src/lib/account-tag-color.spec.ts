import { describe, expect, it } from "vitest";

import { CATEGORY_COLORS } from "@archant/data/category-presets";

import { accountTagColor } from "./account-tag-color";

describe("accountTagColor", () => {
	it("keeps a tag's palette colour stable across renders", () => {
		const name = "last_sync:2026-12-02";

		expect(accountTagColor(name)).toBe(accountTagColor(name));
		expect(CATEGORY_COLORS).toContain(accountTagColor(name));
	});
});
