# Guía de la prueba de concepto

Esta guía explica cómo crear, operar y limpiar el flujo GitHub Actions → AWS Amplify (Gen 3) con OIDC. El repositorio es público y sintético: todos los ejemplos usan marcadores de posición con la forma `<NOMBRE>`.

## Índice

| Sección | Qué encontrarás |
|---|---|
| [01 Arquitectura](01-arquitectura.md) | Diagramas, flujo de despliegue, firewall, modelo de inyección de valores y supuestos |
| [02 Requisitos previos](02-requisitos-previos.md) | Cuentas, herramientas (AWS CLI con `amplifygen3`, Node 24), permisos y GitHub Environments `preview` y `production` |
| [03 Despliegue de la infraestructura](03-despliegue-infraestructura.md) | Orden de despliegue con `aws amplifygen3 create`, migración desde la versión anterior, scripts, región y costos |
| [04 Pipeline de GitHub Actions](04-pipeline-github-actions.md) | `ci.yml` y `deploy.yml` job por job |
| [05 OIDC e IAM](05-oidc-iam.md) | Confianza por entorno, política de permisos real, `Deny` explícito y advertencia de AWS |
| [06 Firewall y seguridad](06-waf-seguridad.md) | Firewall administrado de Amplify, firewall propio opcional, cabeceras, escaneos y responsabilidad compartida |
| [07 Promoción a producción](07-promocion-produccion.md) | Aprobación, `deploy-prod` y reversión |
| [08 Conceptos de GitHub Actions](08-conceptos-github-actions.md) | Tabla de conceptos y dónde se configura cada uno |
| [09 Solución de problemas](09-solucion-problemas.md) | Errores frecuentes con causa y corrección |
| [10 Pruebas negativas y evidencias](10-pruebas-negativas-y-evidencias.md) | Procedimientos de verificación y correlación con CloudTrail |
| [11 Limpieza de recursos](11-limpieza-recursos.md) | Orden de eliminación para evitar costos |
| [12 Valores y datos sensibles](12-valores-y-datos-sensibles.md) | Qué va en Secrets, Variables y parámetros de IaC |
| [13 Lista previa a la publicación](13-lista-previa-publicacion.md) | Verificaciones antes de hacer público un repositorio |
| [14 Migración al repositorio del cliente](14-migracion-repositorio-cliente.md) | Advertencias de plan y pasos de reutilización |
| [Checklist de buenas prácticas](checklist-buenas-practicas.md) | Casillas verificables de seguridad y operación |

> **Versión Gen 3.** Esta guía describe el despliegue en AWS Amplify (Gen 3) con `aws amplifygen3`. La versión anterior usaba Amplify Hosting (apps y ramas en CloudFormation, entornos `test` y `production`, WAF por entorno). Si vienes de ella, empieza por la sección de migración de [03](03-despliegue-infraestructura.md#migración-desde-la-versión-anterior-amplify-hosting). Fuente oficial: [Deploy with GitHub Actions](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html).

## Orden de lectura sugerido

1. Para entender el diseño: 01 → 05.
2. Para desplegar: 02 → 03 → 04, y después 07.
3. Para validar la seguridad: 06 → 10 → checklist.
4. Para cerrar el piloto: 11 y 13.
5. Para llevarlo a un cliente: 12 y 14.

## Convenciones

- `<ACCOUNT_ID>`, `<GITHUB_ORG>`, `<GITHUB_REPO>`, `<NOTIFICATION_EMAIL>`, `<AWS_REGION>` y similares son marcadores. Nunca se sustituyen en archivos versionados.
- Los entornos se llaman `preview` y `production`, tanto en GitHub (Environments) como en Amplify. El nombre de la app es `tienda-ficticia-poc` (`amplify.jsonc`).
- Las rutas de menú de GitHub se escriben así: Settings > Environments.
- "Operador" es la persona que despliega la infraestructura con credenciales administrativas temporales.
