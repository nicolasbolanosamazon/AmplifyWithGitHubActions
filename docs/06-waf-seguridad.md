# 06. Seguridad: firewall, cabeceras, escaneos y responsabilidad compartida

Esta sección describe los controles de seguridad que **realmente** despliega la prueba de concepto sobre AWS Amplify (Gen 3). Las fuentes de verdad son `next.config.mjs` (cabeceras), `infra/templates/firewall.yaml` (firewall propio opcional) y `infra/templates/environment.yaml` (rol y alarmas).

Volver al [índice](README.md). Ver también la [checklist](checklist-buenas-practicas.md). Guía oficial del flujo: [Deploy with GitHub Actions](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html).

## 1. ¿Qué firewall protege la aplicación?

Hay dos niveles. El primero siempre está activo. El segundo es opcional.

| Nivel | Qué es | Costo y requisitos |
|---|---|---|
| **Amplify managed firewall** (por defecto) | Toda app Gen 3 lo recibe sin configurar nada. Aplica tres grupos administrados de AWS WAF: `AWSManagedRulesKnownBadInputsRuleSet`, `AWSManagedRulesAmazonIpReputationList` y `AWSManagedRulesCommonRuleSet`. Incluye AWS Shield Standard. Enmascara `authorization`, `cookie`, `x-api-key`, `apikey` y `x-amplifygen3-session` en los registros. | Sin costo ni configuración. |
| **Firewall propio** (opcional) | Un Web ACL de AWS WAF que usted crea con `infra/templates/firewall.yaml` y asocia a la app. Añade lo que el administrado no ofrece: lista de países permitidos y límite de tasa por IP. | Requiere el plan **Pro** de Amplify o superior. Ver [Pricing and spend limits](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html). |

Puntos que debe conocer del firewall propio:

- Es un Web ACL de ámbito `CLOUDFRONT`, que solo puede crearse en `us-east-1`. Una regla de la plantilla (`SoloUsEast1`) detiene el despliegue en otra región. La app de Amplify puede estar en cualquier región compatible.
- Hay **uno por app** y aplica a **todos sus entornos** (`preview` y `production`). Ya no existe un firewall distinto por entorno, ni un modo COUNT en pruebas y BLOCK en producción.
- Ya no hay `verify-waf.sh`. Se comprueba con la CLI y la consola (sección 3.3).
- El rol de despliegue de GitHub **no** puede asociar ni desasociar firewalls (`Associate/DisassociateWebACL` están en el `Deny` explícito de `environment.yaml`). La asociación la hace la persona operadora.

## 2. Reglas del firewall propio y motivo de cada una

El Web ACL tiene acción por defecto `Allow` y estas reglas, evaluadas por prioridad:

| Prioridad | Regla | Qué cubre | Motivo |
|---|---|---|---|
| 5 | `GeoAllowOnlyConfiguredCountries` | Solicitudes cuyo país de origen no está en `WafAllowedCountries` (por defecto `CO` y `US`). | Reduce la superficie expuesta: solo se atiende tráfico de los países previstos. |
| 10 | `AWSManagedRulesAmazonIpReputationList` | Direcciones IP con mala reputación (bots, escáneres, fuentes de ataque conocidas). | Corta tráfico malicioso conocido antes de evaluar el contenido. |
| 20 | `AWSManagedRulesCommonRuleSet` | Amenazas web comunes (OWASP): cuerpos y cabeceras anómalos, inyecciones, rutas peligrosas. | Línea base de protección de capa 7. |
| 30 | `AWSManagedRulesKnownBadInputsRuleSet` | Patrones de entrada ya explotados (por ejemplo, Log4j). | Bloquea cargas útiles de vulnerabilidades conocidas. |
| 40 | `RateLimitPerIp` | Más solicitudes de las permitidas desde una misma IP en la ventana (por defecto 1000 en 300 s). | Frena abuso, fuerza bruta y picos de un solo origen. |

Los tres grupos administrados son los mismos que ya trae el firewall por defecto. La utilidad real del firewall propio está en las prioridades 5 y 40.

Modo de acción (`WafRuleActionMode`):

- Los grupos administrados y `RateLimitPerIp` usan `Count` en modo `COUNT` (por defecto) y bloquean con HTTP 403 en modo `BLOCK`.
- La regla geográfica usa **siempre** `Block`, con independencia del modo. Es la regla de países `CO,US` que el equipo añadió antes; ahora es de la app y no de cada entorno.

Limitaciones de la regla geográfica: la geolocalización se basa en la IP. Una persona con VPN o roaming fuera de `CO` y `US` queda bloqueada. Los runners de GitHub no tienen país garantizado, lo que puede afectar a la verificación posdespliegue si el sitio se consulta desde ellos. Las solicitudes bloqueadas por país suman a `BlockedRequests`, así que la alarma puede activarse con más frecuencia.

