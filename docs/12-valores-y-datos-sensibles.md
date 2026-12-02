# 12. Valores y datos sensibles

Este repositorio es público. Ningún identificador de una cuenta AWS se escribe en él. Esta guía explica dónde vive cada valor, cómo llega al pipeline y cómo se comprueba que nada se filtra.

## Qué se considera sensible

Un Identificador_Sensible es cualquiera de estos cinco tipos. `scripts/repo-hygiene.mjs` los busca en el repositorio:

| Tipo | Ejemplo con marcador | Qué detecta el script |
|---|---|---|
| ID de cuenta AWS | `<ACCOUNT_ID>` | Cualquier secuencia de exactamente 12 dígitos |
| ARN con cuenta | `arn:<PARTITION>:iam::<ACCOUNT_ID>:role/<ROLE_NAME>` | Un ARN con 12 dígitos en el campo de cuenta |
| Clave de acceso | `<ACCESS_KEY_ID>` | `AKIA` o `ASIA` seguido de 16 caracteres |
| Correo | `<NOTIFICATION_EMAIL>` | Cualquier correo fuera de `example.com`, `example.org`, `example.net` y `users.noreply.github.com` |
| URL de Amplify | `<BRANCH>.<APP_ID>.amplifyapp.com` | Una URL de `amplifyapp.com` con un ID real de aplicación |

En documentos y ejemplos se usan solo Marcadores_Posicion no numéricos con forma `<NOMBRE>`. Un marcador nunca lleva dígitos que parezcan un ID.

## Modelo de inyección de valores

Cada valor del proyecto se clasifica como Variable_Entorno, Secret_Entorno o Parametro_Despliegue_IaC.

```text
 Repositorio público            Equipo de la persona operadora          GitHub Environment
 (solo marcadores)              (.env.local, ignorado por git)          (test / production)
 ┌──────────────────┐   copia   ┌──────────────────────────┐
 │ .env.example     │ ────────► │ GH_ORG, GH_REPO, ...     │
 │ infra/parameters │           └────────────┬─────────────┘
 │ infra/templates  │                        │ deploy-iac.sh --parameter-overrides
 └──────────────────┘                        ▼
                                      CloudFormation ──► salidas en la terminal
                                                             │ copia a mano
                                                             ▼
                                              Secrets: AWS_ROLE_ARN, AMPLIFY_APP_ID
                                              Variables: AWS_REGION, AMPLIFY_BRANCH_NAME
                                                             │
                                                             ▼
                                                   deploy.yml (secrets.* / vars.*)
```

### Tabla de clasificación

| Valor | Marcador | Clasificación | Dónde se define | Quién lo lee |
|---|---|---|---|---|
| ARN del rol de despliegue | `<ROLE_ARN>` | **Secret_Entorno** `AWS_ROLE_ARN` | Settings > Environments > `<entorno>` > Environment secrets | `deploy.yml` (`role-to-assume`) |
| ID de la aplicación Amplify | `<APP_ID>` | **Secret_Entorno** `AMPLIFY_APP_ID` | Settings > Environments > `<entorno>` > Environment secrets | `scripts/amplify-deploy.mjs` |
| Región de AWS | `<AWS_REGION>` | **Variable_Entorno** `AWS_REGION` | Settings > Environments > `<entorno>` > Environment variables | `deploy.yml` y `amplify-deploy.mjs` |
| Nombre de la rama de Amplify | `<BRANCH>` | **Variable_Entorno** `AMPLIFY_BRANCH_NAME` | Settings > Environments > `<entorno>` > Environment variables | `amplify-deploy.mjs` y `verify-headers.mjs` |
| `GH_ORG` | `<GITHUB_ORG>` | **Parametro_Despliegue_IaC** (`GitHubOrg`) | `.env.local` | `deploy-iac.sh` |
| `GH_REPO` | `<GITHUB_REPO>` | **Parametro_Despliegue_IaC** (`GitHubRepo`) | `.env.local` | `deploy-iac.sh` |
| `GH_REPOSITORY_OWNER_ID` | `<GITHUB_REPOSITORY_OWNER_ID>` | **Parametro_Despliegue_IaC** (`GitHubRepositoryOwnerId`) | `.env.local` | `deploy-iac.sh` |
| `GH_REPOSITORY_ID` | `<GITHUB_REPOSITORY_ID>` | **Parametro_Despliegue_IaC** (`GitHubRepositoryId`) | `.env.local` | `deploy-iac.sh` |
| `NOTIFICATION_EMAILS` | `<NOTIFICATION_EMAIL>` | **Parametro_Despliegue_IaC** (`NotificationEmails`) | `.env.local` | `deploy-iac.sh` |
| `EXISTING_OIDC_PROVIDER_ARN` | `<EXISTING_OIDC_PROVIDER_ARN>` | **Parametro_Despliegue_IaC** (`ExistingOidcProviderArn`, solo `oidc-provider.yaml`) | `.env.local` | `deploy-iac.sh` |
| `CLOUDTRAIL_RETENTION_DAYS` | `<CLOUDTRAIL_RETENTION_DAYS>` | **Parametro_Despliegue_IaC** (`CloudTrailRetentionDays`, solo `cloudtrail.yaml`, opcional) | `.env.local` | `deploy-iac.sh` |
| `CLOUDTRAIL_LOG_GROUP_NAME` | `<CLOUDTRAIL_LOG_GROUP_NAME>` | **Parametro_Despliegue_IaC** (`CloudTrailLogGroupName`, obligatorio para `environment.yaml`) | `.env.local` | `deploy-iac.sh` |
| Modo y umbrales de WAF, retención, umbrales de alarmas | Valores como `COUNT`, `BLOCK` o números de umbral | No son identificadores | `infra/parameters/<entorno>.json` (versionado) | `deploy-iac.sh` |
| ID de cuenta, partición y región dentro de las plantillas | No aplica | Derivados | Pseudo parámetros `AWS::AccountId`, `AWS::Partition`, `AWS::Region` | CloudFormation |
| Credenciales temporales de AWS | No aplica | Efímeras | Las emite STS en cada ejecución y la acción las enmascara | SDK de AWS |

