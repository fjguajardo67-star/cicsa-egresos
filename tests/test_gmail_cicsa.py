"""
CICSA — pruebas de los helpers puros de gmail_cicsa.py.

Los módulos de Google se stubean ANTES del import, así que estas pruebas corren
sin instalar google-api-python-client ni tocar la red.

Correr:  python3 tests/test_gmail_cicsa.py
"""
import sys
import types
import base64
import tempfile
import unittest
from pathlib import Path

# ── Stubs de los módulos de Google (no se usan en los helpers probados) ──────
for name in [
    "google", "google.auth", "google.auth.transport",
    "google.auth.transport.requests", "google.oauth2",
    "google.oauth2.credentials", "googleapiclient", "googleapiclient.discovery",
]:
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.auth.transport.requests"].Request = object
sys.modules["google.oauth2.credentials"].Credentials = object
sys.modules["googleapiclient.discovery"].build = lambda *a, **k: None

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import gmail_cicsa as gc  # noqa: E402


class TestSubjectFilter(unittest.TestCase):
    def test_asuntos_de_factura(self):
        self.assertTrue(gc.is_invoice_subject("Factura Electrónica NWM..."))
        self.assertTrue(gc.is_invoice_subject("Su RECIBO de pago"))
        self.assertTrue(gc.is_invoice_subject("comprobante CFDI adjunto"))

    def test_asuntos_irrelevantes(self):
        self.assertFalse(gc.is_invoice_subject("Reunión del viernes"))
        self.assertFalse(gc.is_invoice_subject(""))
        self.assertFalse(gc.is_invoice_subject(None))

    def test_whitelist_vacia_acepta_todo(self):
        self.assertEqual(gc.SENDER_WHITELIST, [])
        self.assertTrue(gc.is_whitelisted_sender("cualquiera@dominio.com"))


class TestInlineDetection(unittest.TestCase):
    def test_content_disposition_inline(self):
        part = {"headers": [{"name": "Content-Disposition", "value": "inline; filename=logo.png"}]}
        self.assertTrue(gc.is_inline_part(part, "logo.png"))

    def test_nombre_outlook_de_firma(self):
        self.assertTrue(gc.is_inline_part({"headers": []}, "Outlook-542f5cee.png"))

    def test_adjunto_real_no_es_inline(self):
        part = {"headers": [{"name": "Content-Disposition", "value": "attachment; filename=factura.pdf"}]}
        self.assertFalse(gc.is_inline_part(part, "factura.pdf"))

    def test_umbral_minimo_es_8kb(self):
        self.assertEqual(gc.MIN_ATTACHMENT_BYTES, 8 * 1024)


class TestSafeFilename(unittest.TestCase):
    def test_sanitiza_caracteres_raros(self):
        out = gc.safe_filename("fac tura/€$#.pdf", "MSGID12345678", 0)
        self.assertNotIn("/", out)
        self.assertNotIn(" ", out)
        self.assertIn("MSGID123", out)  # primeros 8 del msg_id
        self.assertTrue(out.endswith(".pdf"))

    def test_nombre_vacio_usa_fallback(self):
        out = gc.safe_filename("", "MSGID12345678", 3)
        self.assertIn("adjunto_3", out)


class TestExtractParts(unittest.TestCase):
    def test_aplana_partes_anidadas(self):
        parts = [
            {"mimeType": "multipart/mixed", "parts": [
                {"mimeType": "text/plain"},
                {"mimeType": "multipart/alternative", "parts": [{"mimeType": "application/pdf"}]},
            ]},
            {"mimeType": "image/png"},
        ]
        flat = gc.extract_parts(parts)
        self.assertEqual([p["mimeType"] for p in flat], ["text/plain", "application/pdf", "image/png"])


