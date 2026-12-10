# 09. Solución de problemas

Cada entrada indica el síntoma, la causa y la corrección. Los logs de este proyecto no muestran IDs de cuenta, ARN ni claves; use los marcadores `<NOMBRE>` de esta guía y busque los valores reales en la consola de AWS.

Volver al [índice](README.md). Guía oficial del flujo: [Deploy with GitHub Actions](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html).

## 1. Errores de asunción de rol OIDC

### 1.1. `Not authorized to perform sts:AssumeRoleWithWebIdentity`

Es el error más común. Significa que la política de confianza del rol rechazó el token. Compare el token del job con las condiciones del rol (ver [05](05-oidc-iam.md)).

| Condición | Causa frecuente | Corrección |
|---|---|---|
| `sub` | El job no declara el environment esperado, o el nombre de organización o repositorio en la plantilla no coincide (mayúsculas incluidas). El `sub` esperado es `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:<ENTORNO>`. | Compruebe que el job interno de `deploy.yml` declara `environment: ${{ inputs.environment }}`. Revise `GitHubOrg`, `GitHubRepo` y `GitHubEnvironmentName` en `infra/parameters/<entorno>.json` (`preview.json` o `production.json`) y vuelva a desplegar el stack. |
| `sub` (el nombre del environment) | Se creó el GitHub Environment con otro nombre (por ejemplo, `prod`). | Los nombres deben ser exactamente `preview` y `production`. |
| `aud` | Se usó otra audiencia. | Mantenga `audience: sts.amazonaws.com` en `configure-aws-credentials`. |
| `job_workflow_ref` | `production` exige `<GITHUB_ORG>/<GITHUB_REPO>/.github/workflows/deploy.yml@refs/heads/main`. `preview` acepta `deploy.yml@refs/*` (pull requests y `main`). Falla si se movió o renombró `deploy.yml`, o si `production` se lanza desde otra rama. | Despliegue `production` desde `main` y mantenga la ruta del archivo. Si renombró el archivo, actualice la política de confianza. |
| `environment` | El claim `environment` no coincide con `GitHubEnvironmentName`. | Use el mismo nombre en el GitHub Environment y en el parámetro. |
| `ref` (solo `production`) | El job no se ejecuta sobre `refs/heads/main`. `preview` no exige `ref`. | Despliegue `production` solo desde `main`. |
| `repository_owner_id` o `repository_id` | Los IDs del parámetro no son los del repositorio actual (típico tras renombrar, transferir o copiar el repositorio). | Obtenga los IDs actuales (por ejemplo, con `gh api repos/<GITHUB_ORG>/<GITHUB_REPO> --jq '.id, .owner.id'`) y actualice los parámetros. |

Cómo diagnosticar:

1. En CloudTrail, busque el evento `AssumeRoleWithWebIdentity` con error (ver [10](10-pruebas-negativas-y-evidencias.md)).
2. Compare las condiciones del rol (IAM > Roles > `gh-poc-deploy-<ENTORNO>` > Trust relationships) con el nombre del environment y la rama de la ejecución.

### 1.2. `Credentials could not be loaded` y `role-to-assume` vacío

Mensajes típicos: `Credentials could not be loaded, please check your action inputs` o `Input required and not supplied: role-to-assume`.

- **Causas posibles:**
  1. El job no tiene `id-token: write`.
  2. `secrets.AWS_ROLE_ARN` llega **vacío**: el secret no existe en el GitHub Environment del job, está solo a nivel de repositorio, o el job no declara el environment.
  3. El nombre del environment no coincide (`preview` y `production`, en minúsculas).
- **Paso temporal de diagnóstico:** `deploy.yml` incluye el paso "Diagnóstico de secrets y variables del Environment". No imprime valores. Indica por cada dato (`AWS_ROLE_ARN`, `AWS_REGION`, `AMPLIFY_APP_NAME`) si está `presente` o `VACÍO`, y si el ARN tiene formato válido (sin espacios ni saltos de línea al pegarlo). Léalo en el log de la ejecución antes de tocar nada.
- **Corrección:**
  - Si dice `VACÍO`, cree el secret `AWS_ROLE_ARN` (y las variables `AWS_REGION` y `AMPLIFY_APP_NAME`) en **Settings > Environments > `<ENTORNO>`**, no a nivel de repositorio.
  - Si el formato no es válido, vuelva a pegar la salida `DeployRoleArn` del stack sin espacios ni saltos de línea.
  - Confirme que `deploy-preview`, `deploy-prod` y el job de `deploy.yml` declaran `permissions: id-token: write` y `contents: read`. Un workflow llamado no puede ampliar permisos que el llamador no concede.
