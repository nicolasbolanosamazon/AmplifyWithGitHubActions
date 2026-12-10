// Despliegue en AWS Amplify (Gen 3) de una salida ya compilada en CI:
//   aws amplifygen3 deploy --app <app> --env <entorno> --prebuilt <zip o directorio> --output json
// Usa las credenciales temporales que exporta aws-actions/configure-aws-credentials (OIDC).
// - Muestra el progreso de la CLI con `redact`: nunca imprime ARN, IDs de cuenta ni claves.
// - Las URL de Amplify Gen 3 (https://<app>.amplify.app y https://<id>--<app>.amplify.app) no
//   contienen IDs de la cuenta ni de la app, por eso se publican: $GITHUB_ENV, $GITHUB_OUTPUT y resumen.
// - El código de salida es el de la CLI, que es el resultado del despliegue.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { formatSafeError, redact } from './redact.mjs';

export const REQUIRED_ENV = Object.freeze(['AMPLIFY_APP_NAME', 'AMPLIFY_ENV', 'AWS_REGION']);
export const VALID_ENVIRONMENTS = Object.freeze(['preview', 'production']);
export const DEFAULT_TIMEOUT_MS = 900_000;
const APP_NAME = /^[a-z0-9][a-z0-9._-]{0,39}$/;

export function missingEnv(env, names = REQUIRED_ENV) {
  return names.filter((n) => typeof env[n] !== 'string' || env[n].trim() === '');
}

export function buildDeployArgs({ appName, environment, prebuiltPath, region }) {
  if (!APP_NAME.test(appName)) throw new Error('AMPLIFY_APP_NAME no es un nombre de app válido');
  if (!VALID_ENVIRONMENTS.includes(environment)) throw new Error('AMPLIFY_ENV debe ser preview o production');
  // --env siempre explícito: sin él la CLI despliega en preview (protege production de despliegues accidentales).
  return [
    'amplifygen3', 'deploy',
    '--app', appName,
    '--env', environment,
    '--prebuilt', prebuiltPath,
    '--region', region,
    '--output', 'json',
    '--no-cli-pager',
    '--color', 'off',
  ];
}

// Extrae las URL de Amplify Gen 3 del documento JSON de la CLI.
export function extractUrls(document) {
  const text = typeof document === 'string' ? document : JSON.stringify(document ?? {});
  const urls = [...new Set(text.match(/https:\/\/[a-z0-9.-]+\.amplify\.app(?:\/[^\s"'\\]*)?/gi) ?? [])].map((u) =>
    u.replace(/\/+$/, ''),
  );
  const deploymentUrl = urls.find((u) => /^https:\/\/[^/]*--/.test(u)) ?? null;
  const environmentUrl = urls.find((u) => !/^https:\/\/[^/]*--/.test(u)) ?? null;
  return { deploymentUrl, environmentUrl };
}

export function parseCliOutput(stdout) {
  const trimmed = String(stdout ?? '').trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function deploymentId(document) {
  const text = JSON.stringify(document ?? {});
  const m = text.match(/"(?:DeploymentId|deploymentId|Id|id)"\s*:\s*"(d-[A-Za-z0-9]+)"/);
  return m ? m[1] : null;
}

export function runCli(args, { spawnImpl = spawn, timeoutMs = DEFAULT_TIMEOUT_MS, onStderrLine = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl('aws', args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, AWS_PAGER: '' } });
    let stdout = '';
    let pending = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      const err = new Error(`la CLI no terminó en ${Math.round(timeoutMs / 1000)} s`);
      err.name = 'DeployTimeout';
      reject(err);
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) onStderrLine(line);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (pending) onStderrLine(pending);
      resolve({ code: code ?? 1, stdout });
    });
  });
}

export function publishResults({ deploymentUrl, environmentUrl, id, environment }, { env = process.env } = {}) {
  const siteUrl = deploymentUrl ?? environmentUrl;
  const lines = [];
  if (siteUrl) lines.push(`SITE_URL=${siteUrl}`);
  if (environmentUrl) lines.push(`ENVIRONMENT_URL=${environmentUrl}`);
  if (env.GITHUB_ENV && lines.length) appendFileSync(env.GITHUB_ENV, `${lines.join('\n')}\n`);
  if (env.GITHUB_OUTPUT) {
    const out = [];
    if (siteUrl) out.push(`deployment_url=${siteUrl}`);
    if (environmentUrl) out.push(`environment_url=${environmentUrl}`);
    if (id) out.push(`deployment_id=${id}`);
    if (out.length) appendFileSync(env.GITHUB_OUTPUT, `${out.join('\n')}\n`);
  }
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      [
        `### Despliegue en Amplify: ${environment}`,
        '',
        `- Despliegue: ${id ?? 'desconocido'}`,
        `- URL del despliegue: ${deploymentUrl ?? '-'}`,
        `- URL del entorno: ${environmentUrl ?? '-'}`,
        '',
      ].join('\n'),
    );
  }
}

export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  log = console.log,
  error = console.error,
  spawnImpl,
  timeoutMs,
} = {}) {
  const missing = missingEnv(env);
  if (missing.length) {
    for (const name of missing) error(`Falta la variable ${name}`);
    return 1;
  }
  const prebuiltPath = argv[0];
  if (!prebuiltPath || !existsSync(prebuiltPath)) {
    error('Uso: amplify-deploy.mjs <zip o directorio compilado existente>');
    return 1;
  }
  let args;
  try {
    args = buildDeployArgs({
      appName: env.AMPLIFY_APP_NAME.trim(),
      environment: env.AMPLIFY_ENV.trim(),
      prebuiltPath,
      region: env.AWS_REGION.trim(),
    });
  } catch (err) {
    error(err.message);
    return 1;
  }
  try {
    const { code, stdout } = await runCli(args, {
      spawnImpl,
      timeoutMs,
      onStderrLine: (line) => line.trim() && log(redact(line)),
    });
    const document = parseCliOutput(stdout);
    const urls = extractUrls(document ?? stdout);
    const id = deploymentId(document);
    if (code !== 0) {
      error(`El despliegue en ${env.AMPLIFY_ENV} falló (código ${code}).`);
      return 1;
    }
    publishResults({ ...urls, id, environment: env.AMPLIFY_ENV }, { env });
    log(`Despliegue ${id ?? ''} en ${env.AMPLIFY_ENV}: correcto`.replace('  ', ' '));
    if (urls.deploymentUrl) log(`URL del despliegue: ${urls.deploymentUrl}`);
    if (urls.environmentUrl) log(`URL del entorno: ${urls.environmentUrl}`);
    if (!urls.deploymentUrl && !urls.environmentUrl) {
      error('La CLI no devolvió ninguna URL de amplify.app; no se puede verificar el despliegue.');
      return 1;
    }
    return 0;
  } catch (err) {
    error(formatSafeError(err));
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => process.exit(code));
}
