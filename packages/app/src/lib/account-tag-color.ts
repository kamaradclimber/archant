import { CATEGORY_COLORS } from "@archant/data/category-presets";

/** Assigns a repeatable palette colour without storing presentation state on volatile tags. */
export function accountTagColor(name: string): string {
	let hash = 0;

	for (const character of name) {
		hash = Math.imul(hash, 31) + (character.codePointAt(0) ?? 0);
	}

	return CATEGORY_COLORS[(hash >>> 0) % CATEGORY_COLORS.length] ?? CATEGORY_COLORS[0];
}