Los parámetros de la IaC (`GH_ORG`, `GH_REPO`, `GH_REPOSITORY_OWNER_ID`, `GH_REPOSITORY_ID`, `NOTIFICATION_EMAILS`, `EXISTING_OIDC_PROVIDER_ARN`, `CLOUDTRAIL_RETENTION_DAYS` y `CLOUDTRAIL_LOG_GROUP_NAME`) **no se cargan en el GitHub Environment**. El pipeline no los usa. Solo los lee `infra/scripts/deploy-iac.sh` desde tu equipo.

El pipeline tampoco necesita el ARN del tópico SNS, el ARN del Web ACL ni el nombre del grupo de logs del trail. Son salidas que conservas en tu terminal.

### Cómo se cargan los Secrets y las Variables

Interfaz: en **Settings > Environments > `<entorno>`**, usa **Add environment secret** para los secrets y **Add environment variable** para las variables. Hazlo siempre a nivel de Environment, nunca en **Settings > Secrets and variables > Actions** del repositorio.

Línea de comandos (el valor se pide por entrada interactiva, no como argumento, para que no quede en el historial del shell):

```bash
gh secret set AWS_ROLE_ARN --env production
gh secret set AMPLIFY_APP_ID --env production
gh variable set AWS_REGION --env production
gh variable set AMPLIFY_BRANCH_NAME --env production
```

Repite con `--env test`. Los valores salen de las salidas del stack del entorno (`DeployRoleArn`, `AmplifyAppId`, `AmplifyBranchName`).

## Por qué el ARN y el ID de aplicación son Secrets

El registro de una ejecución muestra los bloques `env:` y `with:` de cada paso ya con las expresiones expandidas. Si guardaras el ARN del rol en una Variable, `role-to-assume: ${{ vars.AWS_ROLE_ARN }}` aparecería completo en el log, con el ID de cuenta a la vista de cualquier persona.

GitHub solo enmascara desde la primera línea del registro los valores que provienen de `secrets.*`. Por eso `AWS_ROLE_ARN` y `AMPLIFY_APP_ID` son Secrets. `AWS_REGION` y `AMPLIFY_BRANCH_NAME` no identifican la cuenta y pueden ser Variables.

Medidas adicionales del pipeline:

- `configure-aws-credentials` usa `mask-aws-account-id: true`.
- `amplify-deploy.mjs` enmascara la URL del sitio con `::add-mask::` antes de usarla. La pasa a los pasos siguientes por `$GITHUB_ENV`.
- Los scripts imprimen los errores sin pila ni objeto de respuesta, y con los valores conocidos sustituidos por marcadores.
- El workflow no define `environment.url` ni salidas con la URL.
- `ci.yml` y `deploy.yml` no imprimen el entorno ni activan modo de depuración.

