import type { App, WorkspaceLeaf } from "obsidian";
import { ownerWindow, setTimeoutIn } from "commons/windows";
import {
	isPdfView,
	parsePdfSubpath,
	patchLeafSetEphemeralState,
	resolvePdfViewerForView,
	scrollToPdfRect,
	scrollToPdfStart,
} from "commons/pdf";

function pdfPlusPresent(leaf: WorkspaceLeaf): boolean {
	try {
		const view = leaf.view as unknown as { containerEl?: HTMLElement; contentEl?: HTMLElement } | undefined;
		const win = ownerWindow(view?.containerEl ?? view?.contentEl);
		const bridge: unknown = win ? Reflect.get(win, 'pdfPlus') : undefined;
		if (!bridge || typeof bridge !== 'object') return false;
		const lib: unknown = Reflect.get(bridge, 'lib');
		return Boolean(lib);
	} catch {
		return false;
	}
}

/**
 * Stock Obsidian natively honors `page`, `selection`, `annotation` and `offset`
 * in a PDF link subpath. PDF++ extends it with `rect`. This hook applies the
 * one subpath stock Obsidian ignores: after the leaf consumes its ephemeral
 * state, scroll the viewer so the requested rectangle is in view. PDF++
 * handles everything itself when installed.
 */
export function installPdfSubpathNavigation(app: App): () => void {
	const pending = new Map<WorkspaceLeaf, () => void>();
	let disposed = false;
	const handle = (leaf: WorkspaceLeaf, subpath: string): void => {
		pending.get(leaf)?.();
		if (disposed) return;
		const view = leaf.view;
		if (!isPdfView(view) || pdfPlusPresent(leaf)) return;
		const parsed = parsePdfSubpath(subpath);
		const searchOnly = !!parsed.search && !parsed.page && !parsed.rect && !parsed.selection && !parsed.annotation && !parsed.offset;
		if (!parsed.rect && !searchOnly) return;
		const target = view as unknown as { contentEl?: HTMLElement; file?: unknown };
		const win = ownerWindow(view.containerEl ?? target.contentEl);
		if (!win) return;
		const owner = win;
		let file = target.file;
		let cancelTimer: (() => void) | null = null;
		let attempts = 0;
		let cancelled = false;
		const cancel = (): void => {
			if (cancelled) return;
			cancelled = true;
			cancelTimer?.();
			cancelTimer = null;
			if (pending.get(leaf) === cancel) pending.delete(leaf);
		};
		function schedule(delay: number): void {
			try {
				cancelTimer = setTimeoutIn(owner, tick, delay);
			} catch {
				cancel();
			}
		}
		function tick(): void {
			cancelTimer = null;
			if (cancelled) return;
			const currentFile = target.file;
			if (disposed || leaf.view !== view || !isPdfView(view) ||
				(file != null && currentFile !== file) || pdfPlusPresent(leaf)) {
				cancel();
				return;
			}
			file ??= currentFile;
			let scrolled = false;
			try {
				const resolved = resolvePdfViewerForView(view);
				scrolled = !!resolved && (searchOnly ? scrollToPdfStart(resolved) : scrollToPdfRect(resolved, subpath, { fit: true, outline: true }));
			} catch {
				scrolled = false;
			}
			if (scrolled || ++attempts >= 120) {
				cancel();
				return;
			}
			schedule(50);
		}
		pending.set(leaf, cancel);
		schedule(0);
	};
	let disposeHook: (() => void) | null = null;
	const tryInstall = (): void => {
		if (disposed || disposeHook) return;
		disposeHook = patchLeafSetEphemeralState(app, handle);
	};
	tryInstall();
	const layoutRef = app.workspace.on("layout-change", tryInstall);
	app.workspace.onLayoutReady(tryInstall);
	return () => {
		if (disposed) return;
		disposed = true;
		disposeHook?.();
		app.workspace.offref(layoutRef);
		for (const cancel of pending.values()) cancel();
	};
}
