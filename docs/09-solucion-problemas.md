# 09. Solución de problemas

Cada entrada indica el síntoma, la causa y la corrección. Los logs de este proyecto no muestran IDs de cuenta, ARN, ID de aplicación ni la URL; use los marcadores `<NOMBRE>` de esta guía y busque los valores reales en la consola de AWS.

Volver al [índice](README.md).

## 1. Errores de asunción de rol OIDC

### 1.1. `Not authorized to perform sts:AssumeRoleWithWebIdentity`

Es el error más común. Significa que la política de confianza del rol rechazó el token. Compare el token del job con las condiciones del rol (ver [05](05-oidc-iam.md)).

| Condición | Causa frecuente | Corrección |
|---|---|---|
| `sub` | El job no declara el environment esperado, o el nombre de organización o repositorio en la plantilla no coincide (mayúsculas incluidas). El `sub` esperado es `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:<ENTORNO>`. | Compruebe que el job interno de `deploy.yml` declara `environment: ${{ inputs.environment }}`. Revise `GitHubOrg`, `GitHubRepo` y `GitHubEnvironmentName` en `infra/parameters/<entorno>.json` y vuelva a desplegar el stack. |
| `sub` (el nombre del environment) | Se creó el GitHub Environment con otro nombre (por ejemplo, `prod`). | Los nombres deben ser exactamente `test` y `production`. |
| `aud` | Se usó otra audiencia. | Mantenga `audience: sts.amazonaws.com` en `configure-aws-credentials`. |
| `job_workflow_ref` | El rol exige `<GITHUB_ORG>/<GITHUB_REPO>/.github/workflows/deploy.yml@refs/heads/main`. Falla si el despliegue se lanza desde otra rama o si se movió o renombró `deploy.yml`. | Despliegue desde `main` y mantenga la ruta del archivo. Si renombró el archivo, actualice la política de confianza. |
| `environment` | El claim `environment` no coincide con `GitHubEnvironmentName`. | Use el mismo nombre en el GitHub Environment y en el parámetro. |
| `ref` (solo producción) | El job no se ejecuta sobre `refs/heads/main`. | Despliegue producción solo desde `main`. |
| `repository_owner_id` o `repository_id` | Los IDs del parámetro no son los del repositorio actual (típico tras renombrar, transferir o copiar el repositorio). | Obtenga los IDs actuales (por ejemplo, con `gh api repos/<GITHUB_ORG>/<GITHUB_REPO> --jq '.id, .owner.id'`) y actualice los parámetros. |

Cómo diagnosticar:

1. En CloudTrail, busque el evento `AssumeRoleWithWebIdentity` con error (ver [10](10-pruebas-negativas-y-evidencias.md)).
2. Compare las condiciones del rol (IAM > Roles > `gh-poc-deploy-<ENTORNO>` > Trust relationships) con el nombre del environment y la rama de la ejecución.

### 1.2. `Could not load credentials` o `Credentials could not be loaded, please check your action inputs`

- **Causa:** el job no tiene `id-token: write`, o no recibió el secret `AWS_ROLE_ARN`.
- **Corrección:**
  - Confirme que `deploy-test` y `deploy-prod` en `ci.yml` y el job de `deploy.yml` declaran `permissions: id-token: write` y `contents: read`. El workflow llamado no puede ampliar permisos que el llamador no concede.
  - Confirme que el job declara el environment (de lo contrario `secrets.AWS_ROLE_ARN` llega vacío).

### 1.3. `Credentials ... not able to be retrieved ... id-token` o error al pedir el token

- **Causa:** el job se ejecuta en un pull request desde un fork o con permisos reducidos. GitHub no entrega token OIDC en esos casos.
- **Corrección:** los despliegues solo corren con `push` o `workflow_dispatch` sobre `main`. No se despliega desde forks.

### 1.4. `Invalid identity token` o `No OpenIDConnect provider found`

- **Causa:** no existe el proveedor OIDC en la cuenta o región, o el stack del rol apunta a un proveedor distinto.
- **Corrección:** despliegue el stack del proveedor (`deploy-iac.sh oidc`) o use `ExistingOidcProviderArn` si ya hay uno. Ver [03](03-despliegue-infraestructura.md).

### 1.5. Duración de sesión: `The requested DurationSeconds exceeds the MaxSessionDuration`

- **Causa:** `role-duration-seconds` del workflow (3600) es mayor que la duración máxima del rol, o el rol se creó con otro valor.
- **Corrección:** `MaxSessionDurationSeconds` debe ser `3600` (el valor por defecto y el único permitido en la plantilla). Si lo cambió, vuelva a 3600 y redespliegue el stack.

