# 04. Pipeline de GitHub Actions

El pipeline son dos archivos en `.github/workflows/`:

- `ci.yml`: orquestador. Valida, escanea, compila y llama al despliegue.
- `deploy.yml`: workflow reutilizable (`on: workflow_call`) que despliega en un entorno de Amplify Gen 3.

Sigue el flujo recomendado en la guía oficial [Deploy with GitHub Actions](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html): compilar en CI y desplegar la salida con `aws amplifygen3 deploy --prebuilt`, autenticando con OIDC.

## Disparadores

| Evento | Qué corre |
|---|---|
| `pull_request` | Validación, escaneos, `repo-hygiene` y `build`. Si la rama es de **este** repositorio (no un fork, no `dependabot[bot]`), también `deploy-preview` |
| `push` a `main` | Lo anterior, más `deploy-preview` y `deploy-prod` |
| `workflow_dispatch` | Igual que un push, ejecutado a mano. Los jobs de despliegue solo corren si la ref es `refs/heads/main` |

La condición de `deploy-preview` es:

```yaml
if: >-
  !cancelled() && needs.build.result == 'success' && (
    (github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')) ||
    (github.event_name == 'pull_request' &&
     github.event.pull_request.head.repo.full_name == github.repository &&
     github.actor != 'dependabot[bot]')
  )
```

Un pull request de un fork no llega a AWS: no recibe secrets y GitHub no le emite token OIDC. Dependabot se excluye porque sus ejecuciones no reciben los secrets de Actions. `deploy-prod` solo corre con push o `workflow_dispatch` sobre `main`.

La guía de Amplify advierte que estos workflows ejecutan el código del pull request con credenciales que pueden desplegar. Por eso solo se aceptan ramas del mismo repositorio, y `preview` es el único entorno que alcanzan.

## Permisos

- A nivel de workflow: `contents: read` y nada más. Un job que necesite más lo declara.
- `id-token: write` se concede **solo** a `deploy-preview`, `deploy-prod` y al job `deploy` de `deploy.yml`. Ese permiso permite pedir un token OIDC. Los jobs de pruebas, escaneo y compilación no pueden pedirlo.
- `codeql` añade `security-events: write` y `actions: read`. `security-gate` añade `security-events: read` para consultar las alertas de secret scanning.
- Un workflow llamado solo puede reducir los permisos del llamador, nunca elevarlos. Por eso `ci.yml` concede `id-token: write` explícitamente en `deploy-preview` y `deploy-prod`.

## Acciones fijadas por SHA

Todas las acciones se referencian por SHA de 40 caracteres con la versión en un comentario (`uses: actions/checkout@<SHA> # v7.0.1`). Un tag puede moverse y un SHA no. Dependabot (`.github/dependabot.yml`, ecosistema `github-actions`) propone la actualización del SHA y del comentario cada lunes. Todos los jobs usan `ubuntu-24.04` y Node.js `24.22.1`, y todos los jobs con pasos declaran `timeout-minutes`. Ningún paso activa el modo de depuración ni imprime el entorno.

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
    build --> deploy-preview
    deploy-preview --> deploy-prod
    build --> deploy-prod
