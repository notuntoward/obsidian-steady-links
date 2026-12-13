import {
	MarkdownView,
	Platform,
	TFile,
	type App,
	type HoverPopover,
	type Plugin,
} from "obsidian";
import { EditorView } from "@codemirror/view";
import { getMainWindow, openFileInLeaf } from "commons/workspace";
import { setTimeoutIn, type CancelTimer } from "commons/windows";
import {
	createHoverPopoverSession,
	registerKeyboardPeekProvider,
	type HoverPopoverHandle,
	type KeyboardPeekContext,
	type KeyboardPeekSession,
	type KeyboardPeekTarget,
} from "commons/keyboard-peek";
import { detectLinkAtCursor, isUrl } from "./utils";

const PROVIDER_PRIORITY = 0;
const POLL_MS = 100;
const KEEP_OPEN_ATTEMPTS = 20;

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[\\/]/;

export interface DetectedMarkdownLink {
	/** Raw linktext as written in the source (angle brackets unwrapped, not decoded). */
	linktext: string;
	/** Path portion with the subpath removed; percent-decoded for Markdown links, raw for wikilinks. */
	path: string;
	/** Subpath including the leading "#", or "" when absent. */
	subpath: string;
	isWiki: boolean;
	start: number;
	end: number;
}

/** True for absolute URLs and other schemes (https:, mailto:, obsidian:, ...). Windows drive letters are not schemes. */
export function isExternalDestination(destination: string): boolean {
	const trimmed = destination.trim();
	if (WINDOWS_DRIVE_RE.test(trimmed)) return false;
	return isUrl(trimmed) || SCHEME_RE.test(trimmed);
}

function unwrapAngleBrackets(destination: string): string {
	const trimmed = destination.trim();
	if (trimmed.length >= 2 && trimmed.startsWith("<") && trimmed.endsWith(">")) {
		return trimmed.slice(1, -1).trim();
	}
	return trimmed;
}

function splitSubpath(linktext: string): { path: string; subpath: string } {
	const hash = linktext.indexOf("#");
	if (hash === -1) return { path: linktext, subpath: "" };
	return { path: linktext.slice(0, hash), subpath: linktext.slice(hash) };
}

