// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { App, MarkdownView, TFile } from "./__mocks__/obsidian";
import type { TFile as ObsidianTFile } from "obsidian";
import {
	createMarkdownPeekProvider,
	createPdfPeekProvider,
	createVaultResolver,
	detectMarkdownLink,
	isExternalDestination,
	pdfHoverLinktext,
	type MarkdownTargetResolver,
} from "../src/keyboardPeek";
import type { KeyboardPeekContext } from "commons/keyboard-peek";
const anchor = vi.hoisted(() => ({ el: null as HTMLElement | null }));
vi.mock("commons/editor", async (importOriginal) => {
	const actual = await importOriginal<typeof import("commons/editor")>();
	return {
		...actual,
		editorViewOf: (element: HTMLElement) => anchor.el
			? { state: { selection: { main: { head: 0 } } }, domAtPos: () => ({ node: anchor.el }) }
			: actual.editorViewOf(element),
	};
});

describe("detectMarkdownLink", () => {
	it("detects a plain wikilink", () => {
		expect(detectMarkdownLink("see [[Note]] now", 8)).toMatchObject({
			linktext: "Note",
			path: "Note",
			subpath: "",
			isWiki: true,
		});
	});

	it("detects a wikilink with an alias", () => {
		expect(detectMarkdownLink("see [[Note|Display text]] now", 6)).toMatchObject({
			linktext: "Note",
			path: "Note",
		});
	});

	it("detects a wikilink with a heading subpath", () => {
		expect(detectMarkdownLink("see [[Note#Heading]] now", 8)).toMatchObject({
			path: "Note",
			subpath: "#Heading",
		});
	});

	it("detects a wikilink with a block subpath", () => {
		expect(detectMarkdownLink("see [[Note#^abc-123]] now", 8)).toMatchObject({
			path: "Note",
			subpath: "#^abc-123",
		});
	});

	it("detects a same-file subpath wikilink", () => {
		expect(detectMarkdownLink("jump [[#Heading]] here", 10)).toMatchObject({
			path: "",
			subpath: "#Heading",
		});
	});

	it("detects a markdown link", () => {
		expect(detectMarkdownLink("see [label](note.md) now", 8)).toMatchObject({
			linktext: "note.md",
			path: "note.md",
			subpath: "",
			isWiki: false,
		});
	});

	it("detects a markdown link with a heading subpath", () => {
		expect(detectMarkdownLink("[label](note.md#Section)", 3)).toMatchObject({
			path: "note.md",
			subpath: "#Section",
		});
	});

	it("decodes percent-escapes in markdown link paths", () => {
		expect(detectMarkdownLink("[label](my%20note.md)", 3)).toMatchObject({
			path: "my note.md",
		});
	});

	it("splits subpath before decoding for markdown links", () => {
		expect(detectMarkdownLink("[label](my%20note.md#My%20Heading)", 3)).toMatchObject({
			path: "my note.md",
			subpath: "#My%20Heading",
		});
	});

	it("unwraps angle-bracketed markdown destinations", () => {
		expect(detectMarkdownLink("[label](<my note.md>)", 3)).toMatchObject({
			path: "my note.md",
		});
	});

	it("rejects embeds", () => {
		expect(detectMarkdownLink("![[Note]]", 5)).toBeNull();
		expect(detectMarkdownLink("![alt](note.md)", 5)).toBeNull();
	});

	it("rejects external URLs", () => {
		expect(detectMarkdownLink("[x](https://example.com/a.md)", 3)).toBeNull();
		expect(detectMarkdownLink("[x](http://example.com)", 3)).toBeNull();
		expect(detectMarkdownLink("[x](www.example.com)", 3)).toBeNull();
		expect(detectMarkdownLink("[x](mailto:a@example.com)", 3)).toBeNull();
		expect(detectMarkdownLink("[[https://example.com/note]]", 5)).toBeNull();
	});

	it("rejects positions outside any link", () => {
		expect(detectMarkdownLink("plain text only", 3)).toBeNull();
		expect(detectMarkdownLink("[[Note]] and text", 15)).toBeNull();
	});
});

