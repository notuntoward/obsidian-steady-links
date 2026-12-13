import { describe, it, expect } from 'vitest';
import {
	isValidWikiLink,
	isValidMarkdownLink,
	wikiToMarkdown,
	markdownToWiki,
	parseWikiLink,
	parseMarkdownLink,
	parseClipboardLink,
	resolveClipboardToLinkDestination,
	isFilePath,
	isUrl,
	normalizeUrl,
	bareDomainNoteTargetFromUrl,
	hasLinkableFileExtension,
	fileExtTokenAtCursor,
	isAlmostUrl,
	urlAtCursor,
	determineLinkFromContext,
	validateLinkDestination,
	computeDisplayedTextRange,
	moveToFront
} from '../src/utils';
import {
	detectLinkAtCursor,
	detectMarkdownLinkAtCursor,
	detectWikiLinkAtCursor,
} from 'commons/links';

// ============================================================================
// isValidWikiLink Tests
// ============================================================================
describe('isValidWikiLink', () => {
	it('should reject empty string', () => {
		expect(isValidWikiLink('')).toBe(false);
	});

	it('should reject URLs', () => {
		expect(isValidWikiLink('https://example.com')).toBe(false);
		expect(isValidWikiLink('http://example.com')).toBe(false);
	});

	it('should reject angle brackets in filename only', () => {
		expect(isValidWikiLink('file<name>')).toBe(false);
		expect(isValidWikiLink('file>name')).toBe(false);
		expect(isValidWikiLink('<file>')).toBe(false);
		expect(isValidWikiLink('file#heading <with angle brackets>')).toBe(true);
		expect(isValidWikiLink('file#heading<with>angle')).toBe(true);
	});

	it('should reject parentheses in filename only', () => {
		expect(isValidWikiLink('file(name)')).toBe(false);
		expect(isValidWikiLink('(file)')).toBe(false);
		expect(isValidWikiLink('file#heading (with parens)')).toBe(true);
		expect(isValidWikiLink('file#heading(with)parens')).toBe(true);
	});

	it('should reject Obsidian forbidden characters in filename', () => {
		expect(isValidWikiLink('file|name')).toBe(false);
		expect(isValidWikiLink('file^name')).toBe(false);
		expect(isValidWikiLink('file:name')).toBe(false);
		expect(isValidWikiLink('file%%name')).toBe(false);
		expect(isValidWikiLink('[[file]]')).toBe(false);
		expect(isValidWikiLink('file[[name')).toBe(false);
	});

	it('should reject OS forbidden characters in filename', () => {
		expect(isValidWikiLink('file*name')).toBe(false);
		expect(isValidWikiLink('file"name')).toBe(false);
		expect(isValidWikiLink('file?name')).toBe(false);
		expect(isValidWikiLink('file\\name')).toBe(false);
		// Note: Forward slash (/) is valid in Obsidian wikilinks for vault paths
		// Tested separately in 'should accept paths with forward slashes'
	});

	it('should accept valid wikilink filenames', () => {
		expect(isValidWikiLink('MyFile')).toBe(true);
		expect(isValidWikiLink('my-file')).toBe(true);
		expect(isValidWikiLink('my_file')).toBe(true);
		expect(isValidWikiLink('file 123')).toBe(true);
	});

	it('should accept paths with forward slashes in wikilinks', () => {
		// Forward slash is the standard path separator in Obsidian vaults
		expect(isValidWikiLink('folder/file')).toBe(true);
		expect(isValidWikiLink('path/to/note')).toBe(true);
		expect(isValidWikiLink('a/b/c/d')).toBe(true);
		// Paths with headings should also work
		expect(isValidWikiLink('folder/file#heading')).toBe(true);
		expect(isValidWikiLink('path/to/note#^block-id')).toBe(true);
		// Test case from user issue: path with .md extension AND heading with space
		// [[test-notes/Note-08.md#Note Eight |Note Eight]]
		expect(isValidWikiLink('test-notes/Note-08.md#Note Eight')).toBe(true);
		// Regression: path with spaces AND heading with parens (Obsidian accepts this)
		expect(isValidWikiLink(
			'Health/Weight Loss/ai-searches/Resistant Starch Why and How.md#A simple daily pattern (example at 3 tbsp/day)'
		)).toBe(true);
	});

	it('should handle heading references', () => {
		expect(isValidWikiLink('file#heading')).toBe(true);
		expect(isValidWikiLink('file#my heading')).toBe(true);
		expect(isValidWikiLink('file#heading|text')).toBe(false);
		expect(isValidWikiLink('file#heading%%text')).toBe(false);
		expect(isValidWikiLink('file#[[embedded]]')).toBe(false);
	});

	it('should handle block references', () => {
		expect(isValidWikiLink('file#^block-id')).toBe(true);
		expect(isValidWikiLink('file#^abc123')).toBe(true);
		expect(isValidWikiLink('file#^block_id')).toBe(false);
		expect(isValidWikiLink('file#^block-id-123')).toBe(true);
	});

	it('should handle multiple # characters', () => {
		expect(isValidWikiLink('file#heading#subheading')).toBe(true);
	});
});

// ============================================================================
// isValidMarkdownLink Tests
// ============================================================================
describe('isValidMarkdownLink', () => {
	it('should reject empty string', () => {
		expect(isValidMarkdownLink('')).toBe(false);
	});

	it('should accept URLs', () => {
		expect(isValidMarkdownLink('https://example.com')).toBe(true);
		expect(isValidMarkdownLink('http://example.com')).toBe(true);
		expect(isValidMarkdownLink('www.example.com')).toBe(true);
	});

	it('should reject double angle brackets', () => {
		expect(isValidMarkdownLink('<<file>>')).toBe(false);
		expect(isValidMarkdownLink('<<file')).toBe(false);
		expect(isValidMarkdownLink('file>>')).toBe(false);
	});

	it('should accept single angle brackets with valid content', () => {
		expect(isValidMarkdownLink('<file path>')).toBe(true);
		expect(isValidMarkdownLink('<path/to/file>')).toBe(true);
	});

	it('should reject nested angle brackets', () => {
		expect(isValidMarkdownLink('<file<nested>>')).toBe(false);
		expect(isValidMarkdownLink('<file>nested>')).toBe(false);
	});

	it('should reject unencoded spaces', () => {
		expect(isValidMarkdownLink('path with spaces')).toBe(false);
		expect(isValidMarkdownLink('my file.md')).toBe(false);
	});

	it('should accept encoded spaces', () => {
		expect(isValidMarkdownLink('path%20with%20spaces')).toBe(true);
		expect(isValidMarkdownLink('my%20file.md')).toBe(true);
	});

	it('should accept unencoded caret in block reference pattern', () => {
		expect(isValidMarkdownLink('file#^blockid')).toBe(true);
		expect(isValidMarkdownLink('file#^abc-123')).toBe(true);
	});

	it('should require encoded caret outside block reference', () => {
		expect(isValidMarkdownLink('file^name')).toBe(false);
		expect(isValidMarkdownLink('my^file.md')).toBe(false);
		expect(isValidMarkdownLink('file%5Ename')).toBe(true);
	});

	it('should accept simple file paths', () => {
		expect(isValidMarkdownLink('file.md')).toBe(true);
		expect(isValidMarkdownLink('path/to/file.md')).toBe(true);
		expect(isValidMarkdownLink('../file.md')).toBe(true);
	});
});

// ============================================================================
// wikiToMarkdown Tests
// ============================================================================
describe('wikiToMarkdown', () => {
	it('should return empty string unchanged', () => {
		expect(wikiToMarkdown('')).toBe('');
	});

	it('should return URLs unchanged', () => {
		expect(wikiToMarkdown('https://example.com')).toBe('https://example.com');
		expect(wikiToMarkdown('www.example.com')).toBe('www.example.com');
	});

	it('should return angle bracket wrapped paths unchanged', () => {
		expect(wikiToMarkdown('<file path>')).toBe('<file path>');
	});

	it('should encode spaces as %20', () => {
		expect(wikiToMarkdown('file with spaces')).toBe('file%20with%20spaces');
		expect(wikiToMarkdown('my file name.md')).toBe('my%20file%20name.md');
	});

	it('should encode caret as %5E', () => {
		expect(wikiToMarkdown('file^name')).toBe('file%5Ename');
		expect(wikiToMarkdown('my^file^name')).toBe('my%5Efile%5Ename');
	});

	it('should encode both spaces and carets', () => {
		expect(wikiToMarkdown('my file^name')).toBe('my%20file%5Ename');
	});

	it('should encode parentheses as %28 and %29', () => {
		expect(wikiToMarkdown('file(notes)')).toBe('file%28notes%29');
		expect(wikiToMarkdown('Note#Heading (example)')).toBe(
			'Note#Heading%20%28example%29'
		);
	});

	it('should round-trip wikilinks with parens in headings to markdown and back', () => {
		const wiki = 'Note#Heading (with parens)';
		expect(markdownToWiki(wikiToMarkdown(wiki))).toBe(wiki);
		// Regression: the exact destination from the user bug report
		const userDest =
			'Health/Weight Loss/ai-searches/Resistant Starch Why and How.md#A simple daily pattern (example at 3 tbsp/day)';
		expect(markdownToWiki(wikiToMarkdown(userDest))).toBe(userDest);
	});

	it('should handle simple filenames without encoding', () => {
		expect(wikiToMarkdown('simple.md')).toBe('simple.md');
		expect(wikiToMarkdown('file-name_v1')).toBe('file-name_v1');
	});
});

