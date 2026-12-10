# Checklist de buenas prácticas

Marque cada casilla cuando pueda **verificarla**. Las secciones de detalle están en [06](06-waf-seguridad.md), [12](12-valores-y-datos-sensibles.md) y [13](13-lista-previa-publicacion.md).

## Identidad y permisos

- [ ] Existe un proveedor OIDC `token.actions.githubusercontent.com` con audiencia `sts.amazonaws.com` (IAM > Identity providers).
- [ ] No hay claves de acceso de larga duración en GitHub ni en el repositorio (no existen `AWS_ACCESS_KEY_ID` ni `AWS_SECRET_ACCESS_KEY`).
- [ ] La política de confianza de cada rol exige `aud`, `sub`, `repository_owner_id`, `repository_id`, `job_workflow_ref` y `environment` (y `ref` en producción).
- [ ] El `sub` del rol de producción es `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:production`.
- [ ] Cada rol tiene una duración máxima de sesión de 3600 segundos.
- [ ] La política de permisos solo permite `amplify:CreateDeployment`, `amplify:StartDeployment`, `amplify:GetApp`, `amplify:GetJob` y `amplify:ListJobs`, sobre recursos concretos y sin comodines totales.
- [ ] El rol de despliegue no puede modificar el firewall, las alarmas, CloudTrail ni IAM.
- [ ] El rol de pruebas no puede desplegar en la app de producción (prueba negativa hecha, ver [10](10-pruebas-negativas-y-evidencias.md)).

## Protección de ramas y GitHub Environments

- [ ] La rama `main` tiene protección (Settings > Branches, o Settings > Rules > Rulesets): pull request obligatorio, revisión de Code Owners y comprobaciones requeridas.
- [ ] No se permite el push directo ni el force push a `main`.
- [ ] Existe `.github/CODEOWNERS` con propietarios para `.github/`, `infra/` y `scripts/`.
- [ ] El environment `production` (Settings > Environments > production) tiene **revisores requeridos**.
- [ ] El environment `production` limita las ramas de despliegue a `main` (Deployment branches).
- [ ] El environment `test` limita las ramas de despliegue a `main`.
- [ ] La persona que inicia el despliegue no puede aprobarse a sí misma, cuando el equipo lo permite.
- [ ] Una rama distinta de `main` no puede acceder al environment `production`.

## Secretos y valores de la cuenta

- [ ] `AWS_ROLE_ARN` y `AMPLIFY_APP_ID` están como **Secrets** del GitHub Environment.
- [ ] `AWS_REGION` y `AMPLIFY_BRANCH_NAME` están como **Variables** del GitHub Environment.
- [ ] No hay secrets ni variables a nivel de repositorio con valores de cuenta.
- [ ] Ningún `run:` interpola `secrets.*` ni `vars.*` directamente (se pasan por `env:` o `with:`).
- [ ] Los pull requests desde forks no reciben secrets ni token OIDC (Settings > Actions > General > Fork pull request workflows).
- [ ] El workflow no usa `pull_request_target`.

## Dependencias y acciones

- [ ] Todas las acciones externas están fijadas por SHA de 40 caracteres, con comentario de versión.
- [ ] `package-lock.json` está versionado y las dependencias usan versiones exactas; el pipeline usa `npm ci`.
- [ ] Dependabot cubre `npm` y `github-actions` (`.github/dependabot.yml`).
- [ ] Los runners usan una versión fija (`ubuntu-24.04`), no `latest`.
- [ ] Node.js está fijado en `22.23.4`.

## Permisos del token de GitHub

- [ ] El nivel de workflow solo declara `contents: read`.
- [ ] `id-token: write` solo aparece en `deploy-test`, `deploy-prod` y el job interno de `deploy.yml`.
- [ ] El job `build` no usa environment, `secrets.*` ni `vars.*`.
- [ ] `codeql` y `security-gate` solo piden los permisos adicionales que necesitan (`security-events`).

## Escaneos de seguridad y umbral de severidad

- [ ] CodeQL está activo y su resultado se evalúa en `security-gate`.
- [ ] Secret scanning y push protection están habilitados (Settings > Advanced Security).
- [ ] Dependency review corre en pull requests.
- [ ] `npm audit` corre en cada ejecución.
- [ ] El umbral de severidad es `high` y `security-gate` bloquea `build`.
- [ ] Los falsos positivos se descartan en GitHub con justificación escrita.

## Firewall de Amplify (AWS WAF) y modos

