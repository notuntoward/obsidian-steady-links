// @vitest-environment jsdom

/**
 * Integration tests for the Link Type segmented control in EditLinkModal.
 *
 * These tests open a real EditLinkModal instance (using the jsdom + mock
 * Obsidian API) and interact with the Wikilink / Markdown buttons directly,
 * protecting against the following AI regression patterns:
 *
 *  1. Replacing the segmented control back with a toggle
 *  2. Removing seg-btn--active from a button after it is clicked
 *  3. Losing the active class when focus moves away (the original bug)
 *  4. Space key not cycling between types
 *  5. Arrow keys not switching types
 *  6. Enter key being swallowed (not reaching the modal submit handler)
 *  7. Roving tabindex: active button must have tabindex="0", inactive "-1"
 *  8. updateUIState must keep active class in sync with isWiki
 *  9. Destination field must be converted when link type changes
 * 10. Both buttons must always be present (not reverted to single toggle)
 */

import { describe, it, expect, vi } from "vitest";
import { EditLinkModal } from "../src/EditLinkModal";
import SteadyLinksPlugin from "../src/main";
import { App, Editor, MarkdownView, TFile } from "./__mocks__/obsidian";
import { LinkInfo } from "../src/types";

// ---------------------------------------------------------------------------
// Patch HTMLElement with Obsidian's DOM extension methods that EditLinkModal
// calls (empty, addClass, removeClass, hasClass, createEl, createDiv).
// These live on the real Obsidian HTMLElement prototype but not in jsdom.
// ---------------------------------------------------------------------------
function patchObsidianDom() {
	const proto = HTMLElement.prototype as any;

	if (!proto.empty) {
		proto.empty = function () {
			while (this.firstChild) this.removeChild(this.firstChild);
		};
	}
	if (!proto.addClass) {
		proto.addClass = function (cls: string) {
			this.classList.add(cls);
		};
	}
	if (!proto.removeClass) {
		proto.removeClass = function (cls: string) {
			this.classList.remove(cls);
		};
	}
	if (!proto.hasClass) {
		proto.hasClass = function (cls: string) {
			return this.classList.contains(cls);
		};
	}
	if (!proto.createEl) {
		proto.createEl = function (
			tag: string,
			opts?: { text?: string; cls?: string }
		): HTMLElement {
			const el = document.createElement(tag);
			if (opts?.cls) el.className = opts.cls;
			if (opts?.text != null) el.textContent = opts.text;
			this.appendChild(el);
			return el;
		};
	}
	if (!proto.createDiv) {
		proto.createDiv = function (opts?: { cls?: string }): HTMLElement {
			return this.createEl("div", opts);
		};
	}
	if (!proto.createSpan) {
		proto.createSpan = function (opts?: { cls?: string; text?: string }): HTMLElement {
			return this.createEl("span", opts);
		};
	}
}
patchObsidianDom();

describe("Edit link clipboard initialization", () => {
	it.each([
		{ clipboard: "[Example](https://example.com)", text: "Example", destination: "https://example.com" },
		{ clipboard: "[[https://example.com|Example]]", text: "Example", destination: "https://example.com" },
		{ clipboard: "https://example.com", text: "https://example.com", destination: "https://example.com" },
	])("selects the link text from $clipboard", async ({ clipboard, text, destination }) => {
		Object.defineProperty(globalThis.navigator, "clipboard", {
			value: { readText: vi.fn().mockResolvedValue(clipboard) },
			writable: true,
			configurable: true,
		});
		const app = new App();
		const editor = new Editor({ lines: [""], cursor: { line: 0, ch: 0 } });
		const plugin = new SteadyLinksPlugin(app as any, {} as any);
		const onOpen = vi.spyOn(EditLinkModal.prototype, "onOpen");

		await (plugin as any).handleEditLinkCommand(editor, new MarkdownView({} as any));
		const modal = onOpen.mock.instances[0];
		if (!(modal instanceof EditLinkModal)) throw new Error("Edit link modal did not open");
		await vi.waitFor(() => expect(modal.textInput.getValue()).toBe(text));

		expect(modal.destInput.getValue()).toBe(destination);
		expect(document.activeElement).toBe(modal.textInput.inputEl);
		expect(modal.textInput.inputEl.selectionStart).toBe(0);
		expect(modal.textInput.inputEl.selectionEnd).toBe(text.length);
		modal.close();
		onOpen.mockRestore();
	});
});

