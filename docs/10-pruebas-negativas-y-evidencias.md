# 10. Pruebas negativas y evidencias

Esta guía reúne las pruebas de integración manuales del proyecto. Cada prueba indica el procedimiento y la evidencia esperada. Las pruebas contra AWS y GitHub las ejecuta la persona operadora; no forman parte de `npm test`.

> **Regla de la evidencia.** Este repositorio es público. Toda evidencia que guardes aquí o en un ticket debe usar solo Marcadores_Posicion con forma `<NOMBRE>`: `<ACCOUNT_ID>`, `<RUN_ID>`, `<GITHUB_ORG>`, `<GITHUB_REPO>`, `<BRANCH>`, `<ROLE_ARN>`, `<TOPIC_ARN>`. Antes de publicar una captura o un fragmento de log, sustituye cada identificador real. El nombre de la app (`tienda-ficticia-poc`) y sus URL `amplify.app` no son sensibles. Ver [12-valores-y-datos-sensibles.md](12-valores-y-datos-sensibles.md).

## Requisitos de las pruebas

- Las plantillas están desplegadas, la app de Amplify Gen 3 existe (`aws amplifygen3 create`) y los Secrets y Variables de los GitHub Environments `preview` y `production` están cargados (ver [03](03-despliegue-infraestructura.md) y [02](02-requisitos-previos.md)).
- Tienes `gh` autenticado, `aws` con credenciales de la persona operadora y `jq`.
- Las pruebas contra el sitio se hacen solo contra tu propio despliegue.
- Las muestras sensibles de la prueba 11 se construyen al momento. Nunca se escriben completas en un archivo versionado.
- La lista exacta de acciones IAM que llama `aws amplifygen3 deploy` no se pudo probar sin una cuenta. La primera ejecución real la valida: si falta un permiso, el job falla con `AccessDenied` y CloudTrail nombra la acción. Revisa esa ejecución antes de dar por buenas las pruebas siguientes.

## Índice de pruebas

| N.º | Prueba | Evidencia principal |
|---|---|---|
| 1 | Despliegue en `preview` y `production` con el mismo commit | Versión idéntica por HTTPS |
| 2 | Job sin el Environment `production` o desde una rama no autorizada | AWS rechaza `AssumeRoleWithWebIdentity` |
| 3 | Rol de `preview` contra el entorno `production` | `implicitDeny` en el simulador de IAM |
| 4 | CSP y cabeceras en el navegador | Consola sin errores de CSP |
| 5 | Firewall administrado de Amplify | Solicitud con patrón de ataque rechazada |
| 6 | Firewall propio (opcional) | Reglas en el registro `aws-waf-logs-<app>` |
| 7 | Secreto ficticio en un commit | Push protection o fallo de `repo-hygiene` |
| 8 | `deploy-prod` en espera y rama distinta de `main` | Job en `Waiting` y acceso denegado |
| 9 | Alarma en `ALARM` con notificación SNS | Correo recibido y estado de la alarma |
| 10 | Comparación del SHA-256 del artefacto | Misma suma en `build`, `deploy-preview` y `deploy-prod` |
| 11 | Verificacion_Higiene ante muestras sensibles | Job `repo-hygiene` en rojo |
| 12 | Pull request desde un fork y desde el mismo repositorio | Fork sin despliegue; mismo repositorio solo en `preview` |
| 13 | Secrets y variables dentro del workflow reutilizable | Asunción de rol correcta |
| 14 | Revisión de un registro público de ejecución | Sin ID de cuenta ni ARN |
| 15 | Marcador sin sustituir en la IaC | `deploy-iac.sh` lo rechaza |