// ============================================================================
// markdownToWiki Tests
// ============================================================================
describe('markdownToWiki', () => {
	it('should return empty string unchanged', () => {
		expect(markdownToWiki('')).toBe('');
	});

	it('should return URLs as null', () => {
		expect(markdownToWiki('https://example.com')).toBe(null);
		expect(markdownToWiki('www.example.com')).toBe(null);
	});

	it('should remove angle brackets', () => {
		expect(markdownToWiki('<file path>')).toBe('file path');
		expect(markdownToWiki('<path/to/file.md>')).toBe('path/to/file.md');
	});

	it('should decode %20 as spaces', () => {
		expect(markdownToWiki('file%20name')).toBe('file name');
		expect(markdownToWiki('my%20file%20name')).toBe('my file name');
	});

	it('should decode %5E as caret', () => {
		expect(markdownToWiki('file%5Ename')).toBe('file^name');
		expect(markdownToWiki('my%5Efile%5Ename')).toBe('my^file^name');
	});

	it('should handle mixed angle brackets and encoding', () => {
		expect(markdownToWiki('<file%20name>')).toBe('file name');
		expect(markdownToWiki('<my%5Efile>')).toBe('my^file');
	});

	it('should handle simple filenames without decoding', () => {
		expect(markdownToWiki('simple.md')).toBe('simple.md');
		expect(markdownToWiki('file-name')).toBe('file-name');
	});

	it('should handle filenames with heading references', () => {
		expect(markdownToWiki('file#heading')).toBe('file#heading');
		expect(markdownToWiki('file#^blockid')).toBe('file#^blockid');
	});

	it('should decode %28 and %29 as parentheses', () => {
		expect(markdownToWiki('file%28notes%29')).toBe('file(notes)');
		expect(markdownToWiki('Note#Heading%20%28example%29')).toBe(
			'Note#Heading (example)'
		);
	});
});

// ============================================================================
// parseWikiLink Tests
// ============================================================================
describe('parseWikiLink', () => {
	it('should return null for empty string', () => {
		expect(parseWikiLink('')).toBe(null);
	});

	it('should return null for non-wikilink text', () => {
		expect(parseWikiLink('regular text')).toBe(null);
		expect(parseWikiLink('[markdown]')).toBe(null);
		expect(parseWikiLink(']not[valid')).toBe(null);
	});

	it('should parse basic wikilink', () => {
		const result = parseWikiLink('[[file.md]]');
		expect(result).toEqual({
			text: 'file.md',
			destination: 'file.md',
			isEmbed: false
		});
	});

	it('should parse wikilink with display text', () => {
		const result = parseWikiLink('[[file.md|My Display Text]]');
		expect(result).toEqual({
			text: 'My Display Text',
			destination: 'file.md',
			isEmbed: false
		});
	});

	it('should parse embedded wikilink', () => {
		const result = parseWikiLink('![[file.md]]');
		expect(result).toEqual({
			text: 'file.md',
			destination: 'file.md',
			isEmbed: true
		});
	});

	it('should parse embedded wikilink with display text', () => {
		const result = parseWikiLink('![[file.md|Display]]');
		expect(result).toEqual({
			text: 'Display',
			destination: 'file.md',
			isEmbed: true
		});
	});

	it('should handle paths with pipes', () => {
		const result = parseWikiLink('[[path/file|display]]');
		expect(result).toEqual({
			text: 'display',
			destination: 'path/file',
			isEmbed: false
		});
	});

	it('should use last pipe as separator', () => {
		const result = parseWikiLink('[[file|part1|part2]]');
		expect(result).toEqual({
			text: 'part2',
			destination: 'file|part1',
			isEmbed: false
		});
	});

	it('should handle wikilink with heading reference', () => {
		const result = parseWikiLink('[[file#heading]]');
		expect(result).toEqual({
			text: 'file#heading',
			destination: 'file#heading',
			isEmbed: false
		});
	});

	it('should trim whitespace', () => {
		const result = parseWikiLink('[[  file.md  |  Display  ]]');
		expect(result).toEqual({
			text: 'Display',
			destination: 'file.md',
			isEmbed: false
		});
	});
});

// ============================================================================
// parseMarkdownLink Tests
// ============================================================================
describe('parseMarkdownLink', () => {
	it('should return null for empty string', () => {
		expect(parseMarkdownLink('')).toBe(null);
	});

	it('should return null for non-markdown-link text', () => {
		expect(parseMarkdownLink('regular text')).toBe(null);
		expect(parseMarkdownLink('[[wikilink]]')).toBe(null);
	});

	it('should parse basic markdown link', () => {
		const result = parseMarkdownLink('[display](destination)');
		expect(result).toEqual({
			text: 'display',
			destination: 'destination',
			isEmbed: false
		});
	});

	it('should parse embedded markdown link', () => {
		const result = parseMarkdownLink('![alt text](image.png)');
		expect(result).toEqual({
			text: 'alt text',
			destination: 'image.png',
			isEmbed: true
		});
	});

	it('should handle empty display text', () => {
		const result = parseMarkdownLink('[](destination)');
		expect(result).toEqual({
			text: '',
			destination: 'destination',
			isEmbed: false
		});
	});

	it('should handle URLs', () => {
		const result = parseMarkdownLink('[Google](https://google.com)');
		expect(result).toEqual({
			text: 'Google',
			destination: 'https://google.com',
			isEmbed: false
		});
	});

	it('should trim whitespace', () => {
		const result = parseMarkdownLink('[  display  ](  destination  )');
		expect(result).toEqual({
			text: 'display',
			destination: 'destination',
			isEmbed: false
		});
	});

	it('should handle URLs with special characters', () => {
		const result = parseMarkdownLink('[link](https://example.com/path?query=value#anchor)');
		expect(result).toEqual({
			text: 'link',
			destination: 'https://example.com/path?query=value#anchor',
			isEmbed: false
		});
	});
});

// ============================================================================
// parseClipboardLink Tests
// ============================================================================
describe('parseClipboardLink', () => {
	it('should return null for empty string', () => {
		expect(parseClipboardLink('')).toBe(null);
	});

	it('should parse wiki link from clipboard', () => {
		const result = parseClipboardLink('[[file]]');
		expect(result).toEqual({
			text: 'file',
			destination: 'file',
			isWiki: true,
			isEmbed: false
		});
	});

	it('should parse markdown link from clipboard', () => {
		const result = parseClipboardLink('[text](dest)');
		expect(result).toEqual({
			text: 'text',
			destination: 'dest',
			isWiki: false,
			isEmbed: false
		});
	});

	it('should trim clipboard text', () => {
		const result = parseClipboardLink('  [[file]]  \n');
		expect(result).toEqual({
			text: 'file',
			destination: 'file',
			isWiki: true,
			isEmbed: false
		});
	});

	it('should return null for non-link text', () => {
		expect(parseClipboardLink('just regular text')).toBe(null);
	});

	it('should parse a plain https URL as a markdown link with empty text', () => {
		const result = parseClipboardLink('https://example.com');
		expect(result).toEqual({ text: '', destination: 'https://example.com', isWiki: false, isEmbed: false });
	});

	it('should parse an onenote: URL as a markdown link with empty text', () => {
		const result = parseClipboardLink('onenote:https://d.docs.live.net/abc/path');
		expect(result).toEqual({ text: '', destination: 'onenote:https://d.docs.live.net/abc/path', isWiki: false, isEmbed: false });
	});

	it('should prefer the onenote: line from multi-line OneNote clipboard', () => {
		const clipboard = 'https://onedrive.live.com/view.aspx?resid=ABC\nonenote:https://d.docs.live.net/abc/path&end';
		const result = parseClipboardLink(clipboard);
		expect(result?.destination).toBe('onenote:https://d.docs.live.net/abc/path');
		expect(result?.isWiki).toBe(false);
	});
});