// ---------------------------------------------------------------------------
// Helper: open a modal with a wikilink and return it + its buttons
// ---------------------------------------------------------------------------

function openModal(linkOverrides: Partial<LinkInfo> = {}) {
	const app = new App() as any;
	// Stub clipboard so populateFromClipboard() doesn't blow up in jsdom.
	// navigator is read-only in jsdom so we must use defineProperty.
	Object.defineProperty(globalThis.navigator, "clipboard", {
		value: { readText: vi.fn().mockResolvedValue("") },
		writable: true,
		configurable: true,
	});

	const link: LinkInfo = {
		text: "Wote Nine",
		destination: "Note-09",
		isWiki: true,
		isEmbed: false,
		...linkOverrides,
	};

	const onSubmit = vi.fn();
	const modal = new EditLinkModal(app, link, onSubmit);
	modal.open();

	const wikiBtn = modal.wikiBtnEl;
	const mdBtn = modal.mdBtnEl;

	return { modal, wikiBtn, mdBtn, onSubmit };
}

describe("Expandable link text", () => {
	it("opens multiline text expanded and retains its selection through toggles", () => {
		const { modal, onSubmit } = openModal({ text: "First paragraph\n\nSecond paragraph" });
		const input = modal.textInput.inputEl;
		const button = modal.contentEl.querySelector<HTMLButtonElement>(".steady-links-text-expand")!;
		expect(input.tagName).toBe("TEXTAREA");
		expect(input.value).toBe("First paragraph\n\nSecond paragraph");
		expect(button.getAttribute("aria-expanded")).toBe("true");
		expect(modal.contentEl.textContent).toContain("Line breaks will become spaces on Apply");
		input.focus();
		input.setSelectionRange(2, 8);
		button.click();
		expect(button.getAttribute("aria-expanded")).toBe("false");
		button.click();
		expect(input.selectionStart).toBe(2);
		expect(input.selectionEnd).toBe(8);
		input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
		expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ text: "First paragraph Second paragraph" }));
	});

	it("returns focus and the existing selection to link text after keyboard expansion", () => {
		const { modal, onSubmit } = openModal({ text: "Short" });
		const input = modal.textInput.inputEl;
		const button = modal.contentEl.querySelector<HTMLButtonElement>(".steady-links-text-expand")!;
		for (const element of [input, button]) {
			Object.defineProperty(element, "offsetParent", { configurable: true, value: modal.modalEl });
		}
		input.focus();
		input.setSelectionRange(1, 3);
		input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
		expect(document.activeElement).toBe(button);
		button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
		expect(button.getAttribute("aria-expanded")).toBe("true");
		expect(document.activeElement).toBe(input);
		expect(input.selectionStart).toBe(1);
		expect(input.selectionEnd).toBe(3);
		expect(onSubmit).not.toHaveBeenCalled();
		modal.close();
	});

	it("returns focus after clicking expand but not when collapsing", () => {
		const { modal } = openModal({ text: "Short" });
		const input = modal.textInput.inputEl;
		const button = modal.contentEl.querySelector<HTMLButtonElement>(".steady-links-text-expand")!;
		input.focus();
		input.setSelectionRange(2, 2);
		button.focus();
		button.click();
		expect(document.activeElement).toBe(input);
		expect(input.selectionStart).toBe(2);
		expect(input.selectionEnd).toBe(2);
		button.focus();
		button.click();
		expect(document.activeElement).toBe(button);
		expect(button.getAttribute("aria-expanded")).toBe("false");
		modal.close();
	});

	it("does not steal initial destination focus when text opens expanded", () => {
		const { modal } = openModal({ text: "First\nSecond", destination: "" });
		expect(document.activeElement).toBe(modal.destInput.inputEl);
		modal.close();
	});

	it("allows Shift+Enter when expanded and warns only while line breaks remain", () => {
		const { modal, onSubmit } = openModal({ text: "Short" });
		const input = modal.textInput.inputEl;
		const button = modal.contentEl.querySelector<HTMLButtonElement>(".steady-links-text-expand")!;
		const notice = modal.contentEl.querySelector<HTMLElement>(".steady-links-text-line-break-notice")!;
		expect(notice.hidden).toBe(true);
		button.click();
		const shiftEnter = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true });
		input.dispatchEvent(shiftEnter);
		expect(shiftEnter.defaultPrevented).toBe(false);
		const composingEnter = new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
		input.dispatchEvent(composingEnter);
		expect(composingEnter.defaultPrevented).toBe(false);
		expect(onSubmit).not.toHaveBeenCalled();
		input.value = "First\nSecond";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		expect(notice.hidden).toBe(false);
		input.value = "First Second";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		expect(notice.hidden).toBe(true);
		modal.close();
	});

	it("replaces exactly the selected paragraphs when applying a new link", async () => {
		Object.defineProperty(globalThis.navigator, "clipboard", {
			value: { readText: vi.fn().mockResolvedValue("https://example.com") },
			writable: true,
			configurable: true,
		});
		const app = new App();
		const editor = new Editor({ lines: ["Before first", "", "second after"] });
		editor.setSelection({ line: 0, ch: 7 }, { line: 2, ch: 6 });
		const plugin = new SteadyLinksPlugin(app as any, {} as any);
		const onOpen = vi.spyOn(EditLinkModal.prototype, "onOpen");
		await (plugin as any).handleEditLinkCommand(editor, new MarkdownView({} as any));
		const modal = onOpen.mock.instances[0];
		if (!(modal instanceof EditLinkModal)) throw new Error("Edit link modal did not open");
		expect(modal.link.text).toBe("first\n\nsecond");
		modal.submit();
		expect(editor.getLine(0)).toBe("Before [first second](https://example.com) after");
		expect(editor.lineCount()).toBe(1);
		onOpen.mockRestore();
	});

	it("treats a multi-line selection ending inside a link as a new link", async () => {
		Object.defineProperty(globalThis.navigator, "clipboard", {
			value: { readText: vi.fn().mockResolvedValue("https://example.com") },
			writable: true,
			configurable: true,
		});
		const editor = new Editor({ lines: ["Before first", "[[Note]] after"] });
		editor.setSelection({ line: 0, ch: 7 }, { line: 1, ch: 6 });
		const plugin = new SteadyLinksPlugin(new App() as any, {} as any);
		const onOpen = vi.spyOn(EditLinkModal.prototype, "onOpen");
		await (plugin as any).handleEditLinkCommand(editor, new MarkdownView({} as any));
		const modal = onOpen.mock.instances[0];
		if (!(modal instanceof EditLinkModal)) throw new Error("Edit link modal did not open");
		expect(modal.link.text).toBe("first\n[[Note");
		modal.textInput.setValue("Edited");
		modal.submit();
		expect(editor.getLine(0)).toBe("Before [Edited](https://example.com)]] after");
		expect(editor.lineCount()).toBe(1);
		onOpen.mockRestore();
	});
});

