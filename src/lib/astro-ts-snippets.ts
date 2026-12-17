import ts from 'typescript';
import {
  type ChapterTsSnippet,
  normalizeSnippetPath,
} from './chapter-ts-snippets';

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

type ArrayCodeEntry =
  | {
      readonly ok: true;
      readonly filename: string | undefined;
      readonly code: string;
      readonly line: number;
    }
  | {
      readonly ok: false;
      readonly expression: string;
      readonly line: number;
    };

interface MapScope {
  readonly arrayName: string;
  readonly paramName: string;
  readonly start: number;
  readonly end: number;
}

type AttrValue =
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'expr'; readonly expression: string };

const FRONTMATTER_OPEN = /^---[ \t]*\r?\n/;
const FRONTMATTER_CLOSE_AT_POS = /^---[ \t]*(?:\r?\n|$)/;
const TEMPLATE_COMMENTS = /\{\/\*[\s\S]*?\*\/\}|<!--[\s\S]*?-->/g;
const CODE_TAG_PATTERN = /<Code\b([\s\S]*?)\/>/g;
const MAP_CALL_PATTERN =
  /([A-Za-z_$][\w$]*)\.map\(\s*(?:\(\s*([A-Za-z_$][\w$]*)(?:\s*,[^)]*)?\)|([A-Za-z_$][\w$]*))\s*=>/g;
const TS_LANGUAGES = new Set(['ts', 'typescript', 'mts']);
const TS_EXTENSION_PATTERN = /\.m?ts$/;
const IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]*$/;
const MEMBER_CODE_PATTERN = /^([A-Za-z_$][\w$]*)\.code$/;
const STRING_LITERAL_EXPR = /^(?:"([^"]*)"|'([^']*)'|`([^`]*)`)$/;

function lineNumberAt(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

function splitAstroFrontmatter(
  source: string,
):
  | { readonly frontmatter: string; readonly templateStart: number }
  | undefined {
  const openMatch = FRONTMATTER_OPEN.exec(source);
  if (!openMatch) return undefined;

  const afterOpen = source.slice(openMatch[0].length);
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    afterOpen,
  );
  const templateBraceDepths: number[] = [];

  for (
    let token = scanner.scan();
    token !== ts.SyntaxKind.EndOfFileToken;
    token = scanner.scan()
  ) {
    if (token === ts.SyntaxKind.TemplateHead) {
      templateBraceDepths.push(0);
      continue;
    }
    if (templateBraceDepths.length > 0) {
      if (token === ts.SyntaxKind.OpenBraceToken) {
        templateBraceDepths[templateBraceDepths.length - 1] += 1;
        continue;
      }
      if (token === ts.SyntaxKind.CloseBraceToken) {
        const depth = templateBraceDepths.pop();
        if (depth === 0) {
          if (
            scanner.reScanTemplateToken(false) === ts.SyntaxKind.TemplateMiddle
          ) {
            templateBraceDepths.push(0);
          }
        } else if (depth !== undefined) {
          templateBraceDepths.push(depth - 1);
        }
        continue;
      }
    }

    const pos = scanner.getTokenStart();
    if (pos !== 0 && afterOpen[pos - 1] !== '\n') continue;
    const closeMatch = FRONTMATTER_CLOSE_AT_POS.exec(afterOpen.slice(pos));
    if (!closeMatch) continue;

    return {
      frontmatter: afterOpen.slice(0, pos),
      templateStart: openMatch[0].length + pos + closeMatch[0].length,
    };
  }

  return undefined;
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression;
  }
  return current;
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
  const unwrapped = unwrapExpression(node);
  const literal = stringLiteralValue(unwrapped);
  if (literal !== undefined) return literal;
  if (ts.isIdentifier(unwrapped)) {
    return constStrings.get(unwrapped.text)?.value;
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

  const frontmatterLine = (node: ts.Node): number =>
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line +
    2;

  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
      const declLine = frontmatterLine(decl);

      const text = resolveStringExpression(decl.initializer, constStrings);
      if (text !== undefined) {
        constStrings.set(decl.name.text, { value: text, line: declLine });
        continue;
      }

      const unwrapped = unwrapExpression(decl.initializer);
      if (!ts.isArrayLiteralExpression(unwrapped)) continue;

      const entries: ArrayCodeEntry[] = [];
      for (const [index, element] of unwrapped.elements.entries()) {
        const elementUnwrapped = unwrapExpression(element);
        const elementLine = frontmatterLine(element);
        if (!ts.isObjectLiteralExpression(elementUnwrapped)) {
          entries.push({
            ok: false,
            expression: `${decl.name.text}[${index}].code`,
            line: elementLine,
          });
          continue;
        }

        let hasFilenameProp = false;
        let filename: string | undefined;
        let filenameLine = elementLine;
        let code: string | undefined;
        let codeLine = elementLine;

        for (const prop of elementUnwrapped.properties) {
          if (ts.isShorthandPropertyAssignment(prop)) {
            const propLine = frontmatterLine(prop);
            if (prop.name.text === 'filename') {
              hasFilenameProp = true;
              filename = constStrings.get(prop.name.text)?.value;
              filenameLine = propLine;
            } else if (prop.name.text === 'code') {
              code = constStrings.get(prop.name.text)?.value;
              codeLine = propLine;
            }
            continue;
          }
          if (!ts.isPropertyAssignment(prop)) continue;
          const propName = propertyNameText(prop.name);
          const valueLine = frontmatterLine(prop.initializer);
          if (propName === 'filename') {
            hasFilenameProp = true;
            filename = resolveStringExpression(prop.initializer, constStrings);
            filenameLine = valueLine;
          } else if (propName === 'code') {
            code = resolveStringExpression(prop.initializer, constStrings);
            codeLine = valueLine;
          }
        }

        if (code === undefined) {
          entries.push({
            ok: false,
            expression: `${decl.name.text}[${index}].code`,
            line: codeLine,
          });
        } else if (hasFilenameProp && filename === undefined) {
          entries.push({
            ok: false,
            expression: `${decl.name.text}[${index}].filename`,
            line: filenameLine,
          });
        } else {
          entries.push({ ok: true, filename, code, line: codeLine });
        }
      }

      arrayCodeEntries.set(decl.name.text, entries);
    }
  }

  return { constStrings, arrayCodeEntries };
}

