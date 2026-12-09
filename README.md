# Reference Search

[![Zotero Plugins grade](https://zoteroplugins.org/badge/reference-search-zotero.svg)](https://zoteroplugins.org/p/reference-search-zotero)
[![Listed in Zotero Chinese](https://zotero-chinese.com/badges/listed.svg)](https://zotero-chinese.com/plugins/)

**Double-click any line in a PDF's References section to open it on the web. Right-click to add it to your Zotero library.**

![Workflow](assets/demo.gif)

Zotero 7.0-10.x | Needs a PDF with selectable text (scanned PDFs must be OCR-ed first) | No accounts, no analytics

## Install (1 minute)

1. Download `ReferenceSearch.xpi` from the [latest release](https://github.com/seojihyuk26/reference-search-zotero/releases/latest)
2. In Zotero: **Tools -> Plugins**
3. Drag the `.xpi` onto that window and confirm

That's it. Later updates arrive automatically through Zotero's auto-update.

## Use

1. Open a PDF in Zotero's built-in reader
2. Jump to the **References / Bibliography** section
3. **Double-click** a reference -> its paper opens on the web (DOI, arXiv, Crossref, or a fallback search engine)
4. **Right-click** a reference -> **Add to Zotero library**

## Settings

**Tools -> Reference Search Settings...** - add, remove, or restore fallback search engines. The first engine in the list is used when no DOI/arXiv id is found; its URL template must contain `{query}`.

## If nothing happens

- Check the PDF has selectable text: scanned/image-only PDFs need OCR first
- Matches are guessed from the reference text (title/DOI/arXiv), so confirm imported metadata before trusting it

## What it talks to

Nothing, unless you click a reference. Then only: doi.org, arxiv.org, api.crossref.org, or your chosen search engine.

## License

MIT (c) 2026 Jihyuk Seo - see [LICENSE](LICENSE)

## Development

Windows + PowerShell. `.\proxy.ps1 setup` then `.\quick.ps1 start`; build the XPI with `.\build.ps1`.