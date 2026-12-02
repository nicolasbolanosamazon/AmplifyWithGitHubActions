// Pruebas de ejemplo de las funciones puras del pipeline.
import { describe, expect, it } from 'vitest';
import { buildSub, parseSub } from '../sub-claim.mjs';
import { buildSessionName } from '../session-name.mjs';
import { HTTP_LOCATION_KEY, HTTP_STATUS_KEY, allPassed, verifyHeaders } from '../verify-headers.mjs';
import {
  evaluateFindings,
  fetchSecretScanningAlerts,
  findingsFromNpmAudit,
  findingsFromSarif,
  findingsFromSecretScanning,
} from '../check-severity.mjs';

describe('buildSub / parseSub', () => {
  it('construye el sub de un environment', () => {
    const sub = buildSub('<GITHUB_ORG>', '<GITHUB_REPO>', 'environment', 'production');
    expect(sub).toBe('repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:production');
    expect(parseSub(sub)).toEqual({ org: '<GITHUB_ORG>', repo: '<GITHUB_REPO>', contextType: 'environment', contextValue: 'production' });
  });

  it('construye el sub de un ref', () => {
    const sub = buildSub('<GITHUB_ORG>', '<GITHUB_REPO>', 'ref', 'refs/heads/main');
    expect(sub).toBe('repo:<GITHUB_ORG>/<GITHUB_REPO>:ref:refs/heads/main');
    expect(parseSub(sub).contextValue).toBe('refs/heads/main');
  });

  it('rechaza un tipo de contexto desconocido', () => {
    expect(() => buildSub('o', 'r', 'pull_request', 'x')).toThrow();
    expect(() => parseSub('repo:o/r:pull_request')).toThrow();
  });
});

describe('buildSessionName', () => {
  it('formato con longitudes típicas', () => {
    expect(buildSessionName('mi-org/mi-repo', 123456789, 'octocat')).toBe('gh-r123456789-mi-org-mi-repo-octocat');
  });

  it('actor de 80 caracteres: trunca y conserva el runId', () => {
    const actor = 'a'.repeat(80);
    const name = buildSessionName('mi-org/mi-repo', 9876543210, actor);
    expect(name.length).toBeLessThanOrEqual(64);
    expect(name.startsWith('gh-r9876543210-mi-org-mi-repo-')).toBe(true);
  });

  it('sanea caracteres no permitidos', () => {
    expect(buildSessionName('org/repo con espacios', 1, 'bot[bot]')).toBe('gh-r1-org-repo-con-espacios-bot-bot-');
  });
});

const GOOD = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; script-src 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), camera=(), microphone=(), payment=()',
  [HTTP_STATUS_KEY]: '301',
  [HTTP_LOCATION_KEY]: 'https://main.sitio.example.com/',
};

describe('verifyHeaders', () => {
  it('una respuesta completa supera todas las reglas', () => {
    expect(allPassed(verifyHeaders(GOOD))).toBe(true);
  });

  it('una cabecera ausente falla con una razón sin URL', () => {
    const { ['X-Frame-Options']: _omit, ...rest } = GOOD;
    const results = verifyHeaders(rest);
    const failed = results.filter((r) => !r.passed);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toBe('X-Frame-Options ausente');
    expect(failed[0].reason).not.toContain('example.com');
  });

  it('una cabecera distinta falla', () => {
    const results = verifyHeaders({ ...GOOD, 'Referrer-Policy': 'unsafe-url' });
    expect(results.find((r) => r.rule === 'Referrer-Policy').passed).toBe(false);
    for (const r of results) expect(String(r.reason)).not.toContain('https://');
  });
});

describe('extractores de check-severity', () => {
  it('npm audit normaliza moderate a medium', () => {
    const report = { vulnerabilities: { a: { severity: 'moderate' }, b: { severity: 'critical' }, c: { severity: 'low' } } };
    const findings = findingsFromNpmAudit(report);
    expect(findings.map((f) => f.severity).sort()).toEqual(['critical', 'low', 'medium']);
    expect(evaluateFindings(findings, 'high').pass).toBe(false);
    expect(evaluateFindings(findingsFromNpmAudit({ vulnerabilities: {} }), 'high').pass).toBe(true);
  });

  it('SARIF usa security-severity o level', () => {
    const sarif = {
      runs: [
        {
          tool: { driver: { rules: [{ id: 'js/xss', properties: { 'security-severity': '7.8' } }, { id: 'js/unused', defaultConfiguration: { level: 'note' } }] } },
          results: [{ ruleId: 'js/xss' }, { ruleId: 'js/unused' }, { ruleId: 'js/otra', level: 'warning' }],
        },
      ],
    };
    expect(findingsFromSarif(sarif).map((f) => f.severity)).toEqual(['high', 'low', 'medium']);
  });

  it('cada alerta abierta de secret scanning es critical', () => {
    const findings = findingsFromSecretScanning([{ number: 1, state: 'open' }, { number: 2, state: 'resolved' }]);
    expect(findings).toEqual([{ source: 'secret-scanning', id: 'alerta #1', severity: 'critical' }]);
    expect(evaluateFindings(findings, 'critical').pass).toBe(false);
  });

  it.each([403, 404])('la API de secret scanning con HTTP %i se trata como no disponible', async (status) => {
    const fetchImpl = async () => ({ status, ok: false, json: async () => ({}) });
    const res = await fetchSecretScanningAlerts({ token: 't', repository: 'o/r', fetchImpl });
    expect(res).toEqual({ unavailable: true, status, alerts: [] });
  });
});
