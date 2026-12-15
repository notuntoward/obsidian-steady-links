import type { App, TFile, WorkspaceLeaf } from "obsidian";
import { openFileInLeaf } from "commons/workspace";
import { setTimeoutIn } from "commons/windows";
import { minReadablePreviewPx, noteXHeightRatio, type PreviewControls } from "commons/keyboard-peek";
import { createPreviewPathHeader } from "commons/preview-focus";
import { createPdfPreviewController, parsePdfSubpath, preparePdfPreview, type PdfPreviewController } from "commons/pdf";

/**
 * Shared PDF preview enhancement for both the keyboard peek and native hovers.
 * The controller, target parsing, readable-size calculation, retry and zoom
 * controls live here so the two entry points cannot drift apart.
 */
export interface PdfPreviewEnhancer {
	/** Attach/zoom the PDF preview for this popover root. Safe to call repeatedly. */
	enhance(root: HTMLElement): void;
	/** Zoom/pan controls for a pinned preview session. */
	controls(root: HTMLElement): PreviewControls;
	destroy(): void;
}

export interface PdfPreviewEnhancerOptions {
	path: string;
	subpath: string;
	/** The source view's content element, used to derive the readable text size. */
	sourceEl: HTMLElement;
	win: Window;
	autoReadable: () => boolean;
	/** Opens the previewed target from the shared header button. */
	open?: () => void | Promise<void>;
	/** Reports a failed open from the shared header button. */
	onOpenError?: (error: unknown) => void;
	/**
	 * Stage 11 prototype flag: add the shared chrome even when no viewer
	 * bridge exists (stock Obsidian), instead of leaving the popover bare.
	 */
	unifiedChrome?: boolean;
}

function headerOptions(options: PdfPreviewEnhancerOptions) {
	return {
		...(options.open ? { open: options.open } : {}),
		...(options.onOpenError ? { onError: options.onOpenError } : {}),
	};
}

/** PDF++ provides the viewer bridge the shared controller needs. */
function hasViewerBridge(root: HTMLElement): boolean {
	return !!(root.ownerDocument.defaultView as (Window & { pdfPlus?: { lib?: unknown } }) | null)?.pdfPlus?.lib;
}

export function createPdfPreviewEnhancer(options: PdfPreviewEnhancerOptions): PdfPreviewEnhancer {
	let controller: PdfPreviewController | null = null;
	let header: HTMLElement | undefined;
	let destroyed = false;
	let pendingRoot: HTMLElement | undefined;
	const { annotation, selection, rect } = parsePdfSubpath(options.subpath);

	const ensure = (root: HTMLElement, attempt = 0): void => {
		if (destroyed || controller || !root.isConnected) return;
		controller = createPdfPreviewController(root, options.subpath, {
			autoReadable: options.autoReadable(),
			minReadablePx: minReadablePreviewPx(root.ownerDocument, options.sourceEl),
			noteXHeightRatio: noteXHeightRatio(root.ownerDocument, options.sourceEl),
		});
		if (controller) {
			header = createPreviewPathHeader(root, options.path, headerOptions(options)).header;
			void controller.start();
			return;
		}
		if (attempt < 150) setTimeoutIn(options.win, () => ensure(root, attempt + 1), 16);
		else {
			root.classList.remove("commons-pdf-preview-pending");
			if (options.unifiedChrome && !header) header = createPreviewPathHeader(root, options.path, headerOptions(options)).header;
		}
	};

	return {
		enhance(root) {
			if (destroyed || pendingRoot === root) return;
			pendingRoot = root;
			if (!hasViewerBridge(root)) {
				// Stock Obsidian has no viewer bridge: never hide the native
				// preview waiting for a controller that cannot exist.
				if (options.unifiedChrome && !header) header = createPreviewPathHeader(root, options.path, headerOptions(options)).header;
				return;
			}
			if (annotation || selection || rect) preparePdfPreview(root);
			ensure(root);
		},
		controls(root) {
			ensure(root);
			return {
				zoom: (action) => {
					if (!controller) ensure(root);
					return controller?.zoom(action) ?? null;
				},
				pan: (direction) => controller?.pan(direction) ?? false,
			};
		},
		destroy() {
			destroyed = true;
			header?.remove();
			pendingRoot?.classList.remove("commons-pdf-preview-pending");
			controller?.destroy();
			controller = null;
		},
	};
}

/** Open a PDF link at its subpath, reusing the same destination semantics as keyboard peek. */
export function openPdfLink(
	app: App,
	file: TFile,
	subpath: string,
	win: Window,
	options: { newLeaf: boolean; preferredLeaf?: WorkspaceLeaf | null },
): Promise<void> {
	return openFileInLeaf(app, file, {
		preferredWindow: win,
		...(options.newLeaf
			? { reuseExisting: false }
			: {
				reuseExisting: false,
				...(options.preferredLeaf ? { preferredLeaf: options.preferredLeaf } : {}),
			}),
		...(subpath ? { eState: { subpath } } : {}),
	}).then(() => undefined);
}
