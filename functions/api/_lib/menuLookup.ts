import type { Env } from './env.ts';
import { isGenericArea } from './externalRatings.ts';
import { normalizeRestaurantName } from './geo.ts';

export interface MenuLookupResult {
  items: string[];
  source: 'menu' | 'cuisine' | 'none';
  cuisine: string | null;
  menuUrl: string | null;
}

interface MenuCacheRow {
  cache_key: string;
  items_json: string;
  source: string;
  cuisine: string | null;
  menu_url: string | null;
  fetched_at: number;
}

const MENU_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CUISINE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_MENU_ITEMS = 80;
const MAX_HTML_CHARS = 380_000;

const PUBLIC_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

const BLOCKED_MENU_DOMAINS = new Set([
  'facebook.com',
  'instagram.com',
  'twitter.com',
  'x.com',
  'tiktok.com',
  'youtube.com',
  'linkedin.com',
  'pinterest.com',
  'reddit.com',
  'wikipedia.org',
  'duckduckgo.com',
  'google.com',
  'maps.google.com',
  'apple.com',
]);

const NOISE_LABELS = new Set([
  'menu',
  'menus',
  'home',
  'about',
  'about us',
  'contact',
  'contact us',
  'hours',
  'location',
  'locations',
  'order',
  'order now',
  'order online',
  'cart',
  'checkout',
  'gift cards',
  'gift card',
  'catering',
  'reservations',
  'reserve',
  'careers',
  'jobs',
  'privacy',
  'privacy policy',
  'terms',
  'sign in',
  'log in',
  'login',
  'search',
  'close',
  'back',
  'next',
  'previous',
  'appetizers',
  'starters',
  'entrees',
  'mains',
  'sides',
  'desserts',
  'drinks',
  'beverages',
  'cocktails',
  'wine',
  'beer',
  'lunch',
  'dinner',
  'breakfast',
  'brunch',
  'specials',
  'kids menu',
  'salads',
  'soups',
  'noodles',
  'rice',
  'sandwiches',
  'burgers',
  'tacos',
  'sushi',
  'rolls',
  'pizza',
  'pasta',
  'seafood',
  'chicken',
  'beef',
  'pork',
  'vegetarian',
  'vegan',
  'gluten free',
]);

