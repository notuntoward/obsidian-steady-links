import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const pluginCss = readFileSync(resolve("styles.css"), "utf8");
const commonsSource = readFileSync(resolve("node_modules/commons/src/modal/appearance.ts"), "utf8");
const commonsCss = /style\.textContent = `([\s\S]*?)`;/u.exec(commonsSource)?.[1];
if (!commonsCss) throw new Error("Could not read the commons modal stylesheet");

for (const key of ["Enter", "Space"]) {
	test(`expanding link text with ${key} returns focus and preserves selection`, async ({ page }) => {
		await page.goto("/tests/playwright/index.html");
		await page.waitForFunction(() => Boolean(window.__steadyLinksHarness));
		await page.evaluate(async () => {
			const createChild = (parent: HTMLElement, tag: string, opts?: { cls?: string; text?: string }) => {
				const child = parent.ownerDocument.createElement(tag);
				if (opts?.cls) child.className = opts.cls;
				if (opts?.text) child.textContent = opts.text;
				parent.appendChild(child);
				return child;
			};
			Object.defineProperties(HTMLElement.prototype, {
				empty: { configurable: true, value: function (this: HTMLElement) { this.replaceChildren(); } },
				addClass: { configurable: true, value: function (this: HTMLElement, cls: string) { this.classList.add(cls); } },
				removeClass: { configurable: true, value: function (this: HTMLElement, cls: string) { this.classList.remove(cls); } },
				hasClass: { configurable: true, value: function (this: HTMLElement, cls: string) { return this.classList.contains(cls); } },
				createEl: { configurable: true, value: function (this: HTMLElement, tag: string, opts?: { cls?: string; text?: string }) { return createChild(this, tag, opts); } },
				createDiv: { configurable: true, value: function (this: HTMLElement, opts?: { cls?: string; text?: string }) { return createChild(this, "div", opts); } },
				createSpan: { configurable: true, value: function (this: HTMLElement, opts?: { cls?: string; text?: string }) { return createChild(this, "span", opts); } },
			});
			const mockPath = "/tests/__mocks__/obsidian.ts";
			const modalPath = "/src/EditLinkModal.ts";
			const { App } = await import(mockPath);
			const { EditLinkModal } = await import(modalPath);
			new EditLinkModal(new App(), {
				text: "Some label",
				destination: "Note",
				isWiki: true,
				isEmbed: false,
			}, () => {}).open();
		});
		const input = page.locator("textarea.steady-links-link-text");
		const button = page.locator(".steady-links-text-expand");
		await input.focus();
		await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, 4));
		await page.keyboard.press("Tab");
		await expect(button).toBeFocused();
		await page.keyboard.press(key);
		await expect(input).toBeFocused();
		expect(await input.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([1, 4]);
		await page.keyboard.type("X");
		await expect(input).toHaveValue("SX label");
	});
}

