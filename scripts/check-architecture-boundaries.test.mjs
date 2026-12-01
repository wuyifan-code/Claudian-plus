import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const ROOT = process.cwd();
const SOURCE_ROOT = path.join(ROOT, 'src');
const SHARED_PROVIDER_LAYERS = new Set(['acp']);

function listTypeScriptFiles(root) {
  const files = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const entryPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'vendor') continue;
      files.push(...listTypeScriptFiles(entryPath));
    } else if (
      entry.isFile()
      && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))
      && !entry.name.endsWith('.d.ts')
    ) {
      files.push(entryPath);
    }
  }
  return files;
}

function getConcreteProviderIds() {
  const providersDir = path.join(SOURCE_ROOT, 'providers');
  const ids = new Set();
  for (const entry of fs.readdirSync(providersDir, { withFileTypes: true })) {
    if (entry.isDirectory() && !SHARED_PROVIDER_LAYERS.has(entry.name)) {
      ids.add(entry.name);
    }
  }
  return ids;
}

function toRel(filePath) {
  return path.relative(ROOT, filePath).split(path.sep).join('/');
}

function resolveLocalImport(fromFile, specifier) {
  let candidateBase = null;
  if (specifier.startsWith('@/')) {
    candidateBase = path.join(SOURCE_ROOT, specifier.slice(2));
  } else if (specifier.startsWith('.')) {
    candidateBase = path.resolve(path.dirname(fromFile), specifier);
  } else {
    return null;
  }

  const candidates = [
    candidateBase,
    `${candidateBase}.ts`,
    `${candidateBase}.tsx`,
    path.join(candidateBase, 'index.ts'),
    path.join(candidateBase, 'index.tsx'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return toRel(candidate);
    }
  }
  return null;
}

function getProviderSegment(relPath) {
  if (!relPath.startsWith('src/providers/')) return null;
  const parts = relPath.split('/');
  if (parts.length < 3 || parts[2].endsWith('.ts') || parts[2].endsWith('.tsx')) return null;
  return parts[2];
}

function isConcreteProviderPath(relPath) {
  const segment = getProviderSegment(relPath);
  return segment !== null && !SHARED_PROVIDER_LAYERS.has(segment);
}

function isImportDeclarationTypeOnly(stmt) {
  const clause = stmt.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  if (clause.name) return false;
  if (
    clause.namedBindings
    && ts.isNamedImports(clause.namedBindings)
    && clause.namedBindings.elements.length > 0
  ) {
    return clause.namedBindings.elements.every(element => element.isTypeOnly);
  }
  return false;
}

function isExportDeclarationTypeOnly(stmt) {
  if (stmt.isTypeOnly) return true;
  if (
    stmt.exportClause
    && ts.isNamedExports(stmt.exportClause)
    && stmt.exportClause.elements.length > 0
  ) {
    return stmt.exportClause.elements.every(element => element.isTypeOnly);
  }
  return false;
}

function buildImportGraph() {
  const files = listTypeScriptFiles(SOURCE_ROOT);
  const edges = new Map();
  const externalValueImports = [];
  const sourceFiles = new Map();

  for (const file of files) {
    const rel = toRel(file);
    const content = fs.readFileSync(file, 'utf8');
    const sourceFile = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
    sourceFiles.set(rel, sourceFile);
    const fileEdges = [];
    edges.set(rel, fileEdges);

    function recordSpecifier(spec, { typeOnly, dynamic }) {
      const target = resolveLocalImport(file, spec);
      if (target) {
        fileEdges.push({ target, typeOnly, dynamic });
      } else if (!typeOnly && !dynamic) {
        externalValueImports.push({ file: rel, specifier: spec });
      }
    }

    for (const stmt of sourceFile.statements) {
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
        recordSpecifier(stmt.moduleSpecifier.text, {
          typeOnly: isImportDeclarationTypeOnly(stmt),
          dynamic: false,
        });
      } else if (
        ts.isExportDeclaration(stmt)
        && stmt.moduleSpecifier
        && ts.isStringLiteral(stmt.moduleSpecifier)
      ) {
        recordSpecifier(stmt.moduleSpecifier.text, {
          typeOnly: isExportDeclarationTypeOnly(stmt),
          dynamic: false,
        });
      } else if (
        ts.isImportEqualsDeclaration(stmt)
        && ts.isExternalModuleReference(stmt.moduleReference)
        && stmt.moduleReference.expression
        && ts.isStringLiteral(stmt.moduleReference.expression)
      ) {
        recordSpecifier(stmt.moduleReference.expression.text, {
          typeOnly: Boolean(stmt.isTypeOnly),
          dynamic: false,
        });
      }
    }

    function visitNestedModuleRefs(node) {
      if (
        ts.isCallExpression(node)
        && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && node.arguments.length === 1
        && ts.isStringLiteral(node.arguments[0])
      ) {
        recordSpecifier(node.arguments[0].text, { typeOnly: false, dynamic: true });
      } else if (
        ts.isCallExpression(node)
        && ts.isIdentifier(node.expression)
        && node.expression.text === 'require'
        && node.arguments.length === 1
        && ts.isStringLiteral(node.arguments[0])
      ) {
        recordSpecifier(node.arguments[0].text, { typeOnly: false, dynamic: false });
      } else if (
        ts.isImportTypeNode(node)
        && ts.isLiteralTypeNode(node.argument)
        && ts.isStringLiteral(node.argument.literal)
      ) {
        recordSpecifier(node.argument.literal.text, { typeOnly: true, dynamic: false });
      }
      ts.forEachChild(node, visitNestedModuleRefs);
    }
    visitNestedModuleRefs(sourceFile);
  }

  return { edges, externalValueImports, sourceFiles };
}