class TestIncludeSeen(unittest.TestCase):
    """include_seen ya no cambia el resultado: el registro de vistos vive en Firestore."""

    _PATCHED = ["get_gmail_service", "load_seen", "save_seen", "get_attachment_data",
                "is_whitelisted_sender", "is_inline_part"]

    # fetch_invoice_attachments guarda cada adjunto en disco, así que sin esto la prueba
    # dejaba archivos sueltos en facturas_inbox/ dentro del repo cada vez que se corría.
    # Están en .gitignore —nunca se habrían subido— pero una prueba que ensucia el árbol
    # de trabajo es una prueba que la gente deja de correr, y ésta llevaba meses en rojo
    # justamente porque nadie la corría.
    def setUp(self):
        import tempfile
        self._orig = {n: getattr(gc, n, None) for n in self._PATCHED}
        self._tmp = tempfile.TemporaryDirectory()
        self._inbox_real = gc.INBOX_DIR
        gc.INBOX_DIR = Path(self._tmp.name)

    def tearDown(self):
        for n, fn in self._orig.items():
            setattr(gc, n, fn)
        gc.INBOX_DIR = self._inbox_real
        self._tmp.cleanup()

    def _fake_service(self):
        part = {"mimeType": "application/pdf", "filename": "factura.pdf",
                "body": {"attachmentId": "A1"}}
        msg = {"payload": {"headers": [{"name": "Subject", "value": "Factura X"},
                                       {"name": "From", "value": "prov@dominio.com"}],
                           "parts": [part]}}
        class Msgs:
            def list(self, **k): return self
            def get(self, **k): return self
            def execute(self):  return {"messages": [{"id": "M1"}]} if not hasattr(self, "_g") else msg
        class Users:
            def messages(self):
                m = Msgs()
                return m
        class Svc:
            def users(self): return Users()
        # list() y get() comparten clase; distinguimos por el flag que pone get()
        real_msgs = Msgs()
        def users():
            u = Users()
            def messages():
                mm = Msgs()
                _orig_get = mm.get
                def get(**k):
                    mm._g = True
                    return mm
                mm.get = get
                return mm
            u.messages = messages
            return u
        svc = Svc()
        svc.users = users
        return svc

    def _run(self, include_seen):
        gc.get_gmail_service   = lambda: self._fake_service()
        gc.load_seen           = lambda: {"M1"}
        gc.save_seen           = lambda s: None
        gc.get_attachment_data = lambda service, msg_id, part: b"x" * 10000
        gc.is_whitelisted_sender = lambda s: True
        gc.is_inline_part        = lambda part, name: False
        return gc.fetch_invoice_attachments(days_back=30, include_seen=include_seen)

    # El filtrado por gmail_seen.json se retiro a proposito: ese archivo vivia en el
    # disco de Railway, se borraba en cada redespliegue y no lo compartia el equipo.
    # Ahora quien recuerda lo ya atendido es la coleccion gmail_revisados de Firestore.
    # include_seen se sigue aceptando por compatibilidad con clientes viejos, pero YA NO
    # cambia el resultado — y esta prueba existe para que eso siga siendo cierto.
    # (Antes afirmaba lo contrario y llevaba meses en rojo sin que nadie la corriera.)
    def test_include_seen_ya_no_cambia_el_resultado(self):
        con = self._run(True)
        sin = self._run(False)
        self.assertEqual(len(con), 1)
        self.assertEqual(len(sin), 1, "el registro de vistos del servidor ya no filtra")
        self.assertEqual(con[0]["msg_id"], sin[0]["msg_id"], "M1")



