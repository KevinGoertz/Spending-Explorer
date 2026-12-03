/**
 * Glob & wildcard pattern matching utility for Windows network drive / subdirectory scanning.
 * Supports patterns like:
 *   - "**\/*.pdf" or "**\/*.csv"
 *   - "*statement*.pdf"
 *   - "20??\/*chase*.csv"
 *   - "regex:^20(0[5-9]|1[0-9]|2[0-6]).*\.pdf$"
 */

export function parsePatternList(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function globToRegex(pattern: string): RegExp {
  const trimmed = pattern.trim();
  if (trimmed.toLowerCase().startsWith('regex:')) {
    const body = trimmed.slice(6).trim();
    return new RegExp(body, 'i');
  }

  const normalized = trimmed.replace(/\\/g, '/');

  // If pattern contains no slash, match against filename or anywhere in path
  const hasSlash = normalized.includes('/');

  let regexStr = '';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const next = normalized[i + 1];
    if (ch === '*' && next === '*') {
      const after = normalized[i + 2];
      if (after === '/') {
        regexStr += '(?:.*/)?';
        i += 2;
      } else {
        regexStr += '.*';
        i += 1;
      }
    } else if (ch === '*') {
      regexStr += '[^/]*';
    } else if (ch === '?') {
      regexStr += '[^/]';
    } else if ('.+^${}()|[]\\'.includes(ch)) {
      regexStr += '\\' + ch;
    } else {
      regexStr += ch;
    }
  }

  if (hasSlash) {
    // Allow matching relative path from root or any subpath if starts with **/
    return new RegExp(`^${regexStr}$`, 'i');
  }

  // Match filename directly
  return new RegExp(`(?:^|/)${regexStr}$`, 'i');
}

export function matchesPattern(relativePath: string, pattern: string): boolean {
  const normalizedPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const fileName = normalizedPath.split('/').pop() || normalizedPath;
  try {
    const regex = globToRegex(pattern);
    if (pattern.includes('/') || pattern.toLowerCase().startsWith('regex:')) {
      return regex.test(normalizedPath);
    }
    return regex.test(fileName) || regex.test(normalizedPath);
  } catch {
    return false;
  }
}

export function findMatchedDirectoryKeyword(
  relativePath: string,
  directoryKeywords: string[]
): string | null {
  const cleanKeywords = directoryKeywords.map((k) => k.trim()).filter(Boolean);
  if (cleanKeywords.length === 0) return null;

  const normalizedPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalizedPath.split('/');
  // Only inspect directory segments (exclude the filename itself)
  const dirSegments = parts.length > 1 ? parts.slice(0, -1) : [];
  if (dirSegments.length === 0) return null;

  const dirPathUpper = dirSegments.join('/').toUpperCase();
  for (const kw of cleanKeywords) {
    if (dirPathUpper.includes(kw.toUpperCase())) {
      return kw;
    }
  }
  return null;
}

export function matchesScanPatterns(
  relativePath: string,
  includeRaw: string,
  excludeRaw: string,
  directoryKeywords: string[] = [],
  requireDirectoryMatch = false
): boolean {
  const includes = parsePatternList(includeRaw);
  const excludes = parsePatternList(excludeRaw);

  const isExcluded = excludes.some((pat) => matchesPattern(relativePath, pat));
  if (isExcluded) return false;

  const cleanKeywords = directoryKeywords.map((k) => k.trim()).filter(Boolean);
  if (requireDirectoryMatch && cleanKeywords.length > 0) {
    const dirMatch = findMatchedDirectoryKeyword(relativePath, cleanKeywords);
    if (!dirMatch) return false;
  }

  if (includes.length === 0) return true;
  return includes.some((pat) => matchesPattern(relativePath, pat));
}
