// Feature: github-amplify-static-deploy, Property 6: El contenido formado solo por marcadores nunca se marca
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { detectSensitive } from '../repo-hygiene.mjs';
import { ALLOWLIST_OPTIONS, markerArb } from './generators.mjs';

const fragment = fc.oneof(
  markerArb,
  fc.constantFrom('${AWS::AccountId}', '${AWS::Partition}', '${AWS::Region}'),
  fc.tuple(fc.stringMatching(/^[a-z]{1,10}$/), fc.constantFrom('example.com', 'example.org', 'example.net')).map(([w, d]) => `${w}@${d}`),
  fc.stringMatching(/^[0-9]{1,11}$/),
  fc.stringMatching(/^[0-9]{13,20}$/),
  fc.stringMatching(/^[A-Za-z]{1,12}$/),
);

describe('Property 6: marcadores', () => {
  it('detectSensitive devuelve una lista vacía', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fragment, fc.constantFrom(' ', '\n')), { maxLength: 40 }), (parts) => {
        const text = parts.map(([f, sep]) => f + sep).join('');
        expect(detectSensitive(text, ALLOWLIST_OPTIONS)).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });
});
