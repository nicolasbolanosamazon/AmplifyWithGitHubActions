# 06. Seguridad: firewall, cabeceras, escaneos y responsabilidad compartida

Esta sección describe los controles de seguridad que **realmente** despliega la prueba de concepto. La fuente de verdad es `infra/templates/environment.yaml`.

Volver al [índice](README.md). Ver también la [checklist](checklist-buenas-practicas.md).

## 1. ¿Qué firewall aplica a esta aplicación?

Se verificó qué tipo de firewall corresponde al tipo de aplicación usado.

| Pregunta | Resultado |
|---|---|
| ¿Qué tipo de aplicación es? | App **clásica** de Amplify Hosting, sin conexión Git, con **despliegue manual por ZIP** (`CreateDeployment` y `StartDeployment`). |
| ¿Aplica el "Amplify managed firewall" de las ofertas recientes (Amplify Gen 3)? | **No.** Ese firewall administrado por defecto no aplica a esta app. |
| ¿Qué firewall se usa? | Un **Web ACL propio** de AWS WAF, con ámbito `CLOUDFRONT`, creado en `us-east-1`. |
| ¿Cómo se asocia? | Con el recurso `AWS::WAFv2::WebACLAssociation`, que apunta al ARN de la app de Amplify. |
| ¿Cómo se comprueba? | Con `infra/scripts/verify-waf.sh <test|production>`. |

Consecuencias:

- La plantilla `environment.yaml` solo se despliega en `us-east-1`. Una regla (`SoloUsEast1`) detiene el despliegue en otra región.
- El Web ACL, el grupo de logs `aws-waf-logs-gh-amplify-poc-<entorno>` y la configuración de registro viven en esa región.
- El rol de despliegue de GitHub **no** puede modificar el firewall, las alarmas ni IAM (solo tiene acciones de despliegue de Amplify).

Qué comprueba `verify-waf.sh`:

1. El Web ACL está asociado a la app de Amplify del entorno (con hasta 5 reintentos y espera creciente, por la propagación).
2. Están los tres grupos administrados y la regla de tasa.
3. El modo de cada regla coincide con `WafRuleActionMode` de `infra/parameters/<entorno>.json`.
4. El Registro_WAF redacta las cabeceras `authorization` y `cookie`.

El script no imprime identificadores de cuenta ni de aplicación.

## 2. Reglas del firewall y motivo de cada una

El Web ACL tiene acción por defecto `Allow` y estas reglas, evaluadas por prioridad:

| Prioridad | Regla | Qué cubre | Motivo |
|---|---|---|---|
| 5 | `GeoAllowOnlyConfiguredCountries` | Solicitudes cuyo país de origen no está en `WafAllowedCountries` (por defecto `CO` y `US`). | Reduce la superficie expuesta: solo se atiende tráfico de los países previstos. |
| 10 | `AWSManagedRulesAmazonIpReputationList` | Direcciones IP con mala reputación (bots, escáneres, fuentes de ataque conocidas). | Corta tráfico malicioso conocido antes de evaluar el contenido. |
| 20 | `AWSManagedRulesCommonRuleSet` | Amenazas web comunes (OWASP): cuerpos y cabeceras anómalos, inyecciones, rutas peligrosas. | Línea base de protección de capa 7. |
| 30 | `AWSManagedRulesKnownBadInputsRuleSet` | Patrones de entrada ya explotados (por ejemplo, Log4j). | Bloquea cargas útiles de vulnerabilidades conocidas. |
| 40 | `RateLimitPerIp` | Más solicitudes de las permitidas desde una misma IP en la ventana. | Frena abuso, fuerza bruta y picos de un solo origen. |

Las tres reglas administradas usan `OverrideAction`: `None` (aplican su acción, que es bloquear) en modo BLOCK, y `Count` en modo COUNT. La regla de tasa usa `Block` o `Count` según el modo. La regla geográfica usa siempre `Block`.

### Diferencias entre entornos

| Parámetro | `test` | `production` |
|---|---|---|
| `WafRuleActionMode` | `COUNT` (cuenta y registra, no bloquea) | `BLOCK` (bloquea con HTTP 403) |
| `WafAllowedCountries` (regla geográfica, siempre `BLOCK`) | `CO,US` | `CO,US` |
| `WafRateLimitThreshold` | 2000 | 1000 |
| `WafRateLimitWindowSeconds` | 300 (por defecto) | 300 (por defecto) |
| `WafLogRetentionDays` | 30 | 90 |
| `BlockedRequestsAlarmThreshold` | 100 | 50 |
| `RoleAnomalyAlarmThreshold` | 5 | 3 |