// ============================================================================
// resolveClipboardToLinkDestination Tests
// ============================================================================
describe('resolveClipboardToLinkDestination', () => {
	it('returns null for empty input', () => {
		expect(resolveClipboardToLinkDestination('')).toBeNull();
	});

	it('returns null for whitespace-only input', () => {
		expect(resolveClipboardToLinkDestination('   ')).toBeNull();
	});

	it('passes a single https URL through normalizeUrl', () => {
		expect(resolveClipboardToLinkDestination('https://example.com')).toBe('https://example.com');
	});

	it('normalizes a www URL', () => {
		expect(resolveClipboardToLinkDestination('www.example.com')).toBe('https://www.example.com');
	});

	it('returns null for plain text (no URL found)', () => {
		expect(resolveClipboardToLinkDestination('hello world')).toBeNull();
	});

	it('returns null for plain text without spaces (no URL)', () => {
		expect(resolveClipboardToLinkDestination('MyNote')).toBeNull();
	});

	it('prefers onenote: over https even when https line comes first', () => {
		const clipboard = 'https://onedrive.live.com/view.aspx?resid=ABC\nonenote:https://d.docs.live.net/abc/path';
		expect(resolveClipboardToLinkDestination(clipboard)).toBe('onenote:https://d.docs.live.net/abc/path');
	});

	it('prefers onenote: over https even when onenote line comes first', () => {
		const clipboard = 'onenote:https://d.docs.live.net/abc/path\nhttps://onedrive.live.com/view.aspx?resid=ABC';
		expect(resolveClipboardToLinkDestination(clipboard)).toBe('onenote:https://d.docs.live.net/abc/path');
	});

	it('strips trailing &end from the selected line', () => {
		const clipboard = 'https://onedrive.live.com/view.aspx?resid=ABC&end\nonenote:https://d.docs.live.net/abc/path&end';
		expect(resolveClipboardToLinkDestination(clipboard)).toBe('onenote:https://d.docs.live.net/abc/path');
	});

	it('falls back to https when no custom URI scheme present', () => {
		const clipboard = 'https://example.com&end\nhttps://fallback.example.com';
		expect(resolveClipboardToLinkDestination(clipboard)).toBe('https://example.com');
	});

	it('handles vscode:// custom URI scheme', () => {
		expect(resolveClipboardToLinkDestination('vscode://file/path/to/file')).toBe('vscode://file/path/to/file');
	});

	it('handles obsidian:// custom URI scheme', () => {
		expect(resolveClipboardToLinkDestination('obsidian://open?vault=test')).toBe('obsidian://open?vault=test');
	});

	it('ignores blank lines', () => {
		const clipboard = '\n\nhttps://example.com\n\n';
		expect(resolveClipboardToLinkDestination(clipboard)).toBe('https://example.com');
	});

	// Blocked / dangerous schemes — should fall through to http fallback or null
	it('blocks file: scheme and falls through to https fallback', () => {
		const clipboard = 'file:///etc/passwd\nhttps://example.com';
		expect(resolveClipboardToLinkDestination(clipboard)).toBe('https://example.com');
	});

	it('blocks file: scheme with no http fallback → returns null', () => {
		expect(resolveClipboardToLinkDestination('file:///etc/passwd')).toBeNull();
	});

	it('blocks mailto: scheme', () => {
		expect(resolveClipboardToLinkDestination('mailto:user@example.com')).toBeNull();
	});

	it('blocks data: scheme', () => {
		expect(resolveClipboardToLinkDestination('data:text/html,<h1>hi</h1>')).toBeNull();
	});

	it('blocks javascript: scheme', () => {
		expect(resolveClipboardToLinkDestination('javascript:alert(1)')).toBeNull();
	});

	// File-system paths (Pass 3)
	it('returns a Windows absolute path', () => {
		expect(resolveClipboardToLinkDestination('C:\\Users\\scott\\Desktop')).toBe('C:\\Users\\scott\\Desktop');
	});

	it('strips surrounding quotes from a Windows path', () => {
		expect(resolveClipboardToLinkDestination('"C:\\Users\\scott\\Desktop"')).toBe('C:\\Users\\scott\\Desktop');
	});

	it('returns a Unix absolute path', () => {
		expect(resolveClipboardToLinkDestination('/home/scott/documents/file.txt')).toBe('/home/scott/documents/file.txt');
	});

	it('returns a UNC path', () => {
		expect(resolveClipboardToLinkDestination('\\\\server\\share\\folder')).toBe('\\\\server\\share\\folder');
	});
});

// ============================================================================
// isFilePath Tests
// ============================================================================
describe('isFilePath', () => {
	it('returns false for empty string', () => {
		expect(isFilePath('')).toBe(false);
	});

	it('detects Windows drive-letter path with backslash', () => {
		expect(isFilePath('C:\\Users\\scott\\Desktop')).toBe(true);
	});

	it('detects Windows drive-letter path with forward slash', () => {
		expect(isFilePath('C:/Users/scott/Desktop')).toBe(true);
	});

	it('detects quoted Windows path', () => {
		expect(isFilePath('"C:\\Users\\scott\\Desktop"')).toBe(true);
	});

	it('detects Unix absolute path', () => {
		expect(isFilePath('/home/scott/documents/file.txt')).toBe(true);
	});

	it('detects macOS absolute path', () => {
		expect(isFilePath('/Users/scott/Documents/file.txt')).toBe(true);
	});

	it('detects UNC path with backslashes', () => {
		expect(isFilePath('\\\\server\\share')).toBe(true);
	});

	it('detects UNC path with forward slashes', () => {
		expect(isFilePath('//server/share')).toBe(true);
	});

	it('returns false for plain text', () => {
		expect(isFilePath('hello world')).toBe(false);
	});

	it('returns false for a URL', () => {
		expect(isFilePath('https://example.com')).toBe(false);
	});

	it('returns false for a relative path', () => {
		expect(isFilePath('folder/file.txt')).toBe(false);
	});
});

// ============================================================================
// isUrl Tests
// ============================================================================
describe('isUrl', () => {
	it('should return false for empty string', () => {
		expect(isUrl('')).toBe(false);
	});

	it('should detect https URLs', () => {
		expect(isUrl('https://example.com')).toBe(true);
		expect(isUrl('https://www.example.com')).toBe(true);
	});

	it('should detect http URLs', () => {
		expect(isUrl('http://example.com')).toBe(true);
	});

	it('should detect www URLs', () => {
		expect(isUrl('www.example.com')).toBe(true);
		expect(isUrl('www.example.co.uk')).toBe(true);
	});

	it('should reject non-URLs', () => {
		expect(isUrl('example.com')).toBe(false);
		expect(isUrl('not a url')).toBe(false);
		expect(isUrl('ftp://example.com')).toBe(false);
	});

	it('should trim whitespace', () => {
		expect(isUrl('  https://example.com  ')).toBe(true);
		expect(isUrl('\thttps://example.com\n')).toBe(true);
	});

	it('should detect bare multi-dot domains', () => {
		expect(isUrl('community.cloud.databricks.com')).toBe(true);
		expect(isUrl('a.b.c.io')).toBe(true);
		expect(isUrl('docs.github.io')).toBe(true);
		expect(isUrl('  community.cloud.databricks.com  ')).toBe(true);
	});

	it('should keep single-dot bare names as note names (not URLs)', () => {
		expect(isUrl('example.com')).toBe(false);
		expect(isUrl('databricks.com')).toBe(false);
		expect(isUrl('nytimes.com')).toBe(false);
	});

	it('should not treat dotted file/note names as bare-domain URLs', () => {
		expect(isUrl('my.notes.md')).toBe(false);
		expect(isUrl('report.final.docx')).toBe(false);
		expect(isUrl('diagram.v2.canvas')).toBe(false);
		expect(isUrl('photo.edited.png')).toBe(false);
	});

	it('should reject bare-domain candidates with invalid shape', () => {
		expect(isUrl('a.b.c.1')).toBe(false); // numeric TLD
		expect(isUrl('a.b.-c.com')).toBe(false); // label starts with hyphen
		expect(isUrl('a.b.c-.com')).toBe(false); // label ends with hyphen
		expect(isUrl('two words.foo.com')).toBe(false); // whitespace
		expect(isUrl('a..b.com')).toBe(false); // empty label
	});
});

// ============================================================================
// normalizeUrl Tests
// ============================================================================
describe('normalizeUrl', () => {
	it('should return empty string unchanged', () => {
		expect(normalizeUrl('')).toBe('');
	});

	it('should return https URLs unchanged', () => {
		expect(normalizeUrl('https://example.com')).toBe('https://example.com');
	});

	it('should return http URLs unchanged', () => {
		expect(normalizeUrl('http://example.com')).toBe('http://example.com');
	});

	it('should add https to www URLs', () => {
		expect(normalizeUrl('www.example.com')).toBe('https://www.example.com');
	});

	it('should trim whitespace and return as-is for non-URLs', () => {
		expect(normalizeUrl('  example.com  ')).toBe('example.com');
	});

	it('should be case insensitive for protocols', () => {
		expect(normalizeUrl('HTTPS://example.com')).toBe('HTTPS://example.com');
		expect(normalizeUrl('WWW.example.com')).toBe('https://WWW.example.com');
	});

	it('should add https to bare multi-dot domains', () => {
		expect(normalizeUrl('community.cloud.databricks.com')).toBe(
			'https://community.cloud.databricks.com'
		);
		expect(normalizeUrl('  docs.github.io  ')).toBe('https://docs.github.io');
	});

	it('should leave single-dot names and dotted file names unchanged', () => {
		expect(normalizeUrl('example.com')).toBe('example.com');
		expect(normalizeUrl('my.notes.md')).toBe('my.notes.md');
	});
});