function findCycles(edges, options = {}) {
  const { includeTypeOnly = false } = options;
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];

  function strongConnect(node) {
    indices.set(node, index);
    lowlink.set(node, index);
    index += 1;
    stack.push(node);
    onStack.add(node);

    for (const edge of edges.get(node) ?? []) {
      if ((!includeTypeOnly && edge.typeOnly) || !edges.has(edge.target)) continue;
      if (!indices.has(edge.target)) {
        strongConnect(edge.target);
        lowlink.set(node, Math.min(lowlink.get(node), lowlink.get(edge.target)));
      } else if (onStack.has(edge.target)) {
        lowlink.set(node, Math.min(lowlink.get(node), indices.get(edge.target)));
      }
    }

    if (lowlink.get(node) === indices.get(node)) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      if (component.length > 1) {
        cycles.push(component.sort());
      } else if (
        (edges.get(node) ?? []).some(
          edge => (includeTypeOnly || !edge.typeOnly) && edge.target === node,
        )
      ) {
        cycles.push([node]);
      }
    }
  }

  for (const node of edges.keys()) {
    if (!indices.has(node)) strongConnect(node);
  }
  return cycles;
}

function findEdgeViolations(edges, fromPredicate, toPredicate) {
  const violations = [];
  for (const [from, list] of edges.entries()) {
    if (!fromPredicate(from)) continue;
    for (const edge of list) {
      if (toPredicate(edge, from)) {
        violations.push(`${from} -> ${edge.target}`);
      }
    }
  }
  return violations.sort();
}

function getDeclarationName(node) {
  if (
    (ts.isFunctionDeclaration(node)
      || ts.isClassDeclaration(node)
      || ts.isInterfaceDeclaration(node)
      || ts.isTypeAliasDeclaration(node))
    && node.name
  ) {
    return node.name.text;
  }
  if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
    return node.name.text;
  }
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
    return node.name.text;
  }
  return undefined;
}

const graph = buildImportGraph();

test('core is independent from main, app, features, shared, and providers', () => {
  const violations = findEdgeViolations(
    graph.edges,
    from => from.startsWith('src/core/'),
    edge => (
      edge.target === 'src/main.ts'
      || edge.target.startsWith('src/app/')
      || edge.target.startsWith('src/features/')
      || edge.target.startsWith('src/shared/')
      || edge.target.startsWith('src/providers/')
    ),
  );
  assert.deepEqual(violations, []);
});

test('providers are independent from main, app, and features', () => {
  const violations = findEdgeViolations(
    graph.edges,
    from => from.startsWith('src/providers/'),
    edge => (
      edge.target === 'src/main.ts'
      || edge.target.startsWith('src/app/')
      || edge.target.startsWith('src/features/')
    ),
  );
  assert.deepEqual(violations, []);
});

test('concrete providers do not import each other outside the shared acp protocol layer', () => {
  const violations = findEdgeViolations(
    graph.edges,
    from => isConcreteProviderPath(from),
    (edge, from) => {
      if (!edge.target.startsWith('src/providers/')) return false;
      const fromProvider = getProviderSegment(from);
      const toProvider = getProviderSegment(edge.target);
      if (toProvider === null) return true; // concrete provider should not import providers/index.ts
      if (toProvider === fromProvider) return false;
      return !SHARED_PROVIDER_LAYERS.has(toProvider);
    },
  );
  assert.deepEqual(violations, []);
});

test('features are independent from the composition root and app adapters', () => {
  const violations = findEdgeViolations(
    graph.edges,
    from => from.startsWith('src/features/'),
    edge => edge.target === 'src/main.ts' || edge.target.startsWith('src/app/'),
  );
  assert.deepEqual(violations, []);
});

