# 03. Despliegue de la infraestructura

Se despliega una vez, desde el equipo del operador, con credenciales administrativas temporales. Después el pipeline solo despliega el sitio. Antes de empezar completa [02](02-requisitos-previos.md).

## Orden de despliegue

```mermaid
flowchart LR
    A["1. oidc"] --> B["2. cloudtrail"]
    B --> C["3. environment test"]
    C --> D["4. environment production"]
    D --> E["5. Copiar salidas a GitHub"]
```

| Paso | Comando | Stack |
|---|---|---|
| 1 | `infra/scripts/deploy-iac.sh oidc` | `gh-amplify-poc-oidc` |
| 2 | `infra/scripts/deploy-iac.sh cloudtrail` | `gh-amplify-poc-cloudtrail` |
| 3 | `infra/scripts/deploy-iac.sh environment test` | `gh-amplify-poc-test-environment` |
| 4 | `infra/scripts/deploy-iac.sh environment production` | `gh-amplify-poc-production-environment` |

### Paso 0. Crear `.env.local`

```bash
cp .env.example .env.local
```

Edita `.env.local` (Git lo ignora) y sustituye los marcadores:

| Variable | Qué poner | Obligatoria en |
|---|---|---|
| `AWS_REGION` | `us-east-1` | Todos |
| `GH_ORG`, `GH_REPO` | Organización y repositorio de GitHub | `environment` |
| `GH_REPOSITORY_OWNER_ID`, `GH_REPOSITORY_ID` | IDs numéricos del propietario y del repositorio (API de GitHub) | `environment` |
| `NOTIFICATION_EMAILS` | De 1 a 3 correos separados por comas | `environment` |
| `CLOUDTRAIL_LOG_GROUP_NAME` | Nombre del grupo de logs del trail (ver paso 2) | `environment` |
| `EXISTING_OIDC_PROVIDER_ARN` | Opcional. Vacía: se crea el proveedor | `oidc` |
| `CLOUDTRAIL_RETENTION_DAYS` | Opcional. Vacía: 365 días | `cloudtrail` |

Para ver los IDs numéricos sin imprimir nada más:

```bash
gh api repos/<GITHUB_ORG>/<GITHUB_REPO> --jq '.id, .owner.id'
```

El script rechaza valores que empiecen por `<` (marcadores sin sustituir) y solo pasa a cada plantilla los parámetros que esa plantilla declara. `DRY_RUN=1` imprime únicamente los **nombres** de los parámetros que se pasarían, sin llamar a AWS.

### Paso 1. Proveedor OIDC

```bash
infra/scripts/deploy-iac.sh oidc
```

IAM admite un solo proveedor por URL de emisor y cuenta. Si la cuenta ya tiene el de `token.actions.githubusercontent.com`, pon su ARN en `EXISTING_OIDC_PROVIDER_ARN` (`arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com`). En ese caso el stack no crea el proveedor.

### Paso 2. CloudTrail

```bash
infra/scripts/deploy-iac.sh cloudtrail
```

Crea un trail multirregión con validación de integridad, un bucket S3 cifrado y un grupo de CloudWatch Logs. `CloudTrailRetentionDays` (variable `CLOUDTRAIL_RETENTION_DAYS`) es opcional y vale 365 por defecto.

Copia la salida `CloudTrailLogGroupName` de la tabla que imprime el script a `CLOUDTRAIL_LOG_GROUP_NAME` en `.env.local`. **Hazlo antes del paso 3.**

Omite este paso solo si ya tienes un trail. En ese caso usa el nombre de su grupo de logs en `CLOUDTRAIL_LOG_GROUP_NAME`. Ese grupo debe estar en la misma región que el stack `environment` y cubrir los eventos de STS y de Amplify.

> **Si despliegas `environment` antes de tener el grupo de logs**, la creación de los filtros de métrica falla y CloudFormation revierte el stack. Despliega `cloudtrail`, copia el nombre y repite el paso.

### Pasos 3 y 4. Entornos

```bash
infra/scripts/deploy-iac.sh environment test
infra/scripts/deploy-iac.sh environment production
```

Cada ejecución crea la app y la rama `main` de Amplify, el rol de despliegue, el firewall con su registro, el tópico SNS y tres alarmas. Los valores no identificadores (modo del firewall, umbrales, retención) salen de `infra/parameters/<ENTORNO>.json`:

| Parámetro | `test` | `production` |
|---|---|---|
| `WafRuleActionMode` | `COUNT` | `BLOCK` |
| `WafAllowedCountries` | `CO,US` | `CO,US` |
| `WafRateLimitThreshold` | 2000 | 1000 |
| `WafRateLimitWindowSeconds` | 300 | 300 |
| `WafLogRetentionDays` | 30 | 90 |
| `BlockedRequestsAlarmThreshold` | 100 | 50 |
| `RoleAnomalyAlarmThreshold` | 5 | 3 |
| `RoleAnomalyAlarmPeriodSeconds` | 300 | 300 |