La regla geográfica se evalúa primero (prioridad 5). En ambos entornos bloquea con HTTP 403 lo que no venga de los países permitidos, aunque `test` tenga `WafRuleActionMode` en `COUNT`. Para cambiar la lista, edite `WafAllowedCountries` en `infra/parameters/<entorno>.json` (códigos ISO 3166-1 alfa-2 en mayúsculas, separados por comas y sin espacios) y vuelva a desplegar el entorno. Limitaciones: la geolocalización se basa en la IP, de modo que las personas que usen una VPN o roaming fuera de los países permitidos quedan bloqueadas, y los runners de GitHub no tienen país garantizado, lo que puede afectar a la Verificacion_Postdespliegue. Como las solicitudes bloqueadas por país suman a `BlockedRequests`, la alarma de solicitudes bloqueadas puede activarse con más frecuencia.
El umbral de producción es menor o igual al de pruebas. Los grupos de reglas y las exclusiones deben ser los mismos en ambos entornos. Solo varían modo, umbrales y retención.

## 3. Cómo ajustar el firewall

Todos los cambios se hacen en `infra/parameters/<entorno>.json` y se aplican con `infra/scripts/deploy-iac.sh environment <entorno>` (ver [03](03-despliegue-infraestructura.md)). Después ejecute `infra/scripts/verify-waf.sh <entorno>`.

### 3.1. Revisar las solicitudes contadas (obligatorio antes de pasar a BLOCK y de promover)

En `test` el modo es COUNT. Las reglas no bloquean: registran la coincidencia.

1. Genere tráfico normal del sitio durante un período de validación (por ejemplo, varios días).
2. Abra CloudWatch, Logs Insights, grupo `aws-waf-logs-gh-amplify-poc-test` (región `us-east-1`).
3. Liste las solicitudes que coincidieron con alguna regla. Consulta de ejemplo:

```
fields @timestamp, action, terminatingRuleId, httpRequest.uri, httpRequest.clientIp
| filter ispresent(ruleGroupList.0.ruleGroupId)
| sort @timestamp desc
| limit 100
```

4. Para cada coincidencia, decida si es tráfico malicioso (bien) o un **falso positivo** (tráfico legítimo bloqueable).
5. **Deje un registro escrito** de la revisión. Debe incluir: fecha, período revisado, número de coincidencias, regla que coincidió, decisión y quién la tomó. Guárdelo en un pull request, un issue o un documento del equipo. No incluya IDs de cuenta ni de aplicación.
6. Sin ese registro escrito **no** cambie a BLOCK ni promueva a producción.

### 3.2. Cambiar de COUNT a BLOCK

1. Con el registro de revisión hecho, cambie `WafRuleActionMode` a `BLOCK` en `infra/parameters/test.json`.
2. Abra un pull request, apruébelo y fusiónelo.
3. Despliegue con `deploy-iac.sh environment test`.
4. Ejecute `verify-waf.sh test`. Debe indicar `Modo de ... = BLOCK` en cada regla.

### 3.3. Excluir una regla con justificación

Si una regla del `AWSManagedRulesCommonRuleSet` bloquea tráfico legítimo, puede pasarla a Count sin apagar todo el grupo:

- Parámetro `WafExcludedRules`: hasta **3** nombres de reglas del Common rule set, separados por comas.
- Esas reglas pasan a `Count` (`RuleActionOverrides`). El resto sigue en el modo del entorno.
- **Cada exclusión requiere justificación escrita.** Regístrela en esta sección (tabla siguiente) en el mismo pull request.

| Regla excluida | Entorno | Motivo | Fecha | Responsable |
|---|---|---|---|---|
| (ninguna) | — | La prueba de concepto no define exclusiones. | — | — |

Aplique la misma exclusión en `test` y en `production`, para que producción use lo validado en pruebas.

### 3.4. Modificar el umbral de la regla de tasa

1. Revise en los logs cuántas solicitudes por IP genera el uso normal en la ventana.
2. Edite `WafRateLimitThreshold` (y, si hace falta, `WafRateLimitWindowSeconds`: 60, 120, 300 o 600).
3. Mantenga el umbral de producción menor o igual al de pruebas.
4. Despliegue y verifique como en 3.2.

## 4. Cabeceras de seguridad HTTP

Se definen en `CustomHeaders` de la app de Amplify (`environment.yaml`) y se aplican a todas las rutas (`pattern: '**'`).