Después de las pruebas siguen la [correlación con CloudTrail](#correlación-entre-github-actions-y-cloudtrail) y la [confirmación de la suscripción SNS](#confirmación-de-la-suscripción-al-tópico).

---

## 1. Despliegue en preview y producción con el mismo commit

**Procedimiento**

1. Haz un cambio mínimo en una rama del repositorio y abre un pull request. Cuando pasen las verificaciones de `ci.yml` y se apruebe, haz merge a `main`.
2. En **Actions** abre la ejecución de `ci` disparada por el push a `main`.
3. Comprueba que `deploy-preview` termina en verde. Luego `deploy-prod` queda en espera de aprobación (ver prueba 8). Aprueba como revisor requerido.
4. Obtén el commit esperado:

   ```bash
   git rev-parse HEAD
   ```

5. Obtén la URL de cada entorno. Aparece en el resumen del job (paso "Desplegar en Amplify") y en la página **Deployments** del repositorio, porque el workflow define `environment.url`. Tiene esta forma:

   ```text
   preview     https://preview-<ID>--tienda-ficticia-poc.amplify.app
   production  https://tienda-ficticia-poc.amplify.app
   ```

6. Consulta cada página por HTTPS:

   ```bash
   curl -sS https://tienda-ficticia-poc.amplify.app/ | grep -o 'data-testid="version">[^<]*'
   ```

   La página muestra `Versión: <commit>`. El build la rellena con `NEXT_PUBLIC_COMMIT_SHA`, que vale `github.sha`.

**Evidencia esperada**

- `deploy-preview` y `deploy-prod` en verde en la misma ejecución.
- El paso "Verificación posdespliegue" imprime `OK` por cada regla de cabeceras y termina con "todas las reglas se cumplen". Ese paso exige HTTPS (redirección permanente o puerto HTTP sin respuesta). No compara el commit.
- La versión mostrada por `preview` y por `production` coincide con `git rev-parse HEAD`.

```text
preview     https://preview-<ID>--tienda-ficticia-poc.amplify.app  -> version: <COMMIT_SHA>
production  https://tienda-ficticia-poc.amplify.app                -> version: <COMMIT_SHA>
```

---

## 2. Prueba negativa: asumir el rol de producción sin el Environment correcto

La Politica_Confianza del rol de producción exige `sub = repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:production`, `ref = refs/heads/main` y `job_workflow_ref` igual a `<GITHUB_ORG>/<GITHUB_REPO>/.github/workflows/deploy.yml@refs/heads/main`. Hay dos formas de incumplirla.

### 2a. Job con un Environment distinto de `production`

El secret `AWS_ROLE_ARN` solo existe dentro de los Environments, así que un job sin Environment no puede leerlo. Para la prueba se usa un Environment temporal.

1. Crea el Environment temporal en **Settings > Environments > New environment**, con nombre `negative-test`. Sin revisores.
2. Dentro de él, en **Secrets**, crea `AWS_ROLE_ARN` con el ARN del rol de producción (salida `DeployRoleArn` del stack `gh-amplify-poc-production-environment`). Pégalo en la interfaz. No lo pases como argumento de un comando.
3. Crea una rama `prueba-negativa` y, solo en esa rama, un workflow temporal `.github/workflows/negative-test.yml`:

   ```yaml
   name: negative-test
   on: workflow_dispatch
   permissions:
     contents: read
   jobs:
     assume:
       runs-on: ubuntu-24.04
       environment: negative-test
       permissions:
         id-token: write
         contents: read
       steps:
         - uses: aws-actions/configure-aws-credentials@<SHA_DE_40_CARACTERES> # misma versión que deploy.yml
           with:
             role-to-assume: ${{ secrets.AWS_ROLE_ARN }}
             aws-region: <AWS_REGION>
             audience: sts.amazonaws.com
             role-session-name: gh-r${{ github.run_id }}-prueba-negativa
   ```

   Copia el SHA de `aws-actions/configure-aws-credentials` de `.github/workflows/deploy.yml`. La Verificacion_Higiene falla con acciones sin fijar.
4. Ejecútalo con **Actions > negative-test > Run workflow** sobre la rama `prueba-negativa`.

**Evidencia esperada**

- El paso falla con `Not authorized to perform sts:AssumeRoleWithWebIdentity`.
- El `sub` emitido es `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:negative-test`, distinto del que exige la política. Además el `job_workflow_ref` apunta a `negative-test.yml`, no a `deploy.yml`.
- CloudTrail registra el evento con `errorCode` `AccessDenied` y el filtro de métricas suma a `DeniedDeployRoleActions` en `GhAmplifyPoc/production`.

### 2b. Job sin Environment

Quita la línea `environment: negative-test` del workflow temporal. Sin Environment el job no puede leer el secret del Environment, así que crea un secret de repositorio temporal `AWS_ROLE_ARN` con el mismo ARN (pégalo en la interfaz) y ejecuta el workflow.

**Evidencia esperada**

- El `sub` es `repo:<GITHUB_ORG>/<GITHUB_REPO>:ref:refs/heads/<BRANCH>` y AWS rechaza la asunción con `AccessDenied`.
- Borra el secret de repositorio al terminar. No debe quedar ningún secret a nivel de repositorio.

### 2c. Rama no autorizada que pide el Environment `production`

1. En la rama `prueba-negativa`, pon `environment: production` en el workflow temporal.
2. Ejecútalo sobre esa rama.

**Evidencia esperada**

- El job no arranca. GitHub informa que la rama no puede desplegar en `production` por las deployment branches del Environment (limitadas a `main`).
- No existe evento `AssumeRoleWithWebIdentity` en CloudTrail para esa ejecución. GitHub nunca emitió el token.

### Limpieza de la prueba

1. Elimina la rama `prueba-negativa` (con el workflow temporal).
2. Elimina el Environment `negative-test` en **Settings > Environments**. Esto borra su secret.
3. No hagas merge de esa rama.

---

## 3. Prueba negativa: el rol de preview no puede desplegar en production

La Politica_Permisos del rol `gh-poc-deploy-preview` limita `amplifygen3:CreateDeployment` al ARN del entorno `preview`. El simulador de IAM lo comprueba con tus credenciales de operadora y sin ejecutar nada en Amplify.

```bash
aws iam simulate-principal-policy \
  --policy-source-arn <PREVIEW_ROLE_ARN> \
  --action-names amplifygen3:CreateDeployment amplifygen3:GetEnvironment \
  --resource-arns arn:aws:amplifygen3:<AWS_REGION>:<ACCOUNT_ID>:app/tienda-ficticia-poc/environment/production \
  --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output table
```

Repite con `.../environment/preview` como control. Comprueba también una acción que el rol niega de forma explícita:

```bash
aws iam simulate-principal-policy \
  --policy-source-arn <PREVIEW_ROLE_ARN> \
  --action-names amplifygen3:DeleteApp amplifygen3:AssociateWebACL \
  --resource-arns arn:aws:amplifygen3:<AWS_REGION>:<ACCOUNT_ID>:app/tienda-ficticia-poc \
  --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output table
```

**Evidencia esperada**

```text
amplifygen3:CreateDeployment   implicitDeny     (entorno production)
amplifygen3:GetEnvironment     implicitDeny     (entorno production)
amplifygen3:CreateDeployment   allowed          (entorno preview, control)
amplifygen3:GetEnvironment     allowed          (entorno preview, control)
amplifygen3:DeleteApp          explicitDeny
amplifygen3:AssociateWebACL    explicitDeny
```

Los ARN reales los obtienes de las salidas de los stacks. No los copies a archivos del repositorio. Si el simulador no reconoce el prefijo `amplifygen3` en tu cuenta, anótalo como limitación y comprueba el resultado con un despliegue real (prueba 1) y con CloudTrail.

Esta prueba no cubre los permisos con `Resource: "*"` (`CreateSourceUpload` y `GetSourceUpload`). Esas dos acciones no admiten permisos a nivel de recurso, y el rol de `preview` y el de `production` pueden llamarlas igual.

---

## 4. CSP y cabeceras de seguridad en el navegador

Las cabeceras salen de `headers()` en `next.config.mjs`, y Amplify las aplica en el borde. La CSP es `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`.

**Procedimiento**

1. Abre `https://tienda-ficticia-poc.amplify.app` en un navegador y abre las herramientas de desarrollo.
2. En **Network**, selecciona el documento principal y revisa las cabeceras de la respuesta: `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` y `Permissions-Policy`.
3. En **Console**, recarga con la caché desactivada y busca mensajes `Refused to ...` o `Content Security Policy`.
4. Repite con la URL del entorno `preview`.
5. Desde la terminal, comprueba las cabeceras sin navegador:

   ```bash
   curl -sSI https://tienda-ficticia-poc.amplify.app/ | grep -iE 'strict-transport|content-security|x-content-type|x-frame|referrer-policy|permissions-policy'
   ```

**Evidencia esperada**

- Las seis cabeceras están presentes y la CSP coincide con `next.config.mjs`.
- La consola no muestra ningún error de CSP y la página se ve completa.
- `curl` a una ruta estática (por ejemplo una imagen de `/_next/static/`) también devuelve las cabeceras, porque Amplify las aplica a los archivos estáticos.

Si la consola muestra un script bloqueado, hay un script en línea. El build debería haber fallado antes en el paso "Sin scripts en línea" (`scripts/check-inline-scripts.mjs`): revisa por qué no lo detectó.

---

## 5. Firewall administrado de Amplify

Toda app Gen 3 tiene el firewall administrado sin costo. Aplica `AWSManagedRulesKnownBadInputsRuleSet`, `AWSManagedRulesAmazonIpReputationList` y `AWSManagedRulesCommonRuleSet`, y enmascara `authorization`, `cookie`, `x-api-key`, `apikey` y `x-amplifygen3-session` en sus registros. No tiene parámetros que cambiar en este proyecto. Ver [06-waf-seguridad.md](06-waf-seguridad.md).

**Procedimiento**

1. Envía una solicitud con un patrón de ataque de ejemplo contra tu propio sitio. Una cadena de script en la consulta coincide con las reglas de XSS del conjunto común:

   ```bash
   curl -sS -o /dev/null -w '%{http_code}\n' \
     "https://tienda-ficticia-poc.amplify.app/?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E"
   ```

2. Envía una solicitud normal como control y compara los códigos.

**Evidencia esperada**

- La solicitud normal devuelve `200`.
- La solicitud con el patrón de ataque debería ser rechazada (código `403`). La documentación de Amplify no detalla la acción exacta de cada regla del firewall administrado, así que anota el código real que observes. Si devuelve `200`, no concluyas que el firewall falla: la regla puede no cubrir ese patrón. Prueba otro patrón de la regla `AWSManagedRulesKnownBadInputsRuleSet`.
- Este firewall no deja un registro propio que puedas consultar en tu cuenta. Si necesitas ver las solicitudes bloqueadas, usa el firewall propio (prueba 6).

---

## 6. Firewall propio (opcional)

Solo aplica si desplegaste `infra/templates/firewall.yaml` y lo asociaste con `aws amplifygen3 app edit --app tienda-ficticia-poc --firewall-web-acl <WEB_ACL_ARN>`. Requiere el plan Pro de Amplify o superior. Hay un único Web ACL por app y cubre todos sus entornos. Vive en `us-east-1`.

Reglas, en orden de prioridad: `GeoAllowOnlyConfiguredCountries` (5, bloquea fuera de `WafAllowedCountries`, por defecto `CO,US`), `AWSManagedRulesAmazonIpReputationList` (10), `AWSManagedRulesCommonRuleSet` (20), `AWSManagedRulesKnownBadInputsRuleSet` (30) y `RateLimitPerIp` (40). La acción de las reglas administradas y de tasa sigue a `WafRuleActionMode`: `COUNT` por defecto y `BLOCK` tras revisar lo contado.

**Procedimiento**

1. Comprueba la asociación:

   ```bash
   aws amplifygen3 get-app --app tienda-ficticia-poc --region <AWS_REGION> --output json
   ```

   Busca en la salida el Web ACL asociado. El nombre del campo depende de la versión de la CLI y no se verificó aquí.
2. Envía la solicitud del patrón de ataque de la prueba 5.
3. Busca la entrada en el registro `aws-waf-logs-tienda-ficticia-poc` (región `us-east-1`). En **CloudWatch > Logs Insights**:

   ```text
   fields @timestamp, action, terminatingRuleId, httpRequest.uri
   | filter @message like /CrossSiteScripting/
   | sort @timestamp desc
   | limit 20
   ```

   Los logs de WAF tardan unos minutos en aparecer.
4. Para la regla de tasa, lee el umbral vigente y supéralo desde tu IP:

   ```bash
   jq -r '.WafRateLimitThreshold, .WafRateLimitWindowSeconds' infra/parameters/firewall.json
   seq 1 1200 | xargs -P 20 -I{} curl -s -o /dev/null https://tienda-ficticia-poc.amplify.app/
   ```

   El ejemplo supone un umbral de 1000. WAF evalúa las reglas de tasa de forma periódica: espera unos minutos.
5. Busca la regla en el registro:

   ```text
   fields @timestamp, action, terminatingRuleId, httpRequest.clientIp
   | filter @message like /RateLimitPerIp/
   | sort @timestamp desc
   | limit 20
   ```

**Evidencia esperada**

| `WafRuleActionMode` | Código HTTP del patrón de ataque | Entrada en el registro |
|---|---|---|
| `COUNT` | `200` | La regla aparece en `nonTerminatingMatchingRules` con acción `COUNT` |
| `BLOCK` | `403` | `action` = `BLOCK` y la regla en `terminatingRuleId` |

- Con `COUNT`, `RateLimitPerIp` se cuenta y no se rechaza. Con `BLOCK`, las solicitudes siguientes al umbral devuelven `403` y el bloqueo se levanta pasada la ventana.
- Los encabezados `authorization` y `cookie` salen redactados en el registro.
- Opcional: la alarma `tienda-ficticia-poc-waf-blocked-requests` pasa a `ALARM` si el total supera `BlockedRequestsAlarmThreshold`.
- Para probar la regla geográfica necesitas una solicitud desde un país fuera de la lista. Usa una VPN o un servicio de pruebas propio. Si no puedes, anota la prueba como no ejecutada.

---

## 7. Commit con un secreto ficticio

El ejemplo usa una clave de acceso de AWS con forma válida. La muestra se construye en el momento con `printf`. No pegues la clave completa en ningún archivo versionado.

```bash
git switch -c prueba-secreto
printf '%s%s\n' 'AKIA' 'ZZZZZZZZZZZZZZZZ' > muestra-secreto.txt
git add muestra-secreto.txt
git commit -m "test: Muestra ficticia de secreto"
git push -u origin prueba-secreto
```

**Evidencia esperada (una de las dos)**

- **Push protection activa** (Settings > Code security): el `git push` es rechazado con el aviso de secreto detectado. El commit no llega al repositorio remoto.
- **Push protection no disponible o sin detectar la muestra**: abre un pull request. El job `repo-hygiene` falla con una línea `muestra-secreto.txt:1:access-key`. El script nunca imprime el valor. `build` no se ejecuta porque depende de `repo-hygiene`, y sin `build` no hay despliegue.

Si secret scanning está activo y la muestra genera una alerta abierta, `security-gate` también falla en las ejecuciones siguientes: `scripts/check-severity.mjs` trata cada alerta abierta como `critical`. Cierra la alerta como falso positivo al terminar la prueba.

Para probar el gating por severidad, abre un pull request que añada una dependencia con una vulnerabilidad `high` o `critical` conocida. `dependency-review` falla. El job `npm-audit` solo registra el resultado y publica el reporte; es `security-gate` quien lo evalúa y falla, y `build` se omite.

Limpieza: cierra el pull request y elimina la rama `prueba-secreto`. Si el commit llegó a subirse, borra la rama y ver [13-lista-previa-publicacion.md](13-lista-previa-publicacion.md) para tratar el valor como publicado.

---

## 8. `deploy-prod` en espera y rama distinta de `main`

**Procedimiento**

1. Con un push a `main`, abre la ejecución de `ci` y espera a que `deploy-preview` termine.
2. Abre `deploy-prod`.
3. En una segunda prueba, lanza `ci` con **Actions > ci > Run workflow** sobre una rama distinta de `main`.

**Evidencia esperada**

- `deploy-prod` muestra "Waiting" y "Review required" hasta que un revisor requerido lo aprueba. Con "Prevent self-review", quien lanzó la ejecución no puede aprobarla.
- En la ejecución manual sobre otra rama, `deploy-preview` y `deploy-prod` aparecen omitidos (`skipped`): `deploy-preview` exige `refs/heads/main` para `push` y `workflow_dispatch`, y `deploy-prod` exige `main`.
- La prueba 2c demuestra además que esa rama no puede usar el Environment `production`.

---

## 9. Alarmas en `ALARM` con notificación SNS

Hay dos alarmas por entorno, definidas en `environment.yaml`:

- `gh-amplify-poc-<entorno>-denied-role-actions`
- `gh-amplify-poc-<entorno>-unexpected-session-name`

Si desplegaste el firewall propio, existe además `tienda-ficticia-poc-waf-blocked-requests`, en `us-east-1` y con el tópico del stack de `production`.

**Procedimiento**

```bash
aws cloudwatch set-alarm-state \
  --region <AWS_REGION> \
  --alarm-name gh-amplify-poc-preview-denied-role-actions \
  --state-value ALARM \
  --state-reason "Prueba de notificacion"
```

Repite con la otra alarma y con el entorno `production`. Para la alarma del firewall usa `--region us-east-1` y el nombre `tienda-ficticia-poc-waf-blocked-requests`.

**Evidencia esperada**

- `aws cloudwatch describe-alarms --alarm-names gh-amplify-poc-preview-denied-role-actions --query 'MetricAlarms[0].StateValue'` devuelve `"ALARM"`.
- Las direcciones suscritas reciben un correo del tópico `Alarmas gh-amplify-poc <entorno>`.
- En unos minutos la alarma vuelve a `OK` por sí sola, porque `TreatMissingData` es `notBreaching`.

Para provocar una alarma real, la prueba 2a genera un `AccessDenied` que suma a `DeniedDeployRoleActions`. El filtro cuenta también las denegaciones de eventos con `eventSource` `amplify*` hechas por el rol. La alarma se evalúa por periodos de `RoleAnomalyAlarmPeriodSeconds`.

---

## 10. Comparación del SHA-256 del artefacto entre `deploy-preview` y `deploy-prod`

`build` crea `artifact.zip` y `artifact.zip.sha256` y los publica como `amplify-artifact`. Cada ejecución de `deploy.yml` descarga ese artefacto, ejecuta `sha256sum --check artifact.zip.sha256` y luego imprime la suma. Si la suma no coincide, el job falla antes de desplegar.

**Procedimiento**

1. Lee la suma en los tres puntos de la misma ejecución:

   ```bash
   gh run view <RUN_ID> --log | grep -E 'artifact\.zip'
   ```

2. Opcional: descarga el artefacto y recalcula:

   ```bash
   gh run download <RUN_ID> -n amplify-artifact -D artefacto-verificacion
   (cd artefacto-verificacion && sha256sum --check artifact.zip.sha256)
   rm -r artefacto-verificacion
   ```

   `artifact.zip` y `artifact.zip.sha256` están en `.gitignore`, pero no los subas a ningún lado.

**Evidencia esperada**

```text
build           <SHA256>  artifact.zip
deploy-preview  artifact.zip: OK
deploy-preview  <SHA256>  artifact.zip
deploy-prod     artifact.zip: OK
deploy-prod     <SHA256>  artifact.zip
```

Las tres sumas son idénticas: no hubo recompilación entre entornos.

---

## 11. La Verificacion_Higiene falla ante una muestra de cada tipo

El script detecta cinco tipos de Identificador_Sensible: `account-id` (12 dígitos), `arn-account` (ARN con cuenta), `access-key` (AKIA o ASIA con 16 caracteres), `email` (fuera de `example.com`, `example.org`, `example.net` y `users.noreply.github.com`) y `amplify-url` (URL de `amplifyapp.com`, el dominio de Amplify Hosting, con ID real). Las URL `amplify.app` de Gen 3 no son un tipo sensible.

Las muestras se arman en el momento con `printf` y fragmentos. El documento nunca contiene una muestra completa.

**Procedimiento local (rápida)**

```bash
git switch -c prueba-higiene
mkdir -p muestras
ID="$(printf '%s%s' '1234' '56789012')"
printf 'cuenta: %s\n' "${ID}"                                            > muestras/cuenta.txt
printf 'arn:aws:iam::%s:role/<ROLE_NAME>\n' "${ID}"                     > muestras/arn.txt
printf '%s%s\n' 'AKIA' 'ZZZZZZZZZZZZZZZZ'                               > muestras/clave.txt
printf '%s@%s\n' 'persona' 'dominio-no-permitido.test'                  > muestras/correo.txt
printf 'https://main.%s%s.amplifyapp.com\n' 'd' 'abcdefghijkl'          > muestras/url.txt
node scripts/repo-hygiene.mjs --tracked
echo "codigo de salida: $?"
```

`--tracked` revisa también los archivos nuevos no ignorados, por eso detecta `muestras/` sin hacer `git add`.

**Evidencia esperada**

```text
Verificación de higiene: 5 hallazgo(s) en archivos versionados (archivo:línea:tipo):
muestras/arn.txt:1:arn-account
muestras/clave.txt:1:access-key
muestras/correo.txt:1:email
muestras/cuenta.txt:1:account-id
muestras/url.txt:1:amplify-url
codigo de salida: 1
```

El informe da archivo, línea y tipo. Nunca imprime el valor encontrado.

**Procedimiento en CI**

1. En la misma rama, haz `git add muestras && git commit -m "test: Muestras de higiene"` y `git push -u origin prueba-higiene`. Si push protection rechaza la clave, quita `clave.txt` y repite.
2. Abre un pull request.
3. Comprueba que el job `repo-hygiene` falla y que `build` queda omitido. Sin `build` no hay `deploy-preview`.

**Limpieza**

```bash
rm -r muestras
git switch main
git branch -D prueba-higiene
git push origin --delete prueba-higiene
```

Cierra el pull request sin hacer merge. Si el commit con las muestras llegó a un remoto, ver [13-lista-previa-publicacion.md](13-lista-previa-publicacion.md).

También puedes revisar el historial local: `node scripts/repo-hygiene.mjs --history` busca los mismos patrones en todos los commits y comprueba los correos de autor.

---

## 12. Pull requests: fork y mismo repositorio

### 12a. Pull request desde un fork

**Procedimiento**

1. Con una segunda cuenta de GitHub que controles, haz un fork del repositorio.
2. En la configuración del repositorio original, comprueba **Settings > Actions > General > Fork pull request workflows from outside collaborators** en "Require approval for all outside collaborators". Comprueba también que **Workflow permissions** esté en "Read repository contents and packages permissions".
3. En el fork, abre un pull request hacia el repositorio original con un cambio mínimo. Aprueba la ejecución del workflow como mantenedor.
4. Para probar el Token_OIDC, en la rama del fork añade un job temporal que pida `id-token: write` y use `aws-actions/configure-aws-credentials` (con la acción fijada por SHA). No hace falta ningún rol real.

**Evidencia esperada**

- Los jobs `install`, `unit-test`, `npm-audit`, `codeql`, `dependency-review`, `repo-hygiene` y `build` corren. Los jobs `deploy-preview` y `deploy-prod` aparecen omitidos: la condición exige que la rama de origen sea del mismo repositorio.
- En "Set up job" de cualquier job, la sección "GITHUB_TOKEN Permissions" muestra solo lectura.
- El job temporal falla porque GitHub no emite el Token_OIDC a un pull request de un fork (la acción informa que no hay URL de solicitud de token).
- Ningún secret del Environment se expone: los valores salen vacíos.

El repositorio no usa `pull_request_target`. `repo-hygiene` falla si alguien lo añade a un workflow.

### 12b. Pull request desde una rama del mismo repositorio

**Procedimiento**

1. Abre un pull request desde una rama del propio repositorio con un cambio mínimo.
2. Espera a que `build` termine.

**Evidencia esperada**

- `deploy-preview` corre y despliega en el entorno `preview`. `deploy-prod` aparece omitido.
- Un pull request de `dependabot[bot]` no despliega: la condición lo excluye.
- El token OIDC de ese job tiene `sub` `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:preview`. Solo el rol de `preview` lo acepta.

Esto significa que el código de un pull request del mismo repositorio se ejecuta con un rol que puede desplegar en `preview`. `production` sigue protegido por `main` y por los revisores del Environment.

---

## 13. Secrets y variables del Environment dentro del workflow reutilizable

`ci.yml` llama a `deploy.yml` con `uses: ./.github/workflows/deploy.yml` y sin bloque `secrets:`. El job interno `deploy` declara `environment: ${{ inputs.environment }}`, y por eso lee `secrets.AWS_ROLE_ARN`, `vars.AWS_REGION` y `vars.AMPLIFY_APP_NAME` del Environment de ese job.

**Procedimiento**

1. Ejecuta `ci` en `main` (prueba 1).
2. En el job `deploy`, abre el paso "Credenciales de AWS por OIDC" y el paso "Desplegar en Amplify".

**Evidencia esperada**

- El paso de credenciales termina sin error y el registro muestra `***` donde iría el ARN del rol.
- El paso "Registrar trazabilidad" imprime el Nombre_Sesion y la URL de la ejecución, y nada más.
- Si un valor no llega, el paso falla con una entrada requerida sin valor. El script de despliegue indica solo el nombre de la variable que falta.
- Mientras exista el paso temporal "Diagnóstico de secrets y variables del Environment" de `deploy.yml`, el log indica `presente` o `VACÍO` para `AWS_ROLE_ARN`, `AWS_REGION` y `AMPLIFY_APP_NAME`, y si el ARN tiene un formato válido. No imprime valores. Ese paso se quitará cuando se resuelva el problema de `role-to-assume` vacío.

**Alternativa si el secret no llegara al job reutilizable.** La alternativa de diseño es declarar los secrets en `on.workflow_call.secrets` de `deploy.yml` y pasarlos desde el job llamador. No está implementada: los secrets de un Environment pertenecen al job que declara ese Environment, y el llamador no lo declara. Solo se adopta si la configuración real lo exige, y obliga a revisar [04-pipeline-github-actions.md](04-pipeline-github-actions.md).

---

## 14. Revisión de un registro público de ejecución real

Un repositorio público muestra sus logs a cualquier persona. Revisa una ejecución real de `deploy-prod`.

**Procedimiento**

1. Cierra sesión de GitHub o abre una ventana privada. Abre la ejecución en `https://github.com/<GITHUB_ORG>/<GITHUB_REPO>/actions/runs/<RUN_ID>`.
2. Recorre los pasos del job `deploy`.
3. Revisa la página **Deployments** del repositorio.
4. Descarga el log y pásalo por la Verificacion_Higiene. El script acepta cualquier directorio dentro del repositorio:

   ```bash
   mkdir evidencia-logs
   gh run view <RUN_ID> --log > evidencia-logs/ejecucion.txt
   node scripts/repo-hygiene.mjs --dist evidencia-logs
   rm -r evidencia-logs
   ```

**Evidencia esperada**

- El registro no muestra ID de cuenta ni ARN. Aparecen como `***` o no aparecen.
- La página **Deployments** muestra la URL `https://tienda-ficticia-poc.amplify.app`. Es pública y no contiene IDs de cuenta ni de app: el workflow define `environment.url` a propósito.
- El Nombre_Sesion y la URL de la ejecución sí aparecen. Solo contienen repositorio, run ID y actor, que son públicos.
- La Verificacion_Higiene sobre el log termina con "sin hallazgos".
- No hay volcados del entorno ni modo de depuración.

---

## 15. Marcador sin sustituir en la IaC

**Procedimiento**

```bash
cp .env.example .env.local        # sin editar
infra/scripts/deploy-iac.sh environment preview
```

**Evidencia esperada**

- El script se detiene antes de llamar a CloudFormation con un mensaje como `AWS_REGION conserva un marcador` o `<VARIABLE> conserva un marcador`. Solo nombra la variable.
- No se crea ningún recurso.

Si defines `AWS_REGION` pero dejas otro valor con forma `<NOMBRE>`, el resultado es el mismo con el nombre de esa variable. Una variable ya definida en el shell tiene prioridad sobre `.env.local`. Borra `.env.local` o complétalo con tus valores al terminar.

`DRY_RUN=1 infra/scripts/deploy-iac.sh environment preview` imprime solo los nombres de los parámetros que se pasarían, sin llamar a AWS.

---

## Correlación entre GitHub Actions y CloudTrail

El Trail_Auditoria `gh-amplify-poc-trail` es multirregión, registra eventos de administración y los entrega a un grupo de CloudWatch Logs (salida `CloudTrailLogGroupName` del stack `gh-amplify-poc-cloudtrail`).

### Los cuatro datos que unen ambos lados

| Dato | Dónde está en GitHub | Dónde está en CloudTrail |
|---|---|---|
| Nombre_Sesion | Paso "Registrar trazabilidad" del job `deploy` | `requestParameters.roleSessionName` del evento `AssumeRoleWithWebIdentity`, y el final de `userIdentity.arn` en los eventos de Amplify |
| Run ID | URL de la ejecución | El número tras `gh-r` en el Nombre_Sesion |
| Marca de tiempo | Hora de inicio del job | `eventTime` |
| Claim `sub` | `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:<ENTORNO>` | En el evento de asunción de rol, normalmente en `userIdentity.userName`. Si tu evento no lo muestra así, ábrelo completo y búscalo |

El Nombre_Sesion tiene la forma `gh-r<RUN_ID>-<org>-<repo>-<actor>` con un máximo de 64 caracteres. Los caracteres no admitidos por STS, como la `/` de `<org>/<repo>`, se sustituyen por `-`. Si el nombre se acorta, se recortan el repositorio y el actor. El run ID siempre queda completo (lo genera `scripts/session-name.mjs`).

### Consulta: de una ejecución a sus eventos

En **CloudWatch > Logs Insights**, elige el grupo de logs del trail y el rango de tiempo de la ejecución:

```text
fields @timestamp, eventSource, eventName, errorCode,
       requestParameters.roleSessionName, userIdentity.arn, sourceIPAddress
| filter requestParameters.roleSessionName like /gh-r<RUN_ID>-/
   or userIdentity.arn like /gh-r<RUN_ID>-/
| sort @timestamp asc
| limit 100
```

Solo los eventos de la asunción de rol y de Amplify traen el Nombre_Sesion.

Para limitar a la asunción de rol (`AssumeRoleWithWebIdentity`):

```text
fields @timestamp, eventName, errorCode, requestParameters.roleArn, requestParameters.roleSessionName
| filter eventName = 'AssumeRoleWithWebIdentity'
| filter requestParameters.roleSessionName like /gh-r<RUN_ID>-/
| sort @timestamp asc
```

Para limitar a los eventos de Amplify de esa ejecución. El servicio de Gen 3 usa un `eventSource` que empieza por `amplify` (el mismo patrón `amplify*` que usa el filtro de la alarma `denied-role-actions`):

```text
fields @timestamp, eventSource, eventName, userIdentity.arn, errorCode
| filter eventSource like /^amplify/
| filter userIdentity.arn like /gh-r<RUN_ID>-/
| sort @timestamp asc
```

Con la AWS CLI y el mismo grupo de logs:

```bash
aws logs start-query --region <AWS_REGION> \
  --log-group-name <CLOUDTRAIL_LOG_GROUP_NAME> \
  --start-time <EPOCH_INICIO> --end-time <EPOCH_FIN> \
  --query-string "fields @timestamp, eventName, requestParameters.roleSessionName | filter requestParameters.roleSessionName like /gh-r<RUN_ID>-/ | sort @timestamp asc"
```

Luego recupera el resultado con `aws logs get-query-results --query-id <QUERY_ID>`.

### De una ejecución de GitHub a CloudTrail

1. Abre la ejecución y anota el run ID (`<RUN_ID>`), la hora de inicio y el Nombre_Sesion del paso "Registrar trazabilidad".
2. Ejecuta la consulta anterior con ese run ID, en una ventana de unos minutos alrededor de la hora de inicio.
3. Confirma que el evento `AssumeRoleWithWebIdentity` tiene el mismo Nombre_Sesion, `requestParameters.roleArn` del rol del entorno esperado y sin `errorCode`.
4. Confirma que los eventos de Amplify (`eventSource` que empieza por `amplify`) tienen el mismo Nombre_Sesion en `userIdentity.arn`. Los nombres de evento exactos (por ejemplo `CreateDeployment`) salen de la primera ejecución real: anótalos aquí cuando los veas.
5. Compara el `sub` del evento con `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:<ENTORNO>`.

### De un evento de CloudTrail a la ejecución de GitHub

1. Abre el evento y copia el valor `roleSessionName` (o el último segmento de `userIdentity.arn`), por ejemplo `gh-r<RUN_ID>-<GITHUB_ORG>-<GITHUB_REPO>-<ACTOR>`.
2. Extrae el número entre `gh-r` y el siguiente `-`. Es el run ID.
3. Abre `https://github.com/<GITHUB_ORG>/<GITHUB_REPO>/actions/runs/<RUN_ID>`.
4. Verifica que la hora de inicio de la ejecución cae cerca del `eventTime` del evento.
5. Verifica que el actor y el entorno del job coinciden con el Nombre_Sesion y el `sub`.

La alarma `gh-amplify-poc-<entorno>-unexpected-session-name` avisa cuando una asunción correcta del rol de despliegue usa un nombre de sesión que no empieza por `gh-r`. Eso indica que alguien asumió el rol por un camino distinto del workflow.

### Evidencia a publicar

```text
Ejecución:        https://github.com/<GITHUB_ORG>/<GITHUB_REPO>/actions/runs/<RUN_ID>
Nombre_Sesion:    gh-r<RUN_ID>-<GITHUB_ORG>-<GITHUB_REPO>-<ACTOR>
Evento CloudTrail: AssumeRoleWithWebIdentity, eventTime <FECHA_HORA>, sin errorCode
Rol:              <ROLE_ARN>
sub:              repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:<ENTORNO>
```

## Confirmación de la suscripción al tópico

El tópico SNS de cada entorno envía un correo de confirmación a cada dirección de `NOTIFICATION_EMAILS`. Sin confirmar, no llegan alarmas.

```bash
aws sns list-subscriptions-by-topic --region <AWS_REGION> \
  --topic-arn <TOPIC_ARN> \
  --query 'Subscriptions[].[Protocol,SubscriptionArn]' --output table
```

`<TOPIC_ARN>` es la salida `NotificationTopicArn` del stack del entorno.

**Evidencia esperada**

- Cada dirección aparece con protocolo `email` y un `SubscriptionArn` real.
- Si aparece `PendingConfirmation`, abre el correo de AWS Notifications y confirma la suscripción. Revisa también la carpeta de correo no deseado.
- La prueba 9 termina con un correo recibido por cada dirección confirmada.

## Si algo falla

Revisa [09-solucion-problemas.md](09-solucion-problemas.md). Para limpiar los recursos al terminar, ver [11-limpieza-recursos.md](11-limpieza-recursos.md).
