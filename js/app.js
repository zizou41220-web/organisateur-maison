(() => {
  const OM = (window.OM = window.OM || {});
  const { AISLE_ORDER, CATEGORIES, CATEGORY_MAP } = OM.config;
  const { lookupBarcodeOnline } = OM.openfoodfacts;
  const {
    isScannerRunning,
    pauseScanning,
    refreshScanCooldown,
    resetScanCooldown,
    resumeScanning,
    startScanner,
    stopScanner,
  } = OM.scanner;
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
    findShoppingItemMatch,
    getAuthState,
    getState,
    getSupabaseConfig,
    getSyncState,
    importBackupJson,
    initStore,
    loadDemoData,
    lockProductCategory,
    reclassifyAllProducts,
    restoreProductSnapshot,
    saveAndConnectSupabase,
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
    validateAllCartToStock,
    validateCartItemToStock,
  } = OM.storage;
  const { addDaysIso, escapeHtml, formatRelativeDate, getExpiryStatus, inferCategory, normalizeBarcode, playBeep, vibrate } =
    OM.utils;

const ui = {
  tab: 'stock', // 'stock' | 'shopping' | 'history' | 'settings'
  shoppingSubTab: 'todo', // 'todo' | 'in_cart'
  stockSearch: '',
  stockFilter: 'all', // 'all' | 'low' | 'expiring' | category
  scannerOpen: false,
  scannerMode: 'consume', // 'consume' | 'cart' | 'add'
  scannerReturnToProductModal: false,
  lastScanResult: null,
  lastConsumeUndo: null,
  burstResumeTimer: null,
  scanLookupToken: 0,
  editingLots: [],
  manualCat: {
    quickShop: false,
    productModal: false,
    scanConfirm: false,
  },
};

const mainEl = document.getElementById('main-content');
const headerLowPill = document.getElementById('header-low-pill');
const headerSyncPill = document.getElementById('header-sync-pill');
const headerSyncText = document.getElementById('header-sync-text');
const navShoppingBadge = document.getElementById('nav-shopping-badge');
const toastContainer = document.getElementById('toast-container');

// Scanner modal refs
const scannerModal = document.getElementById('scanner-modal');
const scannerCloseBtn = document.getElementById('scanner-close-btn');
const scannerCameraBox = document.getElementById('scanner-camera-box');
const scannerCameraMsg = document.getElementById('scanner-camera-msg');
const scannerAimFrame = document.getElementById('scanner-aim-frame');
const scannerBurstBar = document.getElementById('scanner-burst-bar');
const scannerBurstBtn = document.getElementById('scanner-burst-btn');
const scannerDemoBtn = document.getElementById('scanner-demo-btn');
const scannerToggleCamBtn = document.getElementById('scanner-toggle-cam-btn');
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
const prodUnitInput = document.getElementById('prod-unit');
const prodExpiryInput = document.getElementById('prod-expiry');
const prodLotQtyInput = document.getElementById('prod-lot-qty');
const prodAddLotBtn = document.getElementById('prod-add-lot-btn');
const prodLotsList = document.getElementById('prod-lots-list');
const prodOpenedInput = document.getElementById('prod-opened');
const prodExpiryWrap = document.getElementById('prod-expiry-wrap');
const prodNotesInput = document.getElementById('prod-notes');
const prodDeleteBtn = document.getElementById('prod-delete-btn');
const productModalTitle = document.getElementById('product-modal-title');

// Auth modal refs
const authModal = document.getElementById('auth-modal');
const authCloseBtn = document.getElementById('auth-close-btn');
const authModalForm = document.getElementById('auth-modal-form');
const authEmailInput = document.getElementById('auth-email');
const authPasswordInput = document.getElementById('auth-password');
const authSignupBtn = document.getElementById('auth-signup-btn');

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

function getCategoryMeta(catId) {
  return CATEGORY_MAP[catId] || CATEGORY_MAP['Autres'];
}

function renderCategoryOptions(selected = 'Épicerie') {
  return CATEGORIES.map(
    (c) =>
      `<option value="${escapeHtml(c.id)}" ${c.id === selected ? 'selected' : ''}>${escapeHtml(
        `${c.emoji} ${c.label}`
      )}</option>`
  ).join('');
}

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

function getFilteredStockProducts(state) {
  const query = ui.stockSearch.trim().toLowerCase();
  return state.products
    .filter((p) => {
      if (ui.stockFilter === 'low' && p.stock_qty > p.min_stock) return false;
      if (ui.stockFilter === 'expiring') {
        if (p.stock_qty <= 0) return false;
        const exp = getExpiryStatus(p.expiry_date);
        if (!exp || (exp.state !== 'expired' && exp.state !== 'soon')) return false;
      }
      if (
        ui.stockFilter !== 'all' &&
        ui.stockFilter !== 'low' &&
        ui.stockFilter !== 'expiring' &&
        p.category !== ui.stockFilter
      ) {
        return false;
      }
      if (query) {
        const hay = `${p.name} ${p.brand} ${p.category} ${p.barcode || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const aLow = a.stock_qty <= a.min_stock ? 0 : 1;
      const bLow = b.stock_qty <= b.min_stock ? 0 : 1;
      if (aLow !== bLow) return aLow - bLow;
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
              : 'Aucun produit ne correspond à ta recherche.'
          }</p>
          ${
            state.products.length === 0
              ? `<div class="btn-row-wrap">
                  <button class="btn btn-primary" data-action="open-scan-add" type="button">📷 Scanner un produit</button>
                  <button class="btn btn-secondary" data-action="load-demo" type="button">Charger des exemples</button>
                </div>`
              : ''
          }
        </div>`;
  }

  return `<div class="card-list">${filtered
    .map((p) => {
      const cat = getCategoryMeta(p.category);
      const isLow = p.stock_qty <= p.min_stock;
      const isEmpty = p.stock_qty === 0;
      const cardCls = isEmpty ? 'is-empty' : isLow ? 'is-low' : '';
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
              isEmpty
                ? `<span class="stock-badge empty">Épuisé</span>`
                : isLow
                  ? `<span class="stock-badge low">Stock bas (seuil ${p.min_stock})</span>`
                  : ''
            }
            ${
              p.is_opened && p.stock_qty > 0
                ? `<span class="stock-badge opened">Entamé</span>`
                : ''
            }
            ${
              showExpiry && p.expiry_date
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
          </span>
        </button>
        ${
          p.stock_qty > 0
            ? `<button class="opened-toggle-btn ${p.is_opened ? 'active' : ''}" data-action="toggle-opened" data-id="${escapeHtml(
                p.id
              )}" type="button" title="${p.is_opened ? 'Marquer fermé' : 'Marquer entamé'}">✂️</button>`
            : ''
        }
        <div class="stepper">
          <button class="step-btn" data-action="stock-minus" data-id="${escapeHtml(p.id)}" type="button" aria-label="Retirer 1">−</button>
          <span class="step-val">${p.stock_qty}</span>
          <button class="step-btn" data-action="stock-plus" data-id="${escapeHtml(p.id)}" type="button" aria-label="Ajouter 1">+</button>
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
  const lowCount = state.products.filter((p) => p.stock_qty <= p.min_stock).length;
  const cartCount = state.shoppingItems.filter((s) => s.status === 'in_cart').length;
  const expiringCount = showExpiry
    ? state.products.filter((p) => {
        if (p.stock_qty <= 0) return false;
        const exp = getExpiryStatus(p.expiry_date);
        return exp && (exp.state === 'expired' || exp.state === 'soon');
      }).length
    : 0;

  const filterChips = [
    `<button class="chip-btn ${ui.stockFilter === 'all' ? 'active' : ''}" data-stock-filter="all" type="button">Tous (${state.products.length})</button>`,
    `<button class="chip-btn ${ui.stockFilter === 'low' ? 'active' : ''}" data-stock-filter="low" type="button">⚠️ Stock bas (${lowCount})</button>`,
    ...(showExpiry && expiringCount > 0
      ? [
          `<button class="chip-btn ${ui.stockFilter === 'expiring' ? 'active' : ''}" data-stock-filter="expiring" type="button">⏰ À consommer vite (${expiringCount})</button>`,
        ]
      : []),
    ...CATEGORIES.map(
      (c) =>
        `<button class="chip-btn ${ui.stockFilter === c.id ? 'active' : ''}" data-stock-filter="${escapeHtml(
          c.id
        )}" type="button">${escapeHtml(c.emoji)} ${escapeHtml(c.label)}</button>`
    ),
  ].join('');

  const cardsHtml = buildStockCardsHtml(state);

  mainEl.innerHTML = `
    <section class="summary-strip">
      <button class="summary-card" data-stock-filter="all" type="button">
        <strong>${totalPieces}</strong>
        <span>Pièces en stock</span>
      </button>
      <button class="summary-card accent-amber" data-stock-filter="low" type="button">
        <strong>${lowCount}</strong>
        <span>En stock bas</span>
      </button>
      <button class="summary-card accent-teal" data-action="goto-cart" type="button">
        <strong>${cartCount}</strong>
        <span>À ranger (caddie)</span>
      </button>
    </section>

    <div class="quick-actions-row">
      <button class="btn btn-consume" data-action="open-scan-consume" type="button">📷 Scanner conso (−1)</button>
      <button class="btn btn-secondary" data-action="new-product" type="button">+ Ajouter</button>
    </div>

    ${
      showExpiry && expiringCount > 0
        ? `<div class="banner banner-danger">
            <span>⏰ <strong>${expiringCount}</strong> produit(s) périmé(s) ou à consommer sous 3 jours.</span>
            <button class="btn btn-secondary btn-sm" data-stock-filter="expiring" type="button">Voir</button>
          </div>`
        : ''
    }

    <div class="search-box">
      <input id="stock-search" type="search" placeholder="Rechercher un produit, une marque, un code..." value="${escapeHtml(
        ui.stockSearch
      )}" />
      <button id="stock-search-clear" class="search-clear ${ui.stockSearch ? '' : 'hidden'}" data-action="stock-search-clear" type="button" aria-label="Effacer">✕</button>
    </div>

    <div class="filter-scroll">${filterChips}</div>

    <div id="stock-cards-container">${cardsHtml}</div>
  `;
}