const CUISINE_DISHES: Record<string, readonly string[]> = {
  sushi: [
    'Spicy Tuna Roll',
    'Salmon Avocado Roll',
    'California Roll',
    'Yellowtail Scallion Roll',
    'Eel Avocado Roll',
    'Dragon Roll',
    'Rainbow Roll',
    'Shrimp Tempura Roll',
    'Salmon Sashimi',
    'Tuna Sashimi',
    'Omakase',
    'Chirashi Bowl',
    'Edamame',
    'Miso Soup',
    'Gyoza',
    'Agedashi Tofu',
    'Takoyaki',
    'Chicken Katsu',
    'Chicken Teriyaki',
    'Matcha Ice Cream',
  ],
  ramen: [
    'Tonkotsu Ramen',
    'Spicy Miso Ramen',
    'Shoyu Ramen',
    'Shio Ramen',
    'Tantanmen',
    'Tsukemen',
    'Mazemen',
    'Pork Belly Bun',
    'Karaage Chicken',
    'Gyoza',
    'Chashu Don',
    'Takoyaki',
    'Edamame',
    'Katsu Curry',
  ],
  korean: [
    'Bulgogi',
    'Galbi',
    'Bibimbap',
    'Dolsot Bibimbap',
    'Soondubu Jjigae',
    'Kimchi Jjigae',
    'Kimchi Fried Rice',
    'Japchae',
    'Tteokbokki',
    'Seafood Pancake',
    'Kimchi Pancake',
    'Korean Fried Chicken',
    'Soy Garlic Wings',
    'Spicy Pork Bulgogi',
    'Samgyeopsal',
    'Mandu',
    'Naengmyeon',
    'Gimbap',
  ],
  chinese: [
    'Soup Dumplings',
    'Pork Dumplings',
    'Scallion Pancake',
    'Dan Dan Noodles',
    'Beef Noodle Soup',
    'Mapo Tofu',
    'Kung Pao Chicken',
    'General Tso Chicken',
    'Orange Chicken',
    'Sesame Chicken',
    'Peking Duck',
    'Char Siu Pork',
    'Wonton Soup',
    'Hot and Sour Soup',
    'Fried Rice',
    'Lo Mein',
    'Chow Fun',
    'Garlic String Beans',
    'Szechuan Beef',
    'Salt and Pepper Calamari',
  ],
  vietnamese: [
    'Pho Tai',
    'Pho Dac Biet',
    'Chicken Pho',
    'Grilled Pork Banh Mi',
    'Classic Banh Mi',
    'Spring Rolls',
    'Summer Rolls',
    'Bun Bo Hue',
    'Vermicelli Bowl',
    'Broken Rice with Grilled Pork',
    'Vietnamese Iced Coffee',
    'Lemongrass Chicken',
  ],
  thai: [
    'Pad Thai',
    'Pad See Ew',
    'Drunken Noodles',
    'Green Curry',
    'Red Curry',
    'Massaman Curry',
    'Panang Curry',
    'Tom Yum Soup',
    'Tom Kha Gai',
    'Papaya Salad',
    'Mango Sticky Rice',
    'Basil Chicken',
    'Pineapple Fried Rice',
    'Thai Iced Tea',
    'Chicken Satay',
  ],
  italian: [
    'Vodka Rigatoni',
    'Cacio e Pepe',
    'Carbonara',
    'Bolognese',
    'Fettuccine Alfredo',
    'Lasagna',
    'Chicken Parmigiana',
    'Eggplant Parmigiana',
    'Veal Marsala',
    'Burrata',
    'Calamari Fritti',
    'Caesar Salad',
    'Garlic Knots',
    'Margherita Pizza',
    'Tiramisu',
    'Cannoli',
  ],
  pizza: [
    'Margherita Pizza',
    'Pepperoni Pizza',
    'Vodka Pizza',
    'White Pie',
    'Sicilian Slice',
    'Grandma Pie',
    'Buffalo Chicken Pizza',
    'Mushroom Truffle Pizza',
    'Garlic Knots',
    'Calzone',
    'Meatball Parm',
    'Caesar Salad',
  ],
  mexican: [
    'Al Pastor Tacos',
    'Carne Asada Tacos',
    'Birria Tacos',
    'Fish Tacos',
    'Carnitas Tacos',
    'Chicken Quesadilla',
    'Carne Asada Burrito',
    'Chips and Guacamole',
    'Queso Fundido',
    'Elote',
    'Enchiladas Verdes',
    'Fajitas',
    'Nachos',
    'Churros',
    'Tres Leches',
  ],
  cuban: [
    'Cuban Sandwich',
    'Ropa Vieja',
    'Lechon Asado',
    'Vaca Frita',
    'Pollo a la Plancha',
    'Empanadas',
    'Croquetas',
    'Tostones',
    'Maduros',
    'Yuca Fries',
    'Arroz con Pollo',
    'Black Beans and Rice',
    'Flan',
    'Tres Leches',
  ],
  indian: [
    'Chicken Tikka Masala',
    'Butter Chicken',
    'Palak Paneer',
    'Saag Paneer',
    'Chana Masala',
    'Dal Makhani',
    'Lamb Rogan Josh',
    'Chicken Biryani',
    'Tandoori Chicken',
    'Garlic Naan',
    'Samosa',
    'Samosa Chaat',
    'Masala Dosa',
    'Mango Lassi',
    'Gulab Jamun',
  ],
  american: [
    'Cheeseburger',
    'Smash Burger',
    'Bacon Cheeseburger',
    'Crispy Chicken Sandwich',
    'Buffalo Wings',
    'Truffle Fries',
    'Sweet Potato Fries',
    'Onion Rings',
    'Mac and Cheese',
    'Caesar Salad',
    'Cobb Salad',
    'Steak Frites',
    'Fish and Chips',
    'Grilled Cheese',
    'Pulled Pork Sandwich',
  ],
  steakhouse: [
    'Ribeye',
    'Filet Mignon',
    'New York Strip',
    'Porterhouse',
    'Prime Rib',
    'Steak Tartare',
    'Shrimp Cocktail',
    'Wedge Salad',
    'Creamed Spinach',
    'Loaded Baked Potato',
    'Truffle Mac and Cheese',
    'Lobster Tail',
  ],
  seafood: [
    'Lobster Roll',
    'Oysters',
    'Clam Chowder',
    'Fried Calamari',
    'Fish and Chips',
    'Grilled Salmon',
    'Crab Cakes',
    'Shrimp Scampi',
    'Fish Tacos',
    'Tuna Tartare',
    'Mussels',
  ],
  cafe: [
    'Iced Latte',
    'Matcha Latte',
    'Cappuccino',
    'Cold Brew',
    'Cortado',
    'Croissant',
    'Almond Croissant',
    'Pain au Chocolat',
    'Avocado Toast',
    'Bacon Egg and Cheese',
    'Blueberry Muffin',
    'Cinnamon Roll',
    'Cheesecake',
  ],
  deli: [
    'Taylor Ham Egg and Cheese',
    'Bacon Egg and Cheese',
    'Everything Bagel with Lox',
    'Scallion Cream Cheese Bagel',
    'Italian Sub',
    'Turkey Club',
    'Pastrami on Rye',
    'Reuben',
    'Chicken Cutlet Sandwich',
    'Matzo Ball Soup',
  ],
  mediterranean: [
    'Chicken Shawarma',
    'Lamb Gyro',
    'Falafel Wrap',
    'Hummus and Pita',
    'Baba Ganoush',
    'Greek Salad',
    'Chicken Souvlaki',
    'Lamb Kebabs',
    'Spanakopita',
    'Tzatziki',
    'Baklava',
  ],
  japanese: [
    'Niku Udon',
    'Kitsune Udon',
    'Tempura Udon',
    'Curry Udon',
    'Chicken Katsu',
    'Pork Katsu',
    'Beef Gyudon',
    'Takoyaki',
    'Karaage Chicken',
    'Agedashi Tofu',
    'Edamame',
    'Gyoza',
    'Miso Soup',
    'Matcha Ice Cream',
  ],
  brunch: [
    'Eggs Benedict',
    'Avocado Toast',
    'Buttermilk Pancakes',
    'French Toast',
    'Belgian Waffle',
    'Shakshuka',
    'Breakfast Burrito',
    'Steak and Eggs',
    'Smoked Salmon Bagel',
    'Chicken and Waffles',
    'Chilaquiles',
    'Omelette',
  ],
  french: [
    'Steak Frites',
    'French Onion Soup',
    'Moules Frites',
    'Duck Confit',
    'Coq au Vin',
    'Beef Bourguignon',
    'Croque Monsieur',
    'Escargot',
    'Ratatouille',
    'Creme Brulee',
    'Chocolate Mousse',
  ],
  dessert: [
    'Vanilla Gelato',
    'Pistachio Gelato',
    'Stracciatella Gelato',
    'Chocolate Gelato',
    'Mango Sorbet',
    'Affogato',
    'Soft Serve',
    'Chocolate Chip Cookie',
    'Tiramisu',
    'Cannoli',
    'Cheesecake',
    'Brownie Sundae',
  ],
};