### 1.6. `Session name ... invalid`

- **Causa:** el nombre de sesión incluye caracteres no permitidos o excede 64 caracteres.
- **Corrección:** `scripts/session-name.mjs` genera `gh-r<RUN_ID>-<repositorio>-<usuario>` y lo recorta a 64 caracteres. Si falla, confirme que el paso "Calcular el nombre de sesión" recibe `REPOSITORY`, `RUN_ID` y `ACTOR`. El script termina con `Falta la variable RUN_ID` si falta ese valor.

## 2. Variables o secrets ausentes

Los scripts indican **solo el nombre** de lo que falta, nunca su valor.

### 2.1. `Falta la variable AMPLIFY_APP_ID`, `AMPLIFY_BRANCH_NAME` o `AWS_REGION`

Los imprime `scripts/amplify-deploy.mjs` y el job termina en error.

- **Causas:**
  1. El valor no está definido en el GitHub Environment correcto.
  2. Está definido a nivel de repositorio y no en el environment.
  3. El job no declara el environment, por lo que no ve los valores.
  4. El nombre está mal escrito (hay distinción entre mayúsculas y minúsculas).
  5. Es un secret y se definió como variable, o al revés.
- **Corrección:**
  1. Abra **Settings > Environments > `<ENTORNO>`**.
  2. Defina `AMPLIFY_APP_ID` como **Secret**, `AMPLIFY_BRANCH_NAME` y `AWS_REGION` como **Variables**.
  3. Copie los valores de las salidas del stack `environment` (ver [03](03-despliegue-infraestructura.md) y [12](12-valores-y-datos-sensibles.md)). La rama es `main`.
  4. Vuelva a ejecutar el job (**Re-run jobs**).

### 2.2. `AWS_ROLE_ARN` vacío o error de `role-to-assume`

- **Causa:** el secret no existe en el environment. Un valor vacío provoca el error `Input required and not supplied: role-to-assume` o un error de credenciales.
- **Corrección:** cree el secret `AWS_ROLE_ARN` en **Settings > Environments > `<ENTORNO>` > Environment secrets** con la salida `DeployRoleArn` del stack.

### 2.3. `Falta la variable SITE_URL`

Lo imprime `scripts/verify-headers.mjs`.

- **Causa:** el paso de despliegue falló antes de escribir `SITE_URL` en `$GITHUB_ENV`, o los pasos no están en el mismo job.
- **Corrección:** revise primero el error del paso "Desplegar en Amplify". Ambos pasos deben estar en el mismo job.

### 2.4. `SITE_URL debe usar https`

- **Causa:** la URL compuesta no empieza por `https://`.
- **Corrección:** revise `AMPLIFY_BRANCH_NAME` y el dominio de la app; no edite `SITE_URL` a mano.

### 2.5. Los secrets del environment no llegan al workflow reutilizable

- **Causa:** el environment se declaró en el job llamador (que no lo admite) en lugar del job interno.
- **Corrección:** en este proyecto, `environment` se declara en el job de `deploy.yml`, y los secrets se leen allí. Si prefiere pasarlos desde el llamador, declárelos en `workflow_call` (`secrets:`) y páselos con `secrets:` en el job llamador.

### 2.6. En `security-gate`: error al consultar secret scanning

- **Causa:** la API devuelve `403` o `404` (la función no está habilitada o el plan no la incluye).
- **Corrección:** habilite secret scanning en **Settings > Advanced Security**, o consulte las limitaciones de plan en [14](14-migracion-repositorio-cliente.md).

## 3. Errores de despliegue en Amplify

### 3.1. Rama inexistente: `NotFoundException` en `CreateDeployment`

- **Causa:** `AMPLIFY_BRANCH_NAME` no coincide con la rama creada. En este proyecto la rama de las dos apps es `main`.
- **Corrección:** corrija la variable `AMPLIFY_BRANCH_NAME` del environment. Confirme la rama en la consola de Amplify (**App > Hosting > Branches**).

### 3.2. `AccessDeniedException` en Amplify

- **Causa:**
  - el `AMPLIFY_APP_ID` pertenece a la app de **otro** entorno (por ejemplo, el rol de pruebas con el ID de producción). Es una protección deseada;
  - o la región (`AWS_REGION`) no coincide con la de la app.
