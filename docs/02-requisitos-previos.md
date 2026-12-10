# 02. Requisitos previos

Completa esta lista antes de desplegar la infraestructura ([03](03-despliegue-infraestructura.md)). Los ejemplos usan solo marcadores de posición.

## Cuentas

- Una cuenta de AWS para ambos entornos. Para producción real usa cuentas separadas (ver [05](05-oidc-iam.md) y [14](14-migracion-repositorio-cliente.md)).
- Una cuenta de GitHub con permisos de administración sobre el repositorio. El repositorio piloto es **público**, por lo que Environments con revisores, rulesets, CodeQL, secret scanning, push protection, dependency review y Dependabot no tienen costo de plan.
- Un buzón de correo que reciba las alarmas (`<NOTIFICATION_EMAIL>`). Se admiten hasta 3.

## Herramientas

| Herramienta | Uso |
|---|---|
| Node.js 24.22.1 (`.nvmrc`) | Pruebas, build y scripts. Amplify Gen 3 ejecuta Node.js 24 |
| AWS CLI v2 reciente, con el subcomando `aws amplifygen3` | Crear la app, desplegar la IaC y verificar. Comprueba con `aws amplifygen3 help` |
| `jq` | Lo usa `deploy-iac.sh` |
| `bash` 3.2 o superior | Scripts de `infra/scripts/` (compatibles con macOS) |
| `cfn-lint` y `cfn-guard` | Los usa `validate.sh` |
| GitHub CLI (`gh`), opcional | Cargar Secrets y Variables desde la terminal |

Si `aws amplifygen3 help` falla, actualiza la AWS CLI v2 con el [instalador oficial](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html). El job `deploy` del pipeline hace la misma comprobación y actualiza la CLI del runner si hace falta.

## Permisos de la persona operadora

Usa **credenciales administrativas temporales** (perfil o SSO), nunca claves de larga duración ni las del pipeline. Necesitas crear y modificar:

- IAM: proveedor OIDC y roles con nombre (el script usa `CAPABILITY_NAMED_IAM`).
- CloudFormation, CloudWatch y CloudWatch Logs, SNS, CloudTrail y S3. Para el firewall propio opcional, además WAFv2 (ámbito `CLOUDFRONT`).
- Amplify Gen 3: la política administrada `AmplifyGen3ServiceAccess` que indica la guía de Amplify para quien crea y administra la app (`aws amplifygen3 create`, `app edit`, `app delete`). Revisa la guía vigente antes de asignarla.

Esta política es **solo para la persona operadora**. El rol del pipeline no la tiene: usa los permisos mínimos de [05](05-oidc-iam.md).

Comprueba la identidad antes de empezar:

```bash
aws sts get-caller-identity
aws amplifygen3 help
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

Ruta: **Settings > Environments > New environment**. Crea dos con estos nombres exactos: `preview` y `production`. Son los mismos nombres que los entornos de Amplify y los que usan los roles IAM en su condición `sub`.

**`preview`** (recibe pull requests y `main`):

1. En **Deployment branches and tags**, elige **No restriction** (sin restricción de ramas). Los pull requests despliegan desde sus propias ramas y GitHub rechazaría el job si el Environment limitara el despliegue a `main`.
2. No necesita revisores.
3. La seguridad de este entorno no depende de la rama. Depende de que el rol de `preview` solo pueda desplegar en el entorno `preview`, de que el workflow solo despliegue pull requests del mismo repositorio (no forks ni Dependabot) y de que GitHub no emita token OIDC a forks.

**`production`**:

1. **Required reviewers:** añade a las personas o equipos que aprobarán (hasta 6).
2. Marca **Prevent self-review**.
3. En **Deployment branches and tags**, elige **Selected branches and tags** y añade solo `main`.

### 3. Secrets y Variables, siempre a nivel de Environment

Ruta: **Settings > Environments > `<ENTORNO>` > Environment secrets / Environment variables**. Hazlo en `preview` y en `production`, con los valores de cada uno.

| Tipo | Nombre | Valor de ejemplo |
|---|---|---|
| Secret | `AWS_ROLE_ARN` | `arn:aws:iam::<ACCOUNT_ID>:role/gh-poc-deploy-preview` (o `...-production`) |
| Variable | `AWS_REGION` | `<AWS_REGION>` |
| Variable | `AMPLIFY_APP_NAME` | `tienda-ficticia-poc` |

No crees Secrets ni Variables a nivel de repositorio (Settings > Secrets and variables > Actions debe quedar vacío). El ARN sale de la salida `DeployRoleArn` de cada stack; ver [03](03-despliegue-infraestructura.md). Ya no existen `AMPLIFY_APP_ID` ni `AMPLIFY_BRANCH_NAME`.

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
- [ ] `aws amplifygen3 help` muestra la ayuda del subcomando.
- [ ] Los Environments `preview` y `production` existen. `preview` sin restricción de ramas; `production` solo `main`, con revisores y **Prevent self-review**.
- [ ] El ruleset de `main` está activo.
- [ ] Settings > Actions > General tiene permisos de solo lectura.
- [ ] Settings > Code security muestra secret scanning y push protection activos.