class TestXmlCompletoJuntoAlPdf(unittest.TestCase):
    """Con el XML completo, el navegador guarda el CFDI en SAT al capturar y sus productos entran."""
    XML = (b'<?xml version="1.0" encoding="UTF-8"?><cfdi:Comprobante TipoDeComprobante="I" Total="100.00" '
           b'SubTotal="100.00" Fecha="2026-12-17T10:21:46"><cfdi:Emisor Rfc="NWM9709244W4" Nombre="NUEVA WAL MART DE MEXICO"/>'
           b'<cfdi:Receptor Rfc="CIC190426SD4"/><cfdi:Conceptos><cfdi:Concepto Descripcion="HAMB ARRACH" ValorUnitario="285.42"/>'
           b'</cfdi:Conceptos><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="F6E0FFCB-AA22-4BB8-81D8-FECAFDCBED63"/>'
           b'</cfdi:Complemento></cfdi:Comprobante>' + b' ' * 2000)

    def _correr(self, partes):
        msg = {"payload": {"headers": [{"name": "Subject", "value": "Factura"}, {"name": "From", "value": "p@x.com"}],
                           "parts": partes}}
        class Msgs:
            def __init__(s): s._get = False
            def list(s, **k): return s
            def get(s, **k): s._get = True; return s
            def execute(s): return msg if s._get else {"messages": [{"id": "M1"}]}
        class Users:
            def messages(s): return Msgs()
        class Svc:
            def users(s): return Users()
        datos = {"A-PDF": b"%PDF" + b"x" * 20000, "A-XML": self.XML}
        orig = {n: getattr(gc, n) for n in ("get_gmail_service", "get_attachment_data", "is_whitelisted_sender", "is_inline_part", "INBOX_DIR")}
        tmp = tempfile.TemporaryDirectory()
        try:
            gc.get_gmail_service = lambda: Svc()
            gc.get_attachment_data = lambda service, msg_id, part: datos[part["body"]["attachmentId"]]
            gc.is_whitelisted_sender = lambda s: True
            gc.is_inline_part = lambda part, name: False
            gc.INBOX_DIR = Path(tmp.name)
            return gc.fetch_invoice_attachments(days_back=3)
        finally:
            for n, v in orig.items(): setattr(gc, n, v)
            tmp.cleanup()

    def test_el_pdf_viaja_con_el_xml_completo(self):
        r = self._correr([{"mimeType": "application/pdf", "filename": "f.pdf", "body": {"attachmentId": "A-PDF"}},
                          {"mimeType": "text/xml", "filename": "f.xml", "body": {"attachmentId": "A-XML"}}])
        self.assertEqual(len(r), 1, "se manda el PDF, que es lo que se lee")
        self.assertEqual(r[0]["mime_type"], "application/pdf")
        self.assertEqual(base64.b64decode(r[0]["xml_b64"]), self.XML, "el XML va completo, no solo su fecha y folio")
        self.assertEqual(r[0]["cfdi"]["uuid"], "F6E0FFCB-AA22-4BB8-81D8-FECAFDCBED63")

    def test_sin_xml_no_hay_xml_b64(self):
        r = self._correr([{"mimeType": "application/pdf", "filename": "f.pdf", "body": {"attachmentId": "A-PDF"}}])
        self.assertEqual(len(r), 1)
        self.assertIsNone(r[0]["xml_b64"])