Otros recursos de la plantilla:

- Registro `aws-waf-logs-<app>` en CloudWatch Logs, con `authorization` y `cookie` redactadas y retención `WafLogRetentionDays` (por defecto 90).
- Alarma `<app>-waf-blocked-requests`, que notifica al tópico SNS del stack de `production` (parámetro `NotificationTopicArn`).

## 3. Operar el firewall propio

### 3.1. Desplegarlo y asociarlo

1. Despliegue primero los stacks de entorno (para tener el tópico SNS) y cree la app (ver [03](03-despliegue-infraestructura.md)).
2. Despliegue el firewall en `us-east-1`: `NOTIFICATION_TOPIC_ARN=<TOPIC_ARN> infra/scripts/deploy-iac.sh firewall`. Empieza en `COUNT`.
3. Copie la salida `WebAclArn` y asócielo con credenciales de la persona operadora:

```bash
aws amplifygen3 app edit --app tienda-ficticia-poc --firewall-web-acl <WEB_ACL_ARN>
```

4. Para quitarlo: `aws amplifygen3 app edit --app tienda-ficticia-poc --firewall-web-acl ""`.

### 3.2. Revisar las solicitudes contadas (obligatorio antes de pasar a BLOCK)

AWS recomienda probar las reglas en modo Count antes de bloquear. El procedimiento es:

1. Con el firewall en `COUNT`, genere tráfico normal del sitio durante un período de validación (por ejemplo, varios días).
2. Abra CloudWatch, Logs Insights, grupo `aws-waf-logs-tienda-ficticia-poc` (región `us-east-1`).
3. Liste las solicitudes que coincidieron con alguna regla:

```
fields @timestamp, action, terminatingRuleId, httpRequest.uri, httpRequest.clientIp
| filter ispresent(ruleGroupList.0.ruleGroupId)
| sort @timestamp desc
| limit 100
```

4. Para cada coincidencia, decida si es tráfico malicioso (bien) o un **falso positivo** (tráfico legítimo bloqueable).
5. **Deje un registro escrito** de la revisión: fecha, período revisado, número de coincidencias, regla, decisión y quién la tomó. Guárdelo en un pull request, un issue o un documento del equipo, sin IDs de cuenta.
6. Sin ese registro escrito **no** cambie a `BLOCK`.

### 3.3. Cambiar de COUNT a BLOCK

1. Con el registro de revisión hecho, cambie `WafRuleActionMode` a `BLOCK` en `infra/parameters/firewall.json`.
2. Abra un pull request, apruébelo y fusiónelo.
3. Vuelva a ejecutar `infra/scripts/deploy-iac.sh firewall`.
4. Compruebe en la consola de WAF (Web ACL `tienda-ficticia-poc-firewall`) que cada regla muestra la acción esperada, y que la app tiene el firewall asociado en la consola de Amplify.
5. Vigile la alarma `<app>-waf-blocked-requests` durante las primeras horas.

Como el firewall es único, el cambio afecta a `preview` y a `production` a la vez. Si quiere probar en `preview` antes, hágalo con un Web ACL temporal asociado a una app de prueba.

### 3.4. Ajustar umbrales

Edite `WafRateLimitThreshold` (y, si hace falta, `WafRateLimitWindowSeconds`: 60, 120, 300 o 600) tras revisar cuántas solicitudes por IP genera el uso normal. Para la lista de países edite `WafAllowedCountries` (códigos ISO 3166-1 alfa-2 en mayúsculas, separados por comas y sin espacios). Despliegue de nuevo el stack `firewall`.

## 4. Cabeceras de seguridad HTTP

En Gen 3 las cabeceras **solo** se definen en el framework. Se escriben en `headers()` de `next.config.mjs` y Amplify las aplica en el borde, también a los archivos estáticos. No existe `customHttp.yml` ni cabeceras en `amplify.jsonc`. Un sitio estático sin framework compatible no puede tener cabeceras propias; por eso la PoC se migró a Next.js. Las reglas de `headers()` no llevan condiciones `has` ni `missing`, porque Amplify no las aplica.

| Cabecera | Valor real | Motivo |
|---|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | Obliga al navegador a usar HTTPS durante un año, también en subdominios. |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'` | Solo permite cargar recursos del propio origen. Sin `unsafe-inline` ni `unsafe-eval` en scripts. |
| `X-Content-Type-Options` | `nosniff` | Evita que el navegador adivine el tipo de contenido. |
| `X-Frame-Options` | `DENY` | Impide el clickjacking en navegadores que no usan `frame-ancestors`. |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Limita la información de origen que se envía a otros sitios. |
| `Permissions-Policy` | `geolocation=(), camera=(), microphone=(), payment=(), usb=()` | Desactiva funciones del navegador que el sitio no usa. |

