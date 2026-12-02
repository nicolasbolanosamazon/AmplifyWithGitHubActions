// Expresiones regulares compartidas por detectSensitive (repo-hygiene.mjs) y redact (redact.mjs).
// Este archivo solo contiene patrones; ningún valor sensible real ni de ejemplo.
//
// Precedencia: si un tramo coincide con `arn-account` y con `account-id`, se informa solo `arn-account`.

// Delimitador "no alfanumérico" a ambos lados (más estricto que \b, que trata "_" como palabra).
const L = '(?<![A-Za-z0-9])';
const R = '(?![A-Za-z0-9])';

export const PATTERN_SOURCES = Object.freeze({
  // arn:<partición>:<servicio>:<región opcional>:<12 dígitos>:<resto>
  'arn-account': `arn:aws[a-z-]*:[a-z0-9-]+:[a-z0-9-]*:\\d{12}:[^\\s"'<>\`,;)\\]}]*`,
  'access-key': `${L}(?:AKIA|ASIA)[A-Z0-9]{16}${R}`,
  // <rama>.<ID de app>.amplifyapp.com, con ID que empieza por "d" y 12-15 caracteres alfanuméricos
  'amplify-url': `${L}(?:https?://)?(?:[A-Za-z0-9-]+\\.)?d[a-z0-9]{11,14}\\.amplifyapp\\.com${R}`,
  email: `${L}[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}${R}`,
  // Exactamente 12 dígitos entre límites de palabra (no marca los dígitos dentro de un SHA hexadecimal).
  'account-id': `\\b\\d{12}\\b`,
});

// Orden en que se aplican: del más específico al más general.
export const PATTERN_ORDER = Object.freeze(['arn-account', 'access-key', 'amplify-url', 'email', 'account-id']);

export function patternFor(type, flags = 'g') {
  const source = PATTERN_SOURCES[type];
  if (!source) {
    throw new Error(`Tipo de patrón desconocido: ${type}`);
  }
  return new RegExp(source, flags);
}

export function emailDomain(match) {
  return match.slice(match.lastIndexOf('@') + 1).toLowerCase();
}

export function isAllowedEmail(match, emailDomains = []) {
  const domain = emailDomain(match);
  return emailDomains.some((allowed) => {
    const a = String(allowed).toLowerCase();
    return domain === a || domain.endsWith(`.${a}`);
  });
}