```

| Job | Qué hace | Notas |
|---|---|---|
| `install` | `npm ci` con caché | Falla pronto si el `package-lock.json` no coincide |
| `unit-test` | `npm test` | Pruebas con cobertura (vitest) |
| `npm-audit` | `npm audit --audit-level=high` y guarda `npm-audit.json` como artefacto | No bloquea por sí solo. Lo evalúa `security-gate` |
| `codeql` | Análisis de JavaScript y TypeScript, y sube el SARIF como artefacto | Requiere `security-events: write` |
| `dependency-review` | Revisa dependencias nuevas con `fail-on-severity: high` | Solo se ejecuta en `pull_request` |
| `security-gate` | Aplica el umbral de severidad | Ver abajo |
| `repo-hygiene` | `node scripts/repo-hygiene.mjs --tracked` | Corre antes de `build` |
| `build` | `npm run build`, higiene de `.amplify/static`, comprobación de scripts en línea, ZIP y SHA-256, sube el artefacto | **Sin Environment ni secrets** |
| `deploy-preview` | Llama a `deploy.yml` con `environment: preview` | Concurrencia `deploy-preview` |
| `deploy-prod` | Llama a `deploy.yml` con `environment: production` | Concurrencia `deploy-prod`; `needs: deploy-preview` |

### Por qué `if: !cancelled() && needs.X.result == 'success'`

`dependency-review` se omite en `push` (estado `skipped`). Con el `if` por defecto, un job que dependa de uno omitido también se omite. Por eso `security-gate`, `build`, `deploy-preview` y `deploy-prod` usan `!cancelled()` con una comprobación explícita de `success` en cada dependencia. `security-gate` acepta además `skipped` en `dependency-review`. Si cualquier dependencia falla, el job no corre y la cadena se detiene.

### Gating de severidad (`security-gate`)

`scripts/check-severity.mjs` descarga el reporte de `npm audit`, el SARIF de CodeQL y consulta las alertas abiertas de secret scanning con el `GITHUB_TOKEN`.

- **Umbral:** `--threshold=high`. Falla si hay un hallazgo `high` o `critical`. Los valores admitidos son `high` y `critical`.
- `npm audit` mapea `moderate` a `medium`. Cualquier alerta abierta de secret scanning cuenta como `critical`.
- Si falta algún reporte, el job falla.
- Si la API de secret scanning responde 403 o 404 (el plan no la incluye), el paso emite una advertencia y evalúa solo `npm audit` y CodeQL.
- La salida lista fuente, ID y severidad. No imprime valores de secretos.

### `build` sin Environment

El job `build` no declara `environment`, así que no recibe `secrets.*` ni `vars.*` de ningún Environment. Sus pasos:

```yaml
- name: Compilar para Amplify
  run: npm run build            # next build --webpack; el adaptador escribe .amplify/
  env:
    NEXT_PUBLIC_COMMIT_SHA: ${{ github.sha }}   # público
    NEXT_TELEMETRY_DISABLED: '1'
- run: node scripts/repo-hygiene.mjs --dist .amplify/static
- run: node scripts/check-inline-scripts.mjs .amplify/static
- run: |
    (cd .amplify && zip -qry ../artifact.zip .)
    sha256sum artifact.zip > artifact.zip.sha256
```

- `next build --webpack` usa el adaptador nativo `@aws-amplifygen3/adapter-nextjs` (`adapterPath` en `next.config.mjs`). La guía oficial muestra `npx @aws-amplifygen3/adapter-nextjs` como comando de compilación; este repositorio usa `npm run build`, que es lo que declara `deploy.build` en `amplify.jsonc`, y la salida es la misma: `.amplify/` con `static/`, `compute/default/` y `deployment-manifest.json`.
- Se usa **webpack** y el **Pages Router** porque Turbopack y el App Router generan scripts en línea que la CSP (`script-src 'self'`) bloquearía. `check-inline-scripts.mjs` hace fallar el build si aparece uno.
- No se ejecuta `aws amplifygen3 var download`: el sitio no usa variables de Amplify, así que un único artefacto sirve para `preview` y `production`. Si algún día las usas, hay que compilar por entorno.
- Sube `artifact.zip` y `artifact.zip.sha256` como artefacto `amplify-artifact` con retención de 7 días.

## `deploy.yml` paso a paso

El job `deploy` declara `environment` con nombre y URL:

```yaml
environment:
  name: ${{ inputs.environment }}
  url: ${{ steps.deploy.outputs.environment_url }}