Parámetros opcionales de `environment.yaml` que no están en esos archivos:

- `WafExcludedRules`: hasta 3 reglas de `AWSManagedRulesCommonRuleSet` que pasan a contar en lugar de bloquear. Cada exclusión se justifica por escrito (ver [06](06-waf-seguridad.md)).
- `WafRateLimitWindowSeconds`: acepta 60, 120, 300 (por defecto) o 600.
- `MaxSessionDurationSeconds`: solo admite 3600, el mínimo que permite IAM.
- `NotificationEmails`: hasta 3 correos separados por comas.

Tras el despliegue, confirma la suscripción: cada dirección recibe un correo de AWS y debe aceptarlo. Hasta entonces SNS no entrega alarmas.

### Paso 5. Copiar las salidas a GitHub

Las salidas solo se imprimen en la terminal. Cópialas a mano a cada Environment.

| Salida del stack | Destino en GitHub |
|---|---|
| `DeployRoleArn` | Secret `AWS_ROLE_ARN` |
| `AmplifyAppId` | Secret `AMPLIFY_APP_ID` |
| `AmplifyBranchName` | Variable `AMPLIFY_BRANCH_NAME` |
| (la región que usaste) | Variable `AWS_REGION` |

Con la interfaz: Settings > Environments > `<ENTORNO>` > Environment secrets / Environment variables.

Con `gh`, la entrada es interactiva. El valor no pasa como argumento ni queda en el historial del shell:

```bash
gh secret set AWS_ROLE_ARN --env test --repo <GITHUB_ORG>/<GITHUB_REPO>
gh secret set AMPLIFY_APP_ID --env test --repo <GITHUB_ORG>/<GITHUB_REPO>
```

Repite con `--env production` y los valores del stack de producción.

## Scripts de apoyo

| Script | Qué hace |
|---|---|
| `infra/scripts/validate.sh` | `cfn-lint`, `validate-template` (si hay credenciales), `cfn-guard` (sin comodines y sin cuenta literal) y la Verificación de higiene. Informa archivo, línea y tipo, nunca valores |
| `infra/scripts/verify-waf.sh <test\|production>` | Comprueba que el Web ACL está asociado a la app, que están los tres grupos administrados y la regla de tasa, que el modo coincide con `infra/parameters/<ENTORNO>.json` y que el registro redacta `authorization` y `cookie`. Reintenta con retroceso por la propagación de la asociación |

Ejecuta ambos tras cada cambio de infraestructura:

```bash
infra/scripts/validate.sh
infra/scripts/verify-waf.sh test
infra/scripts/verify-waf.sh production
```

## Región

Todo se despliega en **`us-east-1`**. El Web ACL de ámbito `CLOUDFRONT` que protege Amplify solo puede crearse ahí. `environment.yaml` incluye la regla `SoloUsEast1`: si despliegas en otra región, CloudFormation detiene el despliegue con un mensaje claro. No cambies de región sin rediseñar el firewall en una plantilla aparte.

## Costos

Los importes cambian. Consulta siempre las páginas oficiales y usa la calculadora de precios de AWS.

| Componente | Cómo se cobra | Referencia |
|---|---|---|
| Asociación de WAF con una app de Amplify | **15 USD/mes por app asociada**. El proyecto tiene 2 apps (test y production) | [Precios de WAF en Amplify](https://docs.aws.amazon.com/amplify/hosting/userguide/waf-pricing.html) |
| AWS WAF (uso) | Según uso: Web ACL, reglas, grupos administrados y solicitudes inspeccionadas | [Precios de AWS WAF](https://aws.amazon.com/waf/pricing/) |
| Amplify Hosting | Según uso: almacenamiento y transferencia | [Precios de Amplify](https://aws.amazon.com/amplify/pricing/) |
| CloudTrail | Según uso. El trail de eventos de administración tiene una copia gratuita; ver la página para trails adicionales y entrega a CloudWatch Logs | [Precios de CloudTrail](https://aws.amazon.com/cloudtrail/pricing/) |
| CloudWatch (alarmas, métricas, logs) | Según uso: alarmas, ingesta y almacenamiento de logs | [Precios de CloudWatch](https://aws.amazon.com/cloudwatch/pricing/) |
| SNS | Según uso: notificaciones por correo | [Precios de SNS](https://aws.amazon.com/sns/pricing/) |
| S3 (bucket del trail) | Según uso: almacenamiento | [Precios de S3](https://aws.amazon.com/s3/pricing/) |
| IAM, proveedor OIDC, CloudFormation | Sin costo adicional para estos recursos | |
| GitHub Actions | Gratis en repositorios públicos con runners alojados por GitHub | [Precios de GitHub](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions) |

El costo fijo más claro son los 15 USD/mes por app asociada. Para evitar cargos al terminar, sigue [11](11-limpieza-recursos.md).
