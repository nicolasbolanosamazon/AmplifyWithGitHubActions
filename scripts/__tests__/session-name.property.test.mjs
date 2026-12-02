// Feature: github-amplify-static-deploy, Property 3: El nombre de sesión siempre es válido para AWS STS y conserva el identificador de ejecución completo
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildSessionName, MAX_SESSION_NAME_LENGTH, SESSION_NAME_ALPHABET } from '../session-name.mjs';

const anyText = fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 200 }),
  fc.string({ maxLength: 300 }),
  fc.constant(''),
);

describe('Property 3: nombre de sesión válido para STS', () => {
  it('<= 64 caracteres, alfabeto permitido y runId completo', () => {
    fc.assert(
      fc.property(anyText, fc.nat({ max: Number.MAX_SAFE_INTEGER }), anyText, (repository, runId, actor) => {
        const name = buildSessionName(repository, runId, actor);
        expect(name.length).toBeLessThanOrEqual(MAX_SESSION_NAME_LENGTH);
        expect(SESSION_NAME_ALPHABET.test(name)).toBe(true);
        expect(name.startsWith(`gh-r${runId}-`)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});