- **Corrección:** use los valores de las salidas del stack del mismo entorno. El rol de cada entorno solo puede operar en su app.

### 3.3. `La carga del ZIP falló` (`UploadError`)

- **Causa:** la URL de carga (`zipUploadUrl`) **expiró** o se rechazó el archivo. La URL tiene una vida corta y se genera en cada ejecución.
- **Corrección:** vuelva a ejecutar el job (**Re-run jobs**). Si se repite, confirme que `artifact.zip` no está vacío ni dañado (el paso de verificación de SHA-256 debe pasar) y que el ZIP tiene `index.html` en la raíz.

### 3.4. `Tiempo de espera agotado (600 s)` (`DeployTimeout`)

- **Causa:** el despliegue no llegó a un estado final en 600 s. El script consulta el estado cada 5 s.
- **Corrección:**
  1. Revise el estado del trabajo en la consola de Amplify (**App > Hosting > Deployments**).
  2. Si el despliegue terminó correctamente después, solo repita la verificación; si sigue pendiente, vuelva a ejecutar el job.
  3. Si se repite, abra un caso con AWS Support.

### 3.5. `El despliegue terminó con estado FAILED` o `CANCELLED` (`DeployFailed`)

- **Causa:** Amplify rechazó el contenido o se canceló el trabajo.
- **Corrección:** revise el detalle en la consola de Amplify. Vuelva a ejecutar el job. Si hay otro despliegue simultáneo en la misma rama, espere a que termine: `concurrency` serializa los despliegues del pipeline, pero no los hechos desde fuera.

### 3.6. La verificación posdespliegue falla

La salida lista cada comprobación con `OK` o `FALLA` y el motivo. Ejemplos:

| Motivo | Causa | Corrección |
|---|---|---|
| `<Cabecera> ausente` | Las cabeceras personalizadas no se aplicaron aún o no están en la app. | Espere unos minutos (hay 3 intentos con 10 s). Revise `CustomHeaders` en la app de Amplify y la plantilla `environment.yaml`. |
| `Content-Security-Policy permite unsafe-inline o unsafe-eval en scripts` | Se modificó la CSP. | Quite `unsafe-inline` y `unsafe-eval` de `script-src` (ver [06](06-waf-seguridad.md)). |
| `Strict-Transport-Security con max-age menor de 31536000` | Se cambió el valor. | Restaure `max-age=31536000; includeSubDomains`. |
| `Redireccion-HTTPS: HTTP no responde con redirección permanente` | La app no redirige HTTP o el dominio aún no está listo. | Repita; verifique en la consola de Amplify que el dominio está activo. |
| `no se pudo consultar el sitio` | Error de red o dominio sin propagar. | Vuelva a ejecutar el job. |

### 3.7. Solicitudes legítimas devueltas con HTTP 403 en producción

- **Causa:** una regla del firewall en modo BLOCK está bloqueando tráfico legítimo.
- **Corrección:** revise el grupo `aws-waf-logs-gh-amplify-poc-production` en Logs Insights, identifique la regla y siga el procedimiento de exclusión justificada de [06](06-waf-seguridad.md).

## 4. Otros fallos del pipeline

### 4.1. `repo-hygiene` falla

- **Síntoma:** salida con líneas `archivo:línea:tipo` (por ejemplo, `account-id`, `email`, `forbidden-file`).
- **Causa:** hay un valor sensible, un archivo local versionado o un patrón inseguro en un workflow.
- **Corrección:** quite el valor y sustitúyalo por un marcador `<NOMBRE>`. Reproduzca en local con `node scripts/repo-hygiene.mjs --tracked`. Si el valor ya llegó al historial, siga [13](13-lista-previa-publicacion.md).

### 4.2. `security-gate` falla

- **Causa:** hay un hallazgo `high` o crítico de `npm audit`, CodeQL o secret scanning.
- **Corrección:** corrija o descarte con justificación (ver [06](06-waf-seguridad.md)).

### 4.3. `deploy-prod` no inicia

- **Causa:** espera la aprobación de los revisores requeridos, `deploy-test` falló, o la ejecución no es de `main`.
- **Corrección:** apruebe en **Review deployments**, corrija `deploy-test`, o ejecute sobre `main` ([07](07-promocion-produccion.md)).

### 4.4. El artefacto no se encuentra al desplegar

- **Causa:** al volver a ejecutar una ejecución antigua, el artefacto `static-artifact` ya expiró (se conserva 7 días).
- **Corrección:** siga el caso B de reversión en [07](07-promocion-produccion.md).