function maskTemplateComments(template: string): string {
  return template.replace(TEMPLATE_COMMENTS, (match) =>
    match.replace(/[^\n]/g, ' '),
  );
}

function findMatchingParen(text: string, callStartIndex: number): number {
  let depth = 0;
  let quote: '"' | "'" | '`' | undefined;
  for (let i = callStartIndex; text[i] !== undefined; i += 1) {
    const ch = text[i];
    if (quote !== undefined) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = undefined;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

function findMapScopes(template: string): MapScope[] {
  const scopes: MapScope[] = [];
  for (const match of template.matchAll(MAP_CALL_PATTERN)) {
    const end = findMatchingParen(template, match.index);
    scopes.push({
      arrayName: match[1],
      paramName: match[2] ?? match[3],
      start: match.index,
      end,
    });
  }
  return scopes;
}

function resolveMappedArray(
  scopes: readonly MapScope[],
  alias: string,
  offset: number,
): string | undefined {
  let matched: string | undefined;
  for (const scope of scopes) {
    if (
      scope.paramName === alias &&
      scope.start < offset &&
      offset < scope.end
    ) {
      matched = scope.arrayName;
    }
  }
  return matched;
}

function readAttr(attrs: string, name: string): AttrValue | undefined {
  const match = attrs.match(
    new RegExp(
      `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{([^}]*)\\})`,
    ),
  );
  if (!match) return undefined;
  if (match[1] !== undefined) return { kind: 'string', value: match[1] };
  if (match[2] !== undefined) return { kind: 'string', value: match[2] };
  return { kind: 'expr', expression: match[3].trim() };
}

function resolveInlineStringExpr(
  expression: string,
  constStrings: ReadonlyMap<string, StringBinding>,
): string | undefined {
  const literal = STRING_LITERAL_EXPR.exec(expression);
  if (literal) return literal[1] ?? literal[2] ?? literal[3];
  return constStrings.get(expression)?.value;
}

function resolveAttrString(
  attr: AttrValue | undefined,
  constStrings: ReadonlyMap<string, StringBinding>,
): string | undefined {
  if (!attr) return undefined;
  if (attr.kind === 'string') return attr.value;
  return resolveInlineStringExpr(attr.expression, constStrings);
}

function resolveSnippetPath(
  astroSlug: string,
  rawTitle: string,
  fallbackPath: string,
  line: number,
  issues: AstroSnippetIssue[],
): string | undefined {
  const trimmedTitle = rawTitle.trim();
  if (!TS_EXTENSION_PATTERN.test(trimmedTitle)) {
    return fallbackPath;
  }
  const safePath = normalizeSnippetPath(trimmedTitle);
  if (!safePath) {
    issues.push({ kind: 'invalid-title', astroSlug, rawTitle, line });
    return undefined;
  }
  return safePath;
}

export function extractAstroTsSnippets(
  astroSlug: string,
  source: string,
): ExtractAstroTsSnippetsResult {
  const split = splitAstroFrontmatter(source);
  if (!split) {
    return { snippets: [], issues: [] };
  }

  const { constStrings, arrayCodeEntries } = parseFrontmatterBindings(
    astroSlug,
    split.frontmatter,
  );
  const maskedTemplate = maskTemplateComments(
    source.slice(split.templateStart),
  );
  const mapScopes = findMapScopes(maskedTemplate);

  const snippets: ChapterTsSnippet[] = [];
  const issues: AstroSnippetIssue[] = [];

  for (const tagMatch of maskedTemplate.matchAll(CODE_TAG_PATTERN)) {
    const attrs = tagMatch[1];
    const lang = resolveAttrString(readAttr(attrs, 'lang'), constStrings)
      ?.trim()
      .toLowerCase();
    if (!lang || !TS_LANGUAGES.has(lang)) continue;

    const codeAttr = readAttr(attrs, 'code');
    if (!codeAttr) continue;

    const tagLine = lineNumberAt(source, split.templateStart + tagMatch.index);
    const titleAttr = resolveAttrString(readAttr(attrs, 'title'), constStrings);

    const pushLiteralSnippet = (literalCode: string): void => {
      const fallbackPath = `astro/inline-${tagLine}.ts`;
      const rawTitle = titleAttr ?? fallbackPath;
      const normalizedPath = resolveSnippetPath(
        astroSlug,
        rawTitle,
        fallbackPath,
        tagLine,
        issues,
      );
      if (normalizedPath) {
        snippets.push({
          chapterSlug: astroSlug,
          sourceFilePath: astroSlug,
          rawTitle,
          normalizedPath,
          bodyStartLine: tagLine,
          code: literalCode,
        });
      }
    };

    if (codeAttr.kind === 'string') {
      pushLiteralSnippet(codeAttr.value);
      continue;
    }

    const codeExpr = codeAttr.expression;
    const inlineMatch = STRING_LITERAL_EXPR.exec(codeExpr);
    if (inlineMatch) {
      pushLiteralSnippet(inlineMatch[1] ?? inlineMatch[2] ?? inlineMatch[3]);
      continue;
    }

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

      const fallbackPath = `astro/${codeExpr}.ts`;
      const rawTitle = titleAttr ?? fallbackPath;
      const normalizedPath = resolveSnippetPath(
        astroSlug,
        rawTitle,
        fallbackPath,
        tagLine,
        issues,
      );
      if (normalizedPath) {
        snippets.push({
          chapterSlug: astroSlug,
          sourceFilePath: astroSlug,
          rawTitle,
          normalizedPath,
          bodyStartLine: binding.line,
          code: binding.value,
        });
      }
      continue;
    }

    const memberMatch = codeExpr.match(MEMBER_CODE_PATTERN);
    if (memberMatch) {
      const arrayName = resolveMappedArray(
        mapScopes,
        memberMatch[1],
        tagMatch.index,
      );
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
      for (const [index, entry] of entries.entries()) {
        if (!entry.ok) {
          issues.push({
            kind: 'unresolved-code',
            astroSlug,
            expression: entry.expression,
            line: entry.line,
          });
          continue;
        }
        const rawTitle = entry.filename ?? `astro/${arrayName}-${index}.ts`;
        const safePath = normalizeSnippetPath(rawTitle.trim());
        if (!safePath) {
          issues.push({
            kind: 'invalid-title',
            astroSlug,
            rawTitle,
            line: entry.line,
          });
          continue;
        }
        const dedupKey = `${safePath}\0${entry.code}`;
        if (seenIdentical.has(dedupKey)) continue;
        seenIdentical.add(dedupKey);
        snippets.push({
          chapterSlug: astroSlug,
          sourceFilePath: astroSlug,
          rawTitle,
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
