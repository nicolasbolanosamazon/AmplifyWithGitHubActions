// Pruebas de ejemplo de la Verificacion_Higiene y de la redacción.
// Todas las muestras sensibles se construyen en tiempo de ejecución.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectUnsafeWorkflowPatterns, isForbiddenFile, main } from '../repo-hygiene.mjs';
import { formatSafeError } from '../redact.mjs';

const fakeAccount = () => ['123', '456', '789', '012'].join('');
const fakeSha = () => 'a'.repeat(40);

const SAFE_WORKFLOW = [
  'name: ci',
  'on:',
  '  pull_request:   # nunca pull_request_target',
  'jobs:',
  '  build:',
  '    runs-on: ubuntu-24.04',
  '    steps:',
  `      - uses: actions/checkout@${fakeSha()} # v5.0.0`,
  '      - uses: ./.github/workflows/deploy.yml',
  '      - run: npm run build',
  '        env:',
  '          NEXT_PUBLIC_COMMIT_SHA: ${{ github.sha }}',
].join('\n');

describe('detectUnsafeWorkflowPatterns', () => {
  it('un workflow correcto no genera hallazgos', () => {
    expect(detectUnsafeWorkflowPatterns(SAFE_WORKFLOW)).toEqual([]);
  });

  it.each([
    ['pull_request_target', 'on:\n  ' + 'pull_request' + '_target:'],
    ['set-x', '      - run: set ' + '-x'],
    ['unpinned-action', '      - uses: actions/checkout@' + 'v4'],
    ['public-env-secret', '          NEXT_PUBLIC_API_KEY: ${{ ' + 'secrets.' + 'FOO }}'],
    ['public-env-secret', '          VITE_API_KEY: ${{ ' + 'vars.' + 'FOO }}'],
    ['printenv', '      - run: ' + 'print' + 'env'],
    ['static-aws-keys', '          AWS_' + 'SECRET_ACCESS_KEY: x'],
  ])('detecta %s', (rule, snippet) => {
    const findings = detectUnsafeWorkflowPatterns(`${SAFE_WORKFLOW}\n${snippet}`);
    expect(findings.map((f) => f.rule)).toContain(rule);
  });
});

describe('isForbiddenFile', () => {
  it.each(['.env', '.env.local', 'infra/.env.production', 'params.local.json', 'x/y.local.yml', 'cdk.out/manifest.json'])(
    'marca %s',
    (path) => expect(isForbiddenFile(path)).toBe(true),
  );
  it.each(['.env.example', 'infra/parameters/test.json', 'README.md'])('permite %s', (path) =>
    expect(isForbiddenFile(path)).toBe(false),
  );
});

describe('main() sobre un repositorio temporal', () => {
  let dir;
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

  function repo(files) {
    dir = mkdtempSync(join(tmpdir(), 'hygiene-'));
    execFileSync('git', ['init', '-q'], { cwd: dir });
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    execFileSync('git', ['add', '-A', '-f'], { cwd: dir });
    return dir;
  }

  function run(args, cwd) {
    const out = [];
    const code = main(args, { cwd, log: (m) => out.push(m), error: (m) => out.push(m) });
    return { code, output: out.join('\n') };
  }

  it('falla con forbidden-file si se versiona un .env', () => {
    const cwd = repo({ '.env': 'SECRET=valor', 'README.md': 'hola' });
    const { code, output } = run(['--tracked'], cwd);
    expect(code).toBe(1);
    expect(output).toContain('.env:0:forbidden-file');
    expect(output).not.toContain('valor');
  });

  it('informa archivo:línea:tipo sin el valor encontrado', () => {
    const account = fakeAccount();
    const cwd = repo({ 'docs/a.md': `linea uno\ncuenta ${account} aqui\n` });
    const { code, output } = run(['--tracked'], cwd);
    expect(code).toBe(1);
    expect(output).toContain('docs/a.md:2:account-id');
    expect(output).not.toContain(account);
  });

  it('modo --dist analiza el directorio de compilación', () => {
    const email = 'user' + '@' + 'corp.test';
    const cwd = repo({ 'README.md': 'ok' });
    mkdirSync(join(cwd, 'dist'), { recursive: true });
    writeFileSync(join(cwd, 'dist', 'index.js'), `const a = "${email}";`);
    const { code, output } = run(['--dist', 'dist'], cwd);
    expect(code).toBe(1);
    expect(output).toContain('dist/index.js:1:email');
    expect(output).not.toContain(email);
  });

  it('sin hallazgos termina con 0', () => {
    const cwd = repo({ 'README.md': 'Cuenta <ACCOUNT_ID> y correo dev@example.com' });
    expect(run(['--tracked'], cwd).code).toBe(0);
  });
});

describe('formatSafeError', () => {
  it('produce una línea sin ARN, cuenta ni pila', () => {
    const account = fakeAccount();
    const arn = ['arn', 'aws', 'iam', '', account, 'role/gh-poc-deploy-test'].join(':');
    const err = new Error(`User ${arn} is not authorized for account ${account}\n    at stack (file.js:1:1)`);
    err.name = 'AccessDeniedException';
    err.$metadata = { httpStatusCode: 403, requestId: 'x' };
    const line = formatSafeError(err, ['gh-poc-deploy-test']);
    expect(line.startsWith('AccessDeniedException HTTP 403: ')).toBe(true);
    expect(line).not.toContain(account);
    expect(line).not.toContain('arn:aws');
    expect(line).not.toContain('at stack');
    expect(line).not.toContain('\n');
    expect(line.length).toBeLessThanOrEqual('AccessDeniedException HTTP 403: '.length + 200);
  });
});
