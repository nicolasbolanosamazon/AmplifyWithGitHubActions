// Las cabeceras de next.config.mjs (que Amplify Gen 3 aplica en el borde) cumplen las reglas
// de la Verificacion_Postdespliegue.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import nextConfig, { SECURITY_HEADERS } from '../../next.config.mjs';
import { HTTP_STATUS_KEY, HTTP_UNREACHABLE, allPassed, verifyHeaders } from '../verify-headers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('next.config.mjs', () => {
  it('las cabeceras de seguridad superan verifyHeaders', () => {
    const observed = Object.fromEntries(SECURITY_HEADERS.map((h) => [h.key, h.value]));
    observed[HTTP_STATUS_KEY] = HTTP_UNREACHABLE;
    const results = verifyHeaders(observed);
    expect(results.filter((r) => !r.passed)).toEqual([]);
    expect(allPassed(results)).toBe(true);
  });

  it('headers() aplica a todas las rutas sin condiciones has/missing', async () => {
    const rules = await nextConfig.headers();
    expect(rules).toHaveLength(1);
    expect(rules[0].source).toBe('/:path*');
    expect(rules[0].has).toBeUndefined();
    expect(rules[0].missing).toBeUndefined();
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it('la CSP de producción no permite unsafe-inline ni unsafe-eval en scripts', () => {
    const csp = SECURITY_HEADERS.find((h) => h.key === 'Content-Security-Policy').value;
    const scriptSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src'));
    expect(scriptSrc).toBe("script-src 'self'");
  });
});

describe('amplify.jsonc', () => {
  it('compila con npm run build y despliega .amplify', () => {
    const text = readFileSync(join(ROOT, 'amplify.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    const cfg = JSON.parse(text);
    expect(cfg.deploy).toEqual({ install: 'npm ci', build: 'npm run build', output_directory: '.amplify' });
    expect(Object.keys(cfg.env).sort()).toEqual(['preview', 'production']);
    expect(cfg.backend).toBeUndefined();
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.scripts.build).toBe('next build --webpack');
  });
});

describe('verifyHeaders: HTTPS obligatorio', () => {
  it('acepta que el puerto HTTP no responda y rechaza un 200 por HTTP', () => {
    const base = Object.fromEntries(SECURITY_HEADERS.map((h) => [h.key, h.value]));
    const ok = verifyHeaders({ ...base, [HTTP_STATUS_KEY]: HTTP_UNREACHABLE }).find((r) => r.rule === 'Redireccion-HTTPS');
    const bad = verifyHeaders({ ...base, [HTTP_STATUS_KEY]: '200' }).find((r) => r.rule === 'Redireccion-HTTPS');
    expect(ok.passed).toBe(true);
    expect(bad.passed).toBe(false);
  });
});