// ============================================================================
// bareDomainNoteTargetFromUrl Tests
// ============================================================================
describe('bareDomainNoteTargetFromUrl', () => {
	it('should strip the scheme from a host-only bare-domain URL', () => {
		expect(bareDomainNoteTargetFromUrl('https://community.cloud.databricks.com')).toBe(
			'community.cloud.databricks.com'
		);
		expect(bareDomainNoteTargetFromUrl('http://docs.github.io')).toBe('docs.github.io');
	});

	it('should handle a www. prefix and surrounding whitespace', () => {
		expect(bareDomainNoteTargetFromUrl('https://www.a.b.com')).toBe('a.b.com');
		expect(bareDomainNoteTargetFromUrl('  https://docs.github.io  ')).toBe('docs.github.io');
	});

	it('should accept a scheme-less bare domain', () => {
		expect(bareDomainNoteTargetFromUrl('community.cloud.databricks.com')).toBe(
			'community.cloud.databricks.com'
		);
	});

	it('should return null for URLs with a path, query, fragment, or port', () => {
		expect(bareDomainNoteTargetFromUrl('https://a.b.com/workspace')).toBe(null);
		expect(bareDomainNoteTargetFromUrl('https://a.b.com?x=1')).toBe(null);
		expect(bareDomainNoteTargetFromUrl('https://a.b.com#frag')).toBe(null);
		expect(bareDomainNoteTargetFromUrl('https://a.b.com:8080')).toBe(null);
	});

	it('should return null for single-dot and file-like hosts', () => {
		expect(bareDomainNoteTargetFromUrl('https://example.com')).toBe(null);
		expect(bareDomainNoteTargetFromUrl('https://my.notes.md')).toBe(null);
	});

	it('should return null for empty input', () => {
		expect(bareDomainNoteTargetFromUrl('')).toBe(null);
	});
});

// ============================================================================
// hasLinkableFileExtension Tests
// ============================================================================
describe('hasLinkableFileExtension', () => {
	it('should accept native Obsidian extensions', () => {
		expect(hasLinkableFileExtension('diagram.canvas')).toBe(true);
		expect(hasLinkableFileExtension('photo.png')).toBe(true);
		expect(hasLinkableFileExtension('clip.mp4')).toBe(true);
		expect(hasLinkableFileExtension('song.flac')).toBe(true);
		expect(hasLinkableFileExtension('doc.pdf')).toBe(true);
		expect(hasLinkableFileExtension('data.base')).toBe(true);
		expect(hasLinkableFileExtension('note.md')).toBe(true);
	});

	it('should accept html files', () => {
		expect(hasLinkableFileExtension('page.html')).toBe(true);
		expect(hasLinkableFileExtension('page.htm')).toBe(true);
	});

	it('should accept paths with folders', () => {
		expect(hasLinkableFileExtension('assets/diagram.canvas')).toBe(true);
		expect(hasLinkableFileExtension('a/b/c/photo.JPG')).toBe(true);
	});

	it('should reject non-linkable extensions and non-files', () => {
		expect(hasLinkableFileExtension('report.docx')).toBe(false);
		expect(hasLinkableFileExtension('data.xlsx')).toBe(false);
		expect(hasLinkableFileExtension('archive.zip')).toBe(false);
		expect(hasLinkableFileExtension('plainname')).toBe(false);
		expect(hasLinkableFileExtension('community.cloud.databricks.com')).toBe(false);
		expect(hasLinkableFileExtension('')).toBe(false);
	});
});

// ============================================================================
// fileExtTokenAtCursor Tests
// ============================================================================
describe('fileExtTokenAtCursor', () => {
	it('should find a bare file reference at the cursor', () => {
		const text = 'see diagram.canvas here';
		expect(fileExtTokenAtCursor(text, 8)).toBe('diagram.canvas');
		expect(fileExtTokenAtCursor(text, 4)).toBe('diagram.canvas');
	});

	it('should find a path with folders (no spaces)', () => {
		const text = 'open assets/photo.png now';
		expect(fileExtTokenAtCursor(text, 12)).toBe('assets/photo.png');
	});

	it('should not bleed across whitespace or existing link syntax', () => {
		const text = 'a [[note]] and diagram.canvas';
		expect(fileExtTokenAtCursor(text, 20)).toBe('diagram.canvas');
		// Cursor on prose word, not the file token.
		expect(fileExtTokenAtCursor(text, 0)).toBe(null);
	});

	it('should return null when cursor not on a linkable file token', () => {
		expect(fileExtTokenAtCursor('just some words', 5)).toBe(null);
		expect(fileExtTokenAtCursor('report.docx here', 3)).toBe(null);
	});
});

// ============================================================================
// isAlmostUrl Tests
// ============================================================================
describe('isAlmostUrl', () => {
	it('should return false for empty string', () => {
		expect(isAlmostUrl('')).toBe(false);
	});

	it('should detect common URL typos', () => {
		expect(isAlmostUrl('htp://example.com')).toBe(true);
		expect(isAlmostUrl('htps://example.com')).toBe(true);
		expect(isAlmostUrl('http://example.com')).toBe(true);
		expect(isAlmostUrl('https://example.com')).toBe(true);
	});

	it('should detect www without full URL', () => {
		expect(isAlmostUrl('www:example.com')).toBe(true);
		expect(isAlmostUrl('www.example.com')).toBe(true);
	});

	it('should reject non-URL-like strings', () => {
		expect(isAlmostUrl('example.com')).toBe(false);
		expect(isAlmostUrl('random text')).toBe(false);
	});

	it('should be case insensitive', () => {
		expect(isAlmostUrl('HTTPS://example.com')).toBe(true);
		expect(isAlmostUrl('WWW.example.com')).toBe(true);
	});
});

// ============================================================================
// urlAtCursor Tests
// ============================================================================
describe('urlAtCursor', () => {
	it('should return null if no URL at cursor', () => {
		expect(urlAtCursor('Some text without url', 5)).toBe(null);
	});

	it('should find https URL at cursor position', () => {
		const text = 'Visit https://example.com for more';
		expect(urlAtCursor(text, 10)).toBe('https://example.com');
		expect(urlAtCursor(text, 20)).toBe('https://example.com');
	});

	it('should find www URL at cursor position', () => {
		const text = 'Check www.example.com now';
		expect(urlAtCursor(text, 10)).toBe('www.example.com');
	});

	it('should return null if cursor is outside URL bounds', () => {
		const text = 'Visit https://example.com later';
		expect(urlAtCursor(text, 0)).toBe(null);
		expect(urlAtCursor(text, 30)).toBe(null);
	});

	it('should handle multiple URLs in text', () => {
		const text = 'Visit https://a.com or www.b.com';
		expect(urlAtCursor(text, 10)).toBe('https://a.com');
		expect(urlAtCursor(text, 25)).toBe('www.b.com');
	});

	it('should handle URL boundaries correctly', () => {
		const text = 'https://example.com/path';
		expect(urlAtCursor(text, 0)).toBe('https://example.com/path');
		expect(urlAtCursor(text, 10)).toBe('https://example.com/path');
		expect(urlAtCursor(text, text.length)).toBe('https://example.com/path');
	});

	it('should find a bare multi-dot domain at cursor', () => {
		const text = 'see community.cloud.databricks.com here';
		expect(urlAtCursor(text, 10)).toBe('community.cloud.databricks.com');
		expect(urlAtCursor(text, 4)).toBe('community.cloud.databricks.com');
	});

	it('should not treat plain words or dotted file names as bare-domain URLs', () => {
		expect(urlAtCursor('Some text without url', 5)).toBe(null);
		expect(urlAtCursor('open my.notes.md please', 9)).toBe(null);
		expect(urlAtCursor('the example.com note', 11)).toBe(null);
	});
});