for (const theme of ["light", "dark"] as const) {
	for (const width of [1000, 360]) {
		test(`modal appearance preserves controls and hints: ${theme}, ${width}px`, async ({ page }, testInfo) => {
			await page.setViewportSize({ width, height: 800 });
			await page.setContent(`
				<div class="modal commons-modal commons-modal-compact commons-modal-button-focus steady-links-edit-modal-shell">
					<div class="modal-title">Edit Link</div>
					<div class="modal-content steady-links-edit-modal">
						<div class="setting-item commons-modal-compact-setting steady-links-text-setting"><div class="setting-item-info"><div class="setting-item-name">Link Text</div></div><div class="setting-item-control"><div class="steady-links-text-wrapper"><textarea class="steady-links-full-input steady-links-link-text" rows="1" wrap="off" aria-label="Link Text">Project overview</textarea><button type="button" class="clickable-icon steady-links-text-expand" aria-label="Expand link text">+</button></div><div class="steady-links-text-line-break-notice" hidden>Line breaks will become spaces on Apply</div></div></div>
						<div class="setting-item commons-modal-compact-setting"><div class="setting-item-info"><div class="setting-item-name">Destination</div></div><div class="setting-item-control"><input class="steady-links-full-input" value="Project"></div></div>
						<div class="suggestion-container"><div class="suggestion-item">Project overview</div><div class="steady-links-hint steady-links-modal-hints"><div class="steady-links-modal-key-hint-line"><span class="steady-links-modal-key-hint"><span class="steady-links-modal-key-hint-key">Type #</span> <span>to link heading</span></span> <span class="steady-links-modal-key-hint"><span class="steady-links-modal-key-hint-key">Type ^</span> <span>to link blocks</span></span> <span class="steady-links-modal-key-hint"><span class="steady-links-modal-key-hint-key">Type |</span> <span>to change display text</span></span></div></div></div>
						<div class="setting-item commons-modal-compact-setting"><div class="setting-item-info">Link Type</div><div class="setting-item-control"><div class="seg-control"><button class="seg-btn seg-btn--active">Wikilink</button><button class="seg-btn">Markdown</button></div></div></div>
						<div class="setting-item commons-modal-compact-setting link-embed-checkbox"><div class="setting-item-info"><div class="setting-item-name">Embed content</div><div class="setting-item-description">Link shown in note</div></div><div class="setting-item-control"><button class="toggle">Off</button></div></div>
						<div class="setting-item commons-modal-compact-actions"><div class="setting-item-control"><button class="mod-cta">Apply</button></div></div>
					</div>
				</div>
			`);
			await page.addStyleTag({ content: `
				:root { --size-4-2: 8px; --size-4-3: 12px; --font-ui-smaller: 12px; --font-ui-small: 13px; --font-semibold: 600; --font-text-size: 15px; --font-text: sans-serif; --radius-m: 6px;
					--background-primary: ${theme === "light" ? "#fff" : "#202124"};
					--background-secondary: ${theme === "light" ? "#f4f4f4" : "#303134"};
					--background-modifier-form-field: ${theme === "light" ? "#eee" : "#3c4043"};
					--background-modifier-border: ${theme === "light" ? "#ccc" : "#666"};
					--background-modifier-border-focus: ${theme === "light" ? "#bdbdbd" : "#aaa"};
					--text-normal: ${theme === "light" ? "#222" : "#eee"};
					--text-muted: ${theme === "light" ? "#555" : "#bbb"};
					--interactive-accent: ${theme === "light" ? "#5942c1" : "#a28cff"};
					--text-on-accent: ${theme === "light" ? "#fff" : "#171122"};
				}
				body { margin: 0; padding: 16px; background: var(--background-secondary); color: var(--text-normal); font: 15px sans-serif; }
				.modal { box-sizing: border-box; width: 700px; max-width: calc(100vw - 32px); margin: auto; padding: 16px; background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 8px; }
				.modal-title { font-weight: 600; margin-bottom: 12px; }
				.setting-item { display: flex; align-items: center; }
				.modal:not(.mod-settings) .setting-item:not(.setting-item-heading):where(:not(.setting-group *)) { padding: 16px 0; border-top: 1px solid var(--background-modifier-border); margin-bottom: 0; }
				.modal:not(.mod-settings) .setting-item:not(.setting-item-heading):where(:not(.setting-group *)):first-child { border-top: none; padding-top: 0; }
				.modal:not(.mod-settings) .setting-item:not(.setting-item-heading):where(:not(.setting-group *)):last-child { padding-bottom: 0; }
				.setting-item-control { display: flex; }
				input, textarea { box-sizing: border-box; padding: 6px; background: var(--background-primary); color: var(--text-normal); border: 1px solid var(--background-modifier-border); border-radius: 4px; }
				button { color: var(--text-normal); background: var(--background-modifier-form-field); border: 1px solid var(--background-modifier-border); border-radius: 4px; padding: 6px 12px; outline: none; }
				button:focus-visible { box-shadow: 0 0 0 3px var(--background-modifier-border-focus); }
				.mod-cta { background: var(--interactive-accent); color: var(--text-on-accent); }
				.suggestion-container { margin: 4px 0; border: 1px solid var(--background-modifier-border); }
				.suggestion-item { padding: 6px; }
			` });
			await page.addStyleTag({ content: commonsCss });
			await page.addStyleTag({ content: pluginCss });
			const modal = page.locator(".modal");
			const hint = page.locator(".steady-links-modal-hints");
			expect((await modal.boundingBox())!.width).toBeLessThanOrEqual(440);
			for (const row of await page.locator(".commons-modal-compact-setting, .commons-modal-compact-actions").all()) {
				await expect(row).toHaveCSS("border-top-width", "0px");
			}
			for (const row of await page.locator(".commons-modal-compact-setting").all()) {
				await expect(row).toHaveCSS("padding-top", "4px");
				await expect(row).toHaveCSS("padding-bottom", "4px");
			}
			await expect(page.locator(".commons-modal-compact-setting").first())
				.toHaveCSS("align-items", width <= 480 ? "stretch" : "center");
			await expect(page.locator(".commons-modal-compact-actions")).toHaveCSS("padding-top", "8px");
			const embed = page.locator(".link-embed-checkbox");
			const toggle = await embed.locator(".toggle").boundingBox();
			const description = await embed.locator(".setting-item-description").boundingBox();
			expect(toggle).not.toBeNull();
			expect(description).not.toBeNull();
			expect(description!.x).toBeGreaterThan(toggle!.x);
			const descriptionEl = embed.locator(".setting-item-description");
			await descriptionEl.evaluate((el) => { el.textContent = "Link contents shown in note"; });
			const longDescription = await descriptionEl.boundingBox();
			const modalBox = await modal.boundingBox();
			const applyBox = await page.locator(".mod-cta").boundingBox();
			expect(longDescription).not.toBeNull();
			expect(modalBox).not.toBeNull();
			expect(applyBox).not.toBeNull();
			expect(longDescription!.x + longDescription!.width).toBeLessThanOrEqual(modalBox!.x + modalBox!.width);
			expect(longDescription!.y + longDescription!.height).toBeLessThanOrEqual(applyBox!.y);
			await descriptionEl.evaluate((el) => { el.textContent = "Link shown in note"; });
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
			await textInput.evaluate((el: HTMLTextAreaElement) => {
				el.value = "A deliberately long link label with enough selected text to scroll beyond the visible field.";
				el.select();
				el.scrollLeft = el.scrollWidth;
			});
			expect(await textInput.evaluate((el: HTMLTextAreaElement) => el.scrollLeft)).toBeGreaterThan(0);
			await modal.screenshot({ path: testInfo.outputPath(`modal-collapsed-selected-${theme}-${width}.png`) });
			const collapsedField = await textInput.boundingBox();
			const collapsedButton = await page.locator(".steady-links-text-expand").boundingBox();
			expect(collapsedField).not.toBeNull();
			expect(collapsedButton).not.toBeNull();
			expect(collapsedButton!.x).toBeGreaterThanOrEqual(collapsedField!.x + collapsedField!.width + 4);
			const unfocusedScreenshot = await modal.screenshot();
			const focusShadow = theme === "light"
				? "rgb(189, 189, 189) 0px 0px 0px 3px"
				: "rgb(170, 170, 170) 0px 0px 0px 3px";
			for (const control of [page.locator(".mod-cta"), page.locator(".seg-btn--active"), page.locator(".seg-btn").last()]) {
				await control.focus();
				await expect(control).toBeFocused();
				await expect(control).toHaveCSS("box-shadow", focusShadow);
				await expect(control).toHaveCSS("outline-style", "none");
			}
			const focusedScreenshot = await modal.screenshot();
			expect(focusedScreenshot.equals(unfocusedScreenshot)).toBe(false);
			await page.locator(".toggle").focus();
			await expect(page.locator(".toggle")).toBeFocused();
			await expect(page.locator(".toggle")).not.toHaveCSS("box-shadow", "none");
			await expect(page.locator(".seg-btn--active")).toHaveClass(/seg-btn--active/);
			await textInput.evaluate((el: HTMLTextAreaElement) => {
				el.value = "First paragraph with enough text to wrap across several lines in this editor.\n\nSecond paragraph remains visible and editable.";
				el.wrap = "soft";
				el.classList.add("is-expanded");
				el.closest(".steady-links-text-setting")?.classList.add("is-expanded");
			});
			await page.locator(".steady-links-text-line-break-notice").evaluate((el: HTMLElement) => { el.hidden = false; });
			const fieldBox = await textInput.boundingBox();
			const expandBox = await page.locator(".steady-links-text-expand").boundingBox();
			const noticeBox = await page.locator(".steady-links-text-line-break-notice").boundingBox();
			const destinationBox = await page.locator(".steady-links-full-input").last().boundingBox();
			expect(fieldBox).not.toBeNull();
			expect(expandBox).not.toBeNull();
			expect(noticeBox).not.toBeNull();
			expect(destinationBox).not.toBeNull();
			expect(fieldBox!.height).toBeGreaterThan(100);
			expect(expandBox!.x).toBeGreaterThanOrEqual(fieldBox!.x + fieldBox!.width + 4);
			expect(noticeBox!.y).toBeGreaterThanOrEqual(fieldBox!.y + fieldBox!.height);
			expect(noticeBox!.y + noticeBox!.height).toBeLessThanOrEqual(destinationBox!.y);
			expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			await modal.screenshot({ path: testInfo.outputPath(`modal-expanded-${theme}-${width}.png`) });
		});
	}
}

