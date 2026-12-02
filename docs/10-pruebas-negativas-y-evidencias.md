# 10. Pruebas negativas y evidencias

Esta guía reúne las pruebas de integración manuales del proyecto. Cada prueba indica el procedimiento y la evidencia esperada. Las pruebas contra AWS y GitHub las ejecuta la persona operadora; no forman parte de `npm test`.

> **Regla de la evidencia.** Este repositorio es público. Toda evidencia que guardes aquí o en un ticket debe usar solo Marcadores_Posicion con forma `<NOMBRE>`: `<ACCOUNT_ID>`, `<APP_ID>`, `<RUN_ID>`, `<GITHUB_ORG>`, `<GITHUB_REPO>`, `<BRANCH>`, `<ROLE_ARN>`, `<TOPIC_ARN>`. Antes de publicar una captura o un fragmento de log, sustituye cada identificador real. Ver [12-valores-y-datos-sensibles.md](12-valores-y-datos-sensibles.md).

## Requisitos de las pruebas

- Las plantillas están desplegadas y los Secrets/Variables de los GitHub Environments `test` y `production` están cargados (ver [03](03-despliegue-infraestructura.md) y [02](02-requisitos-previos.md)).
- Tienes `gh` autenticado, `aws` con credenciales de la persona operadora y `jq`.
- Las pruebas contra el sitio se hacen solo contra tu propio despliegue.
- Las muestras sensibles de la prueba 9 se construyen al momento. Nunca se escriben completas en un archivo versionado.

## Índice de pruebas

| N.º | Prueba | Evidencia principal |
|---|---|---|
| 1 | Despliegue en `test` y `production` con el mismo commit | Versión idéntica por HTTPS |
| 2 | Job sin el Environment `production` o desde una rama no autorizada | AWS rechaza `AssumeRoleWithWebIdentity` |
| 3 | Rol de `test` contra la app de producción | `implicitDeny` en el simulador de IAM |
| 4 | Regla administrada (Modo_Count y Modo_Block) | Entrada en el Registro_WAF |
| 5 | Ráfaga que supera la Regla_Tasa | Regla `RateLimitPerIp` en el Registro_WAF |
| 6 | Secreto ficticio en un commit | Push protection o fallo de `repo-hygiene` |
| 7 | `deploy-prod` en espera y rama distinta de `main` | Job en `Waiting` y acceso denegado |
| 8 | Alarma en `ALARM` con notificación SNS | Correo recibido y estado de la alarma |
| 9 | Comparación del SHA-256 del artefacto | Misma suma en `build`, `deploy-test` y `deploy-prod` |
| 10 | Verificacion_Higiene ante muestras sensibles | Job `repo-hygiene` en rojo |
| 11 | Pull request desde un fork | Sin secrets ni Token_OIDC |
| 12 | Secrets y variables dentro del workflow reutilizable | Asunción de rol correcta |
| 13 | Revisión de un registro público de ejecución | Sin ID de cuenta, ARN, ID de app ni URL |
| 14 | Marcador sin sustituir en la IaC | `deploy-iac.sh` lo rechaza |

