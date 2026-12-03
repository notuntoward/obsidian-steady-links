import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const pluginCss = readFileSync(resolve("styles.css"), "utf8");
const commonsSource = readFileSync(resolve("node_modules/commons/src/modal/appearance.ts"), "utf8");
const commonsCss = /style\.textContent = `([\s\S]*?)`;/u.exec(commonsSource)?.[1];
if (!commonsCss) throw new Error("Could not read the commons modal stylesheet");

for (const theme of ["light", "dark"] as const) {
	for (const width of [1000, 360]) {
		test(`modal appearance preserves controls and hints: ${theme}, ${width}px`, async ({ page }, testInfo) => {
			await page.setViewportSize({ width, height: 800 });
			await page.setContent(`
				<div class="modal commons-modal steady-links-edit-modal-shell">
					<div class="modal-title">Edit Link</div>
					<div class="steady-links-edit-modal">
						<div class="setting-item steady-links-compact-setting"><div class="setting-item-info">Link Text</div><div class="setting-item-control"><input class="steady-links-full-input" value="Project overview"></div></div>
						<div class="setting-item steady-links-compact-setting"><div class="setting-item-info">Destination</div><div class="setting-item-control"><input class="steady-links-full-input" value="Project"></div></div>
						<div class="suggestion-container"><div class="suggestion-item">Project overview</div><div class="steady-links-hint steady-links-modal-hints"><div class="steady-links-modal-key-hint-line"><span class="steady-links-modal-key-hint"><span class="steady-links-modal-key-hint-key">Type #</span> <span>to link heading</span></span> <span class="steady-links-modal-key-hint"><span class="steady-links-modal-key-hint-key">Type ^</span> <span>to link blocks</span></span> <span class="steady-links-modal-key-hint"><span class="steady-links-modal-key-hint-key">Type |</span> <span>to change display text</span></span></div></div></div>
						<div class="setting-item steady-links-compact-setting"><div class="setting-item-info">Link Type</div><div class="setting-item-control"><div class="seg-control"><button class="seg-btn seg-btn--active">Wikilink</button><button class="seg-btn">Markdown</button></div></div></div>
						<div class="setting-item steady-links-compact-setting"><div class="setting-item-info">Embed content</div><div class="setting-item-control"><button class="toggle">Off</button></div></div>
						<div class="setting-item steady-links-apply-row"><div class="setting-item-control"><button class="mod-cta">Apply</button></div></div>
					</div>
				</div>
			`);
			await page.addStyleTag({ content: `
				:root { --size-4-2: 8px; --size-4-3: 12px; --font-ui-smaller: 12px; --font-ui-small: 13px; --font-semibold: 600; --font-text-size: 15px; --font-text: sans-serif; --radius-m: 6px;
					--background-primary: ${theme === "light" ? "#fff" : "#202124"};
					--background-secondary: ${theme === "light" ? "#f4f4f4" : "#303134"};
					--background-modifier-form-field: ${theme === "light" ? "#eee" : "#3c4043"};
					--background-modifier-border: ${theme === "light" ? "#ccc" : "#666"};
					--text-normal: ${theme === "light" ? "#222" : "#eee"};
					--text-muted: ${theme === "light" ? "#555" : "#bbb"};
					--interactive-accent: ${theme === "light" ? "#5942c1" : "#a28cff"};
					--text-on-accent: ${theme === "light" ? "#fff" : "#171122"};
				}
				body { margin: 0; padding: 16px; background: var(--background-secondary); color: var(--text-normal); font: 15px sans-serif; }
				.modal { box-sizing: border-box; max-width: 520px; margin: auto; padding: 16px; background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 8px; }
				.modal-title { font-weight: 600; margin-bottom: 12px; }
				.setting-item { display: flex; align-items: center; }
				.setting-item-control { display: flex; }
				input { box-sizing: border-box; padding: 6px; background: var(--background-primary); color: var(--text-normal); border: 1px solid var(--background-modifier-border); border-radius: 4px; }
				button { color: var(--text-normal); background: var(--background-modifier-form-field); border: 1px solid var(--background-modifier-border); border-radius: 4px; padding: 6px 12px; }
				.mod-cta { background: var(--interactive-accent); color: var(--text-on-accent); }
				.suggestion-container { margin: 4px 0; border: 1px solid var(--background-modifier-border); }
				.suggestion-item { padding: 6px; }
			` });
			await page.addStyleTag({ content: commonsCss });
			await page.addStyleTag({ content: pluginCss });
			const modal = page.locator(".modal");
			const hint = page.locator(".steady-links-modal-hints");
			await expect(page.locator(".seg-btn--active")).toHaveText("Wikilink");
			await expect(hint).toContainText("Type | to change display text");
			await expect(hint).toHaveCSS("display", "block");
			const overflow = await page.locator(".modal, .steady-links-modal-hints").evaluateAll((els) =>
				els.some((el) => el.scrollWidth > el.clientWidth)
			);
			expect(overflow).toBe(false);
			const textInput = page.locator(".steady-links-full-input").first();
			await textInput.focus();
			await expect(textInput).toBeFocused();
			await page.locator(".mod-cta").focus();
			await expect(page.locator(".mod-cta")).toBeFocused();
			await expect(page.locator(".mod-cta")).not.toHaveCSS("box-shadow", "none");
			await page.locator(".toggle").focus();
			await expect(page.locator(".toggle")).toBeFocused();
			await expect(page.locator(".toggle")).not.toHaveCSS("box-shadow", "none");
			await expect(page.locator(".seg-btn--active")).toHaveClass(/seg-btn--active/);
			await modal.screenshot({ path: testInfo.outputPath(`modal-${theme}-${width}.png`) });
		});
	}
}
