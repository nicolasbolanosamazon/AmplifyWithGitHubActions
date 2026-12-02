# 04. Pipeline de GitHub Actions

El pipeline son dos archivos en `.github/workflows/`:

- `ci.yml`: orquestador. Valida, escanea, compila y llama al despliegue.
- `deploy.yml`: workflow reutilizable (`on: workflow_call`) que despliega en un entorno.

## Disparadores

| Evento | Qué corre |
|---|---|
| `pull_request` | Validación, escaneos, `repo-hygiene` y `build`. **Nunca despliega** |
| `push` a `main` | Lo anterior, más `deploy-test` y `deploy-prod` |
| `workflow_dispatch` | Igual que un push, ejecutado a mano. Los jobs de despliegue solo corren si la ref es `refs/heads/main` |

Los jobs de despliegue llevan la condición `github.ref == 'refs/heads/main'` y el evento `push` o `workflow_dispatch`. Así un pull request, incluso desde un fork, no puede llegar a ellos.

## Permisos

- A nivel de workflow: `contents: read` y nada más. Un job que necesite más lo declara.
- `id-token: write` se concede **solo** a `deploy-test`, `deploy-prod` y al job `deploy` de `deploy.yml`. Ese permiso permite pedir un token OIDC. Los jobs de pruebas, escaneo y compilación no pueden pedirlo.
- `codeql` añade `security-events: write` y `actions: read`. `security-gate` añade `security-events: read` para consultar las alertas de secret scanning.
- Un workflow llamado solo puede reducir los permisos del llamador, nunca elevarlos. Por eso `ci.yml` concede `id-token: write` explícitamente en `deploy-test` y `deploy-prod`.

## Acciones fijadas por SHA

Todas las acciones se referencian por SHA de 40 caracteres con la versión en un comentario (`uses: actions/checkout@<SHA> # v7.0.1`). Un tag puede moverse y un SHA no. Dependabot (`.github/dependabot.yml`, ecosistema `github-actions`) propone la actualización del SHA y del comentario cada lunes. Todos los jobs usan `ubuntu-24.04` y Node.js `22.23.4`, y todos los jobs con pasos declaran `timeout-minutes`. Ningún paso activa el modo de depuración ni imprime el entorno.

## `ci.yml` job por job

```mermaid
flowchart LR
    install --> unit-test
    install --> npm-audit
    install --> codeql
    install --> dependency-review
    install --> repo-hygiene
    npm-audit --> security-gate
    codeql --> security-gate
    dependency-review --> security-gate
    unit-test --> build
    security-gate --> build
    repo-hygiene --> build
    build --> deploy-test
    deploy-test --> deploy-prod
    build --> deploy-prod
```

| Job | Qué hace | Notas |
|---|---|---|
| `install` | `npm ci` con caché | Falla pronto si el `package-lock.json` no coincide |
| `unit-test` | `npm test` | Pruebas con cobertura |
| `npm-audit` | `npm audit --audit-level=high` y guarda `npm-audit.json` como artefacto | No bloquea por sí solo. Lo evalúa `security-gate` |
| `codeql` | Análisis de JavaScript y TypeScript, y sube el SARIF como artefacto | Requiere `security-events: write` |
| `dependency-review` | Revisa dependencias nuevas con `fail-on-severity: high` | Solo se ejecuta en `pull_request` |
| `security-gate` | Aplica el umbral de severidad | Ver abajo |
| `repo-hygiene` | `node scripts/repo-hygiene.mjs --tracked` | Corre antes de `build` |
| `build` | `npm run build`, higiene de `dist`, ZIP y SHA-256, sube el artefacto | **Sin Environment ni secrets** |
| `deploy-test` | Llama a `deploy.yml` con `environment: test` | Concurrencia `deploy-test` |
| `deploy-prod` | Llama a `deploy.yml` con `environment: production` | Concurrencia `deploy-prod` |

### Por qué `if: !cancelled() && needs.X.result == 'success'`

`dependency-review` se omite en `push` (estado `skipped`). Con el `if` por defecto, un job que dependa de uno omitido también se omite. Por eso `security-gate`, `build`, `deploy-test` y `deploy-prod` usan `!cancelled()` con una comprobación explícita de `success` en cada dependencia. `security-gate` acepta además `skipped` en `dependency-review`. Si cualquier dependencia falla, el job no corre y la cadena se detiene.

### Gating de severidad (`security-gate`)

`scripts/check-severity.mjs` descarga el reporte de `npm audit`, el SARIF de CodeQL y consulta las alertas abiertas de secret scanning con el `GITHUB_TOKEN`.

