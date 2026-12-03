// @vitest-environment jsdom

/**
 * Tests for FileSuggest.selectSuggestion link-text update behaviour.
 *
 * Regression coverage for: selecting an alias or file from the destination
 * completion list must always update the Link Text field.
 *
 * Scenarios covered:
 *  1. Selecting an alias row → link text becomes the alias
 *  2. Selecting a different alias when one is already set → link text updates
 *  3. Selecting the plain file row → link text becomes the basename
 *  4. Selecting a plain file row clears a previously-set alias → link text
 *     becomes the basename, not the old alias
 *  5. Selecting a non-md file row → link text becomes the full filename
 *  6. textModifiedByUser is set to true after alias selection
 *  7. textModifiedByUser is set to true after file selection
 *  8. link.text is updated on the modal object after alias selection
 *  9. link.text is updated on the modal object after file selection
 * 10. Dest input receives the file basename (not the alias) after alias selection
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { FileSuggest } from "../src/FileSuggest";
import { SuggestionItem } from "../src/types";
import { App, TFile } from "./__mocks__/obsidian";

// ---------------------------------------------------------------------------
// Minimal modal stub — only the surface that selectSuggestion touches
// ---------------------------------------------------------------------------

function makeModalStub(initialText = "Old Alias") {
	const textInputEl = document.createElement("input");
	textInputEl.value = initialText;

	const destInputEl = document.createElement("input");
	destInputEl.value = "";

	return {
		textInput: { inputEl: textInputEl },
		destInput: { getValue: () => destInputEl.value },
		link: { text: initialText, destination: "", isWiki: true, isEmbed: false },
		isWiki: true,
		textModifiedByUser: false,
		handleDestInput: vi.fn(),
		showAliasNotice: vi.fn(),
		clearAliasNotice: vi.fn(),
		isTextProvisional: vi.fn().mockReturnValue(true),
		focusSuggestedLinkText: () => {
			textInputEl.focus();
			textInputEl.select();
		},
		getFocusableElements: vi.fn().mockReturnValue([]),
		// expose destInputEl so tests can read the final dest value
		_destInputEl: destInputEl,
	};
}

// ---------------------------------------------------------------------------
// FileSuggest stub — provides a concrete instance with a controllable inputEl
// ---------------------------------------------------------------------------

function makeFileSuggest(modal: ReturnType<typeof makeModalStub>) {
	const app = new App();
	const destInputEl = modal._destInputEl;
	// FileSuggest constructor calls super(app, inputEl) and assigns this.inputEl.
	// Cast app to any because the test mock doesn't fully implement the Obsidian
	// App type (type-only package), but it satisfies all runtime needs.
	const suggest = new FileSuggest(app as any, destInputEl, modal as any);
	return suggest;
}

// ---------------------------------------------------------------------------
// TFile helper
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeMdFile(basename: string, folder = "notes"): any {
	return new TFile({
		path: `${folder}/${basename}.md`,
		name: `${basename}.md`,
		basename,
		extension: "md",
	});
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("FileSuggest.selectSuggestion — link text update", () => {
	let modal: ReturnType<typeof makeModalStub>;
	let suggest: FileSuggest;

	beforeEach(() => {
		modal = makeModalStub("Old Alias");
		suggest = makeFileSuggest(modal);
	});

	// ── alias row ────────────────────────────────────────────────────────────

	it("sets link text to alias when an alias row is selected", async () => {
		const file = makeMdFile("my-note");
		const item: SuggestionItem = {
			type: "alias",
			alias: "My Fancy Alias",
			file,
			basename: "my-note",
			path: file.path,
			name: file.name,
			extension: "md",
		};

		await suggest.selectSuggestion(item);

		expect(modal.textInput.inputEl.value).toBe("My Fancy Alias");
	});

	it("updates link text when a different alias is chosen (overrides existing alias)", async () => {
		modal.textInput.inputEl.value = "First Alias";
		modal.link.text = "First Alias";

		const file = makeMdFile("my-note");
		const item: SuggestionItem = {
			type: "alias",
			alias: "Second Alias",
			file,
			basename: "my-note",
			path: file.path,
			name: file.name,
			extension: "md",
		};

		await suggest.selectSuggestion(item);

		expect(modal.textInput.inputEl.value).toBe("Second Alias");
	});

	it("sets dest input to the file basename (not the alias) when alias row selected", async () => {
		const file = makeMdFile("actual-note");
		const item: SuggestionItem = {
			type: "alias",
			alias: "Pretty Name",
			file,
			basename: "actual-note",
			path: file.path,
			name: file.name,
			extension: "md",
		};

		await suggest.selectSuggestion(item);

		expect(modal._destInputEl.value).toBe("actual-note");
	});

	it("sets modal.link.text to alias after alias selection", async () => {
		const file = makeMdFile("some-note");
		const item: SuggestionItem = {
			type: "alias",
			alias: "The Alias",
			file,
			basename: "some-note",
			path: file.path,
			name: file.name,
			extension: "md",
		};

		await suggest.selectSuggestion(item);

		expect(modal.link.text).toBe("The Alias");
	});

	it("marks textModifiedByUser=true after alias selection", async () => {
		const file = makeMdFile("note");
		const item: SuggestionItem = {
			type: "alias",
			alias: "An Alias",
			file,
			basename: "note",
			path: file.path,
			name: file.name,
			extension: "md",
		};

		await suggest.selectSuggestion(item);

		expect(modal.textModifiedByUser).toBe(true);
	});

	it("calls showAliasNotice with the selected alias", async () => {
		const file = makeMdFile("note");
		const item: SuggestionItem = {
			type: "alias",
			alias: "Shown Alias",
			file,
			basename: "note",
			path: file.path,
			name: file.name,
			extension: "md",
		};

		await suggest.selectSuggestion(item);

		expect(modal.showAliasNotice).toHaveBeenCalledWith("Shown Alias");
	});

	// ── file row ─────────────────────────────────────────────────────────────

	it("sets link text to basename when a plain file row is selected", async () => {
		const file = makeMdFile("plain-note");
		const item: SuggestionItem = {
			type: "file",
			file,
			basename: "plain-note",
			path: file.path,
			name: file.name,
			extension: "md",
			displayPath: "",
		};

		await suggest.selectSuggestion(item);

		expect(modal.textInput.inputEl.value).toBe("plain-note");
	});

	it("clears a stale alias when the plain file row is selected", async () => {
		// Start with an alias already set in the link text
		modal.textInput.inputEl.value = "ChatGPT Is Changing the Words We Use in Conversation";
		modal.link.text = "ChatGPT Is Changing the Words We Use in Conversation";

		const file = makeMdFile("chatgpt-article");
		const item: SuggestionItem = {
			type: "file",
			file,
			basename: "chatgpt-article",
			path: file.path,
			name: file.name,
			extension: "md",
			displayPath: "",
		};

		await suggest.selectSuggestion(item);

		expect(modal.textInput.inputEl.value).toBe("chatgpt-article");
	});

	it("sets modal.link.text to basename after file selection", async () => {
		const file = makeMdFile("my-note");
		const item: SuggestionItem = {
			type: "file",
			file,
			basename: "my-note",
			path: file.path,
			name: file.name,
			extension: "md",
			displayPath: "",
		};

		await suggest.selectSuggestion(item);

		expect(modal.link.text).toBe("my-note");
	});

	it("marks textModifiedByUser=true after file selection", async () => {
		const file = makeMdFile("some-note");
		const item: SuggestionItem = {
			type: "file",
			file,
			basename: "some-note",
			path: file.path,
			name: file.name,
			extension: "md",
			displayPath: "",
		};

		await suggest.selectSuggestion(item);

		expect(modal.textModifiedByUser).toBe(true);
	});

	it("calls clearAliasNotice (not showAliasNotice) after file selection", async () => {
		const file = makeMdFile("note");
		const item: SuggestionItem = {
			type: "file",
			file,
			basename: "note",
			path: file.path,
			name: file.name,
			extension: "md",
			displayPath: "",
		};

		await suggest.selectSuggestion(item);

		expect(modal.clearAliasNotice).toHaveBeenCalled();
		expect(modal.showAliasNotice).not.toHaveBeenCalled();
	});

	it("uses full filename (not basename) for non-md files", async () => {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const file: any = new TFile({
			path: "assets/diagram.png",
			name: "diagram.png",
			basename: "diagram",
			extension: "png",
		});
		const item: SuggestionItem = {
			type: "file",
			file,
			basename: "diagram",
			path: file.path,
			name: "diagram.png",
			extension: "png",
			displayPath: "",
		};

		await suggest.selectSuggestion(item);

		expect(modal.textInput.inputEl.value).toBe("diagram.png");
	});

	it("does not update link text when isTextProvisional returns false (existing links)", async () => {
		const modal = makeModalStub("Existing Text");
		modal.isTextProvisional = vi.fn().mockReturnValue(false); // Simulate existing link

		const suggest = new FileSuggest(new App() as any, modal._destInputEl, modal as any);

		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const file: any = new TFile({
			path: "note.md",
			name: "note.md",
			basename: "note",
			extension: "md",
		});
		const item: SuggestionItem = {
			type: "file",
			file,
			basename: "note",
			path: file.path,
			name: "note.md",
			extension: "md",
			displayPath: "",
		};

		const originalText = modal.textInput.inputEl.value;

		await suggest.selectSuggestion(item);

		// Text should NOT be updated for existing links
		expect(modal.textInput.inputEl.value).toBe(originalText);
		expect(modal.link.text).toBe(originalText);
		expect(modal.textModifiedByUser).toBe(false); // Should not be set
		expect(modal.showAliasNotice).not.toHaveBeenCalled();
		expect(modal.clearAliasNotice).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// Tests for FileSuggest focus behavior
// ---------------------------------------------------------------------------

describe("FileSuggest focus behavior", () => {
	let mockGetFiles: any;
	let mockGetHeadingsInCurrentFile: any;
	let mockGetAllHeadings: any;

	beforeEach(() => {
		// Mock the internal methods to return some test data
		mockGetFiles = vi
			.fn()
			.mockReturnValue([
				{ type: "file", basename: "Test Note", name: "Test Note.md", extension: "md" },
			]);
		mockGetHeadingsInCurrentFile = vi.fn().mockReturnValue([]);
		mockGetAllHeadings = vi.fn().mockReturnValue([]);
	});

	it("returns empty suggestions when query matches focus value (tabbing to existing content)", async () => {
		const modal = makeModalStub();
		const app = new App() as any;
		const suggest = new FileSuggest(app, modal._destInputEl, modal as any);

		// Mock the internal methods
		(suggest as any).getFiles = mockGetFiles;
		(suggest as any).getHeadingsInCurrentFile = mockGetHeadingsInCurrentFile;
		(suggest as any).getAllHeadings = mockGetAllHeadings;

		// Simulate tabbing to destination field with existing content
		modal._destInputEl.value = "Test Note";
		// Manually set focusValue since focus events may not fire reliably in tests
		(suggest as any).focusValue = "Test Note";

		// getSuggestions should return empty array when query matches focus value
		const suggestions = await suggest.getSuggestions("Test Note");
		expect(suggestions).toEqual([]);
	});

	it("returns suggestions when query differs from focus value (user typing)", async () => {
		const modal = makeModalStub();
		const app = new App() as any;
		const suggest = new FileSuggest(app, modal._destInputEl, modal as any);

		// Mock the internal methods
		(suggest as any).getFiles = mockGetFiles;
		(suggest as any).getHeadingsInCurrentFile = mockGetHeadingsInCurrentFile;
		(suggest as any).getAllHeadings = mockGetAllHeadings;

		// Set up initial focus value
		modal._destInputEl.value = "Test";
		(suggest as any).focusValue = "Test"; // Manually set since focus events may not fire in tests

		// Simulate user typing more - should return suggestions
		const suggestions = await suggest.getSuggestions("Test Note");
		expect(suggestions.length).toBeGreaterThan(0);
	});

	it("returns suggestions for empty focus value (new link creation)", async () => {
		const modal = makeModalStub();
		const app = new App() as any;
		const suggest = new FileSuggest(app, modal._destInputEl, modal as any);

		// Mock the internal methods
		(suggest as any).getFiles = mockGetFiles;
		(suggest as any).getHeadingsInCurrentFile = mockGetHeadingsInCurrentFile;
		(suggest as any).getAllHeadings = mockGetAllHeadings;

		// Empty field should allow suggestions
		const suggestions = await suggest.getSuggestions("Test Note");
		expect(suggestions.length).toBeGreaterThan(0);
	});

	it("focus value is initialized correctly in constructor", async () => {
		const modal = makeModalStub();
		modal._destInputEl.value = "Test Note";
		const app = new App() as any;
		const suggest = new FileSuggest(app, modal._destInputEl, modal as any);

		// Mock the internal methods
		(suggest as any).getFiles = mockGetFiles;
		(suggest as any).getHeadingsInCurrentFile = mockGetHeadingsInCurrentFile;
		(suggest as any).getAllHeadings = mockGetAllHeadings;

		// Constructor should initialize focusValue to input value - should suppress matching queries
		const suggestions = await suggest.getSuggestions("Test Note");
		expect(suggestions).toEqual([]); // Should be suppressed
	});

	describe("getSuggestions routing logic", () => {
		let modal: any;
		let app: any;
		let suggest: FileSuggest;
		let mockGetFiles: any;
		let mockGetHeadingsInCurrentFile: any;
		let mockGetAllHeadings: any;
		let mockGetHeadingsInFile: any;
		let mockGetAllBlocksInFile: any;

		beforeEach(() => {
			modal = makeModalStub();
			modal.isWiki = true;
			app = new App() as any;
			app.workspace.setActiveFile(new TFile({ path: "dummy.md" }));
			suggest = new FileSuggest(app, modal._destInputEl, modal as any);

			mockGetFiles = vi.fn().mockResolvedValue([]);
			mockGetHeadingsInCurrentFile = vi.fn().mockResolvedValue([]);
			mockGetAllHeadings = vi.fn().mockResolvedValue([]);
			mockGetHeadingsInFile = vi.fn().mockResolvedValue([]);
			mockGetAllBlocksInFile = vi.fn().mockResolvedValue([]);

			(suggest as any).getFiles = mockGetFiles;
			(suggest as any).getHeadingsInCurrentFile = mockGetHeadingsInCurrentFile;
			(suggest as any).getAllHeadings = mockGetAllHeadings;
			(suggest as any).getHeadingsInFile = mockGetHeadingsInFile;
			(suggest as any).getAllBlocksInFile = mockGetAllBlocksInFile;
			(suggest as any).findFile = vi.fn().mockReturnValue(new TFile({ path: "dummy.md" }));
		});

		it("routes ##heading query to getAllHeadings", async () => {
			await suggest.getSuggestions("##HeadingText");
			expect(mockGetAllHeadings).toHaveBeenCalled();
		});

		it("routes #heading query to getHeadingsInCurrentFile", async () => {
			await suggest.getSuggestions("#HeadingText");
			expect(mockGetHeadingsInCurrentFile).toHaveBeenCalled();
		});

		it("routes #^block query to getAllBlocksInFile", async () => {
			await suggest.getSuggestions("#^block123");
			expect(mockGetAllBlocksInFile).toHaveBeenCalled();
		});

		it("routes ^block query to getAllBlocksInFile", async () => {
			await suggest.getSuggestions("^block123");
			expect(mockGetAllBlocksInFile).toHaveBeenCalled();
		});

		it("routes file#heading query to getHeadingsInFile", async () => {
			await suggest.getSuggestions("note#HeadingText");
			expect(mockGetHeadingsInFile).toHaveBeenCalledWith("note", "HeadingText");
		});

		it("routes file#^block query to getAllBlocksInFile", async () => {
			await suggest.getSuggestions("note#^block123");
			expect(mockGetAllBlocksInFile).toHaveBeenCalled();
		});

		it("routes file|alias query to getFileAliasesForFile", async () => {
			const mockGetFileAliasesForFile = vi.fn().mockResolvedValue([]);
			(suggest as any).getFileAliasesForFile = mockGetFileAliasesForFile;
			await suggest.getSuggestions("note|alias123");
			expect(mockGetFileAliasesForFile).toHaveBeenCalledWith("note", "alias123");
		});
	});
});
