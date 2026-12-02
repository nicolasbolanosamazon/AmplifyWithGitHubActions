// Feature: github-amplify-static-deploy, Property 1: Construcción reversible del claim sub
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildSub, parseSub } from '../sub-claim.mjs';

const noColon = fc.string({ unit: 'grapheme', maxLength: 40 }).filter((s) => !s.includes(':'));
const orgArb = noColon.filter((s) => !s.includes('/'));

describe('Property 1: Construcción reversible del claim sub', () => {
  it('parseSub(buildSub(...)) devuelve la tupla original', () => {
    fc.assert(
      fc.property(orgArb, noColon, fc.constantFrom('environment', 'ref'), noColon, (org, repo, contextType, contextValue) => {
        const sub = buildSub(org, repo, contextType, contextValue);
        expect(parseSub(sub)).toEqual({ org, repo, contextType, contextValue });
      }),
      { numRuns: 200 },
    );
  });

  it('rechaza entradas con ":"', () => {
    fc.assert(
      fc.property(noColon, noColon, (a, b) => {
        const withColon = `${a}:${b}`;
        expect(() => buildSub(withColon, 'r', 'ref', 'v')).toThrow();
        expect(() => buildSub('o', withColon, 'ref', 'v')).toThrow();
        expect(() => buildSub('o', 'r', 'ref', withColon)).toThrow();
      }),
      { numRuns: 100 },
    );
  });
});
