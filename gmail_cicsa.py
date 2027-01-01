"""
CICSA — Módulo Gmail
Revisa el inbox de Gmail y extrae adjuntos de facturas automáticamente.
Credenciales cargadas desde variables de entorno (sin escribir archivos).
"""

import base64, json, os, re
from pathlib import Path
from datetime import datetime, timedelta

from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build

BASE_DIR  = Path(__file__).parent
INBOX_DIR = BASE_DIR / "facturas_inbox"
SEEN_FILE = BASE_DIR / "gmail_seen.json"

SCOPES = ["https://www.googleapis.com/auth/gmail.readonly"]

SUBJECT_KEYWORDS = [
    "factura", "invoice", "comprobante", "cfdi", "recibo",
    "ticket", "nota", "cargo", "cobro", "pago"
]
SENDER_WHITELIST = []

ALLOWED_MIME = {
    "application/pdf",
    "image/jpeg", "image/jpg", "image/png", "image/webp",
    "application/octet-stream",
    # El CFDI en XML es la fuente EXACTA de la fecha, el folio y el total. Antes se ignoraba, y
    # con él se ignoraban facturas que el proveedor manda solo en XML.
    "text/xml", "application/xml",
    # Muchos proveedores mandan el par XML+PDF dentro de un zip.
    "application/zip", "application/x-zip-compressed", "multipart/x-zip",
}

# Un CFDI XML pesa unos pocos KB — el piso de 8 KB pensado para logos lo tiraría.
MIN_XML_BYTES = 200


# ── Credenciales en memoria (sin tocar el filesystem) ─────────────────────

def get_gmail_service():
    token_env = os.environ.get("GMAIL_TOKEN", "").strip()
    if not token_env:
        raise EnvironmentError(
            "Variable de entorno GMAIL_TOKEN no definida. "
            "Configúrala en Railway con el contenido de gmail_token.json."
        )

    try:
        token_data = json.loads(token_env)
    except json.JSONDecodeError as e:
        raise ValueError(f"GMAIL_TOKEN no es JSON válido: {e}")

    creds = Credentials.from_authorized_user_info(token_data, SCOPES)

    if not creds.valid:
        if creds.expired and creds.refresh_token:
            try:
                creds.refresh(Request())
                # No podemos persistir el token refreshed en Railway (read-only filesystem),
                # pero el refresh_token sigue siendo válido para la próxima ejecución.
                print("[Gmail] Token refrescado en memoria (actualiza GMAIL_TOKEN si expira).")
            except Exception as e:
                raise RuntimeError(
                    f"Fallo al refrescar el token de Gmail: {e}\n"
                    "Regenera el token localmente y actualiza la variable GMAIL_TOKEN en Railway."
                )
        else:
            raise RuntimeError(
                "El token de Gmail no es válido y no tiene refresh_token. "
                "Regenera el token localmente y actualiza GMAIL_TOKEN en Railway."
            )

    return build("gmail", "v1", credentials=creds)


def revoke_and_reauthorize():
    """Fuerza un refresh del access token de Gmail usando el refresh_token vigente.

    En Railway el filesystem es de solo lectura y no hay flujo interactivo de OAuth,
    así que "renovar autorización" significa descartar el access token en memoria y
    pedirle a Google uno nuevo con el refresh_token de GMAIL_TOKEN.
    """
    token_env = os.environ.get("GMAIL_TOKEN", "").strip()
    if not token_env:
        raise EnvironmentError(
            "Variable de entorno GMAIL_TOKEN no definida. "
            "Configúrala en Railway con el contenido de gmail_token.json."
        )

    try:
        token_data = json.loads(token_env)
    except json.JSONDecodeError as e:
        raise ValueError(f"GMAIL_TOKEN no es JSON válido: {e}")

    creds = Credentials.from_authorized_user_info(token_data, SCOPES)
    if not creds.refresh_token:
        raise RuntimeError(
            "El token de Gmail no tiene refresh_token. "
            "Regenera el token localmente y actualiza GMAIL_TOKEN en Railway."
        )

    creds.refresh(Request())
    return build("gmail", "v1", credentials=creds)


# ── Registro de "vistos" — LEGADO, ya no se usa al leer el buzón ──────────
# Se conserva solo porque /gmail-reset-seen todavía borra el archivo en instalaciones viejas.
# fetch_invoice_attachments ya NO filtra con esto: era un archivo del servidor compartido por
# todo el equipo, así que el primero en revisar Gmail dejaba sin facturas a los demás.

