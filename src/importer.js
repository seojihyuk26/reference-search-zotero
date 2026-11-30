// Reference Search — Zotero Library Importer Module
// Handles duplicate DOI checks, Zotero.Translate.Search import, and Crossref Zotero.Item creation.

var ReferenceImporter = {
	_getReaderItemID: function (reader) {
		if (!reader) return null;
		if (reader.itemID) return reader.itemID;
		if (reader._item && reader._item.id) return reader._item.id;
		if (reader.item && reader.item.id) return reader.item.id;
		return null;
	},

	getTargetLibraryAndCollections: function (reader) {
		const itemID = this._getReaderItemID(reader);
		const readerItem = itemID ? Zotero.Items.get(itemID) : null;
		const parentItem = readerItem ? (readerItem.parentItem || readerItem) : null;
		const libraryID = parentItem ? parentItem.libraryID : Zotero.Libraries.userLibraryID;
		let collectionIDs = parentItem ? parentItem.getCollections() : [];

		if (!collectionIDs.length) {
			try {
				const selCol = Zotero.getActiveZoteroPane && Zotero.getActiveZoteroPane().getSelectedCollection();
				if (selCol && selCol.libraryID === libraryID) {
					collectionIDs = [selCol.id];
				}
			} catch (_) {}
		}
		return { libraryID, collectionIDs };
	},

	findExistingByDOI: async function (doi, libraryID, logFn) {
		try {
			const s = new Zotero.Search({ libraryID });
			s.addCondition('DOI', 'is', doi);
			const ids = await s.search();
			if (ids && ids.length) {
				return await Zotero.Items.getAsync(ids[0]);
			}
		} catch (e) {
			if (logFn) logFn('findExistingByDOI error: ' + e);
		}
		return null;
	},

	importViaTranslateSearch: async function (resolved, libraryID, collectionIDs, logFn) {
		try {
			const identifier = resolved.doi
				? { itemType: 'journalArticle', DOI: resolved.doi }
				: { itemType: 'preprint', arXiv: resolved.arxivId };

			const translate = new Zotero.Translate.Search();
			if (typeof translate.setIdentifier === 'function') {
				translate.setIdentifier(identifier);
			} else if (typeof translate.setSearch === 'function') {
				translate.setSearch(identifier);
			}

			const translators = await translate.getTranslators();
			if (!translators || !translators.length) {
				if (logFn) logFn('No search translators found for identifier');
				return null;
			}
			translate.setTranslator(translators);

			const savedItems = await translate.translate({ libraryID });
			if (savedItems && savedItems.length > 0) {
				const item = savedItems[0];
				if (collectionIDs.length) {
					for (const cid of collectionIDs) {
						item.addToCollection(cid);
					}
					await item.saveTx();
				}
				return item;
			}
		} catch (e) {
			if (logFn) logFn('importViaTranslateSearch error: ' + e);
		}
		return null;
	},

	createItemFromCrossref: async function (cr, libraryID, collectionIDs) {
		const typeMap = {
			'journal-article': 'journalArticle',
			'proceedings-article': 'conferencePaper',
			'book-chapter': 'bookSection',
			'book': 'book',
			'monograph': 'book',
			'posted-content': 'preprint'
		};
		const itemType = typeMap[cr.type] || 'journalArticle';
		const item = new Zotero.Item(itemType);
		item.libraryID = libraryID;

		const title = Array.isArray(cr.title) ? cr.title[0] : (cr.title || '');
		if (title) item.setField('title', title);
		if (cr.DOI) item.setField('DOI', cr.DOI);
		if (cr.URL) item.setField('url', cr.URL);
		if (cr.volume) item.setField('volume', String(cr.volume));
		if (cr.issue) item.setField('issue', String(cr.issue));
		if (cr.page) item.setField('pages', String(cr.page));

		const dateParts = cr.issued && cr.issued['date-parts'] && cr.issued['date-parts'][0];
		if (dateParts && dateParts.length) {
			item.setField('date', dateParts.join('-'));
		}

		const container = Array.isArray(cr['container-title']) ? cr['container-title'][0] : '';
		if (container) {
			if (itemType === 'conferencePaper') item.setField('proceedingsTitle', container);
			else if (itemType === 'bookSection') item.setField('bookTitle', container);
			else if (itemType === 'journalArticle') item.setField('publicationTitle', container);
		}

		if (Array.isArray(cr.author) && cr.author.length) {
			const creators = cr.author
				.filter(a => a && (a.family || a.name))
				.map(a => a.family
					? { creatorType: 'author', firstName: a.given || '', lastName: a.family }
					: { creatorType: 'author', name: a.name }
				);
			if (creators.length) item.setCreators(creators);
		}

		for (const cid of collectionIDs) {
			item.addToCollection(cid);
		}
		await item.saveTx();
		return item;
	},

	addReferenceToZotero: async function (ref, reader, opts) {
		const logFn = opts && opts.log ? opts.log : null;
		const notifyFn = opts && opts.notify ? opts.notify : (() => {});
		const toastWin = opts && opts.toastWin ? opts.toastWin : null;

		notifyFn(toastWin, 'Adding to Zotero...', 'info', 4000);

		try {
			const resolved = await ReferenceResolver.resolveReference(ref, logFn);
			const { libraryID, collectionIDs } = this.getTargetLibraryAndCollections(reader);

			if (resolved.doi) {
				const existing = await this.findExistingByDOI(resolved.doi, libraryID, logFn);
				if (existing) {
					if (collectionIDs.length) {
						let changed = false;
						for (const cid of collectionIDs) {
							if (!existing.getCollections().includes(cid)) {
								existing.addToCollection(cid);
								changed = true;
							}
						}
						if (changed) await existing.saveTx();
					}
					notifyFn(toastWin, 'Already in Zotero: ' + existing.getField('title'), 'info');
					return existing;
				}
			}

			if (resolved.doi || resolved.arxivId) {
				const imported = await this.importViaTranslateSearch(resolved, libraryID, collectionIDs, logFn);
				if (imported) {
					notifyFn(toastWin, 'Added to Zotero: ' + imported.getField('title'), 'success');
					return imported;
				}
			}

			if (resolved.crossref) {
				const created = await this.createItemFromCrossref(resolved.crossref, libraryID, collectionIDs);
				if (created) {
					notifyFn(toastWin, 'Added to Zotero: ' + created.getField('title'), 'success');
					return created;
				}
			}

			notifyFn(toastWin, 'Could not find metadata to import. Double-click to search on web.', 'warn', 4500);
			return null;
		} catch (e) {
			if (logFn) logFn('addReferenceToZotero error: ' + e);
			notifyFn(toastWin, 'Failed to add to Zotero: ' + (e.message || e), 'error', 4500);
			return null;
		}
	}
};

try {
	if (typeof globalThis !== 'undefined') {
		globalThis.ReferenceImporter = ReferenceImporter;
	}
} catch (_) {}
