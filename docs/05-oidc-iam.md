# 05. OIDC e IAM

Esta sección explica cómo AWS decide si un job de GitHub Actions puede asumir el rol de despliegue, y qué puede hacer después. El código está en `infra/templates/oidc-provider.yaml` y `infra/templates/environment.yaml`. La guía oficial es [Deploy with GitHub Actions](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html).

## Proveedor OIDC

`oidc-provider.yaml` crea un `AWS::IAM::OIDCProvider` con:

- URL del emisor: `https://token.actions.githubusercontent.com`.
- Audiencia (`ClientIdList`): `sts.amazonaws.com`.
- Sin `ThumbprintList`: IAM valida el certificado con sus autoridades raíz de confianza.

Si la cuenta ya tiene ese proveedor, el parámetro `ExistingOidcProviderArn` lo reutiliza.

## Un rol por entorno

`environment.yaml` crea `gh-poc-deploy-preview` o `gh-poc-deploy-production`, según el parámetro `EnvironmentName`. Ejemplo de ARN, siempre con marcador: `arn:aws:iam::<ACCOUNT_ID>:role/gh-poc-deploy-preview`. La duración máxima de sesión es 3600 segundos (el mínimo que acepta IAM; el parámetro solo admite ese valor).

## Política de confianza

La plantilla no escribe ninguna cuenta. El principal federado se compone con pseudo parámetros:

```yaml
Principal:
  Federated: !Sub 'arn:${AWS::Partition}:iam::${AWS::AccountId}:oidc-provider/token.actions.githubusercontent.com'
Action: sts:AssumeRoleWithWebIdentity
```

- `${AWS::Partition}` es `aws` en la partición estándar.
- `${AWS::AccountId}` lo resuelve CloudFormation con la cuenta donde se despliega.

Los valores de organización, repositorio e IDs numéricos llegan como parámetros (`GitHubOrg`, `GitHubRepo`, `GitHubRepositoryOwnerId`, `GitHubRepositoryId`) y se insertan con `Fn::Sub`. La condición cambia según el entorno (`!If [IsProduction, ...]` en la plantilla).

### `production`

```yaml
StringEquals:
  token.actions.githubusercontent.com:aud: sts.amazonaws.com
  token.actions.githubusercontent.com:sub: !Sub 'repo:${GitHubOrg}/${GitHubRepo}:environment:production'
  token.actions.githubusercontent.com:repository_owner_id: !Ref GitHubRepositoryOwnerId
  token.actions.githubusercontent.com:repository_id: !Ref GitHubRepositoryId
  token.actions.githubusercontent.com:job_workflow_ref: !Sub '${GitHubOrg}/${GitHubRepo}/.github/workflows/deploy.yml@refs/heads/main'
  token.actions.githubusercontent.com:environment: production
  token.actions.githubusercontent.com:ref: refs/heads/main
```

Todas las condiciones son `StringEquals` y se combinan con AND. Con `<GITHUB_ORG>/<GITHUB_REPO>`, un token válido tiene este aspecto (valores ilustrativos):

| Claim | Valor esperado |
|---|---|
| `aud` | `sts.amazonaws.com` |
| `sub` | `repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:production` |
| `repository_owner_id` | `<GITHUB_REPOSITORY_OWNER_ID>` |
| `repository_id` | `<GITHUB_REPOSITORY_ID>` |
| `job_workflow_ref` | `<GITHUB_ORG>/<GITHUB_REPO>/.github/workflows/deploy.yml@refs/heads/main` |
| `environment` | `production` |
| `ref` | `refs/heads/main` |

### `preview`

```yaml
StringEquals:
  token.actions.githubusercontent.com:aud: sts.amazonaws.com
  token.actions.githubusercontent.com:sub: !Sub 'repo:${GitHubOrg}/${GitHubRepo}:environment:preview'
  token.actions.githubusercontent.com:repository_owner_id: !Ref GitHubRepositoryOwnerId
  token.actions.githubusercontent.com:repository_id: !Ref GitHubRepositoryId
  token.actions.githubusercontent.com:environment: preview
StringLike:
  token.actions.githubusercontent.com:job_workflow_ref: !Sub '${GitHubOrg}/${GitHubRepo}/.github/workflows/deploy.yml@refs/*'
```

### Diferencia entre `preview` y `production`

