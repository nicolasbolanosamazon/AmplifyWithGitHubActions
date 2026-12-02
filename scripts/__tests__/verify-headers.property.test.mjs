// Feature: github-amplify-static-deploy, Property 2: La verificación de cabeceras falla si y solo si alguna regla individual falla
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { HTTP_LOCATION_KEY, HTTP_STATUS_KEY, SECURITY_RULES, allPassed, verifyHeaders } from '../verify-headers.mjs';

// Para cada regla: valor correcto y valores incorrectos.
const CASES = {
  'strict-transport-security': {
    good: ['max-age=31536000; includeSubDomains', 'max-age=63072000; includeSubDomains; preload'],
    bad: ['max-age=300; includeSubDomains', 'max-age=31536000', 'includeSubDomains'],
  },
  'content-security-policy': {
    good: ["default-src 'self'; frame-ancestors 'none'; script-src 'self'", "default-src 'none'; frame-ancestors 'none'"],
    bad: [
      "default-src *; frame-ancestors 'none'",
      "default-src 'self'; script-src 'self'",
      "default-src 'self'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline'",
      "default-src 'self'; frame-ancestors 'none'; script-src 'unsafe-eval'",
    ],
  },
  'x-content-type-options': { good: ['nosniff', 'NOSNIFF'], bad: ['sniff', ''] },
  'x-frame-options': { good: ['DENY', 'deny'], bad: ['SAMEORIGIN', ''] },
  'referrer-policy': { good: ['strict-origin-when-cross-origin'], bad: ['no-referrer-when-downgrade', 'unsafe-url'] },
  'permissions-policy': { good: ['geolocation=(), camera=()'], bad: ['', '   '] },
};

const caseVariants = (name) =>
  fc.constantFrom(name, name.toUpperCase(), name.replace(/(^|-)([a-z])/g, (_, p, c) => p + c.toUpperCase()));

const headerRule = (name) =>
  fc.oneof(
    fc.constant({ name, state: 'absent' }),
    fc.record({ name: caseVariants(name), value: fc.constantFrom(...CASES[name].good), state: fc.constant('good') }),
    fc.record({ name: caseVariants(name), value: fc.constantFrom(...CASES[name].bad), state: fc.constant('bad') }),
  );

const redirectRule = fc.oneof(
  fc.constant({ state: 'absent' }),
  fc.record({ status: fc.constantFrom('301', '308'), location: fc.constant('https://sitio.example.com/'), state: fc.constant('good') }),
  fc.oneof(
    fc.record({ status: fc.constantFrom('200', '302', '307'), location: fc.constant('https://sitio.example.com/'), state: fc.constant('bad') }),
    fc.record({ status: fc.constantFrom('301'), location: fc.constant('http://sitio.example.com/'), state: fc.constant('bad') }),
  ),
);

const NAMES = Object.keys(CASES);

describe('Property 2: verifyHeaders', () => {
  it('cada regla pasa si y solo si su cabecera está presente con el valor esperado; el global falla si alguna falla', () => {
    fc.assert(
      fc.property(fc.tuple(...NAMES.map(headerRule)), redirectRule, (rules, redirect) => {
        const observed = {};
        const expected = {};
        rules.forEach((r, i) => {
          if (r.state !== 'absent') observed[r.name] = r.value;
          expected[SECURITY_RULES[i].name] = r.state === 'good';
        });
        if (redirect.state !== 'absent') {
          observed[HTTP_STATUS_KEY] = redirect.status;
          observed[HTTP_LOCATION_KEY] = redirect.location;
        }
        expected['Redireccion-HTTPS'] = redirect.state === 'good';

        const results = verifyHeaders(observed);
        expect(results).toHaveLength(SECURITY_RULES.length);
        for (const r of results) {
          expect(r.passed).toBe(expected[r.rule]);
          if (!r.passed) expect(r.reason).toContain(r.rule.split(':')[0]);
        }
        expect(allPassed(results)).toBe(Object.values(expected).every(Boolean));
      }),
      { numRuns: 300 },
    );
  });
});
