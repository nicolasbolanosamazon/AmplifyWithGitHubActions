// Pruebas de amplify-deploy.mjs con la CLI de AWS simulada.
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDeployArgs, extractUrls, main, parseCliOutput } from '../amplify-deploy.mjs';

const APP = 'tienda-ficticia-poc';
const DEPLOYMENT_URL = `https://d-abc123--${APP}.amplify.app`;
const ENV_URL = `https://${APP}.amplify.app`;

function fakeSpawn({ code = 0, stdout = '', stderr = [], calls = [] } = {}) {
  return (cmd, args) => {
    calls.push([cmd, ...args]);
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    setImmediate(() => {
      for (const line of stderr) child.stderr.write(`${line}\n`);
      child.stdout.end(stdout);
      child.stderr.end();
      setImmediate(() => child.emit('close', code));
    });
    return child;
  };
}

let dir;
let env;
let output;
let zip;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gen3-'));
  zip = join(dir, 'artifact.zip');
  writeFileSync(zip, 'zip');
  for (const f of ['github_env', 'github_output', 'summary']) writeFileSync(join(dir, f), '');
  env = {
    AMPLIFY_APP_NAME: APP,
    AMPLIFY_ENV: 'preview',
    AWS_REGION: 'us-east-1',
    GITHUB_ENV: join(dir, 'github_env'),
    GITHUB_OUTPUT: join(dir, 'github_output'),
    GITHUB_STEP_SUMMARY: join(dir, 'summary'),
  };
  output = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (spawnOptions, extra = {}) => {
  const push = (m) => output.push(String(m));
  return main({ argv: [zip], env, log: push, error: push, spawnImpl: fakeSpawn(spawnOptions), ...extra });
};

const cliDocument = JSON.stringify({
  DeploymentId: 'd-abc123',
  Status: 'SUCCEED',
  Readiness: { Urls: [{ Url: DEPLOYMENT_URL, Status: 'SERVING' }, { Url: `${ENV_URL}/`, Status: 'SERVING' }] },
});

describe('buildDeployArgs', () => {
  it('siempre pasa --env, --app, --prebuilt y salida JSON', () => {
    const args = buildDeployArgs({ appName: APP, environment: 'production', prebuiltPath: 'a.zip', region: 'us-east-1' });
    expect(args.slice(0, 2)).toEqual(['amplifygen3', 'deploy']);
    expect(args).toEqual(expect.arrayContaining(['--env', 'production', '--app', APP, '--prebuilt', 'a.zip', '--output', 'json']));
    expect(args).not.toContain('--debug');
    expect(args).not.toContain('--allow-destroy');
    expect(args).not.toContain('--yes');
  });

  it('rechaza entornos y nombres no válidos', () => {
    expect(() => buildDeployArgs({ appName: APP, environment: 'test', prebuiltPath: 'a', region: 'r' })).toThrow();
    expect(() => buildDeployArgs({ appName: 'Mi App', environment: 'preview', prebuiltPath: 'a', region: 'r' })).toThrow();
  });
});

describe('extractUrls / parseCliOutput', () => {
  it('separa la URL del despliegue y la del entorno', () => {
    expect(extractUrls(parseCliOutput(cliDocument))).toEqual({ deploymentUrl: DEPLOYMENT_URL, environmentUrl: ENV_URL });
  });
  it('tolera texto alrededor del JSON', () => {
    expect(parseCliOutput(`aviso\n${cliDocument}\n`)).toMatchObject({ DeploymentId: 'd-abc123' });
    expect(parseCliOutput('')).toBeNull();
  });
});

describe('main()', () => {
  it('despliegue correcto: publica las URL y el ID', async () => {
    const calls = [];
    const code = await run({ stdout: cliDocument, stderr: ['Uploading files'], calls });
    expect(code).toBe(0);
    expect(calls[0].slice(0, 3)).toEqual(['aws', 'amplifygen3', 'deploy']);
    expect(readFileSync(env.GITHUB_ENV, 'utf8')).toBe(`SITE_URL=${DEPLOYMENT_URL}\nENVIRONMENT_URL=${ENV_URL}\n`);
    expect(readFileSync(env.GITHUB_OUTPUT, 'utf8')).toContain('deployment_id=d-abc123');
    expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toContain('Despliegue en Amplify: preview');
    expect(output).toContain('Uploading files');
  });

  it('redacta ARN y cuentas que la CLI escriba en stderr', async () => {
    const account = ['210', '987', '654', '321'].join('');
    const arn = ['arn', 'aws', 'amplifygen3', 'us-east-1', account, `app/${APP}/environment/preview`].join(':');
    await run({ stdout: cliDocument, stderr: [`Deploying to ${arn}`] });
    const text = output.join('\n');
    expect(text).not.toContain(account);
    expect(text).toContain('<ARN>');
  });

  it('un código de salida distinto de cero falla y no publica nada', async () => {
    const code = await run({ code: 254, stdout: '', stderr: ['AccessDeniedException: not authorized'] });
    expect(code).toBe(1);
    expect(output.join('\n')).toContain('falló (código 254)');
    expect(readFileSync(env.GITHUB_ENV, 'utf8')).toBe('');
  });

  it('sin URL en la respuesta falla', async () => {
    const code = await run({ stdout: JSON.stringify({ DeploymentId: 'd-x' }) });
    expect(code).toBe(1);
  });

  it('variable obligatoria ausente: imprime solo su nombre', async () => {
    env.AMPLIFY_APP_NAME = '';
    const code = await run({ stdout: cliDocument });
    expect(code).toBe(1);
    expect(output).toEqual(['Falta la variable AMPLIFY_APP_NAME']);
  });
});
