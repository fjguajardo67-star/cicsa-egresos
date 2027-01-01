"""
CICSA — Control de Egresos: lectura de documentos con IA y buzón de Gmail
"""
import anthropic, base64, json, os, sys, threading, webbrowser
from pathlib import Path
from flask import Flask, request, jsonify, send_from_directory, g
from flask_cors import CORS
from auth_cicsa import approved_member, ADMIN_ENDPOINTS


try:
    from gmail_cicsa import fetch_invoice_attachments
    GMAIL_AVAILABLE = True
except ImportError:
    GMAIL_AVAILABLE = False
    def fetch_invoice_attachments(**k): return [{'error':'gmail_cicsa.py no encontrado'}]

PORT     = 7432
BASE_DIR   = Path(__file__).parent
IS_RAILWAY = os.environ.get("RAILWAY_ENVIRONMENT") is not None
app        = Flask(__name__)
# Límite de tamaño de request: los payloads legítimos son PDFs/imágenes en base64 (unos
# cuantos MB). Sin límite, cualquiera podía postear gigabytes y llenar el disco.
app.config["MAX_CONTENT_LENGTH"] = 32 * 1024 * 1024

# ── Autenticación: ID token de Firebase ──────────────────────────────────────
# En Railway la URL es pública: sin esto, cualquiera podía usar los endpoints de IA
# (quemando tokens de Anthropic de la cuenta) y bajar las facturas de Gmail. El frontend
# manda "Authorization: Bearer <idToken>" (usuario logueado en Firebase) y aquí se verifica
# la firma contra los certificados públicos de Google — no requiere service account; usa
# google-auth, que ya es dependencia del módulo de Gmail. También se exige en local.
from functools import wraps, partial
FIREBASE_PROJECT_ID = "cicsa-egresos"
_google_verifier_request = None

def require_auth(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        authz = request.headers.get("Authorization", "")
        if not authz.startswith("Bearer ") or not authz[7:].strip() or len(authz) > 8192:
            return jsonify({"error": "Sesión requerida — inicia sesión y vuelve a intentar."}), 401
        try:
            global _google_verifier_request
            import google.auth.transport.requests as _gareq
            from google.oauth2 import id_token as _gid
            if _google_verifier_request is None:
                _google_verifier_request = partial(_gareq.Request(), timeout=10)
            claims = _gid.verify_firebase_token(
                authz[len("Bearer "):], _google_verifier_request,
                audience=FIREBASE_PROJECT_ID, clock_skew_in_seconds=10)
            if not claims:
                raise ValueError("token inválido")
        except Exception:
            return jsonify({"error": "Sesión inválida o expirada — vuelve a iniciar sesión."}), 401
        try:
            g.member = approved_member(claims, authz[7:])
        except PermissionError as exc:
            return jsonify({"error": str(exc)}), 403
        except Exception:
            app.logger.warning("No se pudo verificar la autorización del usuario")
            return jsonify({"error": "No se pudo comprobar tu acceso. Intenta de nuevo."}), 503
        if fn.__name__ in ADMIN_ENDPOINTS and g.member["role"] != "admin":
            return jsonify({"error": "Esta acción requiere una cuenta administradora."}), 403
        return fn(*args, **kwargs)
    return wrapper

CORS(app, origins=["https://fjguajardo67-star.github.io", "https://cicsa-egresos.cicsacomedores.com.mx", "http://cicsa-egresos.cicsacomedores.com.mx", "http://localhost:7432", "http://127.0.0.1:7432"])

CATEGORIAS = [
    "Cárnicos", "Lácteos / Cremería", "Frutas y Verduras", "Congelados", "Tortilla",
    "Abarrotes / Secos", "Refrescos / Pepsi", "Hielo", "Gas",
    "Artículos de limpieza", "Desechables", "Mantenimiento y Equipo",
    "Transporte / Combustible", "Servicios (Basura, Agua, Luz)",
    "Nómina / Personal", "Gastos Generales", "Otro"
]
CATS_STR = ", ".join(CATEGORIAS)


def cats_de(d):
    """Categorias vigentes que manda el cliente. El admin puede agregarlas o renombrarlas desde
    la app; si el prompt siguiera con la lista fija, la IA clasificaria en categorias que ya no
    existen. Se cae a la lista de fabrica cuando el cliente no manda nada (version vieja)."""
    cats = (d or {}).get("categorias")
    if isinstance(cats, list):
        limpias = [str(c).strip() for c in cats if str(c).strip()]
        if limpias:
            return ", ".join(limpias)
    return CATS_STR

def get_client():
    key = os.environ.get("ANTHROPIC_API_KEY","").strip()
    if not key:
        raise ValueError("API key no configurada. Revisa CICSA_APIKEY.txt")
    return anthropic.Anthropic(api_key=key)


# PDF handled natively in call_claude — no conversion needed

def call_claude(client, b64, mime, prompt, max_tokens=2000):
    """Send image or PDF to Claude. PDFs are sent as documents, images as images."""
    # Normalize mime type
    mime = mime or "image/jpeg"
    if mime == "application/octet-stream":
        # Try to detect PDF by base64 header
        try:
            header = base64.b64decode(b64[:20]).decode("latin-1")
            mime = "application/pdf" if header.startswith("%PDF") else "image/jpeg"
        except Exception:
            mime = "image/jpeg"

    if mime == "application/pdf":
        # Send PDF natively using Anthropic document type
        content_block = {
            "type": "document",
            "source": {"type": "base64", "media_type": "application/pdf", "data": b64}
        }
    else:
        # Ensure valid image mime type
        if mime not in ("image/jpeg","image/png","image/gif","image/webp"):
            mime = "image/jpeg"
        content_block = {
            "type": "image",
            "source": {"type": "base64", "media_type": mime, "data": b64}
        }

    resp = client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=max_tokens,
        messages=[{"role":"user","content":[
            content_block,
            {"type":"text","text":prompt}
        ]}]
    )
    return _json_de_respuesta(resp)