- **Umbral:** `--threshold=high`. Falla si hay un hallazgo `high` o `critical`. Los valores admitidos son `high` y `critical`.
- `npm audit` mapea `moderate` a `medium`. Cualquier alerta abierta de secret scanning cuenta como `critical`.
- Si falta algún reporte, el job falla.
- Si la API de secret scanning responde 403 o 404 (el plan no la incluye), el paso emite una advertencia y evalúa solo `npm audit` y CodeQL.
- La salida lista fuente, ID y severidad. No imprime valores de secretos.

### `build` sin Environment

El job `build` no declara `environment`, así que no recibe `secrets.*` ni `vars.*` de ningún Environment. Compila con `VITE_COMMIT_SHA` igual a `github.sha` (público). Ejecuta `node scripts/repo-hygiene.mjs --dist dist` para confirmar que el sitio no contiene identificadores sensibles, crea `artifact.zip` y calcula `artifact.zip.sha256`. Ambos archivos se suben como artefacto `static-artifact` con retención de 7 días.

## `deploy.yml` paso a paso

El job `deploy` declara `environment: { name: ${{ inputs.environment }} }`.

**Por qué el Environment se declara aquí y no en `ci.yml`:** el claim `sub` del token OIDC y los revisores requeridos salen del job que realmente se ejecuta dentro del workflow llamado. Con el Environment en este archivo, `sub` vale `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:<ENTORNO>` y `job_workflow_ref` apunta a `deploy.yml`, que es lo que fija la política de confianza ([05](05-oidc-iam.md)). Los secrets del Environment también los lee este job.

| Orden | Paso | Qué hace |
|---|---|---|
| 1 | Validar el entorno | Acepta solo `test` o `production` |
| 2 | Checkout, Node.js, `npm ci` | Necesita el SDK de AWS para el script de despliegue |
| 3 | Descargar `static-artifact` | El mismo artefacto de `build`, sin recompilar |
| 4 | Verificar el SHA-256 | `sha256sum --check`. **Se hace antes de pedir credenciales**, así un artefacto alterado no llega a usar AWS |
| 5 | Calcular el nombre de sesión | `scripts/session-name.mjs` produce `gh-r<RUN_ID>-<REPO>-<ACTOR>` (máximo 64 caracteres) |
| 6 | Credenciales de AWS por OIDC | `aws-actions/configure-aws-credentials` con `role-to-assume` de `secrets.AWS_ROLE_ARN`, `audience: sts.amazonaws.com`, sesión de 3600 s y `mask-aws-account-id: true` |
| 7 | Registrar trazabilidad | Imprime el nombre de sesión y la URL de la ejecución. Nada más |
| 8 | Desplegar en Amplify | `scripts/amplify-deploy.mjs`: `CreateDeployment`, `PUT` del ZIP, `StartDeployment` y sondeo de `GetJob` hasta 600 s |
| 9 | Verificación posdespliegue | `scripts/verify-headers.mjs`: HTTPS obligatorio y cabeceras de seguridad |

Si el estado final no es `SUCCEED` o se agota el tiempo, el job falla.

### Por qué no hay `environment.url` ni outputs con la URL

El dominio de Amplify es `<BRANCH>.<APP_ID>.amplifyapp.com` e incluye el ID de la app. Los registros y la página de despliegues de un repositorio público son legibles por cualquiera. Por eso:

- No se declara `environment.url`.
- `deploy.yml` no tiene `outputs`.
- `amplify-deploy.mjs` enmascara la URL con `::add-mask::` y la pasa a `verify-headers.mjs` mediante `$GITHUB_ENV` como `SITE_URL`. Ningún script la imprime.

### Valores del Environment

`secrets.AWS_ROLE_ARN` y `secrets.AMPLIFY_APP_ID` se enmascaran en todo el registro. `vars.AWS_REGION` y `vars.AMPLIFY_BRANCH_NAME` no son identificadores. Los pasos reciben los valores por `env:` o `with:`, nunca escritos en el workflow. Si un valor falta, el script indica solo el **nombre** de la variable ausente.

## Concurrencia

`deploy-test` y `deploy-prod` tienen grupos propios con `cancel-in-progress: false`. Dos despliegues al mismo entorno se encolan en lugar de pisarse.

## Limitaciones de plan

En un repositorio **público** todo lo anterior es gratis. En uno **privado**:

- CodeQL, secret scanning, push protection y dependency review requieren GitHub Code Security y GitHub Secret Protection (antes, GitHub Advanced Security).
- Environments con revisores y rulesets requieren GitHub Pro, Team o Enterprise.
- Los minutos de runners alojados consumen la cuota del plan.

Alternativas y detalles en [14](14-migracion-repositorio-cliente.md).