## `.env.example` y `.env.local`

`.env.example` está versionado y contiene solo marcadores. `.env.local` es tuyo, no se versiona y es donde van los valores reales.

```bash
cp .env.example .env.local
# edita .env.local con tus valores
```

Reglas:

- `.env.local` queda ignorado por `.gitignore` (regla `.env.*`, con la excepción `!.env.example`). Tampoco se versionan `*.local.json`, `*.local.yaml`, `*.local.yml`, `*.local.env` ni `cfn-outputs*`.
- `deploy-iac.sh` solo lee `.env.local`. No escribe nada a disco.
- Si un valor conserva un marcador `<...>`, el script se detiene antes de llamar a CloudFormation y nombra la variable.
- Con `DRY_RUN=1` el script imprime solo los nombres de los parámetros que pasaría.
- Las salidas de los stacks se copian a mano desde la terminal. No las guardes en archivos del repositorio.
- Nunca uses `set -x` ni imprimas el entorno al ejecutar el script.

Los archivos `infra/parameters/*.json` solo contienen valores no identificadores y marcadores. Las claves con marcador se ignoran al desplegar.

## Verificacion_Higiene

El comando de uso diario es:

```bash
npm run hygiene
```

Equivale a `node scripts/repo-hygiene.mjs --tracked`. Revisa los archivos versionados y los archivos nuevos no ignorados. Aplica además reglas a los workflows: acciones sin fijar por SHA, `pull_request_target`, `set -x`, `--debug`, volcados del entorno, `ACTIONS_STEP_DEBUG`, claves estáticas de AWS (`AWS_ACCESS_KEY_ID` y similares) y variables `VITE_*` tomadas de `secrets` o `vars`.

| Modo | Qué revisa |
|---|---|
| `node scripts/repo-hygiene.mjs --tracked` (por defecto, igual a `npm run hygiene`) | Archivos versionados y nuevos no ignorados |
| `node scripts/repo-hygiene.mjs --dist dist` | El contenido de `dist/` o de cualquier directorio dentro del repositorio |
| `node scripts/repo-hygiene.mjs --history` | Todo el historial de commits y los correos de autor |

Cada hallazgo se informa como `archivo:línea:tipo`. El script nunca imprime el valor. El código de salida es `1` si hay hallazgos.

La lista permitida está en `scripts/hygiene-allowlist.json`: dominios de correo permitidos y líneas ignoradas como `integrity` y `resolved` de `package-lock.json`. Un ID de 12 dígitos nunca se permite.

En CI, el job `repo-hygiene` de `ci.yml` ejecuta `--tracked` antes de `build`. El job `build` ejecuta `--dist dist` antes de empaquetar el artefacto. Si cualquiera falla, no hay artefacto ni despliegue.

`infra/scripts/validate.sh` también ejecuta la Verificacion_Higiene y las reglas de `cfn-guard` contra IDs de cuenta escritos y comodines en los roles.

La prueba de que el control funciona está en [10-pruebas-negativas-y-evidencias.md](10-pruebas-negativas-y-evidencias.md) (prueba 10).

## Qué es público y qué no

En un repositorio público, cualquier persona puede leer:

- El código, los workflows y el historial.
- Los registros de las ejecuciones de Actions.
- Los artefactos de las ejecuciones (`static-artifact`, informes de `npm audit` y SARIF de CodeQL), mientras no expiren.
- Los issues, los pull requests y sus comentarios.

Por eso nada sensible debe llegar a un log, a un artefacto ni a un comentario.

Los nombres de la organización y del repositorio son públicos. Aun así llegan como parámetros (`GH_ORG`, `GH_REPO`) y no como literales, para que las plantillas se reutilicen en otro repositorio sin editarlas (ver [14-migracion-repositorio-cliente.md](14-migracion-repositorio-cliente.md)). El Nombre_Sesion, que contiene repositorio, run ID y actor, se imprime en el log a propósito. Esos tres datos son públicos.

La protección real del despliegue no es que el repositorio sea confidencial. Es la condición `sub` de la política de confianza del rol junto con las reglas de los GitHub Environments. Ver [05-oidc-iam.md](05-oidc-iam.md).

## Qué hacer si un valor sensible llegó al repositorio

Sigue [13-lista-previa-publicacion.md](13-lista-previa-publicacion.md), sección "Si un valor ya se publicó".