class TestCadaPdfConSuXml(unittest.TestCase):
    """Un correo puede traer varias facturas: cada PDF lleva los datos de la SUYA, o ninguno."""
    PDF = b"%PDF" + b"x" * 9000

    @staticmethod
    def _xml(uuid, folio, total="10.00"):
        return (f'<cfdi:Comprobante Serie="F" Folio="{folio}" Fecha="2026-12-04T10:00:00" TipoDeComprobante="I" Total="{total}">'
                f'<cfdi:Emisor Rfc="AAA010101AAA" Nombre="P"/><tfd:TimbreFiscalDigital UUID="{uuid}"/></cfdi:Comprobante>').encode()

    def _uuids(self, adjuntos):
        return [(n, (m or {}).get("uuid")) for n, _, m, _ in gc.emparejar_con_cfdi(adjuntos)]

    def test_un_solo_cfdi_es_de_todos_los_adjuntos(self):
        x = self._xml("U-1", "100")
        self.assertEqual(self._uuids([("factura.pdf", self.PDF), ("foto.jpg", self.PDF), ("otro.xml", x)]),
                         [("factura.pdf", "U-1"), ("foto.jpg", "U-1")])

    def test_varias_facturas_por_nombre_uuid_o_folio(self):
        u2 = "8ADDF9EE-0000-4000-8000-000000000002"
        r = gc.emparejar_con_cfdi([
            ("c-F4012.pdf", self.PDF), ("x_" + u2 + ".pdf", self.PDF), ("F 100.PDF", self.PDF),
            ("F-100.xml", self._xml("U-1", "9001", "1.00")), ("b.xml", self._xml(u2, "9002", "2.00")),
            ("a.xml", self._xml("U-3", "4012", "3.00"))])
        self.assertEqual([(n, m["uuid"], m["total"]) for n, _, m, _ in r],
                         [("c-F4012.pdf", "U-3", 3.0), ("x_" + u2 + ".pdf", u2, 2.0), ("F 100.PDF", "U-1", 1.0)])
        self.assertTrue(all(m["uuid"].encode() in x for _, _, m, x in r), "el XML completo es el mismo de los datos")

    def test_lo_que_no_se_sabe_no_se_adivina(self):
        r = self._uuids([("uno.pdf", self.PDF), ("dos.pdf", self.PDF),
                         ("a.xml", self._xml("U-1", "1")), ("b.xml", self._xml("U-2", "2"))])
        self.assertEqual(r, [("uno.pdf", None), ("dos.pdf", None)],
                         "ni datos de otra factura, ni los XML sueltos que duplicarían la captura")

    def test_un_nombre_que_sirve_para_dos_facturas_no_elige(self):
        r = self._uuids([("F4012_F4013.pdf", self.PDF), ("raro.pdf", self.PDF),
                         ("a.xml", self._xml("U-1", "4012")), ("b.xml", self._xml("U-2", "4013"))])
        self.assertEqual(r, [("F4012_F4013.pdf", None), ("raro.pdf", None)])

    def test_el_ultimo_par_que_queda_es_pareja(self):
        r = self._uuids([("F-1.pdf", self.PDF), ("raro.pdf", self.PDF),
                         ("F-1.xml", self._xml("U-1", "1")), ("b.xml", self._xml("U-2", "2"))])
        self.assertEqual(r, [("F-1.pdf", "U-1"), ("raro.pdf", "U-2")])

    def test_el_xml_sin_pdf_llega_solo_y_el_repetido_no_cuenta_dos_veces(self):
        a, b = self._xml("U-1", "1"), self._xml("U-2", "2")
        r = self._uuids([("F-1.pdf", self.PDF), ("F-1.xml", a), ("copia.xml", a), ("solo.xml", b)])
        self.assertEqual(r, [("F-1.pdf", "U-1"), ("solo.xml", "U-2")])
        self.assertEqual(self._uuids([("a.xml", a), ("b.xml", b)]), [("a.xml", "U-1"), ("b.xml", "U-2")])


