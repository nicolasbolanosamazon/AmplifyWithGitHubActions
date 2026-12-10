# 08. Conceptos de GitHub Actions

Guía rápida para quien conoce AWS pero no GitHub Actions. Cada concepto indica **dónde se configura**.

Volver al [índice](README.md).

## Tabla de conceptos

| Concepto | Qué es | Equivalente aproximado en AWS | Dónde se configura en este proyecto |
|---|---|---|---|
| **Workflow** | Un archivo YAML que define una automatización. | Una pipeline. | `.github/workflows/ci.yml` (principal) y `.github/workflows/deploy.yml` (reutilizable). |
| **Job** | Un grupo de pasos que se ejecuta en un mismo runner. Los jobs corren en paralelo salvo que declaren `needs`. | Una etapa o acción de la pipeline. | Clave `jobs:` en cada workflow (`install`, `unit-test`, `build`, `deploy-preview`, `deploy-prod`, etc.). |
| **Step** | Un comando (`run:`) o una acción (`uses:`) dentro de un job. | Un comando de CodeBuild. | Clave `steps:` de cada job. |
| **Acción (`uses:`)** | Un paso reutilizable publicado por otros. Se fija por SHA de 40 caracteres. | Una librería. | `uses:` en los workflows; Dependabot las actualiza (`.github/dependabot.yml`). |
| **Workflow reutilizable** | Un workflow que otro llama con `uses: ./.github/workflows/deploy.yml`. | Un módulo. | `on: workflow_call` en `deploy.yml`; lo invocan `deploy-preview` y `deploy-prod`. |
| **Runner** | La máquina virtual que ejecuta el job. | La instancia de cómputo de CodeBuild. | `runs-on: ubuntu-24.04` en cada job (runner hospedado por GitHub). |
| **Secrets** | Valores cifrados, enmascarados en los logs. | Secrets Manager. | **Settings > Environments > `<ENTORNO>` > Environment secrets** (`AWS_ROLE_ARN`). Se leen con `${{ secrets.NOMBRE }}`. |
| **Variables** | Valores de configuración en texto plano. | Parameter Store (parámetros no secretos). | **Settings > Environments > `<ENTORNO>` > Environment variables** (`AWS_REGION`, `AMPLIFY_APP_NAME`). Se leen con `${{ vars.NOMBRE }}`. |
| **GitHub Environment** | Un destino de despliegue con sus propios secrets, variables y reglas. | Una etapa con aprobación manual. | **Settings > Environments** (`preview` y `production`, con el mismo nombre que los entornos de Amplify). El job lo declara con `environment:` en `deploy.yml`. |
| **Revisores requeridos** | Personas que deben aprobar antes de que el job use el environment. | Una acción de aprobación manual. | **Settings > Environments > production > Required reviewers**. |
| **Deployment branches** | Ramas autorizadas a desplegar en un environment. | Una condición de rama. | **Settings > Environments > `<ENTORNO>` > Deployment branches and tags**. |
| **Artefactos** | Archivos que un job sube y otro descarga durante la ejecución. | Artefactos de CodePipeline. | `actions/upload-artifact` en `build` (`amplify-artifact`, con `artifact.zip` y su `.sha256`; `retention-days: 7`) y `actions/download-artifact` en `deploy.yml`. Ver pestaña **Summary** de la ejecución. |
| **Caché** | Dependencias guardadas entre ejecuciones para acelerarlas. | Caché de CodeBuild. | `cache: npm` en `actions/setup-node`. |
| **Disparadores (`on:`)** | Eventos que inician el workflow. | Un trigger de EventBridge. | Clave `on:` de `ci.yml`: `push` a `main`, `pull_request` y `workflow_dispatch`; los pull requests del mismo repositorio despliegan en `preview` (ejecución manual desde **Actions > ci > Run workflow**). |
| **Permisos del token** | Lo que el `GITHUB_TOKEN` puede hacer en el repositorio. | Un rol de IAM del job. | Clave `permissions:` (nivel de workflow: `contents: read`; por job donde haga falta). |
| **Concurrency** | Evita que dos ejecuciones usen el mismo recurso a la vez. | Un bloqueo. | Clave `concurrency:` de `deploy-preview` y `deploy-prod` (`cancel-in-progress: false`). |
| **Reglas de protección de rama** | Condiciones para fusionar en una rama: pull request, revisiones, comprobaciones. | Una política de aprobación de pull request en CodeCommit. | **Settings > Branches** (branch protection rules) o **Settings > Rules > Rulesets**. Aplica a `main`. |
| **Code Owners** | Personas responsables de rutas del repositorio, cuya revisión puede exigirse. | — | `.github/CODEOWNERS`. |
| **OIDC con `id-token: write`** | El job pide un token firmado por GitHub y lo cambia por credenciales temporales de AWS. | Federación de identidad web con STS. | `permissions: id-token: write` en `deploy-preview`, `deploy-prod` y el job de `deploy.yml`; el proveedor y los roles están en `infra/templates/` ([05](05-oidc-iam.md)). |
| **Escaneos de código** | CodeQL, secret scanning, dependency review. | Amazon Inspector, CodeGuru. | Job `codeql` y `dependency-review` en `ci.yml`; **Settings > Advanced Security** (o Code security). |

## Cómo se relacionan en este proyecto

1. Un **disparador** (`push` a `main` o un pull request del mismo repositorio) inicia `ci.yml`.
2. Los **jobs** `install`, `unit-test`, `npm-audit`, `codeql`, `dependency-review`, `security-gate` y `repo-hygiene` validan el código.
3. El job `build` compila y sube el **artefacto**. No usa environment, secrets ni variables.
4. `deploy-preview` y `deploy-prod` llaman al **workflow reutilizable** `deploy.yml` con `with: environment: <ENTORNO>`.
5. El job de `deploy.yml` declara el **GitHub Environment**. Esto:
   - habilita los **secrets** y **variables** de ese environment;
   - fija el claim `sub` del token OIDC a `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:<ENTORNO>`;
   - activa los **revisores requeridos** en `production`.
6. El job pide el token con `id-token: write` y asume el rol de AWS.
7. `scripts/amplify-deploy.mjs` ejecuta `aws amplifygen3 deploy --prebuilt` con `--env` explícito y publica `environment.url`.
8. `deploy-prod` solo corre sobre `main`, después de `deploy-preview` y de la aprobación de los revisores.

## Términos frecuentes

- **`${{ ... }}`**: expresión que GitHub evalúa antes de ejecutar el paso. Los secrets y variables se leen así, y se pasan por `env:` o `with:`, nunca dentro del texto de `run:`.
- **`needs:`**: define dependencias entre jobs. Si el job requerido falla, el dependiente se omite.
- **`if:`**: condición para ejecutar un job o paso.
- **SHA de commit**: identificador de 40 caracteres de una versión. Fijar una acción por SHA evita que cambie sin aviso.
- **Fork**: copia de un repositorio hecha por otra persona. Sus pull requests no reciben secrets ni token OIDC, y `deploy-preview` los excluye.
- **GitHub Environment `preview` y `production`**: no son lo mismo que los entornos de Amplify, pero se llaman igual a propósito, para que `--env` y el claim `sub` coincidan.