describe("isExternalDestination", () => {
	it("treats scheme-prefixed destinations as external", () => {
		expect(isExternalDestination("https://example.com")).toBe(true);
		expect(isExternalDestination("obsidian://open?vault=x")).toBe(true);
		expect(isExternalDestination("ftp://example.com/f")).toBe(true);
	});

	it("treats bare domains as external", () => {
		expect(isExternalDestination("www.example.com")).toBe(true);
		expect(isExternalDestination("example.co.uk")).toBe(true);
	});

	it("treats vault paths and windows paths as internal", () => {
		expect(isExternalDestination("folder/note.md")).toBe(false);
		expect(isExternalDestination("Note")).toBe(false);
		expect(isExternalDestination("C:\\notes\\note.md")).toBe(false);
	});
});

interface Harness {
	app: App;
	view: MarkdownView;
	cleanup: () => void;
}

function makeView(lines: string[], cursor: { line: number; ch: number }, filePath = "source.md"): Harness {
	const app = new App();
	const file = new TFile({ path: filePath });
	app.vault.addFile(file, lines.join("\n"));
	const view = new MarkdownView(app, file);
	view.editor.setLines(lines);
	view.editor.setCursor(cursor);
	(app.workspace as unknown as { getActiveViewOfType: () => MarkdownView }).getActiveViewOfType =
		() => view;
	const doc = view.containerEl.ownerDocument;
	const cm = doc.createElement("div");
	cm.className = "cm-editor";
	const focusable = doc.createElement("div");
	focusable.tabIndex = 0;
	cm.appendChild(focusable);
	doc.body.appendChild(cm);
	focusable.focus();
	return {
		app,
		view,
		cleanup: () => {
			cm.remove();
		},
	};
}

function applyNoopOffref(app: KeyboardPeekContext["app"]): void {
	(app.workspace as unknown as { offref: () => void }).offref = () => {};
}

function makeContext(app: App): KeyboardPeekContext {
	return { app: app as never, window: document.defaultView as unknown as Window };
}

const mdResolver: MarkdownTargetResolver = (link) =>
	link.path === "missing"
		? null
		: ({ extension: "md", path: link.path || "source.md" } as unknown as ObsidianTFile);

