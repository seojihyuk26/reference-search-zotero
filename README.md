# Reference Search for Zotero

Lightweight Zotero 7–10 plugin for working directly with the **References / Bibliography** section inside PDFs.

[Download the latest release](https://github.com/seojihyuk26/reference-search-zotero/releases/latest) · [Report an issue](https://github.com/seojihyuk26/reference-search-zotero/issues) · MIT licensed

## Key Features

- **Double-click to Open on Web**: Double-click any reference entry in a PDF's References section to open its paper webpage directly (via embedded DOI / arXiv ID or Crossref match), falling back to Google Scholar (or your configured search engine) if no direct link is found.
- **Right-click to Add to Zotero**: Right-click any reference entry in the References section to access **`Add Reference to Zotero`** and **`Open Reference on Web`** in Zotero's native PDF context menu — without interfering with normal text selection or highlighting.
- **Duplicate Check & Collection Support**: Checks for existing DOIs in your library and adds newly imported items to the current paper's collection.
- **Large Book Support**: Optimized for books and theses (up to 5,000 references) with lazy loading via PDF bookmarks / backwards tail scan and inverted-index matching.
- **Configurable Fallback Search Engine**: Customize fallback search engines via `Tools` → `Reference Search Settings...`.

## Installation

**Requirements:** Zotero 7.0–10.x and a PDF with selectable text. Scanned PDFs must be OCR-processed first.

### Install the released XPI (recommended)
1. Download [`ReferenceSearch.xpi`](https://github.com/seojihyuk26/reference-search-zotero/releases/latest/download/ReferenceSearch.xpi) from the latest release. Do not unzip it.
2. In Zotero, open `Tools` → `Plugins`.
3. Drag the downloaded `.xpi` file onto the Plugins window and confirm the installation. If your Zotero version shows a gear menu, you can instead choose `Install Plugin From File...` and select the file.
4. Restart Zotero.

Future updates can be installed from the same release page. The plugin also checks [`update.json`](update.json) for updates.

### Method 2: Development Mode (Extension Proxy)
```powershell
git clone https://github.com/seojihyuk26/reference-search-zotero.git
cd reference-search-zotero
.\proxy.ps1 setup
.\quick.ps1 start
```

## Usage

1. Open a PDF paper in Zotero's built-in PDF reader and scroll to the **References / Bibliography** section at the end.
2. **Double-click** any reference line to open the paper's webpage in your browser (DOI / arXiv / Crossref, or Google Scholar fallback).
3. **Right-click** any reference line (or select a reference containing a DOI / arXiv ID) and click:
   - **`Add Reference to Zotero`** to fetch metadata and import the paper directly into Zotero.
   - **`Open Reference on Web`** to open the paper's webpage.

### Configuration
1. Go to `Tools` → `Reference Search Settings...`.
2. Add, remove, or restore default fallback search engines (the first engine in the list is used for fallback searches; URL template must include `{query}`).

## Troubleshooting

- **Nothing happens when I click a reference:** Make sure the PDF has selectable text and that you are in its References/Bibliography section. OCR is required for scanned pages.
- **The wrong paper opens:** Automatic bibliography matching is not always exact. Use the DOI or arXiv link when one is printed in the reference, and verify the opened page before importing.
- **A reference cannot be added:** The reference may not have enough metadata for DOI/arXiv import or a confident Crossref match. Use `Open Reference on Web` and Zotero Connector as a fallback.
- **The plugin does not load:** Confirm that your Zotero version is 7.0–10.x, restart Zotero, and check `Help` → `Debug Output Logging` for `[Reference Search]` messages.

Please [open an issue](https://github.com/seojihyuk26/reference-search-zotero/issues/new) with your Zotero version, plugin version, a sample citation, and (if possible) a link to the PDF. Do not attach private PDFs or library data.

## Privacy and network access

Reference Search has no analytics, tracking, account system, or developer-operated server. It works locally until you ask it to resolve, open, or import a reference.

- References without a DOI or arXiv identifier may be sent as a bibliographic query to the public **Crossref API**.
- Opening a paper or fallback search sends the identifier or search query to the relevant website or your configured search engine.
- Adding an item uses Zotero's translators and may contact DOI, arXiv, Crossref, or publisher services to retrieve public metadata.

No PDF file or Zotero library is uploaded by this plugin. External services have their own privacy policies.

## Limitations

- Citation layout and metadata quality vary; always verify automatic matches and imported metadata.
- Text extraction is required, so image-only PDFs need OCR first.
- Very large bibliographies may take longer to scan depending on the PDF and computer.

## Development

### Requirements
- Zotero 7.0 – 10.x
- PowerShell (Windows)

### Commands
```powershell
# Setup Proxy
.\proxy.ps1 setup

# Start Zotero (Purge Cache)
.\quick.ps1 start

# Build XPI
.\build.ps1
```

## License

Copyright (c) 2026 Jihyuk Seo. Released under the [MIT License](LICENSE).
