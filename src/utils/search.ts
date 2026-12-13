/**
 * Search and typo-tolerance matching: edit distance, typo-tolerant matching,
 * deep string extraction and a tiered match over caller-supplied text.
 */

export function levenshteinDistance(a: string, b: string): number {
  if (!a || !b) return (a || b).length;
  let previous = Array.from({ length: a.length + 1 }, (_, j) => j);
  for (let i = 1; i <= b.length; i++) {
    const current = [i];
    for (let j = 1; j <= a.length; j++) {
      const diagonal = previous[j - 1] ?? 0;
      const left = current[j - 1] ?? 0;
      const up = previous[j] ?? 0;
      current.push(b.charAt(i - 1) === a.charAt(j - 1) ? diagonal : Math.min(diagonal + 1, left + 1, up + 1));
    }
    previous = current;
  }
  return previous[a.length] ?? 0;
}

export function matchesTypoTolerant(query: string, text: string): boolean {
  if (!query) return true;
  if (!text) return false;
  const q = query.toLowerCase().trim();
  const t = text.toLowerCase().trim();
  if (t.includes(q)) return true;

  const qTokens = q.split(/\s+/);
  const tTokens = t.split(/\s+/);

  for (const qTok of qTokens) {
    let matched = false;
    for (const tTok of tTokens) {
      if (tTok.includes(qTok)) {
        matched = true;
        break;
      }
      if (tTok.length >= 3 && qTok.includes(tTok) && Math.abs(tTok.length - qTok.length) <= 3) {
        matched = true;
        break;
      }
      if (Math.abs(tTok.length - qTok.length) <= 3) {
        const maxDistance = qTok.length > 5 ? 2 : 1;
        if (levenshteinDistance(qTok, tTok) <= maxDistance) {
          matched = true;
          break;
        }
      }
    }
    if (!matched) return false;
  }
  return true;
}

/**
 * Recursively extracts non-empty string values from any arbitrary object or array,
 * up to maxDepth to prevent stack overflows on circular or overly deep structures.
 */
export function extractDeepStrings(value: unknown, maxDepth = 3): string[] {
  if (!value || maxDepth < 0) return [];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    const results: string[] = [];
    for (const item of value) {
      results.push(...extractDeepStrings(item, maxDepth - 1));
    }
    return results;
  }
  if (typeof value === 'object') {
    const results: string[] = [];
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'id' || key === 'icon' || key === 'color' || key === 'page') continue;
      results.push(...extractDeepStrings(val, maxDepth - 1));
    }
    return results;
  }
  return [];
}

/**
 * Multi-tier search matching:
 * 1. Tier 1: Exact/substring match on metadata.
 * 2. Tier 2: Typo-tolerant matching on metadata tokens.
 * 3. Tier 3: Token substring scanning on deep content.
 */
export function matchItemTiered(
  query: string,
  metadata: (string | undefined)[],
  deepContent: (string | undefined)[] = []
): boolean {
  if (!query || !query.trim()) return true;
  const q = query.toLowerCase().trim();

  // Tier 1: Exact / substring match on metadata
  for (const meta of metadata) {
    if (!meta) continue;
    if (meta.toLowerCase().includes(q)) return true;
  }

  // Tier 2: Typo-tolerant matching on metadata tokens
  for (const meta of metadata) {
    if (!meta) continue;
    if (matchesTypoTolerant(q, meta)) return true;
  }

  // Tier 3: Deep content token scan
  if (deepContent.length > 0) {
    const qTokens = q.split(/\s+/).filter(Boolean);
    const fullDeepText = deepContent.filter(Boolean).join(' ').toLowerCase();

    if (fullDeepText.includes(q)) return true;

    let allTokensMatch = true;
    for (const tok of qTokens) {
      if (!fullDeepText.includes(tok)) {
        allTokensMatch = false;
        break;
      }
    }
    if (allTokensMatch) return true;
  }

  return false;
}
