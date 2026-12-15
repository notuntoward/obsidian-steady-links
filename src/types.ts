import { TFile } from "obsidian";

/**
 * Represents a link (WikiLink or Markdown) with its meta-information.
 */
export interface LinkInfo {
	/** Display text of the link */
	text: string;
	/** Destination (file path, URL, heading reference, etc.) */
	destination: string;
	/** Whether this is a WikiLink ([[...]]) vs Markdown link ([...](...)) */
	isWiki: boolean;
	/** Whether this is an embed (![[...]]) vs regular link */
	isEmbed: boolean;
}

/**
 * Represents a suggestion item presented to the user during autocompletion.
 * Covers files, headings, block references, and note aliases.
 */
export interface SuggestionItem {
	type: "file" | "heading" | "block" | "alias";
	file?: TFile;
	heading?: string;
	level?: number;
	blockId?: string | null;
	blockText?: string;
	position?: {
		start: { line: number; col?: number; offset?: number };
		end: { line: number; col?: number; offset?: number };
	}; // Position from cache
	basename?: string;
	path?: string;
	name?: string;
	extension?: string;
	displayPath?: string; // Path to display in suggestions (without filename)
	alias?: string; // Note alias for completion
}

/**
 * Plugin settings - controls link behavior in live preview.
 */
export interface PluginSettings {
	/**
	 * When enabled, links remain collapsed as they are navigated through,
	 * showing only display text. Disabled by default for compatibility.
	 */
	keepLinksSteady: boolean;
	/**
	 * When enabled, adds a "Copy link to current note" item to the tab
	 * right-click menu.
	 */
	copyLinkToCurrentNoteInTabMenu: boolean;
	/**
	 * Allow commands and menus to create absolute file links for files opened
	 * outside the vault. Disabled by default for privacy and portability.
	 */
	allowExternalFileLinks: boolean;
	/**
	 * When enabled (and keepLinksSteady is also enabled), heading and block
	 * references without an alias (e.g. [[Note#Heading]], [[Note#^block-id]])
	 * hide the note path and "#"/"#^" marker, showing only the heading text
	 * or block ID — and keep showing only that, even with the cursor on the
	 * link. Off by default because stock Obsidian does not shorten these
	 * links itself. Useful for parity with third-party plugins (e.g. "Short
	 * Links") that shorten link display text only while the cursor is off
	 * the link, which otherwise makes the link visually change when the
	 * cursor enters it.
	 */
	shortenHeadingLinks: boolean;
	/**
	 * When enabled (and keepLinksSteady is also enabled), plain file links
	 * without an alias and without a heading/block reference (e.g.
	 * [[folder/Note]]) hide the parent folder path, showing only the
	 * filename — and keep showing only that, even with the cursor on the
	 * link. Off by default because stock Obsidian does not shorten these
	 * links itself. Independent of shortenHeadingLinks: this only affects
	 * plain file links, not heading/block references. Useful for parity
	 * with third-party plugins (e.g. "Short Links") that shorten link
	 * display text only while the cursor is off the link, which otherwise
	 * makes the link visually change when the cursor enters it.
	 */
	shortenFileLinks: boolean;
	/**
	 * When enabled, holding Mod (Ctrl/Cmd) with the cursor on an internal
	 * Markdown link peeks the target note; releasing closes the preview.
	 * Enabled by default; turn off to disable the keyboard preview entirely.
	 */
	keyboardPeek: boolean;
	/** Zoom a PDF highlight preview to a readable size and outline its target. On by default. */
	readablePreviewZoom: boolean;
	/**
	 * Preview a rectangle PDF link as the native viewer with the region
	 * outlined instead of PDF++'s cropped image, and add the shared preview
	 * chrome when no PDF++ bridge exists. On by default; set to `false` in
	 * data.json to keep the previous behavior. Not shown in settings.
	 */
	unifiedPdfPreview?: boolean;
}
