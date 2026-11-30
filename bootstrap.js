if (typeof Zotero == 'undefined') {
	var Zotero;
}
var ReferenceSearch;

async function waitForZotero() {
	// In Zotero 9, Zotero is available during bootstrap
	if (typeof Zotero !== 'undefined' && Zotero.initializationPromise) {
		await Zotero.initializationPromise;
		return true;
	}

	// Fallback for older versions
	dump("[Reference Search] Waiting for Zotero...\n");
	let maxWait = 30; // 30 second timeout
	while (maxWait-- > 0 && typeof Zotero === 'undefined') {
		await new Promise(resolve => setTimeout(resolve, 100));
	}

	if (typeof Zotero === 'undefined') {
		throw new Error("[Reference Search] Zotero object not available after timeout");
	}
	return true;
}

async function install() {
	dump("[Reference Search] Install hook called\n");
	try {
		await waitForZotero();
		dump("[Reference Search] Installation completed\n");
	} catch (e) {
		dump("[Reference Search] Install error: " + e + "\n");
	}
}

async function startup({ id, version, resourceURI, rootURI = resourceURI.spec }) {
	try {
		dump("[Reference Search] Startup hook called - v" + version + "\n");
		try { Zotero.debug("[Reference Search] Startup hook called - v" + version); } catch (_) {}

		// Wait for Zotero
		await waitForZotero();
		dump("[Reference Search] Zotero ready\n");

		// Load reference-search.js
		// In Zotero 7+, Services is automatically available in bootstrap scope
		// No need to import Services.jsm (removed in Firefox 115+)
		if (typeof Services === 'undefined') {
			throw new Error("Services not available in bootstrap scope");
		}

		if (!Services.scriptloader) {
			throw new Error("Services.scriptloader not available");
		}

		const scripts = [
			"src/resolver.js",
			"src/parser.js",
			"src/matcher.js",
			"src/importer.js",
			"reference-search.js"
		];
		for (const file of scripts) {
			dump("[Reference Search] Loading " + file + " from: " + rootURI + file + "\n");
			Services.scriptloader.loadSubScript(rootURI + file);
		}

		if (typeof ReferenceSearch === 'undefined') {
			throw new Error("ReferenceSearch object not found after loading script");
		}

		dump("[Reference Search] Script loaded successfully\n");

		// Initialize plugin
		ReferenceSearch.init({ id, version, rootURI });
		dump("[Reference Search] Plugin initialized\n");

		// Run main (registers reader events, attaches to windows & open readers)
		await ReferenceSearch.main();
		dump("[Reference Search] Startup completed successfully\n");

	} catch (e) {
		const errMsg = "[Reference Search] STARTUP ERROR: " + e + " | stack: " + e.stack;
		dump(errMsg + "\n");
		try { Zotero.debug(errMsg); } catch (_) {}
	}
}

function onMainWindowLoad(win) {
	try {
		if (typeof ReferenceSearch !== 'undefined') {
			ReferenceSearch.addToWindow(win);
		}
	} catch (e) {
		dump("[Reference Search] onMainWindowLoad error: " + e + "\n");
	}
}

function onMainWindowUnload(win) {
	try {
		if (typeof ReferenceSearch !== 'undefined' && ReferenceSearch.removeFromWindow) {
			ReferenceSearch.removeFromWindow(win);
		}
	} catch (e) {
		dump("[Reference Search] onMainWindowUnload error: " + e + "\n");
	}
}

async function shutdown() {
	try {
		dump("[Reference Search] Shutdown hook called\n");
		if (typeof ReferenceSearch !== 'undefined') {
			await ReferenceSearch.shutdown();
		}
		dump("[Reference Search] Shutdown completed\n");
	} catch (e) {
		dump("[Reference Search] Shutdown error: " + e + "\n");
	}
	ReferenceSearch = undefined;
	try {
		if (typeof globalThis !== 'undefined') {
			delete globalThis.ReferenceSearch;
			delete globalThis.ReferenceParser;
			delete globalThis.ReferenceMatcher;
			delete globalThis.ReferenceResolver;
			delete globalThis.ReferenceImporter;
		}
	} catch (_) {}
}

function uninstall() {
	dump("[Reference Search] Uninstall hook called\n");
}
