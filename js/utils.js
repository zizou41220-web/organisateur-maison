(() => {
  const OM = (window.OM = window.OM || {});

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeBarcode(code) {
    if (code === null || code === undefined) return null;
    const cleaned = String(code).replace(/\s+/g, '').trim();
    return cleaned.length > 0 ? cleaned : null;
  }

  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  let audioCtx = null;

  function playBeep(type = 'success', enabled = true) {
    if (!enabled) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioCtx) {
        audioCtx = new AudioContextClass();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (type === 'consume') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.setValueAtTime(520, now + 0.07);
        gain.gain.setValueAtTime(0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.start(now);
        osc.stop(now + 0.17);
      } else if (type === 'error') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(240, now);
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        osc.start(now);
        osc.stop(now + 0.21);
      } else {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(780, now);
        osc.frequency.setValueAtTime(1040, now + 0.06);
        gain.gain.setValueAtTime(0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc.start(now);
        osc.stop(now + 0.16);
      }
    } catch {
      // Audio feedback is purely optional
    }
  }

  function vibrate(pattern = 40, enabled = true) {
    if (!enabled) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch {
      // Ignore unsupported platforms
    }
  }

  function formatRelativeDate(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const diffSec = Math.round((Date.now() - date.getTime()) / 1000);
    if (diffSec < 45) return "à l'instant";
    if (diffSec < 3600) return `il y a ${Math.max(1, Math.floor(diffSec / 60))} min`;
    if (diffSec < 86400) return `il y a ${Math.floor(diffSec / 3600)} h`;
    const diffDays = Math.floor(diffSec / 86400);
    if (diffDays === 1) return 'hier';
    if (diffDays < 7) return `il y a ${diffDays} j`;
    return date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  }

  function debounce(fn, ms = 400) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  }

  function encodeBase64UrlJson(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    for (const b of bytes) {
      binary += String.fromCharCode(b);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeBase64UrlJson(str) {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function inferCategory(text = '', tags = []) {
    const raw = `${text || ''} ${Array.isArray(tags) ? tags.join(' ') : ''}`;
    const hay = normalizeText(raw).replace(/[-_:]/g, ' ');
    if (!hay) return null;

    // 1. Exceptions composées prioritaires (évite les faux positifs)
    if (/\bcreme\s+(fraiche|liquide|epaisse|dessert|fleurette|entiere|legere)\b/.test(hay)) {
      return 'Frais';
    }
    if (/\b(the\s+glace|ice\s+tea|boisson\s+glacee)\b/.test(hay)) {
      return 'Boissons';
    }
    if (/\bsucre\s+glace\b/.test(hay)) {
      return 'Épicerie';
    }
    if (/\b(yaourt|fromage\s+blanc|skyr|petit\s+suisse)\s+aux?\s+fruits?\b/.test(hay)) {
      return 'Frais';
    }
    if (/\b(compote|confiture|sirop\s+de\s+fruits?|pate\s+de\s+fruits?)\b/.test(hay)) {
      return 'Épicerie';
    }

    // 2. Surgelés
    if (
      /\b(surgel\w*|frozen|glaces?|sorbets?|creme\s+glacee|ice\s+creams?|batonnets?|magnum|haagen|frites?\s+surgel\w*|pizzas?\s+surgel\w*)\b/.test(
        hay
      )
    ) {
      return 'Surgelés';
    }

    // 3. Entretien (marques contextuelles pour éviter sun->sunflower, mir->mirabelle, skip->skippy)
    if (
      /\b(lessive|adoucissant\w*|liquide\s+vaisselle|tablettes?\s+(lave\s+)?vaisselle|lave\s+vaisselle|eponge\w*|javel|nettoyant\w*|detergent\w*|desinfectant\w*|sacs?\s+poubelle|essuie\s+tout|sopalin|balai|serpillere|anti\s+calcaire|detachant\w*|liquide\s+rincage|wc|ajax|paic|ariel|cif|cleaning\s+products?|laundry|dishwashing)\b/.test(
        hay
      ) ||
      /\bsun\s+(tablettes?|vaisselle|tout\s+en\s+1|lave)\b/.test(hay) ||
      /\bmir\s+(vaisselle|laine|couleurs?|noir|fini)\b/.test(hay) ||
      /\bskip\s+(lessive|capsules?|liquide|active)\b/.test(hay)
    ) {
      return 'Entretien';
    }

    // 4. Hygiène & Beauté
    if (
      /\b(shamp\w*|gel\s+douche|savon\w*|dentifrice|brosse\s+a\s+dents?|deodorant\w*|cotons?|disques?\s+demaquillants?|rasoir\w*|creme\s+(visage|mains?|corps|solaire|hydratante|nourrissante)|lotion\w*|mouchoirs?|serviettes?\s+hygieniques?|tampons?|papier\s+toilette|pq|couches?|lingettes?\s+bebe|beaute|cosmetics?|personal\s+care|hygiene|gel\s+hydroalcoolique|colgate|signal|dove|nivea|loreal|l\s+oreal)\b/.test(
        hay
      )
    ) {
      return 'Hygiène & Beauté';
    }

    // 5. Boissons
    if (
      /\b(eau|eaux|evian|volvic|cristaline|vittel|perrier|badoit|jus|nectar|sodas?|cola|coca|orangina|oasis|limonade|sirops?|bieres?|vins?|cidres?|champagnes?|cafes?|expressos?|dosettes?|senseo|nespresso|thes?|infusions?|tisanes?|boissons?|laits?\s+vegeta\w*|beverages?|waters?|juices?|coffees?|teas?|plant\s+based\s+beverages?)\b/.test(
        hay
      )
    ) {
      return 'Boissons';
    }

    // 6. Fruits & Légumes (avec bornes strictes sur ail, pomme, etc.)
    if (
      /\b(pommes?|poires?|bananes?|oranges?|clementines?|mandarines?|citrons?|fraises?|framboises?|cerises?|raisins?|melons?|pasteques?|kiwis?|mangues?|ananas|avocats?|tomates?|salades?|laitues?|mache|roquette|carottes?|pommes?\s+de\s+terre|patates?|oignons?|ail|echalotes?|courgettes?|aubergines?|poivrons?|concombres?|haricots?\s+verts?|brocolis?|choux?|chou|poireaux?|champignons?|epinards?|radis|legumes?|fruits?|persil|basilic|coriandre|ciboulette|fresh\s+fruits?|fresh\s+vegetables?|fruits\s+and\s+vegetables)\b/.test(
        hay
      )
    ) {
      return 'Fruits & Légumes';
    }

    // 7. Frais
    if (
      /\b(lait|lactel|candia|yaourts?|yogurts?|yogourts?|fromages?|emmental|gruyere|comte|camembert|brie|chevre|mozzarella|parmesan|raclette|beurre|margarine|oeufs?|jambon|lardons?|poulet|dinde|volaille|steak|boeuf|porc|veau|agneau|saucisses?|merguez|knacki|charcuterie|saumon|cabillaud|truite|crevettes?|poissons?|raviolis?\s+frais|pate\s+feuilletee|pate\s+brisee|desserts?\s+lactes?|danone|yoplait|frais|fraiche|dairy|dairies|meats?|cheeses?|butter|seafood)\b/.test(
        hay
      )
    ) {
      return 'Frais';
    }

    // 8. Maison (sans 'boite' générique)
    if (
      /\b(piles?|ampoules?|bougies?|allumettes?|papier\s+cuisson|papier\s+alu|aluminium|film\s+(alimentaire|etirable)|sacs?\s+congelation|bricolage|colle|scotch|croquettes?|litiere)\b/.test(
        hay
      )
    ) {
      return 'Maison';
    }

    // 9. Épicerie
    if (
      /\b(pates?|spaghettis?|coquillettes?|penne|tagliatelles?|riz|semoule|couscous|quinoa|lentilles?|haricots?|pois\s+chiches?|farine|sucre|sel|poivre|epices?|huiles?|vinaigres?|moutarde|mayonnaise|ketchup|sauces?|pesto|bolognaise|concentre|conserves?|boites?\s+de|thon|sardines?|mais|petits?\s+pois|soupes?|veloutes?|biscuits?|gateaux?|chocolat|nutella|pate\s+a\s+tartiner|miel|cereales?|muesli|pains?|brioches?|biscottes?|viennoiserie|boulangerie|chips|apero|cacahuetes?|bonbons?|pastas?|snacks?|canned\s+foods?|breads?|breakfast\s+cereals?)\b/.test(
        hay
      )
    ) {
      return 'Épicerie';
    }

    return null;
  }

  function addDaysIso(days) {
    const d = new Date();
    d.setDate(d.getDate() + (parseInt(days, 10) || 0));
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function getExpiryStatus(expiryDate) {
    if (!expiryDate) return null;
    const parts = String(expiryDate).slice(0, 10).split('-');
    if (parts.length !== 3) return null;
    const target = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (Number.isNaN(target.getTime())) return null;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const daysLeft = Math.round((target.getTime() - today.getTime()) / 86400000);

    if (daysLeft < 0) {
      return { state: 'expired', daysLeft, label: 'Périmé' };
    }
    if (daysLeft === 0) {
      return { state: 'soon', daysLeft, label: "Expire aujourd'hui" };
    }
    if (daysLeft <= 3) {
      return { state: 'soon', daysLeft, label: `Expire dans ${daysLeft} j` };
    }
    return { state: 'ok', daysLeft, label: `DLC ${parts[2]}/${parts[1]}/${parts[0]}` };
  }

  function validateGs1Checksum(rawCode) {
    const cleaned = String(rawCode || '').replace(/\s+/g, '');
    if (!/^\d+$/.test(cleaned)) {
      return { valid: true, format: 'OTHER', digits: cleaned };
    }
    const len = cleaned.length;
    if (len !== 8 && len !== 12 && len !== 13 && len !== 14) {
      return { valid: true, format: 'OTHER', digits: cleaned };
    }
    let sum = 0;
    let weight = 3;
    for (let i = len - 2; i >= 0; i -= 1) {
      sum += Number(cleaned[i]) * weight;
      weight = weight === 3 ? 1 : 3;
    }
    const computed = (10 - (sum % 10)) % 10;
    const lastDigit = Number(cleaned[len - 1]);
    const format =
      len === 13 ? 'EAN-13' : len === 8 ? 'EAN-8' : len === 12 ? 'UPC-A' : 'GTIN-14';
    return { valid: computed === lastDigit, format, digits: cleaned };
  }

  function getBarcodeVariants(rawCode) {
    const code = normalizeBarcode(rawCode);
    if (!code) return [];
    const variants = new Set([code]);
    if (/^\d{12}$/.test(code)) {
      variants.add(`0${code}`);
    }
    if (/^0\d{12}$/.test(code)) {
      variants.add(code.slice(1));
    }
    if (/^\d{7}$/.test(code)) {
      variants.add(`0${code}`);
    }
    return Array.from(variants);
  }

  function parseVariableWeightBarcode(rawCode) {
    const code = String(rawCode || '').replace(/\s+/g, '');
    if (/^[2][0-9]\d{11}$/.test(code)) {
      return {
        isVariableWeight: true,
        prefix: code.slice(0, 7),
        department: code.slice(0, 2),
        productCode: code.slice(2, 7),
        valueDigits: code.slice(7, 12),
      };
    }
    return { isVariableWeight: false, prefix: null };
  }

  function formatDaysSince(iso) {
    if (!iso) return '';
    const str = String(iso).trim();
    let date;
    const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      date = new Date(
        Number(dateOnlyMatch[1]),
        Number(dateOnlyMatch[2]) - 1,
        Number(dateOnlyMatch[3])
      );
    } else {
      date = new Date(str);
    }
    if (Number.isNaN(date.getTime())) return '';

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const diffDays = Math.round((today.getTime() - target.getTime()) / 86400000);

    if (diffDays <= 0) return "aujourd'hui";
    if (diffDays === 1) return 'hier';
    return `il y a ${diffDays} j`;
  }

  OM.utils = {
    generateId,
    escapeHtml,
    normalizeBarcode,
    normalizeText,
    playBeep,
    vibrate,
    formatRelativeDate,
    debounce,
    encodeBase64UrlJson,
    decodeBase64UrlJson,
    inferCategory,
    addDaysIso,
    getExpiryStatus,
    validateGs1Checksum,
    getBarcodeVariants,
    parseVariableWeightBarcode,
    formatDaysSince,
  };
})();
