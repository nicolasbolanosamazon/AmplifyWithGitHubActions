# 07. Promoción a producción y reversión

Volver al [índice](README.md). Contexto del pipeline en [04](04-pipeline-github-actions.md). Guía oficial: [Deploy with GitHub Actions](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html).

## Cómo funciona la promoción

Hay dos entornos de Amplify y dos GitHub Environments con el mismo nombre: `preview` y `production`.

**En un pull request** desde una rama del mismo repositorio (no forks ni `dependabot[bot]`):

1. `build` genera `artifact.zip` y `artifact.zip.sha256`.
2. `deploy-preview` despliega ese artefacto en el entorno `preview` y verifica las cabeceras.
3. `deploy-prod` **no** se ejecuta.

La URL propia del despliegue (`https://<ID>--tienda-ficticia-poc.amplify.app`) aparece en el resumen del job y en `SITE_URL`. Sirve para revisar el cambio antes de fusionarlo. La URL del entorno `preview` (`https://preview-<ID>--tienda-ficticia-poc.amplify.app`) es la que publica `environment.url`.

**En un `push` a `main`** (o `workflow_dispatch` sobre `main`):

1. `build` genera el artefacto una sola vez.
2. `deploy-preview` lo despliega en `preview` y verifica las cabeceras.
3. `deploy-prod` (necesita `deploy-preview` y `build`) espera la aprobación de los revisores requeridos del environment `production` y despliega **el mismo artefacto** (`amplify-artifact`, mismo SHA-256), sin recompilar.

Si `deploy-preview` falla, `deploy-prod` se omite. `deploy-prod` solo corre sobre `main`.

## Antes de aprobar

- [ ] El despliegue en `preview` terminó en verde, con la verificación posdespliegue superada.
- [ ] Se revisó el sitio en la URL del despliegue de `preview` (se muestra en el resumen del job).
- [ ] Si usa firewall propio y cambió sus reglas, hay un registro escrito de la revisión de solicitudes contadas (ver [06](06-waf-seguridad.md)).
- [ ] No hay alarmas en estado `ALARM`.

## Procedimiento de promoción

1. Abra la ejecución en GitHub: **Actions > ci > `<RUN_ID>`**.
2. El job `deploy-prod` queda en estado **Waiting**: el environment `production` tiene revisores requeridos.
3. Un Revisor_Requerido pulsa **Review deployments**, marca `production` y elige **Approve and deploy**. Puede añadir un comentario.
4. Para rechazar, elija **Reject**. El job falla y no se despliega nada.
5. Tras la aprobación, `deploy-prod` hace lo siguiente:
   1. descarga `amplify-artifact` y verifica el SHA-256;
   2. calcula el nombre de sesión con `scripts/session-name.mjs`;
   3. asume el rol de `production` por OIDC;
   4. ejecuta `node scripts/amplify-deploy.mjs artifact/artifact.zip`, que llama a `aws amplifygen3 deploy --app <app> --env production --prebuilt ...`;
   5. ejecuta `node scripts/verify-headers.mjs` contra `SITE_URL`.

El `--env` es siempre explícito. Sin él, la CLI despliega en `preview`.

## Verificación posdespliegue

`verify-headers.mjs` comprueba las seis cabeceras de seguridad y la regla de HTTP a HTTPS (redirección permanente, o puerto HTTP sin respuesta). Reintenta **3 veces con 10 s de espera**. Si sigue fallando, el job termina en error e indica la comprobación fallida.

Después de un despliegue correcto:

- [ ] El job `deploy-prod` aparece en verde.
- [ ] El SHA-256 que muestra el job coincide con el de `deploy-preview` (ver [10](10-pruebas-negativas-y-evidencias.md)).
- [ ] `https://tienda-ficticia-poc.amplify.app` abre por HTTPS.
- [ ] No hay alarmas en `ALARM` durante la primera hora.

## Reversión

Hay dos caminos. Elija según la urgencia.

Referencias de AWS: [rollback](https://docs.aws.amazon.com/cli/latest/reference/amplifygen3/rollback.html) e [instant rollback](https://docs.aws.amazon.com/amplify/latest/userguide/instant-rollback.html).

### Opción 1: reversión inmediata con `aws amplifygen3 rollback`

Es la más rápida. Mueve la URL del entorno desde el despliegue activo al despliegue exitoso más reciente anterior. No recompila nada y llega a todas las personas en unos 5 a 10 segundos. La URL propia de cada despliegue no cambia.

```bash
aws amplifygen3 rollback --app tienda-ficticia-poc --env production
```

Detalles que conviene conocer:

- Si omite `--env`, revierte `preview`.
- `--id <DEPLOYMENT_ID>` revierte solo si ese despliegue sigue siendo el activo. Sirve en scripts. Si no es el activo, no hace cambios y termina con código 0.
- Falla si no hay un despliegue exitoso anterior, o si hay un despliegue gradual en curso (código 251). En ese caso use `aws amplifygen3 deployment abort --env production`.
- Para volver a un despliegue concreto, no al anterior: `aws amplifygen3 deployment list --env production` y luego `aws amplifygen3 deployment promote --id <DEPLOYMENT_ID> --env production`.
- Amplify conserva los últimos 50 despliegues exitosos por entorno. Uno vencido no puede ser destino de la reversión.
- CloudTrail registra cada reversión, con quién y cuándo.
- Esta PoC no tiene backend, así que no hay migraciones que la reversión deje sin deshacer.

Quién la ejecuta: la hace una persona operadora con sus credenciales. El rol de despliegue de GitHub solo tiene las acciones de `deploy` (ver `infra/templates/environment.yaml`). Si prefiere hacerlo desde el pipeline, tendría que ampliar ese rol, y esa ampliación no está probada en la PoC.

### Opción 2: volver a desplegar un commit anterior

Úsela si la reversión inmediata no es posible (por ejemplo, el despliegue bueno ya venció) o si quiere que la versión buena quede como un despliegue nuevo.

1. Identifique el commit bueno: **Code > Commits** de `main`, o el historial de ejecuciones de `ci`.
2. **Caso A: el artefacto sigue disponible.** `amplify-artifact` se conserva **7 días** (`retention-days: 7`). Abra la ejecución antigua que desplegó el commit bueno y pulse **Re-run all jobs**. `deploy-prod` volverá a esperar aprobación. Apruébelo.
3. **Caso B: el artefacto venció.** Cree un commit que revierta el cambio (`git revert <COMMIT_SHA>`) mediante un pull request. **No** reescriba la historia de `main`. Al fusionarlo, el pipeline recompila, despliega en `preview` y, tras la aprobación, en `production`. Como alternativa, lance **Actions > ci > Run workflow** sobre `main` cuando el commit de reversión ya esté en `main`.

### Después de revertir

- [ ] La verificación posdespliegue pasa, o el sitio responde con las cabeceras esperadas.
- [ ] El sitio muestra la versión esperada.
- [ ] Se registró el motivo de la reversión (issue o pull request).
- [ ] Si usó la Opción 1, el código de `main` sigue teniendo el defecto: corrija la causa antes de volver a promover, o el siguiente despliegue lo reintroducirá.

## Qué hacer si el despliegue falla a medias

- Si `amplify-deploy.mjs` falla, Amplify sigue sirviendo el despliegue activo anterior. Revise la causa en [09](09-solucion-problemas.md).
- Si falla la verificación posdespliegue, el contenido **ya está publicado** en ese entorno. Decida entre corregir hacia delante o revertir como arriba.
