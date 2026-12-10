// Verificacion_Higiene sobre los archivos reales del repositorio.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { detectSensitive, detectUnsafeWorkflowPatterns, loadAllowlist } from '../repo-hygiene.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const options = loadAllowlist();
const list = (dir, re) =>
  existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir)).filter((f) => re.test(f)).map((f) => `${dir}/${f}`) : [];

const FILES = [
  ...list('infra/parameters', /\.json$/),
  ...list('infra/templates', /\.ya?ml$/),
  ...list('docs', /\.md$/),
  ...list('.github/workflows', /\.ya?ml$/),
  '.env.example',
  'README.md',
  'amplify.jsonc',
  'next.config.mjs',
];
const WORKFLOWS = list('.github/workflows', /\.ya?ml$/);
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

describe('archivos reales del repositorio', () => {
  it.each(FILES)('%s no contiene Identificadores_Sensibles', (file) => {
    expect(detectSensitive(read(file), options)).toEqual([]);
  });

  it.each(WORKFLOWS)('%s no tiene patrones inseguros', (file) => {
    expect(detectUnsafeWorkflowPatterns(read(file))).toEqual([]);
  });

  it('.gitignore excluye los Archivos_Locales_Ignorados salvo .env.example', () => {
    const lines = read('.gitignore').split('\n').map((l) => l.trim());
    for (const p of ['.env', '.env.*', '!.env.example', '*.local.json', '*.local.yaml', '*.local.yml', '*.local.env', 'node_modules/', 'dist/', '.next/', '/.amplify/', 'cdk.out/']) {
      expect(lines).toContain(p);
    }
  });

  it('.env.example solo contiene marcadores o valores vacíos', () => {
    for (const line of read('.env.example').split('\n')) {
      if (!line.trim() || line.startsWith('#')) continue;
      const value = line.slice(line.indexOf('=') + 1);
      expect(value === '' || /^<[A-Z][A-Z_]*>$/.test(value)).toBe(true);
    }
  });

  it('los archivos de parámetros usan marcadores para los valores identificadores', () => {
    const identifiers = ['GitHubOrg', 'GitHubRepo', 'GitHubRepositoryOwnerId', 'GitHubRepositoryId', 'NotificationEmails'];
    for (const file of list('infra/parameters', /\.json$/)) {
      const params = JSON.parse(read(file));
      if (!('GitHubOrg' in params)) continue; // firewall.json no tiene parámetros de GitHub
      for (const key of identifiers) expect(params[key]).toMatch(/^<[A-Z][A-Z_]*>$/);
      for (const key of ['CloudTrailLogGroupName', 'CloudTrailRetentionDays', 'ExistingOidcProviderArn']) {
        expect(params[key]).toBeUndefined();
      }
    }
  });
});
