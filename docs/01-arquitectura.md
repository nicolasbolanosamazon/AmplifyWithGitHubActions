# 01. Arquitectura

## Visión general

`ci.yml` valida y compila el sitio Next.js una sola vez y produce un artefacto ZIP (`.amplify/` empaquetado). Los jobs `deploy-preview` y `deploy-prod` llaman al workflow reutilizable `deploy.yml`. Ese workflow pide un token OIDC a GitHub, lo cambia por credenciales temporales de AWS y ejecuta `aws amplifygen3 deploy --prebuilt` con el mismo ZIP. No hay claves de acceso IAM en ningún lugar. El flujo sigue la guía oficial [Deploy with GitHub Actions](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html).

Amplify Gen 3 tiene una sola app (`tienda-ficticia-poc`) con dos entornos: `preview` y `production`. A diferencia de Amplify Hosting, la app **no** es un recurso de CloudFormation: la crea la persona operadora con `aws amplifygen3 create`. CloudFormation solo crea lo que rodea a la app: el rol de despliegue de cada entorno, las alarmas, el tópico SNS, el trail y el proveedor OIDC.

```mermaid
flowchart TB
    subgraph GH["GitHub.com"]
        PR["Pull request<br/>(rama del mismo repositorio)"] --> CI["ci.yml<br/>validación y build"]
        MAIN["Push a main"] --> CI
        CI --> DPV["deploy-preview<br/>(deploy.yml)"]
        DPV --> DPR["deploy-prod<br/>(deploy.yml, solo main)"]
        ENVV["Environment preview<br/>sin restricción de ramas"]
        ENVP["Environment production<br/>solo main + revisores"]
    end

    subgraph AWS["Cuenta AWS"]
        OIDC["Proveedor OIDC de IAM<br/>token.actions.githubusercontent.com"]
        ROLEV["Rol gh-poc-deploy-preview"]
        ROLEP["Rol gh-poc-deploy-production"]
        subgraph APP["App Amplify Gen 3: tienda-ficticia-poc"]
            ENVAV["Entorno preview"]
            ENVAP["Entorno production"]
        end
        MFW["Firewall administrado de Amplify<br/>(incluido, sin costo)"]
        CFW["Firewall propio opcional<br/>Web ACL (plan Pro, us-east-1)"]
        ALM["Alarmas de seguridad<br/>CloudWatch"]
        SNS["Tópico SNS<br/>de notificaciones"]
        TRAIL["Trail de auditoría<br/>CloudTrail multirregión"]
        TLOG["Grupo de logs del trail"]
    end

    DPV -.->|"usa"| ENVV
    DPR -.->|"usa"| ENVP
    DPV ==>|"token OIDC"| OIDC
    DPR ==>|"token OIDC"| OIDC
    OIDC -->|"AssumeRoleWithWebIdentity"| ROLEV
    OIDC -->|"AssumeRoleWithWebIdentity"| ROLEP
    ROLEV -->|"aws amplifygen3 deploy --prebuilt"| ENVAV
    ROLEP -->|"aws amplifygen3 deploy --prebuilt"| ENVAP
    MFW --- APP
    CFW -.->|"app edit --firewall-web-acl"| APP
    OIDC -.->|"eventos STS y amplifygen3"| TRAIL
    TRAIL --> TLOG
    TLOG -->|"filtros de métrica"| ALM
    ALM --> SNS
```

La app y sus dos entornos viven en la misma cuenta por defecto. Cada entorno tiene su propio stack de `environment.yaml` (`preview` o `production`), con su rol y sus alarmas.

## Componentes

