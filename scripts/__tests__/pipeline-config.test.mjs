// Pruebas de configuración de los workflows de GitHub Actions y de dependabot.yml.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const ciText = read('.github/workflows/ci.yml');
const deployText = read('.github/workflows/deploy.yml');
const ci = parse(ciText);
const deploy = parse(deployText);
const dependabot = parse(read('.github/dependabot.yml'));

const CALLER_KEYS = new Set(['name', 'uses', 'with', 'secrets', 'strategy', 'needs', 'if', 'concurrency', 'permissions', 'cache-mode']);
const MAIN_ONLY = /github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)/;

const allJobs = () => [...Object.entries(ci.jobs), ...Object.entries(deploy.jobs).map(([k, v]) => [`deploy.yml:${k}`, v])];
const allSteps = () => allJobs().flatMap(([, job]) => job.steps ?? []);

describe('ci.yml', () => {
  it('a nivel de workflow solo concede contents: read', () => {
    expect(ci.permissions).toEqual({ contents: 'read' });
    expect(deploy.permissions).toEqual({ contents: 'read' });
  });

  it('solo deploy-test y deploy-prod conceden id-token: write', () => {
    for (const [name, job] of Object.entries(ci.jobs)) {
      if (name === 'deploy-test' || name === 'deploy-prod') {
        expect(job.permissions).toEqual({ 'id-token': 'write', contents: 'read' });
      } else {
        expect(job.permissions?.['id-token']).toBeUndefined();
      }
    }
  });

  it.each([
    ['deploy-test', 'test', 'deploy-test'],
    ['deploy-prod', 'production', 'deploy-prod'],
  ])('%s llama a deploy.yml con claves admitidas', (name, environment, group) => {
    const job = ci.jobs[name];
    for (const key of Object.keys(job)) expect(CALLER_KEYS.has(key)).toBe(true);
    expect(job.environment).toBeUndefined();
    expect(job.steps).toBeUndefined();
    expect(job.uses).toBe('./.github/workflows/deploy.yml');
    expect(job.with).toEqual({ environment });
    expect(job.concurrency).toEqual({ group, 'cancel-in-progress': false });
    expect(job.if).toMatch(MAIN_ONLY);
  });

  it('deploy-prod depende de deploy-test', () => {
    expect([].concat(ci.jobs['deploy-prod'].needs)).toContain('deploy-test');
  });

  it('build no declara environment, no usa secrets ni vars y solo usa VITE_COMMIT_SHA', () => {
    const build = ci.jobs.build;
    expect(build.environment).toBeUndefined();
    expect([].concat(build.needs)).toEqual(expect.arrayContaining(['unit-test', 'security-gate', 'repo-hygiene']));
    const text = JSON.stringify(build);
    expect(text).not.toMatch(/secrets\./);
    expect(text).not.toMatch(/vars\./);
    const vite = [...text.matchAll(/VITE_[A-Z0-9_]+/g)].map((m) => m[0]);
    expect(new Set(vite)).toEqual(new Set(['VITE_COMMIT_SHA']));
  });

  it('no usa pull_request_target', () => {
    expect(Object.keys(ci.on)).not.toContain('pull_request_target');
    expect(Object.keys(deploy.on)).toEqual(['workflow_call']);
  });

  it('dependency-review solo corre en pull_request', () => {
    expect(ci.jobs['dependency-review'].if).toBe("github.event_name == 'pull_request'");
  });
});

describe('deploy.yml', () => {
  const job = deploy.jobs.deploy;

  it('declara el environment a partir del input y sin url', () => {
    expect(job.environment).toEqual({ name: '${{ inputs.environment }}' });
    expect(deploy.on.workflow_call.outputs).toBeUndefined();
    expect(job.outputs).toBeUndefined();
  });

  it('sus permisos no superan id-token: write y contents: read', () => {
    expect(job.permissions).toEqual({ 'id-token': 'write', contents: 'read' });
  });

  it('si declara concurrency, no reutiliza los grupos de los llamadores', () => {
    if (job.concurrency) {
      expect(['deploy-test', 'deploy-prod']).not.toContain(job.concurrency.group);
    }
  });

  it('configura credenciales con OIDC, sesión de 3600 s y enmascarado de cuenta', () => {
    const step = job.steps.find((s) => String(s.uses).startsWith('aws-actions/configure-aws-credentials@'));
    expect(step.with).toMatchObject({
      'role-to-assume': '${{ secrets.AWS_ROLE_ARN }}',
      'aws-region': '${{ vars.AWS_REGION }}',
      audience: 'sts.amazonaws.com',
      'role-duration-seconds': 3600,
      'mask-aws-account-id': true,
    });
  });
});

describe('reglas comunes', () => {
  it('ningún runs-on usa latest', () => {
    for (const [, job] of allJobs()) if (job['runs-on']) expect(String(job['runs-on'])).not.toMatch(/latest/);
  });

  it('cada uses: externo está fijado a un SHA de 40 caracteres', () => {
    for (const step of allSteps()) {
      if (step.uses && !step.uses.startsWith('./')) expect(step.uses).toMatch(/@[0-9a-f]{40}$/);
    }
  });

  it('ningún run: interpola secrets. ni vars. directamente', () => {
    for (const step of allSteps()) {
      if (step.run) {
        expect(step.run).not.toMatch(/\$\{\{\s*(secrets|vars)\./);
      }
    }
  });

  it('dependabot cubre npm y github-actions', () => {
    expect(dependabot.updates.map((u) => u['package-ecosystem']).sort()).toEqual(['github-actions', 'npm']);
  });
});
