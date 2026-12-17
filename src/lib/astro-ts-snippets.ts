import { posix } from 'node:path';
import ts from 'typescript';
import type { ChapterTsSnippet } from './chapter-ts-snippets';

export type AstroSnippetIssue =
  | {
      readonly kind: 'unresolved-code';
      readonly astroSlug: string;
      readonly expression: string;
      readonly line: number;
    }
  | {
      readonly kind: 'invalid-title';
      readonly astroSlug: string;
      readonly rawTitle: string;
      readonly line: number;
    };

export interface ExtractAstroTsSnippetsResult {
  readonly snippets: readonly ChapterTsSnippet[];
  readonly issues: readonly AstroSnippetIssue[];
}

interface StringBinding {
  readonly value: string;
  readonly line: number;
}

interface ArrayCodeEntry {
  readonly filename: string;
  readonly code: string;
  readonly line: number;
}

const FRONTMATTER_PATTERN =
  /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const CODE_TAG_PATTERN = /<Code\b([\s\S]*?)\/>/g;
const MAP_BINDING_PATTERN = /([A-Za-z_$][\w$]*)\.map\(\(\s*([A-Za-z_$][\w$]*)/g;
const VALID_TS_FILENAME = /.\.m?ts$/;
const IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]*$/;
const MEMBER_CODE_PATTERN = /^([A-Za-z_$][\w$]*)\.code$/;

function lineNumberAt(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

function normalizeRelativeTsPath(rawTitle: string): string | undefined {
  const trimmed = rawTitle.trim();
  if (!VALID_TS_FILENAME.test(trimmed)) return undefined;
  if (trimmed.startsWith('/') || trimmed.includes('\\')) return undefined;
  const normalized = posix.normalize(trimmed);
  if (normalized.startsWith('..')) return undefined;
  return normalized;
}

function stringLiteralValue(node: ts.Expression): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return undefined;
}

function propertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
    return name.text;
  }
  return undefined;
}

function resolveStringExpression(
  node: ts.Expression,
  constStrings: ReadonlyMap<string, StringBinding>,
): string | undefined {
  const literal = stringLiteralValue(node);
  if (literal !== undefined) return literal;
  if (ts.isIdentifier(node)) {
    return constStrings.get(node.text)?.value;
  }
  return undefined;
}

function parseFrontmatterBindings(
  astroSlug: string,
  frontmatter: string,
): {
  readonly constStrings: ReadonlyMap<string, StringBinding>;
  readonly arrayCodeEntries: ReadonlyMap<string, readonly ArrayCodeEntry[]>;
} {
  const sourceFile = ts.createSourceFile(
    astroSlug,
    frontmatter,
    ts.ScriptTarget.Latest,
    undefined,
    ts.ScriptKind.TS,
  );
  const constStrings = new Map<string, StringBinding>();
  const arrayCodeEntries = new Map<string, ArrayCodeEntry[]>();

  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
      const line =
        sourceFile.getLineAndCharacterOfPosition(decl.getStart(sourceFile))
          .line + 2;

      const text = stringLiteralValue(decl.initializer);
      if (text !== undefined) {
        constStrings.set(decl.name.text, { value: text, line });
        continue;
      }

      if (!ts.isArrayLiteralExpression(decl.initializer)) continue;
      const entries: ArrayCodeEntry[] = [];
      for (const element of decl.initializer.elements) {
        if (!ts.isObjectLiteralExpression(element)) continue;
        let filename: string | undefined;
        let code: string | undefined;
        let codeLine = line;
        for (const prop of element.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          const propName = propertyNameText(prop.name);
          if (propName === 'filename') {
            filename = resolveStringExpression(prop.initializer, constStrings);
          } else if (propName === 'code') {
            code = resolveStringExpression(prop.initializer, constStrings);
            codeLine =
              sourceFile.getLineAndCharacterOfPosition(
                prop.initializer.getStart(sourceFile),
              ).line + 2;
          }
        }
        if (filename !== undefined && code !== undefined) {
          entries.push({ filename, code, line: codeLine });
        }
      }
      if (entries.length > 0) {
        arrayCodeEntries.set(decl.name.text, entries);
      }
    }
  }

  return { constStrings, arrayCodeEntries };
}

