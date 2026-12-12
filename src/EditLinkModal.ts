import { ownerWindow, readClipboardIn } from "commons/windows";
import { applyModalAppearance } from "commons/modal";
import { App, Modal, Setting, TextComponent, TextAreaComponent, ButtonComponent, ToggleComponent, MarkdownView, setIcon } from "obsidian";
import { LinkInfo } from "./types";
import { FileSuggest } from "./FileSuggest";
import {
	wikiToMarkdown,
	markdownToWiki,
	parseClipboardLink,
	validateLinkDestination,
	normalizeUrl,
	isUrl,
	bareDomainNoteTargetFromUrl,
} from "./utils";
import {
	parseClipboardFlags,
	isTextProvisional,
	determineInitialFocus,
	handleDestChange,
	computeConversionNotice,
	validateSubmission,
	determineInitialLinkType,
} from "./modalLogic";

export class EditLinkModal extends Modal {
	link: LinkInfo;
	onSubmit: (result: LinkInfo) => void;
	onCancel?: () => void;
	shouldSelectText: boolean;
	conversionNotice: string | null;
	isWiki: boolean;
	wasUrl: boolean;
	isNewLink: boolean;
	private shouldPopulateFromClipboard: boolean;
	private skipDestinationAfterSuggestion = false;
	clipboardUsedText: boolean;
	clipboardUsedDest: boolean;
	conversionNoticeEl!: HTMLElement | null;
	textModifiedByUser: boolean = false;
	private aliasNoticeEl: HTMLElement | null = null;

	textInput!: TextAreaComponent;
	destInput!: TextComponent;
	private textExpandButton!: HTMLButtonElement;
	private textLineBreakNotice!: HTMLElement;
	private textExpanded = false;
	fileSuggest!: FileSuggest;
	typeSetting!: Setting;
	/** Segmented-control button for Wikilink */
	wikiBtnEl!: HTMLButtonElement;
	/** Segmented-control button for Markdown */
	mdBtnEl!: HTMLButtonElement;
	embedToggle!: ToggleComponent;
	applyBtn!: ButtonComponent;
	warningsContainer!: HTMLElement;

	/**
	 * Track event listeners for explicit cleanup on close.
	 * Array of tuples: [element, event type, handler function, useCapture?]
	 */
	private eventListeners: Array<[HTMLElement, string, EventListener, boolean?]> = [];

	constructor(
		app: App,
		link: LinkInfo,
		onSubmit: (result: LinkInfo) => void,
		shouldSelectText?: boolean,
		conversionNotice?: string | null,
		isNewLink?: boolean,
		onCancel?: () => void,
		shouldPopulateFromClipboard?: boolean
	) {
		super(app);
		this.link = link;
		this.onSubmit = onSubmit;
		this.onCancel = onCancel;
		this.shouldSelectText = shouldSelectText || false;
		this.conversionNotice = conversionNotice || null;
		this.isWiki = false;
		this.wasUrl = false;
		this.isNewLink = isNewLink || false;
		// A prefilled new link can still opt out of the usual clipboard convenience.
		this.shouldPopulateFromClipboard = shouldPopulateFromClipboard ?? this.isNewLink;
		this.conversionNoticeEl = null;

		// Parse the conversion notice to determine what was used from clipboard
		const flags = parseClipboardFlags(conversionNotice);
		this.clipboardUsedText = flags.clipboardUsedText;
		this.clipboardUsedDest = flags.clipboardUsedDest;
	}

	private compactSetting(s: Setting) {
		s.settingEl.addClass("commons-modal-compact-setting");
	}