- [ ] El Web ACL de ámbito `CLOUDFRONT` en `us-east-1` está asociado a la app de cada entorno.
- [ ] Están la regla geográfica (5), IP reputation (10), Common rule set (20), Known bad inputs (30) y `RateLimitPerIp` (40).
- [ ] `WafAllowedCountries` solo lista los países previstos (por defecto `CO` y `US`) y `verify-waf.sh` lo confirma.
- [ ] `test` opera en `COUNT` durante la validación y `production` en `BLOCK`.
- [ ] Umbral de tasa de producción (1000) menor o igual al de pruebas (2000).
- [ ] Hay un **registro escrito** de la revisión de solicitudes contadas antes de pasar a `BLOCK` y antes de promover.
- [ ] Cada exclusión de `WafExcludedRules` (máximo 3) tiene justificación escrita.
- [ ] `infra/scripts/verify-waf.sh test` y `verify-waf.sh production` terminan sin errores.

## Registro del WAF: redacción y retención

- [ ] El Registro_WAF está habilitado en el grupo `aws-waf-logs-gh-amplify-poc-<entorno>`.
- [ ] Las cabeceras `authorization` y `cookie` están redactadas.
- [ ] La retención es de 30 días en `test` y de 90 días en `production` (o la que defina su política).

## Alarmas de seguridad

- [ ] Existe `gh-amplify-poc-<entorno>-waf-blocked-requests`.
- [ ] Existe `gh-amplify-poc-<entorno>-denied-role-actions`.
- [ ] Existe `gh-amplify-poc-<entorno>-unexpected-session-name`.
- [ ] La suscripción al tópico SNS está **confirmada** (correo de confirmación aceptado).
- [ ] Se simuló una alarma con `aws cloudwatch set-alarm-state` y llegó la notificación.

## Cabeceras de seguridad y HTTPS

- [ ] El sitio responde con `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` y `Permissions-Policy`.
- [ ] La CSP no contiene `unsafe-inline` ni `unsafe-eval`.
- [ ] HTTP redirige de forma permanente a HTTPS.
- [ ] `scripts/verify-headers.mjs` pasa en `test` y en `production` tras cada despliegue.

## Auditoría y nombre de sesión

- [ ] Existe un trail de CloudTrail con envío a CloudWatch Logs, en la misma región que el stack `environment`.
- [ ] El trail cubre los eventos de STS y de Amplify.
- [ ] El nombre de sesión tiene la forma `gh-r<RUN_ID>-<repositorio>-<usuario>` (máx. 64 caracteres).
- [ ] Se puede correlacionar una ejecución de GitHub con sus eventos de CloudTrail (ver [10](10-pruebas-negativas-y-evidencias.md)).

## Paso a producción

- [ ] `deploy-prod` depende de `deploy-test` y se omite si este falla.
- [ ] `deploy-prod` espera la aprobación de los revisores requeridos.
- [ ] Se despliega el **mismo artefacto** (mismo SHA-256) en `test` y en `production`, sin recompilar.
- [ ] Se conoce el procedimiento de reversión (ver [07](07-promocion-produccion.md)).

## Repositorio sin datos sensibles (Requirement 16)

- [ ] No hay IDs de cuenta, ARN con cuenta, claves de acceso, correos reales ni URL de Amplify con ID real en archivos versionados.
- [ ] No hay valores sensibles en el historial de commits (`node scripts/repo-hygiene.mjs --history`).
- [ ] Los valores de la cuenta se inyectan con Variables_Entorno, Secrets_Entorno o parámetros de despliegue de la IaC.
- [ ] Los archivos `infra/parameters/*.json` solo contienen marcadores `<NOMBRE>`.
- [ ] `.env.example` solo contiene marcadores `<NOMBRE>`.
- [ ] `.gitignore` excluye `.env`, `.env.*` (salvo `.env.example`), `*.local.*` y `cdk.out/`.
- [ ] La verificación de higiene (`npm run hygiene`) corre en CI antes de `build`.
- [ ] `mask-aws-account-id: true` está activo en `configure-aws-credentials`.
- [ ] La URL del sitio se enmascara y se pasa por `$GITHUB_ENV`; los scripts no imprimen IDs ni URL.
- [ ] El artefacto no contiene archivos de configuración ni valores sensibles (`node scripts/repo-hygiene.mjs --dist dist`).
- [ ] Ninguna variable `VITE_*` contiene valores sensibles (solo `VITE_COMMIT_SHA`).
- [ ] Un registro público de una ejecución real no muestra IDs de cuenta, ARN, ID de aplicación ni URL.
- [ ] Los pull requests desde forks están restringidos (ver "Secretos y valores de la cuenta").
