(() => {
  const OM = (window.OM = window.OM || {});
  const { DEFAULT_SETTINGS, DEFAULT_SUPABASE_CONFIG, DEMO_PRODUCTS } = OM.config;
  const {
    debounce,
    decodeBase64UrlJson,
    encodeBase64UrlJson,
    generateId,
    inferCategory,
    normalizeBarcode,
    normalizeText,
  } = OM.utils;

const STATE_KEY = 'om_state_v1';
const SUPABASE_CFG_KEY = 'om_supabase_cfg_v1';
const SUPABASE_ESM_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const TABLES = {
  products: 'organisateur_produits',
  shoppingItems: 'organisateur_courses',
  movements: 'organisateur_mouvements',
};

function createEmptyState() {
  return {
    products: [],
    shoppingItems: [],
    movements: [],
    pendingDeletes: {
      products: [],
      shoppingItems: [],
    },
    settings: { ...DEFAULT_SETTINGS },
    lastSyncAt: null,
  };
}

function loadStateFromDisk() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return createEmptyState();
    const parsed = JSON.parse(raw);
    return {
      products: Array.isArray(parsed.products) ? parsed.products : [],
      shoppingItems: Array.isArray(parsed.shoppingItems) ? parsed.shoppingItems : [],
      movements: Array.isArray(parsed.movements) ? parsed.movements : [],
      pendingDeletes: {
        products: Array.isArray(parsed?.pendingDeletes?.products) ? parsed.pendingDeletes.products : [],
        shoppingItems: Array.isArray(parsed?.pendingDeletes?.shoppingItems)
          ? parsed.pendingDeletes.shoppingItems
          : [],
      },
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      lastSyncAt: parsed.lastSyncAt || null,
    };
  } catch {
    return createEmptyState();
  }
}

let state = loadStateFromDisk();
const stateListeners = new Set();
const syncListeners = new Set();

let syncState = {
  status: 'local', // 'local' | 'syncing' | 'synced' | 'offline' | 'error'
  message: 'Stockage local',
  lastSyncAt: state.lastSyncAt,
};

let supabaseClient = null;
let realtimeChannel = null;
let syncInFlight = false;
let syncRequestedAgain = false;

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

