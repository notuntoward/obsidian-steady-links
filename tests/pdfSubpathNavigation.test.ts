// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import type { App } from "obsidian";
import * as ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installPdfSubpathNavigation } from "commons/pdf";

interface TestPage {
	div: HTMLElement;
	renderingState: number;
	viewport: {
		height: number;
		convertToViewportRectangle: (rect: number[]) => number[];
	};
}

interface TestViewer {
	currentPageNumber: number;
	pdfDocument: { numPages: number };
	getPageView: (index: number) => TestPage | undefined;
	eventBus: { dispatch: ReturnType<typeof vi.fn> };
}

interface TestView {
	containerEl: HTMLElement;
	file: { path: string; extension: string };
	getViewType: () => string;
	pdfViewer?: TestViewer;
}

class FakeLeaf {
	constructor(public view: TestView) {}

	setEphemeralState(state: unknown): unknown {
		return state;
	}
}

const cleanups: Array<() => void> = [];

function bareGlobals(source: string): string[] {
	const tree = ts.createSourceFile("pdfSubpathNavigation.ts", source, ts.ScriptTarget.Latest, true);
	const globals = new Set(["window", "document", "navigator", "localStorage"]);
	const timers = new Set(["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"]);
	const found: string[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isIdentifier(node) && globals.has(node.text) &&
			!(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) found.push(node.text);
		if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && timers.has(node.expression.text)) {
			found.push(node.expression.text);
		}
		if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) &&
			node.expression.text === "globalThis" && (globals.has(node.name.text) || timers.has(node.name.text))) {
			found.push("globalThis." + node.name.text);
		}
		ts.forEachChild(node, visit);
	};
	visit(tree);
	return found;
}

function createPdf() {
	const ownerWindow = {
		setTimeout: vi.fn((callback: () => void, ms: number) => globalThis.setTimeout(callback, ms)),
		clearTimeout: vi.fn((timer: ReturnType<typeof globalThis.setTimeout>) => globalThis.clearTimeout(timer)),
		pdfPlus: undefined as { lib: object } | undefined,
	};
	const container = {
		ownerDocument: { defaultView: ownerWindow },
		scrollTop: 0,
		scrollLeft: 0,
		clientTop: 0,
		clientLeft: 0,
		clientWidth: 600,
		clientHeight: 800,
		matches: () => true,
		querySelector: () => null,
		querySelectorAll: () => [],
		getBoundingClientRect: () => ({ left: 0, right: 600, top: 0, width: 600, height: 800 }),
	} as unknown as HTMLElement;
	const ready = new Set([1, 2]);
	const pages = [1, 2].map((number): TestPage => {
		const doc = document.implementation.createHTMLDocument();
		const layer = doc.createElement("div");
		layer.className = "canvasWrapper";
		layer.appendChild(doc.createElement("canvas"));
		const div = doc.createElement("div");
		div.appendChild(layer);
		vi.spyOn(div, "getBoundingClientRect").mockImplementation(() => {
			const top = number * 1000 - container.scrollTop;
			return { x: 0, y: top, left: 0, right: 600, top, bottom: top + 1000, width: 600, height: 1000, toJSON: () => ({}) };
		});
		return {
			div,
			renderingState: 3,
			viewport: { height: 1000, convertToViewportRectangle: (rect) => rect },
		};
	});
	const viewer: TestViewer = {
		currentPageNumber: 1,
		pdfDocument: { numPages: pages.length },
		getPageView: (index) => ready.has(index + 1) ? pages[index] : undefined,
		eventBus: { dispatch: vi.fn() },
	};
	const view: TestView = {
		containerEl: container,
		file: { path: "first.pdf", extension: "pdf" },
		getViewType: () => "pdf",
	};
	return {
		leaf: new FakeLeaf(view), view, viewer, ready, container, ownerWindow,
		ownerSetTimeout: ownerWindow.setTimeout, ownerClearTimeout: ownerWindow.clearTimeout,
	};
}

function install(leaf: FakeLeaf) {
	const readyCallbacks: Array<() => void> = [];
	const workspace = {
		activeLeaf: leaf,
		openLinkText: vi.fn().mockResolvedValue(undefined),
		getLeavesOfType: () => [leaf],
		on: vi.fn(() => ({})),
		offref: vi.fn(),
		onLayoutReady: vi.fn((callback: () => void) => readyCallbacks.push(callback)),
	};
	const dispose = installPdfSubpathNavigation({ workspace } as unknown as App);
	cleanups.push(dispose);
	return { dispose, ready: () => readyCallbacks.forEach((callback) => callback()) };
}