function safeDecode(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

/**
 * Detect a non-embed, non-external link at `ch` in `line` and return its parts.
 * Detection is syntax-only; resolution of the destination to a vault file is
 * the caller's job. Returns null for embeds, external URLs, and lines with no link.
 */
export function detectMarkdownLink(line: string, ch: number): DetectedMarkdownLink | null {
	const found = detectLinkAtCursor(line, ch);
	if (!found) return null;
	const raw = found.link;
	if (raw.isEmbed) return null;
	const linktext = unwrapAngleBrackets(raw.destination);
	if (!linktext) return null;
	if (isExternalDestination(linktext)) return null;
	const { path, subpath } = splitSubpath(linktext);
	return {
		linktext,
		path: raw.isWiki ? path : safeDecode(path),
		subpath,
		isWiki: raw.isWiki,
		start: found.start,
		end: found.end,
	};
}

export type MarkdownTargetResolver = (
	link: DetectedMarkdownLink,
	sourcePath: string,
) => TFile | null;

/** Resolve through the metadata cache; `[[#heading]]`-style empty paths resolve to the source file itself. */
export function createVaultResolver(app: App): MarkdownTargetResolver {
	return (link, sourcePath) => {
		try {
			if (link.path === "") {
				const source = app.vault.getAbstractFileByPath(sourcePath);
				return source instanceof TFile ? source : null;
			}
			const resolved = app.metadataCache.getFirstLinkpathDest(link.path, sourcePath);
			return resolved instanceof TFile ? resolved : null;
		} catch {
			return null;
		}
	};
}

function isPreviewableFile(file: TFile | null): file is TFile {
	return !!file && typeof file.extension === "string" && ["md", "pdf"].includes(file.extension.toLowerCase());
}

function canPreviewPdf(app: App, file: TFile): boolean {
	try {
		const main = getMainWindow(app);
		if (!main) return false;
		if (typeof file.stat?.size !== "number" || file.stat.size <= 300) return false;
		if (!("pdfPlus" in main)) return !app.workspace.getLeavesOfType("pdf").some((leaf) => leaf.view.getState().file === file.path);
		const plugin = Reflect.get(main, "pdfPlus") as { app?: App; settings?: { hoverPDFLinkToOpen?: boolean } } | undefined;
		if (plugin?.app !== app || typeof plugin.settings?.hoverPDFLinkToOpen !== "boolean") return false;
		if (!plugin.settings.hoverPDFLinkToOpen) return true;
		return !app.workspace.getLeavesOfType("pdf").some((leaf) => leaf.view.getState().file === file.path);
	} catch {
		return false;
	}
}

interface PeekCandidate {
	/** The file the link inside the editor points at (already resolved). */
	target: TFile;
	linktext: string;
	hoverLinktext: string;
	subpath: string;
	key: string;
}

function candidateInView(
	view: MarkdownView,
	resolve: MarkdownTargetResolver,
): PeekCandidate | null {
	const file = view.file;
	if (!file) return null;
	const cursor = view.editor.getCursor();
	const line = view.editor.getLine(cursor.line);
	if (typeof line !== "string") return null;
	const detected = detectMarkdownLink(line, cursor.ch);
	if (!detected) return null;
	const target = resolve(detected, file.path);
	if (!isPreviewableFile(target)) return null;
	if (target.extension.toLowerCase() === "pdf" && !detected.isWiki && detected.linktext.includes("(")) return null;
	return {
		target,
		linktext: detected.linktext,
		hoverLinktext: detected.path + detected.subpath,
		subpath: detected.subpath,
		key: `markdown:${file.path}:${cursor.line}:${cursor.ch}:${detected.linktext}`,
	};
}

function activeMarkdownView(context: KeyboardPeekContext): MarkdownView | null {
	const view = context.app.workspace.getActiveViewOfType(MarkdownView);
	if (!view || view.getMode() !== "source") return null;
	const doc = view.containerEl.ownerDocument;
	if (doc.defaultView !== context.window) return null;
	const active = doc.activeElement;
	if (!active || typeof active.closest !== "function" || !active.closest(".cm-editor")) return null;
	return view;
}

export interface MarkdownPeekProviderOptions {
	/** Injectable for tests; defaults to the vault-backed resolver. */
	resolve?: MarkdownTargetResolver;
	/** Checked on every lookup; return false to suppress the provider (e.g. setting disabled). Defaults to always-on. */
	isEnabled?: () => boolean;
}

interface KeepAlivePopover extends HoverPopover {
	setIsFocused?: (focused: boolean) => void;
}

function resolveAnchorElement(view: MarkdownView): HTMLElement | null {
	const content = view.contentEl.querySelector(".cm-content");
	const cm = content ? EditorView.findFromDOM(content as HTMLElement) : null;
	if (!cm) return null;
	const offset = view.editor.posToOffset(view.editor.getCursor());
	try {
		const { node } = cm.domAtPos(offset);
		const el: HTMLElement | null =
			node.nodeType === 1 ? (node as Element) as HTMLElement : node.parentElement;
		if (!el) return null;
		const anchor = el.closest("a, [data-href], .cm-link, .cm-hmd-internal-link");
		return (anchor as HTMLElement | null) ?? el;
	} catch {
		return null;
	}
}

export function createMarkdownPeekProvider(
	options: MarkdownPeekProviderOptions = {},
): {
	priority: number;
	findTarget(context: KeyboardPeekContext): KeyboardPeekTarget | null;
	open(target: KeyboardPeekTarget, context: KeyboardPeekContext): KeyboardPeekSession | null;
} {
	const resolverFor = (context: KeyboardPeekContext): MarkdownTargetResolver =>
		options.resolve ?? createVaultResolver(context.app);
	const isEnabled = options.isEnabled ?? (() => true);

	const findCandidate = (context: KeyboardPeekContext): { view: MarkdownView; candidate: PeekCandidate } | null => {
		const view = activeMarkdownView(context);
		if (!view) return null;
		const candidate = candidateInView(view, resolverFor(context));
		if (candidate?.target.extension.toLowerCase() === "pdf" &&
			(!candidate.target.path || candidate.target.path.includes("#") || !canPreviewPdf(context.app, candidate.target))) return null;
		return candidate ? { view, candidate } : null;
	};

	return {
		priority: PROVIDER_PRIORITY,
		findTarget(context: KeyboardPeekContext): KeyboardPeekTarget | null {
			if (!isEnabled()) return null;
			const found = findCandidate(context);
			if (!found) return null;
			return {
				key: found.candidate.key,
				data: { linktext: found.candidate.linktext, path: found.candidate.target.path },
			};
		},
		open(target: KeyboardPeekTarget, context: KeyboardPeekContext): KeyboardPeekSession | null {
			if (!isEnabled()) return null;
			const found = findCandidate(context);
			if (!found || found.candidate.key !== target.key) return null;
			const { view } = found;
			const candidate = found.candidate;
			const { app } = context;
			const doc = view.containerEl.ownerDocument;
			const win = doc.defaultView;
			if (!win) return null;
			if (doc.hasFocus() === false) return null;
			const dest = candidate.target;
			const sourceLeaf = view.leaf;
			const targetEl = resolveAnchorElement(view);
			if (!targetEl) return null;
			const openTarget = async (newLeaf: boolean): Promise<void> => {
				await openFileInLeaf(app, dest, {
					preferredWindow: win,
					...(newLeaf
						? (dest.extension.toLowerCase() === "pdf" ? { reuseExisting: false } : {})
						: { reuseExisting: false, ...(sourceLeaf ? { preferredLeaf: sourceLeaf } : {}) }),
					...(candidate.subpath ? { eState: { subpath: candidate.subpath } } : {}),
				});
			};
			const mac = Platform.isMacOS;
			const event = new win.MouseEvent("mouseover", {
				bubbles: true,
				ctrlKey: !mac,
				metaKey: mac,
			});
			let popover: KeepAlivePopover | null = null;
			let cancelPoll: CancelTimer = () => {};
			const pollForPopover = (attempt: number): void => {
				const currentPopover: KeepAlivePopover | null = view.hoverPopover ?? null;
				if (currentPopover) {
					popover = currentPopover;
					try {
						currentPopover.setIsFocused?.(true);
					} catch {
						// The popover may vanish on its own; the session hides it defensively.
					}
					return;
				}
				if (attempt < KEEP_OPEN_ATTEMPTS) {
					cancelPoll = setTimeoutIn(win, () => pollForPopover(attempt + 1), POLL_MS);
				}
			};
			cancelPoll = setTimeoutIn(win, () => pollForPopover(0), 0);
			app.workspace.trigger("hover-link", {
				event,
				source: "preview",
				hoverParent: view,
				targetEl,
				linktext: dest.extension.toLowerCase() === "pdf" ? candidate.hoverLinktext : candidate.linktext,
				sourcePath: view.file?.path ?? "",
			});
			const handle: HoverPopoverHandle = {
				getElement: () => (popover && popover.hoverEl.isConnected ? popover.hoverEl : null),
				hide: () => {
					cancelPoll();
					const currentPopover: KeepAlivePopover | null = popover ?? view.hoverPopover ?? null;
					popover = null;
					if (!currentPopover) return;
					try {
						currentPopover.setIsFocused?.(false);
					} catch {
						// The popover may already be gone.
					}
					try {
						(currentPopover as unknown as { hide?: () => void }).hide?.();
					} catch {
						// The popover may already be gone.
					}
				},
			};
			return createHoverPopoverSession({
				app,
				owner: win,
				popover: handle,
				...(dest.extension.toLowerCase() === "pdf" ? { surface: (root: HTMLElement) => root.querySelector<HTMLElement>(".pdf-viewer-container") } : {}),
				openTarget,
			});
		},
	};
}

/**
 * Register the Markdown-link peek provider. Independent of keepLinksSteady;
 * gated only by the `keyboardPeek` setting (read live, so toggling it takes
 * effect without a reload). Defaults to enabled when the setting is absent.
 */
export function registerKeyboardPreview(plugin: Plugin): void {
	const host = plugin as Plugin & { settings?: { keyboardPeek?: boolean } };
	const provider = createMarkdownPeekProvider({
		resolve: createVaultResolver(plugin.app),
		isEnabled: () => host.settings?.keyboardPeek !== false,
	});
	const registration = registerKeyboardPeekProvider(plugin.app, provider);
	plugin.register(() => {
		registration.unregister();
	});
}