- **Después:** cuando se resuelva, quite ese paso temporal de `deploy.yml`.

### 1.3. `Credentials ... not able to be retrieved ... id-token` o error al pedir el token

- **Causa:** el job se ejecuta en un pull request desde un fork o de `dependabot[bot]`, o con permisos reducidos. GitHub no entrega token OIDC a forks.
- **Corrección:** `deploy-preview` ya excluye forks y Dependabot. Despliega pull requests solo si la rama es del mismo repositorio, y `production` solo desde `main`.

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

### 2.1. `Falta la variable AMPLIFY_APP_NAME`, `AMPLIFY_ENV` o `AWS_REGION`

Los imprime `scripts/amplify-deploy.mjs` y el job termina en error.

- **Causas:**
  1. El valor no está definido en el GitHub Environment correcto.
  2. Está definido a nivel de repositorio y no en el environment.
  3. El job no declara el environment, por lo que no ve los valores.
  4. El nombre está mal escrito (hay distinción entre mayúsculas y minúsculas).
  5. Es un secret y se definió como variable, o al revés.
- **Corrección:**
  1. Abra **Settings > Environments > `<ENTORNO>`**.
  2. Defina `AWS_ROLE_ARN` como **Secret**, y `AWS_REGION` y `AMPLIFY_APP_NAME` como **Variables**.
  3. El nombre de la app es `tienda-ficticia-poc`. El ARN sale de la salida `DeployRoleArn` del stack `environment` (ver [03](03-despliegue-infraestructura.md) y [12](12-valores-y-datos-sensibles.md)). `AMPLIFY_ENV` lo fija el workflow con el input `environment`.
  4. Vuelva a ejecutar el job (**Re-run jobs**).

### 2.2. `AWS_ROLE_ARN` vacío o error de `role-to-assume`

- **Causa y corrección:** ver 1.2.

### 2.3. `Falta la variable SITE_URL`

Lo imprime `scripts/verify-headers.mjs`.

- **Causa:** el paso de despliegue falló antes de escribir `SITE_URL` en `$GITHUB_ENV`, o la CLI no devolvió ninguna URL `amplify.app`.
- **Corrección:** revise primero el error del paso "Desplegar en Amplify (prebuilt)". Ambos pasos deben estar en el mismo job.

### 2.4. `SITE_URL debe usar https`

- **Causa:** la URL que devolvió la CLI no empieza por `https://`.
- **Corrección:** revise la salida del paso de despliegue; no edite `SITE_URL` a mano.

### 2.5. Los secrets del environment no llegan al workflow reutilizable

- **Causa:** el environment se declaró en el job llamador (que no lo admite) en lugar del job interno.
- **Corrección:** en este proyecto, `environment` se declara en el job de `deploy.yml`, y los secrets se leen allí. Si prefiere pasarlos desde el llamador, declárelos en `workflow_call` (`secrets:`) y páselos con `secrets:` en el job llamador.

### 2.6. En `security-gate`: error al consultar secret scanning

- **Causa:** la API devuelve `403` o `404` (la función no está habilitada o el plan no la incluye).
- **Corrección:** habilite secret scanning en **Settings > Advanced Security**, o consulte las limitaciones de plan en [14](14-migracion-repositorio-cliente.md).

## 3. Errores de despliegue en Amplify (Gen 3)

### 3.1. La CLI no conoce `amplifygen3`

- **Síntoma:** `aws: error: argument command: Invalid choice` o falla el paso "AWS CLI v2 con amplifygen3".
- **Causa:** la imagen del runner trae una AWS CLI v2 anterior a `amplifygen3`.
- **Corrección:** el paso instala la versión actual desde el instalador oficial de AWS cuando `aws amplifygen3 help` falla. Si aun así falla, revise que el runner tenga salida a `awscli.amazonaws.com`. En su equipo local, actualice la AWS CLI v2.

### 3.2. `Output directory not found`