HTTPS: los dominios `.app` están en la lista de precarga HSTS de los navegadores. Por eso `verify-headers.mjs` acepta que HTTP redirija de forma permanente a HTTPS **o** que el puerto HTTP no responda.

### Por qué Pages Router y webpack

La CSP usa `script-src 'self'`, sin `unsafe-inline`. El App Router y Turbopack generan scripts en línea que esa CSP bloquearía y la página dejaría de funcionar. Por eso el proyecto usa **Pages Router** y compila con `next build --webpack` (ver `amplify.jsonc`). Con el adaptador nativo `@aws-amplifygen3/adapter-nextjs` (`adapterPath` en `next.config.mjs`), la salida va a `.amplify/`.

Dos controles lo vigilan:

- `scripts/check-inline-scripts.mjs .amplify/static` falla el build si encuentra un `<script>` ejecutable en línea o un manejador como `onclick=`.
- En desarrollo, `next.config.mjs` añade `'unsafe-eval'` a `script-src` solo cuando `NODE_ENV` es `development`. Nunca en producción.

`style-src` conserva `'unsafe-inline'` para estilos. Es una concesión conocida de la PoC: los estilos en línea no ejecutan código, pero amplían la superficie frente a una CSP más estricta.

### Verificación posdespliegue

`scripts/verify-headers.mjs` se ejecuta tras cada despliegue, en `preview` y en `production`, contra `SITE_URL` (la URL propia del despliegue). Comprueba la presencia y el valor de cada cabecera (HSTS con `max-age` de al menos 31536000 e `includeSubDomains`; CSP con `default-src` restrictivo, `frame-ancestors 'none'` y sin `unsafe-inline` ni `unsafe-eval` en scripts) y la regla de HTTP a HTTPS descrita arriba. Hace **3 intentos con 10 s de espera**, porque la propagación puede tardar.

### Ajustar la Content-Security-Policy

Si el sitio incorpora un origen nuevo (una API, una fuente o una imagen externa):

1. Identifique la directiva que bloquea (la consola del navegador muestra `Refused to load ...`).
2. Agregue **solo el origen exacto** a la directiva. Ejemplos: `connect-src 'self' https://api.example.com`, `img-src 'self' https://cdn.example.com`.
3. No use `*`, `unsafe-inline` ni `unsafe-eval` en `script-src`. Mueva el código en línea a un archivo `.js`.
4. Edite `CONTENT_SECURITY_POLICY` en `next.config.mjs`.
5. Revise las pruebas de `scripts/__tests__/next-config.test.mjs` y que `verify-headers.mjs` siga aceptando el valor.
6. Abra un pull request: el despliegue de `preview` ejecuta la verificación antes de que nada llegue a `production`.

## 5. Escaneos de seguridad y umbral de severidad

El workflow `ci.yml` ejecuta estos escaneos (detalle en [04](04-pipeline-github-actions.md)):

| Escaneo | Qué hace | Dónde se ve |
|---|---|---|
| CodeQL | Análisis estático de JavaScript y TypeScript. | Job `codeql`; pestaña Security > Code scanning. |
| Secret scanning con push protection | Detecta secretos y rechaza pushes que los contienen. | Settings > Advanced Security (o Code security); Security > Secret scanning. |
| Dependabot | Propone actualizaciones de `npm` y de `github-actions` (acciones fijadas por SHA). | `.github/dependabot.yml`; pestaña Pull requests. |
| Dependency review | En pull requests, falla ante dependencias nuevas con severidad `high` o superior. | Job `dependency-review`. |
| `npm audit` | Audita las dependencias con nivel `high`. | Job `npm-audit`; artefacto `npm-audit-report`. |

**Umbral_Severidad:** `high`. El job `security-gate` ejecuta `scripts/check-severity.mjs --threshold=high` y falla si hay un hallazgo **alto o crítico** en `npm audit` o en CodeQL (y alertas de secret scanning, si la API está disponible). `build` depende de `security-gate`, así que un hallazgo bloquea la compilación y el despliegue. El job `repo-hygiene` (`node scripts/repo-hygiene.mjs --tracked`) también bloquea `build`.

### Tratar un hallazgo

1. Abra el hallazgo y lea la descripción y el archivo afectado.
2. Si es real, corríjalo (actualice la dependencia o cambie el código) y abra un pull request.
3. Si es un secreto expuesto, **rótelo o recréelo** en AWS y luego cierre la alerta. Borrar el archivo no basta, porque queda en el historial.

