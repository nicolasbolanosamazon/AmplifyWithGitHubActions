# Checklist de buenas prácticas

Marque cada casilla cuando pueda **verificarla**. Las secciones de detalle están en [06](06-waf-seguridad.md), [12](12-valores-y-datos-sensibles.md) y [13](13-lista-previa-publicacion.md).

## Identidad y permisos

- [ ] Existe un proveedor OIDC `token.actions.githubusercontent.com` con audiencia `sts.amazonaws.com` (IAM > Identity providers).
- [ ] No hay claves de acceso de larga duración en GitHub ni en el repositorio (no existen `AWS_ACCESS_KEY_ID` ni `AWS_SECRET_ACCESS_KEY`).
- [ ] La política de confianza de cada rol exige `aud`, `sub`, `repository_owner_id`, `repository_id`, `job_workflow_ref` y `environment` (y `ref` en producción). En `preview`, `job_workflow_ref` admite `deploy.yml@refs/*` (pull requests y `main`) y no exige `ref`.
- [ ] El `sub` del rol de producción es `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:production`.
- [ ] Cada rol tiene una duración máxima de sesión de 3600 segundos.
- [ ] La política de permisos solo permite acciones `amplifygen3:` de despliegue (`CreateDeployment`, `GetEnvironment`, `ListDeploymentsForEnvironment`, `ListEnvironmentVariables`, `GetDeployment`, `GetApp`), acotadas al ARN del entorno o de la app.
- [ ] `CreateSourceUpload` y `GetSourceUpload` son las únicas acciones con `Resource: "*"` y tienen justificación escrita (no admiten permisos a nivel de recurso).
- [ ] El `Deny` explícito del rol cubre crear, borrar o actualizar apps y entornos, variables, `Associate/DisassociateWebACL` y control de acceso.
- [ ] El rol de despliegue no puede modificar el firewall, las alarmas, CloudTrail ni IAM.
- [ ] La lista de acciones que usa la CLI se validó en la primera ejecución real (CloudTrail, sin `AccessDenied`).
- [ ] El rol de `preview` no puede desplegar en el entorno `production` (prueba negativa hecha, ver [10](10-pruebas-negativas-y-evidencias.md)).

## Protección de ramas y GitHub Environments

- [ ] La rama `main` tiene protección (Settings > Branches, o Settings > Rules > Rulesets): pull request obligatorio, revisión de Code Owners y comprobaciones requeridas.
- [ ] No se permite el push directo ni el force push a `main`.
- [ ] Existe `.github/CODEOWNERS` con propietarios para `.github/`, `infra/` y `scripts/`.
- [ ] El environment `production` (Settings > Environments > production) tiene **revisores requeridos**.
- [ ] El environment `production` limita las ramas de despliegue a `main` (Deployment branches).
- [ ] El environment `preview` acepta `main` y las ramas de pull request del mismo repositorio; los forks no reciben secrets ni token OIDC.
- [ ] La persona que inicia el despliegue no puede aprobarse a sí misma, cuando el equipo lo permite.
- [ ] Una rama distinta de `main` no puede acceder al environment `production`.

## Secretos y valores de la cuenta

- [ ] `AWS_ROLE_ARN` está como **Secret** de cada GitHub Environment (`preview` y `production`).
- [ ] `AWS_REGION` y `AMPLIFY_APP_NAME` están como **Variables** de cada GitHub Environment.
- [ ] No hay secrets ni variables a nivel de repositorio con valores de cuenta.
- [ ] Ningún `run:` interpola `secrets.*` ni `vars.*` directamente (se pasan por `env:` o `with:`).
- [ ] Los pull requests desde forks no reciben secrets ni token OIDC (Settings > Actions > General > Fork pull request workflows).
- [ ] El workflow no usa `pull_request_target`.

## Dependencias y acciones

- [ ] Todas las acciones externas están fijadas por SHA de 40 caracteres, con comentario de versión.
- [ ] `package-lock.json` está versionado y las dependencias usan versiones exactas; el pipeline usa `npm ci`.
- [ ] Dependabot cubre `npm` y `github-actions` (`.github/dependabot.yml`).
- [ ] Los runners usan una versión fija (`ubuntu-24.04`), no `latest`.
- [ ] Node.js está fijado en `24.22.1` (Amplify Gen 3 ejecuta Node.js 24).

## Permisos del token de GitHub

- [ ] El nivel de workflow solo declara `contents: read`.
- [ ] `id-token: write` solo aparece en `deploy-preview`, `deploy-prod` y el job interno de `deploy.yml`.
- [ ] El job `build` no usa environment, `secrets.*` ni `vars.*`.
- [ ] `codeql` y `security-gate` solo piden los permisos adicionales que necesitan (`security-events`).

## Escaneos de seguridad y umbral de severidad

- [ ] CodeQL está activo y su resultado se evalúa en `security-gate`.
- [ ] Secret scanning y push protection están habilitados (Settings > Advanced Security).
- [ ] Dependency review corre en pull requests.
- [ ] `npm audit` corre en cada ejecución.
- [ ] El umbral de severidad es `high` y `security-gate` bloquea `build`.
- [ ] Los falsos positivos se descartan en GitHub con justificación escrita.

## Firewall de Amplify (AWS WAF)