function aisleRank(category) {
  const idx = AISLE_ORDER.indexOf(category);
  return idx === -1 ? AISLE_ORDER.length : idx;
}

function renderShoppingView() {
  const state = getState();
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

  const missingLowProducts = state.products.filter(
    (p) =>
      p.stock_qty <= p.min_stock &&
      !findShoppingItemMatch({ product_id: p.id, barcode: p.barcode, name: p.name })
  );

  const switcherHtml = `
    <div class="segmented" role="tablist">
      <button class="seg-btn ${ui.shoppingSubTab === 'todo' ? 'active' : ''}" data-shop-subtab="todo" type="button">
        📝 Liste de courses <span class="seg-count">${todoItems.length}</span>
      </button>
      <button class="seg-btn ${ui.shoppingSubTab === 'in_cart' ? 'active' : ''}" data-shop-subtab="in_cart" type="button">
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

    let todoListHtml = '';
    if (todoItems.length === 0) {
      todoListHtml = `<div class="empty-state">
            <div class="empty-state-icon">📝</div>
            <p>Ta liste de courses est vide. Ajoute des articles ci-dessus ou passe directement en mode scan caddie en magasin.</p>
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
            .map(
              (item) => `
              <article class="item-card">
                ${renderThumb(item, cat)}
                <div class="item-info">
                  <span class="item-name">${escapeHtml(item.name)}</span>
                  <span class="item-meta">
                    ${item.brand ? `<span>${escapeHtml(item.brand)}</span>` : ''}
                  </span>
                </div>
                <div class="stepper">
                  <button class="step-btn" data-action="shop-minus" data-id="${escapeHtml(item.id)}" type="button">−</button>
                  <span class="step-val">${item.qty}</span>
                  <button class="step-btn" data-action="shop-plus" data-id="${escapeHtml(item.id)}" type="button">+</button>
                </div>
                <button class="btn btn-primary btn-sm" data-action="move-to-cart" data-id="${escapeHtml(
                  item.id
                )}" type="button" title="Mettre dans le caddie">Caddie</button>
                <button class="icon-btn" data-action="delete-shop" data-id="${escapeHtml(
                  item.id
                )}" type="button" aria-label="Supprimer">🗑️</button>
              </article>`
            )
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
      ${lowBanner}
      <button class="btn btn-primary btn-block" data-action="open-scan-cart" type="button">📷 Scanner un article dans le caddie</button>
      <form id="quick-shop-form" class="quick-add-card">
        <div class="quick-add-row">
          <input id="quick-shop-name" type="text" required placeholder="Ajouter un article (ex: Tomates, Pain...)" />
          <input id="quick-shop-qty" type="number" min="1" step="1" value="1" aria-label="Quantité" />
        </div>
        <div class="quick-add-row2">
          <select id="quick-shop-cat" aria-label="Catégorie">${renderCategoryOptions('Fruits & Légumes')}</select>
          <button class="btn btn-secondary btn-sm" type="submit">+ À la liste</button>
        </div>
      </form>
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
          <p>Ton caddie est vide. Pendant tes courses, scanne chaque article mis dans le caddie, puis valide les quantités en arrivant à la maison.</p>
        </div>`
      : `<div class="card-list">${cartItems
          .map((item) => {
            const cat = getCategoryMeta(item.category);
            const linkedProduct =
              (item.product_id && findProductById(item.product_id)) ||
              (item.barcode && findProductByBarcode(item.barcode));
            const packSize =
              linkedProduct && linkedProduct.pack_size > 1
                ? linkedProduct.pack_size
                : item.pack_size > 1
                  ? item.pack_size
                  : 0;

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
                </span>
              </div>
              <div class="cart-item-actions">
                <div class="cart-item-top-actions">
                  <div class="stepper">
                    <button class="step-btn" data-action="shop-minus" data-id="${escapeHtml(item.id)}" type="button" aria-label="Diminuer la quantité">−</button>
                    <input class="step-input" type="number" min="1" step="1" value="${item.qty}" data-action="cart-qty-input" data-id="${escapeHtml(
                      item.id
                    )}" aria-label="Nombre de pièces" />
                    <button class="step-btn" data-action="shop-plus" data-id="${escapeHtml(item.id)}" type="button" aria-label="Augmenter la quantité">+</button>
                  </div>
                  <button class="icon-btn" data-action="delete-shop" data-id="${escapeHtml(
                    item.id
                  )}" type="button" aria-label="Retirer du caddie">✕</button>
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
    <div class="banner banner-info">
      <span>🏠 <strong>Retour maison :</strong> vérifie le nombre de pièces de chaque article puis valide pour l'ajouter à ton stock.</span>
    </div>
    <button class="btn btn-primary btn-block" data-action="open-scan-cart" type="button">📷 Scanner un article dans le caddie</button>
    ${cartListHtml}
    ${validateAllSticky}
  `;
}

function renderHistoryView() {
  const state = getState();
  const reasonLabel = {
    purchase: 'Achat validé',
    scan_consume: 'Consommé (scan)',
    manual: 'Ajustement',
    initial: 'Stock initial',
  };

  const listHtml =
    state.movements.length === 0
      ? `<div class="empty-state">
          <div class="empty-state-icon">🕘</div>
          <p>Aucun mouvement de stock enregistré pour le moment.</p>
        </div>`
      : `<div class="card-list">${state.movements
          .slice(0, 60)
          .map((m) => {
            const isPos = m.delta > 0;
            return `
            <div class="history-row">
              <div>
                <div class="item-name">${escapeHtml(m.product_name)}</div>
                <div class="item-meta">
                  <span>${escapeHtml(reasonLabel[m.reason] || m.reason)}</span>
                  <span>•</span>
                  <span>${escapeHtml(formatRelativeDate(m.created_at))}</span>
                </div>
              </div>
              <span class="delta-badge ${isPos ? 'pos' : 'neg'}">${isPos ? `+${m.delta}` : m.delta}</span>
            </div>`;
          })
          .join('')}</div>`;

  mainEl.innerHTML = `
    <div class="section-card">
      <h2>Historique des mouvements</h2>
      <p class="muted-text">Dernières entrées (retour de courses) et sorties (consommation au scan ou manuelle).</p>
    </div>
    ${listHtml}
  `;
}

function renderSettingsView() {
  const state = getState();
  const cfg = getSupabaseConfig();
  const sync = getSyncState();
  const auth = getAuthState();

  const authSectionHtml = cfg
    ? `<section class="section-card">
        <h2>🔐 Compte foyer (Sécurité Supabase)</h2>
        ${
          auth.user
            ? `<p class="muted-text">Connecté en tant que <strong>${escapeHtml(auth.user.email || 'Utilisateur')}</strong>.</p>
               <div class="btn-row-wrap">
                 <button class="btn btn-secondary" data-action="auth-signout" type="button">Se déconnecter</button>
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

  mainEl.innerHTML = `
    ${authSectionHtml}
    <section class="section-card">
      <h2>☁️ Synchronisation Smartphone + PC (Supabase)</h2>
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
          <input id="sb-key" type="password" placeholder="sb_publishable_... ou eyJ..." value="${escapeHtml(cfg ? cfg.anonKey : '')}" />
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
      <h2>⚙️ Préférences</h2>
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
          <strong>Afficher les dates de péremption (DLC)</strong>
          <small>Optionnel : active le champ date sur les fiches produits quand tu voudras l'utiliser.</small>
        </div>
        <input class="toggle-switch" type="checkbox" data-setting="showExpiryDates" ${
          state.settings.showExpiryDates ? 'checked' : ''
        } />
      </label>
      <label class="toggle-row">
        <div>
          <strong>⚡ Mode scan rafale (caddie / stock)</strong>
          <small>Ajoute +1 automatiquement sans confirmation pour les produits déjà connus.</small>
        </div>
        <input class="toggle-switch" type="checkbox" data-setting="fastScanMode" ${
          state.settings.fastScanMode ? 'checked' : ''
        } />
      </label>
    </section>

    <section class="section-card">
      <h2>💾 Sauvegarde &amp; Données</h2>
      <div class="btn-row-wrap">
        <button class="btn btn-secondary" data-action="reclassify-products" type="button">🏷️ Ranger auto les catégories</button>
        <button class="btn btn-secondary" data-action="export-json" type="button">⬇️ Exporter JSON</button>
        <button class="btn btn-secondary" data-action="import-json-trigger" type="button">⬆️ Importer JSON</button>
        <button class="btn btn-secondary" data-action="load-demo" type="button">🧪 Charger produits d'exemple</button>
      </div>
      <input id="import-json-file" type="file" accept="application/json,.json" class="hidden" />
    </section>
  `;
}

function renderActiveView() {
  const activeEl = document.activeElement;
  const activeId = activeEl ? activeEl.id : null;
  const selectionStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;

  // Avoid wiping active form inputs while the user is typing in them
  if (
    (ui.tab === 'settings' &&
      (activeId === 'sb-url' ||
        activeId === 'sb-key' ||
        activeId === 'settings-auth-email' ||
        activeId === 'settings-auth-password')) ||
    (activeEl && activeEl.closest && activeEl.closest('#quick-shop-form'))
  ) {
    renderHeaderAndNav();
    updateBurstUI();
    return;
  }

  renderHeaderAndNav();
  updateBurstUI();
  if (ui.tab === 'stock') renderStockView();
  else if (ui.tab === 'shopping') renderShoppingView();
  else if (ui.tab === 'history') renderHistoryView();
  else renderSettingsView();

  if (activeId === 'stock-search') {
    const searchEl = document.getElementById('stock-search');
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
}

// --- Auth Modal ---

function openAuthModal() {
  authPasswordInput.value = '';
  authModal.classList.remove('hidden');
  authEmailInput.focus();
}

function closeAuthModal() {
  authModal.classList.add('hidden');
}

// --- Product Modal ---

function renderProductLots() {
  if (!ui.editingLots || ui.editingLots.length === 0) {
    prodLotsList.innerHTML = '';
    return;
  }
  prodLotsList.innerHTML = ui.editingLots
    .map((lot, idx) => {
      const parts = String(lot.date).split('-');
      const shortDate = parts.length === 3 ? `${parts[2]}/${parts[1]}` : lot.date;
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

  if (product) {
    productModalTitle.textContent = 'Modifier le produit';
    prodIdInput.value = product.id;
    prodNameInput.value = product.name || '';
    prodBrandInput.value = product.brand || '';
    prodBarcodeInput.value = product.barcode || '';
    prodStockInput.value = String(product.stock_qty ?? 0);
    prodMinStockInput.value = String(product.min_stock ?? 1);
    prodPackSizeInput.value = String(product.pack_size ?? 1);
    prodUnitInput.value = product.unit || 'pièce';
    prodExpiryInput.value = product.expiry_date || '';
    prodOpenedInput.checked = Boolean(product.is_opened);
    ui.editingLots = Array.isArray(product.expiry_lots)
      ? product.expiry_lots.map((l) => ({ date: l.date, qty: l.qty }))
      : [];
    prodNotesInput.value = product.notes || '';
    prodDeleteBtn.classList.remove('hidden');
  } else {
    productModalTitle.textContent = 'Nouveau produit';
    prodIdInput.value = '';
    prodNameInput.value = prefill.name || '';
    prodBrandInput.value = prefill.brand || '';
    prodBarcodeInput.value = prefill.barcode || '';
    prodStockInput.value = String(prefill.stock_qty ?? 1);
    prodMinStockInput.value = String(prefill.min_stock ?? 1);
    prodPackSizeInput.value = String(prefill.pack_size ?? 1);
    prodUnitInput.value = prefill.unit || 'pièce';
    prodExpiryInput.value = prefill.expiry_date || '';
    prodOpenedInput.checked = false;
    ui.editingLots = [];
    prodNotesInput.value = '';
    prodDeleteBtn.classList.add('hidden');
  }

  prodLotQtyInput.value = '1';
  renderProductLots();
  prodExpiryWrap.classList.toggle(
    'hidden',
    !state.settings.showExpiryDates && !prodExpiryInput.value && ui.editingLots.length === 0
  );
  productModal.classList.remove('hidden');
}

function closeProductModal() {
  productModal.classList.add('hidden');
}

// --- Scanner Modal & Logic ---

function updateBurstUI() {
  if (!scannerBurstBar || !scannerBurstBtn) return;
  const showBurst = !ui.scannerReturnToProductModal && (ui.scannerMode === 'cart' || ui.scannerMode === 'add');
  scannerBurstBar.classList.toggle('hidden', !showBurst);
  const active = Boolean(getState().settings.fastScanMode);
  scannerBurstBtn.classList.toggle('active', active);
  scannerBurstBtn.textContent = active ? '⚡ Mode rafale : ON' : '⚡ Mode rafale : OFF';
}

function updateScannerModeUI() {
  document.querySelectorAll('.mode-btn[data-scan-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.scanMode === ui.scannerMode);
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

async function resolveBarcodeInfo(barcode) {
  const localProduct = findProductByBarcode(barcode);
  if (localProduct) {
    return { source: 'local', product: localProduct, barcode };
  }
  const online = await lookupBarcodeOnline(barcode);
  return { source: online.found ? 'openfoodfacts' : 'unknown', online, barcode };
}

async function handleScannedBarcode(rawCode) {
  const barcode = normalizeBarcode(rawCode);
  if (!barcode) return;

  const settings = getState().settings;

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
        if (online.found) {
          prodNameInput.value = online.name;
          if (!prodBrandInput.value) prodBrandInput.value = online.brand;
          prodCategorySelect.value = online.category;
          prodPackSizeInput.value = String(online.pack_size || 1);
          showToast(`Produit trouvé : ${online.name}`, { variant: 'success' });
        }
      }
    }
    productModal.classList.remove('hidden');
    return;
  }

  const lookupToken = ++ui.scanLookupToken;
  renderScannerResultCard(`<p class="muted-text">Recherche du code <strong>${escapeHtml(barcode)}</strong>...</p>`);
  pauseScanning();

  const info = await resolveBarcodeInfo(barcode);
  if (!ui.scannerOpen || lookupToken !== ui.scanLookupToken) return;

  if (ui.scannerMode === 'consume') {
    if (info.source === 'local') {
      const product = info.product;
      if (product.stock_qty > 0) {
        const res = adjustStock(product.id, -1, 'scan_consume');
        playBeep('consume', settings.soundEnabled);
        vibrate([40, 40, 40], settings.vibrateEnabled);

        const remaining = res.product.stock_qty;
        const undoId = product.id;
        ui.lastConsumeUndo = { productId: undoId, name: product.name, snapshot: res.previousSnapshot };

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
            <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Scanner suivant</button>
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
            <button class="btn btn-secondary btn-sm" data-scan-action="scan-next" type="button">📷 Scanner suivant</button>
          </div>
        `);
      }
      return;
    }

    // Unknown in local stock during consume mode -> propose creating or adding to shopping list
    playBeep('error', settings.soundEnabled);
    const suggestedName = info.online?.name || '';
    const suggestedBrand = info.online?.brand || '';
    const suggestedCat = info.online?.category || 'Épicerie';
    const suggestedImg = info.online?.image_url || '';

    renderScannerResultCard(`
      <div class="item-name">${
        suggestedName ? `🔍 ${escapeHtml(suggestedName)}` : `❓ Produit inconnu (${escapeHtml(barcode)})`
      }</div>
      <p class="muted-text">Ce produit n'est pas encore dans ton stock.</p>
      <div class="scan-res-actions">
        <button class="btn btn-primary btn-sm" data-scan-action="switch-to-add" type="button">📥 Créer en stock</button>
        <button class="btn btn-secondary btn-sm" data-scan-action="switch-to-cart" type="button">🛒 Mettre au caddie</button>
        <button class="btn btn-secondary btn-sm" data-scan-action="scan-next" type="button">📷 Scanner suivant</button>
      </div>
    `);
    ui.lastScanResult = {
      barcode,
      name: suggestedName,
      brand: suggestedBrand,
      category: suggestedCat,
      image_url: suggestedImg,
      pack_size: info.online?.pack_size || 1,
    };
    return;
  }

  // Modes: 'cart' (courses) or 'add' (stock direct)
  playBeep('success', settings.soundEnabled);
  vibrate(45, settings.vibrateEnabled);

  const product = info.product || null;

  // Mode scan rafale (#2) : ajout +1 instantané pour les produits déjà connus
  if (settings.fastScanMode && info.source === 'local' && product) {
    clearTimeout(ui.burstResumeTimer);
    if (ui.scannerMode === 'cart') {
      const addedItem = addShoppingItem(
        {
          product_id: product.id,
          barcode: product.barcode,
          name: product.name,
          brand: product.brand,
          category: product.category,
          image_url: product.image_url,
          qty: 1,
          status: 'in_cart',
        },
        { replaceQty: false }
      );
      renderScannerResultCard(`
        <div class="scan-res-header">
          ${renderThumb(product, getCategoryMeta(product.category))}
          <div>
            <div class="item-name">⚡ +1 ${escapeHtml(product.name)}</div>
            <div class="item-meta"><span>Dans Mon Caddie : <strong>${addedItem.qty}</strong></span></div>
          </div>
        </div>
        <div class="scan-res-actions">
          <button class="btn btn-secondary btn-sm" data-scan-action="undo-burst-cart" data-id="${escapeHtml(
            addedItem.id
          )}" data-prev-qty="${addedItem.qty - 1}" type="button">↩ Annuler</button>
          <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
        </div>
      `);
    } else {
      const res = adjustStock(product.id, 1, 'purchase');
      renderScannerResultCard(`
        <div class="scan-res-header">
          ${renderThumb(res.product, getCategoryMeta(res.product.category))}
          <div>
            <div class="item-name">⚡ +1 ${escapeHtml(res.product.name)}</div>
            <div class="item-meta"><span>Total en stock : <strong>${res.product.stock_qty}</strong></span></div>
          </div>
        </div>
        <div class="scan-res-actions">
          <button class="btn btn-secondary btn-sm" data-scan-action="undo-burst-add" data-id="${escapeHtml(
            product.id
          )}" type="button">↩ Annuler</button>
          <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Suivant</button>
        </div>
      `);
    }

    ui.burstResumeTimer = setTimeout(() => {
      if (ui.scannerOpen) {
        resetScanCooldown();
        resumeScanning();
      }
    }, 1100);
    return;
  }

  const existingShop = findShoppingItemMatch({
    product_id: product?.id,
    barcode,
    name: info.online?.name || '',
  });

  const name = product?.name || info.online?.name || '';
  const brand = product?.brand || info.online?.brand || '';
  const category = product?.category || info.online?.category || 'Épicerie';
  const image_url = product?.image_url || info.online?.image_url || '';
  const packSize = product?.pack_size || info.online?.pack_size || 1;
  const defaultQty =
    ui.scannerMode === 'cart' && existingShop && existingShop.status === 'todo'
      ? existingShop.qty
      : ui.scannerMode === 'add' && packSize > 1
        ? packSize
        : 1;

  ui.lastScanResult = {
    product_id: product?.id || null,
    barcode,
    name,
    brand,
    category,
    image_url,
    pack_size: packSize,
  };

  const isCart = ui.scannerMode === 'cart';
  const showScanExpiry = !isCart && getState().settings.showExpiryDates;
  ui.manualCat.scanConfirm = false;

  renderScannerResultCard(`
    <form id="scan-confirm-form" class="modal-form">
      <div class="item-meta">
        <span>Code : <strong>${escapeHtml(barcode)}</strong></span>
        ${
          info.source === 'local'
            ? '<span class="stock-badge expiry">Déjà dans ton catalogue</span>'
            : info.source === 'openfoodfacts'
              ? `<span class="stock-badge expiry">Trouvé via ${escapeHtml(
                  info.online?.sourceLabel || 'Open Food Facts'
                )}</span>`
              : '<span class="stock-badge low">Nouveau produit à nommer</span>'
        }
      </div>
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
            <button class="step-btn" id="scan-qty-minus" type="button">−</button>
            <input class="step-input" id="scan-res-qty" type="number" min="1" step="1" value="${defaultQty}" />
            <button class="step-btn" id="scan-qty-plus" type="button">+</button>
          </div>
        </label>
      </div>
      ${
        showScanExpiry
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
      ${
        packSize > 1
          ? `<div class="scan-res-actions">
              <button class="chip-btn" id="scan-pack-btn" data-pack="${packSize}" type="button">Pack de ${packSize} pièces</button>
            </div>`
          : ''
      }
      <button class="btn ${isCart ? 'btn-primary' : 'btn-success'} btn-block" type="submit">
        ${isCart ? '🛒 Ajouter au caddie' : '📥 Ajouter au stock'}
      </button>
    </form>
  `);
}