const CUISINE_KEYWORDS: Array<[RegExp, string]> = [
  [/\b(?:udon|soba|katsu|donburi|gyudon|izakaya|yakitori|bento)\b/i, 'japanese'],
  [/\b(?:ramen|noodle house|menya|ichiran|ippudo)\b/i, 'ramen'],
  [/\b(?:sushi|omakase|hibachi|teriyaki|japanese)\b/i, 'sushi'],
  [/\b(?:korean|kbbq|tofu house|soondubu|galbi|kimchi|kfood|pocha|bap|bonchon)\b/i, 'korean'],
  [/\b(?:pho|banh mi|vietnamese|saigon|hanoi)\b/i, 'vietnamese'],
  [/\b(?:thai|pad thai|bangkok|siam)\b/i, 'thai'],
  [/\b(?:dim sum|dumpling|dumplings|szechuan|sichuan|hunan|cantonese|chinese|noodle|noodles|wok|peking|shanghai|taiwanese|asian)\b/i, 'chinese'],
  [/\b(?:pizza|pizzeria|pie|slice|neapolitan)\b/i, 'pizza'],
  [/\b(?:italian|trattoria|osteria|ristorante|pasta|focaccia|cucina)\b/i, 'italian'],
  [/\b(?:french|brasserie|creperie|crepe|patisserie|boulangerie)\b/i, 'french'],
  [/\b(?:taco|tacos|taqueria|mexican|tex[-_ ]?mex|burrito|cantina|birria|oaxaca)\b|^el\s/i, 'mexican'],
  [/\b(?:cuban|cubana|cubaans|havana|latin|empanada|empanadas|rumba|arepa|peruvian|colombian|caribbean|spanish|tapas|brazilian)\b/i, 'cuban'],
  [/\b(?:indian|curry|tandoori|biryani|masala|naan|dosa|tikka)\b/i, 'indian'],
  [/\b(?:pastrami|bagel|bagels|deli|bodega|hoagie|sub|sandwich|sandwiches)\b/i, 'deli'],
  [/\b(?:gelato|ice[_ ]?cream|creamery|sorbet|froyo|frozen yogurt|cookie|cookies|cupcake|donut|doughnut|dessert|sweets)\b/i, 'dessert'],
  [/\b(?:seafood|oyster|oysters|lobster|crab|fish|poke|raw bar)\b/i, 'seafood'],
  [/\b(?:brunch|breakfast|pancake|pancakes|waffle|waffles)\b/i, 'brunch'],
  [/\b(?:steakhouse|steak[_ ]?house|steak|chophouse|grill)\b/i, 'steakhouse'],
  [/\b(?:cafe|coffee|bakery|roasters|espresso|tea|boba|bubble[_ ]?tea|matcha)\b/i, 'cafe'],
  [/\b(?:mediterranean|greek|shawarma|falafel|gyro|kabob|kebab|pita|hummus|turkish|lebanese|halal|middle[_ ]?eastern|israeli)\b/i, 'mediterranean'],
  [/\b(?:american|burger|burgers|tavern|diner|pub|bistro|bar|wings|bbq|barbecue|smokehouse|kitchen|house|healthy|salad|regional)\b/i, 'american'],
];

