import { MarkdownView, Notice, Platform, TFile, parseLinktext, type App, type Events, type HoverParent, type Plugin, type WorkspaceLeaf } from "obsidian";
import {
	cancelPendingKeyboardPeek,
	createHoverPopoverSession,
	type KeepAlivePopover,
	type PreviewSession,
} from "commons/keyboard-peek";
import { parsePdfSubpath } from "commons/pdf";
import { setTimeoutIn } from "commons/windows";
import { createPdfPreviewEnhancer, openPdfLink, type PdfPreviewEnhancer } from "./pdfPreview";

interface HoverLinkEvent {
	event?: MouseEvent;
	linktext?: string;
	sourcePath?: string;
	targetEl?: HTMLElement;
	hoverParent?: HoverParent;
}

const attachments = new WeakMap<HTMLElement, { key: string; enhancer: PdfPreviewEnhancer }>();

/**
 * Enhances PDF link hovers in reading view. Keyboard peeks own source-mode
 * hovers; this path attaches the same PDF controller and, on Mod+Enter, wraps
 * Obsidian's native popover in the same pin/zoom session. It shares the
 * enhancer and destination logic with the keyboard peek so the two cannot
 * drift.
 */
export function registerReadingPdfPreview(plugin: Plugin): void {
	const host = plugin as Plugin & { settings?: { readablePreviewZoom?: boolean; unifiedPdfPreview?: boolean } };
	const events: Events = plugin.app.workspace;
	plugin.registerEvent(events.on("hover-link", (data: unknown) => {
		if (host.settings?.readablePreviewZoom === false) return;
		if (!data || typeof data !== "object") return;
		const event = data as HoverLinkEvent;
		if (!event.linktext || !event.targetEl?.ownerDocument || !event.hoverParent) return;
		// Source/live-preview links belong to the keyboard-peek provider. This
		// path covers reading view, where PDF++/Page preview opens the hover
		// itself and there is no caret to peek from.
		const parsed = parseLinktext(event.linktext);
		if (event.targetEl.closest(".cm-editor") && (!event.event?.isTrusted || !parsePdfSubpath(parsed.subpath).rect)) return;
		const file = plugin.app.metadataCache.getFirstLinkpathDest(parsed.path, event.sourcePath ?? "");
		if (!(file instanceof TFile) || file.extension.toLowerCase() !== "pdf") return;
		const win = event.targetEl.ownerDocument.defaultView;
		if (!win) return;
		if (event.event?.isTrusted && parsePdfSubpath(parsed.subpath).rect) cancelPendingKeyboardPeek(plugin.app, win);
		const active = plugin.app.workspace.getActiveViewOfType(MarkdownView);
		const preferredLeaf = active?.containerEl.contains(event.targetEl) ? active.leaf : undefined;

		let attempt = 0;
		const poll = (): void => {
			const popover = (event.hoverParent as unknown as { hoverPopover?: KeepAlivePopover | null }).hoverPopover;
			if (!popover?.hoverEl?.isConnected) {
				if (attempt++ < 25) setTimeoutIn(win, poll, 100);
				return;
			}
			attach(
				plugin.app,
				popover,
				file,
				parsed.subpath,
				event.targetEl!,
				preferredLeaf,
				() => host.settings?.readablePreviewZoom !== false,
				host.settings?.unifiedPdfPreview !== false,
			);
		};
		poll();
	}));
}

function attach(
	app: App,
	popover: KeepAlivePopover,
	file: TFile,
	subpath: string,
	targetEl: HTMLElement,
	preferredLeaf: WorkspaceLeaf | undefined,
	autoReadable: () => boolean,
	unifiedChrome = true,
): void {
	const root = popover.hoverEl;
	const key = `${file.path}#${subpath}`;
	const existing = attachments.get(root);
	if (existing?.key === key) {
		existing.enhancer.enhance(root);
		return;
	}
	existing?.enhancer.destroy();
	const win = root.ownerDocument.defaultView;
	if (!win) return;
	const ownerWindow: Window = win;
	const enhancer = createPdfPreviewEnhancer({
		path: file.path,
		subpath,
		sourceEl: targetEl,
		win,
		autoReadable,
		unifiedChrome,
		open: () => openPdfLink(app, file, subpath, ownerWindow, { newLeaf: true, preferredLeaf }),
		onOpenError: (error: unknown) => {
			new Notice("Steady Links could not open the PDF preview target: " + String(error));
		},
	});
	root.setAttribute("data-commons-pdf-preview", key);
	attachments.set(root, { key, enhancer });
	enhancer.enhance(root);

	let session: PreviewSession | null = null;
	let cleaned = false;
	const handle = {
		getElement: () => (popover.hoverEl.isConnected ? popover.hoverEl : null),
		hide: () => {
			try {
				popover.setIsFocused?.(false);
				(popover as unknown as { hide?: () => void }).hide?.();
			} catch {
				// Obsidian may have already hidden it.
			}
		},
	};
	const observer = new (ownerWindow as Window & typeof globalThis).MutationObserver(() => {
		if (!popover.hoverEl.isConnected) cleanup();
	});
	observer.observe(ownerWindow.document.body, { childList: true, subtree: true });

	function cleanup(): void {
		if (cleaned) return;
		cleaned = true;
		observer.disconnect();
		ownerWindow.document.removeEventListener("keydown", onKey, true);
		enhancer.destroy();
		if (attachments.get(root)?.enhancer === enhancer) attachments.delete(root);
		root.removeAttribute("data-commons-pdf-preview");
	}

	function onKey(event: KeyboardEvent): void {
		if (!popover.hoverEl.isConnected) {
			cleanup();
			return;
		}
		if (event.key !== "Enter" || event.altKey || event.shiftKey) return;
		const mod = Platform.isMacOS ? event.metaKey : event.ctrlKey;
		const other = Platform.isMacOS ? event.ctrlKey : event.metaKey;
		if (!mod || other) return;
		if (session) return;
		event.preventDefault();
		event.stopPropagation();
		event.stopImmediatePropagation();
		session = createHoverPopoverSession({
			app,
			owner: ownerWindow,
			popover: handle,
			origin: targetEl,
			surface: (popoverEl) => popoverEl.querySelector<HTMLElement>(".pdf-viewer-container") ?? undefined,
			controls: (popoverEl) => enhancer.controls(popoverEl),
			openTarget: (newLeaf) => openPdfLink(app, file, subpath, ownerWindow, { newLeaf, preferredLeaf }).then(() => undefined),
			onClose: () => {
				enhancer.destroy();
				cleanup();
			},
		});
		ownerWindow.document.removeEventListener("keydown", onKey, true);
		try {
			popover.setIsFocused?.(true);
		} catch {
			// Pinning still works when the host popover has no focus hook.
		}
		if (!session.pin()) session.close();
	}

	ownerWindow.document.addEventListener("keydown", onKey, true);
}
