import { Notice, type Plugin } from "obsidian";
import { registerPdfFeatureOwner } from "commons/pdf";
import {
	createMarkdownPeekProvider,
	createPdfPeekProvider,
	createVaultResolver,
	registerKeyboardPeekProvider,
	type MarkdownPeekProviderOptions,
} from "commons/keyboard-peek";

export {
	createMarkdownPeekProvider,
	createPdfPeekProvider,
	createVaultResolver,
	detectMarkdownLink,
	isExternalDestination,
	pdfHoverLinktext,
} from "commons/keyboard-peek";
export type { DetectedMarkdownLink, MarkdownPeekProviderOptions, MarkdownTargetResolver } from "commons/keyboard-peek";

/** Register independent Markdown and PDF providers using Steady Links settings. */
export function registerKeyboardPreview(plugin: Plugin): void {
	const host = plugin as Plugin & { settings?: { keyboardPeek?: boolean; readablePreviewZoom?: boolean; unifiedPdfPreview?: boolean } };
	const options: MarkdownPeekProviderOptions = {
		resolve: createVaultResolver(plugin.app),
		isEnabled: () => host.settings?.keyboardPeek !== false,
		readableZoom: () => host.settings?.readablePreviewZoom !== false,
		unifiedPreview: () => host.settings?.unifiedPdfPreview !== false,
		onOpenError: (error) => { new Notice("Steady Links could not open the PDF preview target: " + String(error)); },
	};
	const markdown = registerKeyboardPeekProvider(plugin.app, createMarkdownPeekProvider(options));
	plugin.register(() => markdown.unregister());
	plugin.register(registerPdfFeatureOwner(plugin.app, "keyboard", 0, () => {
		const pdf = registerKeyboardPeekProvider(plugin.app, createPdfPeekProvider(options), { delayMs: 150 });
		return () => pdf.unregister();
	}));
}
