// Gating por severidad (job security-gate).
// evaluateFindings(findings, threshold) es pura. main() combina npm audit, el SARIF de CodeQL y
// las alertas abiertas de secret scanning, y termina con código 1 si algún hallazgo >= umbral.
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { formatSafeError } from './redact.mjs';

export const SEVERITY_ORDER = Object.freeze(['info', 'unknown', 'low', 'medium', 'high', 'critical']);
export const VALID_THRESHOLDS = Object.freeze(['high', 'critical']);

export function severityRank(severity) {
  const rank = SEVERITY_ORDER.indexOf(String(severity ?? '').toLowerCase());
  return rank < 0 ? SEVERITY_ORDER.indexOf('unknown') : rank;
}

export function evaluateFindings(findings, threshold = 'high') {
  if (!VALID_THRESHOLDS.includes(threshold)) {
    throw new Error(`Umbral no válido: ${threshold}`);
  }
  const limit = severityRank(threshold);
  const failing = (findings ?? []).filter((f) => severityRank(f.severity) >= limit);
  return { pass: failing.length === 0, failing };
}

const NPM_LEVELS = { info: 'info', low: 'low', moderate: 'medium', medium: 'medium', high: 'high', critical: 'critical' };

export function findingsFromNpmAudit(report) {
  const out = [];
  const vulns = report?.vulnerabilities ?? {};
  for (const [name, v] of Object.entries(vulns)) {
    out.push({ source: 'npm-audit', id: name, severity: NPM_LEVELS[String(v?.severity).toLowerCase()] ?? 'unknown' });
  }
  // Formato antiguo (npm 6): advisories
  for (const [id, a] of Object.entries(report?.advisories ?? {})) {
    out.push({ source: 'npm-audit', id: a?.module_name ?? id, severity: NPM_LEVELS[String(a?.severity).toLowerCase()] ?? 'unknown' });
  }
  return out;
}

export function sarifSeverity(result, rule) {
  const score = Number(result?.properties?.['security-severity'] ?? rule?.properties?.['security-severity']);
  if (Number.isFinite(score) && score > 0) {
    if (score >= 9.0) return 'critical';
    if (score >= 7.0) return 'high';
    if (score >= 4.0) return 'medium';
    return 'low';
  }
  const level = result?.level ?? rule?.defaultConfiguration?.level;
  if (level === 'error') return 'high';
  if (level === 'warning') return 'medium';
  if (level === 'note') return 'low';
  if (level === 'none') return 'info';
  return 'unknown';
}

export function findingsFromSarif(sarif) {
  const out = [];
  for (const run of sarif?.runs ?? []) {
    const rules = new Map();
    for (const r of run?.tool?.driver?.rules ?? []) rules.set(r.id, r);
    for (const ext of run?.tool?.extensions ?? []) for (const r of ext?.rules ?? []) rules.set(r.id, r);
    for (const result of run?.results ?? []) {
      const rule = rules.get(result?.ruleId) ?? (result?.rule?.id ? rules.get(result.rule.id) : undefined);
      out.push({ source: 'codeql', id: result?.ruleId ?? 'desconocida', severity: sarifSeverity(result, rule) });
    }
  }
  return out;
}

export function findingsFromSecretScanning(alerts) {
  return (Array.isArray(alerts) ? alerts : [])
    .filter((a) => (a?.state ?? 'open') === 'open')
    .map((a) => ({ source: 'secret-scanning', id: `alerta #${a?.number ?? '?'}`, severity: 'critical' }));
}

export async function fetchSecretScanningAlerts({ token, repository, fetchImpl = globalThis.fetch, apiUrl = 'https://api.github.com' }) {
  const alerts = [];
  for (let page = 1; page <= 20; page += 1) {
    const res = await fetchImpl(`${apiUrl}/repos/${repository}/secret-scanning/alerts?state=open&per_page=100&page=${page}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (res.status === 403 || res.status === 404) return { unavailable: true, status: res.status, alerts: [] };
    if (!res.ok) {
      const err = new Error(`respuesta inesperada de la API de secret scanning`);
      err.name = 'SecretScanningApiError';
      err.statusCode = res.status;
      throw err;
    }
    const batch = await res.json();
    alerts.push(...batch);
    if (!Array.isArray(batch) || batch.length < 100) break;
  }
  return { unavailable: false, alerts };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export async function main({
  env = process.env,
  argv = process.argv.slice(2),
  fetchImpl = globalThis.fetch,
  log = console.log,
  error = console.error,
} = {}) {
  const args = Object.fromEntries(
    argv.map((a) => a.match(/^--([^=]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]),
  );
  const threshold = args.threshold ?? env.SEVERITY_THRESHOLD ?? 'high';
  const auditPath = args['npm-audit'] ?? env.NPM_AUDIT_REPORT ?? 'npm-audit.json';
  const sarifPath = args.sarif ?? env.CODEQL_SARIF ?? 'codeql-results.sarif';

  if (!VALID_THRESHOLDS.includes(threshold)) {
    error(`Umbral no válido: ${threshold}`);
    return 1;
  }
  if (!existsSync(auditPath)) {
    error('Falta el reporte de npm audit');
    return 1;
  }
  if (!existsSync(sarifPath)) {
    error('Falta el reporte SARIF de CodeQL');
    return 1;
  }

  const findings = [];
  try {
    findings.push(...findingsFromNpmAudit(readJson(auditPath)));
    findings.push(...findingsFromSarif(readJson(sarifPath)));
  } catch (err) {
    error(`No se pudieron leer los reportes: ${formatSafeError(err)}`);
    return 1;
  }

  if (env.GITHUB_TOKEN && env.GITHUB_REPOSITORY) {
    try {
      const res = await fetchSecretScanningAlerts({
        token: env.GITHUB_TOKEN,
        repository: env.GITHUB_REPOSITORY,
        fetchImpl,
        apiUrl: env.GITHUB_API_URL || 'https://api.github.com',
      });
      if (res.unavailable) {
        log(`::warning::Secret scanning no disponible (HTTP ${res.status}); se evalúan solo npm audit y CodeQL`);
      } else {
        findings.push(...findingsFromSecretScanning(res.alerts));
      }
    } catch (err) {
      error(`Error al consultar secret scanning: ${formatSafeError(err, [env.GITHUB_TOKEN])}`);
      return 1;
    }
  } else {
    log('::warning::Sin GITHUB_TOKEN o GITHUB_REPOSITORY: no se consultan las alertas de secret scanning');
  }

  const { pass, failing } = evaluateFindings(findings, threshold);
  log(`Hallazgos evaluados: ${findings.length}; umbral: ${threshold}`);
  if (!pass) {
    error(`Hallazgos con severidad >= ${threshold}:`);
    for (const f of failing) error(`- [${f.source}] ${f.id}: ${f.severity}`);
    return 1;
  }
  log('Gating de severidad superado');
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => process.exit(code));
}
