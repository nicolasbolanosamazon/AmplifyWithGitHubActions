// Pruebas de amplify-deploy.mjs con el cliente de Amplify y fetch simulados.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildSiteUrl, main, pollJob } from '../amplify-deploy.mjs';

// Comandos simulados: guardan el nombre y la entrada.
class Cmd {
  constructor(input) {
    this.input = input;
  }
}
const sdk = Object.fromEntries(
  ['CreateDeploymentCommand', 'StartDeploymentCommand', 'GetJobCommand', 'GetAppCommand'].map((name) => [
    name,
    class extends Cmd {
      get name() {
        return name;
      }
    },
  ]),
);

const APP_ID = 'd' + 'abc123def456g';
const BRANCH = 'main';
const DOMAIN = `${APP_ID}.amplify` + 'app.com';

function fakeClient({ statuses = ['RUNNING', 'SUCCEED'], createError } = {}) {
  const calls = [];
  let i = 0;
  return {
    calls,
    async send(cmd) {
      calls.push(cmd.name);
      switch (cmd.name) {
        case 'CreateDeploymentCommand':
          if (createError) throw createError;
          return { jobId: '7', zipUploadUrl: 'https://upload.example.com/firmada' };
        case 'StartDeploymentCommand':
          return {};
        case 'GetJobCommand':
          return { job: { summary: { status: statuses[Math.min(i++, statuses.length - 1)] } } };
        case 'GetAppCommand':
          return { app: { defaultDomain: DOMAIN } };
        default:
          throw new Error('comando inesperado');
      }
    },
  };
}

let dir;
let zipPath;
let envFile;
let output;
let env;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'amplify-'));
  zipPath = join(dir, 'artifact.zip');
  envFile = join(dir, 'github_env');
  writeFileSync(zipPath, 'contenido-zip');
  writeFileSync(envFile, '');
  output = [];
  env = { AMPLIFY_APP_ID: APP_ID, AMPLIFY_BRANCH_NAME: BRANCH, AWS_REGION: 'us-east-1', GITHUB_ENV: envFile };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const okFetch = async () => ({ ok: true, status: 200 });

function run(client, extra = {}) {
  const push = (m) => output.push(String(m));
  return main({
    argv: [zipPath],
    env,
    log: push,
    error: push,
    write: (s) => output.push(s.trimEnd()),
    client,
    sdk,
    fetchImpl: okFetch,
    sleep: async () => {},
    ...extra,
  });
}

describe('amplify-deploy main()', () => {
  it('despliegue exitoso: enmascara la URL antes de escribir SITE_URL y no la imprime', async () => {
    const client = fakeClient();
    const code = await run(client);
    expect(code).toBe(0);
    expect(client.calls).toEqual(['CreateDeploymentCommand', 'StartDeploymentCommand', 'GetJobCommand', 'GetJobCommand', 'GetAppCommand']);
    const url = buildSiteUrl(BRANCH, DOMAIN);
    expect(readFileSync(envFile, 'utf8')).toBe(`SITE_URL=${url}\n`);
    const maskIndex = output.indexOf(`::add-mask::${url}`);
    expect(maskIndex).toBeGreaterThanOrEqual(0);
    const others = output.filter((_, i) => i !== maskIndex).join('\n');
    expect(others).not.toContain(url);
    expect(others).not.toContain(APP_ID);
    expect(others).toContain('jobId=7');
    expect(others).toMatch(/artifact\.sha256=[0-9a-f]{64}/);
  });

  it('estado final FAILED termina con error', async () => {
    const code = await run(fakeClient({ statuses: ['RUNNING', 'FAILED'] }));
    expect(code).toBe(1);
    expect(output.join('\n')).toContain('DeployFailed');
    expect(output.join('\n')).toContain('FAILED');
    expect(readFileSync(envFile, 'utf8')).toBe('');
  });

  it('error de CreateDeployment se imprime redactado y sin pila', async () => {
    const account = ['111', '222', '333', '444'].join('');
    const arn = ['arn', 'aws', 'amplify', 'us-east-1', account, `apps/${APP_ID}/branches/${BRANCH}`].join(':');
    const err = new Error(`User is not authorized on ${arn}\n    at internal (sdk.js:1:1)`);
    err.name = 'AccessDeniedException';
    err.$metadata = { httpStatusCode: 403 };
    err.$response = { body: 'secreto' };
    const code = await run(fakeClient({ createError: err }));
    expect(code).toBe(1);
    const text = output.join('\n');
    expect(text).toContain('AccessDeniedException HTTP 403');
    expect(text).not.toContain(account);
    expect(text).not.toContain(APP_ID);
    expect(text).not.toContain('at internal');
    expect(text).not.toContain('secreto');
  });

  it('tiempo de espera agotado registra el último estado', async () => {
    let clock = 0;
    const code = await run(fakeClient({ statuses: ['RUNNING'] }), {
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      timeoutMs: 20_000,
      intervalMs: 5_000,
    });
    expect(code).toBe(1);
    expect(output.join('\n')).toContain('DeployTimeout');
    expect(output.join('\n')).toContain('RUNNING');
  });

  it('variable obligatoria ausente: imprime solo su nombre', async () => {
    env.AMPLIFY_BRANCH_NAME = '';
    const code = await run(fakeClient());
    expect(code).toBe(1);
    expect(output).toEqual(['Falta la variable AMPLIFY_BRANCH_NAME']);
  });
});

describe('pollJob', () => {
  it('devuelve en cuanto llega un estado final', async () => {
    const states = ['PENDING', 'RUNNING', 'SUCCEED'];
    const res = await pollJob({ getStatus: async () => states.shift(), sleep: async () => {} });
    expect(res).toEqual({ status: 'SUCCEED', timedOut: false });
  });
});