/** Validates an outbound URL against SSRF rules: public hostname, standard HTTP(S) port, no IPs or local hosts. */
export function isSafePublicHttpUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return null;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.')) return null;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return null;
  }
  // Reject raw IPv4, IPv6, decimal, or hex IP literals.
  if (host.includes(':') || /^[\d.]+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return null;
  }
  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    });
}

function cleanCandidateDishName(raw: string): string | null {
  let text = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  // Strip trailing prices, bullet markers, and dietary abbreviations.
  text = text
    .replace(/\s*(?:\$|\u20AC|\u00A3)\s*\d+(?:[.,]\d{1,2})?(?:\s*[-/]\s*\$?\d+(?:[.,]\d{1,2})?)?\s*$/g, '')
    .replace(/^[•·\-–—*\d.)\s]+/, '')
    .replace(/\s*\((?:v|vg|gf|df|spicy|new)\)\s*$/gi, '')
    .trim();

  if (text.length < 3 || text.length > 60) return null;
  if (!/[a-z]/i.test(text)) return null;
  if (/^\d[\d\s.,$/%-]*$/.test(text)) return null;
  if (/https?:\/\/|@|\d{3}[-.\s]\d{3}[-.\s]\d{4}/i.test(text)) return null;
  if (text.split(' ').length > 8) return null;
  const lower = text.toLowerCase();
  if (NOISE_LABELS.has(lower)) return null;
  if (/^(add |extra |choice of |served with |includes |click |view |see |all |our |the menu)/i.test(lower)) {
    return null;
  }
  return text;
}

function dedupeItems(rawItems: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawItems) {
    const clean = cleanCandidateDishName(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= MAX_MENU_ITEMS) break;
  }
  return out;
}

/** Extracts MenuItem names from Schema.org JSON-LD blocks. */
export function extractMenuItemsFromJsonLd(html: string): string[] {
  const names: string[] = [];
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw || raw.length > 200_000) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const visit = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (const entry of node) visit(entry);
          return;
        }
        const rec = node as Record<string, unknown>;
        const typeVal = String(rec['@type'] ?? '').toLowerCase();
        if (typeVal.includes('menuitem') && typeof rec.name === 'string') {
          names.push(rec.name);
        }
        if (rec.hasMenu) visit(rec.hasMenu);
        if (rec.hasMenuSection) visit(rec.hasMenuSection);
        if (rec.hasMenuItem) visit(rec.hasMenuItem);
        if (rec.itemListElement) visit(rec.itemListElement);
        if (rec['@graph']) visit(rec['@graph']);
      };
      visit(parsed);
    } catch {
      // Skip malformed JSON-LD blocks
    }
  }
  return dedupeItems(names);
}

/** Extracts dish names from semantic HTML menu containers and price-paired headings. */
export function extractMenuItemsFromHtml(html: string): string[] {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ');

  const names: string[] = [];

  // 1. Elements with menu-item / dish / item-title classes.
  const classRegex =
    /<(?:h[2-6]|div|span|p|dt|li|strong)[^>]*class=["'][^"']*(?:menu[-_]?item[-_]?(?:name|title)|dish[-_]?(?:name|title)|food[-_]?name|item[-_]?title|item[-_]?name)[^"']*["'][^>]*>([\s\S]{3,140}?)<\/(?:h[2-6]|div|span|p|dt|li|strong)>/gi;
  let m: RegExpExecArray | null;
  while ((m = classRegex.exec(stripped)) !== null && names.length < MAX_MENU_ITEMS * 2) {
    if (m[1]) names.push(m[1]);
  }

  // 2. Headings or list titles directly followed by a price ($12 or $14.50).
  const pricePairRegex =
    /<(?:h[2-6]|strong|b|dt|span|p|div|li|td)[^>]*>([^<]{3,65})<\/(?:h[2-6]|strong|b|dt|span|p|div|li|td)>[\s\S]{0,180}?\$\s*\d{1,3}(?:\.\d{2})?/gi;
  while ((m = pricePairRegex.exec(stripped)) !== null && names.length < MAX_MENU_ITEMS * 2) {
    if (m[1]) names.push(m[1]);
  }

  return dedupeItems(names);
}

/** Finds a same-origin `/menu` link on a restaurant homepage when the homepage itself has no menu. */
export function findMenuPageUrl(html: string, baseUrl: URL): URL | null {
  const linkRegex = /<a[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,80}?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null) {
    const href = m[1]?.trim();
    const label = decodeHtmlEntities((m[2] ?? '').replace(/<[^>]+>/g, ' ')).trim().toLowerCase();
    if (!href) continue;
    if (!/menu/i.test(href) && !/\bmenu\b/i.test(label)) continue;
    if (/\.pdf(?:$|\?)/i.test(href)) continue;
    try {
      const resolved = new URL(href, baseUrl);
      if (resolved.origin !== baseUrl.origin) continue;
      if (resolved.pathname === baseUrl.pathname) continue;
      const safe = isSafePublicHttpUrl(resolved.toString());
      if (safe) return safe;
    } catch {
      continue;
    }
  }
  return null;
}

