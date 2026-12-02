// Despliegue manual en AWS Amplify Hosting:
// CreateDeployment -> PUT del ZIP a zipUploadUrl -> StartDeployment -> sondeo de GetJob (máx. 600 s).
// Usa las credenciales temporales que exporta aws-actions/configure-aws-credentials.
// Nunca imprime ARN, IDs de aplicación o de cuenta, credenciales ni la URL del sitio.
// Al terminar con éxito enmascara la URL (::add-mask::) y la escribe en $GITHUB_ENV como SITE_URL.
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { formatSafeError } from './redact.mjs';

export const REQUIRED_ENV = Object.freeze(['AMPLIFY_APP_ID', 'AMPLIFY_BRANCH_NAME', 'AWS_REGION']);
export const FINAL_STATES = Object.freeze(['SUCCEED', 'FAILED', 'CANCELLED']);
export const DEFAULT_TIMEOUT_MS = 600_000;
export const DEFAULT_POLL_INTERVAL_MS = 5_000;

export class DeployError extends Error {
  constructor(message, name = 'DeployError') {
    super(message);
    this.name = name;
  }
}

export function missingEnv(env, names = REQUIRED_ENV) {
  return names.filter((n) => typeof env[n] !== 'string' || env[n].trim() === '');
}

export function buildSiteUrl(branchName, defaultDomain) {
  if (!branchName || !defaultDomain) throw new DeployError('No se pudo componer la URL del entorno');
  return `https://${branchName}.${defaultDomain}`;
}

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function pollJob({
  getStatus,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  intervalMs = DEFAULT_POLL_INTERVAL_MS,
  sleep = realSleep,
  now = Date.now,
}) {
  const deadline = now() + timeoutMs;
  let last = 'DESCONOCIDO';
  for (;;) {
    last = (await getStatus()) ?? last;
    if (FINAL_STATES.includes(last)) return { status: last, timedOut: false };
    if (now() + intervalMs > deadline) return { status: last, timedOut: true };
    await sleep(intervalMs);
  }
}

async function loadSdk() {
  return import('@aws-sdk/client-amplify');
}

export async function deploy({
  zipPath,
  env = process.env,
  client,
  sdk,
  fetchImpl = globalThis.fetch,
  sleep,
  now,
  log = console.log,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  intervalMs = DEFAULT_POLL_INTERVAL_MS,
}) {
  const appId = env.AMPLIFY_APP_ID;
  const branchName = env.AMPLIFY_BRANCH_NAME;
  const commands = sdk ?? (await loadSdk());
  const amplify = client ?? new commands.AmplifyClient({ region: env.AWS_REGION });

  const zip = readFileSync(zipPath);
  const sha256 = createHash('sha256').update(zip).digest('hex');

  const created = await amplify.send(new commands.CreateDeploymentCommand({ appId, branchName }));
  const { jobId, zipUploadUrl } = created ?? {};
  if (!jobId || !zipUploadUrl) throw new DeployError('CreateDeployment no devolvió jobId o zipUploadUrl', 'CreateDeploymentError');
  log(`jobId=${jobId}`);
  log(`artifact.sha256=${sha256}`);

  const upload = await fetchImpl(zipUploadUrl, {
    method: 'PUT',
    body: zip,
    headers: { 'Content-Type': 'application/zip', 'Content-Length': String(zip.length) },
  });
  if (!upload.ok) {
    const err = new DeployError('La carga del ZIP falló', 'UploadError');
    err.statusCode = upload.status;
    throw err;
  }

  await amplify.send(new commands.StartDeploymentCommand({ appId, branchName, jobId }));

  const result = await pollJob({
    getStatus: async () => {
      const res = await amplify.send(new commands.GetJobCommand({ appId, branchName, jobId }));
      return res?.job?.summary?.status;
    },
    timeoutMs,
    intervalMs,
    sleep,
    now,
  });
  if (result.timedOut) {
    throw new DeployError(`Tiempo de espera agotado (${Math.round(timeoutMs / 1000)} s); último estado: ${result.status}`, 'DeployTimeout');
  }
  if (result.status !== 'SUCCEED') {
    throw new DeployError(`El despliegue terminó con estado ${result.status}`, 'DeployFailed');
  }

  const app = await amplify.send(new commands.GetAppCommand({ appId }));
  const siteUrl = buildSiteUrl(branchName, app?.app?.defaultDomain);
  return { jobId, sha256, status: result.status, siteUrl };
}

export function publishSiteUrl(siteUrl, { env = process.env, write = (s) => process.stdout.write(s) } = {}) {
  // La máscara se emite antes de cualquier otra salida que pudiera contener la URL.
  write(`::add-mask::${siteUrl}\n`);
  if (env.GITHUB_ENV) {
    appendFileSync(env.GITHUB_ENV, `SITE_URL=${siteUrl}\n`);
  }
}

export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  log = console.log,
  error = console.error,
  write,
  ...deps
} = {}) {
  const missing = missingEnv(env);
  if (missing.length) {
    for (const name of missing) error(`Falta la variable ${name}`);
    return 1;
  }
  const zipPath = argv[0];
  if (!zipPath) {
    error('Uso: amplify-deploy.mjs <ruta del ZIP>');
    return 1;
  }
  const known = [env.AMPLIFY_APP_ID, env.AMPLIFY_BRANCH_NAME];
  try {
    const { siteUrl, status } = await deploy({ zipPath, env, log, ...deps });
    publishSiteUrl(siteUrl, { env, write });
    log(`Despliegue en Amplify: ${status}`);
    return 0;
  } catch (err) {
    error(formatSafeError(err, known));
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => process.exit(code));
}