test('features and shared UI are independent from providers', () => {
  const violations = findEdgeViolations(
    graph.edges,
    from => from.startsWith('src/features/') || from.startsWith('src/shared/'),
    edge => edge.target.startsWith('src/providers/'),
  );
  assert.deepEqual(violations, []);
});

test('shared UI is independent from features, app adapters, and the composition root', () => {
  const violations = findEdgeViolations(
    graph.edges,
    from => from.startsWith('src/shared/'),
    edge => (
      edge.target === 'src/main.ts'
      || edge.target.startsWith('src/app/')
      || edge.target.startsWith('src/features/')
    ),
  );
  assert.deepEqual(violations, []);
});

test('utils have no runtime dependencies on upper layers', () => {
  const violations = findEdgeViolations(
    graph.edges,
    from => from.startsWith('src/utils/'),
    edge => {
      if (edge.target.startsWith('src/utils/') || edge.target.startsWith('src/i18n/')) {
        return false;
      }
      // Type-only imports from core/types are allowed for domain-typed utilities (ADR-006).
      if (edge.typeOnly && edge.target.startsWith('src/core/types/')) {
        return false;
      }
      return true;
    },
  );
  assert.deepEqual(violations, []);
});

test('i18n is a leaf module with no upward layer dependencies', () => {
  const violations = findEdgeViolations(
    graph.edges,
    from => from.startsWith('src/i18n/'),
    edge => !edge.target.startsWith('src/i18n/'),
  );
  assert.deepEqual(violations, []);
});

test('app adapters are independent from the composition root and concrete providers', () => {
  const violations = findEdgeViolations(
    graph.edges,
    from => from.startsWith('src/app/'),
    edge => edge.target === 'src/main.ts' || isConcreteProviderPath(edge.target),
  );
  assert.deepEqual(violations, []);
});

test('composition root only imports providers through src/providers/index.ts', () => {
  const violations = findEdgeViolations(
    graph.edges,
    from => from === 'src/main.ts',
    edge => edge.target.startsWith('src/providers/') && edge.target !== 'src/providers/index.ts',
  );
  assert.deepEqual(violations, []);
});

test('source modules have zero runtime circular dependencies', () => {
  assert.deepEqual(findCycles(graph.edges, { includeTypeOnly: false }), []);
});

test('source modules have zero type-level circular dependencies', () => {
  assert.deepEqual(findCycles(graph.edges, { includeTypeOnly: true }), []);
});

