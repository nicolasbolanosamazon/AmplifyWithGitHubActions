# 02. Requisitos previos

Completa esta lista antes de desplegar la infraestructura ([03](03-despliegue-infraestructura.md)). Los ejemplos usan solo marcadores de posición.

## Cuentas

- Una cuenta de AWS, para ambos entornos. Para producción real usa cuentas separadas (ver [14](14-migracion-repositorio-cliente.md)).
- Una cuenta de GitHub con permisos de administración sobre el repositorio. El repositorio piloto es **público**, por lo que Environments con revisores, rulesets, CodeQL, secret scanning, push protection, dependency review y Dependabot no tienen costo de plan.
- Un buzón de correo que reciba las alarmas (`<NOTIFICATION_EMAIL>`). Se admiten hasta 3.

## Herramientas

| Herramienta | Uso |
|---|---|
| Node.js 22.23.4 (`.nvmrc`) | Pruebas, build y scripts. Node 20 ya no tiene soporte |
| AWS CLI v2 | Despliegue de IaC y verificaciones |
| `jq` | Lo usan `deploy-iac.sh` y `verify-waf.sh` |
| `bash` 3.2 o superior | Scripts de `infra/scripts/` (compatibles con macOS) |
| `cfn-lint` y `cfn-guard` | Los usa `validate.sh` |
| GitHub CLI (`gh`), opcional | Cargar Secrets y Variables desde la terminal |

## Permisos de la persona operadora

Usa **credenciales administrativas temporales** (perfil o SSO), nunca claves de larga duración ni las del pipeline. Necesitas crear y modificar:

- IAM: proveedor OIDC y roles con nombre (el script usa `CAPABILITY_NAMED_IAM`).
- CloudFormation, Amplify, WAFv2 (ámbito `CLOUDFRONT`), CloudWatch y CloudWatch Logs, SNS, CloudTrail y S3.

Comprueba la identidad antes de empezar:

```bash
aws sts get-caller-identity
```

## Configuración de GitHub

Haz estos pasos en el repositorio `<GITHUB_ORG>/<GITHUB_REPO>`.

### 1. Ruleset de la rama protegida

Ruta: **Settings > Rules > Rulesets > New ruleset > New branch ruleset**.

1. Enforcement status: Active. Target branches: Include default branch (`main`).
2. Marca **Restrict deletions** y **Block force pushes**.
3. Marca **Require a pull request before merging**, con al menos 1 aprobación y **Require review from Code Owners**. Esto usa `.github/CODEOWNERS`.
4. Marca **Require status checks to pass** y agrega las verificaciones de `ci.yml` (`install`, `unit-test`, `npm-audit`, `codeql`, `dependency-review`, `security-gate`, `repo-hygiene` y `build`).
5. Marca **Require code scanning results** (herramienta CodeQL, umbral de alertas `High or higher`).
6. Marca **Require secret scanning alerts are resolved** si tu plan lo muestra.
7. No añadas bypass para nadie. Así no hay push directo a `main`.

### 2. Environments protegidos

Ruta: **Settings > Environments > New environment**. Crea dos con estos nombres exactos: `test` y `production`.

Para `production`:

1. **Required reviewers:** añade a las personas o equipos que aprobarán (hasta 6).
2. Marca **Prevent self-review**.
3. En **Deployment branches and tags**, elige **Selected branches and tags** y añade solo `main`.

Para `test`: en **Deployment branches and tags**, elige **Selected branches and tags** y añade solo `main`. No necesita revisores.

### 3. Secrets y Variables, siempre a nivel de Environment

Ruta: **Settings > Environments > `<ENTORNO>` > Environment secrets / Environment variables**. Hazlo en `test` y en `production`, con los valores de cada uno.

| Tipo | Nombre | Valor de ejemplo |
|---|---|---|
| Secret | `AWS_ROLE_ARN` | `arn:aws:iam::<ACCOUNT_ID>:role/gh-poc-deploy-test` (o `...-production`) |
| Secret | `AMPLIFY_APP_ID` | `<APP_ID>` |
| Variable | `AWS_REGION` | `<AWS_REGION>` |
| Variable | `AMPLIFY_BRANCH_NAME` | `main` |

No crees Secrets ni Variables a nivel de repositorio (Settings > Secrets and variables > Actions debe quedar vacío). Los valores salen de las salidas de los stacks; ver [03](03-despliegue-infraestructura.md).

### 4. Permisos del GITHUB_TOKEN y workflows de colaboradores externos

Ruta: **Settings > Actions > General**.

1. **Workflow permissions:** **Read repository contents and packages permissions**. Deja sin marcar **Allow GitHub Actions to create and approve pull requests**.
2. **Fork pull request workflows from outside collaborators:** elige **Require approval for all outside collaborators**.
3. En **Actions permissions**, permite acciones de GitHub y las de la lista que uses. Las acciones del repositorio están fijadas por SHA.

Los pull requests desde forks no reciben Secrets ni token OIDC. Mantén esa opción por defecto.

### 5. Funciones de Code security

Ruta: **Settings > Code security** (en algunos planes aparece como Advanced Security).

| Función | Estado |
|---|---|
| Dependency graph | Enabled |
| Dependabot alerts | Enabled |
| Dependabot security updates | Enabled |
| Dependabot version updates | Se activa con `.github/dependabot.yml` |
| Code scanning (CodeQL) | Lo ejecuta `ci.yml`; deja la configuración avanzada |
| Secret scanning | Enabled |
| Push protection | Enabled |

### 6. Runners y credenciales estáticas

- Todos los jobs usan runners alojados por GitHub (`ubuntu-24.04`).
- **No existen** `AWS_ACCESS_KEY_ID` ni `AWS_SECRET_ACCESS_KEY` en ningún Secret ni Variable. El pipeline obtiene credenciales solo por OIDC. La Verificación de higiene falla si un workflow las menciona.

## Comprobación final

- [ ] `aws sts get-caller-identity` responde con tu identidad temporal.
- [ ] Los Environments `test` y `production` existen y limitan los despliegues a `main`.
- [ ] El ruleset de `main` está activo.
- [ ] Settings > Actions > General tiene permisos de solo lectura.
- [ ] Settings > Code security muestra secret scanning y push protection activos.