	/**
	 * Return true if a wikilink destination resolves to an existing note in the
	 * vault. Strips any `#heading`/`^block` and `|alias` suffix before resolving,
	 * since those are not part of the link target path.
	 */
	private destResolvesToNote(destination: string): boolean {
		if (!destination) return false;
		const linkpath = destination.split("|")[0].split("#")[0].trim();
		if (!linkpath) return false;

		const sourcePath = this.app.workspace.getActiveFile()?.path ?? "";
		try {
			return (
				this.app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath) !== null
			);
		} catch {
			return false;
		}
	}

	onOpen() {
		const { contentEl, modalEl, containerEl } = this;
		contentEl.empty();
		containerEl.addClass("steady-links-edit-modal-container");
		modalEl.addClass("steady-links-edit-modal-shell");
		contentEl.addClass("steady-links-edit-modal");
		this.titleEl.textContent = "Edit Link";
		applyModalAppearance(this, { size: "compact", buttonFocus: true });

		// Determine initial link type. A wikilink whose destination is
		// bare-domain-shaped (e.g. my.project.notes) but resolves to an existing
		// note must stay a wikilink rather than being promoted to a URL.
		const destResolvesToNote =
			this.link.isWiki && this.destResolvesToNote(this.link.destination);
		const initialState = determineInitialLinkType(
			this.link.destination,
			this.link.isWiki,
			destResolvesToNote
		);
		this.isWiki = initialState.isWiki;
		this.wasUrl = initialState.wasUrl;

		// If this was a wikilink whose destination only *looks* like a URL and
		// there is no matching note to link to, we are converting it to a web
		// link. Surface that with a conversion notice in the same style used for
		// bare URLs like www.nytimes.com.
		if (
			!this.isNewLink &&
			this.link.isWiki &&
			!destResolvesToNote &&
			isUrl(this.link.destination) &&
			!this.conversionNotice
		) {
			const original = this.link.destination.trim();
			const normalized = normalizeUrl(original);
			this.conversionNotice =
				original !== normalized
					? `URL converted: ${original} → ${normalized}`
					: `Converting to web link: ${original}`;
		}

		// Link Text
		const textSetting = new Setting(contentEl).setName("Link Text");
		textSetting.settingEl.addClass("steady-links-text-setting");
		textSetting.then((setting) => {
			const wrapper = setting.controlEl.createDiv({ cls: "steady-links-text-wrapper" });
			const text = new TextAreaComponent(wrapper);
			this.textInput = text;
			text.setValue(this.link.text);
			text.inputEl.addClass("steady-links-full-input");
			text.inputEl.addClass("steady-links-link-text");
			text.inputEl.setAttribute("aria-label", "Link Text");
			text.inputEl.rows = 1;
			this.textExpandButton = wrapper.createEl("button", {
				cls: "clickable-icon steady-links-text-expand",
			});
			this.textExpandButton.type = "button";
			this.textLineBreakNotice = setting.controlEl.createDiv({
				cls: "steady-links-text-line-break-notice",
				text: "Line breaks will become spaces on Apply",
			});
			this.textLineBreakNotice.setAttribute("role", "status");
			const expandHandler = () => {
				const expanding = !this.textExpanded;
				this.setTextExpanded(expanding);
				if (expanding) {
					text.inputEl.focus();
					// Clicking the expand button is an explicit request for more
					// editing space, not for replacing the text. The modal opens
					// with the whole link text selected, so that selection would
					// make the first typed character delete the text. Replace it
					// with a caret at the start; an explicit partial selection
					// made by the user is left untouched.
					this.clearFullTextSelection();
				}
			};
			this.textExpandButton.addEventListener("click", expandHandler);
			this.eventListeners.push([this.textExpandButton, "click", expandHandler]);
			this.setTextExpanded(/[\r\n]/.test(text.getValue()));
			this.updateTextLineBreakNotice();
			const textInputHandler = () => {
				this.textModifiedByUser = true;
				this.updateTextLineBreakNotice();
				this.clearAliasNotice();
				this.clearValidationErrors();
				this.updateUIState();
				this.updateConversionNotice();
			};
			text.inputEl.addEventListener("input", textInputHandler);
			this.eventListeners.push([text.inputEl, "input", textInputHandler]);
			const textBlurHandler = () => {
				this.skipDestinationAfterSuggestion = false;
			};
			text.inputEl.addEventListener("blur", textBlurHandler);
			this.eventListeners.push([text.inputEl, "blur", textBlurHandler]);
		});
		this.compactSetting(textSetting);

		// Destination
		const destSetting = new Setting(contentEl).setName("Destination");

		destSetting.addText((text) => {
			this.destInput = text;
			text.setValue(this.link.destination);
			text.inputEl.addClass("steady-links-full-input");

			this.fileSuggest = new FileSuggest(this.app, text.inputEl, this);

			const destInputHandler = () => {
				this.handleDestInput();
				this.updateConversionNotice();
			};
			text.inputEl.addEventListener("input", destInputHandler);
			this.eventListeners.push([text.inputEl, "input", destInputHandler]);
		});
		this.compactSetting(destSetting);

		// Warnings container
		this.warningsContainer = contentEl.createDiv({ cls: "link-warnings-container" });

		// Conversion notice
		if (this.conversionNotice) {
			this.conversionNoticeEl = this.warningsContainer.createDiv({
				cls: "link-conversion-notice",
				text: this.conversionNotice,
			});
		}

		// Link Type — segmented control (Wikilink | Markdown)
		this.typeSetting = new Setting(contentEl).setName("Link Type");
		this.typeSetting.then((s) => {
			const seg = s.controlEl.createDiv({ cls: "seg-control" });

			this.wikiBtnEl = seg.createEl("button", {
				text: "Wikilink",
				cls: "seg-btn",
			});
			this.wikiBtnEl.setAttribute("tabindex", "0");
			this.wikiBtnEl.setAttribute("type", "button");

			this.mdBtnEl = seg.createEl("button", {
				text: "Markdown",
				cls: "seg-btn",
			});
			this.mdBtnEl.setAttribute("tabindex", "-1");
			this.mdBtnEl.setAttribute("type", "button");

			// Shared activation handler — converts dest when type changes
			const activate = (wiki: boolean) => {
				if (wiki === this.isWiki) return;
				const dest = this.destInput.getValue();
				if (wiki) {
					const converted = markdownToWiki(dest);
					if (converted !== null && converted !== dest) {
						this.destInput.setValue(converted);
					} else if (converted === null) {
						// markdownToWiki refuses web URLs. If this is a host-only
						// bare-domain URL that was auto-promoted from a note name
						// (e.g. https://community.cloud.databricks.com), strip the
						// scheme so it becomes a usable wikilink note target.
						const noteTarget = bareDomainNoteTargetFromUrl(dest);
						if (noteTarget !== null && noteTarget !== dest) {
							this.destInput.setValue(noteTarget);
						}
					}
				} else {
					const converted = wikiToMarkdown(dest);
					if (converted !== dest) {
						this.destInput.setValue(converted);
					}
				}
				this.isWiki = wiki;
				// The open-time "URL converted" notice describes the initial
				// auto-conversion only. Once the user manually toggles the link
				// type, that message no longer reflects the destination (e.g. it
				// would claim an https:// conversion after we've stripped the
				// scheme for a wikilink), so clear it.
				this.clearConversionNotice();
				this.updateUIState();
				// Roving tabindex: active button is the tab stop
				this.wikiBtnEl.setAttribute("tabindex", wiki ? "0" : "-1");
				this.mdBtnEl.setAttribute("tabindex", wiki ? "-1" : "0");
			};

			const wikiClickHandler = () => activate(true);
			const mdClickHandler = () => activate(false);
			this.wikiBtnEl.addEventListener("click", wikiClickHandler);
			this.mdBtnEl.addEventListener("click", mdClickHandler);
			this.eventListeners.push([this.wikiBtnEl, "click", wikiClickHandler]);
			this.eventListeners.push([this.mdBtnEl, "click", mdClickHandler]);

			// Keyboard behaviour for each button:
			//   Space      — cycle to the other type (mirrors embed toggle behaviour)
			//   Enter      — submit the modal (let it propagate to the modal handler)
			//   Escape     — cancel the modal (let it propagate to the modal handler)
			//   Left/Right — move focus to the other button and activate it
			const makeKeyHandler = (wiki: boolean) => (e: KeyboardEvent) => {
				if (e.key === " " || e.key === "Spacebar") {
					// Space cycles to the OTHER type
					e.preventDefault();
					activate(!wiki);
					// Move focus to the newly active button
					(!wiki ? this.wikiBtnEl : this.mdBtnEl).focus();
				} else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
					e.preventDefault();
					activate(!wiki);
					(!wiki ? this.wikiBtnEl : this.mdBtnEl).focus();
				}
				// Enter and Escape are not handled here — they bubble up to the
				// modal-level keydown handler which submits or cancels.
			};
			const wikiKeyHandler = makeKeyHandler(true);
			const mdKeyHandler = makeKeyHandler(false);
			this.wikiBtnEl.addEventListener("keydown", wikiKeyHandler);
			this.mdBtnEl.addEventListener("keydown", mdKeyHandler);
			this.eventListeners.push([this.wikiBtnEl, "keydown", wikiKeyHandler]);
			this.eventListeners.push([this.mdBtnEl, "keydown", mdKeyHandler]);
		});

		// Embed checkbox
		const embedSetting = new Setting(contentEl)
			.setName("Embed content")
			.setDesc(this.link.isEmbed ? "Link contents shown in note" : "Link shown in note")
			.addToggle((toggle) => {
				this.embedToggle = toggle;
				toggle.setValue(this.link.isEmbed || false);

				toggle.onChange((value) => {
					embedSetting.setDesc(
						value ? "Link contents shown in note" : "Link shown in note"
					);
					this.updateUIState(); // Update warnings when embed state changes
				});

				toggle.toggleEl.setAttribute("tabindex", "0");
				const embedToggleKeydownHandler = (e: KeyboardEvent) => {
					// Toggle with Space; let Enter submit the modal without toggling the embed state.
					// We use capture: true so this handler runs before Obsidian's built-in
					// ToggleComponent keydown handler on toggleEl, preventing double-toggle on Space
					// and accidental toggle on Enter.
					if (e.key === " " || e.key === "Spacebar") {
						e.preventDefault();
						e.stopImmediatePropagation();
						const currentValue = toggle.getValue();
						toggle.setValue(!currentValue);
						embedSetting.setDesc(
							!currentValue ? "Link contents shown in note" : "Link shown in note"
						);
						this.updateUIState(); // Update warnings when embed state changes
					} else if (e.key === "Enter") {
						e.preventDefault();
						e.stopImmediatePropagation();
						this.submit();
					}
				};
				toggle.toggleEl.addEventListener(
					"keydown",
					embedToggleKeydownHandler,
					true
				);
				this.eventListeners.push([
					toggle.toggleEl,
					"keydown",
					embedToggleKeydownHandler,
					true,
				]);
			});
		embedSetting.settingEl.addClass("link-embed-checkbox");
		this.compactSetting(this.typeSetting);
		this.compactSetting(embedSetting);

		// Apply button
		const applyRowSetting = new Setting(contentEl).addButton((btn) => {
			this.applyBtn = btn;
			btn.setButtonText("Apply")
				.setCta()
				.onClick(() => {
					this.submit();
				});
		});
		applyRowSetting.settingEl.addClass("commons-modal-compact-actions");

		// Key handling
		const modalKeydownHandler = (e: KeyboardEvent) => {
			// TAB: accept suggestion if open, otherwise cycle focus
			if (e.key === "Tab") {
				const doc = this.contentEl.ownerDocument;
				// If on dest and suggester open, let suggester handle Tab completion (don't cycle focus)
				if (doc.activeElement === this.destInput.inputEl) {
					const isOpen = this.fileSuggest.isSuggestOpen;
					if (isOpen) {
						return; // Let the suggest scope handler process Tab completion
					}
				}

				// Normal tab cycling when no suggestion is open
				e.preventDefault();
				const focusable = this.getFocusableElements();
				const active = doc.activeElement as HTMLElement;
				let index = focusable.indexOf(active);
				if (index === -1) index = 0;
				if (!e.shiftKey && active === this.textInput.inputEl && this.skipDestinationAfterSuggestion) {
					const destIndex = focusable.indexOf(this.destInput.inputEl);
					if (destIndex !== -1) index = destIndex;
					this.skipDestinationAfterSuggestion = false;
				}

				const forward = !e.shiftKey;
				const step = forward ? 1 : -1;
				const nextIndex = (index + step + focusable.length) % focusable.length;
				const nextElement = focusable[nextIndex];
				nextElement.focus();

				// Select text when focusing on text inputs
				if (
					nextElement === this.textInput.inputEl ||
					nextElement === this.destInput.inputEl
				) {
					(nextElement as HTMLInputElement).select();
				}

				return;
			}

			// Enter
			if (e.key === "Enter") {
				if (e.isComposing) return;
				const isOpen = this.fileSuggest.isSuggestOpen;
				if (isOpen) return; // let suggester handle Enter

				if (e.target === this.textExpandButton) {
					e.preventDefault();
					this.textExpandButton.click();
					return;
				}
				if (e.target === this.textInput.inputEl && this.textExpanded && e.shiftKey) return;
				e.preventDefault();
				this.submit();
				return;
			}

			// Escape
			if (e.key === "Escape") {
				const isOpen = this.fileSuggest.isSuggestOpen;
				if (isOpen) {
					this.fileSuggest.close();
					return;
				}
				if (this.onCancel) {
					this.onCancel();
				}
				this.close();
			}
		};
		this.modalEl.addEventListener("keydown", modalKeydownHandler);
		this.eventListeners.push([this.modalEl, "keydown", modalKeydownHandler]);

		this.updateUIState();
		// Clipboard auto-fill is only a convenience for links that have not
		// already been prefilled. For existing links the text/destination/type are
		// populated from the document, and populateFromClipboard() would otherwise
		// asynchronously overwrite this.isWiki based on whatever happens to be in
		// the clipboard. Callers can also opt out for prefilled new links.
		if (this.shouldPopulateFromClipboard) {
			void this.populateFromClipboard();
		}
		this.setInitialFocus();
	}

	getFocusableElements(): HTMLElement[] {
		// For the segmented control use a roving tabindex: only the active button
		// is a tab stop; Left/Right arrows move within the group.
		const activeTypeBtn = this.isWiki ? this.wikiBtnEl : this.mdBtnEl;
		return [
			this.textInput.inputEl,
			this.textExpandButton,
			this.destInput.inputEl,
			activeTypeBtn,
			this.embedToggle.toggleEl,
			this.applyBtn.buttonEl,
		].filter((el) => el && el.offsetParent !== null);
	}

	private setTextExpanded(expanded: boolean): void {
		this.textExpanded = expanded;
		this.textInput.inputEl.classList.toggle("is-expanded", expanded);
		this.textInput.inputEl.closest(".steady-links-text-setting")?.classList.toggle("is-expanded", expanded);
		this.textInput.inputEl.wrap = expanded ? "soft" : "off";
		this.textExpandButton.setAttribute("aria-expanded", String(expanded));
		const label = expanded ? "Collapse link text" : "Expand link text";
		this.textExpandButton.setAttribute("aria-label", label);
		this.textExpandButton.setAttribute("title", label);
		setIcon(this.textExpandButton, expanded ? "minimize-2" : "maximize-2");
	}

	/**
	 * The modal opens with the whole link text selected. When the user asks
	 * for the full-size editor, that selection must not survive: the first
	 * typed character would replace the whole text. Replace a full-text
	 * selection with a caret at the start; a partial selection the user made
	 * deliberately is preserved.
	 */
	private clearFullTextSelection(): void {
		const el = this.textInput.inputEl;
		const length = el.value.length;
		const isFullSelection =
			el.selectionStart === 0 &&
			el.selectionEnd === length &&
			length > 0;
		if (!isFullSelection) return;
		el.setSelectionRange(0, 0);
	}

	private updateTextLineBreakNotice(): void {
		this.textLineBreakNotice.hidden = !/[\r\n]/.test(this.textInput.getValue());
	}

	focusSuggestedLinkText(): void {
		this.skipDestinationAfterSuggestion = true;
		this.updateTextLineBreakNotice();
		if (/[\r\n]/.test(this.textInput.getValue())) this.setTextExpanded(true);
		this.textInput.inputEl.focus();
		this.textInput.inputEl.select();
	}

	setInitialFocus() {
		const action = determineInitialFocus(
			this.link.text,
			this.link.destination,
			this.shouldSelectText
		);

		switch (action) {
			case "text-focus":
				this.textInput.inputEl.focus();
				break;
			case "text-select":
				this.textInput.inputEl.focus();
				this.textInput.inputEl.select();
				break;
			case "dest-focus":
				this.destInput.inputEl.focus();
				break;
			case "dest-select":
				this.destInput.inputEl.focus();
				this.destInput.inputEl.select();
				break;
		}
	}

	async populateFromClipboard() {
		try {
			const win = ownerWindow(this.contentEl) ?? window;
			const clipboardText = await readClipboardIn(win);
			if (!clipboardText) return;
			const parsedLink = parseClipboardLink(clipboardText);

			if (parsedLink) {
				// Only populate fields that are empty
				if (!this.link.text.trim()) {
					this.textInput.setValue(parsedLink.text);
					this.link.text = parsedLink.text;
					this.setTextExpanded(/[\r\n]/.test(parsedLink.text));
					this.updateTextLineBreakNotice();
				}

				if (!this.link.destination.trim()) {
					this.destInput.setValue(parsedLink.destination);
					this.link.destination = parsedLink.destination;
				}

				// Update the link type based on the parsed link
				this.isWiki = parsedLink.isWiki;

				// IMPORTANT: Never modify the embed state from clipboard
				// - For existing links: preserve the original embed state
				// - For new links: start with embed state as false (unembedded)
				// The embed toggle is already set correctly in the constructor

				this.updateUIState();
			}
		} catch (error) {
			// Silently fail if clipboard access is denied or unavailable
			console.debug("Could not access clipboard", error);
		}
	}

	handleDestInput = () => {
		const val = this.destInput.getValue();
		const result = handleDestChange(val, this.isWiki);

		this.isWiki = result.isWiki;
		this.wasUrl = result.wasUrl;

		this.clearValidationErrors();
		this.updateUIState();
	};

	clearValidationErrors() {
		const existingValidation =
			this.warningsContainer.querySelectorAll(".link-validation-error");
		existingValidation.forEach((w) => w.remove());
		this.textInput.inputEl.classList.remove("link-warning-highlight");
		this.destInput.inputEl.classList.remove("link-warning-highlight");
	}

	/** Remove the open-time URL-conversion notice and forget its text. */
	clearConversionNotice() {
		if (this.conversionNoticeEl) {
			this.conversionNoticeEl.remove();
			this.conversionNoticeEl = null;
		}
		this.conversionNotice = null;
	}

	updateConversionNotice() {
		if (!this.conversionNoticeEl) return;

		const noticeText = computeConversionNotice(
			this.textInput.getValue(),
			this.destInput.getValue(),
			this.link.text,
			this.link.destination,
			this.clipboardUsedText,
			this.clipboardUsedDest
		);

		if (noticeText === null) {
			this.conversionNoticeEl.remove();
			this.conversionNoticeEl = null;
		} else {
			this.conversionNoticeEl.textContent = noticeText;
		}
	}

	/**
	 * Updates the UI state based on the current link destination and type
	 * Uses the refactored validateLinkDestination function for cleaner code
	 */
	updateUIState() {
		// Reflect current isWiki state in the segmented control
		if (this.wikiBtnEl) {
			this.wikiBtnEl.classList.toggle("seg-btn--active", this.isWiki);
			this.mdBtnEl.classList.toggle("seg-btn--active", !this.isWiki);
			// Keep roving tabindex consistent with active state
			this.wikiBtnEl.setAttribute("tabindex", this.isWiki ? "0" : "-1");
			this.mdBtnEl.setAttribute("tabindex", this.isWiki ? "-1" : "0");
		}

		// Clear previous warnings (but keep conversion notices that aren't validation warnings)
		const existingWarnings = this.warningsContainer.querySelectorAll(".link-warning");
		existingWarnings.forEach((w) => w.remove());
		this.destInput.inputEl.classList.remove("link-warning-highlight");
		this.textInput.inputEl.classList.remove("link-warning-highlight");

		// Add notice about embed detection in preview/live mode if applicable
		// Show this notice when editing an existing link in a mode where the link syntax might be hidden
		if (!this.isNewLink) {
			const view = this.app.workspace.getActiveViewOfType(MarkdownView);
			const mode: string | undefined = view?.getMode();

			// Check if we're in a mode where link syntax might be hidden (live preview or reading view)
			// In these modes, the ! prefix might not be visible/detectable
			const isPreviewMode = mode === "preview" || mode === "live";

			// Remove any existing embed detection notice first
			const existingNotice = this.warningsContainer.querySelector(
				".link-embed-detection-notice"
			);
			if (existingNotice) existingNotice.remove();

			// Show notice if:
			// 1. We're in preview/live mode AND the link wasn't detected as embedded
			// 2. This helps users know they may need to manually check the embed box
			if (isPreviewMode && !this.link.isEmbed) {
				this.warningsContainer.createDiv({
					cls: "link-conversion-notice link-embed-detection-notice",
					text: "⌾ In preview mode, embedded links that are collapsed may not be detected. Check 'Embed content' if this link should be embedded.",
				});
			}
		}

		// Discoverability hint: only for an *ambiguous* destination — a
		// scheme-less bare-domain string (e.g. community.cloud.databricks.com)
		// that could be either a web host or a note name. An explicit http(s)://
		// scheme is proof the user intends an external link, so we never prompt
		// in that case. We also only prompt when a note of that exact name
		// actually exists in the vault; otherwise the suggestion would point at a
		// non-existent note. Remove any stale instance first.
		const existingNoteHint = this.warningsContainer.querySelector(
			".link-note-target-hint"
		);
		if (existingNoteHint) existingNoteHint.remove();

		const currentDest = this.destInput.getValue();
		const destHasScheme = /^(https?:\/\/|www\.)/i.test(currentDest.trim());
		const noteTarget = destHasScheme ? null : bareDomainNoteTargetFromUrl(currentDest);
		if (!this.isWiki && noteTarget !== null && this.destResolvesToNote(noteTarget)) {
			const hint = this.warningsContainer.createDiv({
				cls: "link-conversion-notice link-note-target-hint",
			});
			hint.appendText(`⌾ Meant a note named "${noteTarget}"? `);
			const switchLink = hint.createEl("a", {
				text: "Switch to Wikilink",
				href: "#",
			});
			const switchHandler = (e: Event) => {
				e.preventDefault();
				this.destInput.setValue(noteTarget);
				this.isWiki = true;
				this.wasUrl = false;
				this.clearValidationErrors();
				this.updateUIState();
				this.updateConversionNotice();
			};
			switchLink.addEventListener("click", switchHandler);
			this.eventListeners.push([switchLink, "click", switchHandler]);
		}

		const dest = this.destInput.getValue();
		const linkText = this.textInput.getValue();
		const isEmbed = this.embedToggle.getValue();

		// Get current file path for self-embed detection
		const activeFile = this.app.workspace.getActiveFile();
		const currentFilePath = activeFile?.path;

		// A bare-domain-shaped wikilink destination that resolves to an existing
		// note is a legitimate note link, not a URL — don't warn about it.
		const destResolvesToNote =
			this.isWiki && this.destResolvesToNote(dest);

		// Use the refactored validation function
		const validationResult = validateLinkDestination(
			dest,
			linkText,
			this.isWiki,
			isEmbed,
			currentFilePath,
			destResolvesToNote
		);

		// Display warnings
		if (validationResult.warnings.length > 0) {
			validationResult.warnings.forEach((warning) => {
				const cls =
					warning.severity === "error" ? "link-warning-error" : "link-warning-caution";
				this.warningsContainer.createDiv({
					cls: `link-warning ${cls}`,
					text: warning.text,
				});
			});
		}

		// Highlight fields as needed
		if (validationResult.shouldHighlightDest) {
			this.destInput.inputEl.classList.add("link-warning-highlight");
		}
		if (validationResult.shouldHighlightText) {
			this.textInput.inputEl.classList.add("link-warning-highlight");
		}
	}

	submit = () => {
		// Clear previous validation errors
		this.clearValidationErrors();

		let destValue = this.destInput.getValue();

		// Normalize URLs before submitting (add https:// if needed)
		if (!this.isWiki && destValue) {
			const trimmed = destValue.trim();
			const normalized = normalizeUrl(trimmed);
			if (normalized !== trimmed && isUrl(normalized)) {
				destValue = normalized;
			}
		}

		const validation = validateSubmission(this.textInput.getValue(), destValue);

		if (!validation.valid) {
			const errorDiv = this.warningsContainer.createDiv({
				cls: "link-warning link-validation-error link-warning-error",
			});
			errorDiv.createDiv({ text: validation.error! });
			errorDiv.createDiv({
				text: "Press Escape to cancel and close without making changes.",
				cls: "link-validation-hint",
			});
			this.destInput.inputEl.focus();
			this.destInput.inputEl.classList.add("link-warning-highlight");
			return;
		}

		this.onSubmit({
			text: validation.finalText,
			destination: validation.finalDest,
			isWiki: this.isWiki,
			isEmbed: this.embedToggle.getValue(),
		});

		this.close();
	};

	/**
	 * Returns true if the link text field has not been deliberately set by the user
	 * and can safely be replaced by an alias suggestion.
	 *
	 * Delegates to the pure {@link isTextProvisional} function in modalLogic.ts.
	 */
	isTextProvisional(): boolean {
		return isTextProvisional({
			textModifiedByUser: this.textModifiedByUser,
			currentText: this.textInput.getValue(),
			clipboardUsedText: this.clipboardUsedText,
			clipboardUsedDest: this.clipboardUsedDest,
			linkText: this.link.text,
			isNewLink: this.isNewLink,
		});
	}

	showAliasNotice(aliasText: string): void {
		this.clearAliasNotice();
		this.aliasNoticeEl = this.warningsContainer.createDiv({
			cls: "link-conversion-notice link-alias-notice",
			text: `Alias "${aliasText}" used as link text — edit to change`,
		});
	}

	clearAliasNotice(): void {
		if (this.aliasNoticeEl) {
			this.aliasNoticeEl.remove();
			this.aliasNoticeEl = null;
		}
	}

	onClose() {
		// Explicitly remove all event listeners for proper cleanup
		for (const [element, eventType, handler, useCapture] of this.eventListeners) {
			element.removeEventListener(eventType, handler, useCapture);
		}
		this.eventListeners = [];
		this.skipDestinationAfterSuggestion = false;

		this.clearAliasNotice();
		this.containerEl.removeClass("steady-links-edit-modal-container");
		this.modalEl.removeClass("steady-links-edit-modal-shell");
		this.containerEl.style.removeProperty("width");
		this.containerEl.style.removeProperty("max-width");
		this.modalEl.style.removeProperty("width");
		this.modalEl.style.removeProperty("max-width");
		this.contentEl.style.removeProperty("width");
		this.contentEl.empty();
	}
}
