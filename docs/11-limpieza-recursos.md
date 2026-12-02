# 11. Limpieza de recursos

Esta guía elimina los recursos de la prueba de concepto para evitar costos posteriores. El orden es el inverso al de despliegue.

## Qué cuesta si lo dejas encendido

Mientras existan, estos recursos generan cargos: la asociación del Web ACL con cada app de Amplify (15 USD/mes por app asociada, ver [03-despliegue-infraestructura.md](03-despliegue-infraestructura.md)), las reglas y solicitudes de WAF, CloudTrail y su almacenamiento, CloudWatch Logs y las alarmas. Amplify Hosting, SNS y los roles IAM cuestan muy poco o nada en uso bajo.

## Antes de empezar

- Usa credenciales administrativas temporales de la persona operadora (las mismas con las que desplegaste). Las del pipeline no tienen permisos para esto.
- Trabaja en la región de los stacks (`<AWS_REGION>`, `us-east-1` por la regla de WAF).
- Confirma que borras los recursos de esta prueba de concepto y no los de otro proyecto. Revisa el nombre de cada stack antes de eliminarlo.
- Anota el nombre del bucket del trail **antes** de eliminar el stack `gh-amplify-poc-cloudtrail`. La salida desaparece con el stack:

  ```bash
  aws cloudformation describe-stacks --region <AWS_REGION> \
    --stack-name gh-amplify-poc-cloudtrail \
    --query "Stacks[0].Outputs[?OutputKey=='TrailBucketName'].OutputValue | [0]" --output text
  ```

- Si quieres conservar el historial de auditoría, copia ahora los archivos del bucket a otro lugar. Después de la limpieza no habrá registro de quién desplegó qué.

## Orden de eliminación

| Orden | Stack | Qué elimina | Condición |
|---|---|---|---|
| 1 | `gh-amplify-poc-production-environment` | App y rama de Amplify, Rol_Despliegue_Produccion, Firewall_Amplify y su asociación, Registro_WAF, tópico SNS, filtros de métricas y alarmas de `production` | Siempre |
| 2 | `gh-amplify-poc-test-environment` | Lo mismo para `test` | Siempre |
| 3 | `gh-amplify-poc-cloudtrail` | Trail `gh-amplify-poc-trail`, su grupo de logs y el rol de entrega. El bucket se conserva (DeletionPolicy Retain) | Solo si lo creó este proyecto |
| 3b | Bucket del trail | Se vacía y se borra a mano | Tras el paso 3 |
| 4 | `gh-amplify-poc-oidc` | Proveedor OIDC de GitHub | Solo si lo creó este proyecto y ningún otro rol lo usa |

Elimina los stacks de entorno antes que `cloudtrail`: los filtros de métricas de los entornos escriben sobre el grupo de logs del trail.

## Paso 1. Entorno de producción

```bash
aws cloudformation delete-stack --region <AWS_REGION> --stack-name gh-amplify-poc-production-environment
aws cloudformation wait stack-delete-complete --region <AWS_REGION> --stack-name gh-amplify-poc-production-environment
```

El mismo paso borra el sitio publicado, que deja de responder. Las suscripciones de correo desaparecen con el tópico.

## Paso 2. Entorno de pruebas

```bash
aws cloudformation delete-stack --region <AWS_REGION> --stack-name gh-amplify-poc-test-environment
aws cloudformation wait stack-delete-complete --region <AWS_REGION> --stack-name gh-amplify-poc-test-environment
```

Este stack contiene el Firewall_Amplify, el Registro_WAF (`aws-waf-logs-gh-amplify-poc-test`), las alarmas, el tópico y los roles.

Si un stack termina en `DELETE_FAILED`, lee la causa con:

```bash
aws cloudformation describe-stack-events --region <AWS_REGION> --stack-name <STACK> \
  --query "StackEvents[?ResourceStatus=='DELETE_FAILED'].[LogicalResourceId,ResourceStatusReason]" --output table
```

Corrige la causa y vuelve a eliminar. No reintentes con "retain resources" sin saber qué quedaría vivo.

## Paso 3. CloudTrail

Solo si lo creó este proyecto. Si usabas un trail propio y omitiste `cloudtrail.yaml`, no hay stack que borrar: no toques tu trail.

```bash
aws cloudformation delete-stack --region <AWS_REGION> --stack-name gh-amplify-poc-cloudtrail
aws cloudformation wait stack-delete-complete --region <AWS_REGION> --stack-name gh-amplify-poc-cloudtrail
```