- [ ] Se sabe que el **Amplify managed firewall** protege la app por defecto (Known bad inputs, IP reputation, Common rule set y Shield Standard), sin costo.
- [ ] Si se usa firewall propio: la app está en el plan Pro o superior y el Web ACL (ámbito `CLOUDFRONT`, `us-east-1`) está asociado con `aws amplifygen3 app edit --firewall-web-acl`.
- [ ] Hay un solo Web ACL por app y se acepta que aplica a `preview` y a `production`.
- [ ] Están la regla geográfica (5), IP reputation (10), Common rule set (20), Known bad inputs (30) y `RateLimitPerIp` (40).
- [ ] `WafAllowedCountries` solo lista los países previstos (por defecto `CO` y `US`).
- [ ] El firewall empezó en `COUNT` y pasó a `BLOCK` solo con un **registro escrito** de la revisión de solicitudes contadas.
- [ ] El rol de despliegue no puede asociar ni desasociar firewalls (`Deny` explícito).

## Registro del WAF: redacción y retención

- [ ] Si hay firewall propio, el registro está habilitado en el grupo `aws-waf-logs-<app>`.
- [ ] Las cabeceras `authorization` y `cookie` están redactadas.
- [ ] La retención es de 90 días (o la que defina su política).

## Alarmas de seguridad

- [ ] Si hay firewall propio, existe `<app>-waf-blocked-requests`.
- [ ] Existe `gh-amplify-poc-<entorno>-denied-role-actions`.
- [ ] Existe `gh-amplify-poc-<entorno>-unexpected-session-name`.
- [ ] La suscripción al tópico SNS está **confirmada** (correo de confirmación aceptado).
- [ ] Se simuló una alarma con `aws cloudwatch set-alarm-state` y llegó la notificación.

## Cabeceras de seguridad y HTTPS

- [ ] Las cabeceras están definidas en `headers()` de `next.config.mjs` (en Gen 3 no hay otra forma).
- [ ] El sitio responde con `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` y `Permissions-Policy`.
- [ ] La CSP no contiene `unsafe-inline` ni `unsafe-eval` en `script-src`.
- [ ] El proyecto usa Pages Router y `next build --webpack`; `scripts/check-inline-scripts.mjs` pasa en el build.
- [ ] HTTP redirige de forma permanente a HTTPS o el puerto HTTP no responde (los dominios `.app` están precargados en HSTS).
- [ ] `scripts/verify-headers.mjs` pasa en `preview` y en `production` tras cada despliegue.

## Auditoría y nombre de sesión

- [ ] Existe un trail de CloudTrail con envío a CloudWatch Logs, en la misma región que el stack `environment`.
- [ ] El trail cubre los eventos de STS y de `amplifygen3`.
- [ ] El nombre de sesión tiene la forma `gh-r<RUN_ID>-<repositorio>-<usuario>` (máx. 64 caracteres).
- [ ] Se puede correlacionar una ejecución de GitHub con sus eventos de CloudTrail (ver [10](10-pruebas-negativas-y-evidencias.md)).

## Paso a producción

- [ ] `deploy-prod` depende de `deploy-preview`, solo corre desde `main` y se omite si este falla.
- [ ] `deploy-prod` espera la aprobación de los revisores requeridos.
- [ ] Se despliega el **mismo artefacto** (mismo SHA-256) en `preview` y en `production`, sin recompilar.
- [ ] Se conoce la reversión con `aws amplifygen3 rollback --app <APP> --env production`, y quién tiene las credenciales para ejecutarla (ver [07](07-promocion-produccion.md)).

## Repositorio sin datos sensibles (Requirement 16)

- [ ] No hay IDs de cuenta, ARN con cuenta, claves de acceso, correos reales ni URL `amplifyapp.com` con ID real en archivos versionados.
- [ ] No hay valores sensibles en el historial de commits (`node scripts/repo-hygiene.mjs --history`).
- [ ] Los valores de la cuenta se inyectan con Variables_Entorno, Secrets_Entorno o parámetros de despliegue de la IaC.
- [ ] Los archivos `infra/parameters/*.json` solo contienen marcadores `<NOMBRE>`.
- [ ] `.env.example` solo contiene marcadores `<NOMBRE>`.
- [ ] `.gitignore` excluye `.env`, `.env.*` (salvo `.env.example`), `*.local.*` y `cdk.out/`.
- [ ] La verificación de higiene (`npm run hygiene`) corre en CI antes de `build`.
- [ ] `mask-aws-account-id: true` está activo en `configure-aws-credentials`.
- [ ] Las URL `amplify.app` de Gen 3 no contienen IDs de cuenta ni de app; se publican como `environment.url` y los scripts redactan ARN, IDs y claves.
- [ ] El artefacto no contiene archivos de configuración ni valores sensibles (`node scripts/repo-hygiene.mjs --dist .amplify/static`).
- [ ] Ninguna variable `NEXT_PUBLIC_*` contiene valores sensibles (solo `NEXT_PUBLIC_COMMIT_SHA`).
- [ ] Un registro público de una ejecución real no muestra IDs de cuenta, ARN, ID de aplicación.
- [ ] Los pull requests desde forks están restringidos (ver "Secretos y valores de la cuenta").
