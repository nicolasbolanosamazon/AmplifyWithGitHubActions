# 03. Despliegue de la infraestructura

Se despliega una vez, desde el equipo de la persona operadora, con credenciales administrativas temporales. Después el pipeline solo despliega el sitio. Antes de empezar completa [02](02-requisitos-previos.md).

Si vienes de la versión anterior (Amplify Hosting), lee primero [Migración desde la versión anterior](#migración-desde-la-versión-anterior-amplify-hosting).

## Orden de despliegue

```mermaid
flowchart LR
    A["1. oidc"] --> B["2. cloudtrail"]
    B --> C["3. aws amplifygen3 create"]
    C --> D["4. environment preview"]
    D --> E["5. environment production"]
    E --> F["6. Copiar salidas a GitHub"]
    E -.-> G["Opcional: firewall propio"]
```

| Paso | Comando | Qué crea |
|---|---|---|
| 1 | `infra/scripts/deploy-iac.sh oidc` | Stack `gh-amplify-poc-oidc` |
| 2 | `infra/scripts/deploy-iac.sh cloudtrail` | Stack `gh-amplify-poc-cloudtrail` |
| 3 | `aws amplifygen3 create --name tienda-ficticia-poc` | La app, sus roles IAM y los entornos `preview` y `production` |
| 4 | `infra/scripts/deploy-iac.sh environment preview` | Stack `gh-amplify-poc-preview-environment` |
| 5 | `infra/scripts/deploy-iac.sh environment production` | Stack `gh-amplify-poc-production-environment` |
| 6 (opcional) | `NOTIFICATION_TOPIC_ARN=<ARN_DEL_TOPICO> infra/scripts/deploy-iac.sh firewall` y `aws amplifygen3 app edit` | Stack `gh-amplify-poc-firewall` |

Los pasos 4 y 5 van **después** del 3 porque los roles hacen referencia a la app por nombre (`tienda-ficticia-poc`). Sin la app, el pipeline no tiene dónde desplegar.

### Paso 0. Crear `.env.local`

```bash
cp .env.example .env.local
```

Edita `.env.local` (Git lo ignora) y sustituye los marcadores:

| Variable | Qué poner | Obligatoria en |
|---|---|---|
| `AWS_REGION` | Región de la app y de los stacks. Debe ofrecer SSR de Amplify Gen 3 (por ejemplo `us-east-1`) | Todos |
| `GH_ORG`, `GH_REPO` | Organización y repositorio de GitHub | `environment` |
| `GH_REPOSITORY_OWNER_ID`, `GH_REPOSITORY_ID` | IDs numéricos del propietario y del repositorio (API de GitHub) | `environment` |
| `NOTIFICATION_EMAILS` | De 1 a 3 correos separados por comas | `environment` |
| `CLOUDTRAIL_LOG_GROUP_NAME` | Nombre del grupo de logs del trail (ver paso 2) | `environment` |
| `EXISTING_OIDC_PROVIDER_ARN` | Opcional. Vacía: se crea el proveedor | `oidc` |
| `CLOUDTRAIL_RETENTION_DAYS` | Opcional. Vacía: 365 días | `cloudtrail` |
| `NOTIFICATION_TOPIC_ARN` | Opcional. Salida `NotificationTopicArn` del stack de `production` (debe estar en `us-east-1`) | `firewall` |

Para ver los IDs numéricos sin imprimir nada más:

```bash
gh api repos/<GITHUB_ORG>/<GITHUB_REPO> --jq '.id, .owner.id'
```

El script rechaza valores que empiecen por `<` (marcadores sin sustituir) y solo pasa a cada plantilla los parámetros que esa plantilla declara. Una variable ya definida en el shell tiene prioridad sobre `.env.local`. `DRY_RUN=1` imprime únicamente los **nombres** de los parámetros que se pasarían, sin llamar a AWS.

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

Copia la salida `CloudTrailLogGroupName` de la tabla que imprime el script a `CLOUDTRAIL_LOG_GROUP_NAME` en `.env.local`. **Hazlo antes del paso 4.**

Omite este paso solo si ya tienes un trail. En ese caso usa el nombre de su grupo de logs en `CLOUDTRAIL_LOG_GROUP_NAME`. Ese grupo debe estar en la misma región que los stacks `environment` y cubrir los eventos de STS y de Amplify.

> **Si despliegas `environment` antes de tener el grupo de logs**, la creación de los filtros de métrica falla y CloudFormation revierte el stack. Despliega `cloudtrail`, copia el nombre y repite el paso.

### Paso 3. Crear la app de Amplify Gen 3

Con las credenciales de la persona operadora (con la política `AmplifyGen3ServiceAccess`, ver [02](02-requisitos-previos.md)):

```bash
aws amplifygen3 create --name tienda-ficticia-poc --region <AWS_REGION>
```

Este comando crea la app, sus roles IAM de servicio y los entornos `preview` y `production`. Amplify Gen 3 no tiene recursos de CloudFormation, por eso este paso no se automatiza con una plantilla. El repositorio ya trae `amplify.jsonc` versionado:

```jsonc
{
  "name": "tienda-ficticia-poc",
  "deploy": { "install": "npm ci", "build": "npm run build", "output_directory": ".amplify" },
  "env": { "production": {}, "preview": {} }
}
```

No tiene bloque `backend`: el sitio no tiene base de datos ni inicio de sesión. El nombre de la app debe coincidir con `AmplifyAppName` en `infra/parameters/*.json` y con la Variable `AMPLIFY_APP_NAME` de GitHub.

### Pasos 4 y 5. Entornos

```bash
infra/scripts/deploy-iac.sh environment preview
infra/scripts/deploy-iac.sh environment production
```

Cada ejecución crea el rol de despliegue `gh-poc-deploy-<ENTORNO>`, el tópico SNS y dos alarmas (`gh-amplify-poc-<ENTORNO>-denied-role-actions` y `-unexpected-session-name`). Los valores no identificadores salen de `infra/parameters/<ENTORNO>.json`:

| Parámetro | `preview` | `production` |
|---|---|---|
| `AmplifyAppName` | `tienda-ficticia-poc` | `tienda-ficticia-poc` |
| `GitHubEnvironmentName` | `preview` | `production` |
| `RoleAnomalyAlarmThreshold` | 5 | 3 |
| `RoleAnomalyAlarmPeriodSeconds` | 300 | 300 |

Parámetros fijos de `environment.yaml`:

- `MaxSessionDurationSeconds`: solo admite 3600, el mínimo que permite IAM.
- `GitHubProtectedRef`: `refs/heads/main`. En `production` entra en la política de confianza; en `preview` no ([05](05-oidc-iam.md)).
- `NotificationEmails`: hasta 3 correos separados por comas.

Tras el despliegue, confirma la suscripción: cada dirección recibe un correo de AWS y debe aceptarlo. Hasta entonces SNS no entrega alarmas.

### Paso 6. Copiar las salidas a GitHub

Las salidas solo se imprimen en la terminal. Cópialas a mano a cada Environment.

| Salida del stack | Destino en GitHub |
|---|---|
| `DeployRoleArn` | Secret `AWS_ROLE_ARN` |
| (la región que usaste) | Variable `AWS_REGION` |
| (el nombre de la app) | Variable `AMPLIFY_APP_NAME`, valor `tienda-ficticia-poc` |

Con la interfaz: Settings > Environments > `<ENTORNO>` > Environment secrets / Environment variables.

Con `gh`, la entrada es interactiva. El valor no pasa como argumento ni queda en el historial del shell:

```bash
gh secret set AWS_ROLE_ARN --env preview --repo <GITHUB_ORG>/<GITHUB_REPO>
gh variable set AMPLIFY_APP_NAME --env preview --repo <GITHUB_ORG>/<GITHUB_REPO> --body tienda-ficticia-poc
```

Repite con `--env production` y los valores del stack de producción.

### Paso opcional. Firewall propio

El firewall administrado de Amplify ya protege la app sin costo ([06](06-waf-seguridad.md)). Despliega el firewall propio solo si necesitas la lista de países permitidos o el límite de tasa por IP, y tienes el plan Pro de Amplify o superior:

```bash
NOTIFICATION_TOPIC_ARN=<ARN_DEL_TOPICO> infra/scripts/deploy-iac.sh firewall
aws amplifygen3 app edit --app tienda-ficticia-poc --firewall-web-acl <WEB_ACL_ARN> --region <AWS_REGION>
```

- `deploy-iac.sh firewall` siempre usa `us-east-1`, porque el Web ACL es de ámbito `CLOUDFRONT`.
- `<ARN_DEL_TOPICO>` es la salida `NotificationTopicArn` del stack de `production`, que debe estar en `us-east-1`.
- `<WEB_ACL_ARN>` es la salida `WebAclArn` del stack `gh-amplify-poc-firewall`.
- Hay **un** Web ACL por app y aplica a **todos** sus entornos.
- Arranca en modo `COUNT` (`WafRuleActionMode`). Cámbialo a `BLOCK` en `infra/parameters/firewall.json` tras revisar el registro.

## Migración desde la versión anterior (Amplify Hosting)

La versión anterior creaba, por entorno, una app de Amplify Hosting y un firewall propio dentro de CloudFormation. Gen 3 no usa esos recursos. Pasos, en este orden:

1. **Borra los stacks viejos** `gh-amplify-poc-test-environment` y `gh-amplify-poc-production-environment`. Contenían apps de Amplify Hosting, ramas, Web ACL de WAF, registros del firewall, alarmas y los roles `gh-poc-deploy-test` y `gh-poc-deploy-production`. Si el borrado falla, revisa los eventos del stack. Se pierden los sitios desplegados en esas apps: la URL `amplifyapp.com` anterior deja de existir.
2. **Renombra el GitHub Environment `test` a `preview`** (Settings > Environments > test, si tu GitHub ofrece renombrar) y quita su restricción de ramas (ver [02](02-requisitos-previos.md)). Si prefieres crear uno nuevo, borra `test` después.
3. **Elimina** los Secrets `AMPLIFY_APP_ID` y la Variable `AMPLIFY_BRANCH_NAME` de ambos Environments. Ya no se usan.
4. Ejecuta el [orden de despliegue](#orden-de-despliegue) desde el paso 3 (`aws amplifygen3 create`).
5. Actualiza `AWS_ROLE_ARN` con el rol nuevo de cada Environment y añade la Variable `AMPLIFY_APP_NAME`. Los roles nuevos se llaman `gh-poc-deploy-preview` y `gh-poc-deploy-production`.
6. Los stacks `oidc` y `cloudtrail` **no cambian**: déjalos como están.
7. Lanza `ci.yml` con `workflow_dispatch` sobre `main` y aprueba `production`.

Las alarmas del trail se llaman igual por entorno (`gh-amplify-poc-<ENTORNO>-denied-role-actions`), ahora con filtro `eventSource = "amplify*"`. Las de solicitudes bloqueadas del WAF por entorno desaparecen.

## Scripts de apoyo

| Script | Qué hace |
|---|---|
| `infra/scripts/validate.sh` | `cfn-lint`, `validate-template` (si hay credenciales), `cfn-guard` (sin comodines y sin cuenta literal) y la Verificación de higiene. Informa archivo, línea y tipo, nunca valores |

`cfn-lint` aún no conoce el prefijo `amplifygen3`: `environment.yaml` ignora la regla `W3037` en su `Metadata`. Ejecuta `validate.sh` tras cada cambio de infraestructura:

```bash
infra/scripts/validate.sh
```

La comprobación del firewall la hizo antes `verify-waf.sh`, que **se eliminó**. Ahora se revisa a mano (ver [06](06-waf-seguridad.md)).

## Región

La app de Amplify Gen 3 puede estar en cualquier región con SSR: us-east-1, us-east-2, us-west-2, ap-south-1, ap-southeast-2, ap-northeast-1, eu-west-1, eu-west-2 o eu-north-1. Los stacks `oidc`, `cloudtrail` y `environment` van en la misma región (`AWS_REGION`). Solo `firewall.yaml` va en `us-east-1`; su regla `SoloUsEast1` detiene el despliegue en otra región.

## Costos

Los importes cambian y no se copian aquí. Consulta siempre las páginas oficiales y la calculadora de precios de AWS.

| Componente | Cómo se cobra | Referencia |
|---|---|---|
| Amplify Gen 3 | Planes Basic (gratis), Pro y Pro Plus, con límites de gasto. El plan gratuito ya permite exactamente 2 entornos (`preview` y `production`) | [Pricing and spend limits](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html) |
| Firewall administrado de Amplify | Incluido, sin costo | [06](06-waf-seguridad.md) |
| Firewall propio (opcional) | Exige el plan Pro o superior, más el uso de AWS WAF | [Pricing and spend limits](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html), [Precios de AWS WAF](https://aws.amazon.com/waf/pricing/) |
| CloudTrail | Según uso. El trail de eventos de administración tiene una copia gratuita; ver la página para trails adicionales y entrega a CloudWatch Logs | [Precios de CloudTrail](https://aws.amazon.com/cloudtrail/pricing/) |
| CloudWatch (alarmas, métricas, logs) | Según uso: alarmas, ingesta y almacenamiento de logs | [Precios de CloudWatch](https://aws.amazon.com/cloudwatch/pricing/) |
| SNS | Según uso: notificaciones por correo | [Precios de SNS](https://aws.amazon.com/sns/pricing/) |
| S3 (bucket del trail) | Según uso: almacenamiento | [Precios de S3](https://aws.amazon.com/s3/pricing/) |
| IAM, proveedor OIDC, CloudFormation | Sin costo adicional para estos recursos | |
| GitHub Actions | Gratis en repositorios públicos con runners alojados por GitHub | [Precios de GitHub](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions) |

Para evitar cargos al terminar, sigue [11](11-limpieza-recursos.md). El orden inverso es: quitar el firewall propio (`aws amplifygen3 app edit --app tienda-ficticia-poc --firewall-web-acl ""` y borrar su stack), borrar los stacks `production` y `preview`, `aws amplifygen3 app delete --app tienda-ficticia-poc --yes` (irreversible), vaciar el bucket versionado y borrar `cloudtrail`, y por último `oidc`.
