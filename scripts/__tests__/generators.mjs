// Generadores compartidos por las pruebas. Ninguna muestra sensible se escribe como literal:
// todas se construyen en tiempo de ejecución, para que repo-hygiene pueda analizar estos archivos.
import fc from 'fast-check';

const lower = fc.stringMatching(/^[a-z]{3,8}$/);

export const accountIdArb = fc.stringMatching(/^[0-9]{12}$/);

export const arnArb = fc
  .record({
    partition: fc.constantFrom('aws', 'aws-us-gov', 'aws-cn'),
    service: fc.constantFrom('iam', 'sts', 'amplify', 'sns', 'wafv2', 'logs'),
    region: fc.constantFrom('', 'us-east-1', 'eu-west-1'),
    account: accountIdArb,
    resource: fc.stringMatching(/^[a-z]{1,8}\/[a-z0-9-]{1,12}$/),
  })
  .map(({ partition, service, region, account, resource }) => ['arn', partition, service, region, account, resource].join(':'));

export const accessKeyArb = fc
  .tuple(fc.constantFrom('AK' + 'IA', 'AS' + 'IA'), fc.stringMatching(/^[A-Z0-9]{16}$/))
  .map(([prefix, rest]) => prefix + rest);

export const emailArb = fc
  .tuple(lower, lower, fc.constantFrom('test', 'dev', 'io', 'net'))
  .filter(([, domain]) => !['example'].includes(domain))
  .map(([local, domain, tld]) => local + '@' + domain + '.' + tld);

export const amplifyUrlArb = fc
  .tuple(lower, fc.stringMatching(/^[a-z0-9]{11,14}$/))
  .map(([branch, id]) => [branch, 'd' + id, 'amplify' + 'app', 'com'].join('.'));

export const SENSITIVE = Object.freeze({
  'account-id': accountIdArb,
  'arn-account': arnArb,
  'access-key': accessKeyArb,
  email: emailArb,
  'amplify-url': amplifyUrlArb,
});

export const delimiterArb = fc.constantFrom(' ', '"', "'", '(', ')', ',', ';', '[', ']', '|', '!', '\t');

export const markerArb = fc.stringMatching(/^<[A-Z][A-Z_]{0,15}>$/);

export const baseLineArb = fc
  .array(fc.oneof(fc.stringMatching(/^[A-Za-z]{1,10}$/), markerArb), { maxLength: 6 })
  .map((parts) => parts.join(' '));

export const baseTextArb = fc.array(baseLineArb, { minLength: 1, maxLength: 6 });

export const ALLOWLIST_OPTIONS = Object.freeze({
  emailDomains: ['example.com', 'example.org', 'example.net', 'users.noreply.github.com'],
  ignoredLinePatterns: [],
});
