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


class TestRemitentes(unittest.TestCase):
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


class TestNadaSePierdeEnSilencio(unittest.TestCase):
    """Un correo que no abre o una página que falta se reportan: si no, el buzón parece revisado."""

    def _correr(self, paginas, truena=(), **kw):
        pedidos = []
        class Msgs:
            def list(s, **k):
                pedidos.append(k); s.r = paginas[k.get("pageToken")]; return s
            def get(s, id, **k):
                if id in truena: raise RuntimeError("no abre")
                s.r = {"payload": {"headers": [{"name": "From", "value": "p@x.com"}],
                                   "parts": [{"mimeType": "application/pdf", "filename": "factura.pdf",
                                              "body": {"attachmentId": "A"}}]}}; return s
            def execute(s): return s.r
        svc = types.SimpleNamespace(users=lambda: types.SimpleNamespace(messages=Msgs))
        orig = {n: getattr(gc, n) for n in ("get_gmail_service", "get_attachment_data")}
        gc.get_gmail_service = lambda: svc
        gc.get_attachment_data = lambda *a: b"x" * 10000
        try:
            rep = {}
            return gc.fetch_invoice_attachments(days_back=3, reporte=rep, **kw), rep, pedidos
        finally:
            for n, f in orig.items(): setattr(gc, n, f)

    PAGINAS = {None: {"messages": [{"id": "M1"}, {"id": "M2"}], "nextPageToken": "P2"},
               "P2": {"messages": [{"id": "M3"}]}}

    def test_avisa_que_hay_otra_pagina_y_la_trae(self):
        items, rep, pedidos = self._correr(self.PAGINAS)
        self.assertEqual([i["msg_id"] for i in items], ["M1", "M2"])
        self.assertEqual(rep, {"next_page_token": "P2", "failed_messages": 0})
        self.assertNotIn("pageToken", pedidos[0])
        items, rep, _ = self._correr(self.PAGINAS, page_token="P2")
        self.assertEqual(([i["msg_id"] for i in items], rep["next_page_token"]), (["M3"], None))

    def test_un_correo_que_no_abre_se_cuenta_y_no_tumba_a_los_demas(self):
        items, rep, _ = self._correr(self.PAGINAS, truena=("M1",))
        self.assertEqual(([i["msg_id"] for i in items], rep["failed_messages"]), (["M2"], 1))

    def test_no_escribe_facturas_en_el_disco_ni_manda_rutas_del_servidor(self):
        items, _, _ = self._correr(self.PAGINAS)
        self.assertNotIn("path", items[0])
        self.assertFalse(hasattr(gc, "INBOX_DIR"))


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
        orig = {n: getattr(gc, n) for n in ("get_gmail_service", "get_attachment_data", "is_whitelisted_sender", "is_inline_part")}
        try:
            gc.get_gmail_service = lambda: Svc()
            gc.get_attachment_data = lambda service, msg_id, part: datos[part["body"]["attachmentId"]]
            gc.is_whitelisted_sender = lambda s: True
            gc.is_inline_part = lambda part, name: False
            return gc.fetch_invoice_attachments(days_back=3)
        finally:
            for n, v in orig.items(): setattr(gc, n, v)

    def test_solo_xml_no_descarga_los_pdf(self):
        pedidos, bajados = [], []
        msg = {"payload": {"headers": [{"name": "From", "value": "p@x.com"}], "parts": [
            {"mimeType": "application/pdf", "filename": "f.pdf", "body": {"attachmentId": "A-PDF"}},
            {"mimeType": "application/octet-stream", "filename": "F.XML", "body": {"attachmentId": "A-XML"}}]}}
        class Msgs:
            def list(s, **k): pedidos.append(k); s.r = {"messages": [{"id": "M1"}]}; return s
            def get(s, **k): s.r = msg; return s
            def execute(s): return s.r
        msgs = Msgs()
        svc = types.SimpleNamespace(users=lambda: types.SimpleNamespace(messages=lambda: msgs))
        orig = {n: getattr(gc, n) for n in ("get_gmail_service", "get_attachment_data")}
        gc.get_gmail_service = lambda: svc
        gc.get_attachment_data = lambda s, m, part: bajados.append(part["filename"]) or self.XML
        try:
            r = gc.fetch_invoice_attachments(days_back=90, solo_xml=True)
            gc.fetch_invoice_attachments(days_back=90)
        finally:
            for n, f in orig.items(): setattr(gc, n, f)
        self.assertEqual(bajados[:1], ["F.XML"], "el PDF ni se descarga")
        self.assertEqual(bajados[1:], ["f.pdf", "F.XML"], "la bandeja normal no cambia")
        self.assertEqual(([i["mime_type"] for i in r], base64.b64decode(r[0]["xml_b64"])), (["application/xml"], self.XML))
        self.assertIn("filename:xml", pedidos[0]["q"])
        self.assertNotIn("filename:", pedidos[1]["q"])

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
