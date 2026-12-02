# 05. OIDC e IAM

Esta sección explica cómo AWS decide si un job de GitHub Actions puede asumir el rol de despliegue, y qué puede hacer después. El código está en `infra/templates/oidc-provider.yaml` y `infra/templates/environment.yaml`.

## Proveedor OIDC

`oidc-provider.yaml` crea un `AWS::IAM::OIDCProvider` con:

- URL del emisor: `https://token.actions.githubusercontent.com`.
- Audiencia (`ClientIdList`): `sts.amazonaws.com`.
- Sin `ThumbprintList`: IAM valida el certificado con sus autoridades raíz de confianza.

Si la cuenta ya tiene ese proveedor, el parámetro `ExistingOidcProviderArn` lo reutiliza.

## Un rol por entorno

`environment.yaml` crea `gh-poc-deploy-test` o `gh-poc-deploy-production`, según el parámetro `EnvironmentName`. Ejemplo de ARN, siempre con marcador: `arn:aws:iam::<ACCOUNT_ID>:role/gh-poc-deploy-test`. La duración máxima de sesión es 3600 segundos (el mínimo que acepta IAM; el parámetro solo admite ese valor).

## Política de confianza

La plantilla no escribe ninguna cuenta. El principal federado se compone con pseudo parámetros:

```yaml
Principal:
  Federated: !Sub 'arn:${AWS::Partition}:iam::${AWS::AccountId}:oidc-provider/token.actions.githubusercontent.com'
Action: sts:AssumeRoleWithWebIdentity
```

- `${AWS::Partition}` es `aws` en la partición estándar.
- `${AWS::AccountId}` lo resuelve CloudFormation con la cuenta donde se despliega.

Los valores de organización, repositorio e IDs numéricos llegan como parámetros (`GitHubOrg`, `GitHubRepo`, `GitHubRepositoryOwnerId`, `GitHubRepositoryId`) y se insertan con `Fn::Sub`:

```yaml
Condition:
  StringEquals:
    token.actions.githubusercontent.com:aud: sts.amazonaws.com
    token.actions.githubusercontent.com:sub: !Sub 'repo:${GitHubOrg}/${GitHubRepo}:environment:${GitHubEnvironmentName}'
    token.actions.githubusercontent.com:repository_owner_id: !Ref GitHubRepositoryOwnerId
    token.actions.githubusercontent.com:repository_id: !Ref GitHubRepositoryId
    token.actions.githubusercontent.com:job_workflow_ref: !Sub '${GitHubOrg}/${GitHubRepo}/.github/workflows/deploy.yml@${GitHubProtectedRef}'
    token.actions.githubusercontent.com:environment: !Ref GitHubEnvironmentName
    token.actions.githubusercontent.com:ref: !Ref GitHubProtectedRef   # solo en production
```

Todas las condiciones se combinan con AND. Con `<GITHUB_ORG>/<GITHUB_REPO>` y el entorno `production`, un token válido tiene este aspecto (valores ilustrativos):

| Claim | Valor esperado |
|---|---|
| `aud` | `sts.amazonaws.com` |
| `sub` | `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:production` |
| `repository_owner_id` | `<GITHUB_REPOSITORY_OWNER_ID>` |
| `repository_id` | `<GITHUB_REPOSITORY_ID>` |
| `job_workflow_ref` | `<GITHUB_ORG>/<GITHUB_REPO>/.github/workflows/deploy.yml@refs/heads/main` |
| `environment` | `production` |
| `ref` | `refs/heads/main` |

### Qué impide cada condición

| Condición | Qué impide |
|---|---|
| `aud` | Tokens emitidos para otro servicio o audiencia |
| `sub` | Otro repositorio, otra organización u otro Environment. Sin comodines. El `sub` con Environment identifica el Environment, no la rama |
| `repository_owner_id` | Un repositorio recreado o renombrado bajo otro propietario con el mismo nombre. Los IDs numéricos no se reutilizan |
| `repository_id` | Un repositorio distinto con el mismo nombre |
| `job_workflow_ref` | Que otro workflow del mismo repositorio use el rol. Solo `deploy.yml` en la rama protegida |
| `environment` | Refuerza el `sub`: el job debe referenciar el Environment del rol |
| `ref` | Solo en `production`: exige que la ejecución sea de `refs/heads/main` |

### De dónde sale la restricción de rama

En `test`, la política no tiene condición `ref`. La restricción a `main` viene de **Deployment branches and tags** del Environment `test` (Settings > Environments > test), que solo deja ejecutar el job a ramas autorizadas. En `production` se aplican las dos capas: las deployment branches del Environment y la condición `ref` en la política. Configura ambos Environments como indica [02](02-requisitos-previos.md).

Un job que no referencia el Environment `production` tendrá un `sub` distinto y AWS rechazará la asunción del rol de producción. El rol de `test` no puede desplegar en producción porque su política de permisos solo cubre la app de `test`.

## Política de permisos

Cada rol tiene una política con tres sentencias. Los ARN se componen con pseudo parámetros y el ID de la app del propio stack:

| Sid | Acciones | Recurso |
|---|---|---|
| `CrearEIniciarDespliegue` | `amplify:CreateDeployment`, `amplify:StartDeployment` | `arn:<PARTITION>:amplify:<AWS_REGION>:<ACCOUNT_ID>:apps/<APP_ID>/branches/main` |
| `LeerAplicacion` | `amplify:GetApp` | `arn:<PARTITION>:amplify:<AWS_REGION>:<ACCOUNT_ID>:apps/<APP_ID>` |
| `ConsultarEstado` | `amplify:GetJob`, `amplify:ListJobs` | `arn:<PARTITION>:amplify:<AWS_REGION>:<ACCOUNT_ID>:apps/<APP_ID>/branches/main/jobs/*` |

(En la plantilla real los marcadores son `${AWS::Partition}`, `${AWS::Region}`, `${AWS::AccountId}` y `${AmplifyApp.AppId}`.)

Justificación:

- **`amplify:GetApp`:** el script `amplify-deploy.mjs` lo llama para leer el dominio por defecto de la app y componer la URL que verifica `verify-headers.mjs`. Se limita al ARN de esa app.
- **`jobs/*`:** el ID de cada trabajo de despliegue no se conoce hasta ejecutar `CreateDeployment`. El comodín cubre solo los trabajos de la rama `main` de esa app. No es un comodín total.
- **Sin `Action: "*"` ni `Resource: "*"`:** todas las acciones admiten permisos a nivel de recurso, así que no hay excepciones. La regla `infra/guard/no-wildcards.guard` lo comprueba en `validate.sh`.
- Cada rol cubre únicamente la app de su entorno. No tiene permisos sobre WAF, CloudTrail, IAM ni S3.

## La protección real

El repositorio es público y cualquiera puede leer los workflows. Eso no importa: la seguridad no depende de que el código sea secreto. AWS rechaza `AssumeRoleWithWebIdentity` salvo que el token tenga el `sub` exacto del Environment, y GitHub solo emite ese `sub` a un job que referencia el Environment cuyas reglas se cumplen (rama `main` y, en `production`, aprobación de revisores). Las protecciones de [02](02-requisitos-previos.md) y la condición `sub` funcionan en conjunto. Si alguien relaja los Environments, el rol queda expuesto aunque la política de IAM sea correcta.

## Trazabilidad

Cada asunción de rol usa un nombre de sesión `gh-r<RUN_ID>-<REPO>-<ACTOR>`. CloudTrail lo registra y una alarma avisa si se asume el rol con otro formato. Ver [10](10-pruebas-negativas-y-evidencias.md).