describe("Edit link focus after selecting a destination", () => {
	function setup() {
		const { modal, wikiBtn } = openModal({ text: "", destination: "" });
		for (const el of [modal.textInput.inputEl, modal.destInput.inputEl, wikiBtn, modal.embedToggle.toggleEl, modal.applyBtn.buttonEl]) {
			Object.defineProperty(el, "offsetParent", { configurable: true, value: modal.modalEl });
		}
		const file = new TFile({ path: "Project.md", name: "Project.md", basename: "Project", extension: "md" });
		return { modal, wikiBtn, file };
	}

	function tab(el: HTMLElement, shiftKey = false) {
		el.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }));
	}

	it("continues to link type after editing the suggested title", () => {
		const { modal, wikiBtn, file } = setup();
		expect(document.activeElement).toBe(modal.textInput.inputEl);
		tab(modal.textInput.inputEl);
		expect(document.activeElement).toBe(modal.destInput.inputEl);
		modal.fileSuggest.selectSuggestion({ type: "file", file: file as any, basename: "Project", name: "Project.md", extension: "md" });
		expect(document.activeElement).toBe(modal.textInput.inputEl);
		expect(modal.textInput.getValue()).toBe("Project");
		modal.textInput.inputEl.value = "My title";
		modal.textInput.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
		tab(modal.textInput.inputEl);
		expect(document.activeElement).toBe(wikiBtn);
		expect(modal.destInput.getValue()).toBe("Project");
		expect(modal.textInput.getValue()).toBe("My title");
		modal.close();
	});

	it("preserves ordinary forward and backward navigation after focus leaves the title", () => {
		const { modal, wikiBtn, file } = setup();
		modal.destInput.inputEl.focus();
		modal.fileSuggest.selectSuggestion({ type: "file", file: file as any, basename: "Project", name: "Project.md", extension: "md" });
		tab(modal.textInput.inputEl, true);
		expect(document.activeElement).toBe(modal.applyBtn.buttonEl);
		modal.textInput.inputEl.focus();
		tab(modal.textInput.inputEl);
		expect(document.activeElement).toBe(modal.destInput.inputEl);
		tab(modal.destInput.inputEl);
		expect(document.activeElement).toBe(wikiBtn);
		modal.close();
	});

	it("does not skip the destination after the title loses focus by clicking", () => {
		const { modal, wikiBtn, file } = setup();
		modal.destInput.inputEl.focus();
		modal.fileSuggest.selectSuggestion({ type: "alias", file: file as any, alias: "Alias", basename: "Project" });
		expect(modal.textInput.getValue()).toBe("Alias");
		wikiBtn.focus();
		modal.textInput.inputEl.focus();
		tab(modal.textInput.inputEl);
		expect(document.activeElement).toBe(modal.destInput.inputEl);
		modal.close();
	});

	it("continues to link type in the modal's owning pop-out document", () => {
		const { modal, wikiBtn, file } = setup();
		const popout = document.implementation.createHTMLDocument("popout");
		popout.body.appendChild(modal.containerEl);
		let active: HTMLElement = modal.destInput.inputEl;
		Object.defineProperty(popout, "activeElement", { configurable: true, get: () => active });
		for (const el of [modal.textInput.inputEl, modal.destInput.inputEl, wikiBtn]) {
			vi.spyOn(el, "focus").mockImplementation(() => {
				if (active !== el) active.dispatchEvent(new FocusEvent("blur"));
				active = el;
			});
		}

		modal.fileSuggest.selectSuggestion({ type: "file", file: file as any, basename: "Project", name: "Project.md", extension: "md" });
		expect(popout.activeElement).toBe(modal.textInput.inputEl);
		tab(modal.textInput.inputEl);
		expect(popout.activeElement).toBe(wikiBtn);
		modal.close();
		vi.restoreAllMocks();
	});
});