// ============================================================================
// detectMarkdownLinkAtCursor Tests
// ============================================================================
describe('detectMarkdownLinkAtCursor', () => {
	it('should return null if no link at cursor', () => {
		expect(detectMarkdownLinkAtCursor('No links here', 5)).toBe(null);
	});

	it('should detect markdown link at cursor', () => {
		const line = 'Click [here](https://example.com) to continue';
		const result = detectMarkdownLinkAtCursor(line, 15);
		expect(result?.link.text).toBe('here');
		expect(result?.link.destination).toBe('https://example.com');
		expect(result?.link.isWiki).toBe(false);
		expect(result?.link.isEmbed).toBe(false);
	});

	it('should detect embedded markdown link', () => {
		const line = 'Image: ![alt](image.png) here';
		const result = detectMarkdownLinkAtCursor(line, 10);
		expect(result?.link.text).toBe('alt');
		expect(result?.link.destination).toBe('image.png');
		expect(result?.link.isEmbed).toBe(true);
	});

	it('should detect link at start position', () => {
		const line = '[link](dest) and more';
		const result = detectMarkdownLinkAtCursor(line, 0);
		expect(result?.link.text).toBe('link');
		expect(result?.link.destination).toBe('dest');
	});

	it('should return null if cursor is outside link', () => {
		const line = 'Text [link](dest) text';
		expect(detectMarkdownLinkAtCursor(line, 0)).toBe(null);
		expect(detectMarkdownLinkAtCursor(line, 20)).toBe(null);
	});

	it('should set enteredFromLeft for cursor near start', () => {
		const line = '[link](dest)';
		const result = detectMarkdownLinkAtCursor(line, 1);
		expect(result?.enteredFromLeft).toBe(true);
	});

	it('should calculate correct start and end positions', () => {
		const line = 'prefix [link](dest) suffix';
		const result = detectMarkdownLinkAtCursor(line, 12);
		expect(result?.start).toBe(7);
		expect(result?.end).toBe(19); // '[link](dest)' is 12 chars, 7 + 12 = 19
	});

	it('should handle embedded link position correctly', () => {
		const line = 'prefix ![alt](img.png) suffix';
		const result = detectMarkdownLinkAtCursor(line, 8);
		expect(result?.start).toBe(7);
		expect(result?.link.isEmbed).toBe(true);
	});

	// Tests for fix: embed detection when cursor is on the ! prefix
	it('should detect embedded markdown link when cursor is on the ! prefix', () => {
		const line = '![alt](image.png)';
		const result = detectMarkdownLinkAtCursor(line, 0);
		expect(result).not.toBeNull();
		expect(result?.link.isEmbed).toBe(true);
		expect(result?.link.text).toBe('alt');
		expect(result?.link.destination).toBe('image.png');
		expect(result?.start).toBe(0);
	});

	it('should detect embedded markdown link when cursor is at start of ! prefix with surrounding text', () => {
		const line = 'See ![img](pic.png) here';
		const result = detectMarkdownLinkAtCursor(line, 4); // Position of !
		expect(result).not.toBeNull();
		expect(result?.link.isEmbed).toBe(true);
		expect(result?.start).toBe(4);
	});

	it('should include ! in the detected range for embedded markdown links', () => {
		const line = 'text ![alt](dest) more';
		const result = detectMarkdownLinkAtCursor(line, 5); // On the !
		expect(result?.start).toBe(5); // Should start at !, not at [
		// ![alt](dest) is 12 chars: ! + [ + alt + ] + ( + dest + ) = 1+1+3+1+1+4+1 = 12
		expect(result?.end).toBe(17); // 5 + 12 = 17
		expect(result?.link.isEmbed).toBe(true);
	});

	// Empty display text: [](dest) — the link text is empty but the destination
	// is complete. Edit Link must still detect this so it opens pre-filled with
	// the destination instead of falling back to "create new link" mode.
	it('should detect an empty-text markdown link [](dest)', () => {
		const line = '[](https://example.com)';
		const result = detectMarkdownLinkAtCursor(line, 1);
		expect(result).not.toBeNull();
		expect(result?.link.text).toBe('');
		expect(result?.link.destination).toBe('https://example.com');
		expect(result?.link.isWiki).toBe(false);
		expect(result?.start).toBe(0);
		expect(result?.end).toBe(23);
	});

	it('should detect an empty-text markdown link mid-line', () => {
		const line = 'foo [](bar) baz';
		const result = detectMarkdownLinkAtCursor(line, 5);
		expect(result?.link.text).toBe('');
		expect(result?.link.destination).toBe('bar');
		expect(result?.start).toBe(4);
		expect(result?.end).toBe(11);
	});

	it('should detect an empty-text embed markdown link ![](dest)', () => {
		const line = '![](image.png)';
		const result = detectMarkdownLinkAtCursor(line, 2);
		expect(result?.link.text).toBe('');
		expect(result?.link.destination).toBe('image.png');
		expect(result?.link.isEmbed).toBe(true);
	});
});

// ============================================================================
// detectWikiLinkAtCursor Tests
// ============================================================================
describe('detectWikiLinkAtCursor', () => {
	it('should return null if no link at cursor', () => {
		expect(detectWikiLinkAtCursor('No links here', 5)).toBe(null);
	});

	it('should detect basic wiki link at cursor', () => {
		const line = 'See [[Notes]] for details';
		const result = detectWikiLinkAtCursor(line, 8);
		expect(result?.link.text).toBe('Notes');
		expect(result?.link.destination).toBe('Notes');
		expect(result?.link.isWiki).toBe(true);
		expect(result?.link.isEmbed).toBe(false);
	});

	it('should detect wiki link with display text', () => {
		const line = 'Go to [[file|display text]] now';
		const result = detectWikiLinkAtCursor(line, 15);
		expect(result?.link.destination).toBe('file');
		expect(result?.link.text).toBe('display text');
	});

	it('should detect embedded wiki link', () => {
		const line = 'Image ![[photo.png]] here';
		const result = detectWikiLinkAtCursor(line, 10);
		expect(result?.link.isEmbed).toBe(true);
		expect(result?.link.destination).toBe('photo.png');
	});

	it('should detect wiki link with heading reference', () => {
		const line = 'Link [[file#heading]] text';
		const result = detectWikiLinkAtCursor(line, 10);
		expect(result?.link.destination).toBe('file#heading');
	});

	it('should handle multiple wiki links', () => {
		const line = '[[first]] and [[second]]';
		const result1 = detectWikiLinkAtCursor(line, 3);
		const result2 = detectWikiLinkAtCursor(line, 18);
		expect(result1?.link.destination).toBe('first');
		expect(result2?.link.destination).toBe('second');
	});

	it('should calculate correct start and end positions', () => {
		const line = 'prefix [[link]] suffix';
		const result = detectWikiLinkAtCursor(line, 10);
		expect(result?.start).toBe(7);
		expect(result?.end).toBe(15); // '[[link]]' is 8 chars, 7 + 8 = 15
	});

	it('should set enteredFromLeft for cursor near start', () => {
		const line = '[[link]]';
		const result = detectWikiLinkAtCursor(line, 2);
		expect(result?.enteredFromLeft).toBe(true);
	});

	it('should return null if cursor is outside link', () => {
		const line = 'Text [[link]] text';
		expect(detectWikiLinkAtCursor(line, 0)).toBe(null);
		expect(detectWikiLinkAtCursor(line, 15)).toBe(null);
	});

	// Tests for fix: embed detection when cursor is on the ! prefix
	it('should detect embedded wiki link when cursor is on the ! prefix', () => {
		const line = '![[image.png]]';
		const result = detectWikiLinkAtCursor(line, 0);
		expect(result).not.toBeNull();
		expect(result?.link.isEmbed).toBe(true);
		expect(result?.link.destination).toBe('image.png');
		expect(result?.start).toBe(0);
	});

	it('should detect embedded wiki link when cursor is at start of ! prefix with surrounding text', () => {
		const line = 'See ![[photo.jpg]] here';
		const result = detectWikiLinkAtCursor(line, 4); // Position of !
		expect(result).not.toBeNull();
		expect(result?.link.isEmbed).toBe(true);
		expect(result?.start).toBe(4);
	});

	it('should include ! in the detected range for embedded wiki links', () => {
		const line = 'text ![[file]] more';
		const result = detectWikiLinkAtCursor(line, 5); // On the !
		expect(result?.start).toBe(5); // Should start at !, not at [[
		expect(result?.end).toBe(14); // Should end after ]]
		expect(result?.link.isEmbed).toBe(true);
	});

	it('should correctly identify non-embedded wiki link at start of line', () => {
		const line = '[[regular-link]]';
		const result = detectWikiLinkAtCursor(line, 0);
		expect(result).not.toBeNull();
		expect(result?.link.isEmbed).toBe(false);
		expect(result?.start).toBe(0);
	});

	it('should detect embedded wiki link with display text when cursor on !', () => {
		const line = '![[file.md|Display Text]]';
		const result = detectWikiLinkAtCursor(line, 0);
		expect(result).not.toBeNull();
		expect(result?.link.isEmbed).toBe(true);
		expect(result?.link.destination).toBe('file.md');
		expect(result?.link.text).toBe('Display Text');
	});
});