Después de las pruebas siguen la [correlación con CloudTrail](#correlación-entre-github-actions-y-cloudtrail) y la [confirmación de la suscripción SNS](#confirmación-de-la-suscripción-al-tópico).

---

## 1. Despliegue en pruebas y producción con el mismo commit

**Procedimiento**

1. Haz un cambio mínimo en una rama y abre un pull request. Cuando pasen las verificaciones de `ci.yml` y se apruebe, haz merge a `main`.
2. En **Actions** abre la ejecución de `ci` disparada por el push a `main`.
3. Comprueba que `deploy-test` termina en verde. Luego `deploy-prod` queda en espera de aprobación (ver prueba 7). Aprueba como revisor requerido.
4. Obtén el commit esperado:

   ```bash
   git rev-parse HEAD
   ```

5. Consulta la página de cada entorno por HTTPS. La URL tiene la forma `https://<BRANCH>.<APP_ID>.amplifyapp.com` y sale de la consola de Amplify de cada app:

   ```bash
   curl -sS https://<BRANCH>.<APP_ID>.amplifyapp.com/ | grep -o 'data-testid="version">[^<]*'
   ```

   La página muestra `Versión: <commit>`. El build la rellena con `VITE_COMMIT_SHA`.

**Evidencia esperada**

- `deploy-test` y `deploy-prod` en verde en la misma ejecución.
- El paso "Verificación posdespliegue" imprime `OK` por cada regla de cabeceras y termina con "todas las reglas se cumplen". Ese paso exige HTTPS. No compara el commit.
- La versión mostrada por `test` y por `production` coincide con `git rev-parse HEAD`.

```text
test        https://<BRANCH>.<APP_ID>.amplifyapp.com  -> version: <COMMIT_SHA>
production  https://<BRANCH>.<APP_ID>.amplifyapp.com  -> version: <COMMIT_SHA>
```

---

## 2. Prueba negativa: asumir el rol de producción sin el Environment correcto

La Politica_Confianza del rol de producción exige `sub = repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:production` y `ref = refs/heads/main`. Hay dos formas de incumplirla.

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
- El `sub` emitido es `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:negative-test`, distinto del que exige la política.
- CloudTrail registra el evento con `errorCode` `AccessDenied` y el filtro de métricas suma a `DeniedDeployRoleActions` en `GhAmplifyPoc/production`.

El mismo resultado se obtiene con un job sin `environment:`. En ese caso el `sub` es `repo:<GITHUB_ORG>/<GITHUB_REPO>:ref:refs/heads/<BRANCH>`.

### 2b. Rama no autorizada que pide el Environment `production`

1. En la rama `prueba-negativa`, cambia `environment: negative-test` por `environment: production` en el workflow temporal.
2. Ejecútalo sobre esa rama.

**Evidencia esperada**

- El job no arranca. GitHub informa que la rama no puede desplegar en `production` por las deployment branches del Environment (limitadas a `main`).
- No existe evento `AssumeRoleWithWebIdentity` en CloudTrail para esa ejecución. GitHub nunca emitió el token.

### Limpieza de la prueba

1. Elimina la rama `prueba-negativa` (con el workflow temporal).
2. Elimina el Environment `negative-test` en **Settings > Environments**. Esto borra su secret.
3. No hagas merge de esa rama.

---

## 3. Prueba negativa: el rol de pruebas no puede desplegar en la app de producción

La Politica_Permisos del rol `gh-poc-deploy-test` limita `amplify:CreateDeployment` y `amplify:StartDeployment` a la rama de la app de `test`. El simulador de IAM lo comprueba con tus credenciales de operadora y sin ejecutar nada en Amplify.

```bash
aws iam simulate-principal-policy \
  --policy-source-arn <TEST_ROLE_ARN> \
  --action-names amplify:CreateDeployment amplify:StartDeployment \
  --resource-arns arn:aws:amplify:<AWS_REGION>:<ACCOUNT_ID>:apps/<PROD_APP_ID>/branches/<BRANCH> \
  --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output table
```

Repite con el ARN de la app de `test` como control.

**Evidencia esperada**

```text
amplify:CreateDeployment   implicitDeny     (app de producción)
amplify:StartDeployment    implicitDeny     (app de producción)
amplify:CreateDeployment   allowed          (app de pruebas, control)
amplify:StartDeployment    allowed          (app de pruebas, control)
```

Los ARN reales los obtienes de las salidas de los stacks. No los copies a archivos del repositorio.

---

## 4. Solicitud que coincide con una Regla_Administrada

Las reglas administradas (`AWSManagedRulesCommonRuleSet`, `AWSManagedRulesKnownBadInputsRuleSet` y `AWSManagedRulesAmazonIpReputationList`) están en Modo_Count en `test` y en Modo_Block en `production` (parámetro `WafRuleActionMode`, ver [06-waf-seguridad.md](06-waf-seguridad.md)).

**Procedimiento**

1. Envía una solicitud con un patrón de ataque de ejemplo contra tu propio sitio. Una cadena de script en la consulta activa la regla de XSS del conjunto común:

   ```bash
   curl -sS -o /dev/null -w '%{http_code}\n' \
     "https://<BRANCH>.<APP_ID>.amplifyapp.com/?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E"
   ```

2. Busca la entrada en el Registro_WAF. El grupo de logs es `aws-waf-logs-gh-amplify-poc-<entorno>` y está en `us-east-1`. En **CloudWatch > Logs Insights**, con ese grupo seleccionado:

   ```text
   fields @timestamp, action, terminatingRuleId, httpRequest.uri
   | filter @message like /CrossSiteScripting/
   | sort @timestamp desc
   | limit 20
   ```

   Los logs de WAF tardan unos minutos en aparecer.

**Evidencia esperada**

| Entorno | Modo | Código HTTP | Entrada en el Registro_WAF |
|---|---|---|---|
| `test` | Modo_Count | `200` | La solicitud pasa y la regla aparece en `nonTerminatingMatchingRules` con acción `COUNT` |
| `production` | Modo_Block | `403` | `action` = `BLOCK` y la regla en `terminatingRuleId` |

Los encabezados `authorization` y `cookie` salen redactados en el registro. `infra/scripts/verify-waf.sh <entorno>` comprueba también esa redacción.

---

## 5. Ráfaga que supera la Regla_Tasa

La regla `RateLimitPerIp` agrega por IP. El umbral y la ventana vienen de `infra/parameters/<entorno>.json` (`WafRateLimitThreshold` y `WafRateLimitWindowSeconds`). Por defecto son 2000 y 1000 solicitudes por 300 s en `test` y `production`.

**Procedimiento**

1. Lee el umbral vigente del entorno:

   ```bash
   jq -r '.WafRateLimitThreshold, .WafRateLimitWindowSeconds' infra/parameters/test.json
   ```

2. Envía más solicitudes que el umbral desde tu misma IP (ejemplo para un umbral de 2000):

   ```bash
   seq 1 2500 | xargs -P 20 -I{} curl -s -o /dev/null https://<BRANCH>.<APP_ID>.amplifyapp.com/
   ```

3. Espera unos minutos. WAF evalúa las reglas de tasa de forma periódica, no al instante.
4. Busca la regla en el Registro_WAF:

   ```text
   fields @timestamp, action, terminatingRuleId, httpRequest.clientIp
   | filter @message like /RateLimitPerIp/
   | sort @timestamp desc
   | limit 20
   ```

**Evidencia esperada**

- En `test` (Modo_Count): las solicitudes se cuentan y no se rechazan. Aparece `RateLimitPerIp` con acción `COUNT`.
- En `production` (Modo_Block): después de superar el umbral, las solicitudes siguientes devuelven `403` y aparece `RateLimitPerIp` con acción `BLOCK`.
- Pasada la ventana, el bloqueo se levanta solo.
- Opcional: la alarma `gh-amplify-poc-<entorno>-waf-blocked-requests` pasa a `ALARM` si el total supera `BlockedRequestsAlarmThreshold`.

---

## 6. Commit con un secreto ficticio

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

## 7. `deploy-prod` en espera y rama distinta de `main`

**Procedimiento**

1. Con un push a `main`, abre la ejecución de `ci` y espera a que `deploy-test` termine.
2. Abre `deploy-prod`.
3. En una segunda prueba, lanza `ci` con **Actions > ci > Run workflow** sobre una rama distinta de `main`.

**Evidencia esperada**

- `deploy-prod` muestra "Waiting" y "Review required" hasta que un revisor requerido lo aprueba. Con "Prevent self-review", quien lanzó la ejecución no puede aprobarla.
- En la ejecución sobre otra rama, `deploy-test` y `deploy-prod` aparecen omitidos (`skipped`) porque la condición `if` exige `refs/heads/main`.
- La prueba 2b demuestra además que esa rama no puede usar el Environment `production`.

---

## 8. Alarma en `ALARM` con notificación SNS

Hay tres alarmas por entorno:

- `gh-amplify-poc-<entorno>-waf-blocked-requests`
- `gh-amplify-poc-<entorno>-denied-role-actions`
- `gh-amplify-poc-<entorno>-unexpected-session-name`

**Procedimiento**

```bash
aws cloudwatch set-alarm-state \
  --region <AWS_REGION> \
  --alarm-name gh-amplify-poc-test-denied-role-actions \
  --state-value ALARM \
  --state-reason "Prueba de notificacion"
```

Repite con las otras dos alarmas y con el entorno `production`.

**Evidencia esperada**

- `aws cloudwatch describe-alarms --alarm-names gh-amplify-poc-test-denied-role-actions --query 'MetricAlarms[0].StateValue'` devuelve `"ALARM"`.
- Las direcciones suscritas reciben un correo del tópico `Alarmas gh-amplify-poc <entorno>`.
- En unos minutos la alarma vuelve a `OK` por sí sola, porque `TreatMissingData` es `notBreaching`.

Para provocar una alarma real, la prueba 2a genera un `AccessDenied` que suma a `DeniedDeployRoleActions`. La alarma se evalúa por periodos de `RoleAnomalyAlarmPeriodSeconds`.

---

## 9. Comparación del SHA-256 del artefacto entre `deploy-test` y `deploy-prod`

`build` crea `artifact.zip` y `artifact.zip.sha256` y los publica como `static-artifact`. Cada job de despliegue descarga ese artefacto, ejecuta `sha256sum --check artifact.zip.sha256` y luego imprime la suma. Si la suma no coincide, el job falla antes de desplegar.

**Procedimiento**

1. Lee la suma en los tres puntos de la misma ejecución:

   ```bash
   gh run view <RUN_ID> --log | grep -E 'artifact\.zip'
   ```

2. Opcional: descarga el artefacto y recalcula:

   ```bash
   gh run download <RUN_ID> -n static-artifact -D artefacto-verificacion
   (cd artefacto-verificacion && sha256sum --check artifact.zip.sha256)
   rm -r artefacto-verificacion
   ```

   `artifact.zip` y `artifact.zip.sha256` están en `.gitignore`, pero no los subas a ningún lado.

**Evidencia esperada**

```text
build        <SHA256>  artifact.zip
deploy-test  artifact.zip: OK
deploy-test  <SHA256>  artifact.zip
deploy-prod  artifact.zip: OK
deploy-prod  <SHA256>  artifact.zip
```

Las tres sumas son idénticas: no hubo recompilación entre entornos.

---

## 10. La Verificacion_Higiene falla ante una muestra de cada tipo

El script detecta cinco tipos de Identificador_Sensible: `account-id` (12 dígitos), `arn-account` (ARN con cuenta), `access-key` (AKIA o ASIA con 16 caracteres), `email` (fuera de `example.com`, `example.org`, `example.net` y `users.noreply.github.com`) y `amplify-url` (URL de `amplifyapp.com` con ID real).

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
3. Comprueba que el job `repo-hygiene` falla y que `build` queda omitido.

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

## 11. Un pull request desde un fork no recibe secrets ni Token_OIDC

**Procedimiento**

1. Con una segunda cuenta de GitHub que controles, haz un fork del repositorio.
2. En la configuración del repositorio original, comprueba **Settings > Actions > General > Fork pull request workflows from outside collaborators** en "Require approval for all outside collaborators". Comprueba también que **Workflow permissions** esté en "Read repository contents and packages permissions".
3. En el fork, abre un pull request hacia el repositorio original con un cambio mínimo. Aprueba la ejecución del workflow como mantenedor.
4. Para probar el Token_OIDC, en la rama del fork añade un job temporal que pida `id-token: write` y use `aws-actions/configure-aws-credentials` (con la acción fijada por SHA). No hace falta ningún rol real.

**Evidencia esperada**

- Los jobs `install`, `unit-test`, `npm-audit`, `codeql`, `dependency-review`, `repo-hygiene` y `build` corren. Los jobs `deploy-test` y `deploy-prod` aparecen omitidos.
- En "Set up job" de cualquier job, la sección "GITHUB_TOKEN Permissions" muestra solo lectura.
- El job temporal falla porque GitHub no emite el Token_OIDC a un pull request de un fork (la acción informa que no hay URL de solicitud de token).
- Ningún secret del Environment se expone: los valores salen vacíos.

El repositorio no usa `pull_request_target`. `repo-hygiene` falla si alguien lo añade a un workflow.

---

## 12. Secrets y variables del Environment dentro del workflow reutilizable

`ci.yml` llama a `deploy.yml` con `uses: ./.github/workflows/deploy.yml` y sin bloque `secrets:`. El job interno `deploy` declara `environment: ${{ inputs.environment }}`, y por eso lee `secrets.AWS_ROLE_ARN`, `secrets.AMPLIFY_APP_ID`, `vars.AWS_REGION` y `vars.AMPLIFY_BRANCH_NAME` del Environment de ese job.

**Procedimiento**

1. Ejecuta `ci` en `main` (prueba 1).
2. En el job `deploy`, abre el paso "Credenciales de AWS por OIDC" y el paso "Desplegar en Amplify".

**Evidencia esperada**

- El paso de credenciales termina sin error y el registro muestra `***` donde iría el ARN, la región y el ID de la app.
- El paso "Registrar trazabilidad" imprime el Nombre_Sesion y la URL de la ejecución, y nada más.
- Si un valor no llega, el paso falla con una entrada requerida sin valor. El script de despliegue indica solo el nombre de la variable que falta.

**Alternativa si el secret no llegara al job reutilizable.** La alternativa de diseño es declarar los secrets en `on.workflow_call.secrets` de `deploy.yml` y pasarlos desde el job llamador. No está implementada: los secrets de un Environment pertenecen al job que declara ese Environment, y el llamador no lo declara. Solo se adopta si la configuración real lo exige, y obliga a revisar [04-pipeline-github-actions.md](04-pipeline-github-actions.md).

---

## 13. Revisión de un registro público de ejecución real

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

- El registro no muestra ID de cuenta, ARN, ID de aplicación ni URL de Amplify. Aparecen como `***` o no aparecen.
- La página **Deployments** no muestra URL, porque el workflow no define `environment.url`.
- El Nombre_Sesion y la URL de la ejecución sí aparecen. Solo contienen repositorio, run ID y actor, que son públicos.
- La Verificacion_Higiene sobre el log termina con "sin hallazgos".
- No hay volcados del entorno ni modo de depuración.

---

## 14. Marcador sin sustituir en la IaC

**Procedimiento**

```bash
cp .env.example .env.local        # sin editar
infra/scripts/deploy-iac.sh environment test
```

**Evidencia esperada**

- El script se detiene antes de llamar a CloudFormation con un mensaje como `AWS_REGION conserva un marcador` o `<VARIABLE> conserva un marcador`. Solo nombra la variable.
- No se crea ningún recurso.

Si defines `AWS_REGION` pero dejas otro valor con forma `<NOMBRE>`, el resultado es el mismo con el nombre de esa variable. Borra `.env.local` o complétalo con tus valores al terminar.

`DRY_RUN=1 infra/scripts/deploy-iac.sh environment test` imprime solo los nombres de los parámetros que se pasarían, sin llamar a AWS.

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

Para limitar a la asunción de rol:

```text
fields @timestamp, eventName, errorCode, requestParameters.roleArn, requestParameters.roleSessionName
| filter eventName = 'AssumeRoleWithWebIdentity'
| filter requestParameters.roleSessionName like /gh-r<RUN_ID>-/
| sort @timestamp asc
```

Para limitar a las acciones de Amplify de esa ejecución:

```text
fields @timestamp, eventName, userIdentity.arn, errorCode
| filter eventSource = 'amplify.amazonaws.com'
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
4. Confirma que las acciones de Amplify (`CreateDeployment`, `StartDeployment`, `GetJob`) tienen el mismo Nombre_Sesion en `userIdentity.arn`.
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
- La prueba 8 termina con un correo recibido por cada dirección confirmada.

## Si algo falla

Revisa [09-solucion-problemas.md](09-solucion-problemas.md). Para limpiar los recursos al terminar, ver [11-limpieza-recursos.md](11-limpieza-recursos.md).
