(() => {
  const OM = (window.OM = window.OM || {});
  const { normalizeBarcode } = OM.utils;

  function mapCategoriesToApp(tags = []) {
    const joined = tags.join(' ').toLowerCase();
    if (/frozen|surgel|ice-cream|glace/.test(joined)) return 'Surgelés';
    if (/beverag|boisson|water|eau|juice|jus|soda|milk|lait|coffee|cafe|tea|the|beer|wine/.test(joined)) {
      if (/dairy|milk|lait|yogurt|yaourt/.test(joined) && !/plant-based-beverages|water|soda|juice/.test(joined)) {
        return 'Frais';
      }
      return 'Boissons';
    }
    if (/fruit|vegetable|legume|salad|salade|tomato|apple|banana/.test(joined)) return 'Fruits & Légumes';
    if (/dairy|cheese|fromage|yogurt|yaourt|butter|beurre|meat|viande|fish|poisson|charcuterie|fresh|frais|egg|oeuf/.test(joined)) {
      return 'Frais';
    }
    if (/hygiene|shampoo|soap|savon|toothpaste|dentifrice|cosmetic|beauty|deodorant/.test(joined)) {
      return 'Hygiène & Beauté';
    }
    if (/cleaning|detergent|lessive|dishwashing|vaisselle|household/.test(joined)) return 'Entretien';
    return 'Épicerie';
  }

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
      const category = mapCategoriesToApp(p.categories_tags || []);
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