export function detectCuisine(name: string, osmCuisine?: string | null, types?: string[]): string | null {
  const hay = [osmCuisine ?? '', ...(types ?? []), name].join(' ');
  for (const [pattern, cuisine] of CUISINE_KEYWORDS) {
    if (pattern.test(hay)) return cuisine;
  }
  return null;
}

export function getCuisineDishSuggestions(cuisine: string | null): string[] {
  if (!cuisine) return [];
  return [...(CUISINE_DISHES[cuisine] ?? [])];
}

async function safeFetchHtml(url: URL, fetchImpl: typeof fetch, hopsLeft = 2): Promise<{ html: string; finalUrl: URL } | null> {
  try {
    const res = await fetchImpl(url.toString(), {
      headers: PUBLIC_HEADERS,
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    });
    if (res.status >= 300 && res.status < 400 && hopsLeft > 0) {
      const loc = res.headers.get('Location');
      if (!loc) return null;
      const next = isSafePublicHttpUrl(new URL(loc, url).toString());
      if (!next) return null;
      return safeFetchHtml(next, fetchImpl, hopsLeft - 1);
    }
    if (!res.ok) return null;
    const ct = (res.headers.get('Content-Type') ?? '').toLowerCase();
    if (ct && !ct.includes('html') && !ct.includes('text') && !ct.includes('json')) return null;
    const text = (await res.text()).slice(0, MAX_HTML_CHARS);
    return { html: text, finalUrl: url };
  } catch {
    return null;
  }
}

