(() => {
  const OM = (window.OM = window.OM || {});
  const { inferCategory, normalizeBarcode } = OM.utils;

  function parsePackSize(quantityStr = '') {
    const str = String(quantityStr || '').trim();
    if (!str) return 1;
    const multMatch = str.match(/^(\d{1,2})\s*[x×*]\s*\d/i) || str.match(/(?:lot\s*de|pack\s*de)\s*(\d{1,2})/i);
    if (multMatch) {
      const n = parseInt(multMatch[1], 10);
      if (n >= 2 && n <= 48) return n;
    }
    return 1;
  }

  async function lookupBarcodeOnline(rawBarcode) {
    const barcode = normalizeBarcode(rawBarcode);
    if (!barcode) return { found: false, barcode: null };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { found: false, barcode, offline: true };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(
        barcode
      )}.json?fields=product_name,product_name_fr,brands,quantity,image_front_small_url,categories_tags`;

      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        return { found: false, barcode };
      }

      const data = await response.json();
      if (!data || data.status !== 1 || !data.product) {
        return { found: false, barcode };
      }

      const p = data.product;
      const rawName = (p.product_name_fr || p.product_name || '').trim();
      const quantityLabel = (p.quantity || '').trim();
      const name = rawName
        ? quantityLabel && !rawName.toLowerCase().includes(quantityLabel.toLowerCase())
          ? `${rawName} ${quantityLabel}`
          : rawName
        : '';

      if (!name) {
        return { found: false, barcode };
      }

      const brand = (p.brands || '').split(',')[0].trim();
      const category = inferCategory(`${rawName} ${brand}`, p.categories_tags || []) || 'Épicerie';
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
      };
    } catch {
      return { found: false, barcode };
    } finally {
      clearTimeout(timeout);
    }
  }

  OM.openfoodfacts = {
    lookupBarcodeOnline,
  };
})();