# La reparación del JSON es idéntica venga la respuesta de una imagen o de puro texto, así que
# vive aparte en vez de duplicarse: Claude a veces envuelve el JSON en ```json o le antepone
# una frase.
def _json_de_respuesta(resp):
    raw = resp.content[0].text.strip().replace("```json","").replace("```","").strip()
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        # Claude pudo haber añadido texto antes/después del JSON.
        # Extraer el primer objeto JSON balanceado de la respuesta.
        start = raw.find("{")
        if start != -1:
            depth = 0
            for i in range(start, len(raw)):
                if raw[i] == "{":
                    depth += 1
                elif raw[i] == "}":
                    depth -= 1
                    if depth == 0:
                        candidate = raw[start:i+1]
                        return json.loads(candidate)
        # Si no se pudo extraer Y la respuesta se CORTÓ por max_tokens, decirlo claro: el JSON
        # truncado no es reparable, y "no pude leer" esconde que la factura simplemente es muy
        # larga (2+ hojas con muchos renglones).
        if getattr(resp, "stop_reason", "") == "max_tokens":
            raise ValueError("La factura es muy larga y la lectura se cortó a la mitad. "
                             "Sube las hojas por separado o captura manualmente.")
        # Si no, relanzar para que el endpoint responda 422
        raise


# ── Serve HTML files ───────────────────────────────────────────────────────────
@app.route("/")
def index():
    return send_from_directory(str(BASE_DIR), "index.html")

# Solo assets del frontend. Antes servía CUALQUIER archivo del directorio a quien conociera la
# URL pública de Railway, y en una instalación local ahí viven la clave de la IA, el token de
# Gmail y copias viejas del estado financiero.
ALLOWED_STATIC_EXT = {".html", ".css", ".js", ".png", ".jpg", ".jpeg", ".ico", ".svg", ".webp"}

@app.route("/<path:filename>")
def static_files(filename):
    if filename == "site.webmanifest":
        return send_from_directory(str(BASE_DIR), filename, mimetype="application/manifest+json")
    if Path(filename).suffix.lower() not in ALLOWED_STATIC_EXT:
        return "No encontrado", 404
    return send_from_directory(str(BASE_DIR), filename)