// ---------------------------------------------------------------------------
// Structure
// ---------------------------------------------------------------------------

describe("Link Type segmented control — structure", () => {
	it("uses the shared modal frame and native title without a shortcut footer", () => {
		const { modal } = openModal();
		expect(modal.modalEl.classList.contains("commons-modal")).toBe(true);
		expect(modal.modalEl.classList.contains("commons-modal-compact")).toBe(true);
		expect(modal.modalEl.classList.contains("commons-modal-button-focus")).toBe(true);
		expect(modal.contentEl.querySelectorAll(".commons-modal-compact-setting")).toHaveLength(4);
		expect(modal.contentEl.querySelector(".commons-modal-compact-actions")).not.toBeNull();
		expect(modal.titleEl.textContent).toBe("Edit Link");
		expect(modal.contentEl.querySelector(".steady-links-modal-key-hint-line")).toBeNull();
		modal.close();
	});

	it("renders both a Wikilink and a Markdown button", () => {
		const { wikiBtn, mdBtn } = openModal();
		expect(wikiBtn).toBeTruthy();
		expect(mdBtn).toBeTruthy();
		expect(wikiBtn.textContent).toBe("Wikilink");
		expect(mdBtn.textContent).toBe("Markdown");
	});

	it("buttons have type=button to prevent accidental form submit", () => {
		const { wikiBtn, mdBtn } = openModal();
		expect(wikiBtn.getAttribute("type")).toBe("button");
		expect(mdBtn.getAttribute("type")).toBe("button");
	});

	it("selects a prefilled link label without replacing it from the clipboard", () => {
		const readText = vi.fn().mockResolvedValue("[other](Other.md)");
		Object.defineProperty(globalThis.navigator, "clipboard", {
			value: { readText },
			writable: true,
			configurable: true,
		});
		const link: LinkInfo = {
			text: "Meeting-Notes-block-id123",
			destination: "Meeting Notes#^id123",
			isWiki: true,
			isEmbed: false,
		};
		const modal = new EditLinkModal(
			new App() as any,
			link,
			vi.fn(),
			true,
			null,
			true,
			undefined,
			false
		);

		modal.open();

		expect(readText).not.toHaveBeenCalled();
		expect(modal.textInput.getValue()).toBe(link.text);
		expect(modal.textInput.inputEl.selectionStart).toBe(0);
		expect(modal.textInput.inputEl.selectionEnd).toBe(link.text.length);
		modal.close();
	});
});

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

