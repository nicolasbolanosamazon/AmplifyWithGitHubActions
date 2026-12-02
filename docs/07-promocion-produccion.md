# 07. Promoción a producción y reversión

Volver al [índice](README.md). Contexto del pipeline en [04](04-pipeline-github-actions.md).

## Cómo funciona la promoción

En un `push` a `main` (o una ejecución manual sobre `main`), `ci.yml` ejecuta en este orden:

1. `build` genera `artifact.zip` y `artifact.zip.sha256` una sola vez.
2. `deploy-test` despliega ese artefacto en el entorno `test` y verifica las cabeceras.
3. `deploy-prod` (necesita `deploy-test` y `build`) despliega **el mismo artefacto** en `production`.

Si `deploy-test` falla, `deploy-prod` se omite. Ningún job de despliegue se ejecuta en pull requests ni en ramas distintas de `main`.

## Antes de aprobar

- [ ] El despliegue en `test` terminó en verde, con la verificación posdespliegue superada.
- [ ] Se revisó el sitio de pruebas por HTTPS (la URL tiene la forma `https://<BRANCH>.<APP_ID>.amplifyapp.com`; la obtiene de la consola de Amplify).
- [ ] Hay un registro escrito de la revisión de solicitudes contadas del firewall de `test`, si cambió el conjunto de reglas (ver [06](06-waf-seguridad.md)).
- [ ] No hay alarmas en estado `ALARM` en `test`.

## Procedimiento de promoción

1. Abra la ejecución en GitHub: **Actions > ci > `<RUN_ID>`**.
2. El job `deploy-prod` queda en estado **Waiting**: el environment `production` tiene revisores requeridos.
3. Un Revisor_Requerido (no la persona que hizo el cambio, si el equipo así lo define) pulsa **Review deployments**, marca `production` y elige **Approve and deploy**. Puede añadir un comentario.
4. Para rechazar, elija **Reject**. El job falla y no se despliega nada.
5. Tras la aprobación, `deploy-prod` hace lo siguiente:
   1. descarga `static-artifact` y verifica el SHA-256;
   2. calcula el nombre de sesión con `scripts/session-name.mjs`;
   3. asume el rol de producción por OIDC;
   4. ejecuta `node scripts/amplify-deploy.mjs artifact/artifact.zip`;
   5. ejecuta `node scripts/verify-headers.mjs` (verificación posdespliegue).

## Verificación posdespliegue

`verify-headers.mjs` consulta el sitio y comprueba las seis cabeceras de seguridad y la redirección de HTTP a HTTPS. Reintenta **3 veces con 10 s de espera**. Si sigue fallando, el job termina en error y el log indica la comprobación fallida (por ejemplo, `Content-Security-Policy ausente`), sin mostrar la URL.

Después de un despliegue correcto:

- [ ] El job `deploy-prod` aparece en verde.
- [ ] El SHA-256 que muestra el job coincide con el de `deploy-test` (ver [10](10-pruebas-negativas-y-evidencias.md)).
- [ ] El sitio de producción abre por HTTPS.
- [ ] No hay alarmas en `ALARM` durante la primera hora.

## Reversión

No hay un job de reversión automático. La reversión consiste en **volver a desplegar un commit anterior** que se sabe bueno.

1. Identifique el commit bueno: **Code > Commits** de `main`, o el historial de ejecuciones de `ci`.
2. Abra **Actions > ci > Run workflow**.
3. En **Use workflow from**, elija la rama `main`. El workflow solo despliega desde `main`.
4. Para desplegar el commit anterior, use la opción de re-ejecución de la ejecución buena (ver cada caso).

### Caso A: el artefacto de esa ejecución sigue disponible

El artefacto `static-artifact` se conserva **7 días** (`retention-days: 7`).

1. Abra la ejecución antigua que desplegó el commit bueno (**Actions > ci > `<RUN_ID>`**).
2. Pulse **Re-run all jobs**. Se vuelve a ejecutar el despliegue con el artefacto de esa ejecución.
3. `deploy-prod` volverá a esperar la aprobación de los revisores. Apruébelo.

### Caso B: el artefacto expiró

1. Cree un commit en `main` que revierta el cambio (`git revert <COMMIT_SHA>`) mediante un pull request. **No** reescriba la historia de `main`.
2. Al fusionarlo, el pipeline **recompila desde ese commit**, genera un artefacto nuevo y lo despliega en `test` y luego en `production`.
3. Como alternativa, ejecute el workflow manualmente con `workflow_dispatch` (**Actions > ci > Run workflow**, rama `main`) después de que el commit de reversión esté en `main`.

### Después de revertir

- [ ] La verificación posdespliegue pasa.
- [ ] El sitio muestra la versión esperada.
- [ ] Se registró el motivo de la reversión (issue o pull request).
- [ ] Se corrigió la causa antes de intentar promover de nuevo.

## Qué hacer si el despliegue falla a medias

- Si `amplify-deploy.mjs` falla, Amplify conserva la versión anterior. Revise la causa en [09](09-solucion-problemas.md).
- Si falla la verificación posdespliegue, el contenido **ya está publicado** en ese entorno. Decida entre corregir hacia delante o revertir como arriba.