def load_seen() -> set:
    if SEEN_FILE.exists():
        try:
            return set(json.loads(SEEN_FILE.read_text()))
        except Exception:
            return set()
    return set()


def save_seen(seen: set):
    try:
        SEEN_FILE.write_text(json.dumps(list(seen)))
    except Exception:
        pass  # read-only filesystem en producción — no crítico


# ── Helpers ───────────────────────────────────────────────────────────────

def is_invoice_subject(subject: str) -> bool:
    s = (subject or "").lower()
    return any(kw in s for kw in SUBJECT_KEYWORDS)


def is_whitelisted_sender(sender: str) -> bool:
    if not SENDER_WHITELIST:
        return True
    return any(w.lower() in sender.lower() for w in SENDER_WHITELIST)


def safe_filename(original: str, msg_id: str, idx: int) -> str:
    name = re.sub(r"[^\w.\-]", "_", original or f"adjunto_{idx}")
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    return f"{ts}_{msg_id[:8]}_{name}"


def get_attachment_data(service, msg_id: str, part: dict):
    body = part.get("body", {})
    data = body.get("data")
    if data:
        return base64.urlsafe_b64decode(data)
    att_id = body.get("attachmentId")
    if att_id:
        att = service.users().messages().attachments().get(
            userId="me", messageId=msg_id, id=att_id
        ).execute()
        return base64.urlsafe_b64decode(att["data"])
    return None


def extract_parts(parts: list) -> list:
    result = []
    for p in parts:
        if p.get("parts"):
            result.extend(extract_parts(p["parts"]))
        else:
            result.append(p)
    return result


# Umbral mínimo de tamaño — los logos/íconos incrustados en firmas de correo casi siempre
# pesan unos cuantos KB; una factura real (foto o PDF escaneado) casi nunca pesa menos de esto.
MIN_ATTACHMENT_BYTES = 8 * 1024

# Nombre típico que Outlook Web le da a las imágenes incrustadas en la firma/cuerpo del
# correo (ej. "Outlook-542f5cee.png") — no son adjuntos reales, son logos repetidos en cada
# respuesta del hilo.
_INLINE_FILENAME_RE = re.compile(r"outlook-[0-9a-z]{6,}\.", re.IGNORECASE)


def is_inline_part(part: dict, filename: str) -> bool:
    """¿Esta parte es una imagen incrustada (firma/logo del cuerpo del correo) en vez de un
    adjunto real? Gmail marca esto con Content-Disposition: inline en los headers de la parte."""
    for h in part.get("headers", []):
        if h.get("name", "").lower() == "content-disposition":
            if "inline" in h.get("value", "").lower():
                return True
    return bool(_INLINE_FILENAME_RE.search(filename or ""))


def _sin_entidades(t):
    return (t.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"')
             .replace("&apos;", "'").replace("&amp;", "&"))


def _cfdi_attr(xml, tag_local, attr):
    m = re.search(r"<(?:[\w.-]+:)?" + tag_local + r"\b[^>]*>", xml, re.I)
    if not m:
        return ""
    a = re.search(r"\b" + attr + r'\s*=\s*"([^"]*)"', m.group(0), re.I)
    return _sin_entidades(a.group(1)) if a else ""


def leer_cfdi_xml(data: bytes):
    """Encabezado del CFDI: fecha, folio, emisor y total, tal como los timbró el SAT.

    Es el dato EXACTO. La lectura con IA de un PDF puede no encontrar la fecha, y cuando no la
    encuentra el formulario se queda con la de hoy: el gasto acaba en la semana equivocada y
    descuadra el presupuesto de dos semanas a la vez. Del XML la fecha nunca falta.
    """
    try:
        txt = data.decode("utf-8", errors="replace")
    except Exception:
        return None
    if "Comprobante" not in txt:
        return None
    fecha = _cfdi_attr(txt, "Comprobante", "Fecha")[:10]
    uuid  = _cfdi_attr(txt, "TimbreFiscalDigital", "UUID")
    if not fecha and not uuid:
        return None
    serie = _cfdi_attr(txt, "Comprobante", "Serie")
    folio = _cfdi_attr(txt, "Comprobante", "Folio")
    def num(v):
        try:    return float(v)
        except (TypeError, ValueError): return 0.0
    return {
        "fecha":     fecha,
        "total":     num(_cfdi_attr(txt, "Comprobante", "Total")),
        "subtotal":  num(_cfdi_attr(txt, "Comprobante", "SubTotal")),
        "tipo":      _cfdi_attr(txt, "Comprobante", "TipoDeComprobante").upper()[:1],
        "folio":     (serie + folio) or uuid,
        "uuid":      uuid,
        "proveedor": _cfdi_attr(txt, "Emisor", "Nombre") or _cfdi_attr(txt, "Emisor", "Rfc"),
        "rfc":       _cfdi_attr(txt, "Emisor", "Rfc"),
        "rfcReceptor": _cfdi_attr(txt, "Receptor", "Rfc"),
        # En un recibo de nómina el Receptor es el trabajador: su nombre es el «proveedor» del gasto.
        "nombreReceptor": _cfdi_attr(txt, "Receptor", "Nombre"),
        # Cómo se pagó, según el SAT: c_FormaPago (01 efectivo, 03 transferencia, 28 débito…) y
        # MetodoPago (PUE, pagada en una exhibición; PPD, a crédito o en parcialidades). Aquí solo
        # se leen: qué hacer con ellos lo decide la captura.
        "formaPago":  _cfdi_attr(txt, "Comprobante", "FormaPago").strip(),
        "metodoPago": _cfdi_attr(txt, "Comprobante", "MetodoPago").strip().upper(),
    }