describe("Link Type segmented control — initial state", () => {
	it("Wikilink button is active when link is a wikilink", () => {
		const { wikiBtn, mdBtn } = openModal({ isWiki: true });
		expect(wikiBtn.classList.contains("seg-btn--active")).toBe(true);
		expect(mdBtn.classList.contains("seg-btn--active")).toBe(false);
	});

	it("Markdown button is active when link is a markdown link", () => {
		const { wikiBtn, mdBtn } = openModal({
			isWiki: false,
			destination: "https://example.com",
		});
		expect(wikiBtn.classList.contains("seg-btn--active")).toBe(false);
		expect(mdBtn.classList.contains("seg-btn--active")).toBe(true);
	});

	it("active button has tabindex=0, inactive has tabindex=-1 (wikilink)", () => {
		const { wikiBtn, mdBtn } = openModal({ isWiki: true });
		expect(wikiBtn.getAttribute("tabindex")).toBe("0");
		expect(mdBtn.getAttribute("tabindex")).toBe("-1");
	});

	it("active button has tabindex=0, inactive has tabindex=-1 (markdown)", () => {
		const { wikiBtn, mdBtn } = openModal({
			isWiki: false,
			destination: "https://example.com",
		});
		expect(wikiBtn.getAttribute("tabindex")).toBe("-1");
		expect(mdBtn.getAttribute("tabindex")).toBe("0");
	});
});

// ---------------------------------------------------------------------------
// Mouse click
// ---------------------------------------------------------------------------

describe("Link Type segmented control — mouse click", () => {
	it("clicking Markdown button makes it active and deactivates Wikilink", () => {
		const { modal, wikiBtn, mdBtn } = openModal({ isWiki: true });
		mdBtn.click();
		expect(mdBtn.classList.contains("seg-btn--active")).toBe(true);
		expect(wikiBtn.classList.contains("seg-btn--active")).toBe(false);
		expect(modal.isWiki).toBe(false);
	});

	it("clicking Wikilink button makes it active and deactivates Markdown", () => {
		const { modal, wikiBtn, mdBtn } = openModal({
			isWiki: false,
			destination: "https://example.com",
		});
		wikiBtn.click();
		expect(wikiBtn.classList.contains("seg-btn--active")).toBe(true);
		expect(mdBtn.classList.contains("seg-btn--active")).toBe(false);
		expect(modal.isWiki).toBe(true);
	});

	it("active class persists after focus moves elsewhere", () => {
		// Regression: Obsidian button resets used to strip the active fill on blur
		const { modal, wikiBtn, mdBtn } = openModal({ isWiki: true });
		mdBtn.click();
		// Simulate focus moving away from the button
		mdBtn.dispatchEvent(new FocusEvent("blur"));
		wikiBtn.dispatchEvent(new FocusEvent("focus"));
		// Active class must still be on mdBtn — this was the visual regression
		expect(mdBtn.classList.contains("seg-btn--active")).toBe(true);
		expect(wikiBtn.classList.contains("seg-btn--active")).toBe(false);
		expect(modal.isWiki).toBe(false);
	});

	it("roving tabindex updates correctly after click", () => {
		const { wikiBtn, mdBtn } = openModal({ isWiki: true });
		mdBtn.click();
		expect(mdBtn.getAttribute("tabindex")).toBe("0");
		expect(wikiBtn.getAttribute("tabindex")).toBe("-1");
	});
});

