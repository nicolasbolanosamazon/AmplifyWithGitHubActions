#!/usr/bin/env bash
# Valida el Codigo_Infraestructura:
#   1) cfn-lint sobre cada plantilla.
#   2) aws cloudformation validate-template (solo si hay credenciales y AWS_REGION).
#   3) cfn-guard: sin comodines en los roles y sin identificadores de cuenta escritos.
#   4) Verificacion_Higiene de los archivos versionados (IDs de cuenta, ARN con cuenta, correos).
# Herramientas: CFN_LINT y CFN_GUARD permiten indicar la ruta de cada binario.
# Nunca usar "set -x". La salida informa archivo, línea y tipo; nunca valores.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "${ROOT}"

CFN_LINT="${CFN_LINT:-cfn-lint}"
CFN_GUARD="${CFN_GUARD:-cfn-guard}"
TEMPLATES=(infra/templates/oidc-provider.yaml infra/templates/cloudtrail.yaml infra/templates/environment.yaml infra/templates/firewall.yaml)
RULES=(infra/guard/no-wildcards.guard infra/guard/no-literal-account.guard)
failed=0

echo "== cfn-lint"
if command -v "${CFN_LINT}" >/dev/null; then
  # Se valida contra us-east-1, la región del firewall propio y la región por defecto de la PoC.
  "${CFN_LINT}" --regions us-east-1 -- "${TEMPLATES[@]}" || failed=1
else
  echo "Falta cfn-lint (pip install cfn-lint)"; failed=1
fi

echo "== aws cloudformation validate-template"
if [[ -n "${AWS_REGION:-}" && "${AWS_REGION}" != \<* ]] && aws sts get-caller-identity >/dev/null 2>&1; then
  for t in "${TEMPLATES[@]}"; do
    if aws cloudformation validate-template --region "${AWS_REGION}" --template-body "file://${t}" >/dev/null; then
      echo "OK    ${t}"
    else
      echo "FALLA ${t}"; failed=1
    fi
  done
else
  echo "Omitido: sin credenciales de AWS o sin AWS_REGION"
fi

echo "== cfn-guard"
if command -v "${CFN_GUARD}" >/dev/null; then
  for r in "${RULES[@]}"; do
    for t in "${TEMPLATES[@]}"; do
      if "${CFN_GUARD}" validate --rules "${r}" --data "${t}" --show-summary fail >/dev/null; then
        echo "OK    $(basename "${r}") ${t}"
      else
        echo "FALLA $(basename "${r}") ${t}"; failed=1
      fi
    done
  done
else
  echo "Falta cfn-guard (https://github.com/aws-cloudformation/cloudformation-guard)"; failed=1
fi

echo "== Verificacion_Higiene"
node scripts/repo-hygiene.mjs --tracked || failed=1

if [[ "${failed}" -ne 0 ]]; then
  echo "Validación con errores"; exit 1
fi
echo "Validación correcta"