describe("keyboard peek Markdown provider (findTarget)", () => {
	let cleanup: (() => void) | null = null;
	afterEach(() => {
		cleanup?.();
		cleanup = null;
	});

	function setup(lines: string[], cursor: { line: number; ch: number }, resolve = mdResolver, kind: "markdown" | "pdf" = "markdown") {
		const h = makeView(lines, cursor);
		(h.app.workspace as unknown as { getLeavesOfType: unknown }).getLeavesOfType = () => [];
		cleanup = h.cleanup;
		const provider = kind === "pdf" ? createPdfPeekProvider({ resolve }) : createMarkdownPeekProvider({ resolve });
		const context = makeContext(h.app);
		return { provider, context, app: h.app, view: h.view };
	}

	function setupPdf(lines: string[], cursor: { line: number; ch: number }, resolve: MarkdownTargetResolver) {
		return setup(lines, cursor, resolve, "pdf");
	}

	it("routes Markdown and PDF targets to separate providers", () => {
		const resolve: MarkdownTargetResolver = (link) => ({
			extension: link.path.endsWith(".pdf") ? "pdf" : "md",
			path: link.path,
			stat: { size: 1000 },
		} as ObsidianTFile);
		const h = makeView(["[[paper.pdf#page=2]]"], { line: 0, ch: 4 });
		cleanup = h.cleanup;
		(h.app.workspace as unknown as { getLeavesOfType: unknown }).getLeavesOfType = () => [];
		const context = makeContext(h.app);
		const markdown = createMarkdownPeekProvider({ resolve });
		expect(markdown.findTarget(context)).toBeNull();
		const pdf = createPdfPeekProvider({ resolve });
		expect(pdf.findTarget(context)?.data).toMatchObject({ path: "paper.pdf" });
		h.view.editor.setLines(["[[note.md]]"]);
		h.view.editor.setCursor({ line: 0, ch: 4 });
		expect(pdf.findTarget(context)).toBeNull();
		expect(markdown.findTarget(context)?.data).toMatchObject({ path: "note.md" });
	});

	it("claims a wikilink at the cursor", () => {
		const { provider, context } = setup(["see [[Note]] here"], { line: 0, ch: 8 });
		expect(provider.priority).toBe(0);
		expect(provider.findTarget(context)?.key).toContain("markdown:source.md:0:8:Note");
	});

	it("claims a markdown file link with a heading subpath", () => {
		const { provider, context } = setup(["[label](note.md#Section)"], { line: 0, ch: 3 });
		expect(provider.findTarget(context)).not.toBeNull();
	});

	it("resolves the target through the resolver, not the source file", () => {
		const resolver: MarkdownTargetResolver = () =>
			({ extension: "md", path: "folder/target.md" } as unknown as import("obsidian").TFile);
		const { provider, context } = setup(["see [[elsewhere]] here"], { line: 0, ch: 8 }, resolver);
		const target = provider.findTarget(context);
		expect(target?.data).toMatchObject({ linktext: "elsewhere", path: "folder/target.md" });
	});

	it("returns a stable key across calls", () => {
		const { provider, context } = setup(["[[Note]]"], { line: 0, ch: 2 });
		expect(provider.findTarget(context)?.key).toBe(provider.findTarget(context)?.key);
	});

	it("does not claim embeds", () => {
		const { provider, context } = setup(["![[Note]]"], { line: 0, ch: 5 });
		expect(provider.findTarget(context)).toBeNull();
	});

	it("does not claim external URLs", () => {
		const { provider, context } = setup(["[x](https://example.com/a)"], { line: 0, ch: 3 });
		expect(provider.findTarget(context)).toBeNull();
	});

	it("does not claim links that do not resolve to a vault file", () => {
		const { provider, context } = setup(["[[missing]]"], { line: 0, ch: 3 });
		expect(provider.findTarget(context)).toBeNull();
	});

	it("does not claim links resolving to unsupported files", () => {
		const pdfResolver: MarkdownTargetResolver = () => ({ extension: "png" } as unknown as ObsidianTFile);
		const { provider, context } = setup(["[[paper]]"], { line: 0, ch: 3 }, pdfResolver);
		expect(provider.findTarget(context)).toBeNull();
	});

	it("claims a PDF selection link and preserves the complete subpath", () => {
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "folder/paper.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, context } = setupPdf(["[[paper.pdf#page=2&selection=0,0,0,9|text]]"], { line: 0, ch: 4 }, resolve);
		expect(provider.findTarget(context)?.data).toMatchObject({ path: "folder/paper.pdf", linktext: "paper.pdf#page=2&selection=0,0,0,9" });
	});

	it("does not claim an existing PDF when PDF++ redirects hover", () => {
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "paper.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, context, app } = setupPdf(["[[paper.pdf]]"], { line: 0, ch: 4 }, resolve);
		Reflect.set(context.window, "pdfPlus", { app, settings: { hoverPDFLinkToOpen: false } });
		(app.workspace as unknown as { getLeavesOfType: unknown }).getLeavesOfType = () => [{ view: { getState: () => ({ file: "paper.pdf" }) } }];
		try {
			expect(provider.findTarget(context)).not.toBeNull();
			Reflect.set(context.window, "pdfPlus", { app, settings: { hoverPDFLinkToOpen: true } });
			expect(provider.findTarget(context)).toBeNull();
		} finally { Reflect.deleteProperty(context.window, "pdfPlus"); }
	});

	it("rechecks PDF++ redirect before opening", () => {
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "paper.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, context, app } = setupPdf(["[[paper.pdf]]"], { line: 0, ch: 4 }, resolve);
		const plugin = { app, settings: { hoverPDFLinkToOpen: false } };
		Reflect.set(context.window, "pdfPlus", plugin);
		(app.workspace as unknown as { getLeavesOfType: unknown }).getLeavesOfType = () => [{ view: { getState: () => ({ file: "paper.pdf" }) } }];
		try {
			const target = provider.findTarget(context);
			expect(target).not.toBeNull();
			plugin.settings.hoverPDFLinkToOpen = true;
			const trigger = vi.spyOn(app.workspace, "trigger");
			provider.open(target!, context);
			expect(trigger).not.toHaveBeenCalled();
		} finally { Reflect.deleteProperty(context.window, "pdfPlus"); }
	});

	it("allows PDF++ popovers when no matching PDF tab exists", () => {
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "paper.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, context, app } = setupPdf(["[[paper.pdf#page=2&rect=1,2,3,4]]"], { line: 0, ch: 4 }, resolve);
		Reflect.set(context.window, "pdfPlus", { app, settings: { hoverPDFLinkToOpen: true } });
		(app.workspace as unknown as { getLeavesOfType: unknown }).getLeavesOfType = () => [{ view: { getState: () => ({ file: "other.pdf" }) } }];
		try { expect(provider.findTarget(context)?.data).toMatchObject({ linktext: "paper.pdf#page=2&rect=1,2,3,4" }); }
		finally { Reflect.deleteProperty(context.window, "pdfPlus"); }
	});

	it("declines when PDF++ state cannot be determined", () => {
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "paper.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, context } = setupPdf(["[[paper.pdf]]"], { line: 0, ch: 4 }, resolve);
		Reflect.set(context.window, "pdfPlus", {});
		try { expect(provider.findTarget(context)).toBeNull(); }
		finally { Reflect.deleteProperty(context.window, "pdfPlus"); }
	});

	it("does not preview a possible PDF++ dummy file", () => {
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "remote.pdf", stat: { size: 100 } } as ObsidianTFile);
		const { provider, context, app } = setupPdf(["[[remote.pdf]]"], { line: 0, ch: 4 }, resolve);
		Reflect.set(context.window, "pdfPlus", { app, settings: { hoverPDFLinkToOpen: false } });
		try { expect(provider.findTarget(context)).toBeNull(); }
		finally { Reflect.deleteProperty(context.window, "pdfPlus"); }
	});

	it("uses main-window PDF++ state for a pop-out editor", () => {
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "paper.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, app, view } = setupPdf(["[[paper.pdf]]"], { line: 0, ch: 4 }, resolve);
		const doc = document.implementation.createHTMLDocument();
		const popout = Object.create(document.defaultView!) as Window;
		Object.defineProperty(doc, "defaultView", { value: popout });
		doc.body.appendChild(doc.adoptNode(view.containerEl));
		const editor = doc.createElement("div"); editor.className = "cm-editor"; doc.body.appendChild(editor);
		Object.defineProperty(doc, "activeElement", { value: editor });
		const main = document.defaultView!;
		expect(provider.findTarget({ app: app as never, window: popout })).not.toBeNull();
		Reflect.set(main, "pdfPlus", { app, settings: { hoverPDFLinkToOpen: true } });
		(app.workspace as unknown as { getLeavesOfType: unknown }).getLeavesOfType = () => [{ view: { getState: () => ({ file: "paper.pdf" }) } }];
		try { expect(provider.findTarget({ app: app as never, window: popout })).toBeNull(); }
		finally { Reflect.deleteProperty(main, "pdfPlus"); }
	});

	it("does not focus a later popover after the PDF session closes", () => {
		vi.useFakeTimers();
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "paper.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, context, view } = setupPdf(["[[paper.pdf]]"], { line: 0, ch: 4 }, resolve);
		const focused = vi.fn();
		(applyNoopOffref(context.app));
		(view.editor as unknown as { posToOffset: unknown }).posToOffset = () => 0;
		const content = document.createElement("div"); content.className = "cm-content"; view.contentEl.appendChild(content);
		anchor.el = content;
		try {
			const target = provider.findTarget(context)!;
			const session = provider.open(target, context)!;
			session.close();
			(view as unknown as { hoverPopover: unknown }).hoverPopover = { setIsFocused: focused };
			vi.runAllTimers();
			expect(focused).not.toHaveBeenCalled();
		} finally { anchor.el = null; vi.useRealTimers(); }
	});

	it("opens a pinned PDF in a new tab without reusing existing leaves", () => {
		vi.useFakeTimers();
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "paper.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, context, view } = setupPdf(["[[paper.pdf#page=2]]"], { line: 0, ch: 4 }, resolve);
		applyNoopOffref(context.app);
		(view.editor as unknown as { posToOffset: unknown }).posToOffset = () => 0;
		const content = document.createElement("div"); content.className = "cm-content"; view.contentEl.appendChild(content);
		anchor.el = content;
		const workspace = context.app.workspace;
		const openFile = vi.fn().mockResolvedValue(undefined);
		const getLeaf = vi.fn(() => ({ openFile }));
		const originalGetLeaf = workspace.getLeaf;
		Reflect.set(workspace, "getLeaf", getLeaf);
		try {
			const target = provider.findTarget(context)!;
			const session = provider.open(target, context) as unknown as { open: (newLeaf: boolean) => void };
			session.open(true);
			expect(getLeaf).toHaveBeenCalledWith("tab");
			expect(openFile).toHaveBeenCalledWith(expect.objectContaining({ path: "paper.pdf" }), {
				active: true, eState: { subpath: "#page=2" },
			});
		} finally { anchor.el = null; Reflect.set(workspace, "getLeaf", originalGetLeaf); vi.useRealTimers(); }
	});

	it("emits the resolved PDF path with the entire original fragment", () => {
		vi.useFakeTimers();
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "folder/paper one.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, context, view } = setupPdf(["[x](paper%20one.pdf#page=2&selection=0,0,0,9)"], { line: 0, ch: 1 }, resolve);
		applyNoopOffref(context.app);
		(view.editor as unknown as { posToOffset: unknown }).posToOffset = () => 0;
		const content = document.createElement("div"); content.className = "cm-content"; view.contentEl.appendChild(content);
		anchor.el = content;
		const trigger = vi.spyOn(context.app.workspace, "trigger");
		try {
			const target = provider.findTarget(context)!;
			const session = provider.open(target, context)!;
			expect(trigger).toHaveBeenCalledWith("hover-link", expect.objectContaining({ linktext: "paper one.pdf#page=2&selection=0,0,0,9" }));
			session.close();
		} finally { anchor.el = null; trigger.mockRestore(); vi.useRealTimers(); }
	});

	it("allows a stock peek when an existing tab already has the PDF open", () => {
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "paper.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, context, app } = setupPdf(["[[paper.pdf]]"], { line: 0, ch: 4 }, resolve);
		(app.workspace as unknown as { getLeavesOfType: unknown }).getLeavesOfType = () => [{ view: { getState: () => ({ file: "paper.pdf" }) } }];
		expect(provider.findTarget(context)?.data).toMatchObject({ path: "paper.pdf" });
	});

	it("fails closed without the PDF++ global for a small PDF", () => {
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "paper.pdf", stat: { size: 100 } } as ObsidianTFile);
		const { provider, context } = setupPdf(["[[paper.pdf]]"], { line: 0, ch: 4 }, resolve);
		expect(provider.findTarget(context)).toBeNull();
	});

	it("does not claim a PDF Markdown link with a truncated parenthesized fragment", () => {
		const resolve: MarkdownTargetResolver = () => ({ extension: "pdf", path: "paper.pdf", stat: { size: 1000 } } as ObsidianTFile);
		const { provider, context } = setupPdf(["[x](paper.pdf#page=2&search=(term))"], { line: 0, ch: 1 }, resolve);
		expect(provider.findTarget(context)).toBeNull();
	});

	it("claims same-file subpath links resolved to the source file", () => {
		const { provider, context } = setup(["[[#Heading]]"], { line: 0, ch: 3 });
		expect(provider.findTarget(context)).not.toBeNull();
	});

	it("does not claim when the caret is on plain text", () => {
		const { provider, context } = setup(["plain text"], { line: 0, ch: 2 });
		expect(provider.findTarget(context)).toBeNull();
	});

	it("does not claim anything when the setting is disabled", () => {
		const h = makeView(["[[Note]]"], { line: 0, ch: 3 });
		cleanup = h.cleanup;
		let enabled = true;
		const provider = createMarkdownPeekProvider({ resolve: mdResolver, isEnabled: () => enabled });
		const context = makeContext(h.app);
		expect(provider.findTarget(context)).not.toBeNull();
		enabled = false;
		expect(provider.findTarget(context)).toBeNull();
		expect(provider.open({ key: "markdown:x", data: { linktext: "Note", path: "Note" } }, context)).toBeNull();
		enabled = true;
		expect(provider.findTarget(context)).not.toBeNull();
	});

	it("does not claim in reading mode", () => {
		const h = makeView(["[[Note]]"], { line: 0, ch: 3 });
		cleanup = h.cleanup;
		(h.view as unknown as { getMode: () => string }).getMode = () => "preview";
		const provider = createMarkdownPeekProvider({ resolve: mdResolver });
		expect(provider.findTarget(makeContext(h.app))).toBeNull();
	});

	it("passes the decoded markdown path to the resolver", () => {
		const seen: string[] = [];
		const spyResolver: MarkdownTargetResolver = (link) => {
			seen.push(link.path);
			return { extension: "md" } as unknown as ObsidianTFile;
		};
		const { provider, context } = setup(["[label](my%20note.md)"], { line: 0, ch: 3 }, spyResolver);
		provider.findTarget(context);
		expect(seen).toEqual(["my note.md"]);
	});
});

describe("createVaultResolver", () => {
	it("resolves a same-file subpath link to the source file", () => {
		const app = new App();
		const source = new TFile({ path: "source.md" });
		app.vault.addFile(source, "# Heading");
		const resolver = createVaultResolver(app as never);
		expect(
			resolver({ linktext: "#Heading", path: "", subpath: "#Heading", isWiki: true, start: 0, end: 10 }, "source.md"),
		).toBe(source as unknown as ObsidianTFile);
	});

	it("resolves through metadataCache.getFirstLinkpathDest", () => {
		const app = new App();
		const target = new TFile({ path: "folder/note.md" });
		(app.metadataCache as unknown as { getFirstLinkpathDest: unknown }).getFirstLinkpathDest =
			vi.fn(() => target);
		const resolver = createVaultResolver(app as never);
		expect(
			resolver({ linktext: "note", path: "note", subpath: "", isWiki: true, start: 0, end: 6 }, "source.md"),
		).toBe(target);
	});

	it("returns null when the metadata cache throws", () => {
		const app = new App();
		(app.metadataCache as unknown as { getFirstLinkpathDest: unknown }).getFirstLinkpathDest =
			vi.fn(() => {
				throw new Error("boom");
			});
		const resolver = createVaultResolver(app as never);
		expect(
			resolver({ linktext: "note", path: "note", subpath: "", isWiki: true, start: 0, end: 6 }, "source.md"),
		).toBeNull();
	});
});

describe("pdfHoverLinktext", () => {
	const rect = { path: "sample.pdf", subpath: "#page=2&rect=60,180,540,420", hoverLinktext: "sample.pdf#page=2&rect=60,180,540,420" };

	it("keeps the written subpath by default", () => {
		expect(pdfHoverLinktext(rect, false)).toBe(rect.hoverLinktext);
	});

	it("asks for the page alone when the unified prototype is on", () => {
		expect(pdfHoverLinktext(rect, true)).toBe("sample.pdf#page=2");
	});

	it("leaves annotation and selection links untouched", () => {
		const annotation = { path: "sample.pdf", subpath: "#page=2&annotation=83R", hoverLinktext: "sample.pdf#page=2&annotation=83R" };
		expect(pdfHoverLinktext(annotation, true)).toBe(annotation.hoverLinktext);
		const selection = { path: "sample.pdf", subpath: "#page=2&selection=2,0,2,41", hoverLinktext: "sample.pdf#page=2&selection=2,0,2,41" };
		expect(pdfHoverLinktext(selection, true)).toBe(selection.hoverLinktext);
	});

	it("falls back to page 1 when a rectangle link has no page", () => {
		const noPage = { path: "sample.pdf", subpath: "#rect=1,2,3,4", hoverLinktext: "sample.pdf#rect=1,2,3,4" };
		expect(pdfHoverLinktext(noPage, true)).toBe("sample.pdf#page=1");
	});
});