async function startCameraInModal() {
  scannerCameraMsg.classList.add('hidden');
  scannerAimFrame.classList.add('hidden');
  scannerToggleCamBtn.textContent = '⏸️ Couper la caméra';
  const started = await startScanner(
    'scanner-reader',
    (code) => {
      handleScannedBarcode(code);
    },
    (errMsg) => {
      scannerAimFrame.classList.add('hidden');
      scannerCameraMsg.textContent = errMsg;
      scannerCameraMsg.classList.remove('hidden');
      scannerToggleCamBtn.textContent = '📷 Activer la caméra';
    }
  );
  if (started) {
    scannerAimFrame.classList.remove('hidden');
    scannerToggleCamBtn.textContent = '⏸️ Couper la caméra';
  } else {
    scannerAimFrame.classList.add('hidden');
    scannerToggleCamBtn.textContent = '📷 Activer la caméra';
  }
}

async function openScannerModal(mode = 'consume', { returnToProductModal = false } = {}) {
  ui.scannerMode = mode;
  ui.scannerOpen = true;
  ui.scannerReturnToProductModal = returnToProductModal;
  ui.scanLookupToken += 1;
  updateScannerModeUI();
  hideScannerResultCard();
  scannerResultEl.innerHTML = '';
  manualBarcodeInput.value = '';
  scannerModal.classList.remove('hidden');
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
  scannerAimFrame.classList.add('hidden');
  if (scannerCameraBox) scannerCameraBox.classList.remove('compact');
  await stopScanner();
  scannerModal.classList.add('hidden');
  if (shouldReopenProduct) {
    productModal.classList.remove('hidden');
  }
}