function getSupabaseConfig() {
  try {
    const raw = localStorage.getItem(SUPABASE_CFG_KEY);
    if (raw === '__DISCONNECTED__') return null;
    if (raw) {
      const cfg = JSON.parse(raw);
      if (cfg && typeof cfg.url === 'string' && typeof cfg.anonKey === 'string' && cfg.url && cfg.anonKey) {
        const url = normalizeSupabaseUrl(cfg.url);
        const anonKey = cfg.anonKey.trim();
        if (url && anonKey) return { url, anonKey };
      }
    }
    if (DEFAULT_SUPABASE_CONFIG && DEFAULT_SUPABASE_CONFIG.url && DEFAULT_SUPABASE_CONFIG.anonKey) {
      return {
        url: normalizeSupabaseUrl(DEFAULT_SUPABASE_CONFIG.url),
        anonKey: DEFAULT_SUPABASE_CONFIG.anonKey.trim(),
      };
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
      const isDifferent = existing && (existing.url !== cleanUrl || existing.anonKey !== cfg.anonKey.trim());
      if (
        isDifferent &&
        typeof window.confirm === 'function' &&
        !window.confirm(`Remplacer la configuration Supabase actuelle par ${cleanUrl} ?`)
      ) {
        return false;
      }
      localStorage.setItem(
        SUPABASE_CFG_KEY,
        JSON.stringify({ url: cleanUrl, anonKey: cfg.anonKey.trim() })
      );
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

function isMissingColumnError(err) {
  const txt = `${err?.message || ''} ${err?.details || ''}`;
  return /(expiry_lots|is_opened|deleted_at|user_id|pack_size)/i.test(txt) && /(column|schema cache)/i.test(txt);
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
    setAuthState({ user: data?.user || null });
    await syncNow();
    await startRealtime();
    return { ok: true, user: data?.user || null };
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

async function signOut() {
  try {
    const client = await ensureSupabaseClient();
    if (client) {
      await client.auth.signOut();
    }
  } finally {
    stopRealtime();
    setAuthState({ user: null });
    if (getSupabaseConfig()) {
      setSyncState({ status: 'auth_required', message: 'Connexion requise' });
    }
  }
}

function stopRealtime() {
  if (realtimeChannel && supabaseClient) {
    try {
      supabaseClient.removeChannel(realtimeChannel);
    } catch {
      // Ignore cleanup errors
    }
  }
  realtimeChannel = null;
}

async function startRealtime() {
  stopRealtime();
  const client = await ensureSupabaseClient();
  if (!client || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;

  const debouncedPull = debounce(() => {
    if (!syncInFlight) {
      syncNow({ silent: true }).catch(() => {});
    }
  }, 1000);

  realtimeChannel = client
    .channel('om-household-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: TABLES.products }, debouncedPull)
    .on('postgres_changes', { event: '*', schema: 'public', table: TABLES.shoppingItems }, debouncedPull)
    .subscribe();
}

async function testSupabaseConnection(rawUrl, rawAnonKey) {
  const url = normalizeSupabaseUrl(rawUrl);
  const anonKey = String(rawAnonKey || '').trim();
  if (!url || !anonKey) {
    return { ok: false, message: "Renseigne l'URL du projet et la clé anon." };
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
  await syncNow();
  await startRealtime();
  return { ok: true };
}

function disconnectSupabase() {
  stopRealtime();
  supabaseClient = null;
  localStorage.setItem(SUPABASE_CFG_KEY, '__DISCONNECTED__');
  setSyncState({ status: 'local', message: 'Stockage local', lastSyncAt: state.lastSyncAt });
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
    if (!item || !item.date) continue;
    const date = String(item.date).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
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
  const fallbackDate = p.expiry_date ? String(p.expiry_date).slice(0, 10) : null;

  return {
    id: p.id || generateId(),
    barcode: normalizeBarcode(p.barcode),
    name: String(p.name || 'Article sans nom').trim(),
    brand: String(p.brand || '').trim(),
    category: String(p.category || 'Épicerie').trim() || 'Épicerie',
    image_url: String(p.image_url || '').trim(),
    stock_qty: stockQty,
    min_stock: Math.max(0, parseInt(p.min_stock ?? 1, 10) || 0),
    pack_size: Math.max(1, parseInt(p.pack_size ?? 1, 10) || 1),
    unit: String(p.unit || 'pièce').trim() || 'pièce',
    expiry_date: stockQty === 0 ? null : earliestLotDate || fallbackDate,
    is_opened: Boolean(p.is_opened && stockQty > 0),
    expiry_lots: stockQty === 0 ? [] : lots,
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
    status: item.status === 'in_cart' ? 'in_cart' : 'todo',
    created_at: item.created_at || now,
    updated_at: item.updated_at || now,
  };
}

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

const PRODUCT_COMPARE_FIELDS = [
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

const SHOPPING_COMPARE_FIELDS = [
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

async function syncNow({ silent = false } = {}) {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    setSyncState({ status: 'local', message: 'Stockage local', lastSyncAt: state.lastSyncAt });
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

    // 1. Push pending deletes as soft-delete tombstones so other devices never resurrect them
    if (state.pendingDeletes.shoppingItems.length > 0) {
      const { error } = await client
        .from(TABLES.shoppingItems)
        .update({ deleted_at: deletedAtIso, updated_at: deletedAtIso })
        .in('id', state.pendingDeletes.shoppingItems);
      if (error) throw error;
      state.pendingDeletes.shoppingItems = [];
    }

    if (state.pendingDeletes.products.length > 0) {
      const { error } = await client
        .from(TABLES.products)
        .update({ deleted_at: deletedAtIso, updated_at: deletedAtIso, barcode: null })
        .in('id', state.pendingDeletes.products);
      if (error) throw error;
      state.pendingDeletes.products = [];
    }

    // 2. Pull remote active rows + recent tombstones (30d) to propagate deletions
    const cutoffIso = new Date(Date.now() - 30 * 86400000).toISOString();
    const [prodRes, shopRes, movRes] = await Promise.all([
      client.from(TABLES.products).select('*').or(`deleted_at.is.null,deleted_at.gte.${cutoffIso}`),
      client.from(TABLES.shoppingItems).select('*').or(`deleted_at.is.null,deleted_at.gte.${cutoffIso}`),
      client.from(TABLES.movements).select('*').order('created_at', { ascending: false }).limit(120),
    ]);

    if (prodRes.error) throw prodRes.error;
    if (shopRes.error) throw shopRes.error;
    if (movRes.error) throw movRes.error;

    const allRemoteProds = prodRes.data || [];
    const activeRemoteProds = allRemoteProds.filter((r) => !r.deleted_at);
    const remoteDeletedProdIds = allRemoteProds.filter((r) => r.deleted_at).map((r) => r.id);

    const allRemoteShop = shopRes.data || [];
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
      [...state.pendingDeletes.products, ...remoteDeletedProdIds]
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
      const remappedPid = item.product_id && idRemap.has(item.product_id) ? idRemap.get(item.product_id) : item.product_id;
      return {
        ...item,
        product_id: remappedPid && validProductIds.has(remappedPid) ? remappedPid : null,
      };
    });

    const mergedShopping = mergeSimpleById(
      remappedLocalShopping,
      activeRemoteShop,
      [...state.pendingDeletes.shoppingItems, ...remoteDeletedShopIds],
      cleanShoppingRow
    );

    // 3. Push only changed/missing products & shopping_items to avoid Realtime feedback loops
    const productsToPush = mergedProducts
      .filter((p) => {
        const remote = remoteProdById.get(p.id);
        return !remote || !rowsEqual(p, remote, PRODUCT_COMPARE_FIELDS);
      })
      .map((p) => ({ ...p, user_id: userId, deleted_at: null }));

    const shoppingToPush = mergedShopping
      .filter((s) => {
        const remote = remoteShopById.get(s.id);
        return !remote || !rowsEqual(s, remote, SHOPPING_COMPARE_FIELDS);
      })
      .map((s) => ({ ...s, user_id: userId, deleted_at: null }));

    if (productsToPush.length > 0) {
      const { error } = await client.from(TABLES.products).upsert(productsToPush, { onConflict: 'id' });
      if (error) throw error;
    }

    if (shoppingToPush.length > 0) {
      const { error } = await client.from(TABLES.shoppingItems).upsert(shoppingToPush, { onConflict: 'id' });
      if (error) throw error;
    }

    // 4. Push & merge recent movements (append-only by id, FK-safe product_id)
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
    };

    if (dataChanged) {
      notifyState();
    } else {
      saveStateToDisk();
    }
    setSyncState({ status: 'synced', message: 'Synchronisé', lastSyncAt: nowIso });
    return { ok: true };
  } catch (err) {
    const msg = err && err.message ? err.message : 'Erreur de synchronisation';
    if (isMissingColumnError(err)) {
      const schemaMsg = 'Exécute le nouveau supabase/schema.sql dans SQL Editor pour activer les nouvelles colonnes.';
      setSyncState({ status: 'error', message: schemaMsg });
      return { ok: false, message: schemaMsg };
    }
    if (isAuthOrRlsError(err) && !authState.user) {
      setSyncState({ status: 'auth_required', message: 'Connexion requise' });
      return { ok: false, authRequired: true, message: 'Connecte-toi à ton compte foyer pour synchroniser.' };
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

async function initStore() {
  const importedFromHash = importConfigFromUrlHash();

  window.addEventListener('online', () => {
    if (getSupabaseConfig()) {
      syncNow().catch(() => {});
      startRealtime().catch(() => {});
    }
  });

  window.addEventListener('offline', () => {
    if (getSupabaseConfig()) {
      setSyncState({ status: 'offline', message: 'Hors-ligne (modifications sauvées localement)' });
    }
  });

  if (getSupabaseConfig()) {
    try {
      const client = await ensureSupabaseClient();
      if (client) {
        const { data } = await client.auth.getSession();
        setAuthState({ user: data?.session?.user || null });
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
    setSyncState({ status: 'local', message: 'Stockage local', lastSyncAt: state.lastSyncAt });
  }

  return { importedFromHash };
}

// --- CRUD & Business Logic ---

function updateSettings(patch) {
  state = {
    ...state,
    settings: { ...state.settings, ...patch },
  };
  notifyState();
}

function findProductById(id) {
  return state.products.find((p) => p.id === id) || null;
}

function findProductByBarcode(rawBarcode) {
  const barcode = normalizeBarcode(rawBarcode);
  if (!barcode) return null;
  return state.products.find((p) => p.barcode === barcode) || null;
}

function findProductByName(name) {
  const target = normalizeText(name);
  if (!target) return null;
  return state.products.find((p) => normalizeText(p.name) === target) || null;
}

function recordMovement(product, delta, reason) {
  if (!delta) return;
  const entry = {
    id: generateId(),
    product_id: product ? product.id : null,
    product_name: product ? product.name : 'Article',
    delta,
    reason,
    created_at: new Date().toISOString(),
  };
  state.movements = [entry, ...state.movements].slice(0, 150);
}

function ensureProductInShoppingListInternal(product) {
  if (!product) return false;
  const existing = state.shoppingItems.find(
    (s) =>
      s.product_id === product.id ||
      (product.barcode && s.barcode === product.barcode) ||
      normalizeText(s.name) === normalizeText(product.name)
  );
  if (existing) return false;

  const now = new Date().toISOString();
  const suggestedQty = Math.max(1, product.min_stock > product.stock_qty ? product.min_stock - product.stock_qty : 1);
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
  const merged = cleanProductRow({
    ...(existing || {}),
    ...data,
    id: existing ? existing.id : data.id || generateId(),
    barcode: normBarcode,
    created_at: existing ? existing.created_at : now,
    updated_at: now,
  });

  if (existing) {
    state.products = state.products.map((p) => (p.id === merged.id ? merged : p));
    if (logReason && merged.stock_qty !== prevQty) {
      recordMovement(merged, merged.stock_qty - prevQty, logReason);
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
  };

  const nextQty = Math.max(0, product.stock_qty + delta);
  const appliedDelta = nextQty - product.stock_qty;
  const now = new Date().toISOString();

  let nextLots = normalizeExpiryLots(product.expiry_lots);
  let nextExpiryDate = product.expiry_date;
  let nextOpened = product.is_opened;

  if (appliedDelta < 0) {
    nextOpened = false;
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
  }

  const updated = cleanProductRow({
    ...product,
    stock_qty: nextQty,
    expiry_lots: nextLots,
    expiry_date: nextExpiryDate,
    is_opened: nextOpened,
    updated_at: now,
  });

  state.products = state.products.map((p) => (p.id === productId ? updated : p));
  if (appliedDelta !== 0) {
    recordMovement(updated, appliedDelta, reason);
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
    updated_at: now,
  });
  state.products = state.products.map((p) => (p.id === productId ? restored : p));
  if (delta !== 0) {
    recordMovement(restored, delta, 'manual');
  }
  notifyState();
  scheduleSync();
  return restored;
}

function toggleProductOpened(productId) {
  const product = findProductById(productId);
  if (!product || product.stock_qty <= 0) return null;
  const updated = cleanProductRow({
    ...product,
    is_opened: !product.is_opened,
    updated_at: new Date().toISOString(),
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

  let nextLots = normalizeExpiryLots(product.expiry_lots);
  if (expiryDate) {
    if (nextLots.length === 0 && product.expiry_date && product.stock_qty > 0) {
      nextLots = normalizeExpiryLots([{ date: product.expiry_date, qty: product.stock_qty }]);
    }
    nextLots = normalizeExpiryLots([...nextLots, { date: expiryDate, qty: addQty }]);
  }

  const nextQty = product.stock_qty + addQty;
  const updated = cleanProductRow({
    ...product,
    stock_qty: nextQty,
    expiry_lots: nextLots,
    expiry_date: nextLots.length > 0 ? nextLots[0].date : expiryDate || product.expiry_date,
    updated_at: now,
  });

  state.products = state.products.map((p) => (p.id === productId ? updated : p));
  recordMovement(updated, addQty, reason);
  notifyState();
  scheduleSync();
  return { product: updated, appliedDelta: addQty, autoAddedToShopping: false };
}

function deleteProduct(productId) {
  state.products = state.products.filter((p) => p.id !== productId);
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

function findShoppingItemMatch({ product_id, barcode, name }) {
  const normBarcode = normalizeBarcode(barcode);
  const normName = normalizeText(name);
  return (
    state.shoppingItems.find((s) => {
      if (product_id && s.product_id === product_id) return true;
      if (normBarcode && s.barcode === normBarcode) return true;
      if (!normBarcode && normName && normalizeText(s.name) === normName) return true;
      return false;
    }) || null
  );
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
    let nextQty = existing.qty + incomingQty;
    if (replaceQty) {
      nextQty = incomingQty;
    } else if (existing.status === 'todo' && targetStatus === 'in_cart' && itemData.qty) {
      nextQty = incomingQty;
    }

    const updated = cleanShoppingRow({
      ...existing,
      product_id: itemData.product_id || existing.product_id,
      barcode: normBarcode || existing.barcode,
      name: itemData.name || existing.name,
      brand: itemData.brand || existing.brand,
      category: itemData.category || existing.category,
      image_url: itemData.image_url || existing.image_url,
      pack_size: itemData.pack_size || existing.pack_size || 1,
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

function deleteShoppingItem(id) {
  state.shoppingItems = state.shoppingItems.filter((item) => item.id !== id);
  if (getSupabaseConfig() && !state.pendingDeletes.shoppingItems.includes(id)) {
    state.pendingDeletes.shoppingItems.push(id);
  }
  notifyState();
  scheduleSync();
}

function validateCartItemInternal(item) {
  const now = new Date().toISOString();
  let product = item.product_id ? findProductById(item.product_id) : null;
  if (!product && item.barcode) {
    product = findProductByBarcode(item.barcode);
  }
  if (!product && !item.barcode) {
    product = findProductByName(item.name);
  }

  if (product) {
    const updatedProduct = {
      ...product,
      stock_qty: product.stock_qty + item.qty,
      image_url: product.image_url || item.image_url || '',
      brand: product.brand || item.brand || '',
      updated_at: now,
    };
    state.products = state.products.map((p) => (p.id === product.id ? updatedProduct : p));
    recordMovement(updatedProduct, item.qty, 'purchase');
    product = updatedProduct;
  } else {
    const createdProduct = cleanProductRow({
      id: generateId(),
      barcode: item.barcode,
      name: item.name,
      brand: item.brand,
      category: item.category,
      image_url: item.image_url,
      stock_qty: item.qty,
      min_stock: 1,
      pack_size: item.pack_size || 1,
      unit: 'pièce',
      created_at: now,
      updated_at: now,
    });
    state.products = [createdProduct, ...state.products];
    recordMovement(createdProduct, item.qty, 'purchase');
    product = createdProduct;
  }

  state.shoppingItems = state.shoppingItems.filter((s) => s.id !== item.id);
  if (getSupabaseConfig() && !state.pendingDeletes.shoppingItems.includes(item.id)) {
    state.pendingDeletes.shoppingItems.push(item.id);
  }
  return product;
}

function validateCartItemToStock(shoppingItemId) {
  const item = state.shoppingItems.find((s) => s.id === shoppingItemId);
  if (!item) return null;
  const product = validateCartItemInternal(item);
  notifyState();
  scheduleSync();
  return { product, qtyAdded: item.qty };
}

function validateAllCartToStock() {
  const cartItems = state.shoppingItems.filter((s) => s.status === 'in_cart');
  if (cartItems.length === 0) return { countItems: 0, totalPieces: 0 };

  let totalPieces = 0;
  for (const item of cartItems) {
    totalPieces += item.qty;
    validateCartItemInternal(item);
  }

  notifyState();
  scheduleSync();
  return { countItems: cartItems.length, totalPieces };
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
      version: 1,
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

function importBackupJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!parsed || !Array.isArray(parsed.products)) {
    throw new Error('Fichier de sauvegarde invalide.');
  }
  state = {
    products: parsed.products.map(cleanProductRow),
    shoppingItems: Array.isArray(parsed.shoppingItems) ? parsed.shoppingItems.map(cleanShoppingRow) : [],
    movements: Array.isArray(parsed.movements) ? parsed.movements.slice(0, 150) : [],
    pendingDeletes: { products: [], shoppingItems: [] },
    settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
    lastSyncAt: state.lastSyncAt,
  };
  notifyState();
  scheduleSync();
}

  OM.storage = {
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
    findShoppingItemMatch,
    addShoppingItem,
    updateShoppingItem,
    deleteShoppingItem,
    validateCartItemToStock,
    validateAllCartToStock,
    addLowStockItemsToShopping,
    loadDemoData,
    lockProductCategory,
    reclassifyAllProducts,
    exportBackupJson,
    importBackupJson,
  };
})();
