// Zotero Reference Search Plugin v1.3.0 (Slim Coordinator)
// Double-click a reference in References -> Open paper webpage (or fallback search)
// Right-click a reference in References  -> Add to Zotero / Open on Web
// Optimized for both papers and large books (1,000+ references, < 3s parse).

var ReferenceSearch = {
	id: '',
	version: '',
	rootURI: '',
	_scannerTimer: null,
	_readerListenersRegistered: false,
	_attachedDocs: new WeakMap(),
	_cleanupEntries: [],
	_pdfCache: new Map(),
	_pendingParses: new Map(),
	_boundToolbarHandler: null,
	_boundContextMenuHandler: null,
	_lastDblClickTs: 0,
	_lastOpenRef: null,
	logEvents: [],

	BOOK_PAGE_THRESHOLD: 40,
	BATCH_CONCURRENCY: 8,

	// ============================================================
	//  Lifecycle & Logging
	// ============================================================

	init: function (options) {
		this.id = options.id || 'reference-search@zotero.org';
		this.version = options.version || '1.3.2';
		this.rootURI = options.rootURI || '';
		if (this.rootURI && !this.rootURI.endsWith('/')) {
			this.rootURI += '/';
		}
		this.log('Reference Search v' + this.version + ' initialized');
	},

	consoleLog: function (msg) {
		try {
			const win = (typeof Zotero !== 'undefined' && Zotero.getMainWindow) ? Zotero.getMainWindow() : null;
			if (win && win.console && typeof win.console.log === 'function') {
				win.console.log('[Reference Search] ' + msg);
				return;
			}
			if (typeof Services !== 'undefined' && Services.console) {
				Services.console.logStringMessage('[Reference Search] ' + msg);
			}
		} catch (_) {}
	},

	log: function (msg) {
		const timestamp = new Date().toISOString().split('T')[1].replace('Z', '');
		const entry = '[RS] ' + timestamp + ' ' + msg;
		try {
			this.logEvents.push(entry);
			if (this.logEvents.length > 300) {
				this.logEvents.splice(0, this.logEvents.length - 300);
			}
			if (typeof Zotero !== 'undefined' && Zotero.debug) {
				Zotero.debug('Reference Search: ' + entry);
			}
			if (typeof dump === 'function') {
				dump('Reference Search: ' + entry + '\n');
			}
			this.consoleLog(msg);
		} catch (_) {}
	},

	main: async function () {
		this.log('main() started');
		this.registerReaderEvents();
		this.addToAllWindows();
		this.attachAllOpenReaders();

		if (!this._scannerTimer) {
			this._scannerTimer = setInterval(() => this.attachAllOpenReaders(), 2500);
		}
	},

	shutdown: async function () {
		this.log('shutdown() started');
		if (this._scannerTimer) {
			clearInterval(this._scannerTimer);
			this._scannerTimer = null;
		}
		this.unregisterReaderEvents();
		this.detachAllOpenReaders();
		this.removeFromAllWindows();
		this._pdfCache.clear();
		this._pendingParses.clear();
		if (typeof ReferenceResolver !== 'undefined') {
			ReferenceResolver.clearCache();
		}
	},

	// ============================================================
	//  Preferences & Windows
	// ============================================================

	getEngines: function () {
		const str = Zotero.Prefs.get('extensions.reference-search.engines');
		let engines = [];
		try {
			if (str) engines = JSON.parse(str);
		} catch (_) {}
		if (!engines || !engines.length) {
			return [
				{ id: 'google-scholar', label: 'Google Scholar', url: 'https://scholar.google.com/scholar?q={query}' },
				{ id: 'arxiv', label: 'arXiv', url: 'https://arxiv.org/search/?query={query}&searchtype=all' },
				{ id: 'semantic-scholar', label: 'Semantic Scholar', url: 'https://www.semanticscholar.org/search?q={query}' }
			];
		}
		return engines;
	},

	openPreferences: function () {
		const win = Zotero.getMainWindow();
		if (!win) return;
		win.openDialog(
			this.rootURI + 'prefs.xhtml',
			'ref-search-prefs',
			'chrome,centerscreen,resizable=yes,width=620,height=480',
			Zotero
		);
	},

	addToAllWindows: function () {
		try {
			Zotero.getMainWindows().forEach(w => this.addToWindow(w));
		} catch (e) {
			this.log('addToAllWindows error: ' + e);
		}
	},

	removeFromAllWindows: function () {
		try {
			Zotero.getMainWindows().forEach(w => this.removeFromWindow(w));
		} catch (e) {
			this.log('removeFromAllWindows error: ' + e);
		}
	},

	addToWindow: function (window) {
		if (!window || !window.document) return;
		this.addToolsMenuCommand(window);
		try {
			if (!window.ReferenceSearch) {
				window.ReferenceSearch = this;
			}
		} catch (e) {
			this.log('Global exposure failed: ' + e);
		}
	},

	removeFromWindow: function (window) {
		try {
			if (window && window.document) {
				window.document.querySelectorAll('.ref-search-item').forEach(el => el.remove());
			}
			if (window && window.ReferenceSearch === this) {
				delete window.ReferenceSearch;
			}
		} catch (e) {
			this.log('removeFromWindow error: ' + e);
		}
	},

	addToolsMenuCommand: function (window) {
		try {
			const doc = window.document;
			const toolsMenu = doc.getElementById('menu_ToolsPopup') || doc.getElementById('menu_Tools');
			if (!toolsMenu) return;
			const addItem = (id, label, fn) => {
				if (doc.getElementById(id)) return;
				const mi = doc.createXULElement ? doc.createXULElement('menuitem') : doc.createElement('menuitem');
				mi.id = id;
				mi.setAttribute('label', label);
				mi.setAttribute('class', 'ref-search-item');
				mi.addEventListener('command', fn);
				toolsMenu.appendChild(mi);
			};
			addItem('ref-search-force-item', 'Reference Search: Re-scan Active PDF', () => this.forceProcess());
			addItem('ref-search-prefs-item', 'Reference Search Settings...', () => this.openPreferences());
			addItem('ref-search-debugdump-item', 'Reference Search: Debug Info', () => this.debugDump());
		} catch (e) {
			this.log('addToolsMenuCommand error: ' + e);
		}
	},

	// ============================================================
	//  Zotero Reader Hooks & Event Delegation
	// ============================================================

	registerReaderEvents: function () {
		if (this._readerListenersRegistered) return;
		if (!Zotero.Reader || !Zotero.Reader.registerEventListener) {
			this.log('Zotero.Reader.registerEventListener not available');
			return;
		}
		this._boundToolbarHandler = ({ reader }) => {
			if (!reader) return;
			this.attachToReader(reader);
			setTimeout(() => this.attachToReader(reader), 250);
		};
		this._boundContextMenuHandler = ({ reader, params, append }) => {
			this.onCreateViewContextMenu(reader, params, append);
		};
		try {
			Zotero.Reader.registerEventListener('renderToolbar', this._boundToolbarHandler, this.id);
			Zotero.Reader.registerEventListener('createViewContextMenu', this._boundContextMenuHandler, this.id);
			this._readerListenersRegistered = true;
			this.log('Reader event listeners registered');
		} catch (e) {
			this.log('registerReaderEvents error: ' + e);
		}
	},

	unregisterReaderEvents: function () {
		if (!this._readerListenersRegistered || !Zotero.Reader || !Zotero.Reader.unregisterEventListener) return;
		try {
			if (this._boundToolbarHandler) {
				Zotero.Reader.unregisterEventListener('renderToolbar', this._boundToolbarHandler);
			}
			if (this._boundContextMenuHandler) {
				Zotero.Reader.unregisterEventListener('createViewContextMenu', this._boundContextMenuHandler);
			}
		} catch (e) {
			this.log('unregisterReaderEvents error: ' + e);
		}
		this._readerListenersRegistered = false;
		this._boundToolbarHandler = null;
		this._boundContextMenuHandler = null;
	},

	getActiveReader: function () {
		try {
			if (Zotero.Reader && typeof Zotero_Tabs !== 'undefined' && Zotero_Tabs.selectedID) {
				const r = Zotero.Reader.getByTabID(Zotero_Tabs.selectedID);
				if (r) return r;
			}
			const readers = (Zotero.Reader && Zotero.Reader._readers) || [];
			return readers[0] || null;
		} catch (e) {
			this.log('getActiveReader error: ' + e);
			return null;
		}
	},

	getPDFViewerApp: function (win) {
		try {
			if (!win) return null;
			return win.PDFViewerApplication
				|| (win.wrappedJSObject && win.wrappedJSObject.PDFViewerApplication)
				|| null;
		} catch (_) {
			return null;
		}
	},

	isPDFDocumentWindow: function (win) {
		try {
			if (!win || !win.document) return false;
			if (this.getPDFViewerApp(win)) return true;
			return !!win.document.querySelector('#viewer, .pdfViewer, .page, .textLayer');
		} catch (_) {
			return false;
		}
	},

	getPDFWindows: function (reader) {
		const results = [];
		const markedDocs = [];
		const pushIfPDF = (win) => {
			try {
				if (!win || !win.document) return;
				const docEl = win.document.documentElement;
				if (!docEl || docEl.getAttribute('data-rs-scan-seen') === '1') return;
				if (this.isPDFDocumentWindow(win)) {
					docEl.setAttribute('data-rs-scan-seen', '1');
					markedDocs.push(docEl);
					results.push(win);
				}
			} catch (_) {}
		};

		try {
			if (!reader) return results;

			const internal = reader._internalReader;
			if (internal) {
				pushIfPDF(internal._primaryView && internal._primaryView._iframeWindow);
				pushIfPDF(internal._secondaryView && internal._secondaryView._iframeWindow);
			}

			const outerWin = reader._iframeWindow || (reader._iframe && reader._iframe.contentWindow) || reader._window;
			if (outerWin) {
				try {
					if (outerWin.document) {
						for (const frame of outerWin.document.querySelectorAll('iframe')) {
							const cw = frame.contentWindow;
							if (!cw) continue;
							pushIfPDF(cw);
							try {
								if (cw.document) {
									for (const sub of cw.document.querySelectorAll('iframe')) {
										pushIfPDF(sub.contentWindow);
									}
								}
							} catch (_) {}
						}
					}
				} catch (_) {}

				try {
					const wrappedReader = outerWin.wrappedJSObject && outerWin.wrappedJSObject._reader;
					if (wrappedReader) {
						pushIfPDF(wrappedReader._primaryView && wrappedReader._primaryView._iframeWindow);
						pushIfPDF(wrappedReader._secondaryView && wrappedReader._secondaryView._iframeWindow);
					}
				} catch (_) {}

				pushIfPDF(outerWin);
			}
		} catch (e) {
			this.log('getPDFWindows error: ' + e);
		} finally {
			for (const docEl of markedDocs) {
				try { docEl.removeAttribute('data-rs-scan-seen'); } catch (_) {}
			}
		}
		return results;
	},

	getPDFWindow: function (reader) {
		return this.getPDFWindows(reader)[0] || null;
	},

	getToastWindow: function (reader) {
		const pdfWin = this.getPDFWindow(reader);
		if (pdfWin) return pdfWin;
		try {
			if (reader && reader._iframeWindow) return reader._iframeWindow;
			if (reader && reader._iframe && reader._iframe.contentWindow) return reader._iframe.contentWindow;
		} catch (_) {}
		return null;
	},

	getReaderItemID: function (reader) {
		if (!reader) return null;
		if (reader.itemID) return reader.itemID;
		if (reader._item && reader._item.id) return reader._item.id;
		if (reader.item && reader.item.id) return reader.item.id;
		return null;
	},

	getTotalPagesCount: function (reader) {
		const pdfWin = this.getPDFWindow(reader);
		const pdfApp = this.getPDFViewerApp(pdfWin);
		return (pdfApp && (pdfApp.pagesCount || (pdfApp.pdfDocument && pdfApp.pdfDocument.numPages)))
			|| (pdfWin && pdfWin.document ? pdfWin.document.querySelectorAll('.page').length : 0);
	},

	attachAllOpenReaders: function () {
		try {
			const readers = (Zotero.Reader && Zotero.Reader._readers) || [];
			readers.forEach(r => this.attachToReader(r));
		} catch (e) {
			this.log('attachAllOpenReaders error: ' + e);
		}
	},

	detachAllOpenReaders: function () {
		for (const entry of this._cleanupEntries) {
			try { entry.cleanup(); } catch (_) {}
		}
		this._cleanupEntries = [];
		this._attachedDocs = new WeakMap();
	},

	attachToReader: function (reader) {
		const pdfWins = this.getPDFWindows(reader);
		if (!pdfWins.length) return;

		let attachedAny = false;
		for (const pdfWin of pdfWins) {
			if (this.attachToPDFWindow(reader, pdfWin)) {
				attachedAny = true;
			}
		}

		// Non-blocking startup: only parse immediately (after 350ms yield) for normal-length papers;
		// books (> 40 pages) parse lazily when the user reaches the bibliography or interacts.
		if (attachedAny) {
			const totalPages = this.getTotalPagesCount(reader);
			if (totalPages > 0 && totalPages <= this.BOOK_PAGE_THRESHOLD) {
				setTimeout(() => {
					this.ensureReferencesParsed(reader).then(parsed => {
						if (!parsed || !parsed.references.length) return;
						for (const pdfWin of this.getPDFWindows(reader)) {
							if (pdfWin.document && pdfWin.document.defaultView) {
								this.decorateVisibleTextLayers(pdfWin, parsed);
							}
						}
					}).catch(err => this.log('Background parse error: ' + err));
				}, 350);
			}
		}
	},

	attachToPDFWindow: function (reader, pdfWin) {
		if (!pdfWin || !pdfWin.document || pdfWin.document.readyState !== 'complete') return false;

		const doc = pdfWin.document;
		const docEl = doc.documentElement;
		if (this._attachedDocs.has(doc) || (docEl && docEl.getAttribute('data-rs-attached') === '1')) {
			return false;
		}
		if (docEl) docEl.setAttribute('data-rs-attached', '1');

		this._cleanupEntries = this._cleanupEntries.filter(e => e.doc && e.doc.defaultView);
		this.injectStyles(doc);

		// O(1) Hover state scoped to the hovered page and its immediate neighbors
		let currentHoveredIdx = null;
		let hoveredSpans = [];
		const clearHovered = () => {
			if (!hoveredSpans.length && currentHoveredIdx === null) return;
			for (let i = 0; i < hoveredSpans.length; i++) {
				hoveredSpans[i].classList.remove('rs-ref-hover');
			}
			hoveredSpans = [];
			currentHoveredIdx = null;
		};

		const onMouseOver = (e) => {
			const el = this.normalizeTargetElement(e.target);
			const refSpan = el ? el.closest('.rs-ref-span[data-rs-ref-idx]') : null;
			if (!refSpan) {
				clearHovered();
				return;
			}
			const idx = refSpan.getAttribute('data-rs-ref-idx');
			if (idx === currentHoveredIdx) return;
			clearHovered();
			currentHoveredIdx = idx;

			const selector = '.rs-ref-span[data-rs-ref-idx="' + idx + '"]';
			const pageEl = refSpan.closest('.page');
			const scopes = [];
			if (pageEl) {
				if (pageEl.previousElementSibling) scopes.push(pageEl.previousElementSibling);
				scopes.push(pageEl);
				if (pageEl.nextElementSibling) scopes.push(pageEl.nextElementSibling);
			} else {
				scopes.push(doc);
			}

			for (const scope of scopes) {
				scope.querySelectorAll(selector).forEach(sp => {
					sp.classList.add('rs-ref-hover');
					hoveredSpans.push(sp);
				});
			}
		};

		const onMouseOut = (e) => {
			if (currentHoveredIdx === null) return;
			const related = this.normalizeTargetElement(e.relatedTarget);
			const nextRefSpan = related ? related.closest('.rs-ref-span[data-rs-ref-idx]') : null;
			if (!nextRefSpan || nextRefSpan.getAttribute('data-rs-ref-idx') !== currentHoveredIdx) {
				clearHovered();
			}
		};

		const onDblClick = async (e) => {
			try {
				if (e.defaultPrevented) return;
				const now = Date.now();
				if (this._lastDblClickTs && (now - this._lastDblClickTs) < 150) return;

				const el = this.normalizeTargetElement(e.target);
				if (!el || !el.closest('.textLayer')) return;

				const pageEl = el.closest('.page');
				const hintPage = pageEl ? parseInt(pageEl.getAttribute('data-page-number') || '0', 10) : 0;

				const parsed = await this.ensureReferencesParsed(reader, hintPage);
				if (!parsed || !parsed.references.length) return;

				const matched = ReferenceMatcher.matchReferenceFromElement(el, parsed);
				if (!matched) return;

				this._lastDblClickTs = Date.now();
				e.preventDefault();
				e.stopPropagation();
				try {
					const sel = pdfWin.getSelection();
					if (sel) sel.removeAllRanges();
				} catch (_) {}

				await this.openReferenceOnWeb(matched, pdfWin);
			} catch (err) {
				this.log('dblclick handler error: ' + err);
			}
		};

		const updateContextTarget = (e) => {
			if (e.type === 'mousedown' && e.button !== 2) return;
			try {
				const el = this.normalizeTargetElement(e.target);
				if (!el || !el.closest('.textLayer')) {
					reader._rsContextRef = null;
					return;
				}
				const parsed = this.getCachedReferences(reader);
				if (!parsed || !parsed.references.length) {
					reader._rsContextRef = null;
					return;
				}
				const matched = ReferenceMatcher.matchReferenceFromElement(el, parsed);
				reader._rsContextRef = matched ? { ref: matched, timestamp: Date.now() } : null;
			} catch (_) {
				reader._rsContextRef = null;
			}
		};

		const onTextLayerRendered = (e) => {
			const target = e && (e.target || (e.source && (e.source.textLayerDiv || e.source.div)));
			const layer = (target && target.nodeType === 1)
				? (target.classList.contains('textLayer') ? target : target.querySelector('.textLayer'))
				: null;

			const parsed = this.getCachedReferences(reader);
			if (parsed) {
				if (!parsed.references.length) return;
				if (layer) ReferenceMatcher.decorateTextLayer(layer, parsed);
				else this.decorateVisibleTextLayers(pdfWin, parsed);
				return;
			}

			// Lazy trigger for books (> 40 pages) when scrolling near/into References
			if (layer) {
				const totalPages = this.getTotalPagesCount(reader);
				const pageEl = layer.closest('.page');
				const pageNum = pageEl ? parseInt(pageEl.getAttribute('data-page-number') || '0', 10) : 0;
				const inBackHalf = totalPages > 0 && pageNum >= Math.floor(totalPages * 0.5);
				const hasHeading = new RegExp(ReferenceParser.HEADING_ALT, 'i').test(layer.textContent || '');

				if (inBackHalf || hasHeading || totalPages <= this.BOOK_PAGE_THRESHOLD) {
					this.ensureReferencesParsed(reader, pageNum).then(res => {
						if (res && res.references.length && doc.defaultView) {
							this.decorateVisibleTextLayers(pdfWin, res);
						}
					}).catch(err => this.log('Lazy parse error: ' + err));
				}
			}
		};

		doc.addEventListener('dblclick', onDblClick, false);
		doc.addEventListener('mouseover', onMouseOver, false);
		doc.addEventListener('mouseout', onMouseOut, false);
		doc.addEventListener('mousedown', updateContextTarget, true);
		doc.addEventListener('contextmenu', updateContextTarget, true);
		doc.addEventListener('textlayerrendered', onTextLayerRendered, false);

		const pdfApp = this.getPDFViewerApp(pdfWin);
		const eventBus = pdfApp && pdfApp.eventBus;
		if (eventBus && typeof eventBus.on === 'function') {
			eventBus.on('textlayerrendered', onTextLayerRendered);
		}

		const cleanup = () => {
			try {
				clearHovered();
				doc.removeEventListener('dblclick', onDblClick, false);
				doc.removeEventListener('mouseover', onMouseOver, false);
				doc.removeEventListener('mouseout', onMouseOut, false);
				doc.removeEventListener('mousedown', updateContextTarget, true);
				doc.removeEventListener('contextmenu', updateContextTarget, true);
				doc.removeEventListener('textlayerrendered', onTextLayerRendered, false);
				if (eventBus && typeof eventBus.off === 'function') {
					eventBus.off('textlayerrendered', onTextLayerRendered);
				}
				if (docEl) docEl.removeAttribute('data-rs-attached');
				const style = doc.getElementById('rs-hover-style');
				if (style) style.remove();
				const toast = doc.getElementById('rs-toast');
				if (toast) toast.remove();
				doc.querySelectorAll('.textLayer[data-rs-decorated]').forEach(l => l.removeAttribute('data-rs-decorated'));
				doc.querySelectorAll('.rs-ref-span').forEach(sp => {
					sp.classList.remove('rs-ref-span', 'rs-ref-hover');
					sp.removeAttribute('data-rs-ref-idx');
					if (sp.getAttribute('data-rs-title') === '1') {
						sp.removeAttribute('title');
						sp.removeAttribute('data-rs-title');
					}
				});
				if (reader) reader._rsContextRef = null;
			} catch (_) {}
		};

		this._attachedDocs.set(doc, cleanup);
		this._cleanupEntries.push({ doc, cleanup });
		this.log('Attached delegated handlers to PDF window for itemID=' + this.getReaderItemID(reader));
		return true;
	},

	decorateVisibleTextLayers: function (pdfWin, parsed) {
		if (!pdfWin || !pdfWin.document || !parsed || !parsed.references.length) return;
		const doc = pdfWin.document;
		const layers = Array.from(doc.querySelectorAll('.textLayer')).filter(layer => {
			if (layer.getAttribute('data-rs-decorated') === String(parsed.parseId)) return false;
			const pageEl = layer.closest('.page');
			const pageNum = pageEl ? parseInt(pageEl.getAttribute('data-page-number') || '0', 10) : 0;
			return !(parsed.refStartPage > 1 && pageNum > 0 && pageNum < parsed.refStartPage);
		});
		if (!layers.length) return;

		const raf = pdfWin.requestAnimationFrame || ((fn) => setTimeout(fn, 0));
		let idx = 0;
		const step = () => {
			const end = Math.min(idx + 3, layers.length);
			for (; idx < end; idx++) {
				ReferenceMatcher.decorateTextLayer(layers[idx], parsed);
			}
			if (idx < layers.length && doc.defaultView) {
				raf(step);
			}
		};
		raf(step);
	},

	normalizeTargetElement: function (target) {
		if (!target) return null;
		return target.nodeType === 1 ? target : target.parentElement;
	},

	injectStyles: function (doc) {
		if (doc.getElementById('rs-hover-style')) return;
		const style = doc.createElement('style');
		style.id = 'rs-hover-style';
		style.textContent = [
			'.rs-ref-span { cursor: pointer !important; border-radius: 2px; transition: background-color 0.1s ease; }',
			'.rs-ref-span.rs-ref-hover { background-color: rgba(66, 133, 244, 0.15) !important; }'
		].join('\n');
		(doc.head || doc.documentElement).appendChild(style);
	},

	onCreateViewContextMenu: function (reader, params, append) {
		try {
			if (!reader || typeof append !== 'function') return;
			let targetRef = null;

			if (reader._rsContextRef && (Date.now() - reader._rsContextRef.timestamp) < 2500) {
				targetRef = reader._rsContextRef.ref;
			} else {
				const selText = ((params && params.selectionText) || this.getSelectedTextFromReader(reader) || '').trim();
				if (selText.length >= 25) {
					const parsed = this.getCachedReferences(reader);
					const matched = parsed ? ReferenceMatcher.matchReferenceByText(selText, parsed) : null;
					if (matched) {
						targetRef = matched;
					} else if (ReferenceResolver.extractDOI(selText) || ReferenceResolver.extractArxivId(selText)) {
						targetRef = ReferenceParser.buildReferenceObject(selText, -1, null);
					}
				}
			}

			if (!targetRef) return;

			append({ type: 'separator' });
			append({
				label: 'Add Reference to Zotero',
				onCommand: () => {
					ReferenceImporter.addReferenceToZotero(targetRef, reader, {
						log: (m) => this.log(m),
						notify: (w, m, t, d) => this.showNotification(w, m, t, d),
						toastWin: this.getToastWindow(reader)
					});
				}
			});
			append({
				label: 'Open Reference on Web',
				onCommand: () => {
					this.openReferenceOnWeb(targetRef, this.getToastWindow(reader));
				}
			});
		} catch (e) {
			this.log('onCreateViewContextMenu error: ' + e);
		}
	},

	getSelectedTextFromReader: function (reader) {
		try {
			for (const pdfWin of this.getPDFWindows(reader)) {
				const text = pdfWin && pdfWin.getSelection ? pdfWin.getSelection().toString() : '';
				if (text && text.trim()) return text;
			}
			const outerWin = reader && (reader._iframeWindow || (reader._iframe && reader._iframe.contentWindow));
			if (outerWin && outerWin.getSelection) {
				return outerWin.getSelection().toString();
			}
		} catch (_) {}
		return '';
	},

	// ============================================================
	//  Book-Aware Lazy PDF Text Extraction & Parsing
	// ============================================================

	getCachedReferences: function (reader) {
		const itemID = this.getReaderItemID(reader);
		if (!itemID) return null;
		return this._pdfCache.get(itemID) || null;
	},

	ensureReferencesParsed: async function (reader, hintPage) {
		const itemID = this.getReaderItemID(reader);
		if (itemID && this._pdfCache.has(itemID)) {
			return this._pdfCache.get(itemID);
		}
		if (itemID && this._pendingParses.has(itemID)) {
			return this._pendingParses.get(itemID);
		}

		const parsePromise = (async () => {
			const tExtract0 = Date.now();
			const extracted = await this.extractPDFText(reader, hintPage);
			const extractMs = Date.now() - tExtract0;

			const text = extracted && extracted.text;
			const extractSource = (extracted && extracted.source) || 'none';
			const pageOffset = (extracted && extracted.pageOffset) || 1;
			if (!text || text.trim().length < 50) {
				return {
					parseId: 0,
					references: [],
					refStartPage: 1,
					extractSource,
					parseStyle: 'none',
					extractMs,
					parseMs: 0,
					markerMap: new Map(),
					tokenIndex: new Map()
				};
			}

			const totalPages = this.getTotalPagesCount(reader);
			const parsed = ReferenceParser.parseReferences(text, totalPages, pageOffset);
			parsed.extractSource = extractSource;
			parsed.extractMs = extractMs;

			this.log('Parsed ' + parsed.references.length + ' refs (src=' + extractSource
				+ ', style=' + parsed.parseStyle + ', refStartPage=' + parsed.refStartPage
				+ ', extract=' + extractMs + 'ms, parse=' + parsed.parseMs + 'ms)');

			if (itemID) {
				if (this._pdfCache.size >= 50) {
					const oldestKey = this._pdfCache.keys().next().value;
					this._pdfCache.delete(oldestKey);
				}
				this._pdfCache.set(itemID, parsed);
			}
			return parsed;
		})();

		if (itemID) {
			this._pendingParses.set(itemID, parsePromise);
		}
		try {
			return await parsePromise;
		} finally {
			if (itemID) {
				this._pendingParses.delete(itemID);
			}
		}
	},

	extractPDFText: async function (reader, hintPage) {
		const pdfWins = this.getPDFWindows(reader);
		let pdfDoc = null;
		for (const pdfWin of pdfWins) {
			const pdfApp = this.getPDFViewerApp(pdfWin);
			if (pdfApp && pdfApp.pdfDocument && pdfApp.pdfDocument.numPages > 0) {
				pdfDoc = pdfApp.pdfDocument;
				break;
			}
		}

		// Large book fast path (> 40 pages): PDF outline or batched backwards tail scan
		if (pdfDoc && pdfDoc.numPages > this.BOOK_PAGE_THRESHOLD) {
			try {
				const outlineRange = await this.findReferencesRangeFromOutline(pdfDoc);
				if (outlineRange) {
					const text = await this.extractPagesRange(pdfDoc, outlineRange.startPage, outlineRange.endPage);
					if (text && text.length > 50) {
						return { text, source: 'pdfOutline', pageOffset: outlineRange.startPage };
					}
				}
			} catch (e) {
				this.log('findReferencesRangeFromOutline error: ' + e);
			}

			try {
				const tail = await this.extractTailBackwards(pdfDoc, hintPage);
				if (tail && tail.text && tail.text.length > 50) {
					return tail;
				}
			} catch (e) {
				this.log('extractTailBackwards error: ' + e);
			}
		}

		// Normal paper Tier 1: Zotero.PDFWorker.getFullText()
		const itemID = this.getReaderItemID(reader);
		if (itemID && Zotero.PDFWorker && Zotero.PDFWorker.getFullText) {
			try {
				const result = await Zotero.PDFWorker.getFullText(itemID);
				const workerText = typeof result === 'string' ? result : (result && result.text);
				if (workerText && workerText.length > 50) {
					return { text: workerText, source: 'PDFWorker', pageOffset: 1 };
				}
			} catch (e) {
				this.log('PDFWorker.getFullText error: ' + e);
			}
		}

		// Tier 2: PDF.js pdfDocument batched page extraction
		if (pdfDoc) {
			try {
				const docText = await this.extractPagesRange(pdfDoc, 1, pdfDoc.numPages);
				if (docText && docText.length > 50) {
					return { text: docText, source: 'pdfDocument', pageOffset: 1 };
				}
			} catch (e) {
				this.log('extractPagesRange error: ' + e);
			}
		}

		// Tier 3: DOM fallback across rendered .page / .textLayer elements
		for (const pdfWin of pdfWins) {
			if (!pdfWin.document) continue;
			const pages = Array.from(pdfWin.document.querySelectorAll('.page'));
			if (pages.length) {
				const pageTexts = pages.map(page => {
					const spans = page.querySelectorAll('.textLayer span');
					return Array.from(spans).map(sp => sp.textContent || '').join(' ');
				});
				const joined = pageTexts.join('\f');
				if (joined.trim().length > 50) return { text: joined, source: 'dom-pages', pageOffset: 1 };
			}
			const spans = Array.from(pdfWin.document.querySelectorAll('.textLayer span'));
			const flat = spans.map(sp => sp.textContent || '').join(' ');
			if (flat.trim().length > 50) return { text: flat, source: 'dom-flat', pageOffset: 1 };
		}

		return { text: '', source: 'none', pageOffset: 1 };
	},

	extractSinglePageText: async function (pdfDoc, pageNum) {
		const page = await pdfDoc.getPage(pageNum);
		const content = await page.getTextContent();
		const lines = [];
		let currentLine = [];
		let lastY = null;

		for (const item of (content && content.items) || []) {
			const str = item && item.str ? item.str : '';
			const y = item && item.transform ? item.transform[5] : null;

			if (lastY !== null && y !== null && Math.abs(y - lastY) > 3 && currentLine.length) {
				lines.push(currentLine.join(' ').trim());
				currentLine = [];
			}
			if (str) currentLine.push(str);
			if (item && item.hasEOL) {
				lines.push(currentLine.join(' ').trim());
				currentLine = [];
				lastY = null;
			} else if (y !== null) {
				lastY = y;
			}
		}
		if (currentLine.length) {
			lines.push(currentLine.join(' ').trim());
		}
		return lines.filter(Boolean).join('\n');
	},

	extractPagesRange: async function (pdfDoc, startPage, endPage) {
		const pageTexts = [];
		const start = Math.max(1, startPage);
		const end = Math.min(pdfDoc.numPages, endPage);
		for (let p = start; p <= end; p += this.BATCH_CONCURRENCY) {
			const batchEnd = Math.min(end, p + this.BATCH_CONCURRENCY - 1);
			const promises = [];
			for (let k = p; k <= batchEnd; k++) {
				promises.push(this.extractSinglePageText(pdfDoc, k));
			}
			const batchResults = await Promise.all(promises);
			for (const txt of batchResults) pageTexts.push(txt);
			if (batchEnd < end) {
				await new Promise(resolve => setTimeout(resolve, 0));
			}
		}
		return pageTexts.join('\f');
	},

	resolveOutlinePage: async function (pdfDoc, dest) {
		if (!dest) return 0;
		let explicitDest = dest;
		if (typeof dest === 'string') {
			explicitDest = await pdfDoc.getDestination(dest);
		}
		if (Array.isArray(explicitDest) && explicitDest[0]) {
			const pageIndex = await pdfDoc.getPageIndex(explicitDest[0]);
			return pageIndex + 1;
		}
		return 0;
	},

	findReferencesRangeFromOutline: async function (pdfDoc) {
		if (typeof pdfDoc.getOutline !== 'function') return null;
		const outline = await pdfDoc.getOutline();
		if (!outline || !outline.length) return null;

		const flat = [];
		for (const item of outline) {
			if (!item) continue;
			flat.push(item);
			if (Array.isArray(item.items) && item.items.length) {
				for (const child of item.items) {
					if (child) flat.push(child);
				}
			}
		}

		const refHeadingRe = new RegExp('^(?:(?:\\d+|[IVX]+)\\.?\\s+)?' + ReferenceParser.HEADING_ALT, 'i');
		let matchIdx = -1;
		for (let i = 0; i < flat.length; i++) {
			const title = (flat[i].title || '').trim();
			if (refHeadingRe.test(title)) {
				matchIdx = i;
			}
		}
		if (matchIdx < 0) return null;

		const startPage = await this.resolveOutlinePage(pdfDoc, flat[matchIdx].dest);
		if (!startPage || startPage < 1) return null;

		let endPage = Math.min(pdfDoc.numPages, startPage + 120);
		for (let j = matchIdx + 1; j < flat.length; j++) {
			const nextPage = await this.resolveOutlinePage(pdfDoc, flat[j].dest);
			if (nextPage > startPage) {
				endPage = Math.min(pdfDoc.numPages, nextPage);
				break;
			}
		}
		return { startPage, endPage };
	},

	extractTailBackwards: async function (pdfDoc, hintPage) {
		const endPage = pdfDoc.numPages;
		const backHalf = Math.floor(endPage * 0.5);
		const hintFloor = (hintPage && hintPage > 1) ? Math.max(1, hintPage - 40) : endPage;
		const minPage = Math.max(1, Math.min(hintFloor, backHalf), endPage - 180);

		const pageMap = new Map();
		const headingRe = ReferenceParser.headingLineRegex('i');
		const runningHeaderRe = ReferenceParser.runningHeaderLineRegex('i');
		const firstEntryRe = /(?:^|\r?\n)\s*(?:\[\s*1\s*\]|\(\s*1\s*\)|1[.)]\s)/;

		let inRefsBlock = false;
		let earliestRefPage = 0;
		let nonRefStreak = 0;
		let stopScan = false;

		for (let p = endPage; p >= minPage && !stopScan; p -= this.BATCH_CONCURRENCY) {
			const batchStart = Math.max(minPage, p - this.BATCH_CONCURRENCY + 1);
			const nums = [];
			for (let k = batchStart; k <= p; k++) nums.push(k);

			const texts = await Promise.all(nums.map(n => this.extractSinglePageText(pdfDoc, n)));
			for (let i = 0; i < nums.length; i++) {
				pageMap.set(nums[i], texts[i]);
			}

			for (let i = nums.length - 1; i >= 0; i--) {
				const pg = nums[i];
				const txt = texts[i] || '';
				const hasStandaloneHeading = headingRe.test(txt);
				const hasRunningHeader = runningHeaderRe.test(txt);
				const yearMatches = txt.match(/\b(?:19|20)\d{2}\b/g);
				const bracketMatches = txt.match(/(?:^|\r?\n)\s*\[\s*\d{1,4}\s*\]/g);
				const hasDenseRefSignals = (bracketMatches && bracketMatches.length >= 2)
					|| (yearMatches && yearMatches.length >= 3);

				if (hasStandaloneHeading || hasRunningHeader || (inRefsBlock && hasDenseRefSignals)) {
					inRefsBlock = true;
					earliestRefPage = pg;
					nonRefStreak = 0;
					if (hasStandaloneHeading && (firstEntryRe.test(txt) || hasDenseRefSignals)) {
						stopScan = true;
						break;
					}
				} else if (inRefsBlock) {
					nonRefStreak++;
					if (nonRefStreak >= 2) {
						stopScan = true;
						break;
					}
				}
			}

			if (!stopScan && batchStart > minPage) {
				await new Promise(resolve => setTimeout(resolve, 0));
			}
		}

		if (!earliestRefPage) return null;

		const ordered = [];
		for (let p = earliestRefPage; p <= endPage; p++) {
			if (pageMap.has(p)) ordered.push(pageMap.get(p));
		}
		return { text: ordered.join('\f'), source: 'pdfTailScan', pageOffset: earliestRefPage };
	},

	// ============================================================
	//  Actions: Open on Web
	// ============================================================

	openReferenceOnWeb: async function (ref, pdfWin) {
		const cacheKey = ref.normalized || ReferenceParser.normalizeText(ref.raw);
		const now = Date.now();
		if (this._lastOpenRef && this._lastOpenRef.key === cacheKey && (now - this._lastOpenRef.time) < 1200) {
			return;
		}
		this._lastOpenRef = { key: cacheKey, time: now };

		if (!ReferenceResolver.hasCached(ref)) {
			this.showNotification(pdfWin, 'Resolving paper...', 'info', 2000);
		}

		const resolved = await ReferenceResolver.resolveReference(ref, (m) => this.log(m));
		if (resolved.url) {
			Zotero.launchURL(resolved.url);
			this.showNotification(pdfWin, 'Opening: ' + (resolved.title || ref.title), 'success');
			this.log('Opened direct URL (' + resolved.source + '): ' + resolved.url);
			return;
		}

		const engines = this.getEngines();
		const engine = engines[0];
		const query = ReferenceResolver.extractSearchTerms(ref.queryText || ref.raw);
		if (engine && query) {
			const searchUrl = engine.url.replace('{query}', encodeURIComponent(query));
			Zotero.launchURL(searchUrl);
			this.showNotification(pdfWin, 'Searching in ' + engine.label + ': ' + (ref.title || query), 'info');
			this.log('Fallback search (' + engine.label + '): ' + query);
		} else {
			this.showNotification(pdfWin, 'Could not build search query for this reference.', 'warn');
		}
	},

	// ============================================================
	//  Toast UI & Tools Menu Helpers
	// ============================================================

	showNotification: function (pdfWin, message, type, duration) {
		try {
			if (!pdfWin || !pdfWin.document || !pdfWin.document.body) return;
			const doc = pdfWin.document;
			const colors = {
				info: '#2563eb',
				success: '#16a34a',
				warn: '#d97706',
				error: '#dc2626'
			};
			let toast = doc.getElementById('rs-toast');
			if (!toast) {
				toast = doc.createElement('div');
				toast.id = 'rs-toast';
				doc.body.appendChild(toast);
			}
			if (toast._hideTimer) {
				pdfWin.clearTimeout(toast._hideTimer);
			}
			toast.style.cssText = [
				'position:fixed',
				'top:18px',
				'left:50%',
				'transform:translateX(-50%)',
				'background:' + (colors[type] || colors.info),
				'color:#fff',
				'padding:9px 18px',
				'border-radius:6px',
				'z-index:10001',
				'font-size:13px',
				'font-family:sans-serif',
				'max-width:75vw',
				'overflow:hidden',
				'text-overflow:ellipsis',
				'white-space:nowrap',
				'box-shadow:0 4px 12px rgba(0,0,0,0.22)',
				'pointer-events:none'
			].join(';');
			toast.textContent = message;
			toast._hideTimer = pdfWin.setTimeout(() => {
				if (toast.parentNode) toast.remove();
			}, duration || 3000);
		} catch (_) {}
	},

	forceProcess: async function () {
		const reader = this.getActiveReader();
		const mainWin = Zotero.getMainWindow();
		if (!reader) {
			this.log('forceProcess: no active reader');
			if (mainWin && mainWin.alert) {
				mainWin.alert('Reference Search: No active PDF reader tab found.');
			}
			return;
		}
		const itemID = this.getReaderItemID(reader);
		if (itemID) {
			this._pdfCache.delete(itemID);
			this._pendingParses.delete(itemID);
		}
		for (const pdfWin of this.getPDFWindows(reader)) {
			if (pdfWin && pdfWin.document) {
				const cleanup = this._attachedDocs.get(pdfWin.document);
				if (cleanup) {
					cleanup();
					this._attachedDocs.delete(pdfWin.document);
				} else if (pdfWin.document.documentElement) {
					pdfWin.document.documentElement.removeAttribute('data-rs-attached');
				}
			}
		}
		this.attachToReader(reader);
		const parsed = await this.ensureReferencesParsed(reader);
		for (const pdfWin of this.getPDFWindows(reader)) {
			if (pdfWin && pdfWin.document && parsed && parsed.references.length) {
				this.decorateVisibleTextLayers(pdfWin, parsed);
			}
		}
		const toastWin = this.getToastWindow(reader);
		if (parsed && parsed.references.length) {
			this.showNotification(
				toastWin,
				'Rescanned: ' + parsed.references.length + ' references found (page ' + parsed.refStartPage + '+, '
					+ (parsed.extractMs + parsed.parseMs) + 'ms)',
				'success'
			);
		} else {
			this.showNotification(toastWin, 'Rescanned: No References section detected', 'warn');
		}
	},

	debugDump: function () {
		const lines = [];
		lines.push('Plugin version: ' + (this.version || '1.3.2'));
		lines.push('Zotero version: ' + (Zotero.version || 'unknown'));
		const readers = (Zotero.Reader && Zotero.Reader._readers) || [];
		lines.push('Open readers: ' + readers.length);
		readers.forEach((r, i) => {
			const id = this.getReaderItemID(r);
			const cached = id ? this._pdfCache.get(id) : null;
			const pdfWins = this.getPDFWindows(r);
			const firstWin = pdfWins[0] || null;
			const pdfApp = this.getPDFViewerApp(firstWin);
			const pageCount = firstWin && firstWin.document ? firstWin.document.querySelectorAll('.page').length : 0;
			const layerCount = firstWin && firstWin.document ? firstWin.document.querySelectorAll('.textLayer').length : 0;
			lines.push(
				'Reader[' + i + ']: itemID=' + id
				+ ' | outerIframe=' + !!(r._iframeWindow)
				+ ' | pdfWins=' + pdfWins.length
				+ ' | pdfApp=' + !!pdfApp
				+ ' | pages=' + pageCount
				+ ' | textLayers=' + layerCount
				+ ' | attached=' + !!(firstWin && firstWin.document && this._attachedDocs.has(firstWin.document))
				+ ' | src=' + (cached ? (cached.extractSource || '?') : 'lazy-pending')
				+ ' | style=' + (cached ? (cached.parseStyle || '?') : '?')
				+ ' | refs=' + (cached ? cached.references.length : 0)
				+ ' | refStartPage=' + (cached ? cached.refStartPage : '?')
				+ (cached ? ' | extractMs=' + (cached.extractMs || 0) + ' | parseMs=' + (cached.parseMs || 0) : '')
			);
			if (cached && cached.references && cached.references.length) {
				const longRefs = cached.references.filter(ref => ref.raw && ref.raw.length > 450).slice(0, 3);
				for (const lr of longRefs) {
					lines.push('  LongRef ' + (lr.marker || '#' + lr.index) + ' (' + lr.raw.length + ' chars): ' + lr.raw.slice(0, 60) + '...');
				}
			}
		});
		const report = lines.join('\n');
		this.log('DEBUG DUMP\n' + report);
		const mainWin = Zotero.getMainWindow();
		if (mainWin && mainWin.alert) {
			mainWin.alert('Reference Search Debug Info\n\n' + report);
		}
	}
};

try {
	if (typeof globalThis !== 'undefined') {
		globalThis.ReferenceSearch = ReferenceSearch;
	}
} catch (_) {}
