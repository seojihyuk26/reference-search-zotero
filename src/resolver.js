// Reference Search — Resolver & Metadata Extraction Module
// Handles DOI / arXiv / URL extraction, Crossref lookup, and LRU caching.

var ReferenceResolver = {
	_resolveCache: new Map(),

	STOPWORDS: new Set([
		'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'using', 'based',
		'study', 'analysis', 'approach', 'method', 'methods', 'model', 'models', 'system',
		'systems', 'paper', 'towards', 'toward', 'over', 'under', 'between', 'through',
		'about', 'after', 'before', 'during', 'without', 'within', 'against', 'among'
	]),

	clearCache: function () {
		this._resolveCache.clear();
	},

	hasCached: function (ref) {
		const key = (ref && ref.normalized) || this._normKey(ref && ref.raw);
		return !!(key && this._resolveCache.has(key));
	},

	_normKey: function (str) {
		if (typeof ReferenceParser !== 'undefined' && ReferenceParser.normalizeText) {
			return ReferenceParser.normalizeText(str);
		}
		return String(str || '')
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase()
			.replace(/[^a-z0-9\s]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
	},

	extractDOI: function (text) {
		if (!text) return null;
		const m = text.match(/\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/);
		if (!m) return null;
		let doi = m[1].replace(/[.,;:\]\}]+$/, '');
		while (doi.endsWith(')') && (doi.match(/\(/g) || []).length < (doi.match(/\)/g) || []).length) {
			doi = doi.slice(0, -1);
		}
		return doi || null;
	},

	extractArxivId: function (text) {
		if (!text) return null;
		const m = text.match(/(?:arXiv\s*:\s*|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})/i);
		return m ? m[1] : null;
	},

	extractURL: function (text) {
		if (!text) return null;
		const m = text.match(/(https?:\/\/[^\s<>"'\)\]]+)/i);
		return m ? m[1].replace(/[.,;:\)\]]+$/, '') : null;
	},

	extractTitle: function (refText) {
		if (!refText) return '';
		let m = refText.match(/"([^"]{10,180})"/);
		if (m) return m[1].trim();
		m = refText.replace(/^[\[\(]?\d+[\]\)]?\s*/, '').match(/[A-Z][^\.]{10,140}\./);
		if (m) return m[0].replace(/\.$/, '').trim();
		return refText.slice(0, 80) + (refText.length > 80 ? '...' : '');
	},

	extractSearchTerms: function (refText) {
		const quoted = (refText || '').match(/"([^"]{10,180})"/);
		if (quoted) return quoted[1].trim();
		const cleaned = (refText || '')
			.replace(/\(\d{4}\)/g, '')
			.replace(/10\.\d{4,9}\/\S+/g, '')
			.replace(/(?:[A-Z]\.){2,}/g, '');
		return cleaned.split(/\s+/).filter(w => w.length > 2).slice(0, 14).join(' ');
	},

	resolveReference: async function (ref, logFn) {
		const cacheKey = ref.normalized || this._normKey(ref.raw);
		if (cacheKey && this._resolveCache.has(cacheKey)) {
			return this._resolveCache.get(cacheKey);
		}

		const cacheAndReturn = (result) => {
			if (cacheKey) {
				if (this._resolveCache.size >= 200) {
					const oldest = this._resolveCache.keys().next().value;
					this._resolveCache.delete(oldest);
				}
				this._resolveCache.set(cacheKey, result);
			}
			return result;
		};

		const doi = ref.doi || this.extractDOI(ref.raw);
		if (doi) {
			return cacheAndReturn({
				doi,
				arxivId: null,
				url: 'https://doi.org/' + doi,
				crossref: null,
				title: ref.title,
				source: 'doi'
			});
		}

		const arxivId = ref.arxivId || this.extractArxivId(ref.raw);
		if (arxivId) {
			return cacheAndReturn({
				doi: null,
				arxivId,
				url: 'https://arxiv.org/abs/' + arxivId,
				crossref: null,
				title: ref.title,
				source: 'arxiv'
			});
		}

		const crossrefItem = await this.queryCrossref(ref.queryText || ref.raw, logFn);
		if (crossrefItem) {
			const crDoi = crossrefItem.DOI || null;
			const crUrl = crDoi ? ('https://doi.org/' + crDoi) : (crossrefItem.URL || null);
			const crTitle = (Array.isArray(crossrefItem.title) && crossrefItem.title[0]) || ref.title;
			return cacheAndReturn({
				doi: crDoi,
				arxivId: null,
				url: crUrl,
				crossref: crossrefItem,
				title: crTitle,
				source: 'crossref'
			});
		}

		const directUrl = ref.url || this.extractURL(ref.raw);
		if (directUrl) {
			return cacheAndReturn({
				doi: null,
				arxivId: null,
				url: directUrl,
				crossref: null,
				title: ref.title,
				source: 'url'
			});
		}

		return cacheAndReturn({
			doi: null,
			arxivId: null,
			url: null,
			crossref: null,
			title: ref.title,
			source: 'fallback'
		});
	},

	queryCrossref: async function (refText, logFn) {
		try {
			const query = (refText || '').slice(0, 350);
			const endpoint = 'https://api.crossref.org/works?query.bibliographic=' + encodeURIComponent(query) + '&rows=1';
			const resp = await Zotero.HTTP.request('GET', endpoint, {
				headers: { Accept: 'application/json' },
				timeout: 6000
			});
			const data = JSON.parse(resp.responseText);
			const item = data && data.message && data.message.items && data.message.items[0];
			if (!item) return null;

			if (!this.isCrossrefMatchValid(refText, item)) {
				if (logFn) logFn('Crossref candidate rejected (low similarity)');
				return null;
			}
			return item;
		} catch (e) {
			if (logFn) logFn('Crossref lookup failed: ' + e);
			return null;
		}
	},

	isCrossrefMatchValid: function (refText, item) {
		const crTitle = Array.isArray(item.title) ? item.title[0] : '';
		if (!crTitle) return false;

		const refLower = this._normKey(refText);
		const titleWords = this._normKey(crTitle)
			.split(' ')
			.filter(w => w.length >= 4 && !this.STOPWORDS.has(w));

		if (!titleWords.length) return false;

		let matchedWords = 0;
		for (const w of titleWords) {
			if (refLower.includes(w)) matchedWords++;
		}
		const overlapRatio = matchedWords / titleWords.length;

		let yearMatches = false;
		const refYears = refText.match(/\b(19|20)\d{2}\b/g);
		const crYear = item.issued && item.issued['date-parts'] && item.issued['date-parts'][0] && item.issued['date-parts'][0][0];
		if (refYears && crYear) {
			yearMatches = refYears.some(y => Math.abs(parseInt(y, 10) - crYear) <= 1);
		}

		if (overlapRatio >= 0.5 && matchedWords >= 2) return true;
		if ((item.score || 0) >= 50 && overlapRatio >= 0.35) return true;
		if (titleWords.length <= 2 && overlapRatio >= 0.5 && yearMatches) return true;
		return false;
	}
};

try {
	if (typeof globalThis !== 'undefined') {
		globalThis.ReferenceResolver = ReferenceResolver;
	}
} catch (_) {}
