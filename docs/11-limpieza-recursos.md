# 11. Limpieza de recursos

Esta guía elimina los recursos de la prueba de concepto para evitar costos posteriores. El orden es el inverso al de despliegue.

## Qué cuesta si lo dejas encendido

Mientras existan, estos recursos pueden generar cargos: el plan de Amplify de la cuenta si superas el nivel gratuito y el firewall propio (Web ACL, reglas, solicitudes y registro, solo si lo desplegaste y requiere el plan Pro o superior), CloudTrail y su almacenamiento, CloudWatch Logs y las alarmas. El firewall administrado de Amplify no tiene costo. SNS y los roles IAM cuestan muy poco o nada en uso bajo. Para los planes y los límites de gasto, ver [Pricing and spend limits](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html) y [03-despliegue-infraestructura.md](03-despliegue-infraestructura.md).

## Antes de empezar

- Usa credenciales administrativas temporales de la persona operadora (las mismas con las que desplegaste). Las del pipeline no tienen permisos para esto: su política niega `DeleteApp`, `DeleteEnvironment` y `DisassociateWebACL`.
- Trabaja en la región de los stacks (`<AWS_REGION>`). El stack del firewall propio está en `us-east-1`.
- Confirma que borras los recursos de esta prueba de concepto y no los de otro proyecto. Revisa el nombre de cada stack y de la app antes de eliminarlos.
- Anota el nombre del bucket del trail **antes** de eliminar el stack `gh-amplify-poc-cloudtrail`. La salida desaparece con el stack:

  ```bash
  aws cloudformation describe-stacks --region <AWS_REGION> \
    --stack-name gh-amplify-poc-cloudtrail \
    --query "Stacks[0].Outputs[?OutputKey=='TrailBucketName'].OutputValue | [0]" --output text
  ```

- Si quieres conservar el historial de auditoría, copia ahora los archivos del bucket a otro lugar. Después de la limpieza no habrá registro de quién desplegó qué.

## Orden de eliminación

| Orden | Recurso | Qué elimina | Condición |
|---|---|---|---|
| 1 | Asociación y stack `gh-amplify-poc-firewall` | Primero se desasocia el Web ACL de la app y luego se borra el stack: Web ACL, registro `aws-waf-logs-tienda-ficticia-poc` y alarma | Solo si desplegaste el firewall propio |
| 2 | Stack `gh-amplify-poc-production-environment` | Rol `gh-poc-deploy-production`, tópico SNS, filtros de métricas y alarmas de `production` | Siempre |
| 3 | Stack `gh-amplify-poc-preview-environment` | Lo mismo para `preview` | Siempre |
| 4 | App de Amplify `tienda-ficticia-poc` | La app, sus roles IAM y los entornos `preview` y `production` (con el sitio publicado) | Siempre. **Irreversible** |
| 5 | Stack `gh-amplify-poc-cloudtrail` | Trail `gh-amplify-poc-trail`, su grupo de logs y el rol de entrega. El bucket se conserva (DeletionPolicy Retain) | Solo si lo creó este proyecto |
| 5b | Bucket del trail | Se vacía y se borra a mano | Tras el paso 5 |
| 6 | Stack `gh-amplify-poc-oidc` | Proveedor OIDC de GitHub | Solo si lo creó este proyecto y ningún otro rol lo usa |

Elimina el firewall antes que la app: el Web ACL no se puede borrar mientras esté asociado. Elimina los stacks de entorno antes que `cloudtrail`: los filtros de métricas de los entornos escriben sobre el grupo de logs del trail.

## Paso 1. Firewall propio (opcional)

Solo si lo desplegaste. Si nunca lo asociaste, salta a borrar el stack.

1. Desasocia el Web ACL de la app. Una cadena vacía quita la asociación:

   ```bash
   aws amplifygen3 app edit --app tienda-ficticia-poc --region <AWS_REGION> --firewall-web-acl ""
   ```

   Esta acción la niega el rol del pipeline a propósito. La ejecutas tú con tus credenciales de operadora.
2. Borra el stack, que está en `us-east-1`:

   ```bash
   aws cloudformation delete-stack --region us-east-1 --stack-name gh-amplify-poc-firewall
   aws cloudformation wait stack-delete-complete --region us-east-1 --stack-name gh-amplify-poc-firewall
   ```

Después de este paso la app queda protegida solo por el firewall administrado de Amplify.

## Paso 2. Entorno de producción

```bash
aws cloudformation delete-stack --region <AWS_REGION> --stack-name gh-amplify-poc-production-environment
aws cloudformation wait stack-delete-complete --region <AWS_REGION> --stack-name gh-amplify-poc-production-environment
```

Este stack ya no contiene la app de Amplify, así que el sitio sigue respondiendo hasta el paso 4. Las suscripciones de correo desaparecen con el tópico.

## Paso 3. Entorno de preview

```bash
aws cloudformation delete-stack --region <AWS_REGION> --stack-name gh-amplify-poc-preview-environment
aws cloudformation wait stack-delete-complete --region <AWS_REGION> --stack-name gh-amplify-poc-preview-environment
```

Si un stack termina en `DELETE_FAILED`, lee la causa con:

```bash
aws cloudformation describe-stack-events --region <AWS_REGION> --stack-name <STACK> \
  --query "StackEvents[?ResourceStatus=='DELETE_FAILED'].[LogicalResourceId,ResourceStatusReason]" --output table
```

Corrige la causa y vuelve a eliminar. No reintentes con "retain resources" sin saber qué quedaría vivo.

## Paso 4. App de Amplify

> **Esta acción es irreversible.** Borra la app, sus entornos `preview` y `production` y los despliegues. El sitio deja de responder y no hay forma de recuperarlo. Para volver a tenerlo habría que crear la app de nuevo y desplegar otra vez.

Antes de ejecutar, confirma el nombre y la región:

```bash
aws amplifygen3 get-app --app tienda-ficticia-poc --region <AWS_REGION> --output json
```

Luego elimina la app:

```bash
aws amplifygen3 app delete --app tienda-ficticia-poc --region <AWS_REGION> --yes
```

Los stacks `environment` solo contienen el rol de despliegue, el tópico, los filtros y las alarmas. Por eso se borran antes: si la app ya no existe, los roles quedarían apuntando a recursos inexistentes.

## Paso 5. CloudTrail

Solo si lo creó este proyecto. Si usabas un trail propio y omitiste `cloudtrail.yaml`, no hay stack que borrar: no toques tu trail.

```bash
aws cloudformation delete-stack --region <AWS_REGION> --stack-name gh-amplify-poc-cloudtrail
aws cloudformation wait stack-delete-complete --region <AWS_REGION> --stack-name gh-amplify-poc-cloudtrail
```

El stack elimina el trail `gh-amplify-poc-trail` (multirregión), el grupo de logs de nombre generado y el rol de entrega. El bucket **no** se elimina.

### Paso 5b. Vaciar y borrar el bucket del trail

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

## Paso 6. Proveedor OIDC

Solo si lo creó este proyecto. Si usaste `ExistingOidcProviderArn`, el stack `gh-amplify-poc-oidc` no creó el proveedor y no hay nada que quitar de la cuenta (el stack solo contiene un recurso sin costo).

1. Comprueba que ningún otro rol de la cuenta confía en el proveedor. Revisa **IAM > Identity providers > token.actions.githubusercontent.com** y los roles de otros proyectos con la misma federación. Si otro rol lo usa, no lo elimines: ese rol dejaría de poder asumirse.
2. Elimina el stack:

   ```bash
   aws cloudformation delete-stack --region <AWS_REGION> --stack-name gh-amplify-poc-oidc
   aws cloudformation wait stack-delete-complete --region <AWS_REGION> --stack-name gh-amplify-poc-oidc
   ```

## Paso 7. GitHub

Los recursos de AWS ya no existen, así que los valores copiados en GitHub quedaron obsoletos.

1. **Settings > Environments > `preview`** y **`production`**: elimina el Secret `AWS_ROLE_ARN` y las Variables `AWS_REGION` y `AMPLIFY_APP_NAME`, o elimina cada Environment.
2. Elimina el Environment temporal `negative-test` y cualquier secret de repositorio temporal que haya quedado de las pruebas de [10-pruebas-negativas-y-evidencias.md](10-pruebas-negativas-y-evidencias.md).
3. Borra las ramas de prueba (`prueba-negativa`, `prueba-secreto`, `prueba-higiene`).
4. Si ya no vas a usar el repositorio: **Settings > Danger Zone** permite archivarlo o eliminarlo. Hazlo solo con acuerdo de quien lo posee.
5. En tu equipo, borra `.env.local`. Contiene valores de la cuenta.

## Paso 8. Verificación final

```bash
aws cloudformation list-stacks --region <AWS_REGION> \
  --stack-status-filter CREATE_COMPLETE UPDATE_COMPLETE DELETE_FAILED \
  --query "StackSummaries[?starts_with(StackName, 'gh-amplify-poc')].[StackName,StackStatus]" --output table

aws amplifygen3 get-app --app tienda-ficticia-poc --region <AWS_REGION> --output json

aws cloudtrail describe-trails --region <AWS_REGION> \
  --query "trailList[?Name=='gh-amplify-poc-trail'].Name" --output text

aws wafv2 list-web-acls --region us-east-1 --scope CLOUDFRONT \
  --query "WebACLs[?starts_with(Name, 'tienda-ficticia-poc')].Name" --output text

aws logs describe-log-groups --region us-east-1 \
  --log-group-name-prefix aws-waf-logs-tienda-ficticia-poc --query 'logGroups[].logGroupName' --output text
```

**Resultado esperado:** la primera, la tercera, la cuarta y la quinta consulta no devuelven nada. La de `get-app` termina con un error de app no encontrada. Si alguna devuelve un recurso, ese recurso sigue existiendo y puede generar cargos.

Revisa también **Billing > Cost Explorer** uno o dos días después, para confirmar que el gasto llegó a cero.

## Si la limpieza se interrumpe

Los pasos son independientes y puedes retomar desde el que quedaste. Si borraste `cloudtrail` antes de los entornos y la eliminación de un entorno falla, lee la causa con `describe-stack-events` (paso 3) y consulta [09-solucion-problemas.md](09-solucion-problemas.md). Para evitarlo, respeta el orden de la tabla.