- **Causa:** `aws amplifygen3 deploy --prebuilt` no encontró la salida compilada. Lo habitual es que el build no generó `.amplify/` (falta el adaptador, o se usó una versión de Next.js anterior a la 16.2) o que `artifact.zip` no tiene `deployment-manifest.json`, `static/` y `compute/default/` en la raíz.
- **Corrección:**
  1. Confirme que `next.config.mjs` define `adapterPath` con `@aws-amplifygen3/adapter-nextjs` y que `output_directory` de `amplify.jsonc` es `.amplify`.
  2. Revise el paso "Compilar para Amplify" en el log: el build debe terminar sin errores.
  3. Empaquete desde dentro de `.amplify` (`cd .amplify && zip -qry ../artifact.zip .`), no la carpeta completa.
  4. En local: `npm run build` y `unzip -l artifact.zip`.

### 3.3. `AccessDeniedException` de amplifygen3 por una acción que falta

- **Causa más probable:** la lista de acciones IAM del rol de despliegue se armó con la documentación, pero no se pudo probar sin cuenta. La CLI puede llamar a una acción que `environment.yaml` no incluye. También puede ser que el nombre de la app, la región o el entorno no coincidan con el ARN del rol (`.../app/<app>/environment/<entorno>`).
- **Cómo encontrar la acción que falta:**
  1. En CloudTrail > Event history, filtre por **Event source** `amplifygen3.amazonaws.com` (o busque en el grupo de logs del trail) y por **User name** igual al nombre de sesión `gh-r<RUN_ID>-...`.
  2. Abra el evento con `errorCode` `AccessDenied...`. `eventName` es la acción; `requestParameters` o el mensaje de error indican el recurso.
  3. Decida si la acción es de despliegue (por ejemplo, otra de lectura de despliegues) y añádala a `infra/templates/environment.yaml` con el recurso más acotado posible. No use `*` salvo que la acción no admita permisos a nivel de recurso, y deje la justificación escrita.
  4. Respete el `Deny` explícito (crear o borrar apps y entornos, variables, firewall, control de acceso): un `Deny` gana a cualquier `Allow`.
  5. Vuelva a desplegar el stack del entorno y repita la ejecución.
- La alarma `gh-amplify-poc-<entorno>-denied-role-actions` avisa de estos rechazos (filtra `eventSource = "amplify*"`).

### 3.4. Se desplegó en `preview` en lugar de `production` (o al revés)

- **Causa:** se ejecutó `aws amplifygen3 deploy` sin `--env`. La CLI usa `preview` por defecto.
- **Corrección:** el pipeline siempre pasa `--env` (lo construye `scripts/amplify-deploy.mjs` a partir de `AMPLIFY_ENV`). Si lo hizo a mano, repita el comando con `--env production` y revise con `aws amplifygen3 deployment list --env <entorno>`. Para deshacer un despliegue equivocado en `production`, ver la reversión en [07](07-promocion-produccion.md).

### 3.5. Tiempo de espera agotado (`DeployTimeout`)

- **Causa:** la CLI no terminó en 900 s (el límite de `amplify-deploy.mjs`).
- **Corrección:** revise el estado en la consola de Amplify (**Deployments**). Si terminó correctamente, repita solo la verificación; si no, vuelva a ejecutar el job. Si se repite, abra un caso con AWS Support.

### 3.6. La CLI termina con error de despliegue

- **Causa:** Amplify rechazó el contenido o se canceló el despliegue.
- **Corrección:** el log muestra el stderr de la CLI con ARN, IDs y claves ya redactados. Si necesita más detalle, ejecute `aws amplifygen3 deployment list --env <entorno>` con credenciales de la persona operadora. Vuelva a ejecutar el job. `concurrency` serializa los despliegues del pipeline, pero no los hechos desde fuera.

### 3.7. La verificación posdespliegue falla

La salida lista cada comprobación con `OK` o `FALLA` y el motivo.

| Motivo | Causa | Corrección |
|---|---|---|
| `<Cabecera> ausente` | Las cabeceras no llegaron o aún no se propagaron. | Espere unos minutos (hay 3 intentos con 10 s). Revise `headers()` en `next.config.mjs`: en Gen 3 no hay otra forma de definirlas. |
| `Content-Security-Policy permite unsafe-inline o unsafe-eval en scripts` | Se modificó la CSP. | Quite `unsafe-inline` y `unsafe-eval` de `script-src` (ver [06](06-waf-seguridad.md)). |
| `Strict-Transport-Security con max-age menor de 31536000` | Se cambió el valor. | Restaure `max-age=31536000; includeSubDomains`. |
| `Redireccion-HTTPS: ...` | HTTP no redirige de forma permanente ni queda sin respuesta. | Repita; los dominios `.app` están precargados en HSTS, así que lo normal es que HTTP no responda. |
| `no se pudo consultar el sitio` | Error de red o despliegue sin propagar. | Vuelva a ejecutar el job. |

