#!/usr/bin/env bash
# Verificación ejecutable del Firewall_Amplify de un entorno (Requirement 11.15):
#   - el Web ACL está asociado a la aplicación Amplify del entorno;
#   - están los tres grupos administrados y la Regla_Tasa;
#   - el modo de cada regla coincide con WafRuleActionMode de infra/parameters/<entorno>.json.
# Uso: infra/scripts/verify-waf.sh <test|production>
# Usa las credenciales de la persona operadora. Los identificadores se leen de las salidas del
# stack y nunca se imprimen. Reintenta con retroceso por la propagación de la asociación.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "${ROOT}"

ENV_NAME="${1:-}"
[[ "${ENV_NAME}" == "test" || "${ENV_NAME}" == "production" ]] || { echo "Uso: verify-waf.sh <test|production>"; exit 1; }
if [[ -f .env.local ]]; then set -a; . ./.env.local; set +a; fi
[[ -n "${AWS_REGION:-}" && "${AWS_REGION}" != \<* ]] || { echo "Falta AWS_REGION"; exit 1; }
command -v jq >/dev/null || { echo "Falta la herramienta jq"; exit 1; }

STACK="gh-amplify-poc-${ENV_NAME}-environment"
EXPECTED_MODE="$(jq -r '.WafRuleActionMode' "infra/parameters/${ENV_NAME}.json")"

output() {
  aws cloudformation describe-stacks --region "${AWS_REGION}" --stack-name "${STACK}" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}
WEB_ACL_ARN="$(output WebAclArn)"
APP_ID="$(output AmplifyAppId)"
PARTITION="$(echo "${WEB_ACL_ARN}" | cut -d: -f2)"
ACCOUNT="$(echo "${WEB_ACL_ARN}" | cut -d: -f5)"
APP_ARN="arn:${PARTITION}:amplify:${AWS_REGION}:${ACCOUNT}:apps/${APP_ID}"
ACL_NAME="$(echo "${WEB_ACL_ARN}" | awk -F/ '{print $(NF-1)}')"
ACL_ID="$(echo "${WEB_ACL_ARN}" | awk -F/ '{print $NF}')"

failed=0
check() { if [[ "$2" == "ok" ]]; then echo "OK    $1"; else echo "FALLA $1"; failed=1; fi; }

# 1) Asociación, con reintentos y retroceso exponencial.
associated="no"
delay=5
for attempt in 1 2 3 4 5; do
  current="$(aws wafv2 get-web-acl-for-resource --region us-east-1 --resource-arn "${APP_ARN}" \
    --query 'WebACL.ARN' --output text 2>/dev/null || true)"
  if [[ "${current}" == "${WEB_ACL_ARN}" ]]; then associated="ok"; break; fi
  [[ "${attempt}" -lt 5 ]] && { echo "Asociación aún no visible (intento ${attempt}); reintento en ${delay} s"; sleep "${delay}"; delay=$((delay * 2)); }
done
check "Web ACL asociado a la aplicación Amplify del entorno ${ENV_NAME}" "${associated}"

# 2) Reglas y modos.
acl="$(aws wafv2 get-web-acl --region us-east-1 --scope CLOUDFRONT --name "${ACL_NAME}" --id "${ACL_ID}" --output json)"
for group in AWSManagedRulesCommonRuleSet AWSManagedRulesKnownBadInputsRuleSet AWSManagedRulesAmazonIpReputationList; do
  present="$(echo "${acl}" | jq -r --arg g "${group}" '[.WebACL.Rules[] | select(.Statement.ManagedRuleGroupStatement.Name == $g)] | length')"
  [[ "${present}" == "1" ]] && check "Grupo administrado ${group} presente" ok || check "Grupo administrado ${group} presente" no
  mode="$(echo "${acl}" | jq -r --arg g "${group}" '.WebACL.Rules[] | select(.Statement.ManagedRuleGroupStatement.Name == $g) | (.OverrideAction | keys[0])')"
  want="$([[ "${EXPECTED_MODE}" == "BLOCK" ]] && echo None || echo Count)"
  [[ "${mode}" == "${want}" ]] && check "Modo de ${group} = ${EXPECTED_MODE}" ok || check "Modo de ${group} = ${EXPECTED_MODE}" no
done
rate="$(echo "${acl}" | jq -r '[.WebACL.Rules[] | select(.Statement.RateBasedStatement != null)] | length')"
[[ "${rate}" -ge 1 ]] && check "Regla_Tasa presente" ok || check "Regla_Tasa presente" no
rate_mode="$(echo "${acl}" | jq -r '.WebACL.Rules[] | select(.Statement.RateBasedStatement != null) | (.Action | keys[0])' | head -1)"
want_rate="$([[ "${EXPECTED_MODE}" == "BLOCK" ]] && echo Block || echo Count)"
[[ "${rate_mode}" == "${want_rate}" ]] && check "Modo de la Regla_Tasa = ${EXPECTED_MODE}" ok || check "Modo de la Regla_Tasa = ${EXPECTED_MODE}" no

# 2b) Regla geográfica: solo se permiten los países de WafAllowedCountries.
EXPECTED_COUNTRIES="$(jq -r '.WafAllowedCountries // empty' "infra/parameters/${ENV_NAME}.json" | tr ',' '\n' | sort | paste -sd, -)"
geo_rule="$(echo "${acl}" | jq -c '[.WebACL.Rules[] | select(.Statement.NotStatement.Statement.GeoMatchStatement != null)] | .[0] // empty')"
[[ -n "${geo_rule}" ]] && check "Regla geográfica presente" ok || check "Regla geográfica presente" no
if [[ -n "${geo_rule}" ]]; then
  actual_countries="$(echo "${geo_rule}" | jq -r '.Statement.NotStatement.Statement.GeoMatchStatement.CountryCodes | sort | join(",")')"
  [[ "${actual_countries}" == "${EXPECTED_COUNTRIES}" ]] && check "Países permitidos = ${EXPECTED_COUNTRIES}" ok || check "Países permitidos = ${EXPECTED_COUNTRIES}" no
  geo_mode="$(echo "${geo_rule}" | jq -r '.Action | keys[0]')"
  [[ "${geo_mode}" == "Block" ]] && check "Modo de la regla geográfica = BLOCK (siempre)" ok || check "Modo de la regla geográfica = BLOCK (siempre)" no
fi
# 3) Registro_WAF habilitado.
logging="$(aws wafv2 get-logging-configuration --region us-east-1 --resource-arn "${WEB_ACL_ARN}" \
  --query 'LoggingConfiguration.RedactedFields[].SingleHeader.Name' --output text 2>/dev/null || true)"
[[ "${logging}" == *authorization* && "${logging}" == *cookie* ]] && check "Registro_WAF con authorization y cookie redactadas" ok \
  || check "Registro_WAF con authorization y cookie redactadas" no

[[ "${failed}" -eq 0 ]] && { echo "Firewall del entorno ${ENV_NAME}: correcto"; exit 0; }
echo "Firewall del entorno ${ENV_NAME}: con errores"; exit 1
