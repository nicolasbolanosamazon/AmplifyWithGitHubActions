// Comprueba que deploy-iac.sh solo pasa a cada plantilla parámetros que esa plantilla declara.
// Sin llamadas a AWS: se ejecuta con DRY_RUN=1. Los valores locales se generan en el momento.
import { spawnSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadTemplate } from './cfn-yaml.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = join(ROOT, 'infra', 'scripts', 'deploy-iac.sh');
const declared = (name) => Object.keys(loadTemplate(join(ROOT, 'infra', 'templates', `${name}.yaml`)).Parameters ?? {});

const word = () => 'v' + randomBytes(4).toString('hex');
const digits = () => String(randomInt(1, 2 ** 31));

function localEnv() {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    AWS_REGION: 'us-east-1',
    DRY_RUN: '1',
    GH_ORG: word(),
    GH_REPO: word(),
    GH_REPOSITORY_OWNER_ID: digits(),
    GH_REPOSITORY_ID: digits(),
    NOTIFICATION_EMAILS: word() + '@' + 'example.com',
    CLOUDTRAIL_LOG_GROUP_NAME: word(),
    EXISTING_OIDC_PROVIDER_ARN: word(),
    CLOUDTRAIL_RETENTION_DAYS: '90',
    NOTIFICATION_TOPIC_ARN: word(),
  };
}

function run(args, env = localEnv()) {
  const res = spawnSync('bash', [SCRIPT, ...args], { cwd: ROOT, env, encoding: 'utf8' });
  return { code: res.status, lines: res.stdout.split('\n').filter(Boolean), stdout: res.stdout, stderr: res.stderr };
}

const ENV_REQUIRED = ['GitHubOrg', 'GitHubRepo', 'GitHubRepositoryOwnerId', 'GitHubRepositoryId', 'NotificationEmails', 'CloudTrailLogGroupName'];

describe('deploy-iac.sh (DRY_RUN=1)', () => {
  it.each([
    [['oidc'], 'oidc-provider'],
    [['cloudtrail'], 'cloudtrail'],
    [['environment', 'preview'], 'environment'],
    [['firewall'], 'firewall'],
    [['environment', 'production'], 'environment'],
  ])('%j solo pasa parámetros declarados en %s.yaml', (args, template) => {
    const { code, lines } = run(args);
    expect(code).toBe(0);
    const names = declared(template);
    for (const line of lines) expect(names).toContain(line);
  });

  it('oidc solo recibe ExistingOidcProviderArn y cloudtrail solo CloudTrailRetentionDays', () => {
    expect(run(['oidc']).lines).toEqual(['ExistingOidcProviderArn']);
    expect(run(['cloudtrail']).lines).toEqual(['CloudTrailRetentionDays']);
  });

  it('environment recibe todos los obligatorios', () => {
    for (const env of ['preview', 'production']) {
      const { lines } = run(['environment', env]);
      for (const p of ENV_REQUIRED) expect(lines).toContain(p);
      expect(lines).not.toContain('ExistingOidcProviderArn');
      expect(lines).not.toContain('CloudTrailRetentionDays');
    }
  });

  it('las claves de los archivos de parámetros están declaradas en environment.yaml', () => {
    const names = declared('environment');
    for (const env of ['preview', 'production']) {
      const keys = Object.keys(JSON.parse(readFileSync(join(ROOT, 'infra', 'parameters', `${env}.json`), 'utf8')));
      for (const k of keys) expect(names).toContain(k);
    }
  });

  it('firewall recibe NotificationTopicArn y los valores de firewall.json', () => {
    const { code, lines } = run(['firewall']);
    expect(code).toBe(0);
    expect(lines).toContain('NotificationTopicArn');
    expect(lines).toContain('WafAllowedCountries');
    expect(lines).not.toContain('GitHubOrg');
    const names = declared('firewall');
    const keys = Object.keys(JSON.parse(readFileSync(join(ROOT, 'infra', 'parameters', 'firewall.json'), 'utf8')));
    for (const k of keys) expect(names).toContain(k);
  });

  it('el firewall propio bloquea primero los países fuera de WafAllowedCountries', () => {
    const tpl = loadTemplate(join(ROOT, 'infra', 'templates', 'firewall.yaml'));
    const rules = tpl.Resources.WebAcl.Properties.Rules;
    const geo = rules.find((r) => r.Statement?.NotStatement?.Statement?.GeoMatchStatement);
    expect(geo).toBeDefined();
    expect(geo.Priority).toBe(5);
    expect(geo.Action).toEqual({ Block: {} });
    expect(Math.min(...rules.map((r) => r.Priority))).toBe(5);
    expect(tpl.Parameters.WafAllowedCountries.Default).toBe('CO,US');
    expect(tpl.Resources.WebAcl.Properties.Scope).toBe('CLOUDFRONT');
  });

  it('el rol de production exige main y el de preview admite cualquier ref del repositorio', () => {
    const tpl = loadTemplate(join(ROOT, 'infra', 'templates', 'environment.yaml'));
    const [, prod, preview] = tpl.Resources.DeployRole.Properties.AssumeRolePolicyDocument.Statement[0].Condition['Fn::If'];
    expect(prod.StringEquals['token.actions.githubusercontent.com:ref']).toEqual({ Ref: 'GitHubProtectedRef' });
    expect(prod.StringLike).toBeUndefined();
    expect(preview.StringEquals['token.actions.githubusercontent.com:sub']).toBeDefined();
    expect(preview.StringLike['token.actions.githubusercontent.com:job_workflow_ref']['Fn::Sub']).toMatch(/deploy\.yml@refs\/\*$/);
  });

  it.each(['GH_ORG', 'GH_REPOSITORY_ID', 'NOTIFICATION_EMAILS', 'CLOUDTRAIL_LOG_GROUP_NAME'])(
    'con %s vacía o con marcador falla e imprime solo el nombre',
    (name) => {
      for (const bad of ['', `<${name}>`]) {
        const env = localEnv();
        const others = Object.entries(env).filter(([k]) => k !== name && /^(GH_|NOTIFICATION|CLOUDTRAIL)/.test(k)).map(([, v]) => v);
        env[name] = bad;
        const { code, stdout } = run(['environment', 'preview'], env);
        expect(code).not.toBe(0);
        expect(stdout).toContain(name);
        for (const v of others) expect(stdout).not.toContain(v);
      }
    },
  );
});