```

**Por qué el Environment se declara aquí y no en `ci.yml`:** el claim `sub` del token OIDC y los revisores requeridos salen del job que realmente se ejecuta dentro del workflow llamado. Con el Environment en este archivo, `sub` vale `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:<ENTORNO>` y `job_workflow_ref` apunta a `deploy.yml`, que es lo que fija la política de confianza ([05](05-oidc-iam.md)). Los secrets del Environment también los lee este job.

| Orden | Paso | Qué hace |
|---|---|---|
| 1 | Validar el entorno | Acepta solo `preview` o `production` |
| 2 | Checkout y Node.js | Sin `npm ci`: los scripts de despliegue solo usan módulos de Node.js |
| 3 | Descargar `amplify-artifact` | El mismo artefacto de `build`, sin recompilar |
| 4 | Verificar el SHA-256 | `sha256sum --check`. **Se hace antes de pedir credenciales**, así un artefacto alterado no llega a usar AWS |
| 5 | AWS CLI v2 con `amplifygen3` | Si `aws amplifygen3 help` falla en el runner, instala la CLI v2 oficial |
| 6 | Calcular el nombre de sesión | `scripts/session-name.mjs` produce `gh-r<RUN_ID>-<REPO>-<ACTOR>` (máximo 64 caracteres) |
| 7 | Diagnóstico (temporal) | Ver nota abajo |
| 8 | Credenciales de AWS por OIDC | `aws-actions/configure-aws-credentials` con `role-to-assume` de `secrets.AWS_ROLE_ARN`, `audience: sts.amazonaws.com`, sesión de 3600 s y `mask-aws-account-id: true` |
| 9 | Registrar trazabilidad | Imprime el nombre de sesión y la URL de la ejecución. Nada más |
| 10 | Desplegar en Amplify | `scripts/amplify-deploy.mjs artifact/artifact.zip` |
| 11 | Verificación posdespliegue | `scripts/verify-headers.mjs` sobre `SITE_URL`: HTTPS obligatorio y cabeceras de seguridad |

> **Paso temporal de diagnóstico.** `deploy.yml` incluye un paso que indica solo si llegan `AWS_ROLE_ARN`, `AWS_REGION` y `AMPLIFY_APP_NAME` ("presente" o "VACÍO") y si el ARN tiene formato válido, sin imprimir valores. Existe para resolver un problema de `role-to-assume` vacío y se quitará después. Si ves `VACÍO`, revisa que el Secret y las Variables estén en el **Environment** correcto, no en el repositorio.

Si la CLI termina con error o se agota el tiempo (`DEFAULT_TIMEOUT_MS`, 900 s), el job falla.

### El despliegue (`amplify-deploy.mjs`)

El script ejecuta:

```bash
aws amplifygen3 deploy --app <app> --env <entorno> --prebuilt artifact/artifact.zip \
  --region <region> --output json --no-cli-pager --color off
```

- `--env` va siempre explícito. Sin él, la CLI despliega en `preview`.
- Redacta lo que la CLI escribe en stderr (`redact.mjs`), de modo que no se imprimen ARN, IDs de cuenta ni claves.
- Extrae dos URL de la respuesta y las publica en `$GITHUB_ENV`, `$GITHUB_OUTPUT` y el resumen del job:

| Variable | Contenido | Ejemplo de forma |
|---|---|---|
| `SITE_URL` | URL del despliegue concreto | `https://<id>--tienda-ficticia-poc.amplify.app` |
| `ENVIRONMENT_URL` | URL del entorno | `https://tienda-ficticia-poc.amplify.app` (production) o `https://preview-<id>--tienda-ficticia-poc.amplify.app` (preview) |

### Por qué sí hay `environment.url`

En Amplify Hosting la URL contenía el ID de la app y se ocultaba. Las URL `amplify.app` de Gen 3 no contienen IDs de cuenta ni de app, así que son seguras de publicar. `deploy.yml` expone `environment_url` y GitHub la muestra en la página de despliegues del Environment.

### Valores del Environment

`secrets.AWS_ROLE_ARN` se enmascara en todo el registro. `vars.AWS_REGION` y `vars.AMPLIFY_APP_NAME` no son identificadores. Los pasos reciben los valores por `env:` o `with:`, nunca escritos en el workflow. Si un valor falta, el script indica solo el **nombre** de la variable ausente.

### Verificación posdespliegue

`verify-headers.mjs` lee `SITE_URL` y comprueba las cabeceras que `next.config.mjs` define: HSTS (`max-age` de al menos un año), CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` y `Permissions-Policy`. Para HTTPS acepta una redirección permanente de HTTP a HTTPS o que el puerto HTTP no responda: los dominios `.app` están en la lista de precarga HSTS de los navegadores. Imprime solo el nombre y el resultado de cada regla.

## Concurrencia

`deploy-preview` y `deploy-prod` tienen grupos propios con `cancel-in-progress: false`. Dos despliegues al mismo entorno se encolan en lugar de pisarse, como recomienda la guía de Amplify.

## Limitaciones de plan

En un repositorio **público** todo lo anterior es gratis. En uno **privado**:

- CodeQL, secret scanning, push protection y dependency review requieren GitHub Code Security y GitHub Secret Protection (antes, GitHub Advanced Security).
- Environments con revisores y rulesets requieren GitHub Pro, Team o Enterprise.
- Los minutos de runners alojados consumen la cuota del plan.

Alternativas y detalles en [14](14-migracion-repositorio-cliente.md).
