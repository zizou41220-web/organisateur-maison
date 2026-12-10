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

    if (/(surgel|frozen|glace|sorbet|creme glacee|frite|pizza surgelee|batonnet|magnum|haagen)/.test(hay)) {
      return 'Surgelés';
    }
    if (
      /(lessive|adoucissant|vaisselle|eponge|javel|nettoyant|detergent|desinfect|sac poubelle|essuie tout|sopalin|balai|serpillere|anti calcaire|detachant|tablette lave|liquide rincage|wc|ajax|paic|ariel|skip|cif|mir|sun)/.test(
        hay
      )
    ) {
      return 'Entretien';
    }
    if (
      /(shampoing|shampoo|gel douche|savon|dentifrice|brosse a dent|deodorant|coton|rasoir|creme|lotion|mouchoir|serviette|tampon|papier toilette|pq|beaute|cosmetic|hygiene|gel hydro|colgate|signal|dove|nivea|loreal|l oreal)/.test(
        hay
      )
    ) {
      return 'Hygiène & Beauté';
    }
    if (
      /(eau|evian|volvic|cristaline|vittel|perrier|badoit|jus|nectar|soda|cola|coca|orangina|oasis|icetea|ice tea|limonade|sirop|biere|vin|cidre|champagne|cafe|expresso|dosette|senseo|nespresso|the|infusion|tisane|boisson|beverag|water|juice)/.test(
        hay
      )
    ) {
      return 'Boissons';
    }
    if (
      /(pomme|poire|banane|orange|clementine|mandarine|citron|fraise|framboise|cerise|raisin|melon|pasteque|kiwi|mangue|ananas|avocat|tomate|salade|laitue|mache|roquette|carotte|pomme de terre|patate|oignon|ail|echalote|courgette|aubergine|poivron|concombre|haricot vert|brocoli|chou|poireau|champignon|epinard|radis|legume|fruit|persil|basilic|coriandre|ciboulette)/.test(
        hay
      )
    ) {
      return 'Fruits & Légumes';
    }
    if (
      /(lait|lactel|candia|yaourt|yogurt|yogourt|fromage|emmental|gruyere|comte|camembert|brie|chevre|mozzarella|parmesan|raclette|beurre|margarine|creme fraiche|creme liquide|oeuf|jambon|lardon|poulet|dinde|steak|boeuf|porc|veau|agneau|saucisse|merguez|knacki|charcuterie|saumon|cabillaud|thon frais|truite|crevette|poisson|ravioli frais|pate feuilletee|pate brisee|dessert lacte|danone|yoplait|frais|dairy|meat|cheese|butter)/.test(
        hay
      )
    ) {
      return 'Frais';
    }
    if (
      /(pile|ampoule|bougie|allumette|papier cuisson|papier alu|aluminium|film alimentaire|etirable|sac congelation|boite|bricolage|colle|scotch)/.test(
        hay
      )
    ) {
      return 'Maison';
    }
    if (
      /(pate|spaghetti|coquillette|penne|tagliatelle|riz|semoule|couscous|quinoa|lentille|haricot|pois chiche|farine|sucre|sel|poivre|epice|huile|vinaigre|moutarde|mayonnaise|ketchup|sauce|pesto|bolognaise|concentre|conserve|thon|sardine|mais|petit pois|biscuit|gateau|chocolat|nutella|pate a tartiner|confiture|miel|cereale|muesli|pain|brioche|biscotte|chips|apero|cacahuete|bonbon)/.test(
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
  };
})();
