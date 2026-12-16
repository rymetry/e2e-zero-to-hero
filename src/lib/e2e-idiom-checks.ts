import ts from 'typescript';

export type E2eIdiomRule =
  | 'unused-web-test-import'
  | 'missing-agent-tag'
  | 'deprecated-requires-option'
  | 'mid-test-expect';

export interface E2eIdiomIssue {
  readonly rule: E2eIdiomRule;
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

type RunnerCallKind = 'describe' | 'test' | 'setup';

const WEB_TEST_IMPORT_NAMES = new Set(['test', 'describe']);
const UI_ACTION_METHODS = new Set([
  'tap',
  'fill',
  'check',
  'uncheck',
  'selectOption',
  'press',
  'setInputFiles',
  'goto',
  'reload',
  'goBack',
  'goForward',
]);

function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return (
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
  );
}

function getRunnerCallKind(
  expression: ts.Expression,
): RunnerCallKind | undefined {
  if (ts.isIdentifier(expression)) {
    if (expression.text === 'describe') {
      return 'describe';
    }
    if (expression.text === 'test') {
      return 'test';
    }
    return undefined;
  }

  if (!ts.isPropertyAccessExpression(expression)) {
    return undefined;
  }

  if (expression.name.text === 'describe') {
    return 'describe';
  }
  if (
    expression.name.text === 'setup' &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === 'test'
  ) {
    return 'setup';
  }
  return undefined;
}

function findObjectProperty(
  options: ts.Expression | undefined,
  propertyName: string,
): ts.PropertyAssignment | undefined {
  if (!options || !ts.isObjectLiteralExpression(options)) {
    return undefined;
  }
  for (const property of options.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === propertyName
    ) {
      return property;
    }
  }
  return undefined;
}

function hasAgentTag(options: ts.Expression | undefined): boolean {
  const tagsProperty = findObjectProperty(options, 'tags');
  if (!tagsProperty || !ts.isArrayLiteralExpression(tagsProperty.initializer)) {
    return false;
  }
  return tagsProperty.initializer.elements.some(
    (element) => ts.isStringLiteral(element) && element.text === 'agent',
  );
}

function acquiresAgentFixture(
  callback: ts.ArrowFunction | ts.FunctionExpression,
): boolean {
  const firstParam = callback.parameters[0];
  if (!firstParam || !ts.isObjectBindingPattern(firstParam.name)) {
    return false;
  }
  return firstParam.name.elements.some((element) => {
    const bound = element.propertyName ?? element.name;
    return ts.isIdentifier(bound) && bound.text === 'agent';
  });
}

function isNamedReceiver(expression: ts.Expression, name: string): boolean {
  if (ts.isIdentifier(expression)) {
    return expression.text === name;
  }
  return (
    ts.isPropertyAccessExpression(expression) && expression.name.text === name
  );
}

function isExpectCall(call: ts.CallExpression): boolean {
  if (ts.isIdentifier(call.expression)) {
    return call.expression.text === 'expect';
  }
  return (
    ts.isPropertyAccessExpression(call.expression) &&
    ts.isIdentifier(call.expression.expression) &&
    call.expression.expression.text === 'expect'
  );
}

function isUiOrAgentActionCall(call: ts.CallExpression): boolean {
  if (!ts.isPropertyAccessExpression(call.expression)) {
    return false;
  }
  const methodName = call.expression.name.text;
  if (UI_ACTION_METHODS.has(methodName)) {
    return true;
  }
  if (
    methodName === 'open' &&
    isNamedReceiver(call.expression.expression, 'app')
  ) {
    return true;
  }
  return (
    methodName === 'act' && isNamedReceiver(call.expression.expression, 'agent')
  );
}

