import { diffTrees, isPublicPage, targetsFor } from './docs-tree.mjs';
import { packagesOf } from './releases.mjs';

/**
 * @typedef {import('./releases.mjs').Release} Release
 * @typedef {import('./releases.mjs').ReleaseLock} ReleaseLock
 * @typedef {import('./docs-tree.mjs').DocsFiles} DocsFiles
 * @typedef {import('./docs-tree.mjs').DocsDiff} DocsDiff
 * @typedef {import('./docs-tree.mjs').DocsMap} DocsMap
 * @typedef {{ tags: string[], title: string, markdown: string }} Report
 * @typedef {{ from: string, to: string, diff: DocsDiff }} DocsStep
 * @typedef {{ release: Release, step: DocsStep | undefined, notesOmitted: boolean, tableOmitted: boolean }} Section
 */

export const NO_NEW_RELEASES = 'NO_NEW_RELEASES';
const COMPARE_URL = 'https://github.com/e2e-inc/e2e/compare';
const NOTES_OMITTED =
  '（文字数の上限を超えるため省略。全文は上のリンクを参照）';
const TABLE_OMITTED =
  '（文字数の上限を超えるため表を省略。上の比較リンクを参照）';
/** @type {[keyof DocsDiff, string][]} */
const CHANGE_LABELS = [
  ['deleted', '削除'],
  ['added', '追加'],
  ['modified', '変更'],
];

/**
 * @param {{ lock: ReleaseLock, releases: Release[], docsTrees: { tag: string, files: DocsFiles }[], docsMap: DocsMap, maxChars?: number }} input
 * @returns {Report}
 */
export function buildReport({
  lock,
  releases,
  docsTrees,
  docsMap,
  maxChars = Number.POSITIVE_INFINITY,
}) {
  if (releases.length === 0) {
    return { tags: [], title: '', markdown: NO_NEW_RELEASES };
  }
  const steps = docsTrees.slice(1).map((after, index) => ({
    from: docsTrees[index].tag,
    to: after.tag,
    diff: diffTrees(docsTrees[index].files, after.files),
  }));
  /** @type {Section[]} */
  const sections = releases.map((release) => ({
    release,
    step: steps.find((step) => step.to === release.tag),
    notesOmitted: false,
    tableOmitted: false,
  }));
  const header = renderHeader(lock, docsTrees, docsMap);
  const render = () =>
    [
      header,
      ...sections.map((section) => renderSection(section, docsMap)),
    ].join('\n\n---\n\n');
  const oldestFirst = sections.toSorted((a, b) =>
    a.release.publishedAt.localeCompare(b.release.publishedAt),
  );
  for (const omission of ['notesOmitted', 'tableOmitted']) {
    for (const section of oldestFirst) {
      if (render().length <= maxChars) break;
      section[omission] = true;
    }
  }
  const newestByPackage = new Map(
    releases.map((release) => [release.package, release.tag]),
  );
  return {
    tags: releases.map((release) => release.tag),
    title: `e2e リリース追従: ${[...newestByPackage.values()].join(' / ')}`,
    markdown: render(),
  };
}

/**
 * @param {string} path
 * @param {DocsMap} docsMap
 */
function targetsLabel(path, docsMap) {
  return targetsFor(path, docsMap).join(', ') || '（対応表に無し）';
}

/**
 * @param {ReleaseLock} lock
 * @param {{ tag: string, files: DocsFiles }[]} docsTrees
 * @param {DocsMap} docsMap
 */
function renderHeader(lock, docsTrees, docsMap) {
  const lines = [
    '# 新しいリリース',
    '',
    `前提: ${packagesOf(lock)
      .map((name) => `\`${lock[name]}\``)
      .join(', ')}`,
  ];
  if (docsTrees.length === 0) return lines.join('\n');
  const first = docsTrees[0];
  const last = docsTrees[docsTrees.length - 1];
  const net = diffTrees(first.files, last.files);
  const range = `\`${first.tag}\` → \`${last.tag}\``;
  const deleted = net.deleted.filter(isPublicPage);
  const unregistered = net.added.filter(
    (path) => isPublicPage(path) && targetsFor(path, docsMap).length === 0,
  );
  if (deleted.length > 0) {
    lines.push(
      '',
      '> [!WARNING]',
      `> 削除されたページ（${range}）`,
      '>',
      ...deleted.map(
        (path) => `> - \`${path}\`: ${targetsLabel(path, docsMap)}`,
      ),
    );
  }
  if (unregistered.length > 0) {
    lines.push(
      '',
      '> [!WARNING]',
      `> 対応表（tracking/docs-map.json）にない新規ページ（${range}）`,
      '>',
      ...unregistered.map((path) => `> - \`${path}\``),
    );
  }
  return lines.join('\n');
}

/**
 * @param {Section} section
 * @param {DocsMap} docsMap
 */
function renderSection({ release, step, notesOmitted, tableOmitted }, docsMap) {
  const lines = [
    `## ${release.tag}（${release.publishedAt.slice(0, 10)}）`,
    '',
    release.url,
    '',
    '### リリースノート',
    '',
    notesOmitted ? NOTES_OMITTED : release.notes.trim() || '（本文なし）',
  ];
  if (step) {
    lines.push(
      '',
      `### docs の差分（\`${step.from}\` → \`${step.to}\`）`,
      '',
      `${COMPARE_URL}/${step.from}...${step.to}`,
      '',
      ...(tableOmitted ? [TABLE_OMITTED] : renderTable(step.diff, docsMap)),
    );
  }
  return lines.join('\n');
}

/**
 * @param {DocsDiff} diff
 * @param {DocsMap} docsMap
 */
function renderTable(diff, docsMap) {
  const rows = CHANGE_LABELS.flatMap(([change, label]) =>
    diff[change].map(
      (path) => `| ${label} | \`${path}\` | ${targetsLabel(path, docsMap)} |`,
    ),
  );
  if (rows.length === 0) return ['英語原本の docs に変更はありません。'];
  return [
    '| 変更 | ファイル | 影響する章・ページ |',
    '| --- | --- | --- |',
    ...rows,
  ];
}