test('persisted settings changes use the coordinator boundary', () => {
  const allowed = new Set([
    'src/main.ts',
    'src/app/providers/ClaudianPlusProviderHost.ts',
  ]);
  const matches = new Set();
  for (const [file, sf] of graph.sourceFiles.entries()) {
    if (allowed.has(file)) continue;
    function visit(node) {
      if (
        ts.isCallExpression(node)
        && ts.isPropertyAccessExpression(node.expression)
        && node.expression.name.text === 'saveSettings'
      ) {
        matches.add(file);
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
  assert.deepEqual([...matches].sort(), []);
});

test('features and shared UI do not hardcode concrete provider IDs', () => {
  const providerIds = getConcreteProviderIds();
  const violations = [];
  for (const [file, sf] of graph.sourceFiles.entries()) {
    if (!file.startsWith('src/features/') && !file.startsWith('src/shared/')) continue;
    function visit(node) {
      if (
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
        && providerIds.has(node.text)
      ) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        violations.push(`${file}:${line} (${node.text})`);
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
  assert.deepEqual(violations, []);
});

test('canonical runtime record guards live only in src/utils/guards.ts', () => {
  const banned = new Set([
    'isRecord',
    'isPlainObject',
    'isJsonObject',
    'isDshObject',
    'isObjectRecord',
    'asRecord',
    'asRecordOrEmpty',
  ]);
  const violations = [];
  for (const [file, sf] of graph.sourceFiles.entries()) {
    if (file === 'src/utils/guards.ts') continue;
    function visit(node) {
      const name = getDeclarationName(node);
      if (name && banned.has(name)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        violations.push(`${file}:${line} (${name})`);
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
  assert.deepEqual(violations, []);
});

test('canonical core and utility primitives are not duplicated across modules', () => {
  const canonicalOwners = new Map([
    ['StreamChunkQueue', 'src/core/runtime/StreamChunkQueue.ts'],
    ['AntigravityChunkQueue', 'src/core/runtime/StreamChunkQueue.ts'],
    ['normalizeHostnameCliPaths', 'src/core/providers/providerConfig.ts'],
    ['ensureProviderProjectionMap', 'src/core/providers/settingsProjection.ts'],
    ['ensureCodexProjectionMap', 'src/core/providers/settingsProjection.ts'],
    ['sameStringList', 'src/core/providers/compareCollections.ts'],
    ['yieldToMainThread', 'src/utils/concurrency.ts'],
    ['parsePathEntriesForPlatform', 'src/utils/path.ts'],
    ['stripSurroundingQuotes', 'src/utils/path.ts'],
    ['writeFileIfChanged', 'src/core/storage/writeFileIfChanged.ts'],
    ['writeIfChanged', 'src/core/storage/writeFileIfChanged.ts'],
    ['isCanvasNodeOperation', 'src/core/obsidian/obsidianToolKernel.ts'],
    ['isCanvasEdgeOperation', 'src/core/obsidian/obsidianToolKernel.ts'],
    ['parseCanvasWritePlan', 'src/core/obsidian/obsidianToolKernel.ts'],
    ['parseCanvasPlan', 'src/core/obsidian/obsidianToolKernel.ts'],
    ['parsePropertiesOperation', 'src/core/obsidian/obsidianToolKernel.ts'],
    ['buildGraphNeighbors', 'src/core/obsidian/links.ts'],
    ['formatCliPathError', 'src/shared/settings/ProviderCliPathSetting.ts'],
    ['validateCliPath', 'src/shared/settings/ProviderCliPathSetting.ts'],
    ['pushOption', 'src/core/providers/modelOptions.ts'],
    ['pushUniqueProviderOption', 'src/core/providers/modelOptions.ts'],
    ['sameDiscoveredModels', 'src/providers/acp/discoveryComparison.ts'],
    ['sameAcpDiscoveredModels', 'src/providers/acp/discoveryComparison.ts'],
    ['cloneDiscoveredModels', 'src/providers/acp/discoveryComparison.ts'],
    ['cloneAcpDiscoveredModels', 'src/providers/acp/discoveryComparison.ts'],
    ['AgentSkillDocument', 'src/core/skills/AgentSkill.ts'],
    ['AgentSkillDiagnostic', 'src/core/skills/AgentSkill.ts'],
    ['hashAgentSkillContent', 'src/core/skills/agentSkillScanner.ts'],
    ['scanAgentSkillSources', 'src/core/skills/agentSkillScanner.ts'],
    ['AGENT_SKILL_SOURCES', 'src/core/skills/agentSkillScanner.ts'],
    ['cloneCanvasData', 'src/core/obsidian/canvas.ts'],
    ['normalizeCanvasRelativePath', 'src/core/obsidian/canvas.ts'],
    ['isClosingCodeFence', 'src/utils/markdownSegments.ts'],
    ['requestFrame', 'src/utils/animationFrame.ts'],
    ['cancelFrame', 'src/utils/animationFrame.ts'],
    ['parseDshNativeBinding', 'src/providers/dsh/runtime/dshNativeBinding.ts'],
    ['DshNativeBinding', 'src/providers/dsh/runtime/dshNativeBinding.ts'],
    ['normalizeDshHome', 'src/providers/dsh/runtime/dshNativeBinding.ts'],
    ['isSilentWriteStdinInput', 'src/providers/codex/normalization/codexToolNormalization.ts'],
    ['normalizeCodexTargetPath', 'src/providers/codex/runtime/CodexRuntimeContext.ts'],
    ['joinCodexTargetPath', 'src/providers/codex/runtime/CodexRuntimeContext.ts'],
    ['ToolUseFields', 'src/providers/claude/stream/toolInputStreamState.ts'],
    ['featureCopy', null],
  ]);
  const violations = [];
  for (const [file, sf] of graph.sourceFiles.entries()) {
    function visit(node) {
      const name = getDeclarationName(node);
      if (name && canonicalOwners.has(name) && canonicalOwners.get(name) !== file) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        const owner = canonicalOwners.get(name);
        const detail = owner === null
          ? `${name} is banned`
          : `${name} belongs in ${owner}`;
        violations.push(`${file}:${line} (${detail})`);
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
  assert.deepEqual(violations, []);
});

test('no source module statically imports an externalized package at load time', () => {
  // The build externalizes @modelcontextprotocol/sdk (bundling it costs ~835 KB and
  // would blow the bundle ceiling, and the installed plugin folder ships only
  // main.js/manifest.json/styles.css so it cannot be vendored either). A static
  // import therefore becomes a top-level require() in main.js that cannot resolve
  // inside Obsidian, and the whole plugin refuses to load — exactly the failure
  // observed on 2026-09-18. Value imports must be dynamic (await import); type-only
  // imports erase at compile time and stay allowed.
  const violations = graph.externalValueImports
    .filter(
      entry => entry.specifier === '@modelcontextprotocol/sdk'
        || entry.specifier.startsWith('@modelcontextprotocol/sdk/'),
    )
    .map(entry => `${entry.file} -> ${entry.specifier}`);
  assert.deepEqual(violations, []);
});
