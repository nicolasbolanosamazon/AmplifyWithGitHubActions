// Feature: github-amplify-static-deploy, Property 7: La redacción elimina todo valor sensible y es idempotente
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { redact } from '../redact.mjs';
import { detectSensitive } from '../repo-hygiene.mjs';
import { ALLOWLIST_OPTIONS, SENSITIVE, delimiterArb } from './generators.mjs';

const MARKER_TEXT = '<REDACTED><ARN><ACCESS_KEY_ID><AMPLIFY_URL><EMAIL><ACCOUNT_ID>'.toLowerCase();

const knownArb = fc.stringMatching(/^[a-z0-9]{8,20}$/).filter((v) => !MARKER_TEXT.includes(v));
const sensitiveArb = fc.oneof(...Object.values(SENSITIVE));
const freeText = fc.oneof(fc.string({ unit: 'grapheme', maxLength: 40 }), fc.string({ maxLength: 40 }), fc.constant(''));

describe('Property 7: redact', () => {
  it('elimina los valores insertados, no deja hallazgos y es idempotente', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(freeText, delimiterArb, fc.oneof(sensitiveArb, fc.constant(null)), delimiterArb), { maxLength: 6 }),
        fc.array(knownArb, { maxLength: 3 }),
        freeText,
        (segments, known, tail) => {
          const inserted = [];
          let text = '';
          for (const [free, d1, value, d2] of segments) {
            text += free + d1;
            if (value) {
              inserted.push(value);
              text += value;
            }
            text += d2;
          }
          for (const k of known) {
            inserted.push(k);
            text += ` ${k} `;
          }
          text += tail;

          const once = redact(text, known);
          for (const v of inserted) expect(once.includes(v)).toBe(false);
          expect(detectSensitive(once, ALLOWLIST_OPTIONS)).toEqual([]);
          expect(redact(once, known)).toBe(once);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('es idempotente sobre texto arbitrario', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', maxLength: 200 }), fc.array(knownArb, { maxLength: 3 }), (text, known) => {
        const once = redact(text, known);
        expect(redact(once, known)).toBe(once);
        expect(detectSensitive(once, ALLOWLIST_OPTIONS)).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });
});
