// @vitest-environment jsdom

/**
 * Regression tests for the link-text expand button in EditLinkModal.
 *
 * Clicking the expand button is an explicit request for more editing space,
 * not for replacing the link text. The modal opens with the link text fully
 * selected, so the expand button must clear that selection and park the caret
 * at the start of the text; otherwise the first typed character deletes the
 * whole link text.
 */

import { describe, it, expect, vi } from "vitest";
import { EditLinkModal } from "../src/EditLinkModal";
import { App } from "./__mocks__/obsidian";
import { LinkInfo } from "../src/types";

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

function openModal(linkOverrides: Partial<LinkInfo> = {}) {
	const app = new App() as any;
	Object.defineProperty(globalThis.navigator, "clipboard", {
		value: { readText: vi.fn().mockResolvedValue("") },
		writable: true,
		configurable: true,
	});

	const link: LinkInfo = {
		text: "My Document",
		destination: "Document.pdf",
		isWiki: true,
		isEmbed: false,
		...linkOverrides,
	};

	const modal = new EditLinkModal(app, link, vi.fn());
	modal.open();

	return { modal, expandButton: (modal as any).textExpandButton as HTMLButtonElement };
}

describe("Link text expand button — caret placement", () => {
	it("opens with the link text selected", () => {
		const { modal } = openModal();
		expect(modal.textInput.inputEl.selectionStart).toBe(0);
		expect(modal.textInput.inputEl.selectionEnd).toBe("My Document".length);
		modal.close();
	});

	it("places the caret at the start without selecting when expanding", () => {
		const { modal, expandButton } = openModal();

		expandButton.click();

		expect(modal.textInput.inputEl.selectionStart).toBe(0);
		expect(modal.textInput.inputEl.selectionEnd).toBe(0);
		expect(modal.textInput.getValue()).toBe("My Document");
		modal.close();
	});

	it("focuses the text field when expanding", () => {
		const { modal, expandButton } = openModal();

		expandButton.click();

		expect(document.activeElement).toBe(modal.textInput.inputEl);
		modal.close();
	});

	it("inserts typed text instead of replacing the link text", () => {
		const { modal, expandButton } = openModal();

		expandButton.click();
		const el = modal.textInput.inputEl;
		el.value = `X${el.value}`;
		el.setSelectionRange(1, 1);

		expect(modal.textInput.getValue()).toBe("XMy Document");
		modal.close();
	});

	it("leaves the selection untouched when collapsing", () => {
		const { modal, expandButton } = openModal();

		expandButton.click();
		const el = modal.textInput.inputEl;
		el.setSelectionRange(2, 5);
		expandButton.click();

		expect(el.selectionStart).toBe(2);
		expect(el.selectionEnd).toBe(5);
		modal.close();
	});
});