def _abrir_zip(data: bytes):
    """Saca los PDF/XML/imágenes de dentro de un zip. Devuelve [(nombre, bytes)]."""
    import io as _io, zipfile
    fuera = []
    try:
        with zipfile.ZipFile(_io.BytesIO(data)) as z:
            for nom in z.namelist()[:40]:          # tope: un zip no debería traer más
                if nom.endswith("/"):
                    continue
                if not nom.lower().endswith((".pdf", ".xml", ".jpg", ".jpeg", ".png")):
                    continue
                try:
                    fuera.append((nom.split("/")[-1], z.read(nom)))
                except Exception:
                    continue
    except Exception:
        pass          # no era un zip válido — se ignora, no se rompe la lectura del buzón
    return fuera


_VISUALES = (".pdf", ".jpg", ".jpeg", ".png")


def _clave_nombre(nombre: str) -> str:
    """Nombre de archivo sin extensión ni signos, para comparar «F-100.pdf» con «F 100.xml»."""
    return re.sub(r"[^a-z0-9]", "", re.sub(r"\.[^.]+$", "", nombre.lower()))


def emparejar_con_cfdi(adjuntos: list) -> list:
    """[(nombre, bytes)] de un correo → [(nombre, bytes, cfdi, xml)] de lo que se manda a la bandeja.

    Antes el PRIMER XML se le pegaba a todos los PDF del correo. Con una sola factura da igual;
    con cinco, las cinco quedaban con la fecha, el folio y el total de la primera. Ahora:
      · un solo CFDI en el correo → es el de todos sus adjuntos;
      · varios → cada PDF toma el suyo por nombre de archivo, por UUID o por folio;
      · si al final sobra un PDF y un XML, son pareja;
      · lo que no se puede saber NO se adivina: el PDF va sin CFDI y lo lee la IA.
    Si hay PDF o imagen se manda eso (es lo que la persona sabe leer). Un XML viaja como adjunto
    propio solo si no le falta pareja a ningún PDF: el correo que trae nada más el XML.
    """
    visuales = [(n, d) for n, d in adjuntos if n.lower().endswith(_VISUALES)]
    cfdis, vistos = [], set()
    for n, d in adjuntos:
        if not (n.lower().endswith(".xml") or b"Comprobante" in d[:4000]):
            continue
        meta = leer_cfdi_xml(d)
        llave = (meta or {}).get("uuid") or d
        if not meta or llave in vistos:          # el mismo XML suelto y dentro del zip
            continue
        vistos.add(llave)
        cfdis.append((n, d, meta))

    if len(cfdis) <= 1:
        _, xml, meta = cfdis[0] if cfdis else (None, None, None)
        elegidos = visuales or [(n, d) for n, d in adjuntos if n.lower().endswith(".xml")]
        return [(n, d, meta, xml) for n, d in elegidos]

    pareja, libres = {}, list(range(len(cfdis)))
    def coincide(nombre, c):
        clave, (nx, _, meta) = _clave_nombre(nombre), c
        uuid, folio = _clave_nombre(meta["uuid"] + ".x"), _clave_nombre(meta["folio"] + ".x")
        return (clave == _clave_nombre(nx), bool(uuid) and uuid in clave,
                len(folio) >= 4 and folio in clave)
    for criterio in range(3):                    # del más seguro al menos seguro
        for i, (n, _) in enumerate(visuales):
            if i in pareja:
                continue
            hits = [j for j in libres if coincide(n, cfdis[j])[criterio]]
            if len(hits) == 1:
                pareja[i] = hits[0]
                libres.remove(hits[0])
    sueltos = [i for i in range(len(visuales)) if i not in pareja]
    if len(sueltos) == 1 and len(libres) == 1:
        pareja[sueltos[0]] = libres.pop()
        sueltos = []

    fuera = []
    for i, (n, d) in enumerate(visuales):
        _, xml, meta = cfdis[pareja[i]] if i in pareja else (None, None, None)
        fuera.append((n, d, meta, xml))
    if not sueltos:
        fuera += [(n if n.lower().endswith(".xml") else n + ".xml", d, meta, d)
                  for n, d, meta in (cfdis[j] for j in libres)]
    return fuera