### Tratar un falso positivo

1. Confirme por escrito por qué no aplica.
2. En GitHub, abra la alerta y elija **Dismiss alert**.
3. Seleccione el motivo (`False positive`, `Used in tests` o `Won't fix`) y escriba la justificación.
4. Deje constancia en el pull request o issue relacionado.

> **Limitaciones de plan.** En repositorios privados, CodeQL, secret scanning, push protection y dependency review requieren GitHub Advanced Security. En repositorios públicos están disponibles sin costo. Dependabot funciona en ambos casos. Detalle en [14](14-migracion-repositorio-cliente.md).

## 6. Shield Standard frente a WAF

| | AWS Shield Standard | AWS WAF (firewall de Amplify) |
|---|---|---|
| Capas | 3 y 4 (red y transporte) | 7 (aplicación, HTTP) |
| Qué mitiga | Denegación de servicio volumétrica y de estado (SYN flood, reflexión UDP). | Inyecciones, bots, entradas maliciosas conocidas y, con el firewall propio, país y abuso por tasa. |
| Configuración | Ninguna. Viene con toda app Gen 3. | El firewall administrado no se configura. El propio se define en `firewall.yaml`. |
| Quién lo opera | AWS | AWS opera el servicio; usted configura y revisa las reglas del firewall propio. |

Shield Standard no sustituye al WAF, y el WAF no sustituye a Shield.

## 7. Responsabilidad compartida

| AWS opera | Usted configura y opera |
|---|---|
| Infraestructura de Amplify Gen 3 y su red de entrega. | Contenido y código del sitio, y sus dependencias. |
| El servicio AWS WAF, sus listas administradas y el Amplify managed firewall. | Si usa firewall propio: reglas, modo, umbrales y revisión de coincidencias. |
| Shield Standard (capas 3 y 4). | Revisión de logs y respuesta a las alarmas. |
| Disponibilidad de IAM, STS, CloudTrail y CloudWatch. | Políticas de IAM, confianza OIDC y reglas de los GitHub Environments. |
| Seguridad de los runners hospedados de GitHub (lo opera GitHub). | Configuración de GitHub: ramas, environments, secrets, escaneos. |
| — | Retención de registros (WAF y CloudTrail) y su costo. |

## 8. Por qué `id-token: write` solo en los jobs de despliegue

- `id-token: write` permite a un job pedir un token OIDC a GitHub. Quien tenga ese token puede intentar asumir el rol de AWS.
- Se concede **solo** a `deploy-preview`, `deploy-prod` y al job interno de `deploy.yml`. El resto de jobs no puede obtener credenciales de AWS.
- La condición `sub` de la política de confianza incluye el GitHub Environment (`repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:<ENTORNO>`).
- **La protección real** es la política de confianza junto con las reglas de los GitHub Environments (revisores en `production`, ramas permitidas). **No** es la confidencialidad del repositorio.

Detalle en [05](05-oidc-iam.md).

## 9. Riesgos que el proyecto no cubre

- Vulnerabilidades en el código o en dependencias sin aviso publicado.
- Ataques de capa 7 que no coinciden con las reglas administradas (por ejemplo, abuso de lógica de negocio).
- Ataques distribuidos de baja tasa que no superan el umbral por IP (si usa firewall propio) o que el firewall administrado no detecta.
- Un secreto publicado antes de activar push protection (requiere rotación).
- Compromiso de una cuenta de GitHub con permisos de administración o de un revisor requerido.
- Cadena de suministro: una acción o dependencia cuyo SHA se actualice sin revisar.
- Costos por tráfico malicioso y por retención de logs.
- Un rol con `CreateDeployment` de backend llega a cualquier backend de la cuenta. La PoC no tiene backend. AWS recomienda separar entornos de distinta confianza en cuentas distintas.
- Los pull requests del **mismo repositorio** ejecutan su código con un rol que puede desplegar en `preview`. `production` sigue protegido por la rama `main` y los revisores requeridos. Los forks no reciben token OIDC.
- La lista de acciones IAM que usa la CLI de `amplifygen3` no se pudo probar sin cuenta. Se valida en la primera ejecución real (ver [09](09-solucion-problemas.md)).

## 10. Mejoras opcionales

- **AWS Shield Advanced**: protección DDoS ampliada y soporte del equipo de respuesta de AWS (costo adicional).
- **Runners propios** en una red controlada, si necesita aislar la compilación.
- Más reglas administradas de AWS WAF (por ejemplo, Bot Control) y reglas propias.
- Dominio propio con certificado y política de DNS.
- Cuentas AWS separadas para `preview` y `production`.
- Envío de los logs del WAF y de CloudTrail a una cuenta central de seguridad.