class TestDesdeCuandoBuscar(unittest.TestCase):
    """«Hoy» tiene que ser hoy en México, no en el servidor (UTC) ni en Gmail (Pacífico)."""
    AHORA = 1796857200   # 2026-12-09 19:00 en Ciudad de México (01:00 del 10 en UTC)

    def test_el_inicio_del_dia_local_que_manda_el_cliente_se_respeta(self):
        medianoche_mx = self.AHORA - 19 * 3600
        self.assertEqual(gc.consulta_desde(30, medianoche_mx, ahora=self.AHORA), medianoche_mx)

    def test_sin_after_ts_se_cuentan_los_dias_desde_ahora(self):
        self.assertEqual(gc.consulta_desde(7, None, ahora=self.AHORA), self.AHORA - 7 * 86400)
        self.assertEqual(gc.consulta_desde(0, None, ahora=self.AHORA), self.AHORA - 86400,
                         "un cliente viejo que mande 0 recibe las últimas 24 h, no nada")
        self.assertEqual(gc.consulta_desde("x", None, ahora=self.AHORA), self.AHORA - 30 * 86400)

    def test_un_after_ts_absurdo_se_ignora(self):
        self.assertEqual(gc.consulta_desde(7, self.AHORA + 3 * 86400, ahora=self.AHORA), self.AHORA - 7 * 86400, "futuro")
        self.assertEqual(gc.consulta_desde(7, 1000, ahora=self.AHORA), self.AHORA - 7 * 86400, "de 1970")
        self.assertEqual(gc.consulta_desde(7, "abc", ahora=self.AHORA), self.AHORA - 7 * 86400)

    def test_la_consulta_a_gmail_va_en_segundos_no_en_fecha(self):
        visto = {}
        class Msgs:
            def list(self, **k): visto.update(k); return self
            def execute(self): return {"messages": []}
        class Users:
            def messages(self): return Msgs()
        class Svc:
            def users(self): return Users()
        orig = gc.get_gmail_service
        gc.get_gmail_service = lambda: Svc()
        try:
            gc.fetch_invoice_attachments(days_back=1, after_ts=self.AHORA - 3600)
        finally:
            gc.get_gmail_service = orig
        self.assertEqual(visto.get("q"), f"has:attachment after:{self.AHORA - 3600}")


# ════════════════════════════════════════════════════════════════════════════
# Guardias del token de Gmail
# ════════════════════════════════════════════════════════════════════════════
# Un refresh_token de Gmail de este proyecto terminó en el historial público del
# repositorio y estuvo ahí tres meses. Estas pruebas no arreglan aquello —eso se
# revoca en Google— pero cierran las dos puertas por las que volvió a pasar:
# versionar el archivo, e imprimir el token en la terminal al generarlo.
sys.modules.setdefault("google_auth_oauthlib", types.ModuleType("google_auth_oauthlib"))
_flow_mod = types.ModuleType("google_auth_oauthlib.flow")
_flow_mod.InstalledAppFlow = object
sys.modules.setdefault("google_auth_oauthlib.flow", _flow_mod)

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
import generar_token_gmail as gt


class TestFormaPagoDelCfdi(unittest.TestCase):
    """Del XML del correo se lee también cómo se pagó; qué hacer con ello lo decide la captura."""
    XML = ('<?xml version="1.0" encoding="UTF-8"?>'
           '<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Serie="ICAJG" '
           'Folio="479880" Fecha="2026-11-02T10:15:00" SubTotal="825.00" Total="957.00" '
           'TipoDeComprobante="I" FormaPago="03" MetodoPago="pue">'
           '<cfdi:Emisor Rfc="NWM9709244W4" Nombre="NUEVA WAL MART DE MEXICO"/>'
           '<cfdi:Receptor Rfc="CIC190426SD4"/>'
           '<cfdi:Complemento><tfd:TimbreFiscalDigital UUID="AAAA1111-2222-3333-4444-555566667777"/></cfdi:Complemento>'
           '</cfdi:Comprobante>')

    def test_lee_forma_y_metodo_de_pago(self):
        c = gc.leer_cfdi_xml(self.XML.encode())
        self.assertEqual(c["formaPago"], "03")
        self.assertEqual(c["metodoPago"], "PUE", "se normaliza a mayúsculas")
        self.assertEqual(c["total"], 957.0, "lo de antes sigue igual")
        self.assertEqual(c["folio"], "ICAJG479880")

    def test_sin_atributos_quedan_vacios(self):
        c = gc.leer_cfdi_xml(self.XML.replace(' FormaPago="03" MetodoPago="pue"', '').encode())
        self.assertEqual(c["formaPago"], "")
        self.assertEqual(c["metodoPago"], "")