# ── Función principal ─────────────────────────────────────────────────────

# Desde cuándo buscar, como marca de tiempo Unix. Gmail acepta `after:<segundos>` y lo toma
# exacto; `after:AAAA/MM/DD` lo interpreta a medianoche del PACÍFICO, y el servidor corre en
# UTC: pedir «hoy» desde México en la tarde se volvía «desde mañana» y no traía nada. El
# cliente manda after_ts = medianoche de SU día; si no lo manda (clientes viejos), se cuenta
# days_back hacia atrás desde ahora. Un after_ts absurdo (futuro o de hace más de un año) se
# ignora en vez de devolver una bandeja vacía o enorme sin explicación.
_UN_DIA = 86400
def consulta_desde(days_back=30, after_ts=None, ahora=None) -> int:
    ahora = int(ahora if ahora is not None else datetime.now().timestamp())
    try:
        ts = int(after_ts) if after_ts is not None else None
    except (TypeError, ValueError):
        ts = None
    if ts is not None and ahora - 366 * _UN_DIA <= ts <= ahora + _UN_DIA:
        return ts
    try:
        dias = max(0, int(days_back))
    except (TypeError, ValueError):
        dias = 30
    return ahora - max(dias, 1) * _UN_DIA


def fetch_invoice_attachments(days_back: int = 30, include_seen: bool = False, after_ts=None) -> list:
    """Devuelve TODOS los adjuntos del rango. Quién ya capturó qué lo decide el cliente.

    Antes esto filtraba con gmail_seen.json, un archivo del SERVIDOR compartido por todos, y
    marcaba el correo como visto en cuanto lo DESCARGABA — no cuando alguien lo capturaba.
    Resultado: el primero que apretaba "Revisar Gmail" se consumía las facturas para el resto
    del equipo, y a los demás les llegaba la bandeja vacía. Como cada quien guarda su lista en
    el navegador, el que las bajó primero no notaba nada raro.

    La pregunta correcta no es "¿el servidor ya vio este correo?" sino "¿ya se capturó esta
    factura?", y eso vive en Firestore, compartido de verdad: el cliente cruza cada adjunto
    contra los gastos ya capturados (por msg_id y por huella del archivo) y contra el registro
    de revisados del equipo, y marca "ya capturada" / "ya descartada" sin quitársela a nadie.

    include_seen se sigue aceptando por compatibilidad con clientes viejos, pero ya no cambia
    nada: siempre se devuelve el rango completo.
    """
    INBOX_DIR.mkdir(exist_ok=True)
    results = []

    try:
        service = get_gmail_service()
    except (EnvironmentError, ValueError, RuntimeError) as e:
        return [{"error": str(e)}]
    except Exception as e:
        return [{"error": f"Error de autenticación Gmail: {e}"}]

    after_date = consulta_desde(days_back, after_ts)

    # Se trae TODO adjunto del rango (sin filtrar por palabra en el ASUNTO). Muchos proveedores
    # no ponen "factura/cfdi" en el asunto — la palabra vive en el cuerpo o solo en el PDF — así
    # que el filtro por asunto se comía facturas recientes cuando el asunto no traía la palabra.
    # En un buzón de facturación casi todo es factura, y el usuario revisa cada adjunto de todos
    # modos. maxResults en el máximo de Gmail (500) para no cortar los más recientes.
    try:
        messages = service.users().messages().list(
            userId="me", q=f"has:attachment after:{after_date}", maxResults=500
        ).execute().get("messages", [])
    except Exception as e:
        return [{"error": f"Error consultando Gmail: {e}"}]

    for msg_ref in messages:
        msg_id = msg_ref["id"]

        try:
            msg     = service.users().messages().get(userId="me", id=msg_id, format="full").execute()
            headers = {h["name"].lower(): h["value"] for h in msg["payload"].get("headers", [])}
            subject = headers.get("subject", "")
            sender  = headers.get("from", "")
            date    = headers.get("date", "")

            if not is_whitelisted_sender(sender):
                continue

            payload = msg["payload"]
            parts   = extract_parts(payload.get("parts", [payload]))

            # 1) Reunir los adjuntos utilizables, abriendo los zips (XML+PDF suelen venir dentro).
            adjuntos = []          # [(nombre, bytes)]
            for idx, part in enumerate(parts):
                mime          = part.get("mimeType", "")
                filename_orig = part.get("filename", "")
                low           = filename_orig.lower()

                es_zip = low.endswith(".zip") or mime in (
                    "application/zip", "application/x-zip-compressed", "multipart/x-zip")
                es_ok  = mime in ALLOWED_MIME or low.endswith(
                    (".pdf", ".jpg", ".jpeg", ".png", ".xml"))
                if not (es_zip or es_ok):
                    continue

                # Logos/íconos incrustados en la firma del correo — no son facturas.
                if is_inline_part(part, filename_orig):
                    continue

                data = get_attachment_data(service, msg_id, part)
                if not data:
                    continue

                if es_zip:
                    adjuntos.extend(_abrir_zip(data))
                else:
                    adjuntos.append((filename_orig or f"adjunto_{idx}", data))

            # 2) Si el correo trae el CFDI en XML, de ahí salen la fecha, el folio y el total
            #    timbrados, y sus renglones. El XML completo viaja junto al PDF: con él el
            #    navegador divide por categorías y guarda el CFDI en SAT al capturar.
            #    Cada PDF se empareja con SU XML (un correo puede traer varias facturas).
            elegidos = emparejar_con_cfdi(adjuntos)

            for idx, (nombre, data, cfdi_meta, xml_cfdi) in enumerate(elegidos):
                low = nombre.lower()
                es_xml = low.endswith(".xml")
                if len(data) < (MIN_XML_BYTES if es_xml else MIN_ATTACHMENT_BYTES):
                    continue

                safe_name = safe_filename(nombre, msg_id, idx)
                out_path  = INBOX_DIR / safe_name
                try:
                    out_path.write_bytes(data)
                except Exception:
                    pass  # filesystem read-only — se usa data_b64 igualmente

                b64 = base64.b64encode(data).decode()
                ext = Path(safe_name).suffix.lower()
                mime_out = ("application/pdf" if ext == ".pdf"
                            else "application/xml" if es_xml
                            else f"image/{ext.lstrip('.')}")

                results.append({
                    "filename":  safe_name,
                    "path":      str(out_path),
                    "sender":    sender,
                    "subject":   subject,
                    "date":      date,
                    "mime_type": mime_out,
                    "data_b64":  b64,
                    "msg_id":    msg_id,
                    "cfdi":      cfdi_meta,     # None si el correo no traía XML
                    # el XML del CFDI, completo; None si no traía
                    "xml_b64":   base64.b64encode(xml_cfdi).decode() if xml_cfdi else None,
                })

        except Exception as e:
            print(f"  ⚠ Error procesando mensaje {msg_id}: {e}")
            continue

    return [r for r in results if "error" not in r] or results


