# 14. Migración al repositorio del cliente

Esta guía explica cómo reutilizar las plantillas y los workflows de este piloto (AWS Amplify Gen 3 con GitHub Actions) en el repositorio de un cliente.

> **⚠️ Advertencia: planes de GitHub para repositorios privados.**
> Este piloto es público, y por eso todas sus protecciones de GitHub funcionan sin costo de plan. Si el repositorio del cliente es **privado**, cambia lo siguiente:
>
> - **GitHub Environments con revisores requeridos, y los rulesets de rama**, requieren **GitHub Pro, Team o Enterprise**. Sin ellos no puedes exigir aprobación para `production` ni limitar el despliegue a `main`.
> - **CodeQL, secret scanning, push protection y dependency review** requieren **GitHub Advanced Security**, que ahora se contrata como dos productos: **GitHub Code Security** y **GitHub Secret Protection**.
> - **Dependabot** (alerts, security updates y version updates) está disponible en repositorios públicos y privados, en cualquier plan.
>
> Antes de migrar, confirma el plan y las licencias con el cliente. Los precios y las condiciones cambian: revisa la [documentación de planes de GitHub](https://docs.github.com/en/get-started/learning-about-github/githubs-plans) y la de [GitHub Advanced Security](https://docs.github.com/en/get-started/learning-about-github/about-github-advanced-security).

## Qué se pierde sin cada función y qué hacer

| Función | Sin ella | Alternativa |
|---|---|---|
| Environments con revisores y deployment branches | No hay aprobación humana antes de `production`. La Politica_Confianza del rol sigue exigiendo `sub` con `environment`, que depende de los Environments | Contratar un plan que los incluya. El diseño actual los necesita. Cambiar el modelo de confianza queda fuera de este piloto |
| Rulesets de la rama `main` | Cualquiera con permiso de escritura puede hacer push directo | Plan Pro, Team o Enterprise. Mientras tanto, restringe quién tiene escritura y revisa a mano |
| CodeQL | No hay análisis estático de código | `npm audit` (ya es un job de `ci.yml`) y revisión de código. Puedes usar otra herramienta de análisis estático como job, con la acción fijada por SHA |
| Secret scanning y push protection | GitHub no avisa de un secreto en un commit | Un escáner de secretos como job de CI (por ejemplo `gitleaks`, con la acción fijada por SHA). `node scripts/repo-hygiene.mjs --tracked` ya cubre los cinco tipos de Identificador_Sensible de este proyecto, pero no sustituye a un escáner general |
| Dependency review | No se revisan las dependencias nuevas de un pull request | `npm audit --audit-level=high` en cada pull request y Dependabot |

Si adoptas una alternativa, cambia el job correspondiente de `ci.yml` y ajusta las condiciones del job `security-gate`. En `ci.yml`, `security-gate` necesita que `npm-audit` y `codeql` terminen en `success`. Si no hay CodeQL, el job fallará hasta que lo quites de `needs` y de la condición `if`. Haz ese cambio en un pull request y revísalo con [04-pipeline-github-actions.md](04-pipeline-github-actions.md).

## Qué se reutiliza tal cual

- `infra/templates/oidc-provider.yaml`, `cloudtrail.yaml`, `environment.yaml` y, si lo necesitas, `firewall.yaml`. No contienen ID de cuenta, organización ni repositorio. Todo llega por parámetros y pseudo parámetros (`AWS::AccountId`, `AWS::Partition`, `AWS::Region`).
- `infra/scripts/deploy-iac.sh` y `validate.sh`.
- `.github/workflows/ci.yml` y `deploy.yml`. Usan `secrets.*` y `vars.*` del Environment y no tienen literales de cuenta.
- `scripts/`, incluida la Verificacion_Higiene, y `next.config.mjs` con las cabeceras de seguridad.

## Qué depende del tipo de sitio del cliente

Este piloto es un sitio Next.js (Pages Router, `next build --webpack`) con el adaptador nativo de Amplify (`adapterPath` en `next.config.mjs`). Amplify Gen 3 despliega la salida de `.amplify/`. Antes de migrar, confirma qué usa el cliente:

- **Next.js compatible:** copia `next.config.mjs` y su `headers()`. Las cabeceras de seguridad se definen ahí y Amplify las aplica en el borde, también a los archivos estáticos. Si el cliente usa App Router o Turbopack, la CSP `script-src 'self'` puede bloquear los scripts en línea que generan. Ajústala y valida con `scripts/check-inline-scripts.mjs`.
- **Otro framework:** define las cabeceras como indica la guía [Set response headers](https://docs.aws.amazon.com/amplify/latest/userguide/custom-headers.html). Esa guía es la fuente de verdad para cada framework. Revisa también cuál es el directorio de salida y actualiza `deploy.build` y `deploy.output_directory` en `amplify.jsonc`.
- **Sitio estático sin framework compatible:** en Amplify Gen 3 las cabeceras solo se definen en el framework (no hay `customHttp.yml` ni cabeceras en `amplify.jsonc`). Un sitio estático sin framework compatible **no puede tener cabeceras de seguridad**. Si el cliente las exige, hay que migrarlo a un framework compatible, como se hizo con este piloto.

También cambia la región: la app puede vivir en cualquier región con soporte SSR de Gen 3 (us-east-1, us-east-2, us-west-2, ap-south-1, ap-southeast-2, ap-northeast-1, eu-west-1, eu-west-2 y eu-north-1). Solo `firewall.yaml` exige `us-east-1`.

## Pasos de migración

### 1. Copia el contenido al repositorio del cliente

Copia el contenido del piloto, sin la carpeta `.git`, al repositorio del cliente. No traigas `.env.local` ni salidas de stacks. Revisa antes que no haya archivos de tu equipo.

### 2. Cambia el nombre de la app

El nombre `tienda-ficticia-poc` forma parte de la URL pública (`https://<nombre>.amplify.app`). Cámbialo por el nombre del cliente en cuatro lugares, siempre con el mismo valor:

- `amplify.jsonc`: campo `name`.
- `infra/parameters/preview.json`, `production.json` y `firewall.json`: campo `AmplifyAppName`.
- La Variable `AMPLIFY_APP_NAME` de cada GitHub Environment (paso 7).
- El comando `aws amplifygen3 create --name <NOMBRE_APP>` del paso 6.

El nombre admite minúsculas, dígitos, punto, guion y guion bajo, hasta 40 caracteres (lo valida `scripts/amplify-deploy.mjs`). Busca el nombre anterior con `grep -rn "tienda-ficticia-poc" .` para no dejar referencias en los documentos.

### 3. Cambia los propietarios de código

Abre `.github/CODEOWNERS`. Las entradas actuales apuntan a una cuenta personal del piloto. Sustitúyelos por los equipos responsables del cliente:

```text
*            @<GITHUB_ORG>/<EQUIPO_PLATAFORMA>
/.github/    @<GITHUB_ORG>/<EQUIPO_SEGURIDAD>
/infra/      @<GITHUB_ORG>/<EQUIPO_PLATAFORMA>
/scripts/    @<GITHUB_ORG>/<EQUIPO_PLATAFORMA>
```

Los equipos deben existir en la organización y tener acceso de escritura al repositorio. Si un propietario no tiene acceso, el ruleset que exige la revisión de Code Owners deja los pull requests sin poder aprobarse.

### 4. Obtén los IDs de GitHub del repositorio nuevo

La Politica_Confianza exige `repository_owner_id` y `repository_id`. Son números del repositorio nuevo, distintos de los del piloto:

```bash
gh api repos/<GITHUB_ORG>/<GITHUB_REPO> --jq '.owner.id'
gh api repos/<GITHUB_ORG>/<GITHUB_REPO> --jq '.id'
```

Los valores van a `.env.local`. No los escribas en archivos versionados.

### 5. Prepara `.env.local`

```bash
cp .env.example .env.local
```

Completa:

| Variable | Valor |
|---|---|
| `AWS_REGION` | La región de la app de Amplify, una de las que admiten SSR de Gen 3 |
| `GH_ORG` | La organización del cliente (`<GITHUB_ORG>`) |
| `GH_REPO` | El repositorio del cliente (`<GITHUB_REPO>`) |
| `GH_REPOSITORY_OWNER_ID` | El `owner.id` del paso anterior |
| `GH_REPOSITORY_ID` | El `id` del paso anterior |
| `NOTIFICATION_EMAILS` | Correos separados por coma, hasta tres |
| `EXISTING_OIDC_PROVIDER_ARN` | Vacío si la cuenta no tiene el proveedor de GitHub. Si ya existe, su ARN |
| `CLOUDTRAIL_RETENTION_DAYS` | Opcional. Vacío usa 365 días |
| `CLOUDTRAIL_LOG_GROUP_NAME` | Se completa después de desplegar `cloudtrail` (paso 7) |
| `NOTIFICATION_TOPIC_ARN` | Vacío. Solo si despliegas el firewall propio |

La cuenta del cliente puede ya tener un proveedor OIDC para `token.actions.githubusercontent.com`. IAM admite uno solo por emisor y cuenta. Revisa **IAM > Identity providers** antes de desplegar.

### 6. Ajusta los parámetros no identificadores por entorno

Revisa `infra/parameters/preview.json` y `production.json`: duración máxima de la sesión, umbrales y periodos de las alarmas y etiquetas. Si usarás el firewall propio, revisa también `firewall.json`: modo de las reglas (`COUNT` o `BLOCK`), países permitidos, umbral y ventana de la Regla_Tasa y retención de logs. Son valores no identificadores y pueden versionarse. Pasa el firewall a `BLOCK` solo después de revisar las solicitudes contadas (ver [06-waf-seguridad.md](06-waf-seguridad.md)).

Los nombres de los stacks (`gh-amplify-poc-oidc`, `gh-amplify-poc-cloudtrail`, `gh-amplify-poc-preview-environment`, `gh-amplify-poc-production-environment` y `gh-amplify-poc-firewall`), el trail `gh-amplify-poc-trail`, los roles `gh-poc-deploy-<entorno>` y el namespace `GhAmplifyPoc/<entorno>` están fijos en las plantillas y en `deploy-iac.sh`. Si el cliente exige otra convención de nombres, cámbialos en los dos lugares y revisa con `infra/scripts/validate.sh`.

### 7. Despliega en el orden de siempre

Con credenciales administrativas temporales de la persona operadora en la cuenta del cliente:

```bash
infra/scripts/deploy-iac.sh oidc
infra/scripts/deploy-iac.sh cloudtrail
# copia la salida CloudTrailLogGroupName a CLOUDTRAIL_LOG_GROUP_NAME en .env.local
aws amplifygen3 create --name <NOMBRE_APP> --region <AWS_REGION>
infra/scripts/deploy-iac.sh environment preview
infra/scripts/deploy-iac.sh environment production
# opcional, plan Pro de Amplify o superior; NOTIFICATION_TOPIC_ARN sale del stack de production
infra/scripts/deploy-iac.sh firewall
aws amplifygen3 app edit --app <NOMBRE_APP> --firewall-web-acl <WEB_ACL_ARN>
```

`aws amplifygen3 create` necesita las credenciales de la persona operadora con la política `AmplifyGen3ServiceAccess` de la [guía oficial](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html). Crea la app, sus roles IAM y los entornos `preview` y `production`. Debe ejecutarse antes de `environment`, porque los roles de despliegue apuntan a los entornos de la app.

Si la cuenta ya tiene un trail que cubre los eventos de STS y Amplify, omite `cloudtrail` y usa el nombre del grupo de logs de ese trail. Debe estar en la misma región. Los detalles están en [03-despliegue-infraestructura.md](03-despliegue-infraestructura.md).

### 8. Configura GitHub en el repositorio del cliente

Sigue [02-requisitos-previos.md](02-requisitos-previos.md):

1. **Settings > Rules > Rulesets**: ruleset de `main` (pull request con revisión de Code Owners, verificaciones de `ci.yml`, sin push directo, sin force push, sin eliminación).
2. **Settings > Environments**: `preview` y `production` (los mismos nombres que los entornos de Amplify). En `production`: revisores requeridos, "Prevent self-review" y deployment branches limitado a `main`. En `preview` no limites las ramas a `main`: los pull requests del mismo repositorio también despliegan ahí.
3. En cada Environment, carga el Secret `AWS_ROLE_ARN` (salida `DeployRoleArn` del stack de ese entorno) y las Variables `AWS_REGION` y `AMPLIFY_APP_NAME` (ver [12-valores-y-datos-sensibles.md](12-valores-y-datos-sensibles.md)).
4. **Settings > Actions > General**: permisos de `GITHUB_TOKEN` de solo lectura y aprobación para workflows de colaboradores externos.
5. **Settings > Code security**: las funciones que permita el plan (ver la advertencia).
6. Dependabot: `.github/dependabot.yml` se copia con el repositorio. Habilita Dependabot alerts y security updates.

### 9. Verifica

1. `npm run hygiene` y `node scripts/repo-hygiene.mjs --history` sin hallazgos en la copia nueva.
2. Un pull request con un cambio mínimo: todas las verificaciones en verde.
3. Merge a `main`: `deploy-preview` en verde y `deploy-prod` en espera de aprobación.
4. Las pruebas de [10-pruebas-negativas-y-evidencias.md](10-pruebas-negativas-y-evidencias.md). La lista de acciones IAM que usa la CLI se valida en la primera ejecución real: revisa CloudTrail si falla con `AccessDenied`.
5. Si el repositorio va a ser público: la lista de [13-lista-previa-publicacion.md](13-lista-previa-publicacion.md).

## Después de migrar

- El piloto y el repositorio del cliente son independientes. Los roles del piloto solo confían en el repositorio del piloto, por los IDs numéricos del propietario y del repositorio. No se reutilizan.
- Si limpias el entorno del piloto, sigue [11-limpieza-recursos.md](11-limpieza-recursos.md).
- Revisa los costos con el cliente: el plan de Amplify y sus límites de gasto ([Pricing and spend limits](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html)), el firewall propio si se usa (exige el plan Pro o superior), CloudTrail y CloudWatch. El plan gratuito ya permite los dos entornos. Más detalle en [03-despliegue-infraestructura.md](03-despliegue-infraestructura.md).
- Separa en cuentas distintas los entornos de distinta confianza, como recomienda AWS. Un rol con `CreateDeployment` de backend llega a cualquier backend de la cuenta. Este piloto no tiene backend. Si el cliente añade uno, revisa los permisos del rol.

## Alternativa: conexión Git de Amplify, sin workflow

Si el cliente no quiere un pipeline de GitHub Actions, Amplify puede conectarse directamente al repositorio Git y compilar y desplegar por su cuenta. Esa alternativa no usa este `ci.yml`, ni el rol OIDC, ni `aws amplifygen3 deploy --prebuilt`. Se pierden el mismo artefacto compilado para ambos entornos, el SHA-256 verificado, la aprobación de `production` con GitHub Environments, los escaneos como condición previa del despliegue y la correlación por Nombre_Sesion con CloudTrail. Elígela solo si el cliente acepta esas diferencias. El procedimiento está en la [documentación de Amplify](https://docs.aws.amazon.com/amplify/latest/userguide/). No se probó en este proyecto.
