// Feature: github-amplify-static-deploy, Property 5: La detección marca todo Identificador_Sensible inyectado y no revela su valor
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { detectSensitive } from '../repo-hygiene.mjs';
import { ALLOWLIST_OPTIONS, SENSITIVE, baseTextArb, delimiterArb } from './generators.mjs';

const typedSensitive = fc.oneof(
  ...Object.entries(SENSITIVE).map(([type, arb]) => arb.map((value) => ({ type, value }))),
);

describe('Property 5: detectSensitive', () => {
  it('marca el valor inyectado en su línea con el tipo correcto y sin revelar el texto', () => {
    fc.assert(
      fc.property(baseTextArb, typedSensitive, fc.nat(), delimiterArb, delimiterArb, (lines, { type, value }, pick, d1, d2) => {
        const lineIndex = pick % lines.length;
        const copy = [...lines];
        copy[lineIndex] = `${copy[lineIndex]}${d1}${value}${d2}tail`;
        const findings = detectSensitive(copy.join('\n'), ALLOWLIST_OPTIONS);

        expect(findings.some((f) => f.type === type && f.line === lineIndex + 1)).toBe(true);
        for (const f of findings) {
          expect(Object.keys(f).sort()).toEqual(['column', 'line', 'type']);
          expect(JSON.stringify(f).includes(value)).toBe(false);
        }
      }),
      { numRuns: 300 },
    );
  });
});
