// redact y formatSafeError: funciones puras para que los scripts nunca impriman
// ARN, IDs de cuenta, claves de acceso, correos, URL de Amplify ni valores conocidos.
import { patternFor } from './sensitive-patterns.mjs';

export const REPLACEMENTS = Object.freeze([
  ['arn-account', '<ARN>'],
  ['access-key', '<ACCESS_KEY_ID>'],
  ['amplify-url', '<AMPLIFY_URL>'],
  ['email', '<EMAIL>'],
  ['account-id', '<ACCOUNT_ID>'],
]);

export const MAX_ERROR_MESSAGE_LENGTH = 200;

function redactOnce(text, known) {
  let out = text;
  for (const value of known) {
    out = out.split(value).join('<REDACTED>');
  }
  for (const [type, marker] of REPLACEMENTS) {
    out = out.replace(patternFor(type), marker);
  }
  return out;
}

export function redact(text, knownValues = []) {
  let out = String(text ?? '');
  // Valores conocidos de al menos 4 caracteres; los más largos primero para no dejar restos.
  const known = [...new Set((knownValues ?? []).filter((v) => typeof v === 'string' && v.length >= 4))].sort(
    (a, b) => b.length - a.length,
  );
  // Se repite hasta un punto fijo: así el resultado es idempotente aunque una sustitución
  // deje contiguos dos fragmentos que juntos forman otro valor sensible.
  for (let i = 0; i < 10; i += 1) {
    const next = redactOnce(out, known);
    if (next === out) break;
    out = next;
  }
  return out;
}

export function formatSafeError(error, knownValues = []) {
  const name = redact(String(error?.name || error?.Code || error?.code || 'Error'), knownValues).replace(/\s+/g, ' ');
  const status = error?.$metadata?.httpStatusCode ?? error?.statusCode ?? error?.status;
  const httpPart = Number.isInteger(status) ? ` HTTP ${status}` : '';
  const rawMessage = typeof error === 'string' ? error : String(error?.message ?? '');
  // Solo la primera línea del mensaje: nunca la pila ni el objeto de error completo.
  const firstLine = rawMessage.split(/\r?\n/)[0];
  let message = redact(firstLine, knownValues).replace(/\s+/g, ' ').trim();
  if (message.length > MAX_ERROR_MESSAGE_LENGTH) {
    message = `${message.slice(0, MAX_ERROR_MESSAGE_LENGTH - 3)}...`;
  }
  return `${name}${httpPart}: ${message}`;
}
