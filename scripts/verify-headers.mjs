// Verificacion_Postdespliegue: HTTPS obligatorio y Cabeceras_Seguridad.
// verifyHeaders(observedHeaders, rules) es pura. main() lee SITE_URL (escrita en $GITHUB_ENV por
// amplify-deploy.mjs) e imprime solo el nombre y el resultado de cada regla.
// HTTPS obligatorio: se acepta una redirección permanente de HTTP a HTTPS o que el puerto HTTP no
// responda (ningún contenido viaja sin cifrar). Los dominios .app están además en la lista de
// precarga HSTS de los navegadores.
import { pathToFileURL } from 'node:url';
import { formatSafeError } from './redact.mjs';

// Pseudo cabeceras con el resultado de la petición HTTP sin cifrado (sin seguir redirecciones).
export const HTTP_STATUS_KEY = ':http-status';
export const HTTP_LOCATION_KEY = ':http-location';
export const HTTP_UNREACHABLE = 'sin-respuesta';
export const MIN_HSTS_MAX_AGE = 31536000;

function directives(csp) {
  const map = new Map();
  for (const part of csp.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length) map.set(tokens[0].toLowerCase(), tokens.slice(1).map((t) => t.toLowerCase()));
  }
  return map;
}

export const SECURITY_RULES = Object.freeze([
  {
    name: 'Strict-Transport-Security',
    header: 'strict-transport-security',
    check(value) {
      const match = value.match(/max-age\s*=\s*"?(\d+)"?/i);
      if (!match) return 'Strict-Transport-Security sin max-age';
      if (Number(match[1]) < MIN_HSTS_MAX_AGE) return 'Strict-Transport-Security con max-age menor de 31536000';
      if (!/(^|;)\s*includesubdomains\s*(;|$)/i.test(value)) return 'Strict-Transport-Security sin includeSubDomains';
      return null;
    },
  },
  {
    name: 'Content-Security-Policy',
    header: 'content-security-policy',
    check(value) {
      const d = directives(value);
      const def = d.get('default-src');
      if (!def) return 'Content-Security-Policy sin default-src';
      if (!def.every((s) => s === "'self'" || s === "'none'")) return 'Content-Security-Policy con default-src no restrictivo';
      const fa = d.get('frame-ancestors');
      if (!fa || fa.length !== 1 || fa[0] !== "'none'") return "Content-Security-Policy sin frame-ancestors 'none'";
      const scripts = d.get('script-src') ?? def;
      if (scripts.includes("'unsafe-inline'") || scripts.includes("'unsafe-eval'")) {
        return 'Content-Security-Policy permite unsafe-inline o unsafe-eval en scripts';
      }
      return null;
    },
  },
  {
    name: 'X-Content-Type-Options',
    header: 'x-content-type-options',
    check: (value) => (value.trim().toLowerCase() === 'nosniff' ? null : 'X-Content-Type-Options distinto de nosniff'),
  },
  {
    name: 'X-Frame-Options',
    header: 'x-frame-options',
    check: (value) => (value.trim().toUpperCase() === 'DENY' ? null : 'X-Frame-Options distinto de DENY'),
  },
  {
    name: 'Referrer-Policy',
    header: 'referrer-policy',
    check: (value) =>
      value.trim().toLowerCase() === 'strict-origin-when-cross-origin'
        ? null
        : 'Referrer-Policy distinto de strict-origin-when-cross-origin',
  },
  {
    name: 'Permissions-Policy',
    header: 'permissions-policy',
    check: (value) => (value.trim() !== '' ? null : 'Permissions-Policy vacía'),
  },
  {
    name: 'Redireccion-HTTPS',
    header: HTTP_STATUS_KEY,
    check(value, headers) {
      if (value === HTTP_UNREACHABLE) return null; // HTTP no responde: no hay contenido sin cifrar
      const status = Number(value);
      if (status !== 301 && status !== 308) return 'Redireccion-HTTPS: HTTP no responde con redirección permanente';
      const location = headers.get(HTTP_LOCATION_KEY) ?? '';
      if (!location.toLowerCase().startsWith('https://')) return 'Redireccion-HTTPS: la redirección no apunta a HTTPS';
      return null;
    },
  },
]);

export function normalizeHeaders(observed) {
  const map = new Map();
  const entries = observed instanceof Map ? observed.entries() : Object.entries(observed ?? {});
  for (const [key, value] of entries) {
    if (value === undefined || value === null) continue;
    map.set(String(key).toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value));
  }
  return map;
}

export function verifyHeaders(observedHeaders, rules = SECURITY_RULES) {
  const headers = normalizeHeaders(observedHeaders);
  return rules.map((rule) => {
    const value = headers.get(rule.header);
    if (value === undefined) return { rule: rule.name, passed: false, reason: `${rule.name} ausente` };
    const reason = rule.check(value, headers);
    return reason ? { rule: rule.name, passed: false, reason } : { rule: rule.name, passed: true, reason: null };
  });
}

export function allPassed(results) {
  return results.every((r) => r.passed);
}

async function observe(siteUrl, fetchImpl) {
  const https = await fetchImpl(siteUrl, { redirect: 'manual' });
  const observed = {};
  https.headers.forEach((value, key) => {
    observed[key] = value;
  });
  const httpUrl = siteUrl.replace(/^https:\/\//i, 'http://');
  try {
    const http = await fetchImpl(httpUrl, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    observed[HTTP_STATUS_KEY] = String(http.status);
    observed[HTTP_LOCATION_KEY] = http.headers.get('location') ?? '';
  } catch {
    observed[HTTP_STATUS_KEY] = HTTP_UNREACHABLE;
  }
  return observed;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function main({
  env = process.env,
  fetchImpl = globalThis.fetch,
  log = console.log,
  error = console.error,
  wait = sleep,
} = {}) {
  const siteUrl = env.SITE_URL;
  if (!siteUrl) {
    error('Falta la variable SITE_URL');
    return 1;
  }
  if (!/^https:\/\//i.test(siteUrl)) {
    error('SITE_URL debe usar https');
    return 1;
  }
  const attempts = Math.max(1, Number(env.VERIFY_ATTEMPTS ?? 3));
  const delayMs = Math.max(0, Number(env.VERIFY_DELAY_MS ?? 10000));
  const known = [];
  let results = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      results = verifyHeaders(await observe(siteUrl, fetchImpl));
      if (allPassed(results)) break;
    } catch (err) {
      error(`Intento ${attempt}: ${formatSafeError(err, known)}`);
      results = null;
    }
    if (attempt < attempts) await wait(delayMs);
  }
  if (!results) {
    error('Verificación posdespliegue: no se pudo consultar el sitio');
    return 1;
  }
  for (const r of results) log(`${r.passed ? 'OK   ' : 'FALLA'} ${r.rule}${r.passed ? '' : ` - ${r.reason}`}`);
  if (!allPassed(results)) {
    error('Verificación posdespliegue: al menos una regla falló');
    return 1;
  }
  log('Verificación posdespliegue: todas las reglas se cumplen');
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => process.exit(code));
}