| Aspecto | `preview` | `production` |
|---|---|---|
| `sub` | `...:environment:preview` | `...:environment:production` |
| `job_workflow_ref` | `StringLike` con `deploy.yml@refs/*`: admite ramas de pull request y `main` | `StringEquals` con `deploy.yml@refs/heads/main` |
| `ref` | No se exige | `refs/heads/main` |
| Quién puede llegar | Cualquier job de `deploy.yml` del mismo repositorio, incluidos pull requests de ramas propias | Solo `main`, tras la aprobación de revisores |

`preview` es más amplio porque recibe pull requests: su `job_workflow_ref` y su `ref` cambian en cada rama. El resto de las condiciones se mantienen. GitHub **no emite token OIDC a pull requests de forks**, y `ci.yml` tampoco ejecuta `deploy-preview` para ellos ni para Dependabot ([04](04-pipeline-github-actions.md)).

### Qué impide cada condición

| Condición | Qué impide |
|---|---|
| `aud` | Tokens emitidos para otro servicio o audiencia |
| `sub` | Otro repositorio, otra organización u otro Environment. Sin comodines. El `sub` con Environment identifica el Environment, no la rama |
| `repository_owner_id` | Un repositorio recreado o renombrado bajo otro propietario con el mismo nombre. Los IDs numéricos no se reutilizan |
| `repository_id` | Un repositorio distinto con el mismo nombre |
| `job_workflow_ref` | Que otro workflow del mismo repositorio use el rol. Solo `deploy.yml` (en `production`, solo en `main`) |
| `environment` | Refuerza el `sub`: el job debe referenciar el Environment del rol |
| `ref` | Solo en `production`: exige que la ejecución sea de `refs/heads/main` |

### De dónde sale la restricción de rama

En `preview` el Environment de GitHub **no** limita ramas (los pull requests despliegan desde su propia rama; ver [02](02-requisitos-previos.md)). La protección está en el rol: solo puede desplegar en el entorno `preview`. En `production` se aplican tres capas: las deployment branches del Environment (`main`), los revisores requeridos y la condición `ref` en la política. Un job que no referencia el Environment `production` tendrá un `sub` distinto y AWS rechazará la asunción del rol de producción. El rol de `preview` no puede desplegar en `production` porque su política de permisos solo cubre ese entorno.

## Política de permisos

Cada rol tiene la política en línea `amplifygen3-despliegue-prebuilt`. Los ARN se componen con pseudo parámetros, el nombre de la app (`AmplifyAppName`) y el entorno (`EnvironmentName`). Abajo, `<ENTORNO>` es `preview` o `production`.

| Sid | Efecto | Acciones | Recurso |
|---|---|---|---|
| `DesplegarEnElEntorno` | Allow | `amplifygen3:CreateDeployment`, `GetEnvironment`, `ListDeploymentsForEnvironment`, `ListEnvironmentVariables` | `arn:<PARTITION>:amplifygen3:<AWS_REGION>:<ACCOUNT_ID>:app/<APP>/environment/<ENTORNO>` |
| `ConsultarDespliegues` | Allow | `amplifygen3:GetDeployment` | `arn:<PARTITION>:amplifygen3:<AWS_REGION>:<ACCOUNT_ID>:app/<APP>/environment/<ENTORNO>/deployment/*` |
| `LeerApp` | Allow | `amplifygen3:GetApp` | `arn:<PARTITION>:amplifygen3:<AWS_REGION>:<ACCOUNT_ID>:app/<APP>` |
| `CargarSalidaCompilada` | Allow | `amplifygen3:CreateSourceUpload`, `amplifygen3:GetSourceUpload` | `*` |
| `DenegarAccionesFueraDeAlcance` | **Deny** | Ver más abajo | `*` |

(En la plantilla real los marcadores son `${AWS::Partition}`, `${AWS::Region}`, `${AWS::AccountId}`, `${AmplifyAppName}` y `${EnvironmentName}`.)

### Justificación de `Resource: "*"` en `CreateSourceUpload` y `GetSourceUpload`

Estas dos acciones **no admiten permisos a nivel de recurso** en la Service Authorization Reference de `amplifygen3`, así que IAM solo las acepta con `"*"`. Es la única excepción a la regla "sin comodines". Se acepta porque:

- Solo crean y leen la carga temporal del ZIP que el despliegue sube. No tocan apps, entornos ni datos.
- El despliegue propiamente dicho (`CreateDeployment`) sí está limitado al entorno del rol.
- `infra/guard/no-wildcards.guard` prohíbe `Action: "*"` y `Resource: "*"` en las sentencias `Allow`, salvo para estas dos acciones. El `Deny` sí usa `Resource: "*"`, que es lo correcto para una denegación. La excepción está escrita en la plantilla (comentario sobre `CargarSalidaCompilada`) y aquí.

