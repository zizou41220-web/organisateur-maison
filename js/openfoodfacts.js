(() => {
  const OM = (window.OM = window.OM || {});

  const CACHE_KEY = 'om_barcode_cache_v1';
  const CACHE_MAX_ENTRIES = 300;
  const CACHE_TTL_FOUND_MS = 30 * 24 * 60 * 60 * 1000; // 30 jours
  const CACHE_TTL_NOT_FOUND_MS = 24 * 60 * 60 * 1000; // 24 heures
  const REQUEST_TIMEOUT_MS = 4500;

  const PRODUCT_FIELDS =
    'product_name,product_name_fr,generic_name_fr,generic_name,abbreviated_product_name_fr,abbreviated_product_name,brands,quantity,image_front_small_url,categories_tags';

  const PRODUCT_ENDPOINTS = [
    {
      host: 'https://world.openfoodfacts.org',
      sourceLabel: 'Open Food Facts',
      defaultCategory: 'Épicerie',
      priority: 0,
    },
    {
      host: 'https://world.openbeautyfacts.org',
      sourceLabel: 'Open Beauty Facts',
      defaultCategory: 'Hygiène & Beauté',
      priority: 1,
    },
    {
      host: 'https://world.openpetfoodfacts.org',
      sourceLabel: 'Open Pet Food Facts',
      defaultCategory: 'Maison',
      priority: 2,
    },
    {
      host: 'https://world.openproductsfacts.org',
      sourceLabel: 'Open Products Facts',
      defaultCategory: 'Entretien',
      priority: 3,
    },
  ];

  // --- Defensive wrappers around OM.utils ---

  function normalizeBarcode(rawCode) {
    if (OM.utils && typeof OM.utils.normalizeBarcode === 'function') {
      return OM.utils.normalizeBarcode(rawCode);
    }
    if (rawCode === null || rawCode === undefined) return null;
    const cleaned = String(rawCode).replace(/\s+/g, '').trim();
    return cleaned.length > 0 ? cleaned : null;
  }

  function inferCategory(text = '', tags = []) {
    if (OM.utils && typeof OM.utils.inferCategory === 'function') {
      return OM.utils.inferCategory(text, tags);
    }
    return null;
  }

  function validateGs1Checksum(rawCode) {
    if (OM.utils && typeof OM.utils.validateGs1Checksum === 'function') {
      return OM.utils.validateGs1Checksum(rawCode);
    }
    const cleaned = String(rawCode || '').replace(/\s+/g, '');
    if (!/^\d+$/.test(cleaned) || ![8, 12, 13, 14].includes(cleaned.length)) {
      return { valid: true, format: 'OTHER', digits: cleaned };
    }
    const len = cleaned.length;
    const lastDigit = Number(cleaned[len - 1]);
    let sum = 0;
    for (let i = len - 2, pos = 0; i >= 0; i -= 1, pos += 1) {
      sum += Number(cleaned[i]) * (pos % 2 === 0 ? 3 : 1);
    }
    const computed = (10 - (sum % 10)) % 10;
    const format = len === 13 ? 'EAN-13' : len === 8 ? 'EAN-8' : len === 12 ? 'UPC-A' : 'GTIN-14';
    return { valid: computed === lastDigit, format, digits: cleaned };
  }

  function getBarcodeVariants(rawCode) {
    if (OM.utils && typeof OM.utils.getBarcodeVariants === 'function') {
      return OM.utils.getBarcodeVariants(rawCode);
    }
    const code = normalizeBarcode(rawCode);
    if (!code) return [];
    const set = new Set([code]);
    if (/^\d{12}$/.test(code)) set.add(`0${code}`);
    if (/^\d{13}$/.test(code) && code.startsWith('0')) set.add(code.slice(1));
    if (/^\d{7}$/.test(code)) set.add(`0${code}`);
    return Array.from(set);
  }

  function parseVariableWeightBarcode(rawCode) {
    if (OM.utils && typeof OM.utils.parseVariableWeightBarcode === 'function') {
      return OM.utils.parseVariableWeightBarcode(rawCode);
    }
    const cleaned = String(rawCode || '').replace(/\s+/g, '');
    if (/^2[0-9]\d{11}$/.test(cleaned)) {
      return {
        isVariableWeight: true,
        prefix: cleaned.slice(0, 7),
        department: cleaned.slice(0, 2),
        productCode: cleaned.slice(2, 7),
        valueDigits: cleaned.slice(7, 12),
      };
    }
    return { isVariableWeight: false, prefix: null };
  }

  // --- Pack size helper ---

  function parsePackSize(quantityStr = '') {
    const str = String(quantityStr || '').trim();
    if (!str) return 1;
    const multMatch =
      str.match(/(\d{1,2})\s*[x×*]\s*\d/i) ||
      str.match(/(?:lot|pack)\s*(?:de\s*)?(\d{1,2})\b/i) ||
      str.match(
        /\b(\d{1,2})\s*(?:bouteilles?|canettes?|briques?|yaourts?|pots?|tranches?|rouleaux?|capsules?|dosettes?|sachets?|tablettes?|biscuits?|portions?|boîtes?|boites?|flacons?|barquettes?|paquets?|pièces?|pieces?)\b/i
      );
    if (multMatch) {
      const n = parseInt(multMatch[1], 10);
      if (n >= 2 && n <= 48) return n;
    }
    return 1;
  }

  // --- Persistent localStorage LRU cache ---

  function readCacheMap() {
    try {
      if (typeof localStorage === 'undefined') return {};
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeCacheMap(map) {
    try {
      if (typeof localStorage === 'undefined') return;
      const entries = Object.entries(map);
      if (entries.length > CACHE_MAX_ENTRIES) {
        entries.sort((a, b) => {
          const tsA = Number((a[1] && (a[1].lastAccess || a[1].cachedAt)) || 0);
          const tsB = Number((b[1] && (b[1].lastAccess || b[1].cachedAt)) || 0);
          return tsB - tsA;
        });
        const trimmed = Object.fromEntries(entries.slice(0, CACHE_MAX_ENTRIES));
        localStorage.setItem(CACHE_KEY, JSON.stringify(trimmed));
      } else {
        localStorage.setItem(CACHE_KEY, JSON.stringify(map));
      }
    } catch {
      // Ignore storage quota or private mode failures
    }
  }

  function stripCacheMeta(entry, requestedBarcode) {
    const out = { ...entry.data };
    if (requestedBarcode) out.barcode = requestedBarcode;
    return out;
  }

  function getCachedLookup(barcode) {
    const map = readCacheMap();
    const now = Date.now();
    let changed = false;

    const exact = map[barcode];
    if (exact && exact.data && typeof exact.expiresAt === 'number') {
      if (exact.expiresAt > now) {
        if (now - (exact.lastAccess || 0) > 60000) {
          exact.lastAccess = now;
          changed = true;
        }
        if (changed) writeCacheMap(map);
        return stripCacheMeta(exact, barcode);
      }
      delete map[barcode];
      changed = true;
    }

    // Fallback: check barcode variants only for positive cached hits
    const variants = getBarcodeVariants(barcode);
    for (const v of variants) {
      if (v === barcode) continue;
      const entry = map[v];
      if (!entry || !entry.data || typeof entry.expiresAt !== 'number') continue;
      if (entry.expiresAt <= now) {
        delete map[v];
        changed = true;
        continue;
      }
      if (entry.data.found === true && (entry.data.status === 'found' || entry.data.status === 'stub')) {
        if (now - (entry.lastAccess || 0) > 60000) {
          entry.lastAccess = now;
          changed = true;
        }
        if (changed) writeCacheMap(map);
        return stripCacheMeta(entry, barcode);
      }
    }

    if (changed) writeCacheMap(map);
    return null;
  }

  function setCachedLookup(barcode, result) {
    if (!barcode || !result || !result.status) return;
    let ttl = 0;
    if (result.status === 'found' || result.status === 'stub') {
      ttl = CACHE_TTL_FOUND_MS;
    } else if (result.status === 'not_found') {
      ttl = CACHE_TTL_NOT_FOUND_MS;
    } else {
      // Never cache timeout / offline / rate_limited / error / aborted / invalid_checksum / variable_weight
      return;
    }

    const map = readCacheMap();
    const now = Date.now();

    // Purge expired entries opportunistically before inserting
    for (const key of Object.keys(map)) {
      const entry = map[key];
      if (!entry || typeof entry.expiresAt !== 'number' || entry.expiresAt <= now) {
        delete map[key];
      }
    }

    map[barcode] = {
      data: { ...result, barcode },
      cachedAt: now,
      lastAccess: now,
      expiresAt: now + ttl,
    };

    writeCacheMap(map);
  }

  function clearBarcodeCache() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(CACHE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  // --- Abort + timeout helper ---

  function createLinkedAbortController(externalSignal, timeoutMs) {
    const controller = new AbortController();
    let timedOut = false;
    let externallyAborted = false;

    const onExternalAbort = () => {
      externallyAborted = true;
      controller.abort();
    };

    if (externalSignal) {
      if (externalSignal.aborted) {
        externallyAborted = true;
        controller.abort();
      } else if (typeof externalSignal.addEventListener === 'function') {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    return {
      signal: controller.signal,
      isTimedOut: () => timedOut,
      isExternallyAborted: () => externallyAborted || Boolean(externalSignal && externalSignal.aborted),
      cleanup: () => {
        clearTimeout(timer);
        if (externalSignal && typeof externalSignal.removeEventListener === 'function') {
          externalSignal.removeEventListener('abort', onExternalAbort);
        }
      },
    };
  }

  // --- Product normalization (anti-stub MDD) ---

  function parseProductPayload(product, endpoint, barcode) {
    if (!product || typeof product !== 'object') return null;

    const rawName = (
      product.product_name_fr ||
      product.product_name ||
      product.generic_name_fr ||
      product.abbreviated_product_name_fr ||
      product.abbreviated_product_name ||
      product.generic_name ||
      ''
    ).trim();

    const quantityLabel = (product.quantity || '').trim();
    const brand = (product.brands || '').split(',')[0].trim();
    const categoriesTags = Array.isArray(product.categories_tags) ? product.categories_tags : [];
    const category = inferCategory(`${rawName} ${brand}`, categoriesTags) || endpoint.defaultCategory;
    const pack_size = parsePackSize(quantityLabel);
    const image_url = (product.image_front_small_url || '').trim();

    if (rawName) {
      const name =
        quantityLabel && !rawName.toLowerCase().includes(quantityLabel.toLowerCase())
          ? `${rawName} ${quantityLabel}`
          : rawName;
      return {
        outcome: 'found',
        priority: endpoint.priority,
        found: true,
        status: 'found',
        isStub: false,
        barcode,
        name,
        brand,
        category,
        image_url,
        pack_size,
        quantity_label: quantityLabel,
        sourceLabel: endpoint.sourceLabel,
      };
    }

    if (brand || categoriesTags.length > 0) {
      return {
        outcome: 'stub',
        priority: endpoint.priority,
        found: true,
        status: 'stub',
        isStub: true,
        barcode,
        name: brand ? `${brand} (${category})` : '',
        brand,
        category,
        image_url,
        pack_size,
        quantity_label: quantityLabel,
        sourceLabel: endpoint.sourceLabel,
      };
    }

    return null;
  }

  function stripInternalFields(match, requestedBarcode) {
    return {
      found: true,
      status: match.isStub ? 'stub' : 'found',
      isStub: Boolean(match.isStub),
      barcode: requestedBarcode,
      name: match.name || '',
      brand: match.brand || '',
      category: match.category || 'Épicerie',
      image_url: match.image_url || '',
      pack_size: Number(match.pack_size) >= 1 ? Number(match.pack_size) : 1,
      quantity_label: match.quantity_label || '',
      sourceLabel: match.sourceLabel || '',
    };
  }

  // --- Network queries ---

  async function queryEndpoint(endpoint, queryBarcode, requestedBarcode, externalSignal) {
    const linked = createLinkedAbortController(externalSignal, REQUEST_TIMEOUT_MS);
    try {
      const url = `${endpoint.host}/api/v2/product/${encodeURIComponent(
        queryBarcode
      )}.json?fields=${PRODUCT_FIELDS}`;
      const response = await fetch(url, { signal: linked.signal });

      if (response.status === 429) {
        return { outcome: 'rate_limited', priority: endpoint.priority };
      }
      if (response.status === 404) {
        return { outcome: 'not_found', priority: endpoint.priority };
      }
      if (!response.ok) {
        return { outcome: 'timeout', priority: endpoint.priority };
      }

      const data = await response.json();
      if (!data || typeof data !== 'object') {
        return { outcome: 'timeout', priority: endpoint.priority };
      }
      if (data.status !== 1 || !data.product) {
        return { outcome: 'not_found', priority: endpoint.priority };
      }

      const parsed = parseProductPayload(data.product, endpoint, requestedBarcode);
      if (parsed) return parsed;
      return { outcome: 'not_found', priority: endpoint.priority };
    } catch {
      if (linked.isExternallyAborted()) {
        return { outcome: 'aborted', priority: endpoint.priority };
      }
      return { outcome: 'timeout', priority: endpoint.priority };
    } finally {
      linked.cleanup();
    }
  }

  async function queryAllEndpoints(queryBarcode, requestedBarcode, externalSignal) {
    const settled = await Promise.allSettled(
      PRODUCT_ENDPOINTS.map((endpoint) =>
        queryEndpoint(endpoint, queryBarcode, requestedBarcode, externalSignal)
      )
    );
    return settled.map((entry, idx) =>
      entry.status === 'fulfilled'
        ? entry.value
        : { outcome: 'timeout', priority: PRODUCT_ENDPOINTS[idx].priority }
    );
  }

  function resolveProxyUrl(options) {
    let raw = '';
    if (options && typeof options.proxyUrl === 'string' && options.proxyUrl.trim()) {
      raw = options.proxyUrl.trim();
    } else if (OM.store && typeof OM.store.getState === 'function') {
      const state = OM.store.getState();
      if (state && state.settings && typeof state.settings.lookupProxyUrl === 'string') {
        raw = state.settings.lookupProxyUrl.trim();
      }
    }
    return raw.startsWith('https://') ? raw : '';
  }

  async function queryProxy(proxyUrl, barcode, externalSignal) {
    const linked = createLinkedAbortController(externalSignal, REQUEST_TIMEOUT_MS);
    try {
      const sep = proxyUrl.includes('?') ? '&' : '?';
      const url = `${proxyUrl}${sep}code=${encodeURIComponent(barcode)}`;
      const response = await fetch(url, { signal: linked.signal });

      if (response.status === 429) {
        return { ok: false, status: 'rate_limited' };
      }
      if (!response.ok) {
        return { ok: false, status: 'timeout' };
      }

      const data = await response.json();
      if (!data || typeof data !== 'object') {
        return { ok: false, status: 'timeout' };
      }

      if (data.found === true && (data.status === 'found' || data.status === 'stub' || !data.status)) {
        const isStub = Boolean(data.isStub || data.status === 'stub');
        return {
          ok: true,
          result: {
            found: true,
            status: isStub ? 'stub' : 'found',
            isStub,
            barcode,
            name: String(data.name || ''),
            brand: String(data.brand || ''),
            category: String(data.category || 'Épicerie'),
            image_url: String(data.image_url || ''),
            pack_size: Number(data.pack_size) >= 1 ? Number(data.pack_size) : parsePackSize(data.quantity_label || ''),
            quantity_label: String(data.quantity_label || ''),
            sourceLabel: String(data.sourceLabel || 'Proxy'),
          },
        };
      }

      if (data.found === false && data.status === 'not_found') {
        return {
          ok: true,
          result: { found: false, barcode, status: 'not_found' },
        };
      }

      return { ok: false, status: 'timeout' };
    } catch {
      if (linked.isExternallyAborted()) {
        return { ok: false, status: 'aborted' };
      }
      return { ok: false, status: 'timeout' };
    } finally {
      linked.cleanup();
    }
  }

  function pickBestMatch(results) {
    const matches = results.filter((r) => r && (r.outcome === 'found' || r.outcome === 'stub'));
    if (matches.length === 0) return null;
    matches.sort((a, b) => {
      if (a.isStub !== b.isStub) return a.isStub ? 1 : -1;
      return a.priority - b.priority;
    });
    return matches[0];
  }

  // --- Main lookup API ---

  async function lookupBarcodeOnline(rawBarcode, options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const externalSignal = opts.signal || null;

    const barcode = normalizeBarcode(rawBarcode);
    if (!barcode) {
      return { found: false, barcode: null, status: 'not_found' };
    }

    // 1. GS1 checksum validation (skip network on misread numeric barcodes)
    const gs1 = validateGs1Checksum(barcode);
    if (gs1 && gs1.format !== 'OTHER' && !gs1.valid) {
      return { found: false, barcode, status: 'invalid_checksum' };
    }

    // 2. Variable-weight barcode detection (FR 20-29 prefixes)
    const vw = parseVariableWeightBarcode(barcode);
    if (vw && vw.isVariableWeight) {
      return {
        found: false,
        barcode,
        status: 'variable_weight',
        variablePrefix: vw.prefix,
      };
    }

    // 3. Persistent local cache check
    if (!opts.skipCache) {
      const cached = getCachedLookup(barcode);
      if (cached) return cached;
    }

    // 4. External abort check before starting network work
    if (externalSignal && externalSignal.aborted) {
      return { found: false, barcode, status: 'aborted' };
    }

    // 5. Offline check
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { found: false, barcode, offline: true, status: 'offline' };
    }

    // 6. Optional HTTPS proxy lookup (e.g. Supabase Edge Function)
    const proxyUrl = resolveProxyUrl(opts);
    if (proxyUrl) {
      const proxyRes = await queryProxy(proxyUrl, barcode, externalSignal);
      if (proxyRes.ok && proxyRes.result) {
        setCachedLookup(barcode, proxyRes.result);
        return proxyRes.result;
      }
      if (proxyRes.status === 'aborted' || (externalSignal && externalSignal.aborted)) {
        return { found: false, barcode, status: 'aborted' };
      }
      // Fall through to direct Open*Facts endpoints on proxy failure
    }

    // 7. Parallel queries across all 4 Open*Facts endpoints
    let allResults = await queryAllEndpoints(barcode, barcode, externalSignal);
    let best = pickBestMatch(allResults);

    // For 12-digit UPC-A codes, also try the EAN-13 form ('0' + barcode) if needed
    const hasRateLimitedPrimary = allResults.some((r) => r && r.outcome === 'rate_limited');
    const isAbortedPrimary = Boolean(externalSignal && externalSignal.aborted);
    if (
      (!best || best.isStub) &&
      !isAbortedPrimary &&
      !hasRateLimitedPrimary &&
      /^\d{12}$/.test(barcode)
    ) {
      const ean13Variant = getBarcodeVariants(barcode).find((v) => v === `0${barcode}`) || `0${barcode}`;
      const variantResults = await queryAllEndpoints(ean13Variant, barcode, externalSignal);
      allResults = allResults.concat(variantResults);
      best = pickBestMatch(allResults);
    }

    // 8. Final status resolution & selective caching
    if (best) {
      const result = stripInternalFields(best, barcode);
      setCachedLookup(barcode, result);
      return result;
    }

    if (allResults.some((r) => r && r.outcome === 'rate_limited')) {
      return { found: false, barcode, status: 'rate_limited' };
    }

    if ((externalSignal && externalSignal.aborted) || allResults.some((r) => r && r.outcome === 'aborted')) {
      return { found: false, barcode, status: 'aborted' };
    }

    if (allResults.some((r) => r && r.outcome === 'timeout')) {
      return { found: false, barcode, status: 'timeout' };
    }

    const notFoundResult = { found: false, barcode, status: 'not_found' };
    setCachedLookup(barcode, notFoundResult);
    return notFoundResult;
  }

  OM.openfoodfacts = {
    lookupBarcodeOnline,
    clearBarcodeCache,
    parsePackSize,
  };
})();
