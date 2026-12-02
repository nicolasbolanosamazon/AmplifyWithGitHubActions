// Construcción y análisis del claim `sub` del token OIDC de GitHub Actions.
// Formato: repo:<org>/<repo>:<contextType>:<contextValue>
// Ejemplo: repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:production

export const CONTEXT_TYPES = Object.freeze(['environment', 'ref']);

function assertNoColon(name, value) {
  if (typeof value !== 'string') {
    throw new TypeError(`${name} debe ser una cadena`);
  }
  if (value.includes(':')) {
    throw new Error(`${name} no puede contener ":"`);
  }
}

export function buildSub(org, repo, contextType, contextValue) {
  assertNoColon('org', org);
  assertNoColon('repo', repo);
  assertNoColon('contextValue', contextValue);
  if (org.includes('/')) {
    throw new Error('org no puede contener "/"');
  }
  if (!CONTEXT_TYPES.includes(contextType)) {
    throw new Error(`contextType debe ser uno de: ${CONTEXT_TYPES.join(', ')}`);
  }
  return `repo:${org}/${repo}:${contextType}:${contextValue}`;
}

export function parseSub(value) {
  if (typeof value !== 'string' || !value.startsWith('repo:')) {
    throw new Error('sub debe empezar por "repo:"');
  }
  const parts = value.slice('repo:'.length).split(':');
  if (parts.length !== 3) {
    throw new Error('sub con formato inesperado');
  }
  const [orgRepo, contextType, contextValue] = parts;
  const slash = orgRepo.indexOf('/');
  if (slash < 0) {
    throw new Error('sub sin "<org>/<repo>"');
  }
  if (!CONTEXT_TYPES.includes(contextType)) {
    throw new Error('sub con tipo de contexto no soportado');
  }
  return {
    org: orgRepo.slice(0, slash),
    repo: orgRepo.slice(slash + 1),
    contextType,
    contextValue,
  };
}
