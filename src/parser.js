// Reference Search — High-Speed Bibliography Parser & Inverted Token Index
// Supports many citation formats (IEEE [1], Vancouver/Nature "1.", "(1)", "1)", bare "1",
// AMS/alpha [Vas17], APA/Harvard/Chicago/MLA author-year) — inline-glued or line-separated —
// up to 5,000 references in near-linear time.

var ReferenceParser = {
	MAX_REFERENCES: 5000,
	MAX_REF_NUMBER: 5000,
	MAX_MEDIAN_SEGMENT: 1200,
	_nextParseId: 1,

	// Bibliography section headings (EN / FR / PT / ES / DE / KO / ZH)
	HEADING_ALT: '(?:References|Reference\\s+List|Bibliography|Works\\s+Cited|Literature\\s+Cited|Cited\\s+Literature|Notes\\s+and\\s+References|R[\\u00E9e]f[\\u00E9e]rences(?:\\s+bibliographiques)?|Refer[\\u00EAe]ncias|Referencias|Bibliograf[\\u00EDi]a|Bibliographie|Literatur(?:verzeichnis)?|Literature|\\uCC38\\uACE0\\s*\\uBB38\\uD5CC|\\u53C2\\u8003\\u6587\\u732E)',

	// Characters that may start a reference entry right after its number marker
	ENTRY_START: '(?:[A-Z\\u00C0-\\u00D6\\u00D8-\\u00DE\\u0141\\u017D\\u0160"\\u201C\'(\\u2018]|(?:van|von|de|der|den|di|du|da|le|la|ten|ter)\\s|[\\u2014\\u2013_\\-]{2,})',

	headingLineRegex: function (flags) {
		return new RegExp('(?:^|\\r?\\n|\\f)\\s*(?:(?:[1-9]\\d?|[IVX]{1,4})\\.?\\s+)?' + this.HEADING_ALT + '\\s*:?\\s*(?:\\r?\\n|\\f|$)', flags || 'gi');
	},

	runningHeaderLineRegex: function (flags) {
		return new RegExp('(?:^|\\r?\\n|\\f)\\s*(?:\\d{1,4}\\s+' + this.HEADING_ALT + '|' + this.HEADING_ALT + '\\s+\\d{1,4})\\s*(?=\\r?\\n|\\f|$)', flags || 'gi');
	},

	isRunningHeaderLine: function (line) {
		if (!line) return false;
		const trimmed = line.trim();
		if (!trimmed) return false;
		return new RegExp('^(?:\\d{1,4}\\s+' + this.HEADING_ALT + '|' + this.HEADING_ALT + '\\s+\\d{1,4})$', 'i').test(trimmed);
	},

	// Removes detached spacing accents produced by LaTeX/TeX PDF extraction
	// e.g. "Repr \u0301esentation" -> "Representation", "E \u0301cole" -> "Ecole", "syste`mes" -> "systemes"
	cleanSpacingAccents: function (str) {
		return String(str || '')
			.replace(/`/g, '')
			.replace(/\s?[\u00B4\u02C6-\u02DD\u00A8\u00AF\u00B8\u0300-\u036F](?=[A-Za-z])/g, '')
			.replace(/\s+[\u0300-\u036F]/g, '')
			.replace(/[\u00B4\u02C6-\u02DD\u00A8\u00AF\u00B8]/g, '');
	},

	normalizeText: function (str) {
		return ReferenceParser.cleanSpacingAccents(str)
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase()
			.replace(/[^a-z0-9\s]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
	},

	stripTrailingBackrefs: function (str) {
		if (!str) return '';
		return String(str).replace(/\.\s+\d{1,3}(?:,\s*\d{1,3})*\s*$/, '.').trim();
	},

	tokenize: function (normalized) {
		const set = new Set();
		if (!normalized) return set;
		for (const w of normalized.split(' ')) {
			if (w.length >= 3) set.add(w);
		}
		return set;
	},

	// Canonical marker form so parser and DOM matcher agree: "[12]", "12.", "12)", "12", "[vas17]"
	canonicalMarker: function (marker) {
		if (!marker) return null;
		const m = String(marker).trim().toLowerCase();
		let x;
		if ((x = m.match(/^\[\s*(\d{1,4})\s*\]$/))) return '[' + parseInt(x[1], 10) + ']';
		if ((x = m.match(/^(\d{1,4})\.$/))) return parseInt(x[1], 10) + '.';
		if ((x = m.match(/^\(?(\d{1,4})\)$/))) return parseInt(x[1], 10) + ')';
		if ((x = m.match(/^(\d{1,4})$/))) return String(parseInt(x[1], 10));
		return m;
	},

	looksLikeUnnumberedAuthorStart: function (line) {
		const trimmed = (line || '').trim();
		if (!trimmed) return false;

		if (/^(?:In\b|Proceedings\b|Journal\b|Transactions\b|Annals\b|Bulletin\b|Lecture\b|Advances\b|International\b|Annual\b|Conference\b|Symposium\b|Workshop\b|Technical\b|Preprint\b|Available\b|Retrieved\b|Accessed\b|Vol\.|No\.|pp?\.|Ch\.|Sec\.|Ed\.|Eds\.|Springer\b|Elsevier\b|Wiley\b|Cambridge\b|Oxford\b|Academic\b|University\b|Department\b|Press\b|http|doi:|arXiv:)/i.test(trimmed)) {
			return false;
		}
		if (/^[JP]\.\s+(?:Number|Math|Phys|Chem|Biol|Sci|Stat|Comput|Alg|Geom|Anal|Soc|Acad|Res|Eng|Med|Econ|Psych|Opt|Appl|Theor|Pure|Comb|Graph|Inf|Syst|Mach|Learn|Artif|Intell|Amer|Eur|Lond|Inst|Proc|Trans|Ann|Bull|Rev|Lett|Commun|Discrete|Linear|Probab|Func|Diff|Topol|Logic|Symb|Cryptol|Coding|Complex|Autom|Lang|ACM|IEEE|Natl)\b/i.test(trimmed)) {
			return false;
		}

		// 1. Surname, Initial/First  (APA / Harvard / Chicago / MLA / ABNT uppercase "SMITH, J.")
		if (/^[A-ZÀ-ÖØ-Þ][a-zA-ZÀ-ÖØ-öø-ÿ'\-]{1,30}(?:\s+[a-zA-ZÀ-ÖØ-öø-ÿ'\-]{1,20})?,\s+[A-ZÀ-ÖØ-Þ]/.test(trimmed)) {
			return true;
		}
		// 2. Initial(s). Surname  ("F. Luca, ...", "C. Mauduit and ...")
		if (/^[A-ZÀ-ÖØ-Þ]\.(?:[\s\-]?[A-ZÀ-ÖØ-Þ]\.)*\s+(?:(?:van|von|de|del|della|der|di|du|la|le)\s+)*[A-ZÀ-ÖØ-Þ][a-zA-ZÀ-ÖØ-öø-ÿ'\-]{1,30}(?:[,.\s]|$)/.test(trimmed)) {
			return true;
		}
		// 3. Firstname [M.] Surname followed by an author separator
		if (/^[A-ZÀ-ÖØ-Þ][a-zA-ZÀ-ÖØ-öø-ÿ'\-]{1,25}\s+(?:[A-ZÀ-ÖØ-Þ]\.\s+)?(?:(?:van|von|de|del|della|der|di|du|la|le)\s+)*[A-ZÀ-ÖØ-Þ][a-zA-ZÀ-ÖØ-öø-ÿ'\-]{1,30}(?:,|\s+and\s+|\s+&\s+|\.\s+|\s+\((?:19|20)\d{2})/.test(trimmed)) {
			return true;
		}
		// 4. Vancouver "Surname AB, ..." / "Surname AB."
		if (/^[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ'\-]+(?:[\s\-][A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ'\-]+)?\s+[A-Z]{1,3}(?:,\s|\.\s|\s+and\s)/.test(trimmed)) {
			return true;
		}
		// 5. Particle surnames ("van der Waals, J.", "de Bruijn, N. G.")
		if (/^(?:(?:van|von|de|del|della|der|den|di|du|la|le|da|dos|ten|ter)\s+)+[A-ZÀ-ÖØ-Þ][a-zA-ZÀ-ÖØ-öø-ÿ'\-]+,\s+[A-ZÀ-ÖØ-Þ]/.test(trimmed)) {
			return true;
		}
		// 6. Repeated-author dash (Chicago / MLA "———. Title")
		if (/^[\u2014\u2013_\-]{2,}[.,]?\s/.test(trimmed)) {
			return true;
		}
		return false;
	},

	entryLooksComplete: function (text) {
		const trimmed = (text || '').trim();
		if (trimmed.length < 45) return false;
		const hasYearOrId = /\b(?:19|20)\d{2}\b/.test(trimmed)
			|| /arXiv:\d{4}\.\d{4,5}/i.test(trimmed)
			|| /10\.\d{4,9}\//.test(trimmed);
		if (!hasYearOrId) return false;
		if (/[,;:&\-–]\s*$/.test(trimmed) || /\band\s*$/i.test(trimmed)) return false;

		return /[.\)\]]\s*$/.test(trimmed)
			|| /\.\s+\d{1,3}(?:,\s*\d{1,3})*\s*$/.test(trimmed)
			|| /(?:\b(?:19|20)\d{2}[a-z]?|\d{1,5}[–-]\d{1,5})\.?\s*$/.test(trimmed);
	},

	extractAuthorPrefix: function (raw) {
		if (!raw) return null;
		const body = String(raw)
			.replace(/^\s*(?:\[\s*[A-Za-z0-9.\-+\u2013']{1,16}\s*\]|\(\s*(?!(?:19|20)\d{2}\s*\))\d{1,4}\s*\)(?=\s)|\d{1,4}[.)](?=\s)|\d{1,4}(?=\s+[A-Z\u00C0-\u024F]))\s*/, '')
			.replace(/\s*\(Cited\s+in\s+[^)]+\)\.?\s*$/i, '')
			.trim();
		if (!body) return null;
		if (/^(?:\(\s*(?:(?:19|20)\d{2}[a-z]?|to\s+appear|preprint|predprint)|[\u2014\u2013_\-]{2,}|[\u2018\u2019'"\u201C])/i.test(body)) {
			return null;
		}

		const cleanAuthor = (s) => {
			let a = s.replace(/[,;:\s]+$/, '').trim();
			// Strip trailing period unless it belongs to a single-letter initial (e.g. "A. G.")
			if (a.endsWith('.') && !/\b[A-Z\u00C0-\u024F]\.$/.test(a)) {
				a = a.slice(0, -1).trim();
			}
			return a;
		};

		let m = body.match(/^(.{2,110}?)\s+\((?:(?:19|20)\d{2}[a-z]?|to\s+appear|preprint|predprint)[^)]*\)/i);
		if (m && m[1]) {
			const cand = cleanAuthor(m[1]);
			if (cand.length >= 2 && cand.split(/\s+/).length <= 14) return cand;
		}

		m = body.match(/^(.{2,110}?)[.,]\s+[\u2018\u201C"']/);
		if (m && m[1]) {
			const cand = cleanAuthor(m[1]);
			if (cand.length >= 2 && cand.split(/\s+/).length <= 14) return cand;
		}

		m = body.match(/^([A-Z\u00C0-\u024F][^,;:\n]{1,90}?),\s+(?!(?:[A-Z]\.|and\b|et\b|&))[A-Z\u00C0-\u024F]/);
		if (m && m[1]) {
			const cand = m[1].trim();
			if (cand.length >= 2 && cand.split(/\s+/).length <= 12) return cand;
		}
		return null;
	},

	buildQueryText: function (raw, inheritedAuthor) {
		const cleanRaw = this.cleanSpacingAccents(raw).replace(/\s+/g, ' ').trim();
		const noMarker = cleanRaw
			.replace(/^\s*(?:\[\s*[A-Za-z0-9.\-+\u2013']{1,16}\s*\]|\(\s*(?!(?:19|20)\d{2}\s*\))\d{1,4}\s*\)(?=\s)|\d{1,4}[.)](?=\s)|\d{1,4}(?=\s+[A-Z\u00C0-\u024F(\u2018"'\u2014\u2013_\-]))\s*/, '')
			.trim();
		const stripped = noMarker.replace(/\s*\(Cited\s+in\s+[^)]+\)\.?\s*$/i, '').trim();
		if (!inheritedAuthor) return stripped || cleanRaw;

		if (/^(?:\(\s*(?:(?:19|20)\d{2}[a-z]?|to\s+appear|preprint|predprint)|[\u2014\u2013_\-]{2,}|[\u2018\u2019'"\u201C])/i.test(stripped)) {
			const withoutDash = stripped.replace(/^[\u2014\u2013_\-]{2,}[.,]?\s*/, '').trim();
			return inheritedAuthor + ' ' + withoutDash;
		}
		return stripped || cleanRaw;
	},

	buildReferenceObject: function (raw, index, marker, queryText) {
		const cleanRaw = this.cleanSpacingAccents(raw).replace(/\s+/g, ' ').trim();
		const normalized = this.normalizeText(cleanRaw);
		const hasResolver = typeof ReferenceResolver !== 'undefined';
		return {
			index: typeof index === 'number' ? index : -1,
			marker: this.canonicalMarker(marker),
			raw: cleanRaw,
			queryText: queryText || cleanRaw,
			normalized,
			tokens: this.tokenize(normalized),
			title: hasResolver ? ReferenceResolver.extractTitle(cleanRaw) : cleanRaw.slice(0, 80),
			doi: hasResolver ? ReferenceResolver.extractDOI(cleanRaw) : null,
			arxivId: hasResolver ? ReferenceResolver.extractArxivId(cleanRaw) : null,
			url: hasResolver ? ReferenceResolver.extractURL(cleanRaw) : null
		};
	},

	buildIndex: function (references) {
		const markerMap = new Map();
		const tokenIndex = new Map();
		const total = references.length;

		for (let i = 0; i < total; i++) {
			const ref = references[i];
			if (ref.marker && !markerMap.has(ref.marker)) {
				markerMap.set(ref.marker, i);
			}
			for (const tok of ref.tokens) {
				let list = tokenIndex.get(tok);
				if (!list) {
					list = [i];
					tokenIndex.set(tok, list);
				} else {
					list.push(i);
				}
			}
		}

		// Prune generic tokens appearing in too many references to keep candidate lists sparse
		const maxPosting = Math.max(25, Math.floor(total * 0.15));
		for (const [tok, list] of tokenIndex.entries()) {
			if (list.length > maxPosting) {
				tokenIndex.delete(tok);
			}
		}

		return { markerMap, tokenIndex };
	},

	// Longest monotonic run of reference numbers (1, 2, 3, ...) among marker candidates.
	buildMarkerChain: function (cands) {
		if (cands.length < 3) return [];
		const last = new Map();
		for (let i = 0; i < cands.length; i++) last.set(cands[i].num, i);

		const hasCloseSuccessor = (i) => {
			const base = cands[i].num;
			for (let d = 1; d <= 5; d++) {
				const p = last.get(base + d);
				if (p !== undefined && p > i) return true;
			}
			return false;
		};

		let best = [];
		let bestIdxSet = new Set();
		let tried = 0;
		for (let s = 0; s < cands.length && tried < 60; s++) {
			if (bestIdxSet.has(s) || (cands.length - s) <= best.length) continue;
			if (!hasCloseSuccessor(s)) continue;
			tried++;
			const chain = [cands[s]];
			const idxList = [s];
			let lastNum = cands[s].num;
			for (let j = s + 1; j < cands.length; j++) {
				const n = cands[j].num;
				if (n <= lastNum || n > lastNum + 15) continue;
				if (n > lastNum + 1) {
					const p = last.get(lastNum + 1);
					if (p !== undefined && p > j) continue;
				}
				chain.push(cands[j]);
				idxList.push(j);
				lastNum = n;
			}
			if (chain.length > best.length) {
				best = chain;
				bestIdxSet = new Set(idxList);
			}
			if (best.length >= cands.length * 0.9) break;
		}
		return best;
	},

	medianSegmentLength: function (chain) {
		if (chain.length < 2) return 0;
		const lens = [];
		for (let k = 0; k + 1 < chain.length; k++) {
			lens.push(chain[k + 1].start - chain[k].end);
		}
		lens.sort((a, b) => a - b);
		return lens[Math.floor(lens.length / 2)];
	},

	// Splits numbered bibliographies regardless of whether line breaks survived extraction.
	splitMonotonicNumbered: function (sectionText) {
		if (!sectionText) return null;
		const cleaned = sectionText.replace(/(?:^|\r?\n|\f)\s*\d{1,4}\s*(?=\r?\n|\f|$)/g, '\n');
		const START = this.ENTRY_START;

		const patterns = [
			{
				style: 'bracket',
				text: cleaned,
				re: new RegExp('(?:^|[\\s\\f.,;:)\\d])\\[\\s*(\\d{1,4})\\s*\\](?=\\s|' + START + ')', 'g'),
				fmt: n => '[' + n + ']',
				startOf: m => m.index + m[0].indexOf('[')
			},
			{
				style: 'numbered-dot',
				text: cleaned,
				re: new RegExp('(?:^|[\\s\\f])(\\d{1,4})\\.(?=\\s+' + START + ')', 'g'),
				fmt: n => n + '.',
				startOf: m => m.index + m[0].search(/\S/)
			},
			{
				style: 'numbered-paren',
				text: cleaned,
				re: new RegExp('(?:^|[\\s\\f])\\(?(\\d{1,4})\\)(?=\\s+' + START + ')', 'g'),
				fmt: n => n + ')',
				startOf: m => m.index + m[0].search(/\S/)
			},
			{
				style: 'numbered-bare',
				text: sectionText,
				re: new RegExp('(?:^|[\\r\\n\\f])[ \\t]*(\\d{1,4})[ \\t]*(?:\\r?\\n[ \\t]*)?(?=' + START + ')', 'g'),
				fmt: n => String(n),
				startOf: m => m.index + m[0].search(/\d/)
			}
		];

		let best = null;
		for (const p of patterns) {
			const cands = [];
			let m;
			while ((m = p.re.exec(p.text)) !== null) {
				const num = parseInt(m[1], 10);
				if (num <= 0 || num > this.MAX_REF_NUMBER) continue;
				cands.push({ num, start: p.startOf(m), end: m.index + m[0].length });
			}
			const chain = this.buildMarkerChain(cands);
			if (chain.length < 3) continue;
			// Reject chains that are really page numbers / section numbers (huge gaps between markers)
			if (this.medianSegmentLength(chain) > this.MAX_MEDIAN_SEGMENT) continue;
			if (!best || chain.length > best.chain.length) {
				best = { chain, pattern: p };
			}
		}
		if (!best) return null;

		const { chain, pattern } = best;
		const entries = [];
		for (let k = 0; k < chain.length; k++) {
			const sliceEnd = k + 1 < chain.length ? chain[k + 1].start : pattern.text.length;
			const rawSlice = pattern.text.slice(chain[k].end, sliceEnd)
				.replace(/[\r\n\f]+/g, ' ')
				.replace(/\s+/g, ' ')
				.trim()
				.replace(/([a-z])-\s+([a-z])/g, '$1$2');
			const cleanedEntry = this.stripTrailingBackrefs(rawSlice);
			if (cleanedEntry.length >= 25) {
				entries.push({ raw: cleanedEntry, marker: pattern.fmt(chain[k].num) });
			}
		}
		return entries.length >= 3 ? { entries, style: pattern.style } : null;
	},

	// Safety pass: split entries that still contain "... 2025. [29] Author" glued inside.
	splitGluedBracketEntries: function (entries) {
		if (!entries || !entries.length) return [];
		const out = [];
		const gluedRe = new RegExp('(?:\\.\\s*(?:\\d{1,3}(?:,\\s*\\d{1,3})*)?)\\s*\\[\\s*(\\d{1,4})\\s*\\]\\s*(?=' + this.ENTRY_START + ')', 'g');

		for (const entry of entries) {
			const text = entry && entry.raw ? entry.raw : '';
			if (!text) continue;

			gluedRe.lastIndex = 0;
			let match;
			const cutPoints = [];
			while ((match = gluedRe.exec(text)) !== null) {
				const splitAt = match.index + match[0].indexOf('[');
				const nextNum = parseInt(match[1], 10);
				if (splitAt > 20 && nextNum > 0 && nextNum <= this.MAX_REF_NUMBER) {
					cutPoints.push({ splitAt, contentStart: match.index + match[0].length, marker: '[' + nextNum + ']' });
				}
			}

			if (!cutPoints.length) {
				out.push(entry);
				continue;
			}

			let prevStart = 0;
			let prevMarker = entry.marker || null;
			for (const cp of cutPoints) {
				const part = this.stripTrailingBackrefs(text.slice(prevStart, cp.splitAt).trim());
				if (part.length >= 25) out.push({ raw: part, marker: prevMarker });
				prevStart = cp.contentStart;
				prevMarker = cp.marker;
			}
			const tail = this.stripTrailingBackrefs(text.slice(prevStart).trim());
			if (tail.length >= 25) out.push({ raw: tail, marker: prevMarker });
		}
		return out;
	},

	// Safety pass for "N." / "N)" styles: split "... 1994. 48. P. Arnoux" when entry 47 swallowed 48.
	splitGluedSequentialEntries: function (entries) {
		if (!entries || !entries.length) return [];
		const out = [];
		for (const entry of entries) {
			const mk = entry && entry.marker ? String(entry.marker).match(/^(\d{1,4})([.)])$/) : null;
			if (!mk) {
				out.push(entry);
				continue;
			}
			let n = parseInt(mk[1], 10);
			const suf = mk[2];
			let text = entry.raw;
			let marker = entry.marker;
			for (let guard = 0; guard < 50; guard++) {
				const next = n + 1;
				if (!text.includes(String(next) + suf)) break;
				const re = new RegExp('[.)\\]]\\s*(?:\\d{1,3}(?:,\\s*\\d{1,3})*)?\\s+\\(?' + next + '\\' + suf + '\\s+(?=' + this.ENTRY_START + ')');
				const mm = re.exec(text);
				if (!mm || mm.index < 20) break;
				const part = this.stripTrailingBackrefs(text.slice(0, mm.index + 1).trim());
				if (part.length >= 25) out.push({ raw: part, marker });
				text = text.slice(mm.index + mm[0].length);
				marker = next + suf;
				n = next;
			}
			const tail = this.stripTrailingBackrefs(text.trim());
			if (tail.length >= 25) out.push({ raw: tail, marker });
		}
		return out;
	},

	finalize: function (rawEntries, refStartPage, style, t0) {
		const glued = this.splitGluedSequentialEntries(this.splitGluedBracketEntries(rawEntries));
		let lastAuthor = null;
		const references = glued.slice(0, this.MAX_REFERENCES).map((entry, idx) => {
			const detectedAuthor = this.extractAuthorPrefix(entry.raw);
			const queryText = this.buildQueryText(entry.raw, detectedAuthor ? null : lastAuthor);
			if (detectedAuthor) lastAuthor = detectedAuthor;
			return this.buildReferenceObject(entry.raw, idx, entry.marker, queryText);
		});
		const { markerMap, tokenIndex } = this.buildIndex(references);
		return {
			parseId: this._nextParseId++,
			references,
			refStartPage,
			parseStyle: style,
			parseMs: Date.now() - t0,
			markerMap,
			tokenIndex
		};
	},

	parseReferences: function (text, totalPages, pageOffset) {
		const t0 = Date.now();
		const basePage = (typeof pageOffset === 'number' && pageOffset > 0) ? pageOffset : 1;
		const empty = {
			parseId: this._nextParseId++,
			references: [],
			refStartPage: basePage,
			parseStyle: 'none',
			parseMs: 0,
			markerMap: new Map(),
			tokenIndex: new Map()
		};
		if (!text || text.length < 50) return empty;

		try {
			const headingRegex = this.headingLineRegex('gi');
			const headingMatches = [];
			let match;
			while ((match = headingRegex.exec(text)) !== null) {
				headingMatches.push(match);
			}

			let chosenHeading = null;
			if (headingMatches.length > 0) {
				let idx = headingMatches.length - 1;
				chosenHeading = headingMatches[idx];
				while (idx > 0) {
					const prev = headingMatches[idx - 1];
					const gap = chosenHeading.index - (prev.index + prev[0].length);
					if (gap > 6000) break;
					const between = text.slice(prev.index + prev[0].length, chosenHeading.index);
					if (/\b(?:19|20)\d{2}\b/.test(between) || /\[\d{1,4}\]/.test(between)) {
						idx--;
						chosenHeading = prev;
					} else {
						break;
					}
				}
			}

			let startIndex = -1;
			let headingEnd = -1;
			if (chosenHeading) {
				startIndex = chosenHeading.index;
				headingEnd = chosenHeading.index + chosenHeading[0].length;
			} else {
				const fallbackRegex = new RegExp('(?<![A-Za-z])' + this.HEADING_ALT + '(?![a-z])', 'gi');
				const fbMatches = [];
				let fb;
				while ((fb = fallbackRegex.exec(text)) !== null) {
					if (basePage > 1 || fb.index >= text.length * 0.3) {
						fbMatches.push(fb);
					}
				}
				if (fbMatches.length > 0) {
					let idx = fbMatches.length - 1;
					let chosenFb = fbMatches[idx];
					while (idx > 0) {
						const prev = fbMatches[idx - 1];
						const gap = chosenFb.index - (prev.index + prev[0].length);
						if (gap > 6000) break;
						const between = text.slice(prev.index + prev[0].length, chosenFb.index);
						if (/\b(?:19|20)\d{2}\b/.test(between) || /\[\d{1,4}\]/.test(between)) {
							idx--;
							chosenFb = prev;
						} else {
							break;
						}
					}
					startIndex = chosenFb.index;
					headingEnd = chosenFb.index + chosenFb[0].length;
				}
			}

			if (startIndex < 0) return empty;

			let refStartPage = basePage;
			if (text.includes('\f')) {
				const prefix = text.slice(0, startIndex);
				refStartPage = basePage + (prefix.match(/\f/g) || []).length;
			} else if (totalPages > 0 && basePage === 1) {
				refStartPage = Math.max(1, Math.floor((startIndex / text.length) * totalPages));
			}

			let sectionText = text.slice(headingEnd);
			const endSectionRegex = /(?:^|\r?\n|\f)\s*(?:(?:\d+|[A-Z]|[IVX]+)\.?\s+)?(?:Appendix|Appendices|Supplementary\s+(?:Material|Information|Data)|Supporting\s+Information|Author\s+Contributions|Acknowledgments?|Index|Subject\s+Index|Author\s+Index|Notation\s+Index)\s*(?:\r?\n|\f|$)/i;
			const endMatch = endSectionRegex.exec(sectionText);
			if (endMatch && endMatch.index > 500) {
				sectionText = sectionText.slice(0, endMatch.index);
			}
			sectionText = this.cleanSpacingAccents(sectionText)
				.replace(this.runningHeaderLineRegex('gi'), '\n')
				.replace(new RegExp('\\f\\s*' + this.HEADING_ALT + '\\s*:?\\s*(?=\\r?\\n|\\f)', 'gi'), '\f');

			// Fast path: numbered bibliographies ([1] / 1. / (1) / 1) / bare 1), glued inline or not
			const numbered = this.splitMonotonicNumbered(sectionText);
			if (numbered && numbered.entries.length >= 3) {
				return this.finalize(numbered.entries, refStartPage, 'inline-' + numbered.style, t0);
			}

			// Pre-insert newlines before inline LaTeX alpha-bracket markers ([Vas17]) after a period
			sectionText = sectionText.replace(/(\.\s*(?:\d{1,3}(?:,\s*\d{1,3})*)?)\s+(\[[A-Za-z][A-Za-z0-9+\-'.]{1,15}\]\s+)/g, '$1\n$2');

			let rawLines = sectionText.split(/\r?\n|\f/).map(l => l.trim()).filter(Boolean);
			if (!rawLines.length) {
				empty.refStartPage = refStartPage;
				empty.parseStyle = 'empty';
				empty.parseMs = Date.now() - t0;
				return empty;
			}

			let alphaCount = 0;
			let numberedCount = 0;
			for (const line of rawLines) {
				if (/^\[[A-Za-z][A-Za-z0-9+\-'.]{1,15}\]\s+/.test(line)) alphaCount++;
				if (/^(?:\(\d{1,4}\)|\d{1,4}[\.\)])\s+[A-Z]/.test(line)) numberedCount++;
			}

			let style = 'author-year';
			if (alphaCount >= 2) style = 'alpha';
			else if (numberedCount >= 2) style = 'numbered';

			// Author-year text whose line breaks were lost: split into sentence-level pseudo-lines.
			if (style === 'author-year') {
				const pseudoSplit = new RegExp('(?<=[a-z0-9\\)\\]\\u00E0-\\u00FF]{2}\\.)\\s+(?=' + this.ENTRY_START + ')');
				const expanded = [];
				for (const line of rawLines) {
					if (line.length > 250) {
						for (const piece of line.split(pseudoSplit)) {
							if (piece.trim()) expanded.push(piece.trim());
						}
					} else {
						expanded.push(line);
					}
				}
				rawLines = expanded;
			}

			const rawEntries = [];
			let current = '';

			const appendLine = (buf, line) => {
				if (!buf) return line;
				if (/[a-z]-$/.test(buf) && /^[a-z]/.test(line)) {
					return buf.slice(0, -1) + line;
				}
				return buf + ' ' + line;
			};

			const flushCurrent = () => {
				const rawText = current.replace(/\s+/g, ' ').trim();
				const markerMatch = rawText.match(/^(\[\s*\d{1,4}\s*\]|\[[A-Za-z][A-Za-z0-9+\-'.]{1,15}\]|\(\d{1,4}\)|\d{1,4}[\.\)])\s+/);
				const marker = markerMatch ? this.canonicalMarker(markerMatch[1]) : null;
				const stripped = (markerMatch ? rawText.slice(markerMatch[0].length).trim() : rawText)
					.replace(/([a-z])-\s+([a-z])/g, '$1$2');
				const cleanedEntry = this.stripTrailingBackrefs(stripped);
				if (cleanedEntry.length >= 25) {
					rawEntries.push({ raw: cleanedEntry, marker });
				}
				current = '';
			};

			for (const line of rawLines) {
				if (/^\d{1,4}$/.test(line)) continue;

				let isNew = false;
				if (style === 'alpha') {
					isNew = /^\[[A-Za-z][A-Za-z0-9+\-'.]{1,15}\]\s+/.test(line);
				} else if (style === 'numbered') {
					isNew = /^(?:\(\d{1,4}\)|\d{1,4}[\.\)])\s+[A-Z]/.test(line);
				} else if (this.looksLikeUnnumberedAuthorStart(line) && this.entryLooksComplete(current)) {
					isNew = true;
				}

				if (isNew) {
					flushCurrent();
					current = line;
				} else {
					current = appendLine(current, line);
				}
			}
			flushCurrent();

			return this.finalize(rawEntries, refStartPage, style, t0);
		} catch (_) {
			empty.parseMs = Date.now() - t0;
			return empty;
		}
	}
};

try {
	if (typeof globalThis !== 'undefined') {
		globalThis.ReferenceParser = ReferenceParser;
	}
} catch (_) {}