// ============================================================================
// detectLinkAtCursor Tests
// ============================================================================
describe('detectLinkAtCursor', () => {
	it('should detect markdown link', () => {
		const line = 'Visit [example](https://example.com)';
		const result = detectLinkAtCursor(line, 15);
		expect(result?.link.isWiki).toBe(false);
	});

	it('should detect wiki link if markdown not found', () => {
		const line = 'See [[Notes]]';
		const result = detectLinkAtCursor(line, 6);
		expect(result?.link.isWiki).toBe(true);
	});

	it('should return null if no link found', () => {
		expect(detectLinkAtCursor('No links', 2)).toBe(null);
	});

	it('should prefer markdown over wiki link', () => {
		const line = '[text](dest)';
		const result = detectLinkAtCursor(line, 3);
		expect(result?.link.isWiki).toBe(false);
	});

	// Empty-text links must be detected so Edit Link opens pre-filled with the
	// existing destination instead of an empty "create new link" form.
	it('should detect an empty-text markdown link [](dest)', () => {
		const line = '[](https://example.com)';
		const result = detectLinkAtCursor(line, 1);
		expect(result?.link.isWiki).toBe(false);
		expect(result?.link.text).toBe('');
		expect(result?.link.destination).toBe('https://example.com');
	});

	it('should detect an empty-alias wikilink [[Note|]]', () => {
		const line = '[[Note|]]';
		const result = detectLinkAtCursor(line, 7);
		expect(result?.link.isWiki).toBe(true);
		expect(result?.link.text).toBe('');
		expect(result?.link.destination).toBe('Note');
	});
});

// ============================================================================
// determineLinkFromContext Tests
// ============================================================================
describe('determineLinkFromContext', () => {
	it('should use URL from selection', () => {
		const context = {
			selection: 'https://example.com',
			clipboardText: '',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.destination).toBe('https://example.com');
		expect(result.isWiki).toBe(false);
	});

	it('should normalize www URLs', () => {
		const context = {
			selection: 'www.example.com',
			clipboardText: '',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.destination).toBe('https://www.example.com');
		expect(result.conversionNotice).toContain('converted');
	});

	it('should use clipboard URL if provided', () => {
		const context = {
			selection: '',
			clipboardText: 'https://example.com',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.destination).toBe('https://example.com');
		expect(result.text).toBe('https://example.com');
	});

	it('should use cursor URL if available', () => {
		const context = {
			selection: '',
			clipboardText: 'Link text',
			cursorUrl: 'https://example.com',
			line: 'Visit https://example.com now',
			cursorCh: 15
		};
		const result = determineLinkFromContext(context);
		expect(result.destination).toBe('https://example.com');
		expect(result.text).toBe('https://example.com');
	});

	it('should promote a bare-domain cursor URL to a markdown web link when no note matches', () => {
		const context = {
			selection: '',
			clipboardText: '',
			cursorUrl: 'community.cloud.databricks.com',
			line: 'see community.cloud.databricks.com here',
			cursorCh: 10,
			cursorUrlResolvesToNote: false,
		};
		const result = determineLinkFromContext(context);
		expect(result.isWiki).toBe(false);
		expect(result.destination).toBe('https://community.cloud.databricks.com');
	});

	it('should make a wikilink to the note when a bare-domain cursor URL matches an existing note', () => {
		const context = {
			selection: '',
			clipboardText: '',
			cursorUrl: 'community.cloud.databricks.com',
			line: 'see community.cloud.databricks.com here',
			cursorCh: 10,
			cursorUrlResolvesToNote: true,
		};
		const result = determineLinkFromContext(context);
		expect(result.isWiki).toBe(true);
		expect(result.destination).toBe('community.cloud.databricks.com');
		expect(result.text).toBe('community.cloud.databricks.com');
		expect(result.conversionNotice).toBe(null);
	});

	it('should make a wikilink to a file when cursorFileLink is provided', () => {
		const context = {
			selection: '',
			clipboardText: '',
			cursorUrl: null,
			line: 'see diagram.canvas here',
			cursorCh: 8,
			cursorFileLink: 'diagram.canvas',
		};
		const result = determineLinkFromContext(context);
		expect(result.isWiki).toBe(true);
		expect(result.destination).toBe('diagram.canvas');
		expect(result.text).toBe('diagram.canvas');
		expect(result.conversionNotice).toBe(null);
	});

	it('should still promote an explicit-scheme cursor URL even if a same-named note exists', () => {
		const context = {
			selection: '',
			clipboardText: '',
			cursorUrl: 'www.example.com',
			line: 'see www.example.com here',
			cursorCh: 8,
			// Explicit www. URL: web intent regardless of note resolution.
			cursorUrlResolvesToNote: true,
		};
		const result = determineLinkFromContext(context);
		expect(result.isWiki).toBe(false);
		expect(result.destination).toBe('https://www.example.com');
	});

	it('should use selection as link text with clipboard destination', () => {
		const context = {
			selection: 'My Link',
			clipboardText: 'https://example.com',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.text).toBe('My Link');
		expect(result.destination).toBe('https://example.com');
	});

	it('should parse wiki link from clipboard', () => {
		const context = {
			selection: 'Link text',
			clipboardText: '[[file.md]]',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.destination).toBe('file.md');
		expect(result.isWiki).toBe(true);
	});

	it('should use clipboard text as destination when no link parsed', () => {
		const context = {
			selection: 'My Link',
			clipboardText: 'simple_destination',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.text).toBe('My Link');
		expect(result.destination).toBe('simple_destination');
	});

	it('should create wiki link by default with empty fields when clipboard has plain text', () => {
		const context = {
			selection: '',
			clipboardText: 'Notes',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.isWiki).toBe(true);
		// Plain clipboard text no longer autofills link text (too likely to be stale/unrelated)
		expect(result.text).toBe('');
		expect(result.destination).toBe('');
	});

	it('should leave both fields empty when no selection, no URL, clipboard has plain text (whitespace)', () => {
		const context = {
			selection: '',
			clipboardText: '   ',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.text).toBe('');
		expect(result.destination).toBe('');
		expect(result.isWiki).toBe(true);
		expect(result.shouldSelectText).toBe(false);
		expect(result.conversionNotice).toBeNull();
	});

	it('should leave both fields empty when clipboard is empty', () => {
		const context = {
			selection: '',
			clipboardText: '',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.text).toBe('');
		expect(result.destination).toBe('');
		expect(result.isWiki).toBe(true);
		expect(result.shouldSelectText).toBe(false);
		expect(result.conversionNotice).toBeNull();
	});

	it('should use clipboard plain text as destination when selection is present', () => {
		// When there IS a selection, clipboard plain text goes to destination (unchanged)
		const context = {
			selection: 'My Link Text',
			clipboardText: 'simple-dest',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.text).toBe('My Link Text');
		expect(result.destination).toBe('simple-dest');
		expect(result.isWiki).toBe(true);
		expect(result.shouldSelectText).toBe(false);
		expect(result.conversionNotice).toBeNull();
	});

	it('should use wikilink from clipboard when no selection', () => {
		// Only the no-selection+plain-text case changed; links still work
		const context = {
			selection: '',
			clipboardText: '[[My Note]]',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.text).toBe('My Note');
		expect(result.destination).toBe('My Note');
		expect(result.isWiki).toBe(true);
		expect(result.conversionNotice).toBe('Used text & destination from link in clipboard');
	});

	it('should set shouldSelectText flag for URLs', () => {
		const context = {
			selection: 'https://example.com',
			clipboardText: '',
			cursorUrl: null,
			line: '',
			cursorCh: 0
		};
		const result = determineLinkFromContext(context);
		expect(result.shouldSelectText).toBe(true);
	});

	// ── OneNote / custom URI scheme clipboard scenarios ──────────────────────

	it('no selection: single onenote: URL in clipboard goes to dest, type=markdown', () => {
		const context = {
			selection: '',
			clipboardText: 'onenote:https://d.docs.live.net/abc/path',
			cursorUrl: null,
			line: '',
			cursorCh: 0,
		};
		const result = determineLinkFromContext(context);
		expect(result.destination).toBe('onenote:https://d.docs.live.net/abc/path');
		expect(result.isWiki).toBe(false);
		expect(result.shouldSelectText).toBe(true);
	});

	it('no selection: multi-line OneNote clipboard, onenote: line preferred over https', () => {
		const clipboard =
			'https://onedrive.live.com/view.aspx?resid=4BBD96B3698748F8%21214&id=documents&wd=target%28%29&end\n' +
			'onenote:https://d.docs.live.net/4bbd96b3698748f8/Documents/path&end';
		const context = {
			selection: '',
			clipboardText: clipboard,
			cursorUrl: null,
			line: '',
			cursorCh: 0,
		};
		const result = determineLinkFromContext(context);
		expect(result.destination).toBe('onenote:https://d.docs.live.net/4bbd96b3698748f8/Documents/path');
		expect(result.isWiki).toBe(false);
		expect(result.shouldSelectText).toBe(true);
	});

	it('with selection: selection→text, onenote: clipboard→dest, type=markdown', () => {
		const context = {
			selection: 'My OneNote Page',
			clipboardText: 'onenote:https://d.docs.live.net/abc/path',
			cursorUrl: null,
			line: '',
			cursorCh: 0,
		};
		const result = determineLinkFromContext(context);
		expect(result.text).toBe('My OneNote Page');
		expect(result.destination).toBe('onenote:https://d.docs.live.net/abc/path');
		expect(result.isWiki).toBe(false);
	});

	it('with selection: selection→text, multi-line OneNote clipboard→dest, type=markdown', () => {
		const clipboard =
			'https://onedrive.live.com/view.aspx?resid=4BBD96B3698748F8%21214&end\n' +
			'onenote:https://d.docs.live.net/4bbd96b3698748f8/Documents/path&end';
		const context = {
			selection: 'My Page',
			clipboardText: clipboard,
			cursorUrl: null,
			line: '',
			cursorCh: 0,
		};
		const result = determineLinkFromContext(context);
		expect(result.text).toBe('My Page');
		expect(result.destination).toBe('onenote:https://d.docs.live.net/4bbd96b3698748f8/Documents/path');
		expect(result.isWiki).toBe(false);
	});
});