| Componente | Plantilla o archivo | Función |
|---|---|---|
| Proveedor OIDC | `infra/templates/oidc-provider.yaml` | Confía en `token.actions.githubusercontent.com` con audiencia `sts.amazonaws.com`. Uno por cuenta |
| Trail de auditoría | `infra/templates/cloudtrail.yaml` | Trail multirregión con eventos de administración, bucket S3 cifrado con validación de integridad y grupo de CloudWatch Logs |
| App y entornos de Amplify | `aws amplifygen3 create --name tienda-ficticia-poc` y `amplify.jsonc` | La CLI crea la app, sus roles IAM de servicio y los entornos `preview` y `production`. No hay plantilla de CloudFormation |
| Rol de despliegue | `infra/templates/environment.yaml` | `gh-poc-deploy-preview` y `gh-poc-deploy-production`, de mínimo privilegio ([05](05-oidc-iam.md)) |
| Alarmas y tópico SNS | `infra/templates/environment.yaml` | Acciones denegadas del rol y Nombre_Sesion inesperado, por entorno |
| Firewall administrado | Incluido en Amplify | Protege toda app Gen 3 sin costo. Detalle en [06](06-waf-seguridad.md) |
| Firewall propio (opcional) | `infra/templates/firewall.yaml` | Web ACL propio con reglas geográficas, grupos administrados y límite de tasa. Requiere el plan Pro. Un solo ACL por app, compartido por sus entornos |
| Cabeceras de seguridad | `next.config.mjs` | CSP, HSTS y demás cabeceras en `headers()`. Amplify las aplica en el borde también a los archivos estáticos |
| Pipeline | `.github/workflows/ci.yml`, `deploy.yml` | Ver [04](04-pipeline-github-actions.md) |

## Flujo de un despliegue

```mermaid
sequenceDiagram
    participant Op as Revisor
    participant GH as GitHub Actions
    participant STS as AWS STS
    participant AMP as Amplify Gen 3
    GH->>GH: build (next build --webpack), higiene de .amplify/static, ZIP y SHA-256
    GH->>GH: deploy-preview: verifica SHA-256 del artefacto
    GH->>STS: AssumeRoleWithWebIdentity (environment preview)
    STS-->>GH: credenciales temporales de 1 hora
    GH->>AMP: aws amplifygen3 deploy --env preview --prebuilt artifact.zip
    AMP-->>GH: URL del despliegue y del entorno
    GH->>GH: verifica HTTPS y cabeceras en la URL del despliegue
    GH-->>Op: deploy-prod espera aprobación (solo main)
    Op->>GH: aprueba
    GH->>GH: verifica el mismo SHA-256
    GH->>STS: AssumeRoleWithWebIdentity (environment production)
    GH->>AMP: aws amplifygen3 deploy --env production --prebuilt artifact.zip
```

En un pull request del mismo repositorio, el flujo termina tras `deploy-preview`. `deploy-prod` solo corre en `main`.

## Dónde actúa el firewall

```mermaid
flowchart LR
    U["Visitante"] --> MFW["Firewall administrado<br/>KnownBadInputs, IpReputation,<br/>CommonRuleSet + Shield Standard"]
    MFW --> BORDE["Borde de Amplify<br/>cabeceras de next.config.mjs"]
    BORDE --> SITIO["Entorno preview o production"]
    CFW["Firewall propio opcional<br/>(plan Pro)"] -.->|"se asocia a la app<br/>y cubre todos sus entornos"| SITIO
```

Por defecto solo actúa el firewall administrado. Si asocias el firewall propio con `aws amplifygen3 app edit --app tienda-ficticia-poc --firewall-web-acl <WebAclArn>`, ese ACL protege **todos** los entornos de la app, no solo uno. Detalle y reglas en [06](06-waf-seguridad.md).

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
    subgraph LOCAL["Equipo de la persona operadora"]
        ENVL[".env.local<br/>ignorado por git"]
        SH["deploy-iac.sh"]
    end
    subgraph AWSA["Cuenta AWS"]
        CFN["Stack de CloudFormation"]
        OUT["Salidas del stack"]
    end
    subgraph GHENV["GitHub Environment (preview y production)"]
        VARS["Variables:<br/>AWS_REGION, AMPLIFY_APP_NAME"]
        SECR["Secret:<br/>AWS_ROLE_ARN"]
    end
    EX -.->|"se copia a"| ENVL
    ENVL --> SH
    PRM --> SH
    TPL --> CFN
    SH -->|"parameter-overrides"| CFN
    CFN --> OUT
    OUT -->|"copia manual"| SECR
    VARS --> WF
    SECR --> WF
