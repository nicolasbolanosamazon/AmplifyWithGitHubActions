#!/usr/bin/env bash
# Despliega una plantilla del Codigo_Infraestructura sin versionar valores de la cuenta.
#
# Uso: infra/scripts/deploy-iac.sh <oidc|cloudtrail|environment> [test|production]
#   Orden: oidc -> cloudtrail -> environment test -> environment production.
#   El segundo argumento solo se usa, y es obligatorio, con "environment".
#
# Los valores de la cuenta llegan por variables locales (.env.local, ignorado por git) y se pasan
# con --parameter-overrides. A cada plantilla solo se le pasan los parámetros que declara.
# Credenciales: las administrativas temporales de la persona operadora (perfil o SSO), nunca las del pipeline.
# DRY_RUN=1 imprime solo los NOMBRES de los parámetros que se pasarían y no llama a AWS.
# Compatible con bash 3.2 (macOS). Nunca usar "set -x": imprimiría valores.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "${ROOT}"

KIND="${1:-}"
ENV_NAME="${2:-}"
[[ -n "${KIND}" ]] || { echo "Uso: deploy-iac.sh <oidc|cloudtrail|environment> [test|production]"; exit 1; }

# Variables locales: solo se leen; nada se escribe a disco.
if [[ -f .env.local ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env.local
  set +a
fi

FILE_PARAMS=()
case "${KIND}" in
  oidc)
    TEMPLATE="oidc-provider"; STACK="gh-amplify-poc-oidc"
    ALLOWED=(ExistingOidcProviderArn); REQUIRED=() ;;
  cloudtrail)
    TEMPLATE="cloudtrail"; STACK="gh-amplify-poc-cloudtrail"
    ALLOWED=(CloudTrailRetentionDays); REQUIRED=() ;;
  environment)
    [[ "${ENV_NAME}" == "test" || "${ENV_NAME}" == "production" ]] || { echo "environment requiere test o production"; exit 1; }
    TEMPLATE="environment"; STACK="gh-amplify-poc-${ENV_NAME}-environment"
    REQUIRED=(GitHubOrg GitHubRepo GitHubRepositoryOwnerId GitHubRepositoryId NotificationEmails CloudTrailLogGroupName)
    FILE_PARAMS=(EnvironmentName GitHubEnvironmentName GitHubIssuerUrl GitHubAudience GitHubProtectedRef
      MaxSessionDurationSeconds WafRuleActionMode WafAllowedCountries WafRateLimitThreshold WafRateLimitWindowSeconds WafExcludedRules
      WafLogRetentionDays BlockedRequestsAlarmThreshold BlockedRequestsAlarmPeriodSeconds RoleAnomalyAlarmThreshold
      RoleAnomalyAlarmPeriodSeconds ProjectTag EnvironmentTag)
    ALLOWED=("${REQUIRED[@]}" "${FILE_PARAMS[@]}") ;;
  *) echo "Plantilla desconocida"; exit 1 ;;
esac

# Parámetro -> variable local. Los parámetros de FILE_PARAMS salen del archivo, no de variables.
env_var_for() {
  case "$1" in
    GitHubOrg) echo GH_ORG ;;
    GitHubRepo) echo GH_REPO ;;
    GitHubRepositoryOwnerId) echo GH_REPOSITORY_OWNER_ID ;;
    GitHubRepositoryId) echo GH_REPOSITORY_ID ;;
    NotificationEmails) echo NOTIFICATION_EMAILS ;;
    CloudTrailLogGroupName) echo CLOUDTRAIL_LOG_GROUP_NAME ;;
    ExistingOidcProviderArn) echo EXISTING_OIDC_PROVIDER_ARN ;;
    CloudTrailRetentionDays) echo CLOUDTRAIL_RETENTION_DAYS ;;
    *) echo "" ;;
  esac
}

contains() { # contains <palabra> <lista separada por espacios>
  case " $2 " in *" $1 "*) return 0 ;; *) return 1 ;; esac
}

if [[ -z "${AWS_REGION:-}" ]]; then echo "Falta AWS_REGION"; exit 1; fi
if [[ "${AWS_REGION}" == \<* ]]; then echo "AWS_REGION conserva un marcador"; exit 1; fi

overrides=()

# 1) Valores no identificadores del archivo de parámetros (solo environment y solo claves de FILE_PARAMS).
#    Se ignoran las claves con marcador <...>, los valores vacíos y las claves fuera de la lista.
if [[ "${KIND}" == "environment" ]]; then
  command -v jq >/dev/null || { echo "Falta la herramienta jq"; exit 1; }
  while IFS= read -r kv; do
    [[ -n "${kv}" ]] && overrides+=("${kv}")
  done < <(jq -r --arg keys "${FILE_PARAMS[*]}" '($keys | split(" ")) as $a
      | to_entries[]
      | select(.key as $k | $a | index($k))
      | select((.value | tostring) as $v | ($v | startswith("<") | not) and ($v != ""))
      | "\(.key)=\(.value)"' "infra/parameters/${ENV_NAME}.json")
fi

# 2) Variables locales: solo los parámetros de ALLOWED que tienen variable asociada.
for p in "${ALLOWED[@]}"; do
  var="$(env_var_for "${p}")"
  [[ -n "${var}" ]] || continue
  val="${!var:-}"
  if [[ -z "${val}" ]]; then
    if contains "${p}" "${REQUIRED[*]:-}"; then echo "Falta ${var}"; exit 1; fi
    continue # opcional vacío: no se pasa y rige el Default de la plantilla
  fi
  if [[ "${val}" == \<* ]]; then echo "${var} conserva un marcador"; exit 1; fi
  overrides+=("${p}=${val}")
done

# 3) Garantía: nunca se pasa un parámetro fuera de ALLOWED.
for o in "${overrides[@]:-}"; do
  [[ -n "${o}" ]] || continue
  key="${o%%=*}"
  contains "${key}" "${ALLOWED[*]}" || { echo "Parámetro no permitido: ${key}"; exit 1; }
done

if [[ "${DRY_RUN:-0}" == "1" ]]; then
  for o in "${overrides[@]:-}"; do [[ -n "${o}" ]] && echo "${o%%=*}"; done
  exit 0
fi

# 4) Segunda barrera: cada parámetro a pasar debe estar declarado en la plantilla.
declared="$(aws cloudformation validate-template --region "${AWS_REGION}" \
  --template-body "file://infra/templates/${TEMPLATE}.yaml" \
  --query 'Parameters[].ParameterKey' --output text)"
declared="$(echo "${declared}" | tr '\t' ' ')"
for o in "${overrides[@]:-}"; do
  [[ -n "${o}" ]] || continue
  key="${o%%=*}"
  contains "${key}" "${declared}" || { echo "La plantilla no declara ${key}"; exit 1; }
done

echo "Desplegando el stack ${STACK} en ${AWS_REGION}..."
if [[ ${#overrides[@]} -gt 0 ]]; then
  aws cloudformation deploy --region "${AWS_REGION}" \
    --stack-name "${STACK}" \
    --template-file "infra/templates/${TEMPLATE}.yaml" \
    --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset \
    --parameter-overrides "${overrides[@]}"
else
  aws cloudformation deploy --region "${AWS_REGION}" \
    --stack-name "${STACK}" \
    --template-file "infra/templates/${TEMPLATE}.yaml" \
    --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset
fi

# Salidas: solo en la terminal. La persona operadora las copia a mano (docs/03 y docs/12);
# no se escriben en archivos.
aws cloudformation describe-stacks --region "${AWS_REGION}" \
  --stack-name "${STACK}" --query 'Stacks[0].Outputs' --output table
