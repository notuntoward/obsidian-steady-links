import {
	MarkdownView,
	Notice,
	TFile,
	type App,
	type Plugin,
} from "obsidian";
import { getMainWindow, openFileInLeaf } from "commons/workspace";
import { detectLinkAtCursor, parseLinkDestination } from "commons/links";
import {
	activeSourceView,
	cursorAnchorElement,
	openNativeHoverPreview,
	registerKeyboardPeekProvider,
	type KeyboardPeekContext,
	type KeyboardPeekSession,
	type KeyboardPeekTarget,
} from "commons/keyboard-peek";
import { createPdfPreviewEnhancer, openPdfLink } from "./pdfPreview";
import { parsePdfSubpath } from "commons/pdf";
import { isUrl } from "./utils";

const PROVIDER_PRIORITY = 0;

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

/**
 * Detect an internal link or PDF rectangle embed at `ch` in `line` and return its parts.
 * Detection is syntax-only; resolution of the destination to a vault file is
 * the caller's job. Returns null for other embeds, external URLs, and lines with no link.
 */
export function detectMarkdownLink(line: string, ch: number): DetectedMarkdownLink | null {
	const found = detectLinkAtCursor(line, ch);
	if (!found) return null;
	const raw = found.link;
	const parts = parseLinkDestination(raw);
	if (raw.isEmbed && (!/.pdf$/i.test(parts.path) || !parsePdfSubpath(parts.subpath).rect)) return null;
	if (!parts.linktext) return null;
	if (isExternalDestination(parts.linktext)) return null;
	return {
		linktext: parts.linktext,
		path: parts.path,
		subpath: parts.subpath,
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
		if (!("pdfPlus" in main)) return true;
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
	/** Path portion of the link as written, used to build the hover linktext. */
	path: string;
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
		path: detected.path,
		hoverLinktext: detected.path + detected.subpath,
		subpath: detected.subpath,
		key: `markdown:${file.path}:${cursor.line}:${cursor.ch}:${detected.linktext}`,
	};
}

/**
 * Hover linktext for a PDF link. By default a rectangle link is previewed as
 * the native viewer at its page (the shared controller outlines the region)
 * instead of PDF++'s cropped image; `unified: false` restores the written
 * subpath, which PDF++ renders as a cropped image.
 */
export function pdfHoverLinktext(candidate: Pick<PeekCandidate, "path" | "subpath" | "hoverLinktext">, unified: boolean): string {
	const parsed = parsePdfSubpath(candidate.subpath);
	if (!unified || !parsed.rect) return candidate.hoverLinktext;
	return `${candidate.path}#page=${parsed.page ?? 1}`;
}

export interface MarkdownPeekProviderOptions {
	/** Injectable for tests; defaults to the vault-backed resolver. */
	resolve?: MarkdownTargetResolver;
	/** Checked on every lookup; return false to suppress the provider (e.g. setting disabled). Defaults to always-on. */
	isEnabled?: () => boolean;
	/** Readable preview zoom for PDF highlights. Defaults to on. */
	readableZoom?: () => boolean;
	/** Preview rectangle PDF links as the native viewer with the region outlined. Defaults to on. */
	unifiedPreview?: () => boolean;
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
	const readableZoom = options.readableZoom ?? (() => true);
	const unifiedPreview = options.unifiedPreview ?? (() => true);

	const findCandidate = (context: KeyboardPeekContext): { view: MarkdownView; candidate: PeekCandidate } | null => {
		const view = activeSourceView(context, MarkdownView);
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
			const targetEl = cursorAnchorElement(view);
			if (!targetEl) return null;
			const isPdf = dest.extension.toLowerCase() === "pdf";
			const openTarget = async (newLeaf: boolean): Promise<void> => {
				if (isPdf) {
					await openPdfLink(app, dest, candidate.subpath, win, { newLeaf });
					return;
				}
				await openFileInLeaf(app, dest, {
					preferredWindow: win,
					reuseExisting: false,
					...(sourceLeaf ? { preferredLeaf: sourceLeaf } : {}),
				});
			};
			const pdf = isPdf
				? createPdfPreviewEnhancer({
					path: candidate.target.path,
					subpath: candidate.subpath,
					sourceEl: view.contentEl,
					win,
					autoReadable: readableZoom,
					unifiedChrome: unifiedPreview(),
					open: () => openPdfLink(app, dest, candidate.subpath, win, { newLeaf: true }),
					onOpenError: (error: unknown) => {
						new Notice("Steady Links could not open the PDF preview target: " + String(error));
					},
				})
				: null;
			return openNativeHoverPreview({
				app,
				view,
				win,
				linktext: isPdf ? pdfHoverLinktext(candidate, unifiedPreview()) : candidate.linktext,
				targetEl,
				openTarget,
				...(pdf
					? {
						surface: (root: HTMLElement) => root.querySelector<HTMLElement>(".pdf-viewer-container") ?? undefined,
						onPopover: (popover) => pdf.enhance(popover.hoverEl),
						hintHost: (root) => {
							const header = root.querySelector<HTMLElement>(".commons-preview-path");
							return header ? { parent: header, before: header.querySelector("button.commons-preview-open") } : null;
						},
						controls: (root) => pdf.controls(root),
						onClose: () => pdf.destroy(),
					}
					: {}),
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
	const host = plugin as Plugin & { settings?: { keyboardPeek?: boolean; readablePreviewZoom?: boolean; unifiedPdfPreview?: boolean } };
	const provider = createMarkdownPeekProvider({
		resolve: createVaultResolver(plugin.app),
		isEnabled: () => host.settings?.keyboardPeek !== false,
		readableZoom: () => host.settings?.readablePreviewZoom !== false,
		unifiedPreview: () => host.settings?.unifiedPdfPreview !== false,
	});
	const registration = registerKeyboardPeekProvider(plugin.app, provider);
	plugin.register(() => {
		registration.unregister();
	});
}
