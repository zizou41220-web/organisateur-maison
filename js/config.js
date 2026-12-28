(() => {
  const OM = (window.OM = window.OM || {});

  const CATEGORIES = [
    { id: 'Frais', label: 'Frais', emoji: '🧀', color: '#0284c7', bg: '#e0f2fe' },
    { id: 'Épicerie', label: 'Épicerie', emoji: '🍝', color: '#d97706', bg: '#fef3c7' },
    { id: 'Boissons', label: 'Boissons', emoji: '🥤', color: '#0f766e', bg: '#ccfbf1' },
    { id: 'Surgelés', label: 'Surgelés', emoji: '❄️', color: '#2563eb', bg: '#dbeafe' },
    { id: 'Fruits & Légumes', label: 'Fruits & Légumes', emoji: '🥦', color: '#16a34a', bg: '#dcfce7' },
    { id: 'Hygiène & Beauté', label: 'Hygiène & Beauté', emoji: '🧴', color: '#db2777', bg: '#fce7f3' },
    { id: 'Entretien', label: 'Entretien', emoji: '🧹', color: '#7c3aed', bg: '#ede9fe' },
    { id: 'Maison', label: 'Maison', emoji: '🏠', color: '#475569', bg: '#f1f5f9' },
    { id: 'Autres', label: 'Autres', emoji: '📦', color: '#64748b', bg: '#f8fafc' },
  ];

  const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

  const AISLE_ORDER = [
    'Fruits & Légumes',
    'Frais',
    'Surgelés',
    'Épicerie',
    'Boissons',
    'Hygiène & Beauté',
    'Entretien',
    'Maison',
    'Autres',
  ];

  const STORAGE_LOCATIONS = [
    { id: '', label: 'Non précisé', emoji: '📍' },
    { id: 'Frigo', label: 'Frigo', emoji: '🧊' },
    { id: 'Congélateur', label: 'Congélateur', emoji: '❄️' },
    { id: 'Placard', label: 'Placard', emoji: '🚪' },
    { id: 'Salle de bain', label: 'Salle de bain', emoji: '🛁' },
    { id: 'Cellier', label: 'Cellier', emoji: '🧺' },
  ];

  const DEFAULT_SETTINGS = {
    autoAddToShopping: true,
    soundEnabled: true,
    vibrateEnabled: true,
    showExpiryDates: true,
    fastScanMode: false,
    fastScanPackMode: false,
    wakeLockEnabled: true,
    aisleOrder: [...AISLE_ORDER],
    theme: 'auto',
    preferredCameraId: '',
    allowExtraFormats: false,
    lookupProxyUrl: '',
    lockedCategoryIds: [],
  };

  const DEMO_PRODUCTS = [
    {
      barcode: '3017620422003',
      name: 'Pâte à tartiner noisettes',
      brand: 'Nutella',
      category: 'Épicerie',
      stock_qty: 1,
      min_stock: 1,
      pack_size: 1,
      unit: 'pot',
    },
    {
      barcode: '3274080005003',
      name: 'Eau de source 1.5L',
      brand: 'Cristaline',
      category: 'Boissons',
      stock_qty: 6,
      min_stock: 2,
      pack_size: 6,
      unit: 'bouteille',
    },
    {
      barcode: '3038350013705',
      name: 'Spaghetti n°5 500g',
      brand: 'Panzani',
      category: 'Épicerie',
      stock_qty: 3,
      min_stock: 1,
      pack_size: 1,
      unit: 'paquet',
    },
    {
      barcode: '3029330003533',
      name: 'Lait demi-écrémé 1L',
      brand: 'Lactel',
      category: 'Frais',
      stock_qty: 2,
      min_stock: 2,
      pack_size: 6,
      unit: 'brique',
    },
    {
      barcode: '8710908503504',
      name: 'Liquide vaisselle citron',
      brand: 'Paic',
      category: 'Entretien',
      stock_qty: 1,
      min_stock: 1,
      pack_size: 1,
      unit: 'flacon',
    },
    {
      barcode: '3560070976478',
      name: 'Beurre doux 250g',
      brand: 'Carrefour',
      category: 'Frais',
      stock_qty: 0,
      min_stock: 1,
      pack_size: 1,
      unit: 'plaquette',
    },
    {
      barcode: null,
      name: 'Bananes',
      brand: '',
      category: 'Fruits & Légumes',
      stock_qty: 4,
      min_stock: 2,
      pack_size: 1,
      unit: 'pièce',
    },
  ];

  const DEFAULT_SUPABASE_CONFIG = {
    url: 'https://iwtuwtvgrocmxfkmidlk.supabase.co',
    anonKey: 'sb_publishable_BukHBtLaSPqXuclt77SSLQ_iaxBVBdz',
  };

  OM.config = {
    CATEGORIES,
    CATEGORY_MAP,
    AISLE_ORDER,
    STORAGE_LOCATIONS,
    DEFAULT_SETTINGS,
    DEMO_PRODUCTS,
    DEFAULT_SUPABASE_CONFIG,
  };
})();