# ── /leer-gasto-full  (encabezado + productos en UNA sola llamada) ────────────
# La imagen es el costo dominante de tokens: se manda una sola vez y de ahí salen el encabezado
# (para el formulario) y los renglones (para clasificar y dividir).
@app.route("/leer-gasto-full", methods=["POST"])
@require_auth
def leer_gasto_full():
    try:
        d = request.get_json()
        cats = cats_de(d)
        client = get_client()
        data = call_claude(client, d["image_base64"], d.get("mime_type","image/jpeg"),
            f'''Analiza este documento (factura, recibo o ticket de proveedor).
Devuelve ÚNICAMENTE JSON válido, sin texto adicional:
{{
  "proveedor": "nombre del proveedor/emisor",
  "fecha": "YYYY-MM-DD",
  "factura": "número de factura, folio o ticket",
  "importe": 1234.56,
  "mixto": false,
  "es_complemento_pago": false,
  "categoria": "categoría de esta lista: {cats}",
  "productos": [
    {{
      "nombre": "descripción comercial fiel: conservar marca, tamaño y presentación cuando aparezcan",
      "categoria": "categoría de ESTE renglón de la lista indicada; no heredar la categoría global",
      "codigo_proveedor": "código o SKU propio del proveedor, o vacío; nunca la ClaveProdServ genérica del SAT",
      "tipo_alimento": "tipo de alimento independiente de su conservación, por ejemplo papa/verdura, fresa/fruta o ajo/condimento",
      "cantidad": 10.5,
      "unidad": "kg",
      "precio_unitario": 85.00,
      "importe": 892.50,
      "importe_clasificacion": 892.50
    }}
  ]
}}
REGLAS:
- "es_complemento_pago": true si el documento es un COMPLEMENTO DE PAGO y no una factura de
  compra. Se reconoce porque dice "complemento de recepción de pagos", su tipo de comprobante es
  "P" o "P-PAGO", su Subtotal y su Total van en CERO, y el dinero aparece aparte en una sección
  de "Datos del pago" como "Monto de pago". NO es un gasto: es el acuse de que se pagaron
  facturas que ya se registraron antes, y contarlo duplicaría el egreso. En ese caso pon
  "importe": 0 y NO tomes el monto pagado como importe.
- "importe" es el TOTAL del documento.
- Si el documento tiene productos de VARIAS categorías distintas, pon "mixto": true y en
  "categoria" la categoría principal (la de mayor importe).
- unidad de cada producto debe ser: kg, lt, pz, cja o paq.
- Clasifica cada renglón por separado, incluyendo limpieza, desechables y refrescos.
- Usa "Congelados" cuando la descripción indique congelado, ultracongelado, frozen o IQF.
  No supongas que "papa lisa europea", "mezcla California" o "mezcla Primavera" son congelados
  solo por su nombre. Tampoco clasifiques fresas o ajo frescos como congelados.
- Conserva codigo_proveedor exactamente, incluidos ceros y guiones. No inventes códigos.
- importe_clasificacion es el importe final del renglón con sus impuestos y descuentos
  explícitos; importe y precio_unitario conservan su significado comercial. No inventes
  prorrateos de cargos globales: si no se puede determinar, usa null y el usuario revisará
  la diferencia contra el total. La descripción fiel permite recordar reglas por proveedor.
- Conserva la presentación real en el nombre (ej. Aderezo ranch 3.8 L); no confundas kg y litros.
- precio_unitario es el precio por unidad (kg, lt, pz), NO el importe total del renglón.
- Si no muestra precio unitario, calcula precio_unitario = importe / cantidad.
- Incluye TODOS los productos del documento sin omitir ninguno (facturas grandes pueden traer
  20-30+ renglones).
- Un renglón CON descripción y (cantidad o precio) SÍ es un producto, aunque sea el ÚNICO del
  documento. Una factura o CFDI de un solo concepto (ej: "905 KILOGRAMOS DE TORTILLAS" a $25/kg)
  es UN producto — NO la trates como "ticket simple sin detalle".
- Devuelve "productos": [] ÚNICAMENTE cuando el documento no tiene ningún renglón de mercancía
  (solo un total, o un servicio sin producto: renta, honorarios, flete, comisión, etc.).
- En "nombre" pon el producto real, no la unidad ni el empaque. Si la descripción está redactada
  como unidad (ej: "KILOGRAMOS DE TORTILLAS", "CAJAS DE HUEVO", "PIEZAS DE PAN"), extrae el
  producto: "Tortilla", "Huevo", "Pan". Para tortilla distingue "Tortilla de maíz" o "Tortilla de
  harina"; si no se especifica, usa "Tortilla de maíz".''',
            max_tokens=8000)   # facturas de 2+ hojas: 30-40 renglones no caben en 5000
        return jsonify(data)
    except (json.JSONDecodeError, KeyError):
        return jsonify({"error":"No pude leer el documento. Captura manualmente."}), 422
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ── /analizar-division  (desglose por categoría de doc mixto) ─────────────────
@app.route("/analizar-division", methods=["POST"])
@require_auth
def analizar_division():
    try:
        d = request.get_json()
        cats = cats_de(d)
        client = get_client()
        data = call_claude(client, d["image_base64"], d.get("mime_type","image/jpeg"),
            f'''Analiza este documento (factura, recibo o ticket) con productos de VARIAS categorías.
Agrupa todos los productos por categoría y suma los importes de cada grupo.
Devuelve ÚNICAMENTE JSON válido, sin texto adicional:
{{
  "proveedor": "nombre del proveedor/emisor",
  "fecha": "YYYY-MM-DD",
  "factura": "número de factura o folio",
  "total": 1234.56,
  "productos": [
    {{"nombre":"descripción comercial completa, con marca y presentación", "codigo_proveedor":"SKU propio del proveedor o vacío; no ClaveProdServ SAT", "tipo_alimento":"tipo de alimento sin confundir con conservación", "categoria":"categoría exacta de la lista", "importe":456.78}}
  ],
  "partidas": [
    {{
      "categoria": "nombre exacto de esta lista: {cats}",
      "descripcion": "descripción breve de los productos",
      "importe": 456.78
    }}
  ]
}}
IMPORTANTE:
- La suma de todos los importes de partidas debe ser igual al total del documento.
- Si un producto no encaja en ninguna categoría usa "Otro" y descríbelo.
- Agrupa jabón, cloro, desengrasantes, detergentes y utensilios de limpieza en "Artículos de limpieza".
- Agrupa desechables (vasos, platos, cubiertos y bolsas de plástico/unicel, papel) en "Desechables".
- Agrupa carnes, aves, embutidos en "Cárnicos".
- Agrupa lácteos, quesos, leche en "Lácteos / Cremería".
- Agrupa frutas y verduras frescas en "Frutas y Verduras".
- "productos" contiene TODOS los renglones individuales, sin agrupar nombres, para que
  el usuario pueda corregir y recordar una categoría por producto y proveedor.
- Usa "Congelados" si el renglón dice congelado, ultracongelado, frozen o IQF. No lo supongas
  por nombres como papa lisa europea, mezcla California o Primavera. Conserva descripción
  y código completos. No confundas el SKU del proveedor con la ClaveProdServ del SAT.
- Los importes individuales incluyen impuestos/descuentos explícitos del renglón. No inventes
  prorrateos de cargos globales ni cambies el total para cuadrar; el usuario revisa diferencias.
- Agrupa refrescos, jugos, aguas en "Refrescos / Pepsi".
- Todo lo demás (salsas, condimentos, abarrotes secos, cereales) en "Abarrotes / Secos".''',
            max_tokens=8000)
        return jsonify(data)
    except (json.JSONDecodeError, KeyError):
        return jsonify({"error":"No pude analizar la división. Captura manualmente."}), 422
    except Exception as e:
        return jsonify({"error": str(e)}), 500




