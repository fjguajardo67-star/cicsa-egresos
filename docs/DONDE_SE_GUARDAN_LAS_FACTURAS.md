# Dónde se guardan las facturas en Egresos

Qué pasa con cada factura que entra a CICSA Control de Egresos (XML, PDF o foto) y en
qué lugar queda cada dato. Revisado contra el código el 1 de enero de 2027 (v69).

Todo vive en el proyecto de Firebase **`cicsa-egresos`**:

- **Firestore** guarda los datos.
- **Storage** (bucket `cicsa-egresos.firebasestorage.app`) guarda los archivos.

El servidor de Railway solo lee: pasa los archivos a la IA o a Gmail y devuelve el resultado
al navegador. No guarda nada.

Los permisos de este documento («quién lo puede ver») salen de `firestore.rules` y
`storage.rules` **del repositorio**. Lo que rige de verdad es lo que esté publicado en la
consola de Firebase, que se publica aparte. Si hay duda, se compara contra la consola.

---

## Resumen

| Qué | Dónde | Quién lo puede ver | Cuánto tiempo |
|---|---|---|---|
| **Datos de cada CFDI** (UUID, emisor, RFC, fecha, totales, conceptos, nómina, pagos) | Firestore → colección **`cfdis`**, un documento por UUID | Cualquier usuario con cuenta | Sin vencimiento. Solo un admin los borra |
| **Archivo de la factura** (PDF o imagen) | Storage → carpeta **`facturas/`** | Cualquier usuario con cuenta | Sin vencimiento. No se pueden reemplazar; solo un admin los borra |
| **El gasto capturado** (proveedor, fecha, importe, categoría, folio, liga al CFDI y al archivo) | Firestore → documento **`operacion/cicsa`** (semanas con sus gastos) | Todos los usuarios | Los meses recientes. Los viejos pasan al archivo mensual |
| **Gastos de meses ya archivados** | Storage → **`archivo/AAAA-MM.json`** | Cualquier usuario con cuenta | Permanente: las reglas **no permiten borrarlo** |
| **Renglones de producto** (precio, cantidad, SKU por factura) | Firestore → colección **`productos_comerciales`** | Usuarios con cuenta | Sin vencimiento |
| **Correos de Gmail ya revisados** | Firestore → colección **`gmail_revisados`** | Usuarios con cuenta | Sin vencimiento |
| **Respaldo diario del estado completo** | Firestore → **`respaldos`** (los últimos 30) y **`respaldos_operacion/{fecha}`** | Solo admin | 30 respaldos |

**El XML original no se guarda como archivo.** Al subirlo se lee en el navegador y se
guardan sus **datos** en `cfdis`. El archivo `.xml` no queda en ningún lado. Si alguna vez
se necesita el XML timbrado tal cual (por ejemplo, para una auditoría del SAT), la fuente es
el portal del SAT o el correo del proveedor, no Egresos.

---

## 1. XML por la pantalla SAT (sueltos o en ZIP)

Es la vía principal. Se pueden subir cientos de XML, o el ZIP que descarga el SAT.

1. El navegador abre el ZIP, lee cada XML con `parseCFDIXML()` y saca los datos. No se usa IA
   ni se gastan tokens.
2. Los datos se guardan en Firestore, **`cfdis/{UUID}`** (función `guardarCfdisEnStore`).
   Cada documento tiene:
   - `uuid`, `folio`, `serie`, `folioComp`, `tipo` (I factura, E nota de crédito, P
     complemento de pago, N nómina);
   - `rfc` y `proveedor` (emisor), `rfcReceptor` y `nombreReceptor`;
   - `fecha`, `fecha_hora`, `mes`, `total`, `subtotal`;
   - `conceptos`: cada renglón con descripción, SKU, clave SAT, unidad, cantidad, precio, lo que pesa en el total (`neto`) e
     importe (hasta 300 por factura);
   - `nomina`: percepciones, deducciones y otros pagos, en recibos de nómina;
   - `pago`: monto, fecha de pago y facturas que salda, en complementos de pago;
   - `subidoPor` y `subidoTs`: quién lo subió y cuándo;
   - marcas que se conservan al volver a subir el XML: descartado (`ignorado`), con quién y
     cuándo, y el ajuste de periodo del Balance (`fechaBalance` con autor, fecha y motivo).
3. Los conceptos también alimentan **`productos_comerciales`**, el historial de precios de la
   pantalla Productos.

Volver a subir el mismo XML **no duplica**: actualiza el mismo documento (la llave es el
UUID) y respeta descartes y ajustes.

## 2. Excel o PDF del SAT (pantalla SAT, opciones 2 y 3)

- **Excel del SAT:** se lee en el navegador.
- **PDF del SAT:** se manda al servidor (`/sat-leer-cfdi`), que lo lee con IA y devuelve los
  datos.

En ambos casos el resultado **solo se guarda en el navegador** de quien lo subió
(`localStorage`, llave `cicsa_sat_state`), para la conciliación en pantalla. **No llega a
`cfdis`** y otro usuario no lo ve. Para que una factura quede guardada para todos, hay que
subir su XML.

## 3. Captura de una factura (pantalla Capturar: PDF o foto)

1. El archivo se manda al servidor (`/leer-gasto` o `/analizar-division`), que lo lee con IA y
   devuelve proveedor, fecha, folio, importe y categoría. El servidor no lo guarda.
