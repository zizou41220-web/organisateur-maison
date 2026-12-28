// Supabase Edge Function (Deno): barcode-lookup
// Optional HTTPS proxy for Organisateur Maison to:
// 1. Send a compliant User-Agent header to Open*Facts (reduces HTTP 429)
// 2. Query OFF, OBF, OPFF, OPF in parallel + fallback to UPCitemdb (no browser CORS)
// 3. Cache resolved barcodes in memory with TTL (30d found/stub, 24h not_found)

const USER_AGENT =
  'OrganisateurMaison/1.0 (https://github.com/zizou41220-web/organisateur-maison)';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json; charset=utf-8',
};

const REQUEST_TIMEOUT_MS = 4500;
const CACHE_MAX_ENTRIES = 1000;
const CACHE_TTL_FOUND_MS = 30 * 24 * 60 * 60 * 1000;
const CACHE_TTL_NOT_FOUND_MS = 24 * 60 * 60 * 1000;

const PRODUCT_FIELDS =
  'product_name,product_name_fr,generic_name_fr,generic_name,abbreviated_product_name_fr,abbreviated_product_name,brands,quantity,image_front_small_url,categories_tags';

interface EndpointConfig {
  host: string;
  sourceLabel: string;
  defaultCategory: string;
  priority: number;
}

const PRODUCT_ENDPOINTS: EndpointConfig[] = [
  {
    host: 'https://world.openfoodfacts.org',
    sourceLabel: 'Open Food Facts',
    defaultCategory: 'Épicerie',
    priority: 0,
  },
  {
    host: 'https://world.openbeautyfacts.org',
    sourceLabel: 'Open Beauty Facts',
    defaultCategory: 'Hygiène & Beauté',
    priority: 1,
  },
  {
    host: 'https://world.openpetfoodfacts.org',
    sourceLabel: 'Open Pet Food Facts',
    defaultCategory: 'Maison',
    priority: 2,
  },
  {
    host: 'https://world.openproductsfacts.org',
    sourceLabel: 'Open Products Facts',
    defaultCategory: 'Entretien',
    priority: 3,
  },
];

interface LookupResult {
  found: boolean;
  status: string;
  isStub?: boolean;
  barcode: string | null;
  name?: string;
  brand?: string;
  category?: string;
  image_url?: string;
  pack_size?: number;
  quantity_label?: string;
  sourceLabel?: string;
  variablePrefix?: string | null;
}

interface InternalOutcome extends LookupResult {
  outcome: 'found' | 'stub' | 'not_found' | 'rate_limited' | 'timeout';
  priority: number;
}

interface CacheEntry {
  data: LookupResult;
  expiresAt: number;
  lastAccess: number;
}

const memoryCache = new Map<string, CacheEntry>();

function jsonResponse(payload: LookupResult | Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: CORS_HEADERS });
}

function normalizeBarcode(raw: string | null): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).replace(/\s+/g, '').trim();
  return cleaned.length > 0 ? cleaned : null;
}

function validateGs1Checksum(raw: string): { valid: boolean; format: string; digits: string } {
  const cleaned = String(raw || '').replace(/\s+/g, '');
  if (!/^\d+$/.test(cleaned) || ![8, 12, 13, 14].includes(cleaned.length)) {
    return { valid: true, format: 'OTHER', digits: cleaned };
  }
  const len = cleaned.length;
  const lastDigit = Number(cleaned[len - 1]);
  let sum = 0;
  for (let i = len - 2, pos = 0; i >= 0; i -= 1, pos += 1) {
    sum += Number(cleaned[i]) * (pos % 2 === 0 ? 3 : 1);
  }
  const computed = (10 - (sum % 10)) % 10;
  const format = len === 13 ? 'EAN-13' : len === 8 ? 'EAN-8' : len === 12 ? 'UPC-A' : 'GTIN-14';
  return { valid: computed === lastDigit, format, digits: cleaned };
}

function parseVariableWeightBarcode(raw: string): { isVariableWeight: boolean; prefix: string | null } {
  const cleaned = String(raw || '').replace(/\s+/g, '');
  if (/^2[0-9]\d{11}$/.test(cleaned)) {
    return { isVariableWeight: true, prefix: cleaned.slice(0, 7) };
  }
  return { isVariableWeight: false, prefix: null };
}