// --- Event Delegation ---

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
  ui.stockFilter = 'low';
  renderActiveView();
});

mainEl.addEventListener('click', (e) => {
  const filterBtn = e.target.closest('[data-stock-filter]');
  if (filterBtn) {
    ui.stockFilter = filterBtn.dataset.stockFilter;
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
    if (res && res.autoAddedToShopping) {
      showToast(`"${res.product.name}" ajouté à ta liste de courses`, { variant: 'warn' });
    }
  } else if (action === 'stock-plus') {
    adjustStock(id, 1, 'manual');
  } else if (action === 'toggle-opened') {
    const updated = toggleProductOpened(id);
    if (updated) {
      showToast(updated.is_opened ? `"${updated.name}" marqué entamé` : `"${updated.name}" marqué fermé`);
    }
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
    updateShoppingItem(id, { status: 'in_cart' });
    showToast('Déplacé dans Mon Caddie', { variant: 'success' });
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
  } else if (action === 'validate-cart-item') {
    const qtyInput = mainEl.querySelector(`input[data-action="cart-qty-input"][data-id="${id}"]`);
    if (qtyInput) {
      const liveQty = Math.max(1, parseInt(qtyInput.value, 10) || 1);
      updateShoppingItem(id, { qty: liveQty });
    }
    const res = validateCartItemToStock(id);
    if (res) {
      showToast(`+${res.qtyAdded} ${res.product.name} mis en stock !`, { variant: 'success' });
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
    const res = validateAllCartToStock();
    if (res.countItems > 0) {
      showToast(`${res.totalPieces} pièce(s) rangée(s) en stock !`, { variant: 'success' });
    }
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
  } else if (action === 'auth-signout') {
    signOut().then(() => {
      showToast('Déconnecté');
      renderActiveView();
    });
  } else if (action === 'settings-signup') {
    const emailEl = document.getElementById('settings-auth-email');
    const passEl = document.getElementById('settings-auth-password');
    const email = emailEl ? emailEl.value : '';
    const pass = passEl ? passEl.value : '';
    showToast('Création du compte...');
    signUpWithPassword(email, pass).then((res) => {
      if (res.ok) {
        showToast(res.message || 'Compte créé et connecté !', { variant: 'success', duration: 5000 });
        renderActiveView();
      } else {
        showToast(res.message, { variant: 'error', duration: 5200 });
      }
    });
  } else if (action === 'sync-now') {
    syncNow().then((r) => {
      if (r.ok) showToast('Synchronisation terminée', { variant: 'success' });
      else if (r.message) showToast(r.message, { variant: 'error' });
    });
  } else if (action === 'disconnect-sb') {
    disconnectSupabase();
    showToast('Synchronisation Supabase déconnectée');
    renderActiveView();
  } else if (action === 'copy-phone-link') {
    const link = buildPhoneConfigLink();
    if (!link) {
      showToast(
        "Déploie d'abord le dossier en HTTPS (ex: Netlify Drop) pour générer le lien smartphone. Supabase est déjà pré-configuré !",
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
  } else if (action === 'import-json-trigger') {
    const fileInput = document.getElementById('import-json-file');
    if (fileInput) fileInput.click();
  } else if (action === 'stock-search-clear') {
    ui.stockSearch = '';
    renderActiveView();
  }
});

mainEl.addEventListener('input', (e) => {
  if (e.target.id === 'stock-search') {
    ui.stockSearch = e.target.value;
    updateStockCardsOnly();
    return;
  }
  if (e.target.id === 'quick-shop-name' && !ui.manualCat.quickShop) {
    const inferred = inferCategory(e.target.value);
    const catEl = document.getElementById('quick-shop-cat');
    if (inferred && catEl) {
      catEl.value = inferred;
    }
  }
});

mainEl.addEventListener('change', async (e) => {
  if (e.target.id === 'quick-shop-cat') {
    ui.manualCat.quickShop = true;
    return;
  }
  if (e.target.id === 'stock-search') {
    ui.stockSearch = e.target.value;
    renderActiveView();
    return;
  }

  if (e.target.dataset.action === 'cart-qty-input') {
    const id = e.target.dataset.id;
    const val = Math.max(1, parseInt(e.target.value, 10) || 1);
    updateShoppingItem(id, { qty: val });
    return;
  }

  if (e.target.dataset.setting) {
    const key = e.target.dataset.setting;
    updateSettings({ [key]: Boolean(e.target.checked) });
    return;
  }

  if (e.target.id === 'import-json-file' && e.target.files && e.target.files[0]) {
    try {
      const text = await e.target.files[0].text();
      importBackupJson(text);
      showToast('Sauvegarde importée avec succès', { variant: 'success' });
    } catch (err) {
      showToast(err.message || "Échec de l'import JSON", { variant: 'error' });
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

    addShoppingItem({
      name,
      qty: Math.max(1, parseInt(qtyEl.value, 10) || 1),
      category: catEl.value,
      status: 'todo',
    });
    nameEl.value = '';
    qtyEl.value = '1';
    ui.manualCat.quickShop = false;
    showToast(`"${name}" ajouté à la liste`, { variant: 'success' });
    return;
  }

  if (e.target.id === 'settings-auth-form') {
    e.preventDefault();
    const email = document.getElementById('settings-auth-email').value;
    const pass = document.getElementById('settings-auth-password').value;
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

// Scanner modal events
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
    updateScannerModeUI();
    hideScannerResultCard();
    resetScanCooldown();
    resumeScanning();
  });
});

scannerBurstBtn.addEventListener('click', () => {
  const next = !getState().settings.fastScanMode;
  updateSettings({ fastScanMode: next });
  updateBurstUI();
  showToast(next ? '⚡ Mode scan rafale activé' : 'Mode scan rafale désactivé');
});

manualBarcodeForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = normalizeBarcode(manualBarcodeInput.value);
  if (code) handleScannedBarcode(code);
});

scannerDemoBtn.addEventListener('click', () => {
  const sampleCodes = ['3017620422003', '3274080005003', '3038350013705', '3029330003533'];
  const code = sampleCodes[Math.floor(Math.random() * sampleCodes.length)];
  manualBarcodeInput.value = code;
  handleScannedBarcode(code);
});

scannerToggleCamBtn.addEventListener('click', async () => {
  if (isScannerRunning()) {
    await stopScanner();
    scannerAimFrame.classList.add('hidden');
    scannerCameraMsg.textContent =
      'Caméra en pause. Saisis un code-barres ci-dessus ou réactive la caméra.';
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

  if (act === 'consume-again') {
    const p = findProductById(id);
    if (p && p.barcode) {
      resetScanCooldown();
      resumeScanning();
      handleScannedBarcode(p.barcode);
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
    resumeScanning();
  } else if (act === 'undo-burst-cart') {
    clearTimeout(ui.burstResumeTimer);
    const prevQty = parseInt(btn.dataset.prevQty, 10) || 0;
    if (prevQty <= 0) deleteShoppingItem(id);
    else updateShoppingItem(id, { qty: prevQty });
    showToast('Ajout au caddie annulé');
    hideScannerResultCard();
    resetScanCooldown();
    resumeScanning();
  } else if (act === 'undo-burst-add') {
    clearTimeout(ui.burstResumeTimer);
    adjustStock(id, -1, 'manual');
    showToast('Ajout au stock annulé (−1)');
    hideScannerResultCard();
    resetScanCooldown();
    resumeScanning();
  } else if (act === 'scan-next') {
    clearTimeout(ui.burstResumeTimer);
    hideScannerResultCard();
    resetScanCooldown();
    resumeScanning();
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
      resumeScanning();
    }
  } else if (act === 'quick-plus-1') {
    const res = adjustStock(id, 1, 'manual');
    if (res) {
      showToast(`+1 ${res.product.name} en stock`, { variant: 'success' });
      hideScannerResultCard();
      resetScanCooldown();
      resumeScanning();
    }
  } else if (act === 'switch-to-add' || act === 'switch-to-cart') {
    ui.scannerMode = act === 'switch-to-cart' ? 'cart' : 'add';
    updateScannerModeUI();
    if (ui.lastScanResult && ui.lastScanResult.barcode) {
      handleScannedBarcode(ui.lastScanResult.barcode);
    }
  }
});

scannerResultEl.addEventListener('input', (e) => {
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
    addShoppingItem(
      {
        product_id: base.product_id || null,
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
        <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Scanner suivant</button>
      </div>`);
    refreshScanCooldown(base.barcode);
    resumeScanning();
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
        barcode: base.barcode || null,
        name,
        brand: base.brand || '',
        category,
        image_url: base.image_url || '',
        stock_qty: qty,
        min_stock: 1,
        pack_size: base.pack_size || 1,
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
      <button class="btn btn-primary btn-sm" data-scan-action="scan-next" type="button">📷 Scanner suivant</button>
    </div>`);
  refreshScanCooldown(base.barcode);
  resumeScanning();
});

// Product modal events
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
      ui.editingLots.splice(idx, 1);
      prodExpiryInput.value = ui.editingLots.length > 0 ? ui.editingLots[0].date : '';
      renderProductLots();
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
  const qty = Math.max(1, parseInt(prodLotQtyInput.value, 10) || 1);
  const existing = ui.editingLots.find((l) => l.date === date);
  if (existing) existing.qty += qty;
  else ui.editingLots.push({ date, qty });
  ui.editingLots.sort((a, b) => a.date.localeCompare(b.date));
  prodExpiryInput.value = ui.editingLots[0].date;
  prodLotQtyInput.value = '1';
  renderProductLots();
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

productForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const id = prodIdInput.value || null;
  const name = prodNameInput.value.trim();
  if (!name) return;

  const saved = upsertProduct(
    {
      id,
      name,
      brand: prodBrandInput.value.trim(),
      category: prodCategorySelect.value,
      barcode: prodBarcodeInput.value,
      stock_qty: Math.max(0, parseInt(prodStockInput.value, 10) || 0),
      min_stock: Math.max(0, parseInt(prodMinStockInput.value, 10) || 0),
      pack_size: Math.max(1, parseInt(prodPackSizeInput.value, 10) || 1),
      unit: prodUnitInput.value.trim() || 'pièce',
      expiry_date: ui.editingLots.length > 0 ? ui.editingLots[0].date : prodExpiryInput.value || null,
      expiry_lots: ui.editingLots,
      is_opened: prodOpenedInput.checked,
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

// Auth modal events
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

// --- Boot ---

subscribe(renderActiveView);
subscribeSync(renderHeaderAndNav);
subscribeAuth(renderActiveView);

if (
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

(async () => {
  renderActiveView();
  const { importedFromHash } = await initStore();
  if (importedFromHash) {
    showToast('Configuration Supabase importée et synchronisée !', { variant: 'success', duration: 4500 });
  }
})();
})();
