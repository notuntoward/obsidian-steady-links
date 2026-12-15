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
}

export function createPdfPreviewEnhancer(options: PdfPreviewEnhancerOptions): PdfPreviewEnhancer {
	let controller: PdfPreviewController | null = null;
	let header: HTMLElement | undefined;
	let destroyed = false;
	let pendingRoot: HTMLElement | undefined;
	const { annotation, selection } = parsePdfSubpath(options.subpath);

	const ensure = (root: HTMLElement, attempt = 0): void => {
		if (destroyed || controller || !root.isConnected) return;
		controller = createPdfPreviewController(root, options.subpath, {
			autoReadable: options.autoReadable(),
			minReadablePx: minReadablePreviewPx(root.ownerDocument, options.sourceEl),
			noteXHeightRatio: noteXHeightRatio(root.ownerDocument, options.sourceEl),
		});
		if (controller) {
			header = createPreviewPathHeader(root, options.path).header;
			void controller.start();
			return;
		}
		if (attempt < 150) setTimeoutIn(options.win, () => ensure(root, attempt + 1), 16);
		else root.classList.remove("commons-pdf-preview-pending");
	};

	return {
		enhance(root) {
			if (destroyed || pendingRoot === root) return;
			pendingRoot = root;
			if (annotation || selection) preparePdfPreview(root);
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
