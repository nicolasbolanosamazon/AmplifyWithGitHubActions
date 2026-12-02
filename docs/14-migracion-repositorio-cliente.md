# 14. Migración al repositorio del cliente

Esta guía explica cómo reutilizar las plantillas y los workflows de este piloto en el repositorio de un cliente.

> **⚠️ Advertencia: planes de GitHub para repositorios privados.**
> Este piloto es público, y por eso todas sus protecciones de GitHub funcionan sin costo de plan. Si el repositorio del cliente es **privado**, cambia lo siguiente:
>
> - **GitHub Environments con revisores requeridos, y los rulesets de rama**, requieren **GitHub Pro, Team o Enterprise**. Sin ellos no puedes exigir aprobación para `production` ni limitar el despliegue a `main`.
> - **CodeQL, secret scanning, push protection y dependency review** requieren **GitHub Advanced Security**, que ahora se contrata como dos productos: **GitHub Code Security** y **GitHub Secret Protection**.
> - **Dependabot** (alerts, security updates y version updates) está disponible en repositorios públicos y privados, en cualquier plan.
>
> Antes de migrar, confirma el plan y las licencias con el cliente. Los precios y las condiciones cambian: revisa la [documentación de planes de GitHub](https://docs.github.com/en/get-started/learning-about-github/githubs-plans) y la de [GitHub Advanced Security](https://docs.github.com/en/get-started/learning-about-github/about-github-advanced-security).

## Qué se pierde sin cada función y qué hacer

| Función | Sin ella | Alternativa |
|---|---|---|
| Environments con revisores y deployment branches | No hay aprobación humana antes de `production`. La Politica_Confianza del rol sigue exigiendo `sub` con `environment`, que depende de los Environments | Contratar un plan que los incluya. El diseño actual los necesita. Cambiar el modelo de confianza queda fuera de este piloto |
| Rulesets de la rama `main` | Cualquiera con permiso de escritura puede hacer push directo | Plan Pro, Team o Enterprise. Mientras tanto, restringe quién tiene escritura y revisa a mano |
| CodeQL | No hay análisis estático de código | `npm audit` (ya es un job de `ci.yml`) y revisión de código. Puedes usar otra herramienta de análisis estático como job, con la acción fijada por SHA |
| Secret scanning y push protection | GitHub no avisa de un secreto en un commit | Un escáner de secretos como job de CI (por ejemplo `gitleaks`, con la acción fijada por SHA). `node scripts/repo-hygiene.mjs --tracked` ya cubre los cinco tipos de Identificador_Sensible de este proyecto, pero no sustituye a un escáner general |
| Dependency review | No se revisan las dependencias nuevas de un pull request | `npm audit --audit-level=high` en cada pull request y Dependabot |

Si adoptas una alternativa, cambia el job correspondiente de `ci.yml` y ajusta las condiciones del job `security-gate`. En `ci.yml`, `security-gate` necesita que `npm-audit` y `codeql` terminen en `success`. Si no hay CodeQL, el job fallará hasta que lo quites de `needs` y de la condición `if`. Haz ese cambio en un pull request y revísalo con [04-pipeline-github-actions.md](04-pipeline-github-actions.md).

## Qué se reutiliza tal cual

- `infra/templates/oidc-provider.yaml`, `cloudtrail.yaml` y `environment.yaml`. No contienen ID de cuenta, organización ni repositorio. Todo llega por parámetros y pseudo parámetros (`AWS::AccountId`, `AWS::Partition`, `AWS::Region`).
- `infra/scripts/deploy-iac.sh`, `validate.sh` y `verify-waf.sh`.
- `.github/workflows/ci.yml` y `deploy.yml`. Usan `secrets.*` y `vars.*` del Environment y no tienen literales de cuenta.
- `scripts/`, incluida la Verificacion_Higiene.

## Pasos de migración

### 1. Copia el contenido al repositorio del cliente

Copia el contenido del piloto, sin la carpeta `.git`, al repositorio del cliente. No traigas `.env.local` ni salidas de stacks. Revisa antes que no haya archivos de tu equipo.

### 2. Cambia los propietarios de código

Abre `.github/CODEOWNERS`. Los marcadores actuales apuntan a una cuenta personal del piloto. Sustitúyelos por los equipos responsables del cliente:

```text
*            @<GITHUB_ORG>/<EQUIPO_PLATAFORMA>
/.github/    @<GITHUB_ORG>/<EQUIPO_SEGURIDAD>
/infra/      @<GITHUB_ORG>/<EQUIPO_PLATAFORMA>
/scripts/    @<GITHUB_ORG>/<EQUIPO_PLATAFORMA>
```

Los equipos deben existir en la organización y tener acceso de escritura al repositorio. Si un propietario no tiene acceso, el ruleset que exige la revisión de Code Owners deja los pull requests sin poder aprobarse.

### 3. Obtén los IDs de GitHub del repositorio nuevo

La Politica_Confianza exige `repository_owner_id` y `repository_id`. Son números del repositorio nuevo, distintos de los del piloto:

```bash
gh api repos/<GITHUB_ORG>/<GITHUB_REPO> --jq '.owner.id'
gh api repos/<GITHUB_ORG>/<GITHUB_REPO> --jq '.id'
```

Los valores van a `.env.local`. No los escribas en archivos versionados.

### 4. Prepara `.env.local`

```bash
cp .env.example .env.local
```

Completa:

| Variable | Valor |
|---|---|
| `AWS_REGION` | La región de despliegue. Usa `us-east-1`, que exige el Web ACL de ámbito CLOUDFRONT |
| `GH_ORG` | La organización del cliente (`<GITHUB_ORG>`) |
| `GH_REPO` | El repositorio del cliente (`<GITHUB_REPO>`) |
| `GH_REPOSITORY_OWNER_ID` | El `owner.id` del paso anterior |
| `GH_REPOSITORY_ID` | El `id` del paso anterior |
| `NOTIFICATION_EMAILS` | Correos separados por coma, hasta tres |
| `EXISTING_OIDC_PROVIDER_ARN` | Vacío si la cuenta no tiene el proveedor de GitHub. Si ya existe, su ARN |
| `CLOUDTRAIL_RETENTION_DAYS` | Opcional. Vacío usa 365 días |
| `CLOUDTRAIL_LOG_GROUP_NAME` | Se completa después del paso 6 |

La cuenta del cliente puede ya tener un proveedor OIDC para `token.actions.githubusercontent.com`. IAM admite uno solo por emisor y cuenta. Revisa **IAM > Identity providers** antes de desplegar.

### 5. Ajusta los parámetros no identificadores por entorno

Revisa `infra/parameters/test.json` y `production.json`: modo de WAF (`COUNT` o `BLOCK`), umbral y ventana de la Regla_Tasa, retención de logs y umbrales de alarmas. Son valores no identificadores y pueden versionarse. Mantén `production` en Modo_Block solo después de revisar las solicitudes contadas (ver [06-waf-seguridad.md](06-waf-seguridad.md)).

Los nombres de los stacks (`gh-amplify-poc-oidc`, `gh-amplify-poc-cloudtrail`, `gh-amplify-poc-test-environment` y `gh-amplify-poc-production-environment`), el trail `gh-amplify-poc-trail`, los roles `gh-poc-deploy-<entorno>` y el namespace `GhAmplifyPoc/<entorno>` están fijos en las plantillas y en `deploy-iac.sh`. Si el cliente exige otra convención de nombres, cámbialos en los dos lugares y revisa con `infra/scripts/validate.sh`.

### 6. Despliega en el orden de siempre

Con credenciales administrativas temporales de la persona operadora en la cuenta del cliente:

```bash
infra/scripts/deploy-iac.sh oidc
infra/scripts/deploy-iac.sh cloudtrail
# copia la salida CloudTrailLogGroupName a CLOUDTRAIL_LOG_GROUP_NAME en .env.local
infra/scripts/deploy-iac.sh environment test
infra/scripts/deploy-iac.sh environment production
infra/scripts/verify-waf.sh test
infra/scripts/verify-waf.sh production
```

Si la cuenta ya tiene un trail que cubre los eventos de STS y Amplify, omite `cloudtrail` y usa el nombre del grupo de logs de ese trail. Debe estar en la misma región. Los detalles están en [03-despliegue-infraestructura.md](03-despliegue-infraestructura.md).

### 7. Configura GitHub en el repositorio del cliente

Sigue [02-requisitos-previos.md](02-requisitos-previos.md):

1. **Settings > Rules > Rulesets**: ruleset de `main` (pull request con revisión de Code Owners, verificaciones de `ci.yml`, sin push directo, sin force push, sin eliminación).
2. **Settings > Environments**: `test` y `production`. En `production`: revisores requeridos, "Prevent self-review" y deployment branches limitado a `main`. En `test`: deployment branches limitado a `main`.
3. En cada Environment, carga los Secrets `AWS_ROLE_ARN` y `AMPLIFY_APP_ID` y las Variables `AWS_REGION` y `AMPLIFY_BRANCH_NAME`, con los valores de las salidas del stack (ver [12-valores-y-datos-sensibles.md](12-valores-y-datos-sensibles.md)).
4. **Settings > Actions > General**: permisos de `GITHUB_TOKEN` de solo lectura y aprobación para workflows de colaboradores externos.
5. **Settings > Code security**: las funciones que permita el plan (ver la advertencia).
6. Dependabot: `.github/dependabot.yml` se copia con el repositorio. Habilita Dependabot alerts y security updates.

### 8. Verifica

1. `npm run hygiene` y `node scripts/repo-hygiene.mjs --history` sin hallazgos en la copia nueva.
2. Un pull request con un cambio mínimo: todas las verificaciones en verde.
3. Merge a `main`: `deploy-test` en verde y `deploy-prod` en espera de aprobación.
4. Las pruebas de [10-pruebas-negativas-y-evidencias.md](10-pruebas-negativas-y-evidencias.md).
5. Si el repositorio va a ser público: la lista de [13-lista-previa-publicacion.md](13-lista-previa-publicacion.md).

## Después de migrar

- El piloto y el repositorio del cliente son independientes. Los roles del piloto solo confían en el repositorio del piloto, por los IDs numéricos del propietario y del repositorio. No se reutilizan.
- Si limpias el entorno del piloto, sigue [11-limpieza-recursos.md](11-limpieza-recursos.md).
- Revisa los costos con el cliente: Web ACL asociado a cada app, WAF, CloudTrail y CloudWatch. Están en [03-despliegue-infraestructura.md](03-despliegue-infraestructura.md).
