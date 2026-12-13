(() => {
  const OM = (window.OM = window.OM || {});
  const { inferCategory, normalizeBarcode } = OM.utils;

  const PRODUCT_ENDPOINTS = [
    {
      host: 'https://world.openfoodfacts.org',
      sourceLabel: 'Open Food Facts',
      defaultCategory: 'Épicerie',
    },
    {
      host: 'https://world.openbeautyfacts.org',
      sourceLabel: 'Open Beauty Facts',
      defaultCategory: 'Hygiène & Beauté',
    },
    {
      host: 'https://world.openproductsfacts.org',
      sourceLabel: 'Open Products Facts',
      defaultCategory: 'Entretien',
    },
  ];

  function parsePackSize(quantityStr = '') {
    const str = String(quantityStr || '').trim();
    if (!str) return 1;
    const multMatch =
      str.match(/(\d{1,2})\s*[x×*]\s*\d/i) ||
      str.match(/(?:lot|pack)\s*(?:de\s*)?(\d{1,2})\b/i) ||
      str.match(
        /\b(\d{1,2})\s*(?:bouteilles?|canettes?|briques?|yaourts?|pots?|tranches?|rouleaux?|capsules?|dosettes?|sachets?|tablettes?|biscuits?|portions?)\b/i
      );
    if (multMatch) {
      const n = parseInt(multMatch[1], 10);
      if (n >= 2 && n <= 48) return n;
    }
    return 1;
  }

  async function queryEndpoint(endpoint, barcode) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const url = `${endpoint.host}/api/v2/product/${encodeURIComponent(
        barcode
      )}.json?fields=product_name,product_name_fr,brands,quantity,image_front_small_url,categories_tags`;

      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) return null;

      const data = await response.json();
      if (!data || data.status !== 1 || !data.product) return null;

      const p = data.product;
      const rawName = (p.product_name_fr || p.product_name || '').trim();
      const quantityLabel = (p.quantity || '').trim();
      const name = rawName
        ? quantityLabel && !rawName.toLowerCase().includes(quantityLabel.toLowerCase())
          ? `${rawName} ${quantityLabel}`
          : rawName
        : '';

      if (!name) return null;

      const brand = (p.brands || '').split(',')[0].trim();
      const category = inferCategory(`${rawName} ${brand}`, p.categories_tags || []) || endpoint.defaultCategory;
      const pack_size = parsePackSize(quantityLabel);
      const image_url = (p.image_front_small_url || '').trim();

      return {
        found: true,
        barcode,
        name,
        brand,
        category,
        image_url,
        pack_size,
        quantity_label: quantityLabel,
        sourceLabel: endpoint.sourceLabel,
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function lookupBarcodeOnline(rawBarcode) {
    const barcode = normalizeBarcode(rawBarcode);
    if (!barcode) return { found: false, barcode: null };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { found: false, barcode, offline: true };
    }

    for (const endpoint of PRODUCT_ENDPOINTS) {
      const result = await queryEndpoint(endpoint, barcode);
      if (result) return result;
    }

    return { found: false, barcode };
  }

  OM.openfoodfacts = {
    lookupBarcodeOnline,
  };
})();