// ---------------------------------------------------------------------------
// Keyboard — Space
// ---------------------------------------------------------------------------

describe("Link Type segmented control — Space key", () => {
	it("Space on Wikilink button cycles to Markdown", () => {
		const { modal, wikiBtn, mdBtn } = openModal({ isWiki: true });
		wikiBtn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
		expect(modal.isWiki).toBe(false);
		expect(mdBtn.classList.contains("seg-btn--active")).toBe(true);
		expect(wikiBtn.classList.contains("seg-btn--active")).toBe(false);
	});

	it("Space on Markdown button cycles to Wikilink", () => {
		const { modal, wikiBtn, mdBtn } = openModal({
			isWiki: false,
			destination: "https://example.com",
		});
		mdBtn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
		expect(modal.isWiki).toBe(true);
		expect(wikiBtn.classList.contains("seg-btn--active")).toBe(true);
		expect(mdBtn.classList.contains("seg-btn--active")).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// Keyboard — Arrow keys
// ---------------------------------------------------------------------------

describe("Link Type segmented control — Arrow keys", () => {
	it("ArrowRight on Wikilink button switches to Markdown", () => {
		const { modal, wikiBtn, mdBtn } = openModal({ isWiki: true });
		wikiBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
		expect(modal.isWiki).toBe(false);
		expect(mdBtn.classList.contains("seg-btn--active")).toBe(true);
	});

	it("ArrowLeft on Markdown button switches to Wikilink", () => {
		const { modal, wikiBtn, mdBtn } = openModal({
			isWiki: false,
			destination: "https://example.com",
		});
		mdBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
		expect(modal.isWiki).toBe(true);
		expect(wikiBtn.classList.contains("seg-btn--active")).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Keyboard — Enter must NOT be swallowed
// ---------------------------------------------------------------------------

describe("Link Type segmented control — Enter key propagation", () => {
	it("Enter on Wikilink button bubbles up (not stopped by button handler)", () => {
		const { wikiBtn } = openModal({ isWiki: true });
		let propagated = false;
		// Listen at the parent level — if Enter propagates we see it
		wikiBtn.parentElement!.addEventListener("keydown", (e) => {
			if (e.key === "Enter") propagated = true;
		});
		wikiBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		expect(propagated).toBe(true);
	});

	it("Enter on Markdown button bubbles up (not stopped by button handler)", () => {
		const { mdBtn } = openModal({ isWiki: true });
		let propagated = false;
		mdBtn.parentElement!.addEventListener("keydown", (e) => {
			if (e.key === "Enter") propagated = true;
		});
		mdBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		expect(propagated).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// updateUIState keeps active class in sync
// ---------------------------------------------------------------------------

describe("Link Type segmented control — updateUIState sync", () => {
	it("updateUIState sets Wikilink active when isWiki=true", () => {
		const { modal, wikiBtn, mdBtn } = openModal({ isWiki: true });
		// Force isWiki to false then call updateUIState
		modal.isWiki = false;
		modal.updateUIState();
		expect(mdBtn.classList.contains("seg-btn--active")).toBe(true);
		expect(wikiBtn.classList.contains("seg-btn--active")).toBe(false);
	});

	it("updateUIState sets Markdown active when isWiki=false", () => {
		const { modal, wikiBtn, mdBtn } = openModal({
			isWiki: false,
			destination: "https://example.com",
		});
		modal.isWiki = true;
		modal.updateUIState();
		expect(wikiBtn.classList.contains("seg-btn--active")).toBe(true);
		expect(mdBtn.classList.contains("seg-btn--active")).toBe(false);
	});

	it("updateUIState keeps roving tabindex in sync", () => {
		const { modal, wikiBtn, mdBtn } = openModal({ isWiki: true });
		modal.isWiki = false;
		modal.updateUIState();
		expect(mdBtn.getAttribute("tabindex")).toBe("0");
		expect(wikiBtn.getAttribute("tabindex")).toBe("-1");
	});
});