// ============================================================================
// validateLinkDestination Tests
// ============================================================================
describe('validateLinkDestination', () => {
	it('should reject URL in wikilink', () => {
		const result = validateLinkDestination('https://example.com', 'Link', true);
		expect(result.isValid).toBe(false);
		expect(result.warnings.some(w => w.severity === 'error')).toBe(true);
		expect(result.shouldHighlightDest).toBe(true);
	});

	it('should accept URL in markdown link', () => {
		const result = validateLinkDestination('https://example.com', 'Link', false);
		expect(result.isValid).toBe(true);
	});

	it('should warn about invalid wiki characters', () => {
		const result = validateLinkDestination('file|name', 'Link', true);
		expect(result.isValid).toBe(false);
		expect(result.shouldHighlightDest).toBe(true);
	});

	it('should suggest format conversion for invalid wikilink dest', () => {
		// 'file^name' is invalid for wikilinks (caret forbidden in filename),
		// but wikiToMarkdown converts it to 'file%5Ename' which is different,
		// so a conversion suggestion should appear.
		const result = validateLinkDestination('file^name', 'Link', true);
		expect(result.shouldHighlightDest).toBe(true);
		expect(result.warnings.some(w => w.severity === 'caution')).toBe(true);
	});

	it('should accept spaces in wikilink destinations', () => {
		// Spaces are valid in wikilinks
		const result = validateLinkDestination('file with spaces', 'Link', true);
		expect(result.isValid).toBe(true);
		expect(result.shouldHighlightDest).toBe(false);
	});

	it('should warn about long destinations', () => {
		const longDest = 'a'.repeat(501);
		const result = validateLinkDestination(longDest, 'Link', false);
		expect(result.warnings.some(w => w.text.includes('very long'))).toBe(true);
		expect(result.shouldHighlightDest).toBe(true);
	});

	it('should warn about almost-URLs', () => {
		const result = validateLinkDestination('htp://example.com', 'Link', false);
		expect(result.warnings.some(w => w.text.includes('typos'))).toBe(true);
	});

	it('should accept valid wikilink destination', () => {
		const result = validateLinkDestination('Notes#heading', 'Link', true);
		expect(result.isValid).toBe(true);
	});

	it('should NOT warn for wikilink with path, .md extension, and heading with space', () => {
		// Test case: [[test-notes/Note-08.md#Note Eight |Note Eight]]
		const dest = 'test-notes/Note-08.md#Note Eight';
		const text = 'Note Eight';
		const result = validateLinkDestination(dest, text, true);
		
		// Key assertions: no warning about invalid wikilink
		expect(result.isValid).toBe(true);
		expect(result.warnings.some(w => w.text.includes('Invalid WikiLink'))).toBe(false);
		expect(result.shouldHighlightDest).toBe(false);
	});

	it('should accept valid markdown destination', () => {
		const result = validateLinkDestination('path/to/file.md', 'Link', false);
		expect(result.isValid).toBe(true);
	});

	it('should NOT warn about external URL for a scheme-less bare-domain wikilink (valid note target)', () => {
		// A bare-domain-shaped string with no scheme is a legitimate wikilink note
		// name, even if no note exists yet — Obsidian links to not-yet-created notes.
		const result = validateLinkDestination('community.cloud.databricks.com', 'Link', true, false, undefined, false);
		expect(result.warnings.some(w => w.text.includes('cannot link to external URLs'))).toBe(false);
		// And it should not be flagged as an invalid wikilink destination either.
		expect(result.warnings.some(w => w.text.includes('Invalid WikiLink'))).toBe(false);
	});

	it('should still warn when a wikilink destination is an explicit http(s):// URL', () => {
		const result = validateLinkDestination('https://example.com', 'Link', true, false, undefined, false);
		expect(result.warnings.some(w => w.text.includes('cannot link to external URLs'))).toBe(true);
	});

	it('should still warn when a wikilink destination is an explicit www. URL', () => {
		const result = validateLinkDestination('www.example.com', 'Link', true, false, undefined, false);
		expect(result.warnings.some(w => w.text.includes('cannot link to external URLs'))).toBe(true);
	});

	it('should NOT warn about URL when an explicit-URL wikilink resolves to a note', () => {
		const result = validateLinkDestination('https://example.com', 'Link', true, false, undefined, true);
		expect(result.warnings.some(w => w.text.includes('cannot link to external URLs'))).toBe(false);
	});

	it('should not have errors when empty destination', () => {
		const result = validateLinkDestination('', 'Link', true);
		expect(result.isValid).toBe(true);
		expect(result.warnings.length).toBe(0);
	});

	it('should correctly set highlight flags', () => {
		const result = validateLinkDestination('file|name', 'Text', true);
		expect(result.shouldHighlightDest).toBe(true);
		expect(result.shouldHighlightText).toBe(false);
	});
});