function classifyStatement(
  statement: ts.Statement,
): 'expect' | 'action' | 'other' {
  let sawExpect = false;
  let sawAction = false;

  const visit = (node: ts.Node): void => {
    if (
      ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node) ||
      ts.isFunctionDeclaration(node)
    ) {
      return;
    }
    if (ts.isCallExpression(node)) {
      if (isExpectCall(node)) {
        sawExpect = true;
      } else if (isUiOrAgentActionCall(node)) {
        sawAction = true;
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(statement);
  if (sawAction) {
    return 'action';
  }
  if (sawExpect) {
    return 'expect';
  }
  return 'other';
}

function flattenTryStatements(
  statements: readonly ts.Statement[],
): ts.Statement[] {
  const flat: ts.Statement[] = [];
  for (const statement of statements) {
    if (ts.isTryStatement(statement)) {
      flat.push(...flattenTryStatements(statement.tryBlock.statements));
    } else {
      flat.push(statement);
    }
  }
  return flat;
}

function checkMidTestExpects(
  sourceFile: ts.SourceFile,
  file: string,
  body: ts.ConciseBody,
  issues: E2eIdiomIssue[],
): void {
  if (!ts.isBlock(body)) {
    return;
  }

  const statements = flattenTryStatements(body.statements);
  const pendingExpects: ts.Statement[] = [];

  for (const statement of statements) {
    const kind = classifyStatement(statement);
    if (kind === 'expect') {
      pendingExpects.push(statement);
    } else if (kind === 'action') {
      for (const midExpect of pendingExpects) {
        issues.push({
          rule: 'mid-test-expect',
          file,
          line: lineOf(sourceFile, midExpect),
          message:
            'Wait for intermediate state with locator.waitFor() or browser.waitForURL() instead of calling expect() before later actions.',
        });
      }
      pendingExpects.length = 0;
    }
  }
}

function hasBrowserReference(sourceFile: ts.SourceFile): boolean {
  let found = false;

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      return;
    }
    if (
      ts.isIdentifier(node) &&
      node.text === 'browser' &&
      !(
        ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
      ) &&
      !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)
    ) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };

  ts.forEachChild(sourceFile, visit);
  return found;
}

function checkWebTestImports(
  sourceFile: ts.SourceFile,
  file: string,
  issues: E2eIdiomIssue[],
): void {
  const webTestImports: ts.ImportDeclaration[] = [];

  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) {
      continue;
    }
    if (
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@e2e-dev/web'
    ) {
      continue;
    }
    const clause = statement.importClause;
    if (
      !clause ||
      clause.phaseModifier === ts.SyntaxKind.TypeKeyword ||
      !clause.namedBindings ||
      !ts.isNamedImports(clause.namedBindings)
    ) {
      continue;
    }
    const importsRunner = clause.namedBindings.elements.some((specifier) => {
      if (specifier.isTypeOnly) {
        return false;
      }
      const importedName = (specifier.propertyName ?? specifier.name).text;
      return WEB_TEST_IMPORT_NAMES.has(importedName);
    });
    if (importsRunner) {
      webTestImports.push(statement);
    }
  }

  if (hasBrowserReference(sourceFile)) {
    return;
  }

  for (const decl of webTestImports) {
    issues.push({
      rule: 'unused-web-test-import',
      file,
      line: lineOf(sourceFile, decl),
      message:
        "Import test/describe from 'e2e' when the file does not use the browser fixture.",
    });
  }
}

export function checkE2eIdioms(file: string, code: string): E2eIdiomIssue[] {
  const sourceFile = ts.createSourceFile(
    file,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const issues: E2eIdiomIssue[] = [];

  checkWebTestImports(sourceFile, file, issues);

  const visit = (node: ts.Node, inAgentDescribe: boolean): void => {
    if (ts.isCallExpression(node)) {
      const kind = getRunnerCallKind(node.expression);
      if (kind !== undefined) {
        const hasOptions = node.arguments.length === 3;
        const optionsArg = hasOptions ? node.arguments[1] : undefined;
        const callbackArg = hasOptions ? node.arguments[2] : node.arguments[1];

        const requiresProp = findObjectProperty(optionsArg, 'requires');
        if (requiresProp) {
          issues.push({
            rule: 'deprecated-requires-option',
            file,
            line: lineOf(sourceFile, requiresProp),
            message: "Replace deprecated 'requires' option with 'platforms'.",
          });
        }

        if (
          callbackArg &&
          (ts.isArrowFunction(callbackArg) ||
            ts.isFunctionExpression(callbackArg))
        ) {
          if (kind === 'describe') {
            visit(callbackArg.body, inAgentDescribe || hasAgentTag(optionsArg));
            return;
          }
          if (kind === 'test') {
            if (
              acquiresAgentFixture(callbackArg) &&
              !inAgentDescribe &&
              !hasAgentTag(optionsArg)
            ) {
              issues.push({
                rule: 'missing-agent-tag',
                file,
                line: lineOf(sourceFile, node),
                message:
                  "Tests that use the agent fixture must include 'agent' in tags.",
              });
            }
            checkMidTestExpects(sourceFile, file, callbackArg.body, issues);
          }
        }
      }
    }
    ts.forEachChild(node, (child) => visit(child, inAgentDescribe));
  };

  visit(sourceFile, false);
  return issues;
}