| Cabecera | Valor real | Motivo |
|---|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | Obliga al navegador a usar HTTPS durante un año, también en subdominios. |
| `Content-Security-Policy` | `default-src 'self'; frame-ancestors 'none'; script-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'` | Solo permite cargar recursos del propio origen. Sin `unsafe-inline` ni `unsafe-eval`. Impide incrustar el sitio en marcos, plugins y formularios hacia otros orígenes. |
| `X-Content-Type-Options` | `nosniff` | Evita que el navegador adivine el tipo de contenido. |
| `X-Frame-Options` | `DENY` | Impide el clickjacking en navegadores que no usan `frame-ancestors`. |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Limita la información de origen que se envía a otros sitios. |
| `Permissions-Policy` | `geolocation=(), camera=(), microphone=(), payment=(), usb=(), interest-cohort=()` | Desactiva funciones del navegador que la aplicación React no usa. |

HTTPS: Amplify redirige HTTP a HTTPS con una redirección permanente.

### Verificación posdespliegue

`scripts/verify-headers.mjs` se ejecuta tras cada despliegue, en `test` y en `production`. Comprueba:

- la presencia y el valor esperado de cada cabecera (HSTS con `max-age` de al menos 31536000 e `includeSubDomains`; CSP con `default-src` restrictivo, `frame-ancestors 'none'` y sin `unsafe-inline` ni `unsafe-eval` en scripts; el resto con su valor);
- que HTTP responde con redirección permanente (301 o 308) hacia HTTPS.

Hace **3 intentos con 10 s de espera** entre ellos, porque la propagación puede tardar. Si falla, el job termina en error e indica la comprobación fallida. No imprime la URL ni el ID de la aplicación.

### Ajustar la Content-Security-Policy

Si la aplicación incorpora un origen nuevo (por ejemplo, una API, una fuente o una imagen externa):

1. Identifique la directiva que bloquea (la consola del navegador muestra `Refused to load ...`).
2. Agregue **solo el origen exacto** a la directiva correspondiente. Ejemplos: `connect-src 'self' https://api.example.com`, `img-src 'self' https://cdn.example.com`.
3. No use `*`, `unsafe-inline` ni `unsafe-eval`. Para scripts en línea, mueva el código a un archivo `.js`.
4. Edite `CustomHeaders` en `infra/templates/environment.yaml`.
5. Si cambia otras directivas, revise si `scripts/verify-headers.mjs` sigue aceptando el valor (exige `default-src` restrictivo y sin `unsafe-*` en `script-src`).
6. Despliegue la plantilla en `test`, pruebe el sitio y la verificación posdespliegue, y luego promueva.

## 5. Escaneos de seguridad y umbral de severidad

El workflow `ci.yml` ejecuta estos escaneos (detalle en [04](04-pipeline-github-actions.md)):

| Escaneo | Qué hace | Dónde se ve |
|---|---|---|
| CodeQL | Análisis estático de JavaScript y TypeScript. | Job `codeql`; pestaña Security > Code scanning. |
| Secret scanning con push protection | Detecta secretos en el repositorio y rechaza pushes que los contienen. | Settings > Advanced Security (o Code security); Security > Secret scanning. |
| Dependabot | Propone actualizaciones de `npm` y de `github-actions` (acciones fijadas por SHA). | `.github/dependabot.yml`; pestaña Pull requests. |
| Dependency review | En pull requests, falla ante dependencias nuevas con severidad `high` o superior. | Job `dependency-review`. |
| `npm audit` | Audita las dependencias con nivel `high`. | Job `npm-audit`; artefacto `npm-audit-report`. |

**Umbral_Severidad:** `high`. El job `security-gate` ejecuta `scripts/check-severity.mjs --threshold=high` y falla si existe algún hallazgo de severidad **alta o crítica** en `npm audit` o en CodeQL (y alertas de secret scanning, si la API está disponible). `build` depende de `security-gate`, por lo que un hallazgo bloquea la compilación y el despliegue. El job `repo-hygiene` (`node scripts/repo-hygiene.mjs --tracked`) también bloquea `build`.

### Tratar un hallazgo

1. Abra el hallazgo y lea la descripción y el archivo afectado.
2. Si es real, corríjalo (actualice la dependencia o cambie el código) y abra un pull request.
3. Si es un secreto expuesto, **rótelo o recréelo** en AWS y luego cierre la alerta. Borrar el archivo no basta, porque queda en el historial.

### Tratar un falso positivo