function normalizeText(str: string): string {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function inferCategory(text = '', tags: string[] = []): string | null {
  const raw = `${text || ''} ${Array.isArray(tags) ? tags.join(' ') : ''}`;
  const hay = normalizeText(raw).replace(/[-_:]/g, ' ');
  if (!hay) return null;

  if (/\bcreme\s+(fraiche|liquide|epaisse|dessert|fleurette|entiere|legere)\b/.test(hay)) return 'Frais';
  if (/\b(the\s+glace|ice\s+tea|boisson\s+glacee)\b/.test(hay)) return 'Boissons';
  if (/\bsucre\s+glace\b/.test(hay)) return 'Épicerie';
  if (/\b(yaourt|fromage\s+blanc|skyr|petit\s+suisse)\s+aux?\s+fruits?\b/.test(hay)) return 'Frais';
  if (/\b(compote|confiture|sirop\s+de\s+fruits?|pate\s+de\s+fruits?)\b/.test(hay)) return 'Épicerie';

  if (
    /\b(surgel\w*|frozen|glaces?|sorbets?|creme\s+glacee|ice\s+creams?|batonnets?|magnum|haagen|frites?\s+surgel\w*|pizzas?\s+surgel\w*)\b/.test(
      hay
    )
  ) {
    return 'Surgelés';
  }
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
  if (
    /\b(shamp\w*|gel\s+douche|savon\w*|dentifrice|brosse\s+a\s+dents?|deodorant\w*|cotons?|disques?\s+demaquillants?|rasoir\w*|creme\s+(visage|mains?|corps|solaire|hydratante|nourrissante)|lotion\w*|mouchoirs?|serviettes?\s+hygieniques?|tampons?|papier\s+toilette|pq|couches?|lingettes?\s+bebe|beaute|cosmetics?|personal\s+care|hygiene|gel\s+hydroalcoolique|colgate|signal|dove|nivea|loreal|l\s+oreal)\b/.test(
      hay
    )
  ) {
    return 'Hygiène & Beauté';
  }
  if (
    /\b(eau|eaux|evian|volvic|cristaline|vittel|perrier|badoit|jus|nectar|sodas?|cola|coca|orangina|oasis|limonade|sirops?|bieres?|vins?|cidres?|champagnes?|cafes?|expressos?|dosettes?|senseo|nespresso|thes?|infusions?|tisanes?|boissons?|laits?\s+vegeta\w*|beverages?|waters?|juices?|coffees?|teas?|plant\s+based\s+beverages?)\b/.test(
      hay
    )
  ) {
    return 'Boissons';
  }
  if (
    /\b(pommes?|poires?|bananes?|oranges?|clementines?|mandarines?|citrons?|fraises?|framboises?|cerises?|raisins?|melons?|pasteques?|kiwis?|mangues?|ananas|avocats?|tomates?|salades?|laitues?|mache|roquette|carottes?|pommes?\s+de\s+terre|patates?|oignons?|ail|echalotes?|courgettes?|aubergines?|poivrons?|concombres?|haricots?\s+verts?|brocolis?|choux?|chou|poireaux?|champignons?|epinards?|radis|legumes?|fruits?|persil|basilic|coriandre|ciboulette|fresh\s+fruits?|fresh\s+vegetables?|fruits\s+and\s+vegetables)\b/.test(
      hay
    )
  ) {
    return 'Fruits & Légumes';
  }
  if (
    /\b(lait|lactel|candia|yaourts?|yogurts?|yogourts?|fromages?|emmental|gruyere|comte|camembert|brie|chevre|mozzarella|parmesan|raclette|beurre|margarine|oeufs?|jambon|lardons?|poulet|dinde|volaille|steak|boeuf|porc|veau|agneau|saucisses?|merguez|knacki|charcuterie|saumon|cabillaud|truite|crevettes?|poissons?|raviolis?\s+frais|pate\s+feuilletee|pate\s+brisee|desserts?\s+lactes?|danone|yoplait|frais|fraiche|dairy|dairies|meats?|cheeses?|butter|seafood)\b/.test(
      hay
    )
  ) {
    return 'Frais';
  }
  if (
    /\b(piles?|ampoules?|bougies?|allumettes?|papier\s+cuisson|papier\s+alu|aluminium|film\s+(alimentaire|etirable)|sacs?\s+congelation|bricolage|colle|scotch|croquettes?|litiere|pet\s+food|cat\s+food|dog\s+food)\b/.test(
      hay
    )
  ) {
    return 'Maison';
  }
  if (
    /\b(pates?|spaghettis?|coquillettes?|penne|tagliatelles?|riz|semoule|couscous|quinoa|lentilles?|haricots?|pois\s+chiches?|farine|sucre|sel|poivre|epices?|huiles?|vinaigres?|moutarde|mayonnaise|ketchup|sauces?|pesto|bolognaise|concentre|conserves?|boites?\s+de|thon|sardines?|mais|petits?\s+pois|soupes?|veloutes?|biscuits?|gateaux?|chocolat|nutella|pate\s+a\s+tartiner|miel|cereales?|muesli|pains?|brioches?|biscottes?|viennoiserie|boulangerie|chips|apero|cacahuetes?|bonbons?|pastas?|snacks?|canned\s+foods?|breads?|breakfast\s+cereals?)\b/.test(
      hay
    )
  ) {
    return 'Épicerie';
  }

  return null;
}

function parsePackSize(quantityStr = ''): number {
  const str = String(quantityStr || '').trim();
  if (!str) return 1;
  const multMatch =
    str.match(/(\d{1,2})\s*[x×*]\s*\d/i) ||
    str.match(/(?:lot|pack)\s*(?:de\s*)?(\d{1,2})\b/i) ||
    str.match(
      /\b(\d{1,2})\s*(?:bouteilles?|canettes?|briques?|yaourts?|pots?|tranches?|rouleaux?|capsules?|dosettes?|sachets?|tablettes?|biscuits?|portions?|boîtes?|boites?|flacons?|barquettes?|paquets?|pièces?|pieces?)\b/i
    );
  if (multMatch) {
    const n = parseInt(multMatch[1], 10);
    if (n >= 2 && n <= 48) return n;
  }
  return 1;
}

function getCache(barcode: string): LookupResult | null {
  const entry = memoryCache.get(barcode);
  if (!entry) return null;
  const now = Date.now();
  if (entry.expiresAt <= now) {
    memoryCache.delete(barcode);
    return null;
  }
  entry.lastAccess = now;
  return entry.data;
}

function setCache(barcode: string, data: LookupResult): void {
  let ttl = 0;
  if (data.status === 'found' || data.status === 'stub') {
    ttl = CACHE_TTL_FOUND_MS;
  } else if (data.status === 'not_found') {
    ttl = CACHE_TTL_NOT_FOUND_MS;
  } else {
    return;
  }

  const now = Date.now();
  if (memoryCache.size >= CACHE_MAX_ENTRIES) {
    for (const [k, v] of memoryCache.entries()) {
      if (v.expiresAt <= now) memoryCache.delete(k);
    }
    if (memoryCache.size >= CACHE_MAX_ENTRIES) {
      let oldestKey: string | null = null;
      let oldestTs = Infinity;
      for (const [k, v] of memoryCache.entries()) {
        if (v.lastAccess < oldestTs) {
          oldestTs = v.lastAccess;
          oldestKey = k;
        }
      }
      if (oldestKey) memoryCache.delete(oldestKey);
    }
  }

  memoryCache.set(barcode, {
    data,
    lastAccess: now,
    expiresAt: now + ttl,
  });
}

async function fetchWithTimeout(url: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function queryOpenFactsEndpoint(
  endpoint: EndpointConfig,
  queryBarcode: string,
  requestedBarcode: string
): Promise<InternalOutcome> {
  try {
    const url = `${endpoint.host}/api/v2/product/${encodeURIComponent(
      queryBarcode
    )}.json?fields=${PRODUCT_FIELDS}`;
    const response = await fetchWithTimeout(url);

    if (response.status === 429) {
      return { outcome: 'rate_limited', priority: endpoint.priority, found: false, status: 'rate_limited', barcode: requestedBarcode };
    }
    if (response.status === 404) {
      return { outcome: 'not_found', priority: endpoint.priority, found: false, status: 'not_found', barcode: requestedBarcode };
    }
    if (!response.ok) {
      return { outcome: 'timeout', priority: endpoint.priority, found: false, status: 'timeout', barcode: requestedBarcode };
    }

    const data = await response.json();
    if (!data || data.status !== 1 || !data.product) {
      return { outcome: 'not_found', priority: endpoint.priority, found: false, status: 'not_found', barcode: requestedBarcode };
    }

    const p = data.product as Record<string, unknown>;
    const rawName = String(
      p.product_name_fr ||
        p.product_name ||
        p.generic_name_fr ||
        p.abbreviated_product_name_fr ||
        p.abbreviated_product_name ||
        p.generic_name ||
        ''
    ).trim();

    const quantityLabel = String(p.quantity || '').trim();
    const brand = String(p.brands || '').split(',')[0].trim();
    const categoriesTags = Array.isArray(p.categories_tags) ? p.categories_tags.map(String) : [];
    const category = inferCategory(`${rawName} ${brand}`, categoriesTags) || endpoint.defaultCategory;
    const pack_size = parsePackSize(quantityLabel);
    const image_url = String(p.image_front_small_url || '').trim();

    if (rawName) {
      const name =
        quantityLabel && !rawName.toLowerCase().includes(quantityLabel.toLowerCase())
          ? `${rawName} ${quantityLabel}`
          : rawName;
      return {
        outcome: 'found',
        priority: endpoint.priority,
        found: true,
        status: 'found',
        isStub: false,
        barcode: requestedBarcode,
        name,
        brand,
        category,
        image_url,
        pack_size,
        quantity_label: quantityLabel,
        sourceLabel: endpoint.sourceLabel,
      };
    }

    if (brand || categoriesTags.length > 0) {
      return {
        outcome: 'stub',
        priority: endpoint.priority,
        found: true,
        status: 'stub',
        isStub: true,
        barcode: requestedBarcode,
        name: brand ? `${brand} (${category})` : '',
        brand,
        category,
        image_url,
        pack_size,
        quantity_label: quantityLabel,
        sourceLabel: endpoint.sourceLabel,
      };
    }

    return { outcome: 'not_found', priority: endpoint.priority, found: false, status: 'not_found', barcode: requestedBarcode };
  } catch {
    return { outcome: 'timeout', priority: endpoint.priority, found: false, status: 'timeout', barcode: requestedBarcode };
  }
}

async function queryOpenFactsAll(queryBarcode: string, requestedBarcode: string): Promise<InternalOutcome[]> {
  const settled = await Promise.allSettled(
    PRODUCT_ENDPOINTS.map((ep) => queryOpenFactsEndpoint(ep, queryBarcode, requestedBarcode))
  );
  return settled.map((entry, idx) =>
    entry.status === 'fulfilled'
      ? entry.value
      : {
          outcome: 'timeout' as const,
          priority: PRODUCT_ENDPOINTS[idx].priority,
          found: false,
          status: 'timeout',
          barcode: requestedBarcode,
        }
  );
}

async function queryUpcItemDb(barcode: string): Promise<InternalOutcome> {
  try {
    const url = `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(barcode)}`;
    const response = await fetchWithTimeout(url);

    if (response.status === 429) {
      return { outcome: 'rate_limited', priority: 10, found: false, status: 'rate_limited', barcode };
    }
    if (response.status === 404) {
      return { outcome: 'not_found', priority: 10, found: false, status: 'not_found', barcode };
    }
    if (!response.ok) {
      return { outcome: 'timeout', priority: 10, found: false, status: 'timeout', barcode };
    }

    const data = await response.json();
    const items = data && Array.isArray(data.items) ? data.items : [];
    if (items.length === 0) {
      return { outcome: 'not_found', priority: 10, found: false, status: 'not_found', barcode };
    }

    const item = items[0] as Record<string, unknown>;
    const rawName = String(item.title || '').trim();
    const brand = String(item.brand || '').trim();
    const quantityLabel = String(item.size || '').trim();
    const rawCategory = String(item.category || '').trim();
    const images = Array.isArray(item.images) ? item.images : [];
    const image_url = images.length > 0 ? String(images[0] || '').trim() : '';

    if (!rawName && !brand) {
      return { outcome: 'not_found', priority: 10, found: false, status: 'not_found', barcode };
    }

    const category = inferCategory(`${rawName} ${brand}`, rawCategory ? [rawCategory] : []) || 'Épicerie';
    const isStub = !rawName;
    const name = rawName
      ? quantityLabel && !rawName.toLowerCase().includes(quantityLabel.toLowerCase())
        ? `${rawName} ${quantityLabel}`
        : rawName
      : `${brand} (${category})`;

    return {
      outcome: isStub ? 'stub' : 'found',
      priority: 10,
      found: true,
      status: isStub ? 'stub' : 'found',
      isStub,
      barcode,
      name,
      brand,
      category,
      image_url,
      pack_size: parsePackSize(quantityLabel || rawName),
      quantity_label: quantityLabel,
      sourceLabel: 'UPCitemdb',
    };
  } catch {
    return { outcome: 'timeout', priority: 10, found: false, status: 'timeout', barcode };
  }
}

function pickBestMatch(results: InternalOutcome[]): InternalOutcome | null {
  const matches = results.filter((r) => r.outcome === 'found' || r.outcome === 'stub');
  if (matches.length === 0) return null;
  matches.sort((a, b) => {
    if (Boolean(a.isStub) !== Boolean(b.isStub)) return a.isStub ? 1 : -1;
    return a.priority - b.priority;
  });
  return matches[0];
}

function toPublicResult(outcome: InternalOutcome, barcode: string): LookupResult {
  return {
    found: true,
    status: outcome.isStub ? 'stub' : 'found',
    isStub: Boolean(outcome.isStub),
    barcode,
    name: outcome.name || '',
    brand: outcome.brand || '',
    category: outcome.category || 'Épicerie',
    image_url: outcome.image_url || '',
    pack_size: Number(outcome.pack_size) >= 1 ? Number(outcome.pack_size) : 1,
    quantity_label: outcome.quantity_label || '',
    sourceLabel: outcome.sourceLabel || '',
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== 'GET') {
    return jsonResponse({ found: false, status: 'error', barcode: null, error: 'Method not allowed' }, 405);
  }

  const url = new URL(req.url);
  const barcode = normalizeBarcode(url.searchParams.get('code'));
  if (!barcode) {
    return jsonResponse({ found: false, status: 'not_found', barcode: null }, 400);
  }

  const gs1 = validateGs1Checksum(barcode);
  if (gs1.format !== 'OTHER' && !gs1.valid) {
    return jsonResponse({ found: false, status: 'invalid_checksum', barcode }, 200);
  }

  const vw = parseVariableWeightBarcode(barcode);
  if (vw.isVariableWeight) {
    return jsonResponse(
      { found: false, status: 'variable_weight', barcode, variablePrefix: vw.prefix },
      200
    );
  }

  const skipCache = url.searchParams.get('skipCache') === '1' || url.searchParams.get('skipCache') === 'true';
  if (!skipCache) {
    const cached = getCache(barcode);
    if (cached) return jsonResponse(cached, 200);
  }

  let allResults = await queryOpenFactsAll(barcode, barcode);
  let best = pickBestMatch(allResults);

  // If 12-digit UPC-A and no complete hit, retry with leading '0' (EAN-13)
  if ((!best || best.isStub) && /^\d{12}$/.test(barcode) && !allResults.some((r) => r.outcome === 'rate_limited')) {
    const variantResults = await queryOpenFactsAll(`0${barcode}`, barcode);
    allResults = allResults.concat(variantResults);
    best = pickBestMatch(allResults);
  }

  // Fallback to UPCitemdb trial API when Open*Facts has no complete product
  if (!best || best.isStub) {
    const upcResult = await queryUpcItemDb(barcode);
    allResults.push(upcResult);
    best = pickBestMatch(allResults);
  }

  if (best) {
    const publicResult = toPublicResult(best, barcode);
    setCache(barcode, publicResult);
    return jsonResponse(publicResult, 200);
  }

  if (allResults.some((r) => r.outcome === 'rate_limited')) {
    return jsonResponse({ found: false, status: 'rate_limited', barcode }, 200);
  }

  if (allResults.some((r) => r.outcome === 'timeout')) {
    return jsonResponse({ found: false, status: 'timeout', barcode }, 200);
  }

  const notFound: LookupResult = { found: false, status: 'not_found', barcode };
  setCache(barcode, notFound);
  return jsonResponse(notFound, 200);
});
