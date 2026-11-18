/* eslint-disable no-undef, no-console -- standalone analysis script, not product code */
// Chapter 7: cohesion (LCOM4 of a module) and positional-parameter counts, from the TypeScript AST.
//   OTT_TS=/path/to/node_modules/typescript node report/scripts/ch07_ast.mjs [repoRoot]
// Needs the `typescript` package (any checkout where `make install` ran). Writes report/data/ch07-lcom.csv,
// ch07-params.csv and ch07-ast-summary.json. All numbers are MEASURED from the sources at the current commit.
//
// LCOM4 of a module: the code has no production classes, so the unit of cohesion is the source file.
//   methods = top-level functions (function declarations and consts initialised with an arrow/function)
//   fields  = top-level consts that are not functions
//   two methods are related if one mentions the other by name, or both mention the same field.
//   LCOM4 = number of connected groups (1 = cohesive; n = the file holds n unrelated groups).
// Only files with at least two methods are scored. Type-only sharing (an interface used by two functions) is NOT
// counted as a relation: that is the limit of the proxy and makes files of independent mappers look worse.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(
  process.argv[2] ?? path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..'),
);
const TS_DIR = process.env.OTT_TS ?? path.join(ROOT, 'node_modules', 'typescript');
const ts = createRequire(import.meta.url)(TS_DIR);
const OUT = path.join(ROOT, 'report', 'data');

const SRC = ['kernel/src', 'platform/src', 'services'];
function walk(dir, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['node_modules', 'tests', 'dist'].includes(e.name)) continue;
      walk(p, acc);
    } else if (/\.tsx?$/.test(e.name)) acc.push(p);
  }
  return acc;
}
const files = SRC.flatMap((d) =>
  fs.existsSync(path.join(ROOT, d)) ? walk(path.join(ROOT, d), []) : [],
).sort();

const isCallable = (init) => init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init));
function identifiers(node, out) {
  const visit = (n) => {
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const isMemberName =
        p &&
        ((ts.isPropertyAccessExpression(p) && p.name === n) ||
          (ts.isPropertyAssignment(p) && p.name === n) ||
          (ts.isMethodDeclaration(p) && p.name === n) ||
          (ts.isPropertySignature(p) && p.name === n));
      if (!isMemberName) out.add(n.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}
function layerOf(rel) {
  const p = rel.split('/');
  if (p[0] === 'kernel') return 'kernel';
  if (p[0] === 'platform') return 'platform';
  if (p[2] === 'contract') return 'contract';
  return p[3] === 'adapters' ? `adapters-${p[4] === 'inbound' ? 'in' : 'out'}` : p[3];
}

const lcomRows = [];
const paramRows = [];
let classes = 0,
  interfaces = 0,
  interfaceMethods = 0,
  topCallables = 0;
const ifaceRows = [];
for (const file of files) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const sf = ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.ES2023,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const methods = new Map(); // name -> node
  const fields = new Set();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) methods.set(st.name.text, st);
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        if (isCallable(d.initializer)) methods.set(d.name.text, d.initializer);
        else fields.add(d.name.text);
      }
    } else if (ts.isClassDeclaration(st)) classes++;
    else if (ts.isInterfaceDeclaration(st)) {
      interfaces++;
      const n = st.members.filter(
        (m) =>
          ts.isMethodSignature(m) || (ts.isPropertySignature(m) && m.type && ts.isFunctionTypeNode(m.type)),
      ).length;
      interfaceMethods += n;
      ifaceRows.push([rel, st.name.text, n, st.members.length]);
    }
  }
  topCallables += methods.size;
  // ---- LCOM4
  if (methods.size >= 2) {
    const names = [...methods.keys()];
    const uses = new Map(names.map((m) => [m, identifiers(methods.get(m), new Set())]));
    const parent = new Map([...names, ...[...fields].map((f) => `field:${f}`)].map((m) => [m, m]));
    const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
    const union = (a, b) => parent.set(find(a), find(b));
    for (const a of names) {
      for (const b of names) if (a !== b && uses.get(a).has(b)) union(a, b);
      for (const f of fields) if (uses.get(a).has(f)) union(a, `field:${f}`);
    }
    // fields are nodes too: add them to the parent map lazily
    const groups = new Set(names.map((m) => find(m)));
    lcomRows.push([rel, layerOf(rel), methods.size, fields.size, groups.size]);
  }
  // ---- positional parameters (every function-like node, plus interface method signatures)
  const visit = (n) => {
    let name = null;
    if (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isMethodSignature(n))
      name = n.name ? n.name.getText(sf) : '(anonymous)';
    else if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
      const p = n.parent;
      name = ts.isVariableDeclaration(p)
        ? p.name.getText(sf)
        : ts.isPropertyAssignment(p)
          ? p.name.getText(sf)
          : null;
    }
    if (name !== null && n.parameters) {
      const ps = n.parameters;
      const strings = ps.filter((p) => p.type && p.type.getText(sf) === 'string').length;
      const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
      paramRows.push([rel, name, ts.SyntaxKind[n.kind], ps.length, strings, line]);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(
  path.join(OUT, 'ch07-lcom.csv'),
  'file,layer,methods,fields,lcom4\n' + lcomRows.map((r) => r.join(',')).join('\n') + '\n',
);
fs.writeFileSync(
  path.join(OUT, 'ch07-params.csv'),
  'file,name,kind,params,string_params,line\n' + paramRows.map((r) => r.join(',')).join('\n') + '\n',
);
fs.writeFileSync(
  path.join(OUT, 'ch07-interfaces.csv'),
  'file,interface,method_members,all_members\n' + ifaceRows.map((r) => r.join(',')).join('\n') + '\n',
);
const summary = {
  source_files: files.length,
  production_classes: classes,
  interfaces,
  interface_method_members: interfaceMethods,
  top_level_callables: topCallables,
  files_scored_lcom4: lcomRows.length,
};
fs.writeFileSync(path.join(OUT, 'ch07-ast-summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary));