### 3.8. La CSP bloquea scripts y `check-inline-scripts` falla

- **Síntoma en el navegador:** la página carga pero no funciona, y la consola muestra `Refused to execute inline script because it violates the following Content Security Policy directive: "script-src 'self'"`.
- **Síntoma en CI:** el paso "Sin scripts en línea (compatibilidad con la CSP)" falla e indica el archivo y la línea.
- **Causa:** un `<script>` ejecutable en línea o un manejador como `onclick=`. Lo producen el App Router, Turbopack o código propio.
- **Corrección:**
  1. Mantenga **Pages Router** y `next build --webpack` (ver [06](06-waf-seguridad.md)).
  2. Mueva el script en línea a un archivo `.js` propio, o quite el manejador y use un listener.
  3. No relaje `script-src` con `unsafe-inline` para tapar el síntoma.
  4. En local: `npm run build && node scripts/check-inline-scripts.mjs .amplify/static`.

### 3.9. Solicitudes legítimas devueltas con HTTP 403

- **Causa:** con firewall propio en `BLOCK`, una regla bloquea tráfico legítimo. La regla geográfica bloquea siempre lo que no venga de `CO` y `US`.
- **Corrección:** revise el grupo `aws-waf-logs-tienda-ficticia-poc` (`us-east-1`) en Logs Insights, identifique la regla y siga [06](06-waf-seguridad.md). Para volver rápido a observar sin bloquear, ponga `WafRuleActionMode` en `COUNT` (la regla geográfica seguirá bloqueando) o desasocie el firewall con `aws amplifygen3 app edit --app tienda-ficticia-poc --firewall-web-acl ""`.

### 3.10. El firewall no se asocia

- **Síntoma:** `aws amplifygen3 app edit --firewall-web-acl` devuelve error, o la consola no muestra el firewall.
- **Causas y correcciones:**
  1. **Plan:** el firewall propio requiere el plan Pro de Amplify o superior ([Pricing and spend limits](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html)). Cambie el plan o use solo el firewall administrado.
  2. **Región o ámbito:** el Web ACL debe ser de ámbito `CLOUDFRONT` y estar en `us-east-1`. El stack `firewall` rechaza otra región.
  3. **ARN:** use la salida `WebAclArn` del stack, sin espacios.
  4. **Credenciales:** el rol de despliegue de GitHub tiene un `Deny` en `AssociateWebACL`. Use credenciales de la persona operadora.
  5. **Un Web ACL por app:** si ya hay otro asociado, el comando lo reemplaza. Revise cuál es el vigente.
  6. **Tópico SNS:** si falla el stack `firewall`, confirme `NOTIFICATION_TOPIC_ARN` (salida `NotificationTopicArn` del stack de `production`, en `us-east-1`).

## 4. Otros fallos del pipeline

### 4.1. `repo-hygiene` falla

- **Síntoma:** salida con líneas `archivo:línea:tipo` (por ejemplo, `account-id`, `email`, `forbidden-file`).
- **Causa:** hay un valor sensible, un archivo local versionado o un patrón inseguro en un workflow.
- **Corrección:** quite el valor y sustitúyalo por un marcador `<NOMBRE>`. Reproduzca en local con `node scripts/repo-hygiene.mjs --tracked`. Si el valor ya llegó al historial, siga [13](13-lista-previa-publicacion.md).

### 4.2. `security-gate` falla

- **Causa:** hay un hallazgo `high` o crítico de `npm audit`, CodeQL o secret scanning.
- **Corrección:** corrija o descarte con justificación (ver [06](06-waf-seguridad.md)).

### 4.3. `deploy-prod` no inicia

- **Causa:** espera la aprobación de los revisores requeridos, `deploy-preview` falló, o la ejecución no es de `main` (en pull requests `deploy-prod` no se ejecuta).
- **Corrección:** apruebe en **Review deployments**, corrija `deploy-preview`, o ejecute sobre `main` ([07](07-promocion-produccion.md)).

### 4.4. El artefacto no se encuentra al desplegar

- **Causa:** al volver a ejecutar una ejecución antigua, el artefacto `amplify-artifact` ya expiró (se conserva 7 días).
- **Corrección:** siga el caso B de [07](07-promocion-produccion.md).