# ── /gmail-renovar  (force re-authorization) ─────────────────────────────────
@app.route("/gmail-renovar", methods=["POST"])
@require_auth
def gmail_renovar():
    try:
        from gmail_cicsa import revoke_and_reauthorize
        revoke_and_reauthorize()
        return jsonify({"ok": True, "msg": "Token renovado. Gmail listo."})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# Convierte un valor a int con default seguro: cubre None/""/basura (ej. cuando el cliente manda
# days_back:null porque el <select> venía vacío) sin tronar en int(None).
def _int_or(v, default):
    try:
        if v is None or (isinstance(v, str) and not v.strip()):
            return default
        return int(v)
    except (TypeError, ValueError):
        return default


# ── /gmail-fetch ──────────────────────────────────────────────────────────────
@app.route("/gmail-fetch", methods=["POST"])
@require_auth
def gmail_fetch():
    try:
        d     = request.get_json() or {}
        days  = _int_or(d.get("days_back"), 30)
        # after_ts: medianoche del día local del usuario («Hoy» = desde las 00:00 de hoy).
        reporte = {}
        items = fetch_invoice_attachments(days_back=days, after_ts=_int_or(d.get("after_ts"), None),
                                          page_token=d.get("page_token") or None, reporte=reporte,
                                          solo_xml=d.get("solo_xml") is True)
        if items and "error" in items[0]:
            return jsonify({"error": items[0]["error"]}), 400
        return jsonify({"count": len(items), "items": items, **reporte})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/gmail-status", methods=["GET"])