async function discoverViaGooglePlaces(
  name: string,
  area: string | null,
  lat: number | null,
  lng: number | null,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<{ website: string | null; types: string[] }> {
  const body: Record<string, unknown> = {
    textQuery: [name, isGenericArea(area) ? '' : area].filter(Boolean).join(' '),
    maxResultCount: 1,
  };
  if (lat !== null && lng !== null) {
    body.locationBias = {
      circle: { center: { latitude: lat, longitude: lng }, radius: 5000 },
    };
  }
  try {
    const res = await fetchImpl('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.websiteUri,places.primaryType,places.types',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { website: null, types: [] };
    const data = (await res.json()) as {
      places?: Array<{ websiteUri?: string; primaryType?: string; types?: string[] }>;
    };
    const hit = data.places?.[0];
    return {
      website: hit?.websiteUri?.trim() || null,
      types: [hit?.primaryType ?? '', ...(hit?.types ?? [])].filter(Boolean),
    };
  } catch {
    return { website: null, types: [] };
  }
}

function extractWebsiteAndCuisine(tags?: Record<string, string | undefined>): {
  website: string | null;
  cuisine: string | null;
} {
  if (!tags) return { website: null, cuisine: null };
  return {
    website:
      tags.menu?.trim() ||
      tags.website?.trim() ||
      tags['contact:website']?.trim() ||
      tags.url?.trim() ||
      null,
    cuisine: tags.cuisine?.trim() || null,
  };
}

function parseOsmExternalId(externalPlaceId?: string | null): { kind: 'node' | 'way' | 'relation'; id: string } | null {
  if (!externalPlaceId) return null;
  const match = externalPlaceId.trim().match(/^osm:(N|W|R|node|way|relation)\/(\d+)$/i);
  if (!match?.[1] || !match[2]) return null;
  const rawKind = match[1].toLowerCase();
  const kind = rawKind === 'w' || rawKind === 'way' ? 'way' : rawKind === 'r' || rawKind === 'relation' ? 'relation' : 'node';
  return { kind, id: match[2] };
}

async function fetchOsmElementTags(
  kind: 'node' | 'way' | 'relation',
  osmId: string,
  fetchImpl: typeof fetch,
): Promise<{ website: string | null; cuisine: string | null }> {
  try {
    const res = await fetchImpl(`https://api.openstreetmap.org/api/0.6/${kind}/${osmId}.json`, {
      headers: {
        'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return { website: null, cuisine: null };
    const data = (await res.json()) as { elements?: Array<{ tags?: Record<string, string | undefined> }> };
    return extractWebsiteAndCuisine(data.elements?.[0]?.tags);
  } catch {
    return { website: null, cuisine: null };
  }
}

async function discoverViaPhotonAndOsm(
  name: string,
  lat: number | null,
  lng: number | null,
  externalPlaceId: string | null,
  fetchImpl: typeof fetch,
): Promise<{ website: string | null; cuisine: string | null }> {
  const direct = parseOsmExternalId(externalPlaceId);
  if (direct) {
    const directRes = await fetchOsmElementTags(direct.kind, direct.id, fetchImpl);
    if (directRes.website || directRes.cuisine) return directRes;
  }

  const targetNorm = normalizeRestaurantName(name);
  if (!targetNorm) return { website: null, cuisine: null };

  try {
    const params = new URLSearchParams({ q: name, limit: '4', lang: 'en' });
    if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)) {
      params.set('lat', lat.toFixed(5));
      params.set('lon', lng.toFixed(5));
      params.set('location_bias_scale', '0.2');
    }
    for (const tag of ['amenity:restaurant', 'amenity:cafe', 'amenity:fast_food', 'amenity:bakery', 'amenity:bar']) {
      params.append('osm_tag', tag);
    }
    const res = await fetchImpl(`https://photon.komoot.io/api/?${params.toString()}`, {
      headers: { 'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)' },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return { website: null, cuisine: null };
    const data = (await res.json()) as {
      features?: Array<{ properties?: { osm_type?: string; osm_id?: number; name?: string } }>;
    };
    for (const f of data.features ?? []) {
      const p = f.properties;
      if (!p?.osm_id || !p.name) continue;
      const hitNorm = normalizeRestaurantName(p.name);
      if (hitNorm !== targetNorm && !hitNorm.includes(targetNorm) && !targetNorm.includes(hitNorm)) continue;
      const kind = p.osm_type === 'W' ? 'way' : p.osm_type === 'R' ? 'relation' : 'node';
      const tags = await fetchOsmElementTags(kind, String(p.osm_id), fetchImpl);
      if (tags.website || tags.cuisine) return tags;
      break;
    }
  } catch {
    // Fall through to Overpass/Nominatim
  }

  return { website: null, cuisine: null };
}

async function discoverViaOsm(
  name: string,
  lat: number | null,
  lng: number | null,
  fetchImpl: typeof fetch,
): Promise<{ website: string | null; cuisine: string | null }> {
  if (lat === null || lng === null) return { website: null, cuisine: null };
  const targetNorm = normalizeRestaurantName(name);
  const query = `[out:json][timeout:4];(node["name"](around:250,${lat.toFixed(6)},${lng.toFixed(6)});way["name"](around:250,${lat.toFixed(6)},${lng.toFixed(6)}););out tags 15;`;
  try {
    const res = await fetchImpl('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
        'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)',
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return { website: null, cuisine: null };
    const body = (await res.json()) as { elements?: Array<{ tags?: Record<string, string | undefined> }> };
    for (const el of body.elements ?? []) {
      const elName = el.tags?.name;
      if (!elName) continue;
      const elNorm = normalizeRestaurantName(elName);
      if (elNorm === targetNorm || elNorm.includes(targetNorm) || targetNorm.includes(elNorm)) {
        return extractWebsiteAndCuisine(el.tags);
      }
    }
  } catch {
    // Ignore Overpass failures
  }
  return { website: null, cuisine: null };
}

async function discoverMenuUrlViaSearch(
  name: string,
  area: string | null,
  fetchImpl: typeof fetch,
): Promise<URL | null> {
  const q = `"${name}" ${isGenericArea(area) ? '' : area ?? ''} menu`.trim();
  try {
    const res = await fetchImpl(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
      headers: PUBLIC_HEADERS,
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 140_000);
    const linkMatches = [...html.matchAll(/uddg=(https?%3A%2F%2F[^&"']+)/gi)];
    for (const m of linkMatches) {
      if (!m[1]) continue;
      let decoded: string;
      try {
        decoded = decodeURIComponent(m[1]);
      } catch {
        continue;
      }
      if (/\.pdf(?:$|\?)/i.test(decoded)) continue;
      const safe = isSafePublicHttpUrl(decoded);
      if (!safe) continue;
      const rootDomain = safe.hostname.replace(/^www\./, '');
      if (BLOCKED_MENU_DOMAINS.has(rootDomain)) continue;
      return safe;
    }
  } catch {
    // Ignore search errors
  }
  return null;
}

async function ensureMenusTable(env: Env): Promise<void> {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS restaurant_menus (
      cache_key TEXT PRIMARY KEY,
      items_json TEXT NOT NULL,
      source TEXT NOT NULL,
      cuisine TEXT,
      menu_url TEXT,
      fetched_at INTEGER NOT NULL
    )`,
  ).run();
}

async function readMenuCache(env: Env, cacheKey: string): Promise<MenuCacheRow | null> {
  try {
    return await env.DB.prepare('SELECT * FROM restaurant_menus WHERE cache_key = ?')
      .bind(cacheKey)
      .first<MenuCacheRow>();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) return null;
    throw err;
  }
}

async function writeMenuCache(
  env: Env,
  cacheKey: string,
  result: MenuLookupResult,
  now = Date.now(),
): Promise<void> {
  const runWrite = () =>
    env.DB.prepare(
      `INSERT OR REPLACE INTO restaurant_menus (
        cache_key, items_json, source, cuisine, menu_url, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(cacheKey, JSON.stringify(result.items), result.source, result.cuisine, result.menuUrl, now)
      .run();

  try {
    await runWrite();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await ensureMenusTable(env);
      await runWrite();
      return;
    }
    // Cache writes are best-effort; ignore transient D1 failures.
  }
}

async function discoverViaNominatim(
  name: string,
  area: string | null,
  fetchImpl: typeof fetch,
): Promise<{ website: string | null; cuisine: string | null }> {
  const q = [name, isGenericArea(area) ? '' : area].filter(Boolean).join(', ');
  if (!q) return { website: null, cuisine: null };
  try {
    const params = new URLSearchParams({
      q,
      format: 'jsonv2',
      extratags: '1',
      limit: '3',
    });
    const res = await fetchImpl(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
      headers: { 'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { website: null, cuisine: null };
    const rows = (await res.json()) as Array<{
      name?: string;
      extratags?: Record<string, string | undefined>;
    }>;
    const targetNorm = normalizeRestaurantName(name);
    for (const row of rows) {
      const rowNorm = normalizeRestaurantName(row.name ?? '');
      if (rowNorm && rowNorm !== targetNorm && !rowNorm.includes(targetNorm) && !targetNorm.includes(rowNorm)) {
        continue;
      }
      const extracted = extractWebsiteAndCuisine(row.extratags);
      if (extracted.website || extracted.cuisine) return extracted;
    }
  } catch {
    // Ignore Nominatim lookup errors
  }
  return { website: null, cuisine: null };
}

function extractPageCuisineHint(html: string): string | null {
  const parts: string[] = [];
  const titleMatch = html.match(/<title[^>]*>([\s\S]{1,160}?)<\/title>/i);
  if (titleMatch?.[1]) parts.push(decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, ' ')));
  const metaTagRegex = /<meta\b[^>]*>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = metaTagRegex.exec(html)) !== null && parts.length < 4) {
    const tag = tagMatch[0];
    if (!/(?:name|property)=["'](?:description|og:description|og:title)["']/i.test(tag)) continue;
    const contentMatch = tag.match(/content=["']([^"']{1,240})["']/i);
    if (contentMatch?.[1]) parts.push(decodeHtmlEntities(contentMatch[1]));
  }
  const combined = parts.join(' ').replace(/\s+/g, ' ').trim();
  return combined || null;
}

async function discoverViaArcGisType(
  name: string,
  area: string | null,
  lat: number | null,
  lng: number | null,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const query = [name, isGenericArea(area) ? '' : area].filter(Boolean).join(', ');
  if (!query) return null;
  const params = new URLSearchParams({
    f: 'json',
    category: 'Food,Bar or Pub',
    SingleLine: query,
    maxLocations: '3',
    outFields: 'PlaceName,Type',
  });
  if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)) {
    params.set('location', `${lng.toFixed(5)},${lat.toFixed(5)}`);
  }
  try {
    const res = await fetchImpl(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${params.toString()}`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(3000) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: Array<{ attributes?: { PlaceName?: string; Type?: string } }>;
    };
    const targetNorm = normalizeRestaurantName(name);
    for (const c of data.candidates ?? []) {
      const hitNorm = normalizeRestaurantName(c.attributes?.PlaceName ?? '');
      if (!hitNorm || (hitNorm !== targetNorm && !hitNorm.includes(targetNorm) && !targetNorm.includes(hitNorm))) {
        continue;
      }
      const rawType = c.attributes?.Type?.trim();
      if (rawType && !/^restaurant$|^food$|^fast food$/i.test(rawType)) {
        return rawType;
      }
    }
  } catch {
    // Ignore ArcGIS lookup failures
  }
  return null;
}

export async function lookupRestaurantMenu(
  env: Env,
  params: {
    restaurantId?: string | null;
    name: string;
    area?: string | null;
    lat?: number | null;
    lng?: number | null;
    externalPlaceId?: string | null;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<MenuLookupResult> {
  const cleanName = params.name.trim();
  const cleanArea = params.area?.trim() || null;
  const lat = typeof params.lat === 'number' && Number.isFinite(params.lat) ? params.lat : null;
  const lng = typeof params.lng === 'number' && Number.isFinite(params.lng) ? params.lng : null;
  const externalPlaceId = params.externalPlaceId?.trim() || null;

  const cacheKey = params.restaurantId
    ? `id:${params.restaurantId}`
    : externalPlaceId
      ? `ext:${externalPlaceId}`
      : `name:${normalizeRestaurantName(cleanName)}|${(cleanArea ?? '').toLowerCase()}`;

  const now = Date.now();
  const cached = await readMenuCache(env, cacheKey);
  if (cached && cached.source !== 'none') {
    const ttl = cached.source === 'menu' ? MENU_CACHE_TTL_MS : CUISINE_CACHE_TTL_MS;
    if (now - cached.fetched_at < ttl) {
      try {
        const items = JSON.parse(cached.items_json) as string[];
        if (Array.isArray(items) && items.length > 0) {
          return {
            items,
            source: cached.source === 'menu' ? 'menu' : 'cuisine',
            cuisine: cached.cuisine,
            menuUrl: cached.menu_url,
          };
        }
      } catch {
        // Re-fetch on corrupt cache row
      }
    }
  }

  const googleKey = env.GOOGLE_PLACES_API_KEY?.trim() || '';
  const [googleInfo, photonOsmInfo, nominatimInfo, arcGisType] = await Promise.all([
    googleKey
      ? discoverViaGooglePlaces(cleanName, cleanArea, lat, lng, googleKey, fetchImpl)
      : Promise.resolve({ website: null, types: [] as string[] }),
    discoverViaPhotonAndOsm(cleanName, lat, lng, externalPlaceId, fetchImpl),
    discoverViaNominatim(cleanName, cleanArea, fetchImpl),
    discoverViaArcGisType(cleanName, cleanArea, lat, lng, fetchImpl),
  ]);

  let osmInfo = photonOsmInfo;
  if (!osmInfo.website && !osmInfo.cuisine && !nominatimInfo.website && !nominatimInfo.cuisine) {
    osmInfo = await discoverViaOsm(cleanName, lat, lng, fetchImpl);
  }

  let candidateUrl =
    (osmInfo.website ? isSafePublicHttpUrl(osmInfo.website) : null) ??
    (nominatimInfo.website ? isSafePublicHttpUrl(nominatimInfo.website) : null) ??
    (googleInfo.website ? isSafePublicHttpUrl(googleInfo.website) : null);

  if (!candidateUrl) {
    candidateUrl = await discoverMenuUrlViaSearch(cleanName, cleanArea, fetchImpl);
  }

  let scrapedItems: string[] = [];
  let resolvedMenuUrl: string | null = candidateUrl?.toString() ?? null;
  let pageCuisineHint: string | null = null;

  if (candidateUrl) {
    const page = await safeFetchHtml(candidateUrl, fetchImpl);
    if (page) {
      resolvedMenuUrl = page.finalUrl.toString();
      pageCuisineHint = extractPageCuisineHint(page.html);
      scrapedItems = extractMenuItemsFromJsonLd(page.html);
      if (scrapedItems.length < 3) {
        scrapedItems = dedupeItems([...scrapedItems, ...extractMenuItemsFromHtml(page.html)]);
      }
      if (scrapedItems.length < 3) {
        const subMenuUrl = findMenuPageUrl(page.html, page.finalUrl);
        if (subMenuUrl) {
          const menuPage = await safeFetchHtml(subMenuUrl, fetchImpl);
          if (menuPage) {
            resolvedMenuUrl = menuPage.finalUrl.toString();
            const subItems = extractMenuItemsFromJsonLd(menuPage.html);
            scrapedItems = dedupeItems([
              ...scrapedItems,
              ...subItems,
              ...(subItems.length < 3 ? extractMenuItemsFromHtml(menuPage.html) : []),
            ]);
          }
        }
      }
    }
  }

  const combinedOsmCuisine = [osmInfo.cuisine, nominatimInfo.cuisine, arcGisType].filter(Boolean).join('; ') || null;
  const cuisine =
    detectCuisine(cleanName, combinedOsmCuisine, googleInfo.types) ??
    (pageCuisineHint ? detectCuisine(pageCuisineHint) : null);
  let result: MenuLookupResult;
  if (scrapedItems.length >= 3) {
    result = {
      items: scrapedItems,
      source: 'menu',
      cuisine,
      menuUrl: resolvedMenuUrl,
    };
  } else {
    const cuisineItems = getCuisineDishSuggestions(cuisine);
    result = {
      items: dedupeItems([...scrapedItems, ...cuisineItems]),
      source: cuisineItems.length > 0 ? 'cuisine' : 'none',
      cuisine,
      menuUrl: resolvedMenuUrl,
    };
  }

  if (result.items.length > 0) {
    await writeMenuCache(env, cacheKey, result, now);
  }
  return result;
}
