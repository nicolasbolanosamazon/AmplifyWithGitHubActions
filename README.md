# AmplifyWithGitHubActions

Prueba de concepto: un pipeline de GitHub Actions compila un sitio Next.js y lo despliega en [AWS Amplify (Gen 3)](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html) con `aws amplifygen3 deploy --prebuilt`. La autenticación con AWS usa OIDC, sin claves de acceso IAM de larga duración.

> **Este repositorio es PÚBLICO y todo su contenido es sintético.** No contiene datos de clientes, ID de cuenta, ARN con cuenta, claves de acceso, correos reales ni URL de Amplify con ID real. El nombre de la app (`tienda-ficticia-poc`) y sus URL `amplify.app` sí son públicos: no contienen IDs de cuenta ni de app. Los ejemplos usan marcadores de posición con la forma `<NOMBRE>`, por ejemplo `<ACCOUNT_ID>`, `<GITHUB_ORG>` o `<GITHUB_REPO>`. Los valores reales viven en los GitHub Environments y en el archivo local `.env.local`, que Git ignora. Lee [docs/12-valores-y-datos-sensibles.md](docs/12-valores-y-datos-sensibles.md) antes de contribuir.

## Qué hace

- `ci.yml` valida cada pull request: instala dependencias, ejecuta pruebas, `npm audit`, CodeQL, dependency review, la Verificación de higiene y la compilación (`next build --webpack` con el adaptador nativo de Amplify, que escribe `.amplify/`).
- Un pull request desde una rama de **este** repositorio (no de un fork ni de Dependabot) se despliega en el entorno `preview` de Amplify. Un push a `main` (o `workflow_dispatch` sobre `main`) despliega en `preview` y, tras la aprobación de los revisores del GitHub Environment `production`, en `production`. Ambos entornos reciben el mismo artefacto, sin recompilar.
- La app de Amplify y sus entornos `preview` y `production` los crea la persona operadora con `aws amplifygen3 create` (Gen 3 no tiene recursos de CloudFormation). CloudFormation crea el rol IAM de mínimo privilegio de cada entorno, las alarmas de seguridad y el tópico SNS.
- Toda app Gen 3 trae el firewall administrado de Amplify sin costo. Un firewall propio (AWS WAF) es opcional y requiere el plan Pro.
- Un trail de CloudTrail permite correlacionar cada ejecución de GitHub Actions con los eventos de AWS.
- Las cabeceras de seguridad (CSP, HSTS, etc.) se definen en `next.config.mjs` y Amplify las aplica en el borde.

## Estructura del repositorio

```text
.
├── .github/
│   ├── CODEOWNERS                 # Propietarios de código (revisión exigida por el ruleset)
│   ├── dependabot.yml             # Actualizaciones de npm y de acciones fijadas por SHA
│   └── workflows/
│       ├── ci.yml                 # Orquestador: validación, escaneos, build y despliegues
│       └── deploy.yml             # Workflow reutilizable de despliegue (OIDC + amplifygen3)
├── docs/                          # Guía en español (empieza en docs/README.md)
├── infra/
│   ├── guard/                     # Reglas cfn-guard (sin comodines, sin cuenta literal)
│   ├── parameters/                # Parámetros no identificadores (preview, production, firewall)
│   ├── scripts/                   # deploy-iac.sh, validate.sh
│   └── templates/                 # oidc-provider.yaml, cloudtrail.yaml, environment.yaml, firewall.yaml
├── scripts/                       # Utilidades Node del pipeline y sus pruebas
│   ├── amplify-deploy.mjs         # aws amplifygen3 deploy --prebuilt y publicación de URL
│   ├── check-severity.mjs         # Gating por severidad (security-gate)
│   ├── repo-hygiene.mjs           # Verificación de higiene (identificadores sensibles)
│   ├── session-name.mjs           # Nombre de sesión de STS
│   ├── verify-headers.mjs         # Verificación posdespliegue (HTTPS y cabeceras)
│   └── __tests__/                 # Pruebas unitarias y de propiedades
├── src/                           # Aplicación Next.js ficticia (Pages Router)
├── .env.example                   # Plantilla de .env.local (solo marcadores)
├── .nvmrc                         # Versión de Node.js (24.22.1)
├── amplify.jsonc                  # Configuración de la app de Amplify Gen 3
├── next.config.mjs                # Adaptador de Amplify, cabeceras y CSP
└── package.json
```

## Comandos locales

Requieren Node.js 24.22.1 (consulta `.nvmrc`; Amplify Gen 3 ejecuta Node.js 24).

```bash
npm ci               # instala dependencias exactas del package-lock.json
npm test             # pruebas con cobertura (vitest)
npm run build        # next build --webpack: genera .amplify/ (salida desplegable)
npm run hygiene      # busca identificadores sensibles en archivos versionados
```

Para desplegar la infraestructura de AWS consulta [docs/03-despliegue-infraestructura.md](docs/03-despliegue-infraestructura.md).

## Documentación

La guía completa está en [docs/README.md](docs/README.md): arquitectura, requisitos previos, despliegue y migración desde la versión anterior, pipeline, OIDC e IAM, seguridad, promoción a producción, pruebas negativas, limpieza de recursos y migración al repositorio de un cliente.

## Licencia

Apache-2.0. Consulta [LICENSE](LICENSE).