El stack elimina el trail `gh-amplify-poc-trail` (multirregión), el grupo de logs de nombre generado y el rol de entrega. El bucket **no** se elimina.

### Paso 3b. Vaciar y borrar el bucket del trail

El bucket tiene versionado activo. Hay que borrar todas las versiones y marcadores de eliminación. Lo más simple es la consola de S3: abre el bucket, elige **Empty** y luego **Delete**.

Por línea de comandos (necesita `jq`):

```bash
BUCKET="<TRAIL_BUCKET_NAME>"
while :; do
  lote="$(aws s3api list-object-versions --bucket "${BUCKET}" --max-items 1000 --output json \
    | jq -c '{Objects: ([.Versions[]?, .DeleteMarkers[]?] | map({Key, VersionId})), Quiet: true}')"
  [ "$(echo "${lote}" | jq '.Objects | length')" -eq 0 ] && break
  aws s3api delete-objects --bucket "${BUCKET}" --delete "${lote}" > /dev/null
done
aws s3api delete-bucket --bucket "${BUCKET}"
```

Confirma antes de ejecutar que `<TRAIL_BUCKET_NAME>` es el bucket anotado y no otro. Esta acción no se puede deshacer.

## Paso 4. Proveedor OIDC

Solo si lo creó este proyecto. Si usaste `ExistingOidcProviderArn`, el stack `gh-amplify-poc-oidc` no creó el proveedor y no hay nada que quitar de la cuenta (el stack solo contiene un recurso sin costo).

1. Comprueba que ningún otro rol de la cuenta confía en el proveedor. Revisa **IAM > Identity providers > token.actions.githubusercontent.com** y los roles de otros proyectos con la misma federación. Si otro rol lo usa, no lo elimines: ese rol dejaría de poder asumirse.
2. Elimina el stack:

   ```bash
   aws cloudformation delete-stack --region <AWS_REGION> --stack-name gh-amplify-poc-oidc
   aws cloudformation wait stack-delete-complete --region <AWS_REGION> --stack-name gh-amplify-poc-oidc
   ```

## Paso 5. GitHub

Los recursos de AWS ya no existen, así que los valores copiados en GitHub quedaron obsoletos.

1. **Settings > Environments > `test`** y **`production`**: elimina los Secrets `AWS_ROLE_ARN` y `AMPLIFY_APP_ID` y las Variables `AWS_REGION` y `AMPLIFY_BRANCH_NAME`, o elimina cada Environment.
2. Elimina el Environment temporal `negative-test` si quedó de las pruebas de [10-pruebas-negativas-y-evidencias.md](10-pruebas-negativas-y-evidencias.md).
3. Borra las ramas de prueba (`prueba-negativa`, `prueba-secreto`, `prueba-higiene`).
4. Si ya no vas a usar el repositorio: **Settings > Danger Zone** permite archivarlo o eliminarlo. Hazlo solo con acuerdo de quien lo posee.
5. En tu equipo, borra `.env.local`. Contiene valores de la cuenta.

## Paso 6. Verificación final

```bash
aws cloudformation list-stacks --region <AWS_REGION> \
  --stack-status-filter CREATE_COMPLETE UPDATE_COMPLETE DELETE_FAILED \
  --query "StackSummaries[?starts_with(StackName, 'gh-amplify-poc')].[StackName,StackStatus]" --output table

aws cloudtrail describe-trails --region <AWS_REGION> \
  --query "trailList[?Name=='gh-amplify-poc-trail'].Name" --output text

aws wafv2 list-web-acls --region us-east-1 --scope CLOUDFRONT \
  --query "WebACLs[?starts_with(Name, 'gh-amplify-poc')].Name" --output text

aws logs describe-log-groups --region <AWS_REGION> \
  --log-group-name-prefix aws-waf-logs-gh-amplify-poc --query 'logGroups[].logGroupName' --output text
```

**Resultado esperado:** las cuatro consultas no devuelven nada. Si alguna devuelve un nombre, ese recurso sigue generando cargos.

Revisa también **Billing > Cost Explorer** uno o dos días despuéspara confirmar que el gasto llegó a cero.

## Si la limpieza se interrumpe

Los stacks son independientes y puedes retomar desde el paso en que quedaste. Si borraste `cloudtrail` antes de los entornos y la eliminación de un entorno falla, lee la causa con `describe-stack-events` (paso 2) y consulta [09-solucion-problemas.md](09-solucion-problemas.md). Para evitarlo, respeta el orden de la tabla.
