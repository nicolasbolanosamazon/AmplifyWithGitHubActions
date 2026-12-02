// Feature: github-amplify-static-deploy, Property 4: El gating por severidad falla si y solo si existe un hallazgo igual o superior al umbral
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SEVERITY_ORDER, evaluateFindings } from '../check-severity.mjs';

describe('Property 4: evaluateFindings', () => {
  it('pass === false si y solo si hay un hallazgo >= umbral', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ severity: fc.constantFrom(...SEVERITY_ORDER) }), { maxLength: 30 }),
        fc.constantFrom('high', 'critical'),
        (findings, threshold) => {
          const limit = SEVERITY_ORDER.indexOf(threshold);
          const expectedFail = findings.some((f) => SEVERITY_ORDER.indexOf(f.severity) >= limit);
          const { pass, failing } = evaluateFindings(findings, threshold);
          expect(pass).toBe(!expectedFail);
          expect(failing.length > 0).toBe(expectedFail);
          for (const f of failing) expect(SEVERITY_ORDER.indexOf(f.severity)).toBeGreaterThanOrEqual(limit);
        },
      ),
      { numRuns: 300 },
    );
  });
});
