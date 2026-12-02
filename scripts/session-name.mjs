// Nombre de sesión (RoleSessionName) para AWS STS.
// Formato: gh-r<runId>-<repositorio>-<usuario>, máximo 64 caracteres, alfabeto [A-Za-z0-9+=,.@-].
// Solo contiene datos públicos: repositorio, run ID y actor.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MAX_SESSION_NAME_LENGTH = 64;
export const SESSION_NAME_ALPHABET = /^[A-Za-z0-9+=,.@-]*$/;

export function sanitize(value) {
  // Array.from recorre por puntos de código, para que un carácter unicode no deje medio par sustituto.
  return Array.from(String(value ?? ''), (ch) => (/[A-Za-z0-9+=,.@-]/.test(ch) ? ch : '-')).join('');
}

export function buildSessionName(repository, runId, actor) {
  const prefix = `gh-r${sanitize(String(runId))}-`;
  const budget = MAX_SESSION_NAME_LENGTH - prefix.length;
  if (budget <= 0) {
    return prefix.slice(0, MAX_SESSION_NAME_LENGTH);
  }
  const repo = sanitize(repository);
  const user = sanitize(actor);
  let repoBudget = Math.ceil(budget * 0.7);
  let actorBudget = budget - repoBudget - 1;
  if (actorBudget < 0) {
    actorBudget = 0;
    repoBudget = budget;
  }
  const repoPart = repo.slice(0, repoBudget);
  const actorPart = user.slice(0, actorBudget);
  const name = actorBudget > 0 ? `${prefix}${repoPart}-${actorPart}` : `${prefix}${repoPart}`;
  return name.slice(0, MAX_SESSION_NAME_LENGTH);
}

export function main(env = process.env) {
  const repository = env.REPOSITORY || env.GITHUB_REPOSITORY || '';
  const runId = env.RUN_ID || env.GITHUB_RUN_ID || '';
  const actor = env.ACTOR || env.GITHUB_ACTOR || '';
  if (!runId) {
    console.error('Falta la variable RUN_ID');
    return 1;
  }
  const name = buildSessionName(repository, runId, actor);
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `name=${name}\n`);
  } else {
    console.log(`name=${name}`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main());
}
