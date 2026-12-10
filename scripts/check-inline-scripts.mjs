// Comprueba que las páginas HTML del build no contienen scripts en línea ejecutables.
// La Content-Security-Policy usa script-src 'self' sin 'unsafe-inline', así que un script en línea
// quedaría bloqueado en el navegador y la página dejaría de funcionar (Requirement 13.3).
// Uso: node scripts/check-inline-scripts.mjs <directorio>   (por ejemplo .amplify/static)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

// Tipos que el navegador no ejecuta (bloques de datos): no los afecta script-src.
const DATA_TYPES = new Set(['application/json', 'application/ld+json', 'importmap', 'speculationrules']);
const EXECUTABLE_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript', 'text/ecmascript']);

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}(?:\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+)))?`, 'i'));
  if (!m) return null;
  return (m[2] ?? m[3] ?? m[4] ?? '').trim();
}

export function findInlineScripts(html) {
  const found = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi;
  for (const m of String(html ?? '').matchAll(re)) {
    const tag = m[1];
    if (attr(tag, 'src') !== null) continue;
    const type = (attr(tag, 'type') ?? '').toLowerCase();
    if (DATA_TYPES.has(type) || !EXECUTABLE_TYPES.has(type)) continue;
    if (m[2].trim() === '') continue;
    const line = String(html).slice(0, m.index).split('\n').length;
    found.push({ line });
  }
  // Manejadores de eventos en línea (onclick=...) también requieren 'unsafe-inline'.
  for (const m of String(html ?? '').matchAll(/<[a-z][^>]*\son[a-z]+\s*=/gi)) {
    found.push({ line: String(html).slice(0, m.index).split('\n').length, handler: true });
  }
  return found;
}

function isHtml(path) {
  if (path.endsWith('.html')) return true;
  // El adaptador guarda las páginas prerenderizadas sin extensión (por ejemplo static/index).
  const base = path.slice(path.lastIndexOf('/') + 1);
  if (base.includes('.')) return false;
  const head = readFileSync(path, 'utf8').slice(0, 200).toLowerCase();
  return head.includes('<!doctype html') || head.includes('<html');
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    return e.isDirectory() ? walk(full) : e.isFile() ? [full] : [];
  });
}

export function main(argv = process.argv.slice(2), { log = console.log, error = console.error, cwd = process.cwd() } = {}) {
  const dir = argv[0];
  if (!dir) {
    error('Uso: check-inline-scripts.mjs <directorio>');
    return 2;
  }
  const root = join(cwd, dir);
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    error(`No existe el directorio ${dir}`);
    return 1;
  }
  const pages = walk(root).filter(isHtml);
  const problems = [];
  for (const page of pages) {
    for (const f of findInlineScripts(readFileSync(page, 'utf8'))) {
      problems.push(`${relative(cwd, page)}:${f.line}:${f.handler ? 'inline-handler' : 'inline-script'}`);
    }
  }
  if (problems.length) {
    error('Scripts en línea que la Content-Security-Policy bloquearía (archivo:línea:tipo):');
    for (const p of problems) error(p);
    return 1;
  }
  log(`Sin scripts en línea ejecutables en ${pages.length} página(s) HTML de ${dir}.`);
  return pages.length > 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main());
}
