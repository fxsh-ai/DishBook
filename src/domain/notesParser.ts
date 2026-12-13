export interface ParsedSeedDish {
  name: string;
  rating: 1 | 2 | 3 | 4 | 5;
  notes: string | null;
  photoFile: string | null;
}

export interface ParsedSeedRestaurant {
  name: string;
  area: string;
  dishes: ParsedSeedDish[];
}

const PHOTO_TAG_RE = /\[photo:\s*([^\]]+)\]/i;
const DISH_RATING_PATTERNS = [
  // "Spicy Rigatoni - 5 - crispy" or "Spicy Rigatoni: 4/5 - note"
  /^(.+?)\s*[-:|]\s*([1-5])(?:\/5)?(?:\s*[-:|]\s*(.+))?$/,
  // "Spicy Rigatoni (5) extra crispy" or "Spicy Rigatoni (4/5)"
  /^(.+?)\s*\(([1-5])(?:\/5)?\)(?:\s*[-:]?\s*(.+))?$/,
  // "Spicy Rigatoni 5/5" or "Spicy Rigatoni 5"
  /^(.+?)\s+([1-5])(?:\/5)?$/,
];

function extractRatingAndDish(rawLine: string): ParsedSeedDish | null {
  let working = rawLine.replace(/^[-*•]\s*/, '').trim();
  if (!working) return null;

  let photoFile: string | null = null;
  const photoMatch = working.match(PHOTO_TAG_RE);
  if (photoMatch?.[1]) {
    photoFile = photoMatch[1].trim();
    working = working.replace(PHOTO_TAG_RE, '').trim();
  }

  for (const pattern of DISH_RATING_PATTERNS) {
    const match = working.match(pattern);
    if (!match) continue;
    const name = (match[1] ?? '').trim();
    const ratingNum = Number(match[2]);
    const notes = (match[3] ?? '').trim() || null;
    if (name && ratingNum >= 1 && ratingNum <= 5) {
      return {
        name,
        rating: ratingNum as 1 | 2 | 3 | 4 | 5,
        notes,
        photoFile,
      };
    }
  }

  return null;
}

/**
 * Parses common Apple Notes family restaurant logs into structured restaurant + dish records.
 * Supports:
 * - "# Area" section headers
 * - "Restaurant Name (Area)" or "## Restaurant Name" headings
 * - Bullet or plain dish lines with 1-5 ratings and optional [photo: filename.jpg] tags
 */
export function parseFamilyNotesText(text: string): ParsedSeedRestaurant[] {
  const lines = text.split(/\r?\n/);
  const restaurants: ParsedSeedRestaurant[] = [];
  let currentArea = 'Other';
  let current: ParsedSeedRestaurant | null = null;

  const ensureRestaurant = (name: string, area: string): ParsedSeedRestaurant => {
    const cleanName = name.trim();
    const cleanArea = area.trim() || currentArea || 'Other';
    const existing = restaurants.find(
      (r) => r.name.toLowerCase() === cleanName.toLowerCase() && r.area.toLowerCase() === cleanArea.toLowerCase(),
    );
    if (existing) {
      return existing;
    }
    const created: ParsedSeedRestaurant = { name: cleanName, area: cleanArea, dishes: [] };
    restaurants.push(created);
    return created;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Single "#" heading sets current neighborhood/area
    if (/^#\s+/.test(line) && !/^##/.test(line)) {
      currentArea = line.replace(/^#\s+/, '').trim() || 'Other';
      continue;
    }

    // "## Restaurant" or "## Restaurant (Area)"
    if (/^##+\s+/.test(line)) {
      const heading = line.replace(/^##+\s+/, '').trim();
      const areaParen = heading.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      if (areaParen?.[1] && areaParen[2]) {
        current = ensureRestaurant(areaParen[1], areaParen[2]);
      } else {
        current = ensureRestaurant(heading, currentArea);
      }
      continue;
    }

    // Dish line if bulleted OR if we already have an active restaurant and line has a 1-5 rating
    const isBulleted = /^[-*•]\s+/.test(line);
    if ((isBulleted || current !== null) && current !== null) {
      const dish = extractRatingAndDish(line);
      if (dish) {
        current.dishes.push(dish);
        continue;
      }
    }

    // Otherwise treat non-bulleted line as a restaurant heading, optionally with "(Area)"
    const areaParen = line.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    if (areaParen?.[1] && areaParen[2]) {
      current = ensureRestaurant(areaParen[1], areaParen[2]);
    } else {
      current = ensureRestaurant(line, currentArea);
    }
  }

  return restaurants;
}