def gmail_diagnostics(days_back: int = 90) -> dict:
    """Diagnóstico: qué cuenta está conectada, cuántos correos matchea el query, y con qué
    fecha. Sirve para saber por qué un fetch devuelve 0 (cuenta equivocada / asunto sin
    palabra clave / ventana de fecha). No descarga adjuntos."""
    try:
        service = get_gmail_service()
    except Exception as e:
        return {"error": f"auth: {e}"}
    try:
        account = service.users().getProfile(userId="me").execute().get("emailAddress")
    except Exception as e:
        account = f"(profile err: {e})"

    after_date = (datetime.now() - timedelta(days=days_back)).strftime("%Y/%m/%d")
    kw_query   = " OR ".join(f"subject:{kw}" for kw in SUBJECT_KEYWORDS)
    q_full     = f"has:attachment ({kw_query}) after:{after_date}"

    def _count(q):
        try:
            return len(service.users().messages().list(userId="me", q=q, maxResults=100).execute().get("messages", []))
        except Exception as e:
            return f"err: {e}"

    return {
        "account":              account,
        "server_now":           datetime.now().isoformat(),
        "after_date":           after_date,
        "query_completo":       q_full,
        "match_query_completo": _count(q_full),
        "match_solo_adjuntos":  _count(f"has:attachment after:{after_date}"),
        "match_solo_factura":   _count(f"subject:factura after:{after_date}"),
        "match_sin_fecha":      _count("has:attachment (" + kw_query + ")"),
    }
