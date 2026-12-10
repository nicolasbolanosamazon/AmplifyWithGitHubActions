# 13. Lista de verificación previa a hacer público el repositorio

Recorre esta lista antes de cambiar la visibilidad a público. Al publicar, el historial completo, los logs de las ejecuciones, los artefactos, los issues y los pull requests pasan a ser legibles por cualquier persona. Un dato que ya se publicó no se puede retirar de internet.

Si hay un solo punto sin cumplir, no publiques.

## Lista

### 1. Historial y correos de autor

- [ ] Los commits usan el correo `noreply` de GitHub. Actívalo en **Settings (de tu cuenta) > Emails > Keep my email addresses private** y comprueba la configuración local:

  ```bash
  git config user.email
  ```

  Debe tener la forma `<ID>+<USUARIO>@users.noreply.github.com`.
- [ ] Revisa el historial y los correos de autor:

  ```bash
  node scripts/repo-hygiene.mjs --history
  ```

  Termina con "sin hallazgos en historial de git". El informe da `historial:<commit>:0:author-email` si un autor usa un correo fuera de la lista permitida. Para los demás hallazgos da el archivo, la línea y el tipo. Nunca imprime el valor.
- [ ] Revisa también los commits de las ramas y de los pull requests que vayan a seguir existiendo.

### 2. Archivos versionados y salida compilada

- [ ] Verificacion_Higiene sobre los archivos versionados:

  ```bash
  npm run hygiene
  ```

- [ ] Verificacion_Higiene sobre la salida compilada:

  ```bash
  npm run build
  node scripts/repo-hygiene.mjs --dist .amplify/static
  ```

- [ ] `.gitignore` incluye `.env`, `.env.*` (con la excepción `!.env.example`), `*.local.json`, `*.local.yaml`, `*.local.yml`, `*.local.env`, `cfn-outputs*`, `.amplify/`, `.next/`, `artifact.zip` y `artifact.zip.sha256`. Confirma con `git check-ignore .amplify .next` que están ignorados.
- [ ] `.env.example` e `infra/parameters/*.json` contienen solo marcadores y valores no identificadores.
- [ ] Ningún archivo `.env.local` está versionado: `git ls-files | grep -i '\.env'` solo muestra `.env.example`.

### 3. Funciones de seguridad de GitHub

En **Settings > Code security**:

- [ ] Secret scanning habilitado.
- [ ] Push protection habilitado.
- [ ] Dependabot alerts y Dependabot security updates habilitados. `.github/dependabot.yml` mantiene las versiones al día.
- [ ] Code scanning (CodeQL) activo. En un repositorio público no tiene costo de plan.

Al hacerlo público, activa también el ruleset de la rama `main` y los Environments (ver [02-requisitos-previos.md](02-requisitos-previos.md)).

### 4. Contenido existente

Revisa a mano lo que ya hay en el repositorio. Todo pasa a ser público:

- [ ] **Issues** y sus comentarios, adjuntos y capturas.
- [ ] **Pull requests**, sus comentarios y las ramas asociadas.
- [ ] **Ramas** distintas de `main`: `git branch -r`. Borra las que no necesites.
- [ ] **Tags**: `git tag -l`.
- [ ] **Releases** y sus archivos adjuntos.
- [ ] **Ejecuciones de Actions**: abre algunas, sobre todo las de despliegue, y busca ID de cuenta o ARN. Las URL `amplify.app` y el nombre de la app son públicos por diseño. Borra las que no quieras mostrar:

  ```bash
  gh run list --limit 100
  gh run delete <RUN_ID>
  ```

- [ ] **Artefactos** de Actions: lista y elimina los que no deban quedar.

  ```bash
  gh api repos/<GITHUB_ORG>/<GITHUB_REPO>/actions/artifacts --jq '.artifacts[] | [.id, .name] | @tsv'
  gh api -X DELETE repos/<GITHUB_ORG>/<GITHUB_REPO>/actions/artifacts/<ARTIFACT_ID>
  ```

- [ ] **Wiki**, **Discussions** y **Projects**, si están habilitados.
- [ ] Para revisar un log de ejecución con la misma herramienta:

  ```bash
  mkdir evidencia-logs
  gh run view <RUN_ID> --log > evidencia-logs/ejecucion.txt
  node scripts/repo-hygiene.mjs --dist evidencia-logs
  rm -r evidencia-logs
  ```

### 5. Dónde viven los valores de la cuenta