for (const theme of ["light", "dark"] as const) {
	test(`shared button focus paints the native ring without a separated outline: ${theme}`, async ({ page }) => {
		const focusColor = theme === "light" ? [189, 189, 189] : [170, 170, 170];
		const background = theme === "light" ? [255, 255, 255] : [32, 33, 36];
		await page.setContent(`
			<div class="modal commons-modal commons-modal-button-focus">
				<button class="mod-cta">Primary</button>
				<button>Secondary</button>
			</div>
		`);
		await page.addStyleTag({ content: `
			:root { --background-modifier-border-focus: ${theme === "light" ? "#bdbdbd" : "#aaa"}; --interactive-accent: #5141ce; }
			body { background: ${theme === "light" ? "#fff" : "#202124"}; }
			.modal { padding: 24px; }
			button { margin-right: 20px; padding: 8px 12px; background: #eee; border: 0; outline: none; }
			button.mod-cta { background: #5141ce; color: white; }
			button:focus-visible { box-shadow: 0 0 0 3px var(--background-modifier-border-focus); }
		` });
		await page.addStyleTag({ content: commonsCss });
		const before = await page.screenshot();
		for (const button of await page.locator("button").all()) {
			await page.keyboard.press("Tab");
			await expect(button).toBeFocused();
			await expect(button).toHaveCSS("box-shadow", `rgb(${focusColor.join(", ")}) 0px 0px 0px 3px`);
			await expect(button).toHaveCSS("outline-style", "none");
			await expect(button).toHaveCSS("transform", "matrix(1.05, 0, 0, 1.05, 0, 0)");
			const box = await button.boundingBox();
			expect(box).not.toBeNull();
			const after = await page.screenshot();
			const pixels = await page.evaluate(async ({ images, x, y }) => {
				const readPixel = async (data: string) => {
					const image = new Image();
					image.src = `data:image/png;base64,${data}`;
					await image.decode();
					const canvas = document.createElement("canvas");
					canvas.width = image.width;
					canvas.height = image.height;
					const context = canvas.getContext("2d");
					if (!context) throw new Error("Could not inspect screenshot pixels");
					context.drawImage(image, 0, 0);
					return Array.from(context.getImageData(x, y, 1, 1).data);
				};
				return Promise.all(images.map(readPixel));
			}, {
				images: [before.toString("base64"), after.toString("base64")],
				x: Math.floor(box!.x + box!.width / 2),
				y: Math.floor(box!.y - 2),
			});
			expect(pixels[0].slice(0, 3)).toEqual(background);
			expect(pixels[1].slice(0, 3)).toEqual(focusColor);
		}
	});
}
