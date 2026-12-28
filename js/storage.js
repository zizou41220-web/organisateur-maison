(() => {
  const OM = (window.OM = window.OM || {});
  const {
    AISLE_ORDER = [],
    DEFAULT_SETTINGS = {},
    DEFAULT_SUPABASE_CONFIG = null,
    DEMO_PRODUCTS = [],
  } = OM.config || {};
  const {
    debounce,
    decodeBase64UrlJson,
    encodeBase64UrlJson,
    generateId,
    inferCategory,
    normalizeBarcode,
    normalizeText,
  } = OM.utils || {};

  const STATE_KEY = 'om_state_v1';
  const SUPABASE_CFG_KEY = 'om_supabase_cfg_v1';

  const TABLES = {
    products: 'organisateur_produits',
    shoppingItems: 'organisateur_courses',
    movements: 'organisateur_mouvements',
  };

  const SAFE_DEFAULT_SETTINGS = {
    autoAddToShopping: true,
    soundEnabled: true,
    vibrateEnabled: true,
    showExpiryDates: true,
    fastScanMode: false,
    fastScanPackMode: false,
    wakeLockEnabled: true,
    aisleOrder: Array.isArray(AISLE_ORDER) ? [...AISLE_ORDER] : [],
    theme: 'auto',
    preferredCameraId: '',
    allowExtraFormats: false,
    lookupProxyUrl: '',
    lockedCategoryIds: [],
    ...DEFAULT_SETTINGS,
  };

  const SYNCED_SETTING_KEYS = [
    'showExpiryDates',
    'aisleOrder',
    'lockedCategoryIds',
    'fastScanPackMode',
    'theme',
    'wakeLockEnabled',
    'allowExtraFormats',
    'lookupProxyUrl',
  ];

  const NEW_PRODUCT_COLUMNS = [
    'opened_at',
    'location',
    'target_stock',
    'lookup_pending',
    'variable_weight_prefix',
  ];

  const NEW_SHOPPING_COLUMNS = ['expiry_date'];

  const PURCHASE_REASONS = new Set(['cart_validate', 'scan_add', 'purchase']);

  // Defensive wrappers for Wave 1 OM.utils additions
  function getBarcodeVariantsSafe(rawCode) {
    if (OM.utils && typeof OM.utils.getBarcodeVariants === 'function') {
      return OM.utils.getBarcodeVariants(rawCode);
    }
    const cleaned = normalizeBarcode(rawCode);
    if (!cleaned) return [];
    const variants = [cleaned];
    if (/^\d{12}$/.test(cleaned)) {
      variants.push(`0${cleaned}`);
    } else if (/^0\d{12}$/.test(cleaned)) {
      variants.push(cleaned.slice(1));
    } else if (/^\d{7}$/.test(cleaned)) {
      variants.push(`0${cleaned}`);
    }
    return Array.from(new Set(variants));
  }

  function parseVariableWeightSafe(rawCode) {
    if (OM.utils && typeof OM.utils.parseVariableWeightBarcode === 'function') {
      return OM.utils.parseVariableWeightBarcode(rawCode);
    }
    const cleaned = normalizeBarcode(rawCode);
    if (!cleaned || !/^2[0-9]\d{11}$/.test(cleaned)) {
      return { isVariableWeight: false, prefix: null };
    }
    return {
      isVariableWeight: true,
      prefix: cleaned.slice(0, 7),
      department: cleaned.slice(0, 2),
      productCode: cleaned.slice(2, 7),
      valueDigits: cleaned.slice(7, 12),
    };
  }

  function normalizeDateOnly(raw) {
    if (!raw) return null;
    const s = String(raw).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  }

  function cleanPendingDeltas(rawDeltas) {
    if (!Array.isArray(rawDeltas)) return [];
    const byProduct = new Map();
    for (const d of rawDeltas) {
      if (!d || !d.product_id) continue;
      const delta = parseInt(d.delta, 10) || 0;
      if (delta === 0) continue;
      const existing = byProduct.get(d.product_id);
      if (existing) {
        existing.delta += delta;
      } else {
        byProduct.set(d.product_id, {
          id: d.id || generateId(),
          product_id: String(d.product_id),
          delta,
          created_at: d.created_at || new Date().toISOString(),
        });
      }
    }
    return Array.from(byProduct.values()).filter((d) => d.delta !== 0);
  }

  function createEmptyState() {
    return {
      products: [],
      shoppingItems: [],
      movements: [],
      pendingDeletes: {
        products: [],
        shoppingItems: [],
      },
      pendingDeltas: [],
      settings: { ...SAFE_DEFAULT_SETTINGS },
      settingsUpdatedAt: null,
      lastSyncAt: null,
      lastSyncCursor: null,
    };
  }

  function loadStateFromDisk() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (!raw) return createEmptyState();
      const parsed = JSON.parse(raw);
      return {
        products: Array.isArray(parsed.products) ? parsed.products.map(cleanProductRow) : [],
        shoppingItems: Array.isArray(parsed.shoppingItems) ? parsed.shoppingItems.map(cleanShoppingRow) : [],
        movements: Array.isArray(parsed.movements) ? parsed.movements : [],
        pendingDeletes: {
          products: Array.isArray(parsed?.pendingDeletes?.products) ? parsed.pendingDeletes.products : [],
          shoppingItems: Array.isArray(parsed?.pendingDeletes?.shoppingItems)
            ? parsed.pendingDeletes.shoppingItems
            : [],
        },
        pendingDeltas: cleanPendingDeltas(parsed.pendingDeltas),
        settings: { ...SAFE_DEFAULT_SETTINGS, ...(parsed.settings || {}) },
        settingsUpdatedAt: parsed.settingsUpdatedAt || null,
        lastSyncAt: parsed.lastSyncAt || null,
        lastSyncCursor: parsed.lastSyncCursor || null,
      };
    } catch {
      return createEmptyState();
    }
  }

  function toTimestamp(iso) {
    const t = Date.parse(iso || '');
    return Number.isNaN(t) ? 0 : t;
  }

  function normalizeExpiryLots(rawLots) {
    let list = rawLots;
    if (typeof list === 'string') {
      try {
        list = JSON.parse(list);
      } catch {
        list = [];
      }
    }
    if (!Array.isArray(list)) return [];
    const byDate = new Map();
    for (const item of list) {
      if (!item) continue;
      const rawDate = item.date || item.expiry_date;
      const date = normalizeDateOnly(rawDate);
      if (!date) continue;
      const qty = Math.max(0, parseInt(item.qty ?? 1, 10) || 0);
      if (qty <= 0) continue;
      byDate.set(date, (byDate.get(date) || 0) + qty);
    }
    return Array.from(byDate.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, qty]) => ({ date, qty }));
  }

  function cleanProductRow(p) {
    const now = new Date().toISOString();
    const stockQty = Math.max(0, parseInt(p.stock_qty ?? 0, 10) || 0);
    const lots = normalizeExpiryLots(p.expiry_lots);
    const earliestLotDate = lots.length > 0 ? lots[0].date : null;
    const fallbackDate = normalizeDateOnly(p.expiry_date);
    const isOpened = Boolean(p.is_opened && stockQty > 0);
    const openedAt = isOpened && p.opened_at ? String(p.opened_at) : null;

    let targetStock = null;
    if (p.target_stock !== null && p.target_stock !== undefined && p.target_stock !== '') {
      const parsedTarget = parseInt(p.target_stock, 10);
      if (Number.isFinite(parsedTarget) && parsedTarget >= 0) {
        targetStock = parsedTarget;
      }
    }

    const rawVwPrefix =
      p.variable_weight_prefix !== null && p.variable_weight_prefix !== undefined
        ? String(p.variable_weight_prefix).replace(/\s+/g, '').trim()
        : '';

    return {
      id: p.id || generateId(),
      barcode: normalizeBarcode(p.barcode),
      name: String(p.name || 'Article sans nom').trim(),
      brand: String(p.brand || '').trim(),
      category: String(p.category || 'Épicerie').trim() || 'Épicerie',
      image_url: String(p.image_url || '').trim(),
      stock_qty: stockQty,
      min_stock: Math.max(0, parseInt(p.min_stock ?? 1, 10) || 0),
      target_stock: targetStock,
      pack_size: Math.max(1, parseInt(p.pack_size ?? 1, 10) || 1),
      unit: String(p.unit || 'pièce').trim() || 'pièce',
      location: String(p.location || '').trim(),
      expiry_date: stockQty === 0 ? null : earliestLotDate || fallbackDate,
      is_opened: isOpened,
      opened_at: openedAt,
      expiry_lots: stockQty === 0 ? [] : lots,
      lookup_pending: Boolean(p.lookup_pending),
      variable_weight_prefix: rawVwPrefix || null,
      notes: String(p.notes || '').trim(),
      created_at: p.created_at || now,
      updated_at: p.updated_at || now,
    };
  }

  function cleanShoppingRow(item) {
    const now = new Date().toISOString();
    return {
      id: item.id || generateId(),
      product_id: item.product_id || null,
      barcode: normalizeBarcode(item.barcode),
      name: String(item.name || 'Article').trim(),
      brand: String(item.brand || '').trim(),
      category: String(item.category || 'Épicerie').trim() || 'Épicerie',
      image_url: String(item.image_url || '').trim(),
      qty: Math.max(1, parseInt(item.qty ?? 1, 10) || 1),
      pack_size: Math.max(1, parseInt(item.pack_size ?? 1, 10) || 1),
      expiry_date: normalizeDateOnly(item.expiry_date),
      status: item.status === 'in_cart' ? 'in_cart' : 'todo',
      created_at: item.created_at || now,
      updated_at: item.updated_at || now,
    };
  }

  let state = loadStateFromDisk();
  const stateListeners = new Set();
  const syncListeners = new Set();

  let syncState = {
    status: 'local', // 'local' | 'syncing' | 'synced' | 'offline' | 'error' | 'auth_required'
    message: 'Stockage local',
    lastSyncAt: state.lastSyncAt,
    schemaWarning: false,
  };

  let supabaseClient = null;
  let realtimeChannel = null;
  let realtimeStatus = 'CLOSED';
  let realtimeReconnectTimer = null;
  let realtimeReconnectAttempts = 0;
  let syncInFlight = false;
  let syncRequestedAgain = false;
  let stockDeltaRpcAvailable = true;
  let legacyClaimDoneForUserId = null;
  let legacyClaimRpcUnavailable = false;
  let legacyProductSchema = false;
  let legacyShoppingSchema = false;
  let lastResumeSyncAt = 0;
  let lifecycleListenersBound = false;
  let pendingLookupsInFlight = false;

  const authListeners = new Set();
  let authState = {
    user: null,
    loading: false,
  };
  let manualAuthInFlight = false;
  let storageQuotaWarned = false;

  function saveStateToDisk() {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(state));
      storageQuotaWarned = false;
    } catch {
      if (!storageQuotaWarned) {
        storageQuotaWarned = true;
        setSyncState({
          status: 'error',
          message: 'Mémoire pleine sur cet appareil — exporte/supprime des données.',
        });
      }
    }
  }

  function notifyState() {
    saveStateToDisk();
    for (const fn of stateListeners) {
      try {
        fn(state);
      } catch {
        // Isolate listener errors
      }
    }
  }

  function setSyncState(patch) {
    syncState = { ...syncState, ...patch };
    for (const fn of syncListeners) {
      try {
        fn(syncState);
      } catch {
        // Isolate listener errors
      }
    }
  }

  const debouncedSync = debounce(() => {
    if (getSupabaseConfig()) {
      syncNow().catch(() => {});
    }
  }, 900);

  function scheduleSync() {
    if (getSupabaseConfig()) {
      debouncedSync();
    }
  }

  function getState() {
    return state;
  }

  function getSyncState() {
    return syncState;
  }

  function subscribe(fn) {
    stateListeners.add(fn);
    return () => stateListeners.delete(fn);
  }

  function subscribeSync(fn) {
    syncListeners.add(fn);
    return () => syncListeners.delete(fn);
  }

  function getAuthState() {
    return authState;
  }

  function subscribeAuth(fn) {
    authListeners.add(fn);
    return () => authListeners.delete(fn);
  }

  function setAuthState(patch) {
    authState = { ...authState, ...patch };
    for (const fn of authListeners) {
      try {
        fn(authState);
      } catch {
        // Isolate listener errors
      }
    }
  }

  function normalizeSupabaseUrl(rawUrl) {
    return String(rawUrl || '')
      .trim()
      .replace(/\/rest\/v1\/?$/i, '')
      .replace(/\/+$/, '');
  }

  function isSecretSupabaseKey(key) {
    return /^sb_secret_/i.test(String(key || '').trim());
  }

  function getSupabaseConfig() {
    try {
      const raw = localStorage.getItem(SUPABASE_CFG_KEY);
      if (raw === '__DISCONNECTED__') return null;
      if (raw) {
        const cfg = JSON.parse(raw);
        if (cfg && typeof cfg.url === 'string' && typeof cfg.anonKey === 'string' && cfg.url && cfg.anonKey) {
          const url = normalizeSupabaseUrl(cfg.url);
          const anonKey = cfg.anonKey.trim();
          if (url && anonKey && !isSecretSupabaseKey(anonKey)) return { url, anonKey };
        }
      }
      if (DEFAULT_SUPABASE_CONFIG && DEFAULT_SUPABASE_CONFIG.url && DEFAULT_SUPABASE_CONFIG.anonKey) {
        const anonKey = DEFAULT_SUPABASE_CONFIG.anonKey.trim();
        if (!isSecretSupabaseKey(anonKey)) {
          return {
            url: normalizeSupabaseUrl(DEFAULT_SUPABASE_CONFIG.url),
            anonKey,
          };
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  function buildPhoneConfigLink() {
    if (window.location.protocol === 'file:') return '';
    const cfg = getSupabaseConfig();
    if (!cfg) return '';
    const token = encodeBase64UrlJson(cfg);
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}#sbcfg=${token}`;
  }

  function importConfigFromUrlHash() {
    try {
      const hash = window.location.hash || '';
      const match = hash.match(/sbcfg=([^&]+)/);
      if (!match) return false;
      const cfg = decodeBase64UrlJson(match[1]);
      if (cfg && typeof cfg.url === 'string' && typeof cfg.anonKey === 'string' && cfg.url && cfg.anonKey) {
        const cleanUrl = normalizeSupabaseUrl(cfg.url);
        const cleanKey = cfg.anonKey.trim();
        if (isSecretSupabaseKey(cleanKey)) return false;
        let parsed = null;
        try {
          parsed = new URL(cleanUrl);
        } catch {
          return false;
        }
        if (parsed.protocol !== 'https:') {
          return false;
        }
        const existing = getSupabaseConfig();
        const isDifferent = existing && (existing.url !== cleanUrl || existing.anonKey !== cleanKey);
        if (
          isDifferent &&
          typeof window.confirm === 'function' &&
          !window.confirm(`Remplacer la configuration Supabase actuelle par ${cleanUrl} ?`)
        ) {
          return false;
        }
        localStorage.setItem(SUPABASE_CFG_KEY, JSON.stringify({ url: cleanUrl, anonKey: cleanKey }));
        if (
          window.location.protocol !== 'file:' &&
          window.history &&
          typeof window.history.replaceState === 'function'
        ) {
          window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        } else {
          window.location.hash = '';
        }
        return true;
      }
    } catch {
      // Ignore malformed hash
    }
    return false;
  }

  function getSupabaseLib() {
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      throw new Error('Bibliothèque Supabase indisponible (hors-ligne ?)');
    }
    return window.supabase;
  }

  // --- Household Settings Sync via Supabase User Metadata (A7) ---

  function pickSyncedSettings(settingsObj) {
    const out = {};
    if (!settingsObj || typeof settingsObj !== 'object') return out;
    for (const key of SYNCED_SETTING_KEYS) {
      if (key in settingsObj && settingsObj[key] !== undefined) {
        out[key] = Array.isArray(settingsObj[key]) ? [...settingsObj[key]] : settingsObj[key];
      }
    }
    return out;
  }

  const debouncedPushHouseholdSettings = debounce(async () => {
    if (!getSupabaseConfig() || !authState.user) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      const client = await ensureSupabaseClient();
      if (!client) return;
      const updatedAt = state.settingsUpdatedAt || new Date().toISOString();
      await client.auth.updateUser({
        data: {
          om_settings: pickSyncedSettings(state.settings),
          om_settings_updated_at: updatedAt,
        },
      });
    } catch {
      // Non-blocking preference sync
    }
  }, 1200);

  function mergeHouseholdSettingsFromUser(user) {
    const meta = user?.user_metadata;
    if (!meta || !meta.om_settings || typeof meta.om_settings !== 'object') return false;

    const remoteTs = toTimestamp(meta.om_settings_updated_at);
    const localTs = toTimestamp(state.settingsUpdatedAt);

    if (remoteTs > localTs || (!state.settingsUpdatedAt && Object.keys(meta.om_settings).length > 0)) {
      const remoteSettings = pickSyncedSettings(meta.om_settings);
      const nextSettings = { ...state.settings };
      let changed = false;

      for (const key of SYNCED_SETTING_KEYS) {
        if (!(key in remoteSettings)) continue;
        const val = remoteSettings[key];
        if ((key === 'aisleOrder' || key === 'lockedCategoryIds') && !Array.isArray(val)) continue;
        if (JSON.stringify(nextSettings[key]) !== JSON.stringify(val)) {
          nextSettings[key] = Array.isArray(val) ? [...val] : val;
          changed = true;
        }
      }

      state = {
        ...state,
        settings: nextSettings,
        settingsUpdatedAt: meta.om_settings_updated_at || state.settingsUpdatedAt || new Date().toISOString(),
      };
      if (changed) {
        notifyState();
      } else {
        saveStateToDisk();
      }
      return changed;
    }

    if (localTs > remoteTs && authState.user) {
      debouncedPushHouseholdSettings();
    }
    return false;
  }

  async function ensureSupabaseClient() {
    const cfg = getSupabaseConfig();
    if (!cfg) {
      supabaseClient = null;
      return null;
    }
    if (supabaseClient && supabaseClient.__cfgUrl === cfg.url && supabaseClient.__cfgKey === cfg.anonKey) {
      return supabaseClient;
    }
    const { createClient } = await getSupabaseLib();
    const client = createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
    });
    client.__cfgUrl = cfg.url;
    client.__cfgKey = cfg.anonKey;
    client.auth.onAuthStateChange((event, session) => {
      const nextUser = session?.user || null;
      const prevId = authState.user?.id || null;
      const nextId = nextUser?.id || null;
      if (prevId !== nextId) {
        setAuthState({ user: nextUser });
      }
      if ((event === 'SIGNED_IN' || event === 'USER_UPDATED') && nextUser) {
        mergeHouseholdSettingsFromUser(nextUser);
      }
      if (event === 'SIGNED_IN' && nextUser && !manualAuthInFlight) {
        syncNow().catch(() => {});
        startRealtime().catch(() => {});
      } else if (event === 'SIGNED_OUT') {
        stopRealtime();
        setSyncState({ status: 'auth_required', message: 'Connexion requise' });
      }
    });
    supabaseClient = client;
    return client;
  }

  function isAuthOrRlsError(err) {
    const txt = `${err?.code || ''} ${err?.message || ''} ${err?.details || ''}`;
    return /42501|row-level security|permission denied|jwt|not authorized|unauthorized/i.test(txt);
  }

  function isUnknownColumnError(err) {
    const code = String(err?.code || '');
    const txt = `${code} ${err?.message || ''} ${err?.details || ''}`;
    return (
      code === '42703' ||
      code === 'PGRST204' ||
      /column .* does not exist|Could not find the ['"].+['"] column|schema cache/i.test(txt)
    );
  }

  function isMissingColumnError(err) {
    const txt = `${err?.message || ''} ${err?.details || ''}`;
    return /(expiry_lots|is_opened|deleted_at|user_id|pack_size)/i.test(txt) && /(column|schema cache)/i.test(txt);
  }

  function isRpcUnavailableError(err) {
    const code = String(err?.code || '');
    const status = Number(err?.status || 0);
    const txt = `${code} ${err?.message || ''} ${err?.details || ''} ${err?.hint || ''}`;
    return (
      code === '42883' ||
      code === 'PGRST202' ||
      status === 404 ||
      /function .* does not exist|Could not find the function/i.test(txt)
    );
  }

  function stripColumns(rows, cols) {
    const omit = new Set(cols);
    return rows.map((row) => {
      const copy = {};
      for (const k of Object.keys(row)) {
        if (!omit.has(k)) copy[k] = row[k];
      }
      return copy;
    });
  }

  async function signInWithPassword(email, password) {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !password) {
      return { ok: false, message: 'Renseigne ton email et ton mot de passe.' };
    }
    manualAuthInFlight = true;
    setAuthState({ loading: true });
    try {
      const client = await ensureSupabaseClient();
      if (!client) return { ok: false, message: 'Configure Supabase dans Réglages avant de te connecter.' };
      const { data, error } = await client.auth.signInWithPassword({ email: cleanEmail, password });
      if (error) {
        return { ok: false, message: error.message };
      }
      const user = data?.user || null;
      setAuthState({ user });
      if (user) {
        mergeHouseholdSettingsFromUser(user);
      }
      await syncNow();
      await startRealtime();
      return { ok: true, user };
    } catch (err) {
      return { ok: false, message: err?.message || 'Erreur de connexion' };
    } finally {
      manualAuthInFlight = false;
      setAuthState({ loading: false });
    }
  }

  async function signUpWithPassword(email, password) {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !password || password.length < 6) {
      return { ok: false, message: 'Renseigne un email valide et un mot de passe (6 caractères min).' };
    }
    manualAuthInFlight = true;
    setAuthState({ loading: true });
    try {
      const client = await ensureSupabaseClient();
      if (!client) return { ok: false, message: 'Configure Supabase dans Réglages avant de créer un compte.' };
      const { data, error } = await client.auth.signUp({ email: cleanEmail, password });
      if (error) {
        return { ok: false, message: error.message };
      }
      if (data?.session?.user) {
        setAuthState({ user: data.session.user });
        mergeHouseholdSettingsFromUser(data.session.user);
        await syncNow();
        await startRealtime();
        return { ok: true, user: data.session.user, needsConfirmation: false };
      }
      return {
        ok: true,
        user: data?.user || null,
        needsConfirmation: true,
        message:
          'Compte créé ! Vérifie ton email pour confirmer (ou désactive "Confirm email" dans Supabase → Authentication → Providers → Email).',
      };
    } catch (err) {
      return { ok: false, message: err?.message || 'Impossible de créer le compte' };
    } finally {
      manualAuthInFlight = false;
      setAuthState({ loading: false });
    }
  }

  async function signOut({ clearLocal = false } = {}) {
    try {
      const client = await ensureSupabaseClient();
      if (client) {
        await client.auth.signOut();
      }
    } finally {
      stopRealtime();
      legacyClaimDoneForUserId = null;
      setAuthState({ user: null });
      if (clearLocal) {
        state = createEmptyState();
        notifyState();
      }
      if (getSupabaseConfig()) {
        setSyncState({
          status: 'auth_required',
          message: 'Connexion requise',
          lastSyncAt: state.lastSyncAt,
        });
      }
    }
  }

  function stopRealtime() {
    clearTimeout(realtimeReconnectTimer);
    realtimeReconnectTimer = null;
    realtimeStatus = 'CLOSED';
    const prevChannel = realtimeChannel;
    realtimeChannel = null;
    if (prevChannel && supabaseClient) {
      try {
        supabaseClient.removeChannel(prevChannel);
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  function scheduleRealtimeReconnect() {
    if (!getSupabaseConfig() || !authState.user) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    clearTimeout(realtimeReconnectTimer);
    const baseDelay = Math.min(30000, 1500 * Math.pow(2, realtimeReconnectAttempts));
    const jitter = Math.floor(Math.random() * 500);
    realtimeReconnectAttempts = Math.min(realtimeReconnectAttempts + 1, 8);
    realtimeReconnectTimer = setTimeout(() => {
      realtimeReconnectTimer = null;
      startRealtime().catch(() => {});
    }, baseDelay + jitter);
  }

  async function startRealtime() {
    stopRealtime();
    const client = await ensureSupabaseClient();
    if (!client || !authState.user || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;

    const debouncedPull = debounce(() => {
      if (!syncInFlight) {
        syncNow({ silent: true }).catch(() => {});
      }
    }, 1000);

    const channel = client
      .channel('om-household-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: TABLES.products }, debouncedPull)
      .on('postgres_changes', { event: '*', schema: 'public', table: TABLES.shoppingItems }, debouncedPull)
      .subscribe((status) => {
        if (realtimeChannel !== channel) return;
        realtimeStatus = status;
        if (status === 'SUBSCRIBED') {
          realtimeReconnectAttempts = 0;
          clearTimeout(realtimeReconnectTimer);
          realtimeReconnectTimer = null;
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          scheduleRealtimeReconnect();
        }
      });

    realtimeChannel = channel;
  }

  async function testSupabaseConnection(rawUrl, rawAnonKey) {
    const url = normalizeSupabaseUrl(rawUrl);
    const anonKey = String(rawAnonKey || '').trim();
    if (!url || !anonKey) {
      return { ok: false, message: "Renseigne l'URL du projet et la clé anon." };
    }
    if (isSecretSupabaseKey(anonKey)) {
      return {
        ok: false,
        message: 'Ne jamais utiliser une clé secrète (sb_secret_) ici ! Utilise la clé publique (anon / sb_publishable_).',
      };
    }
    try {
      const parsed = new URL(url);
      if (!/^https?:$/.test(parsed.protocol)) {
        return { ok: false, message: "L'URL Supabase doit commencer par https://" };
      }
    } catch {
      return { ok: false, message: "Format d'URL Supabase invalide." };
    }

    try {
      const { createClient } = await getSupabaseLib();
      const client = createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error } = await client.from(TABLES.products).select('id').limit(1);
      if (error) {
        if (/relation .* does not exist|Could not find the table/i.test(error.message)) {
          return {
            ok: false,
            message:
              'Connexion réussie mais les tables sont absentes : exécute le script supabase/schema.sql dans SQL Editor.',
          };
        }
        if (isAuthOrRlsError(error)) {
          return { ok: true, url, anonKey, authRequired: true };
        }
        return { ok: false, message: `Erreur Supabase : ${error.message}` };
      }
      return { ok: true, url, anonKey };
    } catch (err) {
      return {
        ok: false,
        message: `Connexion impossible : ${err && err.message ? err.message : 'erreur réseau'}`,
      };
    }
  }

  async function saveAndConnectSupabase(rawUrl, rawAnonKey) {
    const check = await testSupabaseConnection(rawUrl, rawAnonKey);
    if (!check.ok) {
      setSyncState({ status: 'error', message: check.message });
      return check;
    }
    localStorage.setItem(SUPABASE_CFG_KEY, JSON.stringify({ url: check.url, anonKey: check.anonKey }));
    supabaseClient = null;
    stockDeltaRpcAvailable = true;
    legacyClaimDoneForUserId = null;
    legacyClaimRpcUnavailable = false;
    legacyProductSchema = false;
    legacyShoppingSchema = false;
    await syncNow();
    await startRealtime();
    return { ok: true };
  }

  function disconnectSupabase() {
    stopRealtime();
    supabaseClient = null;
    localStorage.setItem(SUPABASE_CFG_KEY, '__DISCONNECTED__');
    setSyncState({ status: 'local', message: 'Stockage local', lastSyncAt: state.lastSyncAt, schemaWarning: false });
  }

  // --- Paginated Supabase Fetch (A7) ---

  async function fetchAllRows(table, queryBuilder) {
    const client = await ensureSupabaseClient();
    if (!client) return [];
    const PAGE_SIZE = 1000;
    const allRows = [];
    let offset = 0;

    while (true) {
      let query = client.from(table).select('*');
      if (typeof queryBuilder === 'function') {
        query = queryBuilder(query);
      }
      const { data, error } = await query.range(offset, offset + PAGE_SIZE - 1);
      if (error) throw error;
      const batch = Array.isArray(data) ? data : [];
      allRows.push(...batch);
      if (batch.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
      if (offset >= 20000) break;
    }
    return allRows;
  }

  // --- Merge & Diff Helpers ---

  function mergeByUpdatedAtAndBarcode(localRows, remoteRows, pendingDeleteIds) {
    const deletedSet = new Set(pendingDeleteIds || []);
    const byId = new Map();
    const byBarcode = new Map();

    for (const r of remoteRows) {
      if (deletedSet.has(r.id)) continue;
      const cleaned = cleanProductRow(r);
      byId.set(cleaned.id, cleaned);
      if (cleaned.barcode) {
        byBarcode.set(cleaned.barcode, cleaned.id);
      }
    }

    const idRemap = new Map();

    for (const l of localRows) {
      if (deletedSet.has(l.id)) continue;
      const cleanedLocal = cleanProductRow(l);
      let targetId = byId.has(cleanedLocal.id) ? cleanedLocal.id : null;

      if (!targetId && cleanedLocal.barcode && byBarcode.has(cleanedLocal.barcode)) {
        targetId = byBarcode.get(cleanedLocal.barcode);
        idRemap.set(cleanedLocal.id, targetId);
      }

      if (!targetId) {
        byId.set(cleanedLocal.id, cleanedLocal);
        if (cleanedLocal.barcode) byBarcode.set(cleanedLocal.barcode, cleanedLocal.id);
      } else {
        const existing = byId.get(targetId);
        if (toTimestamp(cleanedLocal.updated_at) > toTimestamp(existing.updated_at)) {
          const winner = { ...cleanedLocal, id: targetId };
          byId.set(targetId, winner);
        }
      }
    }

    return { merged: Array.from(byId.values()), idRemap };
  }

  function mergeSimpleById(localRows, remoteRows, pendingDeleteIds, cleaner) {
    const deletedSet = new Set(pendingDeleteIds || []);
    const byId = new Map();

    for (const r of remoteRows) {
      if (deletedSet.has(r.id)) continue;
      const cleaned = cleaner(r);
      byId.set(cleaned.id, cleaned);
    }

    for (const l of localRows) {
      if (deletedSet.has(l.id)) continue;
      const cleanedLocal = cleaner(l);
      const existing = byId.get(cleanedLocal.id);
      if (!existing || toTimestamp(cleanedLocal.updated_at) > toTimestamp(existing.updated_at)) {
        byId.set(cleanedLocal.id, cleanedLocal);
      }
    }

    return Array.from(byId.values());
  }

  const LEGACY_PRODUCT_COMPARE_FIELDS = [
    'barcode',
    'name',
    'brand',
    'category',
    'image_url',
    'stock_qty',
    'min_stock',
    'pack_size',
    'unit',
    'expiry_date',
    'is_opened',
    'expiry_lots',
    'notes',
  ];

  const PRODUCT_COMPARE_FIELDS = [...LEGACY_PRODUCT_COMPARE_FIELDS, ...NEW_PRODUCT_COLUMNS];

  const LEGACY_SHOPPING_COMPARE_FIELDS = [
    'product_id',
    'barcode',
    'name',
    'brand',
    'category',
    'image_url',
    'qty',
    'pack_size',
    'status',
  ];

  const SHOPPING_COMPARE_FIELDS = [...LEGACY_SHOPPING_COMPARE_FIELDS, ...NEW_SHOPPING_COLUMNS];

  function rowsEqual(a, b, fields) {
    if (!a || !b) return false;
    for (const f of fields) {
      const av = a[f] ?? null;
      const bv = b[f] ?? null;
      if (Array.isArray(av) || Array.isArray(bv)) {
        if (JSON.stringify(av || []) !== JSON.stringify(bv || [])) return false;
      } else if (av !== bv) {
        return false;
      }
    }
    return true;
  }

  function listChanged(prevList, nextList, fields) {
    if (prevList.length !== nextList.length) return true;
    const prevById = new Map(prevList.map((item) => [item.id, item]));
    for (const item of nextList) {
      const prev = prevById.get(item.id);
      if (!prev || !rowsEqual(prev, item, fields)) return true;
    }
    return false;
  }

  function movementsChanged(prevList, nextList) {
    if (prevList.length !== nextList.length) return true;
    for (let i = 0; i < nextList.length; i += 1) {
      if (prevList[i]?.id !== nextList[i]?.id) return true;
    }
    return false;
  }

  function enqueuePendingDelta(productId, delta) {
    const d = parseInt(delta, 10) || 0;
    if (!productId || d === 0) return;
    const list = Array.isArray(state.pendingDeltas) ? state.pendingDeltas.slice() : [];
    const idx = list.findIndex((entry) => entry.product_id === productId);
    if (idx >= 0) {
      const nextDelta = (parseInt(list[idx].delta, 10) || 0) + d;
      if (nextDelta === 0) {
        list.splice(idx, 1);
      } else {
        list[idx] = { ...list[idx], delta: nextDelta };
      }
    } else {
      list.push({
        id: generateId(),
        product_id: productId,
        delta: d,
        created_at: new Date().toISOString(),
      });
    }
    state.pendingDeltas = list;
  }

  function subtractAppliedDelta(productId, appliedDelta) {
    const d = parseInt(appliedDelta, 10) || 0;
    if (!productId || d === 0) return;
    const next = [];
    for (const entry of state.pendingDeltas) {
      if (entry.product_id !== productId) {
        next.push(entry);
        continue;
      }
      const remaining = (parseInt(entry.delta, 10) || 0) - d;
      if (remaining !== 0) {
        next.push({ ...entry, delta: remaining });
      }
    }
    state.pendingDeltas = next;
  }

  async function upsertWithSchemaFallback(client, table, rows, newCols, isLegacyFlagGetter, setLegacyFlag) {
    if (rows.length === 0) return { schemaFallbackUsed: false };
    const payload = isLegacyFlagGetter() ? stripColumns(rows, newCols) : rows;
    const { error } = await client.from(table).upsert(payload, { onConflict: 'id' });
    if (!error) return { schemaFallbackUsed: isLegacyFlagGetter() };

    if (!isLegacyFlagGetter() && isUnknownColumnError(error)) {
      console.warn(
        `[OM] Colonnes étendues absentes sur ${table} — nouvelle tentative en mode compatibilité. Ré-exécute supabase/schema.sql pour activer toutes les fonctionnalités.`
      );
      setLegacyFlag(true);
      const stripped = stripColumns(rows, newCols);
      const retry = await client.from(table).upsert(stripped, { onConflict: 'id' });
      if (retry.error) throw retry.error;
      return { schemaFallbackUsed: true };
    }

    throw error;
  }

  async function syncNow({ silent = false } = {}) {
    const cfg = getSupabaseConfig();
    if (!cfg) {
      setSyncState({ status: 'local', message: 'Stockage local', lastSyncAt: state.lastSyncAt, schemaWarning: false });
      return { ok: false, localOnly: true };
    }

    if (!authState.user) {
      setSyncState({ status: 'auth_required', message: 'Connexion requise' });
      return { ok: false, authRequired: true };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSyncState({ status: 'offline', message: 'Hors-ligne (en attente de réseau)', lastSyncAt: state.lastSyncAt });
      return { ok: false, offline: true };
    }

    if (syncInFlight) {
      syncRequestedAgain = true;
      return { ok: true, queued: true };
    }

    syncInFlight = true;
    if (!silent) {
      setSyncState({ status: 'syncing', message: 'Synchronisation...' });
    }

    try {
      const client = await ensureSupabaseClient();
      const userId = authState.user.id;
      const deletedAtIso = new Date().toISOString();
      let schemaWarning = false;

      if (!legacyClaimRpcUnavailable && legacyClaimDoneForUserId !== userId) {
        const claimRes = await client.rpc('organisateur_claim_legacy_rows');
        if (claimRes.error) {
          if (isRpcUnavailableError(claimRes.error)) {
            legacyClaimRpcUnavailable = true;
          }
        } else {
          legacyClaimDoneForUserId = userId;
        }
      }

      // Refresh household preferences from user metadata (best effort)
      try {
        const { data: userData } = await client.auth.getUser();
        if (userData?.user) {
          authState = { ...authState, user: userData.user };
          mergeHouseholdSettingsFromUser(userData.user);
        }
      } catch {
        // Ignore metadata refresh failure
      }

      // 1. Snapshot & push pending deletes (A3: never drop concurrent deletes)
      const deleteShopSnapshot = [...state.pendingDeletes.shoppingItems];
      const deleteProdSnapshot = [...state.pendingDeletes.products];

      if (deleteShopSnapshot.length > 0) {
        const { error } = await client
          .from(TABLES.shoppingItems)
          .update({ deleted_at: deletedAtIso, updated_at: deletedAtIso })
          .in('id', deleteShopSnapshot);
        if (error) throw error;
        const pushedSet = new Set(deleteShopSnapshot);
        state.pendingDeletes.shoppingItems = state.pendingDeletes.shoppingItems.filter((id) => !pushedSet.has(id));
      }

      if (deleteProdSnapshot.length > 0) {
        const { error } = await client
          .from(TABLES.products)
          .update({ deleted_at: deletedAtIso, updated_at: deletedAtIso, barcode: null })
          .in('id', deleteProdSnapshot);
        if (error) throw error;
        const pushedSet = new Set(deleteProdSnapshot);
        state.pendingDeletes.products = state.pendingDeletes.products.filter((id) => !pushedSet.has(id));
      }

      // 2. Apply pending stock deltas via atomic RPC before pull/push (multi-device safe)
      const deltasSnapshot = (state.pendingDeltas || []).map((d) => ({ ...d }));
      const deletedProdSet = new Set([...deleteProdSnapshot, ...state.pendingDeletes.products]);
      const processedViaRpc = [];

      if (stockDeltaRpcAvailable && deltasSnapshot.length > 0) {
        for (const entry of deltasSnapshot) {
          if (deletedProdSet.has(entry.product_id)) {
            subtractAppliedDelta(entry.product_id, entry.delta);
            continue;
          }
          const { data, error } = await client.rpc('organisateur_adjust_stock_delta', {
            p_product_id: entry.product_id,
            p_delta: entry.delta,
          });
          if (error) {
            if (isRpcUnavailableError(error)) {
              stockDeltaRpcAvailable = false;
              break;
            }
            throw error;
          }
          subtractAppliedDelta(entry.product_id, entry.delta);
          processedViaRpc.push(entry);

          const row = Array.isArray(data) ? data[0] : data;
          if (row && row.id) {
            const cleanedRemote = cleanProductRow(row);
            const authoritativeQty = cleanedRemote.stock_qty;
            const concurrentExtra = state.pendingDeltas
              .filter((d) => d.product_id === row.id)
              .reduce((acc, d) => acc + (parseInt(d.delta, 10) || 0), 0);
            const effectiveQty = Math.max(0, authoritativeQty + concurrentExtra);
            state.products = state.products.map((p) => {
              if (p.id !== row.id) return p;
              const rpcTs = toTimestamp(cleanedRemote.updated_at);
              const localTs = toTimestamp(p.updated_at);
              const base = rpcTs > localTs ? cleanedRemote : p;
              const stockMetaChanged =
                p.is_opened !== cleanedRemote.is_opened ||
                p.opened_at !== cleanedRemote.opened_at ||
                p.expiry_date !== cleanedRemote.expiry_date ||
                JSON.stringify(p.expiry_lots || []) !== JSON.stringify(cleanedRemote.expiry_lots || []);
              const nextUpdatedAt = stockMetaChanged
                ? new Date(Math.max(localTs, rpcTs) + 1).toISOString()
                : new Date(Math.max(localTs, rpcTs)).toISOString();
              return cleanProductRow({
                ...base,
                stock_qty: effectiveQty,
                is_opened: effectiveQty === 0 ? false : p.is_opened,
                opened_at: effectiveQty === 0 ? null : p.opened_at,
                expiry_lots: effectiveQty === 0 ? [] : p.expiry_lots,
                expiry_date: effectiveQty === 0 ? null : p.expiry_date,
                updated_at: nextUpdatedAt,
              });
            });
          }
        }
      }

      // 3. Paginated pull of remote active rows + recent tombstones (30d)
      const cutoffIso = new Date(Date.now() - 30 * 86400000).toISOString();
      const [allRemoteProds, allRemoteShop, movRes] = await Promise.all([
        fetchAllRows(TABLES.products, (q) =>
          q.or(`deleted_at.is.null,deleted_at.gte.${cutoffIso}`).order('id', { ascending: true })
        ),
        fetchAllRows(TABLES.shoppingItems, (q) =>
          q.or(`deleted_at.is.null,deleted_at.gte.${cutoffIso}`).order('id', { ascending: true })
        ),
        client.from(TABLES.movements).select('*').order('created_at', { ascending: false }).limit(150),
      ]);

      if (movRes.error) throw movRes.error;

      const activeRemoteProds = allRemoteProds.filter((r) => !r.deleted_at);
      const remoteDeletedProdIds = allRemoteProds.filter((r) => r.deleted_at).map((r) => r.id);

      const activeRemoteShop = allRemoteShop.filter((r) => !r.deleted_at);
      const remoteDeletedShopIds = allRemoteShop.filter((r) => r.deleted_at).map((r) => r.id);

      const remoteProdById = new Map(
        activeRemoteProds.map((r) => {
          const cleaned = cleanProductRow(r);
          return [cleaned.id, cleaned];
        })
      );
      const remoteShopById = new Map(
        activeRemoteShop.map((r) => {
          const cleaned = cleanShoppingRow(r);
          return [cleaned.id, cleaned];
        })
      );

      const { merged: rawMergedProducts, idRemap } = mergeByUpdatedAtAndBarcode(
        state.products,
        activeRemoteProds,
        [...deleteProdSnapshot, ...state.pendingDeletes.products, ...remoteDeletedProdIds]
      );

      // Deduplicate conflicting barcodes across distinct IDs before upsert
      const seenBarcodeOwners = new Map();
      const mergedProducts = rawMergedProducts
        .slice()
        .sort((a, b) => toTimestamp(b.updated_at) - toTimestamp(a.updated_at))
        .map((p) => {
          if (!p.barcode) return p;
          if (seenBarcodeOwners.has(p.barcode)) {
            return { ...p, barcode: null, updated_at: new Date().toISOString() };
          }
          seenBarcodeOwners.set(p.barcode, p.id);
          return p;
        });

      const validProductIds = new Set(mergedProducts.map((p) => p.id));
      const remappedLocalShopping = state.shoppingItems.map((item) => {
        const remappedPid =
          item.product_id && idRemap.has(item.product_id) ? idRemap.get(item.product_id) : item.product_id;
        return {
          ...item,
          product_id: remappedPid && validProductIds.has(remappedPid) ? remappedPid : null,
        };
      });

      const mergedShopping = mergeSimpleById(
        remappedLocalShopping,
        activeRemoteShop,
        [...deleteShopSnapshot, ...state.pendingDeletes.shoppingItems, ...remoteDeletedShopIds],
        cleanShoppingRow
      );

      // 4. Push only changed/missing products & shopping_items (with schema fallback)
      const activeProdCompareFields = legacyProductSchema ? LEGACY_PRODUCT_COMPARE_FIELDS : PRODUCT_COMPARE_FIELDS;
      const activeShopCompareFields = legacyShoppingSchema ? LEGACY_SHOPPING_COMPARE_FIELDS : SHOPPING_COMPARE_FIELDS;

      const productsToPush = mergedProducts
        .filter((p) => {
          const remote = remoteProdById.get(p.id);
          return !remote || !rowsEqual(p, remote, activeProdCompareFields);
        })
        .map((p) => ({ ...p, user_id: userId, deleted_at: null }));

      const shoppingToPush = mergedShopping
        .filter((s) => {
          const remote = remoteShopById.get(s.id);
          return !remote || !rowsEqual(s, remote, activeShopCompareFields);
        })
        .map((s) => ({ ...s, user_id: userId, deleted_at: null }));

      if (productsToPush.length > 0) {
        const res = await upsertWithSchemaFallback(
          client,
          TABLES.products,
          productsToPush,
          NEW_PRODUCT_COLUMNS,
          () => legacyProductSchema,
          (v) => {
            legacyProductSchema = v;
          }
        );
        if (res.schemaFallbackUsed) schemaWarning = true;
      }

      // If RPC was unavailable, classic upsert just persisted those stock quantities: clear processed deltas
      if (!stockDeltaRpcAvailable && deltasSnapshot.length > 0) {
        const rpcIds = new Set(processedViaRpc.map((e) => e.id));
        for (const entry of deltasSnapshot) {
          if (!rpcIds.has(entry.id)) {
            subtractAppliedDelta(entry.product_id, entry.delta);
          }
        }
      }

      if (shoppingToPush.length > 0) {
        const res = await upsertWithSchemaFallback(
          client,
          TABLES.shoppingItems,
          shoppingToPush,
          NEW_SHOPPING_COLUMNS,
          () => legacyShoppingSchema,
          (v) => {
            legacyShoppingSchema = v;
          }
        );
        if (res.schemaFallbackUsed) schemaWarning = true;
      }

      // 5. Push & merge recent movements (append-only by id, FK-safe product_id)
      const remoteMovIds = new Set((movRes.data || []).map((m) => m.id));
      const localUnsyncedMovs = state.movements
        .slice(0, 60)
        .map((m) => {
          const mappedPid = m.product_id && idRemap.has(m.product_id) ? idRemap.get(m.product_id) : m.product_id;
          return {
            id: m.id,
            user_id: userId,
            product_id: mappedPid && validProductIds.has(mappedPid) ? mappedPid : null,
            product_name: m.product_name || 'Article',
            delta: parseInt(m.delta, 10) || 0,
            reason: m.reason || 'manual',
            created_at: m.created_at || new Date().toISOString(),
          };
        })
        .filter((m) => !remoteMovIds.has(m.id));

      if (localUnsyncedMovs.length > 0) {
        const { error } = await client.from(TABLES.movements).upsert(localUnsyncedMovs, { onConflict: 'id' });
        if (error) throw error;
      }

      const movMap = new Map();
      for (const m of [...(movRes.data || []), ...state.movements]) {
        if (m && m.id && !movMap.has(m.id)) {
          movMap.set(m.id, m);
        }
      }
      const mergedMovements = Array.from(movMap.values())
        .sort((a, b) => toTimestamp(b.created_at) - toTimestamp(a.created_at))
        .slice(0, 150);

      const dataChanged =
        listChanged(state.products, mergedProducts, PRODUCT_COMPARE_FIELDS) ||
        listChanged(state.shoppingItems, mergedShopping, SHOPPING_COMPARE_FIELDS) ||
        movementsChanged(state.movements, mergedMovements);

      const nowIso = new Date().toISOString();
      state = {
        ...state,
        products: mergedProducts,
        shoppingItems: mergedShopping,
        movements: mergedMovements,
        lastSyncAt: nowIso,
        lastSyncCursor: nowIso,
      };

      if (dataChanged) {
        notifyState();
      } else {
        saveStateToDisk();
      }
      setSyncState({
        status: 'synced',
        message: schemaWarning
          ? 'Synchronisé (exécute schema.sql pour les nouveaux champs)'
          : 'Synchronisé',
        lastSyncAt: nowIso,
        schemaWarning,
      });
      return { ok: true, schemaWarning };
    } catch (err) {
      const msg = err && err.message ? err.message : 'Erreur de synchronisation';
      if (isMissingColumnError(err)) {
        const schemaMsg = 'Exécute le nouveau supabase/schema.sql dans SQL Editor pour activer les nouvelles colonnes.';
        setSyncState({ status: 'error', message: schemaMsg, schemaWarning: true });
        return { ok: false, message: schemaMsg };
      }
      if (isAuthOrRlsError(err) && !authState.user) {
        setSyncState({ status: 'auth_required', message: 'Connexion requise' });
        return { ok: false, authRequired: true, message: 'Connecte-toi à ton compte foyer pour synchroniser.' };
      }
      if (isAuthOrRlsError(err)) {
        const rlsMsg = legacyClaimRpcUnavailable
          ? 'Anciennes données sans propriétaire (RLS) : exécute le nouveau supabase/schema.sql dans SQL Editor puis clique sur Synchroniser.'
          : "Conflit de droits Supabase (RLS) : ces données appartiennent à un autre compte. Reconnecte-toi avec le compte d'origine ou déconnecte en effaçant les données locales.";
        setSyncState({ status: 'error', message: rlsMsg, schemaWarning: legacyClaimRpcUnavailable });
        return { ok: false, message: rlsMsg };
      }
      setSyncState({ status: 'error', message: msg });
      return { ok: false, message: msg };
    } finally {
      syncInFlight = false;
      if (syncRequestedAgain) {
        syncRequestedAgain = false;
        syncNow().catch(() => {});
      }
    }
  }

  // --- Deferred Online Lookup Enrichment (C1) ---

  async function processPendingLookups() {
    if (pendingLookupsInFlight) {
      return { processed: 0, enriched: 0, remaining: state.products.filter((p) => p.lookup_pending && p.barcode).length };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { processed: 0, enriched: 0, remaining: state.products.filter((p) => p.lookup_pending && p.barcode).length };
    }
    if (!OM.openfoodfacts || typeof OM.openfoodfacts.lookupBarcodeOnline !== 'function') {
      return { processed: 0, enriched: 0, remaining: 0 };
    }

    const pending = state.products.filter((p) => p.lookup_pending && p.barcode);
    if (pending.length === 0) {
      return { processed: 0, enriched: 0, remaining: 0 };
    }

    pendingLookupsInFlight = true;
    const targets = pending.slice(0, 3);
    let processed = 0;
    let enriched = 0;
    let changed = false;

    try {
      const lockedSet = new Set(
        Array.isArray(state.settings.lockedCategoryIds) ? state.settings.lockedCategoryIds : []
      );

      for (let i = 0; i < targets.length; i += 1) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
        if (i > 0) {
          await new Promise((resolve) => setTimeout(resolve, 600));
        }
        const target = targets[i];
        let res = null;
        try {
          res = await OM.openfoodfacts.lookupBarcodeOnline(target.barcode);
        } catch {
          res = null;
        }
        processed += 1;

        const current = findProductById(target.id);
        if (!current) continue;

        if (res && res.found) {
          const isPlaceholderName = !current.name || /^article\s+[aà]\s+nommer/i.test(current.name.trim());
          const nextName = isPlaceholderName && res.name ? res.name : current.name;
          const nextCategory =
            !lockedSet.has(current.id) && res.category ? res.category : current.category;
          const nextPackSize =
            current.pack_size <= 1 && res.pack_size && res.pack_size > 1 ? res.pack_size : current.pack_size;

          const updated = cleanProductRow({
            ...current,
            name: nextName,
            brand: current.brand || res.brand || '',
            image_url: current.image_url || res.image_url || '',
            category: nextCategory,
            pack_size: nextPackSize,
            lookup_pending: false,
            updated_at: new Date().toISOString(),
          });

          state.products = state.products.map((p) => (p.id === current.id ? updated : p));
          enriched += 1;
          changed = true;
        } else if (
          res &&
          (res.status === 'not_found' || res.status === 'invalid_checksum' || res.status === 'variable_weight')
        ) {
          const updated = cleanProductRow({
            ...current,
            lookup_pending: false,
            updated_at: new Date().toISOString(),
          });
          state.products = state.products.map((p) => (p.id === current.id ? updated : p));
          changed = true;
        }
      }

      if (changed) {
        notifyState();
        scheduleSync();
      }
    } finally {
      pendingLookupsInFlight = false;
    }

    const remaining = state.products.filter((p) => p.lookup_pending && p.barcode).length;
    return { processed, enriched, remaining };
  }

  function handleAppResume() {
    if (!getSupabaseConfig() || !authState.user) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const now = Date.now();
    if (now - lastResumeSyncAt < 5000) return;
    lastResumeSyncAt = now;

    syncNow({ silent: true }).catch(() => {});
    if (!realtimeChannel || realtimeStatus !== 'SUBSCRIBED') {
      realtimeReconnectAttempts = 0;
      startRealtime().catch(() => {});
    }
  }

  async function initStore() {
    const importedFromHash = importConfigFromUrlHash();

    if (!lifecycleListenersBound) {
      lifecycleListenersBound = true;

      window.addEventListener('online', () => {
        if (getSupabaseConfig()) {
          syncNow().catch(() => {});
          realtimeReconnectAttempts = 0;
          startRealtime().catch(() => {});
        }
        processPendingLookups().catch(() => {});
      });

      window.addEventListener('offline', () => {
        if (getSupabaseConfig()) {
          setSyncState({ status: 'offline', message: 'Hors-ligne (modifications sauvées localement)' });
        }
      });

      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            handleAppResume();
          }
        });
      }

      window.addEventListener('focus', handleAppResume);
    }

    if (getSupabaseConfig()) {
      try {
        const client = await ensureSupabaseClient();
        if (client) {
          const { data } = await client.auth.getSession();
          const user = data?.session?.user || null;
          setAuthState({ user });
          if (user) {
            mergeHouseholdSettingsFromUser(user);
          }
        }
        await syncNow();
        if (authState.user) {
          await startRealtime();
        }
      } catch {
        setAuthState({ user: null });
        setSyncState({
          status: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error',
          message: 'Hors-ligne (données locales disponibles)',
        });
      }
    } else {
      setSyncState({ status: 'local', message: 'Stockage local', lastSyncAt: state.lastSyncAt, schemaWarning: false });
    }

    if (
      (typeof navigator === 'undefined' || navigator.onLine !== false) &&
      state.products.some((p) => p.lookup_pending && p.barcode)
    ) {
      setTimeout(() => {
        processPendingLookups().catch(() => {});
      }, 2500);
    }

    return { importedFromHash };
  }

  // --- CRUD & Business Logic ---

  function updateSettings(patch) {
    const now = new Date().toISOString();
    state = {
      ...state,
      settings: { ...state.settings, ...patch },
      settingsUpdatedAt: now,
    };
    notifyState();
    if (authState.user && getSupabaseConfig()) {
      debouncedPushHouseholdSettings();
    }
  }

  function findProductById(id) {
    return state.products.find((p) => p.id === id) || null;
  }

  function findProductByBarcode(rawBarcode) {
    const barcode = normalizeBarcode(rawBarcode);
    if (!barcode) return null;

    // 1. Exact match
    const exact = state.products.find((p) => p.barcode === barcode);
    if (exact) return exact;

    // 2. GS1/UPC-A/EAN-13 variants match
    const variants = getBarcodeVariantsSafe(barcode);
    const variantSet = new Set(variants);
    const byVariant = state.products.find((p) => {
      if (!p.barcode) return false;
      if (variantSet.has(p.barcode)) return true;
      const pVariants = getBarcodeVariantsSafe(p.barcode);
      return pVariants.some((v) => variantSet.has(v));
    });
    if (byVariant) return byVariant;

    // 3. Variable-weight barcode prefix (20-29) match (C2)
    const vw = parseVariableWeightSafe(barcode);
    if (vw && vw.isVariableWeight && vw.prefix) {
      const byVw = state.products.find(
        (p) =>
          p.variable_weight_prefix === vw.prefix ||
          (p.barcode && p.barcode.length >= 7 && p.barcode.slice(0, 7) === vw.prefix)
      );
      if (byVw) return byVw;
    }

    return null;
  }

  function findProductByName(name) {
    const target = normalizeText(name);
    if (!target) return null;
    return state.products.find((p) => normalizeText(p.name) === target) || null;
  }

  function recordMovement(product, delta, reason) {
    if (!delta) return null;
    const entry = {
      id: generateId(),
      product_id: product ? product.id : null,
      product_name: product ? product.name : 'Article',
      delta,
      reason,
      created_at: new Date().toISOString(),
    };
    state.movements = [entry, ...state.movements].slice(0, 150);
    return entry;
  }

  function ensureProductInShoppingListInternal(product) {
    if (!product) return false;
    const existing = findShoppingItemMatch({
      product_id: product.id,
      barcode: product.barcode,
      name: product.name,
    });
    if (existing) return false;

    const now = new Date().toISOString();
    const packSize = Math.max(1, parseInt(product.pack_size ?? 1, 10) || 1);
    let suggestedQty;
    if (
      product.target_stock !== null &&
      product.target_stock !== undefined &&
      product.target_stock > product.stock_qty
    ) {
      const needed = Math.max(1, product.target_stock - product.stock_qty);
      suggestedQty = packSize > 1 ? Math.ceil(needed / packSize) * packSize : needed;
    } else {
      suggestedQty = Math.max(1, packSize);
    }

    state.shoppingItems = [
      cleanShoppingRow({
        id: generateId(),
        product_id: product.id,
        barcode: product.barcode,
        name: product.name,
        brand: product.brand,
        category: product.category,
        image_url: product.image_url,
        qty: suggestedQty,
        pack_size: packSize,
        status: 'todo',
        created_at: now,
        updated_at: now,
      }),
      ...state.shoppingItems,
    ];
    return true;
  }

  function upsertProduct(data, { logReason = null } = {}) {
    const now = new Date().toISOString();
    const normBarcode = normalizeBarcode(data.barcode);

    let existing = data.id ? findProductById(data.id) : null;
    if (!existing && normBarcode) {
      existing = findProductByBarcode(normBarcode);
    }

    const prevQty = existing ? existing.stock_qty : 0;
    const nextOpenedFlag = data.is_opened !== undefined ? Boolean(data.is_opened) : Boolean(existing?.is_opened);
    let nextOpenedAt = data.opened_at !== undefined ? data.opened_at : existing?.opened_at || null;
    if (nextOpenedFlag && !existing?.is_opened && !nextOpenedAt) {
      nextOpenedAt = now;
    } else if (!nextOpenedFlag) {
      nextOpenedAt = null;
    }

    const merged = cleanProductRow({
      ...(existing || {}),
      ...data,
      id: existing ? existing.id : data.id || generateId(),
      barcode: normBarcode,
      opened_at: nextOpenedAt,
      created_at: existing ? existing.created_at : now,
      updated_at: now,
    });

    if (existing) {
      state.products = state.products.map((p) => (p.id === merged.id ? merged : p));
      if (merged.stock_qty !== prevQty) {
        state.pendingDeltas = state.pendingDeltas.filter((d) => d.product_id !== merged.id);
        if (logReason) {
          recordMovement(merged, merged.stock_qty - prevQty, logReason);
        }
      }
    } else {
      state.products = [merged, ...state.products];
      if (merged.stock_qty > 0) {
        recordMovement(merged, merged.stock_qty, logReason || 'initial');
      }
    }

    state.pendingDeletes.products = state.pendingDeletes.products.filter((id) => id !== merged.id);
    notifyState();
    scheduleSync();
    return merged;
  }

  function adjustStock(productId, delta, reason = 'manual') {
    const product = findProductById(productId);
    if (!product) return null;

    const previousSnapshot = {
      stock_qty: product.stock_qty,
      expiry_date: product.expiry_date,
      expiry_lots: normalizeExpiryLots(product.expiry_lots),
      is_opened: product.is_opened,
      opened_at: product.opened_at || null,
    };

    const nextQty = Math.max(0, product.stock_qty + delta);
    const appliedDelta = nextQty - product.stock_qty;
    const now = new Date().toISOString();

    let nextLots = normalizeExpiryLots(product.expiry_lots);
    let nextExpiryDate = product.expiry_date;
    let nextOpened = product.is_opened;
    let nextOpenedAt = product.opened_at || null;

    if (appliedDelta < 0) {
      nextOpened = false;
      nextOpenedAt = null;
      if (nextLots.length > 0) {
        let toConsume = Math.abs(appliedDelta);
        const remainingLots = [];
        for (const lot of nextLots) {
          if (toConsume <= 0) {
            remainingLots.push(lot);
          } else if (lot.qty > toConsume) {
            remainingLots.push({ date: lot.date, qty: lot.qty - toConsume });
            toConsume = 0;
          } else {
            toConsume -= lot.qty;
          }
        }
        nextLots = remainingLots;
        nextExpiryDate = nextLots.length > 0 ? nextLots[0].date : null;
      } else if (nextQty === 0) {
        nextExpiryDate = null;
      }
    }

    if (nextQty === 0) {
      nextOpened = false;
      nextOpenedAt = null;
      nextLots = [];
      nextExpiryDate = null;
    }

    const updated = cleanProductRow({
      ...product,
      stock_qty: nextQty,
      expiry_lots: nextLots,
      expiry_date: nextExpiryDate,
      is_opened: nextOpened,
      opened_at: nextOpenedAt,
      updated_at: now,
    });

    state.products = state.products.map((p) => (p.id === productId ? updated : p));
    if (appliedDelta !== 0) {
      recordMovement(updated, appliedDelta, reason);
      enqueuePendingDelta(productId, appliedDelta);
    }

    let autoAddedToShopping = false;
    if (appliedDelta < 0 && nextQty <= updated.min_stock && state.settings.autoAddToShopping) {
      autoAddedToShopping = ensureProductInShoppingListInternal(updated);
    }

    notifyState();
    scheduleSync();
    return { product: updated, appliedDelta, autoAddedToShopping, previousSnapshot };
  }

  function restoreProductSnapshot(productId, snapshot) {
    const product = findProductById(productId);
    if (!product || !snapshot) return null;
    const now = new Date().toISOString();
    const delta = (snapshot.stock_qty ?? product.stock_qty) - product.stock_qty;
    const restored = cleanProductRow({
      ...product,
      stock_qty: snapshot.stock_qty,
      expiry_date: snapshot.expiry_date,
      expiry_lots: snapshot.expiry_lots,
      is_opened: snapshot.is_opened,
      opened_at: snapshot.is_opened ? snapshot.opened_at || null : null,
      updated_at: now,
    });
    state.products = state.products.map((p) => (p.id === productId ? restored : p));
    if (delta !== 0) {
      recordMovement(restored, delta, 'manual');
      enqueuePendingDelta(productId, delta);
    }
    notifyState();
    scheduleSync();
    return restored;
  }

  function toggleProductOpened(productId, explicitValue) {
    const product = findProductById(productId);
    if (!product || product.stock_qty <= 0) return null;
    const now = new Date().toISOString();
    const nextOpened = typeof explicitValue === 'boolean' ? explicitValue : !product.is_opened;
    const updated = cleanProductRow({
      ...product,
      is_opened: nextOpened,
      opened_at: nextOpened ? now : null,
      updated_at: now,
    });
    state.products = state.products.map((p) => (p.id === productId ? updated : p));
    notifyState();
    scheduleSync();
    return updated;
  }

  function addStockWithExpiry(productId, qty, expiryDate, reason = 'purchase') {
    const product = findProductById(productId);
    if (!product) return null;
    const addQty = Math.max(1, parseInt(qty ?? 1, 10) || 1);
    const now = new Date().toISOString();
    const normDate = normalizeDateOnly(expiryDate);

    let nextLots = normalizeExpiryLots(product.expiry_lots);
    if (normDate) {
      if (nextLots.length === 0 && product.expiry_date && product.stock_qty > 0) {
        nextLots = normalizeExpiryLots([{ date: product.expiry_date, qty: product.stock_qty }]);
      }
      nextLots = normalizeExpiryLots([...nextLots, { date: normDate, qty: addQty }]);
    }

    const nextQty = product.stock_qty + addQty;
    const updated = cleanProductRow({
      ...product,
      stock_qty: nextQty,
      expiry_lots: nextLots,
      expiry_date: nextLots.length > 0 ? nextLots[0].date : normDate || product.expiry_date,
      updated_at: now,
    });

    state.products = state.products.map((p) => (p.id === productId ? updated : p));
    recordMovement(updated, addQty, reason);
    enqueuePendingDelta(productId, addQty);
    notifyState();
    scheduleSync();
    return { product: updated, appliedDelta: addQty, autoAddedToShopping: false };
  }

  function deleteProduct(productId) {
    state.products = state.products.filter((p) => p.id !== productId);
    state.pendingDeltas = state.pendingDeltas.filter((d) => d.product_id !== productId);
    state.shoppingItems = state.shoppingItems.map((item) =>
      item.product_id === productId ? { ...item, product_id: null, updated_at: new Date().toISOString() } : item
    );
    state.movements = state.movements.map((m) => (m.product_id === productId ? { ...m, product_id: null } : m));
    if (getSupabaseConfig() && !state.pendingDeletes.products.includes(productId)) {
      state.pendingDeletes.products.push(productId);
    }
    notifyState();
    scheduleSync();
  }

  // --- Barcode Linking (C2, C3) ---

  function linkBarcodeToProduct(productId, rawBarcode, onlineInfo = null) {
    const product = findProductById(productId);
    const barcode = normalizeBarcode(rawBarcode);
    if (!product || !barcode) return null;

    const now = new Date().toISOString();
    const vw = parseVariableWeightSafe(barcode);
    const patch = {
      brand: product.brand || onlineInfo?.brand || '',
      image_url: product.image_url || onlineInfo?.image_url || '',
      pack_size:
        product.pack_size > 1 ? product.pack_size : Math.max(1, parseInt(onlineInfo?.pack_size ?? 1, 10) || 1),
      updated_at: now,
    };

    if (vw && vw.isVariableWeight && vw.prefix) {
      patch.variable_weight_prefix = vw.prefix;
    } else {
      patch.barcode = barcode;
    }
    if (onlineInfo && onlineInfo.found) {
      patch.lookup_pending = false;
    }

    const updated = cleanProductRow({ ...product, ...patch });
    state.products = state.products.map((p) => (p.id === productId ? updated : p));

    // Propagate missing metadata to linked shopping items
    state.shoppingItems = state.shoppingItems.map((s) => {
      if (s.product_id !== productId) return s;
      return cleanShoppingRow({
        ...s,
        barcode: s.barcode || updated.barcode || barcode,
        brand: s.brand || updated.brand,
        image_url: s.image_url || updated.image_url,
        pack_size: s.pack_size > 1 ? s.pack_size : updated.pack_size,
        updated_at: now,
      });
    });

    notifyState();
    scheduleSync();
    return updated;
  }

  function linkBarcodeToShoppingItem(itemId, rawBarcode, onlineInfo = null) {
    const item = state.shoppingItems.find((s) => s.id === itemId);
    const barcode = normalizeBarcode(rawBarcode);
    if (!item || !barcode) return null;

    const now = new Date().toISOString();
    const vw = parseVariableWeightSafe(barcode);

    let product = item.product_id ? findProductById(item.product_id) : null;
    if (!product) product = findProductByBarcode(barcode);
    if (!product) product = findProductByName(item.name);

    if (product) {
      const prodPatch = {
        brand: product.brand || item.brand || onlineInfo?.brand || '',
        image_url: product.image_url || item.image_url || onlineInfo?.image_url || '',
        pack_size:
          product.pack_size > 1
            ? product.pack_size
            : Math.max(1, parseInt(item.pack_size || onlineInfo?.pack_size || 1, 10) || 1),
        updated_at: now,
      };
      if (vw && vw.isVariableWeight && vw.prefix) {
        prodPatch.variable_weight_prefix = vw.prefix;
      } else if (!product.barcode) {
        prodPatch.barcode = barcode;
      }
      if (onlineInfo && onlineInfo.found) {
        prodPatch.lookup_pending = false;
      }
      product = cleanProductRow({ ...product, ...prodPatch });
      state.products = state.products.map((p) => (p.id === product.id ? product : p));
    } else {
      product = cleanProductRow({
        id: generateId(),
        barcode: vw && vw.isVariableWeight ? null : barcode,
        variable_weight_prefix: vw && vw.isVariableWeight ? vw.prefix : null,
        name: item.name || onlineInfo?.name || 'Article',
        brand: item.brand || onlineInfo?.brand || '',
        category: item.category || onlineInfo?.category || 'Épicerie',
        image_url: item.image_url || onlineInfo?.image_url || '',
        stock_qty: 0,
        min_stock: 1,
        pack_size: Math.max(1, parseInt(item.pack_size || onlineInfo?.pack_size || 1, 10) || 1),
        unit: 'pièce',
        lookup_pending: false,
        created_at: now,
        updated_at: now,
      });
      state.products = [product, ...state.products];
      state.pendingDeletes.products = state.pendingDeletes.products.filter((id) => id !== product.id);
    }

    const updatedItem = cleanShoppingRow({
      ...item,
      product_id: product.id,
      barcode: vw && vw.isVariableWeight ? barcode : product.barcode || barcode,
      brand: item.brand || product.brand || onlineInfo?.brand || '',
      image_url: item.image_url || product.image_url || onlineInfo?.image_url || '',
      pack_size: item.pack_size > 1 ? item.pack_size : product.pack_size || 1,
      status: 'in_cart',
      updated_at: now,
    });

    state.shoppingItems = state.shoppingItems.map((s) => (s.id === itemId ? updatedItem : s));
    notifyState();
    scheduleSync();
    return { item: updatedItem, product };
  }

  // --- Shopping List & Cart ---

  function findShoppingItemMatch({ product_id, barcode, name } = {}) {
    const normBarcode = normalizeBarcode(barcode);
    const normName = normalizeText(name);

    // 1. Match by product_id
    if (product_id) {
      const byPid = state.shoppingItems.find((s) => s.product_id === product_id);
      if (byPid) return byPid;
    }

    // 2. Match by barcode / variants / variable weight prefix
    if (normBarcode) {
      const variants = getBarcodeVariantsSafe(normBarcode);
      const variantSet = new Set(variants);
      const vw = parseVariableWeightSafe(normBarcode);

      const byCode = state.shoppingItems.find((s) => {
        if (!s.barcode) return false;
        if (s.barcode === normBarcode || variantSet.has(s.barcode)) return true;
        const sVariants = getBarcodeVariantsSafe(s.barcode);
        if (sVariants.some((v) => variantSet.has(v))) return true;
        if (vw && vw.isVariableWeight && vw.prefix && s.barcode.length >= 7 && s.barcode.slice(0, 7) === vw.prefix) {
          return true;
        }
        return false;
      });
      if (byCode) return byCode;
    }

    // 3. ALWAYS fallback by normalized name even when barcode is provided (A2)
    if (normName) {
      const manualMatch = state.shoppingItems.find((s) => !s.barcode && normalizeText(s.name) === normName);
      if (manualMatch) return manualMatch;
      const anyNameMatch = state.shoppingItems.find((s) => normalizeText(s.name) === normName);
      if (anyNameMatch) return anyNameMatch;
    }

    return null;
  }

  function addShoppingItem(itemData, { replaceQty = false } = {}) {
    const now = new Date().toISOString();
    const normBarcode = normalizeBarcode(itemData.barcode);
    const targetStatus = itemData.status === 'in_cart' ? 'in_cart' : 'todo';
    const incomingQty = Math.max(1, parseInt(itemData.qty ?? 1, 10) || 1);

    const existing = findShoppingItemMatch({
      product_id: itemData.product_id,
      barcode: normBarcode,
      name: itemData.name,
    });

    if (existing) {
      let nextQty;
      if (replaceQty) {
        nextQty = incomingQty;
      } else if (existing.status === 'todo' && targetStatus === 'in_cart') {
        // Preserve todo.qty > 1 when scanning into cart (A2)
        nextQty = Math.max(existing.qty, incomingQty);
      } else {
        nextQty = existing.qty + incomingQty;
      }

      const updated = cleanShoppingRow({
        ...existing,
        product_id: existing.product_id || itemData.product_id || null,
        barcode: existing.barcode || normBarcode,
        name: itemData.name || existing.name,
        brand: existing.brand || itemData.brand || '',
        category: itemData.category || existing.category,
        image_url: existing.image_url || itemData.image_url || '',
        pack_size: existing.pack_size > 1 ? existing.pack_size : itemData.pack_size || existing.pack_size || 1,
        expiry_date: normalizeDateOnly(itemData.expiry_date) || existing.expiry_date || null,
        qty: nextQty,
        status: targetStatus === 'in_cart' ? 'in_cart' : existing.status,
        updated_at: now,
      });

      state.shoppingItems = state.shoppingItems.map((s) => (s.id === existing.id ? updated : s));
      notifyState();
      scheduleSync();
      return updated;
    }

    const created = cleanShoppingRow({
      ...itemData,
      id: generateId(),
      barcode: normBarcode,
      qty: incomingQty,
      status: targetStatus,
      created_at: now,
      updated_at: now,
    });

    state.shoppingItems = [created, ...state.shoppingItems];
    state.pendingDeletes.shoppingItems = state.pendingDeletes.shoppingItems.filter((id) => id !== created.id);
    notifyState();
    scheduleSync();
    return created;
  }

  function updateShoppingItem(id, patch) {
    const now = new Date().toISOString();
    state.shoppingItems = state.shoppingItems.map((item) => {
      if (item.id !== id) return item;
      return cleanShoppingRow({
        ...item,
        ...patch,
        qty: Math.max(1, parseInt((patch.qty ?? item.qty) || 1, 10)),
        updated_at: now,
      });
    });
    notifyState();
    scheduleSync();
  }

  function setShoppingItemExpiry(itemId, expiryDate) {
    const item = state.shoppingItems.find((s) => s.id === itemId);
    if (!item) return null;
    const now = new Date().toISOString();
    const updated = cleanShoppingRow({
      ...item,
      expiry_date: normalizeDateOnly(expiryDate),
      updated_at: now,
    });
    state.shoppingItems = state.shoppingItems.map((s) => (s.id === itemId ? updated : s));
    notifyState();
    scheduleSync();
    return updated;
  }

  function deleteShoppingItem(id) {
    state.shoppingItems = state.shoppingItems.filter((item) => item.id !== id);
    if (getSupabaseConfig() && !state.pendingDeletes.shoppingItems.includes(id)) {
      state.pendingDeletes.shoppingItems.push(id);
    }
    notifyState();
    scheduleSync();
  }

  function cloneProductForSnapshot(p) {
    if (!p) return null;
    return {
      ...p,
      expiry_lots: normalizeExpiryLots(p.expiry_lots),
    };
  }

  function validateCartItemInternal(item) {
    const now = new Date().toISOString();
    const deletedShoppingItem = { ...item };
    const itemExpiry = normalizeDateOnly(item.expiry_date);
    const vw = item.barcode ? parseVariableWeightSafe(item.barcode) : { isVariableWeight: false, prefix: null };

    let product = item.product_id ? findProductById(item.product_id) : null;
    if (!product && item.barcode) {
      product = findProductByBarcode(item.barcode);
    }
    if (!product) {
      product = findProductByName(item.name);
    }

    let prevProduct = null;
    let wasCreated = false;
    let movement = null;

    if (product) {
      prevProduct = cloneProductForSnapshot(product);
      let nextLots = normalizeExpiryLots(product.expiry_lots);
      let nextExpiryDate = product.expiry_date;

      if (itemExpiry) {
        if (nextLots.length === 0 && product.expiry_date && product.stock_qty > 0) {
          nextLots = normalizeExpiryLots([{ date: product.expiry_date, qty: product.stock_qty }]);
        }
        nextLots = normalizeExpiryLots([...nextLots, { date: itemExpiry, qty: item.qty }]);
        nextExpiryDate = nextLots.length > 0 ? nextLots[0].date : itemExpiry;
      }

      const updatedProduct = cleanProductRow({
        ...product,
        barcode: product.barcode || (vw.isVariableWeight ? null : item.barcode),
        variable_weight_prefix: product.variable_weight_prefix || (vw.isVariableWeight ? vw.prefix : null),
        stock_qty: product.stock_qty + item.qty,
        image_url: product.image_url || item.image_url || '',
        brand: product.brand || item.brand || '',
        pack_size: product.pack_size > 1 ? product.pack_size : item.pack_size || 1,
        expiry_lots: nextLots,
        expiry_date: nextExpiryDate,
        updated_at: now,
      });

      state.products = state.products.map((p) => (p.id === product.id ? updatedProduct : p));
      movement = recordMovement(updatedProduct, item.qty, 'cart_validate');
      enqueuePendingDelta(updatedProduct.id, item.qty);
      product = updatedProduct;
    } else {
      wasCreated = true;
      const initialLots = itemExpiry ? normalizeExpiryLots([{ date: itemExpiry, qty: item.qty }]) : [];
      const createdProduct = cleanProductRow({
        id: generateId(),
        barcode: vw.isVariableWeight ? null : item.barcode,
        variable_weight_prefix: vw.isVariableWeight ? vw.prefix : null,
        name: item.name,
        brand: item.brand,
        category: item.category,
        image_url: item.image_url,
        stock_qty: item.qty,
        min_stock: 1,
        pack_size: item.pack_size || 1,
        unit: 'pièce',
        expiry_date: itemExpiry,
        expiry_lots: initialLots,
        created_at: now,
        updated_at: now,
      });
      state.products = [createdProduct, ...state.products];
      state.pendingDeletes.products = state.pendingDeletes.products.filter((id) => id !== createdProduct.id);
      movement = recordMovement(createdProduct, item.qty, 'cart_validate');
      product = createdProduct;
    }

    state.shoppingItems = state.shoppingItems.filter((s) => s.id !== item.id);
    if (getSupabaseConfig() && !state.pendingDeletes.shoppingItems.includes(item.id)) {
      state.pendingDeletes.shoppingItems.push(item.id);
    }

    return {
      product,
      qtyAdded: item.qty,
      prevProduct,
      wasCreated,
      deletedShoppingItem,
      movementId: movement ? movement.id : null,
    };
  }

  function validateCartItem(shoppingItemId) {
    const item = state.shoppingItems.find((s) => s.id === shoppingItemId);
    if (!item) return null;

    const res = validateCartItemInternal(item);
    const undoSnapshot = {
      createdAt: new Date().toISOString(),
      products: [
        {
          productId: res.product.id,
          wasCreated: res.wasCreated,
          previous: res.prevProduct,
          qtyAdded: res.qtyAdded,
        },
      ],
      shoppingItems: [res.deletedShoppingItem],
      movementIds: res.movementId ? [res.movementId] : [],
    };

    notifyState();
    scheduleSync();
    return {
      count: 1,
      items: [res.deletedShoppingItem],
      product: res.product,
      qtyAdded: res.qtyAdded,
      countItems: 1,
      totalPieces: res.qtyAdded,
      undoSnapshot,
    };
  }

  function validateAllCartItems() {
    const cartItems = state.shoppingItems.filter((s) => s.status === 'in_cart');
    if (cartItems.length === 0) {
      return { count: 0, items: [], countItems: 0, totalPieces: 0, undoSnapshot: null };
    }

    let totalPieces = 0;
    const touchedProducts = new Map();
    const deletedShoppingItems = [];
    const movementIds = [];

    for (const item of cartItems) {
      totalPieces += item.qty;
      const res = validateCartItemInternal(item);
      deletedShoppingItems.push(res.deletedShoppingItem);
      if (res.movementId) movementIds.push(res.movementId);

      const existingEntry = touchedProducts.get(res.product.id);
      if (existingEntry) {
        existingEntry.qtyAdded += res.qtyAdded;
      } else {
        touchedProducts.set(res.product.id, {
          productId: res.product.id,
          wasCreated: res.wasCreated,
          previous: res.prevProduct,
          qtyAdded: res.qtyAdded,
        });
      }
    }

    const undoSnapshot = {
      createdAt: new Date().toISOString(),
      products: Array.from(touchedProducts.values()),
      shoppingItems: deletedShoppingItems,
      movementIds,
    };

    notifyState();
    scheduleSync();
    return {
      count: cartItems.length,
      items: deletedShoppingItems,
      countItems: cartItems.length,
      totalPieces,
      undoSnapshot,
    };
  }

  function restoreCartValidationSnapshot(undoSnapshot) {
    if (!undoSnapshot || typeof undoSnapshot !== 'object') return false;
    const now = new Date().toISOString();

    for (const entry of undoSnapshot.products || []) {
      if (!entry || !entry.productId) continue;
      if (entry.wasCreated) {
        state.products = state.products.filter((p) => p.id !== entry.productId);
        state.pendingDeltas = state.pendingDeltas.filter((d) => d.product_id !== entry.productId);
        if (getSupabaseConfig() && !state.pendingDeletes.products.includes(entry.productId)) {
          state.pendingDeletes.products.push(entry.productId);
        }
      } else if (entry.previous) {
        const current = findProductById(entry.productId);
        const restored = cleanProductRow({
          ...entry.previous,
          updated_at: now,
        });
        if (current) {
          state.products = state.products.map((p) => (p.id === entry.productId ? restored : p));
          const delta = restored.stock_qty - current.stock_qty;
          if (delta !== 0) {
            enqueuePendingDelta(entry.productId, delta);
          }
        } else {
          state.products = [restored, ...state.products];
        }
        state.pendingDeletes.products = state.pendingDeletes.products.filter((id) => id !== entry.productId);
      }
    }

    const existingShopIds = new Set(state.shoppingItems.map((s) => s.id));
    const itemsToRestore = [];
    for (const item of undoSnapshot.shoppingItems || []) {
      if (!item || !item.id) continue;
      if (!existingShopIds.has(item.id)) {
        itemsToRestore.push(cleanShoppingRow({ ...item, updated_at: now }));
        existingShopIds.add(item.id);
      }
      state.pendingDeletes.shoppingItems = state.pendingDeletes.shoppingItems.filter((id) => id !== item.id);
    }
    if (itemsToRestore.length > 0) {
      state.shoppingItems = [...itemsToRestore, ...state.shoppingItems];
    }

    if (Array.isArray(undoSnapshot.movementIds) && undoSnapshot.movementIds.length > 0) {
      const movIdSet = new Set(undoSnapshot.movementIds);
      state.movements = state.movements.filter((m) => !movIdSet.has(m.id));
    }

    notifyState();
    scheduleSync();
    return true;
  }

  // --- Smart Restock Suggestions (A6, 100% local) ---

  function getSmartRestockSuggestions() {
    const inShoppingProductIds = new Set();
    const inShoppingBarcodes = new Set();
    const inShoppingNames = new Set();

    for (const s of state.shoppingItems) {
      if (s.product_id) inShoppingProductIds.add(s.product_id);
      if (s.barcode) {
        for (const v of getBarcodeVariantsSafe(s.barcode)) {
          inShoppingBarcodes.add(v);
        }
      }
      const nn = normalizeText(s.name);
      if (nn) inShoppingNames.add(nn);
    }

    function isInShopping(product) {
      if (inShoppingProductIds.has(product.id)) return true;
      if (product.barcode) {
        for (const v of getBarcodeVariantsSafe(product.barcode)) {
          if (inShoppingBarcodes.has(v)) return true;
        }
      }
      const nn = normalizeText(product.name);
      if (nn && inShoppingNames.has(nn)) return true;
      return false;
    }

    const productById = new Map();
    const productByName = new Map();
    for (const p of state.products) {
      productById.set(p.id, p);
      const nn = normalizeText(p.name);
      if (nn && !productByName.has(nn)) {
        productByName.set(nn, p);
      }
    }

    const nowMs = Date.now();
    const cutoff90d = nowMs - 90 * 86400000;
    const movementsByProduct = new Map();

    for (const m of state.movements) {
      if (!m) continue;
      let prod = m.product_id ? productById.get(m.product_id) : null;
      if (!prod && m.product_name) {
        prod = productByName.get(normalizeText(m.product_name)) || null;
      }
      if (!prod || isInShopping(prod)) continue;

      let bucket = movementsByProduct.get(prod.id);
      if (!bucket) {
        bucket = { product: prod, score90d: 0, latestTs: 0, purchaseTimestamps: [] };
        movementsByProduct.set(prod.id, bucket);
      }
      const ts = toTimestamp(m.created_at);
      if (ts > bucket.latestTs) bucket.latestTs = ts;
      if (ts >= cutoff90d) {
        bucket.score90d += 1;
      }
      if ((parseInt(m.delta, 10) || 0) > 0 && PURCHASE_REASONS.has(m.reason) && ts > 0) {
        bucket.purchaseTimestamps.push(ts);
      }
    }

    // 1. Habituals (max 8): most frequently bought/consumed over last 90 days
    const habituals = [];
    for (const bucket of movementsByProduct.values()) {
      if (bucket.score90d > 0) {
        habituals.push({
          product: bucket.product,
          score: bucket.score90d,
          _latestTs: bucket.latestTs,
        });
      }
    }
    habituals.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.product.stock_qty !== b.product.stock_qty) return a.product.stock_qty - b.product.stock_qty;
      return b._latestTs - a._latestTs;
    });
    const topHabituals = habituals.slice(0, 8).map(({ product, score }) => ({ product, score }));

    // 2. Predictive (max 6): >= 2 purchases spaced >= 2 days, elapsed >= 85% of avg cadence, low stock
    const predictive = [];
    for (const bucket of movementsByProduct.values()) {
      const { product, purchaseTimestamps } = bucket;
      if (purchaseTimestamps.length < 2) continue;

      const threshold = (product.min_stock || 1) + 1;
      if (product.stock_qty > threshold) continue;

      const sortedTs = purchaseTimestamps.slice().sort((a, b) => a - b);
      const distinctPurchases = [];
      for (const ts of sortedTs) {
        if (
          distinctPurchases.length === 0 ||
          ts - distinctPurchases[distinctPurchases.length - 1] >= 2 * 86400000
        ) {
          distinctPurchases.push(ts);
        }
      }
      if (distinctPurchases.length < 2) continue;

      const spanDays = (distinctPurchases[distinctPurchases.length - 1] - distinctPurchases[0]) / 86400000;
      const avgDaysExact = spanDays / (distinctPurchases.length - 1);
      if (avgDaysExact < 2) continue;

      const daysSinceLastExact = (nowMs - distinctPurchases[distinctPurchases.length - 1]) / 86400000;
      if (daysSinceLastExact >= avgDaysExact * 0.85) {
        predictive.push({
          product,
          avgDays: Math.round(avgDaysExact),
          daysSinceLast: Math.round(daysSinceLastExact),
          _urgency: daysSinceLastExact / avgDaysExact,
        });
      }
    }
    predictive.sort((a, b) => b._urgency - a._urgency);
    const topPredictive = predictive.slice(0, 6).map(({ product, avgDays, daysSinceLast }) => ({
      product,
      avgDays,
      daysSinceLast,
    }));

    return {
      habituals: topHabituals,
      predictive: topPredictive,
    };
  }

  function addLowStockItemsToShopping() {
    let addedCount = 0;
    for (const product of state.products) {
      if (product.stock_qty <= product.min_stock) {
        if (ensureProductInShoppingListInternal(product)) {
          addedCount += 1;
        }
      }
    }
    if (addedCount > 0) {
      notifyState();
      scheduleSync();
    }
    return addedCount;
  }

  function loadDemoData() {
    const now = new Date().toISOString();
    let added = 0;
    for (const sample of DEMO_PRODUCTS) {
      const exists = sample.barcode
        ? findProductByBarcode(sample.barcode)
        : findProductByName(sample.name);
      if (exists) continue;
      const product = cleanProductRow({
        ...sample,
        id: generateId(),
        created_at: now,
        updated_at: now,
      });
      state.products = [product, ...state.products];
      if (product.stock_qty > 0) {
        recordMovement(product, product.stock_qty, 'initial');
      }
      if (product.stock_qty <= product.min_stock) {
        ensureProductInShoppingListInternal(product);
      }
      added += 1;
    }
    if (added > 0) {
      notifyState();
      scheduleSync();
    }
    return added;
  }

  function exportBackupJson() {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        version: 2,
        products: state.products,
        shoppingItems: state.shoppingItems,
        movements: state.movements,
        settings: state.settings,
      },
      null,
      2
    );
  }

  function lockProductCategory(productId) {
    if (!productId) return;
    const current = Array.isArray(state.settings.lockedCategoryIds) ? state.settings.lockedCategoryIds : [];
    if (!current.includes(productId)) {
      updateSettings({ lockedCategoryIds: [...current, productId] });
    }
  }

  function reclassifyAllProducts() {
    const now = new Date().toISOString();
    const locked = new Set(Array.isArray(state.settings.lockedCategoryIds) ? state.settings.lockedCategoryIds : []);
    let updatedCount = 0;
    state.products = state.products.map((p) => {
      if (locked.has(p.id)) return p;
      const inferred = inferCategory(`${p.name} ${p.brand}`);
      if (inferred && inferred !== p.category) {
        updatedCount += 1;
        return { ...p, category: inferred, updated_at: now };
      }
      return p;
    });
    if (updatedCount > 0) {
      notifyState();
      scheduleSync();
    }
    return updatedCount;
  }

  function importBackupJson(rawText, mode = 'merge') {
    const parsed = JSON.parse(rawText);
    if (!parsed || !Array.isArray(parsed.products)) {
      throw new Error('Fichier de sauvegarde invalide.');
    }

    const incomingProducts = parsed.products.map(cleanProductRow);
    const incomingShopping = Array.isArray(parsed.shoppingItems) ? parsed.shoppingItems.map(cleanShoppingRow) : [];
    const incomingMovements = Array.isArray(parsed.movements) ? parsed.movements : [];

    if (mode === 'replace') {
      const incomingProdIds = new Set(incomingProducts.map((p) => p.id));
      const incomingShopIds = new Set(incomingShopping.map((s) => s.id));

      const nextPendingDelProds = new Set(state.pendingDeletes.products);
      for (const existingProd of state.products) {
        if (!incomingProdIds.has(existingProd.id)) {
          nextPendingDelProds.add(existingProd.id);
        }
      }
      for (const id of incomingProdIds) {
        nextPendingDelProds.delete(id);
      }

      const nextPendingDelShop = new Set(state.pendingDeletes.shoppingItems);
      for (const existingShop of state.shoppingItems) {
        if (!incomingShopIds.has(existingShop.id)) {
          nextPendingDelShop.add(existingShop.id);
        }
      }
      for (const id of incomingShopIds) {
        nextPendingDelShop.delete(id);
      }

      state = {
        ...state,
        products: incomingProducts,
        shoppingItems: incomingShopping,
        movements: incomingMovements.slice(0, 150),
        pendingDeletes: {
          products: Array.from(nextPendingDelProds),
          shoppingItems: Array.from(nextPendingDelShop),
        },
        pendingDeltas: [],
        settings: { ...SAFE_DEFAULT_SETTINGS, ...(parsed.settings || {}) },
        settingsUpdatedAt: new Date().toISOString(),
      };
    } else {
      // 'merge' (default): preserve local IDs; idRemap maps incoming -> local
      const { merged: mergedProducts, idRemap } = mergeByUpdatedAtAndBarcode(
        incomingProducts,
        state.products,
        []
      );
      const validProductIds = new Set(mergedProducts.map((p) => p.id));
      const remappedIncomingShop = incomingShopping.map((s) => {
        const mappedPid = s.product_id && idRemap.has(s.product_id) ? idRemap.get(s.product_id) : s.product_id;
        return {
          ...s,
          product_id: mappedPid && validProductIds.has(mappedPid) ? mappedPid : null,
        };
      });
      const mergedShopping = mergeSimpleById(state.shoppingItems, remappedIncomingShop, [], cleanShoppingRow);

      const remappedIncomingMovements = incomingMovements.map((m) => {
        if (!m || typeof m !== 'object') return m;
        const mappedPid = m.product_id && idRemap.has(m.product_id) ? idRemap.get(m.product_id) : m.product_id;
        return {
          ...m,
          product_id: mappedPid && validProductIds.has(mappedPid) ? mappedPid : null,
        };
      });

      const movMap = new Map();
      for (const m of [...state.movements, ...remappedIncomingMovements]) {
        if (m && m.id && !movMap.has(m.id)) {
          movMap.set(m.id, m);
        }
      }
      const mergedMovements = Array.from(movMap.values())
        .sort((a, b) => toTimestamp(b.created_at) - toTimestamp(a.created_at))
        .slice(0, 150);

      const importedProdIds = new Set(mergedProducts.map((p) => p.id));
      const importedShopIds = new Set(mergedShopping.map((s) => s.id));

      const mergedLocked = Array.from(
        new Set([
          ...(Array.isArray(state.settings.lockedCategoryIds) ? state.settings.lockedCategoryIds : []),
          ...(Array.isArray(parsed.settings?.lockedCategoryIds) ? parsed.settings.lockedCategoryIds : []),
        ])
      );

      state = {
        ...state,
        products: mergedProducts,
        shoppingItems: mergedShopping,
        movements: mergedMovements,
        pendingDeletes: {
          products: state.pendingDeletes.products.filter((id) => !importedProdIds.has(id)),
          shoppingItems: state.pendingDeletes.shoppingItems.filter((id) => !importedShopIds.has(id)),
        },
        settings: {
          ...SAFE_DEFAULT_SETTINGS,
          ...(parsed.settings || {}),
          ...state.settings,
          lockedCategoryIds: mergedLocked,
        },
      };
    }

    notifyState();
    scheduleSync();
    return {
      mode: mode === 'replace' ? 'replace' : 'merge',
      productsCount: state.products.length,
      shoppingCount: state.shoppingItems.length,
    };
  }

  const storeApi = {
    getState,
    getSyncState,
    subscribe,
    subscribeSync,
    getAuthState,
    subscribeAuth,
    signInWithPassword,
    signUpWithPassword,
    signOut,
    getSupabaseConfig,
    buildPhoneConfigLink,
    testSupabaseConnection,
    saveAndConnectSupabase,
    disconnectSupabase,
    fetchAllRows,
    syncNow,
    initStore,
    updateSettings,
    findProductById,
    findProductByBarcode,
    findProductByName,
    upsertProduct,
    adjustStock,
    restoreProductSnapshot,
    toggleProductOpened,
    addStockWithExpiry,
    deleteProduct,
    linkBarcodeToProduct,
    linkBarcodeToShoppingItem,
    findShoppingItemMatch,
    addShoppingItem,
    updateShoppingItem,
    setShoppingItemExpiry,
    deleteShoppingItem,
    validateCartItem,
    validateCartItemToStock: validateCartItem,
    validateAllCartItems,
    validateAllCartToStock: validateAllCartItems,
    restoreCartValidationSnapshot,
    getSmartRestockSuggestions,
    processPendingLookups,
    addLowStockItemsToShopping,
    loadDemoData,
    lockProductCategory,
    reclassifyAllProducts,
    exportBackupJson,
    importBackupJson,
  };

  OM.storage = storeApi;
  OM.store = storeApi;
})();