2. Al guardar:
   - **El gasto** queda en `operacion/cicsa`, dentro de la semana que le toca.
   - **El archivo** se sube a Storage como
     **`facturas/{marca de tiempo}_{folio}.{pdf|jpg|png…}`** (función `subirRespaldoAStorage`).
     En el gasto solo se guarda la liga, en el campo `_respaldoUrl`.
   - Si la subida falla, el gasto se guarda igual, con el motivo en `_respaldoError`, y la
     app lo avisa.
3. Una factura dividida en varias categorías guarda **un solo archivo**, y todas sus partidas
   apuntan a él.

**Reglas del archivo** (`storage.rules`):
- **Tipos permitidos:** PDF o imagen (JPG, PNG, WEBP, GIF, HEIC, AVIF, TIFF, BMP).
- **Tamaño:** máximo 15 MB.
- **Inmutable:** no se puede reemplazar ni cambiar después de subido.
- **Borrado:** solo un administrador.

## 4. Gmail (pantalla Gmail)

1. El servidor (`gmail_cicsa.py`) baja los adjuntos de los correos del periodo y los manda al
   navegador. Si el correo trae el XML, lee sus datos (`leer_cfdi_xml`) y se los pega al PDF
   del mismo correo, para tener la fecha y el folio exactos, y **manda también el XML completo**
   (`xml_b64`).
2. En Railway el servidor **no conserva** los adjuntos: su disco es de solo lectura. La
   carpeta `facturas_inbox/` solo se llena cuando el servidor corre en una computadora local.
3. Si hay XML, la factura **se divide por categorías con sus renglones** (desde v69): importes
   exactos con sus impuestos y descuentos, sin IA. Sin XML, la IA lee el PDF como siempre. Si el
   correo trae varias facturas, cada PDF se empareja con **su** XML por nombre de archivo, UUID o
   folio; si no se puede saber cuál es, no se adivina y lo lee la IA.
4. Al capturar, todo sigue igual que en el punto 3:
   - el gasto queda en `operacion/cicsa`;
   - el PDF o la imagen va a `facturas/` en Storage;
   - el gasto guarda el UUID del XML en `cfdiUuid` (desde v69; lo capturado antes por Gmail se
     liga por folio y proveedor);
   - **si el correo traía el XML, el CFDI completo se guarda en `cfdis`** (desde v68), igual que
     si se hubiera subido en SAT: sus renglones entran solos a Productos y aparece en el
     buscador de XML. Si esa escritura falla, el gasto se guarda igual;
   - el correo queda registrado en **`gmail_revisados`**, para que no le vuelva a aparecer a
     nadie del equipo.

**Correo que trae solo el XML, sin PDF.** Storage solo acepta PDF e imágenes, así que el XML
no se sube como archivo. Desde v68 ya no se intenta: el gasto queda con `_respaldoXml` y su
respaldo es el CFDI guardado en `cfdis`. «Ver factura» lo dice. Antes la subida se rechazaba y
el gasto quedaba marcado sin respaldo (`_respaldoError`).

## 5. Cómo se ligan el gasto, el CFDI y el archivo

Cada gasto en `operacion/cicsa` lleva:

| Campo del gasto | Para qué sirve |
|---|---|
| `factura` | Folio o UUID con el que se capturó |
| `cfdiUuid` | UUID del CFDI, cuando vino de un XML o de Gmail con XML |
| `_respaldoUrl` | Liga al PDF o la imagen en `facturas/` |
| `_respaldoError` | Por qué no se pudo subir el archivo, si falló |
| `_respaldoXml` | El correo solo traía XML: el respaldo es el CFDI en `cfdis` |
| `_gmailMsgId` | El correo de donde salió |
| `fechaAntesDelXml`, `fechaDelXml` | Rastro de cuando la fecha del XML corrigió la del gasto (se puede deshacer) |
| `semanaPresup`, `semanaPresupPor` | Semana en que cuenta en Presupuesto, si se movió; la fecha fiscal no cambia |

La conciliación con el SAT liga un gasto con su CFDI por `cfdiUuid`. Si no lo tiene, lo
liga por folio y proveedor (función `cfdiDelGasto`).

## 6. Archivo mensual y respaldos

- **Archivo mensual.** Para que el documento `operacion/cicsa` no llegue a su límite de
  tamaño, el administrador archiva los meses viejos desde **Espacio y archivo**. Se quedan
  activos el mes actual y los 2 anteriores. Lo archivado se guarda en Storage,
  **`archivo/AAAA-MM.json`**, y se sigue consultando desde la app. Las reglas **no permiten
  borrar** ese archivo. Los datos de los CFDI (`cfdis`) y los archivos (`facturas/`) no se
  archivan: siempre están en línea.
- **Respaldo diario.** Cada día se guarda una copia completa del estado en
  **`respaldos`** (se conservan los últimos 30) y en **`respaldos_operacion/{fecha}`**. Solo
  el administrador los ve.

## 7. Solo con el servidor local

Cuando Egresos corre con `python servidor_cicsa.py` en una computadora, además:

- `cicsa_data.json` es una copia del estado, con `cicsa_data_backup.json` como respaldo antes
  de cada escritura;
- en `facturas_inbox/` quedan los adjuntos que se bajaron de Gmail.

Nada de esto existe en Railway ni lo comparten los demás usuarios.