@require_auth
def gmail_status():
    from pathlib import Path
    # En Railway no hay archivos locales — Gmail se autoriza vía la variable de entorno
    # GMAIL_TOKEN. Los archivos solo aplican para uso local/desarrollo.
    token_env_ok = bool(os.environ.get("GMAIL_TOKEN", "").strip())
    creds_ok = token_env_ok or (Path(__file__).parent / "gmail_credentials.json").exists()
    token_ok = token_env_ok or (Path(__file__).parent / "gmail_token.json").exists()
    return jsonify({"credentials": creds_ok, "authorized": token_ok, "available": GMAIL_AVAILABLE,
                    # El cliente lo consulta antes de pedir solo los XML: un servidor sin esto
                    # ignoraría la opción y mandaría meses de PDF completos.
                    "solo_xml": True})


# ── /sat-leer-cfdi  (read SAT CFDI PDF with AI — paginated) ──────────────────
@app.route("/sat-leer-cfdi", methods=["POST"])
@require_auth
def sat_leer_cfdi():
    """
    Lee PDF del SAT procesando en 2 mitades para documentos grandes (70-100 CFDIs).
    Primera llamada: extrae CFDIs 1-N/2. Segunda: extrae N/2+1-N. Combina ambos.
    """
    try:
        d         = request.get_json()
        b64       = d.get("pdf_b64", "")
        fecha_ini = d.get("fecha_ini", "")
        fecha_fin = d.get("fecha_fin", "")
        client    = get_client()

        filtro = f"Solo CFDIs con fecha entre {fecha_ini} y {fecha_fin}." if fecha_ini and fecha_fin else ""

        def leer_chunk(instruccion_extra):
            prompt = f"""Eres un extractor de datos SAT Mexico.
PDF: Consulta CFDI oficial. {filtro}
{instruccion_extra}

Por cada CFDI extrae: Folio Fiscal (UUID), RFC Emisor, Nombre Emisor, Total (numero), Fecha (YYYY-MM-DD).

IMPORTANTE: Devuelve SOLO JSON valido. Sin texto adicional. Cierra TODOS los corchetes.

{{"cfdis":[{{"folio":"","rfc":"","proveedor":"","fecha":"YYYY-MM-DD","total":0.00}}]}}"""

            resp = client.messages.create(
                model="claude-sonnet-4-6",
                max_tokens=6000,
                messages=[{"role":"user","content":[
                    {"type":"document","source":{"type":"base64","media_type":"application/pdf","data":b64}},
                    {"type":"text","text":prompt}
                ]}]
            )
            raw = resp.content[0].text.strip().replace("```json","").replace("```","").strip()
            return raw

        def parse_or_repair(raw):
            """Parse JSON, repair if truncated, fallback to regex."""
            import re
            try:
                return json.loads(raw).get("cfdis", [])
            except Exception:
                pass
            # Repair: cut after last complete CFDI object
            try:
                last = max(raw.rfind("},"), raw.rfind("}]"))
                if last > 0:
                    repaired = raw[:last+1] + "]}"
                    return json.loads(repaired).get("cfdis", [])
            except Exception:
                pass
            # Regex fallback
            matches = re.findall(
                r'"folio"\s*:\s*"([^"]+)"[^}]*"rfc"\s*:\s*"([^"]+)"[^}]*"proveedor"\s*:\s*"([^"]+)"[^}]*"fecha"\s*:\s*"([^"]+)"[^}]*"total"\s*:\s*([\d.]+)',
                raw, re.DOTALL)
            return [{"folio":f,"rfc":r,"proveedor":p,"fecha":fe,"total":float(t)}
                    for f,r,p,fe,t in matches]

        # ── Primera mitad ─────────────────────────────────────────────
        raw1 = leer_chunk(
            "Extrae los PRIMEROS 40 CFDIs del documento (paginas 1 a 6 aproximadamente)."
        )
        cfdis1 = parse_or_repair(raw1)

        # ── Segunda mitad ─────────────────────────────────────────────
        raw2 = leer_chunk(
            "Extrae los ULTIMOS CFDIs del documento (paginas 7 en adelante). "
            "Omite los que ya aparecen en las primeras 6 paginas."
        )
        cfdis2 = parse_or_repair(raw2)

        # ── Combinar y deduplicar por folio ───────────────────────────
        vistos  = set()
        todos   = []
        for c in cfdis1 + cfdis2:
            folio = c.get("folio","").strip()
            if folio and folio not in vistos:
                vistos.add(folio)
                todos.append(c)

        if not todos:
            return jsonify({"error":
                "No se pudieron extraer CFDIs. Verifica que el PDF sea "
                "la Consulta CFDI del portal del SAT."}), 422

        return jsonify({"cfdis": todos, "total_encontrados": len(todos)})

    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── /status ────────────────────────────────────────────────────────────────────
