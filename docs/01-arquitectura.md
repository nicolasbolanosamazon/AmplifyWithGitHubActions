# 01. Arquitectura

## Visión general

Un push a `main` ejecuta `ci.yml`. El job `build` genera un único artefacto ZIP. Los jobs `deploy-test` y `deploy-prod` llaman al workflow reutilizable `deploy.yml`, que pide un token OIDC a GitHub, lo cambia por credenciales temporales de AWS y sube el mismo ZIP a Amplify Hosting. No hay claves de acceso IAM en ningún lugar.

```mermaid
flowchart TB
    subgraph GH["GitHub.com"]
        PR["Pull request"] --> CI["ci.yml<br/>validación y build"]
        CI --> DT["deploy-test<br/>(deploy.yml)"]
        DT --> DP["deploy-prod<br/>(deploy.yml)"]
        ENVT["Environment test"]
        ENVP["Environment production<br/>revisores requeridos"]
    end

    subgraph AWS["Cuenta AWS (us-east-1)"]
        OIDC["Proveedor OIDC de IAM<br/>token.actions.githubusercontent.com"]
        ROLET["Rol gh-poc-deploy-test"]
        ROLEP["Rol gh-poc-deploy-production"]
        AMPT["Amplify Hosting<br/>app test, rama main"]
        AMPP["Amplify Hosting<br/>app production, rama main"]
        WAFT["Firewall test<br/>Web ACL CLOUDFRONT"]
        WAFP["Firewall production<br/>Web ACL CLOUDFRONT"]
        LOGT["Registro WAF test<br/>CloudWatch Logs"]
        LOGP["Registro WAF production<br/>CloudWatch Logs"]
        ALM["Alarmas de seguridad<br/>CloudWatch"]
        SNS["Tópico SNS<br/>de notificaciones"]
        TRAIL["Trail de auditoría<br/>CloudTrail multirregión"]
        TLOG["Grupo de logs del trail"]
    end

    DT -.->|"usa"| ENVT
    DP -.->|"usa"| ENVP
    DT ==>|"token OIDC"| OIDC
    DP ==>|"token OIDC"| OIDC
    OIDC -->|"AssumeRoleWithWebIdentity"| ROLET
    OIDC -->|"AssumeRoleWithWebIdentity"| ROLEP
    ROLET -->|"CreateDeployment, StartDeployment"| AMPT
    ROLEP -->|"CreateDeployment, StartDeployment"| AMPP
    WAFT --- AMPT
    WAFP --- AMPP
    WAFT --> LOGT
    WAFP --> LOGP
    WAFT -->|"BlockedRequests"| ALM
    WAFP -->|"BlockedRequests"| ALM
    OIDC -.->|"eventos STS"| TRAIL
    TRAIL --> TLOG
    TLOG -->|"filtros de métrica"| ALM
    ALM --> SNS
```

Las dos apps (`test` y `production`) y sus recursos viven en la misma cuenta por defecto. Cada entorno es un stack de `environment.yaml` con sus propios parámetros. La rama de Amplify se llama `main` en ambas apps.

## Componentes

| Componente | Plantilla o archivo | Función |
|---|---|---|
| Proveedor OIDC | `infra/templates/oidc-provider.yaml` | Confía en `token.actions.githubusercontent.com` con audiencia `sts.amazonaws.com`. Uno por cuenta |
| Trail de auditoría | `infra/templates/cloudtrail.yaml` | Trail multirregión con eventos de administración, bucket S3 cifrado con validación de integridad y grupo de CloudWatch Logs |
| App y rama de Amplify | `infra/templates/environment.yaml` | App sin conexión Git y rama `main` con despliegue manual |
| Rol de despliegue | `infra/templates/environment.yaml` | `gh-poc-deploy-test` y `gh-poc-deploy-production`, de mínimo privilegio |
| Firewall | `infra/templates/environment.yaml` | Web ACL de ámbito `CLOUDFRONT` asociado a la app. Detalle en [06](06-waf-seguridad.md) |
| Registro del firewall | `infra/templates/environment.yaml` | Grupo `aws-waf-logs-gh-amplify-poc-<ENTORNO>` con `authorization` y `cookie` redactadas |
| Alarmas y tópico SNS | `infra/templates/environment.yaml` | Solicitudes bloqueadas, acciones denegadas del rol y Nombre_Sesion inesperado, en ambos entornos |
| Pipeline | `.github/workflows/ci.yml`, `deploy.yml` | Ver [04](04-pipeline-github-actions.md) |

## Flujo de un despliegue