const firstRect = "#page=1&rect=10,100,20,200";
const secondRect = "#page=2&rect=10,300,20,400";

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	for (const cleanup of cleanups.splice(0).reverse()) cleanup();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("PDF subpath navigation lifecycle", () => {
	it("guards navigation source against bare main-window globals", () => {
		const source = readFileSync("node_modules/commons/src/pdf/navigation.ts", "utf8");
		expect(bareGlobals(source)).toEqual([]);
		expect(bareGlobals("window.setTimeout(callback, 0); document.body; navigator.clipboard; setTimeout(callback, 0);"))
			.toEqual(["window", "document", "navigator", "setTimeout"]);
		expect(bareGlobals("globalThis.document.body; globalThis.setTimeout(callback, 0);"))
			.toEqual(["globalThis.document", "globalThis.setTimeout"]);
		expect(bareGlobals("element.ownerDocument.defaultView.setTimeout(callback, 0); setTimeoutIn(owner, callback, 0);"))
			.toEqual([]);
	});

	it("retries a late viewer in the owning window and scrolls its rectangle", () => {
		const pdf = createPdf();
		install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.advanceTimersByTime(150);
		pdf.view.pdfViewer = pdf.viewer;
		vi.advanceTimersByTime(100);
		expect(pdf.container.scrollTop).toBe(750);
		expect(pdf.ownerSetTimeout).toHaveBeenCalled();
	});

	it("cancels an older rectangle when a newer rectangle opens in the same leaf", () => {
		const pdf = createPdf();
		pdf.view.pdfViewer = pdf.viewer;
		pdf.ready.delete(1);
		install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.advanceTimersByTime(0);
		pdf.leaf.setEphemeralState({ subpath: secondRect });
		vi.advanceTimersByTime(1);
		expect(pdf.container.scrollTop).toBe(1950);
		pdf.ready.add(1);
		vi.advanceTimersByTime(100);
		expect(pdf.container.scrollTop).toBe(1950);
	});

	it("cancels a pending rectangle when a page-only subpath replaces it", () => {
		const pdf = createPdf();
		pdf.view.pdfViewer = pdf.viewer;
		pdf.ready.delete(1);
		install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.advanceTimersByTime(0);
		pdf.leaf.setEphemeralState({ subpath: "#page=2" });
		pdf.container.scrollTop = 2000;
		pdf.ready.add(1);
		vi.advanceTimersByTime(100);
		expect(pdf.container.scrollTop).toBe(2000);
	});

	it("does not scroll a replaced file when the replacement has no subpath", () => {
		const pdf = createPdf();
		pdf.view.pdfViewer = pdf.viewer;
		pdf.ready.delete(1);
		install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.advanceTimersByTime(0);
		pdf.view.file = { path: "second.pdf", extension: "pdf" };
		pdf.container.scrollTop = 2500;
		pdf.ready.add(1);
		vi.advanceTimersByTime(100);
		expect(pdf.container.scrollTop).toBe(2500);
	});

	it("keeps another leaf pending when the first leaf is replaced", () => {
		const first = createPdf();
		const second = createPdf();
		first.view.pdfViewer = first.viewer;
		second.view.pdfViewer = second.viewer;
		first.ready.delete(1);
		second.ready.delete(1);
		install(first.leaf);
		first.leaf.setEphemeralState({ subpath: firstRect });
		second.leaf.setEphemeralState({ subpath: firstRect });
		vi.advanceTimersByTime(0);
		first.leaf.setEphemeralState({ subpath: "#page=2" });
		first.container.scrollTop = 2000;
		first.ready.add(1);
		second.ready.add(1);
		vi.advanceTimersByTime(100);
		expect(second.container.scrollTop).toBe(750);
		expect(first.container.scrollTop).toBe(2000);
	});

	it("continues shared rectangle navigation if PDF++ becomes present", () => {
		const pdf = createPdf();
		pdf.view.pdfViewer = pdf.viewer;
		pdf.ready.delete(1);
		install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.advanceTimersByTime(0);
		(pdf.ownerWindow as unknown as { pdfPlus: { lib: object } }).pdfPlus = { lib: {} };
		pdf.ready.add(1);
		vi.advanceTimersByTime(100);
		expect(pdf.container.scrollTop).toBe(750);
	});

	it("bounds retries when no viewer ever becomes available", () => {
		const pdf = createPdf();
		install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.runAllTimers();
		expect(pdf.ownerSetTimeout.mock.calls.length).toBeGreaterThan(1);
		expect(pdf.ownerSetTimeout.mock.calls.length).toBeLessThanOrEqual(200);
		expect(vi.getTimerCount()).toBe(0);
		pdf.view.pdfViewer = pdf.viewer;
		vi.advanceTimersByTime(500);
		expect(pdf.container.scrollTop).toBe(0);
	});

	it("cancels unresolved owner-window retries on unload", () => {
		const pdf = createPdf();
		const { dispose } = install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.advanceTimersByTime(50);
		const pendingBeforeUnload = vi.getTimerCount();
		dispose();
		pdf.view.pdfViewer = pdf.viewer;
		vi.advanceTimersByTime(500);
		expect(pendingBeforeUnload).toBeGreaterThan(0);
		expect(vi.getTimerCount()).toBe(0);
		expect(pdf.ownerClearTimeout).toHaveBeenCalled();
		expect(pdf.container.scrollTop).toBe(0);
	});

	it("cancels a resolved viewer pending page rendering on unload", () => {
		const pdf = createPdf();
		pdf.view.pdfViewer = pdf.viewer;
		pdf.ready.delete(1);
		const { dispose } = install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.advanceTimersByTime(0);
		dispose();
		pdf.ready.add(1);
		vi.advanceTimersByTime(100);
		expect(pdf.ownerClearTimeout).toHaveBeenCalled();
		expect(pdf.container.scrollTop).toBe(0);
	});

	it("waits for page rendering after resolving the viewer", () => {
		const pdf = createPdf();
		pdf.view.pdfViewer = pdf.viewer;
		pdf.ready.delete(1);
		install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.advanceTimersByTime(50);
		pdf.ready.add(1);
		vi.advanceTimersByTime(100);
		expect(pdf.container.scrollTop).toBe(750);
	});

	it("dispatches a search-only link without resetting the current page", () => {
		const pdf = createPdf();
		const viewer = pdf.viewer as TestViewer & { currentPageNumber: number };
		viewer.currentPageNumber = 2;
		pdf.view.pdfViewer = viewer;
		pdf.container.scrollTop = 2000;
		install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: "#search=known%20text" });
		vi.runAllTimers();
		expect(viewer.eventBus.dispatch).toHaveBeenCalledWith("find", expect.objectContaining({ query: "known text" }));
		expect(viewer.currentPageNumber).toBe(2);
		expect(pdf.container.scrollTop).toBe(2000);
	});

	it("marks a native page-only landing without scrolling and handles PDF++ rectangles", () => {
		const pdf = createPdf();
		pdf.view.pdfViewer = pdf.viewer;
		install(pdf.leaf);
		pdf.leaf.setEphemeralState({ subpath: "#page=2" });
		pdf.viewer.currentPageNumber = 2;
		pdf.container.scrollTop = 2000;
		vi.advanceTimersByTime(0);
		expect(pdf.viewer.getPageView(1)?.div.querySelector(".commons-pdf-landing-marker")).not.toBeNull();
		expect(pdf.container.scrollTop).toBe(2000);
		(pdf.ownerWindow as unknown as { pdfPlus: { lib: object } }).pdfPlus = { lib: {} };
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.advanceTimersByTime(100);
		expect(pdf.ownerSetTimeout).toHaveBeenCalled();
		expect(pdf.container.scrollTop).toBe(750);
	});

	it("does not reinstall the hook if layout becomes ready after unload", () => {
		const pdf = createPdf();
		pdf.view.pdfViewer = pdf.viewer;
		const original = FakeLeaf.prototype.setEphemeralState;
		const { dispose, ready } = install(pdf.leaf);
		dispose();
		ready();
		expect(FakeLeaf.prototype.setEphemeralState).toBe(original);
		pdf.leaf.setEphemeralState({ subpath: firstRect });
		vi.runAllTimers();
		expect(pdf.container.scrollTop).toBe(0);
	});
});