```

- **Plantillas:** usan `AWS::AccountId`, `AWS::Partition` y `AWS::Region`. No escriben ninguna cuenta.
- **Parámetros de IaC:** organización, repositorio, IDs numéricos de GitHub, correos y nombre del grupo de logs del trail llegan desde `.env.local` mediante `deploy-iac.sh`. El nombre de la app (`tienda-ficticia-poc`) está en `infra/parameters/*.json` porque es público.
- **GitHub Environments:** el ARN del rol es un Secret (enmascarado en los registros). La región y el nombre de la app son Variables. Ya no hay ID de app ni nombre de rama.
- **Sitio:** solo recibe valores públicos en compilación (`NEXT_PUBLIC_COMMIT_SHA`, igual a `github.sha`). El sitio no usa variables de Amplify (`aws amplifygen3 var`).

La tabla completa está en [12](12-valores-y-datos-sensibles.md).

## Supuestos del diseño

1. **IaC con CloudFormation (YAML) para lo que rodea a la app.** Amplify Gen 3 no tiene recursos de CloudFormation, así que la app se crea con la CLI.
2. **Una cuenta AWS con una app y dos entornos.** AWS recomienda separar en cuentas distintas los entornos con distinto nivel de confianza (ver [05](05-oidc-iam.md)). Los parámetros permiten desplegar cada entorno en otra cuenta.
3. **GitHub.com.** El repositorio piloto es público, así que Environments, rulesets y escaneos no tienen costo de plan. Para repos privados ver [14](14-migracion-repositorio-cliente.md).
4. **Región libre para la app.** Amplify Gen 3 con SSR está disponible en us-east-1, us-east-2, us-west-2, ap-south-1, ap-southeast-2, ap-northeast-1, eu-west-1, eu-west-2 y eu-north-1. Solo el firewall propio (`firewall.yaml`) debe ir en `us-east-1`, porque su Web ACL es de ámbito `CLOUDFRONT`.
5. **Runners alojados por GitHub** (`ubuntu-24.04`). Los runners propios se mencionan como mejora.
6. **Sin dominio personalizado.** Se usan las URL `amplify.app` que asigna Amplify (`https://<app>.amplify.app` para production y `https://preview-<id>--<app>.amplify.app` para preview). No contienen IDs de cuenta ni de app.
7. **Reversión manual.** Se vuelve a desplegar el artefacto de un commit anterior con `workflow_dispatch`. No hay rollback automático desde el pipeline.
8. **Node.js 24.22.1.** Amplify Gen 3 ejecuta Node.js 24.
9. **Contenido sintético.** Cualquier persona puede leer archivos, historial, registros y artefactos del repositorio.
10. **Copia manual de salidas.** La persona operadora copia el ARN del rol a GitHub. No se automatiza.
11. **Fuera de alcance:** dominio propio, DNS, ACM, backend de Amplify (base de datos, inicio de sesión), pruebas de rendimiento y monitoreo avanzado.

## Límites conocidos

- Un sitio de Amplify es público por naturaleza. La protección está en quién puede desplegar, no en quién puede leer.
- Los pull requests del mismo repositorio ejecutan su código con un rol que puede desplegar en `preview`. `production` sigue protegido por la rama `main`, los revisores requeridos y la confianza OIDC.
- Un rol con `CreateDeployment` de backend llega a cualquier backend de la cuenta ([advertencia de AWS](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html)). La PoC no tiene backend; ver [05](05-oidc-iam.md).
- Las alarmas basadas en CloudTrail dependen de que `environment.yaml` apunte a un grupo de logs que cubra eventos de STS y de Amplify en la misma región.
- Un solo build para ambos entornos funciona porque el sitio no usa variables de Amplify. Si las añades, hay que compilar por entorno (`aws amplifygen3 var download --env <entorno>` antes de compilar), lo que rompe el principio de "un artefacto".