Los demás comodines son acotados: `deployment/*` cubre solo los despliegues de ese entorno, cuyo ID no se conoce hasta ejecutar `CreateDeployment`.

### `Deny` explícito

La sentencia `DenegarAccionesFueraDeAlcance` es defensa en profundidad: aunque alguien ampliara el rol por error, estas acciones seguirían denegadas.

| Grupo | Acciones denegadas |
|---|---|
| App | `CreateApp`, `DeleteApp`, `UpdateApp` |
| Entornos | `CreateEnvironment`, `DeleteEnvironment`, `UpdateEnvironment` |
| Variables | `PutEnvironmentVariables`, `DeleteEnvironmentVariables` |
| Conexión y credenciales | `Connect`, `GetApiKey` |
| Firewall | `AssociateWebACL`, `DisassociateWebACL` |
| Datos y acceso | `DeleteBackendFromApp`, `UpdateAccessControl`, `DisableAccessControl` |

(Todas con el prefijo `amplifygen3:`.) El rol puede desplegar, pero no crear ni borrar apps, no tocar variables, no cambiar el firewall ni el control de acceso, y no tiene permisos sobre IAM, CloudTrail ni S3.

### Advertencia de AWS: un rol de despliegue llega a todos los backends

La guía oficial lo dice así, en esencia: las acciones de despliegue de backend **no tienen permisos a nivel de recurso**, de modo que un rol que puede desplegar llega a cada backend de la cuenta. La política de confianza limita **quién** asume el rol, no **a qué** puede desplegar. AWS recomienda mantener en cuentas distintas los entornos en los que confías de forma distinta.

Qué significa aquí:

- La PoC **no tiene backend**, así que hoy el riesgo no se materializa.
- Si añades un backend, o más apps de Amplify, en la misma cuenta, el rol de `preview` podría alcanzarlas aunque su política mencione un solo entorno.
- Para uso real, separa `preview` y `production` en cuentas distintas. `deploy-iac.sh` y los parámetros lo permiten: despliega el stack de cada entorno con credenciales de su propia cuenta.
- Los pull requests de ramas propias ejecutan su código con el rol de `preview`. Quien pueda abrir una rama en el repositorio puede desplegar en `preview`. `production` sigue protegido por `main`, los revisores y la confianza OIDC.

### La lista de acciones se valida en la primera ejecución real

Las acciones de la política salen de la documentación, pero **no se pudieron probar sin una cuenta de AWS**. La CLI `aws amplifygen3 deploy --prebuilt` puede llamar a alguna acción que no está en la lista, o la plantilla puede incluir alguna que sobre. Tras la primera ejecución real:

1. Si el despliegue falla con `AccessDenied`, la alarma `gh-amplify-poc-<ENTORNO>-denied-role-actions` se activa y CloudTrail registra la acción denegada (`eventSource` de `amplify*` con el rol como emisor de la sesión).
2. Busca el evento en CloudTrail o CloudWatch Logs, anota el `eventName` y añádelo, con su recurso concreto, a la sentencia que corresponda en `environment.yaml`. Si no admite recurso, aplica la misma justificación escrita que `CreateSourceUpload`.
3. Vuelve a desplegar el stack y repite hasta que el pipeline termine en verde.
4. Revisa al final si alguna acción de la política no aparece en CloudTrail y quítala.

Hasta entonces, trata la política como una primera versión.

## La protección real

El repositorio es público y cualquiera puede leer los workflows. Eso no importa: la seguridad no depende de que el código sea secreto. AWS rechaza `AssumeRoleWithWebIdentity` salvo que el token tenga el `sub` exacto del Environment, y GitHub solo emite ese `sub` a un job que referencia el Environment cuyas reglas se cumplen (en `production`: rama `main` y aprobación de revisores). Las protecciones de [02](02-requisitos-previos.md) y la condición `sub` funcionan en conjunto. Si alguien relaja el Environment `production`, el rol queda expuesto aunque la política de IAM sea correcta.

## Trazabilidad

Cada asunción de rol usa un nombre de sesión `gh-r<RUN_ID>-<REPO>-<ACTOR>`. CloudTrail lo registra y la alarma `gh-amplify-poc-<ENTORNO>-unexpected-session-name` avisa si se asume el rol con otro formato. La alarma `...-denied-role-actions` cubre `AssumeRoleWithWebIdentity` denegado y acciones denegadas de Amplify con el rol (filtro `eventSource = "amplify*"`). Ver [10](10-pruebas-negativas-y-evidencias.md).
