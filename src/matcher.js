// Reference Search — Visual-Line DOM Matching & Idempotent Decoration Module
// Uses inverted token index for O(1)-per-line matching even on 1,000+ reference books.

var ReferenceMatcher = {
	clusterSpanColumnLines: function (entries, col) {
		if (!entries.length) return [];
		entries.sort((a, b) => a.top - b.top || a.left - b.left);

		const lines = [];
		for (const entry of entries) {
			const lastLine = lines[lines.length - 1];
			if (lastLine && Math.abs(entry.top - lastLine.anchorTop) <= Math.max(4, lastLine.avgHeight * 0.6)) {
				lastLine.items.push(entry);
				const n = lastLine.items.length;
				lastLine.avgHeight = ((lastLine.avgHeight * (n - 1)) + entry.height) / n;
				if (entry.top < lastLine.top) lastLine.top = entry.top;
				if (entry.bottom > lastLine.bottom) lastLine.bottom = entry.bottom;
				if (entry.left < lastLine.left) lastLine.left = entry.left;
				if (entry.right > lastLine.right) lastLine.right = entry.right;
			} else {
				lines.push({
					col,
					anchorTop: entry.top,
					top: entry.top,
					bottom: entry.bottom,
					left: entry.left,
					right: entry.right,
					avgHeight: entry.height,
					items: [entry],
					spans: [],
					text: ''
				});
			}
		}

		for (const line of lines) {
			line.items.sort((a, b) => a.left - b.left);
			line.spans = line.items.map(i => i.span);
			line.text = line.items.map(i => i.text).join(' ');
		}
		return lines;
	},

	clusterTextLayerLines: function (textLayer) {
		// Single DOM read pass
		const spanEntries = [];
		for (const sp of textLayer.querySelectorAll('span')) {
			const txt = (sp.textContent || '').trim();
			if (!txt) continue;
			const rect = sp.getBoundingClientRect();
			if (!rect || (rect.width === 0 && rect.height === 0)) continue;
			spanEntries.push({
				span: sp,
				text: txt,
				top: rect.top,
				bottom: rect.bottom,
				left: rect.left,
				right: rect.right,
				height: rect.height || 10
			});
		}
		if (!spanEntries.length) return [];

		const layerRect = textLayer.getBoundingClientRect();
		if (layerRect && layerRect.width > 0) {
			const midX = layerRect.left + (layerRect.width / 2);
			let leftOnly = 0;
			let rightOnly = 0;
			const allRowBands = new Set();
			const gutterRowBands = new Set();

			for (const entry of spanEntries) {
				const rowBand = Math.round(entry.top / 12);
				allRowBands.add(rowBand);
				if (entry.right <= midX + 4) leftOnly++;
				if (entry.left >= midX - 4) rightOnly++;
				if (entry.left < midX + 4 && entry.right > midX - 4) {
					gutterRowBands.add(rowBand);
				}
			}

			const totalRows = allRowBands.size;
			if (leftOnly >= 6 && rightOnly >= 6 && totalRows >= 4 && (gutterRowBands.size / totalRows) < 0.12) {
				const col0 = [];
				const col1 = [];
				for (const entry of spanEntries) {
					const centerX = (entry.left + entry.right) / 2;
					if (centerX < midX) col0.push(entry);
					else col1.push(entry);
				}
				return this.clusterSpanColumnLines(col0, 0).concat(this.clusterSpanColumnLines(col1, 1));
			}
		}

		return this.clusterSpanColumnLines(spanEntries, 0);
	},

	extractLineLeadingMarker: function (lineText) {
		if (!lineText) return null;
		const m = lineText.trim().match(/^(\[\s*\d{1,4}\s*\]|\[[A-Za-z][A-Za-z0-9+\-'.]{1,15}\]|\(\d{1,4}\)|\d{1,4}[\.\)]|\d{1,4}(?=\s+[A-Z\u00C0-\u00DE]))(?:\s+|$)/);
		return m ? ReferenceParser.canonicalMarker(m[1]) : null;
	},

	scoreLineForRef: function (lineText, windowText, parsed) {
		const references = parsed && parsed.references;
		if (!references || !references.length) return null;

		const normLine = ReferenceParser.normalizeText(ReferenceParser.stripTrailingBackrefs(lineText));
		const normWindow = ReferenceParser.normalizeText(ReferenceParser.stripTrailingBackrefs(windowText));
		const lineTokens = Array.from(ReferenceParser.tokenize(normLine));
		const windowTokens = Array.from(ReferenceParser.tokenize(normWindow));
		if (!lineTokens.length && normLine.length < 10) return null;

		let candidates = references;
		const tokenIndex = parsed.tokenIndex;
		if (references.length > 40 && tokenIndex && tokenIndex.size > 0) {
			const hitCounts = new Map();
			for (const tok of lineTokens) {
				const postings = tokenIndex.get(tok);
				if (!postings) continue;
				for (let k = 0; k < postings.length; k++) {
					const idx = postings[k];
					hitCounts.set(idx, (hitCounts.get(idx) || 0) + 2);
				}
			}
			for (const tok of windowTokens) {
				const postings = tokenIndex.get(tok);
				if (!postings) continue;
				for (let k = 0; k < postings.length; k++) {
					const idx = postings[k];
					hitCounts.set(idx, (hitCounts.get(idx) || 0) + 1);
				}
			}
			if (hitCounts.size === 0) return null;

			const sortedIds = Array.from(hitCounts.entries())
				.sort((a, b) => b[1] - a[1])
				.slice(0, 20);
			candidates = sortedIds.map(pair => references[pair[0]]);
		}

		let bestRef = null;
		let bestScore = 0;

		for (let i = 0; i < candidates.length; i++) {
			const ref = candidates[i];
			let score = 0;
			let substringHit = false;
			if (normLine.length >= 10 && ref.normalized.includes(normLine)) {
				score += 100;
				substringHit = true;
			}

			let lineHits = 0;
			for (let j = 0; j < lineTokens.length; j++) {
				if (ref.tokens.has(lineTokens[j])) lineHits++;
			}

			let windowHits = 0;
			for (let j = 0; j < windowTokens.length; j++) {
				if (ref.tokens.has(windowTokens[j])) windowHits++;
			}

			score += lineHits * 2 + windowHits;

			const lineRatio = lineTokens.length ? lineHits / lineTokens.length : 0;
			const qualified = substringHit
				|| (lineHits >= 2 && lineRatio >= 0.45)
				|| (lineHits >= 1 && lineTokens.length <= 2 && windowHits >= 3);

			if (qualified && score > bestScore) {
				bestScore = score;
				bestRef = ref;
			}
		}
		return bestRef;
	},

	assignLinesToReferences: function (lines, parsed, pageNum) {
		const assignments = new Array(lines.length).fill(-1);
		if (!lines.length || !parsed || !parsed.references.length) return assignments;

		const refs = parsed.references;
		let minAllowedIdx = 0;

		if (parsed.refStartPage > 0 && pageNum === parsed.refStartPage) {
			const headingRe = new RegExp('^(?:(?:\\d+|[IVX]+)\\.?\\s+)?' + ReferenceParser.HEADING_ALT + '\\s*:?$', 'i');
			let headingIdx = -1;
			for (let i = 0; i < lines.length; i++) {
				if (headingRe.test(lines[i].text.trim())) {
					headingIdx = i;
				}
			}
			if (headingIdx >= 0) {
				minAllowedIdx = headingIdx + 1;
			}
		}

		const markerMap = parsed.markerMap || new Map();
		const bareHeadingRe = new RegExp('^(?:(?:[1-9]\\d?|[IVX]{1,4})\\.?\\s+)?' + ReferenceParser.HEADING_ALT + '\\s*:?$', 'i');
		const skipped = new Uint8Array(lines.length);
		for (let i = 0; i < lines.length; i++) {
			const trimmed = lines[i].text.trim();
			if (ReferenceParser.isRunningHeaderLine(trimmed)) {
				skipped[i] = 1;
			} else if (parsed.refStartPage > 0 && pageNum > parsed.refStartPage && bareHeadingRe.test(trimmed)) {
				skipped[i] = 1;
			}
		}

		// Pass 1: Direct matching using markerMap + inverted token index
		for (let i = minAllowedIdx; i < lines.length; i++) {
			if (skipped[i]) continue;
			const line = lines[i];
			const leadingMarker = this.extractLineLeadingMarker(line.text);
			if (leadingMarker && markerMap.has(leadingMarker)) {
				const candidateIdx = markerMap.get(leadingMarker);
				const lineTokens = Array.from(ReferenceParser.tokenize(ReferenceParser.normalizeText(line.text)));
				if (lineTokens.length === 0 || lineTokens.some(t => refs[candidateIdx].tokens.has(t))) {
					assignments[i] = candidateIdx;
					continue;
				}
			}

			const windowParts = [];
			if (i > minAllowedIdx && !skipped[i - 1] && lines[i - 1].col === line.col) windowParts.push(lines[i - 1].text);
			windowParts.push(line.text);
			if (i + 1 < lines.length && !skipped[i + 1] && lines[i + 1].col === line.col) windowParts.push(lines[i + 1].text);

			const matched = this.scoreLineForRef(line.text, windowParts.join(' '), parsed);
			if (matched) {
				assignments[i] = matched.index >= 0 ? matched.index : refs.indexOf(matched);
			}
		}

		// Pass 2a: Middle gap fill
		for (let i = minAllowedIdx + 1; i < lines.length - 1; i++) {
			if (assignments[i] === -1
				&& !skipped[i]
				&& assignments[i - 1] >= 0
				&& assignments[i + 1] === assignments[i - 1]
				&& lines[i].col === lines[i - 1].col
				&& lines[i].col === lines[i + 1].col) {
				assignments[i] = assignments[i - 1];
			}
		}

		const refFirstLeft = new Map();
		for (let i = minAllowedIdx; i < lines.length; i++) {
			const idx = assignments[i];
			if (idx >= 0 && !refFirstLeft.has(idx)) {
				refFirstLeft.set(idx, lines[i].left);
			}
		}

		// Pass 2b: Forward continuation fill within each column
		const newMarkerRe = /^(?:\[\s*\d{1,4}\s*\]|\[[A-Za-z][A-Za-z0-9+\-'.]{1,15}\]|\(\d{1,4}\)\s+[A-Z]|\d{1,4}[\.\)]\s+[A-Z])/;
		for (let i = minAllowedIdx + 1; i < lines.length; i++) {
			if (assignments[i] !== -1 || skipped[i]) continue;
			const prevIdx = assignments[i - 1];
			if (prevIdx < 0 || lines[i].col !== lines[i - 1].col) continue;

			const gap = lines[i].top - lines[i - 1].bottom;
			if (gap > Math.max(10, lines[i - 1].avgHeight * 0.95)) continue;
			if (newMarkerRe.test(lines[i].text.trim())) continue;

			const prevLineText = lines[i - 1].text.trim();
			const prevLooksFinished = /\.\s*(?:\d{1,3}(?:,\s*\d{1,3})*)?\s*$/.test(prevLineText)
				&& (/\b(?:19|20)\d{2}\b/.test(prevLineText) || /arXiv:\d{4}\.\d{4,5}/i.test(prevLineText) || /10\.\d{4,9}\//.test(prevLineText));
			if (prevLooksFinished && ReferenceParser.looksLikeUnnumberedAuthorStart(lines[i].text)) continue;

			const firstLeft = refFirstLeft.has(prevIdx) ? refFirstLeft.get(prevIdx) : lines[i - 1].left;
			const isIndented = lines[i].left >= firstLeft + 4;
			const isShortTail = lines[i].text.trim().length <= 50;
			const lineTokens = Array.from(ReferenceParser.tokenize(ReferenceParser.normalizeText(lines[i].text)));
			const sharesToken = lineTokens.some(t => refs[prevIdx].tokens.has(t));

			if (isIndented || sharesToken || isShortTail) {
				assignments[i] = prevIdx;
			}
		}

		// Pass 2c: Backward 1-line fill
		for (let i = lines.length - 2; i >= minAllowedIdx; i--) {
			if (assignments[i] !== -1 || skipped[i]) continue;
			const nextIdx = assignments[i + 1];
			if (nextIdx < 0 || lines[i].col !== lines[i + 1].col) continue;

			const gap = lines[i + 1].top - lines[i].bottom;
			if (gap > Math.max(10, lines[i].avgHeight * 0.95)) continue;

			const normLine = ReferenceParser.normalizeText(lines[i].text);
			const lineTokens = Array.from(ReferenceParser.tokenize(normLine));
			const sharesToken = lineTokens.some(t => refs[nextIdx].tokens.has(t));
			const substringMatch = normLine.length >= 6 && refs[nextIdx].normalized.includes(normLine);

			if (sharesToken || substringMatch) {
				assignments[i] = nextIdx;
			}
		}

		return assignments;
	},

	matchReferenceFromElement: function (el, parsed) {
		if (!el || !parsed || !parsed.references.length) return null;

		const refSpan = el.closest('.rs-ref-span[data-rs-ref-idx]');
		if (refSpan) {
			const idx = parseInt(refSpan.getAttribute('data-rs-ref-idx'), 10);
			if (!isNaN(idx) && parsed.references[idx]) {
				return parsed.references[idx];
			}
		}

		const textLayer = el.closest('.textLayer');
		if (!textLayer) return null;

		const pageEl = textLayer.closest('.page');
		const pageNum = pageEl ? parseInt(pageEl.getAttribute('data-page-number') || '0', 10) : 0;
		if (parsed.refStartPage > 1 && pageNum > 0 && pageNum < parsed.refStartPage) {
			return null;
		}

		const targetSpan = el.tagName === 'SPAN' ? el : el.closest('.textLayer span');
		const lines = this.clusterTextLayerLines(textLayer);
		if (!lines.length) return null;

		const clickedIdx = targetSpan ? lines.findIndex(line => line.spans.includes(targetSpan)) : -1;
		if (clickedIdx < 0) return null;

		const assignments = this.assignLinesToReferences(lines, parsed, pageNum);
		const refIdx = assignments[clickedIdx];
		return (refIdx >= 0 && parsed.references[refIdx]) ? parsed.references[refIdx] : null;
	},

	matchReferenceByText: function (text, parsed) {
		if (!text || !parsed || !parsed.references.length) return null;
		return this.scoreLineForRef(text, text, parsed);
	},

	decorateTextLayer: function (textLayer, parsed) {
		try {
			if (!textLayer || !parsed || !parsed.references.length) return;
			const parseKey = String(parsed.parseId || 1);
			if (textLayer.getAttribute('data-rs-decorated') === parseKey) return;

			const pageEl = textLayer.closest('.page');
			const pageNum = pageEl ? parseInt(pageEl.getAttribute('data-page-number') || '0', 10) : 0;
			if (parsed.refStartPage > 1 && pageNum > 0 && pageNum < parsed.refStartPage) {
				return;
			}

			// Read pass
			const lines = this.clusterTextLayerLines(textLayer);
			const assignments = this.assignLinesToReferences(lines, parsed, pageNum);

			// Single write pass
			for (let i = 0; i < lines.length; i++) {
				const refIdx = assignments[i];
				if (refIdx < 0) continue;
				const idxStr = String(refIdx);
				for (const sp of lines[i].spans) {
					if (!sp.classList.contains('rs-ref-span')) {
						sp.classList.add('rs-ref-span');
					}
					sp.setAttribute('data-rs-ref-idx', idxStr);
					if (!sp.getAttribute('title')) {
						sp.setAttribute('title', 'Double-click: Open on web | Right-click: Add to Zotero');
						sp.setAttribute('data-rs-title', '1');
					}
				}
			}
			textLayer.setAttribute('data-rs-decorated', parseKey);
		} catch (_) {}
	}
};

try {
	if (typeof globalThis !== 'undefined') {
		globalThis.ReferenceMatcher = ReferenceMatcher;
	}
} catch (_) {}
