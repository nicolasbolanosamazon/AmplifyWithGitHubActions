# Guía de la prueba de concepto

Esta guía explica cómo crear, operar y limpiar el flujo GitHub Actions → AWS Amplify Hosting con OIDC. El repositorio es público y sintético: todos los ejemplos usan marcadores de posición con la forma `<NOMBRE>`.

## Índice

| Sección | Qué encontrarás |
|---|---|
| [01 Arquitectura](01-arquitectura.md) | Diagrama, flujo, modelo de inyección de valores y supuestos |
| [02 Requisitos previos](02-requisitos-previos.md) | Cuentas, herramientas, permisos y configuración de GitHub paso a paso |
| [03 Despliegue de la infraestructura](03-despliegue-infraestructura.md) | Orden de despliegue, scripts, costos y región |
| [04 Pipeline de GitHub Actions](04-pipeline-github-actions.md) | `ci.yml` y `deploy.yml` job por job |
| [05 OIDC e IAM](05-oidc-iam.md) | Política de confianza, condiciones y política de permisos |
| [06 WAF y seguridad](06-waf-seguridad.md) | Reglas del firewall, cabeceras, escaneos y responsabilidad compartida |
| [07 Promoción a producción](07-promocion-produccion.md) | Aprobación, `deploy-prod` y reversión |
| [08 Conceptos de GitHub Actions](08-conceptos-github-actions.md) | Tabla de conceptos y dónde se configura cada uno |
| [09 Solución de problemas](09-solucion-problemas.md) | Errores frecuentes con causa y corrección |
| [10 Pruebas negativas y evidencias](10-pruebas-negativas-y-evidencias.md) | Procedimientos de verificación y correlación con CloudTrail |
| [11 Limpieza de recursos](11-limpieza-recursos.md) | Orden de eliminación para evitar costos |
| [12 Valores y datos sensibles](12-valores-y-datos-sensibles.md) | Qué va en Secrets, Variables y parámetros de IaC |
| [13 Lista previa a la publicación](13-lista-previa-publicacion.md) | Verificaciones antes de hacer público un repositorio |
| [14 Migración al repositorio del cliente](14-migracion-repositorio-cliente.md) | Advertencias de plan y pasos de reutilización |
| [Checklist de buenas prácticas](checklist-buenas-practicas.md) | Casillas verificables de seguridad y operación |

## Orden de lectura sugerido

1. Para entender el diseño: 01 → 05.
2. Para desplegar: 02 → 03 → 04, y después 07.
3. Para validar la seguridad: 06 → 10 → checklist.
4. Para cerrar el piloto: 11 y 13.
5. Para llevarlo a un cliente: 12 y 14.

## Convenciones

- `<ACCOUNT_ID>`, `<APP_ID>`, `<GITHUB_ORG>`, `<GITHUB_REPO>`, `<NOTIFICATION_EMAIL>`, `<AWS_REGION>` y similares son marcadores. Nunca se sustituyen en archivos versionados.
- Las rutas de menú de GitHub se escriben así: Settings > Environments.
- "Operador" es la persona que despliega la infraestructura con credenciales administrativas temporales.