@app.route("/status")
def status():
    return jsonify({"ok":True, "api_key_set":bool(os.environ.get("ANTHROPIC_API_KEY")), "version":"3.0", "security_release":"authorization-v1"})

# ── Main ───────────────────────────────────────────────────────────────────────
def load_api_key():
    key_file = BASE_DIR / "CICSA_APIKEY.txt"
    if key_file.exists():
        for line in key_file.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#"):
                os.environ["ANTHROPIC_API_KEY"] = line
                return True
    return bool(os.environ.get("ANTHROPIC_API_KEY"))

# Bajo un servidor WSGI (Gunicorn en Railway) el bloque __main__ NO se ejecuta, así que la
# clave hay que cargarla al importar. En Railway viene por variable de entorno y esto es un
# no-op; en local lee CICSA_APIKEY.txt igual que siempre. get_client() la consulta en cada
# petición, no al arrancar, así que con esto queda cubierto cualquier forma de arranque.
load_api_key()

if __name__ == "__main__":
    print("="*55)
    print("  CICSA — Control de Egresos / Nómina  v3.0")
    print("="*55)
    if not load_api_key():
        print("\n[WARN]  API KEY NO ENCONTRADA")
        print("   Crea CICSA_APIKEY.txt con tu clave de Anthropic.")
        input("Presiona Enter para salir..."); sys.exit(1)
    print(f"\n[OK] API key cargada")
    _railway_port = int(os.environ.get("PORT", PORT))
    _is_railway = IS_RAILWAY
    if _is_railway:
        print(f"[RAILWAY] Servidor corriendo en puerto {_railway_port}")
        app.run(host="0.0.0.0", port=_railway_port, debug=False, threaded=True)
    else:
        print(f"[WEB] Abriendo navegador en http://localhost:{PORT}")
        print(f"\n   No cierres esta ventana. Para salir: Ctrl+C\n")
        threading.Thread(target=lambda: (__import__('time').sleep(1.2),
            webbrowser.open(f"http://localhost:{PORT}")), daemon=True).start()
        app.run(host="127.0.0.1", port=PORT, debug=False, threaded=True)