// ============================================================================
// computeDisplayedTextRange Tests
// ============================================================================
describe('computeDisplayedTextRange', () => {
	describe('markdown links', () => {
		it('should compute range for basic markdown link', () => {
			// [text](dest) - displayed text is "text"
			// "Click [here](https://example.com) now"
			//       ^    ^                       ^
			//       6    11                      33
			// [here] is 6 chars, (https://example.com) is 21 chars
			// Total: 27 chars, linkEnd = 6 + 27 = 33
			const line = 'Click [here](https://example.com) now';
			const result = computeDisplayedTextRange(line, 10); // cursor on 'here'
			expect(result).toEqual({
				linkStart: 6,
				linkEnd: 33,
				displayedTextStart: 7,
				displayedTextEnd: 11
			});
		});

		it('should compute range for embedded markdown link', () => {
			// ![alt](image.png) - displayed text is "alt"
			// "See ![photo](img.png) here"
			//     ^          ^
			//     4          21
			// ![photo] is 8 chars, (img.png) is 9 chars
			// Total: 17 chars, linkEnd = 4 + 17 = 21
			const line = 'See ![photo](img.png) here';
			const result = computeDisplayedTextRange(line, 8); // cursor on 'photo'
			expect(result).toEqual({
				linkStart: 4,
				linkEnd: 21,
				displayedTextStart: 6,
				displayedTextEnd: 11
			});
		});

		it('should compute range for markdown link at start of line', () => {
			const line = '[link](dest) text';
			const result = computeDisplayedTextRange(line, 3);
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 12,
				displayedTextStart: 1,
				displayedTextEnd: 5
			});
		});

		it('should compute range for markdown link with empty text', () => {
			// Note: The regex requires at least one character in the text portion
			// So `[]()` won't match. Use a minimal link with one character.
			const line = '[x](dest)';
			const result = computeDisplayedTextRange(line, 1);
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 9,
				displayedTextStart: 1,
				displayedTextEnd: 2
			});
		});
	});

	describe('wiki links', () => {
		it('should compute range for basic wiki link', () => {
			// [[file]] - displayed text is "file"
			const line = 'See [[Notes]] here';
			const result = computeDisplayedTextRange(line, 8); // cursor on 'Notes'
			expect(result).toEqual({
				linkStart: 4,
				linkEnd: 13,
				displayedTextStart: 6,
				displayedTextEnd: 11
			});
		});

		it('should compute range for wiki link with display text', () => {
			// [[dest|text]] - displayed text is "text"
			// "Go to [[file.md|My Note]] now"
			//       ^               ^
			//       6               25
			// Inner content: "file.md|My Note" (positions 8-24, but 0-indexed in innerContent)
			// Pipe at position 7 in innerContent (position 15 in line)
			// Display text starts at position 16 in line
			const line = 'Go to [[file.md|My Note]] now';
			const result = computeDisplayedTextRange(line, 20); // cursor on 'My Note'
			expect(result).toEqual({
				linkStart: 6,
				linkEnd: 25,
				displayedTextStart: 16,
				displayedTextEnd: 23
			});
		});

		it('should compute range for embedded wiki link', () => {
			// ![[image.png]] - displayed text is "image.png"
			// "See ![[photo.jpg]] here"
			//     ^              ^
			//     4              18
			// Inner content: "photo.jpg" (positions 7-15 in line)
			const line = 'See ![[photo.jpg]] here';
			const result = computeDisplayedTextRange(line, 10); // cursor on 'photo'
			expect(result).toEqual({
				linkStart: 4,
				linkEnd: 18,
				displayedTextStart: 7,
				displayedTextEnd: 16
			});
		});

		it('should compute range for embedded wiki link with display text', () => {
			// ![[file|text]] - displayed text is "text"
			const line = '![[img.png|My Photo]]';
			const result = computeDisplayedTextRange(line, 15); // cursor on 'My Photo'
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 21,
				displayedTextStart: 11,
				displayedTextEnd: 19
			});
		});

		it('should compute range for wiki link at start of line', () => {
			const line = '[[link]] text';
			const result = computeDisplayedTextRange(line, 3);
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 8,
				displayedTextStart: 2,
				displayedTextEnd: 6
			});
		});
	});

	// ── Opt-in shortenHeadingLinks option: mirrors findWikiLinkSyntaxRanges()
	// in linkSyntaxHider.ts so the "Skip Link" command lands on the same
	// visible-text boundary the editor keeps steady when the option is on.
	describe('shortenHeadingLinks option', () => {
		it('defaults to the full destination when the option is omitted', () => {
			const line = '[[2023-08-19#Outliner plugin]]';
			const result = computeDisplayedTextRange(line, 5);
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 30,
				displayedTextStart: 2,
				displayedTextEnd: 28
			});
		});

		it('shortens to just the heading text when enabled', () => {
			const line = '[[2023-08-19#Outliner plugin]]';
			const result = computeDisplayedTextRange(line, 5, { shortenHeadingLinks: true });
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 30,
				displayedTextStart: 13, // start of "Outliner plugin"
				displayedTextEnd: 28
			});
		});

		it('shortens to just the block ID when enabled', () => {
			const line = '[[Note#^block-id]]';
			const result = computeDisplayedTextRange(line, 5, { shortenHeadingLinks: true });
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 18,
				displayedTextStart: 8, // start of "block-id"
				displayedTextEnd: 16
			});
		});

		it('does not affect plain file links with no heading/block reference', () => {
			const line = '[[folder/Note]]';
			const result = computeDisplayedTextRange(line, 5, { shortenHeadingLinks: true });
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 15,
				displayedTextStart: 2,
				displayedTextEnd: 13
			});
		});

		it('still uses the alias text when one is present (alias takes precedence)', () => {
			const line = '[[Note#Heading|Alias]]';
			const result = computeDisplayedTextRange(line, 17, { shortenHeadingLinks: true });
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 22,
				displayedTextStart: 15, // start of "Alias"
				displayedTextEnd: 20
			});
		});

		it('does not shorten when heading text is empty (allows visual confirmation while typing)', () => {
			const line = '[[Note#]]';
			const result = computeDisplayedTextRange(line, 5, { shortenHeadingLinks: true });
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 9,
				displayedTextStart: 2, // starts at "Note#"
				displayedTextEnd: 7
			});
		});
	});

	// ── Opt-in shortenFileLinks option: mirrors findWikiLinkSyntaxRanges()
	// in linkSyntaxHider.ts. Independent of shortenHeadingLinks — only
	// affects plain file links without a heading/block reference.
	describe('shortenFileLinks option', () => {
		it('shortens to just the filename when enabled', () => {
			const line = '[[folder/Note]]';
			const result = computeDisplayedTextRange(line, 5, { shortenFileLinks: true });
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 15,
				displayedTextStart: 9, // start of "Note"
				displayedTextEnd: 13
			});
		});

		it('hides everything up to the LAST slash for nested folders', () => {
			const line = '[[a/b/c/Note]]';
			const result = computeDisplayedTextRange(line, 5, { shortenFileLinks: true });
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 14,
				displayedTextStart: 8, // start of "Note"
				displayedTextEnd: 12
			});
		});

		it('does not affect a top-level file link with no slash', () => {
			const line = '[[Note]]';
			const result = computeDisplayedTextRange(line, 5, { shortenFileLinks: true });
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 8,
				displayedTextStart: 2,
				displayedTextEnd: 6
			});
		});

		it('does not affect heading/block references (governed independently by shortenHeadingLinks)', () => {
			const line = '[[folder/Note#Heading]]';
			const result = computeDisplayedTextRange(line, 5, { shortenFileLinks: true });
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 23,
				displayedTextStart: 2, // full destination, unshortened
				displayedTextEnd: 21
			});
		});

		it('still uses the alias text when one is present (alias takes precedence)', () => {
			const line = '[[folder/Note|Alias]]';
			const result = computeDisplayedTextRange(line, 16, { shortenFileLinks: true });
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 21,
				displayedTextStart: 14, // start of "Alias"
				displayedTextEnd: 19
			});
		});

		it('combines with shortenHeadingLinks: heading offset wins when both are enabled', () => {
			const line = '[[folder/Note#Heading]]';
			const result = computeDisplayedTextRange(line, 5, {
				shortenFileLinks: true,
				shortenHeadingLinks: true
			});
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 23,
				displayedTextStart: 14, // start of "Heading"
				displayedTextEnd: 21
			});
		});
	});

	describe('no link at cursor', () => {
		it('should return null when cursor is not in a link', () => {
			const line = 'No links here';
			const result = computeDisplayedTextRange(line, 5);
			expect(result).toBeNull();
		});

		it('should return null when cursor is before link', () => {
			const line = 'Text [link](dest) more';
			const result = computeDisplayedTextRange(line, 2);
			expect(result).toBeNull();
		});

		it('should return null when cursor is after link', () => {
			const line = 'Text [link](dest) more';
			const result = computeDisplayedTextRange(line, 20);
			expect(result).toBeNull();
		});
	});

	describe('edge cases', () => {
		it('should handle cursor at link start', () => {
			const line = '[text](dest)';
			const result = computeDisplayedTextRange(line, 0);
			expect(result).not.toBeNull();
			expect(result?.linkStart).toBe(0);
		});

		it('should handle cursor at link end', () => {
			const line = '[text](dest)';
			const result = computeDisplayedTextRange(line, 12);
			expect(result).not.toBeNull();
			expect(result?.linkEnd).toBe(12);
		});

		it('should handle wiki link with multiple pipes', () => {
			// Only the last pipe is the separator
			// [[file|part1|part2]]
			// Inner content: "file|part1|part2"
			// Last pipe at position 10 in innerContent
			// Display text starts at position 13 in line (2 + 10 + 1)
			const line = '[[file|part1|part2]]';
			const result = computeDisplayedTextRange(line, 17); // cursor on 'part2'
			expect(result).toEqual({
				linkStart: 0,
				linkEnd: 20,
				displayedTextStart: 13,
				displayedTextEnd: 18
			});
		});
	});
});

// ============================================================================
// moveToFront Tests
// ============================================================================
describe('moveToFront', () => {
	it('moves an item from the middle to the front', () => {
		const list = ['a', 'b', 'c', 'd'];
		moveToFront(list, 'c');
		expect(list).toEqual(['c', 'a', 'b', 'd']);
	});

	it('moves an item from the end to the front', () => {
		const list = ['a', 'b', 'c'];
		moveToFront(list, 'c');
		expect(list).toEqual(['c', 'a', 'b']);
	});

	it('is a no-op when the item is already first', () => {
		const list = ['a', 'b', 'c'];
		moveToFront(list, 'a');
		expect(list).toEqual(['a', 'b', 'c']);
	});

	it('is a no-op when the item is not present', () => {
		const list = ['a', 'b', 'c'];
		moveToFront(list, 'z');
		expect(list).toEqual(['a', 'b', 'c']);
	});

	it('is a no-op on an empty list', () => {
		const list: string[] = [];
		moveToFront(list, 'a');
		expect(list).toEqual([]);
	});

	it('works with object references, not just primitives', () => {
		const objA = { id: 'a' };
		const objB = { id: 'b' };
		const objC = { id: 'c' };
		const list = [objA, objB, objC];
		moveToFront(list, objC);
		expect(list).toEqual([objC, objA, objB]);
		expect(list[0]).toBe(objC);
	});

	it('does not move a different object that happens to be structurally equal', () => {
		const objA = { id: 'a' };
		const notInList = { id: 'a' };
		const list = [objA];
		moveToFront(list, notInList);
		expect(list).toEqual([objA]);
		expect(list[0]).toBe(objA);
	});

	it('leaves a single-element list unchanged', () => {
		const list = ['only'];
		moveToFront(list, 'only');
		expect(list).toEqual(['only']);
	});
});