class TestNominaReceptor(unittest.TestCase):
    """En un recibo de nómina el Receptor es el trabajador: su nombre llega a la captura."""
    XML = (b'<?xml version="1.0" encoding="UTF-8"?>'
           b'<cfdi:Comprobante Version="4.0" Fecha="2026-11-06T10:00:00" Total="2205.40" TipoDeComprobante="N">'
           b'<cfdi:Emisor Rfc="CIC190426SD4" Nombre="COMEDORES INDUSTRIALES DE CUAUHTEMOC"/>'
           b'<cfdi:Receptor Rfc="DELM850102PP1" Nombre="LUIS DELGADO MARTINEZ"/>'
           b'<tfd:TimbreFiscalDigital UUID="0691E73E-3C1B-47AD-BCD6-24CFA19CF395"/></cfdi:Comprobante>')

    def test_trae_el_nombre_del_trabajador(self):
        d = gc.leer_cfdi_xml(self.XML)
        self.assertEqual(d["tipo"], "N")
        self.assertEqual(d["nombreReceptor"], "LUIS DELGADO MARTINEZ")
        self.assertEqual(d["rfcReceptor"], "DELM850102PP1")


class TestTokenNoSeVersiona(unittest.TestCase):
    def test_gmail_token_no_esta_en_el_arbol_de_git(self):
        import subprocess
        r = subprocess.run(["git", "ls-files", "gmail_token.json", "gmail_credentials.json"],
                           cwd=str(RAIZ), capture_output=True, text=True)
        self.assertEqual(r.stdout.strip(), "",
                         "gmail_token.json o gmail_credentials.json volvieron a versionarse")

    def test_el_gitignore_los_cubre(self):
        ignore = (RAIZ / ".gitignore").read_text(encoding="utf-8")
        self.assertIn("gmail_token.json", ignore)
        self.assertIn("gmail_credentials.json", ignore)


class TestGeneradorNoImprimeElToken(unittest.TestCase):
    def test_el_codigo_no_imprime_el_json_del_token(self):
        src = (RAIZ / "generar_token_gmail.py").read_text(encoding="utf-8")
        self.assertNotIn("print(token_json)", src,
                         "el generador volvió a imprimir el token en pantalla")

    def test_escribir_privado_deja_el_archivo_solo_para_el_dueno(self):
        import stat, tempfile
        with tempfile.TemporaryDirectory() as d:
            ruta = Path(d) / "token.json"
            aplico = gt.escribir_privado(ruta, '{"refresh_token":"no-es-real"}')
            self.assertEqual(ruta.read_text(encoding="utf-8"), '{"refresh_token":"no-es-real"}')
            if aplico:   # en Windows los permisos POSIX no aplican
                modo = stat.S_IMODE(ruta.stat().st_mode)
                self.assertEqual(modo, 0o600, f"quedó en {oct(modo)}, no en 0o600")

    def test_escribir_privado_corrige_un_archivo_que_ya_estaba_abierto(self):
        # O_CREAT no cambia los permisos de un archivo existente: si el token ya
        # estaba ahí con 0644, sin el chmod posterior seguiría siendo legible.
        import stat, tempfile
        with tempfile.TemporaryDirectory() as d:
            ruta = Path(d) / "token.json"
            ruta.write_text("viejo", encoding="utf-8")
            ruta.chmod(0o644)
            if gt.escribir_privado(ruta, "nuevo"):
                self.assertEqual(stat.S_IMODE(ruta.stat().st_mode), 0o600)

    def test_sin_herramienta_de_portapapeles_no_truena(self):
        original = gt.shutil.which
        gt.shutil.which = lambda _c: None
        try:
            self.assertEqual(gt.copiar_al_portapapeles("lo que sea"), "")
        finally:
            gt.shutil.which = original

if __name__ == "__main__":
    unittest.main(verbosity=2)