```mermaid
sequenceDiagram
    participant Op as Revisor
    participant GH as GitHub Actions
    participant STS as AWS STS
    participant AMP as Amplify Hosting
    GH->>GH: build, hygiene de dist, ZIP y SHA-256
    GH->>GH: deploy-test: verifica SHA-256 del artefacto
    GH->>STS: AssumeRoleWithWebIdentity (environment test)
    STS-->>GH: credenciales temporales de 1 hora
    GH->>AMP: CreateDeployment, PUT del ZIP, StartDeployment
    AMP-->>GH: estado SUCCEED
    GH->>GH: verifica HTTPS y cabeceras
    GH-->>Op: deploy-prod espera aprobación
    Op->>GH: aprueba
    GH->>GH: verifica el mismo SHA-256
    GH->>STS: AssumeRoleWithWebIdentity (environment production)
    GH->>AMP: mismo flujo con la app de production
```

## Modelo de inyección de valores

Ningún valor ligado a una cuenta AWS se versiona. Cada valor llega por uno de tres caminos.

```mermaid
flowchart LR
    subgraph REPO["Repositorio público"]
        TPL["infra/templates<br/>pseudo parámetros"]
        PRM["infra/parameters<br/>solo no identificadores"]
        WF["workflows<br/>secrets.* y vars.*"]
        EX[".env.example<br/>solo marcadores"]
    end
    subgraph LOCAL["Equipo del operador"]
        ENVL[".env.local<br/>ignorado por git"]
        SH["deploy-iac.sh"]
    end
    subgraph AWSA["Cuenta AWS"]
        CFN["Stack de CloudFormation"]
        OUT["Salidas del stack"]
    end
    subgraph GHENV["GitHub Environment"]
        VARS["Variables:<br/>AWS_REGION, AMPLIFY_BRANCH_NAME"]
        SECR["Secrets:<br/>AWS_ROLE_ARN, AMPLIFY_APP_ID"]
    end
    EX -.->|"se copia a"| ENVL
    ENVL --> SH
    PRM --> SH
    TPL --> CFN
    SH -->|"parameter-overrides"| CFN
    CFN --> OUT
    OUT -->|"copia manual"| VARS
    OUT -->|"copia manual"| SECR
    VARS --> WF
    SECR --> WF
```

- **Plantillas:** usan `AWS::AccountId`, `AWS::Partition` y `AWS::Region`. No escriben ninguna cuenta.
- **Parámetros de IaC:** organización, repositorio, IDs numéricos de GitHub, correos y nombre del grupo de logs del trail llegan desde `.env.local` mediante `deploy-iac.sh`.
- **GitHub Environments:** el ARN del rol y el ID de la app son Secrets (enmascarados en los registros). La región y el nombre de la rama son Variables.

La tabla completa está en [12](12-valores-y-datos-sensibles.md).

## Supuestos del diseño

1. **IaC con CloudFormation (YAML).** No requiere herramientas adicionales y el cliente puede leer las plantillas.
2. **Una cuenta AWS con dos apps.** Para producción real se recomiendan cuentas separadas. Los parámetros permiten desplegar cada entorno en otra cuenta.
3. **GitHub.com.** El repositorio piloto es público, así que Environments, rulesets y escaneos no tienen costo de plan. Para repos privados ver [14](14-migracion-repositorio-cliente.md).
4. **Región `us-east-1`.** El Web ACL de ámbito `CLOUDFRONT` solo puede crearse ahí. `environment.yaml` lo exige con una regla.
5. **Runners alojados por GitHub** (`ubuntu-24.04`). Los runners propios se mencionan como mejora.
6. **Sin dominio personalizado.** Se usa el dominio `<BRANCH>.<APP_ID>.amplifyapp.com` que asigna Amplify.
7. **Reversión manual.** Se vuelve a desplegar el artefacto de un commit anterior con `workflow_dispatch`. No hay rollback automático.
8. **Node.js 22.23.4.** Node 20 ya no tiene soporte.
9. **Contenido sintético.** Cualquier persona puede leer archivos, historial, registros y artefactos del repositorio.
10. **Copia manual de salidas.** El operador copia las salidas de los stacks a GitHub. No se automatiza.
11. **Fuera de alcance:** dominio propio, DNS, ACM, pruebas de rendimiento, CDN adicional y monitoreo avanzado.

## Límites conocidos

- Un sitio de Amplify es público por naturaleza. La protección está en quién puede desplegar, no en quién puede leer.
- Las alarmas basadas en CloudTrail dependen de que `environment.yaml` apunte a un grupo de logs que cubra eventos de STS y Amplify en la misma región.