1. Confirme por escrito por qué no aplica (código inalcanzable, dato de prueba, etc.).
2. En GitHub, abra la alerta (Security > Code scanning, o Security > Secret scanning) y elija **Dismiss alert**.
3. Seleccione el motivo (`False positive`, `Used in tests` o `Won't fix`) y escriba el comentario de justificación.
4. Deje constancia en el pull request o issue relacionado.

> **Limitaciones de plan.** En repositorios privados, CodeQL, secret scanning, push protection y dependency review requieren GitHub Advanced Security. En repositorios públicos están disponibles sin costo. Dependabot funciona en ambos casos. Detalle en [14](14-migracion-repositorio-cliente.md).

## 6. Shield Standard frente a WAF

| | AWS Shield Standard | AWS WAF (este proyecto) |
|---|---|---|
| Capas | 3 y 4 (red y transporte) | 7 (aplicación, HTTP) |
| Qué mitiga | Ataques de denegación de servicio volumétricos y de estado (SYN flood, reflexión UDP). | Inyecciones, bots, entradas maliciosas conocidas, abuso por tasa. |
| Configuración | Ninguna. Se aplica sin costo a los recursos de CloudFront (que sirve Amplify). | Web ACL, reglas, modos, umbrales y logs, definidos en `environment.yaml`. |
| Quién lo opera | AWS | AWS opera el servicio; usted configura y revisa las reglas. |

La regla de tasa y las reglas administradas cubren la capa 7. Shield Standard no sustituye al WAF, y el WAF no sustituye a Shield.

## 7. Responsabilidad compartida

| AWS opera | Usted configura y opera |
|---|---|
| Infraestructura de Amplify Hosting y CloudFront. | Contenido y código del sitio, y sus dependencias. |
| El servicio AWS WAF y sus listas de reglas administradas. | Selección de reglas, modo, exclusiones y umbral de tasa. |
| Shield Standard (capas 3 y 4). | Revisión de logs y respuesta a las alarmas. |
| Disponibilidad de IAM, STS, CloudTrail y CloudWatch. | Políticas de IAM, confianza OIDC y reglas de los GitHub Environments. |
| Seguridad de los runners hospedados de GitHub (lo opera GitHub). | Configuración de GitHub: ramas, environments, secrets, escaneos. |
| — | Retención de registros (WAF y CloudTrail) y su costo. |

## 8. Por qué `id-token: write` solo en los jobs de despliegue

- `id-token: write` permite a un job pedir un token OIDC a GitHub. Quien tenga ese token puede intentar asumir el rol de AWS.
- Por eso se concede **solo** a `deploy-test`, `deploy-prod` y al job interno de `deploy.yml`. El resto de jobs (instalación, pruebas, escaneos, compilación) no puede obtener credenciales de AWS.
- La condición `sub` de la política de confianza incluye el GitHub Environment (`repo:<GITHUB_ORG>/<GITHUB_REPO>:environment:<ENTORNO>`). Así, un job sin ese environment no puede asumir el rol.
- **La protección real** es la condición `sub` de la política de confianza junto con las reglas de los GitHub Environments (revisores requeridos y ramas permitidas). **No** es la confidencialidad del repositorio: en un repositorio público, cualquiera lee el código y los nombres de la organización y del repositorio.

Detalle en [05](05-oidc-iam.md).

## 9. Riesgos que el proyecto no cubre

- Vulnerabilidades en el código de la aplicación o en dependencias que aún no tienen aviso publicado.
- Ataques de capa 7 que no coinciden con las reglas administradas (por ejemplo, abuso de lógica de negocio).
- Ataques distribuidos de baja tasa que no superan el umbral por IP.
- Un secreto que ya se publicó antes de activar push protection (requiere rotación).
- Compromiso de una cuenta de GitHub con permisos de administración o de un revisor requerido.
- Ataques a la cadena de suministro de una acción o dependencia cuyo SHA se actualice sin revisar.
- Costos por tráfico malicioso y por retención de logs.
- La instalación de dependencias (`npm ci`) y los escaneos ocurren en runners de GitHub, que están fuera del control de AWS.

## 10. Mejoras opcionales

- **AWS Shield Advanced**: protección DDoS ampliada, visibilidad y soporte del equipo de respuesta de AWS (costo adicional).
- **Runners propios** (autoalojados) en una red controlada, si necesita aislar la compilación.
- Más reglas administradas de AWS WAF (por ejemplo, Bot Control) y un grupo de reglas propias.
- Dominio propio con certificado y política de DNS.
- Paso de aprobación adicional o ventanas de cambio para producción.
- Envío de los logs del WAF y de CloudTrail a una cuenta central de seguridad.