- [ ] Todos los valores de la cuenta están en Variables_Entorno, Secrets_Entorno o Parametros_Despliegue_IaC. Ver [12-valores-y-datos-sensibles.md](12-valores-y-datos-sensibles.md).
- [ ] **No hay secrets ni variables a nivel de repositorio**. Revisa **Settings > Secrets and variables > Actions** y las dos pestañas, "Secrets" y "Variables". Deben estar vacías. Los valores van en **Settings > Environments > `<entorno>`**.
- [ ] Los Environments son `preview` y `production`. El único Secret de cada uno es `AWS_ROLE_ARN`. Las Variables son `AWS_REGION` y `AMPLIFY_APP_NAME`.
- [ ] `environment.url` publica solo URL `amplify.app`, sin IDs de cuenta ni de app. Comprueba la página **Deployments** del repositorio.
- [ ] Si quitaste el paso temporal "Diagnóstico de secrets y variables del Environment" de `deploy.yml`, confirma que ya no está. Mientras exista, solo imprime `presente` o `VACÍO`, nunca valores.
- [ ] La app de Amplify (`aws amplifygen3 create`) está creada y `amplify.jsonc` no contiene valores de la cuenta.
- [ ] Los workflows no usan `AWS_ACCESS_KEY_ID` ni `AWS_SECRET_ACCESS_KEY`. No existe ninguna clave de acceso IAM para este proyecto.
- [ ] En **Settings > Actions > General**, "Fork pull request workflows from outside collaborators" está en "Require approval for all outside collaborators" y los permisos por defecto de `GITHUB_TOKEN` son de solo lectura.

### 6. Documentación y evidencias

- [ ] Las capturas y los fragmentos de evidencia de `docs/` usan marcadores. Revisa imágenes a ojo: la Verificacion_Higiene no lee texto dentro de una imagen.
- [ ] Ningún archivo menciona el nombre de la cuenta ni el nombre de la empresa del cliente, salvo que esté acordado.

### 7. Cambio de visibilidad

Solo cuando todo lo anterior esté marcado:

1. **Settings > General > Danger Zone > Change repository visibility > Make public**.
2. Comprueba de inmediato que las funciones de seguridad quedaron activas y que el ruleset y los Environments siguen configurados.
3. Ejecuta `ci` una vez y revisa el log.

## Si un valor ya se publicó

Si un Identificador_Sensible llegó a un commit, a un log, a un artefacto o a un issue, trátalo como expuesto, aunque lo borres en el commit siguiente. El historial, los forks, las vistas en caché y las referencias de los pull requests lo conservan.

Haz esto, en este orden y antes de hacer público el repositorio:

1. **Rota o recrea el valor en AWS.**

   | Valor expuesto | Acción |
   |---|---|
   | Clave de acceso IAM | En **IAM > Users > Security credentials**, desactívala y elimínala. Revisa el uso con CloudTrail. Crea una nueva solo si hace falta. No es el caso de este proyecto |
   | ARN del rol de despliegue | Recrea el rol: elimina el stack del entorno (ver [11-limpieza-recursos.md](11-limpieza-recursos.md)), despliégalo de nuevo con `infra/scripts/deploy-iac.sh environment <entorno>` y carga el `AWS_ROLE_ARN` nuevo en el Environment. La app de Amplify no hace falta recrearla |
   | ID de cuenta | No se rota. Evalúa el riesgo con tu equipo de seguridad. Si el ID no debe asociarse al repositorio, usa una cuenta distinta para el piloto |
   | Correo | Cambia al correo `noreply`. No se puede retirar del historial publicado |
   | Nombre del grupo de logs del trail | Es un nombre generado, sin ID de cuenta. Recréalo solo si tu política lo exige |

2. **Reescribe el repositorio** para que el valor no exista en ningún commit. Hay dos caminos:
   - **Camino recomendado.** Crea un repositorio nuevo con un único commit limpio:

     ```bash
     git switch --orphan limpio
     git add -A
     git commit -m "chore: Estado inicial limpio"
     ```

     Después de revisar con `node scripts/repo-hygiene.mjs --history`, sube esa rama a un repositorio nuevo, vacío y privado. Publícalo solo cuando pase toda la lista. Elimina el repositorio anterior.
   - **Reescritura del historial.** Con `git filter-repo` puedes quitar un archivo o reemplazar un texto en todos los commits. Una reescritura exige un force push de todas las ramas y los tags, y los forks y las referencias `refs/pull/*` del repositorio original siguen conteniendo el valor. Solo es válida si el repositorio nunca fue público ni tuvo forks.
3. **Borra las ejecuciones y los artefactos** que contengan el valor (sección 4).
4. **Repite toda la lista** sobre el repositorio limpio.

Si el repositorio ya fue público, supón que el valor fue copiado. Rotar o recrear el recurso (paso 1) es obligatorio. Reescribir el historial solo reduce la exposición futura.

Para el procedimiento de limpieza de AWS, ver [11-limpieza-recursos.md](11-limpieza-recursos.md).
