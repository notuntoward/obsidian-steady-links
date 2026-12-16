import type { App } from "obsidian";
import { applyPdfRectEmbed, patchPdfEmbedFactory, type PdfRectEmbedHost } from "commons/pdf";

/**
 * Stock Obsidian renders `![[file.pdf#page=N&rect=…&width=…]]` as a full page.
 * PDF++ crops such embeds itself; when it is absent, crop each new PDF embed
 * whose subpath has a `rect` to that region, as the PDF++ syntax describes.
 */
export function installPdfRectEmbeds(app: App): () => void {
	const cancels = new Set<() => void>();
	const restore = patchPdfEmbedFactory(app, (component) => {
		const host = component as PdfRectEmbedHost;
		if (!host?.containerEl || !host.subpath) return;
		cancels.add(applyPdfRectEmbed(host));
	});
	return () => {
		restore?.();
		for (const cancel of cancels) cancel();
		cancels.clear();
	};
}