function readAttrString(attrs: string, name: string): string | undefined {
  const match = attrs.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`),
  );
  return match?.[1] ?? match?.[2];
}

function readAttrExpression(attrs: string, name: string): string | undefined {
  const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*\\{([^}]*)\\}`));
  return match ? match[1].trim() : undefined;
}

export function extractAstroTsSnippets(
  astroSlug: string,
  source: string,
): ExtractAstroTsSnippetsResult {
  const fmMatch = source.match(FRONTMATTER_PATTERN);
  if (!fmMatch) {
    return { snippets: [], issues: [] };
  }

  const frontmatter = fmMatch[1];
  const templateStart = fmMatch[0].length;
  const template = source.slice(templateStart);
  const { constStrings, arrayCodeEntries } = parseFrontmatterBindings(
    astroSlug,
    frontmatter,
  );

  const mapAliasToArray = new Map<string, string>();
  for (const match of template.matchAll(MAP_BINDING_PATTERN)) {
    mapAliasToArray.set(match[2], match[1]);
  }

  const snippets: ChapterTsSnippet[] = [];
  const issues: AstroSnippetIssue[] = [];

  for (const tagMatch of template.matchAll(CODE_TAG_PATTERN)) {
    const attrs = tagMatch[1];
    const lang = readAttrString(attrs, 'lang');
    if (lang !== 'ts' && lang !== 'typescript' && lang !== 'mts') continue;

    const tagLine = lineNumberAt(source, templateStart + tagMatch.index);
    const codeExpr = readAttrExpression(attrs, 'code');
    if (!codeExpr) continue;

    if (IDENTIFIER_PATTERN.test(codeExpr)) {
      const binding = constStrings.get(codeExpr);
      if (!binding) {
        issues.push({
          kind: 'unresolved-code',
          astroSlug,
          expression: codeExpr,
          line: tagLine,
        });
        continue;
      }

      const rawTitle = readAttrString(attrs, 'title') ?? `astro/${codeExpr}.ts`;
      const trimmedTitle = rawTitle.trim();
      let normalizedPath: string;
      if (VALID_TS_FILENAME.test(trimmedTitle)) {
        const safePath = normalizeRelativeTsPath(trimmedTitle);
        if (!safePath) {
          issues.push({
            kind: 'invalid-title',
            astroSlug,
            rawTitle,
            line: tagLine,
          });
          continue;
        }
        normalizedPath = safePath;
      } else {
        normalizedPath = `astro/${codeExpr}.ts`;
      }

      snippets.push({
        chapterSlug: astroSlug,
        rawTitle,
        normalizedPath,
        bodyStartLine: binding.line,
        code: binding.value,
      });
      continue;
    }

    const memberMatch = codeExpr.match(MEMBER_CODE_PATTERN);
    if (memberMatch) {
      const arrayName = mapAliasToArray.get(memberMatch[1]);
      const entries = arrayName ? arrayCodeEntries.get(arrayName) : undefined;
      if (!entries) {
        issues.push({
          kind: 'unresolved-code',
          astroSlug,
          expression: codeExpr,
          line: tagLine,
        });
        continue;
      }

      const seenIdentical = new Set<string>();
      for (const entry of entries) {
        const safePath = normalizeRelativeTsPath(entry.filename);
        if (!safePath) {
          issues.push({
            kind: 'invalid-title',
            astroSlug,
            rawTitle: entry.filename,
            line: entry.line,
          });
          continue;
        }
        const dedupKey = `${safePath}\0${entry.code}`;
        if (seenIdentical.has(dedupKey)) continue;
        seenIdentical.add(dedupKey);
        snippets.push({
          chapterSlug: astroSlug,
          rawTitle: entry.filename,
          normalizedPath: safePath,
          bodyStartLine: entry.line,
          code: entry.code,
        });
      }
      continue;
    }

    issues.push({
      kind: 'unresolved-code',
      astroSlug,
      expression: codeExpr,
      line: tagLine,
    });
  }

  return { snippets, issues };
}
