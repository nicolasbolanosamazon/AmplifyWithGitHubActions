# AmplifyWithGitHubActions

Prueba de concepto: un pipeline de GitHub Actions despliega un sitio estático (React + Vite) en AWS Amplify Hosting. La autenticación con AWS usa OIDC, sin claves de acceso IAM de larga duración.

> **Este repositorio es PÚBLICO y todo su contenido es sintético.** No contiene datos de clientes, ID de cuenta, ARN con cuenta, claves de acceso, correos reales ni URL de Amplify con ID real. Los ejemplos usan marcadores de posición con la forma `<NOMBRE>`, por ejemplo `<ACCOUNT_ID>`, `<APP_ID>` o `<GITHUB_ORG>`. Los valores reales viven en los GitHub Environments y en el archivo local `.env.local`, que Git ignora. Lee [docs/12-valores-y-datos-sensibles.md](docs/12-valores-y-datos-sensibles.md) antes de contribuir.

## Qué hace

- `ci.yml` valida cada pull request: instala dependencias, ejecuta pruebas, `npm audit`, CodeQL, dependency review, la Verificación de higiene y la compilación. Un pull request nunca despliega.
- Un push a `main` (o un `workflow_dispatch` sobre `main`) despliega primero en el entorno `test` y, tras la aprobación de los revisores requeridos, en `production`. Ambos entornos reciben el mismo artefacto, sin recompilar.
- Cada entorno tiene su rol IAM de mínimo privilegio, su app de Amplify Hosting, un firewall (AWS WAF), registro del firewall, alarmas de seguridad y un tópico SNS de notificaciones.
- Un trail de CloudTrail permite correlacionar cada ejecución de GitHub Actions con los eventos de AWS.

## Estructura del repositorio

```text
.
├── .github/
│   ├── CODEOWNERS                 # Propietarios de código (revisión exigida por el ruleset)
│   ├── dependabot.yml             # Actualizaciones de npm y de acciones fijadas por SHA
│   └── workflows/
│       ├── ci.yml                 # Orquestador: validación, escaneos, build y despliegues
│       └── deploy.yml             # Workflow reutilizable de despliegue (OIDC + Amplify)
├── docs/                          # Guía en español (empieza en docs/README.md)
├── infra/
│   ├── guard/                     # Reglas cfn-guard (sin comodines, sin cuenta literal)
│   ├── parameters/                # Parámetros no identificadores por entorno (test, production)
│   ├── scripts/                   # deploy-iac.sh, validate.sh, verify-waf.sh
│   └── templates/                 # oidc-provider.yaml, cloudtrail.yaml, environment.yaml
├── scripts/                       # Utilidades Node del pipeline y sus pruebas
│   ├── amplify-deploy.mjs         # CreateDeployment, carga del ZIP, StartDeployment, sondeo
│   ├── check-severity.mjs         # Gating por severidad (security-gate)
│   ├── repo-hygiene.mjs           # Verificación de higiene (identificadores sensibles)
│   ├── session-name.mjs           # Nombre de sesión de STS
│   ├── verify-headers.mjs         # Verificación posdespliegue (HTTPS y cabeceras)
│   └── __tests__/                 # Pruebas unitarias y de propiedades
├── src/                           # Aplicación React ficticia
├── .env.example                   # Plantilla de .env.local (solo marcadores)
├── .nvmrc                         # Versión de Node.js (22.23.4)
├── index.html
├── package.json
└── vite.config.js
```

## Comandos locales

Requieren Node.js 22.23.4 (consulta `.nvmrc`; Node 20 ya no tiene soporte).

```bash
npm ci               # instala dependencias exactas del package-lock.json
npm test             # pruebas con cobertura (vitest)
npm run build        # genera dist/ con el sitio estático
npm run hygiene      # busca identificadores sensibles en archivos versionados
```

Para desplegar la infraestructura de AWS consulta [docs/03-despliegue-infraestructura.md](docs/03-despliegue-infraestructura.md).

## Documentación

La guía completa está en [docs/README.md](docs/README.md): arquitectura, requisitos previos, despliegue, pipeline, OIDC e IAM, seguridad, promoción a producción, pruebas negativas, limpieza de recursos y migración al repositorio de un cliente.

## Licencia

Apache-2.0. Consulta [LICENSE](LICENSE).
