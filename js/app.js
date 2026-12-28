(() => {
  const OM = (window.OM = window.OM || {});
  const { AISLE_ORDER, CATEGORIES, CATEGORY_MAP, STORAGE_LOCATIONS } = OM.config;
  const { lookupBarcodeOnline } = OM.openfoodfacts;
  const {
    isScannerRunning,
    pauseScanning,
    refreshScanCooldown,
    resetScanCooldown,
    resumeScanning,
    scanImageFile,
    setZoom,
    startScanner,
    stopScanner,
    switchCamera,
    toggleTorch,
  } = OM.scanner;
  const store = OM.store || OM.storage;
  const {
    addLowStockItemsToShopping,
    addShoppingItem,
    addStockWithExpiry,
    adjustStock,
    buildPhoneConfigLink,
    deleteProduct,
    deleteShoppingItem,
    disconnectSupabase,
    exportBackupJson,
    findProductByBarcode,
    findProductById,
    findProductByName,
    findShoppingItemMatch,
    getAuthState,
    getSmartRestockSuggestions,
    getState,
    getSupabaseConfig,
    getSyncState,
    importBackupJson,
    initStore,
    linkBarcodeToProduct,
    linkBarcodeToShoppingItem,
    loadDemoData,
    lockProductCategory,
    processPendingLookups,
    reclassifyAllProducts,
    restoreCartValidationSnapshot,
    restoreProductSnapshot,
    saveAndConnectSupabase,
    setShoppingItemExpiry,
    signInWithPassword,
    signOut,
    signUpWithPassword,
    subscribe,
    subscribeAuth,
    subscribeSync,
    syncNow,
    toggleProductOpened,
    updateSettings,
    updateShoppingItem,
    upsertProduct,
    validateAllCartItems,
    validateCartItem,
  } = store;
  const {
    addDaysIso,
    escapeHtml,
    formatDaysSince,
    formatRelativeDate,
    getExpiryStatus,
    inferCategory,
    normalizeBarcode,
    normalizeText,
    parseVariableWeightBarcode,
    playBeep,
    vibrate,
  } = OM.utils;

  const ui = {
    tab: 'stock', // 'stock' | 'shopping' | 'history' | 'settings'
    shoppingSubTab: 'todo', // 'todo' | 'in_cart'
    stockSearch: '',
    stockSort: 'urgency', // 'urgency' | 'low' | 'alpha'
    stockStatusFilter: 'all', // 'all' | 'in_stock' | 'empty' | 'opened' | 'expiring' | 'low'
    stockLocationFilter: 'all', // 'all' | location id
    stockCategoryFilter: 'all', // 'all' | category id
    historySearch: '',
    historyFilter: 'all', // 'all' | 'in' | 'out' | 'cart'
    scannerOpen: false,
    scannerMode: 'consume', // 'consume' | 'cart' | 'add'
    scannerReturnToProductModal: false,
    lastScanResult: null,
    lastConsumeUndo: null,
    burstResumeTimer: null,
    aimFlashTimer: null,
    hintHideTimer: null,
    lookupAbortController: null,
    lookupSkipTimer: null,
    quickLinkFilter: '',
    scanLookupToken: 0,
    editingLots: [],
    quickShopSelectedProduct: null,
    pendingImportMode: 'merge',
    manualCat: {
      quickShop: false,
      productModal: false,
      scanConfirm: false,
    },
  };

  let wakeLockSentinel = null;
  let wakeLockActive = false;
  let waitingServiceWorker = null;
  let swRefreshing = false;

  // Header & nav refs
  const mainEl = document.getElementById('main-content');
  const headerLowPill = document.getElementById('header-low-pill');
  const headerSyncPill = document.getElementById('header-sync-pill');
  const headerSyncText = document.getElementById('header-sync-text');
  const navShoppingBadge = document.getElementById('nav-shopping-badge');
  const toastContainer = document.getElementById('toast-container');
  const swUpdateBanner = document.getElementById('sw-update-banner');
  const swUpdateReloadBtn = document.getElementById('sw-update-reload-btn');

  // Scanner modal refs
  const scannerModal = document.getElementById('scanner-modal');
  const scannerCloseBtn = document.getElementById('scanner-close-btn');
  const scannerCameraBox = document.getElementById('scanner-camera-box');
  const scannerCameraMsg = document.getElementById('scanner-camera-msg');
  const scannerAimFrame = document.getElementById('scanner-aim-frame');
  const scannerHintPill = document.getElementById('scanner-hint-pill');
  const scannerCamControls = document.getElementById('scanner-cam-controls');
  const scannerTorchBtn = document.getElementById('scanner-torch-btn');
  const scannerZoomGroup = document.getElementById('scanner-zoom-group');
  const scannerSwitchCamBtn = document.getElementById('scanner-switch-cam-btn');
  const scannerBurstBar = document.getElementById('scanner-burst-bar');
  const scannerBurstBtn = document.getElementById('scanner-burst-btn');
  const scannerDemoBtn = document.getElementById('scanner-demo-btn');
  const scannerToggleCamBtn = document.getElementById('scanner-toggle-cam-btn');
  const scannerPhotoBtn = document.getElementById('scanner-photo-btn');
  const scannerPhotoInput = document.getElementById('scanner-photo-input');
  const manualBarcodeForm = document.getElementById('manual-barcode-form');
  const manualBarcodeInput = document.getElementById('manual-barcode-input');
  const scannerResultEl = document.getElementById('scanner-result');

  // Product modal refs
  const productModal = document.getElementById('product-modal');
  const productCloseBtn = document.getElementById('product-close-btn');
  const productForm = document.getElementById('product-form');
  const prodIdInput = document.getElementById('prod-id');
  const prodNameInput = document.getElementById('prod-name');
  const prodBrandInput = document.getElementById('prod-brand');
  const prodCategorySelect = document.getElementById('prod-category');
  const prodBarcodeInput = document.getElementById('prod-barcode');
  const prodScanBarcodeBtn = document.getElementById('prod-scan-barcode-btn');
  const prodStockInput = document.getElementById('prod-stock');
  const prodMinStockInput = document.getElementById('prod-min-stock');
  const prodPackSizeInput = document.getElementById('prod-pack-size');
  const prodLocationSelect = document.getElementById('prod-location');
  const prodTargetStockInput = document.getElementById('prod-target-stock');
  const prodUnitInput = document.getElementById('prod-unit');
  const prodExpiryInput = document.getElementById('prod-expiry');
  const prodLotQtyInput = document.getElementById('prod-lot-qty');
  const prodAddLotBtn = document.getElementById('prod-add-lot-btn');
  const prodLotsList = document.getElementById('prod-lots-list');
  const prodOpenedInput = document.getElementById('prod-opened');
  const prodOpenedMeta = document.getElementById('prod-opened-meta');
  const prodExpiryWrap = document.getElementById('prod-expiry-wrap');
  const prodAdvancedDetails = document.getElementById('prod-advanced-details');
  const prodNotesInput = document.getElementById('prod-notes');
  const prodDeleteBtn = document.getElementById('prod-delete-btn');
  const prodAddShopBtn = document.getElementById('prod-add-shop-btn');
  const productModalTitle = document.getElementById('product-modal-title');

  // Auth modal refs
  const authModal = document.getElementById('auth-modal');
  const authCloseBtn = document.getElementById('auth-close-btn');
  const authModalForm = document.getElementById('auth-modal-form');
  const authEmailInput = document.getElementById('auth-email');
  const authPasswordInput = document.getElementById('auth-password');
  const authSignupBtn = document.getElementById('auth-signup-btn');

  // --- Shared Helpers ---

  function showToast(message, { variant = 'default', undoLabel = null, onUndo = null, duration = 3400 } = {}) {
    const el = document.createElement('div');
    el.className = `toast ${variant !== 'default' ? `toast-${variant}` : ''}`;

    const span = document.createElement('span');
    span.textContent = message;
    el.appendChild(span);

    if (undoLabel && typeof onUndo === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-undo';
      btn.textContent = undoLabel;
      btn.addEventListener('click', () => {
        onUndo();
        el.remove();
      });
      el.appendChild(btn);
    }

    toastContainer.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, duration);
  }

  function applyTheme(theme) {
    const mode = theme || getState().settings.theme || 'auto';
    if (mode === 'light' || mode === 'dark') {
      document.documentElement.dataset.theme = mode;
    } else {
      delete document.documentElement.dataset.theme;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      const prefersDark =
        typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDark = mode === 'dark' || (mode === 'auto' && prefersDark);
      metaTheme.setAttribute('content', isDark ? '#0b1120' : '#0f766e');
    }
  }

  function syncModalBodyLock() {
    const anyOpen =
      !scannerModal.classList.contains('hidden') ||
      !productModal.classList.contains('hidden') ||
      !authModal.classList.contains('hidden');
    document.body.classList.toggle('modal-open', anyOpen);
  }

  function getCategoryMeta(catId) {
    return CATEGORY_MAP[catId] || CATEGORY_MAP['Autres'];
  }

  function getLocationMeta(locId) {
    if (!locId) return null;
    return STORAGE_LOCATIONS.find((l) => l.id === locId) || null;
  }

  function renderCategoryOptions(selected = 'Épicerie') {
    return CATEGORIES.map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${c.id === selected ? 'selected' : ''}>${escapeHtml(
          `${c.emoji} ${c.label}`
        )}</option>`
    ).join('');
  }

  function renderLocationOptions(selected = '') {
    return STORAGE_LOCATIONS.map(
      (loc) =>
        `<option value="${escapeHtml(loc.id)}" ${loc.id === (selected || '') ? 'selected' : ''}>${escapeHtml(
          `${loc.emoji} ${loc.label}`
        )}</option>`
    ).join('');
  }

  function getOrderedAisles() {
    const saved = getState().settings.aisleOrder;
    const base = Array.isArray(saved) && saved.length > 0 ? saved : AISLE_ORDER;
    const seen = new Set();
    const result = [];
    for (const id of base) {
      if (CATEGORY_MAP[id] && !seen.has(id)) {
        seen.add(id);
        result.push(id);
      }
    }
    for (const id of AISLE_ORDER) {
      if (!seen.has(id)) {
        seen.add(id);
        result.push(id);
      }
    }
    return result;
  }

  function aisleRank(category) {
    const order = getOrderedAisles();
    const idx = order.indexOf(category);
    return idx === -1 ? order.length : idx;
  }

  function formatShortDate(isoDate) {
    if (!isoDate) return '';
    const parts = String(isoDate).slice(0, 10).split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}` : isoDate;
  }

  function findLinkedProductForShoppingItem(item) {
    if (!item) return null;
    if (item.product_id) {
      const byId = findProductById(item.product_id);
      if (byId) return byId;
    }
    if (item.barcode) {
      const byCode = findProductByBarcode(item.barcode);
      if (byCode) return byCode;
    }
    if (item.name && typeof findProductByName === 'function') {
      return findProductByName(item.name);
    }
    return null;
  }

  // --- Wake Lock (A4) ---

  function updateWakeLockPillUI() {
    const enabled = Boolean(getState().settings.wakeLockEnabled);
    document.querySelectorAll('.wakelock-pill').forEach((pill) => {
      if (enabled) {
        pill.textContent = wakeLockActive ? '☀️ Écran actif' : '☀️ Écran actif (auto)';
        pill.setAttribute('aria-pressed', 'true');
      } else {
        pill.textContent = '🌙 Veille normale';
        pill.setAttribute('aria-pressed', 'false');
      }
    });
  }

  async function syncWakeLock() {
    const enabled = Boolean(getState().settings.wakeLockEnabled);
    const shouldHold =
      enabled && (ui.tab === 'shopping' || ui.scannerOpen) && document.visibilityState === 'visible';

    if (shouldHold) {
      if (navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
        if (!wakeLockSentinel || wakeLockSentinel.released) {
          try {
            const sentinel = await navigator.wakeLock.request('screen');
            wakeLockSentinel = sentinel;
            wakeLockActive = true;
            sentinel.addEventListener('release', () => {
              if (wakeLockSentinel === sentinel) {
                wakeLockSentinel = null;
                wakeLockActive = false;
                updateWakeLockPillUI();
              }
            });
          } catch {
            wakeLockActive = false;
          }
        }
      }
    } else if (wakeLockSentinel) {
      const sentinel = wakeLockSentinel;
      wakeLockSentinel = null;
      wakeLockActive = false;
      try {
        await sentinel.release();
      } catch {
        // Ignore release errors
      }
    }
    updateWakeLockPillUI();
  }

  // --- Header & Nav ---

  function renderHeaderAndNav() {
    const state = getState();
    const sync = getSyncState();

    const lowCount = state.products.filter((p) => p.stock_qty <= p.min_stock).length;
    if (lowCount > 0) {
      headerLowPill.textContent = `⚠️ ${lowCount} stock bas`;
      headerLowPill.classList.remove('hidden');
    } else {
      headerLowPill.classList.add('hidden');
    }

    headerSyncPill.dataset.status = sync.status;
    const labelMap = {
      local: 'Local',
      syncing: 'Synchro...',
      synced: 'Synchronisé',
      offline: 'Hors-ligne',
      auth_required: '🔐 Connexion',
      error: 'Erreur synchro',
    };
    headerSyncText.textContent = labelMap[sync.status] || 'Local';

    const shoppingTotal = state.shoppingItems.length;
    if (shoppingTotal > 0) {
      navShoppingBadge.textContent = String(shoppingTotal);
      navShoppingBadge.classList.remove('hidden');
    } else {
      navShoppingBadge.classList.add('hidden');
    }

    document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === ui.tab);
    });
  }

  function renderThumb(item, catMeta) {
    if (item.image_url) {
      return `<div class="item-thumb"><img src="${escapeHtml(item.image_url)}" alt="" loading="lazy" /></div>`;
    }
    return `<div class="item-thumb" style="background:${escapeHtml(catMeta.bg)}">${escapeHtml(catMeta.emoji)}</div>`;
  }

  // --- Stock View (A2, A5, A7) ---

  function getUrgencySortKey(p, showExpiry) {
    if (p.stock_qty <= 0) {
      return { tier: 5, sub: 0 };
    }
    const exp = showExpiry && p.expiry_date ? getExpiryStatus(p.expiry_date) : null;
    if (exp && exp.state === 'expired') {
      return { tier: 0, sub: exp.daysLeft };
    }
    if (exp && exp.state === 'soon') {
      return { tier: 1, sub: exp.daysLeft };
    }
    if (p.is_opened) {
      const ts = p.opened_at ? Date.parse(p.opened_at) || 0 : 0;
      return { tier: 2, sub: ts };
    }
    if (exp) {
      return { tier: 3, sub: exp.daysLeft };
    }
    return { tier: 4, sub: 0 };
  }

  function getFilteredStockProducts(state) {
    const showExpiry = Boolean(state.settings.showExpiryDates);
    const query = normalizeText(ui.stockSearch);

    return state.products
      .filter((p) => {
        if (ui.stockStatusFilter === 'in_stock' && p.stock_qty <= 0) return false;
        if (ui.stockStatusFilter === 'empty' && p.stock_qty > 0) return false;
        if (ui.stockStatusFilter === 'low' && p.stock_qty > p.min_stock) return false;
        if (ui.stockStatusFilter === 'opened' && (!p.is_opened || p.stock_qty <= 0)) return false;
        if (ui.stockStatusFilter === 'expiring') {
          if (p.stock_qty <= 0) return false;
          const exp = getExpiryStatus(p.expiry_date);
          if (!exp || (exp.state !== 'expired' && exp.state !== 'soon')) return false;
        }
        if (ui.stockLocationFilter !== 'all' && (p.location || '') !== ui.stockLocationFilter) {
          return false;
        }
        if (ui.stockCategoryFilter !== 'all' && p.category !== ui.stockCategoryFilter) {
          return false;
        }
        if (query) {
          const hay = normalizeText(`${p.name} ${p.brand} ${p.category} ${p.location || ''} ${p.barcode || ''}`);
          if (!hay.includes(query)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (ui.stockSort === 'alpha') {
          return a.name.localeCompare(b.name, 'fr');
        }
        if (ui.stockSort === 'low') {
          const aLow = a.stock_qty <= a.min_stock ? (a.stock_qty === 0 ? 0 : 1) : 2;
          const bLow = b.stock_qty <= b.min_stock ? (b.stock_qty === 0 ? 0 : 1) : 2;
          if (aLow !== bLow) return aLow - bLow;
          return a.name.localeCompare(b.name, 'fr');
        }
        // Default: 'urgency' (DLC expired/soon -> opened -> future DLC -> in stock -> empty at bottom)
        const ka = getUrgencySortKey(a, showExpiry);
        const kb = getUrgencySortKey(b, showExpiry);
        if (ka.tier !== kb.tier) return ka.tier - kb.tier;
        if (ka.sub !== kb.sub) return ka.sub - kb.sub;
        return a.name.localeCompare(b.name, 'fr');
      });
  }

  function buildStockCardsHtml(state) {
    const showExpiry = Boolean(state.settings.showExpiryDates);
    const filtered = getFilteredStockProducts(state);

    if (filtered.length === 0) {
      return `<div class="empty-state">
            <div class="empty-state-icon">📦</div>
            <p>${
              state.products.length === 0
                ? 'Ton stock est vide pour le moment. Scanne un premier produit ou ajoute des articles manuellement.'
                : 'Aucun produit ne correspond à tes filtres.'
            }</p>
            ${
              state.products.length === 0
                ? `<div class="btn-row-wrap">
                    <button class="btn btn-primary" data-action="open-scan-add" type="button">📷 Scanner un produit</button>
                    <button class="btn btn-secondary" data-action="load-demo" type="button">Charger des exemples</button>
                  </div>`
                : `<button class="btn btn-secondary btn-sm" data-action="reset-stock-filters" type="button">Réinitialiser les filtres</button>`
            }
          </div>`;
    }

    return `<div class="card-list">${filtered
      .map((p) => {
        const cat = getCategoryMeta(p.category);
        const loc = getLocationMeta(p.location);
        const isLow = p.stock_qty <= p.min_stock;
        const isEmpty = p.stock_qty === 0;
        const cardCls = isEmpty ? 'is-empty' : isLow ? 'is-low' : '';
        const openedSince = p.is_opened && p.opened_at ? formatDaysSince(p.opened_at) : '';
        const inShop = Boolean(findShoppingItemMatch({ product_id: p.id, barcode: p.barcode, name: p.name }));

        return `
        <article class="item-card ${cardCls}">
          ${renderThumb(p, cat)}
          <button class="item-info" data-action="edit-product" data-id="${escapeHtml(p.id)}" type="button">
            <span class="item-name">${escapeHtml(p.name)}</span>
            <span class="item-meta">
              ${p.brand ? `<span>${escapeHtml(p.brand)}</span>` : ''}
              <span class="cat-badge" style="background:${escapeHtml(cat.bg)};color:${escapeHtml(
                cat.color
              )}">${escapeHtml(cat.emoji)} ${escapeHtml(cat.label)}</span>
              ${
                loc
                  ? `<span class="location-pill">${escapeHtml(loc.emoji)} ${escapeHtml(loc.label)}</span>`
                  : ''
              }
              ${
                isEmpty
                  ? `<span class="stock-badge empty">Épuisé</span>`
                  : isLow
                    ? `<span class="stock-badge low">Stock bas (seuil ${p.min_stock})</span>`
                    : ''
              }
              ${
                showExpiry && p.expiry_date && p.stock_qty > 0
                  ? (() => {
                      const exp = getExpiryStatus(p.expiry_date);
                      if (!exp) return '';
                      const cls = exp.state === 'expired' ? 'expired' : exp.state === 'soon' ? 'soon' : 'expiry';
                      const extraLots =
                        Array.isArray(p.expiry_lots) && p.expiry_lots.length > 1
                          ? ` (+${p.expiry_lots.length - 1} lot${p.expiry_lots.length > 2 ? 's' : ''})`
                          : '';
                      return `<span class="stock-badge ${cls}">${escapeHtml(exp.label + extraLots)}</span>`;
                    })()
                  : ''
              }
              ${
                p.lookup_pending
                  ? `<span class="lookup-status-badge status-muted">⏳ Enrichissement en attente</span>`
                  : ''
              }
            </span>
          </button>
          <div class="cart-item-actions">
            <div class="cart-item-top-actions">
              ${
                p.stock_qty > 0
                  ? `<button class="opened-pill-btn ${p.is_opened ? 'active' : ''}" data-action="toggle-opened" data-id="${escapeHtml(
                      p.id
                    )}" type="button" aria-pressed="${p.is_opened ? 'true' : 'false'}" title="${
                      p.is_opened ? 'Marquer fermé' : 'Marquer entamé'
                    }">✂️ ${p.is_opened ? (openedSince ? `Entamé · ${escapeHtml(openedSince)}` : 'Entamé') : 'Ouvrir'}</button>`
                  : ''
              }
              <div class="stepper">
                <button class="step-btn" data-action="stock-minus" data-id="${escapeHtml(
                  p.id
                )}" type="button" aria-label="Retirer 1 à ${escapeHtml(p.name)}">−</button>
                <span class="step-val">${p.stock_qty}</span>
                <button class="step-btn" data-action="stock-plus" data-id="${escapeHtml(
                  p.id
                )}" type="button" aria-label="Ajouter 1 à ${escapeHtml(p.name)}">+</button>
              </div>
            </div>
            <div class="cart-item-top-actions">
              <button class="chip-btn ${inShop ? 'active' : ''}" data-action="add-prod-to-shop" data-id="${escapeHtml(
                p.id
              )}" type="button" aria-label="Ajouter ${escapeHtml(p.name)} aux courses">${
                inShop ? '✓ Aux courses' : '+ Courses'
              }</button>
            </div>
          </div>
        </article>`;
      })
      .join('')}</div>`;
  }

  function updateStockCardsOnly() {
    const container = document.getElementById('stock-cards-container');
    if (container) {
      container.innerHTML = buildStockCardsHtml(getState());
    }
    const clearBtn = document.getElementById('stock-search-clear');
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !ui.stockSearch);
    }
  }

  function renderStockView() {
    const state = getState();
    const showExpiry = Boolean(state.settings.showExpiryDates);
    const totalPieces = state.products.reduce((acc, p) => acc + p.stock_qty, 0);
    const inStockCount = state.products.filter((p) => p.stock_qty > 0).length;
    const emptyCount = state.products.filter((p) => p.stock_qty === 0).length;
    const lowCount = state.products.filter((p) => p.stock_qty <= p.min_stock).length;
    const openedCount = state.products.filter((p) => p.is_opened && p.stock_qty > 0).length;
    const cartCount = state.shoppingItems.filter((s) => s.status === 'in_cart').length;
    const expiringCount = showExpiry
      ? state.products.filter((p) => {
          if (p.stock_qty <= 0) return false;
          const exp = getExpiryStatus(p.expiry_date);
          return exp && (exp.state === 'expired' || exp.state === 'soon');
        }).length
      : 0;

    const statusChips = [
      `<button class="chip-btn ${ui.stockStatusFilter === 'all' ? 'active' : ''}" data-stock-status="all" type="button">Tous (${state.products.length})</button>`,
      `<button class="chip-btn ${ui.stockStatusFilter === 'in_stock' ? 'active' : ''}" data-stock-status="in_stock" type="button">En stock (${inStockCount})</button>`,
      `<button class="chip-btn ${ui.stockStatusFilter === 'empty' ? 'active' : ''}" data-stock-status="empty" type="button">Épuisés (${emptyCount})</button>`,
      `<button class="chip-btn ${ui.stockStatusFilter === 'low' ? 'active' : ''}" data-stock-status="low" type="button">⚠️ Stock bas (${lowCount})</button>`,
      `<button class="chip-btn ${ui.stockStatusFilter === 'opened' ? 'active' : ''}" data-stock-status="opened" type="button">✂️ Entamés (${openedCount})</button>`,
      ...(showExpiry
        ? [
            `<button class="chip-btn ${ui.stockStatusFilter === 'expiring' ? 'active' : ''}" data-stock-status="expiring" type="button">⏰ DLC proche (${expiringCount})</button>`,
          ]
        : []),
    ].join('');

    const usedLocations = STORAGE_LOCATIONS.filter(
      (loc) => loc.id && state.products.some((p) => p.location === loc.id)
    );
    const locationFilterHtml =
      usedLocations.length > 0
        ? `<div class="filter-scroll" data-scroll-key="stock-location">
            <button class="chip-btn ${ui.stockLocationFilter === 'all' ? 'active' : ''}" data-stock-location="all" type="button">📍 Tous lieux</button>
            ${usedLocations
              .map(
                (loc) =>
                  `<button class="chip-btn ${ui.stockLocationFilter === loc.id ? 'active' : ''}" data-stock-location="${escapeHtml(
                    loc.id
                  )}" type="button">${escapeHtml(loc.emoji)} ${escapeHtml(loc.label)}</button>`
              )
              .join('')}
          </div>`
        : '';

    const categoryChips = [
      `<button class="chip-btn ${ui.stockCategoryFilter === 'all' ? 'active' : ''}" data-stock-cat="all" type="button">Toutes catégories</button>`,
      ...CATEGORIES.map(
        (c) =>
          `<button class="chip-btn ${ui.stockCategoryFilter === c.id ? 'active' : ''}" data-stock-cat="${escapeHtml(
            c.id
          )}" type="button">${escapeHtml(c.emoji)} ${escapeHtml(c.label)}</button>`
      ),
    ].join('');

    const cardsHtml = buildStockCardsHtml(state);

    mainEl.innerHTML = `
      <section class="summary-strip">
        <button class="summary-card" data-stock-status="all" type="button">
          <strong>${totalPieces}</strong>
          <span>Pièces en stock</span>
        </button>
        <button class="summary-card accent-amber" data-stock-status="low" type="button">
          <strong>${lowCount}</strong>
          <span>En stock bas</span>
        </button>
        <button class="summary-card accent-teal" data-action="goto-cart" type="button">
          <strong>${cartCount}</strong>
          <span>À ranger (caddie)</span>
        </button>
      </section>

      ${
        showExpiry && expiringCount > 0
          ? `<div class="banner banner-danger">
              <span>⏰ <strong>${expiringCount}</strong> produit(s) périmé(s) ou à consommer sous 3 jours.</span>
              <button class="btn btn-secondary btn-sm" data-stock-status="expiring" type="button">Voir</button>
            </div>`
          : ''
      }

      <div class="stock-toolbar-row">
        <select id="stock-sort" class="sort-select" aria-label="Trier le stock">
          <option value="urgency" ${ui.stockSort === 'urgency' ? 'selected' : ''}>⏰ Urgence DLC / Entamés</option>
          <option value="low" ${ui.stockSort === 'low' ? 'selected' : ''}>⚠️ Stock bas d'abord</option>
          <option value="alpha" ${ui.stockSort === 'alpha' ? 'selected' : ''}>🔤 A – Z</option>
        </select>
        <button class="btn btn-primary btn-sm" data-action="new-product" type="button">+ Produit</button>
      </div>

      <div class="search-box">
        <input id="stock-search" type="search" placeholder="Rechercher un produit, une marque, un code..." value="${escapeHtml(
          ui.stockSearch
        )}" />
        <button id="stock-search-clear" class="search-clear ${ui.stockSearch ? '' : 'hidden'}" data-action="stock-search-clear" type="button" aria-label="Effacer">✕</button>
      </div>

      <div class="filter-scroll" data-scroll-key="stock-status">${statusChips}</div>
      ${locationFilterHtml}
      <div class="filter-scroll" data-scroll-key="stock-cat">${categoryChips}</div>

      <div id="stock-cards-container">${cardsHtml}</div>
    `;
  }

  // --- Shopping View (A2, A4, A5, A6) ---

  function buildQuickShopSuggestionsHtml(query) {
    const norm = normalizeText(query);
    if (!norm || norm.length < 1) return '';
    const state = getState();
    const matches = state.products
      .filter((p) => {
        const hay = normalizeText(`${p.name} ${p.brand} ${p.category}`);
        return hay.includes(norm);
      })
      .sort((a, b) => {
        const aStarts = normalizeText(a.name).startsWith(norm) ? 0 : 1;
        const bStarts = normalizeText(b.name).startsWith(norm) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.name.localeCompare(b.name, 'fr');
      })
      .slice(0, 6);

    if (matches.length === 0) return '';
    return matches
      .map((p) => {
        const cat = getCategoryMeta(p.category);
        return `<button class="autocomplete-item" type="button" role="option" data-action="pick-shop-suggestion" data-id="${escapeHtml(
          p.id
        )}">
          <span>${escapeHtml(cat.emoji)} ${escapeHtml(p.name)}${
            p.brand ? ` <small class="muted-text">(${escapeHtml(p.brand)})</small>` : ''
          }</span>
          <span class="location-pill">Maison : ${p.stock_qty}</span>
        </button>`;
      })
      .join('');
  }

  function updateQuickShopSuggestions(query) {
    const listEl = document.getElementById('quick-shop-suggestions');
    if (!listEl) return;
    const html = buildQuickShopSuggestionsHtml(query);
    if (html) {
      listEl.innerHTML = html;
      listEl.classList.remove('hidden');
    } else {
      listEl.innerHTML = '';
      listEl.classList.add('hidden');
    }
  }

  function hideQuickShopSuggestions() {
    const listEl = document.getElementById('quick-shop-suggestions');
    if (listEl) listEl.classList.add('hidden');
  }

  function buildShareShoppingText() {
    const state = getState();
    const allItems = state.shoppingItems
      .slice()
      .sort((a, b) => {
        const r = aisleRank(a.category) - aisleRank(b.category);
        return r !== 0 ? r : a.name.localeCompare(b.name, 'fr');
      });
    if (allItems.length === 0) return '';

    const grouped = new Map();
    for (const item of allItems) {
      const cat = item.category || 'Autres';
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat).push(item);
    }

    const lines = ['🛒 Liste de courses'];
    for (const [catId, items] of grouped.entries()) {
      const cat = getCategoryMeta(catId);
      lines.push('');
      lines.push(`${cat.emoji} ${cat.label}`);
      for (const item of items) {
        const mark = item.status === 'in_cart' ? '☑' : '☐';
        const qtyStr = item.qty > 1 ? ` ×${item.qty}` : '';
        lines.push(`${mark} ${item.name}${qtyStr}`);
      }
    }
    return lines.join('\n');
  }

  function renderShoppingView() {
    const state = getState();
    const showExpiry = Boolean(state.settings.showExpiryDates);
    const wakeEnabled = Boolean(state.settings.wakeLockEnabled);

    const todoItems = state.shoppingItems
      .filter((s) => s.status === 'todo')
      .sort((a, b) => {
        const r = aisleRank(a.category) - aisleRank(b.category);
        return r !== 0 ? r : a.name.localeCompare(b.name, 'fr');
      });
    const cartItems = state.shoppingItems
      .filter((s) => s.status === 'in_cart')
      .sort((a, b) => {
        const r = aisleRank(a.category) - aisleRank(b.category);
        return r !== 0 ? r : a.name.localeCompare(b.name, 'fr');
      });

    const totalItems = todoItems.length + cartItems.length;
    const progressPct = totalItems > 0 ? Math.round((cartItems.length / totalItems) * 100) : 0;

    const missingLowProducts = state.products.filter(
      (p) =>
        p.stock_qty <= p.min_stock &&
        !findShoppingItemMatch({ product_id: p.id, barcode: p.barcode, name: p.name })
    );

    const wakePillHtml = `<button class="wakelock-pill" data-action="toggle-wakelock" type="button" aria-pressed="${
      wakeEnabled ? 'true' : 'false'
    }">${wakeEnabled ? (wakeLockActive ? '☀️ Écran actif' : '☀️ Écran actif (auto)') : '🌙 Veille normale'}</button>`;

    const progressOrTopBarHtml =
      totalItems > 0
        ? `<div class="shop-progress-wrap">
            <div class="shop-progress-head">
              <span>🛒 ${cartItems.length} / ${totalItems} dans le caddie</span>
              <div class="cart-item-top-actions">
                ${wakePillHtml}
                <button class="chip-btn" data-action="share-shopping-list" type="button" aria-label="Partager ou copier la liste de courses">📤 Partager</button>
              </div>
            </div>
            <div class="shop-progress-track" role="progressbar" aria-valuenow="${progressPct}" aria-valuemin="0" aria-valuemax="100">
              <div class="shop-progress-fill" style="width:${progressPct}%"></div>
            </div>
          </div>`
        : `<div class="stock-toolbar-row">
            ${wakePillHtml}
            <span class="muted-text">Utilise 📷 Scanner en bas pour remplir ton caddie</span>
          </div>`;

    const switcherHtml = `
      <div class="segmented" role="tablist">
        <button class="seg-btn ${ui.shoppingSubTab === 'todo' ? 'active' : ''}" data-shop-subtab="todo" role="tab" aria-selected="${
          ui.shoppingSubTab === 'todo' ? 'true' : 'false'
        }" type="button">
          📝 À acheter <span class="seg-count">${todoItems.length}</span>
        </button>
        <button class="seg-btn ${ui.shoppingSubTab === 'in_cart' ? 'active' : ''}" data-shop-subtab="in_cart" role="tab" aria-selected="${
          ui.shoppingSubTab === 'in_cart' ? 'true' : 'false'
        }" type="button">
          🛒 Mon Caddie <span class="seg-count">${cartItems.length}</span>
        </button>
      </div>
    `;

    if (ui.shoppingSubTab === 'todo') {
      const lowBanner =
        missingLowProducts.length > 0
          ? `<div class="banner">
              <span>⚠️ <strong>${missingLowProducts.length}</strong> produit(s) en stock bas pas encore sur ta liste.</span>
              <button class="btn btn-secondary btn-sm" data-action="add-low-to-list" type="button">Tout ajouter</button>
            </div>`
          : '';

      // Smart restock panel (A6)
      const suggestions = typeof getSmartRestockSuggestions === 'function' ? getSmartRestockSuggestions() : null;
      const predictive = suggestions && Array.isArray(suggestions.predictive) ? suggestions.predictive : [];
      const habituals = suggestions && Array.isArray(suggestions.habituals) ? suggestions.habituals : [];
      const predictiveIds = new Set(predictive.map((x) => x.product.id));
      const filteredHabituals = habituals.filter((x) => !predictiveIds.has(x.product.id));

      const smartPanelHtml =
        predictive.length > 0 || filteredHabituals.length > 0
          ? `<section class="smart-panel" aria-label="Suggestions de courses">
              ${
                predictive.length > 0
                  ? `<div>
                      <div class="item-meta"><strong>🔮 À racheter bientôt</strong></div>
                      <div class="smart-chip-list">
                        ${predictive
                          .map(
                            ({ product, avgDays }) =>
                              `<button class="smart-chip" data-action="add-smart-product" data-id="${escapeHtml(
                                product.id
                              )}" type="button">+ ${escapeHtml(product.name)} <small>(~${avgDays}j)</small></button>`
                          )
                          .join('')}
                      </div>
                    </div>`
                  : ''
              }
              ${
                filteredHabituals.length > 0
                  ? `<div>
                      <div class="item-meta"><strong>⭐ Mes habituels</strong></div>
                      <div class="smart-chip-list">
                        ${filteredHabituals
                          .map(
                            ({ product }) =>
                              `<button class="smart-chip" data-action="add-smart-product" data-id="${escapeHtml(
                                product.id
                              )}" type="button">+ ${escapeHtml(product.name)}</button>`
                          )
                          .join('')}
                      </div>
                    </div>`
                  : ''
              }
            </section>`
          : '';

      let todoListHtml = '';
      if (todoItems.length === 0) {
        todoListHtml = `<div class="empty-state">
              <div class="empty-state-icon">📝</div>
              <p>Ta liste de courses est vide. Ajoute un article ci-dessus ou scanne directement en magasin via le bouton central.</p>
            </div>`;
      } else {
        const grouped = new Map();
        for (const item of todoItems) {
          const key = item.category || 'Autres';
          if (!grouped.has(key)) grouped.set(key, []);
          grouped.get(key).push(item);
        }
        const sectionsHtml = Array.from(grouped.entries())
          .map(([catId, items]) => {
            const cat = getCategoryMeta(catId);
            const cards = items
              .map((item) => {
                const linkedProduct = findLinkedProductForShoppingItem(item);
                return `
                <article class="item-card item-card-clickable">
                  ${renderThumb(item, cat)}
                  <button class="item-info item-info-tap" data-action="move-to-cart" data-id="${escapeHtml(
                    item.id
                  )}" type="button" title="Mettre dans Mon Caddie (1 tap)">
                    <span class="item-name">${escapeHtml(item.name)}</span>
                    <span class="item-meta">
                      ${item.brand ? `<span>${escapeHtml(item.brand)}</span>` : ''}
                      ${
                        linkedProduct
                          ? `<span class="location-pill">Maison : ${linkedProduct.stock_qty}</span>`
                          : ''
                      }
                      <span>Tap → caddie</span>
                    </span>
                  </button>
                  <div class="stepper">
                    <button class="step-btn" data-action="shop-minus" data-id="${escapeHtml(
                      item.id
                    )}" type="button" aria-label="Diminuer la quantité de ${escapeHtml(item.name)}">−</button>
                    <span class="step-val">${item.qty}</span>
                    <button class="step-btn" data-action="shop-plus" data-id="${escapeHtml(
                      item.id
                    )}" type="button" aria-label="Augmenter la quantité de ${escapeHtml(item.name)}">+</button>
                  </div>
                  <button class="icon-btn" data-action="delete-shop" data-id="${escapeHtml(
                    item.id
                  )}" type="button" aria-label="Supprimer ${escapeHtml(item.name)}">🗑️</button>
                </article>`;
              })
              .join('');
            return `
              <div class="aisle-group-header">
                <span>${escapeHtml(cat.emoji)} ${escapeHtml(cat.label)}</span>
                <span>${items.length}</span>
              </div>
              <div class="card-list">${cards}</div>`;
          })
          .join('');
        todoListHtml = sectionsHtml;
      }

      mainEl.innerHTML = `
        ${switcherHtml}
        ${progressOrTopBarHtml}
        ${lowBanner}
        <form id="quick-shop-form" class="quick-add-card" autocomplete="off">
          <div class="quick-add-row">
            <div class="autocomplete-wrap">
              <input id="quick-shop-name" type="text" required placeholder="Ajouter un article (ex: Tomates, Lait...)" aria-autocomplete="list" aria-controls="quick-shop-suggestions" />
              <div id="quick-shop-suggestions" class="autocomplete-list hidden" role="listbox"></div>
            </div>
            <input id="quick-shop-qty" type="number" min="1" step="1" value="1" aria-label="Quantité" />
          </div>
          <div class="quick-add-row2">
            <select id="quick-shop-cat" aria-label="Catégorie">${renderCategoryOptions('Épicerie')}</select>
            <button class="btn btn-primary btn-sm" type="submit">+ À la liste</button>
          </div>
        </form>
        ${smartPanelHtml}
        ${todoListHtml}
      `;
      return;
    }

    // Sub-tab: Mon Caddie / Retour Maison
    const totalPieces = cartItems.reduce((sum, item) => sum + item.qty, 0);

    const cartListHtml =
      cartItems.length === 0
        ? `<div class="empty-state">
            <div class="empty-state-icon">🛒</div>
            <p>Ton caddie est vide. Pendant tes courses, coche tes articles ou scanne-les avec le bouton central, puis valide en rentrant à la maison.</p>
          </div>`
        : `<div class="card-list">${cartItems
            .map((item) => {
              const cat = getCategoryMeta(item.category);
              const linkedProduct = findLinkedProductForShoppingItem(item);
              const packSize =
                linkedProduct && linkedProduct.pack_size > 1
                  ? linkedProduct.pack_size
                  : item.pack_size > 1
                    ? item.pack_size
                    : 0;

              const d3 = addDaysIso(3);
              const d7 = addDaysIso(7);
              const d15 = addDaysIso(15);
              const d30 = addDaysIso(30);

              const dlcRowHtml = showExpiry
                ? `<div class="cart-dlc-row">
                    <span class="muted-text">DLC :</span>
                    <button class="cart-dlc-pill ${item.expiry_date === d3 ? 'active' : ''}" data-action="cart-set-dlc" data-id="${escapeHtml(
                      item.id
                    )}" data-days="3" type="button">+3j</button>
                    <button class="cart-dlc-pill ${item.expiry_date === d7 ? 'active' : ''}" data-action="cart-set-dlc" data-id="${escapeHtml(
                      item.id
                    )}" data-days="7" type="button">+7j</button>
                    <button class="cart-dlc-pill ${item.expiry_date === d15 ? 'active' : ''}" data-action="cart-set-dlc" data-id="${escapeHtml(
                      item.id
                    )}" data-days="15" type="button">+15j</button>
                    <button class="cart-dlc-pill ${item.expiry_date === d30 ? 'active' : ''}" data-action="cart-set-dlc" data-id="${escapeHtml(
                      item.id
                    )}" data-days="30" type="button">+1m</button>
                    <input class="cart-dlc-pill ${item.expiry_date ? 'active' : ''}" type="date" data-action="cart-dlc-input" data-id="${escapeHtml(
                      item.id
                    )}" value="${escapeHtml(item.expiry_date || '')}" aria-label="Date de péremption pour ${escapeHtml(
                      item.name
                    )}" />
                    ${
                      item.expiry_date
                        ? `<button class="cart-dlc-pill" data-action="cart-set-dlc" data-id="${escapeHtml(
                            item.id
                          )}" data-days="clear" type="button" aria-label="Effacer la date">✕</button>`
                        : ''
                    }
                  </div>`
                : '';

              return `
              <article class="item-card">
                ${renderThumb(item, cat)}
                <div class="item-info">
                  <span class="item-name">${escapeHtml(item.name)}</span>
                  <span class="item-meta">
                    ${item.brand ? `<span>${escapeHtml(item.brand)}</span>` : ''}
                    <span class="cat-badge" style="background:${escapeHtml(cat.bg)};color:${escapeHtml(
                      cat.color
                    )}">${escapeHtml(cat.emoji)} ${escapeHtml(cat.label)}</span>
                    ${
                      linkedProduct
                        ? `<span class="location-pill">Maison : ${linkedProduct.stock_qty}</span>`
                        : ''
                    }
                    ${
                      showExpiry && item.expiry_date
                        ? `<span class="stock-badge expiry">📅 ${escapeHtml(formatShortDate(item.expiry_date))}</span>`
                        : ''
                    }
                  </span>
                </div>
                <div class="cart-item-actions">
                  <div class="cart-item-top-actions">
                    <div class="stepper">
                      <button class="step-btn" data-action="shop-minus" data-id="${escapeHtml(
                        item.id
                      )}" type="button" aria-label="Diminuer la quantité de ${escapeHtml(item.name)}">−</button>
                      <input class="step-input" type="number" min="1" step="1" value="${item.qty}" data-action="cart-qty-input" data-id="${escapeHtml(
                        item.id
                      )}" aria-label="Nombre de pièces pour ${escapeHtml(item.name)}" />
                      <button class="step-btn" data-action="shop-plus" data-id="${escapeHtml(
                        item.id
                      )}" type="button" aria-label="Augmenter la quantité de ${escapeHtml(item.name)}">+</button>
                    </div>
                    <button class="icon-btn" data-action="delete-shop" data-id="${escapeHtml(
                      item.id
                    )}" type="button" aria-label="Retirer ${escapeHtml(item.name)} du caddie">✕</button>
                  </div>
                  <div class="cart-item-top-actions">
                    <button class="btn btn-secondary btn-sm" data-action="move-to-todo" data-id="${escapeHtml(
                      item.id
                    )}" type="button" title="Remettre sur la liste">↩ Liste</button>
                    ${
                      packSize
                        ? `<button class="chip-btn" data-action="cart-set-pack" data-id="${escapeHtml(
                            item.id
                          )}" data-pack="${packSize}" type="button">Pack ×${packSize}</button>`
                        : ''
                    }
                    <button class="btn btn-success btn-sm" data-action="validate-cart-item" data-id="${escapeHtml(
                      item.id
                    )}" type="button">✓ En stock</button>
                  </div>
                </div>
                ${dlcRowHtml}
              </article>`;
            })
            .join('')}</div>`;

    const validateAllSticky =
      cartItems.length > 0
        ? `<div class="sticky-validate-bar">
            <button class="btn btn-success btn-block" data-action="validate-all-cart" type="button">
              ✓ Tout valider en stock (${cartItems.length} article${cartItems.length > 1 ? 's' : ''} / ${totalPieces} pièce${
                totalPieces > 1 ? 's' : ''
              })
            </button>
          </div>`
        : '';

    mainEl.innerHTML = `
      ${switcherHtml}
      ${progressOrTopBarHtml}
      ${cartListHtml}
      ${validateAllSticky}
    `;
  }

  // --- History View (A7) ---

  function getFilteredHistoryMovements(state) {
    const query = normalizeText(ui.historySearch);
    return state.movements.filter((m) => {
      if (ui.historyFilter === 'in' && m.delta <= 0) return false;
      if (ui.historyFilter === 'out' && m.delta >= 0) return false;
      if (ui.historyFilter === 'cart' && m.reason !== 'purchase' && m.reason !== 'cart_validate') return false;
      if (query) {
        const hay = normalizeText(`${m.product_name || ''} ${m.reason || ''}`);
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  function buildHistoryListHtml(state) {
    const reasonLabel = {
      purchase: 'Achat validé',
      cart_validate: 'Validation caddie',
      scan_consume: 'Consommé (scan)',
      manual: 'Ajustement',
      initial: 'Stock initial',
    };
    const filtered = getFilteredHistoryMovements(state);

    if (filtered.length === 0) {
      return `<div class="empty-state">
            <div class="empty-state-icon">🕘</div>
            <p>${
              state.movements.length === 0
                ? 'Aucun mouvement de stock enregistré pour le moment.'
                : 'Aucun mouvement ne correspond à ton filtre.'
            }</p>
          </div>`;
    }

    return `<div class="card-list">${filtered
      .slice(0, 80)
      .map((m) => {
        const isPos = m.delta > 0;
        const linked = m.product_id ? findProductById(m.product_id) : null;
        const inner = `
          <div>
            <div class="item-name">${escapeHtml(m.product_name)}</div>
            <div class="item-meta">
              <span>${escapeHtml(reasonLabel[m.reason] || m.reason)}</span>
              <span>•</span>
              <span>${escapeHtml(formatRelativeDate(m.created_at))}</span>
              ${linked ? '<span>• Fiche →</span>' : ''}
            </div>
          </div>
          <span class="delta-badge ${isPos ? 'pos' : 'neg'}">${isPos ? `+${m.delta}` : m.delta}</span>`;

        if (linked) {
          return `<button type="button" class="history-row history-row-clickable" data-action="edit-product" data-id="${escapeHtml(
            linked.id
          )}">${inner}</button>`;
        }
        return `<div class="history-row">${inner}</div>`;
      })
      .join('')}</div>`;
  }

  function updateHistoryListOnly() {
    const container = document.getElementById('history-list-container');
    if (container) {
      container.innerHTML = buildHistoryListHtml(getState());
    }
    const clearBtn = document.getElementById('history-search-clear');
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !ui.historySearch);
    }
  }

  function renderHistoryView() {
    const state = getState();
    const now = Date.now();
    const weekAgo = now - 7 * 86400000;
    const monthAgo = now - 30 * 86400000;

    let in7d = 0;
    let out7d = 0;
    let count30d = 0;
    for (const m of state.movements) {
      const ts = Date.parse(m.created_at) || 0;
      if (ts >= monthAgo) count30d += 1;
      if (ts >= weekAgo) {
        if (m.delta > 0) in7d += m.delta;
        else if (m.delta < 0) out7d += Math.abs(m.delta);
      }
    }

    mainEl.innerHTML = `
      <div class="history-stats-row">
        <div class="summary-card accent-teal">
          <strong>+${in7d}</strong>
          <span>Entrées (7 j)</span>
        </div>
        <div class="summary-card accent-amber">
          <strong>−${out7d}</strong>
          <span>Sorties (7 j)</span>
        </div>
        <div class="summary-card">
          <strong>${count30d}</strong>
          <span>Mouvements (30 j)</span>
        </div>
      </div>

      <div class="search-box">
        <input id="history-search" type="search" placeholder="Filtrer l'historique par nom..." value="${escapeHtml(
          ui.historySearch
        )}" />
        <button id="history-search-clear" class="search-clear ${ui.historySearch ? '' : 'hidden'}" data-action="history-search-clear" type="button" aria-label="Effacer">✕</button>
      </div>

      <div class="history-filters" data-scroll-key="history-filters">
        <button class="chip-btn ${ui.historyFilter === 'all' ? 'active' : ''}" data-history-filter="all" type="button">Tous</button>
        <button class="chip-btn ${ui.historyFilter === 'in' ? 'active' : ''}" data-history-filter="in" type="button">📥 Entrées</button>
        <button class="chip-btn ${ui.historyFilter === 'out' ? 'active' : ''}" data-history-filter="out" type="button">🍽️ Sorties</button>
        <button class="chip-btn ${ui.historyFilter === 'cart' ? 'active' : ''}" data-history-filter="cart" type="button">🛒 Courses</button>
      </div>

      <div id="history-list-container">${buildHistoryListHtml(state)}</div>
    `;
  }

  // --- Settings View (A3, A7, C4) ---

  function renderSettingsView() {
    const state = getState();
    const cfg = getSupabaseConfig();
    const sync = getSyncState();
    const auth = getAuthState();
    const currentTheme = state.settings.theme || 'auto';
    const orderedAisles = getOrderedAisles();
    const pendingLookupCount = state.products.filter((p) => p.lookup_pending && p.barcode).length;

    const authSectionHtml = cfg
      ? `<section class="section-card">
          <h2>🔐 Compte foyer (Sécurité Supabase)</h2>
          ${
            auth.user
              ? `<p class="muted-text">Connecté en tant que <strong>${escapeHtml(auth.user.email || 'Utilisateur')}</strong>.</p>
                 <div class="btn-row-wrap">
                   <button class="btn btn-secondary" data-action="auth-signout-keep" type="button">Se déconnecter (garder local)</button>
                   <button class="btn btn-danger-outline" data-action="auth-signout-clear" type="button">Déconnecter &amp; effacer local</button>
                 </div>`
              : `<p class="muted-text">Connecte-toi (ou crée un compte foyer) pour sécuriser l'accès à ton stock sur Supabase.</p>
                 <form id="settings-auth-form" class="modal-form">
                   <div class="field-row">
                     <label class="field">
                       <span>Email</span>
                       <input id="settings-auth-email" type="email" required autocomplete="email" placeholder="exemple@email.com" />
                     </label>
                     <label class="field">
                       <span>Mot de passe</span>
                       <input id="settings-auth-password" type="password" required autocomplete="current-password" minlength="6" placeholder="6+ caractères" />
                     </label>
                   </div>
                   <div class="btn-row-wrap">
                     <button class="btn btn-primary" type="submit">Se connecter</button>
                     <button class="btn btn-secondary" data-action="settings-signup" type="button">Créer un compte</button>
                   </div>
                 </form>`
          }
        </section>`
      : '';

    const schemaWarningHtml = sync.schemaWarning
      ? `<div class="banner">
          <span>⚠️ Exécute le fichier <code>supabase/schema.sql</code> mis à jour dans SQL Editor pour synchroniser tous les nouveaux champs (emplacement, seuil cible, DLC caddie).</span>
        </div>`
      : '';

    const aisleOrderRowsHtml = orderedAisles
      .map((catId, idx) => {
        const cat = getCategoryMeta(catId);
        return `<div class="aisle-order-row">
          <span>${escapeHtml(cat.emoji)} <strong>${escapeHtml(cat.label)}</strong></span>
          <div class="cart-item-top-actions">
            <button class="btn btn-secondary btn-sm" data-action="aisle-up" data-idx="${idx}" type="button" ${
              idx === 0 ? 'disabled' : ''
            } aria-label="Monter ${escapeHtml(cat.label)}">↑</button>
            <button class="btn btn-secondary btn-sm" data-action="aisle-down" data-idx="${idx}" type="button" ${
              idx === orderedAisles.length - 1 ? 'disabled' : ''
            } aria-label="Descendre ${escapeHtml(cat.label)}">↓</button>
          </div>
        </div>`;
      })
      .join('');

    mainEl.innerHTML = `
      ${authSectionHtml}
      <section class="section-card">
        <h2>☁️ Synchronisation Smartphone + PC (Supabase)</h2>
        ${schemaWarningHtml}
        <p class="muted-text">
          Connecte un projet gratuit <strong>Supabase</strong> pour partager ton stock et ta liste de courses en temps réel entre ton téléphone et ton PC.
        </p>
        <p class="muted-text">
          État actuel : <strong>${escapeHtml(sync.message)}</strong>${
            sync.lastSyncAt ? ` (dernier : ${escapeHtml(formatRelativeDate(sync.lastSyncAt))})` : ''
          }
        </p>

        <form id="supabase-form" class="modal-form">
          <label class="field">
            <span>URL du projet Supabase</span>
            <input id="sb-url" type="url" placeholder="https://xxxxxxxxxxxx.supabase.co" value="${escapeHtml(
              cfg ? cfg.url : ''
            )}" />
          </label>
          <label class="field">
            <span>Clé publique (anon / publishable key)</span>
            <input id="sb-key" type="password" placeholder="sb_publishable_... ou eyJ..." value="${escapeHtml(
              cfg ? cfg.anonKey : ''
            )}" />
          </label>
          <div class="btn-row-wrap">
            <button class="btn btn-primary" type="submit">Enregistrer &amp; Synchroniser</button>
            ${
              cfg
                ? `<button class="btn btn-secondary" data-action="sync-now" type="button">🔄 Synchroniser</button>
                   <button class="btn btn-secondary" data-action="copy-phone-link" type="button">📱 Copier lien smartphone</button>
                   <button class="btn btn-danger-outline" data-action="disconnect-sb" type="button">Déconnecter</button>`
                : ''
            }
          </div>
        </form>

        <details class="sql-details">
          <summary>Comment configurer Supabase en 3 étapes ?</summary>
          <ol>
            <li>Crée un projet gratuit sur <strong>supabase.com</strong>.</li>
            <li>Ouvre <strong>SQL Editor → New query</strong> et exécute le contenu du fichier <code>supabase/schema.sql</code> du dossier.</li>
            <li>Va dans <strong>Project Settings → API</strong>, copie le <em>Project URL</em> et la clé <em>anon public</em> ci-dessus, puis utilise <strong>« Copier lien smartphone »</strong> pour configurer ton téléphone en 1 clic.</li>
          </ol>
        </details>
      </section>

      <section class="section-card">
        <h2>🎨 Apparence</h2>
        <div class="theme-segmented" role="group" aria-label="Thème de l'application">
          <button class="seg-btn ${currentTheme === 'auto' ? 'active' : ''}" data-action="set-theme" data-theme="auto" type="button">🌓 Auto</button>
          <button class="seg-btn ${currentTheme === 'light' ? 'active' : ''}" data-action="set-theme" data-theme="light" type="button">☀️ Clair</button>
          <button class="seg-btn ${currentTheme === 'dark' ? 'active' : ''}" data-action="set-theme" data-theme="dark" type="button">🌙 Sombre</button>
        </div>
      </section>

      <section class="section-card">
        <h2>⚙️ Préférences &amp; Scanner</h2>
        <label class="toggle-row">
          <div>
            <strong>Ajout auto à la liste de courses</strong>
            <small>Ajoute le produit aux courses quand le stock descend sous le seuil bas.</small>
          </div>
          <input class="toggle-switch" type="checkbox" data-setting="autoAddToShopping" ${
            state.settings.autoAddToShopping ? 'checked' : ''
          } />
        </label>
        <label class="toggle-row">
          <div>
            <strong>Afficher les dates de péremption (DLC)</strong>
            <small>Active les DLC et lots sur les fiches produits, le stock et le caddie.</small>
          </div>
          <input class="toggle-switch" type="checkbox" data-setting="showExpiryDates" ${
            state.settings.showExpiryDates ? 'checked' : ''
          } />
        </label>
        <label class="toggle-row">
          <div>
            <strong>⚡ Mode scan rafale (caddie / stock)</strong>
            <small>Ajoute automatiquement sans confirmation pour les produits déjà connus.</small>
          </div>
          <input class="toggle-switch" type="checkbox" data-setting="fastScanMode" ${
            state.settings.fastScanMode ? 'checked' : ''
          } />
        </label>
        <label class="toggle-row">
          <div>
            <strong>📦 Rafale par pack complet</strong>
            <small>En mode rafale, ajoute le nombre de pièces du pack au lieu de +1 pièce.</small>
          </div>
          <input class="toggle-switch" type="checkbox" data-setting="fastScanPackMode" ${
            state.settings.fastScanPackMode ? 'checked' : ''
          } />
        </label>
        <label class="toggle-row">
          <div>
            <strong>☀️ Garder l'écran actif en magasin</strong>
            <small>Empêche la mise en veille dans l'onglet Courses et pendant le scan.</small>
          </div>
          <input class="toggle-switch" type="checkbox" data-setting="wakeLockEnabled" ${
            state.settings.wakeLockEnabled ? 'checked' : ''
          } />
        </label>
        <label class="toggle-row">
          <div>
            <strong>Bip sonore au scan</strong>
            <small>Émet un petit bip différent selon l'entrée ou la sortie.</small>
          </div>
          <input class="toggle-switch" type="checkbox" data-setting="soundEnabled" ${
            state.settings.soundEnabled ? 'checked' : ''
          } />
        </label>
        <label class="toggle-row">
          <div>
            <strong>Vibration au scan</strong>
            <small>Retour haptique sur smartphone lors de la lecture d'un code-barres.</small>
          </div>
          <input class="toggle-switch" type="checkbox" data-setting="vibrateEnabled" ${
            state.settings.vibrateEnabled ? 'checked' : ''
          } />
        </label>
        <label class="toggle-row">
          <div>
            <strong>Formats de codes étendus</strong>
            <small>Active aussi Code 128, Code 39 et QR codes (légèrement plus coûteux en CPU).</small>
          </div>
          <input class="toggle-switch" type="checkbox" data-setting="allowExtraFormats" ${
            state.settings.allowExtraFormats ? 'checked' : ''
          } />
        </label>

        <form id="proxy-settings-form" class="modal-form">
          <label class="field">
            <span>URL proxy catalogue optionnelle (Edge Function)</span>
            <div class="input-with-btn">
              <input id="setting-proxy-url" type="url" placeholder="https://.../functions/v1/barcode-lookup" value="${escapeHtml(
                state.settings.lookupProxyUrl || ''
              )}" />
              <button class="btn btn-secondary btn-sm" type="submit">Sauver</button>
            </div>
          </label>
        </form>
      </section>

      <section class="section-card">
        <div class="stock-toolbar-row">
          <h2>🏪 Ordre des rayons</h2>
          <button class="chip-btn" data-action="aisle-reset" type="button">Réinitialiser</button>
        </div>
        <p class="muted-text">Personnalise l'ordre de ton supermarché pour trier ta liste de courses et ton caddie.</p>
        <div class="aisle-order-list">${aisleOrderRowsHtml}</div>
      </section>

      <section class="section-card">
        <h2>💾 Sauvegarde &amp; Données</h2>
        ${
          pendingLookupCount > 0
            ? `<div class="banner banner-info">
                <span>⏳ <strong>${pendingLookupCount}</strong> article(s) en attente d'enrichissement en ligne.</span>
                <button class="btn btn-primary btn-sm" data-action="process-pending-lookups" type="button">🔄 Enrichir</button>
              </div>`
            : ''
        }
        <div class="btn-row-wrap">
          <button class="btn btn-secondary" data-action="reclassify-products" type="button">🏷️ Ranger auto les catégories</button>
          <button class="btn btn-secondary" data-action="export-json" type="button">⬇️ Exporter JSON</button>
          <button class="btn btn-secondary" data-action="import-json-merge" type="button">⬆️ Importer (Fusionner)</button>
          <button class="btn btn-danger-outline" data-action="import-json-replace" type="button">⬆️ Importer (Remplacer)</button>
          <button class="btn btn-secondary" data-action="load-demo" type="button">🧪 Charger produits d'exemple</button>
        </div>
        <input id="import-json-file" type="file" accept="application/json,.json" class="hidden" />
      </section>
    `;
  }

  function renderActiveView() {
    applyTheme();
    const activeEl = document.activeElement;
    const activeId = activeEl ? activeEl.id : null;
    const selectionStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;

    // Avoid wiping active form inputs while the user is typing in them
    if (
      (ui.tab === 'settings' &&
        (activeId === 'sb-url' ||
          activeId === 'sb-key' ||
          activeId === 'settings-auth-email' ||
          activeId === 'settings-auth-password' ||
          activeId === 'setting-proxy-url')) ||
      (activeEl && activeEl.closest && activeEl.closest('#quick-shop-form')) ||
      (activeEl &&
        activeEl.dataset &&
        (activeEl.dataset.action === 'cart-qty-input' || activeEl.dataset.action === 'cart-dlc-input'))
    ) {
      renderHeaderAndNav();
      updateBurstUI();
      return;
    }

    // Preserve horizontal scroll position of filter strips
    const savedScrolls = new Map();
    mainEl.querySelectorAll('.filter-scroll[data-scroll-key], .history-filters[data-scroll-key]').forEach((el) => {
      savedScrolls.set(el.dataset.scrollKey, el.scrollLeft);
    });

    renderHeaderAndNav();
    updateBurstUI();
    if (ui.tab === 'stock') renderStockView();
    else if (ui.tab === 'shopping') renderShoppingView();
    else if (ui.tab === 'history') renderHistoryView();
    else renderSettingsView();

    savedScrolls.forEach((scrollLeft, key) => {
      const target = mainEl.querySelector(`[data-scroll-key="${key}"]`);
      if (target) target.scrollLeft = scrollLeft;
    });

    if (activeId === 'stock-search' || activeId === 'history-search') {
      const searchEl = document.getElementById(activeId);
      if (searchEl) {
        searchEl.focus();
        if (selectionStart !== null) {
          try {
            searchEl.setSelectionRange(selectionStart, selectionStart);
          } catch {
            // Ignore cursor restore errors
          }
        }
      }
    }

    syncWakeLock();
  }

  // --- Auth Modal ---

  function openAuthModal() {
    authPasswordInput.value = '';
    authModal.classList.remove('hidden');
    syncModalBodyLock();
    authEmailInput.focus();
  }

  function closeAuthModal() {
    authModal.classList.add('hidden');
    syncModalBodyLock();
  }

  // --- Product Modal ---

  function updateOpenedMetaDisplay(openedAt = null) {
    if (!prodOpenedMeta) return;
    if (prodOpenedInput.checked) {
      const since = openedAt ? formatDaysSince(openedAt) : "aujourd'hui";
      prodOpenedMeta.textContent = `Entamé ${since}.`;
    } else {
      prodOpenedMeta.textContent = "Indique qu'une unité est déjà ouverte dans le frigo ou le placard.";
    }
  }

  function syncStockWithLots(previousLotsSum = null) {
    const newLotsSum = ui.editingLots.reduce((sum, lot) => sum + (parseInt(lot.qty, 10) || 0), 0);
    const currentStock = Math.max(0, parseInt(prodStockInput.value, 10) || 0);
    if (newLotsSum > currentStock) {
      prodStockInput.value = String(newLotsSum);
    } else if (previousLotsSum !== null && currentStock === previousLotsSum && newLotsSum < previousLotsSum) {
      prodStockInput.value = String(newLotsSum);
    }
  }

  function renderProductLots() {
    if (!ui.editingLots || ui.editingLots.length === 0) {
      prodLotsList.innerHTML = '';
      return;
    }
    prodLotsList.innerHTML = ui.editingLots
      .map((lot, idx) => {
        const shortDate = formatShortDate(lot.date);
        return `<span class="lot-chip">
          <span>📅 ${escapeHtml(shortDate)} ×${lot.qty}</span>
          <button type="button" data-remove-lot-idx="${idx}" aria-label="Supprimer ce lot">✕</button>
        </span>`;
      })
      .join('');
  }

  function openProductModal(product = null, prefill = {}) {
    const state = getState();
    ui.manualCat.productModal = Boolean(product || prefill.category);
    prodCategorySelect.innerHTML = renderCategoryOptions(product?.category || prefill.category || 'Épicerie');
    prodLocationSelect.innerHTML = renderLocationOptions(product?.location || prefill.location || '');

    if (product) {
      productModalTitle.textContent = 'Modifier le produit';
      prodIdInput.value = product.id;
      prodNameInput.value = product.name || '';
      prodBrandInput.value = product.brand || '';
      prodBarcodeInput.value = product.barcode || '';
      prodStockInput.value = String(product.stock_qty ?? 0);
      prodMinStockInput.value = String(product.min_stock ?? 1);
      prodPackSizeInput.value = String(product.pack_size ?? 1);
      prodTargetStockInput.value =
        product.target_stock !== null && product.target_stock !== undefined ? String(product.target_stock) : '';
      prodUnitInput.value = product.unit || 'pièce';
      ui.editingLots = Array.isArray(product.expiry_lots)
        ? product.expiry_lots.map((l) => ({ date: l.date, qty: l.qty }))
        : [];
      // Leave date input empty when lots already exist so submit won't duplicate the first lot
      prodExpiryInput.value = ui.editingLots.length > 0 ? '' : product.expiry_date || '';
      prodOpenedInput.checked = Boolean(product.is_opened);
      updateOpenedMetaDisplay(product.opened_at);
      prodNotesInput.value = product.notes || '';
      prodDeleteBtn.classList.remove('hidden');
      prodAddShopBtn.classList.remove('hidden');
      if (prodAdvancedDetails) {
        prodAdvancedDetails.open = Boolean(
          (product.target_stock !== null && product.target_stock !== undefined) ||
            product.notes ||
            (product.unit && product.unit !== 'pièce')
        );
      }
    } else {
      productModalTitle.textContent = 'Nouveau produit';
      prodIdInput.value = '';
      prodNameInput.value = prefill.name || '';
      prodBrandInput.value = prefill.brand || '';
      prodBarcodeInput.value = prefill.barcode || '';
      prodStockInput.value = String(prefill.stock_qty ?? 1);
      prodMinStockInput.value = String(prefill.min_stock ?? 1);
      prodPackSizeInput.value = String(prefill.pack_size ?? 1);
      prodTargetStockInput.value = '';
      prodUnitInput.value = prefill.unit || 'pièce';
      prodExpiryInput.value = prefill.expiry_date || '';
      prodOpenedInput.checked = false;
      updateOpenedMetaDisplay(null);
      ui.editingLots = [];
      prodNotesInput.value = '';
      prodDeleteBtn.classList.add('hidden');
      prodAddShopBtn.classList.add('hidden');
      if (prodAdvancedDetails) prodAdvancedDetails.open = false;
    }

    prodLotQtyInput.value = '1';
    renderProductLots();
    prodExpiryWrap.classList.toggle(
      'hidden',
      !state.settings.showExpiryDates && !prodExpiryInput.value && ui.editingLots.length === 0
    );
    productModal.classList.remove('hidden');
    syncModalBodyLock();
  }

  function closeProductModal() {
    productModal.classList.add('hidden');
    syncModalBodyLock();
  }

  // --- Scanner Modal, Controls & Non-blocking Lookup (S1-S3, C1-C3) ---

  function setAimFrameScanning(active) {
    if (!scannerAimFrame) return;
    if (active && isScannerRunning()) {
      scannerAimFrame.classList.remove('hidden');
      scannerAimFrame.classList.add('scanning');
    } else {
      scannerAimFrame.classList.remove('scanning');
    }
  }

  function flashAimDetected() {
    if (!scannerAimFrame || scannerAimFrame.classList.contains('hidden')) return;
    clearTimeout(ui.aimFlashTimer);
    scannerAimFrame.classList.remove('scanning');
    scannerAimFrame.classList.add('detected');
    ui.aimFlashTimer = setTimeout(() => {
      scannerAimFrame.classList.remove('detected');
    }, 350);
  }

  function showScannerHint(msg) {
    if (!scannerHintPill || !msg) return;
    clearTimeout(ui.hintHideTimer);
    scannerHintPill.textContent = msg;
    scannerHintPill.classList.remove('hidden');
    ui.hintHideTimer = setTimeout(() => {
      scannerHintPill.classList.add('hidden');
    }, 4500);
  }

  function hideScannerHint() {
    clearTimeout(ui.hintHideTimer);
    if (scannerHintPill) scannerHintPill.classList.add('hidden');
  }

  function updateScannerControlsUI(caps) {
    if (!scannerCamControls) return;
    const c = caps || {};
    const showZoom = Boolean(c.zoomSupported && c.zoomMax > 1.05);
    const hasAny = Boolean(c.torchSupported || showZoom || c.canSwitchCamera);
    scannerCamControls.classList.toggle('hidden', !hasAny);

    if (scannerTorchBtn) {
      scannerTorchBtn.classList.toggle('hidden', !c.torchSupported);
      scannerTorchBtn.classList.toggle('active', Boolean(c.torchOn));
      scannerTorchBtn.setAttribute('aria-pressed', String(Boolean(c.torchOn)));
    }

    if (scannerZoomGroup) {
      scannerZoomGroup.classList.toggle('hidden', !showZoom);
      if (showZoom) {
        const zoomBtns = Array.from(scannerZoomGroup.querySelectorAll('[data-zoom]'));
        let closestBtn = null;
        let closestDiff = Infinity;
        for (const btn of zoomBtns) {
          const z = Number(btn.dataset.zoom);
          const visible = z <= 1 || z <= c.zoomMax + 0.05;
          btn.classList.toggle('hidden', !visible);
          btn.classList.remove('active');
          if (visible) {
            const diff = Math.abs(z - (c.zoomCurrent || 1));
            if (diff < closestDiff) {
              closestDiff = diff;
              closestBtn = btn;
            }
          }
        }
        if (closestBtn) closestBtn.classList.add('active');
      }
    }

    if (scannerSwitchCamBtn) {
      scannerSwitchCamBtn.classList.toggle('hidden', !c.canSwitchCamera);
    }
  }

  function abortActiveLookup() {
    clearTimeout(ui.lookupSkipTimer);
    ui.lookupSkipTimer = null;
    if (ui.lookupAbortController) {
      try {
        ui.lookupAbortController.abort();
      } catch {
        // Ignore abort error
      }
      ui.lookupAbortController = null;
    }
  }

  function updateBurstUI() {
    if (!scannerBurstBar || !scannerBurstBtn) return;
    const showBurst = !ui.scannerReturnToProductModal && (ui.scannerMode === 'cart' || ui.scannerMode === 'add');
    scannerBurstBar.classList.toggle('hidden', !showBurst);
    const settings = getState().settings;
    const active = Boolean(settings.fastScanMode);
    scannerBurstBtn.classList.toggle('active', active);
    scannerBurstBtn.textContent = active ? '⚡ Mode rafale : ON' : '⚡ Mode rafale : OFF';
    const sub = scannerBurstBar.querySelector('small');
    if (sub) {
      sub.textContent = settings.fastScanPackMode
        ? 'Ajout +1 pack auto pour les produits déjà connus'
        : 'Ajout +1 auto pour les produits déjà connus';
    }
  }

  function updateScannerModeUI() {
    document.querySelectorAll('.mode-btn[data-scan-mode]').forEach((btn) => {
      const isActive = btn.dataset.scanMode === ui.scannerMode;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });
    updateBurstUI();
  }

  function renderScannerResultCard(contentHtml) {
    scannerResultEl.innerHTML = contentHtml;
    scannerResultEl.classList.remove('hidden');
    if (scannerCameraBox) scannerCameraBox.classList.add('compact');
  }

  function hideScannerResultCard() {
    scannerResultEl.classList.add('hidden');
    if (scannerCameraBox) scannerCameraBox.classList.remove('compact');
  }

  function resumeScannerWithVisual() {
    resumeScanning();
    setAimFrameScanning(true);
  }

  function buildLookupStatusBadgeHtml(online) {
    if (!online) return '';
    const status = online.status;
    if (status === 'invalid_checksum') {
      return '<span class="lookup-status-badge status-warn">⚠️ Lecture imprécise, rapproche ou stabilise</span>';
    }
    if (status === 'variable_weight') {
      return '<span class="lookup-status-badge status-info">⚖️ Étiquette balance / poids variable (préfixe mémorisé)</span>';
    }
    if (status === 'timeout' || status === 'aborted') {
      return '<span class="lookup-status-badge status-warn">🐢 Réseau lent — saisie directe disponible</span>';
    }
    if (status === 'rate_limited') {
      return '<span class="lookup-status-badge status-warn">⏳ Serveur occupé — réessaie ou saisis le nom</span>';
    }
    if (status === 'offline') {
      return '<span class="lookup-status-badge status-muted">📡 Hors-ligne — sera enrichi au retour du réseau</span>';
    }
    if (status === 'stub') {
      return '<span class="lookup-status-badge status-info">✏️ Nom à préciser</span>';
    }
    if (status === 'not_found') {
      return '<span class="lookup-status-badge status-muted">🔍 Non trouvé en ligne — nomme-le une seule fois</span>';
    }
    if (online.found) {
      return `<span class="lookup-status-badge status-info">✓ Trouvé via ${escapeHtml(
        online.sourceLabel || 'Open Food Facts'
      )}</span>`;
    }
    return '';
  }

  function buildQuickLinkChipsHtml(mode, filterQuery = '') {
    const state = getState();
    const norm = normalizeText(filterQuery);
    const chips = [];

    if (mode === 'cart') {
      const todoItems = state.shoppingItems.filter((s) => s.status === 'todo');
      const todoProdIds = new Set(todoItems.map((s) => s.product_id).filter(Boolean));
      const todoNames = new Set(todoItems.map((s) => normalizeText(s.name)));

      for (const item of todoItems) {
        if (norm && !normalizeText(`${item.name} ${item.brand || ''} ${item.category || ''}`).includes(norm)) {
          continue;
        }
        const cat = getCategoryMeta(item.category);
        chips.push(
          `<button class="quick-link-chip" type="button" data-scan-action="quick-link-shop" data-id="${escapeHtml(
            item.id
          )}">📝 ${escapeHtml(cat.emoji)} ${escapeHtml(item.name)}${item.qty > 1 ? ` ×${item.qty}` : ''}</button>`
        );
      }

      const unbarcodedProducts = state.products.filter(
        (p) => !p.barcode && !todoProdIds.has(p.id) && !todoNames.has(normalizeText(p.name))
      );
      for (const p of unbarcodedProducts) {
        if (norm && !normalizeText(`${p.name} ${p.brand || ''} ${p.category || ''}`).includes(norm)) {
          continue;
        }
        const cat = getCategoryMeta(p.category);
        chips.push(
          `<button class="quick-link-chip" type="button" data-scan-action="quick-link-product" data-id="${escapeHtml(
            p.id
          )}">📦 ${escapeHtml(cat.emoji)} ${escapeHtml(p.name)}</button>`
        );
      }
    } else if (mode === 'consume') {
      const unbarcodedStock = state.products
        .filter((p) => !p.barcode)
        .sort((a, b) => (b.stock_qty > 0 ? 1 : 0) - (a.stock_qty > 0 ? 1 : 0) || a.name.localeCompare(b.name, 'fr'));
      for (const p of unbarcodedStock) {
        if (norm && !normalizeText(`${p.name} ${p.brand || ''} ${p.category || ''}`).includes(norm)) {
          continue;
        }
        const cat = getCategoryMeta(p.category);
        chips.push(
          `<button class="quick-link-chip" type="button" data-scan-action="quick-link-consume" data-id="${escapeHtml(
            p.id
          )}">${escapeHtml(cat.emoji)} ${escapeHtml(p.name)} (${p.stock_qty})</button>`
        );
      }
    }

    if (chips.length === 0) {
      return '<span class="muted-text">Aucun article correspondant.</span>';
    }
    return chips.slice(0, 14).join('');
  }

  function renderQuickLinkBoxHtml(mode) {
    const state = getState();
    let totalCandidates = 0;
    if (mode === 'cart') {
      totalCandidates =
        state.shoppingItems.filter((s) => s.status === 'todo').length +
        state.products.filter((p) => !p.barcode).length;
    } else if (mode === 'consume') {
      totalCandidates = state.products.filter((p) => !p.barcode).length;
    }
    if (totalCandidates === 0) return '';

    const title =
      mode === 'cart'
        ? '🔗 Associer en 1 tap à ta liste (zéro clavier) :'
        : '🔗 Associer en 1 tap à un produit sans code-barres (−1) :';

    return `<div class="quick-link-box">
      <div class="item-meta"><strong>${title}</strong></div>
      ${
        totalCandidates > 4
          ? `<input id="quick-link-filter" type="search" placeholder="Filtrer rapidement..." value="${escapeHtml(
              ui.quickLinkFilter
            )}" />`
          : ''
      }
      <div id="quick-link-chips" class="quick-link-chips">${buildQuickLinkChipsHtml(mode, ui.quickLinkFilter)}</div>
    </div>`;
  }

  async function resolveBarcodeWithTimeoutUI(barcode, { skipCache = false } = {}, lookupToken) {
    const localProduct = findProductByBarcode(barcode);
    if (localProduct) {
      return { source: 'local', product: localProduct, online: null, barcode };
    }

    const localShopItem = findShoppingItemMatch({ barcode });
    if (localShopItem && ui.scannerMode !== 'consume') {
      return { source: 'shopping', product: null, shopItem: localShopItem, online: null, barcode };
    }

    abortActiveLookup();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    ui.lookupAbortController = controller;

    renderScannerResultCard(`
      <div class="item-name">🔍 Recherche du code <strong>${escapeHtml(barcode)}</strong>...</div>
      <div class="scan-res-actions">
        <button id="scan-skip-lookup-btn" class="btn btn-secondary btn-sm hidden" data-scan-action="skip-lookup" type="button">⚡ Saisir sans attendre</button>
      </div>
    `);

    ui.lookupSkipTimer = setTimeout(() => {
      const skipBtn = document.getElementById('scan-skip-lookup-btn');
      if (skipBtn && ui.scannerOpen && lookupToken === ui.scanLookupToken) {
        skipBtn.classList.remove('hidden');
      }
    }, 1500);

    let online;
    try {
      online = await lookupBarcodeOnline(barcode, {
        signal: controller ? controller.signal : undefined,
        skipCache,
      });
    } catch {
      online = { found: false, barcode, status: 'timeout' };
    } finally {
      clearTimeout(ui.lookupSkipTimer);
      ui.lookupSkipTimer = null;
      if (ui.lookupAbortController === controller) {
        ui.lookupAbortController = null;
      }
    }

    const source = online && online.found ? 'openfoodfacts' : 'unknown';
    return { source, product: null, online, barcode };
  }

  async function handleBarcodeScanned(rawCode, { skipCache = false } = {}) {
    const barcode = normalizeBarcode(rawCode);
    if (!barcode) return;

    const settings = getState().settings;
    hideScannerHint();
    flashAimDetected();

    // Special case: scanning barcode directly into the Product form
    if (ui.scannerReturnToProductModal) {
      playBeep('success', settings.soundEnabled);
      vibrate(40, settings.vibrateEnabled);
      ui.scannerReturnToProductModal = false;
      await closeScannerModal();
      prodBarcodeInput.value = barcode;
      if (!prodNameInput.value.trim()) {
        const localProd = findProductByBarcode(barcode);
        if (localProd) {
          prodNameInput.value = localProd.name;
          if (!prodBrandInput.value) prodBrandInput.value = localProd.brand || '';
          prodCategorySelect.value = localProd.category;
          prodPackSizeInput.value = String(localProd.pack_size || 1);
          showToast(`Produit déjà en stock : ${localProd.name}`, { variant: 'success' });
        } else {
          const online = await lookupBarcodeOnline(barcode);
          if (online && online.found) {
            prodNameInput.value = online.name;
            if (!prodBrandInput.value) prodBrandInput.value = online.brand;
            prodCategorySelect.value = online.category;
            prodPackSizeInput.value = String(online.pack_size || 1);
            showToast(`Produit trouvé : ${online.name}`, { variant: 'success' });
          }
        }
      }
      productModal.classList.remove('hidden');
      syncModalBodyLock();
      return;
    }

    const lookupToken = ++ui.scanLookupToken;
    ui.quickLinkFilter = '';
    pauseScanning();
    setAimFrameScanning(false);

    const info = await resolveBarcodeWithTimeoutUI(barcode, { skipCache }, lookupToken);
    if (!ui.scannerOpen || lookupToken !== ui.scanLookupToken) return;

    const online = info.online || null;
    const onlineStatus = online ? online.status : null;

    // Non-blocking warning for invalid checksum
    if (onlineStatus === 'invalid_checksum') {
      playBeep('error', settings.soundEnabled);
      vibrate(60, settings.vibrateEnabled);
      renderScannerResultCard(`
        ${buildLookupStatusBadgeHtml(online)}
        <p class="muted-text">Code lu : <strong>${escapeHtml(barcode)}</strong>. Maintiens le téléphone stable pour relire automatiquement.</p>
        <div class="scan-res-actions">
          <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Relire</button>
        </div>
      `);
      resumeScannerWithVisual();
      return;
    }

    // --- CONSUME MODE ---
    if (ui.scannerMode === 'consume') {
      if (info.source === 'local') {
        const product = info.product;
        if (product.stock_qty > 0) {
          const wasOpened = Boolean(product.is_opened);
          const openedSinceBefore = product.opened_at ? formatDaysSince(product.opened_at) : '';
          const res = adjustStock(product.id, -1, 'scan_consume');
          playBeep('consume', settings.soundEnabled);
          vibrate([40, 40, 40], settings.vibrateEnabled);

          const remaining = res.product.stock_qty;
          ui.lastConsumeUndo = {
            productId: product.id,
            name: product.name,
            barcode,
            snapshot: res.previousSnapshot,
            wasOpened,
          };

          const openedActionHtml = wasOpened
            ? `<button class="btn btn-secondary btn-sm" data-scan-action="mark-opened-only" data-id="${escapeHtml(
                product.id
              )}" type="button">✂️ Déjà entamé${openedSinceBefore ? ` (${escapeHtml(openedSinceBefore)})` : ''}</button>`
            : `<button class="btn btn-secondary btn-sm" data-scan-action="mark-opened-only" data-id="${escapeHtml(
                product.id
              )}" type="button">✂️ Entamé (sans −1)</button>`;

          renderScannerResultCard(`
            <div class="scan-res-header">
              ${renderThumb(res.product, getCategoryMeta(res.product.category))}
              <div>
                <div class="item-name">✅ −1 ${escapeHtml(res.product.name)}</div>
                <div class="item-meta">
                  <span>Stock restant : <strong>${remaining}</strong></span>
                  ${res.autoAddedToShopping ? '<span class="stock-badge low">Ajouté aux courses</span>' : ''}
                </div>
              </div>
            </div>
            <div class="scan-res-actions">
              ${openedActionHtml}
              ${
                remaining > 0
                  ? `<button class="btn btn-consume btn-sm" data-scan-action="consume-again" data-id="${escapeHtml(
                      product.id
                    )}" type="button">−1 encore</button>`
                  : ''
              }
              <button class="btn btn-secondary btn-sm" data-scan-action="undo-consume" data-id="${escapeHtml(
                product.id
              )}" type="button">↩ Annuler</button>
              <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
            </div>
          `);
        } else {
          playBeep('error', settings.soundEnabled);
          vibrate(100, settings.vibrateEnabled);
          renderScannerResultCard(`
            <div class="item-name">⚠️ ${escapeHtml(product.name)} est à 0 en stock</div>
            <p class="muted-text">Code ${escapeHtml(barcode)}</p>
            <div class="scan-res-actions">
              <button class="btn btn-primary btn-sm" data-scan-action="add-to-todo" data-id="${escapeHtml(
                product.id
              )}" type="button">📝 Ajouter aux courses</button>
              <button class="btn btn-secondary btn-sm" data-scan-action="quick-plus-1" data-id="${escapeHtml(
                product.id
              )}" type="button">+1 au stock</button>
              <button class="btn btn-secondary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
            </div>
          `);
        }
        return;
      }

      // Unknown in local stock during consume mode -> propose 1-tap linking + create/cart
      playBeep('error', settings.soundEnabled);
      const suggestedName = online?.name || '';
      const suggestedBrand = online?.brand || '';
      const suggestedCat = online?.category || 'Épicerie';
      const suggestedImg = online?.image_url || '';
      const retryBtnHtml =
        onlineStatus === 'timeout' || onlineStatus === 'rate_limited' || onlineStatus === 'aborted'
          ? `<button class="btn btn-secondary btn-sm" data-scan-action="retry-lookup" type="button">↻ Réessayer</button>`
          : '';

      ui.lastScanResult = {
        barcode,
        name: suggestedName,
        brand: suggestedBrand,
        category: suggestedCat,
        image_url: suggestedImg,
        pack_size: online?.pack_size || 1,
        online,
      };

      const cartMatch = findShoppingItemMatch({ barcode });
      const cartMatchNoteHtml =
        cartMatch && cartMatch.status === 'in_cart'
          ? `<p class="muted-text">🛒 Ce produit est encore dans <strong>Mon Caddie (×${cartMatch.qty})</strong> — valide ton caddie pour le passer en stock.</p>`
          : `<p class="muted-text">Ce produit n'est pas encore dans ton stock.</p>`;

      renderScannerResultCard(`
        ${buildLookupStatusBadgeHtml(online)}
        <div class="item-name">${
          suggestedName ? `🔍 ${escapeHtml(suggestedName)}` : `❓ Produit inconnu (${escapeHtml(barcode)})`
        }</div>
        ${cartMatchNoteHtml}
        ${renderQuickLinkBoxHtml('consume')}
        <div class="scan-res-actions">
          ${retryBtnHtml}
          <button class="btn btn-primary btn-sm" data-scan-action="switch-to-add" type="button">📥 Créer en stock</button>
          <button class="btn btn-secondary btn-sm" data-scan-action="switch-to-cart" type="button">🛒 Mettre au caddie</button>
          <button class="btn btn-secondary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
        </div>
      `);
      return;
    }

    // --- CART & ADD MODES ---
    playBeep('success', settings.soundEnabled);
    vibrate(45, settings.vibrateEnabled);

    const product = info.product || null;

    // Mode scan rafale (A5/S1) : ajout auto pour les produits déjà connus, respecte fastScanPackMode
    if (settings.fastScanMode && info.source === 'local' && product) {
      clearTimeout(ui.burstResumeTimer);
      const burstQty = settings.fastScanPackMode ? Math.max(1, product.pack_size || 1) : 1;

      if (ui.scannerMode === 'cart') {
        const prevItem = findShoppingItemMatch({
          product_id: product.id,
          barcode: product.barcode,
          name: product.name,
        });
        const prevQty = prevItem && prevItem.status === 'in_cart' ? prevItem.qty : 0;
        const addedItem = addShoppingItem(
          {
            product_id: product.id,
            barcode: product.barcode || barcode,
            name: product.name,
            brand: product.brand,
            category: product.category,
            image_url: product.image_url,
            pack_size: product.pack_size || 1,
            qty: burstQty,
            status: 'in_cart',
          },
          { replaceQty: false }
        );
        renderScannerResultCard(`
          <div class="scan-res-header">
            ${renderThumb(product, getCategoryMeta(product.category))}
            <div>
              <div class="item-name">⚡ +${burstQty} ${escapeHtml(product.name)}</div>
              <div class="item-meta">
                <span>Dans Mon Caddie : <strong>${addedItem.qty}</strong></span>
                ${
                  prevQty > 0
                    ? `<span class="stock-badge low">Déjà ×${prevQty} dans le caddie</span>`
                    : ''
                }
                <span class="location-pill">En stock : ${product.stock_qty}</span>
              </div>
            </div>
          </div>
          <div class="scan-res-actions">
            <button class="btn btn-secondary btn-sm" data-scan-action="undo-burst-cart" data-id="${escapeHtml(
              addedItem.id
            )}" data-prev-qty="${prevQty}" type="button">↩ Annuler</button>
            <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
          </div>
        `);
      } else {
        const res = adjustStock(product.id, burstQty, 'purchase');
        renderScannerResultCard(`
          <div class="scan-res-header">
            ${renderThumb(res.product, getCategoryMeta(res.product.category))}
            <div>
              <div class="item-name">⚡ +${burstQty} ${escapeHtml(res.product.name)}</div>
              <div class="item-meta"><span>Total en stock : <strong>${res.product.stock_qty}</strong></span></div>
            </div>
          </div>
          <div class="scan-res-actions">
            <button class="btn btn-secondary btn-sm" data-scan-action="undo-burst-add" data-id="${escapeHtml(
              product.id
            )}" data-added-qty="${burstQty}" type="button">↩ Annuler</button>
            <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
          </div>
        `);
      }

      // S1: Do NOT call resetScanCooldown() — scanner.js 2.5s cooldown + 3 absent frames protects against double +1
      ui.burstResumeTimer = setTimeout(() => {
        if (ui.scannerOpen) {
          resumeScannerWithVisual();
        }
      }, 1100);
      return;
    }

    const shopMatch = info.shopItem || null;
    const existingShop =
      shopMatch ||
      findShoppingItemMatch({
        product_id: product?.id,
        barcode,
        name: online?.name || '',
      });

    const vwInfo = parseVariableWeightBarcode(barcode);
    const isVariableWeight = onlineStatus === 'variable_weight' || vwInfo.isVariableWeight;
    const variablePrefix = online?.variablePrefix || (vwInfo.isVariableWeight ? vwInfo.prefix : null);
    const shouldMarkPending =
      !product &&
      !shopMatch &&
      !isVariableWeight &&
      (onlineStatus === 'timeout' ||
        onlineStatus === 'rate_limited' ||
        onlineStatus === 'offline' ||
        onlineStatus === 'aborted');

    const name = product?.name || shopMatch?.name || online?.name || '';
    const brand = product?.brand || shopMatch?.brand || online?.brand || '';
    const category = product?.category || shopMatch?.category || online?.category || 'Épicerie';
    const image_url = product?.image_url || shopMatch?.image_url || online?.image_url || '';
    const packSize = product?.pack_size || shopMatch?.pack_size || online?.pack_size || 1;
    const defaultQty =
      ui.scannerMode === 'cart' && existingShop && existingShop.status === 'todo'
        ? existingShop.qty
        : ui.scannerMode === 'add' && packSize > 1
          ? packSize
          : 1;

    ui.lastScanResult = {
      product_id: product?.id || shopMatch?.product_id || null,
      barcode,
      name,
      brand,
      category,
      image_url,
      pack_size: packSize,
      online,
      isVariableWeight,
      variablePrefix,
      lookupPending: shouldMarkPending,
    };

    const isCart = ui.scannerMode === 'cart';
    const isUnknown = !shopMatch && (info.source === 'unknown' || onlineStatus === 'stub');
    const showScanExpiry = getState().settings.showExpiryDates;
    const retryBtnHtml =
      onlineStatus === 'timeout' || onlineStatus === 'rate_limited' || onlineStatus === 'aborted'
        ? `<button class="btn btn-secondary btn-sm" data-scan-action="retry-lookup" type="button">↻ Réessayer</button>`
        : '';

    const submitLabel = isCart
      ? existingShop && existingShop.status === 'in_cart'
        ? '🛒 Ajouter encore au caddie'
        : existingShop && existingShop.status === 'todo'
          ? '🛒 Passer dans Mon Caddie'
          : '🛒 Ajouter au caddie'
      : '📥 Ajouter au stock';

    ui.manualCat.scanConfirm = Boolean(product || shopMatch || (online && online.found && online.category));

    renderScannerResultCard(`
      ${isCart && !product && !shopMatch ? renderQuickLinkBoxHtml('cart') : ''}
      <form id="scan-confirm-form" class="modal-form">
        <div class="item-meta">
          <span>Code : <strong>${escapeHtml(barcode)}</strong></span>
          ${
            info.source === 'local'
              ? '<span class="stock-badge expiry">Déjà dans ton catalogue</span>'
              : info.source === 'shopping'
                ? '<span class="stock-badge expiry">Reconnu dans tes courses</span>'
                : buildLookupStatusBadgeHtml(online)
          }
          ${
            existingShop && existingShop.status === 'in_cart'
              ? `<span class="stock-badge low">🛒 Déjà dans le caddie (×${existingShop.qty})</span>`
              : existingShop && existingShop.status === 'todo'
                ? `<span class="stock-badge expiry">📝 Sur ta liste (×${existingShop.qty})</span>`
                : ''
          }
          ${
            isCart && product
              ? `<span class="stock-badge ${product.stock_qty === 0 ? 'empty' : product.stock_qty <= product.min_stock ? 'low' : 'expiry'}">En stock : ${product.stock_qty}</span>`
              : ''
          }
        </div>
        ${
          isVariableWeight
            ? `<p class="muted-text">Le préfixe produit (<code>${escapeHtml(
                variablePrefix || barcode.slice(0, 7)
              )}</code>) sera mémorisé pour reconnaître cet article à chaque pesée.</p>`
            : ''
        }
        <label class="field">
          <span>Nom du produit *</span>
          <input id="scan-res-name" type="text" required value="${escapeHtml(name)}" placeholder="Nom de l'article..." />
        </label>
        <div class="field-row">
          <label class="field">
            <span>Catégorie</span>
            <select id="scan-res-cat">${renderCategoryOptions(category)}</select>
          </label>
          <label class="field">
            <span>Quantité (${isCart ? 'caddie' : 'pièces'})</span>
            <div class="stepper">
              <button class="step-btn" id="scan-qty-minus" type="button" aria-label="Diminuer la quantité">−</button>
              <input class="step-input" id="scan-res-qty" type="number" min="1" step="1" value="${defaultQty}" aria-label="Quantité" />
              <button class="step-btn" id="scan-qty-plus" type="button" aria-label="Augmenter la quantité">+</button>
            </div>
          </label>
        </div>
        ${
          !isCart && showScanExpiry
            ? `<div class="field">
                <span>Date de péremption (optionnel)</span>
                <input id="scan-res-expiry" type="date" value="${escapeHtml(product?.expiry_date || '')}" />
                <div class="dlc-shortcuts">
                  <button class="chip-btn" data-scan-dlc-days="3" type="button">+3 j</button>
                  <button class="chip-btn" data-scan-dlc-days="7" type="button">+7 j</button>
                  <button class="chip-btn" data-scan-dlc-days="15" type="button">+15 j</button>
                  <button class="chip-btn" data-scan-dlc-days="30" type="button">+1 mois</button>
                  <button class="chip-btn" data-scan-dlc-days="clear" type="button">Effacer</button>
                </div>
              </div>`
            : ''
        }
        <div class="scan-res-actions">
          ${
            packSize > 1
              ? `<button class="chip-btn" id="scan-pack-btn" data-pack="${packSize}" type="button">Pack de ${packSize} pièces</button>`
              : ''
          }
          ${retryBtnHtml}
          ${
            isUnknown
              ? `<button class="btn btn-secondary btn-sm" data-scan-action="name-later" type="button">⏱️ Nommer plus tard</button>`
              : ''
          }
        </div>
        <button class="btn ${isCart ? 'btn-primary' : 'btn-success'} btn-block" type="submit">
          ${submitLabel}
        </button>
      </form>
    `);

    if (onlineStatus === 'stub') {
      const nameInput = document.getElementById('scan-res-name');
      if (nameInput) {
        nameInput.focus();
        nameInput.select();
      }
    }
  }

  async function startCameraInModal() {
    const settings = getState().settings;
    scannerCameraMsg.classList.add('hidden');
    scannerAimFrame.classList.add('hidden');
    scannerAimFrame.classList.remove('scanning', 'detected');
    hideScannerHint();
    updateScannerControlsUI(null);
    scannerToggleCamBtn.textContent = '⏸️ Couper la caméra';

    const started = await startScanner(
      'scanner-reader',
      (code) => {
        handleBarcodeScanned(code);
      },
      (errMsg) => {
        scannerAimFrame.classList.add('hidden');
        scannerAimFrame.classList.remove('scanning', 'detected');
        hideScannerHint();
        updateScannerControlsUI(null);
        scannerCameraMsg.textContent = errMsg;
        scannerCameraMsg.classList.remove('hidden');
        scannerToggleCamBtn.textContent = '📷 Activer la caméra';
      },
      {
        allowExtraFormats: Boolean(settings.allowExtraFormats),
        preferredCameraId: settings.preferredCameraId || '',
        onCapabilitiesChange: updateScannerControlsUI,
        onHint: showScannerHint,
      }
    );

    if (started) {
      scannerAimFrame.classList.remove('hidden');
      scannerAimFrame.classList.add('scanning');
      scannerToggleCamBtn.textContent = '⏸️ Couper la caméra';
    } else {
      scannerAimFrame.classList.add('hidden');
      scannerAimFrame.classList.remove('scanning', 'detected');
      scannerToggleCamBtn.textContent = '📷 Activer la caméra';
    }
  }

  async function openScannerModal(mode = 'consume', { returnToProductModal = false } = {}) {
    ui.scannerMode = mode;
    ui.scannerOpen = true;
    ui.scannerReturnToProductModal = returnToProductModal;
    ui.scanLookupToken += 1;
    abortActiveLookup();
    updateScannerModeUI();
    hideScannerResultCard();
    hideScannerHint();
    scannerResultEl.innerHTML = '';
    manualBarcodeInput.value = '';
    scannerModal.classList.remove('hidden');
    syncModalBodyLock();
    syncWakeLock();
    resetScanCooldown();
    resumeScanning();
    await startCameraInModal();
  }

  async function closeScannerModal() {
    const shouldReopenProduct = ui.scannerReturnToProductModal;
    ui.scannerOpen = false;
    ui.scannerReturnToProductModal = false;
    ui.scanLookupToken += 1;
    clearTimeout(ui.burstResumeTimer);
    clearTimeout(ui.aimFlashTimer);
    abortActiveLookup();
    hideScannerHint();
    updateScannerControlsUI(null);
    scannerAimFrame.classList.add('hidden');
    scannerAimFrame.classList.remove('scanning', 'detected');
    if (scannerCameraBox) scannerCameraBox.classList.remove('compact');
    await stopScanner();
    scannerModal.classList.add('hidden');
    if (shouldReopenProduct) {
      productModal.classList.remove('hidden');
    }
    syncModalBodyLock();
    syncWakeLock();
  }

  // --- Event Delegation: Navigation & Header ---

  document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.tab = btn.dataset.tab;
      renderActiveView();
    });
  });

  document.getElementById('nav-scan-fab').addEventListener('click', () => {
    const defaultMode = ui.tab === 'shopping' ? 'cart' : 'consume';
    openScannerModal(defaultMode);
  });

  headerSyncPill.addEventListener('click', () => {
    if (getSyncState().status === 'auth_required') {
      openAuthModal();
      return;
    }
    ui.tab = 'settings';
    renderActiveView();
  });

  headerLowPill.addEventListener('click', () => {
    ui.tab = 'stock';
    ui.stockStatusFilter = 'low';
    ui.stockCategoryFilter = 'all';
    ui.stockLocationFilter = 'all';
    renderActiveView();
  });

  // --- Event Delegation: Main Content ---

  mainEl.addEventListener('click', async (e) => {
    // Close quick-shop suggestions when clicking outside autocomplete
    if (!e.target.closest('.autocomplete-wrap')) {
      hideQuickShopSuggestions();
    }

    const statusFilterBtn = e.target.closest('[data-stock-status]');
    if (statusFilterBtn) {
      ui.stockStatusFilter = statusFilterBtn.dataset.stockStatus;
      renderActiveView();
      return;
    }

    const locFilterBtn = e.target.closest('[data-stock-location]');
    if (locFilterBtn) {
      ui.stockLocationFilter = locFilterBtn.dataset.stockLocation;
      renderActiveView();
      return;
    }

    const catFilterBtn = e.target.closest('[data-stock-cat]');
    if (catFilterBtn) {
      ui.stockCategoryFilter = catFilterBtn.dataset.stockCat;
      renderActiveView();
      return;
    }

    const historyFilterBtn = e.target.closest('[data-history-filter]');
    if (historyFilterBtn) {
      ui.historyFilter = historyFilterBtn.dataset.historyFilter;
      renderActiveView();
      return;
    }

    const subTabBtn = e.target.closest('[data-shop-subtab]');
    if (subTabBtn) {
      ui.shoppingSubTab = subTabBtn.dataset.shopSubtab;
      renderActiveView();
      return;
    }

    const actionBtn = e.target.closest('[data-action]');
    if (!actionBtn) return;

    const action = actionBtn.dataset.action;
    const id = actionBtn.dataset.id;

    if (action === 'stock-minus') {
      const res = adjustStock(id, -1, 'manual');
      if (res && res.appliedDelta < 0) {
        const msg = res.autoAddedToShopping
          ? `−1 ${res.product.name} (ajouté aux courses)`
          : `−1 ${res.product.name} (reste ${res.product.stock_qty})`;
        showToast(msg, {
          variant: res.autoAddedToShopping ? 'warn' : 'default',
          undoLabel: 'Annuler',
          onUndo: () => {
            restoreProductSnapshot(id, res.previousSnapshot);
            showToast(`"${res.product.name}" restauré`, { variant: 'success' });
          },
          duration: 4500,
        });
      }
    } else if (action === 'stock-plus') {
      adjustStock(id, 1, 'manual');
    } else if (action === 'toggle-opened') {
      const updated = toggleProductOpened(id);
      if (updated) {
        showToast(updated.is_opened ? `"${updated.name}" marqué entamé` : `"${updated.name}" marqué fermé`);
      }
    } else if (action === 'add-prod-to-shop') {
      const p = findProductById(id);
      if (p) {
        const existing = findShoppingItemMatch({ product_id: p.id, barcode: p.barcode, name: p.name });
        if (existing) {
          showToast(`"${p.name}" est déjà dans tes courses`);
        } else {
          const suggestedQty =
            p.target_stock && p.target_stock > p.stock_qty
              ? Math.max(1, p.target_stock - p.stock_qty)
              : Math.max(1, p.pack_size || 1);
          addShoppingItem({
            product_id: p.id,
            barcode: p.barcode,
            name: p.name,
            brand: p.brand,
            category: p.category,
            image_url: p.image_url,
            pack_size: p.pack_size || 1,
            qty: suggestedQty,
            status: 'todo',
          });
          showToast(`"${p.name}" ajouté aux courses`, { variant: 'success' });
        }
      }
    } else if (action === 'reset-stock-filters') {
      ui.stockSearch = '';
      ui.stockStatusFilter = 'all';
      ui.stockLocationFilter = 'all';
      ui.stockCategoryFilter = 'all';
      renderActiveView();
    } else if (action === 'edit-product') {
      const product = findProductById(id);
      if (product) openProductModal(product);
    } else if (action === 'new-product') {
      openProductModal(null);
    } else if (action === 'open-scan-consume') {
      openScannerModal('consume');
    } else if (action === 'open-scan-add') {
      openScannerModal('add');
    } else if (action === 'open-scan-cart') {
      openScannerModal('cart');
    } else if (action === 'goto-cart') {
      ui.tab = 'shopping';
      ui.shoppingSubTab = 'in_cart';
      renderActiveView();
    } else if (action === 'toggle-wakelock') {
      const next = !getState().settings.wakeLockEnabled;
      updateSettings({ wakeLockEnabled: next });
      await syncWakeLock();
      showToast(next ? '☀️ Écran actif en courses et au scanner' : '🌙 Mise en veille normale');
    } else if (action === 'share-shopping-list') {
      const text = buildShareShoppingText();
      if (!text) {
        showToast('Ta liste de courses est vide');
        return;
      }
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Liste de courses', text });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(text);
          showToast('Liste copiée dans le presse-papiers !', { variant: 'success' });
          return;
        } catch {
          // Fallback prompt below
        }
      }
      prompt('Copie ta liste de courses :', text);
    } else if (action === 'pick-shop-suggestion') {
      const p = findProductById(id);
      if (p) {
        const nameEl = document.getElementById('quick-shop-name');
        const catEl = document.getElementById('quick-shop-cat');
        if (nameEl) nameEl.value = p.name;
        if (catEl) catEl.value = p.category || 'Épicerie';
        ui.manualCat.quickShop = true;
        ui.quickShopSelectedProduct = {
          id: p.id,
          barcode: p.barcode || null,
          name: p.name,
          brand: p.brand || '',
          category: p.category || 'Épicerie',
          image_url: p.image_url || '',
          pack_size: p.pack_size || 1,
        };
        hideQuickShopSuggestions();
        const qtyEl = document.getElementById('quick-shop-qty');
        if (qtyEl) qtyEl.focus();
      }
    } else if (action === 'add-smart-product') {
      const p = findProductById(id);
      if (p) {
        const qty =
          p.target_stock && p.target_stock > p.stock_qty
            ? Math.max(1, p.target_stock - p.stock_qty)
            : Math.max(1, p.pack_size || 1);
        addShoppingItem({
          product_id: p.id,
          barcode: p.barcode,
          name: p.name,
          brand: p.brand,
          category: p.category,
          image_url: p.image_url,
          pack_size: p.pack_size || 1,
          qty,
          status: 'todo',
        });
        showToast(`"${p.name}" ajouté à À acheter`, { variant: 'success' });
      }
    } else if (action === 'add-low-to-list') {
      const added = addLowStockItemsToShopping();
      showToast(`${added} produit(s) ajouté(s) à la liste de courses`, { variant: 'success' });
    } else if (action === 'shop-minus') {
      const item = getState().shoppingItems.find((s) => s.id === id);
      if (item && item.qty > 1) updateShoppingItem(id, { qty: item.qty - 1 });
    } else if (action === 'shop-plus') {
      const item = getState().shoppingItems.find((s) => s.id === id);
      if (item) updateShoppingItem(id, { qty: item.qty + 1 });
    } else if (action === 'move-to-cart') {
      const item = getState().shoppingItems.find((s) => s.id === id);
      updateShoppingItem(id, { status: 'in_cart' });
      showToast(item ? `"${item.name}" dans Mon Caddie` : 'Déplacé dans Mon Caddie', { variant: 'success' });
    } else if (action === 'move-to-todo') {
      updateShoppingItem(id, { status: 'todo' });
      showToast('Remis dans la liste de courses');
    } else if (action === 'delete-shop') {
      const deletedItem = getState().shoppingItems.find((s) => s.id === id);
      deleteShoppingItem(id);
      if (deletedItem) {
        showToast(`"${deletedItem.name}" retiré`, {
          undoLabel: 'Annuler',
          onUndo: () => addShoppingItem({ ...deletedItem }, { replaceQty: true }),
        });
      }
    } else if (action === 'cart-set-pack') {
      const pack = parseInt(actionBtn.dataset.pack, 10) || 1;
      updateShoppingItem(id, { qty: pack });
    } else if (action === 'cart-set-dlc') {
      const days = actionBtn.dataset.days;
      const iso = days === 'clear' ? null : addDaysIso(days);
      setShoppingItemExpiry(id, iso);
    } else if (action === 'validate-cart-item') {
      const qtyInput = mainEl.querySelector(`input[data-action="cart-qty-input"][data-id="${id}"]`);
      if (qtyInput) {
        const liveQty = Math.max(1, parseInt(qtyInput.value, 10) || 1);
        updateShoppingItem(id, { qty: liveQty });
      }
      const res = validateCartItem(id);
      if (res) {
        showToast(`+${res.qtyAdded} ${res.product.name} mis en stock !`, {
          variant: 'success',
          undoLabel: 'Annuler',
          onUndo: () => {
            if (res.undoSnapshot) {
              restoreCartValidationSnapshot(res.undoSnapshot);
              showToast('Validation annulée');
            }
          },
          duration: 5000,
        });
      }
    } else if (action === 'validate-all-cart') {
      mainEl.querySelectorAll('input[data-action="cart-qty-input"]').forEach((inp) => {
        const itemId = inp.dataset.id;
        const liveQty = Math.max(1, parseInt(inp.value, 10) || 1);
        const current = getState().shoppingItems.find((s) => s.id === itemId);
        if (itemId && current && current.qty !== liveQty) {
          updateShoppingItem(itemId, { qty: liveQty });
        }
      });
      const res = validateAllCartItems();
      if (res && res.countItems > 0) {
        showToast(`${res.totalPieces} pièce(s) rangée(s) en stock !`, {
          variant: 'success',
          undoLabel: 'Annuler',
          onUndo: () => {
            if (res.undoSnapshot) {
              restoreCartValidationSnapshot(res.undoSnapshot);
              showToast('Validation du caddie annulée');
            }
          },
          duration: 5500,
        });
      }
    } else if (action === 'set-theme') {
      const theme = actionBtn.dataset.theme || 'auto';
      updateSettings({ theme });
      applyTheme(theme);
    } else if (action === 'aisle-up' || action === 'aisle-down') {
      const idx = parseInt(actionBtn.dataset.idx, 10);
      const list = getOrderedAisles().slice();
      const targetIdx = action === 'aisle-up' ? idx - 1 : idx + 1;
      if (idx >= 0 && targetIdx >= 0 && targetIdx < list.length) {
        const tmp = list[idx];
        list[idx] = list[targetIdx];
        list[targetIdx] = tmp;
        updateSettings({ aisleOrder: list });
      }
    } else if (action === 'aisle-reset') {
      updateSettings({ aisleOrder: [...AISLE_ORDER] });
      showToast('Ordre des rayons réinitialisé');
    } else if (action === 'process-pending-lookups') {
      showToast('Enrichissement en cours...');
      const res = await processPendingLookups();
      showToast(
        res.enriched > 0
          ? `${res.enriched} article(s) enrichi(s) !${res.remaining > 0 ? ` (${res.remaining} restant(s))` : ''}`
          : res.remaining > 0
            ? `Aucun résultat pour l'instant (${res.remaining} en attente)`
            : 'Tous les articles en attente ont été traités',
        { variant: res.enriched > 0 ? 'success' : 'default' }
      );
    } else if (action === 'reclassify-products') {
      const updated = reclassifyAllProducts();
      showToast(
        updated > 0 ? `${updated} produit(s) rangé(s) automatiquement !` : 'Tous tes produits sont déjà bien classés',
        { variant: 'success' }
      );
    } else if (action === 'load-demo') {
      const count = loadDemoData();
      showToast(count > 0 ? `${count} produits d'exemple ajoutés` : 'Les exemples sont déjà présents', {
        variant: 'success',
      });
    } else if (action === 'auth-signout-keep') {
      await signOut({ clearLocal: false });
      showToast('Déconnecté (données locales conservées)');
      renderActiveView();
    } else if (action === 'auth-signout-clear') {
      if (confirm('Te déconnecter et effacer les données locales de cet appareil ?')) {
        await signOut({ clearLocal: true });
        showToast('Déconnecté et données locales effacées');
        renderActiveView();
      }
    } else if (action === 'settings-signup') {
      const emailEl = document.getElementById('settings-auth-email');
      const passEl = document.getElementById('settings-auth-password');
      const email = emailEl ? emailEl.value : '';
      const pass = passEl ? passEl.value : '';
      showToast('Création du compte...');
      const res = await signUpWithPassword(email, pass);
      if (res.ok) {
        showToast(res.message || 'Compte créé et connecté !', { variant: 'success', duration: 5000 });
        renderActiveView();
      } else {
        showToast(res.message, { variant: 'error', duration: 5200 });
      }
    } else if (action === 'sync-now') {
      const r = await syncNow();
      if (r.ok) showToast('Synchronisation terminée', { variant: 'success' });
      else if (r.message) showToast(r.message, { variant: 'error' });
    } else if (action === 'disconnect-sb') {
      disconnectSupabase();
      showToast('Synchronisation Supabase déconnectée');
      renderActiveView();
    } else if (action === 'copy-phone-link') {
      const link = buildPhoneConfigLink();
      if (!link) {
        showToast(
          "Déploie d'abord le dossier en HTTPS pour générer le lien smartphone. Supabase est déjà pré-configuré !",
          { duration: 4800 }
        );
      } else if (navigator.clipboard) {
        navigator.clipboard
          .writeText(link)
          .then(() => showToast('Lien de config copié ! Ouvre-le sur ton téléphone.', { variant: 'success' }))
          .catch(() => prompt('Copie ce lien pour ton smartphone :', link));
      } else {
        prompt('Copie ce lien pour ton smartphone :', link);
      }
    } else if (action === 'export-json') {
      const blob = new Blob([exportBackupJson()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `organisateur-maison-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } else if (action === 'import-json-merge') {
      ui.pendingImportMode = 'merge';
      const fileInput = document.getElementById('import-json-file');
      if (fileInput) fileInput.click();
    } else if (action === 'import-json-replace') {
      if (
        !confirm(
          'Remplacer TOUTES les données locales par le fichier JSON sélectionné ? (Utilise plutôt Fusionner pour éviter toute perte.)'
        )
      ) {
        return;
      }
      ui.pendingImportMode = 'replace';
      const fileInput = document.getElementById('import-json-file');
      if (fileInput) fileInput.click();
    } else if (action === 'stock-search-clear') {
      ui.stockSearch = '';
      renderActiveView();
    } else if (action === 'history-search-clear') {
      ui.historySearch = '';
      renderActiveView();
    }
  });

  mainEl.addEventListener('input', (e) => {
    if (e.target.id === 'stock-search') {
      ui.stockSearch = e.target.value;
      updateStockCardsOnly();
      return;
    }
    if (e.target.id === 'history-search') {
      ui.historySearch = e.target.value;
      updateHistoryListOnly();
      return;
    }
    if (e.target.id === 'quick-shop-name') {
      const val = e.target.value;
      if (ui.quickShopSelectedProduct && normalizeText(val) !== normalizeText(ui.quickShopSelectedProduct.name)) {
        ui.quickShopSelectedProduct = null;
      }
      updateQuickShopSuggestions(val);
      if (!ui.manualCat.quickShop) {
        const inferred = inferCategory(val);
        const catEl = document.getElementById('quick-shop-cat');
        if (inferred && catEl) {
          catEl.value = inferred;
        }
      }
    }
  });

  mainEl.addEventListener('change', async (e) => {
    if (e.target.id === 'stock-sort') {
      ui.stockSort = e.target.value;
      renderActiveView();
      return;
    }
    if (e.target.id === 'quick-shop-cat') {
      ui.manualCat.quickShop = true;
      return;
    }

    if (e.target.dataset.action === 'cart-qty-input') {
      const id = e.target.dataset.id;
      const val = Math.max(1, parseInt(e.target.value, 10) || 1);
      updateShoppingItem(id, { qty: val });
      return;
    }

    if (e.target.dataset.action === 'cart-dlc-input') {
      const id = e.target.dataset.id;
      const val = e.target.value || null;
      e.target.blur();
      setShoppingItemExpiry(id, val);
      return;
    }

    if (e.target.dataset.setting) {
      const key = e.target.dataset.setting;
      const val = Boolean(e.target.checked);
      updateSettings({ [key]: val });
      if (key === 'wakeLockEnabled') {
        syncWakeLock();
      }
      return;
    }

    if (e.target.id === 'import-json-file' && e.target.files && e.target.files[0]) {
      const mode = ui.pendingImportMode || 'merge';
      try {
        const text = await e.target.files[0].text();
        const res = importBackupJson(text, mode);
        showToast(
          mode === 'replace'
            ? `Sauvegarde remplacée (${res.productsCount} produits)`
            : `Sauvegarde fusionnée (${res.productsCount} produits)`,
          { variant: 'success' }
        );
      } catch (err) {
        showToast(err.message || "Échec de l'import JSON", { variant: 'error' });
      } finally {
        e.target.value = '';
        ui.pendingImportMode = 'merge';
      }
    }
  });

  mainEl.addEventListener('submit', async (e) => {
    if (e.target.id === 'quick-shop-form') {
      e.preventDefault();
      const nameEl = document.getElementById('quick-shop-name');
      const qtyEl = document.getElementById('quick-shop-qty');
      const catEl = document.getElementById('quick-shop-cat');
      const name = nameEl.value.trim();
      if (!name) return;

      const selected = ui.quickShopSelectedProduct;
      const matched =
        selected && normalizeText(selected.name) === normalizeText(name)
          ? selected
          : typeof findProductByName === 'function'
            ? findProductByName(name)
            : null;

      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      addShoppingItem({
        product_id: matched ? matched.id : null,
        barcode: matched ? matched.barcode || null : null,
        brand: matched ? matched.brand || '' : '',
        image_url: matched ? matched.image_url || '' : '',
        pack_size: matched ? matched.pack_size || 1 : 1,
        name,
        qty: Math.max(1, parseInt(qtyEl.value, 10) || 1),
        category: catEl.value,
        status: 'todo',
      });
      ui.manualCat.quickShop = false;
      ui.quickShopSelectedProduct = null;
      hideQuickShopSuggestions();
      showToast(`"${name}" ajouté à la liste`, { variant: 'success' });
      return;
    }

    if (e.target.id === 'proxy-settings-form') {
      e.preventDefault();
      const input = document.getElementById('setting-proxy-url');
      const url = input ? input.value.trim() : '';
      if (url && !/^https:\/\//i.test(url)) {
        showToast("L'URL du proxy doit commencer par https://", { variant: 'warn' });
        return;
      }
      if (input) input.blur();
      updateSettings({ lookupProxyUrl: url });
      showToast(url ? 'URL proxy enregistrée' : 'URL proxy effacée', { variant: 'success' });
      return;
    }

    if (e.target.id === 'settings-auth-form') {
      e.preventDefault();
      const email = document.getElementById('settings-auth-email').value;
      const pass = document.getElementById('settings-auth-password').value;
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      showToast('Connexion en cours...');
      const res = await signInWithPassword(email, pass);
      if (res.ok) {
        showToast('Connecté et synchronisé !', { variant: 'success' });
        renderActiveView();
      } else {
        showToast(res.message, { variant: 'error', duration: 5200 });
      }
      return;
    }

    if (e.target.id === 'supabase-form') {
      e.preventDefault();
      const url = document.getElementById('sb-url').value;
      const key = document.getElementById('sb-key').value;
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      showToast('Test de connexion Supabase...');
      const res = await saveAndConnectSupabase(url, key);
      if (res.ok) {
        showToast('Supabase connecté et synchronisé !', { variant: 'success' });
        renderActiveView();
      } else {
        showToast(res.message, { variant: 'error', duration: 5200 });
      }
    }
  });

  // --- Scanner Modal Events ---

  scannerCloseBtn.addEventListener('click', closeScannerModal);
  scannerModal.addEventListener('click', (e) => {
    if (e.target === scannerModal) closeScannerModal();
  });

  document.querySelectorAll('.mode-btn[data-scan-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.scannerMode = btn.dataset.scanMode;
      ui.scannerReturnToProductModal = false;
      ui.scanLookupToken += 1;
      clearTimeout(ui.burstResumeTimer);
      abortActiveLookup();
      updateScannerModeUI();
      hideScannerResultCard();
      hideScannerHint();
      resetScanCooldown();
      resumeScannerWithVisual();
    });
  });

  scannerBurstBtn.addEventListener('click', () => {
    const next = !getState().settings.fastScanMode;
    updateSettings({ fastScanMode: next });
    updateBurstUI();
    showToast(next ? '⚡ Mode scan rafale activé' : 'Mode scan rafale désactivé');
  });

  if (scannerTorchBtn) {
    scannerTorchBtn.addEventListener('click', async () => {
      await toggleTorch();
    });
  }

  if (scannerZoomGroup) {
    scannerZoomGroup.addEventListener('click', async (e) => {
      const zBtn = e.target.closest('[data-zoom]');
      if (!zBtn) return;
      await setZoom(Number(zBtn.dataset.zoom));
    });
  }

  if (scannerSwitchCamBtn) {
    scannerSwitchCamBtn.addEventListener('click', async () => {
      const nextId = await switchCamera();
      if (nextId) {
        updateSettings({ preferredCameraId: nextId });
        showToast('Objectif caméra changé');
      }
    });
  }

  if (scannerPhotoBtn && scannerPhotoInput) {
    scannerPhotoBtn.addEventListener('click', () => {
      scannerPhotoInput.click();
    });

    scannerPhotoInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      showToast('Analyse de la photo...');
      const res = await scanImageFile(file, {
        allowExtraFormats: Boolean(getState().settings.allowExtraFormats),
      });
      if (!res || !res.ok || !res.code) {
        showToast((res && res.reason) || 'Aucun code-barres détecté sur cette photo.', {
          variant: 'warn',
          duration: 4200,
        });
        return;
      }
      handleBarcodeScanned(res.code);
    });
  }

  manualBarcodeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = normalizeBarcode(manualBarcodeInput.value);
    if (code) handleBarcodeScanned(code);
  });

  scannerDemoBtn.addEventListener('click', () => {
    const sampleCodes = ['3017620422003', '3274080005003', '3038350013705', '3029330003533'];
    const code = sampleCodes[Math.floor(Math.random() * sampleCodes.length)];
    manualBarcodeInput.value = code;
    handleBarcodeScanned(code);
  });

  scannerToggleCamBtn.addEventListener('click', async () => {
    if (isScannerRunning()) {
      await stopScanner();
      scannerAimFrame.classList.add('hidden');
      scannerAimFrame.classList.remove('scanning', 'detected');
      hideScannerHint();
      updateScannerControlsUI(null);
      scannerCameraMsg.textContent =
        'Caméra en pause. Saisis un code-barres ci-dessus, prends une photo ou réactive la caméra.';
      scannerCameraMsg.classList.remove('hidden');
      scannerToggleCamBtn.textContent = '📷 Activer la caméra';
    } else {
      await startCameraInModal();
    }
  });

  scannerResultEl.addEventListener('click', (e) => {
    if (e.target.id === 'scan-qty-minus') {
      const input = document.getElementById('scan-res-qty');
      if (input) input.value = String(Math.max(1, (parseInt(input.value, 10) || 1) - 1));
      return;
    }
    if (e.target.id === 'scan-qty-plus') {
      const input = document.getElementById('scan-res-qty');
      if (input) input.value = String((parseInt(input.value, 10) || 1) + 1);
      return;
    }
    if (e.target.id === 'scan-pack-btn') {
      const input = document.getElementById('scan-res-qty');
      if (input) input.value = String(parseInt(e.target.dataset.pack, 10) || 1);
      return;
    }
    const dlcBtn = e.target.closest('[data-scan-dlc-days]');
    if (dlcBtn) {
      const expInput = document.getElementById('scan-res-expiry');
      if (expInput) {
        const days = dlcBtn.dataset.scanDlcDays;
        expInput.value = days === 'clear' ? '' : addDaysIso(days);
      }
      return;
    }

    const btn = e.target.closest('[data-scan-action]');
    if (!btn) return;
    const act = btn.dataset.scanAction;
    const id = btn.dataset.id;

    if (act === 'skip-lookup') {
      abortActiveLookup();
      return;
    }

    if (act === 'retry-lookup') {
      if (ui.lastScanResult && ui.lastScanResult.barcode) {
        handleBarcodeScanned(ui.lastScanResult.barcode, { skipCache: true });
      }
      return;
    }

    if (act === 'mark-opened-only') {
      if (ui.lastConsumeUndo && ui.lastConsumeUndo.productId === id && ui.lastConsumeUndo.snapshot) {
        restoreProductSnapshot(id, ui.lastConsumeUndo.snapshot);
        ui.lastConsumeUndo = null;
      }
      const updated = toggleProductOpened(id, true);
      if (updated) {
        showToast(`✂️ "${updated.name}" marqué entamé (stock : ${updated.stock_qty})`, { variant: 'success' });
      }
      hideScannerResultCard();
      resetScanCooldown();
      resumeScannerWithVisual();
      return;
    }

    if (act === 'quick-link-shop') {
      const base = ui.lastScanResult || {};
      const res = linkBarcodeToShoppingItem(id, base.barcode, base.online || null);
      if (res) {
        const settings = getState().settings;
        playBeep('success', settings.soundEnabled);
        vibrate(40, settings.vibrateEnabled);
        showToast(`🔗 "${res.item.name}" associé et mis dans Mon Caddie !`, { variant: 'success' });
        renderScannerResultCard(`
          <div class="item-name">✅ ${escapeHtml(res.item.name)} associé &amp; ajouté au caddie</div>
          <p class="muted-text">Code mémorisé pour tes prochaines courses.</p>
          <div class="scan-res-actions">
            <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
          </div>
        `);
        refreshScanCooldown(base.barcode);
        resumeScannerWithVisual();
      }
      return;
    }

    if (act === 'quick-link-product') {
      const base = ui.lastScanResult || {};
      const linked = linkBarcodeToProduct(id, base.barcode, base.online || null);
      if (linked) {
        const settings = getState().settings;
        playBeep('success', settings.soundEnabled);
        vibrate(40, settings.vibrateEnabled);
        addShoppingItem(
          {
            product_id: linked.id,
            barcode: linked.barcode || base.barcode,
            name: linked.name,
            brand: linked.brand,
            category: linked.category,
            image_url: linked.image_url,
            pack_size: linked.pack_size || 1,
            qty: 1,
            status: 'in_cart',
          },
          { replaceQty: false }
        );
        showToast(`🔗 "${linked.name}" associé et mis dans Mon Caddie !`, { variant: 'success' });
        renderScannerResultCard(`
          <div class="item-name">✅ ${escapeHtml(linked.name)} associé &amp; ajouté au caddie</div>
          <p class="muted-text">Code mémorisé pour tes prochaines courses.</p>
          <div class="scan-res-actions">
            <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
          </div>
        `);
        refreshScanCooldown(base.barcode);
        resumeScannerWithVisual();
      }
      return;
    }

    if (act === 'quick-link-consume') {
      const base = ui.lastScanResult || {};
      const linked = linkBarcodeToProduct(id, base.barcode, base.online || null);
      if (linked) {
        const settings = getState().settings;
        if (linked.stock_qty > 0) {
          const res = adjustStock(linked.id, -1, 'scan_consume');
          playBeep('consume', settings.soundEnabled);
          vibrate([40, 40, 40], settings.vibrateEnabled);
          showToast(`🔗 Code lié à "${linked.name}" (−1, reste ${res.product.stock_qty})`, {
            variant: 'success',
            undoLabel: 'Annuler',
            onUndo: () => restoreProductSnapshot(linked.id, res.previousSnapshot),
            duration: 4500,
          });
        } else {
          playBeep('success', settings.soundEnabled);
          showToast(`🔗 Code lié à "${linked.name}"`, { variant: 'success' });
        }
        hideScannerResultCard();
        refreshScanCooldown(base.barcode);
        resumeScannerWithVisual();
      }
      return;
    }

    if (act === 'name-later') {
      const base = ui.lastScanResult || {};
      const code = base.barcode || '';
      const shortSuffix = code ? code.slice(-4) : '0000';
      const placeholderName = `Article à nommer • …${shortSuffix}`;
      const catEl = document.getElementById('scan-res-cat');
      const qtyEl = document.getElementById('scan-res-qty');
      const category = catEl ? catEl.value : 'Autres';
      const qty = Math.max(1, parseInt(qtyEl ? qtyEl.value : '1', 10) || 1);

      const created = upsertProduct(
        {
          barcode: base.isVariableWeight ? null : code || null,
          variable_weight_prefix: base.isVariableWeight ? base.variablePrefix : null,
          name: placeholderName,
          brand: base.brand || '',
          category,
          image_url: base.image_url || '',
          stock_qty: ui.scannerMode === 'add' ? qty : 0,
          min_stock: 1,
          pack_size: base.pack_size || 1,
          lookup_pending: Boolean(base.lookupPending),
        },
        { logReason: ui.scannerMode === 'add' ? 'purchase' : null }
      );

      if (ui.scannerMode === 'cart') {
        addShoppingItem(
          {
            product_id: created.id,
            barcode: code || null,
            name: placeholderName,
            brand: created.brand,
            category,
            image_url: created.image_url,
            pack_size: created.pack_size || 1,
            qty,
            status: 'in_cart',
          },
          { replaceQty: false }
        );
        showToast(`🛒 "${placeholderName}" mis au caddie`, { variant: 'success' });
      } else {
        showToast(`📥 "${placeholderName}" créé (+${qty})`, { variant: 'success' });
      }

      renderScannerResultCard(`
        <div class="item-name">✅ ${escapeHtml(placeholderName)} enregistré</div>
        <p class="muted-text">Tu pourras le renommer tranquillement à la maison.</p>
        <div class="scan-res-actions">
          <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
        </div>
      `);
      refreshScanCooldown(code);
      resumeScannerWithVisual();
      return;
    }

    if (act === 'consume-again') {
      const p = findProductById(id);
      const repeatCode =
        (p && p.barcode) ||
        (ui.lastConsumeUndo && ui.lastConsumeUndo.productId === id ? ui.lastConsumeUndo.barcode : null);
      if (p && repeatCode) {
        resetScanCooldown();
        resumeScannerWithVisual();
        handleBarcodeScanned(repeatCode);
      }
    } else if (act === 'undo-consume') {
      if (ui.lastConsumeUndo && ui.lastConsumeUndo.productId === id && ui.lastConsumeUndo.snapshot) {
        restoreProductSnapshot(id, ui.lastConsumeUndo.snapshot);
        ui.lastConsumeUndo = null;
      } else {
        adjustStock(id, 1, 'manual');
      }
      showToast('Consommation annulée (+1)', { variant: 'success' });
      hideScannerResultCard();
      resetScanCooldown();
      resumeScannerWithVisual();
    } else if (act === 'undo-burst-cart') {
      clearTimeout(ui.burstResumeTimer);
      const prevQty = parseInt(btn.dataset.prevQty, 10) || 0;
      if (prevQty <= 0) deleteShoppingItem(id);
      else updateShoppingItem(id, { qty: prevQty });
      showToast('Ajout au caddie annulé');
      hideScannerResultCard();
      resetScanCooldown();
      resumeScannerWithVisual();
    } else if (act === 'undo-burst-add') {
      clearTimeout(ui.burstResumeTimer);
      const addedQty = Math.max(1, parseInt(btn.dataset.addedQty, 10) || 1);
      adjustStock(id, -addedQty, 'manual');
      showToast(`Ajout au stock annulé (−${addedQty})`);
      hideScannerResultCard();
      resetScanCooldown();
      resumeScannerWithVisual();
    } else if (act === 'scan-next') {
      clearTimeout(ui.burstResumeTimer);
      abortActiveLookup();
      hideScannerResultCard();
      resetScanCooldown();
      resumeScannerWithVisual();
    } else if (act === 'add-to-todo') {
      const p = findProductById(id);
      if (p) {
        addShoppingItem({
          product_id: p.id,
          barcode: p.barcode,
          name: p.name,
          brand: p.brand,
          category: p.category,
          image_url: p.image_url,
          pack_size: p.pack_size || 1,
          qty: 1,
          status: 'todo',
        });
        showToast(`"${p.name}" ajouté à la liste de courses`, { variant: 'success' });
        hideScannerResultCard();
        resetScanCooldown();
        resumeScannerWithVisual();
      }
    } else if (act === 'quick-plus-1') {
      const res = adjustStock(id, 1, 'manual');
      if (res) {
        showToast(`+1 ${res.product.name} en stock`, { variant: 'success' });
        hideScannerResultCard();
        resetScanCooldown();
        resumeScannerWithVisual();
      }
    } else if (act === 'switch-to-add' || act === 'switch-to-cart') {
      ui.scannerMode = act === 'switch-to-cart' ? 'cart' : 'add';
      updateScannerModeUI();
      if (ui.lastScanResult && ui.lastScanResult.barcode) {
        handleBarcodeScanned(ui.lastScanResult.barcode);
      }
    }
  });

  scannerResultEl.addEventListener('input', (e) => {
    if (e.target.id === 'quick-link-filter') {
      ui.quickLinkFilter = e.target.value;
      const chipsEl = document.getElementById('quick-link-chips');
      if (chipsEl) {
        chipsEl.innerHTML = buildQuickLinkChipsHtml(ui.scannerMode, ui.quickLinkFilter);
      }
      return;
    }
    if (e.target.id === 'scan-res-name' && !ui.manualCat.scanConfirm) {
      const inferred = inferCategory(e.target.value);
      const catEl = document.getElementById('scan-res-cat');
      if (inferred && catEl) catEl.value = inferred;
    }
  });

  scannerResultEl.addEventListener('change', (e) => {
    if (e.target.id === 'scan-res-cat') {
      ui.manualCat.scanConfirm = true;
    }
  });

  scannerResultEl.addEventListener('submit', (e) => {
    if (e.target.id !== 'scan-confirm-form') return;
    e.preventDefault();
    const name = document.getElementById('scan-res-name').value.trim();
    const category = document.getElementById('scan-res-cat').value;
    const qty = Math.max(1, parseInt(document.getElementById('scan-res-qty').value, 10) || 1);
    const scanExpiryInput = document.getElementById('scan-res-expiry');
    const expiryDate = scanExpiryInput && scanExpiryInput.value ? scanExpiryInput.value : undefined;
    if (!name) return;

    const base = ui.lastScanResult || {};

    if (ui.scannerMode === 'cart') {
      let linkedProductId = base.product_id || null;
      if (!linkedProductId && (base.isVariableWeight || base.lookupPending)) {
        const createdProd = upsertProduct({
          barcode: base.isVariableWeight ? null : base.barcode || null,
          variable_weight_prefix: base.isVariableWeight ? base.variablePrefix : null,
          name,
          brand: base.brand || '',
          category,
          image_url: base.image_url || '',
          stock_qty: 0,
          min_stock: 1,
          pack_size: base.pack_size || 1,
          lookup_pending: Boolean(base.lookupPending),
        });
        linkedProductId = createdProd.id;
      }

      addShoppingItem(
        {
          product_id: linkedProductId,
          barcode: base.barcode || null,
          name,
          brand: base.brand || '',
          category,
          image_url: base.image_url || '',
          pack_size: base.pack_size || 1,
          qty,
          status: 'in_cart',
        },
        { replaceQty: false }
      );
      showToast(`🛒 +${qty} ${name} dans Mon Caddie`, { variant: 'success' });
      renderScannerResultCard(`<div class="item-name">✅ ${escapeHtml(name)} ajouté au caddie (×${qty})</div>
        <p class="muted-text">Tu peux scanner un autre produit (ou cliquer sur Suivant pour le même).</p>
        <div class="scan-res-actions">
          <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
        </div>`);
      refreshScanCooldown(base.barcode);
      resumeScannerWithVisual();
      return;
    }

    // Mode 'add': Stock direct
    let savedProductId = base.product_id || null;
    if (base.product_id) {
      const existing = findProductById(base.product_id);
      if (existing && (existing.name !== name || existing.category !== category)) {
        upsertProduct({ ...existing, name, category });
      }
      const res = expiryDate
        ? addStockWithExpiry(base.product_id, qty, expiryDate, 'purchase')
        : adjustStock(base.product_id, qty, 'purchase');
      showToast(`📥 +${qty} ${res.product.name} en stock (total : ${res.product.stock_qty})`, {
        variant: 'success',
      });
    } else {
      const created = upsertProduct(
        {
          barcode: base.isVariableWeight ? null : base.barcode || null,
          variable_weight_prefix: base.isVariableWeight ? base.variablePrefix : null,
          name,
          brand: base.brand || '',
          category,
          image_url: base.image_url || '',
          stock_qty: qty,
          min_stock: 1,
          pack_size: base.pack_size || 1,
          lookup_pending: Boolean(base.lookupPending),
          ...(expiryDate
            ? { expiry_date: expiryDate, expiry_lots: [{ date: expiryDate, qty }] }
            : {}),
        },
        { logReason: 'purchase' }
      );
      savedProductId = created.id;
      showToast(`📥 "${created.name}" créé avec ${qty} en stock`, { variant: 'success' });
    }
    if (ui.manualCat.scanConfirm && savedProductId) {
      lockProductCategory(savedProductId);
    }
    renderScannerResultCard(`<div class="item-name">✅ +${qty} ${escapeHtml(name)} ajouté au stock</div>
      <p class="muted-text">Tu peux scanner un autre produit (ou cliquer sur Suivant pour le même).</p>
      <div class="scan-res-actions">
        <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
      </div>`);
    refreshScanCooldown(base.barcode);
    resumeScannerWithVisual();
  });

  // --- Product Modal Events ---

  productCloseBtn.addEventListener('click', closeProductModal);
  productModal.addEventListener('click', (e) => {
    if (e.target === productModal) {
      closeProductModal();
      return;
    }
    const removeLotBtn = e.target.closest('[data-remove-lot-idx]');
    if (removeLotBtn) {
      const idx = parseInt(removeLotBtn.dataset.removeLotIdx, 10);
      if (!Number.isNaN(idx)) {
        const prevSum = ui.editingLots.reduce((sum, l) => sum + (parseInt(l.qty, 10) || 0), 0);
        ui.editingLots.splice(idx, 1);
        renderProductLots();
        syncStockWithLots(prevSum);
      }
      return;
    }
    const dlcBtn = e.target.closest('[data-dlc-days]');
    if (dlcBtn) {
      const days = dlcBtn.dataset.dlcDays;
      prodExpiryInput.value = days === 'clear' ? '' : addDaysIso(days);
    }
  });

  prodAddLotBtn.addEventListener('click', () => {
    const date = prodExpiryInput.value;
    if (!date) {
      showToast("Choisis d'abord une date ou clique sur +3 j / +7 j", { variant: 'warn' });
      return;
    }
    const prevSum = ui.editingLots.reduce((sum, l) => sum + (parseInt(l.qty, 10) || 0), 0);
    const qty = Math.max(1, parseInt(prodLotQtyInput.value, 10) || 1);
    const existing = ui.editingLots.find((l) => l.date === date);
    if (existing) existing.qty += qty;
    else ui.editingLots.push({ date, qty });
    ui.editingLots.sort((a, b) => a.date.localeCompare(b.date));
    prodExpiryInput.value = '';
    prodLotQtyInput.value = '1';
    renderProductLots();
    syncStockWithLots(prevSum);
  });

  prodOpenedInput.addEventListener('change', () => {
    const existing = prodIdInput.value ? findProductById(prodIdInput.value) : null;
    updateOpenedMetaDisplay(existing && existing.is_opened ? existing.opened_at : null);
  });

  prodNameInput.addEventListener('input', () => {
    if (!ui.manualCat.productModal) {
      const inferred = inferCategory(`${prodNameInput.value} ${prodBrandInput.value}`);
      if (inferred) prodCategorySelect.value = inferred;
    }
  });

  prodCategorySelect.addEventListener('change', () => {
    ui.manualCat.productModal = true;
  });

  prodScanBarcodeBtn.addEventListener('click', () => {
    productModal.classList.add('hidden');
    openScannerModal('add', { returnToProductModal: true });
  });

  prodAddShopBtn.addEventListener('click', () => {
    const id = prodIdInput.value;
    const p = id ? findProductById(id) : null;
    if (!p) return;
    const qty =
      p.target_stock && p.target_stock > p.stock_qty
        ? Math.max(1, p.target_stock - p.stock_qty)
        : Math.max(1, p.pack_size || 1);
    addShoppingItem({
      product_id: p.id,
      barcode: p.barcode,
      name: p.name,
      brand: p.brand,
      category: p.category,
      image_url: p.image_url,
      pack_size: p.pack_size || 1,
      qty,
      status: 'todo',
    });
    showToast(`"${p.name}" ajouté à ta liste de courses`, { variant: 'success' });
  });

  productForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = prodIdInput.value || null;
    const name = prodNameInput.value.trim();
    if (!name) return;

    let stockQty = Math.max(0, parseInt(prodStockInput.value, 10) || 0);
    let finalLots = ui.editingLots.map((l) => ({ date: l.date, qty: Math.max(1, parseInt(l.qty, 10) || 1) }));

    // Auto-register date typed in #prod-expiry even if user forgot to click "+ Lot"
    const pendingDate = prodExpiryInput.value ? prodExpiryInput.value.trim() : '';
    let autoAddedLot = false;
    if (pendingDate && !finalLots.some((l) => l.date === pendingDate)) {
      const lotQty = Math.max(1, parseInt(prodLotQtyInput.value, 10) || (finalLots.length === 0 ? stockQty || 1 : 1));
      finalLots.push({ date: pendingDate, qty: lotQty });
      finalLots.sort((a, b) => a.date.localeCompare(b.date));
      autoAddedLot = true;
    }

    if (autoAddedLot && stockQty === 0) {
      stockQty = finalLots.reduce((sum, l) => sum + l.qty, 0);
    } else if (stockQty === 0) {
      finalLots = [];
    } else {
      const lotsSum = finalLots.reduce((sum, l) => sum + l.qty, 0);
      if (lotsSum > stockQty) {
        let excess = lotsSum - stockQty;
        const trimmedLots = [];
        for (const lot of finalLots) {
          if (excess <= 0) {
            trimmedLots.push(lot);
          } else if (lot.qty > excess) {
            trimmedLots.push({ date: lot.date, qty: lot.qty - excess });
            excess = 0;
          } else {
            excess -= lot.qty;
          }
        }
        finalLots = trimmedLots;
      }
    }

    const targetStockRaw = prodTargetStockInput.value.trim();
    const targetStock = targetStockRaw !== '' ? Math.max(0, parseInt(targetStockRaw, 10) || 0) : null;

    const saved = upsertProduct(
      {
        id,
        name,
        brand: prodBrandInput.value.trim(),
        category: prodCategorySelect.value,
        barcode: prodBarcodeInput.value,
        stock_qty: stockQty,
        min_stock: Math.max(0, parseInt(prodMinStockInput.value, 10) || 0),
        target_stock: targetStock,
        pack_size: Math.max(1, parseInt(prodPackSizeInput.value, 10) || 1),
        location: prodLocationSelect.value || '',
        unit: prodUnitInput.value.trim() || 'pièce',
        expiry_date: finalLots.length > 0 ? finalLots[0].date : null,
        expiry_lots: finalLots,
        is_opened: stockQty > 0 ? prodOpenedInput.checked : false,
        notes: prodNotesInput.value.trim(),
      },
      { logReason: 'manual' }
    );

    if (ui.manualCat.productModal) {
      lockProductCategory(saved.id);
    }
    closeProductModal();
    showToast(`Produit "${saved.name}" enregistré`, { variant: 'success' });
  });

  prodDeleteBtn.addEventListener('click', () => {
    const id = prodIdInput.value;
    if (!id) return;
    if (confirm('Supprimer ce produit de ton stock ?')) {
      deleteProduct(id);
      closeProductModal();
      showToast('Produit supprimé');
    }
  });

  // --- Auth Modal Events ---

  authCloseBtn.addEventListener('click', closeAuthModal);
  authModal.addEventListener('click', (e) => {
    if (e.target === authModal) closeAuthModal();
  });

  authModalForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await signInWithPassword(authEmailInput.value, authPasswordInput.value);
    if (res.ok) {
      closeAuthModal();
      showToast('Connecté et synchronisé !', { variant: 'success' });
    } else {
      showToast(res.message, { variant: 'error', duration: 5200 });
    }
  });

  authSignupBtn.addEventListener('click', async () => {
    const res = await signUpWithPassword(authEmailInput.value, authPasswordInput.value);
    if (res.ok) {
      if (!res.needsConfirmation) closeAuthModal();
      showToast(res.message || 'Compte créé et connecté !', { variant: 'success', duration: 5200 });
    } else {
      showToast(res.message, { variant: 'error', duration: 5200 });
    }
  });

  // --- Global Keyboard & Visibility Accessibility (A1, A4) ---

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!authModal.classList.contains('hidden')) {
      closeAuthModal();
    } else if (!productModal.classList.contains('hidden')) {
      closeProductModal();
    } else if (!scannerModal.classList.contains('hidden')) {
      closeScannerModal();
    } else {
      hideQuickShopSuggestions();
    }
  });

  document.addEventListener('visibilitychange', () => {
    syncWakeLock();
  });

  // --- PWA Update Banner & Service Worker ---

  function showSwUpdateBanner(worker) {
    waitingServiceWorker = worker;
    if (swUpdateBanner) {
      swUpdateBanner.classList.remove('hidden');
    }
  }

  if (swUpdateReloadBtn) {
    swUpdateReloadBtn.addEventListener('click', () => {
      if (waitingServiceWorker) {
        waitingServiceWorker.postMessage({ type: 'SKIP_WAITING' });
      } else {
        window.location.reload();
      }
    });
  }

  if (
    'serviceWorker' in navigator &&
    (window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1')
  ) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swRefreshing) return;
      swRefreshing = true;
      window.location.reload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js')
        .then((reg) => {
          if (reg.waiting && navigator.serviceWorker.controller) {
            showSwUpdateBanner(reg.waiting);
          }
          reg.addEventListener('updatefound', () => {
            const newWorker = reg.installing;
            if (!newWorker) return;
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                showSwUpdateBanner(newWorker);
              }
            });
          });
        })
        .catch(() => {});
    });
  }

  // --- URL Shortcuts Handling (A4) ---

  function handleStartupUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const actionParam = params.get('action');

    if (tabParam && ['stock', 'shopping', 'history', 'settings'].includes(tabParam)) {
      ui.tab = tabParam;
    }

    let pendingScanMode = null;
    if (actionParam === 'scan-consume') {
      pendingScanMode = 'consume';
    } else if (actionParam === 'scan-cart') {
      ui.tab = 'shopping';
      pendingScanMode = 'cart';
    } else if (actionParam === 'scan-add') {
      pendingScanMode = 'add';
    }

    if (tabParam || actionParam) {
      try {
        window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
      } catch {
        // Ignore history errors on file://
      }
    }

    return pendingScanMode;
  }

  // --- Boot ---

  subscribe(renderActiveView);
  subscribeSync(renderHeaderAndNav);
  subscribeAuth(renderActiveView);

  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', () => applyTheme());
    }
  }

  (async () => {
    const pendingScanMode = handleStartupUrlParams();
    applyTheme();
    renderActiveView();
    const { importedFromHash } = await initStore();
    applyTheme();
    if (importedFromHash) {
      showToast('Configuration Supabase importée et synchronisée !', { variant: 'success', duration: 4500 });
    }
    if (pendingScanMode) {
      openScannerModal(pendingScanMode);
    }
  })();
})();
