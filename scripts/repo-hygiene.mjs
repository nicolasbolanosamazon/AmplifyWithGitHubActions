// Verificacion_Higiene del repositorio público.
// - detectSensitive(text, options): función pura; devuelve { type, line, column } sin el texto encontrado.
// - detectUnsafeWorkflowPatterns(text): función pura para .github/workflows/*.yml.
// - main(): modos --tracked (por defecto), --dist <dir> y --history. Imprime archivo:línea:tipo, nunca el valor.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PATTERN_ORDER, isAllowedEmail, patternFor } from './sensitive-patterns.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ALLOWLIST_PATH = join(HERE, 'hygiene-allowlist.json');
const MAX_FILE_BYTES = 5 * 1024 * 1024;

export function loadAllowlist(path = ALLOWLIST_PATH) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  return {
    emailDomains: raw.emailDomains ?? [],
    ignoredLinePatterns: (raw.ignoredLinePatterns ?? []).map((p) => new RegExp(p)),
  };
}

function toRegExps(patterns = []) {
  return patterns.map((p) => (p instanceof RegExp ? p : new RegExp(p)));
}

export function detectSensitive(text, options = {}) {
  const emailDomains = options.emailDomains ?? [];
  const ignored = toRegExps(options.ignoredLinePatterns);
  const findings = [];
  const lines = String(text ?? '').split(/\r?\n/);
  lines.forEach((lineText, index) => {
    if (ignored.some((re) => re.test(lineText))) return;
    const taken = [];
    for (const type of PATTERN_ORDER) {
      for (const m of lineText.matchAll(patternFor(type))) {
        const start = m.index;
        const end = start + m[0].length;
        if (taken.some(([s, e]) => start < e && end > s)) continue; // gana el patrón más específico
        if (type === 'email' && isAllowedEmail(m[0], emailDomains)) continue;
        taken.push([start, end]);
        findings.push({ type, line: index + 1, column: start + 1 });
      }
    }
  });
  findings.sort((a, b) => a.line - b.line || a.column - b.column);
  return findings;
}

const WORKFLOW_RULES = [
  ['pull_request_target', /\bpull_request_target\b/],
  ['set-x', /\bset\s+-[A-Za-z]*x/],
  ['debug-flag', /(^|\s)--debug\b/],
  ['printenv', /\bprintenv\b/],
  ['actions-debug', /\bACTIONS_(STEP|RUNNER)_DEBUG\b/],
  // Variables que el build incrusta en el bundle público (Next.js y Vite).
  ['public-env-secret', /\b(NEXT_PUBLIC|VITE)_[A-Za-z0-9_]*\s*[:=].*\b(secrets|vars)\./],
  ['static-aws-keys', /\bAWS_(ACCESS_KEY_ID|SECRET_ACCESS_KEY)\b/],
];

function stripYamlComment(line) {
  return line.replace(/(^|\s)#.*$/, '$1');
}

export function detectUnsafeWorkflowPatterns(text) {
  const findings = [];
  String(text ?? '')
    .split(/\r?\n/)
    .forEach((raw, index) => {
      const line = stripYamlComment(raw);
      for (const [rule, re] of WORKFLOW_RULES) {
        if (re.test(line)) findings.push({ rule, line: index + 1 });
      }
      const uses = line.match(/^\s*-?\s*uses:\s*['"]?([^'"\s]+)/);
      if (uses) {
        const ref = uses[1];
        const local = ref.startsWith('./') || ref.startsWith('../');
        if (!local && !/@[0-9a-f]{40}$/.test(ref)) {
          findings.push({ rule: 'unpinned-action', line: index + 1 });
        }
      }
    });
  return findings;
}

export function isForbiddenFile(path) {
  const normalized = path.split(sep).join('/');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  if (base === '.env') return true;
  if (base.startsWith('.env.') && base !== '.env.example') return true;
  if (/\.local\.(json|ya?ml|env)$/.test(base)) return true;
  if (normalized.startsWith('cdk.out/') || normalized.includes('/cdk.out/')) return true;
  return false;
}

export function isWorkflowFile(path) {
  return /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path.split(sep).join('/'));
}

function readTextFile(path) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
  const buf = readFileSync(path);
  if (buf.includes(0)) return null; // binario
  return buf.toString('utf8');
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

export function scanFiles(files, { root, options, checkTracked }) {
  const report = [];
  for (const rel of files) {
    if (checkTracked && isForbiddenFile(rel)) {
      report.push(`${rel}:0:forbidden-file`);
      continue;
    }
    let text;
    try {
      text = readTextFile(join(root, rel));
    } catch {
      continue; // archivo borrado en el árbol de trabajo
    }
    if (text === null) continue;
    for (const f of detectSensitive(text, options)) report.push(`${rel}:${f.line}:${f.type}`);
    if (checkTracked && isWorkflowFile(rel)) {
      for (const f of detectUnsafeWorkflowPatterns(text)) report.push(`${rel}:${f.line}:${f.rule}`);
    }
  }
  return report;
}

export function scanHistory(root, options) {
  const report = [];
  const log = git(['log', '-p', '--all', '--no-color', '--format=__COMMIT__ %H'], root);
  let sha = 'desconocido';
  let lineInCommit = 0;
  for (const line of log.split('\n')) {
    if (line.startsWith('__COMMIT__ ')) {
      sha = line.slice('__COMMIT__ '.length, '__COMMIT__ '.length + 12);
      lineInCommit = 0;
      continue;
    }
    lineInCommit += 1;
    for (const f of detectSensitive(line, options)) report.push(`historial:${sha}:${lineInCommit}:${f.type}`);
  }
  const people = git(['log', '--all', '--format=%H %ae%n%H %ce'], root);
  for (const entry of new Set(people.split('\n').filter(Boolean))) {
    const [commit, email] = entry.split(' ');
    if (email && !isAllowedEmail(email, options.emailDomains)) {
      report.push(`historial:${commit.slice(0, 12)}:0:author-email`);
    }
  }
  return [...new Set(report)];
}

export function main(argv = process.argv.slice(2), { cwd = process.cwd(), log = console.log, error = console.error } = {}) {
  const options = loadAllowlist();
  let report;
  let label;
  let count = 0;
  if (argv[0] === '--dist') {
    const dir = argv[1];
    if (!dir) {
      error('Uso: repo-hygiene.mjs --dist <directorio>');
      return 2;
    }
    const absolute = join(cwd, dir);
    const files = walk(absolute).map((f) => relative(cwd, f));
    count = files.length;
    report = scanFiles(files, { root: cwd, options, checkTracked: false });
    label = `directorio ${dir}`;
  } else if (argv[0] === '--history') {
    report = scanHistory(cwd, options);
    label = 'historial de git';
  } else if (!argv[0] || argv[0] === '--tracked') {
    const listed = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd)
      .split('\0')
      .filter(Boolean);
    const files = [...new Set(listed)];
    count = files.length;
    report = scanFiles(files, { root: cwd, options, checkTracked: true });
    label = 'archivos versionados';
  } else {
    error('Uso: repo-hygiene.mjs [--tracked | --dist <directorio> | --history]');
    return 2;
  }
  if (report.length > 0) {
    error(`Verificación de higiene: ${report.length} hallazgo(s) en ${label} (archivo:línea:tipo):`);
    for (const item of report) error(item);
    return 1;
  }
  log(`Verificación de higiene: sin hallazgos en ${label}${count ? ` (${count} archivos)` : ''}.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main());
}
