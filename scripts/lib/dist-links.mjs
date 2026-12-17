/**
 * @typedef {{
 *   readonly sourceFile: string,
 *   readonly href: string,
 *   readonly kind: 'unknown-route' | 'missing-anchor' | 'hash-on-asset',
 *   readonly detail: string,
 * }} DistLinkIssue
 *
 * @typedef {{
 *   readonly pages: number,
 *   readonly internalLinks: number,
 *   readonly samePageAnchors: number,
 *   readonly issues: readonly DistLinkIssue[],
 * }} DistLinkReport
 */

const NON_CONTENT_BLOCKS =
  /<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi;
const ELEMENT_ID_PATTERN = /\bid=(?:"([^"]+)"|'([^']+)')/g;
const LINK_HREF_PATTERN = /<(?:a|link)\b[^>]*?\shref=(?:"([^"]+)"|'([^']+)')/gi;

/** @param {string} relativeHtmlPath */
export function distHtmlRoute(relativeHtmlPath) {
  if (relativeHtmlPath === 'index.html') return '/';
  if (relativeHtmlPath.endsWith('/index.html')) {
    return `/${relativeHtmlPath.slice(0, -'index.html'.length)}`;
  }
  return `/${relativeHtmlPath}`;
}

/** @param {string} html */
function stripNonContentHtml(html) {
  return html.replace(NON_CONTENT_BLOCKS, '');
}

/**
 * @param {ReadonlyMap<string, string>} htmlByRelPath
 * @param {ReadonlySet<string>} assetRelPaths
 * @returns {DistLinkReport}
 */
export function checkDistLinks(htmlByRelPath, assetRelPaths) {
  /** @type {Map<string, { relPath: string, stripped: string, ids: Set<string> }>} */
  const pagesByRoute = new Map();

  for (const [relPath, rawHtml] of htmlByRelPath) {
    const stripped = stripNonContentHtml(rawHtml);
    const ids = new Set();
    for (const match of stripped.matchAll(ELEMENT_ID_PATTERN)) {
      ids.add(match[1] ?? match[2]);
    }
    pagesByRoute.set(distHtmlRoute(relPath), { relPath, stripped, ids });
  }

  /** @type {DistLinkIssue[]} */
  const issues = [];
  let internalLinks = 0;
  let samePageAnchors = 0;

  for (const page of pagesByRoute.values()) {
    for (const match of page.stripped.matchAll(LINK_HREF_PATTERN)) {
      const rawHref = (match[1] ?? match[2]).replace(/&amp;/g, '&');
      if (
        (!rawHref.startsWith('/') && !rawHref.startsWith('#')) ||
        rawHref.startsWith('//')
      ) {
        continue;
      }

      const hashIndex = rawHref.indexOf('#');
      const rawPath = hashIndex === -1 ? rawHref : rawHref.slice(0, hashIndex);
      const rawHash = hashIndex === -1 ? '' : rawHref.slice(hashIndex + 1);
      const hash = decodeURIComponent(rawHash);

      if (rawPath === '') {
        samePageAnchors += 1;
        if (!page.ids.has(hash)) {
          issues.push({
            sourceFile: page.relPath,
            href: rawHref,
            kind: 'missing-anchor',
            detail: `same-page anchor #${hash} not found in ${page.relPath}`,
          });
        }
        continue;
      }

      internalLinks += 1;
      const queryIndex = rawPath.indexOf('?');
      const targetPath =
        queryIndex === -1 ? rawPath : rawPath.slice(0, queryIndex);

      const targetPage = pagesByRoute.get(targetPath);
      if (targetPage) {
        if (hash !== '' && !targetPage.ids.has(hash)) {
          issues.push({
            sourceFile: page.relPath,
            href: rawHref,
            kind: 'missing-anchor',
            detail: `anchor #${hash} not found on ${targetPath}`,
          });
        }
        continue;
      }

      const assetRel = targetPath.slice(1);
      if (assetRelPaths.has(assetRel)) {
        if (hash !== '') {
          issues.push({
            sourceFile: page.relPath,
            href: rawHref,
            kind: 'hash-on-asset',
            detail: `unexpected hash #${hash} on static asset ${targetPath}`,
          });
        }
        continue;
      }

      issues.push({
        sourceFile: page.relPath,
        href: rawHref,
        kind: 'unknown-route',
        detail: `target route or asset ${targetPath} not found in dist`,
      });
    }
  }

  return {
    pages: pagesByRoute.size,
    internalLinks,
    samePageAnchors,
    issues,
  };
}
