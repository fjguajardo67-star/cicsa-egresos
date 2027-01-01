#!/usr/bin/env node
/**
 * CICSA — pruebas de la lógica financiera del frontend.
 *
 * index.html es un archivo único sin módulos, así que estas pruebas extraen las
 * funciones REALES del <script> por nombre (brace-matching) y las evalúan en un
 * sandbox con los globals mínimos. Así siempre se prueba el código vigente, sin
 * copias que se desactualicen.
 *
 * Correr:  node tests/run_js_tests.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];

function extractFunction(name) {
  const decl = "function " + name + "(";
  // Primero la forma async: buscar solo "function nombre(" encontraría esa misma posición dentro
  // de "async function nombre(" y recortaría el async, dejando un cuerpo con await inválido.
  let i = script.indexOf("async " + decl);
  if (i === -1) i = script.indexOf(decl);
  if (i === -1) throw new Error("No encontré la función: " + name);
  const bodyStart = script.indexOf("{", i);
  let depth = 0, inStr = null, inComment = null;
  for (let j = bodyStart; j < script.length; j++) {
    const c = script[j], p = script[j - 1];
    if (inComment === "//") { if (c === "\n") inComment = null; continue; }
    if (inComment === "/*") { if (p === "*" && c === "/") inComment = null; continue; }
    if (inStr) {
      // Contar las diagonales invertidas: "\\\\" termina en una comilla NO escapada, porque la
      // barra que la precede está a su vez escapada. El chequeo simple p !== "\\" se equivocaba
      // ahí y el extractor se salía de la función (escAttrJs lo destapó).
      if (c === inStr) {
        let bs = 0, k = j - 1;
        while (k >= 0 && script[k] === "\\") { bs++; k--; }
        if (bs % 2 === 0) inStr = null;
      }
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { inStr = c; continue; }
    if (c === "/" && script[j + 1] === "/") { inComment = "//"; continue; }
    if (c === "/" && script[j + 1] === "*") { inComment = "/*"; continue; }
    // Literales de expresión regular. Sin esto, el /'/g de .replace(/'/g,"…") se leía como el
    // inicio de una cadena y el extractor se iba hasta el final del archivo. Para distinguir la
    // regex de una división se mira el carácter significativo anterior: después de ( , = : [ ! & |
    // ? { } ; o return, un / solo puede empezar una regex.
    if (c === "/") {
      let k = j - 1;
      while (k >= 0 && /\s/.test(script[k])) k--;
      const anterior = k >= 0 ? script[k] : "(";
      if ("(,=:[!&|?{};+-*%~^".includes(anterior) || /\breturn$/.test(script.slice(Math.max(0, k - 6), k + 1))) {
        let m = j + 1, enClase = false;
        for (; m < script.length; m++) {
          const d = script[m];
          if (d === "\\") { m++; continue; }        // \/ y \] no cuentan
          if (d === "[") enClase = true;
          else if (d === "]") enClase = false;
          else if (d === "/" && !enClase) break;
          else if (d === "\n") break;               // una regex no cruza renglones: era división
        }
        j = m;
        continue;
      }
    }
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return script.slice(i, j + 1); }
  }
  throw new Error("Llaves desbalanceadas en: " + name);
}

// Constantes de nivel superior que las funciones extraídas necesitan (CATS es la lista de
// categorías de fábrica sobre la que trabaja catsActuales).
function extractConst(name) {
  // Arrays (pueden abarcar varias lineas) y escalares (const X = 50;). Se EXTRAEN, nunca se
  // copian: una copia se queda vieja y la prueba acaba comparando el valor contra si mismo.
  const arr = script.match(new RegExp("const\\s+" + name + "\\s*=\\s*\\[[\\s\\S]*?\\];"));
  if (arr) return arr[0];
  const esc = script.match(new RegExp("const\\s+" + name + "\\s*=\\s*[^;\\n]+;"));
  if (esc) return esc[0];
  throw new Error("No encontré la constante: " + name);
}
// Se EXTRAEN de index.html, nunca se copian aquí: una copia se queda vieja y la prueba pasa
// comparando el valor contra sí misma. Pasó con CORTES_VERSIONES_OK — index.html decía [1,2],
// el harness también, y el archivo v3 que la app de cortes exporta hoy se rechazaba sin que
// ninguna prueba lo notara.
const CONSTS = ["RITMO_VENTANA_SEMANAS", "ARCHIVO_VERSION", "ARCHIVO_PREFIJO", "ARCHIVO_VENTANA_MESES", "STORAGE_BUCKET", "LIBERADOS_VERSION", "VENTANA_TRAER_DIAS", "CATS", "_FALLOS_MAX", "ADMIN_UID", "FIRESTORE_TOPE_DOC", "_COBERTURA_MAX_DIAS", "VIGENCIA_DIAS", "RFC_PROPIO_KEY", "SEMANAS_POR_PERIODICIDAD", "SUGERENCIA_PERIODICIDAD", "BUSCA_VACIAS", "SEMANAS_PRESUP_ATRAS", "PRESUP_MAX_DIAS", "_ISO_DIA"];
const CONSTS_OBJ = ["ORIGEN_ETIQUETA", "PERMISOS_DETALLE", "FORMA_PAGO_SAT", "FORMA_PAGO_SAT_NOMBRE", "ICONO_CATEGORIA", "TIPO_CFDI_NOMBRE", "TIPO_CFDI_PALABRAS", "BUSCA_SINONIMOS"];
const CONSTS_ARR = ["_TIPOS_MOV", "COLS_DETALLE_GASTOS", "MEDIDAS_PURAS", "MARCA_DESCARTE", "CORTES_VERSIONES_OK", "MARCA_PERIODO"];


const FUNCS = [
  "normalizarParaComparar", "posibleMismoIngrediente", "esGastoEfectivo",
  "montoEfectivoGasto", "difImporteCaja", "_yaVinculadoAOtroFolio",
  "permisosDetalle", "claveFormaPago", "filtrarGastosPanel", "totalesPorFormaPago", "folioDuplicado",
  "filasDetalleGastos", "gastosRepetidosPorId",
  "mapaUuidAFolio", "_folioIdentidad", "facturaEnteraYSusPartes",
  "comprobantesDistintos", "tieneDocumento", "_pareceUuidCfdi", "_uuidDeGasto",
  "basePresupuestoPeriodo",
  "vigenciaPrecio", "aplicarPrecioDeFactura", "puedeValidarse", "motivoNoValidable",
  "cfdisDescartados", "resumenDescarte", "sinMarcaDescarte", "cfdiIncompleto",
  "_b64ABytes", "_liberarAdjunto", "_gmailHuella", "_encolarMiniatura",
  "fbAuthHeader", "rfcPropio", "guardarRfcPropio",
  "coberturaCfdis", "_pareceUuid", "claseGastoSinRespaldo", "gastosSinRespaldo", "resumenSinRespaldo", "gastosConImporteDeFacturaPropia",
  "motivoNoEsGasto", "deducirRfcPropio", "rfcPropioEfectivo", "fechaBalanceCfdi",
  "ritmoSemanal", "semanasRestantes",
  "_montoMovimiento", "movimientosDelMes", "resumenArchivo", "construirArchivoMes",
  "verificarArchivo", "mesesArchivables", "estadoLiberacion",
  "listarArchivos", "_archivosPreguntandoMesAMes", "_urlArchivo",
  "leerArchivoMes", "revisarArchivoMes",
  "registroLiberacion", "quitarMesDelDocumento", "previaLiberacion", "liberarMes",
  "respaldoAntesDeLiberar", "confirmarLiberar",
  "mesesDelRango", "unirConArchivo", "archivoValido", "coberturaArchivo", "cfdiMovidoDePeriodo", "movimientosDePeriodo",
  "puedeMoverPeriodo", "aplicarFechaBalance", "quitarFechaBalance", "facturasFueraDelPeriodo",
  "validarArchivoCortes", "avisosControlCortes", "proveedorDeEgresoCorte", "canonizarProveedor",
  "parsearFaltantesCsv", "_esPalabraCompleta", "riesgoAlias", "candidatosAlias",
  "planAlias", "resumenPlanAlias", "conSinonimoAgregado", "productoDesdeFaltante",
  "pareceMedidaNoIngrediente", "_sepNombres",
  "formaPagoLabel", "formaPagoDesdeCfdi", "refrescarCfdiPendientes", "partidasExpandidas", "renglonesAuditoria", "contenidoTotalGramos",
  "precioPorUnidadBase", "diaSemanaLabel", "fechaLocalStr", "todayStr", "diasRestantes",
  "allGastosAllWeeks", "_cortesCrudos", "esCorteContable", "todosLosCortes", "todosLosCortesNoContables", "todosLosRetiros", "todasLasAportaciones",
  "findDuplicate", "calcularSaldoAntesDe", "calcularSaldoCajaPeriodo",
  "conciliarSAT", "dedupeProductos", "rangoSemanaLabel", "aliasSospechosos",
  "fmt", "duplicadosSospechosos", "separarNombresMenu", "construirMapaPreciosMenu", "migrarCategorias", "consolidarFacturaDividida",
  "variantesLlaveMenu", "llavesMenuDeFila",
  "_desescaparXml", "unidadDesdeClaveSAT", "_cfdiConceptos", "_cfdiNomina", "corridasDeNomina", "corridaNominaRegistrada", "preciosDesdeCfdis", "resolverPreciosCatalogo",
  "planIdentificacion", "_identSugerida", "_indiceNombresCatalogo", "decidirDestinoIdent",
  "resumenGmail", "_firmaEstado", "textoSync", "avisoGastoFueraDeVista", "resolverPeriodoSP",
  "cortesManualesSospechosos", "egresosExcluidos", "folioDeIgnorado", "_unirIgnorados",
  "puedeEntrar", "_bytesUtf8", "medirEstado", "contarMovimientos", "hayQueSubir",
  "datosDeCaptura",
  "todosLosCortesNoContables",
  "registrarFallo", "resumenFallos", "pistaFallo", "_anotarFallo", "fbUpdateDoc", "fbDeleteDoc",
  "origenDeMovimiento", "etiquetaOrigen", "desglosarPorOrigen", "construirImportacionCortes",
  "gastosConFechaDudosa", "_fechaCorreoISO", "gastosQueSonComplemento", "bloqueoComplementoPago", "gastosConImporteDistinto",
  "_dupFolioCanon", "_dupFoliosEquivalentes", "_folioDeCfdi", "_dupNormProv", "_dupProvParecidos", "_indiceCfdis", "cfdiDelGasto", "fechasDelXmlPorAplicar", "aplicarFechaDelXml", "regresarFechaAntesDelXml", "aplicarFechasDelXmlEnEstado",
  "clasificarDiferenciaSAT", "folioCapturableCfdi",
  "_unionPorId", "mergeEstados", "_xmlTags", "_xmlAt", "_cfdiAttr", "parseCFDIXML",
  "cfdiMes", "filtrarCfdisPorRango", "agruparCfdisPorMes",
  "_zipEntradas", "_satXmlsDeZip", "reporteLecturaSat", "mesDominante",
  "opcionesCategoria",
  "periodicidadCat", "esCatSemanal", "convertirPresupuesto", "rangoCalendario", "gastoCatEnRango", "sugerenciasPeriodicidad",
  "semanaCalendario", "_lunesDe", "_diasEntre", "fechaPresupuestal", "semanasGuardadasPresup", "asignarSemanaPresupuesto", "facturasJuntas",
  "categoriaNominaFiscal", "_cfdisDeNomina", "recibosDeNominaCapturados", "recibosNominaSinCapturar", "gastoDeReciboNomina",
  "nombreMes", "_cfdiPago", "_normBusca", "montoCfdi", "nombreEnCfdi", "_llaveCfdi", "ligarCfdisConGastos", "_variantesBusca", "_numBusca", "buscarCfdis", "gastosDeDoctoPagado", "estadoCfdiEnGastos", "_claveProveedor", "proveedorOficial", "inicioBusquedaGmail", "xmlDelCorreo", "guardarCfdiDelCorreo",
  "_cfdiTipoDesdeTexto", "filtrarCfdisConciliables", "autodetectarRfcPropio",
  "rfcPropio", "guardarRfcPropio",
  "_gmailHuella", "filterGmailDuplicates",
  "catsActuales", "_catsEditable", "_catExiste", "renombrarCategoriaEnEstado",
  "factorPresupuestoPeriodo", "presupCatPeriodo",
  "fechaCorteDatos", "filtrarPorCorte", "contarAntesDelCorte",
  "divididasDescuadradas", "prorratearPartidas",
  "canonizarCategoria", "canonizarProveedor", "_categoriasEnUso", "variantesDeCategoria",
  "_normCat", "_limpiarNombreCat",
  "balanceOperativo", "ingresosDetalle",
  "fetchStorage", "esImagenRespaldo",
  "gastosFiltradosReporte", "diaTransferenciaValido", "conFechaAuditoria", "planFechasAuditoria",
  "resumenEstado", "_estadoValido", "podarRespaldos",
  "esc", "escAttrJs",
  "_esFechaISO", "_esNum", "validarArchivoCortes", "avisosControlCortes",
  "foliosCorteImportados", "foliosEgresoImportados", "foliosCorteIgnorados", "foliosAportacionImportadas", "clasificacionInicialEgreso",
  "_sumarDiaISO", "manifiestoDeImportacion", "_claveManifiesto", "agregarManifiesto", "_unirManifiestos",
  "coberturaDePeriodos", "validarCadenaPeriodos", "rupturasDeCadena",
  "totalesDeclarados", "estadoConciliacionCaja",
  "_pareceFolioFactura", "gastoMismoImporte",
  "findDuplicate",
  "totalesPorCatPeriodo", "gastosDelPeriodoSP", "getPeriodoSP", "getPeriodoSPRaw", "getActiveWeek",
];

const sandbox = {
  state: { weeks: [], activeWeek: null, budget: {} }, console,
  _gmailRevisados: null,
  // _b64ABytes decodifica base64: en el navegador atob es global, en un contexto de vm no.
  atob, Uint8Array,
  // El lector del ZIP del SAT decodifica los nombres y los XML: en el navegador es global.
  TextDecoder,
  // La cola de miniaturas vive en una variable de modulo; el sandbox se la presta.
  _colaMiniaturas: Promise.resolve(),
  // Los reintentos de fbAuthHeader esperan entre intento e intento.
  setTimeout,
  // Stubs para consolidarFacturaDividida (efectos de UI/persistencia fuera de alcance del test).
  confirm: () => true, prompt: () => null, alert: () => {}, save: () => {}, marcarBorrado: () => {},
  // Los respaldos hablan con Firestore; aqui se espian. Lo que se prueba es la COMPROBACION que
  // hace respaldoAntesDeLiberar encima de ellos, no la plomeria, que ya tiene sus pruebas.
  guardarRespaldo: async () => ({}), leerRespaldo: async () => null,
  renderRevisionDuplicados: () => {},
  // Los campos del formulario de Auditoría se simulan con un mapa: null cuando el id no está,
  // igual que un DOM donde ese elemento no existe.
  __dom: {},
  document: { getElementById: (id) => (id in sandbox.__dom ? { value: sandbox.__dom[id] } : null) },
  localStorage: (() => { const m = {}; return { getItem: k => (k in m ? m[k] : null),
    setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; })(),
  // fetchStorage habla con Firebase Storage: se le pone una sesión y un fetch de mentira.
  auth: { currentUser: { getIdToken: async () => "TOKEN" } },
  FB_BASE: "https://firestore/x", FB_KEY: "K",
  fbSet: async () => {},
  // fbDeleteDoc ya NO se stubea: se extrae la real desde index.html (esta en FUNCS). El stub
  // le ganaba a la declaracion y devolvia undefined, con lo que la prueba del 403 no probaba nada.
  // Con el fetch stubeado (ok:true) la real es igual de inofensiva para el resto de pruebas.
  fetch: async () => ({ ok: true, status: 200 }),
};
vm.createContext(sandbox);
// listarArchivos lee y escribe estas tres variables de módulo. En index.html son `let`; aquí se
// declaran como `var` para poder inspeccionarlas desde las pruebas sin runInContext por cada una.
vm.runInContext("var _archivosEnStorage = null, _archivosError = '', _archivosParciales = '';", sandbox);
// leerArchivoMes cachea por mes; en index.html es un `const` de modulo.
vm.runInContext("var _archivoCache = {};", sandbox);
for (const c of CONSTS) vm.runInContext(extractConst(c), sandbox);
// Constantes objeto (const X = { ... };) — mismo principio: se extraen, no se copian.
for (const c of (typeof CONSTS_ARR !== "undefined" ? CONSTS_ARR : [])) {
  vm.runInContext(extractConst(c), sandbox);
  sandbox[c] = vm.runInContext(c, sandbox);
}
for (const c of CONSTS_OBJ) {
  const m = script.match(new RegExp("const\\s+" + c + "\\s*=\\s*\\{[\\s\\S]*?\\};"));
  if (!m) throw new Error("No encontré la constante objeto: " + c);
  vm.runInContext(m[0], sandbox);
}
vm.runInContext("const TOL_DIVIDIDA = 0.05;", sandbox);
vm.runInContext('const CORTES_STORAGE_PREFIJO = "cortes";', sandbox);
vm.runInContext("let _storageAuthScheme = null;", sandbox);   // memo del esquema que funcionó
vm.runInContext('const CAT_SIN = "__SIN__";', sandbox);       // centinela de "sin categoría"
vm.runInContext('const RESPALDO_PREFIJO = "respaldo-"; const RESPALDOS_A_CONSERVAR = 30;', sandbox);
vm.runInContext('const RESPALDOS_COL = "respaldos"; const RESPALDO_INDICE = "_indice";', sandbox);
vm.runInContext('var currentRole = "admin";', sandbox);   // var: reasignable desde las pruebas
vm.runInContext('var currentNombre = "Prueba", currentUser = { email: "p@x" };', sandbox);
for (const f of FUNCS) vm.runInContext(extractFunction(f), sandbox);
const S = sandbox;

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok - " + name); }
  catch (e) { fail++; console.error("  FAIL - " + name + "\n        " + e.message); }
}
const close = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `esperaba ${b}, salió ${a}`);
// t() es síncrona: si fn devuelve una promesa rechazada, el try/catch no la ve y la corrida se
// cae con un stack en vez de contar un FAIL. Las pruebas asíncronas usan tAsync.
async function tAsync(name, fn) {
  try { await fn(); pass++; console.log("  ok - " + name); }
  catch (e) { fail++; console.error("  FAIL - " + name + "\n        " + e.message); }
}
// El archivo corre de arriba a abajo de forma SINCRONA. Llamar a tAsync directamente devuelve una
// promesa que nadie espera: las pruebas se entremezclan, comparten estado y el resumen se imprime
// antes de que terminen. Se encolan y se corren en fila al final.
const _colaAsync = [];
function tAsyncQ(name, fn) { _colaAsync.push([name, fn]); }

console.log("\n== precioPorUnidadBase / contenidoTotalGramos ==");
t("kg con merma: Rollo de Res $92.90, 1kg, 30% → $132.71/kg", () => {
  const r = S.precioPorUnidadBase({ unidad_base: "kg", unidad_factura: "kg", precio_actual: 92.90, contenido_cantidad: 1, contenido_unidad: "kg", merma_pct: 30 });
  assert.ok(r.ok); close(r.precio, 132.71); assert.equal(r.unidadBase, "kg");
});
t("lt por contenido: Aceite $734.51, 16 lt → $45.91/lt", () => {
  const r = S.precioPorUnidadBase({ unidad_base: "lt", unidad_factura: "pz", precio_actual: 734.51, contenido_cantidad: 16, contenido_unidad: "lt" });
  assert.ok(r.ok); close(r.precio, 45.91);
});
t("lt por piezas×peso (dato legado): 16 × 1000ml → $45.91/lt", () => {
  const r = S.precioPorUnidadBase({ unidad_base: "lt", unidad_factura: "pz", precio_actual: 734.51, piezas_por_presentacion: 16, peso_pieza_valor: 1000, peso_pieza_unidad: "ml" });
  assert.ok(r.ok); close(r.precio, 45.91);
});
t("pz: Catsup $100.90, 204 piezas → $0.49/pz (no exige peso)", () => {
  const r = S.precioPorUnidadBase({ unidad_base: "pz", unidad_factura: "pz", precio_actual: 100.90, piezas_por_presentacion: 204 });
  assert.ok(r.ok); close(r.precio, 0.49); assert.equal(r.unidadBase, "pz");
});
t("pz: Bimbollos $142.20, 18 piezas → $7.90/pz", () => {
  const r = S.precioPorUnidadBase({ unidad_base: "pz", unidad_factura: "pz", precio_actual: 142.20, piezas_por_presentacion: 18 });
  assert.ok(r.ok); close(r.precio, 7.90);
});
t("pz sin piezas pero factura=base → asume 1 pieza", () => {
  const r = S.precioPorUnidadBase({ unidad_base: "pz", unidad_factura: "pz", precio_actual: 50 });
  assert.ok(r.ok); close(r.precio, 50);
});
t("porción: Papa $200, 2.4kg, porción 120g, 5% merma → $10.53", () => {
  const r = S.precioPorUnidadBase({ unidad_base: "porcion", unidad_factura: "pz", precio_actual: 200, contenido_cantidad: 2.4, contenido_unidad: "kg", porcion_valor: 120, porcion_unidad: "g", merma_pct: 5 });
  assert.ok(r.ok); close(r.precio, 10.53);
});
t("la merma SUBE el precio (nunca lo baja)", () => {
  const sin = S.precioPorUnidadBase({ unidad_base: "kg", unidad_factura: "kg", precio_actual: 100, contenido_cantidad: 1, contenido_unidad: "kg" });
  const con = S.precioPorUnidadBase({ unidad_base: "kg", unidad_factura: "kg", precio_actual: 100, contenido_cantidad: 1, contenido_unidad: "kg", merma_pct: 20 });
  assert.ok(con.precio > sin.precio);
});
t("sin precio → excluido, no inventa número", () => {
  assert.equal(S.precioPorUnidadBase({ unidad_base: "kg", contenido_cantidad: 1, contenido_unidad: "kg" }).ok, false);
});
t("merma 100% → excluido", () => {
  assert.equal(S.precioPorUnidadBase({ unidad_base: "kg", unidad_factura: "kg", precio_actual: 100, contenido_cantidad: 1, contenido_unidad: "kg", merma_pct: 100 }).ok, false);
});
t("contenidoTotalGramos: 2.9 kg → 2900 g; misma unidad kg→1000; sin datos → null", () => {
  assert.equal(S.contenidoTotalGramos({ contenido_cantidad: 2.9, contenido_unidad: "kg" }), 2900);
  assert.equal(S.contenidoTotalGramos({ unidad_factura: "kg", unidad_base: "kg" }), 1000);
  assert.equal(S.contenidoTotalGramos({}), null);
});

console.log("\n== clasificación de gastos ==");
t("esGastoEfectivo: efectivo/caja_cortes/formaPagoFinal sí; transferencia no", () => {
  assert.ok(S.esGastoEfectivo({ formaPago: "efectivo" }));
  assert.ok(S.esGastoEfectivo({ formaPago: "caja_cortes" }));
  assert.ok(S.esGastoEfectivo({ formaPago: "credito", formaPagoFinal: "efectivo" }));
  assert.ok(!S.esGastoEfectivo({ formaPago: "transferencia" }));
});
t("formaPagoLabel cubre todas las formas", () => {
  assert.equal(S.formaPagoLabel({ _dividida: true }), "🔀 Dividida");
  assert.ok(S.formaPagoLabel({ formaPago: "efectivo" }).includes("Efectivo"));
  assert.ok(S.formaPagoLabel({ formaPago: "transferencia" }).includes("Transferencia"));
  assert.ok(S.formaPagoLabel({ formaPago: "credito" }).includes("Crédito"));
  assert.ok(S.formaPagoLabel({ formaPago: "debito" }).includes("Débito"));
  assert.equal(S.formaPagoLabel({}), "—");
});
t("del CFDI se toman SOLO efectivo (01), transferencia (03) y débito (28)", () => {
  // Pedido: «únicamente contado o efectivo, tarjeta de débito y transferencia».
  assert.equal(S.formaPagoDesdeCfdi({ formaPago:"01", metodoPago:"PUE" }).valor, "efectivo");
  assert.equal(S.formaPagoDesdeCfdi({ formaPago:"03", metodoPago:"PUE" }).valor, "transferencia");
  assert.equal(S.formaPagoDesdeCfdi({ formaPago:"28", metodoPago:"PUE" }).valor, "debito");
  assert.ok(/Tomada del CFDI: 03 · Transferencia/.test(S.formaPagoDesdeCfdi({ formaPago:"03" }).aviso), "dice de dónde salió");
});
t("lo demás no se adivina: se dice lo que trae el CFDI y se deja elegir", () => {
  const ppd = S.formaPagoDesdeCfdi({ formaPago:"99", metodoPago:"ppd" });
  assert.equal(ppd.valor, "", "PPD es a crédito o en parcialidades: no se elige solo");
  assert.ok(/PPD/.test(ppd.aviso) && /crédito/.test(ppd.aviso));
  assert.equal(S.formaPagoDesdeCfdi({ formaPago:"03", metodoPago:"PPD" }).valor, "", "con PPD manda el método, no la forma");
  const tc = S.formaPagoDesdeCfdi({ formaPago:"04", metodoPago:"PUE" });
  assert.equal(tc.valor, "", "tarjeta de CRÉDITO no es el «Crédito» de la app (deuda con el proveedor)");
  assert.ok(/04 · Tarjeta de crédito/.test(tc.aviso));
  assert.ok(/código del SAT/.test(S.formaPagoDesdeCfdi({ formaPago:"31" }).aviso), "un código raro se enseña tal cual");
});
t("sin forma ni método de pago no hay aviso", () => {
  assert.deepEqual(S.formaPagoDesdeCfdi(null), { valor:"", aviso:"" });
  assert.deepEqual(S.formaPagoDesdeCfdi({ fecha:"2026-11-02", formaPago:"", metodoPago:"" }), { valor:"", aviso:"" });
});
t("una factura descargada de Gmail antes de leer la forma de pago lo dice, en vez de callar", () => {
  // La lista pendiente se guarda en el navegador: lo que se bajó antes no trae las claves.
  const r = S.formaPagoDesdeCfdi({ fecha:"2026-10-31", total:27120.02, folio:"X1" });
  assert.equal(r.valor, "", "no se adivina");
  assert.match(r.aviso, /antes de que la app leyera la forma de pago[\s\S]*Revisar Gmail/);
});
t("revisar Gmail otra vez refresca el CFDI de lo pendiente y conserva lo demás", () => {
  const viejo = { filename:"a.pdf", data_b64:"AAA", _visto:true, cfdi:{ fecha:"2026-10-31" } };
  const otro  = { filename:"b.pdf", cfdi:{ fecha:"2026-10-30" } };
  const n = S.refrescarCfdiPendientes([viejo, otro], [
    { filename:"a.pdf", data_b64:"BBB", cfdi:{ fecha:"2026-10-31", formaPago:"03", metodoPago:"PUE" } },
    { filename:"b.pdf", cfdi:null } ]);
  assert.equal(n, 1);
  assert.equal(viejo.cfdi.formaPago, "03");
  assert.equal(viejo.data_b64, "AAA", "el archivo y el estado locales no se tocan");
  assert.equal(viejo._visto, true);
  assert.equal(otro.cfdi.fecha, "2026-10-30", "sin CFDI en la respuesta, se queda el que había");
  assert.ok(/refrescarCfdiPendientes\(previos, data\.items\|\|\[\]\)/.test(_cuerpoDe("fetchGmail")), "fetchGmail lo usa");
});
t("Gmail aplica la forma de pago del CFDI, y el formulario borra el aviso al limpiarse", () => {
  assert.ok(/_cfdiGmail = item\.cfdi \|\| null;[\s\S]{0,1500}aplicarFormaPagoDeCfdi\(_cfdiGmail\);/.test(html),
    "la factura del correo trae el dato: hay que usarlo");
  assert.equal((html.match(/aplicarFormaPagoDeCfdi\(null\);/g) || []).length, 3,
    "al limpiar (2 veces) y con un archivo suelto: el aviso de la factura anterior no se queda");
  const c = _cuerpoDe("aplicarFormaPagoDeCfdi");
  assert.ok(/nota\.textContent = r\.aviso/.test(c) && !/innerHTML/.test(c), "el aviso es texto: trae datos del XML");
});
t("cada factura de Gmail arranca la forma de pago de cero: no hereda la de la anterior", () => {
  // Ahora que se precarga del CFDI, la de una factura no puede quedarse puesta en la siguiente.
  // Lo garantiza limpiarCaptura, que Gmail llama antes de aplicar el CFDI del correo.
  const g = _cuerpoDe("gmailProcessItem"), l = _cuerpoDe("limpiarCaptura");
  const limpia = g.indexOf("limpiarCaptura()"), aplica = g.indexOf("aplicarFormaPagoDeCfdi(_cfdiGmail)");
  assert.ok(limpia > -1 && aplica > limpia, "se limpia ANTES de aplicar la del CFDI");
  assert.ok(/getElementById\("fFormaPago"\)\.selectedIndex=0;\s*aplicarFormaPagoDeCfdi\(null\);/.test(l),
    "y limpiar regresa el selector al inicio y borra el aviso");
});
t("la tarjeta de débito NO es efectivo: no sale de la caja, sale del banco", () => {
  // Es lo unico que podia descuadrar la conciliacion de Caja contra el conteo fisico.
  assert.ok(!S.esGastoEfectivo({ formaPago: "debito" }));
  assert.ok(!S.esGastoEfectivo({ formaPago: "credito", formaPagoFinal: "debito" }));
  assert.equal(S.claveFormaPago({ formaPago: "debito" }), "debito");
});
t("la tarjeta de débito se totaliza y se filtra aparte", () => {
  const gs = [
    { id: "a", importe: 100, formaPago: "debito" },
    { id: "b", importe: 200, formaPago: "efectivo" },
    { id: "c", importe: 300, formaPago: "transferencia" },
  ];
  const tot = S.totalesPorFormaPago(gs);
  close(tot.debito, 100, 0.01);
  close(tot.efectivo, 200, 0.01);
  close(tot.transferencia, 300, 0.01);
  close(tot.total, 600, 0.01);
  assert.deepEqual(S.filtrarGastosPanel(gs, { formaPago: "debito" }).map(g => g.id), ["a"]);
});
t("una forma de pago nueva se ofrece en TODOS los selectores, no solo en captura", () => {
  // Un selector que no ofrece el valor que el gasto trae no sale vacio: el navegador enseña la
  // PRIMERA opcion como elegida. En los dos selectores editables —Pagos y Reporte— eso pinta un
  // gasto con debito como «Efectivo Caja» y basta tocar el renglon para pisarlo de verdad.
  // Cada cierre se empareja con el <select MÁS CERCANO que lo precede. Buscar de apertura a
  // cierre no sirve: index.html menciona "<select>" dentro de un comentario y el bloque se come
  // 46 KB hasta el siguiente cierre, con lo que la prueba pasaria por la razon equivocada.
  const selects = [];
  for (const cierre of [...html.matchAll(/<\/select>/g)]) {
    const apertura = html.lastIndexOf("<select", cierre.index);
    if (apertura >= 0) selects.push(html.slice(apertura, cierre.index));
  }
  const dePago = selects.filter(s => s.includes('value="transferencia"'));
  assert.equal(dePago.length, 6, `cambió el número de selectores de forma de pago: hay ${dePago.length}, no 6`);
  const sinDebito = dePago.filter(s => !s.includes('value="debito"'));
  assert.deepEqual(sinDebito.map(s => (s.match(/id="([^"]+)"/) || [, "(en plantilla JS)"])[1]), [],
    "estos selectores no ofrecen la forma de pago nueva");
  // El desglose bajo la tabla de Gastos lista las formas a mano: si falta, su total no se enseña.
  assert.ok(/partes\s*=\s*\[[^\]]*"debito"/.test(html), "el desglose de Gastos no suma la débito");
  assert.ok(/FORMA_PAGO_ETIQUETA[\s\S]*?debito:\s*"[^"]*Débito/.test(html),
    "sin etiqueta, el desglose enseña la llave cruda «debito»");
});
t("partidasExpandidas: divide la dividida, conserva el total, ignora partidas ≤ 0", () => {
  const gastos = [
    { id: "a", importe: 100, categoria: "X" },
    { id: "b", importe: 300, categoria: "Mixta", _dividida: true, _partidas: [
      { categoria: "Cárnicos", importe: 200 }, { categoria: "Hielo", importe: 100 }, { categoria: "Nada", importe: 0 },
    ]},
  ];
  const out = S.partidasExpandidas(gastos);
  assert.equal(out.length, 3);
  close(out.reduce((s, g) => s + g.importe, 0), 400);
  assert.deepEqual(out.filter(g => g.categoria === "Cárnicos").length, 1);
  assert.ok(!out.some(g => g.categoria === "(sin desglosar)"), "si el desglose cuadra, no se inventa resto");
});
console.log("\n== Auditoría filtrada por categoría: se mide la PARTE, no la factura ==");
// Caso real: con «Tortilla» la factura ICAJG477369 de Walmart entraba con sus $17,153.00
// completos, cuando su tortilla eran $637.95. El total por proveedor salía siendo su gasto entero.
const _walmart = { id:"w", proveedor:"NUEVA WALMART", fecha:"2026-10-13", factura:"ICAJG477369",
  importe:17153, montoCaja:17153, formaPago:"efectivo", categoria:"Dividida", _dividida:true, _partidas:[
    { categoria:"Abarrotes / Secos", importe:8960.95 }, { categoria:"Lácteos / Cremería", importe:2518 },
    { categoria:"JUGOS", importe:2500.03 }, { categoria:"Artículos de limpieza", importe:1319.99 },
    { categoria:"Congelados", importe:831.02 }, { categoria:"Tortilla", importe:637.95 },
    { categoria:"Frutas y Verduras", importe:385.06 } ] };
const _tortillero = { id:"s", proveedor:"SERGIO CUADROS GARCIA", fecha:"2026-10-08", importe:22875,
  formaPago:"transferencia", categoria:"Tortilla" };
t("con filtro, una factura dividida aporta solo su partida de esa categoría", () => {
  const r = S.renglonesAuditoria([_walmart, _tortillero], "Tortilla");
  assert.equal(r.length, 2);
  const w = r.find(x => x.id === "w");
  close(w.importe, 637.95, 0.001);
  assert.equal(w.categoria, "Tortilla");
  close(w._facturaTotal, 17153, 0.001, "se conserva de qué factura es parte");
  close(r.reduce((s, x) => s + x.importe, 0), 23512.95, 0.001, "no 40,028");
});
t("la rebanada ya no es una dividida: no se reabre ni dice «Dividida» ni inventa descuadre de caja", () => {
  const [w] = S.renglonesAuditoria([_walmart], "Tortilla");
  assert.ok(!w._dividida && !w._partidas, "si conservara las marcas, partidasExpandidas la reabriría entera");
  assert.equal(S.partidasExpandidas([w]).length, 1);
  close(S.partidasExpandidas([w])[0].importe, 637.95, 0.001);
  assert.ok(!S.formaPagoLabel(w).includes("Dividida"), "debe decir cómo se pagó");
  assert.equal(S.difImporteCaja(w), 0, "el efectivo de la factura entera no se compara contra la rebanada");
});
t("sin filtro de categoría no cambia nada: la factura completa es el renglón", () => {
  const gs = [_walmart, _tortillero];
  assert.equal(S.renglonesAuditoria(gs, ""), gs);
});
t("una factura que repite categoría en dos partidas es UNA factura", () => {
  const g = { id:"d", importe:300, _dividida:true, _partidas:[
    { categoria:"Tortilla", importe:1.1 }, { categoria:"Gas", importe:296.7 }, { categoria:"Tortilla", importe:2.2 } ] };
  const r = S.renglonesAuditoria([g], "Tortilla");
  assert.equal(r.length, 1, "«N facturas» no se infla");
  // 1.1 + 2.2 da 3.3000000000000003 en binario: el renglón enseña 3.3.
  assert.equal(r[0].importe, 3.3, "y la suma va al centavo, sin arrastre binario");
});
t("el filtro «(sin categoría)» toma solo las partidas que se quedaron sin una", () => {
  const g = { id:"d", importe:300, _dividida:true, _partidas:[{ categoria:"", importe:120 }, { categoria:"Gas", importe:180 }] };
  const r = S.renglonesAuditoria([g, { id:"x", importe:50, categoria:"" }], S.CAT_SIN || "__SIN__");
  close(r.reduce((s, x) => s + x.importe, 0), 170, 0.001);
});
t("la pantalla, el PDF y el Excel de Auditoría miden con la MISMA base", () => {
  // Los tres tenían su propia copia del cálculo y los tres sumaban la factura entera. Si solo se
  // arreglara la pantalla, el PDF exportado diría otro número que lo que se acaba de ver.
  for (const fn of ["renderReportes", "exportarReportePDF", "exportarReporteExcel"]) {
    const i = html.indexOf("function " + fn + "(");
    const cuerpo = html.slice(i, html.indexOf("\nfunction ", i + 10));
    assert.ok(/renglonesAuditoria\(gastosFiltradosReporte\(\),cat\)/.test(cuerpo), fn + " no usa la base común");
    assert.ok(/cat\?gastos[^:]*:partidasExpandidas\(gastos\)/.test(cuerpo), fn + " vuelve a expandir las rebanadas");
    // Un archivo filtrado que no lo dice se lee después como el gasto total del periodo.
    if (fn !== "renderReportes") assert.ok(/Solo categoría/.test(cuerpo), fn + " no dice que está filtrado");
  }
});

t("una factura dividida a la que le falta desglose NO pierde ese dinero", () => {
  // Caso real: el balance daba $2,292,182.34 por categoría contra $2,292,580.69 de salidas.
  // El desglose por proveedor cuadraba, el de categorías no, y el hueco no aparecía en ningún lado.
  const out = S.partidasExpandidas([
    { id: "b", importe: 1000, categoria: "Mixta", _dividida: true, _partidas: [
      { categoria: "Cárnicos", importe: 600 }, { categoria: "Hielo", importe: 1.65 },
    ]},
  ]);
  close(out.reduce((s, g) => s + g.importe, 0), 1000, 0.001);
  const resto = out.find(g => g.categoria === "(sin desglosar)");
  assert.ok(resto, "el resto se muestra, no se esfuma");
  close(resto.importe, 398.35);
});
t("si las partidas suman de MÁS, el sobrante sale negativo en vez de taparse", () => {
  const out = S.partidasExpandidas([
    { id: "c", importe: 100, categoria: "M", _dividida: true, _partidas: [
      { categoria: "A", importe: 80 }, { categoria: "B", importe: 50 },
    ]},
  ]);
  const resto = out.find(g => g.categoria === "(sin desglosar)");
  assert.ok(resto && resto.importe < 0, "un desglose inflado tiene que verse");
  close(out.reduce((s, g) => s + g.importe, 0), 100, 0.001);
});
t("diferencias de centavos por redondeo no ensucian el reporte", () => {
  const out = S.partidasExpandidas([
    { id: "d", importe: 100, categoria: "M", _dividida: true, _partidas: [
      { categoria: "A", importe: 33.33 }, { categoria: "B", importe: 33.33 }, { categoria: "C", importe: 33.34 },
    ]},
  ]);
  assert.ok(!out.some(g => g.categoria === "(sin desglosar)"), "cuadra exacto, sin fila de resto");
});

console.log("\n== saldos de Caja ==");
const semanas = [
  { id: "1", label: "s1", gastos: [{ id: "g1", importe: 100, formaPago: "efectivo", fecha: "2026-06-01" }], cortes: [{ id: "c1", monto: 500, fecha: "2026-06-02" }], retiros: [{ id: "r1", monto: 50, fecha: "2026-06-03" }] },
  { id: "2", label: "s2", gastos: [{ id: "g2", importe: 80, formaPago: "transferencia", fecha: "2026-06-08" }], cortes: [{ id: "c2", monto: 200, fecha: "2026-06-09" }], retiros: [] },
  { id: "3", label: "s3", gastos: [], cortes: [], retiros: [] },
];
t("calcularSaldoAntesDe: corte estricto por fecha (<, no ≤)", () => {
  S.state.weeks = semanas;
  close(S.calcularSaldoAntesDe("2026-06-09").saldo, 500 - 100 - 50); // corte del 09 NO entra
  close(S.calcularSaldoAntesDe("2026-06-10").saldo, 500 - 100 - 50 + 200);
});

console.log("\n== duplicados y conciliación SAT ==");
t("findDuplicate: mismo folio+proveedor; mismo prov+importe+fecha; ±3 días", () => {
  S.state.weeks = [{ id: "1", gastos: [{ id: "g", proveedor: "WALMART", factura: "F123", importe: 500, fecha: "2026-07-01" }] }];
  assert.ok(S.findDuplicate("walmart", 999, "2026-07-20", "F123"));
  assert.ok(S.findDuplicate("WALMART", 500, "2026-07-01", ""));
  assert.ok(S.findDuplicate("WALMART", 500.5, "2026-07-03", ""));
  assert.equal(S.findDuplicate("OTRO", 500, "2026-07-01", ""), null);
});
console.log("\n== dos CFDI timbrados distintos no son una recaptura ==");
// La nomina fiscal entra un PDF por empleado: mismo emisor, mismo dia, y dos empleados que ganan
// lo mismo daban "mismo proveedor, importe y fecha" — que es cierto, y no los hace un duplicado.
// Peor: la rama que salia era la que BORRA el gasto existente para reemplazarlo.

t("mismo proveedor, importe y fecha, pero folios distintos: NO es duplicado", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"g1", proveedor:"NOMINA", factura:"A-101", importe:4500, fecha:"2026-09-30" } ]}];
  assert.equal(S.findDuplicate("NOMINA", 4500, "2026-09-30", "A-102"), null,
    "dos nominas timbradas de empleados distintos que ganan lo mismo");
});
t("el mismo folio sigue siendo duplicado", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"g1", proveedor:"NOMINA", factura:"A-101", importe:4500, fecha:"2026-09-30" } ]}];
  assert.ok(S.findDuplicate("NOMINA", 4500, "2026-09-30", "A-101"), "recapturar el mismo sigue avisando");
});
t("si a uno le falta el folio, el aviso se queda: no saber no es saber que son distintos", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"g1", proveedor:"NOMINA", factura:"", importe:4500, fecha:"2026-09-30" } ]}];
  assert.ok(S.findDuplicate("NOMINA", 4500, "2026-09-30", "A-102"),
    "con un folio vacio no hay con que descartarlo, y callarse seria peor");
});
t("UUID distinto basta aunque no haya folios", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"g1", proveedor:"NOMINA", factura:"", importe:4500, fecha:"2026-09-30", cfdiUuid:"AAA-111" } ]}];
  assert.equal(S.findDuplicate("NOMINA", 4500, "2026-09-30", "", "BBB-222"), null);
  assert.ok(S.findDuplicate("NOMINA", 4500, "2026-09-30", "", "AAA-111"), "el mismo UUID si es el mismo");
});
t("el UUID gana sobre el folio cuando los dos estan", () => {
  // Dos capturas del MISMO comprobante con el folio tecleado distinto siguen siendo una sola.
  assert.equal(S.comprobantesDistintos("AAA-111", "A-101", "AAA-111", "A101"), false);
  // Y dos comprobantes distintos lo son aunque alguien les haya puesto el mismo folio a mano.
  assert.equal(S.comprobantesDistintos("AAA-111", "A-101", "BBB-222", "A-101"), true);
});
t("el folio se compara sin guiones ni mayusculas", () => {
  assert.equal(S.comprobantesDistintos("", "a-101", "", "A101"), false, "es el mismo folio escrito distinto");
  assert.equal(S.comprobantesDistintos("", "A-101", "", "A-102"), true);
});

t("tieneDocumento mira donde el documento VIVE de verdad", () => {
  // `respaldo` se pone en null al crear el gasto y no se vuelve a asignar: la subida escribe
  // `_respaldoUrl`. Preguntar por `respaldo` daba "no tiene documento" SIEMPRE, y por eso la rama
  // que reemplaza —la que borra— salia en toda captura con archivo.
  assert.equal(S.tieneDocumento({ respaldo:null }), false, "un gasto recien creado");
  assert.equal(S.tieneDocumento({ respaldo:null, _respaldoUrl:"https://storage/x" }), true, "subido a Storage");
  assert.equal(S.tieneDocumento({ respaldo:"data:image/jpeg;base64,xx" }), true, "legado dentro del documento");
  assert.equal(S.tieneDocumento({ respaldo:null, _gmailMsgId:"abc" }), true, "vino de un correo");
  assert.equal(S.tieneDocumento(null), false);
});
t("la rama que BORRA no pregunta por un campo que nunca se llena", () => {
  const b = _cuerpoDe("guardarGasto");
  assert.ok(/tieneDocumento\(_dup\.gasto\)/.test(b),
    "preguntar por _dup.gasto.respaldo daba true siempre y ofrecia reemplazar en toda captura");
  assert.ok(!/!_dup\.gasto\.respaldo/.test(b));
});
t("los dos avisos de duplicado muestran los dos folios", () => {
  // Sin verlos, dos comprobantes distintos del mismo dia y del mismo importe se leen identicos
  // en el cuadro y no hay con que decidir.
  const b = _cuerpoDe("guardarGasto");
  const avisos = b.split("DUPLICADO DETECTADO").slice(1);
  assert.equal(avisos.length, 2, "son dos ramas: reemplazar y guardar los dos");
  avisos.forEach((a,i)=>assert.ok(/_folios/.test(a.slice(0, 600)), `al aviso ${i+1} le falta el folio`));
});

t("conciliarSAT: clasifica conciliada / faltante / diferencia", () => {
  // Los CFDI llevan proveedor: emparejar por monto ahora lo EXIGE. Antes esta prueba pasaba con
  // comprobantes sin proveedor, que es justo lo que permitia casar una factura de gasolina
  // contra un gasto de pollo.
  S.state.weeks = [{ id: "1", gastos: [
    { id: "a", proveedor: "X", factura: "ABCD1234-XXXX", importe: 100, fecha: "2026-07-01" },
    { id: "b", proveedor: "Y", factura: "", importe: 200, fecha: "2026-07-05" },
  ]}];
  const r = S.conciliarSAT([
    { folio: "ABCD1234-YYYY", proveedor: "X", total: 100, fecha: "2026-07-01" },   // por folio
    { folio: "ZZZZ", proveedor: "Y", total: 200.5, fecha: "2026-07-06" },          // por monto/fecha
    { folio: "QQQQ", proveedor: "Z", total: 9999, fecha: "2026-07-01" },           // faltante
  ], "", "");
  assert.equal(r.conciliadas.length, 2);
  assert.equal(r.faltantes.length, 1);
  assert.equal(r.faltantes[0].folio, "QQQQ");
});
// ── Nómina timbrada por trabajador ─────────────────────────────────────────────
// Caso real: tres recibos de nómina capturados como gasto, con CICSA de proveedor y el UUID en el
// folio. La tarjeta «factura TUYA» los marcaba porque su neto coincidía con el de otro recibo.
const _nomCfdi = (uuid, fecha, total, nombre, rfc) => ({ uuid, folio:uuid, tipo:"N", fecha, total, proveedor:"COMEDORES INDUSTRIALES DE CUAUHTEMOC",
  rfc:"CIC190426SD4", rfcReceptor:rfc, nombreReceptor:nombre, nomina:{ percepciones: total + 300, deducciones:300, otrosPagos:0 } });
t("nómina: la categoría se encuentra con o sin acentos, y «Nómina / Personal» no es la fiscal", () => {
  assert.equal(S.categoriaNominaFiscal(["Cárnicos", "Nómina / Personal", "NOMINA FISCAL"]), "NOMINA FISCAL");
  assert.equal(S.categoriaNominaFiscal(["Nómina Fiscal"]), "Nómina Fiscal");
  assert.equal(S.categoriaNominaFiscal(["Nómina / Personal"]), "");
});
t("nómina: un gasto con el UUID de un recibo se reconoce, y el XML dice trabajador, fecha y NETO", () => {
  const cfdis = [_nomCfdi("0691E73E-3C1B-47AD-BCD6-24CFA19CF395", "2026-11-06", 2205.40, "LUIS DELGADO MARTINEZ", "DELM850102PP1"),
                 { uuid:"AAAA1111-2222-3333-4444-555566667777", tipo:"I", fecha:"2026-11-06", total:2205.40, proveedor:"OTRO", rfc:"OTR010101AAA" }];
  const g = { id:"g1", proveedor:"COMEDORES INDUSTRIALES DE CUAUHTEMOC", factura:"0691E73E-3C1B-47AD-BCD6-24CFA19CF395", fecha:"2026-10-30", importe:2205.4, categoria:"Gastos Generales" };
  const otro = { id:"g2", proveedor:"OTRO", factura:"AAAA1111-2222-3333-4444-555566667777", fecha:"2026-11-06", importe:2205.4, categoria:"Gas" };
  const r = S.recibosDeNominaCapturados([g, otro], cfdis, "Nómina Fiscal");
  assert.equal(r.length, 1, "una factura de gasto (tipo I) no es un recibo de nómina");
  assert.equal(r[0].trabajador, "LUIS DELGADO MARTINEZ");
  assert.deepEqual(r[0].cambios.proveedor, ["COMEDORES INDUSTRIALES DE CUAUHTEMOC", "LUIS DELGADO MARTINEZ"]);
  assert.deepEqual(r[0].cambios.fecha, ["2026-10-30", "2026-11-06"], "la fecha del XML manda");
  assert.equal(r[0].cambios.importe, undefined, "el neto ya era el del XML: no se toca");
  assert.deepEqual(r[0].cambios.categoria, ["Gastos Generales", "Nómina Fiscal"]);
  const bien = S.recibosDeNominaCapturados([{ ...g, proveedor:"LUIS DELGADO MARTINEZ", fecha:"2026-11-06", categoria:"Nómina Fiscal" }], cfdis, "Nómina Fiscal");
  assert.deepEqual(bien[0].cambios, {}, "ya corregido se sigue reconociendo (por el UUID) y no pide nada");
  const bruto = S.recibosDeNominaCapturados([{ ...g, importe:2505.4 }], cfdis, "");
  assert.deepEqual(bruto[0].cambios.importe, [2505.4, 2205.4], "se registra el NETO pagado (Total), no el bruto");
});
t("nómina: en la conciliación no es «factura TUYA» ni «sin comprobante»; sale en su tarjeta", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"n1", proveedor:"COMEDORES INDUSTRIALES DE CUAUHTEMOC", factura:"0691E73E-3C1B-47AD-BCD6-24CFA19CF395", importe:2205.40, fecha:"2026-11-06", categoria:"Gastos Generales" },
  ]}];
  const cfdis = [_nomCfdi("0691E73E-3C1B-47AD-BCD6-24CFA19CF395", "2026-11-06", 2205.40, "LUIS DELGADO MARTINEZ", "DELM850102PP1"),
                 _nomCfdi("C660FEBB-8BCA-4736-B4D6-B9BF0CEBCD5D", "2026-11-21", 2205.40, "OTRA PERSONA", "BAAD660818CU4")];
  const r = S.conciliarSAT(cfdis, "2026-11-01", "2026-11-30", "CIC190426SD4");
  assert.equal(r.propias.length, 0, "el neto coincide con el de otro recibo, pero es nómina, no una venta");
  assert.ok(!r.sinRespaldo.some(x => x.gasto.id === "n1"), "tiene comprobante: el suyo");
  assert.equal(r.nomina.length, 1);
  assert.equal(r.nomina[0].trabajador, "LUIS DELGADO MARTINEZ");
});
t("nómina: los recibos sin capturar excluyen los ya ligados y las fechas con corrida completa", () => {
  const cfdis = [_nomCfdi("U-1", "2026-11-06", 2205.40, "A", "AAA"), _nomCfdi("U-2", "2026-11-06", 1705.20, "B", "BBB"),
                 _nomCfdi("U-3", "2026-11-14", 2205.20, "C", "CCC"), _nomCfdi("U-4", "2026-10-31", 99, "D", "DDD"),
                 { ...(_nomCfdi("U-5", "2026-11-21", 50, "E", "EEE")), ignorado:true }];
  const gastos = [{ id:"x", proveedor:"A", factura:"U-1", importe:2205.40, fecha:"2026-11-06" },
                  { id:"c", proveedor:"NÓMINA TIMBRADA", _nominaCorrida:"2026-11-14", importe:3000, fecha:"2026-11-14" }];
  const r = S.recibosNominaSinCapturar(cfdis, gastos, "2026-11-01", "2026-11-30");
  assert.deepEqual(r.map(c => c.uuid), ["U-2"], "U-1 ya está, U-3 va en la corrida, U-4 fuera del periodo, U-5 descartado");
  const g = S.gastoDeReciboNomina(r[0], "Nómina Fiscal", "id1");
  assert.equal(g.proveedor, "B"); assert.equal(g.importe, 1705.2); assert.equal(g.fecha, "2026-11-06");
  assert.equal(g.categoria, "Nómina Fiscal"); assert.equal(g.factura, "U-2"); assert.equal(g.cfdiUuid, "U-2");
});
t("nómina: guardar un recibo ya no se bloquea como venta, y en la captura el proveedor es el trabajador", () => {
  const c = _nomCfdi("U-9", "2026-11-06", 2205.40, "LUIS DELGADO MARTINEZ", "DELM850102PP1");
  assert.equal(S.motivoNoEsGasto(c, "CIC190426SD4"), "", "la nómina la emite la empresa y SÍ es gasto");
  assert.equal(S.motivoNoEsGasto({ ...c, tipo:"I" }, "CIC190426SD4"), "propio", "una venta propia sigue bloqueada");
  assert.equal(S.datosDeCaptura(c, { proveedor:"CICSA" }).proveedor, "LUIS DELGADO MARTINEZ");
  assert.equal(S.datosDeCaptura({ ...c, tipo:"I" }, {}).proveedor, "COMEDORES INDUSTRIALES DE CUAUHTEMOC");
});
t("nómina: corregir toca el gasto REAL, guarda lo de antes y se puede deshacer; corrida y recibos no conviven", () => {
  const p = _cuerpoDe("pasarANominaFiscal");
  assert.ok(/encontrarGastoPorId\(x\.gasto\.id\)/.test(p), "allGastosAllWeeks da copias");
  assert.ok(/visibles\.has\(x\.gasto\.id\)/.test(p), "solo los del periodo que enseña la tarjeta");
  assert.ok(/if\(!g\.nominaAntes\) g\.nominaAntes = \{ proveedor:g\.proveedor, fecha:g\.fecha, importe:g\.importe, categoria:g\.categoria \}/.test(p));
  assert.ok(/currentRole!=="admin"/.test(p) && /confirm\(/.test(p));
  assert.ok(/Object\.assign\(g, g\.nominaAntes\)/.test(_cuerpoDe("deshacerNominaFiscal")));
  assert.ok(/recibosDeNominaCapturados\([\s\S]{0,80}\.filter\(x=>x\.fecha===fecha\)[\s\S]{0,80}if\(_sueltos\.length\)/.test(_cuerpoDe("registrarCorridaNomina")),
    "registrar la corrida con recibos sueltos de esa fecha contaría la nómina dos veces");
  assert.ok(/currentRole!=="admin"/.test(_cuerpoDe("registrarRecibosNomina")));
});
t("nómina en Presupuesto: la tarjeta de Nómina Fiscal avisa lo timbrado sin registrar del periodo", () => {
  // Reporte: «la nómina está timbrada pero no la muestra en Presupuesto». No entra sola: cada recibo
  // se registra. Lo que sí debe hacer la pantalla es decir cuánto falta y dejar registrarlo ahí.
  const r = _cuerpoDe("renderPresupuesto");
  assert.ok(/resolverPeriodoSP\(p, state\.weeks\)/.test(r), "el periodo en fechas, también en modo semana");
  assert.ok(/recibosNominaSinCapturar\(_cfdisStore, allGastosAllWeeks\(\), _r\.ini, _r\.fin\)/.test(r));
  assert.ok(/cat===_catNomFis && _nomPend/.test(r), "solo en la tarjeta de Nómina Fiscal");
  assert.ok(/registrarRecibosNomina\('\$\{escAttrJs\(_nomPend\.ini\)\}','\$\{escAttrJs\(_nomPend\.fin\)\}'\)/.test(r));
  assert.ok(/if\(!_cargandoCfdisPresup\)\{ _cargandoCfdisPresup = true;/.test(r), "pide los CFDI una sola vez: sin esto se repinta en bucle");
});
t("nómina timbrada: «por trabajador» cubre todo lo guardado y cada corrida tiene su botón", () => {
  const n = _cuerpoDe("renderNominaTimbrada");
  assert.ok(/recibosNominaSinCapturar\(_cfdisStore\|\|\[\], gastos, "", ""\)/.test(n), "no solo las fechas de la pantalla SAT");
  assert.ok(/recibosNominaSinCapturar\(_cfdisStore\|\|\[\], gastos, c\.fecha, c\.fecha\)/.test(n));
  assert.ok(/registrarRecibosNomina\('\$\{escAttrJs\(c\.fecha\)\}','\$\{escAttrJs\(c\.fecha\)\}'\)/.test(n));
  assert.ok(/sueltos \? [\s\S]{0,80}ya registrado[\s\S]{0,80}: `<button[^`]*registrarCorridaNomina/.test(n), "con recibos sueltos ya no se ofrece la corrida entera");
  assert.ok(/if\(ini === undefined\)\{ ini = document\.getElementById\("satFechaIni"\)/.test(_cuerpoDe("registrarRecibosNomina")));
});
t("sin comprobante: lo que el SAT cargado todavía no cubre se dice «aún no se puede verificar», no «ningún CFDI»", () => {
  // Caso real: el ZIP de noviembre llegaba al 23. Las facturas divididas del 25 al 29, y los
  // recibos de nómina del 30 de octubre, salían como «ningún CFDI la ampara».
  const cob = S.coberturaCfdis([{ fecha:"2026-11-01" }, { fecha:"2026-11-23T10:00:00" }, { fecha:"2026-10-15" }, { fecha:"" }]);
  assert.deepEqual(cob, { "2026-11":"2026-11-23", "2026-10":"2026-10-15" });
  const div = S.claseGastoSinRespaldo({ factura:"ICAJG482614", fecha:"2026-11-25", categoria:"Dividida", formaPago:"transferencia" }, cob);
  assert.equal(div.clase, "sin-descarga"); assert.equal(div.grave, false);
  assert.match(div.motivo, /llega al/);
  const oct = S.claseGastoSinRespaldo({ factura:"DA558D9F-44EC-4D9A-80BA-FCC495F4B8AE", fecha:"2026-10-30", formaPago:"transferencia" }, cob);
  assert.equal(oct.clase, "sin-descarga", "un recibo del 30 de oct con lo de octubre cargado hasta el 15");
  assert.equal(S.claseGastoSinRespaldo({ factura:"X1", fecha:"2026-09-10", formaPago:"transferencia" }, cob).clase, "sin-descarga", "un mes sin nada cargado");
  const dentro = S.claseGastoSinRespaldo({ factura:"F8549", fecha:"2026-11-10", formaPago:"transferencia" }, cob);
  assert.equal(dentro.grave, true, "dentro de lo cargado sigue siendo grave");
  const uuid = S.claseGastoSinRespaldo({ factura:"FC62C09F-8D8E-4B41-A47B-5113BEFA3D9F", fecha:"2026-11-10", formaPago:"transferencia" }, cob);
  assert.equal(uuid.grave, true); assert.match(uuid.motivo, /UUID FC62C09F… no está en los CFDI cargados/);
  assert.equal(S.claseGastoSinRespaldo({ factura:"F1", fecha:"2026-11-25", formaPago:"transferencia" }).grave, true, "sin cobertura, como antes");
  const rs = S.resumenSinRespaldo(S.gastosSinRespaldo([{ id:"a", factura:"F1", fecha:"2026-11-25", importe:10, formaPago:"transferencia" },
    { id:"b", factura:"F2", fecha:"2026-11-10", importe:5, formaPago:"transferencia" }], [], cob));
  assert.equal(rs.nGraves, 1); assert.equal(rs.nPendientes, 1); assert.equal(rs.totalPendientes, 10);
  // La conciliación de verdad, no solo el texto: un gasto del 25 con lo cargado al 23.
  S.state.weeks = [{ id:"1", gastos:[{ id:"tarde", proveedor:"P", factura:"ICAJG482614", importe:100, fecha:"2026-11-25", formaPago:"transferencia" },
                                     { id:"dentro", proveedor:"Q", factura:"F8549", importe:50, fecha:"2026-11-10", formaPago:"transferencia" }]}];
  const rc = S.conciliarSAT([{ folio:"U1", uuid:"U1", tipo:"I", proveedor:"Z", rfc:"ZZZ010101AAA", total:9, fecha:"2026-11-23" }], "2026-11-01", "2026-11-30", "CIC190426SD4");
  const de = id => rc.sinRespaldo.find(x => x.gasto.id === id);
  assert.equal(de("tarde").clase, "sin-descarga", "la conciliación pasa la cobertura");
  assert.equal(de("dentro").grave, true);
});
t("conciliación: la tarjeta de «contado de más» no rompe la pantalla (el índice existe)", () => {
  // `dups.map(d=>…)` usaba `i` sin declararla: con un grupo no consolidable, ReferenceError, y
  // renderConciliacion se cortaba antes de pintar «sin comprobante», nómina y conciliadas.
  const r = _cuerpoDe("renderConciliacion");
  assert.ok(/satDuplicadosBody"\)\.innerHTML=dups\.map\(\(d,i\)=>\{/.test(r));
  assert.ok(/_toggleSatDup\(\$\{i\}\)/.test(r) && /satDupDet\$\{i\}/.test(r));
});
// ── Pagos mensuales y anuales ───────────────────────────────────────────────────
// Reporte: «un pago mensual se refleja negativo en el balance semanal». IMSS, renta, arrendamiento,
// fumigación y CFE se pagan al mes; fianzas, al año.
t("periodicidad: por omisión semanal; el monto se convierte al cambiar de frecuencia", () => {
  const st = { budgetPeriodicidad:{ IMSS:"mensual", Fianzas:"anual", Raro:"quincenal" } };
  assert.equal(S.periodicidadCat("IMSS", st), "mensual");
  assert.equal(S.periodicidadCat("Fianzas", st), "anual");
  assert.equal(S.periodicidadCat("Gas", st), "semanal");
  assert.equal(S.periodicidadCat("Raro", st), "semanal", "un valor desconocido no inventa frecuencias");
  assert.equal(S.convertirPresupuesto(25000, "semanal", "mensual"), 108333, "52 semanas = 12 meses");
  assert.equal(S.convertirPresupuesto(108333, "mensual", "semanal"), 25000);
  assert.equal(S.convertirPresupuesto(1000, "mensual", "anual"), 12000);
});
t("periodicidad: una mensual se compara contra los meses completos que toca el periodo", () => {
  const nov = S.rangoCalendario("mensual", "2026-11-23", "2026-11-29");
  assert.deepEqual([nov.ini, nov.fin, nov.unidades], ["2026-11-01", "2026-11-30", 1]);
  const dos = S.rangoCalendario("mensual", "2026-10-26", "2026-11-29");
  assert.deepEqual([dos.ini, dos.fin, dos.unidades], ["2026-10-01", "2026-11-30", 2]);
  const cruce = S.rangoCalendario("mensual", "2026-12-28", "2027-01-03");
  assert.deepEqual([cruce.ini, cruce.fin, cruce.unidades], ["2026-12-01", "2027-01-31", 2]);
  const feb = S.rangoCalendario("mensual", "2028-02-10", "2028-02-12");
  assert.equal(feb.fin, "2028-02-29", "bisiesto");
  const anio = S.rangoCalendario("anual", "2026-11-23", "2026-11-29");
  assert.deepEqual([anio.ini, anio.fin, anio.unidades], ["2026-01-01", "2026-12-31", 1]);
  assert.equal(S.rangoCalendario("mensual", "", "2026-11-29"), null);
});
t("periodicidad: lo gastado en el mes cuenta las partidas de las facturas divididas", () => {
  const gastos = [
    { id:"a", fecha:"2026-11-03", categoria:"IMSS", importe:100000 },
    { id:"b", fecha:"2026-10-31", categoria:"IMSS", importe:5 },
    { id:"c", fecha:"2026-11-20", categoria:"Dividida", _dividida:true, importe:3000, _partidas:[{ categoria:"IMSS", importe:1000 }, { categoria:"Gas", importe:2000 }] },
  ];
  assert.equal(S.gastoCatEnRango("IMSS", "2026-11-01", "2026-11-30", gastos), 101000);
});
t("periodicidad: la sugerencia marca lo que pidió el usuario, sin tocar Servicios ni lo ya decidido", () => {
  const cats = ["ARRENDAMIENTO VEHICULOS", "IMSS", "RENTA DEPTO CICSA", "FUMIGACION", "SEGUROS Y FIANZAS", "Servicios (Basura, Agua, Luz)", "Gas", "CFE"];
  const sug = S.sugerenciasPeriodicidad(cats, {});
  assert.deepEqual(sug.map(x => x.cat + ":" + x.periodicidad), ["ARRENDAMIENTO VEHICULOS:mensual", "IMSS:mensual", "RENTA DEPTO CICSA:mensual", "FUMIGACION:mensual", "SEGUROS Y FIANZAS:anual", "CFE:mensual"]);
  assert.equal(S.sugerenciasPeriodicidad(cats, { IMSS:"semanal" }).some(x => x.cat === "IMSS"), false, "si ya se eligió, no se vuelve a sugerir");
});
t("periodicidad: los reportes llevan lo mensual a la escala del periodo", () => {
  const prev = S.state; S.state = { budget:{ IMSS:108333.33, Gas:1000 }, budgetPeriodicidad:{ IMSS:"mensual" }, weeks:[] };
  try{
    close(S.presupCatPeriodo("Gas", 1), 1000);
    close(S.presupCatPeriodo("IMSS", 1), 25000, 0.01);
  } finally { S.state = prev; }
});
t("periodicidad: el balance semanal no carga con lo mensual o anual", () => {
  const r = _cuerpoDe("renderPresupuesto");
  assert.ok(/gastoCatEnRango\(cat, R\.ini, R\.fin, _todos\)/.test(r), "mensual/anual: su mes o año completo");
  assert.ok(/\(semanal \|\| !gridP \? grid : gridP\)\.appendChild\(div\)/.test(r), "en su propia rejilla");
  assert.ok(/_presupGastadoPeriodo = Object\.entries\(totals\)\.filter\(\(\[c\]\)=>esCatSemanal\(c\)\)/.test(r));
  assert.ok(/el\.dataset\.perio\|\|"semanal"\)==="semanal"/.test(_cuerpoDe("actualizarTotalPresupuesto")));
  assert.ok(/const totalGastado = Object\.entries\(totals\)\.filter\(\(\[c\]\)=>esCatSemanal\(c\)\)/.test(_cuerpoDe("renderDetallePresupuesto")));
  assert.ok(/state\.budgetPeriodicidad\[cat\] = nueva;\s*state\.budget\[cat\] = despues;/.test(_cuerpoDe("cambiarPeriodicidad")), "se convierte el monto");
  assert.ok(/_soloAdminPresup\(\)/.test(_cuerpoDe("cambiarPeriodicidad")) && /_soloAdminPresup\(\)/.test(_cuerpoDe("aplicarSugerenciaPeriodicidad")));
  const m = S.mergeEstados({ weeks:[], budgetPeriodicidad:{ IMSS:"mensual" } }, { weeks:[], budgetPeriodicidad:{ Fianzas:"anual" } });
  assert.deepEqual(m.budgetPeriodicidad, { IMSS:"mensual", Fianzas:"anual" }, "se une entre dispositivos");
});
t("categorías: los menús de captura salen de la lista de Presupuesto, no de la página", () => {
  // Reporte: «cuando las modifico en presupuesto deberían aparecer en el menú desplegado».
  const o = S.opcionesCategoria(["Gas", "Otro", "IMSS", "Cárnicos", "Gas", ""], "");
  assert.deepEqual(o.map(x => x.value), ["Cárnicos", "Gas", "IMSS", "Otro"], "sin repetidos, «Otro» al final");
  assert.equal(o[0].label, "🥩 Cárnicos", "las de fábrica conservan su ícono");
  assert.equal(o[2].label, "IMSS", "una nueva sale tal cual");
  assert.equal(o[3].label, "🏷 Otro (especificar)");
  assert.ok(S.opcionesCategoria(["Gas"], "Hielo").some(x => x.value === "Hielo"), "lo elegido se conserva aunque ya no esté");
  ["fCategoria","mCategoria","pcCategoria"].forEach(id => {
    const m = html.match(new RegExp('<select id="' + id + '"[^>]*>([\\s\\S]*?)</select>'));
    assert.ok(m && (m[1].match(/<option/g) || []).length === 1, id + " ya no trae la lista escrita en la página");
  });
  assert.ok(/try\{ poblarSelectoresCategoria\(\); \}catch\(_\)\{\}/.test(_cuerpoDe("renderAll")), "se arma en cada repintado");
  assert.ok(/categoriasCaptura\(\)/.test(_cuerpoDe("poblarSelectoresCategoria")), "de la misma lista que manda a la IA");
});
t("posibleMismoIngrediente: contención y traslape; idénticos NO cuentan", () => {
  assert.ok(S.posibleMismoIngrediente("Grano de elote", "Elote"));
  assert.ok(!S.posibleMismoIngrediente("Elote", "elote"));
  assert.ok(!S.posibleMismoIngrediente("Aceite", "Harina"));
});
t("dedupeProductos: mismo nombre+precio se funde; precio distinto se conserva", () => {
  const out = S.dedupeProductos([
    { nombre: "Papa", precio_unitario: 20 }, { nombre: "papa", precio_unitario: 20 }, { nombre: "Papa", precio_unitario: 25 },
  ]);
  assert.equal(out.length, 2);
});
t("dedupeProductos: cantidad e importe llegan al historial y se SUMAN al fundir", () => {
  // Se tiraban aqui: el objeto salia con seis campos, asi que TODA compra leida de una factura
  // por IA quedaba sin con que calcular su gasto. Reprocesar los CFDI no la arregla, porque una
  // factura leida no es un CFDI.
  const [papa] = S.dedupeProductos([
    { nombre: "Papa", precio_unitario: 20, cantidad: 10, importe: 200 },
    { nombre: "papa", precio_unitario: 20, cantidad: 15, importe: 300 },
  ]);
  assert.equal(papa.cantidad, 25, "dos entregas en una fila: la fila representa las dos");
  assert.equal(papa.importe, 500);
  assert.equal(papa.precio, 20, "el precio unitario no se suma, es el mismo");
});
t("dedupeProductos: lo que la factura no declara sale en cero, que aguas abajo es «no se sabe»", () => {
  const [x] = S.dedupeProductos([{ nombre: "Papa", precio_unitario: 20 }]);
  assert.equal(x.cantidad, 0);
  assert.equal(x.importe, 0);
});

console.log("\n== fechas ==");
t("todayStr usa la fecha LOCAL (no UTC) — regresión del bug de zona horaria", () => {
  assert.ok(!S.todayStr.toString().includes("toISOString"), "todayStr no debe usar toISOString (da la fecha UTC, no la local)");
  const d = new Date();
  const esperado = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  assert.equal(S.todayStr(), esperado);
});
t("diaSemanaLabel: 2026-07-15 es Miércoles", () => {
  assert.equal(S.diaSemanaLabel("2026-07-15"), "Miércoles");
});
t("diasRestantes: hoy → 0", () => {
  const d = new Date();
  const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  assert.equal(S.diasRestantes(hoy), 0);
  assert.equal(S.diasRestantes(""), null);
});
t("rangoSemanaLabel: auto-nombre de semana nueva usa el rango real lunes–domingo", () => {
  // Jueves 16 jul 2026 -> semana lunes 13 al domingo 19 jul 2026
  assert.equal(S.rangoSemanaLabel(new Date(2026, 6, 16, 12)), "13 al 19 jul 2026");
  // Domingo cuenta como el ÚLTIMO día de SU semana (no el primero de la siguiente)
  assert.equal(S.rangoSemanaLabel(new Date(2026, 6, 19, 12)), "13 al 19 jul 2026");
  // Lunes es el primer día de una semana nueva
  assert.equal(S.rangoSemanaLabel(new Date(2026, 6, 20, 12)), "20 al 26 jul 2026");
  // Cruce de mes: se muestra el mes en ambos extremos
  assert.equal(S.rangoSemanaLabel(new Date(2026, 6, 30, 12)), "27 jul al 02 ago 2026");
});

console.log("\n== alias sospechosos ==");
t("marca aliases de otro producto (Queso americano bajo Queso crema), respeta legítimos y sinónimos", () => {
  S._catalogoProductos = [
    { id: "1", nombre_comercial: "Queso crema procesado 1.36kg",
      alias_factura: ["Queso crema procesado 1.36kg", "Queso crema BC 1.36kg", "Queso americano", "Queso crema 1.36kg"] },
    { id: "2", nombre_comercial: "Queso panela 3kg", alias_factura: ["Queso panela 3kg", "Queso 3kg"] },
    { id: "3", nombre_comercial: "Alas Naturales", alias_factura: ["Alas Naturales", "Alitas", "Alitas de Pollo"] },
  ];
  const r = S.aliasSospechosos();
  const q = r.find(x => x.id === "1");
  assert.ok(q && q.sospechosos.includes("Queso americano"), "debe marcar 'Queso americano'");
  assert.ok(!q.sospechosos.includes("Queso crema BC 1.36kg"), "no debe marcar alias legítimo con palabras compartidas");
  assert.ok(!r.find(x => x.id === "2"), "queso panela sin sospechosos");
  assert.ok(!r.find(x => x.id === "3"), "sinónimo sin palabra en común (Alitas/Alas) no se marca");
});

t("alias GENÉRICO absorbido (caso real Zanahoria/Papa) sí se marca", () => {
  S._catalogoProductos = [
    { id: "10", nombre_comercial: "Mezcla zanahoria y chícharo congelada",
      alias_factura: ["Mezcla zanahoria y chícharo congelada", "Mezcla California congelada", "Zanahoria y chicharo congelado", "Zanahoria"] },
    { id: "11", nombre_comercial: "Puré de papa instantáneo 2.5kg",
      alias_factura: ["Puré de papa instantáneo 2.5kg", "Papa", "Papaya"] },
    { id: "12", nombre_comercial: "Queso panela 3kg", alias_factura: ["Queso panela 3kg", "Queso 3kg"] },
  ];
  const r = S.aliasSospechosos();
  const m = r.find(x => x.id === "10");
  assert.ok(m && m.sospechosos.includes("Zanahoria"), "'Zanahoria' bajo la mezcla congelada debe marcarse");
  assert.ok(!m.sospechosos.includes("Zanahoria y chicharo congelado"), "la variante multi-palabra es legítima");
  const q = r.find(x => x.id === "11");
  assert.ok(q && q.sospechosos.includes("Papa"), "'Papa' bajo el puré debe marcarse");
  assert.ok(!r.find(x => x.id === "12"), "'Queso 3kg' bajo 'Queso panela 3kg' NO se marca (regresión)");
});

console.log("\n== sincronización a CICSA Menú (reemplaza, no acumula) ==");
t("nombre canónico con comas: conserva el primero y mueve el resto a sinónimos", () => {
  const r = S.separarNombresMenu("Alitas, Alitas IQF, Alitas de Pollo", []);
  assert.equal(r.principal, "Alitas");
  assert.deepEqual(r.sinonimos, ["Alitas IQF", "Alitas de Pollo"]);
  assert.equal(r.movidos, 2);
});
t("nombre histórico con puntos: separa variantes sin romper decimales", () => {
  const r = S.separarNombresMenu("Tortilla Maiz. Tortilla", ["Aderezo ranch 3.8lt"]);
  assert.equal(r.principal, "Tortilla Maiz");
  assert.deepEqual(r.sinonimos, ["Tortilla", "Aderezo ranch 3.8lt"]);
  assert.equal(r.movidos, 1);
});
t("fusiona variantes existentes sin repetir mayúsculas ni acentos", () => {
  const r = S.separarNombresMenu("Orégano seco, oregano seco", ["ORÉGANO SECO", "Orégano mexicano"]);
  assert.equal(r.principal, "Orégano seco");
  assert.deepEqual(r.sinonimos, ["Orégano mexicano"]);
  assert.equal(r.movidos, 1);
});
t("acepta el campo de sinónimos como texto separado por comas", () => {
  const r = S.separarNombresMenu("Tortilla de maíz", "tortillas de maíz, Tortilla");
  assert.deepEqual(r.sinonimos, ["tortillas de maíz", "Tortilla"]);
});
const filaSync = (nombre, precio, fecha, incluir = true, ok = true) => ({
  producto: { fecha_precio: fecha }, nombreSync: nombre, incluir,
  calc: { ok, precio, unidadBase: "kg" },
});
t("los productos que ya no están validados desaparecen del documento", () => {
  // Caso real: el documento traía 37 entradas viejas (01/06) de productos ya borrados.
  const previos = {
    "Papa lisa europea": { precio: 119.90, unidad_base: "pz", fecha: "01/06/2026" },
    "Jamón super pavo loyval": { precio: 80, unidad_base: "kg", fecha: "01/06/2026" },
    "Cebolla": { precio: 20, unidad_base: "kg", fecha: "01/06/2026" },
  };
  const nuevo = S.construirMapaPreciosMenu(
    [filaSync("Papa a la francesa, papa frita", 54.69, "2026-07-28"), filaSync("Cebolla", 22.5, "2026-07-28")],
    previos, "28/07/2026");
  // La coma histórica se corrige en dos nombres útiles; cada uno además ocupa variantes de
  // mayúsculas/acentos, así que se compara el conjunto normalizado, no el número de llaves.
  const distintos = [...new Set(Object.keys(nuevo).map(S.normalizarParaComparar))].sort();
  assert.deepEqual(distintos, ["cebolla", "papa a la francesa", "papa frita"]);
  assert.ok(!("Papa lisa europea" in nuevo), "el producto borrado ya no cotiza en Menú");
  assert.ok(!("Jamón super pavo loyval" in nuevo), "el duplicado mal escrito se va");
  close(nuevo["Cebolla"].precio, 22.5);
  assert.equal(nuevo["Cebolla"].fecha, "28/07/2026", "el que sí sigue validado se actualiza");
});
t("destildar una fila CONSERVA su precio anterior (no lo borra de Menú)", () => {
  const previos = { "Cebolla": { precio: 20, unidad_base: "kg", fecha: "01/06/2026" } };
  const nuevo = S.construirMapaPreciosMenu([filaSync("Cebolla", 99, "2026-07-28", false)], previos, "28/07/2026");
  assert.deepEqual(nuevo["Cebolla"], previos["Cebolla"], "queda intacto: ni se actualiza ni se pierde");
});
t("fila excluida que nunca estuvo en Menú no se inventa", () => {
  const nuevo = S.construirMapaPreciosMenu([filaSync("Nuevo", 10, "2026-07-28", false)], {}, "28/07/2026");
  assert.deepEqual(nuevo, {});
});
t("productos que no se pueden costear (calc.ok=false) no entran", () => {
  const nuevo = S.construirMapaPreciosMenu([filaSync("Sin unidad", 0, "2026-07-28", true, false)], {}, "28/07/2026");
  assert.deepEqual(nuevo, {});
});
t("mismo nombre en dos filas: gana la factura más reciente", () => {
  const nuevo = S.construirMapaPreciosMenu(
    [filaSync("Elote", 30, "2026-07-28"), filaSync("Elote", 10, "2026-06-01")], {}, "28/07/2026");
  assert.equal(Object.keys(nuevo).length, 2, "'Elote' y 'elote': una llave por variante");
  close(nuevo["Elote"].precio, 30);
  close(nuevo["elote"].precio, 30);   // la variante trae el mismo precio, no el viejo
});

console.log("\n== llaves de Menú: mayúsculas, acentos y sinónimos ==");
t("'Ajo' publica también 'ajo' — 53 recetas lo escriben de las dos formas", () => {
  assert.deepEqual(S.variantesLlaveMenu("Ajo"), ["Ajo", "ajo"]);
});
t("desde la forma acentuada se cubren las dos escrituras", () => {
  const v = S.variantesLlaveMenu("Orégano seco");
  assert.ok(v.includes("Orégano seco") && v.includes("Oregano seco"), "con y sin acento");
  assert.ok(v.includes("orégano seco") && v.includes("oregano seco"), "y en minúsculas");
});
t("frase larga recupera la inicial mayúscula sin tocar el resto", () => {
  const v = S.variantesLlaveMenu("pierna y muslo deshuesado");
  assert.ok(v.includes("Pierna y muslo deshuesado"), "la receta que lo capitaliza también conecta");
});
t("vacío, espacios o null no generan llaves", () => {
  assert.deepEqual(S.variantesLlaveMenu(""), []);
  assert.deepEqual(S.variantesLlaveMenu("   "), []);
  assert.deepEqual(S.variantesLlaveMenu(null), []);
});
t("NO se inventan plurales: 'Papas' (fritas) no puede costearse con el precio de 'Papa'", () => {
  assert.ok(!S.variantesLlaveMenu("Papa").includes("Papas"));
});
t("las llaves de una fila incluyen los sinónimos capturados a mano", () => {
  const k = S.llavesMenuDeFila({ nombreSync: "Tortilla de maíz", producto: { sinonimos_menu: ["tortillas de maiz"] } });
  assert.ok(k.includes("Tortilla de maíz") && k.includes("Tortilla de maiz"), "el nombre y su forma sin acento");
  assert.ok(k.includes("tortillas de maiz") && k.includes("Tortillas de maiz"), "el plural entra por el sinónimo");
});
t("una fila histórica con nombres pegados publica cada nombre por separado", () => {
  const nombres = S.separarNombresMenu("Alitas, Alitas IQF, Alitas de Pollo", []);
  const k = S.llavesMenuDeFila({ nombreSync:nombres.principal, sinonimosSync:nombres.sinonimos, producto:{} });
  ["Alitas", "Alitas IQF", "Alitas de Pollo"].forEach(n => assert.ok(k.includes(n), `falta ${n}`));
  assert.ok(!k.some(n => n.includes(",")), "nunca se publica la cadena combinada con comas");
});
t("sin sinónimos no truena y no duplica llaves", () => {
  assert.deepEqual(S.llavesMenuDeFila({ nombreSync: "Sal", producto: {} }), ["Sal", "sal"]);
});
t("el mapa publica el precio bajo cada variante y cada sinónimo", () => {
  const rows = [{
    nombreSync: "Ajo", incluir: true, calc: { ok: true, precio: 90, unidadBase: "kg" },
    producto: { fecha_precio: "2026-08-18", sinonimos_menu: ["Ajo picado"] },
  }];
  const nuevo = S.construirMapaPreciosMenu(rows, {}, "18/08/2026");
  ["Ajo", "ajo", "Ajo picado", "ajo picado"].forEach(k => {
    assert.ok(k in nuevo, `falta la llave "${k}"`);
    close(nuevo[k].precio, 90);
  });
});
t("una fila destildada conserva TODAS sus llaves previas, no solo la principal", () => {
  const previos = {
    "Ajo": { precio: 80, unidad_base: "kg", fecha: "01/06/2026" },
    "ajo": { precio: 80, unidad_base: "kg", fecha: "01/06/2026" },
  };
  const nuevo = S.construirMapaPreciosMenu([{
    nombreSync: "Ajo", incluir: false, calc: { ok: true, precio: 90, unidadBase: "kg" },
    producto: { fecha_precio: "2026-08-18", sinonimos_menu: [] },
  }], previos, "18/08/2026");
  assert.deepEqual(nuevo, previos, "ni se actualizan ni se pierden");
});

console.log("\n== saldo de caja del periodo (fuente única: Caja, su PDF y el Resumen) ==");
t("cifras reales 06-12 jul: 1,653 + 122,274 − 91,935.66 − 0 = 31,991.34", () => {
  const ef = (id, fecha, imp) => ({ id, fecha, importe: imp, formaPago: "efectivo", estadoPago: "pagado" });
  S.state = { activeWeek: "w1", budget: {},
    cajaSaldoInicial: { "2026-07-06": { valor: 1653.00 } },
    weeks: [{ id: "w1", label: "06 al 12 jul 2026", ini: "2026-07-06", fin: "2026-07-12",
      cortes: [{ id: "c1", fecha: "2026-07-10", monto: 53066.00 }, { id: "c2", fecha: "2026-07-07", monto: 69208.00 }],
      retiros: [],
      gastos: [ef("1","2026-07-10",8200.00), ef("2","2026-07-10",36827.63), ef("3","2026-07-10",10380.00),
               ef("4","2026-07-10",459.00), ef("5","2026-07-07",2619.00), ef("6","2026-07-07",193.10),
               ef("7","2026-07-07",2310.90), ef("8","2026-07-06",24946.02), ef("9","2026-07-06",6000.01)] }] };
  const r = S.calcularSaldoCajaPeriodo("2026-07-06", "2026-07-12");
  close(r.totalCortes, 122274.00);
  close(r.totalGastos, 91935.66);
  close(r.saldo, 31991.34);
});
t("solo cuenta lo que cae DENTRO del periodo, venga de la semana que venga", () => {
  const ef = (id, fecha, imp) => ({ id, fecha, importe: imp, formaPago: "efectivo", estadoPago: "pagado" });
  S.state = { activeWeek: "w2", budget: {},
    cajaSaldoInicial: { "2026-07-06": { valor: 1000 } },
    weeks: [
      { id: "w1", label: "sem previa", ini: "2026-06-29", fin: "2026-07-05", cortes: [{ id:"cx", fecha:"2026-07-01", monto: 99999 }], retiros: [], gastos: [ef("x","2026-07-01",5000)] },
      // Un gasto FECHADO dentro del periodo pero guardado en la bolsa de otra semana sí cuenta.
      { id: "w2", label: "06-12", ini: "2026-07-06", fin: "2026-07-12", cortes: [{ id:"c1", fecha:"2026-07-07", monto: 500 }],
        retiros: [{ id:"r1", fecha:"2026-07-08", monto: 100 }], gastos: [ef("a","2026-07-07",200)] },
    ] };
  const r = S.calcularSaldoCajaPeriodo("2026-07-06", "2026-07-12");
  close(r.totalCortes, 500, 0.001);
  close(r.totalGastos, 200, 0.001);
  close(r.saldo, 1000 + 500 - 200 - 100);
});
t("sin saldo inicial fijado el periodo parte de $0 (no arrastra en silencio)", () => {
  S.state = { activeWeek: "w1", budget: {}, cajaSaldoInicial: {},
    weeks: [{ id: "w1", ini: "2026-07-06", fin: "2026-07-12", cortes: [{ id:"c", fecha:"2026-07-07", monto: 700 }], retiros: [], gastos: [] }] };
  const r = S.calcularSaldoCajaPeriodo("2026-07-06", "2026-07-12");
  assert.equal(r.saldoInicialManual, null);
  close(r.saldo, 700);
});

console.log("\n== duplicados sospechosos (facturas contadas dos veces) ==");
t("padre 'Dividida' + categorías sueltas que suman lo mismo → sugiere borrar el padre", () => {
  const r = S.duplicadosSospechosos([
    { id: "p1", proveedor: "WALMART", factura: "ICAJG465599", fecha: "2026-07-01", categoria: "Dividida", importe: 2817.99 },
    { id: "h1", proveedor: "WALMART", factura: "ICAJG465599", fecha: "2026-07-01", categoria: "Gastos Generales", importe: 64.00 },
    { id: "h2", proveedor: "WALMART", factura: "ICAJG465599", fecha: "2026-07-01", categoria: "Lácteos / Cremería", importe: 170.00 },
    { id: "h3", proveedor: "WALMART", factura: "ICAJG465599", fecha: "2026-07-01", categoria: "Cárnicos", importe: 1733.97 },
    { id: "h4", proveedor: "WALMART", factura: "ICAJG465599", fecha: "2026-07-01", categoria: "Limpieza / Plásticos", importe: 399.01 },
    { id: "h5", proveedor: "WALMART", factura: "ICAJG465599", fecha: "2026-07-01", categoria: "Abarrotes / Secos", importe: 220.00 },
    { id: "h6", proveedor: "WALMART", factura: "ICAJG465599", fecha: "2026-07-01", categoria: "Frutas y Verduras", importe: 230.01 },
  ]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].sugeridos, ["p1"], "sin _partidas en el padre, el desglose vive en las sueltas → borrar padre");
  close(r[0].exceso, 2817.99);
  assert.equal(r[0].consolidable, true, "padre sin desglose + categorías sueltas → se puede consolidar");
});
t("padre nuevo CON _partidas + una categoría suelta igual → sugiere borrar la suelta", () => {
  const r = S.duplicadosSospechosos([
    { id: "p1", proveedor: "WALMART", factura: "IBAGY272028", fecha: "2026-07-01", categoria: "Dividida", importe: 637.00,
      _dividida: true, _partidas: [{ categoria: "Abarrotes / Secos", importe: 400 }, { categoria: "Limpieza / Plásticos", importe: 237 }] },
    { id: "h1", proveedor: "WALMART", factura: "IBAGY272028", fecha: "2026-07-01", categoria: "Abarrotes / Secos", importe: 637.00 },
  ]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].sugeridos, ["h1"], "el padre trae el desglose → se conserva; se borra la captura plana");
  assert.equal(r[0].consolidable, false, "el padre ya trae desglose → no hace falta consolidar");
});
t("consolidar F5863: padre total + 2 categorías sueltas → 1 factura dividida con ambas categorías", () => {
  S.state = { activeWeek: "w1", budget: {}, weeks: [{ id: "w1", label: "sem", gastos: [
    { id: "p1", proveedor: "ASAEL CRUZ", factura: "F5863", fecha: "2026-07-01", categoria: "Dividida", importe: 16201.10, respaldo: null },
    { id: "h1", proveedor: "ASAEL CRUZ", factura: "F5863", fecha: "2026-07-01", categoria: "Cárnicos", importe: 2903.10 },
    { id: "h2", proveedor: "ASAEL CRUZ", factura: "F5863", fecha: "2026-07-01", categoria: "Lácteos / Cremería", importe: 13298.00 },
  ] }] };
  S.consolidarFacturaDividida("ASAEL CRUZ", "F5863");
  const regs = S.state.weeks[0].gastos.filter(g => g.factura === "F5863");
  assert.equal(regs.length, 1, "queda un solo registro de la factura");
  const g = regs[0];
  assert.equal(g._dividida, true);
  close(g.importe, 16201.10);
  const cats = (g._partidas || []).map(p => p.categoria).sort();
  assert.deepEqual(cats, ["Cárnicos", "Lácteos / Cremería"], "conserva ambas categorías de compra");
  close(g._partidas.reduce((s, p) => s + p.importe, 0), 16201.10, 0.02);
});
t("consolidar suma categorías repetidas de la misma clase (2 'Cárnicos' → una partida)", () => {
  S.state = { activeWeek: "w1", budget: {}, weeks: [{ id: "w1", label: "sem", gastos: [
    { id: "p1", proveedor: "PROV", factura: "X1", fecha: "2026-07-01", categoria: "Dividida", importe: 300.00, respaldo: null },
    { id: "h1", proveedor: "PROV", factura: "X1", fecha: "2026-07-01", categoria: "Cárnicos", importe: 100.00 },
    { id: "h2", proveedor: "PROV", factura: "X1", fecha: "2026-07-01", categoria: "Cárnicos", importe: 200.00 },
  ] }] };
  S.consolidarFacturaDividida("PROV", "X1");
  const g = S.state.weeks[0].gastos.find(x => x.factura === "X1");
  assert.equal(g._partidas.length, 1, "las dos partidas 'Cárnicos' se funden en una");
  close(g._partidas[0].importe, 300.00);
});
t("captura repetida exacta (mismo folio, fecha e importe) → sugiere borrar la más reciente", () => {
  const r = S.duplicadosSospechosos([
    { id: "1001", proveedor: "JOSE LEONARDO DURAN PARRA", factura: "F-1426", fecha: "2026-07-01", categoria: "Hielo", importe: 17250.00 },
    { id: "1002", proveedor: "JOSE LEONARDO DURAN PARRA", factura: "F-1426", fecha: "2026-07-01", categoria: "Hielo", importe: 17250.00 },
  ]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].sugeridos, ["1002"]);
  close(r[0].exceso, 17250.00);
});
t("mismo folio con importes distintos que no cuadran (partidas viejas sin padre) → NO se marca", () => {
  const r = S.duplicadosSospechosos([
    { id: "a", proveedor: "WALMART", factura: "ICAJG465231", fecha: "2026-06-30", categoria: "Abarrotes / Secos", importe: 1200.00 },
    { id: "b", proveedor: "WALMART", factura: "ICAJG465231", fecha: "2026-06-30", categoria: "Frutas y Verduras", importe: 601.00 },
  ]);
  assert.equal(r.length, 0, "categorías sueltas legítimas del formato viejo no son duplicado");
});
t("padre con desglose coherente → TODA suelta del mismo folio sobra (limpieza a medias)", () => {
  // Caso real ICAJG466113: se borraron algunas sueltas de una en una y las restantes dejaron
  // de sumar el total del padre, así que el detector viejo ya no las marcaba.
  const sueltas = [11611.25, 1457.00, 11499.35, 2517.98, 3819.33, 19667.70, 3909.33,
                   11900.33, 1447.00, 11598.69, 1378.41];
  const r = S.duplicadosSospechosos([
    { id: "900", proveedor: "NUEVA WAL MART DE MEXICO", factura: "ICAJG466113", fecha: "2026-07-06",
      categoria: "Dividida", importe: 24946.02, _dividida: true,
      _partidas: [{ categoria: "Abarrotes / Secos", importe: 11611.25 }, { categoria: "Frutas y Verduras", importe: 1457.00 },
                  { categoria: "Lácteos / Cremería", importe: 11499.35 }, { categoria: "Artículos de limpieza", importe: 378.42 }] },
    ...sueltas.map((imp, i) => ({ id: String(910 + i), proveedor: "NUEVA WAL MART DE MEXICO",
      factura: "ICAJG466113", fecha: "2026-07-06", categoria: "Abarrotes / Secos", importe: imp })),
  ]);
  assert.equal(r.length, 1);
  assert.equal(r[0].sugeridos.length, 11, "las 11 sueltas sobran aunque ya no sumen el total");
  assert.ok(!r[0].sugeridos.includes("900"), "el padre con el desglose se conserva");
  close(r[0].exceso, 80806.37);
});
t("padre con desglose NO cuadrado no dispara la regla fuerte (no borra sin base)", () => {
  const r = S.duplicadosSospechosos([
    { id: "p1", proveedor: "PROV", factura: "A1", fecha: "2026-07-06", categoria: "Dividida", importe: 1000, _dividida: true,
      _partidas: [{ categoria: "Cárnicos", importe: 100 }, { categoria: "Hielo", importe: 200 }] },   // suman 300 ≠ 1000
    { id: "h1", proveedor: "PROV", factura: "A1", fecha: "2026-07-06", categoria: "Cárnicos", importe: 640 },
  ]);
  assert.equal(r.length, 0, "desglose incompleto: no se sugiere borrar nada por esta regla");
});
t("suelta de OTRA fecha con el mismo folio no se marca por la regla fuerte", () => {
  const r = S.duplicadosSospechosos([
    { id: "p1", proveedor: "PROV", factura: "B2", fecha: "2026-07-06", categoria: "Dividida", importe: 300, _dividida: true,
      _partidas: [{ categoria: "Cárnicos", importe: 100 }, { categoria: "Hielo", importe: 200 }] },
    { id: "h1", proveedor: "PROV", factura: "B2", fecha: "2026-07-09", categoria: "Cárnicos", importe: 55 },
  ]);
  assert.equal(r.length, 0, "otra fecha = otro documento, no duplicado");
});
t("sin folio no agrupa (compras repetidas reales no se marcan)", () => {
  const r = S.duplicadosSospechosos([
    { id: "a", proveedor: "TORTILLERIA", factura: "", fecha: "2026-07-01", categoria: "Tortilla", importe: 500.00 },
    { id: "b", proveedor: "TORTILLERIA", factura: "", fecha: "2026-07-01", categoria: "Tortilla", importe: 500.00 },
  ]);
  assert.equal(r.length, 0);
});

console.log("\n== un sinonimo compuesto tambien se parte ==");
// separarNombresMenu partia el nombre principal pero NO los elementos del array de sinonimos: si
// venian como array, un elemento compuesto pasaba entero y se publicaba tal cual. Por eso siguen
// vivas en Menu "Alitas IQF. Alitas de Pollo", "Tortilla Maiz. Tortilla" y "Filete de pescado.
// Basa" — llaves que ninguna receta que nombre solo una de sus partes alcanza.

t("un elemento compuesto del ARRAY se parte", () => {
  const r = S.separarNombresMenu("Alitas", ["Alitas IQF. Alitas de Pollo"]);
  assert.deepEqual(r.sinonimos, ["Alitas IQF", "Alitas de Pollo"]);
});
t("y por lo tanto la llave compuesta ya no se publica", () => {
  const k = S.llavesMenuDeFila({ nombreSync:"Alitas", sinonimosSync:["Alitas IQF. Alitas de Pollo"] });
  assert.ok(!k.some(x=>/\.\s/.test(x)), "ninguna llave puede llevar un punto seguido de espacio");
  assert.ok(k.indexOf("Alitas de Pollo") > -1, "y las partes si tienen que estar");
});
t("los tres casos reales del documento publicado", () => {
  [["Alitas IQF. Alitas de Pollo", "Alitas IQF", "Alitas de Pollo"],
   ["Tortilla Maiz. Tortilla",     "Tortilla Maiz", "Tortilla"],
   ["Filete de pescado. Basa",     "Filete de pescado", "Basa"]].forEach(([junto, a, b])=>{
    const r = S.separarNombresMenu("X", [junto]);
    assert.deepEqual(r.sinonimos, [a, b], junto);
  });
});
t("las comas dentro del array tambien", () => {
  assert.deepEqual(S.separarNombresMenu("Queso", ["Oaxaca, Quesillo"]).sinonimos, ["Oaxaca", "Quesillo"]);
});
t("los decimales NO se parten", () => {
  // "3.8lt" no lleva espacio despues del punto, asi que no cuenta como separador.
  assert.equal(S.separarNombresMenu("Aderezo ranch 3.8lt", []).principal, "Aderezo ranch 3.8lt");
  assert.deepEqual(S.separarNombresMenu("X", ["Atun 1.8kg"]).sinonimos, ["Atun 1.8kg"]);
});
t("hay UN solo separador, no dos escritos aparte", () => {
  // Cuando el separador vivia escrito dos veces se arreglo en un lado y no en el otro, y ese es
  // exactamente el bug de arriba. La guardia es textual: que nadie vuelva a escribirlo a mano.
  const i = script.indexOf("function separarNombresMenu(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(!b.includes("[,;"), "el separador tiene que salir de _sepNombres, no reescribirse aqui");
});
t("_sepNombres no truena con nada", () => {
  assert.deepEqual(S._sepNombres(null), [""]);
  assert.deepEqual(S._sepNombres("Ajo"), ["Ajo"]);
});

console.log("\n== la cantidad puede venir con numero delante ==");
t("2 tazas de agua y 500 ml de crema son medidas", () => {
  assert.equal(S.pareceMedidaNoIngrediente("2 tazas de agua"), true);
  assert.equal(S.pareceMedidaNoIngrediente("500 ml de crema"), true);
  assert.equal(S.pareceMedidaNoIngrediente("250 gr de queso"), true);
});
t("pero el numero no convierte en medida lo que no lo es", () => {
  // "3 dientes de ajo" sigue siendo ajo: lo que decide es la palabra, no el numero.
  assert.equal(S.pareceMedidaNoIngrediente("3 dientes de ajo"), false);
  assert.equal(S.pareceMedidaNoIngrediente("2 hojas de laurel"), false);
});
t("un producto con su presentacion en el nombre no se marca", () => {
  // "Espagueti 3kg" y "Aderezo ranch 3.8lt" estan publicados: el tamaño va al FINAL, que es como
  // se nombra una presentacion, no como se escribe una cantidad de receta.
  ["Espagueti 3kg", "Aderezo ranch 3.8lt", "Ajo entero congelado 1 kg",
   "Atun enlatado dorado 1.8kg"].forEach(n=>{
    assert.equal(S.pareceMedidaNoIngrediente(n), false, n);
  });
});

console.log("\n== medidas disfrazadas de ingrediente ==");
// "Taza de agua", "Cucharadas de manteca de cerdo": la receta metio la cantidad dentro del
// nombre. No le falta precio a Egresos — se corrige en la receta, en Menu. Ponerle precio aqui
// taparia el problema del otro lado.

t("los cuatro casos reales del archivo se marcan", () => {
  ["Taza de agua", "Cucharadas de manteca de cerdo", "Gramos de chicharrón prensado",
   "Cucharadita de sal con ajo en polvo"].forEach(n=>{
    assert.equal(S.pareceMedidaNoIngrediente(n), true, n);
  });
});
t("hojas de laurel NO se marca: es el nombre del ingrediente", () => {
  // La primera version detectaba por forma —"<unidad> de <algo>"— y marcaba esto, que se compra
  // asi. Lo que separa unas de otras no es la forma, es que palabra es.
  assert.equal(S.pareceMedidaNoIngrediente("hojas de laurel"), false);
});
t("ni dientes de ajo, ni ramas de canela, ni Rebanada de queso", () => {
  // "Rebanada de queso" esta publicado a $1.93/pz: marcarlo lo sacaria de circulacion.
  ["dientes de ajo", "ramas de canela", "Rebanada de queso", "manojo de cilantro",
   "lata de chipotles"].forEach(n=>{
    assert.equal(S.pareceMedidaNoIngrediente(n), false, n);
  });
});
t("la medida sola no basta: tiene que ser <medida> de <algo>", () => {
  assert.equal(S.pareceMedidaNoIngrediente("Gramos"), false);
  assert.equal(S.pareceMedidaNoIngrediente("Taza"), false);
  assert.equal(S.pareceMedidaNoIngrediente("Cucharadas de"), false, "sin el que, tampoco");
});
t("la medida tiene que ir al principio, no en medio", () => {
  // "Pollo en trozos" o "Queso en rebanadas" son formas de venderlo, no cantidades.
  assert.equal(S.pareceMedidaNoIngrediente("Pollo en gramos"), false);
});
t("los acentos y las mayusculas no cambian nada", () => {
  assert.equal(S.pareceMedidaNoIngrediente("PUÑADO DE CILANTRO"), true);
  assert.equal(S.pareceMedidaNoIngrediente("Pizca de sal"), true);
});
t("no truena con basura", () => {
  assert.equal(S.pareceMedidaNoIngrediente(""), false);
  assert.equal(S.pareceMedidaNoIngrediente(null), false);
});
t("la lista de medidas no incluye ninguna que nombre un producto", () => {
  // Guardia sobre la lista misma: agregarle "hoja" o "rebanada" sacaria de circulacion
  // ingredientes reales, y el dia que pase nadie va a acordarse de por que.
  ["hoja","hojas","diente","dientes","rama","ramas","manojo","rebanada","rebanadas",
   "lata","latas","pieza","piezas"].forEach(p=>{
    assert.equal(S.MEDIDAS_PURAS.indexOf(p), -1, `"${p}" nombra ingredientes: no puede ser medida pura`);
  });
});

t("el plan las separa en su propio monton", () => {
  const p = S.planAlias([
    { nombre:"Taza de agua", recetas:1 },
    { nombre:"hojas de laurel", recetas:3 },
  ], []);
  assert.equal(p[0].estado, "medida");
  assert.equal(p[1].estado, "sin_candidato", "el laurel si necesita precio");
});
t("una medida no se cuela entre las que necesitan precio", () => {
  // Si se colara, alguien le capturaria un precio a "Taza de agua" y quedaria publicado.
  const r = S.resumenPlanAlias(S.planAlias([
    { nombre:"Taza de agua", recetas:1 }, { nombre:"Chile morita", recetas:3 },
  ], []));
  assert.equal(r.medida, 1);
  assert.equal(r.sin_candidato, 1);
  assert.equal(r.recetas.medida, 1);
});

console.log("\n== dar de alta un faltante ==");
t("nace SIN precio: importar la lista no inventa cifras", () => {
  const p = S.productoDesdeFaltante("Comino");
  assert.equal(p.precio_actual, null);
  assert.equal(p.fecha_precio, "");
  assert.equal(p.estado, "pendiente");
});
t("nace provisional: si tuviera factura no estaria en los faltantes", () => {
  assert.equal(S.productoDesdeFaltante("Comino").precio_origen, "web");
});
t("el nombre de la receta queda como ingrediente_generico", () => {
  // Es la llave con la que Menu lo busca: si se guarda solo en nombre_comercial y alguien lo
  // renombra, Menu deja de encontrarlo.
  const p = S.productoDesdeFaltante("  Chile morita  ");
  assert.equal(p.ingrediente_generico, "Chile morita", "y sin los espacios de los lados");
  assert.equal(p.nombre_comercial, "Chile morita");
});
t("no se puede validar recien creado: le falta todo para costear", () => {
  assert.equal(S.puedeValidarse(S.productoDesdeFaltante("Comino")), false);
});
t("un nombre vacio no crea producto", () => {
  assert.equal(S.productoDesdeFaltante("   "), null);
  assert.equal(S.productoDesdeFaltante(null), null);
});

console.log("\n== un gasto le pertenece a UN comprobante ==");
// Caso SUPERSERVICIO PACIFICO AM, agosto 2026. conciliarSAT emparejaba por monto y fecha SIN
// mirar el proveedor, y nada apartaba un gasto ya usado. Dos facturas del mismo importe se daban
// las DOS por capturadas contra el mismo renglon y la pantalla reportaba cero pendientes.

const _sat = (gastos, cfdis) => {
  S.state.weeks = [{ id:"w", gastos }];
  return S.conciliarSAT(cfdis, "", "", "");
};
const _cf = (folio, prov, fecha, total, extra) => ({
  folio, uuid:folio, serie:"", folioComp:"", proveedor:prov, rfc:"SPA130228JW5",
  fecha, total, tipo:"I", ...(extra||{}) });

t("dos facturas del mismo importe y UN gasto: una concilia, la otra FALTA", () => {
  // FDPAM2477 y FDPAM2478: $4,400.02 cada una, 68 segundos de diferencia, UUID distintos.
  const r = _sat(
    [{ id:"g1", proveedor:"SUPERSERVICIO PACIFICO", factura:"", importe:4400.02, fecha:"2026-08-31" }],
    [_cf("u-2477","SUPERSERVICIO PACIFICO AM","2026-08-31",4400.02),
     _cf("u-2478","SUPERSERVICIO PACIFICO AM","2026-08-31",4400.02)]);
  assert.equal(r.conciliadas.length, 1, "solo una puede reclamar el gasto");
  assert.equal(r.faltantes.length, 1, "la otra tiene que salir como pendiente");
  close(r.faltantes[0].total, 4400.02, 0.01);
});
t("TRES facturas del mismo importe y UN gasto: dos faltan", () => {
  // FDPT4457, 4474 y 4516: $2,000.04 cada una, a 1, 2 y 3 dias entre si — todas dentro de la
  // ventana de +-3 dias. Con un solo gasto capturado las tres se daban por conciliadas.
  const r = _sat(
    [{ id:"g1", proveedor:"SUPERSERVICIO PACIFICO", factura:"", importe:2000.04, fecha:"2026-08-25" }],
    [_cf("u-4457","SUPERSERVICIO PACIFICO AM","2026-08-25",2000.04),
     _cf("u-4474","SUPERSERVICIO PACIFICO AM","2026-08-26",2000.04),
     _cf("u-4516","SUPERSERVICIO PACIFICO AM","2026-08-28",2000.04)]);
  assert.equal(r.conciliadas.length, 1);
  assert.equal(r.faltantes.length, 2);
  close(r.faltantes.reduce((a,c)=>a+c.total,0), 4000.08, 0.01, "$4,000.08 que antes se perdian");
});
t("mismo importe y fecha pero OTRO proveedor: no concilia", () => {
  // FDPAM2420 ($1,400.00 de gasolina) contra un gasto de pollo de $1,400.00 a un dia.
  const r = _sat(
    [{ id:"g1", proveedor:"POLLO BAL", factura:"PBAL-9001", importe:1400.00, fecha:"2026-08-18" }],
    [_cf("u-2420","SUPERSERVICIO PACIFICO AM","2026-08-19",1400.00)]);
  assert.equal(r.faltantes.length, 1, "la gasolina no la respalda un gasto de pollo");
  assert.equal(r.conciliadas.length, 0);
});
t("el mismo proveedor escrito distinto SI concilia", () => {
  // La guardia no puede ser tan estricta que rompa lo que funciona: el nombre se teclea de
  // muchas formas y _dupProvParecidos ya tolera eso.
  const r = _sat(
    [{ id:"g1", proveedor:"SUPERSERVICIO PACIFICO", factura:"", importe:1400.00, fecha:"2026-08-19" }],
    [_cf("u-2420","SUPERSERVICIO PACIFICO AM","2026-08-19",1400.00)]);
  assert.equal(r.conciliadas.length, 1);
});
t("un CFDI sin proveedor no concilia por monto", () => {
  // Si no se puede verificar de quien es, suponerlo es lo que costo $16,330.78.
  const r = _sat(
    [{ id:"g1", proveedor:"POLLO BAL", factura:"", importe:100, fecha:"2026-07-01" }],
    [_cf("u-x", "", "2026-07-01", 100)]);
  assert.equal(r.faltantes.length, 1);
});

t("gana el criterio mas fuerte, no el que llegue primero", () => {
  // El CFDI del monto se procesa ANTES, pero el gasto trae el cfdiUuid del otro: ese vinculo es
  // explicito y no puede perderlo por orden de documento.
  const r = _sat(
    [{ id:"g1", proveedor:"SUPERSERVICIO PACIFICO", factura:"", importe:1000, fecha:"2026-08-10", cfdiUuid:"u-B" }],
    [_cf("u-A","SUPERSERVICIO PACIFICO AM","2026-08-10",1000),
     _cf("u-B","SUPERSERVICIO PACIFICO AM","2026-08-10",1000)]);
  assert.equal(r.conciliadas.length, 1);
  assert.equal(r.conciliadas[0].uuid, "u-B", "el del UUID se queda con el gasto");
  assert.equal(r.faltantes[0].uuid, "u-A");
});
t("y el folio le gana al monto", () => {
  const r = _sat(
    [{ id:"g1", proveedor:"SUPERSERVICIO PACIFICO", factura:"FDPAM2425", importe:4930.67, fecha:"2026-08-20" }],
    [_cf("u-A","SUPERSERVICIO PACIFICO AM","2026-08-20",4930.67),
     _cf("u-B","SUPERSERVICIO PACIFICO AM","2026-08-20",4930.67,{serie:"FDPAM",folioComp:"2425"})]);
  assert.equal(r.conciliadas.length, 1);
  assert.equal(r.conciliadas[0].uuid, "u-B");
});

t("una factura repartida en tres categorias sigue conciliando por la SUMA", () => {
  // Aqui SI es correcto que varios gastos sean del mismo comprobante. Lo que se prohibio es lo
  // contrario: que varios comprobantes reclamen el mismo gasto.
  const r = _sat([
    { id:"g1", proveedor:"ONUS", factura:"FCPF4010508626", importe:29038.36, fecha:"2026-07-06" },
    { id:"g2", proveedor:"ONUS", factura:"FCPF4010508626", importe:4996.00,  fecha:"2026-07-06" },
    { id:"g3", proveedor:"ONUS", factura:"FCPF4010508626", importe:100.00,   fecha:"2026-07-06" },
  ], [_cf("u-onus","ONUS COMERCIAL","2026-07-06",34134.36,{serie:"FCPF",folioComp:"4010508626"})]);
  assert.equal(r.conciliadas.length, 1, "los tres pedazos suman el total del comprobante");
  assert.equal(r.faltantes.length, 0);
});
t("la conciliacion dice por que via caso", () => {
  // Una conciliacion por monto es una suposicion; sin decirlo se ve igual de firme que una por
  // UUID. Ese dato es tambien el diagnostico de meses anteriores.
  const r = _sat(
    [{ id:"g1", proveedor:"SUPERSERVICIO PACIFICO", factura:"", importe:1400.00, fecha:"2026-08-19" }],
    [_cf("u-2420","SUPERSERVICIO PACIFICO AM","2026-08-19",1400.00)]);
  assert.equal(r.conciliadas[0]._via, "monto");
  assert.equal(r.conciliadas[0]._gastoId, "g1");
});
t("no truena sin gastos ni sin CFDI", () => {
  assert.equal(_sat([], [_cf("u","X","2026-08-01",100)]).faltantes.length, 1);
  const v = _sat([{ id:"g1", proveedor:"X", factura:"", importe:1, fecha:"2026-08-01" }], []);
  assert.equal(v.faltantes.length, 0);
  assert.equal(v.conciliadas.length, 0);
});

console.log("\n== descartar un CFDI: lo que se ve y lo que se puede deshacer ==");
// Descartar saca un CFDI de la conciliacion, del balance y de todo. Era una puerta de una sola
// direccion: sin pantalla que dijera que se descarto y sin forma de volver. Un mes entero de un
// proveedor podia desaparecer con un clic — que es exactamente lo que paso con SUPERSERVICIO.

const _c = (u,fe,prov,total,extra) => ({ id:u, uuid:u, fecha:fe, proveedor:prov, rfc:"SPA130228JW5",
  total, tipo:"I", serie:"FDPAM", folioComp:"2420", ...(extra||{}) });
const MARCA = { ignorado:true, ignoradoPor:"Francisco", ignoradoTs:"2026-08-29T22:56:15.184Z" };

t("solo lista los descartados", () => {
  const l = S.cfdisDescartados([
    _c("a","2026-08-19","SUPERSERVICIO",1400.00, MARCA),
    _c("b","2026-08-20","SUPERSERVICIO",4930.67),
    _c("c","2026-08-25","SUPERSERVICIO",2000.04, MARCA),
  ]);
  assert.deepEqual(l.map(x=>x.id), ["c","a"], "y del mas reciente al mas viejo por fecha del CFDI");
});
t("ordena por cuando se descarto, no por la fecha del comprobante", () => {
  const l = S.cfdisDescartados([
    _c("viejo","2026-08-28",  "X",100, { ...MARCA, ignoradoTs:"2026-08-29T22:56:15.184Z" }),
    _c("nuevo","2026-08-01",  "X",100, { ...MARCA, ignoradoTs:"2026-09-15T10:00:00.000Z" }),
  ]);
  assert.deepEqual(l.map(x=>x.id), ["nuevo","viejo"]);
});
t("no truena con lista vacia ni con basura", () => {
  assert.deepEqual(S.cfdisDescartados([]), []);
  assert.deepEqual(S.cfdisDescartados(null), []);
  assert.deepEqual(S.cfdisDescartados([null, undefined]), []);
});
t("no muta la lista que recibe", () => {
  const l = [_c("b","2026-08-20","X",1, MARCA), _c("a","2026-08-19","X",1, MARCA)];
  S.cfdisDescartados(l);
  assert.equal(l[0].id, "b", "ordenar la original le cambiaria el orden a quien la paso");
});

t("el resumen dice cuanto y entre que fechas, no solo cuantos", () => {
  // "8 CFDI mas" no deja ver que ahi van $31,330.78. Ese fue el problema del dialogo.
  const r = S.resumenDescarte([
    _c("a","2026-08-01","X",5000.00), _c("b","2026-08-19","X",1400.00),
    _c("c","2026-08-28","X",2000.04),
  ]);
  assert.equal(r.n, 3);
  close(r.total, 8400.04, 0.01);
  assert.equal(r.ini, "2026-08-01");
  assert.equal(r.fin, "2026-08-28");
});
t("los centavos no se arrastran", () => {
  const r = S.resumenDescarte([_c("a","2026-08-01","X",0.1), _c("b","2026-08-02","X",0.2)]);
  close(r.total, 0.3, 0.001);
});
t("el resumen aguanta CFDI sin fecha o sin total", () => {
  const r = S.resumenDescarte([{ total:100 }, { fecha:"2026-08-05" }, null]);
  assert.equal(r.n, 2);
  close(r.total, 100, 0.01);
  assert.equal(r.ini, "2026-08-05");
});
t("resumen de nada es cero, no NaN", () => {
  const r = S.resumenDescarte([]);
  assert.equal(r.n, 0); assert.equal(r.total, 0); assert.equal(r.ini, ""); assert.equal(r.fin, "");
});

t("restaurar quita las TRES marcas y conserva el CFDI entero", () => {
  // Es el caso real: el documento traia el comprobante completo mas la marca encima.
  const c = _c("27be33e7","2026-08-19","SUPERSERVICIO PACIFICO AM",1400.00,
               { ...MARCA, subtotal:1211.81, conceptos:[{desc:"87 Octanos"}] });
  const r = S.sinMarcaDescarte(c);
  assert.equal(r.ignorado, undefined);
  assert.equal(r.ignoradoPor, undefined);
  assert.equal(r.ignoradoTs, undefined);
  assert.equal(r.uuid, "27be33e7");
  close(r.total, 1400.00, 0.01);
  assert.equal(r.subtotal, 1211.81, "el subtotal no se pierde");
  assert.equal(r.conceptos.length, 1, "ni los conceptos");
});
t("devuelve una COPIA: no toca el original", () => {
  const c = _c("a","2026-08-19","X",1, MARCA);
  S.sinMarcaDescarte(c);
  assert.equal(c.ignorado, true, "quien restaura decide cuando escribir");
});
t("restaurar algo que no estaba descartado no rompe nada", () => {
  const r = S.sinMarcaDescarte(_c("a","2026-08-19","X",1));
  assert.equal(r.ignorado, undefined);
  assert.equal(r.uuid, "a");
});
t("no truena con null", () => {
  assert.equal(S.sinMarcaDescarte(null), null);
});

t("el descarte FUSIONA, no reemplaza", () => {
  // fbUpdateDoc mete lo que reciba en el campo `json`, donde vive el CFDI entero. Mandarle solo
  // la marca borraba uuid, folio, RFC, proveedor, fecha, total y conceptos.
  const i = script.indexOf("async function descartarCfdi(");
  assert.ok(i > -1);
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  // Ojo: quitar todo lo que siga a "//" se come las URLs (https://...). Solo lineas completas.
  const vivo = b.replace(/^\s*\/\/.*$/gm, "");
  assert.ok(!/fbUpdateDoc\(CFDIS_COL,\s*c\.id,\s*marca\)/.test(vivo),
    "pasarle solo la marca destruye el comprobante");
  assert.ok(/\.\.\.datos,\s*\.\.\.marca/.test(vivo), "tiene que mandar el documento completo mas la marca");
});
t("el dialogo del descarte en bloque dice QUE, no solo cuantos", () => {
  // Guardia sobre el texto: "8 CFDI mas" no deja ver que ahi van $31,330.78 en combustible y
  // anticipos. Y tiene que decir que se puede deshacer, porque ahora se puede.
  const i = script.indexOf("async function descartarCfdi(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(b.includes("resumenDescarte("), "tiene que decir el importe total");
  assert.ok(/fmtDate\(c\.fecha\)/.test(b), "y listar la fecha de cada uno");
  assert.ok(/deshacer/i.test(b), "y avisar que se puede deshacer");
});

console.log("\n== el catalogo de productos no corre en el camino de guardado ==");
// El subsistema de productos se va a MiDespensa. Mientras tanto deja de ejecutarse: corria SOLO
// en cada captura —nadie tenia que pedirlo— y escribia `_productos` dentro del gasto, un campo
// que en las 14,949 lineas de la app se escribe una vez y NUNCA se lee.
// Estas guardas son sobre el codigo fuente a proposito: ninguna prueba ejecuta guardarGasto (las
// que lo mencionan solo inspeccionan su texto), asi que una regresion ahi no se veria en verde.
// Y extraerProductosEnSegundoPlano NO es async: si volviera a llamarse y fallara, lanzaria de
// forma SINCRONA y el gasto no se guardaria. Es la operacion mas critica de la app.
function _cuerpoDe(nombre){
  const i = script.indexOf("function " + nombre + "(");
  assert.ok(i > -1, "no se encontro " + nombre);
  let j = script.indexOf("{", i), d = 0;
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) return script.slice(i, k + 1); }
  }
  return "";
}

t("guardar un gasto no dispara la lectura de productos", () => {
  assert.ok(!/extraerProductosEnSegundoPlano/.test(_cuerpoDe("guardarGasto")),
    "corria sola en cada captura y escribia un campo que nadie lee");
});
t("guardar una factura dividida tampoco", () => {
  assert.ok(!/extraerProductosEnSegundoPlano/.test(_cuerpoDe("splitGuardar")));
});
t("ningun camino de guardado toca el catalogo", () => {
  // Mas amplio que las dos anteriores: cubre cualquier via nueva al subsistema.
  ["guardarGasto", "splitGuardar"].forEach(f=>{
    const b = _cuerpoDe(f).replace(/^\s*\/\/.*$/gm, "");
    assert.ok(!/CATALOGO_COL|PROVEEDORES_COL|escribirPrecios|cargarCatalogo\(/.test(b),
      f + " no puede depender del catalogo de productos");
  });
});

console.log("\n== leer lo archivado: fase 2 ==");
// El peligro propio de esta fase: como la fase 3 todavia no quita nada, cada movimiento
// archivado SIGUE estando en el documento. Unirlos sin deduplicar duplicaria dinero — y un
// balance que suma dos veces es peor que uno que no llega tan atras.

t("los meses de un rango, de punta a punta", () => {
  assert.deepEqual(S.mesesDelRango("2026-07-15", "2026-09-02"), ["2026-07","2026-08","2026-09"]);
  assert.deepEqual(S.mesesDelRango("2026-07-01", "2026-07-31"), ["2026-07"]);
  assert.deepEqual(S.mesesDelRango("2025-12-20", "2026-01-05"), ["2025-12","2026-01"]);
});
t("un rango al reves o vacio no inventa meses", () => {
  assert.deepEqual(S.mesesDelRango("2026-09-01", "2026-07-01"), []);
  assert.deepEqual(S.mesesDelRango("", "2026-07-01"), []);
  assert.deepEqual(S.mesesDelRango("mal", "peor"), []);
});
t("un rango largo no se desborda", () => {
  assert.equal(S.mesesDelRango("2020-01-01", "2026-12-31").length, 84);
});

t("unir deduplica: lo que ya esta en el documento NO se suma otra vez", () => {
  // El caso real de la fase 2: el archivo de julio existe Y julio sigue en el documento.
  const doc = [{ id:"g1", importe:100, _tipo:"gasto" }, { id:"g2", importe:200, _tipo:"gasto" }];
  const arch = [{ id:"g1", importe:100, _tipo:"gasto" }, { id:"g2", importe:200, _tipo:"gasto" }];
  const u = S.unirConArchivo(doc, arch);
  assert.equal(u.length, 2, "sumar dos veces el mismo gasto es duplicar dinero");
  close(u.reduce((s,x)=>s+x.importe,0), 300, 0.01);
});
t("y trae lo que YA no esta en el documento", () => {
  // Como quedara tras la fase 3: el documento ya no tiene julio, el archivo si.
  const doc = [{ id:"g3", importe:300, _tipo:"gasto" }];
  const arch = [{ id:"g1", importe:100, _tipo:"gasto" }, { id:"g2", importe:200, _tipo:"gasto" }];
  const u = S.unirConArchivo(doc, arch);
  assert.deepEqual(u.map(x=>x.id).sort(), ["g1","g2","g3"]);
});
t("ante la duda gana el documento, que es la copia viva", () => {
  // Si un gasto se corrigio despues de archivarlo, el bueno es el del documento.
  const doc = [{ id:"g1", importe:150, _tipo:"gasto", proveedor:"CORREGIDO" }];
  const arch = [{ id:"g1", importe:100, _tipo:"gasto", proveedor:"VIEJO" }];
  const u = S.unirConArchivo(doc, arch);
  assert.equal(u.length, 1);
  close(u[0].importe, 150, 0.01);
  assert.equal(u[0].proveedor, "CORREGIDO");
});
t("marca de donde vino cada uno", () => {
  const u = S.unirConArchivo([{ id:"a", importe:1 }], [{ id:"b", importe:2 }]);
  assert.equal(u.find(x=>x.id==="a")._archivado, undefined, "lo del documento no es archivado");
  assert.equal(u.find(x=>x.id==="b")._archivado, true, "y hay que poder decirlo en pantalla");
});
t("unir no truena con listas vacias", () => {
  assert.deepEqual(S.unirConArchivo(null, null), []);
  assert.deepEqual(S.unirConArchivo([{ id:"a" }], null).map(x=>x.id), ["a"]);
  assert.deepEqual(S.unirConArchivo(null, [{ id:"b" }]).map(x=>x.id), ["b"]);
});
t("un movimiento sin id no se pierde en la union", () => {
  // Deduplicar por id no puede desaparecer lo que no tiene id — ni del documento NI del archivo.
  assert.equal(S.unirConArchivo([{ importe:1 }, { importe:2 }], []).length, 2);
  const u = S.unirConArchivo([{ id:"a", importe:1 }], [{ importe:9 }, { importe:8 }]);
  assert.equal(u.length, 3, "un movimiento viejo sin id se quedaria fuera del balance para siempre");
  close(u.reduce((s,x)=>s+x.importe,0), 18, 0.01);
});

t("un archivo bien formado se acepta", () => {
  assert.equal(S.archivoValido({ version:1, mes:"2026-07", movimientos:[] }).ok, true);
});
t("uno de otra version NO se lee a ciegas", () => {
  // Leer un formato que no se conoce e interpretarlo igual es como llego el error de la v4 de
  // Manejo de Cortes: mejor decir que no se entiende.
  const r = S.archivoValido({ version:99, mes:"2026-07", movimientos:[] });
  assert.equal(r.ok, false);
  assert.ok(/versi/i.test(r.motivo||""));
});
t("uno sin movimientos o ilegible tampoco", () => {
  assert.equal(S.archivoValido(null).ok, false);
  assert.equal(S.archivoValido({ version:1, mes:"2026-07" }).ok, false);
  assert.equal(S.archivoValido("no soy json").ok, false);
});

t("la cobertura dice que meses del rango estan archivados y cuales faltan", () => {
  const c = S.coberturaArchivo("2026-07-01", "2026-09-30", ["2026-07","2026-08"], { "2026-07":true });
  assert.deepEqual(c.meses, ["2026-07","2026-08","2026-09"]);
  assert.deepEqual(c.archivados, ["2026-07","2026-08"]);
  assert.deepEqual(c.cargados, ["2026-07"]);
  assert.deepEqual(c.porCargar, ["2026-08"], "hay que poder decir que falta traer de la nube");
});
t("sin archivos, la cobertura no alarma", () => {
  const c = S.coberturaArchivo("2026-09-01", "2026-09-30", [], {});
  assert.deepEqual(c.archivados, []);
  assert.deepEqual(c.porCargar, []);
});

t("leer un archivo valida antes de usarlo", () => {
  const i = script.indexOf("async function leerArchivoMes(");
  assert.ok(i > -1, "falta la funcion que lee de Storage");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/archivoValido\(/.test(b), "un archivo de formato desconocido no se interpreta a ciegas");
  assert.ok(/alt=media/.test(b));
});

t("revisar compara contra el documento, y dice cuando ya no hay con que", () => {
  // Tras la fase 3 el mes ya no esta en el documento: el archivo es la unica copia. Inventar una
  // comparacion ahi seria reportar un OK que no significa nada.
  const i = script.indexOf("async function revisarArchivoMes(");
  assert.ok(i > -1);
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/soloArchivo/.test(b), "hay que distinguir 'cuadra' de 'no hay contra que comparar'");
  assert.ok(/verificarArchivo\(/.test(b));
  assert.ok(/leerArchivoMes\(mes, true\)/.test(b), "revisar tiene que releer, no usar la cache");
});
t("la fase 2 no altera el documento", () => {
  // Leer no escribe. Si estas funciones tocaran `state`, consultar un mes archivado podria
  // cambiar la contabilidad.
  ["async function leerArchivoMes(", "async function listarArchivos(", "async function verArchivoMes("].forEach(firma=>{
    const i = script.indexOf(firma);
    assert.ok(i > -1, "falta "+firma);
    let j = script.indexOf("{", i), d = 0, b = "";
    for (let k = j; k < script.length; k++) {
      if (script[k] === "{") d++;
      else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
    }
    const vivo = b.replace(/^\s*\/\/.*$/gm, "");
    assert.ok(!/\bsave\(\)/.test(vivo) && !/state\s*=/.test(vivo) && !/\.splice\(/.test(vivo),
      firma+" no puede modificar el estado");
  });
});
t("el panel de la nube existe y se puede consultar", () => {
  assert.ok(html.includes('id="archivoNubeBody"'));
  assert.ok(html.includes('id="archivoDetalle"'));
  assert.ok(/verArchivoMes\(/.test(script), "archivar sin poder consultar es perder de vista");
});

console.log("\n== archivar un mes: fase 1, escribir sin borrar ==");
// Todo el estado vive en UN documento con tope de 1 MiB y ya va al 44%. La fase 1 escribe el mes
// en Storage y lo VERIFICA contra el documento; no quita nada. Verificar antes de borrar —nunca
// al reves— es lo que separa un archivado de una perdida de datos.
const _stArch = () => ({
  weeks: [
    { id:"w1", gastos:[
        { id:"g1", fecha:"2026-07-03", importe:100.50, proveedor:"A" },
        { id:"g2", fecha:"2026-07-28", importe:200.25, proveedor:"B" },
        { id:"g3", fecha:"2026-08-01", importe:999.99, proveedor:"C" } ],
      cortes:[ { id:"c1", fecha:"2026-07-05", monto:50.10 } ],
      retiros:[ { id:"r1", fecha:"2026-07-09", monto:25.00 } ],
      aportaciones:[ { id:"a1", fecha:"2026-07-11", monto:10.00 } ] },
    { id:"w2", gastos:[ { id:"g4", fecha:"2026-07-30", importe:1.01, proveedor:"D" } ], cortes:[], retiros:[] },
  ],
});

t("el importe se lee del campo que le toca a cada tipo", () => {
  // Un gasto usa `importe`; cortes, retiros y aportaciones usan `monto`. Leer el campo
  // equivocado da cero y el archivo cuadraria contra un total falso.
  close(S._montoMovimiento({ importe:100.50 }, "gasto"), 100.50, 0.001);
  close(S._montoMovimiento({ monto:50.10 }, "corte"), 50.10, 0.001);
  close(S._montoMovimiento({ monto:25 }, "retiro"), 25, 0.001);
  close(S._montoMovimiento({ importe:10 }, "aportacion"), 10, 0.001);
  assert.equal(S._montoMovimiento(null, "gasto"), 0);
});

t("junta los movimientos del mes, de todas las semanas", () => {
  const m = S.movimientosDelMes(_stArch(), "2026-07");
  assert.deepEqual(m.map(x=>x.id).sort(), ["a1","c1","g1","g2","g4","r1"]);
  assert.ok(!m.some(x=>x.id==="g3"), "agosto no es julio");
});
t("cada movimiento recuerda su semana y su tipo", () => {
  // Sin eso no se puede devolver a su sitio, y un archivo que no se puede restaurar no es un
  // archivo: es un borrado con copia.
  const m = S.movimientosDelMes(_stArch(), "2026-07");
  const g4 = m.find(x=>x.id==="g4");
  assert.equal(g4._semana, "w2");
  assert.equal(g4._tipo, "gasto");
  assert.equal(m.find(x=>x.id==="c1")._tipo, "corte");
  assert.equal(m.find(x=>x.id==="a1")._tipo, "aportacion");
});
t("no se lleva un movimiento sin fecha", () => {
  // No hay forma de saber a que mes pertenece. Archivarlo seria desaparecerlo.
  const st = { weeks:[{ id:"w1", gastos:[{ id:"x", importe:5 }] }] };
  assert.deepEqual(S.movimientosDelMes(st, "2026-07"), []);
});
t("no truena con un estado vacio", () => {
  assert.deepEqual(S.movimientosDelMes(null, "2026-07"), []);
  assert.deepEqual(S.movimientosDelMes({ weeks:[] }, ""), []);
});

t("el resumen cuenta y suma por tipo", () => {
  const r = S.resumenArchivo(S.movimientosDelMes(_stArch(), "2026-07"));
  assert.equal(r.n, 6);
  close(r.porTipo.gasto.total, 301.76, 0.005);
  assert.equal(r.porTipo.gasto.n, 3);
  close(r.porTipo.corte.total, 50.10, 0.005);
  close(r.porTipo.retiro.total, 25.00, 0.005);
  close(r.porTipo.aportacion.total, 10.00, 0.005);
});

t("el archivo lleva version, mes, quien y cuando", () => {
  const a = S.construirArchivoMes(_stArch(), "2026-07", "Francisco");
  assert.equal(a.version, 1, "sin version, dentro de un año nadie sabe leerlo");
  assert.equal(a.mes, "2026-07");
  assert.equal(a.por, "Francisco");
  assert.ok(a.ts);
  assert.equal(a.movimientos.length, 6);
  assert.equal(a.resumen.n, 6);
});

t("verificar cuadra cuando el archivo esta completo", () => {
  const st = _stArch();
  const orig = S.movimientosDelMes(st, "2026-07");
  const leido = JSON.parse(JSON.stringify(S.construirArchivoMes(st, "2026-07", "F")));
  const v = S.verificarArchivo(leido, orig);
  assert.equal(v.ok, true, v.problemas.join(" / "));
  assert.deepEqual(v.problemas, []);
});
t("si falta un movimiento, NO cuadra", () => {
  const st = _stArch();
  const orig = S.movimientosDelMes(st, "2026-07");
  const leido = S.construirArchivoMes(st, "2026-07", "F");
  leido.movimientos = leido.movimientos.filter(x=>x.id!=="g2");
  const v = S.verificarArchivo(leido, orig);
  assert.equal(v.ok, false);
  assert.ok(v.problemas.join(" ").includes("g2"), "hay que decir CUAL falta");
});
t("si un importe cambio por un centavo, NO cuadra", () => {
  // Un centavo de diferencia es un archivo que no es el original. Redondear para que cuadre es
  // justo lo que nunca se debe hacer con datos contables.
  const st = _stArch();
  const orig = S.movimientosDelMes(st, "2026-07");
  const leido = S.construirArchivoMes(st, "2026-07", "F");
  leido.movimientos.find(x=>x.id==="g1").importe = 100.51;
  const v = S.verificarArchivo(leido, orig);
  assert.equal(v.ok, false);
  assert.ok(/total|suma/i.test(v.problemas.join(" ")));
});
t("si sobra un movimiento que no estaba, tampoco", () => {
  const st = _stArch();
  const orig = S.movimientosDelMes(st, "2026-07");
  const leido = S.construirArchivoMes(st, "2026-07", "F");
  leido.movimientos.push({ id:"intruso", _tipo:"gasto", _semana:"w1", fecha:"2026-07-15", importe:1 });
  assert.equal(S.verificarArchivo(leido, orig).ok, false);
});
t("un id cambiado se caza aunque el conteo y las sumas cuadren", () => {
  // El caso dificil: mismo numero de movimientos y misma suma, pero NO son los mismos. Solo lo
  // detecta comparar los ids uno a uno.
  const st = _stArch();
  const orig = S.movimientosDelMes(st, "2026-07");
  const leido = S.construirArchivoMes(st, "2026-07", "F");
  leido.movimientos.find(x=>x.id==="g1").id = "otro";
  const v = S.verificarArchivo(leido, orig);
  assert.equal(v.ok, false);
  const txt = v.problemas.join(" ");
  assert.ok(/g1/.test(txt) && /otro/.test(txt), "hay que decir cual falta y cual sobra");
});
t("un archivo ilegible no se da por bueno", () => {
  assert.equal(S.verificarArchivo(null, []).ok, false);
  assert.equal(S.verificarArchivo({}, [{ id:"x", _tipo:"gasto", importe:1 }]).ok, false);
});

// ── UX de Caja, Auditoría, SAT y Productos ──────────────────────────────────────
// Solo cambió DÓNDE están las cosas. Estas pruebas cuidan que cada campo y cada botón siga
// existiendo una sola vez (las funciones los buscan por id) y que lo plegado siga plegado.
const _pagina = id => { const i = html.indexOf(`id="page-${id}"`); const j = html.indexOf('<div class="container page" id="page-', i + 10); return html.slice(i, j < 0 ? undefined : j); };
t("UX Caja: una tarjeta con pestañas, el periodo en la conciliación y los estilos que faltaban", () => {
  const c = _pagina("caja");
  ["cajaFecha","cajaMonto","cajaStatus","retiroFecha","retiroMonto","retiroMotivo","retiroStatus","cortesJsonFile","cortesImportStatus","cajaRangoIni","cajaRangoFin","cajaBtnConsultar","cajaConciliacion"]
    .forEach(id => assert.equal(html.split(`id="${id}"`).length - 1, 1, id));
  ["importar","corte","retiro"].forEach(n => { assert.ok(c.includes(`data-cajapanel="${n}"`), n); assert.ok(c.includes(`data-cajatab="${n}"`), n); });
  assert.ok(c.indexOf('id="cajaRangoIni"') > c.indexOf("📊 Conciliación"), "el periodo vive en la conciliación");
  assert.ok(/\.form-label \{[^}]*display:block/.test(html) && /\.form-input \{[^}]*width:100%/.test(html), "Caja usaba clases sin estilo");
  assert.ok(/cajaTab\("importar"\)/.test(_cuerpoDe("_cajaArchivoElegido")), "soltar el archivo enseña la pestaña donde sale el resultado");
});
t("UX Auditoría: título, guía, y las correcciones plegadas bajo «Por corregir»", () => {
  const a = _pagina("reportes"), pend = a.slice(a.indexOf('id="audPendientes"'), a.indexOf("📈 Reporte de gastos"));
  ["cardRepetidos","cardImportes","cardComplementos","cardFechasDudosas"].forEach(id => assert.ok(pend.includes(`id="${id}"`), id));
  assert.ok(a.indexOf('id="cardLimpieza"') < a.indexOf('id="audPendientes"'));
  assert.ok(/getElementById\("audPendientes"\)[\s\S]{0,120}comp\.length\+imp\.length\+fech\.length\+reps\.length/.test(_cuerpoDe("renderLimpieza")), "solo se ve si hay algo dentro");
});
t("UX SAT: dos pasos, Excel y PDF plegados, cada control una sola vez", () => {
  const s = _pagina("sat");
  ["satXmlFiles","satExcelFile","satPdfFile","satFechaIni","satFechaFin","satRfcPropio","satMesGuardado","btnBorrarMesCfdi","cfdisStoreBody","cfdisStoreResumen","cfdisDescartadosCard","cfdiPreciosBody","nominaBody","btnSatExport","btnSatLimpiar","satStatus","satXmlReporte","satOkBody"]
    .forEach(id => assert.equal(html.split(`id="${id}"`).length - 1, 1, id));
  assert.ok(s.indexOf("1 · Sube los CFDI del SAT") < s.indexOf("2 · Concilia un mes"));
  const plegado = id => { const i = s.indexOf(`id="${id}"`), d = s.lastIndexOf("<details", i), c = s.lastIndexOf("</details>", i); return d > c; };
  ["satExcelFile","satPdfFile","satRfcPropio","cfdiPreciosBody","nominaBody","cfdisStoreBody","satOkBody"].forEach(id => assert.ok(plegado(id), id + " va plegado"));
  assert.ok(!plegado("satXmlFiles") && !plegado("satMesGuardado"), "lo principal queda a la vista");
});
t("UX Productos: botones por fila solo en «Por revisar», fechas legibles y ayuda por pestaña", () => {
  const ing = require("fs").readFileSync(require("path").join(__dirname, "../assets/ingredients.js"), "utf8");
  assert.ok(/const shortcuts=view==='revision'\?atajos:''/.test(ing));
  assert.ok(/<summary>Ver presentaciones, proveedor e historial<\/summary>\$\{atajosDentro\}/.test(ing), "fuera de «Por revisar» los botones siguen dentro del detalle");
  assert.ok(/Última factura: \$\{e\(fechaCorta\(w\.fecha\)\)\}/.test(ing));
  ["revision","ingredientes","omitidos","consulta","fusion"].forEach(k => assert.ok(new RegExp(k + ":'[^']{20,}'").test(ing), k));
});
t("las guías «¿Cómo se usa?» recuerdan si se cerraron, sin depender de que haya localStorage", () => {
  const g = _cuerpoDe("initGuias");
  assert.ok(/try\{[^}]*localStorage\.getItem/.test(g) && /try\{[^}]*localStorage\.setItem/.test(g));
  ["caja","auditoria","sat"].forEach(n => assert.ok(html.includes(`data-guia="${n}"`), n));
});
t("Espacio y archivo tiene su propia entrada y ya no vive dentro de Usuarios", () => {
  // Al fondo de «Usuarios» nadie lo encontraba, y el índice no lo mencionaba.
  const modal = id => { const i = html.indexOf(`id="${id}"`); const j = html.indexOf('<div class="modal-overlay"', i + 10); return html.slice(i, j < 0 ? undefined : j); };
  const usuarios = modal("adminModal"), archivo = modal("archivoModal");
  ["medidorEstado", "archivoBody", "archivoNubeBody", "liberarBody", "respaldosLista", "btnMigrarRespaldos"].forEach(id => {
    assert.ok(archivo.includes(`id="${id}"`), `${id} está en Espacio y archivo`);
    assert.ok(!usuarios.includes(`id="${id}"`), `${id} ya no está en Usuarios`);
  });
  assert.ok(usuarios.includes('id="adminUserList"'), "Usuarios sigue con sus cuentas");
  const abrir = _cuerpoDe("abrirArchivoModal");
  assert.ok(/currentRole !== "admin"\) return/.test(abrir), "solo admin");
  ["pintarMedidorEstado()", "renderRespaldos()", "renderArchivoMeses()", "renderArchivosEnNube()"].forEach(f => assert.ok(abrir.includes(f), f));
  assert.ok(!/renderArchivoMeses|pintarMedidorEstado/.test(_cuerpoDe("abrirAdminModal")), "Usuarios ya no lo pinta");
  assert.ok(/btnArch\.onclick = \(\) => abrirArchivoModal\(\);/.test(html), "entrada en el índice lateral");
  assert.ok(/label: "📦 Espacio y archivo", action: abrirArchivoModal/.test(html), "y en el menú del usuario");
  assert.ok(/id="rsEspacioCard"[\s\S]{0,900}onclick="abrirArchivoModal\(\)"/.test(html), "la tarjeta del Resumen lleva directo");
});
t("la ventana protege el mes actual y los 2 anteriores; lo de antes se puede liberar", () => {
  // Con 4, en noviembre quedaba protegido todo desde julio —toda la historia— y el documento
  // llegó al 82 % sin un mes liberable. Bajarla no salta ningún resguardo: liberar sigue pidiendo
  // archivo en la nube, revisión que cuadre en ese momento, respaldo comprobado y teclear el mes.
  const V = vm.runInContext("ARCHIVO_VENTANA_MESES", sandbox);
  assert.equal(V, 2);
  const st = { weeks:[{ id:"w", gastos:["2026-07","2026-08","2026-09","2026-10","2026-11"].map((m,i) => ({ id:"g"+i, fecha:m+"-10", importe:1 })) }] };
  assert.deepEqual(S.mesesArchivables(st, "2026-11-27", V), ["2026-07", "2026-08"]);
});
t("los meses archivables son los de FUERA de la ventana", () => {
  const st = _stArch();
  // Ventana de 3 meses desde el 30 de septiembre: entran julio, agosto y septiembre.
  assert.deepEqual(S.mesesArchivables(st, "2026-09-30", 3), []);
  // Con ventana de 1 mes desde el 30 de septiembre se conservan agosto y septiembre; julio sale.
  assert.deepEqual(S.mesesArchivables(st, "2026-09-30", 1), ["2026-07"]);
});
t("nunca se propone archivar el mes en curso", () => {
  // Archivar lo que se esta capturando es pedir un conflicto de sincronizacion. Con ventana 0 el
  // limite es el mes de hoy, asi que el mes en curso queda fuera por definicion.
  const st = { weeks:[{ id:"w1", gastos:[
    { id:"g", fecha:"2026-09-15", importe:1 }, { id:"h", fecha:"2026-08-15", importe:1 } ] }] };
  assert.deepEqual(S.mesesArchivables(st, "2026-09-30", 0), ["2026-08"]);
});

t("el archivado relee de Storage, no se cree lo que acaba de construir", () => {
  // Comparar contra el objeto en memoria no probaria nada: lo que hay que demostrar es que el
  // archivo QUE QUEDO EN LA NUBE se puede volver a leer y dice lo mismo.
  const i = script.indexOf("async function archivarMes(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  // Ojo: quitar todo lo que siga a "//" se come las URLs (https://...). Solo lineas completas.
  const vivo = b.replace(/^\s*\/\/.*$/gm, "");
  assert.ok(/alt=media/.test(vivo), "hay que releerlo de Storage");
  assert.ok(/verificarArchivo\(\s*leido/.test(vivo),
    "verificar el objeto que se acaba de construir en memoria no prueba nada");
  const subir = vivo.indexOf("uploadType=media");
  const releer = vivo.indexOf("alt=media");
  const verificar = vivo.indexOf("verificarArchivo(");
  assert.ok(subir > -1 && releer > subir && verificar > releer,
    "el orden es subir -> releer -> verificar, y no otro");
});
t("el archivado no toca el estado", () => {
  // Es lo que hace segura a la fase 1 en produccion: el peor caso es un archivo de mas.
  const i = script.indexOf("async function archivarMes(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  // Ojo: quitar todo lo que siga a "//" se come las URLs (https://...). Solo lineas completas.
  const vivo = b.replace(/^\s*\/\/.*$/gm, "");
  assert.ok(!/\bsave\(\)/.test(vivo) && !/\.splice\(/.test(vivo) && !/state\s*=/.test(vivo),
    "la fase 1 escribe y verifica; quitar es la fase 3");
});
t("si la verificacion falla, se dice y no se da por bueno", () => {
  const i = script.indexOf("async function archivarMes(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/const v = verificarArchivo\(/.test(b) && /if\(!v\.ok\)\{/.test(b),
    "un archivo que no cuadra no puede reportarse como listo");
  assert.ok(/v\.problemas/.test(b), "y hay que decir QUE no cuadro");
});
t("el mes en curso no se ofrece para archivar", () => {
  const i = script.indexOf("async function renderArchivoMeses(");
  assert.ok(i > -1);
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/mesActual/.test(b), "archivar lo que se esta capturando es pedir un conflicto");
});
t("la fase 1 NO borra del documento", () => {
  // Es la propiedad que la hace segura de correr en produccion. Si esta funcion tocara `state`,
  // dejaria de serlo.
  const i = script.indexOf("function construirArchivoMes(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(!/state\s*=|\.splice\(|delete /.test(b), "construir el archivo no puede modificar nada");
});
t("subir verifica ANTES de darlo por bueno", () => {
  const i = script.indexOf("async function archivarMes(");
  assert.ok(i > -1, "falta la funcion que orquesta la fase 1");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/verificarArchivo\(/.test(b), "subir sin releer no prueba que el archivo sirva");
  assert.ok(/currentRole!=="admin"/.test(b));
});
console.log("\n== fase 3: liberar un mes del documento ==");
// La unica fase que quita. Estas pruebas fijan las dos reglas que la hacen defendible: que el
// registro y el borrado lleguen juntos, y que el archivo se verifique en el instante de liberar.

const _doc = () => ({ budget:{}, weeks:[
  { id:"w1", gastos:[{ id:"g1", fecha:"2026-04-05", importe:100 }, { id:"g2", fecha:"2026-05-05", importe:200 }],
             cortes:[{ id:"c1", fecha:"2026-04-20", monto:50 }], retiros:[], aportaciones:[] },
  { id:"w2", gastos:[{ id:"g3", fecha:"2026-04-28", importe:300 }, { id:"sf", importe:999 }],
             cortes:[], retiros:[{ id:"r1", fecha:"2026-04-29", monto:10 }], aportaciones:[] } ]});

t("liberar un mes quita sus movimientos de TODAS las semanas y de los cuatro tipos", () => {
  const st = _doc();
  const r = S.quitarMesDelDocumento(st, "2026-04");
  assert.equal(r.ok, true);
  assert.equal(r.quitados, 4, "g1, c1, g3 y r1");
  assert.deepEqual(st.weeks[0].gastos.map(g=>g.id), ["g2"], "mayo se queda");
  assert.deepEqual(st.weeks[0].cortes, []);
  assert.deepEqual(st.weeks[1].retiros, []);
});
t("un movimiento sin fecha NO se lo lleva nadie", () => {
  // No hay forma de saber de que mes es. Llevarselo seria desaparecerlo, y es la misma regla que
  // usa movimientosDelMes para no contarlo: si no entra al archivo, no puede salir del documento.
  const st = _doc();
  S.quitarMesDelDocumento(st, "2026-04");
  assert.ok(st.weeks[1].gastos.some(g=>g.id==="sf"), "el que no tiene fecha se queda donde esta");
});
t("un mes mal escrito no quita nada", () => {
  ["", "2026", "abril", "2026-4", "2026-04-01", null].forEach(m=>{
    const st = _doc();
    const r = S.quitarMesDelDocumento(st, m);
    assert.equal(r.ok, false, `mes=${JSON.stringify(m)}`);
    assert.equal(st.weeks[0].gastos.length, 2, "ni uno");
  });
});
t("el registro guarda lo suficiente para explicar el hueco despues", () => {
  const reg = S.registroLiberacion("2026-04", { n:4, porTipo:{ gasto:{n:2,total:400} } }, "Ana", "2026-10-02T12:00:00Z");
  assert.equal(reg.mes, "2026-04");
  assert.equal(reg.n, 4);
  assert.equal(reg.porTipo.gasto.total, 400);
  assert.equal(reg.por, "Ana");
  assert.ok(reg.ts && reg.v, "sin version ni fecha, dentro de un ano nadie sabe que es esto");
});

t("entre quitar y guardar NO puede haber un await", () => {
  // Es lo que hace que el borrado y su registro lleguen al documento en la MISMA escritura. Con un
  // await en medio, otra cosa puede guardar primero y dejar un mes borrado sin constancia.
  const b = _cuerpoDe("liberarMes");
  const i = b.indexOf("quitarMesDelDocumento(");
  const j = b.indexOf("save()");
  assert.ok(i > -1 && j > i, "el orden es quitar y luego guardar");
  // Desde el PRINCIPIO de su linea: un `await` puesto delante de la llamada queda fuera si se
  // mira solo desde el nombre de la funcion, y es justo donde alguien lo pondria.
  const desde = b.lastIndexOf("\n", i) + 1;
  assert.ok(!/\bawait\b/.test(b.slice(desde, j)), "hay un await entre el borrado y el guardado");
  assert.ok(b.slice(i, j).includes("mesesLiberados"), "el registro se escribe antes de ese save()");
});
t("liberar vuelve a verificar: no reusa el palomazo de ayer", () => {
  const b = _cuerpoDe("liberarMes");
  assert.ok(/await previaLiberacion\(/.test(b),
    "previaLiberacion es la que vuelve a bajar el archivo y compararlo ahora mismo");
  assert.ok(b.indexOf("previaLiberacion(") < b.indexOf("quitarMesDelDocumento("),
    "primero se comprueba, luego se quita");
  assert.ok(/estado\.puede/.test(b), "y no se quita si la puerta dice que no");
});
t("previaLiberacion revisa de verdad, no se cree lo que ya tenia", () => {
  const b = _cuerpoDe("previaLiberacion");
  assert.ok(/revisarArchivoMes\(/.test(b), "revisarArchivoMes baja el archivo otra vez");
  assert.ok(/estadoLiberacion\(/.test(b), "y la respuesta pasa por la misma puerta");
});
t("al borrado NO se llega desde ningun boton: solo por la confirmacion", () => {
  // Un onclick directo a liberarMes se saltaria el teclear-el-mes y el respaldo previo.
  const manejadores = [...html.matchAll(/\bon\w+\s*=\s*"([^"]*)"/g)].map(m=>m[1]).join(" ");
  assert.ok(!/liberarMes\s*\(/.test(manejadores), "apareció un camino que se salta la confirmacion");
  assert.ok(/confirmarLiberar\s*\(/.test(manejadores), "y el camino bueno tiene que existir");
});
t("la vista no ejecuta: solo pinta lo que pasaria", () => {
  const b = _cuerpoDe("renderLiberar");
  assert.ok(/previaLiberacion\(/.test(b));
  assert.ok(!/liberarMes\(/.test(b), "pintar la tabla no puede borrar nada");
  assert.ok(/confirmarLiberar\(/.test(b), "el boton de cada fila va a la confirmacion");
  assert.ok(/estado\.puede\n?\s*\?/.test(b) || /p\.estado\.puede/.test(b),
    "el boton solo aparece cuando la puerta dice que si");
});
t("confirmar obliga a escribir el mes, no a apretar Aceptar", () => {
  const b = _cuerpoDe("confirmarLiberar");
  assert.ok(/prompt\(/.test(b), "un confirm() de Aceptar/Cancelar se aprieta sin leer");
  assert.ok(/!==\s*mes/.test(b), "y lo tecleado tiene que compararse contra el mes");
  assert.ok(/escribe el mes/i.test(b),
    "pedir que se escriba el mes sin decirlo en el cuadro es una puerta que nadie sabe abrir");
  assert.ok(b.indexOf("prompt(") < b.indexOf("liberarMes("), "primero se pregunta, luego se borra");
  assert.ok(/await previaLiberacion\(/.test(b),
    "entre que se pinto la tabla y este clic pudieron pasar minutos: hay que volver a preguntar");
});
t("tras liberar se repinta TODO lo que lee del estado", () => {
  // Liberar 2026-04 dejo la tabla "Meses ya archivados" diciendo "si, 20 movimiento(s) en el
  // documento" tres lineas arriba de un Revisar que decia que ese mes ya no estaba. Las dos salian
  // de la misma pantalla. Repintar solo lo que se estaba mirando no alcanza.
  const b = _cuerpoDe("confirmarLiberar");
  const exito = b.slice(b.indexOf("liberado"));
  ["renderArchivosEnNube", "renderArchivoMeses", "renderLiberar", "pintarMedidorEstado"].forEach(f=>{
    assert.ok(new RegExp(f + "\\s*\\(").test(exito), `${f} no se repinta: su pantalla queda mintiendo`);
  });
});
t("la seccion no dice que no hay boton, porque si lo hay", () => {
  const i = html.indexOf("Liberar un mes del documento");
  assert.ok(i > -1);
  const encabezado = html.slice(i, i + 400);
  assert.ok(!/sin bot[oó]n/i.test(encabezado),
    "el titulo se quedo diciendo que no se puede ejecutar cuando ya se puede");
});
t("el respaldo va ANTES de quitar, y si falla no se quita", () => {
  const b = _cuerpoDe("liberarMes");
  assert.ok(b.indexOf("respaldoAntesDeLiberar(") < b.indexOf("quitarMesDelDocumento("),
    "respaldar despues de borrar no respalda nada");
  assert.ok(/if\(!resp\.ok\) return/.test(b), "un borrado cuyo respaldo fallo es un borrado a secas");
});
t("el respaldo se RELEE: guardarRespaldo contesta igual si ya existia", () => {
  const b = _cuerpoDe("respaldoAntesDeLiberar");
  assert.ok(b.indexOf("guardarRespaldo(") < b.indexOf("leerRespaldo("), "primero guardar, luego releer");
  assert.ok(/hay !== esperados/.test(b),
    "no basta que el respaldo exista: tiene que traer los movimientos que van a salir");
});

// Y ahora el camino completo, con la red simulada: es la funcion que borra contabilidad.
const _docLib = () => ({ budget:{}, weeks:[
  { id:"w1", gastos:[{ id:"g1", fecha:"2026-04-05", importe:100 }, { id:"g2", fecha:"2026-09-05", importe:200 }],
             cortes:[{ id:"c1", fecha:"2026-04-20", monto:50 }], retiros:[], aportaciones:[] } ]});

// Un fetch que contesta como Storage: el listado trae el mes, y el archivo es el que construye la
// propia app a partir del documento — asi la verificacion es real, no un sello de goma.
const _storageCon = (archivoJson) => async (u) => {
  if(/\/o\?/.test(u) && !/alt=media/.test(u))
    return { ok:true, status:200, json: async () => ({ items:[{ name:"archivo/2026-04.json" }] }) };
  return { ok:true, status:200, json: async () => archivoJson };
};

tAsyncQ("liberar un mes quita sus movimientos Y deja constancia, en la misma guardada", async () => {
  const st = _docLib();
  S.state = st;
  const archivo = S.construirArchivoMes(st, "2026-04", "Prueba");
  let guardadas = 0; const realSave = S.save; S.save = () => { guardadas++; };
  const realFetch = S.fetch; S.fetch = _storageCon(archivo);
  // El respaldo que se guarda es una copia del estado de ANTES: eso es lo que debe releerse.
  const copia = JSON.parse(JSON.stringify(st));
  const rG = S.guardarRespaldo, rL = S.leerRespaldo;
  S.guardarRespaldo = async () => ({}); S.leerRespaldo = async () => copia;
  vm.runInContext("_archivosEnStorage = null; _archivosError = ''; _archivosParciales = '';", sandbox);
  try {
    const r = await S.liberarMes("2026-04");
    assert.equal(r.ok, true, r.motivo);
    assert.equal(r.quitados, 2, "g1 y c1");
    assert.ok(/antes-de-liberar-2026-04$/.test(r.registro.respaldo),
      "el registro tiene que decir DONDE quedo la copia de antes");
    assert.deepEqual(st.weeks[0].gastos.map(g=>g.id), ["g2"], "septiembre no se toca");
    assert.deepEqual(st.weeks[0].cortes, []);
    assert.equal(st.mesesLiberados.length, 1, "sin registro, el hueco no se puede explicar");
    assert.equal(st.mesesLiberados[0].mes, "2026-04");
    assert.equal(st.mesesLiberados[0].n, 2);
    assert.equal(guardadas, 1, "una sola escritura: el borrado y su registro viajan juntos");
  } finally { S.save = realSave; S.fetch = realFetch; S.guardarRespaldo = rG; S.leerRespaldo = rL; }
});

tAsyncQ("si el respaldo no se puede comprobar, NO se quita nada", async () => {
  // guardarRespaldo contesta lo mismo ante un 409 (ese id ya existia) que ante un guardado nuevo.
  // Creerle sin releer dejaria borrar con un respaldo que no se escribio.
  const casos = [
    ["guardarRespaldo truena",   { g: async () => { throw new Error("Firestore respondió 403"); }, l: async () => null }],
    ["el respaldo no se relee",  { g: async () => ({}), l: async () => { throw new Error("sin red"); } }],
    ["lo releido no es un estado", { g: async () => ({}), l: async () => ({ cualquier: "cosa" }) }],
    ["el respaldo no trae el mes", { g: async () => ({}), l: async () => ({ weeks: [{ id:"w", gastos:[], cortes:[], retiros:[], aportaciones:[] }] }) }],
  ];
  for(const [nombre, { g, l }] of casos){
    const st = _docLib(); S.state = st;
    const archivo = S.construirArchivoMes(st, "2026-04", "Prueba");
    let guardadas = 0; const realSave = S.save; S.save = () => { guardadas++; };
    const realFetch = S.fetch; S.fetch = _storageCon(archivo);
    const rG = S.guardarRespaldo, rL = S.leerRespaldo;
    S.guardarRespaldo = g; S.leerRespaldo = l;
    vm.runInContext("_archivosEnStorage = null; _archivosError = ''; _archivosParciales = '';", sandbox);
    try {
      const r = await S.liberarMes("2026-04");
      assert.equal(r.ok, false, nombre);
      assert.equal(st.weeks[0].gastos.length, 2, `${nombre}: ni un movimiento salio`);
      assert.ok(!st.mesesLiberados, `${nombre}: ni se invento un registro`);
      assert.equal(guardadas, 0, `${nombre}: no se guardo nada`);
    } finally { S.save = realSave; S.fetch = realFetch; S.guardarRespaldo = rG; S.leerRespaldo = rL; }
  }
});

tAsyncQ("si el archivo YA NO cuadra, no se quita nada", async () => {
  // El caso real: se archivo el mes, y despues alguien corrigio un gasto de ese mes. El ✅ de
  // entonces ya no vale, y es justo cuando borrar seria perder el dato corregido.
  const st = _docLib();
  S.state = st;
  const archivo = S.construirArchivoMes(st, "2026-04", "Prueba");
  st.weeks[0].gastos.push({ id:"g9", fecha:"2026-04-30", importe:777 });   // corregido DESPUES
  let guardadas = 0; const realSave = S.save; S.save = () => { guardadas++; };
  const realFetch = S.fetch; S.fetch = _storageCon(archivo);
  vm.runInContext("_archivosEnStorage = null; _archivosError = ''; _archivosParciales = '';", sandbox);
  try {
    const r = await S.liberarMes("2026-04");
    assert.equal(r.ok, false);
    assert.ok(/revisar/i.test(r.motivo), `motivo: ${r.motivo}`);
    assert.equal(st.weeks[0].gastos.length, 3, "ni un movimiento salio");
    assert.ok(!st.mesesLiberados, "ni se invento un registro");
    assert.equal(guardadas, 0, "y no se guardo nada");
  } finally { S.save = realSave; S.fetch = realFetch; }
});

tAsyncQ("un mes dentro de la ventana no se libera aunque todo lo demas este bien", async () => {
  // El mes ANTERIOR al de hoy: siempre queda dentro de la ventana, sea cual sea la fecha en que
  // corra la prueba. Con un mes fijo, la prueba caducaba sola cuando ese mes salía de la ventana.
  const _d = new Date(); _d.setDate(1); _d.setMonth(_d.getMonth() - 1);
  const MES = `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, "0")}`;
  const st = { budget:{}, weeks:[{ id:"w1", gastos:[{ id:"g1", fecha:`${MES}-05`, importe:100 }],
    cortes:[], retiros:[], aportaciones:[] }] };
  S.state = st;
  const realFetch = S.fetch;
  S.fetch = async (u) => (/\/o\?/.test(u) && !/alt=media/.test(u)
    ? { ok:true, status:200, json: async () => ({ items:[{ name:`archivo/${MES}.json` }] }) }
    : { ok:true, status:200, json: async () => S.construirArchivoMes(st, MES, "Prueba") });
  vm.runInContext("_archivosEnStorage = null; _archivosError = ''; _archivosParciales = '';", sandbox);
  try {
    const r = await S.liberarMes(MES);
    assert.equal(r.ok, false);
    assert.ok(/Mes reciente \(el actual y los \d+ anteriores\)/.test(r.motivo), `motivo: ${r.motivo}`);
    assert.equal(st.weeks[0].gastos.length, 1);
  } finally { S.fetch = realFetch; }
});

tAsyncQ("un operativo no puede liberar nada", async () => {
  const st = _docLib(); S.state = st;
  vm.runInContext('currentRole = "operativo";', sandbox);
  try {
    const r = await S.liberarMes("2026-04");
    assert.equal(r.ok, false);
    // Un ok:false a secas lo da tambien cualquier otra puerta: hay que exigir que sea ESTA.
    assert.ok(/administrador/i.test(r.motivo), `motivo: ${r.motivo}`);
    assert.ok(!r.previa, "el gate de rol corta antes de siquiera mirar la nube");
    assert.equal(st.weeks[0].gastos.length, 2, "ni un movimiento salio");
  } finally { vm.runInContext('currentRole = "admin";', sandbox); }
});

console.log("\n== ningun boton apunta al vacio ==");
// En una app de un solo archivo, sin bundler ni linter, un onclick con el nombre equivocado es un
// boton que no hace nada y no avisa: el ReferenceError se queda en la consola, que nadie mira.
// Asi vivio "Revisar ingredientes para FORX" — un boton que nunca funciono, en ningun commit.

t("todo manejador on* apunta a una funcion que existe", () => {
  // Las lineas de comentario se quitan ENTERAS: cortar desde "//" se come las URLs, y aqui ademas
  // hay comentarios que documentan un onclick de ejemplo.
  const limpio = html.slice(0, html.indexOf("<script>")) + script.replace(/^\s*\/\/.*$/gm, "");
  const decl = new Set();
  for (const m of script.matchAll(/(?:^|\n)\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)) decl.add(m[1]);
  for (const m of script.matchAll(/(?:^|\n)\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\()/g)) decl.add(m[1]);
  for (const m of script.matchAll(/\bwindow\.([A-Za-z_$][\w$]*)\s*=/g)) decl.add(m[1]);   // window.X = (…)=>{}
  const GLOBALES = new Set(["alert","confirm","prompt","parseInt","parseFloat","Number","String",
    "Boolean","JSON","Math","Date","console","event","window","document","setTimeout","setInterval",
    "clearTimeout","encodeURIComponent","decodeURIComponent","isNaN","Array","Object","fetch","URL",
    "Blob","FileReader","requestAnimationFrame","firebase",
    "if","for","while","switch","return","typeof","catch","new","delete","void","function","this","else","do","try"]);
  const sinResolver = new Map();
  let llamadas = 0;
  for (const m of limpio.matchAll(/\bon(?:click|change|input|submit|keyup|keydown|blur|focus|load|error|mouseover|mouseout)\s*=\s*"([^"]*)"/g)) {
    // (?<![.\w$]) deja fuera las llamadas a metodos (x.replace(...), window._openThumb(...)).
    for (const c of m[1].matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
      llamadas++;
      if (GLOBALES.has(c[1]) || decl.has(c[1])) continue;
      sinResolver.set(c[1], (sinResolver.get(c[1]) || 0) + 1);
    }
  }
  assert.ok(llamadas > 300, `solo encontre ${llamadas} llamadas en manejadores: el extractor se quedo ciego`);
  assert.deepEqual([...sinResolver.keys()], [],
    "estos on* llaman a algo que no existe: el boton truena al apretarlo y solo se ve en la consola");
});

console.log("\n== la ventana de retencion, conectada ==");
// Existia mesesArchivables, estaba probada, aplicaba bien el limite... y NADIE la llamaba: la
// pantalla le ponia boton a todos los meses menos el actual. La ventana de 4 meses era una
// intencion escrita, no una regla. Mientras la fase 1 solo escribe eso es inofensivo; el dia que
// el boton tambien quite, deja de serlo.
// estadoLiberacion es la puerta por la que la fase 3 tendra que pasar, y estas pruebas la fijan
// antes de que exista.

t("un mes reciente no se libera ni archivado ni verificado", () => {
  // La ventana va primero a proposito: es la unica condicion que no depende de que algo haya
  // salido bien. Si cediera ante "ya esta archivado y verificado", no seria una ventana.
  const r = S.estadoLiberacion("2026-09", ["2026-04","2026-05"], ["2026-09"], true);
  assert.equal(r.puede, false);
  assert.ok(/Mes reciente \(el actual y los \d+ anteriores\)/.test(r.motivo), "y hay que decir POR QUE: un no sin motivo se salta a mano");
});
t("un mes viejo pero sin archivo tampoco", () => {
  const r = S.estadoLiberacion("2026-04", ["2026-04","2026-05"], [], true);
  assert.equal(r.puede, false);
  assert.ok(/nube/.test(r.motivo));
});
t("archivado y fuera de la ventana NO basta: falta revisarlo", () => {
  // Entre que se escribio el archivo y hoy alguien pudo corregir un gasto de ese mes.
  const r = S.estadoLiberacion("2026-04", ["2026-04"], ["2026-04"], undefined);
  assert.equal(r.puede, false);
  assert.ok(/revisar/i.test(r.motivo));
});
t("no saber si cuadra nunca vale por un si", () => {
  // El valor por defecto de un dato que no se consulto no puede ser "adelante".
  [undefined, null, false, "ok", 1, {}].forEach(v=>{
    assert.equal(S.estadoLiberacion("2026-04", ["2026-04"], ["2026-04"], v).puede, false,
      `verificado=${JSON.stringify(v)} no es un si`);
  });
});
t("con las tres condiciones cumplidas, si", () => {
  const r = S.estadoLiberacion("2026-04", ["2026-04"], ["2026-04"], true);
  assert.equal(r.puede, true);
});
t("un mes mal escrito no se cuela", () => {
  [undefined, "", "2026", "abril", "2026-4", "2026-04-01"].forEach(m=>{
    assert.equal(S.estadoLiberacion(m, [m], [m], true).puede, false, `mes=${JSON.stringify(m)}`);
  });
});
t("sin listas, no se libera nada", () => {
  assert.equal(S.estadoLiberacion("2026-04", null, null, true).puede, false);
});
t("'no pude preguntar a la nube' no es 'no hay nada archivado'", () => {
  // listarArchivos devolvia [] cuando el listado fallaba, asi que la pantalla decia "Todavia no
  // hay ningun mes archivado" justo debajo de un archivado con ✅. Confundir no-se con no-hay es
  // la misma mentira que ya conto esta pantalla una vez.
  const noSe = S.estadoLiberacion("2026-04", ["2026-04"], null, true);
  const noHay = S.estadoLiberacion("2026-04", ["2026-04"], [], true);
  assert.equal(noSe.puede, false);
  assert.equal(noHay.puede, false);
  assert.notEqual(noSe.motivo, noHay.motivo, "los dos son 'no', pero por razones distintas y se arreglan distinto");
  assert.ok(/no se pudo consultar/i.test(noSe.motivo));
});
t("la pantalla no convierte un fallo del listado en 'no esta archivado'", () => {
  const b = _cuerpoDe("renderArchivoMeses");
  assert.ok(/_archivosError\s*\?\s*null/.test(b),
    "con [] la columna diria que un mes archivado no lo esta");
});
t("un aviso .status escrito como innerHTML nace visible", () => {
  // .status trae display:none en el CSS; setStatus lo muestra poniendo el.style.display="block"
  // desde JS. Un <div class="status ..."> inyectado como innerHTML no pasa por ahi: se genera y
  // no se ve. Asi nacio invisible el aviso de "no se pudo consultar la nube", y la pantalla quedo
  // en blanco — que es peor que el mensaje equivocado que veniamos de arreglar.
  const css = html.slice(0, html.indexOf("<script>"));
  assert.ok(/\.status\s*\{[^}]*display:\s*none/.test(css),
    "si .status dejara de estar oculto por defecto, esta prueba ya no haria falta");
  const divs = [...script.matchAll(/<div class="status [^"]*"([^>]*)>/g)];
  assert.ok(divs.length > 0, "el extractor se quedo ciego");
  divs.forEach(d=>{
    assert.ok(/display\s*:\s*block/.test(d[1]),
      `este aviso se escribe como innerHTML y no se veria: ${d[0].slice(0,80)}`);
  });
});
console.log("\n== el listado de Storage se denego: preguntar mes por mes ==");
// En produccion /o?prefix= devolvio 403 mientras bajar archivo/2026-09.json funcionaba sin
// problema: listar es una operacion aparte, con su propio permiso. Quedarse ciego ahi hacia que la
// pantalla dijera "Todavia no hay ningun mes archivado" justo debajo de un archivado con ✅.
// Estas pruebas corren listarArchivos de verdad, con fetchStorage espiado.
const _leerVar = (n) => vm.runInContext(n, sandbox);
const _ponerVar = (n, v) => vm.runInContext(`${n} = ${JSON.stringify(v)};`, sandbox);
const _conFetch = async (impl, fn) => {
  const real = S.fetch;
  S.fetch = impl;
  _ponerVar("_archivosEnStorage", null); _ponerVar("_archivosError", ""); _ponerVar("_archivosParciales", "");
  try { return await fn(); } finally { S.fetch = real; }
};

tAsyncQ("el listado pide UNA carpeta, no el bucket entero", async () => {
  // Sin delimiter el permiso que se evalua es otro, mas amplio, y la regla de archivo/ no lo cubre.
  let url = "";
  await _conFetch(async (u) => { url = u; return { ok:true, status:200, json: async () => ({ items: [] }) }; },
    async () => { await S.listarArchivos(true); });
  assert.ok(/[?&]delimiter=%2F/.test(url), `la llamada fue a ${url}`);
  assert.ok(/[?&]prefix=archivo%2F/.test(url));
});

tAsyncQ("si el listado se deniega, se pregunta mes por mes", async () => {
  S.state = { budget:{}, weeks:[{ id:"w", gastos:[
    { id:"a", fecha:"2026-07-10", importe:1 }, { id:"b", fecha:"2026-08-10", importe:1 } ] }] };
  const pedidas = [];
  const meses = await _conFetch(async (u) => {
    if(/\/o\?/.test(u)) return { ok:false, status:403 };          // el listado, denegado
    pedidas.push(u);
    return { ok: /2026-08/.test(u), status: /2026-08/.test(u) ? 200 : 404 };
  }, async () => S.listarArchivos(true));
  assert.deepEqual(meses, ["2026-08"], "agosto existe, julio no");
  assert.equal(pedidas.length, 2, "una pregunta por mes cerrado, ni mas ni menos");
  assert.ok(pedidas.every(u => !/alt=media/.test(u)),
    "sin alt=media se pide la ficha del objeto, no el archivo entero: preguntar tiene que ser barato");
});

tAsyncQ("preguntar mes por mes NO se reporta como fallo, pero si se avisa", async () => {
  // Es la diferencia entre "no pude" y "pude por otro camino". La pantalla tiene que poder decir
  // cual de las dos, porque se arreglan distinto.
  S.state = { budget:{}, weeks:[{ id:"w", gastos:[{ id:"a", fecha:"2026-08-10", importe:1 }] }] };
  await _conFetch(async (u) => (/\/o\?/.test(u) ? { ok:false, status:403 } : { ok:true, status:200 }),
    async () => S.listarArchivos(true));
  assert.equal(_leerVar("_archivosError"), "", "hubo respuesta: no es un fallo que ocultar la lista");
  assert.ok(/403/.test(_leerVar("_archivosParciales")), "pero si hay que decir que el listado esta denegado");
});

tAsyncQ("si el listado SI funciona, no se pregunta mes por mes", async () => {
  S.state = { budget:{}, weeks:[{ id:"w", gastos:[{ id:"a", fecha:"2026-08-10", importe:1 }] }] };
  let extras = 0;
  const meses = await _conFetch(async (u) => {
    if(/\/o\?/.test(u)) return { ok:true, status:200, json: async () => ({ items:[{ name:"archivo/2026-05.json" }] }) };
    extras++; return { ok:true, status:200 };
  }, async () => S.listarArchivos(true));
  assert.deepEqual(meses, ["2026-05"]);
  assert.equal(extras, 0, "preguntar de mas cuesta una peticion por mes a cada quien que abre el modal");
  assert.equal(_leerVar("_archivosParciales"), "", "no hay nada que advertir");
});

tAsyncQ("todos los meses en 404 es una RESPUESTA: no hay nada archivado todavia", async () => {
  // Es el estado normal antes de archivar el primer mes, con el listado denegado. Un 404 contesta
  // la pregunta ("ese mes no esta"); confundirlo con "no pude preguntar" sacaria un error rojo
  // donde lo correcto es "todavia no hay ningun mes archivado".
  S.state = { budget:{}, weeks:[{ id:"w", gastos:[
    { id:"a", fecha:"2026-07-10", importe:1 }, { id:"b", fecha:"2026-08-10", importe:1 } ] }] };
  const meses = await _conFetch(async (u) => (/\/o\?/.test(u) ? { ok:false, status:403 } : { ok:false, status:404 }),
    async () => S.listarArchivos(true));
  assert.deepEqual(meses, []);
  assert.equal(_leerVar("_archivosError"), "", "se pregunto y se obtuvo respuesta: no es un fallo");
  assert.ok(/403/.test(_leerVar("_archivosParciales")), "el listado sigue denegado y hay que decirlo");
});

tAsyncQ("si los dos caminos fallan, se dice y no se inventa una lista vacia", async () => {
  S.state = { budget:{}, weeks:[{ id:"w", gastos:[{ id:"a", fecha:"2026-08-10", importe:1 }] }] };
  const meses = await _conFetch(async () => { throw new Error("sin red"); },
    async () => S.listarArchivos(true));
  assert.deepEqual(meses, []);
  assert.ok(/sin red/.test(_leerVar("_archivosError")), "la pantalla tiene que poder distinguir esto de 'no hay nada'");
});

t("la lista de la nube distingue vacia de fallida", () => {
  const b = _cuerpoDe("renderArchivosEnNube");
  assert.ok(/_archivosError/.test(b), "si no, 'no hay ningun mes archivado' sale tambien cuando si los hay");
  assert.ok(/No se pudo consultar la nube/.test(b));
});

t("la pantalla PREGUNTA por la ventana, no se la inventa", () => {
  const b = _cuerpoDe("renderArchivoMeses");
  assert.ok(/mesesArchivables\(\s*state\s*,\s*todayStr\(\)\s*,\s*ARCHIVO_VENTANA_MESES\s*\)/.test(b),
    "esto es justo lo que faltaba: la funcion existia y nadie la llamaba");
  assert.ok(/estadoLiberacion\(/.test(b), "y la respuesta tiene que verse en la tabla");
  assert.ok(!/\b4\s*\)/.test(b.replace(/ARCHIVO_VENTANA_MESES/g,"")),
    "la ventana se lee de la constante, no se teclea otra vez");
});
t("escribir sigue permitido en los meses protegidos", () => {
  // Bloquear el boton de archivar por la ventana habria impedido re-archivar un mes al que se le
  // corrige un gasto, y subir un archivo no quita nada. La ventana gobierna el quitar.
  const b = _cuerpoDe("renderArchivoMeses");
  assert.ok(/archivarMes\('\$\{escAttrJs\(m\)\}'\)/.test(b), "el boton de escribir sigue ahi");
  assert.ok(/m===mesActual/.test(b), "y lo unico que lo quita sigue siendo el mes en curso");
});
t("la fase 1 no quita nada aunque la ventana ya este conectada", () => {
  const b = _cuerpoDe("archivarMes");
  assert.ok(!/\bsave\(\)/.test(b) && !/\.splice\(/.test(b) && !/state\s*=/.test(b),
    "conectar la ventana no es la fase 3: aqui todavia no se quita un solo movimiento");
});

t("archivar refresca la lista de la nube en lugar de dejarla mintiendo", () => {
  // Archivar 2026-09 salio ✅ y justo abajo seguia diciendo "Todavia no hay ningun mes
  // archivado": esa lista se consulta UNA vez por sesion y se queda cacheada. Leer eso
  // despues del palomazo es lo que hace dudar de si de verdad se guardo.
  const b = _cuerpoDe("archivarMes");
  assert.ok(/renderArchivosEnNube\(\s*true\s*\)/.test(b),
    "sin forzar la relectura, la lista de la nube se queda con lo que habia al abrir el modal");
  // Y va DESPUES de verificar: anunciar en la lista un archivo que no cuadro seria peor que no
  // anunciarlo. En el camino de error la funcion ya salio con return antes de llegar aqui.
  assert.ok(b.indexOf("verificarArchivo(") < b.indexOf("renderArchivosEnNube("),
    "primero se comprueba, luego se presume");
});

console.log("\n== el medidor de espacio, en tiempo y a la vista ==");
// El tope de 1 MiB no avisa por su cuenta: el dia que se cruza, la app deja de poder guardar.
// El medidor vivia dentro del modal de administracion y decia "caben 1,214 mas", que suena
// holgado hasta que lo traduces: al ritmo real son unos cuatro meses.
const _mov = (fecha) => ({ id:fecha+Math.random(), fecha, importe:100 });
const _semanas = (desde, n, dias) => {
  // n movimientos repartidos uno por dia a partir de `desde`.
  const out = [];
  for(let i=0;i<n;i++){
    const d = new Date(desde+"T12:00:00"); d.setDate(d.getDate()+Math.floor(i*dias/n));
    out.push(_mov(d.toISOString().slice(0,10)));
  }
  return out;
};

t("el ritmo mide lo RECIENTE, no el promedio de toda la historia", () => {
  // Es el error que cometio el medidor en produccion: promedio de vida 45/semana, ritmo real de
  // las ultimas semanas 74, y por eso prometia 27 semanas de margen cuando quedaban 16.
  // 20 semanas flojas (2 por semana) y luego 8 intensas (20 por semana).
  const flojo = _semanas("2026-01-05", 40, 140);
  const fuerte = _semanas("2026-05-25", 160, 56);
  const st = { weeks:[{ id:"1", gastos:flojo.concat(fuerte), cortes:[], retiros:[] }] };
  const r = S.ritmoSemanal(st);
  assert.ok(r > 15, "esperaba ~20/semana del tramo reciente, salio "+r.toFixed(1));
  // El promedio de toda la historia seria ~10: la mitad, y el doble de plazo prometido.
  const promedio = S.ritmoSemanal(st, 999);
  assert.ok(promedio < r, "promediar todo subestima cuando la captura va a mas");
});
t("una ventana de cero no devuelve Infinity", () => {
  // Dividir entre cero daria un "plazo" infinito, que en un aviso de capacidad se lee como
  // "no te preocupes nunca".
  const st = { weeks:[{ id:"1", gastos:_semanas("2026-07-01", 70, 70), cortes:[], retiros:[] }] };
  assert.equal(S.ritmoSemanal(st, 0), 0);
  assert.ok(Number.isFinite(S.ritmoSemanal(st, 0)));
});
t("con menos historia que la ventana se usa toda la que hay", () => {
  // 70 movimientos en 70 dias = 10 semanas, menos que la ventana de 8... no: mas. Se usan 8.
  const st = { weeks:[{ id:"1", gastos:_semanas("2026-07-01", 35, 21), cortes:[], retiros:[] }] };
  const r = S.ritmoSemanal(st);
  assert.ok(r > 9 && r < 14, "35 movimientos en 3 semanas son ~12/semana, salio "+r.toFixed(1));
});
t("el ritmo sale de los datos reales, no de una constante", () => {
  // 70 movimientos repartidos en 70 dias = 10 semanas -> 7 por semana.
  const st = { weeks:[{ id:"1", gastos:_semanas("2026-07-01", 70, 70), cortes:[], retiros:[] }] };
  const r = S.ritmoSemanal(st);
  assert.ok(r > 6.5 && r < 8.5, "esperaba ~7/semana, salio "+r);
});
t("cuenta gastos, cortes y retiros juntos", () => {
  const st = { weeks:[{ id:"1",
    gastos:_semanas("2026-07-01", 30, 70), cortes:_semanas("2026-07-01", 30, 70), retiros:_semanas("2026-07-01", 10, 70) }] };
  assert.ok(S.ritmoSemanal(st) > 6.5, "los cortes son la mayoria de los movimientos: ignorarlos subestima");
});
t("con poca historia no se estima un ritmo", () => {
  // Inventar un ritmo con cuatro capturas daria una fecha de tope sin ningun fundamento.
  assert.equal(S.ritmoSemanal({ weeks:[{ id:"1", gastos:[_mov("2026-09-01"), _mov("2026-09-02")] }] }), 0);
  // Y el caso que muerde: POCAS capturas pero bien repartidas en el tiempo. El periodo es largo,
  // asi que la guardia de "mas de una semana" no las atrapa; hace falta el minimo de 30.
  assert.equal(S.ritmoSemanal({ weeks:[{ id:"1", gastos:_semanas("2026-07-01", 5, 60) }] }), 0,
    "cinco capturas en dos meses no son un ritmo del que fiarse");
  assert.equal(S.ritmoSemanal(null), 0);
  assert.equal(S.ritmoSemanal({ weeks:[] }), 0);
});
t("todo el mismo dia no es un ritmo", () => {
  const mismos = [];
  for(let i=0;i<50;i++) mismos.push(_mov("2026-09-01"));
  assert.equal(S.ritmoSemanal({ weeks:[{ id:"1", gastos:mismos }] }), 0, "dividir entre cero periodo daria Infinity");
});

t("las semanas restantes salen de lo que cabe y del ritmo", () => {
  assert.equal(S.semanasRestantes(1214, 74), 16);
  assert.equal(S.semanasRestantes(0, 74), 0);
});
t("sin ritmo no se promete una fecha", () => {
  assert.equal(S.semanasRestantes(1214, 0), null);
  assert.equal(S.semanasRestantes(null, 74), null);
});

t("el medidor se pinta en el Resumen, no solo en el modal", () => {
  assert.ok(html.includes('id="medidorEstadoResumen"'), "en el modal solo lo ve quien va a buscarlo");
  assert.ok(html.includes('id="rsEspacioCard"'));
  // Que el hueco exista en la pagina no basta: hay que escribir en el.
  const p = script.indexOf("function pintarMedidorEstado(");
  let j = script.indexOf("{", p), d = 0, pb = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { pb = script.slice(p, k + 1); break; } }
  }
  assert.ok(/medidorEstadoResumen/.test(pb), "un hueco que nadie llena deja la tarjeta en blanco");
  const i = script.indexOf("function renderResumen(");
  const b = script.slice(i, i + 600);
  assert.ok(/pintarMedidorEstado\(/.test(b), "tiene que repintarse con la pantalla que se abre a diario");
});
t("y solo lo ve el admin", () => {
  const i = script.indexOf("function pintarMedidorEstado(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/currentRole *=== *"admin"/.test(b), "un operativo no puede hacer nada con este numero");
});
t("el medidor dice el tiempo, no solo el conteo", () => {
  const i = script.indexOf("function _pintarMedidorEn(");
  assert.ok(i > -1);
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/semanasRestantes\(/.test(b) && /ritmoSemanal\(/.test(b),
    "'caben 1,214 mas' se lee como holgura cuando son cuatro meses");
});

console.log("\n== el RFC deducido: la defensa no puede depender de que este configurado ==");
// El bloqueo de "esto es una venta, no un gasto" compara contra el RFC configurado. Si esta
// vacio no bloquea NADA — y "el RFC estaba vacio" es exactamente la circunstancia que produjo el
// error de $679,829.60: sin el, la factura 1426 que CICSA emitio aparecia en los faltantes como
// "te falta capturar", con su boton de Capturar al lado.
// La app ya sabe deducir el RFC sola. Aqui se separa esa deduccion de su efecto secundario
// (autodetectarRfcPropio lo GUARDA) para poder usarla solo como deteccion.
const _MIO = "CIC190426SD4";
const _rc = (rfc, receptor) => ({ rfc, rfcReceptor:receptor, total:100, fecha:"2026-08-10", tipo:"I" });

t("deduce el RFC que aparece en casi todos", () => {
  // El propio sale como receptor en lo que te facturan y como emisor en lo que vendes: es el
  // unico que esta en los dos papeles.
  const cfdis = [
    _rc("PROV1", _MIO), _rc("PROV2", _MIO), _rc("PROV3", _MIO),
    _rc(_MIO, "CLIENTE1"), _rc("PROV4", _MIO),
  ];
  assert.equal(S.deducirRfcPropio(cfdis), _MIO);
});
t("deducir NO guarda nada", () => {
  // Es la diferencia con autodetectarRfcPropio. Deducir sirve para ADVERTIR, no para configurar
  // la empresa en silencio a espaldas de quien opera.
  S.localStorage.removeItem("cicsa_rfc_propio");
  S.state.rfcPropio = undefined;
  S.deducirRfcPropio([_rc("P1",_MIO), _rc("P2",_MIO), _rc("P3",_MIO), _rc(_MIO,"C1")]);
  assert.equal(S.rfcPropio(), "", "deducir no puede tener efectos secundarios");
});
t("un proveedor que factura mucho NO se confunde con la empresa", () => {
  // El caso que encontro una prueba existente al romperse: tres CFDI del mismo proveedor y su
  // RFC sale en el 100%. Contar solo la mayoria lo deducia como propio, con lo que sus facturas
  // dejaban de pedirse en el cruce y el gasto real se escondia. El RFC propio es el unico que
  // esta en LOS DOS papeles: receptor en lo que te facturan, emisor en lo que vendes.
  const soloEmisor = [
    { rfc:"SPA130228JW5", fecha:"2026-08-25", total:2000.04, tipo:"I" },
    { rfc:"SPA130228JW5", fecha:"2026-08-26", total:2000.04, tipo:"I" },
    { rfc:"SPA130228JW5", fecha:"2026-08-28", total:2000.04, tipo:"I" },
  ];
  assert.equal(S.deducirRfcPropio(soloEmisor), "", "esconder gastos es peor que no deducir");
});
t("un cliente grande tampoco", () => {
  // Solo sale como receptor de lo que TU le facturas.
  const soloReceptor = [
    { rfc:"MIO010101AAA", rfcReceptor:"BAL010101AAA", fecha:"2026-08-25", total:100, tipo:"I" },
    { rfc:"MIO010101AAA", rfcReceptor:"BAL010101AAA", fecha:"2026-08-26", total:100, tipo:"I" },
    { rfc:"MIO010101AAA", rfcReceptor:"BAL010101AAA", fecha:"2026-08-27", total:100, tipo:"I" },
  ];
  assert.equal(S.deducirRfcPropio(soloReceptor), "", "MIO sale en los dos? no: solo como emisor");
});
t("quien solo sale como RECEPTOR tampoco es la empresa", () => {
  // Cuatro facturas de cuatro emisores distintos, todas al mismo receptor. Ese receptor sale en
  // el 100% pero nunca emite: no hay forma de saber que sean SUS libros.
  const soloReceptor = [
    { rfc:"P1", rfcReceptor:"BAL010101AAA", fecha:"2026-08-01", total:10, tipo:"I" },
    { rfc:"P2", rfcReceptor:"BAL010101AAA", fecha:"2026-08-02", total:10, tipo:"I" },
    { rfc:"P3", rfcReceptor:"BAL010101AAA", fecha:"2026-08-03", total:10, tipo:"I" },
    { rfc:"P4", rfcReceptor:"BAL010101AAA", fecha:"2026-08-04", total:10, tipo:"I" },
  ];
  assert.equal(S.deducirRfcPropio(soloReceptor), "", "hace falta estar en LOS DOS papeles");
});
t("con dos comprobantes no alcanza ni cumpliendo los dos papeles", () => {
  // MIO sale de emisor una vez y de receptor otra: cumple la regla de los dos papeles y aun asi
  // dos documentos no son evidencia de nada.
  const dos = [
    { rfc:"P1", rfcReceptor:"MIO010101AAA", fecha:"2026-08-01", total:10, tipo:"I" },
    { rfc:"MIO010101AAA", rfcReceptor:"C1", fecha:"2026-08-02", total:10, tipo:"I" },
  ];
  assert.equal(S.deducirRfcPropio(dos), "");
});
t("sin mayoria no se deduce, aunque cumpla los dos papeles", () => {
  // MIO esta en los dos papeles pero solo en 2 de 5 comprobantes: 40%. Deducir con eso seria
  // afirmar de quien son los libros a partir de una minoria.
  const minoria = [
    { rfc:"P1", rfcReceptor:"MIO010101AAA", fecha:"2026-08-01", total:10, tipo:"I" },
    { rfc:"MIO010101AAA", rfcReceptor:"C1", fecha:"2026-08-02", total:10, tipo:"I" },
    { rfc:"A1", rfcReceptor:"A2", fecha:"2026-08-03", total:10, tipo:"I" },
    { rfc:"B1", rfcReceptor:"B2", fecha:"2026-08-04", total:10, tipo:"I" },
    { rfc:"D1", rfcReceptor:"D2", fecha:"2026-08-05", total:10, tipo:"I" },
  ];
  assert.equal(S.deducirRfcPropio(minoria), "");
});
t("sin mayoria clara no se inventa nada", () => {
  const cfdis = [_rc("A","B"), _rc("C","D"), _rc("E","F"), _rc("G","H")];
  assert.equal(S.deducirRfcPropio(cfdis), "");
});
t("con muy pocos comprobantes tampoco", () => {
  assert.equal(S.deducirRfcPropio([_rc("P1",_MIO), _rc("P2",_MIO)]), "");
});
t("no truena con nada", () => {
  assert.equal(S.deducirRfcPropio(null), "");
  assert.equal(S.deducirRfcPropio([]), "");
  assert.equal(S.deducirRfcPropio([null, {}]), "");
});

t("el configurado manda sobre el deducido", () => {
  const r = S.rfcPropioEfectivo([_rc("P1","OTRO"), _rc("P2","OTRO"), _rc("P3","OTRO"), _rc("OTRO","C")], _MIO);
  assert.equal(r.rfc, _MIO);
  assert.equal(r.origen, "configurado");
});
t("sin configurar, se usa el deducido y se dice que lo es", () => {
  const cfdis = [_rc("P1",_MIO), _rc("P2",_MIO), _rc("P3",_MIO), _rc(_MIO,"C1")];
  const r = S.rfcPropioEfectivo(cfdis, "");
  assert.equal(r.rfc, _MIO);
  assert.equal(r.origen, "deducido", "hay que poder decirlo en pantalla: se dedujo, no se configuro");
});
t("si no hay ni uno ni otro, queda vacio", () => {
  const r = S.rfcPropioEfectivo([_rc("A","B")], "");
  assert.equal(r.rfc, ""); assert.equal(r.origen, "");
});

t("una factura propia se excluye del cruce AUNQUE no este configurado el RFC", () => {
  // Es el caso exacto del 28 de agosto. Sin esto, la 1426 volvia a salir en los faltantes con su
  // boton de Capturar, que es por donde entro el error.
  S.state.weeks = [{ id:"1", gastos:[] }];
  const cfdis = [
    { uuid:"U1", rfc:_MIO, proveedor:"COMEDORES INDUSTRIALES DE CUAUHTEMOC", rfcReceptor:"BAL010101AAA",
      total:679829.60, fecha:"2026-08-28", tipo:"I", folioComp:"1426" },
    { uuid:"U2", rfc:"PROV1", rfcReceptor:_MIO, total:100, fecha:"2026-08-10", tipo:"I" },
    { uuid:"U3", rfc:"PROV2", rfcReceptor:_MIO, total:200, fecha:"2026-08-11", tipo:"I" },
    { uuid:"U4", rfc:"PROV3", rfcReceptor:_MIO, total:300, fecha:"2026-08-12", tipo:"I" },
  ];
  const r = S.conciliarSAT(cfdis, "", "", "");    // <- RFC propio VACIO, como aquel dia
  assert.equal(r.omitidos.PROPIO, 1, "tu propia venta no es un gasto por capturar");
  assert.ok(!r.faltantes.some(c=>c.uuid==="U1"), "no puede ofrecerse Capturar sobre una venta tuya");
  assert.equal(r.faltantes.length, 3, "las de proveedor si siguen pidiendose");
});
t("con el RFC configurado se comporta igual que siempre", () => {
  S.state.weeks = [{ id:"1", gastos:[] }];
  const cfdis = [
    { uuid:"U1", rfc:_MIO, rfcReceptor:"BAL010101AAA", total:679829.60, fecha:"2026-08-28", tipo:"I" },
    { uuid:"U2", rfc:"PROV1", rfcReceptor:_MIO, total:100, fecha:"2026-08-10", tipo:"I" },
  ];
  const r = S.conciliarSAT(cfdis, "", "", _MIO);
  assert.equal(r.omitidos.PROPIO, 1);
  assert.equal(r.faltantes.length, 1);
});
t("el cruce dice si el RFC lo dedujo el solo", () => {
  S.state.weeks = [{ id:"1", gastos:[] }];
  const cfdis = [_rc("P1",_MIO), _rc("P2",_MIO), _rc("P3",_MIO), _rc(_MIO,"C1")];
  const r = S.conciliarSAT(cfdis, "", "", "");
  assert.equal(r.rfcOrigen, "deducido", "usar un RFC deducido sin avisarlo es actuar a espaldas del usuario");
  assert.equal(r.rfcUsado, _MIO);
  // Y tiene que llegar a lo que pinta la pantalla, no quedarse en el objeto.
  assert.equal(r.omitidos._rfcDeducido, _MIO, "sin esto el aviso no se pinta nunca");
});
t("con el RFC configurado NO se dice que se dedujo", () => {
  S.state.weeks = [{ id:"1", gastos:[] }];
  const r = S.conciliarSAT([_rc("P1",_MIO), _rc("P2",_MIO), _rc("P3",_MIO), _rc(_MIO,"C1")], "", "", _MIO);
  assert.equal(r.rfcOrigen, "configurado");
  assert.equal(r.omitidos._rfcDeducido, undefined, "avisar de una deduccion que no hubo es ruido");
});
t("el guardado tambien usa el RFC deducido", () => {
  const b = _cuerpoDe("avisarVentaPropia");
  assert.ok(/rfcPropioEfectivo\(/.test(b),
    "si el bloqueo depende de que alguien haya tecleado el RFC, no protege el caso que fallo");
});
t("la pantalla avisa cuando el RFC se dedujo", () => {
  const i = script.indexOf("function pintarCfdisOmitidos(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/dedujo|_rfcDeducido/.test(b), "hay que decir que se dedujo y pedir que lo confirmen");
});

console.log("\n== el cierre cada 4 semanas y el timbrado no van al mismo paso ==");
// Se cierra cada 4 semanas y se emiten 4 facturas. El timbrado se desfasa: una factura del
// periodo que cierra sale timbrada unos dias despues y el ingreso se corre al siguiente, o al
// reves. La fecha FISCAL no se puede tocar —es la del timbrado y es lo que declaras— asi que se
// guarda aparte una fecha SOLO para efectos de balance, con quien, cuando y por que. Es el mismo
// criterio que ya existia entre `importe` (lo que dice el comprobante) y `montoCaja` (lo que
// salio del concentrado): dos numeros separados, cada pantalla usa el suyo.
const _FAC = (uuid, fecha, extra) => ({ uuid, rfc:"CIC190426SD4", fecha, subtotal:100000,
  total:116000, tipo:"I", folioComp:"1430", nombreReceptor:"AGROINDUSTRIAS DEL BALSAS", ...(extra||{}) });

t("sin ajuste, manda la fecha del timbrado", () => {
  assert.equal(S.fechaBalanceCfdi(_FAC("A","2026-09-02")), "2026-09-02");
});
t("con ajuste, manda la fecha de balance", () => {
  assert.equal(S.fechaBalanceCfdi(_FAC("A","2026-09-02",{ fechaBalance:"2026-08-28" })), "2026-08-28");
});
t("la fecha FISCAL nunca se toca", () => {
  const c = _FAC("A","2026-09-02");
  S.aplicarFechaBalance(c, "2026-08-28", "Francisco", "cierre de agosto");
  assert.equal(c.fecha, "2026-09-02", "la fecha del timbrado es lo que declaras: no se reescribe");
  assert.equal(c.fechaBalance, "2026-08-28");
  assert.equal(c.fechaBalancePor, "Francisco");
  assert.equal(c.fechaBalanceNota, "cierre de agosto");
  assert.ok(c.fechaBalanceTs, "sin cuando, no hay rastro");
});
t("una fecha con mala forma se rechaza, no se guarda a medias", () => {
  const c = _FAC("A","2026-09-02");
  assert.equal(S.puedeMoverPeriodo(c, "02/09/2026").ok, false);
  assert.equal(S.puedeMoverPeriodo(c, "").ok, false);
  assert.equal(S.puedeMoverPeriodo(c, "2026-08-28").ok, true);
});
t("mover a su propia fecha no es mover", () => {
  const r = S.puedeMoverPeriodo(_FAC("A","2026-09-02"), "2026-09-02");
  assert.equal(r.ok, false);
  assert.ok(/misma/i.test(r.motivo||""));
});
t("no se puede mover un comprobante ajeno", () => {
  // Solo TUS ventas se reacomodan por cierre. Mover la factura de un proveedor seria falsear
  // cuando te lo cobraron.
  const r = S.puedeMoverPeriodo({ rfc:"DUPJ800101ABC", fecha:"2026-09-02", tipo:"I" }, "2026-08-28", "CIC190426SD4");
  assert.equal(r.ok, false);
});
t("quitar el ajuste lo deja como estaba", () => {
  const c = _FAC("A","2026-09-02",{ fechaBalance:"2026-08-28", fechaBalancePor:"F", fechaBalanceTs:"t", fechaBalanceNota:"n" });
  S.quitarFechaBalance(c);
  assert.equal(c.fechaBalance, undefined);
  assert.equal(c.fechaBalancePor, undefined);
  assert.equal(c.fechaBalanceTs, undefined);
  assert.equal(c.fechaBalanceNota, undefined);
  assert.equal(S.fechaBalanceCfdi(c), "2026-09-02");
});

t("una factura movida SALE del periodo donde se timbro", () => {
  const cfdis = [_FAC("A","2026-09-02",{ fechaBalance:"2026-08-28" })];
  const b = S.balanceOperativo(cfdis, "2026-09-01", "2026-09-28", "CIC190426SD4");
  assert.equal(b.nFacturas, 0, "si no sale de aqui, el mismo ingreso se cuenta dos veces");
  close(b.facturado, 0, 0.01);
});
t("y ENTRA al periodo al que se movio", () => {
  const cfdis = [_FAC("A","2026-09-02",{ fechaBalance:"2026-08-28" })];
  const b = S.balanceOperativo(cfdis, "2026-08-01", "2026-08-31", "CIC190426SD4");
  assert.equal(b.nFacturas, 1);
  close(b.facturado, 100000, 0.01);
});
t("el detalle tambien la mueve, o el reporte se contradice", () => {
  const cfdis = [_FAC("A","2026-09-02",{ fechaBalance:"2026-08-28" })];
  const d = S.ingresosDetalle(cfdis, "2026-08-01", "2026-08-31", "CIC190426SD4");
  assert.equal(d.facturas.length, 1, "el total y su desglose tienen que decir lo mismo");
  assert.equal(d.facturas[0].movida, true, "y hay que decir que fue movida");
});

t("el periodo declara lo que le entro y lo que le salio", () => {
  const cfdis = [
    _FAC("entra","2026-09-02",{ fechaBalance:"2026-08-28" }),   // timbrada en sep, cuenta en ago
    _FAC("sale","2026-08-30",{ fechaBalance:"2026-09-03" }),    // timbrada en ago, cuenta en sep
    _FAC("queda","2026-08-15"),
  ];
  const m = S.movimientosDePeriodo(cfdis, "2026-08-01", "2026-08-31", "CIC190426SD4");
  assert.deepEqual(m.entran.map(x=>x.uuid), ["entra"]);
  assert.deepEqual(m.salen.map(x=>x.uuid), ["sale"]);
  close(m.totalEntran, 100000, 0.01);
  close(m.totalSalen, 100000, 0.01);
});
t("sin movimientos, las dos listas vacias", () => {
  const m = S.movimientosDePeriodo([_FAC("q","2026-08-15")], "2026-08-01", "2026-08-31", "CIC190426SD4");
  assert.deepEqual(m.entran, []); assert.deepEqual(m.salen, []);
  assert.equal(m.totalEntran, 0); assert.equal(m.totalSalen, 0);
});
t("cfdiMovidoDePeriodo dice si hay ajuste y de donde", () => {
  assert.equal(S.cfdiMovidoDePeriodo(_FAC("A","2026-09-02")), null);
  const m = S.cfdiMovidoDePeriodo(_FAC("A","2026-09-02",{ fechaBalance:"2026-08-28", fechaBalancePor:"Francisco" }));
  assert.equal(m.de, "2026-09-02");
  assert.equal(m.a, "2026-08-28");
  assert.equal(m.por, "Francisco");
});
t("se pueden ver las facturas que estan FUERA del periodo", () => {
  // Sacar una factura funcionaba; traer una, no. Una factura timbrada en septiembre no aparece
  // en el balance de agosto, asi que no habia ningun boton al que darle: para cuadrar el cierre
  // habia que irse al periodo donde vive. La estimacion 08 (24 al 30 de agosto) timbrada en
  // septiembre es exactamente ese caso.
  const cfdis = [
    _FAC("dentro","2026-08-15"),
    _FAC("despues","2026-09-03"),
    _FAC("antes","2026-07-28"),
  ];
  const r = S.facturasFueraDelPeriodo(cfdis, "2026-08-01", "2026-08-31", "CIC190426SD4");
  assert.deepEqual(r.map(x=>x.uuid).sort(), ["antes","despues"]);
});
t("se ordenan por cercania al periodo, no por fecha", () => {
  // Al cerrar agosto, lo que interesa es lo que quedo pegado al borde, no lo de hace tres meses.
  const cfdis = [
    _FAC("lejos","2026-05-10"),
    _FAC("pegada","2026-09-02"),
    _FAC("media","2026-07-01"),
  ];
  const r = S.facturasFueraDelPeriodo(cfdis, "2026-08-01", "2026-08-31", "CIC190426SD4");
  assert.deepEqual(r.map(x=>x.uuid), ["pegada","media","lejos"]);
});
t("fuera de la ventana no se listan", () => {
  // Sin tope, cerrar un periodo ofreceria todas las facturas de la historia.
  const r = S.facturasFueraDelPeriodo([_FAC("vieja","2025-01-05")], "2026-08-01", "2026-08-31", "CIC190426SD4", 90);
  assert.deepEqual(r, []);
});
t("una factura YA movida a este periodo no se ofrece de nuevo", () => {
  // Su fecha fiscal esta fuera, pero ya cuenta aqui: ofrecerla otra vez invita a moverla dos
  // veces y a creer que falta cuando ya esta.
  const cfdis = [_FAC("ya","2026-09-03",{ fechaBalance:"2026-08-30" })];
  assert.deepEqual(S.facturasFueraDelPeriodo(cfdis, "2026-08-01", "2026-08-31", "CIC190426SD4"), []);
});
t("dice de que periodo viene y con que fecha cuenta hoy", () => {
  const r = S.facturasFueraDelPeriodo([_FAC("x","2026-09-03")], "2026-08-01", "2026-08-31", "CIC190426SD4");
  assert.equal(r[0].fecha, "2026-09-03");
  assert.equal(r[0].cuentaEn, "2026-09-03");
  close(r[0].monto, 100000, 0.01);
  assert.equal(r[0].cliente, "AGROINDUSTRIAS DEL BALSAS");
});
t("solo facturas propias, y nunca las descartadas", () => {
  const cfdis = [
    { uuid:"ajena", rfc:"DUPJ800101ABC", fecha:"2026-09-03", subtotal:100, total:116, tipo:"I" },
    _FAC("descartada","2026-09-03",{ ignorado:true }),
    _FAC("pago","2026-09-03",{ tipo:"P" }),
  ];
  assert.deepEqual(S.facturasFueraDelPeriodo(cfdis, "2026-08-01", "2026-08-31", "CIC190426SD4"), []);
});
t("sin RFC propio no se ofrece nada", () => {
  assert.deepEqual(S.facturasFueraDelPeriodo([_FAC("x","2026-09-03")], "2026-08-01", "2026-08-31", ""), []);
  // Y el caso que muerde, otra vez: un CFDI SIN RFC cuando tampoco hay RFC propio. Sin la
  // guardia, "" seria igual a "" y se ofreceria traer al cierre la factura de un proveedor.
  const sinRfc = { uuid:"n", rfc:"", fecha:"2026-09-03", subtotal:100, total:116, tipo:"I" };
  assert.deepEqual(S.facturasFueraDelPeriodo([sinRfc], "2026-08-01", "2026-08-31", ""), []);
  assert.deepEqual(S.facturasFueraDelPeriodo([sinRfc], "2026-08-01", "2026-08-31", "  "), []);
});
t("no truena sin datos", () => {
  assert.deepEqual(S.facturasFueraDelPeriodo(null, "", "", "CIC190426SD4"), []);
});

t("el selector de semana del ingreso valida, deja motivo y no toca la fecha del timbrado", () => {
  // Reemplaza a las ventanas «Mover / Traer / Deshacer»: las protecciones son las mismas.
  const vivo = _cuerpoDe("cambiarPeriodoIngreso").replace(/^\s*\/\/.*$/gm, "");
  assert.ok(/puedeMoverPeriodo\(/.test(vivo), "hay que validar antes de escribir");
  assert.ok(/aplicarFechaBalance\(/.test(vivo));
  assert.ok(/quitarFechaBalance\(/.test(vivo), "«Su timbrado» deshace el ajuste");
  assert.ok(!/c\.fecha *=/.test(vivo), "la fecha del timbrado no se reescribe jamas");
  assert.ok(/const nota = `Estimación de la semana/.test(vivo), "sin motivo guardado no hay rastro que auditar");
  assert.ok(/currentRole!=="admin"/.test(vivo), "reacomodar un cierre no es para cualquiera");
});
t("el balance deja TRAER una factura, no solo sacarla", () => {
  const b = _cuerpoDe("renderBalance");
  assert.ok(/facturasFueraDelPeriodo\(/.test(b), "sin esto no hay forma de traer una factura desfasada");
  assert.ok(/<td>\$\{selectorPeriodoIngreso\(\(_cfdisStore\|\|\[\]\)\.find\(c=>String\(c\.uuid\|\|c\.folio\|\|""\)===x\.uuid\)\)\}<\/td>/.test(b));
});
t("el balance ofrece mover y deshacer con el selector, y solo al admin", () => {
  const b = _cuerpoDe("renderBalance");
  assert.ok(/selectorPeriodoIngreso\(\(_cfdisStore\|\|\[\]\)\.find\(c=>String\(c\.uuid\|\|c\.folio\|\|""\)===f\.uuid\)\)/.test(b), "sin selector, la funcion no le sirve a nadie");
  assert.ok(/movimientosDePeriodo\(/.test(b), "hay que enseñar que entro y que salio");
  assert.ok(/currentRole *=== *"admin"/.test(b), "reacomodar un cierre no es para cualquiera");
  const sel = _cuerpoDe("selectorPeriodoIngreso");
  assert.ok(/semanasGuardadasPresup\(state\.weeks/.test(sel), "las mismas semanas guardadas que los gastos");
  assert.ok(/Su timbrado/.test(sel), "y la opción de volver a su fecha");
});
t("los ingresos se mueven con una semana guardada: la del timbrado no se ofrece como otra", () => {
  const sem = [{ id:"a", ini:"2026-11-16", fin:"2026-11-22", label:"16 al 22 nov" }, { id:"b", ini:"2026-11-23", fin:"2026-11-29", label:"23 al 29 nov" },
               { id:"c", ini:"2026-11-30", fin:"2026-12-06", label:"30 nov al 06 dic" }];
  const ops = S.semanasGuardadasPresup(sem, { fecha:"2026-12-02" }, undefined, "");
  assert.ok(ops.find(w => w.ini === "2026-11-30").contieneFactura);
  assert.ok(!ops.some(w => w.elegida), "sin ajuste no hay elegida");
  const mov = S.semanasGuardadasPresup(sem, { fecha:"2026-12-02" }, undefined, "2026-11-16");
  assert.equal(mov.find(w => w.elegida).ini, "2026-11-16", "el ajuste guardado (fechaBalance) se ve elegido");
});
t("si no se pudo guardar, el ajuste se revierte en memoria", () => {
  // Dejarlo aplicado en pantalla tras un fallo de red hace creer que el cierre quedo cuadrado.
  const b = _cuerpoDe("cambiarPeriodoIngreso");
  assert.ok(/if\(!ok\)/.test(b) && /antes\[k\]/.test(b), "hace falta deshacer el cambio local");
});
t("volver a subir el XML no borra el ajuste", () => {
  // guardarCfdisEnStore reescribe el documento entero. Si el ajuste no se conserva, resubir los
  // XML de un mes deshace en silencio todos los cierres ya cuadrados.
  const i = script.indexOf("async function guardarCfdisEnStore(");
  const b = script.slice(i, i + 3000);
  assert.ok(/MARCA_PERIODO|fechaBalance/.test(b), "el ajuste tiene que sobrevivir a resubir el XML");
});

console.log("\n== la puerta por donde entro: capturar una venta como gasto ==");
// La factura 1426 que CICSA le emitio a AGROINDUSTRIAS DEL BALSAS el 28 de agosto: subtotal
// $586,060.00, total con IVA $679,829.60. Ese total se capturo como gasto de hielo, con el folio
// 1426 —el numero de la propia factura— y la misma fecha. La venta acabo en los DOS lados del
// balance: el subtotal como ingreso y el total como egreso.
const _MI_RFC = "CIC190426SD4";
const _F1426 = { uuid:"U1426", rfc:_MI_RFC, proveedor:"COMEDORES INDUSTRIALES DE CUAUHTEMOC",
                 nombreReceptor:"AGROINDUSTRIAS DEL BALSAS", fecha:"2026-08-28",
                 subtotal:586060, total:679829.60, tipo:"I", folioComp:"1426" };

t("un comprobante que emitio la propia empresa NO es un gasto", () => {
  assert.equal(S.motivoNoEsGasto(_F1426, _MI_RFC), "propio");
});
t("la factura de un proveedor real si lo es", () => {
  assert.equal(S.motivoNoEsGasto({ rfc:"DUPJ800101ABC", tipo:"I", total:17400 }, _MI_RFC), "");
});
t("sin RFC configurado no se bloquea nada", () => {
  // Bloquear sin saber cual es tu RFC seria adivinar, y un bloqueo en falso impide trabajar.
  assert.equal(S.motivoNoEsGasto(_F1426, ""), "");
  assert.equal(S.motivoNoEsGasto(_F1426, "   "), "");
});
t("un CFDI sin RFC no se confunde con uno propio", () => {
  assert.equal(S.motivoNoEsGasto({ rfc:"", tipo:"I", total:100 }, _MI_RFC), "");
  // Y el caso que de verdad muerde: NINGUNO de los dos RFC se conoce. Sin la guardia, "" del
  // comprobante seria igual a "" del RFC propio y la app bloquearia una factura legitima de
  // proveedor. Un bloqueo en falso no descuadra nada: impide trabajar, que es peor.
  assert.equal(S.motivoNoEsGasto({ rfc:"", tipo:"I", total:100 }, ""), "");
  assert.equal(S.motivoNoEsGasto({ tipo:"I", total:100 }, "   "), "");
});
t("el RFC se compara sin mayusculas ni espacios", () => {
  assert.equal(S.motivoNoEsGasto({ ..._F1426, rfc:"  cic190426sd4 " }, _MI_RFC), "propio");
});
t("sin comprobante no hay nada que juzgar", () => {
  assert.equal(S.motivoNoEsGasto(null, _MI_RFC), "");
});
t("guardar bloquea de verdad, no solo avisa", () => {
  assert.ok(/motivoNoEsGasto\(/.test(_cuerpoDe("avisarVentaPropia")));
  for (const f of ["guardarGasto", "splitGuardar"])
    assert.ok(/if\(avisarVentaPropia\(\)\) ?return;/.test(_cuerpoDe(f)), f + ": el bloqueo tiene que estar en el guardado, no solo en la pantalla");
});
t("el balance avisa cuando la misma factura esta de los dos lados", () => {
  const i = script.indexOf("function renderBalance(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/gastosConImporteDeFacturaPropia\(/.test(b),
    "es donde el doble conteo se ve, y donde se estaba leyendo el numero equivocado");
});
t("el aviso del balance existe en la pagina", () => {
  assert.ok(html.includes('id="balDobleConteo"'));
});

console.log("\n== la direccion que le faltaba al cruce ==");
// conciliarSAT recorre los CFDI y pregunta "este comprobante, ?tiene gasto?". Nunca recorre los
// gastos para preguntar "este gasto, ?tiene comprobante?". Las cinco tarjetas del resumen
// cuentan CFDI, y hasta totalCICSA —el total de lo capturado— se calculaba y se tiraba.
// Por eso un gasto de $679,829.60 que en realidad era el total de una factura que CICSA le
// EMITIO a su cliente vivio semanas sin que nada lo señalara.

const _g = (id, imp, extra) => ({ id, fecha:"2026-08-28", proveedor:"JOSE LEONARDO DURAN PARRA",
                                  factura:"F-1426", importe:imp, categoria:"Hielo", ...(extra||{}) });

t("un gasto que ningun CFDI reclamo sale a la luz", () => {
  const r = S.gastosSinRespaldo([_g("g1", 679829.60), _g("g2", 17400)], new Set(["g2"]));
  assert.equal(r.length, 1);
  assert.equal(r[0].gasto.id, "g1");
});
t("el que dice traer factura es el grave", () => {
  // El folio AFIRMA que existe un comprobante timbrado que el SAT no conoce.
  const c = S.claseGastoSinRespaldo(_g("g1", 679829.60));
  assert.equal(c.clase, "dice-factura");
  assert.equal(c.grave, true);
  assert.ok(/F-1426/.test(c.motivo), "hay que decir QUE folio se esta reclamando");
});
t("una salida de caja no es un hallazgo", () => {
  // Una compra de caja con ticket NUNCA va a tener CFDI. Señalar los cientos de renglones de
  // caja taparia al que si importa.
  const c = S.claseGastoSinRespaldo(_g("g9", 250, { _folioEgreso:"EGR-2026-00044", factura:"" }));
  assert.equal(c.clase, "caja");
  assert.equal(c.grave, false);
});
t("lo pagado en efectivo tampoco", () => {
  const c = S.claseGastoSinRespaldo(_g("g8", 300, { formaPago:"efectivo", factura:"" }));
  assert.equal(c.grave, false);
});
t("una transferencia sin folio y sin CFDI si lo es", () => {
  const c = S.claseGastoSinRespaldo(_g("g7", 50000, { formaPago:"transferencia", factura:"" }));
  assert.equal(c.clase, "sin-folio");
  assert.equal(c.grave, true);
});
t("lo grave va primero, y dentro de eso lo mas caro", () => {
  const r = S.gastosSinRespaldo([
    _g("caja", 900000, { _folioEgreso:"E1", factura:"" }),
    _g("chico", 500),
    _g("grande", 679829.60),
  ], new Set());
  assert.deepEqual(r.map(x=>x.gasto.id), ["grande","chico","caja"],
    "una salida de caja de un millon no puede tapar la factura fantasma");
});
t("el resumen separa lo grave del ruido", () => {
  const r = S.resumenSinRespaldo(S.gastosSinRespaldo([
    _g("grande", 679829.60), _g("caja", 250, { _folioEgreso:"E1", factura:"" }),
  ], new Set()));
  assert.equal(r.n, 2);
  close(r.total, 680079.60, 0.01);
  assert.equal(r.nGraves, 1);
  close(r.totalGraves, 679829.60, 0.01);
});
t("sin nada, cero — no NaN ni undefined", () => {
  const r = S.resumenSinRespaldo([]);
  assert.equal(r.n, 0); assert.equal(r.total, 0); assert.equal(r.nGraves, 0); assert.equal(r.totalGraves, 0);
  assert.deepEqual(S.gastosSinRespaldo(null, null), []);
  assert.equal(S.claseGastoSinRespaldo(null), null);
});

t("el caso de agosto, de extremo a extremo", () => {
  // El gasto real que vivio semanas sin que nada lo señalara. El CFDI del que salio el numero es
  // PROPIO, asi que el cruce lo excluye y el gasto queda sin nadie que lo reclame.
  S.state.weeks = [{ id:"1", gastos:[
    { id:"malo", proveedor:"JOSE LEONARDO DURAN PARRA", factura:"F-1426", importe:679829.60,
      fecha:"2026-08-28", categoria:"Hielo", formaPago:"transferencia" },
    { id:"bueno", proveedor:"JOSE LEONARDO DURAN PARRA", factura:"F1514", importe:17400,
      fecha:"2026-08-26", categoria:"Hielo", formaPago:"transferencia" },
  ]}];
  const r = S.conciliarSAT([
    { uuid:"U1", folio:"U1", folioComp:"", rfc:"CIC190426SD4", proveedor:"COMEDORES INDUSTRIALES DE CUAUHTEMOC",
      total:679829.60, fecha:"2026-08-28", tipo:"I" },
    { uuid:"U2", folio:"U2", folioComp:"F1514", rfc:"DUPJ800101ABC", proveedor:"JOSE LEONARDO DURAN PARRA",
      total:17400, fecha:"2026-08-26", tipo:"I" },
  ], "", "", "CIC190426SD4");
  // La factura propia sale del cruce, como debe.
  assert.equal(r.omitidos.PROPIO, 1);
  assert.equal(r.conciliadas.length, 1, "solo la de hielo de verdad");
  assert.equal(r.faltantes.length, 0, "y nada que capturar");
  // Antes esto era TODO lo que decia la pantalla, y el gasto malo no salia por ningun lado.
  const graves = (r.sinRespaldo||[]).filter(x=>x.grave);
  assert.equal(graves.length, 1, "el gasto sin comprobante tiene que aparecer");
  assert.equal(graves[0].gasto.id, "malo");
  close(graves[0].gasto.importe, 679829.60, 0.01);
  // Y ademas se dice de donde salio el numero.
  assert.equal((r.propias||[]).length, 1);
  assert.equal(r.propias[0].gasto.id, "malo");
  assert.equal(r.propias[0].cfdi.uuid, "U1");
});
t("un gasto que SI tiene su comprobante no se señala", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"bueno", proveedor:"JOSE LEONARDO DURAN PARRA", factura:"F1514", importe:17400,
      fecha:"2026-08-26", categoria:"Hielo", formaPago:"transferencia" },
  ]}];
  const r = S.conciliarSAT([
    { uuid:"U2", folio:"U2", folioComp:"F1514", rfc:"DUPJ800101ABC", proveedor:"JOSE LEONARDO DURAN PARRA",
      total:17400, fecha:"2026-08-26", tipo:"I" },
  ], "", "", "CIC190426SD4");
  assert.deepEqual((r.sinRespaldo||[]).filter(x=>x.grave), [],
    "acusar a un gasto bien capturado enseña a ignorar la tarjeta");
});

console.log("\n== el importe que salio de una factura PROPIA ==");
// La huella del error del 28 de agosto: el numero del gasto es identico al total de un CFDI que
// emitio la propia empresa. Eso no es un gasto, es una venta.
const _CFDI_PROPIO = { uuid:"U1", rfc:"CIC190426SD4", proveedor:"COMEDORES INDUSTRIALES DE CUAUHTEMOC",
                       fecha:"2026-08-28", total:679829.60, tipo:"I" };
const _CFDI_PROV = { uuid:"U2", rfc:"DUPJ800101ABC", proveedor:"JOSE LEONARDO DURAN PARRA",
                     fecha:"2026-08-26", total:17400, tipo:"I" };

t("un gasto con el importe exacto de una factura propia se señala", () => {
  const r = S.gastosConImporteDeFacturaPropia([_g("g1", 679829.60), _g("g2", 17400)],
                                              [_CFDI_PROPIO, _CFDI_PROV], "CIC190426SD4");
  assert.equal(r.length, 1);
  assert.equal(r[0].gasto.id, "g1");
  assert.equal(r[0].cfdi.uuid, "U1", "hay que enseñar DE CUAL factura salio el numero");
});
t("el importe de un proveedor real no se señala", () => {
  const r = S.gastosConImporteDeFacturaPropia([_g("g2", 17400)], [_CFDI_PROPIO, _CFDI_PROV], "CIC190426SD4");
  assert.deepEqual(r, []);
});
t("sin RFC propio no se puede afirmar nada", () => {
  // Sin el RFC no se sabe cual factura es propia: inventar señalamientos seria peor que callar.
  assert.deepEqual(S.gastosConImporteDeFacturaPropia([_g("g1", 679829.60)], [_CFDI_PROPIO], ""), []);
  // Y el caso que de verdad muerde: un CFDI al que le falta el RFC. Sin la guardia, "" del
  // comprobante casaria con "" del RFC propio y CUALQUIER gasto de ese importe saldria acusado
  // de venir de una factura propia. Acusar en falso quema la tarjeta entera.
  const sinRfc = { uuid:"U9", rfc:"", proveedor:"?", fecha:"2026-08-28", total:679829.60, tipo:"I" };
  assert.deepEqual(S.gastosConImporteDeFacturaPropia([_g("g1", 679829.60)], [sinRfc], ""), []);
  assert.deepEqual(S.gastosConImporteDeFacturaPropia([_g("g1", 679829.60)], [sinRfc], "   "), []);
});
t("el RFC se compara sin importar mayusculas ni espacios", () => {
  const r = S.gastosConImporteDeFacturaPropia([_g("g1", 679829.60)], [_CFDI_PROPIO], "  cic190426sd4 ");
  assert.equal(r.length, 1);
});
t("un gasto en cero no casa con nada", () => {
  const r = S.gastosConImporteDeFacturaPropia([_g("g0", 0)], [{ ..._CFDI_PROPIO, total:0 }], "CIC190426SD4");
  assert.deepEqual(r, []);
});
t("no truena con listas vacias", () => {
  assert.deepEqual(S.gastosConImporteDeFacturaPropia(null, null, "CIC190426SD4"), []);
});

t("el cruce ya devuelve los gastos sin respaldo", () => {
  // Es la prueba de que la direccion nueva quedo CONECTADA, no solo escrita.
  const i = script.indexOf("function conciliarSAT(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/sinRespaldo/.test(b), "sin esto el hallazgo no llega a la pantalla");
  assert.ok(/gastosSinRespaldo\(/.test(b));
});
t("el hallazgo llega a la pantalla, no solo al objeto", () => {
  const i = script.indexOf("function renderConciliacion(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/renderSinRespaldo\(/.test(b), "calcularlo y no pintarlo lo deja igual de invisible");
  assert.ok(/resumenSinRespaldo\(/.test(b), "y tiene que contar en el resumen de arriba");
});
t("sin CFDI del periodo, la tarjeta se calla", () => {
  // Si no se han subido los XML, TODO sale sin respaldo. Gritar ahi enseña a ignorar la alarma,
  // que es la peor forma de perderla.
  const i = script.indexOf("function renderSinRespaldo(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/utiles\.length *=== *0/.test(b), "hace falta la guardia de 'no hay con que comparar'");
});
t("el badge de version no repite la v", () => {
  // APP_BUILD ya termina en "-v8". Anteponerle "v " lo dejaba como "v 2026-09-29-egresos-v8".
  const i = script.indexOf('getElementById("buildBadge")');
  assert.ok(i > -1);
  const b = script.slice(i, i + 160);
  assert.ok(!/"v "\s*\+\s*APP_BUILD/.test(b), "la v queda duplicada");
  assert.ok(/textContent\s*=\s*APP_BUILD/.test(b), "y la version tiene que seguir pintandose");
});
t("las dos tarjetas existen en la pagina", () => {
  assert.ok(html.includes('id="satSinRespaldoCard"'));
  assert.ok(html.includes('id="satPropiasCard"'));
});
t("totalCICSA deja de calcularse para tirarse", () => {
  // Aparecia UNA vez en toda la app: la linea que lo creaba.
  assert.ok(script.split("totalCICSA").length - 1 > 1,
    "calcular el total de lo capturado y no confrontarlo con nada es el hueco de fondo");
});

console.log("\n== la v4 de Manejo de Cortes ==");
// La v4 es identica a la v3 salvo por un campo nuevo: egresos[].proveedor. No trae dinero nuevo
// (aportaciones sigue existiendo y la aritmetica del archivo cuadra), asi que se acepta. Lo que
// NO se puede repetir es lo que paso con la v3: un campo nuevo que la pantalla ignora en
// silencio. Aqui el campo se usa.
const _V4 = JSON.parse(fs.readFileSync(path.join(__dirname, "fixture_cortes_v4.json"), "utf8"));

t("un archivo v4 real se acepta", () => {
  const r = S.validarArchivoCortes(_V4);
  assert.deepEqual(r.errores, [], "el archivo del 29 ago al 01 sep no tiene por que rechazarse");
  assert.ok(r.ok);
});
t("la v4 no cambio la forma: sigue cuadrando sola", () => {
  // Si Manejo de Cortes hubiera movido el significado de un campo, estas cuentas —las mismas que
  // usa avisosControlCortes— dejarian de dar.
  const s = (arr,k) => (arr||[]).reduce((a,x)=>a+(parseFloat(x[k])||0),0);
  const ef = s(_V4.cortes,"boletos25")+s(_V4.cortes,"contratistas")+s(_V4.cortes,"otrosIngresos");
  close(ef, _V4.totales.efectivo, 0.01);
  close(s(_V4.egresos,"monto"), _V4.totales.egresos, 0.01);
  close(_V4.saldoInicial + ef - s(_V4.egresos,"monto"), _V4.conteo.total, 0.01);
  assert.deepEqual(S.avisosControlCortes(_V4), [], "un archivo sano no tiene por que levantar avisos");
});
t("la v4 no trae ningun campo con dinero que la app ignore", () => {
  // Guardia contra el error de la v3: aportaciones llego, la pantalla solo AVISABA, y el saldo
  // salia corto. Si una version futura agrega otra llave arriba, esta prueba lo cuenta.
  const CONOCIDAS = ["version","app","periodo","emitido","saldoInicial","cortes","egresos","aportaciones","conteo","totales"];
  assert.deepEqual(Object.keys(_V4).filter(k=>!CONOCIDAS.includes(k)), [],
    "una llave nueva de nivel superior puede traer dinero: revisala antes de aceptar la version");
});
t("las versiones viejas se siguen aceptando", () => {
  assert.ok(S.CORTES_VERSIONES_OK.includes(1));
  assert.ok(S.CORTES_VERSIONES_OK.includes(3));
  assert.ok(S.CORTES_VERSIONES_OK.includes(4));
});
t("una version que NO existe se sigue rechazando", () => {
  const r = S.validarArchivoCortes({ ..._V4, version: 99 });
  assert.ok(r.errores.some(e=>/no reconocida/i.test(e)), "el candado tiene que seguir cerrado");
});

t("el proveedor del egreso se usa cuando viene", () => {
  // Hasta la v3 el proveedor se DEDUCIA del concepto, que es texto libre: "COMPRA SAMS TELERAS"
  // acababa siendo el nombre del proveedor. La v4 lo manda aparte.
  assert.equal(S.proveedorDeEgresoCorte({ proveedor:"SAMS CLUB", concepto:"COMPRA SAMS TELERAS" }),
               S.canonizarProveedor("SAMS CLUB"));
});
t("y si viene vacio se sigue deduciendo del concepto", () => {
  // Es el caso de TODOS los renglones de este archivo y de todo v1-v3: no puede romperse.
  assert.equal(S.proveedorDeEgresoCorte({ proveedor:"", concepto:"COMPRA SAMS TELERAS" }),
               S.canonizarProveedor("COMPRA SAMS TELERAS"));
  assert.equal(S.proveedorDeEgresoCorte({ concepto:"RENTA CASA ING FRANCISCO" }),
               S.canonizarProveedor("RENTA CASA ING FRANCISCO"));
});
t("un proveedor de puros espacios cuenta como vacio", () => {
  assert.equal(S.proveedorDeEgresoCorte({ proveedor:"   ", concepto:"PAGO PEGADO DE BOLETOS" }),
               S.canonizarProveedor("PAGO PEGADO DE BOLETOS"));
});
t("sin nada, no truena", () => {
  assert.equal(S.proveedorDeEgresoCorte(null), S.canonizarProveedor(""));
});
t("la importacion usa la funcion, no el concepto pelado", () => {
  const i = script.indexOf("function aplicarImportacionCortes(");
  const b = i > -1 ? script.slice(i, i + 6000) : script;
  assert.ok(!/proveedor:\s*canonizarProveedor\(e\.concepto/.test(b),
    "asi se ignoraba el campo nuevo de la v4");
});

console.log("\n== el token de Firebase tambien se reintenta ==");
// fbListCollection reintenta con cuidado cada pagina de Firestore, pero el PRIMER paso —pedir el
// token— no se reintentaba. Un parpadeo de red ahi tiraba la lectura entera y al usuario se le
// decia "recarga la pagina". Es justo la llamada mas fragil: sale a la red de Google cuando el
// token esta por vencer.
tAsyncQ("un parpadeo de red al pedir el token no tira la lectura", async () => {
  let intentos = 0;
  S.auth = { currentUser: { getIdToken: async () => {
    intentos++;
    if(intentos < 3) throw new Error("auth/network-request-failed");
    return "TOKEN_BUENO";
  } } };
  const h = await S.fbAuthHeader();
  assert.equal(h.Authorization, "Bearer TOKEN_BUENO");
  assert.equal(intentos, 3, "tiene que haber reintentado");
  S.auth = { currentUser: { getIdToken: async () => "TOKEN" } };
});
tAsyncQ("si de plano no hay red, el error sale — no un token vacio", async () => {
  S.auth = { currentUser: { getIdToken: async () => { throw new Error("auth/network-request-failed"); } } };
  await assert.rejects(() => S.fbAuthHeader(), /red|network/i,
    "devolver {} en silencio produce un 401 que se lee como 'no tienes permiso'");
  S.auth = { currentUser: { getIdToken: async () => "TOKEN" } };
});
tAsyncQ("sin sesion iniciada no se reintenta nada", async () => {
  S.auth = { currentUser: null };
  assert.deepEqual(await S.fbAuthHeader(), {});
  S.auth = { currentUser: { getIdToken: async () => "TOKEN" } };
});

console.log("\n== el RFC de la empresa es de la EMPRESA, no del navegador ==");
// Vivia solo en localStorage: quien lo escribia lo tenia, y cualquier otro admin —u otro equipo,
// u otro navegador— abria el Balance y veia "lo facturado sale en cero" sin saber por que.
t("si este navegador no lo tiene, se toma del estado compartido", () => {
  S.localStorage.removeItem("cicsa_rfc_propio");
  S.state.rfcPropio = "CIC010101AAA";
  assert.equal(S.rfcPropio(), "CIC010101AAA");
});
t("guardarlo lo deja en los dos lados", () => {
  S.state.rfcPropio = undefined;
  S.localStorage.removeItem("cicsa_rfc_propio");
  S.guardarRfcPropio(" cic010101aaa ");
  assert.equal(S.localStorage.getItem("cicsa_rfc_propio"), "CIC010101AAA", "normalizado y local");
  assert.equal(S.state.rfcPropio, "CIC010101AAA", "y compartido, que es lo que ven los demas");
});
t("un RFC vacio NO viaja al estado compartido", () => {
  // mergeEstados deja ganar al dispositivo local en los escalares: un "" viajando le pisaria
  // el RFC bueno a todos los demas.
  S.state.rfcPropio = "CIC010101AAA";
  S.guardarRfcPropio("");
  assert.equal(S.state.rfcPropio, "CIC010101AAA", "no se puede borrar el de los demas sin querer");
});
t("sin RFC en ningun lado devuelve vacio, no undefined", () => {
  S.state.rfcPropio = undefined;
  S.localStorage.removeItem("cicsa_rfc_propio");
  assert.equal(S.rfcPropio(), "");
});

console.log("\n== la memoria que se come el buzon de Gmail ==");
// La leyenda de "uso elevado de memoria" del navegador solo salia al bajar Gmail. Tres causas,
// todas en la lista de adjuntos: la miniatura de una foto se decodificaba a tamano completo,
// cada PDF dejaba vivo un documento de pdf.js, y los ya procesados seguian cargando su archivo.

t("_b64ABytes devuelve los bytes, no una cadena", () => {
  const b = S._b64ABytes(Buffer.from("hola").toString("base64"));
  assert.ok(b instanceof Uint8Array);
  assert.deepEqual([...b], [104, 111, 108, 97]);
});
t("_b64ABytes con vacio da un arreglo vacio, no truena", () => {
  assert.equal(S._b64ABytes("").length, 0);
  assert.equal(S._b64ABytes(null).length, 0);
});

t("liberar un adjunto le quita el archivo", () => {
  const it = { filename:"f.pdf", msg_id:"m1", data_b64:"QUJD" };
  S._liberarAdjunto(it);
  assert.equal(it.data_b64, undefined, "el archivo entero se queda en RAM si no se suelta");
});
t("pero GUARDA la huella antes de soltarlo", () => {
  // registrarGmailRevisado calcula la huella desde data_b64. Soltarlo sin guardarla dejaba sin
  // registro el "ya revisada" del equipo, y la factura le reaparecia a todos.
  const it = { filename:"f.pdf", msg_id:"m1", data_b64:"QUJD" };
  const esperada = S._gmailHuella("QUJD");
  S._liberarAdjunto(it);
  assert.equal(it._huella, esperada);
  assert.ok(esperada, "la huella no puede salir vacia");
});
t("una huella ya calculada no se recalcula ni se pierde", () => {
  const it = { _huella:"yaEstaba", data_b64:"QUJD" };
  S._liberarAdjunto(it);
  assert.equal(it._huella, "yaEstaba");
});
t("liberar dos veces no rompe nada", () => {
  const it = { data_b64:"QUJD" };
  S._liberarAdjunto(it); const h = it._huella;
  S._liberarAdjunto(it);
  assert.equal(it._huella, h, "la huella sobrevive");
});
t("liberar null no truena", () => {
  assert.doesNotThrow(() => S._liberarAdjunto(null));
});

t("la miniatura de una foto NO se pinta con el archivo entero", () => {
  // <img src="data:...{foto completa}"> decodifica la imagen a su tamano real aunque se vea en
  // 60 pixeles: una foto de 12 MP son ~48 MB de bitmap vivos por miniatura.
  const i = script.indexOf("async function renderGmailInbox(");
  assert.ok(i > -1);
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(!/<img src="data:\$\{item\.mime_type\};base64,\$\{item\.data_b64\}"/.test(b),
    "el navegador guarda el bitmap completo mientras el <img> este en pantalla");
});
t("el PDF de la miniatura se cierra al terminar", () => {
  // pdf.js no libera el documento solo: cada miniatura dejaba vivo el archivo mas su worker.
  const i = script.indexOf("async function renderGmailInbox(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/\.destroy\(\)/.test(b), "sin destroy() el PDF entero se queda en memoria");
});
console.log("\n== miniaturas de las tablas: nunca la foto completa ==");
// Medido en Chromium: 60 gastos con foto de celular de 12 MP subían el navegador de 185 MB a
// 1.1 GB, y 30 respaldos viejos incrustados a 729 MB. Safari, sin memoria, congela la página y la
// deja en negro. Con la miniatura de ~8 KB, una a la vez: 247 y 250 MB.
t("cargarThumbReal guarda la MINIATURA, no un enlace a la foto entera", () => {
  const c = _cuerpoDe("cargarThumbReal");
  assert.ok(!/createObjectURL/.test(c), "un blob URL de la foto completa la deja decodificada en memoria");
  assert.ok(/_miniaturaDeBlob\(/.test(c), "se reduce antes de pintarla");
  assert.ok(/_encolarMiniatura\(/.test(c), "de una en una: nunca dos fotos completas decodificadas a la vez");
});
t("ninguna tabla mete el respaldo o el comprobante COMPLETO a un <img>", () => {
  assert.ok(!/<img src="\$\{g\.respaldo\}"/.test(html), "respaldo viejo incrustado: va a su miniatura");
  assert.ok(!/<img src="\$\{g\.comprobantePago\}" class="comp-thumb/.test(html), "comprobante de pago: va a su miniatura");
  assert.equal((html.match(/p\.dataUrl \? cargarThumbInline\(p\.id, p\.dataUrl, p\.elId\) : cargarThumbReal\(/g) || []).length, 2,
    "Gastos y Pagos reparten a la función que toca");
});
t("un PDF incrustado se queda como ícono: Safari lo dibujaría completo", () => {
  const c = _cuerpoDe("cargarThumbInline");
  assert.ok(/if\(!m \|\| !\/\^image\\\/\/i\.test\(m\[1\]\)\) return;/.test(c), "solo las imágenes tienen miniatura");
  assert.ok(/_encolarMiniatura\(/.test(c) && /_miniaturaImagen\(/.test(c));
});
t("la reducción vive en UN lugar: Gmail y las tablas usan la misma", () => {
  assert.ok(/async function _miniaturaImagen\(b64, mime\)\{\s*return _miniaturaDeBlob\(/.test(html));
  const c = _cuerpoDe("_miniaturaDeBlob");
  assert.ok(/resizeWidth/.test(c) && /bmp\.close\(\)/.test(c), "se decodifica reducida y se suelta el bitmap");
});

tAsyncQ("las miniaturas no arrancan todas a la vez", async () => {
  // Con 80 adjuntos se abrian 80 documentos de pdf.js en el mismo instante. La prueba mira el
  // COMPORTAMIENTO: la segunda no puede empezar antes de que termine la primera.
  const orden = [];
  const tarea = (n) => async () => {
    orden.push("inicia" + n);
    await new Promise(r => setTimeout(r, 10));
    orden.push("termina" + n);
  };
  S._encolarMiniatura(tarea(1));
  S._encolarMiniatura(tarea(2));
  await S._encolarMiniatura(tarea(3));
  assert.deepEqual(orden, ["inicia1","termina1","inicia2","termina2","inicia3","termina3"]);
});
tAsyncQ("una miniatura que truena no atora la cola", async () => {
  const hechas = [];
  S._encolarMiniatura(async () => { throw new Error("PDF corrupto"); });
  await S._encolarMiniatura(async () => { hechas.push("siguiente"); });
  assert.deepEqual(hechas, ["siguiente"], "un adjunto malo dejaba sin miniatura a todos los de abajo");
});
t("a IndexedDB solo va lo pendiente", () => {
  // Clonar los ya procesados —con sus archivos completos— en cada clic es un pico de memoria
  // por algo que fetchGmail descarta de todos modos.
  const i = script.indexOf("function guardarGmailItemsLocal(");
  const b = script.slice(i, i + 400);
  assert.ok(/_done/.test(b), "los procesados no tienen por que guardarse");
});

console.log("\n== el CFDI al que el descarte viejo le borro los datos ==");
// El descarte anterior a v2026-08-31-a reemplazaba el documento entero por la marca. Lo que
// quedo en la nube son comprobantes de TRES campos: ignorado, ignoradoPor, ignoradoTs. Sin
// fecha, sin importe, sin RFC, sin UUID en el campo. Se ven en pantalla y hay que tratarlos
// como lo que son: sin datos, no como un CFDI de importe cero.
const _MUTILADO = { id:"27be33e7-fe08-494f-b936-be8985cb1b09", ignorado:true, ignoradoPor:"Francisco", ignoradoTs:"2026-09-01T10:00:00.000Z" };

t("un CFDI sin fecha ni importe esta incompleto", () => {
  assert.equal(S.cfdiIncompleto(_MUTILADO), true);
});
t("un CFDI entero no lo esta", () => {
  assert.equal(S.cfdiIncompleto(_c("a","2026-08-19","SUPERSERVICIO PACIFICO AM",1400.00)), false);
});
t("un comprobante de importe cero SI tiene datos", () => {
  // Cero es un importe; ausente no lo es. Confundirlos borraria comprobantes legitimos.
  assert.equal(S.cfdiIncompleto(_c("a","2026-08-19","X",0)), false);
});
t("sin importe no hay nada que conciliar", () => {
  assert.equal(S.cfdiIncompleto({ fecha:"2026-08-19", proveedor:"X" }), true);
});
t("sin fecha pero CON importe sigue contando", () => {
  // Se mira el importe, no la fecha. Un CFDI sin fecha todavia se empareja por UUID o por folio
  // y sigue siendo dinero real: sacarlo de la pantalla lo desapareceria.
  assert.equal(S.cfdiIncompleto({ total:1400, proveedor:"X" }), false);
});
t("null esta incompleto y no truena", () => {
  assert.equal(S.cfdiIncompleto(null), true);
});

t("un CFDI mutilado NUNCA entra a la conciliacion", () => {
  // Si entrara, saldria como pendiente sin nada que ver y ademas envenenaria el total: sumar
  // undefined da NaN y el balance entero se vuelve NaN.
  const sinMarca = { id:_MUTILADO.id };
  const r = S.filtrarCfdisConciliables([sinMarca, _c("b","2026-08-19","X",1400)], "");
  assert.equal(r.utiles.length, 1, "solo el que tiene datos");
  assert.equal(r.utiles[0].uuid, "b");
  assert.equal(r.omitidos.SIN_DATOS, 1);
});
t("el total del SAT no se vuelve NaN por un mutilado", () => {
  const r = S.filtrarCfdisConciliables([{ id:"x" }, _c("b","2026-08-19","X",1400)], "");
  const total = r.utiles.reduce((s,c)=>s+c.total, 0);
  assert.ok(Number.isFinite(total), "un solo comprobante sin importe borraba el balance entero");
  close(total, 1400, 0.01);
});
t("descartado gana a sin datos: es lo que explica por que esta asi", () => {
  const r = S.filtrarCfdisConciliables([_MUTILADO], "");
  assert.equal(r.omitidos.DESCARTADO, 1);
  assert.equal(r.omitidos.SIN_DATOS, undefined);
});

t("el resumen cuenta cuantos perdieron los datos", () => {
  const r = S.resumenDescarte([_MUTILADO, _c("b","2026-08-19","X",1400)]);
  assert.equal(r.n, 2);
  assert.equal(r.sinDatos, 1, "decir '2 - $1,400' sin mas hace leer 1,400 como el total de los dos");
  close(r.total, 1400, 0.01);
});

t("la pantalla de descartados no puede escribir $NaN", () => {
  const i = script.indexOf("function renderDescartados(");
  assert.ok(i > -1);
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  // Ojo: quitar todo lo que siga a "//" se come las URLs (https://...). Solo lineas completas.
  const vivo = b.replace(/^\s*\/\/.*$/gm, "");
  // El importe se puede seguir pintando: lo que no puede es pintarse SIN preguntar antes si el
  // comprobante lo tiene. fmt(undefined) imprime "$NaN" en una pantalla de contabilidad.
  const guarda = vivo.indexOf("cfdiIncompleto(");
  const pinta  = vivo.indexOf("fmt(c.total)");
  assert.ok(guarda > -1, "hay que distinguir el que perdio los datos");
  assert.ok(pinta === -1 || guarda < pinta, "se pregunta ANTES de imprimir el importe");
  assert.ok(/c\.id/.test(vivo), "y ensenar el UUID, que es lo unico que le queda");
});
t("y dice como recuperarlos", () => {
  const i = html.indexOf('id="descAvisoSinDatos"');
  assert.ok(i > -1, "sin aviso, el contador no sabe que hacer con seis renglones vacios");
  const b = html.slice(i, i + 900);
  assert.ok(/XML/.test(b), "volver a subir el XML es lo que devuelve los datos");
});
t("los omitidos por falta de datos se nombran", () => {
  const i = script.indexOf("function pintarCfdisOmitidos(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(b.includes('"SIN_DATOS"'), "un CFDI omitido sin decir por que es un CFDI perdido");
});

console.log("\n== de donde sale un precio, y hasta cuando vale ==");
// Dos origenes que no valen lo mismo. Una factura es el dato fiscal y no caduca: lo que se pago
// en julio se pago en julio. Un precio consultado a mano envejece, y a los 60 dias hay que
// revaluarlo — pero se SIGUE publicando marcado, porque desaparecer en silencio es lo que llevo
// a que Menu inventara $50/kg.

t("la vigencia son 60 dias", () => {
  // Un const de vm.runInContext queda en el ambito lexico del contexto, no como propiedad del
  // sandbox: S.VIGENCIA_DIAS seria undefined y la comparacion pasaria sin probar nada.
  assert.equal(vm.runInContext("VIGENCIA_DIAS", sandbox), 60);
});
t("una factura no caduca nunca", () => {
  const v = S.vigenciaPrecio({ precio_origen:"factura", fecha_precio:"2020-01-01" }, "2026-08-30");
  assert.equal(v.aplica, false);
  assert.equal(v.estado, "na");
});
t("un provisional recien capturado esta vigente, y vence a los 60 dias", () => {
  const v = S.vigenciaPrecio({ precio_origen:"web", precio_fecha_consulta:"2026-08-28" }, "2026-08-30");
  assert.equal(v.estado, "vigente");
  assert.equal(v.hasta, "2026-10-27", "28 de agosto + 60 dias");
  assert.equal(v.dias, 58);
});
t("a 7 dias o menos avisa antes de que truene", () => {
  const v = S.vigenciaPrecio({ precio_origen:"web", precio_fecha_consulta:"2026-08-28" }, "2026-10-21");
  assert.equal(v.estado, "por_vencer");
  assert.equal(v.dias, 6);
});
t("el dia 60 todavia vale; el 61 pide revaluar", () => {
  const p = { precio_origen:"web", precio_fecha_consulta:"2026-08-28" };
  assert.equal(S.vigenciaPrecio(p, "2026-10-27").estado, "por_vencer", "el ultimo dia sigue siendo valido");
  assert.equal(S.vigenciaPrecio(p, "2026-10-28").estado, "revaluar");
});
t("una vigencia escrita a mano le gana a los 60 por defecto", () => {
  // La carne no envejece como una especia: se puede acortar producto por producto.
  const v = S.vigenciaPrecio({ precio_origen:"web", precio_fecha_consulta:"2026-08-28",
                               precio_vigencia_hasta:"2026-09-15" }, "2026-08-30");
  assert.equal(v.hasta, "2026-09-15");
  assert.equal(v.estado, "vigente");
});
t("un provisional sin fecha pide revaluar, no se da por bueno", () => {
  // Sin fecha con que contar no se puede AFIRMAR que siga vigente. Pedir revaluacion es la
  // respuesta prudente, y ademas hace visible al producto capturado sin fecha.
  const v = S.vigenciaPrecio({ precio_origen:"web" }, "2026-08-30");
  assert.equal(v.estado, "revaluar");
});
t("sin fecha de consulta cuenta desde la del precio", () => {
  const v = S.vigenciaPrecio({ precio_origen:"web", fecha_precio:"2026-08-28" }, "2026-08-30");
  assert.equal(v.hasta, "2026-10-27");
});
t("no truena con basura", () => {
  assert.equal(S.vigenciaPrecio(null, "2026-08-30").estado, "na");
  assert.equal(S.vigenciaPrecio({ precio_origen:"web", precio_vigencia_hasta:"no-es-fecha" }, "2026-08-30").estado, "revaluar");
});

console.log("\n== la factura le gana al provisional SIEMPRE ==");
// La tentacion es resolverlo con "gana el mas reciente". Con provisionales eso falla: uno
// capturado hoy es mas reciente que una factura de la semana pasada, y ganaria — dejando a Menu
// costeando con una consulta de internet habiendo documento fiscal.

t("una factura VIEJA reemplaza a un provisional NUEVO", () => {
  const p = { precio_actual:214.50, fecha_precio:"2026-08-28", precio_origen:"web",
              precio_fuente:"tienda en linea", precio_fecha_consulta:"2026-08-28" };
  const r = S.aplicarPrecioDeFactura(p, { precio:186.40, fecha:"2026-08-14", folio:"A1" });
  assert.ok(r, "la factura tiene que entrar aunque sea anterior");
  close(r.precio_actual, 186.40, 0.01);
  assert.equal(r.precio_origen, "factura");
  assert.equal(r._reemplazoProvisional, true);
});
t("al reemplazar se limpia la procedencia del provisional", () => {
  // Dejarla puesta haria ver a una factura como si siguiera sostenida por una pagina de
  // internet, y la vigencia la caducaria sin razon.
  const p = { precio_actual:214.50, fecha_precio:"2026-08-28", precio_origen:"web",
              precio_fuente:"tienda en linea", precio_fecha_consulta:"2026-08-28",
              precio_vigencia_hasta:"2026-10-27" };
  const r = S.aplicarPrecioDeFactura(p, { precio:186.40, fecha:"2026-08-14" });
  assert.equal(r.precio_fuente, "");
  assert.equal(r.precio_fecha_consulta, "");
  assert.equal(r.precio_vigencia_hasta, "");
  assert.equal(S.vigenciaPrecio(r, "2027-01-01").estado, "na", "y ya no caduca");
});
t("lo que habia queda en el historial", () => {
  const p = { precio_actual:214.50, fecha_precio:"2026-08-28", precio_origen:"web", precio_fuente:"tienda" };
  const r = S.aplicarPrecioDeFactura(p, { precio:186.40, fecha:"2026-08-14" });
  assert.equal(r.precio_historial.length, 1);
  close(r.precio_historial[0].precio, 214.50, 0.01);
  assert.equal(r.precio_historial[0].origen, "web");
  assert.equal(r.precio_historial[0].fuente, "tienda");
});
t("el historial se queda en los ultimos 5", () => {
  const p = { precio_actual:10, fecha_precio:"2026-01-01", precio_origen:"factura",
              precio_historial:[1,2,3,4,5].map(n=>({precio:n, fecha:"2025-01-0"+n, origen:"factura"})) };
  const r = S.aplicarPrecioDeFactura(p, { precio:20, fecha:"2026-02-01" });
  assert.equal(r.precio_historial.length, 5);
  close(r.precio_historial[4].precio, 10, 0.01, "el mas reciente al final");
  close(r.precio_historial[0].precio, 2, 0.01, "y el mas viejo se cae");
});
t("entre DOS facturas sigue ganando la mas reciente", () => {
  const p = { precio_actual:200, fecha_precio:"2026-08-20", precio_origen:"factura" };
  assert.equal(S.aplicarPrecioDeFactura(p, { precio:150, fecha:"2026-07-01" }), null, "la vieja no entra");
  const r = S.aplicarPrecioDeFactura(p, { precio:150, fecha:"2026-08-25" });
  assert.ok(r); close(r.precio_actual, 150, 0.01);
});
t("una factura del mismo dia si actualiza", () => {
  const p = { precio_actual:200, fecha_precio:"2026-08-20", precio_origen:"factura" };
  const r = S.aplicarPrecioDeFactura(p, { precio:150, fecha:"2026-08-20" });
  assert.ok(r, "refacturaciones y correcciones del mismo dia tienen que poder entrar");
});
t("un precio de cero o negativo no reemplaza nada", () => {
  const p = { precio_actual:200, fecha_precio:"2026-08-20", precio_origen:"web" };
  assert.equal(S.aplicarPrecioDeFactura(p, { precio:0, fecha:"2026-08-25" }), null);
  assert.equal(S.aplicarPrecioDeFactura(p, { precio:-5, fecha:"2026-08-25" }), null);
  assert.equal(S.aplicarPrecioDeFactura(p, null), null);
  assert.equal(S.aplicarPrecioDeFactura(null, { precio:10 }), null);
});
t("un producto sin precio previo no inventa historial", () => {
  const r = S.aplicarPrecioDeFactura({ nombre_comercial:"Ajo" }, { precio:140, fecha:"2026-08-14" });
  assert.deepEqual(r.precio_historial, []);
});

console.log("\n== un provisional no se publica sin decir de donde salio ==");
t("falta la fuente: no se puede validar", () => {
  const base = { nombre_comercial:"Comino", unidad_base:"kg", contenido_cantidad:1, contenido_unidad:"kg" };
  assert.equal(S.puedeValidarse({ ...base, precio_origen:"web", precio_fecha_consulta:"2026-08-28" }), false);
  assert.ok(/de donde salio|dónde salió/.test(S.motivoNoValidable({ ...base, precio_origen:"web", precio_fecha_consulta:"2026-08-28" })));
});
t("falta la fecha de consulta: tampoco", () => {
  const base = { nombre_comercial:"Comino", unidad_base:"kg", contenido_cantidad:1, contenido_unidad:"kg" };
  assert.equal(S.puedeValidarse({ ...base, precio_origen:"web", precio_fuente:"tienda en linea" }), false);
});
t("con fuente y fecha si se valida", () => {
  assert.equal(S.puedeValidarse({ nombre_comercial:"Comino", unidad_base:"kg", contenido_cantidad:1,
    contenido_unidad:"kg", precio_origen:"web", precio_fuente:"tienda en linea",
    precio_fecha_consulta:"2026-08-28" }), true);
});
t("una factura no necesita fuente: su respaldo es el CFDI", () => {
  assert.equal(S.puedeValidarse({ nombre_comercial:"Ajo", unidad_base:"kg", contenido_cantidad:1,
    contenido_unidad:"kg", precio_origen:"factura" }), true);
});
t("los espacios no cuentan como fuente", () => {
  assert.equal(S.puedeValidarse({ nombre_comercial:"Comino", unidad_base:"kg", contenido_cantidad:1,
    contenido_unidad:"kg", precio_origen:"web", precio_fuente:"   ",
    precio_fecha_consulta:"2026-08-28" }), false);
});

console.log("\n== lo publicado dice su origen, y el vencido NO desaparece ==");
const _fila = (prod) => ({ incluir:true, nombreSync:"X", sinonimosSync:[], producto:prod,
                           calc:{ ok:true, precio:100, unidadBase:"kg" } });
t("una factura se publica como no provisional", () => {
  const m = S.construirMapaPreciosMenu([_fila({ precio_origen:"factura", fecha_precio:"2026-08-14" })],
                                       {}, "21/08/2026", "2026-08-30");
  assert.equal(m["X"].origen, "factura");
  assert.equal(m["X"].provisional, false);
  assert.equal(m["X"].vigencia, undefined, "una factura no lleva vigencia");
});
t("un provisional vigente se publica marcado y con su fecha limite", () => {
  const m = S.construirMapaPreciosMenu([_fila({ precio_origen:"web", precio_fecha_consulta:"2026-08-28" })],
                                       {}, "29/08/2026", "2026-08-30");
  assert.equal(m["X"].origen, "web");
  assert.equal(m["X"].provisional, true);
  assert.equal(m["X"].vigencia, "2026-10-27");
  assert.equal(m["X"].revaluar, false);
});
t("un provisional VENCIDO se sigue publicando, marcado para revaluar", () => {
  // Es la decision del diseño: dejar de publicarlo deja a la receta sin costo y en silencio, y
  // ese silencio es lo que hizo que Menu inventara un precio. Mejor viejo y señalado que hueco.
  const m = S.construirMapaPreciosMenu([_fila({ precio_origen:"web", precio_fecha_consulta:"2026-01-01" })],
                                       {}, "30/08/2026", "2026-08-30");
  assert.ok(m["X"], "tiene que seguir ahi");
  close(m["X"].precio, 100, 0.01);
  assert.equal(m["X"].revaluar, true);
});
t("un producto sin origen se toma como factura (todo el historico)", () => {
  // Los productos que ya existian no traen precio_origen. Asumir "web" los caducaria a todos de
  // golpe y llenaria Menu de avisos falsos.
  const m = S.construirMapaPreciosMenu([_fila({ fecha_precio:"2026-08-14" })], {}, "21/08/2026", "2026-08-30");
  assert.equal(m["X"].origen, "factura");
  assert.equal(m["X"].provisional, false);
});

console.log("\n== faltantes de Menu: el precio ya estaba, con otro nombre ==");
// Al cruzar los 96 faltantes que exporto Menu contra las 239 llaves publicadas apareció que 25 YA
// tenian precio bajo otro nombre, y esos 25 concentraban 205 de los 353 usos en recetas. No
// faltaba el precio: faltaba el sinonimo. Los casos de abajo son textuales de ese cruce.

t("lee el CSV que exporta Menu", () => {
  const f = S.parsearFaltantesCsv(
    'Prioridad,Ingrediente,Recetas afectadas,Variantes en las recetas\n' +
    '1,Ajo,53,"Ajo (42); ajo (11)"\n' +
    '3,Aceite,37,"Aceite (32); aceite (5)"\n');
  assert.equal(f.length, 2);
  assert.equal(f[0].nombre, "Ajo");
  assert.equal(f[0].recetas, 53);
});
t("las comas dentro de comillas no parten la fila", () => {
  // "Ajo (42); ajo (11)" y las listas de recetas llevan comas adentro.
  const f = S.parsearFaltantesCsv('Ingrediente,Recetas afectadas,Ejemplos\nSal,53,"Uno, Dos, Tres"\n');
  assert.equal(f.length, 1);
  assert.equal(f[0].nombre, "Sal");
  assert.equal(f[0].recetas, 53);
});
t("el BOM del inicio no se come la primera columna", () => {
  // El archivo real venia con BOM: sin quitarlo, la cabecera no casaba y salian cero filas.
  const f = S.parsearFaltantesCsv('\uFEFFPrioridad,Ingrediente,Recetas afectadas\n1,Ajo,53\n');
  assert.equal(f.length, 1);
  assert.equal(f[0].nombre, "Ajo");
});
t("sale ordenado por cuanto duele, no por orden de archivo", () => {
  const f = S.parsearFaltantesCsv('Ingrediente,Recetas afectadas\nComino,5\nAjo,53\nPapa,11\n');
  assert.deepEqual(f.map(x=>x.nombre), ["Ajo", "Papa", "Comino"]);
});
t("un archivo sin columna Ingrediente no inventa filas", () => {
  assert.deepEqual(S.parsearFaltantesCsv("Producto,Precio\nAjo,10\n"), []);
  assert.deepEqual(S.parsearFaltantesCsv(""), []);
  assert.deepEqual(S.parsearFaltantesCsv(null), []);
});

console.log("\n== la guardia que impide costear col a precio de pollo ==");
// posibleMismoIngrediente casa por subcadena, y por subcadena "pollo" esta dentro de "repollo" y
// "sal" dentro de "salsa bbq". El cruce real propuso las dos. Lo que separa esos desastres de
// "Aceite -> Aceite vegetal" no es el parecido ni el tamaño: es si la palabra esta COMPLETA.

t("Repollo contra Pollo se marca: comparten letras, no una palabra", () => {
  const r = S.riesgoAlias("Repollo", { nombre_comercial:"Pollo", unidad_base:"kg" });
  assert.ok(r, "tiene que levantar sospecha");
  assert.equal(r.tipo, "pedazo");
});
t("Sal contra Salsa BBQ se marca por lo mismo", () => {
  // 53 recetas costeadas con salsa embotellada a $37.50/lt si esto pasa de largo.
  const r = S.riesgoAlias("Sal", { nombre_comercial:"Salsa BBQ", unidad_base:"lt" });
  assert.ok(r); assert.equal(r.tipo, "pedazo");
});
t("Aceite contra Aceite vegetal NO se marca: ahi si es palabra entera", () => {
  assert.equal(S.riesgoAlias("Aceite", { nombre_comercial:"Aceite vegetal", unidad_base:"lt" }), null);
});
t("Jalapeno contra Chile jalapeno tampoco", () => {
  assert.equal(S.riesgoAlias("Jalapeno", { nombre_comercial:"Chile jalapeno", unidad_base:"kg" }), null);
});
t("los acentos no cambian el veredicto", () => {
  assert.equal(S.riesgoAlias("Jalapeño", { nombre_comercial:"Chile jalapeno", unidad_base:"kg" }), null);
  assert.equal(S.riesgoAlias("Rollo Norteño", { nombre_comercial:"Rollo Norteno de Res", unidad_base:"kg" }), null);
});
t("la unidad que no cuadra se marca aunque el nombre encaje", () => {
  // Harina -> Tortilla de Harina, $3/pz. "harina" SI es palabra entera ahi, asi que la guardia
  // de palabra no lo caza; la de unidad si. Hacen falta las dos.
  const r = S.riesgoAlias("Harina", { nombre_comercial:"Tortilla de Harina", unidad_base:"pz" }, "kg");
  assert.ok(r); assert.equal(r.tipo, "unidad");
});
t("sin unidad esperada no se inventa un problema de unidad", () => {
  assert.equal(S.riesgoAlias("Harina", { nombre_comercial:"Tortilla de Harina", unidad_base:"pz" }), null);
});
t("un producto sin nombre no pasa como candidato bueno", () => {
  const r = S.riesgoAlias("Ajo", { nombre_comercial:"", unidad_base:"kg" });
  assert.ok(r); assert.equal(r.tipo, "vacio");
});
t("_esPalabraCompleta hace justo eso y nada mas", () => {
  assert.equal(S._esPalabraCompleta("aceite", "aceite vegetal"), true);
  assert.equal(S._esPalabraCompleta("pollo", "repollo"), false);
  assert.equal(S._esPalabraCompleta("sal", "salsa bbq"), false);
  assert.equal(S._esPalabraCompleta("pierna y muslo", "pierna y muslo de pollo"), true);
  assert.equal(S._esPalabraCompleta("", "algo"), false);
});

console.log("\n== el plan: que hacer con cada faltante ==");
const CAT = [
  { id:"1", nombre_comercial:"Aceite vegetal",         unidad_base:"lt", estado:"validado", sinonimos_menu:[] },
  { id:"2", nombre_comercial:"Pierna y muslo de pollo", unidad_base:"kg", estado:"validado", sinonimos_menu:[] },
  { id:"3", nombre_comercial:"Pollo",                   unidad_base:"kg", estado:"validado", sinonimos_menu:[] },
  { id:"4", nombre_comercial:"Comino",                  unidad_base:"kg", estado:"validado", sinonimos_menu:["comino molido"] },
];

t("lo que ya se publica con ese nombre queda cubierto, sin preguntar", () => {
  const p = S.planAlias([{ nombre:"Comino", recetas:5 }], CAT);
  assert.equal(p[0].estado, "cubierto");
  assert.equal(p[0].candidatos.length, 0);
});
t("un sinonimo YA capturado tambien cuenta como cubierto", () => {
  // Si no, cada importacion volveria a preguntar por lo mismo que ya se resolvio.
  const p = S.planAlias([{ nombre:"comino molido", recetas:4 }], CAT);
  assert.equal(p[0].estado, "cubierto");
});
t("Aceite encuentra a Aceite vegetal, sin sospecha", () => {
  const p = S.planAlias([{ nombre:"Aceite", recetas:37 }], CAT);
  assert.equal(p[0].estado, "candidatos");
  assert.equal(p[0].candidatos[0].producto.id, "1");
  assert.equal(p[0].candidatos[0].riesgo, null);
});
t("Repollo encuentra a Pollo pero llega MARCADO", () => {
  // No se esconde el candidato: se enseña con el motivo, porque esconderlo tampoco ayuda a
  // quien tiene que decidir. Lo que no se hace es aplicarlo solo.
  const p = S.planAlias([{ nombre:"Repollo", recetas:1 }], CAT);
  assert.equal(p[0].estado, "candidatos");
  assert.ok(p[0].candidatos[0].riesgo, "tiene que venir con su advertencia");
});
t("los candidatos limpios salen antes que los sospechosos", () => {
  // "Sal" casa con los dos: con "Salsa BBQ" por pedazo de palabra (mal) y con "Sal de grano"
  // por palabra entera (bien). El sospechoso va primero en el catalogo a proposito: si nadie
  // ordena, es el que ve la persona arriba y el que va a aceptar de corrido.
  const cat = [
    { id:"a", nombre_comercial:"Salsa BBQ",   unidad_base:"lt", estado:"validado", sinonimos_menu:[] },
    { id:"b", nombre_comercial:"Sal de grano", unidad_base:"kg", estado:"validado", sinonimos_menu:[] },
  ];
  const c = S.planAlias([{ nombre:"Sal", recetas:53 }], cat)[0].candidatos;
  assert.equal(c.length, 2, "los dos tienen que aparecer");
  assert.equal(c[0].producto.id, "b", "primero el limpio");
  assert.equal(c[0].riesgo, null);
  assert.ok(c[1].riesgo, "y el sospechoso al final, con su motivo");
});
t("lo que no se parece a nada pide precio nuevo", () => {
  const p = S.planAlias([{ nombre:"Chile morita", recetas:3 }], CAT);
  assert.equal(p[0].estado, "sin_candidato");
});
t("un producto ignorado no se ofrece como candidato", () => {
  // "Ignorado" significa que alguien ya dijo que eso no se costea. Proponerlo lo revive.
  const cat = [{ id:"9", nombre_comercial:"Agua", unidad_base:"lt", estado:"ignorado", sinonimos_menu:[] }];
  assert.equal(S.planAlias([{ nombre:"Agua", recetas:4 }], cat)[0].estado, "sin_candidato");
});
t("el resumen cuenta recetas, no renglones", () => {
  // 25 filas suena poco; 205 usos en recetas es lo que de verdad se arregla.
  const r = S.resumenPlanAlias(S.planAlias([
    { nombre:"Aceite", recetas:37 }, { nombre:"Comino", recetas:5 }, { nombre:"Chile morita", recetas:3 },
  ], CAT));
  assert.equal(r.candidatos, 1);   assert.equal(r.recetas.candidatos, 37);
  assert.equal(r.cubierto, 1);     assert.equal(r.recetas.cubierto, 5);
  assert.equal(r.sin_candidato, 1);assert.equal(r.recetas.sin_candidato, 3);
  assert.equal(r.total, 45);
});
t("no truena con catalogo vacio ni con basura", () => {
  assert.deepEqual(S.planAlias([], []), []);
  assert.deepEqual(S.planAlias(null, null), []);
  assert.equal(S.planAlias([{ nombre:"Ajo", recetas:1 }], null)[0].estado, "sin_candidato");
});

console.log("\n== escribir el sinonimo sin ensuciar el producto ==");
t("agrega el nombre nuevo conservando los que ya estaban", () => {
  const s = S.conSinonimoAgregado({ nombre_comercial:"Comino", sinonimos_menu:["comino molido"] }, "Comino en polvo");
  assert.deepEqual(s, ["comino molido", "Comino en polvo"]);
});
t("no duplica por mayusculas ni acentos", () => {
  assert.equal(S.conSinonimoAgregado({ nombre_comercial:"Comino", sinonimos_menu:["Comino molido"] }, "comino molido"), null);
  assert.equal(S.conSinonimoAgregado({ nombre_comercial:"Jalapeno", sinonimos_menu:["Jalapeño"] }, "jalapeno"), null);
});
t("no se agrega a si mismo como sinonimo", () => {
  // El nombre principal ya se publica solo; repetirlo solo engorda el documento.
  assert.equal(S.conSinonimoAgregado({ nombre_comercial:"Aceite vegetal", sinonimos_menu:[] }, "aceite vegetal"), null);
});
t("respeta ingrediente_generico como principal cuando existe", () => {
  assert.equal(S.conSinonimoAgregado({ nombre_comercial:"Aceite Nutrioli 20L", ingrediente_generico:"Aceite", sinonimos_menu:[] }, "aceite"), null);
});
t("un nombre vacio no escribe nada", () => {
  assert.equal(S.conSinonimoAgregado({ nombre_comercial:"X", sinonimos_menu:[] }, "  "), null);
  assert.equal(S.conSinonimoAgregado(null, "Ajo"), null);
});

console.log("\n== la fecha publicada tiene que ser la del precio ==");
t("cada entrada lleva fecha_precio, no solo la de sincronizacion", () => {
  // Las 239 llaves publicadas decian todas 21/08/2026 porque aqui se estampaba fechaHoy. En Menu
  // una factura de enero y una de agosto se veian igual de frescas, y sin fecha real no hay
  // forma de caducar nada.
  const m = S.construirMapaPreciosMenu([{
    incluir:true, nombreSync:"Ajo", sinonimosSync:[],
    producto:{ fecha_precio:"2026-08-14" },
    calc:{ ok:true, precio:140.51, unidadBase:"kg" },
  }], {}, "21/08/2026");
  assert.equal(m["Ajo"].fecha_precio, "2026-08-14", "la fecha DEL PRECIO");
  assert.equal(m["Ajo"].fecha, "21/08/2026", "y la de sincronizacion se conserva para no romper Menu");
});
t("un producto sin fecha de precio no inventa una", () => {
  const m = S.construirMapaPreciosMenu([{
    incluir:true, nombreSync:"Sal", sinonimosSync:[], producto:{},
    calc:{ ok:true, precio:10, unidadBase:"kg" },
  }], {}, "21/08/2026");
  assert.equal(m["Sal"].fecha_precio, "", "vacio es honesto; la fecha de hoy seria mentira");
});

console.log("\n== contra QUE se compara el gasto del periodo ==");
// Caso real del 03 al 31 de agosto de 2026: objetivo asignado 350,000/semana, pero las metas por
// categoria sumaban 547,000/semana. Con 29 dias (factor 4.142857) la pantalla contestaba dos cosas
// opuestas con los mismos datos: contra la suma de categorias el gasto salia POR DEBAJO y en verde
// (+805,968.96), contra el objetivo salia POR ENCIMA y en rojo (-10,173.90). Las dos cuentas
// estaban bien. Lo que faltaba era decir cual manda.

const F29 = 29 / 7;

t("manda el objetivo asignado, no la suma de categorias", () => {
  const B = S.basePresupuestoPeriodo(350000, 547000, F29);
  close(B.objetivo, 1450000, 0.01);
  close(B.suma, 2266142.86, 0.01);
  close(B.base, 1450000, 0.01, "el tope es el que alguien asigno");
  assert.equal(B.fuente, "asignado");
});
t("el descuadre queda dicho, no escondido", () => {
  // Es la cifra que explica por que las dos lecturas se contradecian.
  const B = S.basePresupuestoPeriodo(350000, 547000, F29);
  close(B.descuadre, 816142.86, 0.01, "las categorias reparten de mas");
  assert.ok(B.descuadre > 0);
});
t("repartir de menos tambien es descuadre, con el signo al reves", () => {
  const B = S.basePresupuestoPeriodo(350000, 300000, 1);
  close(B.descuadre, -50000, 0.01);
  close(B.base, 350000, 0.01, "el tope no baja porque se reparta de menos");
});
t("cuadrado es descuadre cero", () => {
  const B = S.basePresupuestoPeriodo(350000, 350000, F29);
  close(B.descuadre, 0, 0.005);
  close(B.base, B.suma, 0.01);
});
t("sin objetivo asignado el tope es la suma de categorias", () => {
  // Es el unico numero que queda; comparar contra cero pintaria TODO en rojo.
  const B = S.basePresupuestoPeriodo(0, 547000, F29);
  close(B.base, 2266142.86, 0.01);
  assert.equal(B.fuente, "categorias");
  assert.equal(B.descuadre, 0, "sin tope no hay nada que descuadre");
});
t("el objetivo tambien se prorratea, no se compara semanal contra un mes", () => {
  // El error que ya se corrigio una vez en Seguimiento: un mes de gasto contra la meta de UNA
  // semana hace que todo salga excedido.
  const B = S.basePresupuestoPeriodo(350000, 350000, F29);
  close(B.objetivo, 1450000, 0.01);
  assert.ok(B.objetivo > 350000, "sin prorratear, el tope de 29 dias seria el de 7");
});
t("factor invalido o ausente vale 1, no cero", () => {
  // Con factor 0 el tope seria 0 y toda la pantalla saldria excedida.
  [undefined, null, 0, -3, NaN, "cuatro"].forEach(f => {
    const B = S.basePresupuestoPeriodo(350000, 350000, f);
    close(B.objetivo, 350000, 0.01, "factor " + String(f));
  });
});
t("no truena con basura en las cifras", () => {
  const B = S.basePresupuestoPeriodo(undefined, null, 1);
  assert.equal(B.objetivo, 0);
  assert.equal(B.suma, 0);
  assert.equal(B.base, 0);
  assert.equal(B.fuente, "categorias");
});

t("la barra del admin y la tarjeta hacen la MISMA cuenta", () => {
  // Guardia sobre el fuente: si cada una vuelve a calcular su tope por su cuenta, vuelven a poder
  // contradecirse — que es exactamente el reporte que origino esto.
  const cuerpo = (n) => {
    const i = script.indexOf("function " + n + "(");
    assert.ok(i > -1, "no encontre " + n);
    let j = script.indexOf("{", i), d = 0;
    for (let k = j; k < script.length; k++) {
      if (script[k] === "{") d++;
      else if (script[k] === "}") { d--; if (!d) return script.slice(i, k + 1); }
    }
    return "";
  };
  ["actualizarTotalPresupuesto", "renderDetallePresupuesto"].forEach(n => {
    const b = cuerpo(n).replace(/\/\/[^\n]*/g, "");
    assert.ok(b.includes("basePresupuestoPeriodo("), n + " tiene que salir del calculo compartido");
    // Y tiene que USAR lo que devuelve. Llamarla y despues recalcular por tu cuenta deja el
    // nombre puesto y la contradiccion intacta, que es lo que hay que impedir.
    assert.ok(!/\*\s*F\.factor/.test(b), n + " volvio a prorratear por su cuenta");
  });
});

console.log("\n== Seguimiento se fusiono en Presupuesto ==");
// Seguimiento dibujaba por tercera vez la comparacion gasto-vs-presupuesto por categoria que
// budgetGrid ya pinta con los mismos numeros, y su tabla de detalle ya solo aportaba la forma de
// pago — que Gastos tambien edita desde el paso 1. Lo que quedaba propio eran los exportadores y
// el resumen que veia quien no es admin. Todo eso vive ahora en Presupuesto.

t("hay un modo que ve todo y solo cambia la forma de pago", () => {
  const p = S.permisosDetalle("pago");
  assert.equal(p.formaPago, true, "es lo unico que esta pantalla toca");
  assert.equal(p.borrar, false, "borrar vive SOLO en Gastos");
  assert.equal(p.importe, false);
  assert.equal(p.categoria, false);
  assert.equal(p.proveedor, false);
  assert.equal(p.folio, false);
  assert.equal(p.verFactura, true, "revisar un pago sin poder ver el comprobante no sirve");
});
t("un modo que no existe cae en lectura, no en edicion", () => {
  // Si alguien teclea mal el nombre del modo, el peor default posible seria dejar editar.
  const p = S.permisosDetalle("pagos");   // el plural, un dedazo natural
  assert.equal(p.formaPago, false);
  assert.equal(p.borrar, false);
});

t("no quedo ni un cable suelto de Seguimiento", () => {
  // Guardia sobre el fuente. Al quitar una pantalla lo que truena no es lo que se borra, es lo que
  // se queda apuntando a lo borrado: un boton en la barra sin pagina detras, o un repintado que
  // llama a una funcion que ya no existe. Eso falla en silencio y solo se ve usandola.
  // Ojo con las subcadenas: "page-reporte" vive dentro de "page-reportes", que es Auditoria y
  // sigue existiendo. Por eso el id se busca con sus comillas y no suelto.
  assert.ok(!html.includes('id="page-reporte"'), "quedo la pagina de Seguimiento");
  ["reporteContent", "reportePeriodoSel", "renderReporteActual",
   "renderSeguimientoVista"].forEach(x => {
    assert.ok(!html.includes(x), "quedo una referencia viva a " + x);
  });
});
t("cada showPage() apunta a una pagina que existe", () => {
  // La guardia general, no solo para este cambio: un boton que lleva a una pagina inexistente
  // deja la pantalla en blanco sin decir nada.
  const destinos = [...html.matchAll(/showPage\(\s*['"]([\w-]+)['"]/g)].map(m => m[1]);
  assert.ok(destinos.length > 5, "esperaba encontrar la navegacion");
  [...new Set(destinos)].forEach(d => {
    assert.ok(html.includes('id="page-' + d + '"'), 'showPage("' + d + '") no tiene pagina');
  });
});
t("Presupuesto revisa y marca pagos, pero no borra", () => {
  const i = script.indexOf("function renderDetallePresupuesto(");
  assert.ok(i > -1, "no encontre renderDetallePresupuesto");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/permisosDetalle\("pago"\)/.test(b), "tiene que declarar sus permisos, no armarlos a mano");
  assert.ok(!b.includes("eliminarGasto("), "el bote de basura vive solo en Gastos");
  assert.ok(b.includes("verEnGastos("), "pero tiene que llevar a donde SI se corrige");
});
t("el detalle y las metas se repintan juntos", () => {
  // Si renderPresupuesto repinta budgetGrid pero no el detalle, la misma pantalla acaba
  // enseñando dos periodos distintos a la vez.
  const i = script.indexOf("function renderPresupuesto(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  // Sin los comentarios: una llamada comentada sigue conteniendo el texto, asi que buscarlo tal
  // cual daria por buena una pantalla que ya no repinta nada.
  // Ojo: quitar todo lo que siga a "//" se come las URLs (https://...). Solo lineas completas.
  const vivo = b.replace(/^\s*\/\/.*$/gm, "");
  assert.ok(vivo.includes("renderDetallePresupuesto("), "renderPresupuesto tiene que repintar su detalle");
});
t("los exportadores siguen colgados de un boton", () => {
  // Vivian en la barra de Seguimiento. Si la pagina se va y nadie los mueve, el Excel y el PDF
  // del periodo dejan de existir sin que ninguna prueba se entere.
  ["exportarExcel()", "exportarPDF()"].forEach(f => {
    assert.ok(html.includes('onclick="' + f + '"'), "nadie puede llamar a " + f);
  });
});

console.log("\n== el UUID y el folio son el mismo comprobante ==");
// El boton «Capturar» de la conciliacion SAT escribia el UUID en el campo Factura. El registro con
// el folio real y el registro con el UUID son dos cadenas que no se parecen en nada, asi que nunca
// caian en el mismo grupo: la conciliacion acusaba un duplicado que «Revisar duplicados» no
// encontraba, y que a mano tampoco aparecia.

t("el mapa traduce el UUID al folio real del CFDI", () => {
  const m = S.mapaUuidAFolio([
    { uuid: "FAB5A405-B677-44E4-9689-83C1228B3088", folio: "FAB5A405-B677-44E4-9689-83C1228B3088", serie: "FCPF", folioComp: "4010508626" },
  ]);
  assert.equal(m[S._dupFolioCanon("FAB5A405-B677-44E4-9689-83C1228B3088")], S._dupFolioCanon("FCPF4010508626"));
});
t("un CFDI sin folio no ensucia el mapa", () => {
  const m = S.mapaUuidAFolio([{ uuid: "AAAA-BBBB", serie: "", folio: "" }, null]);
  assert.deepEqual(Object.keys(m).filter(k => k), Object.keys(m).filter(k => k && m[k]));
  assert.equal(Object.keys(m).length, 0);
});
t("no truena sin CFDIs", () => {
  assert.deepEqual(S.mapaUuidAFolio(null), {});
  assert.deepEqual(S.mapaUuidAFolio([]), {});
});
t("la identidad resuelve el UUID capturado en el campo Factura", () => {
  const m = S.mapaUuidAFolio([{ uuid: "FAB5A405-B677-44E4-9689-83C1228B3088", folio: "FAB5A405-B677-44E4-9689-83C1228B3088", serie: "FCPF", folioComp: "4010508626" }]);
  const conUuid  = { factura: "FAB5A405-B677-44E4-9689-83C1228B3088" };
  const conFolio = { factura: "FCPF4010508626" };
  assert.equal(S._folioIdentidad(conUuid, m), S._folioIdentidad(conFolio, m),
    "los dos registros tienen que quedar con la MISMA identidad");
});
t("sin folio capturado, el cfdiUuid sigue identificando el gasto", () => {
  const m = S.mapaUuidAFolio([{ uuid: "FAB5A405-B677-44E4-9689-83C1228B3088", folio: "FAB5A405-B677-44E4-9689-83C1228B3088", serie: "FCPF", folioComp: "4010508626" }]);
  assert.equal(S._folioIdentidad({ factura: "", cfdiUuid: "FAB5A405-B677-44E4-9689-83C1228B3088" }, m),
               S._dupFolioCanon("FCPF4010508626"));
});
t("sin folio y sin uuid, no hay identidad (no agrupa a ciegas)", () => {
  assert.equal(S._folioIdentidad({ proveedor: "X", importe: 100 }, {}), "");
  assert.equal(S._folioIdentidad(null, null), "");
});
t("sin mapa, la identidad es el folio tal cual (no rompe lo que ya funcionaba)", () => {
  assert.equal(S._folioIdentidad({ factura: "PBAL-31598" }, null), S._dupFolioCanon("PBAL-31598"));
});

console.log("\n== la factura entera Y sus partes, las dos guardadas ==");
// La forma mas comun de duplicar: se divide una factura por categorias y despues se vuelve a subir
// la original completa. Por importe no salta —ninguno de los tres coincide con otro; lo que coincide
// es la SUMA— y el detector viejo solo buscaba esa suma cuando existia un registro marcado
// "Dividida", que aqui no existe.

t("ONUS 06 jul: 29,038.36 + 4,996.00 = 34,034.36 → sobra la completa", () => {
  const r = S.facturaEnteraYSusPartes([
    { id: "a", categoria: "Cárnicos",           importe: 29038.36 },
    { id: "b", categoria: "Frutas y Verduras",  importe: 4996.00  },
    { id: "c", categoria: "Cárnicos",           importe: 34034.36 },
  ]);
  assert.ok(r, "tiene que detectarlo");
  assert.equal(r.completo.id, "c", "la que sobra es la completa, no una de las partes");
  assert.deepEqual(r.partes.map(x => x.id).sort(), ["a", "b"]);
});
t("el reparto redondeado a centavos sigue cuadrando", () => {
  const r = S.facturaEnteraYSusPartes([
    { id: "a", importe: 33.33 }, { id: "b", importe: 33.33 }, { id: "c", importe: 33.34 },
    { id: "d", importe: 100.00 },
  ]);
  assert.ok(r); assert.equal(r.completo.id, "d");
});
t("una sola parte NO basta: eso ya es el duplicado exacto de siempre", () => {
  // Con dos registros iguales no hay "reparto" que conservar; de eso se encarga la regla de
  // captura repetida, que sabe cual borrar (la mas reciente).
  assert.equal(S.facturaEnteraYSusPartes([{ id: "a", importe: 100 }, { id: "b", importe: 100 }]), null);
});
t("divisiones legitimas sin la factura completa NO se marcan", () => {
  // Tres categorias de la misma factura, sin que nadie haya subido el entero: es captura correcta.
  assert.equal(S.facturaEnteraYSusPartes([
    { id: "a", importe: 100 }, { id: "b", importe: 200 }, { id: "c", importe: 350 },
  ]), null);
});
t("importes en cero o negativos no inventan una suma que cuadre", () => {
  assert.equal(S.facturaEnteraYSusPartes([
    { id: "a", importe: 0 }, { id: "b", importe: 100 }, { id: "c", importe: 100 },
  ]), null, "descontando el cero quedan dos, y dos iguales no son entero+partes");
});
t("no truena con basura", () => {
  assert.equal(S.facturaEnteraYSusPartes(null), null);
  assert.equal(S.facturaEnteraYSusPartes([null, undefined, { id: "a", importe: 1 }]), null);
});

t("el caso ONUS completo, de punta a punta, con el UUID en el campo Factura", () => {
  // La reproduccion exacta de lo que el usuario tenia en pantalla: dos categorias con el folio real
  // y una tercera captura, del total, con el UUID. Sin el mapa son dos grupos distintos y no se
  // detecta nada.
  const cfdis = [{ uuid: "FAB5A405-B677-44E4-9689-83C1228B3088", folio: "FAB5A405-B677-44E4-9689-83C1228B3088",
                   serie: "FCPF", folioComp: "4010508626", proveedor: "ONUS COMERCIAL", total: 34034.36, fecha: "2026-07-06" }];
  const gastos = [
    { id: "1", proveedor: "ONUS COMERCIAL", factura: "FCPF4010508626", fecha: "2026-07-06",
      categoria: "Cárnicos", importe: 29038.36 },
    { id: "2", proveedor: "ONUS COMERCIAL", factura: "FCPF4010508626", fecha: "2026-07-06",
      categoria: "Frutas y Verduras", importe: 4996.00 },
    { id: "3", proveedor: "ONUS COMERCIAL", factura: "FAB5A405-B677-44E4-9689-83C1228B3088",
      fecha: "2026-07-06", categoria: "Cárnicos", importe: 34034.36 },
  ];
  const r = S.duplicadosSospechosos(gastos, S.mapaUuidAFolio(cfdis));
  assert.equal(r.length, 1, "los tres tienen que caer en UN grupo");
  assert.deepEqual(r[0].sugeridos, ["3"], "se borra la completa; el reparto por categoria se conserva");
  close(r[0].exceso, 34034.36);
});
t("sin el mapa, ese mismo caso no se detecta (es justo el bug que se corrigio)", () => {
  const gastos = [
    { id: "1", proveedor: "ONUS COMERCIAL", factura: "FCPF4010508626", fecha: "2026-07-06", importe: 29038.36 },
    { id: "2", proveedor: "ONUS COMERCIAL", factura: "FCPF4010508626", fecha: "2026-07-06", importe: 4996.00 },
    { id: "3", proveedor: "ONUS COMERCIAL", factura: "FAB5A405-B677-44E4-9689-83C1228B3088", fecha: "2026-07-06", importe: 34034.36 },
  ];
  const r = S.duplicadosSospechosos(gastos, {});
  assert.ok(!r.some(g => (g.sugeridos || []).includes("3")),
    "sin el puente uuid→folio son dos grupos y el entero pasa desapercibido");
});
t("las partes de una factura dividida, solas, siguen sin marcarse", () => {
  // Guardia contra el falso positivo caro: si la regla nueva se pasara de lista, borraria capturas
  // buenas. Dos categorias del mismo folio, sin el entero, son captura correcta.
  const r = S.duplicadosSospechosos([
    { id: "1", proveedor: "ONUS COMERCIAL", factura: "FCPF4010508626", fecha: "2026-07-06", importe: 29038.36 },
    { id: "2", proveedor: "ONUS COMERCIAL", factura: "FCPF4010508626", fecha: "2026-07-06", importe: 4996.00 },
  ], {});
  assert.equal(r.length, 0);
});

console.log("\n== duplicados v2: casos reales de la semana 06-12 jul 2026 ==");
t("folio con y sin prefijo (PBAL-31598 ≡ 31598) → duplicado", () => {
  const r = S.duplicadosSospechosos([
    { id: "1", proveedor: "POLLO BAL", factura: "PBAL-31598", fecha: "2026-07-07", categoria: "Cárnicos", importe: 26484.00 },
    { id: "2", proveedor: "POLLO BAL", factura: "31598", fecha: "2026-07-07", categoria: "Cárnicos", importe: 26484.00 },
  ]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].sugeridos, ["2"]);
  close(r[0].exceso, 26484.00);
});
t("proveedor escrito distinto, mismo folio (Eva Mota (Plásticos) ≡ Plásticos de Morelia) → duplicado", () => {
  const r = S.duplicadosSospechosos([
    { id: "1", proveedor: "EVA MOTA CARDENAS (PLÁSTICOS DE MORELIA)", factura: "12493", fecha: "2026-07-06", categoria: "Artículos de limpieza", importe: 11023.20 },
    { id: "2", proveedor: "PLASTICOS DE MORELIA", factura: "12493", fecha: "2026-07-06", categoria: "Desechables", importe: 11023.20 },
  ]);
  assert.equal(r.length, 1, "el paréntesis y el acento no deben impedir el agrupamiento");
  close(r[0].exceso, 11023.20);
});
t("mismo folio y proveedor, capturado dos veces igual (12524) → duplicado", () => {
  const r = S.duplicadosSospechosos([
    { id: "1", proveedor: "EVA MOTA CARDENAS (PLÁSTICOS DE MORELIA)", factura: "12524", fecha: "2026-07-09", categoria: "Deschables", importe: 23488.64 },
    { id: "2", proveedor: "EVA MOTA CARDENAS", factura: "12524", fecha: "2026-07-09", categoria: "Deschables", importe: 23488.64 },
  ]);
  assert.equal(r.length, 1);
  close(r[0].exceso, 23488.64);
});
t("Walmart ICAJG466113: padre Dividida + DOS tripletas que suman el padre → sugiere las 6 sueltas", () => {
  const r = S.duplicadosSospechosos([
    { id: "10", proveedor: "NUEVA WAL MART DE MEXICO", factura: "ICAJG466113", fecha: "2026-07-06", categoria: "Dividida", importe: 24946.02 },
    { id: "11", proveedor: "NUEVA WAL MART DE MEXICO", factura: "ICAJG466113", fecha: "2026-07-06", categoria: "Abarrotes / Secos", importe: 18608.71 },
    { id: "12", proveedor: "NUEVA WAL MART DE MEXICO", factura: "ICAJG466113", fecha: "2026-07-06", categoria: "Frutas y Verduras", importe: 2517.98 },
    { id: "13", proveedor: "NUEVA WAL MART DE MEXICO", factura: "ICAJG466113", fecha: "2026-07-06", categoria: "Lácteos / Cremería", importe: 3819.33 },
    { id: "14", proveedor: "NUEVA WAL MART DE MEXICO", factura: "ICAJG466113", fecha: "2026-07-06", categoria: "Abarrotes / Secos", importe: 19667.70 },
    { id: "15", proveedor: "NUEVA WAL MART DE MEXICO", factura: "ICAJG466113", fecha: "2026-07-06", categoria: "Frutas y Verduras", importe: 1368.99 },
    { id: "16", proveedor: "NUEVA WAL MART DE MEXICO", factura: "ICAJG466113", fecha: "2026-07-06", categoria: "Lácteos / Cremería", importe: 3909.33 },
  ]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].sugeridos.sort(), ["11", "12", "13", "14", "15", "16"], "las 6 sueltas sobran; se conserva el padre");
  close(r[0].exceso, 49892.04, 0.05);
  assert.ok(/no trae desglose/.test(r[0].motivo), "avisa que hay que capturar el desglose antes de borrar");
});
t("padre con desglose + UNA tripleta: solo sobra la tripleta", () => {
  const r = S.duplicadosSospechosos([
    { id: "10", proveedor: "WALMART", factura: "F900", fecha: "2026-07-06", categoria: "Dividida", importe: 300.00,
      _dividida: true, _partidas: [{ categoria: "Abarrotes / Secos", importe: 200 }, { categoria: "Cárnicos", importe: 100 }] },
    { id: "11", proveedor: "WALMART", factura: "F900", fecha: "2026-07-06", categoria: "Abarrotes / Secos", importe: 150.00 },
    { id: "12", proveedor: "WALMART", factura: "F900", fecha: "2026-07-06", categoria: "Cárnicos", importe: 100.00 },
    { id: "13", proveedor: "WALMART", factura: "F900", fecha: "2026-07-06", categoria: "Lácteos / Cremería", importe: 50.00 },
  ]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].sugeridos.sort(), ["11", "12", "13"]);
  assert.ok(!/no trae desglose/.test(r[0].motivo), "el padre ya trae partidas: no hace falta el aviso");
});
t("divisiones manuales legítimas (mismo folio, importes distintos, sin padre) → NO se marcan", () => {
  const r = S.duplicadosSospechosos([
    { id: "1", proveedor: "ONUS COMERCIAL, SA DE CV", factura: "FCPF4010508626", fecha: "2026-07-06", categoria: "Cárnicos", importe: 29038.36 },
    { id: "2", proveedor: "ONUS COMERCIAL, SA DE CV", factura: "FCPF4010508626", fecha: "2026-07-06", categoria: "Frutas y Verduras", importe: 4996.00 },
    { id: "3", proveedor: "NUEVA WAL MART DE MEXICO", factura: "IBAGY272188", fecha: "2026-07-07", categoria: "Artículos de limpieza", importe: 193.10 },
    { id: "4", proveedor: "NUEVA WAL MART DE MEXICO", factura: "IBAGY272188", fecha: "2026-07-07", categoria: "Lácteos / Cremería", importe: 2310.90 },
  ]);
  assert.equal(r.length, 0, "partidas de una misma factura con montos distintos son legítimas");
});
t("el grupo conserva el folio tal cual se capturó (para que 'Consolidar' lo encuentre)", () => {
  const r = S.duplicadosSospechosos([
    { id: "p1", proveedor: "ASAEL CRUZ", factura: "F-5863", fecha: "2026-07-01", categoria: "Dividida", importe: 300.00 },
    { id: "h1", proveedor: "ASAEL CRUZ", factura: "F-5863", fecha: "2026-07-01", categoria: "Cárnicos", importe: 100.00 },
    { id: "h2", proveedor: "ASAEL CRUZ", factura: "F-5863", fecha: "2026-07-01", categoria: "Lácteos / Cremería", importe: 200.00 },
  ]);
  assert.equal(r[0].consolidable, true);
  assert.equal(r[0].folioReal, "F-5863", "el guion debe conservarse; el canónico solo se usa para mostrar");
  assert.equal(r[0].folio, "F5863");
});
t("folios cortos distintos NO se confunden (5891 vs 891)", () => {
  assert.equal(S._dupFoliosEquivalentes("5891", "891"), false, "folios de <4 dígitos: solo igualdad exacta");
  assert.equal(S._dupFoliosEquivalentes("PBAL31598", "31598"), true);
  assert.equal(S._dupFoliosEquivalentes("12493", "12524"), false);
});
t("proveedores realmente distintos no se agrupan aunque compartan folio corto", () => {
  assert.equal(S._dupProvParecidos("POLLO BAL", "GAS EXPRESS NIETO"), false);
  assert.equal(S._dupProvParecidos("EVA MOTA CARDENAS (PLÁSTICOS DE MORELIA)", "PLASTICOS DE MORELIA"), true);
  assert.equal(S._dupProvParecidos("NUEVA WAL MART DE MEXICO", "NUEVA WAL MART DE MEXICO "), true);
});
t("mismo día e importe con folios totalmente distintos → se marca como posible repetición", () => {
  const r = S.duplicadosSospechosos([
    { id: "1", proveedor: "BEBIDAS PURIFICADAS", factura: "A-100", fecha: "2026-07-11", categoria: "Refrescos / Pepsi", importe: 32639.33 },
    { id: "2", proveedor: "BEBIDAS PURIFICADAS", factura: "MOJBE550120", fecha: "2026-07-11", categoria: "Refrescos / Pepsi", importe: 32639.33 },
  ]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].sugeridos, ["2"]);
});
t("seis nominas timbradas del mismo dia y mismo importe NO son un duplicado", () => {
  // El caso real: nomina fiscal, un CFDI por empleado, 02 oct, $2,205.40 cada uno porque ganan lo
  // mismo. El limpiador los agrupaba y marcaba CINCO para borrar — $11,027.00 de contabilidad
  // buena. Un UUID es unico por comprobante: lo garantiza el SAT, no es una heuristica.
  const uuids = ["CF817DAC-9A87-4449-8B03-286A14E0BBDA","CAAD0885-FFF9-48E8-ACFB-56CEB5C931B3",
    "511D6605-74BB-4EC0-8338-A6A3F80B2E3B","8681627A-6A4C-4C5F-98B9-07D60C71F14C",
    "9C05FFCC-47B1-4959-B384-3CF2C57B8FB5","6F66B020-C6F3-46CA-9167-1708F331E97A"];
  const r = S.duplicadosSospechosos(uuids.map((u,i)=>(
    { id:String(i+1), proveedor:"COMEDORES INDUSTRIALES DE CUAUHTEMOC", factura:u,
      fecha:"2026-10-02", categoria:"Nomina Fiscal", importe:2205.40 })));
  assert.deepEqual(r, [], "ni un grupo: son seis comprobantes distintos");
});
t("el mismo UUID capturado dos veces SI se marca", () => {
  // Que la regla deje de disparar de mas no puede volverla ciega a lo que si es una recaptura.
  const u = "CF817DAC-9A87-4449-8B03-286A14E0BBDA";
  const r = S.duplicadosSospechosos([
    { id:"1", proveedor:"NOMINA", factura:u,            fecha:"2026-10-02", categoria:"Nomina Fiscal", importe:2205.40 },
    { id:"2", proveedor:"NOMINA", factura:u.toLowerCase(), fecha:"2026-10-02", categoria:"Nomina Fiscal", importe:2205.40 },
  ]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].sugeridos, ["2"]);
});
t("un UUID probado distinto sale del grupo; los que no lo traen se quedan", () => {
  // Mezcla: dos sin UUID (la misma factura capturada desde SAT y desde el PDF, el caso para el que
  // se escribio la regla) y uno timbrado que no tiene nada que ver.
  const r = S.duplicadosSospechosos([
    { id:"1", proveedor:"PROV", factura:"A-100",       fecha:"2026-07-11", categoria:"X", importe:500 },
    { id:"2", proveedor:"PROV", factura:"MOJBE550120", fecha:"2026-07-11", categoria:"X", importe:500 },
    { id:"3", proveedor:"PROV", factura:"CF817DAC-9A87-4449-8B03-286A14E0BBDA", fecha:"2026-07-11", categoria:"X", importe:500 },
  ]);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].registros.map(g=>g.id), ["1","2"], "el timbrado no entra al grupo");
  assert.deepEqual(r[0].sugeridos, ["2"], "y nunca se sugiere borrarlo");
});
t("si al sacar los timbrados queda uno solo, no hay grupo", () => {
  const r = S.duplicadosSospechosos([
    { id:"1", proveedor:"PROV", factura:"A-100", fecha:"2026-07-11", categoria:"X", importe:500 },
    { id:"2", proveedor:"PROV", factura:"CF817DAC-9A87-4449-8B03-286A14E0BBDA", fecha:"2026-07-11", categoria:"X", importe:500 },
  ]);
  assert.deepEqual(r, [], "un solo registro no es un duplicado de nada");
});
t("_pareceUuidCfdi: 32 hexadecimales, ni mas ni menos", () => {
  assert.equal(S._pareceUuidCfdi("CF817DAC-9A87-4449-8B03-286A14E0BBDA"), true);
  assert.equal(S._pareceUuidCfdi("cf817dac9a8744498b03286a14e0bbda"), true, "sin guiones y en minusculas");
  assert.equal(S._pareceUuidCfdi("A-100"), false);
  assert.equal(S._pareceUuidCfdi("MOJBE550120"), false, "un folio corto tambien es hexadecimal a ratos");
  assert.equal(S._pareceUuidCfdi("CF817DAC-9A87-4449-8B03-286A14E0BBD"), false, "31 no es un UUID");
  assert.equal(S._pareceUuidCfdi(""), false);
  assert.equal(S._pareceUuidCfdi(null), false);
});
t("_uuidDeGasto lo busca en los dos campos donde aparece", () => {
  const u = "CF817DAC-9A87-4449-8B03-286A14E0BBDA", canon = "CF817DAC9A8744498B03286A14E0BBDA";
  assert.equal(S._uuidDeGasto({ cfdiUuid:u }), canon);
  assert.equal(S._uuidDeGasto({ factura:u }), canon, "los PDF timbrados lo dejan en Factura");
  assert.equal(S._uuidDeGasto({ factura:"A-100" }), "", "un folio normal no es un UUID");
  assert.equal(S._uuidDeGasto(null), "");
});

t("mismo día e importe SIN folio (compras reales repetidas) → NO se marca", () => {
  const r = S.duplicadosSospechosos([
    { id: "1", proveedor: "TORTILLERIA", factura: "", fecha: "2026-07-06", categoria: "Tortilla", importe: 1200.00 },
    { id: "2", proveedor: "TORTILLERIA", factura: "", fecha: "2026-07-06", categoria: "Tortilla", importe: 1200.00 },
  ]);
  assert.equal(r.length, 0);
});

console.log("\n== precios desde los renglones del CFDI (dato fiscal, sin IA) ==");
const CONCEPTO = (d, vu, extra = "") =>
  `<cfdi:Concepto ClaveProdServ="50221300" Cantidad="905" ClaveUnidad="KGM" Descripcion="${d}" ValorUnitario="${vu}" Importe="100.00" ${extra}/>`;
t("se extrae cada renglón con su valor unitario exacto", () => {
  const c = S._cfdiConceptos("<x>" + CONCEPTO("KILOGRAMOS DE TORTILLAS", "25.00") + "</x>");
  assert.equal(c.length, 1);
  assert.equal(c[0].desc, "KILOGRAMOS DE TORTILLAS");
  close(c[0].precio, 25);
  assert.equal(c[0].unidad, "KGM", "la clave del SAT se guarda tal cual");
  assert.equal(c[0].clave, "50221300");
});
t("las entidades XML se desescapan o el alias nunca casaría", () => {
  const c = S._cfdiConceptos("<x>" + CONCEPTO("JUGO SAZONADOR M&amp;E BOT 1 L", "70") + "</x>");
  assert.equal(c[0].desc, "JUGO SAZONADOR M&E BOT 1 L");
  assert.equal(S._desescaparXml("A &lt;b&gt; &quot;c&quot;"), 'A <b> "c"');
});
t("el SKU del proveedor (NoIdentificacion) se captura", () => {
  // Es lo unico que identifica un renglon sin depender de como este escrita la descripcion, y el
  // dato venia en el XML desde siempre: el parser leia seis atributos y se saltaba este.
  const c = S._cfdiConceptos("<x>" + CONCEPTO("ARROZ 3KG", "90", 'NoIdentificacion="000075056656001"') + "</x>");
  assert.equal(c[0].sku, "000075056656001");
  assert.notEqual(c[0].sku, c[0].clave, "ClaveProdServ es la clasificacion del SAT, no el SKU del proveedor");
});
t("sin NoIdentificacion el renglón NO trae la llave sku", () => {
  // Ausente es "no se sabe"; un "" se ve igual que un SKU vacio y agrupa renglones que no tienen
  // nada que ver. Los CFDI guardados antes de esto no lo traen, y asi se distinguen.
  const c = S._cfdiConceptos("<x>" + CONCEPTO("ARROZ 3KG", "90") + "</x>");
  assert.equal(Object.hasOwn(c[0], "sku"), false);
});
t("el SKU tambien se desescapa", () => {
  const c = S._cfdiConceptos("<x>" + CONCEPTO("X", "1", 'NoIdentificacion="A&amp;B-1"') + "</x>");
  assert.equal(c[0].sku, "A&B-1");
});
t("la cantidad del renglón ya se guardaba y se sigue guardando", () => {
  // La ingesta la tiraba al mapear; el parser nunca. Si esto se rompe, el historico de cantidad
  // deja de poder reconstruirse de los CFDI que ya estan guardados.
  const c = S._cfdiConceptos("<x>" + CONCEPTO("ARROZ 3KG", "90") + "</x>");
  close(c[0].cantidad, 905);
});
t("un renglón sin descripción no entra (no hay nada que identificar)", () => {
  assert.deepEqual(S._cfdiConceptos("<x>" + CONCEPTO("", "25") + "</x>"), []);
});
t("la unidad del SAT se traduce; lo desconocido se deja vacío, no se inventa", () => {
  assert.equal(S.unidadDesdeClaveSAT("KGM"), "kg");
  assert.equal(S.unidadDesdeClaveSAT("H87"), "pz");
  assert.equal(S.unidadDesdeClaveSAT("XBX"), "cja");
  assert.equal(S.unidadDesdeClaveSAT("ZZ"), "", "inventar la unidad costearía con un factor mil");
  assert.equal(S.unidadDesdeClaveSAT(null), "");
});

const CFDI = (fecha, tipo, conceptos, rfcRec = "MIRFC") =>
  ({ tipo, fecha, rfcReceptor: rfcRec, proveedor: "PROV", uuid: "U-" + fecha, conceptos });
t("de una descripción repetida gana el renglón MÁS RECIENTE", () => {
  const p = S.preciosDesdeCfdis([
    CFDI("2026-07-05", "I", [{ desc: "LECHUGA ROMA", precio: 30, unidad: "KGM" }]),
    CFDI("2026-07-28", "I", [{ desc: "LECHUGA ROMA", precio: 35.81, unidad: "KGM" }]),
  ]);
  assert.equal(p.length, 1);
  close(p[0].precio, 35.81);
  assert.equal(p[0].fecha, "2026-07-28");
});
t("solo cuentan las facturas de gasto: pago y nómina no traen precios", () => {
  const p = S.preciosDesdeCfdis([
    CFDI("2026-07-05", "P", [{ desc: "PAGO", precio: 100 }]),
    CFDI("2026-07-06", "N", [{ desc: "SUELDO", precio: 100 }]),
  ]);
  assert.deepEqual(p, [], "un complemento de pago no es una compra");
});
t("una factura que YO emití es una venta, no una compra", () => {
  const p = S.preciosDesdeCfdis([
    CFDI("2026-07-05", "I", [{ desc: "COMIDA", precio: 90 }], "MIRFC"),
    CFDI("2026-07-06", "I", [{ desc: "COMIDA", precio: 90 }], "MIRFC"),
    CFDI("2026-07-07", "I", [{ desc: "SERVICIO DE COMEDOR", precio: 500 }], "OTRORFC"),
  ]);
  assert.deepEqual(p.map(x => x.desc), ["COMIDA"], "el receptor más frecuente es uno mismo");
});
t("un renglón sin precio no sirve para costear", () => {
  assert.deepEqual(S.preciosDesdeCfdis([CFDI("2026-07-05", "I", [{ desc: "X", precio: 0 }])]), []);
});
t("el catálogo identifica por nombre y por alias, igual que al leer facturas", () => {
  const cat = [
    { id: "1", nombre_comercial: "Lechuga romana", alias_factura: ["LECHUGA ROMA"] },
    { id: "2", nombre_comercial: "Tortilla de maíz", alias_factura: [] },
  ];
  const r = S.resolverPreciosCatalogo(
    [{ desc: "LECHUGA ROMA", precio: 35 }, { desc: "tortilla de maiz", precio: 25 }, { desc: "MM PASTA TOM", precio: 157 }],
    cat);
  assert.equal(r.identificados.length, 2, "uno por alias, otro por nombre sin acentos");
  assert.deepEqual(r.porIdentificar.map(x => x.desc), ["MM PASTA TOM"]);
});
t("NO se adivina por parecido: 'Ajo' jamás debe casar con 'UNIFORMES DE TRABAJO'", () => {
  // Caso real de un mes de CFDIs: el emparejado difuso cazaba "Ajo" dentro de "trabAJO",
  // "Sal" con "SALSA CATSUP" y "Mantequilla" con "MANTECA". Un precio equivocado costea mal
  // y nadie se entera, así que lo dudoso se pregunta — nunca se aplica solo.
  const cat = [{ id: "1", nombre_comercial: "Ajo", alias_factura: ["AJO"] },
               { id: "2", nombre_comercial: "Sal", alias_factura: ["SAL"] }];
  const r = S.resolverPreciosCatalogo(
    [{ desc: "UNIFORMES DE TRABAJO", precio: 4357.3 }, { desc: "SALSA CATSUP SOBRE STAR VALU", precio: 95.86 }],
    cat);
  assert.equal(r.identificados.length, 0, "ninguno de los dos es un match real");
  assert.equal(r.porIdentificar.length, 2);
});

console.log("\n== identificación asistida: la IA propone, la persona confirma ==");
const PRECIO = (desc, precio = 10, extra = {}) =>
  ({ desc, precio, unidad: "kg", proveedor: "PROV", fecha: "2026-07-28", folio: "U1", ...extra });
const CAT2 = [
  { id: "1", nombre_comercial: "Queso americano", ingrediente_generico: "Queso americano", alias_factura: [] },
  { id: "2", nombre_comercial: "Puré de tomate", ingrediente_generico: "Puré de tomate", alias_factura: [] },
];
t("si la IA reconoce un producto que ya existe, se vuelve alias — no un duplicado", () => {
  const a = S.planIdentificacion(
    [{ descripcion: "MM QUESO AME", producto: "Queso americano", existente: "Queso americano", confianza: "alta", es_insumo: true }],
    [PRECIO("MM QUESO AME", 173.91)], CAT2);
  assert.equal(a.length, 1);
  assert.equal(a[0].tipo, "alias");
  assert.equal(a[0].producto.id, "1");
});
t("si no reconoce ninguno existente, se propone producto nuevo", () => {
  const a = S.planIdentificacion(
    [{ descripcion: "BC 3K SPAGU", producto: "Espagueti", existente: null, unidad: "kg", confianza: "media", es_insumo: true }],
    [PRECIO("BC 3K SPAGU", 92.07)], CAT2);
  assert.equal(a[0].tipo, "nuevo");
  assert.equal(a[0].nombre, "Espagueti");
  assert.equal(a[0].unidad, "kg");
});
t("lo que no es insumo de cocina no ensucia el catálogo", () => {
  const a = S.planIdentificacion(
    [{ descripcion: "UNIFORMES DE TRABAJO", producto: "Uniformes", existente: null, es_insumo: false, confianza: "alta" }],
    [PRECIO("UNIFORMES DE TRABAJO", 4357.3)], CAT2);
  assert.equal(a[0].tipo, "ignorar");
  assert.ok(!S._identSugerida(a[0]), "y ni siquiera viene marcado");
});
t("una propuesta que NO corresponde a ningún renglón del CFDI se descarta", () => {
  // Si el modelo inventa una descripción que nunca estuvo en la factura, no debe llegar al catálogo.
  const a = S.planIdentificacion(
    [{ descripcion: "PRODUCTO QUE NO EXISTE", producto: "Fantasma", existente: null, es_insumo: true, confianza: "alta" }],
    [PRECIO("MM QUESO AME")], CAT2);
  assert.deepEqual(a, []);
});
t("si la IA repite una descripción, solo cuenta una vez", () => {
  const a = S.planIdentificacion(
    [{ descripcion: "MM QUESO AME", producto: "Queso americano", existente: "Queso americano", es_insumo: true, confianza: "alta" },
     { descripcion: "MM QUESO AME", producto: "Otra cosa", existente: null, es_insumo: true, confianza: "baja" }],
    [PRECIO("MM QUESO AME")], CAT2);
  assert.equal(a.length, 1);
  assert.equal(a[0].tipo, "alias", "gana la primera, no la duplicada");
});
t("un 'existente' que no está en el catálogo NO se da por bueno: se crea nuevo", () => {
  const a = S.planIdentificacion(
    [{ descripcion: "X", producto: "Chorizo", existente: "Chorizo argentino", es_insumo: true, confianza: "alta" }],
    [PRECIO("X")], CAT2);
  assert.equal(a[0].tipo, "nuevo", "no se inventa un producto al que apuntar");
});
t("solo lo de confianza ALTA viene premarcado; lo dudoso lo decide la persona", () => {
  const alta = { descripcion: "A", producto: "P", existente: null, es_insumo: true, confianza: "alta" };
  const baja = { descripcion: "B", producto: "Q", existente: null, es_insumo: true, confianza: "baja" };
  const a = S.planIdentificacion([alta, baja], [PRECIO("A"), PRECIO("B")], CAT2);
  assert.equal(S._identSugerida(a[0]), true);
  assert.equal(S._identSugerida(a[1]), false, "confianza baja NO se guarda sin revisar");
});

console.log("\n== antiduplicados: un producto que ya existe NO se vuelve a crear ==");
t("si la IA propone como NUEVO algo que ya está en el catálogo, se vuelve alias", () => {
  // El riesgo real: la IA no reconoce "Queso americano" en la lista y propone crearlo otra vez.
  const a = S.planIdentificacion(
    [{ descripcion: "BC1.36K QCRE", producto: "Queso americano", existente: null, es_insumo: true, confianza: "alta" }],
    [PRECIO("BC1.36K QCRE", 120)], CAT2);
  assert.equal(a[0].tipo, "alias", "no se crea un segundo 'Queso americano'");
  assert.equal(a[0].producto.id, "1");
});
t("el nombre se compara también contra los alias ya guardados", () => {
  const cat = [{ id: "9", nombre_comercial: "Cebolla", alias_factura: ["CEBOLLA BLANCA"] }];
  const a = S.planIdentificacion(
    [{ descripcion: "20/500ROMA", producto: "Cebolla blanca", existente: null, es_insumo: true, confianza: "media" }],
    [PRECIO("20/500ROMA", 30)], cat);
  assert.equal(a[0].tipo, "alias");
  assert.equal(a[0].nombre, "Cebolla", "cae en el producto real, no en el alias");
});
t("corregir el nombre a mano reconvierte la fila a alias del producto existente", () => {
  const idx = S._indiceNombresCatalogo(CAT2);
  const nuevo = { tipo: "nuevo", desc: "MM PASTA TOM", nombre: "Pasta de tomate", confianza: "media", precio: PRECIO("MM PASTA TOM") };
  const corregido = S.decidirDestinoIdent({ ...nuevo, nombre: "Puré de tomate" }, idx);
  assert.equal(corregido.tipo, "alias");
  assert.equal(corregido.producto.id, "2");
});
t("y al revés: si se corrige a un nombre que no existe, vuelve a ser producto nuevo", () => {
  const idx = S._indiceNombresCatalogo(CAT2);
  const alias = S.decidirDestinoIdent({ tipo: "nuevo", desc: "X", nombre: "Puré de tomate", precio: PRECIO("X") }, idx);
  assert.equal(alias.tipo, "alias");
  const devuelta = S.decidirDestinoIdent({ ...alias, nombre: "Salsa bechamel" }, idx);
  assert.equal(devuelta.tipo, "nuevo");
  assert.ok(!devuelta.producto, "no queda apuntando al producto anterior");
});
t("la selección del usuario sobrevive al cambio de nombre", () => {
  const idx = S._indiceNombresCatalogo(CAT2);
  const r = S.decidirDestinoIdent({ tipo: "nuevo", desc: "X", nombre: "Puré de tomate", _sel: true, precio: PRECIO("X") }, idx);
  assert.equal(r._sel, true, "no se destilda solo por corregir el nombre");
});
t("una fila 'no es insumo' no se convierte en producto por tener nombre", () => {
  const idx = S._indiceNombresCatalogo(CAT2);
  const r = S.decidirDestinoIdent({ tipo: "ignorar", desc: "UNIFORMES", nombre: "Puré de tomate" }, idx);
  assert.equal(r.tipo, "ignorar", "omitir gana sobre cualquier coincidencia de nombre");
});

console.log("\n== Gmail: decir POR QUÉ la bandeja está vacía ==");
t("buzón sin adjuntos en el rango: se aclara que Gmail SÍ respondió", () => {
  const m = S.resumenGmail(0, 0, 0, 30);
  assert.ok(/no hay ningún adjunto/i.test(m));
  assert.ok(/30 día/.test(m), "dice el rango que se consultó");
  assert.ok(!/no se encontraron facturas/i.test(m), "el texto viejo hacía asumir que no cargó");
});
t("todo ya capturado por el equipo NO se reporta como bandeja vacía", () => {
  // Es el caso que confundía: llegaron 12, pero alguien más ya las capturó.
  const m = S.resumenGmail(12, 0, 12, 30);
  assert.ok(/12 adjunto/.test(m), "se dice cuántas llegaron");
  assert.ok(/ya están todos capturados o descartados/i.test(m));
});
t("con trabajo nuevo se cuentan por separado las nuevas y las ya revisadas", () => {
  const m = S.resumenGmail(12, 5, 7, 30);
  assert.ok(/5 factura\(s\) nueva\(s\)/.test(m));
  assert.ok(/7 ya revisadas/.test(m));
});
t("si no hay ya revisadas, no se menciona la parte de ya revisadas", () => {
  const m = S.resumenGmail(5, 5, 0, 15);
  assert.ok(/5 factura\(s\) nueva\(s\)/.test(m));
  assert.ok(!/ya revisadas/.test(m));
});

console.log("\n== sincronización visible entre usuarios ==");
const W = (id, gastos) => ({ id, label: id, gastos, cortes: [], retiros: [] });
t("si la nube trae un gasto que no tenías, la firma cambia y hay que repintar", () => {
  const antes = S._firmaEstado({ weeks: [W("w1", [{ id: "1", importe: 100 }])] });
  const despues = S._firmaEstado({ weeks: [W("w1", [{ id: "1", importe: 100 }, { id: "2", importe: 50 }])] });
  assert.notEqual(antes, despues);
});
t("si no cambió nada, la firma es igual y NO se repinta de balde", () => {
  const a = { weeks: [W("w1", [{ id: "1", importe: 100 }])], budget: { total: 10 } };
  const b = { weeks: [W("w1", [{ id: "1", importe: 100 }])], budget: { total: 10 } };
  assert.equal(S._firmaEstado(a), S._firmaEstado(b));
});
t("cambiar el presupuesto o el saldo inicial también cuenta como cambio visible", () => {
  const base = { weeks: [], budget: { total: 10 }, cajaSaldoInicial: { w1: 5 } };
  assert.notEqual(S._firmaEstado(base), S._firmaEstado({ ...base, budget: { total: 20 } }));
  assert.notEqual(S._firmaEstado(base), S._firmaEstado({ ...base, cajaSaldoInicial: { w1: 9 } }));
});
t("un estado corrupto no tumba la sincronización", () => {
  const ciclico = { weeks: [] }; ciclico.weeks.push(ciclico);   // referencia circular
  assert.equal(S._firmaEstado(ciclico), "", "devuelve vacío en vez de lanzar");
  assert.equal(S._firmaEstado(null), JSON.stringify([undefined, undefined, undefined]));
});
t("el aviso de sincronización dice hace cuánto, no solo que existe", () => {
  const ahora = 1_700_000_000_000;
  assert.equal(S.textoSync(0, ahora), "⟳ sin sincronizar");
  assert.equal(S.textoSync(ahora - 5000, ahora), "⟳ al día");
  assert.equal(S.textoSync(ahora - 60_000, ahora), "⟳ hace 1 min");
  assert.equal(S.textoSync(ahora - 7 * 60_000, ahora), "⟳ hace 7 min");
});
t("un reloj adelantado no produce 'hace -3 min'", () => {
  const ahora = 1_700_000_000_000;
  assert.equal(S.textoSync(ahora + 180_000, ahora), "⟳ al día");
});

console.log("\n== el periodo compartido, resuelto a fechas de verdad ==");
// getPeriodoSP() en modo semana devuelve weekId y etiqueta, SIN ini/fin. Todo lo que compare
// fechas contra el periodo tiene que pasar por resolverPeriodoSP() o se queda ciego.
const WKS = [
  { id: "w1", ini: "2026-08-17", fin: "2026-08-23", label: "17 al 23 ago 2026" },
  { id: "w2", ini: "2026-08-24", fin: "2026-08-30", label: "24 al 30 ago 2026" },
];
t("modo semana: saca las fechas de la semana seleccionada", () => {
  const r = S.resolverPeriodoSP({ modo: "semana", weekId: "w2", label: "24 al 30 ago 2026" }, WKS);
  assert.equal(r.ini, "2026-08-24");
  assert.equal(r.fin, "2026-08-30");
  assert.equal(r.modo, "semana");
});
t("modo rango: respeta las fechas que eligió el usuario", () => {
  const r = S.resolverPeriodoSP({ modo: "rango", ini: "2026-07-04", fin: "2026-08-02", label: "04 jul 2026 al 02 ago 2026" }, WKS);
  assert.equal(r.ini, "2026-07-04");
  assert.equal(r.fin, "2026-08-02");
  assert.equal(r.modo, "rango");
});
t("una semana vieja sin rango no inventa fechas", () => {
  const r = S.resolverPeriodoSP({ modo: "semana", weekId: "vieja" }, [{ id: "vieja", label: "Semana 3" }]);
  assert.equal(r.ini, "");
  assert.equal(r.fin, "");
});
t("sin periodo y sin semanas no truena", () => {
  const r = S.resolverPeriodoSP(null, null);
  assert.deepEqual(r, { modo: "semana", ini: "", fin: "", label: "" });
});

console.log("\n== un gasto guardado que no se ve: hay que decirlo ==");
const PER = { modo: "semana", ini: "2026-08-03", fin: "2026-08-09", label: "03 al 09 ago 2026" };
t("un gasto dentro del periodo no genera aviso", () => {
  assert.equal(S.avisoGastoFueraDeVista("2026-08-05", PER, ""), "");
  assert.equal(S.avisoGastoFueraDeVista("2026-08-03", PER, ""), "", "el primer día cuenta");
  assert.equal(S.avisoGastoFueraDeVista("2026-08-09", PER, ""), "", "el último también");
});
t("una factura de Gmail con fecha de otro periodo avisa que no se va a ver", () => {
  // El caso reportado: se captura desde Gmail, se guarda bien, y no aparece en Gastos,
  // Auditoría ni Presupuesto porque esas vistas filtran por FECHA, no por semana.
  const conSemana = [{ ini: "2026-07-13", fin: "2026-07-19", label: "13 al 19 jul 2026" }];
  const m = S.avisoGastoFueraDeVista("2026-07-15", PER, "", conSemana);
  assert.ok(/FUERA del periodo/.test(m));
  assert.ok(/03 al 09 ago 2026/.test(m), "dice a qué periodo estás mirando");
  assert.ok(/Se guardó bien/.test(m), "deja claro que SÍ se guardó");
});
const SEMANAS = [
  { ini: "2026-08-03", fin: "2026-08-09", label: "03 al 09 ago 2026" },
  { ini: "2026-08-17", fin: "2026-08-23", label: "17 al 23 ago 2026" },
];
t("una fecha posterior al periodo también avisa", () => {
  assert.ok(/FUERA del periodo/.test(S.avisoGastoFueraDeVista("2026-08-19", PER, "", SEMANAS)));
});
t("si NO existe la semana que cubre la fecha, se dice que hay que crearla", () => {
  // Caso real: facturas del 10 al 16 de agosto sin esa semana creada. Como las vistas filtran
  // por fecha y no por bolsa, no había NINGÚN periodo donde pudieran verse.
  const m = S.avisoGastoFueraDeVista("2026-08-12", PER, "", SEMANAS);
  assert.ok(/NINGUNA semana creada/.test(m));
  assert.ok(/no hay que recapturarlo/.test(m), "hay que decir que el dato no se perdió");
  assert.ok(!/cámbiate/i.test(m), "no mandar a un periodo que no existe");
});
t("si la semana sí existe, se manda a cambiarse a ella POR SU NOMBRE", () => {
  // Antes decía "cámbiate a la semana que le toca" sin decir a cuál. Nombrarla es la diferencia
  // entre un aviso accionable y uno que sólo preocupa.
  const m = S.avisoGastoFueraDeVista("2026-08-19", PER, "", SEMANAS);
  assert.ok(/Cámbiate a la semana «17 al 23 ago 2026»/.test(m));
  assert.ok(!/crea la semana/i.test(m));
});
t("una semana sin etiqueta se nombra por sus fechas", () => {
  const m = S.avisoGastoFueraDeVista("2026-08-19", PER, "", [{ ini: "2026-08-17", fin: "2026-08-23" }]);
  assert.ok(/2026-08-17 al 2026-08-23/.test(m), "sin fmtDate en el sandbox van las fechas crudas");
});
t("los bordes de una semana existente cuentan como cubiertos", () => {
  assert.ok(/Cámbiate a la semana/.test(S.avisoGastoFueraDeVista("2026-08-17", PER, "", SEMANAS)), "primer día");
  assert.ok(/Cámbiate a la semana/.test(S.avisoGastoFueraDeVista("2026-08-23", PER, "", SEMANAS)), "último día");
  assert.ok(/NINGUNA semana creada/.test(S.avisoGastoFueraDeVista("2026-08-24", PER, "", SEMANAS)));
});
t("el aviso dice que el periodo NO es la semana de captura de esa pantalla", () => {
  // El reporte que lo destapó: la barra lateral decía "24 al 30 ago 2026", el gasto era del 26,
  // aparecía en Gastos, y el aviso hablaba de "04 jul al 02 ago". Eran dos periodos distintos y
  // el mensaje llamaba al invisible "el periodo que estás viendo".
  const m = S.avisoGastoFueraDeVista("2026-08-19", PER, "", SEMANAS);
  assert.ok(/NO es la semana de captura de esta pantalla/.test(m));
  assert.ok(/Gastos, Presupuesto o Seguimiento/.test(m), "hay que decir dónde se cambia");
});
t("en modo rango no se manda a ninguna semana: se manda a cambiar el rango", () => {
  // Exactamente el caso del reporte: un rango olvidado de la importación de cortes.
  const RANGO = { modo: "rango", ini: "2026-07-04", fin: "2026-08-02", label: "04 jul 2026 al 02 ago 2026" };
  const m = S.avisoGastoFueraDeVista("2026-08-26", RANGO, "", WKS);
  assert.ok(/04 jul 2026 al 02 ago 2026/.test(m), "nombra el rango culpable");
  assert.ok(/Rango de fechas/.test(m), "dice en qué modo está");
  assert.ok(/Semana guardada/.test(m), "y cómo salirse de él");
  assert.ok(!/Cámbiate a la semana/.test(m), "en modo rango no hay semana a la que cambiarse");
  assert.ok(!/NINGUNA semana creada/.test(m), "tampoco se pide crear semanas");
});
t("el aviso en modo semana no se queda mudo por falta de fechas", () => {
  // La regresión de fondo: guardarGasto le pasaba getPeriodoSP() crudo, que en modo semana
  // llega sin ini/fin, así que el aviso devolvía "" SIEMPRE en el modo por default. Encadenar
  // resolverPeriodoSP() es lo que lo despierta.
  const crudo = { modo: "semana", weekId: "w2", label: "24 al 30 ago 2026" };
  assert.equal(S.avisoGastoFueraDeVista("2026-07-15", crudo, "", WKS), "", "sin fechas no puede comparar");
  const resuelto = S.resolverPeriodoSP(crudo, WKS);
  assert.ok(/FUERA del periodo/.test(S.avisoGastoFueraDeVista("2026-07-15", resuelto, "", WKS)));
});
t("guardarGasto le pasa el periodo YA resuelto a fechas, no el crudo", () => {
  // Guardia sobre el código fuente. La prueba de arriba demuestra que con getPeriodoSP() crudo
  // el aviso se queda mudo; ésta impide que alguien vuelva a cablearlo así. No hay DOM ni
  // localStorage en el sandbox, así que el cableado sólo se puede vigilar de forma textual.
  const m = script.match(/_fueraDeVista = avisoGastoFueraDeVista\([\s\S]{0,400}?\);/);
  assert.ok(m, "no encontré la llamada en guardarGasto");
  assert.ok(m[0].includes("periodoSPRango"),
            "el aviso necesita ini/fin: sin periodoSPRango() no compara nada en modo semana");
  assert.ok(!/getPeriodoSP\s*\(/.test(m[0]),
            "getPeriodoSP() crudo no trae fechas en modo semana — el aviso vuelve a quedarse mudo");
});
t("la fecha de corte gana: ese gasto no se ve en NINGUNA consulta", () => {
  const m = S.avisoGastoFueraDeVista("2026-06-01", PER, "2026-07-01");
  assert.ok(/fecha de corte/.test(m));
  assert.ok(!/FUERA del periodo/.test(m), "se explica la causa real, no la secundaria");
});
t("sin periodo definido no se inventan avisos", () => {
  assert.equal(S.avisoGastoFueraDeVista("2026-07-15", null, ""), "");
  assert.equal(S.avisoGastoFueraDeVista("2026-07-15", { ini: "", fin: "" }, ""), "");
});
t("un gasto sin fecha no dispara aviso", () => {
  assert.equal(S.avisoGastoFueraDeVista("", PER, "2026-07-01"), "");
});

console.log("\n== gastos con fecha dudosa (el presupuesto se reparte por fecha) ==");
const HOY = "2026-08-19";
const REV = [{ msgId: "m1", fechaCorreo: "Wed, 12 Aug 2026 17:13:18 +0000" }];
t("la fecha del correo RFC 2822 se entiende", () => {
  assert.equal(S._fechaCorreoISO("Mon, 10 Aug 2026 15:17:33 +0000"), "2026-08-10");
  assert.equal(S._fechaCorreoISO(""), "");
  assert.equal(S._fechaCorreoISO("no es fecha"), "", "basura no truena");
});
t("un gasto POSTERIOR al correo que lo trajo es prueba, no sospecha", () => {
  // Caso real: correo de PolloBal del 12 ago, gasto fechado el 19.
  const r = S.gastosConFechaDudosa(
    [{ id: "1", fecha: "2026-08-19", proveedor: "POLLO BAL", _gmailMsgId: "m1" }], REV, HOY);
  assert.equal(r.length, 1);
  assert.equal(r[0].nivel, "seguro");
  assert.ok(/posterior al correo/.test(r[0].motivo));
  assert.equal(r[0].fechaCorreo, "2026-08-12", "se ofrece la fecha del correo como arranque");
});
t("un gasto anterior o igual al correo NO se marca", () => {
  assert.deepEqual(S.gastosConFechaDudosa(
    [{ id: "1", fecha: "2026-08-11", _gmailMsgId: "m1" }], REV, HOY), []);
  assert.deepEqual(S.gastosConFechaDudosa(
    [{ id: "1", fecha: "2026-08-12", _gmailMsgId: "m1" }], REV, HOY), []);
});
t("una fecha en el futuro se marca aunque no haya correo", () => {
  const r = S.gastosConFechaDudosa([{ id: "1", fecha: "2026-09-01" }], [], HOY);
  assert.equal(r.length, 1);
  assert.ok(/futuro/.test(r[0].motivo));
});
t("la huella del fallback: fecha igual al día en que se capturó, viniendo de Gmail", () => {
  const idCaptura = String(new Date("2026-08-19T10:00:00").getTime());
  const r = S.gastosConFechaDudosa(
    [{ id: idCaptura, fecha: "2026-08-19", _gmailMsgId: "zzz" }], [], HOY);
  assert.equal(r.length, 1);
  assert.equal(r[0].nivel, "posible", "es indicio, no prueba");
});
t("un gasto capturado a mano el mismo día NO se marca", () => {
  // Sin _gmailMsgId no aplica: capturar hoy una factura de hoy es lo normal.
  const idCaptura = String(new Date("2026-08-19T10:00:00").getTime());
  assert.deepEqual(S.gastosConFechaDudosa([{ id: idCaptura, fecha: "2026-08-19" }], [], HOY), []);
});
t("los seguros salen antes que los posibles", () => {
  const idCaptura = String(new Date("2026-08-19T10:00:00").getTime());
  const r = S.gastosConFechaDudosa([
    { id: idCaptura, fecha: "2026-08-19", _gmailMsgId: "zzz" },
    { id: "1", fecha: "2026-08-19", proveedor: "POLLO BAL", _gmailMsgId: "m1" },
  ], REV, HOY);
  assert.equal(r.length, 2);
  assert.equal(r[0].nivel, "seguro", "primero lo que es prueba");
  assert.equal(r[1].nivel, "posible");
});
t("un gasto sin fecha no entra a la lista", () => {
  assert.deepEqual(S.gastosConFechaDudosa([{ id: "1", fecha: "" }], REV, HOY), []);
});
const CFDIS = [
  // Un CFDI guardado siempre trae al emisor; sin él, el folio solo ya no basta para ligarlo.
  { folioComp: "12668", fecha: "2026-07-24", proveedor: "EVA MOTA HERNANDEZ" },
  { folioComp: "PBAL31832", fecha: "2026-07-28" },
  { folioComp: "EAR181665", fecha: "2026-07-08" },
];
t("el CFDI manda: si su fecha es otra, se marca como prueba y se ofrece la buena", () => {
  // Caso real: EVA MOTA folio 12668 quedó en 24 AGO y el comprobante dice 24 JUL.
  const r = S.gastosConFechaDudosa(
    [{ id: "1", fecha: "2026-08-24", factura: "12668", proveedor: "EVA MOTA" }], [], HOY, CFDIS);
  assert.equal(r.length, 1);
  assert.equal(r[0].nivel, "seguro");
  assert.equal(r[0].fuente, "CFDI");
  assert.equal(r[0].fechaCorreo, "2026-07-24", "la fecha ofrecida es la del comprobante");
});
t("si el CFDI confirma la fecha, el gasto NO se marca aunque haya indicios", () => {
  // 5 de 9 sospechosos de un mes real resultaron correctos: coincidían con el día de captura
  // sólo porque la factura se capturó el mismo día que llegó.
  const idCaptura = String(new Date("2026-07-08T10:00:00").getTime());
  const r = S.gastosConFechaDudosa(
    [{ id: idCaptura, fecha: "2026-07-08", factura: "EAR-181665", _gmailMsgId: "zzz" }], [], HOY, CFDIS);
  assert.deepEqual(r, [], "el comprobante gana sobre el indicio");
});
t("el folio casa aunque tenga guiones o prefijo distinto", () => {
  const r = S.gastosConFechaDudosa(
    [{ id: "1", fecha: "2026-08-10", factura: "PBAL-31832" }], [], HOY, CFDIS);
  assert.equal(r.length, 1);
  assert.equal(r[0].fechaCorreo, "2026-07-28");
});
t("un CFDI descartado a mano no se usa como verdad", () => {
  // Fecha en el pasado y sin origen Gmail: si el CFDI descartado contara, saldría marcada.
  const r = S.gastosConFechaDudosa(
    [{ id: "1", fecha: "2026-08-10", factura: "12668" }], [], HOY,
    [{ folioComp: "12668", fecha: "2026-07-24", ignorado: true }]);
  assert.deepEqual(r, [], "sin CFDI válido y sin otra señal, no se inventa sospecha");
});
t("sin CFDI que casar, siguen valiendo las señales de antes", () => {
  const r = S.gastosConFechaDudosa(
    [{ id: "1", fecha: "2026-09-01", factura: "NO-EXISTE" }], [], HOY, CFDIS);
  assert.equal(r.length, 1);
  assert.ok(/futuro/.test(r[0].motivo));
});

console.log("\n== la fecha del XML manda, y se pone sola ==");
// Pedido (oct 2026): «elige la fecha del xml como la correcta siempre».
const _XML_EAR = { uuid:"EEEE1816-0000-4000-8000-000000000005", serie:"EAR", folioComp:"181665", tipo:"I",
                   fecha:"2026-07-08", total:6538.88, proveedor:"GAS EXPRESS NIETO SA DE CV" };
const _G_EAR = () => ({ id:"ear", fecha:"2026-07-15", factura:"EAR-181665", importe:6538.88, proveedor:"Gas Express Nieto" });
t("un gasto ligado a su XML con otra fecha se corrige a la del XML", () => {
  const r = S.fechasDelXmlPorAplicar([_G_EAR()], [_XML_EAR]);
  assert.equal(r.length, 1);
  assert.equal(r[0].fecha, "2026-07-08");
  assert.equal(r[0].ref, _XML_EAR.uuid, "queda dicho de qué comprobante salió");
});
t("si ya trae la fecha del XML no hay nada que mover", () => {
  assert.deepEqual(S.fechasDelXmlPorAplicar([{ ..._G_EAR(), fecha:"2026-07-08" }], [_XML_EAR]), []);
});
t("los seis «0001» de proveedores distintos NO se mueven al CFDI del 02 oct de otro emisor", () => {
  const gs = ["TELCEL", "CAJA CHICA", "XAVIER MINJAREZ", "PEGADO DE BOLETOS"].map((p, i) =>
    ({ id:"z" + i, fecha:"2026-08-01", factura:"0001", importe:100, proveedor:p }));
  const ajeno = { uuid:"FFFF0001-0000-4000-8000-000000000006", serie:"BE2026", folioComp:"100001", tipo:"I",
                  fecha:"2026-10-02", total:1, proveedor:"BEBIDAS PURIFICADAS" };
  assert.deepEqual(S.fechasDelXmlPorAplicar(gs, [ajeno]), []);
});
t("un gasto ligado a un corte de caja no se mueve solo: descuadraría la caja de esa semana", () => {
  const g = { ..._G_EAR(), _folioEgreso:"E-118" };
  assert.deepEqual(S.fechasDelXmlPorAplicar([g], [_XML_EAR]), []);
  const r = S.gastosConFechaDudosa([g], [], "2026-10-29", [_XML_EAR]);
  assert.equal(r.length, 1, "sigue en la tarjeta para decidirlo a mano");
  assert.ok(/corte de caja/.test(r[0].motivo));
});
t("la fecha de un complemento (tipo P) es la del pago: no se usa", () => {
  const p = { ..._XML_EAR, tipo:"P", fecha:"2026-08-20" };
  assert.deepEqual(S.fechasDelXmlPorAplicar([_G_EAR()], [p]), []);
  assert.ok(!S.gastosConFechaDudosa([_G_EAR()], [], "2026-10-29", [p]).some(x => x.fuente === "CFDI"));
});
t("aplicar deja rastro, y la fecha de ANTES es la del primer cambio", () => {
  const g = _G_EAR();
  assert.equal(S.aplicarFechaDelXml(g, "2026-07-08", "U1"), true);
  assert.equal(g.fecha, "2026-07-08");
  assert.equal(g.fechaAntesDelXml, "2026-07-15");
  assert.equal(g.fechaDelXml, "U1");
  assert.ok(g.fechaDelXmlTs);
  S.aplicarFechaDelXml(g, "2026-07-09", "U2");
  assert.equal(g.fechaAntesDelXml, "2026-07-15", "un segundo cambio no borra la fecha original");
  assert.equal(S.aplicarFechaDelXml(g, "2026-07-09", "U2"), false, "sin cambio no se reescribe nada");
  assert.equal(S.aplicarFechaDelXml(g, "09/07/2026", "U3"), false, "una fecha mal formada no entra");
});
t("deshacer regresa la fecha y ese XML ya no se la vuelve a cambiar", () => {
  const g = _G_EAR();
  S.aplicarFechaDelXml(g, "2026-07-08", _XML_EAR.uuid);
  assert.equal(S.regresarFechaAntesDelXml(g), true);
  assert.equal(g.fecha, "2026-07-15");
  assert.ok(!g.fechaAntesDelXml && !g.fechaDelXml, "sin rastro de un cambio que ya no está");
  assert.deepEqual(S.fechasDelXmlPorAplicar([g], [_XML_EAR]), [], "la siguiente vuelta no insiste");
  assert.ok(!S.gastosConFechaDudosa([g], [], "2026-10-29", [_XML_EAR]).some(x => x.fuente === "CFDI"),
    "ni la tarjeta vuelve a pedirlo: una persona ya decidió");
});
t("después de aplicar, la tarjeta ya no lo marca", () => {
  const g = _G_EAR();
  S.fechasDelXmlPorAplicar([g], [_XML_EAR]).forEach(x => S.aplicarFechaDelXml(x.gasto, x.fecha, x.ref));
  assert.deepEqual(S.gastosConFechaDudosa([g], [], "2026-10-29", [_XML_EAR]), []);
});
t("la corrección automática solo corre con un administrador y el acceso verificado", () => {
  const i = html.indexOf("async function renderFechasDudosas(");
  const cuerpo = html.slice(i, html.indexOf("\nfunction ", i + 10));
  assert.ok(/if\(currentRole==="admin" && _financialReady && currentUser\)\{[\s\S]*?aplicarFechasDelXmlEnEstado\(state, allGastosAllWeeks\(\)/.test(cuerpo),
    "es un cambio a datos contables que nadie aprieta, y se aplica al ESTADO, no a una copia");
});
t("la fecha del XML se aplica al gasto REAL aunque la lista que llega sean copias", () => {
  // allGastosAllWeeks() devuelve {...g, _weekLabel}. La primera versión cambiaba la copia: la fecha
  // no se corregía, el aviso no salía, y cada visita a Auditoría volvía a guardar lo mismo.
  const real = _G_EAR();
  const st = { weeks:[{ id:"w", label:"semana", gastos:[real] }] };
  const copias = st.weeks[0].gastos.map(g => ({ ...g, _weekLabel:"semana" }));
  const m = S.aplicarFechasDelXmlEnEstado(st, copias, [_XML_EAR]);
  assert.deepEqual(m, [{ id:"ear", de:"2026-07-15" }]);
  assert.equal(real.fecha, "2026-07-08", "el que cambia es el del estado");
  assert.equal(real.fechaAntesDelXml, "2026-07-15");
  assert.equal(copias[0].fecha, "2026-07-15", "la copia no importa");
  const copias2 = st.weeks[0].gastos.map(g => ({ ...g, _weekLabel:"semana" }));
  assert.deepEqual(S.aplicarFechasDelXmlEnEstado(st, copias2, [_XML_EAR]), [],
    "la siguiente visita ya no tiene nada que mover, así que no vuelve a guardar");
});
t("un gasto que no está en el estado no se inventa", () => {
  assert.deepEqual(S.aplicarFechasDelXmlEnEstado({ weeks:[] }, [_G_EAR()], [_XML_EAR]), []);
});

console.log("\n== el folio de un CFDI es serie+folio, no el UUID ==");
t("se usa serie+folio, que es lo que la persona teclea", () => {
  assert.equal(S._folioDeCfdi({ serie: "BE2026", folioComp: "070001148188",
    folio: "8E3B6DA1-0067-4301-BD22-6FEAAF67AD6D" }), "BE2026070001148188");
});
t("si SOLO hay UUID no se compara nada, en vez de comparar mal", () => {
  // Un folio corto es hexadecimal y casaría con casi cualquier UUID por casualidad.
  assert.equal(S._folioDeCfdi({ folio: "8E3B6DA1-0067-4301-BD22-6FEAAF67AD6D" }), "");
});
t("un registro viejo sin serie ni folioComp usa su folio si no es un UUID", () => {
  assert.equal(S._folioDeCfdi({ folio: "PBAL-31832" }), "PBAL31832");
});
t("sin nada no truena", () => {
  assert.equal(S._folioDeCfdi(null), "");
  assert.equal(S._folioDeCfdi({}), "");
});
t("el complemento real de julio SÍ se detecta guardado como lo guarda la app", () => {
  // Caso reportado: los 5 complementos seguían saliendo como gasto porque se comparaba el UUID.
  const guardadoComoLoGuardaLaApp = [{
    uuid: "8E3B6DA1-0067-4301-BD22-6FEAAF67AD6D",
    folio: "8E3B6DA1-0067-4301-BD22-6FEAAF67AD6D",   // parseCFDIXML pone el UUID aquí
    serie: "BE2026", folioComp: "070001148188",
    tipo: "P", fecha: "2026-07-30", proveedor: "BEBIDAS PURIFICADAS",
  }];
  const r = S.gastosQueSonComplemento(
    [{ id: "1", factura: "BE2026070001148188", importe: 87302.64, proveedor: "BEBIDAS PURIFICADAS" }],
    guardadoComoLoGuardaLaApp);
  assert.equal(r.length, 1, "ahora sí lo encuentra");
  close(r[0].gasto.importe, 87302.64);
});

console.log("\n== complementos de pago capturados como gasto (dinero contado dos veces) ==");
const CFDIS_P = [
  { serie: "BE2026", folioComp: "080001152524", fecha: "2026-08-06", tipo: "P", proveedor: "BEBIDAS PURIFICADAS" },
  { folioComp: "MOJBE623610", fecha: "2026-08-08", tipo: "I", proveedor: "BEBIDAS PURIFICADAS" },
];
t("un gasto cuyo folio es un CFDI tipo P se marca", () => {
  // Caso real: $139,873.09 capturado desde un complemento de pago de GEPP.
  const r = S.gastosQueSonComplemento(
    [{ id: "1", fecha: "2026-08-04", factura: "BE2026080001152524", importe: 139873.09, proveedor: "BEBIDAS PURIFICADAS" }],
    CFDIS_P);
  assert.equal(r.length, 1);
  assert.equal(r[0].gasto.importe, 139873.09);
});
t("una factura normal (tipo I) NO se marca", () => {
  assert.deepEqual(S.gastosQueSonComplemento(
    [{ id: "1", factura: "MOJBE623610", importe: 23119.5 }], CFDIS_P), []);
});
t("sin CFDI tipo P guardado no se marca nada", () => {
  assert.deepEqual(S.gastosQueSonComplemento(
    [{ id: "1", factura: "BE2026080001152524", importe: 1 }],
    [{ folioComp: "MOJBE623610", tipo: "I" }]), []);
});
t("un complemento descartado a mano no cuenta", () => {
  assert.deepEqual(S.gastosQueSonComplemento(
    [{ id: "1", factura: "BE2026080001152524", importe: 1 }],
    [{ folioComp: "BE2026080001152524", tipo: "P", ignorado: true }]), []);
});
t("un gasto sin folio no puede casarse con nada", () => {
  assert.deepEqual(S.gastosQueSonComplemento([{ id: "1", factura: "", importe: 500 }], CFDIS_P), []);
});
t("salen ordenados por importe, para atacar primero lo que más pesa", () => {
  const r = S.gastosQueSonComplemento([
    { id: "1", factura: "0001135584", importe: 60103.26 },
    { id: "2", factura: "0001148188", importe: 87302.64 },
  ], [{ folioComp: "0001135584", tipo: "P" }, { folioComp: "0001148188", tipo: "P" }]);
  assert.equal(r.length, 2);
  assert.equal(r[0].gasto.importe, 87302.64, "el mayor primero");
});

console.log("\n== bloqueo de complementos de pago al capturar ==");
t("el XML timbrado tipo P se BLOQUEA, sin opción de guardarlo", () => {
  assert.equal(S.bloqueoComplementoPago({ tipo: "P", folio: "BE2026080001152524" }, false), "bloqueo");
  assert.equal(S.bloqueoComplementoPago({ tipo: "p" }, false), "bloqueo", "no importa la caja");
  assert.equal(S.bloqueoComplementoPago({ tipo: "P-PAGO" }, false), "bloqueo");
});
t("una factura normal con XML pasa sin estorbo", () => {
  assert.equal(S.bloqueoComplementoPago({ tipo: "I", folio: "MOJBE623610" }, false), "");
  assert.equal(S.bloqueoComplementoPago({ tipo: "E" }, false), "", "una nota de crédito no es este caso");
});
t("sin XML, la sospecha de la IA solo pide confirmación: puede equivocarse", () => {
  assert.equal(S.bloqueoComplementoPago(null, true), "confirmar");
  assert.equal(S.bloqueoComplementoPago(null, false), "");
});
t("el XML manda sobre la IA: si el comprobante es tipo I, no se estorba aunque la IA dude", () => {
  assert.equal(S.bloqueoComplementoPago({ tipo: "I" }, true), "confirmar",
    "sigue pidiendo confirmación, pero nunca bloquea una factura real");
});
t("el XML tipo P bloquea aunque la IA no haya sospechado nada", () => {
  assert.equal(S.bloqueoComplementoPago({ tipo: "P" }, false), "bloqueo");
});

console.log("\n== importes que no cuadran con el CFDI ==");
const CF_I = [
  { folioComp: "MOJBE623610", tipo: "I", total: 23119.50, subtotal: 19930.60 },
  { folioComp: "ICAJG470507", tipo: "I", total: 24122.00, subtotal: 20794.83 },
];
t("un importe igual al del CFDI no se marca", () => {
  assert.deepEqual(S.gastosConImporteDistinto(
    [{ id: "1", factura: "MOJBE623610", importe: 23119.50 }], CF_I), []);
});
t("haber capturado el SUBTOTAL se detecta y se dice", () => {
  const r = S.gastosConImporteDistinto(
    [{ id: "1", factura: "MOJBE623610", importe: 19930.60 }], CF_I);
  assert.equal(r.length, 1);
  assert.equal(r[0].esSubtotal, true, "se avisa que falta el IVA");
  close(r[0].diferencia, -3188.90);
  close(r[0].totalCfdi, 23119.50);
});
t("diferencias de centavos se ignoran (redondeo)", () => {
  assert.deepEqual(S.gastosConImporteDistinto(
    [{ id: "1", factura: "MOJBE623610", importe: 23119.00 }], CF_I), [],
    "medio peso no es un error de captura");
});
t("un complemento (tipo P) no entra aquí: tiene su propia lista", () => {
  assert.deepEqual(S.gastosConImporteDistinto(
    [{ id: "1", factura: "BE123", importe: 139873.09 }],
    [{ folioComp: "BE123", tipo: "P", total: 0 }]), []);
});
t("sin CFDI que casar no se inventa nada", () => {
  assert.deepEqual(S.gastosConImporteDistinto(
    [{ id: "1", factura: "NO-EXISTE", importe: 999 }], CF_I), []);
});
t("salen ordenados por el tamaño del error", () => {
  const r = S.gastosConImporteDistinto([
    { id: "1", factura: "MOJBE623610", importe: 23000 },
    { id: "2", factura: "ICAJG470507", importe: 10000 },
  ], CF_I);
  assert.equal(r.length, 2);
  assert.equal(r[0].gasto.id, "2", "primero el que más distorsiona");
});

// Caso real reportado: una factura con dos categorías se captura DIVIDIDA. Antes de que eso fuera
// un solo gasto con _partidas, cada categoría quedó como un renglón aparte con el MISMO folio.
// El chequeo comparaba renglón por renglón, así que una factura correcta salía como N errores y
// el botón "Usar el del CFDI" le habría puesto el total completo a cada pedazo.
t("una factura repartida en dos categorías NO se marca si la suma cuadra", () => {
  // ONUS COMERCIAL FCPF4010508626: 4,996.00 + 29,038.36 = 34,034.36 = el CFDI.
  assert.deepEqual(S.gastosConImporteDistinto([
    { id: "1", factura: "FCPF4010508626", importe: 4996.00,  categoria: "Abarrotes / Secos" },
    { id: "2", factura: "FCPF4010508626", importe: 29038.36, categoria: "Cárnicos" },
  ], [{ folioComp: "FCPF4010508626", tipo: "I", total: 34034.36, subtotal: 29340.00 }]), []);
});
t("una factura repartida en seis renglones tampoco, si la suma cuadra", () => {
  // NUEVA WAL MART ICAJG465599, los seis pedazos de la captura real.
  const gs = [64.00, 170.00, 220.00, 230.01, 399.01, 1733.97].map((n,i)=>(
    { id: String(i), factura: "ICAJG465599", importe: n }));
  assert.deepEqual(S.gastosConImporteDistinto(
    gs, [{ folioComp: "ICAJG465599", tipo: "I", total: 2816.99, subtotal: 2428.44 }]), []);
});
t("si la suma NO cuadra se marca UNA vez, con la suma y la diferencia real", () => {
  const r = S.gastosConImporteDistinto([
    { id: "1", factura: "MOJBE623610", importe: 10000 },
    { id: "2", factura: "MOJBE623610", importe: 3119.50 },
  ], CF_I);
  assert.equal(r.length, 1, "un renglón por factura, no uno por pedazo");
  assert.equal(r[0].gastos.length, 2, "lleva los renglones del grupo");
  close(r[0].capturado, 13119.50);
  close(r[0].diferencia, -10000);
});

t("los renglones se juntan aunque el folio se haya tecleado distinto", () => {
  // El mismo comprobante se captura "PBAL-31598", "pbal31598" y "31598". Con igualdad exacta de
  // texto cada uno quedaba suelto y la factura salía como error tres veces.
  assert.deepEqual(S.gastosConImporteDistinto([
    { id: "1", factura: "PBAL-31598", importe: 1000 },
    { id: "2", factura: "pbal31598",  importe: 2000 },
    { id: "3", factura: "31598",      importe: 500  },
  ], [{ folioComp: "PBAL31598", tipo: "I", total: 3500, subtotal: 3017.24 }]), []);
});

console.log("\n== el comprobante de un gasto es el de SU emisor, no cualquiera con el mismo folio ==");
// Caso real (Auditoría, oct 2026): tres «importes que no cuadran» sumaban un efecto estimado de
// +$311,912.92, y ninguno era de su factura. El folio lo numera cada emisor por su cuenta.
const _OTRO_292  = { uuid:"AAAA0292-0000-4000-8000-000000000001", folioComp:"292", tipo:"I", total:266800, subtotal:230000,
                     fecha:"2026-09-20", proveedor:"CONSTRUCTORA DEL NORTE SA DE CV", rfc:"CNO010101AAA" };
const _ANA_292   = { uuid:"BBBB0292-0000-4000-8000-000000000002", folioComp:"292", tipo:"I", total:39269, subtotal:33852.59,
                     fecha:"2026-09-29", proveedor:"ANA KAREM HUERTA DIAZ", rfc:"HUDA900101AAA" };
const _ANA_GASTO = { id:"ana", factura:"292", importe:39269, fecha:"2026-09-29", proveedor:"ANA KAREM HUERTA DÍAZ" };
t("un folio corto de OTRO emisor no es la factura del gasto", () => {
  assert.deepEqual(S.gastosConImporteDistinto([_ANA_GASTO], [_OTRO_292]), [],
    "antes salía −$227,531.00 y el botón le habría puesto $266,800.00");
});
t("con los dos CFDI guardados, se liga al de su emisor", () => {
  assert.deepEqual(S.gastosConImporteDistinto([_ANA_GASTO], [_OTRO_292, _ANA_292]), [], "cuadra contra el suyo");
  assert.equal(S.cfdiDelGasto(_ANA_GASTO, S._indiceCfdis([_OTRO_292, _ANA_292])), _ANA_292);
  const r = S.gastosConImporteDistinto([{ ..._ANA_GASTO, importe:33852.59 }], [_ANA_292, _OTRO_292]);
  assert.equal(r.length, 1, "una diferencia REAL contra su propio CFDI sí se sigue marcando");
  assert.equal(r[0].esSubtotal, true);
});
t("renglones de proveedores distintos con el mismo folio no se suman como una factura", () => {
  // TELCEL salía con «6 renglones con este folio (factura repartida)»: eran de varios emisores.
  const gs = [
    { id:"t", factura:"0001", importe:100, proveedor:"TELCEL" },
    { id:"g", factura:"0001", importe:2500, proveedor:"GASOLINERA LA PAZ" },
  ];
  const cfdis = [{ uuid:"CCCC0001-0000-4000-8000-000000000003", serie:"BE2026", folioComp:"070001", tipo:"I",
                   total:133016.20, subtotal:114669.14, proveedor:"BEBIDAS PURIFICADAS" }];
  assert.deepEqual(S.gastosConImporteDistinto(gs, cfdis), [], "«0001» casaba por terminación con BE2026070001");
});
t("dos facturas con el mismo folio y distinto emisor se comparan cada una contra la suya", () => {
  // Agrupando por folio, los dos gastos se sumaban ($306,069) contra UN CFDI y salía diferencia.
  const otroGasto = { id:"o", factura:"292", importe:266800, proveedor:"CONSTRUCTORA DEL NORTE" };
  assert.deepEqual(S.gastosConImporteDistinto([_ANA_GASTO, otroGasto], [_OTRO_292, _ANA_292]), []);
});
t("el UUID manda aunque el nombre capturado no se parezca al fiscal", () => {
  const u = "DDDD0001-0000-4000-8000-000000000004";
  const g = { id:"t", factura:"A-77", importe:1000, proveedor:"TELCEL", cfdiUuid:u };
  const r = S.gastosConImporteDistinto([g], [{ uuid:u, folioComp:"A77", tipo:"I", total:1160, subtotal:1000,
                                              proveedor:"RADIOMOVIL DIPSA SA DE CV" }]);
  assert.equal(r.length, 1, "capturado desde el XML: el UUID no depende de cómo se tecleó el nombre");
  assert.equal(r[0].esSubtotal, true);
});
t("sin UUID y con un nombre que no se parece, no se liga: mejor sin aviso que con el de otro", () => {
  const g = { id:"t", factura:"A77", importe:1000, proveedor:"TELCEL" };
  assert.equal(S.cfdiDelGasto(g, S._indiceCfdis([{ folioComp:"A77", proveedor:"RADIOMOVIL DIPSA SA DE CV" }])), null);
});
t("un CFDI sin total no sirve de referencia: no dice cuánto debió ser el gasto", () => {
  assert.deepEqual(S.gastosConImporteDistinto([_ANA_GASTO], [{ ..._ANA_292, total:0 }]), [],
    "si entrara, marcaría el importe completo como diferencia");
});
t("con dos candidatos del mismo emisor no se escoge al azar", () => {
  const g = { id:"x", factura:"0001", proveedor:"ANA KAREM HUERTA" };
  const idx = S._indiceCfdis([{ serie:"A", folioComp:"0001", proveedor:"ANA KAREM HUERTA DIAZ" },
                              { serie:"B", folioComp:"0001", proveedor:"ANA KAREM HUERTA DIAZ" }]);
  assert.equal(S.cfdiDelGasto(g, idx), null);
});
t("la fecha «buena» que se ofrece es la del CFDI del MISMO emisor", () => {
  const r = S.gastosConFechaDudosa([{ ..._ANA_GASTO, fecha:"2026-09-29" }], [], "2026-10-29", [_OTRO_292]);
  assert.ok(!r.some(x => x.fuente === "CFDI"), "no se ofrece mover el gasto a la fecha de la factura de otro");
});
t("un complemento de OTRO emisor con el mismo folio no manda a quitar el gasto", () => {
  assert.deepEqual(S.gastosQueSonComplemento([_ANA_GASTO],
    [{ folioComp:"292", tipo:"P", fecha:"2026-09-30", proveedor:"CONSTRUCTORA DEL NORTE SA DE CV" }]), []);
});
t("el seguro del botón «Usar el del CFDI» solo cuenta pedazos del mismo proveedor", () => {
  const i = html.indexOf("function usarImporteCfdi(");
  const cuerpo = html.slice(i, html.indexOf("\nfunction ", i + 10));
  assert.ok(/_dupFoliosEquivalentes\(xf, f\) && _dupProvParecidos\(x\.proveedor, g\.proveedor\)/.test(cuerpo),
    "otro proveedor con el mismo folio bloqueaba el botón con un aviso falso");
});

t("una factura repartida no sale como diferencia en la conciliación", () => {
  S.state.weeks = [{ id: "1", gastos: [
    { id: "1", factura: "FCPF4010508626", importe: 4996.00,  fecha: "2026-07-06", proveedor: "ONUS COMERCIAL" },
    { id: "2", factura: "FCPF4010508626", importe: 29038.36, fecha: "2026-07-06", proveedor: "ONUS COMERCIAL" },
  ]}];
  const r = S.conciliarSAT([
    { uuid: "11111111-2222-3333-4444-555555555555", folio: "11111111-2222-3333-4444-555555555555",
      serie: "FCPF", folioComp: "4010508626", proveedor: "ONUS COMERCIAL",
      fecha: "2026-07-06", total: 34034.36, tipo: "I" },
  ], "", "", "");
  assert.equal(r.diferencias.length, 0, "la suma de los renglones cuadra con el CFDI");
  assert.equal(r.conciliadas.length, 1);
});
console.log("\n== conciliación SAT: el folio liga solo con el comprobante de SU emisor ==");
const _cfdiSat = (uuid, serie, folio, proveedor, total, fecha="2026-09-29") =>
  ({ uuid, folio:uuid, serie, folioComp:folio, proveedor, total, fecha, tipo:"I", rfc:"XAXX010101000" });
const _U1 = "A1111111-2222-3333-4444-555555555555", _U2 = "B1111111-2222-3333-4444-555555555555";
t("la factura de un proveedor NO se da por capturada con el gasto de otro con el mismo folio", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"ana", factura:"292", importe:39269, fecha:"2026-09-29", proveedor:"ANA KAREM HUERTA DÍAZ" } ]}];
  const r = S.conciliarSAT([_cfdiSat(_U1, "", "292", "CONSTRUCTORA DEL NORTE SA DE CV", 266800)], "", "", "");
  assert.equal(r.conciliadas.length + r.diferencias.length, 0, "antes salía como diferencia de −$227,531");
  assert.equal(r.faltantes.length, 1, "la factura que de verdad falta ya se ve");
  assert.ok(r.sinRespaldo.some(x => x.gasto.id === "ana"), "y el gasto de Ana sigue sin comprobante, que es lo cierto");
});
t("con los dos CFDI, cada gasto concilia con el suyo", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"ana", factura:"292", importe:39269, fecha:"2026-09-29", proveedor:"ANA KAREM HUERTA DÍAZ" },
    { id:"otro", factura:"292", importe:266800, fecha:"2026-09-20", proveedor:"CONSTRUCTORA DEL NORTE" } ]}];
  const r = S.conciliarSAT([_cfdiSat(_U1, "", "292", "CONSTRUCTORA DEL NORTE SA DE CV", 266800, "2026-09-20"),
                            _cfdiSat(_U2, "", "292", "ANA KAREM HUERTA DIAZ", 39269)], "", "", "");
  assert.equal(r.conciliadas.length, 2);
  assert.equal(r.diferencias.length + r.faltantes.length, 0);
});
t("los «pedazos» de una factura son de su proveedor, no cualquiera con el mismo folio", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"t", factura:"0001", importe:100, fecha:"2026-08-01", proveedor:"TELCEL" },
    { id:"c", factura:"0001", importe:2500, fecha:"2026-08-01", proveedor:"CAJA CHICA" } ]}];
  const r = S.conciliarSAT([_cfdiSat(_U1, "", "0001", "TELCEL SA DE CV", 100, "2026-08-01")], "", "", "");
  assert.equal(r.conciliadas.length, 1, "antes sumaba 2,600 contra 100 y salía diferencia");
  assert.equal(r.diferencias.length, 0);
  assert.ok(r.sinRespaldo.some(x => x.gasto.id === "c"), "CAJA CHICA no se queda absorbida en una factura ajena");
});
t("el UUID sigue ligando aunque el nombre capturado no se parezca al fiscal", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"t", factura:"A77", importe:1160, fecha:"2026-08-01", proveedor:"TELCEL", cfdiUuid:_U1 } ]}];
  const r = S.conciliarSAT([_cfdiSat(_U1, "A", "77", "RADIOMOVIL DIPSA SA DE CV", 1160, "2026-08-01")], "", "", "");
  assert.equal(r.conciliadas.length, 1);
});
t("el UUID tecleado como folio también liga", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"t", factura:_U1, importe:1160, fecha:"2026-08-01", proveedor:"TELCEL" } ]}];
  const r = S.conciliarSAT([_cfdiSat(_U1, "A", "77", "RADIOMOVIL DIPSA SA DE CV", 1160, "2026-08-01")], "", "", "");
  assert.equal(r.conciliadas.length, 1);
});
t("un faltante con un gasto suelto del mismo folio lo dice, para no capturarlo dos veces", () => {
  // Ser estricto cuesta: la misma factura capturada como «TELCEL» ya no liga con RADIOMOVIL DIPSA.
  S.state.weeks = [{ id:"1", gastos:[
    { id:"t", factura:"A-77", importe:1160, fecha:"2026-08-01", proveedor:"TELCEL" } ]}];
  const cf = _cfdiSat(_U1, "A", "77", "RADIOMOVIL DIPSA SA DE CV", 1160, "2026-08-01");
  const r = S.conciliarSAT([cf], "", "", "");
  assert.equal(r.faltantes.length, 1);
  assert.deepEqual(r.faltantes[0]._casiGasto, { id:"t", proveedor:"TELCEL", importe:1160, fecha:"2026-08-01" });
  // Si después ese gasto queda ligado, el aviso no se queda pegado al comprobante.
  S.state.weeks[0].gastos[0].cfdiUuid = _U1;
  const r2 = S.conciliarSAT([cf], "", "", "");
  assert.equal(r2.conciliadas.length, 1);
  assert.ok(!("_casiGasto" in cf), "un aviso viejo no sobrevive a la siguiente conciliación");
});
t("el aviso no señala un gasto que ya está ligado a su propia factura", () => {
  S.state.weeks = [{ id:"1", gastos:[
    { id:"ana", factura:"292", importe:39269, fecha:"2026-09-29", proveedor:"ANA KAREM HUERTA DÍAZ" } ]}];
  const r = S.conciliarSAT([_cfdiSat(_U1, "", "292", "CONSTRUCTORA DEL NORTE SA DE CV", 266800, "2026-09-20"),
                            _cfdiSat(_U2, "", "292", "ANA KAREM HUERTA DIAZ", 39269)], "", "", "");
  assert.equal(r.faltantes.length, 1);
  assert.ok(!r.faltantes[0]._casiGasto, "el gasto de Ana ya es de su factura: no es pista de la de otro");
});
t("la fila del faltante enseña el aviso y deja abrir ese gasto", () => {
  const i = html.indexOf('getElementById("satFaltantesBody").innerHTML');
  const fila = html.slice(i, html.indexOf(".join(\"\")", i));
  assert.ok(/\$\{c\._casiGasto\?`<div[^`]*corrige el proveedor/.test(fila), "sin el aviso, «Capturar» invita a duplicar");
  assert.ok(/verEnGastos\('\$\{escAttrJs\(c\._casiGasto\.id\)\}'\)/.test(fila));
});

t("la conciliación también junta folios equivalentes, no solo idénticos", () => {
  S.state.weeks = [{ id: "1", gastos: [
    { id: "1", factura: "PBAL-31598", importe: 1000, fecha: "2026-07-06", proveedor: "POLLO BAL" },
    { id: "2", factura: "31598",      importe: 2500, fecha: "2026-07-06", proveedor: "POLLO BAL" },
  ]}];
  const r = S.conciliarSAT([
    { uuid: "99999999-2222-3333-4444-555555555555", folio: "99999999-2222-3333-4444-555555555555",
      serie: "PBAL", folioComp: "31598", proveedor: "POLLO BAL",
      fecha: "2026-07-06", total: 3500, tipo: "I" },
  ], "", "", "");
  assert.equal(r.diferencias.length, 0, "1000 + 2500 = 3500, el total del CFDI");
  assert.equal(r.conciliadas.length, 1);
});
t("si de verdad falta dinero, la conciliación lo sigue diciendo", () => {
  S.state.weeks = [{ id: "1", gastos: [
    { id: "1", factura: "PBAL-31598", importe: 1000, fecha: "2026-07-06", proveedor: "POLLO BAL" },
  ]}];
  const r = S.conciliarSAT([
    { uuid: "99999999-2222-3333-4444-555555555555", folio: "99999999-2222-3333-4444-555555555555",
      serie: "PBAL", folioComp: "31598", proveedor: "POLLO BAL",
      fecha: "2026-07-06", total: 3500, tipo: "I" },
  ], "", "", "");
  assert.equal(r.diferencias.length, 1, "juntar renglones no debe tapar un faltante real");
  close(r.diferencias[0].capturado, 1000);
  close(r.diferencias[0].diferencia, 2500);
});

console.log("\n== ingresos excluidos: se marcan, no se borran ==");
// Los seis globales de julio son cierres acumulados tecleados a mano junto a los cortes
// individuales que YA los contienen. Verificado contra el JSON real, al centavo:
//   63,175 = cortes 18..21 jul   |   72,792 = cortes 22..24 jul
//   74,379 = RCE-2026-00081 (1,915) + cortes 25..28 jul  <- fechado el 14 jul por error
// El corte RCE-2026-00081 termina contado TRES veces: solo, y dentro de dos resumenes.
t("un corte marcado no contable deja de sumar pero sigue guardado", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", retiros:[], gastos:[], cortes:[
    { id:"c1", fecha:"2026-07-18", monto:15535, _folioCorte:"RCE-1" },
    { id:"g1", fecha:"2026-07-22", monto:63175, _noContable:{ motivo:"Cierre acumulado", por:"Paco", ts:"2026-08-24T00:00:00Z" } },
  ]}]};
  close(S.todosLosCortes().reduce((t,c)=>t+c.monto,0), 15535, 0.01);
  assert.equal(S.todosLosCortes().length, 1, "el excluido no aparece en los contables");
  assert.equal(S.todosLosCortesNoContables().length, 1, "pero sigue ahi, entero");
  close(S.todosLosCortesNoContables()[0].monto, 63175, 0.01);
  assert.equal(S.state.weeks[0].cortes.length, 2, "no se borro ningun movimiento");
});
t("esCorteContable distingue, y no truena con basura", () => {
  assert.equal(S.esCorteContable({ monto:1 }), true);
  assert.equal(S.esCorteContable({ monto:1, _noContable:{ motivo:"x" } }), false);
  assert.equal(S.esCorteContable(null), true, "un nulo no es un excluido; no se inventa nada");
});
t("los cuatro dictaminados suman 256,800 y el ingreso queda en 430,054", () => {
  const F = JSON.parse(fs.readFileSync(path.join(__dirname, "fixture_cortes_v3.json"), "utf8"));
  const ef = c => (parseFloat(c.boletos25)||0)+(parseFloat(c.contratistas)||0)+(parseFloat(c.otrosIngresos)||0);
  const globales = [["2026-07-14",74379],["2026-07-24",72792],["2026-07-22",63175],["2026-07-18",46454]];
  S.state = { budget:{}, weeks:[{ id:"w1", retiros:[], gastos:[], cortes: [
    ...F.cortes.map((c,i)=>({ id:"i"+i, fecha:c.fecha, monto:ef(c), _folioCorte:c.folio })),
    ...globales.map(([f,m],i)=>({ id:"g"+i, fecha:f, monto:m })),
  ]}]};
  close(S.todosLosCortes().reduce((t,c)=>t+c.monto,0), 430054 + 256800, 0.01);
  // Se excluyen los cuatro
  S.state.weeks[0].cortes.forEach(c=>{ if(String(c.id).startsWith("g")) c._noContable = { motivo:"Cierre acumulado" }; });
  close(S.todosLosCortes().reduce((t,c)=>t+c.monto,0), 430054, 0.01);
  close(S.todosLosCortesNoContables().reduce((t,c)=>t+c.monto,0), 256800, 0.01);
  assert.equal(S.todosLosCortes().length, 133, "quedan los 133 folios unicos");
});
t("un corte importado nunca se excluye solo", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", retiros:[], gastos:[], cortes:[
    { id:"c1", fecha:"2026-07-18", monto:15535, _folioCorte:"RCE-1" },
  ]}]};
  assert.deepEqual(S.todosLosCortesNoContables(), [], "excluir es siempre una decision humana");
});

console.log("\n== importacion atomica: se arma primero, se escribe despues ==");
// Antes se empujaba de uno en uno sobre week.cortes/gastos/retiros. Si algo tronaba a media
// vuelta quedaba una importacion a medias, sin forma de saber donde se corto ni de deshacerla.
const _previosVacios = () => ({ cortes:[], gastos:[], retiros:[], ignorados:[] });
const _impBase = (egresos, cortesNuevos) => ({
  obj:{ periodo:{ ini:"2026-07-11", fin:"2026-08-02" }, saldoInicial:0 },
  cortesNuevos: cortesNuevos || [], egresos: egresos || [],
});

t("no muta lo que recibe: devuelve listas nuevas", () => {
  const previos = { cortes:[{id:"viejo"}], gastos:[], retiros:[], ignorados:[] };
  const r = S.construirImportacionCortes(
    _impBase([], [{ folio:"RCE-1", fecha:"2026-07-11", boletos25:100, contratistas:0, otrosIngresos:0, terminal:0 }]),
    previos, "Diana", 1000);
  assert.equal(previos.cortes.length, 1, "la lista original NO se toca");
  assert.equal(r.cortes.length, 2, "la nueva trae lo viejo mas lo importado");
  assert.equal(r.cortes[0].id, "viejo", "lo previo va primero y sobrevive");
});

t("clasifica cada egreso a su destino y cuenta bien", () => {
  const r = S.construirImportacionCortes(_impBase([
    { folio:"EGR-a", fecha:"2026-07-22", concepto:"COMPRA", monto:100, _clase:"gasto",   _cat:"Otro" },
    { folio:"EGR-b", fecha:"2026-07-22", concepto:"RETIRO", monto:200, _clase:"retiro" },
    { folio:"EGR-c", fecha:"2026-07-22", concepto:"YA ESTA",monto:300, _clase:"ignorar" },
  ]), _previosVacios(), "Diana", 1000);
  assert.equal(r.nG, 1); assert.equal(r.nR, 1); assert.equal(r.nI, 1);
  assert.equal(r.gastos[0]._folioEgreso, "EGR-a");
  assert.equal(r.retiros[0]._folioEgreso, "EGR-b");
  close(r.ignorados[0].monto, 300, 0.01);
  assert.equal(r.ignorados[0].por, "Diana", "queda quien lo excluyo");
});

t("un excluido que ya estaba no se duplica", () => {
  const r = S.construirImportacionCortes(
    _impBase([{ folio:"EGR-c", fecha:"2026-07-22", concepto:"X", monto:300, _clase:"ignorar" }]),
    { cortes:[], gastos:[], retiros:[], ignorados:["EGR-c"] }, "Diana", 1000);
  assert.equal(r.ignorados.length, 1, "sigue habiendo uno solo");
  assert.equal(r.nI, 0, "y no se cuenta como excluido nuevo");
});

t("un egreso sin folio se salta en vez de crear basura", () => {
  const r = S.construirImportacionCortes(
    _impBase([{ folio:"", fecha:"2026-07-22", concepto:"X", monto:300, _clase:"gasto", _cat:"Otro" }]),
    _previosVacios(), "Diana", 1000);
  assert.equal(r.nG, 0);
  assert.equal(r.gastos.length, 0);
});

t("los ids no chocan entre cortes, gastos y retiros", () => {
  const r = S.construirImportacionCortes(_impBase(
    [{ folio:"EGR-a", fecha:"2026-07-22", concepto:"A", monto:1, _clase:"gasto", _cat:"Otro" },
     { folio:"EGR-b", fecha:"2026-07-22", concepto:"B", monto:2, _clase:"retiro" }],
    [{ folio:"RCE-1", fecha:"2026-07-11", boletos25:1, contratistas:0, otrosIngresos:0, terminal:0 }]),
    _previosVacios(), "Diana", 1000);
  const ids = [...r.cortes, ...r.gastos, ...r.retiros].map(x=>x.id);
  assert.equal(new Set(ids).size, ids.length, "ids repetidos romperian el borrado y la fusion");
});

t("el saldo inicial se devuelve como dato, no se escribe", () => {
  const d = _impBase([]); d.obj.saldoInicial = -1500;   // un periodo puede abrir en rojo
  const r = S.construirImportacionCortes(d, _previosVacios(), "Diana", 1000);
  assert.equal(r.saldo.fecha, "2026-07-11");
  close(r.saldo.entrada.valor, -1500);
});
t("sin saldoInicial numerico no se inventa uno", () => {
  const d = _impBase([]); d.obj.saldoInicial = null;
  assert.equal(S.construirImportacionCortes(d, _previosVacios(), "Diana", 1000).saldo, null);
});

// LA prueba que importa: si truena, no debe quedar nada a medias.
t("si truena a media vuelta, NO deja una importacion parcial", () => {
  const previos = { cortes:[], gastos:[{ id:"g0", importe:99 }], retiros:[], ignorados:[] };
  const real = S.canonizarCategoria;
  let vueltas = 0;
  S.canonizarCategoria = (c) => { if(++vueltas === 3) throw new Error("categoria imposible"); return real(c); };
  try{
    const egresos = [1,2,3,4,5].map(i => (
      { folio:"EGR-"+i, fecha:"2026-07-22", concepto:"C"+i, monto:i*10, _clase:"gasto", _cat:"Otro" }));
    assert.throws(() => S.construirImportacionCortes(_impBase(egresos), previos, "Diana", 1000),
      /categoria imposible/);
    // Lo que el llamador ve: sus listas intactas. Los dos gastos que alcanzaron a construirse
    // vivian en el arreglo local, que se descarta con la excepcion.
    assert.equal(previos.gastos.length, 1, "no se colo ningun gasto a medias");
    assert.equal(previos.gastos[0].id, "g0");
    assert.equal(previos.cortes.length, 0);
    assert.equal(previos.ignorados.length, 0);
  } finally { S.canonizarCategoria = real; }
});

// ── Vincular una factura existente como pago de caja ────────────────────────
// El agujero: "ignorar" no crea gasto ni retiro Y no toca la factura que ya estaba. Si esa
// factura estaba como credito o transferencia, la salida de efectivo del concentrado no llegaba
// nunca a Caja —que solo suma esGastoEfectivo()— y el saldo quedaba inflado por esa cantidad, sin
// que nada en pantalla lo explicara. Vincular registra el hecho real: la factura no se duplica, y
// el efectivo que salio si cuenta.
const _egVinc = (folio, gastoDup, monto, fecha) => ({
  folio, fecha: fecha || "2026-08-20", concepto:"COMPRA SAMS", comprobante:"ICAJ-1",
  monto, _clase:"vincular_efectivo", _dup:{ gasto: gastoDup, reason:"Mismo No. de factura" },
});

t("vincular NO crea un gasto nuevo: devuelve un parche para el que ya existe", () => {
  const existente = { id:"g1", proveedor:"COMPRA SAMS", importe:3184, fecha:"2026-08-20", formaPago:"credito" };
  const r = S.construirImportacionCortes(
    _impBase([_egVinc("EGR-2026-00024", existente, 3184)]),
    { cortes:[], gastos:[existente], retiros:[], ignorados:[] }, "Diana", 1000);
  assert.equal(r.nG, 0, "no se crea un gasto: seria contar la factura dos veces");
  assert.equal(r.nV, 1);
  assert.equal(r.gastos.length, 1, "sigue habiendo una sola factura");
  assert.equal(r.vinculos.length, 1);
  const c = r.vinculos[0].cambios;
  assert.equal(r.vinculos[0].id, "g1");
  assert.equal(c.formaPagoFinal, "caja_cortes", "por fin cuenta como salida de efectivo");
  assert.equal(c.formaPagoAnterior, "credito", "queda de que forma de pago venia");
  assert.equal(c._folioEgreso, "EGR-2026-00024");
  close(c.montoCaja, 3184, 0.01);
});

t("vincular NO sobrescribe el importe fiscal de la factura", () => {
  // El ticket del SAMS del 6 de agosto salio de caja por 5,124.00 y la factura dice 5,073.99.
  // Las dos cifras son correctas. Pisar el importe para cuadrar la caja seria falsear el
  // comprobante ante el SAT; por eso el parche toca montoCaja y NO toca importe.
  const existente = { id:"g1", proveedor:"COMPRA SAMS", importe:5073.99, fecha:"2026-08-06" };
  const r = S.construirImportacionCortes(
    _impBase([_egVinc("EGR-9", existente, 5124, "2026-08-06")]),
    { cortes:[], gastos:[existente], retiros:[], ignorados:[] }, "Diana", 1000);
  const c = r.vinculos[0].cambios;
  assert.ok(!("importe" in c), "el importe fiscal no se toca NUNCA");
  close(c.montoCaja, 5124, 0.01);
  close(existente.importe, 5073.99, 0.01, "ni siquiera de rebote sobre el objeto original");
});

t("la factura a vincular puede estar en OTRA semana", () => {
  // Es el caso normal, no el raro: la factura entro por Gmail o por el SAT semanas antes, y las
  // semanas de esta app son bolsas de captura, no rangos de fecha. Buscarla solo en la semana que
  // se esta importando haria tronar casi todos los vinculos.
  const enOtraSemana = { id:"gX", proveedor:"COMPRA SAMS", importe:4801, fecha:"2026-08-25" };
  const r = S.construirImportacionCortes(
    _impBase([_egVinc("EGR-2026-00030", enOtraSemana, 4801, "2026-08-25")]),
    { cortes:[], gastos:[], retiros:[], ignorados:[], gastosTodos:[enOtraSemana] }, "Diana", 1000);
  assert.equal(r.nV, 1);
  assert.equal(r.vinculos[0].id, "gX");
  assert.equal(r.gastos.length, 0, "no se agrega nada a la semana activa");
});

t("si la factura a vincular no aparece, NO se importa nada", () => {
  assert.throws(() => S.construirImportacionCortes(
    _impBase([_egVinc("EGR-1", { id:"fantasma", importe:100 }, 100)]),
    _previosVacios(), "Diana", 1000), /No encontr./);
});

t("una factura no se puede vincular a dos folios distintos", () => {
  // Seria decir que la misma factura se pago dos veces desde la caja.
  const ya = { id:"g1", proveedor:"X", importe:100, fecha:"2026-08-20", _folioEgreso:"EGR-VIEJO" };
  assert.throws(() => S.construirImportacionCortes(
    _impBase([_egVinc("EGR-NUEVO", ya, 100)]),
    { cortes:[], gastos:[ya], retiros:[], ignorados:[] }, "Diana", 1000), /EGR-VIEJO/);
});

t("dos egresos del mismo archivo no pueden vincularse a la misma factura", () => {
  const g = { id:"g1", proveedor:"X", importe:100, fecha:"2026-08-20" };
  assert.throws(() => S.construirImportacionCortes(
    _impBase([_egVinc("EGR-1", g, 100), _egVinc("EGR-2", g, 100)]),
    { cortes:[], gastos:[g], retiros:[], ignorados:[] }, "Diana", 1000), /misma factura/);
});

t("los gastos se CLONAN: vincular no escribe en el estado antes de confirmar", () => {
  // [...gastos] copia el arreglo pero comparte los objetos. En el momento en que la funcion
  // modifica uno estaria escribiendo en week.gastos sin que nadie haya confirmado nada, y un
  // error a media vuelta dejaria media importacion aplicada.
  const original = { id:"g1", proveedor:"X", importe:100, fecha:"2026-08-20", formaPago:"credito" };
  const r = S.construirImportacionCortes(
    _impBase([{ folio:"EGR-a", fecha:"2026-08-20", concepto:"NUEVO", monto:5, _clase:"gasto", _cat:"Otro" }]),
    { cortes:[], gastos:[original], retiros:[], ignorados:[] }, "Diana", 1000);
  assert.notStrictEqual(r.gastos[0], original, "el objeto devuelto NO puede ser el mismo de la semana");
  r.gastos[0].formaPago = "efectivo";
  assert.equal(original.formaPago, "credito", "tocar la copia no puede alterar el estado real");
});

t("reclasificar un folio excluido lo SACA de la lista de excluidos", () => {
  // Si no, el mismo movimiento sale contado como gasto real Y listado como egreso excluido: el
  // reporte se contradice a si mismo y nadie sabe cual de los dos creer.
  const previos = { cortes:[], gastos:[], retiros:[],
    ignorados:[{ folio:"EGR-c", monto:300, concepto:"X", ts:"2026-08-01" }] };
  const r = S.construirImportacionCortes(
    _impBase([{ folio:"EGR-c", fecha:"2026-08-20", concepto:"X", monto:300, _clase:"gasto", _cat:"Otro" }]),
    previos, "Diana", 1000);
  assert.equal(r.nG, 1);
  assert.equal(r.ignorados.length, 0, "ya no es un excluido: ahora es un gasto de verdad");
});

t("vincular un folio que estaba excluido tambien lo saca de la lista", () => {
  const g = { id:"g1", proveedor:"X", importe:100, fecha:"2026-08-20" };
  const previos = { cortes:[], gastos:[g], retiros:[], ignorados:["EGR-1"] };
  const r = S.construirImportacionCortes(_impBase([_egVinc("EGR-1", g, 100)]), previos, "Diana", 1000);
  assert.equal(r.nV, 1);
  assert.equal(r.ignorados.length, 0);
});

// ── Cobertura: saber que FALTA un periodo, no solo que no cuadra ────────────
// El caso que lo motiva: agosto 2026. Estaban los cortes del 3 al 9 y los del 19 al 25, faltaban
// nueve dias por $150,164.00, y el reporte no dijo nada — cuadraba consigo mismo porque nunca
// supo que ese tramo debia existir. La deduplicacion es por folio: un folio que jamas llego no se
// puede detectar por su ausencia.
console.log("\n== 'diferencia de monto' que en realidad es la misma factura dos veces ==");
// Siete renglones en pantalla con el Monto CICSA EXACTAMENTE al doble del Total SAT. No es que
// el proveedor haya facturado otra cosa: es una factura dividida cuyo padre y cuyas categorias
// sueltas siguen guardados los dos. Como la tabla no ensenaba el folio, se leia como un problema
// del comprobante —que esta bien— en vez de uno de la captura.
const _dif = (total, gastos, cfdiExtra) => ({
  cfdi:{ total, fecha:"2026-07-06", proveedor:"ONUS COMERCIAL",
         uuid:"UUID-1", folio:"UUID-1", serie:"", folioComp:"F-1", ...(cfdiExtra||{}) },
  gastos, capturado: Math.round(gastos.reduce((s,g)=>s+g.importe,0)*100)/100,
});

t("EL caso: padre Dividida + sus categorias sueltas dan el doble exacto", () => {
  const d = _dif(34034.36, [
    { id:"p", proveedor:"ONUS COMERCIAL", factura:"A-1201", fecha:"2026-07-06", importe:34034.36, categoria:"Dividida",
      _partidas:[{categoria:"Carnicos",importe:20000},{categoria:"Abarrotes",importe:14034.36}] },
    { id:"h1", proveedor:"ONUS COMERCIAL", factura:"A-1201", fecha:"2026-07-06", importe:20000, categoria:"Carnicos" },
    { id:"h2", proveedor:"ONUS COMERCIAL", factura:"A-1201", fecha:"2026-07-06", importe:14034.36, categoria:"Abarrotes" },
  ], { folioComp:"A-1201" });
  const c = S.clasificarDiferenciaSAT(d);
  assert.equal(c.tipo, "duplicado", "no es una diferencia contra el SAT");
  assert.ok(/dividida/i.test(c.motivo), "y se dice por que");
  close(c.excedente, 34034.36, 0.01, "lo contado de mas es exactamente un comprobante");
  assert.equal(c.uniforme, true, "proveedor y folio identicos: se puede consolidar de un boton");
});

t("la misma factura capturada dos veces, sin division, tambien", () => {
  const d = _dif(2504, [
    { id:"a", proveedor:"NUEVA WAL MART DE MEXICO", factura:"WM-88", fecha:"2026-07-07", importe:2504, categoria:"Abarrotes" },
    { id:"b", proveedor:"NUEVA WAL MART DE MEXICO", factura:"WM-88", fecha:"2026-07-07", importe:2504, categoria:"Abarrotes" },
  ], { folioComp:"WM-88" });
  const c = S.clasificarDiferenciaSAT(d);
  assert.equal(c.tipo, "duplicado");
  assert.equal(c.exacto, true);
  assert.ok(/2 veces/.test(c.motivo));
});

t("si el FOLIO no coincide, sigue siendo una diferencia de verdad", () => {
  // Dos facturas distintas del mismo proveedor y dia existen. Sin folio igual no se puede
  // afirmar que sean la misma, y afirmarlo escondería una diferencia real.
  const c = S.clasificarDiferenciaSAT(_dif(1000, [
    { id:"a", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:1000 },
    { id:"b", proveedor:"X", factura:"F-2", fecha:"2026-07-06", importe:1000 },
  ]));
  assert.equal(c.tipo, "diferencia");
});
t("dos fechas distintas NO impiden reconocerlo: el folio ya identifica el documento", () => {
  // Al exigir tambien la fecha se escapaban justo los casos reales — la misma factura capturada
  // dos veces suele traer dos fechas (una tecleada mal, o la del ticket contra la del timbrado).
  // Con proveedor y folio no hacen falta mas senias: no existen dos facturas del mismo proveedor
  // con el mismo folio.
  const c = S.clasificarDiferenciaSAT(_dif(1000, [
    { id:"a", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:1000 },
    { id:"b", proveedor:"X", factura:"F-1", fecha:"2026-07-09", importe:1020 },
  ]));
  assert.equal(c.tipo, "duplicado");
  close(c.excedente, 1020, 0.01, "importes distintos entre las dos capturas, y aun asi es la misma");
});
t("con el folio IDENTICO, el nombre del proveedor ya no hace falta que empate", () => {
  // Es la otra forma en que se duplica: la misma factura capturada una vez con el nombre fiscal
  // ("NUEVA WAL-MART DE MEXICO") y otra con el del ticket ("COMPRA SAMS"). Exigir que los nombres
  // se parecieran dejaba fuera justo eso. El folio de una factura ya identifica el documento.
  const c = S.clasificarDiferenciaSAT(_dif(2456, [
    { id:"a", proveedor:"NUEVA WAL MART DE MEXICO", factura:"ICAJG468220", fecha:"2026-07-24", importe:2456 },
    { id:"b", proveedor:"COMPRA SAMS", factura:"ICAJG468220", fecha:"2026-07-25", importe:2476 },
  ], { folioComp:"ICAJG468220", proveedor:"NUEVA WAL MART DE MEXICO" }));
  assert.equal(c.tipo, "duplicado");
  close(c.excedente, 2476, 0.01);
});
t("pero si el folio solo coincide por TERMINACION, el proveedor sigue pesando", () => {
  // "7213" contra "POSM13847213" es una coincidencia debil: un folio corto puede casar de
  // casualidad entre proveedores distintos, y ahi si hay que pedir mas senias.
  const c = S.clasificarDiferenciaSAT(_dif(1000, [
    { id:"a", proveedor:"OFFICE DEPOT DE MEXICO", factura:"POSM13847213", fecha:"2026-07-15", importe:1000 },
    { id:"b", proveedor:"UN PROVEEDOR SIN RELACION", factura:"7213", fecha:"2026-07-15", importe:1000 },
  ], { folioComp:"POSM13847213", proveedor:"OFFICE DEPOT DE MEXICO" }));
  assert.equal(c.tipo, "diferencia");
  assert.ok(/terminaci/i.test(c.motivo), "y se dice por que no se agrupo");
});
t("un renglon sin folio nunca se agrupa como duplicado", () => {
  // Sin folio no hay con que afirmar que sean la misma factura.
  const c = S.clasificarDiferenciaSAT(_dif(1000, [
    { id:"a", proveedor:"X", factura:"", fecha:"2026-07-06", importe:1000 },
    { id:"b", proveedor:"X", factura:"", fecha:"2026-07-06", importe:1000 },
  ]));
  assert.equal(c.tipo, "diferencia");
});

t("un SOLO gasto con importe distinto es una diferencia real, no un duplicado", () => {
  // Es un dedo en el monto: hay que ir al comprobante.
  const c = S.clasificarDiferenciaSAT(_dif(1000, [
    { id:"a", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:1500 },
  ]));
  assert.equal(c.tipo, "diferencia");
});

t("capturado POR DEBAJO del comprobante NO es contado de mas: falta un pedazo", () => {
  // Ahi el reporte esta corto, no inflado, y esconderlo dejaria dinero sin capturar.
  const c = S.clasificarDiferenciaSAT(_dif(10000, [
    { id:"a", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:4000, categoria:"Carnicos" },
    { id:"b", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:3000, categoria:"Abarrotes" },
  ]));
  assert.equal(c.tipo, "diferencia");
});

t("folio equivalente pero tecleado distinto: es duplicado, pero NO consolidable de un boton", () => {
  // consolidarFacturaDividida() fusiona por proveedor y folio EXACTOS; con folios equivalentes
  // no encontraria el grupo y diria "ya no hay duplicados". Ofrecer el boton seria mentir.
  const c = S.clasificarDiferenciaSAT(_dif(5000, [
    { id:"a", proveedor:"POLLO BAL", factura:"PBAL31598", fecha:"2026-07-06", importe:5000 },
    { id:"b", proveedor:"POLLO BAL", factura:"31598", fecha:"2026-07-06", importe:5000 },
  ], { folioComp:"PBAL31598", proveedor:"POLLO BAL" }));
  assert.equal(c.tipo, "duplicado");
  assert.equal(c.uniforme, false);
});

t("un registro con el UUID en el campo Factura sigue siendo la misma factura", () => {
  // Es el caso de cuatro de los siete renglones reportados: capturar desde la conciliacion metia
  // el UUID en "Factura", asi que el registro del folio y el del UUID no se parecian en nada
  // aunque fueran el mismo comprobante, y el grupo se leia como diferencia de monto.
  const c = S.clasificarDiferenciaSAT(_dif(2504, [
    { id:"a", proveedor:"NUEVA WAL MART", factura:"IBAGY272188", fecha:"2026-07-07", importe:2504 },
    { id:"b", proveedor:"NUEVA WAL MART", factura:"859B4C9E-3598-4ABC-A0C5-84E40EF675DA", fecha:"2026-07-07", importe:2504 },
  ], { uuid:"859B4C9E-3598-4ABC-A0C5-84E40EF675DA", folio:"859B4C9E-3598-4ABC-A0C5-84E40EF675DA", folioComp:"IBAGY272188" }));
  assert.equal(c.tipo, "duplicado");
  assert.equal(c.uniforme, false, "los folios se tecleron distinto: consolidar de un boton no funcionaria");
});

t("un registro ligado por cfdiUuid cuenta aunque no tenga folio", () => {
  const c = S.clasificarDiferenciaSAT(_dif(1000, [
    { id:"a", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:1000 },
    { id:"b", proveedor:"X", factura:"", cfdiUuid:"UUID-1", fecha:"2026-07-06", importe:1000 },
  ]));
  assert.equal(c.tipo, "duplicado");
});

t("cuando NO se agrupa, se dice por que", () => {
  // Tres renglones con el folio identico en pantalla seguian saliendo como diferencia de monto y
  // no habia forma de saber que los separaba sin abrir los datos a mano. Ahora el motivo viaja
  // con el resultado y se imprime en la tabla.
  const sinFolio = S.clasificarDiferenciaSAT(_dif(2456, [
    { id:"a", proveedor:"NUEVA WAL MART", factura:"ICAJG468220", fecha:"2026-07-24", importe:2456 },
    { id:"b", proveedor:"NUEVA WAL MART", factura:"", fecha:"2026-07-24", importe:2476 },
  ], { folioComp:"ICAJG468220" }));
  assert.equal(sinFolio.tipo, "diferencia");
  assert.ok(/no trae folio ni UUID/.test(sinFolio.motivo));
  assert.equal(sinFolio.nGastos, 2);

  const otroFolio = S.clasificarDiferenciaSAT(_dif(1000, [
    { id:"a", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:1000 },
    { id:"b", proveedor:"X", factura:"NADA-QUE-VER", fecha:"2026-07-06", importe:1000 },
  ]));
  assert.ok(/no corresponde al del comprobante/.test(otroFolio.motivo));
});

t("varios registros del mismo comprobante que suman DE MENOS: falta capturar una parte", () => {
  const c = S.clasificarDiferenciaSAT(_dif(10000, [
    { id:"a", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:4000, categoria:"Carnicos" },
    { id:"b", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:3000, categoria:"Abarrotes" },
  ]));
  assert.equal(c.tipo, "diferencia");
  assert.ok(/falta capturar una parte/.test(c.motivo), "no es contado de mas: es contado de menos");
});

t("un grupo pegado solo por el MONTO no se declara duplicado", () => {
  // conciliarSAT tambien empareja por importe y fecha cercana. Dos compras distintas del mismo
  // dia por el mismo monto existen; llamarlas "la misma factura" seria inventar.
  const c = S.clasificarDiferenciaSAT(_dif(1000, [
    { id:"a", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:1000 },
    { id:"b", proveedor:"X", factura:"OTRA-999", fecha:"2026-07-06", importe:1000 },
  ]));
  assert.equal(c.tipo, "diferencia");
});

t("si el CFDI no trae folio legible, no se puede afirmar nada", () => {
  // Solo con UUID y sin cfdiUuid en los gastos no hay con que ligarlos.
  const c = S.clasificarDiferenciaSAT(_dif(1000, [
    { id:"a", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:1000 },
    { id:"b", proveedor:"X", factura:"F-1", fecha:"2026-07-06", importe:1000 },
  ], { folioComp:"", folio:"8148F7B7-2BAF-4EF9-960C-83A293EEA460", uuid:"8148F7B7-2BAF-4EF9-960C-83A293EEA460" }));
  assert.equal(c.tipo, "diferencia");
});

console.log("\n== capturar desde la conciliacion: el folio de la FACTURA, no el UUID ==");
t("folioCapturableCfdi devuelve serie+folio, no el UUID", () => {
  assert.equal(S.folioCapturableCfdi({ serie:"A", folioComp:"1201", uuid:"U", folio:"U" }), "A1201");
  assert.equal(S.folioCapturableCfdi({ serie:"", folioComp:"ICAJG468220" }), "ICAJG468220");
});
t("si SOLO hay UUID, el campo queda vacio", () => {
  // Mejor en blanco que con un identificador que nadie lee en el papel y que ademas rompe el
  // cruce con los demas registros del mismo comprobante.
  assert.equal(S.folioCapturableCfdi({ folio:"8148F7B7-2BAF-4EF9-960C-83A293EEA460" }), "");
  assert.equal(S.folioCapturableCfdi({}), "");
  assert.equal(S.folioCapturableCfdi(null), "");
});
t("un folio no-UUID en el campo folio si se usa", () => {
  assert.equal(S.folioCapturableCfdi({ folio:"POSM13847213" }), "POSM13847213");
});
t("el boton Capturar de la conciliacion ya no manda el UUID", () => {
  // Guardia sobre el codigo fuente: el bug no estaba en una funcion, estaba en el cableado.
  // El onclick lleva comillas dobles adentro (dentro de las plantillas), asi que no se puede
  // recortar con [^"]*: se toma un tramo fijo desde la llamada.
  const i = script.indexOf("onclick=\"preLlenarCaptura(");
  assert.ok(i > -1, "no encontre el boton Capturar");
  const m = script.slice(i, i + 260);
  assert.ok(m.includes("folioCapturableCfdi"), "tiene que pasar el folio de la factura");
  assert.ok(!m.includes("escAttrJs(c.folio||\"\")"), "c.folio es el UUID: no puede ir al campo Factura");
});

t("conciliarSAT los saca de diferencias y los pone en duplicados", () => {
  // La prueba de integracion: la tabla de "Diferencias de monto" deja de acusar al comprobante.
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"p",  proveedor:"ONUS COMERCIAL", factura:"A-1201", fecha:"2026-07-06", importe:34034.36, categoria:"Dividida",
      _partidas:[{categoria:"Carnicos",importe:34034.36}] },
    { id:"h1", proveedor:"ONUS COMERCIAL", factura:"A-1201", fecha:"2026-07-06", importe:34034.36, categoria:"Carnicos" },
  ]}]};
  const r = S.conciliarSAT([
    { uuid:"U-1", folio:"U-1", serie:"A-", folioComp:"1201", rfc:"AAA010101AAA",
      proveedor:"ONUS COMERCIAL", fecha:"2026-07-06", total:34034.36, receptorRfc:"XAXX010101000" }
  ], "2026-07-01", "2026-07-31", "XAXX010101000");
  assert.equal(r.diferencias.length, 0, "ya no acusa al comprobante");
  assert.equal(r.duplicados.length, 1, "lo reporta como lo que es: contado de mas");
  close(r.duplicados[0].clase.excedente, 34034.36, 0.01);
});

t("una diferencia de monto de verdad SIGUE saliendo en diferencias", () => {
  // El riesgo de esta reclasificacion es tragarse las diferencias reales. No se traga ninguna.
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"g1", proveedor:"ONUS COMERCIAL", factura:"A-1201", fecha:"2026-07-06", importe:20000, categoria:"Carnicos" },
  ]}]};
  const r = S.conciliarSAT([
    { uuid:"U-1", folio:"U-1", serie:"A-", folioComp:"1201", rfc:"AAA010101AAA",
      proveedor:"ONUS COMERCIAL", fecha:"2026-07-06", total:34034.36, receptorRfc:"XAXX010101000" }
  ], "2026-07-01", "2026-07-31", "XAXX010101000");
  assert.equal(r.duplicados.length, 0);
  assert.equal(r.diferencias.length, 1);
  close(r.diferencias[0].diferencia, 14034.36, 0.01);
});

console.log("\n== cobertura de periodos: el hueco que nadie avisaba ==");

const _M = (ini, fin, extra) => ({ ini, fin, emitido:(extra&&extra.emitido)||"", ...(extra||{}) });

t("_sumarDiaISO cruza fin de mes, fin de anio y bisiesto sin pasar por UTC", () => {
  assert.equal(S._sumarDiaISO("2026-08-31", 1), "2026-09-01");
  assert.equal(S._sumarDiaISO("2026-12-31", 1), "2027-01-01");
  assert.equal(S._sumarDiaISO("2028-02-28", 1), "2028-02-29", "2028 es bisiesto");
  assert.equal(S._sumarDiaISO("2026-08-01", -1), "2026-07-31");
  assert.equal(S._sumarDiaISO("no es fecha", 1), "");
});
t("_sumarDiaISO no usa toISOString: guardia sobre el codigo fuente", () => {
  // toISOString() convierte a UTC. Con la fecha anclada al mediodia local funciona en Mexico
  // (UTC-6), asi que una prueba de comportamiento aqui NO caza el error: solo se rompe en zonas
  // horarias adelantadas, donde devuelve el dia de al lado y la cobertura corre un dia. Un dia
  // corrido acusa un hueco falso, o peor, tapa uno real. Se vigila de forma textual.
  const m = script.match(/function _sumarDiaISO\(fecha, dias\)\{[\s\S]*?\n\}/);
  assert.ok(m, "no encontre _sumarDiaISO");
  assert.ok(!m[0].includes("toISOString"), "volvio a UTC: la cobertura se corre un dia");
  assert.ok(/getFullYear|fechaLocalStr/.test(m[0]), "tiene que armar la fecha con los getters locales");
});

t("EL caso: importar 3-9 y 19-25 delata el hueco del 10 al 18", () => {
  const c = S.coberturaDePeriodos("2026-08-03", "2026-08-25",
    [_M("2026-08-03","2026-08-09"), _M("2026-08-19","2026-08-25")]);
  assert.equal(c.cubierto, false);
  assert.equal(c.dias.length, 9, "nueve dias sin importar");
  assert.equal(c.tramos.length, 1, "consecutivos: un solo tramo, no nueve renglones");
  assert.equal(c.tramos[0].ini, "2026-08-10");
  assert.equal(c.tramos[0].fin, "2026-08-18");
});

t("al importar el tramo que faltaba, la cobertura queda completa", () => {
  const c = S.coberturaDePeriodos("2026-08-03", "2026-08-25",
    [_M("2026-08-03","2026-08-09"), _M("2026-08-10","2026-08-18"), _M("2026-08-19","2026-08-25")]);
  assert.equal(c.cubierto, true);
  assert.equal(c.dias.length, 0);
});

t("huecos separados salen como tramos separados", () => {
  const c = S.coberturaDePeriodos("2026-08-01", "2026-08-10",
    [_M("2026-08-03","2026-08-05"), _M("2026-08-08","2026-08-09")]);
  assert.deepEqual(c.tramos.map(t=>[t.ini,t.fin,t.dias]),
    [["2026-08-01","2026-08-02",2], ["2026-08-06","2026-08-07",2], ["2026-08-10","2026-08-10",1]]);
});

t("periodos traslapados no inventan huecos", () => {
  const c = S.coberturaDePeriodos("2026-08-01", "2026-08-20",
    [_M("2026-08-01","2026-08-12"), _M("2026-08-10","2026-08-20")]);
  assert.equal(c.cubierto, true);
});

t("un periodo mas amplio que lo consultado cubre de sobra", () => {
  const c = S.coberturaDePeriodos("2026-08-05", "2026-08-06", [_M("2026-07-01","2026-09-30")]);
  assert.equal(c.cubierto, true);
});

t("sin NINGUNA constancia no se acusa de un hueco: se dice que no hay con que comprobar", () => {
  // Quien ya venia usando la app importo sin dejar constancia. Reportar "faltan 30 dias" seria
  // mentir con la misma seguridad con la que antes se callaba.
  const c = S.coberturaDePeriodos("2026-08-03", "2026-08-25", []);
  assert.equal(c.sinRegistro, true);
  assert.equal(c.cubierto, false, "tampoco se declara cubierto: no se sabe");
  assert.equal(c.dias.length, 0, "y no se listan dias que nadie puede confirmar");
});

t("un rango absurdo no cuelga la pestania", () => {
  const c = S.coberturaDePeriodos("1990-01-01", "2090-01-01", [_M("2026-08-01","2026-08-02")]);
  // El const se declara DENTRO del contexto del vm, asi que es un binding lexico y no una
  // propiedad del sandbox: S._COBERTURA_MAX_DIAS seria undefined, y `n <= undefined` es false.
  const tope = vm.runInContext("_COBERTURA_MAX_DIAS", sandbox);
  assert.ok(tope > 0, "el tope tiene que existir de verdad, no llegar como undefined");
  assert.ok(c.dias.length <= tope);
});

t("los manifiestos con fechas invalidas se ignoran, no tumban el calculo", () => {
  const c = S.coberturaDePeriodos("2026-08-01", "2026-08-02", [null, {}, _M("","2026-08-02"), _M("2026-08-01","2026-08-02")]);
  assert.equal(c.cubierto, true);
  assert.equal(c.nManifiestos, 1);
});

console.log("\n== bitacora de importaciones: idempotente y compartida ==");
t("el manifiesto guarda los totales que DECLARA el archivo", () => {
  const m = S.manifiestoDeImportacion({ periodo:{ini:"2026-08-19",fin:"2026-08-25"}, emitido:"2026-08-26",
    version:3, saldoInicial:-24.37, cortes:[1,2], egresos:[1], totales:{ efectivo:119425.5, efectivoAEntregar:12284.22 } }, "Diana", "T1");
  assert.equal(m.ini, "2026-08-19"); assert.equal(m.cortes, 2); assert.equal(m.egresos, 1);
  close(m.saldoInicial, -24.37, 0.01);
  close(m.totales.efectivoAEntregar, 12284.22, 0.01, "es el dato del archivo, para poder compararlo despues");
  assert.equal(m.importadoPor, "Diana");
});
t("reimportar EL MISMO archivo no agrega otro renglon", () => {
  const m = _M("2026-08-19","2026-08-25",{emitido:"2026-08-26"});
  const l1 = S.agregarManifiesto([], m);
  const l2 = S.agregarManifiesto(l1, { ...m });
  assert.equal(l1.length, 1); assert.equal(l2.length, 1);
});
t("volver a exportar el mismo periodo SI deja constancia aparte", () => {
  // Es otro archivo. La trazabilidad pide saber cual de los dos se uso.
  const l = S.agregarManifiesto(
    S.agregarManifiesto([], _M("2026-08-19","2026-08-25",{emitido:"2026-08-26"})),
    _M("2026-08-19","2026-08-25",{emitido:"2026-08-28"}));
  assert.equal(l.length, 2);
});
t("un manifiesto sin periodo no entra a la bitacora", () => {
  assert.equal(S.agregarManifiesto([], { ini:"", fin:"" }).length, 0);
});
t("los manifiestos se UNEN entre dispositivos y salen ordenados", () => {
  // Si una companiera importo un periodo desde su equipo y aqui no esta su constancia, la app
  // reportaria un hueco que no existe.
  const u = S._unirManifiestos([_M("2026-08-19","2026-08-25")], [_M("2026-08-03","2026-08-09"), _M("2026-08-19","2026-08-25")]);
  assert.equal(u.length, 2, "el repetido no se duplica");
  assert.equal(u[0].ini, "2026-08-03", "y quedan en orden de fecha");
});
t("mergeEstados conserva las constancias de los dos dispositivos", () => {
  const r = S.mergeEstados(
    { weeks:[], cortesImportaciones:[_M("2026-08-03","2026-08-09")] },
    { weeks:[], cortesImportaciones:[_M("2026-08-19","2026-08-25")] });
  assert.equal(r.cortesImportaciones.length, 2);
});

console.log("\n== lo que declaran los archivos vs. lo que tiene Egresos ==");
// Hasta aqui Egresos solo podia cuadrar consigo mismo, y cuadrar consigo mismo es lo que hace un
// sistema aunque le falte medio mes. Esta es la otra mitad de la conciliacion.
const _MT = (ini, fin, tot, extra) => ({ ini, fin, emitido:"", totales:tot||{}, ...(extra||{}) });

t("un solo archivo que cubre el periodo exacto SI es comparable", () => {
  const d = S.totalesDeclarados("2026-08-19", "2026-08-25",
    [_MT("2026-08-19","2026-08-25",{ efectivo:119425.5, egresos:107116.91, aportaciones:0 }, { saldoInicial:-24.37 })]);
  assert.equal(d.comparable, true);
  close(d.efectivo, 119425.5, 0.01);
  close(d.saldoInicial, -24.37, 0.01);
});

t("dos archivos pegados suman, y el saldo inicial es el del PRIMERO", () => {
  // Los saldos iniciales de en medio son arrastre interno: sumarlos contaria el mismo dinero dos
  // veces. Solo cuenta con cuanto abrio el tramo completo.
  const d = S.totalesDeclarados("2026-08-19", "2026-08-25", [
    _MT("2026-08-22","2026-08-25",{ efectivo:60000, egresos:50000 }, { saldoInicial:-696.28 }),
    _MT("2026-08-19","2026-08-21",{ efectivo:59425.5, egresos:57116.91 }, { saldoInicial:-24.37 }),
  ]);
  assert.equal(d.comparable, true);
  assert.equal(d.nArchivos, 2);
  close(d.efectivo, 119425.5, 0.01);
  close(d.saldoInicial, -24.37, 0.01, "el del 19, no el del 22");
});

t("con un hueco en medio NO es comparable", () => {
  // Comparar contra una suma parcial daria una diferencia que parece un descuadre y es un
  // artefacto del recorte. Una diferencia falsa erosiona la confianza en las verdaderas.
  const d = S.totalesDeclarados("2026-08-03", "2026-08-25", [
    _MT("2026-08-03","2026-08-09",{ efectivo:100 }),
    _MT("2026-08-19","2026-08-25",{ efectivo:200 }),
  ]);
  assert.equal(d.comparable, false);
});

t("si los archivos no empiezan o no terminan donde el periodo, tampoco", () => {
  assert.equal(S.totalesDeclarados("2026-08-01","2026-08-25",[_MT("2026-08-03","2026-08-25",{})]).comparable, false);
  assert.equal(S.totalesDeclarados("2026-08-03","2026-08-31",[_MT("2026-08-03","2026-08-25",{})]).comparable, false);
});

t("un archivo que se sale del periodo consultado ni se considera", () => {
  const d = S.totalesDeclarados("2026-08-03", "2026-08-09", [_MT("2026-07-01","2026-09-30",{ efectivo:999999 })]);
  assert.equal(d.comparable, false);
  assert.equal(d.nArchivos, 0);
});

t("sin archivos no se inventa una comparacion", () => {
  assert.equal(S.totalesDeclarados("2026-08-03","2026-08-09",[]).comparable, false);
  assert.equal(S.totalesDeclarados("", "", [_MT("2026-08-03","2026-08-09",{})]).comparable, false);
});

console.log("\n== el veredicto: CONCILIADO no se dice a la ligera ==");
// La pantalla y el PDF salen de esta misma funcion. Que pudieran decir cosas distintas del mismo
// periodo era el problema de fondo: se firma lo que dice el PDF y se decide con la pantalla.
const _CUB = { cubierto:true, sinRegistro:false, dias:[], tramos:[], nManifiestos:1 };

t("todo en orden: CONCILIADO", () => {
  const v = S.estadoConciliacionCaja({ cobertura:_CUB, rupturas:[], excluidos:[], diferencia:0 });
  assert.equal(v.estado, "CONCILIADO");
  assert.equal(v.conciliado, true);
  assert.equal(v.motivos.length, 0);
});

t("faltan dias: INCOMPLETO, y se dice cuales", () => {
  const v = S.estadoConciliacionCaja({
    cobertura:{ cubierto:false, sinRegistro:false, dias:["2026-08-10"], tramos:[{ini:"2026-08-10",fin:"2026-08-18",dias:9}] },
    rupturas:[], excluidos:[], diferencia:0 });
  assert.equal(v.estado, "INCOMPLETO");
  assert.ok(/2026-08-10 a 2026-08-18/.test(v.motivos[0].texto));
});

t("sin constancia de importaciones tampoco se declara conciliado", () => {
  const v = S.estadoConciliacionCaja({ cobertura:{ sinRegistro:true }, rupturas:[], excluidos:[], diferencia:0 });
  assert.equal(v.estado, "INCOMPLETO");
});

t("una exclusion sin resolver impide el verde", () => {
  // "Ignorar" no puede significar que el dinero desaparece. Mientras haya un egreso excluido sin
  // vincular ni corregir en el origen, el periodo no esta conciliado.
  const v = S.estadoConciliacionCaja({ cobertura:_CUB, rupturas:[],
    excluidos:[{ folio:"EGR-1", monto:3184 }], diferencia:0 });
  assert.equal(v.estado, "CON DIFERENCIAS");
  assert.ok(/3184/.test(v.motivos[0].texto), "con su monto, no solo el conteo");
});

t("un centavo de diferencia basta para que NO este conciliado", () => {
  const v = S.estadoConciliacionCaja({ cobertura:_CUB, rupturas:[], excluidos:[], diferencia:0.01 });
  assert.equal(v.estado, "CON DIFERENCIAS");
});
t("medio centavo es redondeo y no rompe nada", () => {
  assert.equal(S.estadoConciliacionCaja({ cobertura:_CUB, rupturas:[], excluidos:[], diferencia:0.004 }).estado, "CONCILIADO");
});
t("sin diferencia calculable no se inventa un motivo", () => {
  // Cuando no hay con que comparar, la ausencia de comparacion no es un descuadre.
  assert.equal(S.estadoConciliacionCaja({ cobertura:_CUB, rupturas:[], excluidos:[], diferencia:null }).estado, "CONCILIADO");
});

t("la falta de cobertura pesa mas que las diferencias", () => {
  // Un periodo al que le faltan dias no es "un periodo con diferencias": es un periodo incompleto,
  // y ponerle la misma etiqueta invita a cerrarlo como si solo hubiera que ajustar unos pesos.
  const v = S.estadoConciliacionCaja({
    cobertura:{ cubierto:false, sinRegistro:false, dias:["2026-08-10"], tramos:[{ini:"2026-08-10",fin:"2026-08-10",dias:1}] },
    rupturas:[{}], excluidos:[{ folio:"x", monto:1 }], diferencia:500 });
  assert.equal(v.estado, "INCOMPLETO");
  assert.equal(v.motivos.length, 4, "pero se listan TODOS los motivos, no solo el peor");
});

console.log("\n== aportaciones: dinero que ENTRA a la caja ==");
t("las aportaciones suman al saldo del periodo", () => {
  // Antes solo se avisaba de ellas, y un aviso no suma: el saldo salia corto por esa cantidad.
  S.state = { budget:{}, weeks:[{ id:"w1", retiros:[], gastos:[],
    cortes:[{ id:"c1", fecha:"2026-08-06", monto:10000 }],
    aportaciones:[{ id:"a1", fecha:"2026-08-07", monto:2500, concepto:"Fondeo" }] }],
    cajaSaldoInicial:{ "2026-08-01": { valor:0 } } };
  const r = S.calcularSaldoCajaPeriodo("2026-08-01", "2026-08-31");
  close(r.totalAport, 2500, 0.01);
  close(r.saldo, 12500, 0.01);
});
t("una aportacion fuera del periodo no se cuela", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", retiros:[], gastos:[], cortes:[],
    aportaciones:[{ id:"a1", fecha:"2026-09-15", monto:2500 }] }],
    cajaSaldoInicial:{ "2026-08-01": { valor:0 } } };
  close(S.calcularSaldoCajaPeriodo("2026-08-01","2026-08-31").saldo, 0, 0.01);
});
t("las aportaciones anteriores al periodo entran al arrastre", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", retiros:[], gastos:[], cortes:[],
    aportaciones:[{ id:"a1", fecha:"2026-07-15", monto:800 }] }] };
  close(S.calcularSaldoAntesDe("2026-08-01").saldo, 800, 0.01);
});
t("importar aportaciones: entran con su folio y son idempotentes", () => {
  const d = _impBase([]);
  d.aportNuevas = [{ folio:"APO-1", fecha:"2026-07-20", monto:1500, concepto:"Reposicion de fondo" }];
  const r = S.construirImportacionCortes(d, _previosVacios(), "Diana", 1000);
  assert.equal(r.nA, 1);
  assert.equal(r.aportaciones[0]._folioAportacion, "APO-1");
  close(r.aportaciones[0].monto, 1500, 0.01);
});

console.log("\n== cadena de saldos entre archivos ==");
// Cada archivo cuadra consigo mismo. Una fuga ENTRE dos archivos no la ve ninguno de los dos.
t("lo que un periodo deja a entregar tiene que ser con lo que abre el siguiente", () => {
  const v = S.validarCadenaPeriodos(
    { totales:{ efectivoAEntregar:-696.28 } }, { saldoInicial:-696.28 });
  assert.equal(v.ok, true);
  close(v.diferencia, 0, 0.001);
});
t("una diferencia de un peso rompe la cadena", () => {
  const v = S.validarCadenaPeriodos({ totales:{ efectivoAEntregar:1000 } }, { saldoInicial:999 });
  assert.equal(v.ok, false);
  close(v.diferencia, -1, 0.001);
});
t("sin los saldos no se declara ok: se dice que faltan datos", () => {
  const v = S.validarCadenaPeriodos({ totales:{} }, { saldoInicial:100 });
  assert.equal(v.ok, false);
  assert.equal(v.sinDatos, true, "faltar datos no es lo mismo que estar mal");
});
t("rupturasDeCadena solo revisa archivos CONSECUTIVOS", () => {
  // Entre el 3-9 y el 19-25 hay un hueco: no se encadenan, y decir que "la cadena se rompe" ahi
  // taparia el problema real, que es la falta de cobertura.
  const r = S.rupturasDeCadena([
    _M("2026-08-03","2026-08-09",{ totales:{ efectivoAEntregar:5000 } }),
    _M("2026-08-19","2026-08-25",{ saldoInicial:-24.37 }),
  ]);
  assert.equal(r.length, 0);
});
t("dos archivos pegados con saldos que no empatan SI se reportan", () => {
  const r = S.rupturasDeCadena([
    _M("2026-08-19","2026-08-21",{ totales:{ efectivoAEntregar:-696.28 } }),
    _M("2026-08-22","2026-08-25",{ saldoInicial:1500 }),
  ]);
  assert.equal(r.length, 1);
  close(r[0].diferencia, 2196.28, 0.01);
  assert.equal(r[0].anterior.fin, "2026-08-21");
});
t("los archivos auditados encadenan al centavo", () => {
  // 19-21 cierra en -696.28 y 22-25 abre en -696.28.
  const r = S.rupturasDeCadena([
    _M("2026-08-22","2026-08-25",{ saldoInicial:-696.28 }),
    _M("2026-08-19","2026-08-21",{ totales:{ efectivoAEntregar:-696.28 } }),
  ]);
  assert.equal(r.length, 0, "y el orden en que se importaron no cambia el resultado");
});

console.log("\n== la bitacora se escribe con la importacion, no aparte ==");
t("importar deja constancia del periodo cubierto", () => {
  const d = _impBase([]);
  d.obj.emitido = "2026-08-03";
  const r = S.construirImportacionCortes(d, _previosVacios(), "Diana", 1000);
  assert.equal(r.importaciones.length, 1);
  assert.equal(r.importaciones[0].ini, "2026-07-11");
  assert.equal(r.importaciones[0].importadoPor, "Diana");
});
t("si la importacion truena, tampoco queda registrado que el periodo se cubrio", () => {
  // Seria el peor de los dos mundos: no entraron los movimientos y ademas la app cree que ese
  // tramo ya esta cubierto, asi que deja de reclamarlo.
  const previos = { cortes:[], gastos:[], retiros:[], ignorados:[], importaciones:[] };
  const real = S.canonizarCategoria;
  S.canonizarCategoria = () => { throw new Error("categoria imposible"); };
  try{
    assert.throws(() => S.construirImportacionCortes(
      _impBase([{ folio:"EGR-1", fecha:"2026-07-22", concepto:"X", monto:10, _clase:"gasto", _cat:"Otro" }]),
      previos, "Diana", 1000), /categoria imposible/);
    assert.equal(previos.importaciones.length, 0, "la bitacora del llamador queda intacta");
  } finally { S.canonizarCategoria = real; }
});

t("un gasto nuevo de caja nace con montoCaja igual al importe", () => {
  const r = S.construirImportacionCortes(
    _impBase([{ folio:"EGR-a", fecha:"2026-08-20", concepto:"COMPRA", monto:250.5, _clase:"gasto", _cat:"Otro" }]),
    _previosVacios(), "Diana", 1000);
  close(r.gastos[0].importe, 250.5, 0.01);
  close(r.gastos[0].montoCaja, 250.5, 0.01, "para el flujo de caja no hay que adivinar");
});

console.log("\n== el mismo registro guardado en dos semanas ==");
// allGastosAllWeeks() es state.weeks.flatMap(...) SIN deduplicar por id. La fusion entre
// dispositivos deduplica DENTRO de cada semana, pero nada impide que el mismo id acabe en dos.
// Cuando pasa, ese gasto cuenta doble en todo y es invisible: ninguna pantalla mostraba en que
// semana vive cada renglon, asi que se ven dos filas identicas y parecen dos capturas distintas.
t("el mismo id en dos semanas se detecta, con las dos semanas nombradas", () => {
  const g = { id:"g1", proveedor:"NUEVA WAL MART", factura:"ICAJG468220", fecha:"2026-07-24", importe:2456 };
  const r = S.gastosRepetidosPorId([{...g, _weekLabel:"20 al 26 jul"}, {...g, _weekLabel:"27 jul al 02 ago"}]);
  assert.equal(r.length, 1);
  assert.equal(r[0].veces, 2);
  close(r[0].deMas, 2456, 0.01, "una copia de mas cuenta una vez de mas");
  assert.deepEqual(r[0].semanas, ["20 al 26 jul", "27 jul al 02 ago"], "hay que decir DONDE estan");
});
t("tres copias sobran dos", () => {
  const g = { id:"g1", proveedor:"X", importe:100 };
  const r = S.gastosRepetidosPorId([g,g,g]);
  assert.equal(r[0].veces, 3);
  close(r[0].deMas, 200, 0.01);
});
t("dos gastos distintos con el mismo folio NO son esto", () => {
  // Eso es un duplicado de captura, que ya lo caza duplicadosSospechosos. Aqui solo entra el
  // MISMO registro: mismo id. Confundirlos mandaria a borrar una captura legitima.
  const r = S.gastosRepetidosPorId([
    { id:"a", factura:"F-1", importe:100 },
    { id:"b", factura:"F-1", importe:100 },
  ]);
  assert.deepEqual(r, []);
});
t("sin repetidos devuelve vacio, y no truena con basura", () => {
  assert.deepEqual(S.gastosRepetidosPorId([{id:"a"},{id:"b"}]), []);
  assert.deepEqual(S.gastosRepetidosPorId([null, undefined, {}]), []);
  assert.deepEqual(S.gastosRepetidosPorId([]), []);
  assert.deepEqual(S.gastosRepetidosPorId(null), []);
});
t("sale primero lo que mas dinero mete de mas", () => {
  const a = { id:"a", importe:100 }, b = { id:"b", importe:9000 };
  const r = S.gastosRepetidosPorId([a,a,b,b]);
  assert.equal(r[0].id, "b", "lo caro primero: es lo que mas mueve el saldo");
});
t("una semana sin nombre se dice, no se calla", () => {
  const g = { id:"g1", importe:10 };
  const r = S.gastosRepetidosPorId([g, {...g}]);
  assert.deepEqual(r[0].semanas, ["(sin nombre)", "(sin nombre)"]);
});

console.log("\n== un solo reporte: la forma en un lugar, el contenido en cada uno ==");
// Los dos exportadores a PDF eran dos funciones de ~4,750 caracteres que hacian casi lo mismo, y
// los dos Excel traian su propia hoja "Detalle" de los mismos gastos — con columnas distintas.
// Quien comparaba los dos archivos veia dos verdades del mismo mes.

t("la hoja de detalle sale en orden cronologico", () => {
  // Un detalle que salta en el tiempo no se puede seguir, y es lo que se entrega a contabilidad.
  const f = S.filasDetalleGastos([
    { fecha:"2026-08-20", proveedor:"C", importe:3 },
    { fecha:"2026-08-01", proveedor:"A", importe:1 },
    { fecha:"2026-08-10", proveedor:"B", importe:2 },
  ]);
  assert.deepEqual(f.map(x=>x[1]), ["A","B","C"]);
});
t("lleva TODAS las columnas: folio, forma de pago, importe y notas", () => {
  // El Excel del periodo no traia la forma de pago y el de Auditoria no traia las notas.
  const f = S.filasDetalleGastos([
    { fecha:"2026-08-01", proveedor:"POLLO BAL", categoria:"Carnicos", factura:"PBAL-1",
      formaPago:"transferencia", importe:1234.5, notas:"pedido especial" },
  ])[0];
  assert.equal(f.length, S.COLS_DETALLE_GASTOS.length, "una celda por columna declarada");
  assert.equal(f[3], "PBAL-1");
  assert.ok(/Transferencia/.test(f[4]), "la forma de pago va en el detalle");
  close(f[5], 1234.5, 0.01);
  assert.equal(f[6], "pedido especial");
});
t("un gasto sin folio ni notas no deja huecos que corran las columnas", () => {
  const f = S.filasDetalleGastos([{ fecha:"2026-08-01", proveedor:"X", importe:10 }])[0];
  assert.equal(f.length, S.COLS_DETALLE_GASTOS.length);
  assert.equal(f[3], "\u2014");
  assert.equal(f[6], "");
});
t("no truena con una lista vacia ni con basura", () => {
  assert.deepEqual(S.filasDetalleGastos([]), []);
  assert.deepEqual(S.filasDetalleGastos([null, undefined]), []);
  assert.deepEqual(S.filasDetalleGastos(null), []);
});
t("no muta la lista que recibe", () => {
  // Ordena una COPIA: ordenar la original le cambiaria el orden a la pantalla que la paso.
  const gs = [{ fecha:"2026-08-20", proveedor:"C", importe:3 }, { fecha:"2026-08-01", proveedor:"A", importe:1 }];
  S.filasDetalleGastos(gs);
  assert.equal(gs[0].proveedor, "C", "la lista original queda como estaba");
});

t("los dos PDF salen del mismo lienzo: ninguno dibuja su propia cabecera", () => {
  // Guardia sobre el codigo fuente. Un PDF no se puede ejecutar en las pruebas, pero el error a
  // evitar es textual: que alguien vuelva a escribir la banda verde a mano en uno de los dos y
  // los reportes empiecen a verse distintos.
  const cuerpo = (n) => {
    const i = script.indexOf("function " + n + "(");
    assert.ok(i > -1, "no encontre " + n);
    let j = script.indexOf("{", i), d = 0;
    for (let k = j; k < script.length; k++) {
      if (script[k] === "{") d++;
      else if (script[k] === "}") { d--; if (!d) return script.slice(i, k + 1); }
    }
    return "";
  };
  ["exportarPDF", "exportarReportePDF"].forEach(n => {
    const b = cuerpo(n);
    assert.ok(b.includes("lienzoPDF("), n + " tiene que salir del lienzo compartido");
    assert.ok(!/doc\.rect\(0,\s*0,\s*PW/.test(b), n + " volvio a dibujar su propia cabecera");
    assert.ok(!b.includes("new jsPDF("), n + " volvio a crear su propio documento");
  });
});
t("los dos Excel usan la misma hoja de detalle", () => {
  const cuerpo = (n) => {
    const i = script.indexOf("function " + n + "(");
    let j = script.indexOf("{", i), d = 0;
    for (let k = j; k < script.length; k++) {
      if (script[k] === "{") d++;
      else if (script[k] === "}") { d--; if (!d) return script.slice(i, k + 1); }
    }
    return "";
  };
  ["exportarExcel", "exportarReporteExcel"].forEach(n => {
    const b = cuerpo(n);
    assert.ok(b.includes("hojaDetalleGastos("), n + " tiene que usar la hoja compartida");
    assert.ok(!/book_append_sheet\([^)]*"Detalle"\)/.test(b), n + " volvio a armar su propia hoja Detalle");
  });
});

t("Auditoria pinta su detalle en modo LECTURA", () => {
  // Guardia sobre el cableado: la regla es que Auditoria revisa y no toca. Si alguien le vuelve a
  // poner permisos de edicion, el bote de basura reaparece en la pantalla que no debe borrar.
  const i = script.indexOf("function renderReportes(");
  assert.ok(i > -1);
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/permisosDetalle\("lectura"\)/.test(b), "Auditoria tiene que pedir permisos de lectura");
  assert.ok(!b.includes("eliminarGasto("), "Auditoria no borra: el 🗑️ vive solo en Gastos");
  assert.ok(b.includes("verEnGastos("), "pero si tiene que llevar a donde se corrige");
});
t("Gastos sigue siendo la unica que borra", () => {
  const i = script.indexOf("function renderGastos(");
  let j = script.indexOf("{", i), d = 0, b = "";
  for (let k = j; k < script.length; k++) {
    if (script[k] === "{") d++;
    else if (script[k] === "}") { d--; if (!d) { b = script.slice(i, k + 1); break; } }
  }
  assert.ok(/permisosDetalle\("edicion"\)/.test(b));
});

console.log("\n== la tabla de detalle: permisos como dato, no como HTML repetido ==");
// La misma lista de gastos se pinta en tres pantallas, y cada una tenia su tabla escrita a mano.
// Por eso los permisos quedaron repartidos al azar: categoria editable en dos, importe en una,
// forma de pago en otra, y borrar —lo unico irreversible— en las tres.

t("el modo edicion permite todo; el de lectura, nada que escriba", () => {
  const e = S.permisosDetalle("edicion"), l = S.permisosDetalle("lectura");
  ["proveedor","categoria","importe","folio","formaPago","borrar"].forEach(k=>{
    assert.equal(e[k], true, "edicion deberia permitir "+k);
    assert.equal(l[k], false, "lectura NO deberia permitir "+k);
  });
  assert.equal(l.verFactura, true, "ver la factura no escribe nada: se conserva en lectura");
});
t("un modo desconocido cae en lectura, no en edicion", () => {
  // Si algun dia se teclea mal el modo, el error tiene que ser no poder editar — nunca poder
  // borrar sin querer.
  assert.equal(S.permisosDetalle("modo-que-no-existe").borrar, false);
  assert.equal(S.permisosDetalle().borrar, false);
});
t("los permisos se devuelven como COPIA", () => {
  const a = S.permisosDetalle("lectura");
  a.borrar = true;
  assert.equal(S.permisosDetalle("lectura").borrar, false, "tocar una copia no puede abrir permisos a las demas pantallas");
});

console.log("\n== forma de pago: filtrar y sumar por via ==");
t("caja_cortes y efectivo son la misma via", () => {
  // Es el mismo dinero saliendo del mismo cajon. Si el filtro los separara, buscar "efectivo"
  // escondería la mitad.
  assert.equal(S.claveFormaPago({ formaPago:"efectivo" }), "efectivo");
  assert.equal(S.claveFormaPago({ formaPago:"caja_cortes" }), "efectivo");
});
t("formaPagoFinal gana sobre formaPago", () => {
  // Es lo que quedo al liquidarlo, no lo que se penso al capturarlo.
  assert.equal(S.claveFormaPago({ formaPago:"credito", formaPagoFinal:"efectivo" }), "efectivo");
});
t("un gasto sin forma de pago se puede buscar como tal", () => {
  assert.equal(S.claveFormaPago({}), "sin");
  const r = S.filtrarGastosPanel([{ id:"a", importe:10 }, { id:"b", importe:10, formaPago:"efectivo" }], { formaPago:"sin" });
  assert.equal(r.length, 1); assert.equal(r[0].id, "a");
});

t("filtrar por efectivo trae tambien los de caja_cortes", () => {
  const gs = [
    { id:"a", importe:100, formaPago:"efectivo", categoria:"Gas" },
    { id:"b", importe:200, formaPago:"caja_cortes", categoria:"Gas" },
    { id:"c", importe:300, formaPago:"transferencia", categoria:"Gas" },
  ];
  assert.deepEqual(S.filtrarGastosPanel(gs, { formaPago:"efectivo" }).map(g=>g.id), ["a","b"]);
  assert.deepEqual(S.filtrarGastosPanel(gs, { formaPago:"transferencia" }).map(g=>g.id), ["c"]);
  assert.equal(S.filtrarGastosPanel(gs, {}).length, 3, "sin filtro no se esconde nada");
});

t("una factura DIVIDIDA aparece si el filtro casa con alguna de sus partidas", () => {
  // Si no, filtrar por "Carnicos" esconderia facturas que si traen carnicos adentro.
  const gs = [{ id:"d", importe:1000, categoria:"Dividida", formaPago:"efectivo",
                _partidas:[{categoria:"Carnicos",importe:600},{categoria:"Abarrotes",importe:400}] }];
  assert.equal(S.filtrarGastosPanel(gs, { categoria:"Carnicos" }).length, 1);
  assert.equal(S.filtrarGastosPanel(gs, { categoria:"Tortilla" }).length, 0);
});

t("los dos filtros se combinan", () => {
  const gs = [
    { id:"a", importe:100, formaPago:"efectivo", categoria:"Gas" },
    { id:"b", importe:100, formaPago:"transferencia", categoria:"Gas" },
    { id:"c", importe:100, formaPago:"efectivo", categoria:"Hielo" },
  ];
  assert.deepEqual(S.filtrarGastosPanel(gs, { categoria:"Gas", formaPago:"efectivo" }).map(g=>g.id), ["a"]);
});

t("el total de efectivo usa lo que salio de la CAJA, no el importe fiscal", () => {
  // El ticket del SAMS salio por 5,124 y su factura dice 5,073.99. En la columna de efectivo
  // tiene que ir el dinero, o el total no cuadra contra el conteo fisico.
  const t2 = S.totalesPorFormaPago([
    { importe:5073.99, montoCaja:5124, formaPago:"caja_cortes" },
    { importe:1000, formaPago:"transferencia" },
  ]);
  close(t2.efectivo, 5124, 0.01);
  close(t2.transferencia, 1000, 0.01);
  close(t2.total, 6124, 0.01);
});
t("totalesPorFormaPago no truena con una lista vacia o con basura", () => {
  const t3 = S.totalesPorFormaPago([null, undefined]);
  close(t3.total, 0, 0.01);
  close(S.totalesPorFormaPago([]).total, 0, 0.01);
});

console.log("\n== editar el folio a mano: la puerta por la que entra un duplicado ==");
t("teclear el folio de otra factura del mismo proveedor se detecta", () => {
  const gs = [
    { id:"1", proveedor:"NUEVA WAL MART DE MEXICO", factura:"ICAJG468220", fecha:"2026-07-24", importe:2456 },
    { id:"2", proveedor:"NUEVA WAL MART", factura:"", fecha:"2026-07-24", importe:2476 },
  ];
  const d = S.folioDuplicado(gs, "2", "NUEVA WAL MART", "ICAJG468220");
  assert.ok(d && d.id === "1");
});
t("el propio gasto no cuenta como duplicado de si mismo", () => {
  const gs = [{ id:"1", proveedor:"X", factura:"F-1", importe:100 }];
  assert.equal(S.folioDuplicado(gs, "1", "X", "F-1"), null);
});
t("el mismo folio de OTRO proveedor no es duplicado", () => {
  // Dos proveedores distintos numeran sus facturas por su cuenta: el 001 de uno no tiene nada
  // que ver con el 001 del otro.
  const gs = [{ id:"1", proveedor:"POLLO BAL", factura:"00025", importe:100 }];
  assert.equal(S.folioDuplicado(gs, "2", "OFFICE DEPOT", "00025"), null);
});
t("dejar el folio vacio no dispara la alerta", () => {
  const gs = [{ id:"1", proveedor:"X", factura:"F-1", importe:100 }];
  assert.equal(S.folioDuplicado(gs, "2", "X", ""), null);
  assert.equal(S.folioDuplicado(gs, "2", "X", "   "), null);
});
t("la comparacion ignora guiones y mayusculas", () => {
  const gs = [{ id:"1", proveedor:"POLLO BAL", factura:"PBAL-32078", importe:100 }];
  assert.ok(S.folioDuplicado(gs, "2", "POLLO BAL", "pbal32078"));
});

console.log("\n== importe fiscal vs. efectivo que salio de la caja ==");
t("sin montoCaja, el efectivo es el importe (todo lo capturado hasta hoy)", () => {
  close(S.montoEfectivoGasto({ formaPago:"efectivo", importe:1234.5 }), 1234.5, 0.01);
});
t("con montoCaja, manda montoCaja", () => {
  close(S.montoEfectivoGasto({ formaPago:"caja_cortes", importe:5073.99, montoCaja:5124 }), 5124, 0.01);
});
t("un gasto que no salio de la caja aporta cero", () => {
  close(S.montoEfectivoGasto({ formaPago:"transferencia", importe:9999, montoCaja:9999 }), 0, 0.01);
});
t("montoCaja en cero es un dato, no un hueco", () => {
  // 0 es falsy: un `montoCaja || importe` habria cobrado el importe completo de un movimiento
  // que de la caja no saco nada.
  close(S.montoEfectivoGasto({ formaPago:"efectivo", importe:500, montoCaja:0 }), 0, 0.01);
});
t("un montoCaja invalido no tumba la suma: se cae al importe", () => {
  close(S.montoEfectivoGasto({ formaPago:"efectivo", importe:500, montoCaja:"" }), 500, 0.01);
  close(S.montoEfectivoGasto({ formaPago:"efectivo", importe:500, montoCaja:-3 }), 500, 0.01);
});
t("difImporteCaja solo marca diferencias de verdad", () => {
  assert.equal(S.difImporteCaja({ importe:500 }), 0, "sin montoCaja no hay nada que explicar");
  assert.equal(S.difImporteCaja({ importe:500, montoCaja:500 }), 0);
  close(S.difImporteCaja({ importe:5073.99, montoCaja:5124 }), 50.01, 0.001);
  // Un centavo SI se muestra: la caja suma montoCaja, asi que ese centavo esta de verdad en el
  // total y un renglon que no lo explique deja al total sin cuadrar contra sus propias filas.
  // Lo que un centavo NO hace es pedir confirmacion al importar — ese umbral (0.02) vive en
  // confirmarImportarCortes, que es donde se modifica un dato contable.
  close(S.difImporteCaja({ importe:3914.01, montoCaja:3914.00 }), -0.01, 0.001);
});
t("el saldo de caja usa montoCaja, no el importe fiscal", () => {
  // La prueba de integracion: si esto usara g.importe, la caja cuadraria contra el comprobante
  // y no contra el dinero, que es justo al reves de para lo que sirve.
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[{ id:"c1", fecha:"2026-08-06", monto:10000 }],
    retiros:[], gastos:[
      { id:"g1", proveedor:"SAMS", fecha:"2026-08-06", importe:5073.99, montoCaja:5124, formaPago:"caja_cortes" }
    ]}], cajaSaldoInicial:{ "2026-08-01": { valor:0 } } };
  const r = S.calcularSaldoCajaPeriodo("2026-08-01", "2026-08-31");
  close(r.totalGastos, 5124, 0.01, "sale de la caja lo que salio, no lo que dice la factura");
  close(r.saldo, 10000 - 5124, 0.01);
});

t("el fixture real entra completo por esta via", () => {
  // Se lee aqui y no se usa la constante FIX de mas abajo: depender del orden de declaracion
  // hace que mover un bloque de pruebas rompa otro por un motivo que no tiene nada que ver.
  const F = JSON.parse(fs.readFileSync(path.join(__dirname, "fixture_cortes_v3.json"), "utf8"));
  const egresos = F.egresos.map(e => ({ ...e, _clase:"gasto", _cat:"Otro" }));
  const r = S.construirImportacionCortes(
    { obj:{ periodo:{ ini:"2026-07-04", fin:"2026-08-02" }, saldoInicial:0 },
      cortesNuevos: F.cortes, egresos },
    _previosVacios(), "Diana", 1000);
  assert.equal(r.nC, 133); assert.equal(r.nG, 53); assert.equal(r.nR, 0); assert.equal(r.nI, 0);
  close(r.cortes.reduce((t,c)=>t+c.monto,0), 430054, 0.01);
  close(r.gastos.reduce((t,g)=>t+g.importe,0), 369415.97, 0.01);
  // La terminal viaja en el corte pero NO entra al efectivo.
  close(r.cortes.reduce((t,c)=>t+(c.terminal||0),0), 8945, 0.01);
  // Y todo lo importado se reconoce como tal.
  const d = S.desglosarPorOrigen(r.cortes, "monto");
  assert.equal(d.length, 1); assert.equal(d[0].origen, "cortes");
});

console.log("\n== origen de cada movimiento: de donde salio de verdad ==");
// No hay campo _origen: se deduce de las marcas que cada camino ya deja. Asi funciona sobre todo
// el historico, cosa que un campo nuevo nunca haria.
t("cada camino se reconoce por su marca", () => {
  assert.equal(S.origenDeMovimiento({ importe:100, _folioEgreso:"EGR-1" }), "cortes");
  assert.equal(S.origenDeMovimiento({ monto:100, _folioCorte:"RCE-1" }),   "cortes");
  assert.equal(S.origenDeMovimiento({ importe:100, _nominaCorrida:"2026-07-18" }), "nomina");
  assert.equal(S.origenDeMovimiento({ importe:100, _gmailMsgId:"abc" }),   "gmail");
  assert.equal(S.origenDeMovimiento({ importe:100, cfdiUuid:"U-1" }),      "sat");
  assert.equal(S.origenDeMovimiento({ importe:100, _importado:true }),     "excel");
});
t("un corte tecleado a mano es 'manual', sin ambiguedad", () => {
  // guardarCorte crea {id,fecha,tipo,monto,label} y nunca dejo marca: la ausencia SI significa
  // capturado a mano. Estos son los seis globales que inflaron julio en $384,542.
  assert.equal(S.origenDeMovimiento({ id:"1", fecha:"2026-07-07", monto:74676, label:"Martes" }), "manual");
  assert.equal(S.origenDeMovimiento({ id:"2", fecha:"2026-07-10", monto:53066, motivo:"retiro" }), "manual");
});
t("un gasto que NO trae la llave _gmailMsgId no se da por manual", () => {
  // La captura escribe _gmailMsgId aunque sea null. Sin la llave, el registro es de un formato
  // anterior: suponer su procedencia produce una cifra que parece verificada sin serlo.
  assert.equal(S.origenDeMovimiento({ importe:100, proveedor:"X" }), "sin_marcar");
  assert.equal(S.origenDeMovimiento({ importe:100, proveedor:"X", _gmailMsgId:null }), "manual");
});
t("basura no truena y no se inventa un origen", () => {
  ["", null, undefined, 42, []].forEach(x =>
    assert.equal(S.origenDeMovimiento(x), "sin_marcar", JSON.stringify(x)));
});
t("cortes gana sobre las demas marcas: es el camino por el que entro", () => {
  assert.equal(S.origenDeMovimiento({ importe:1, _folioEgreso:"E", _gmailMsgId:"g", cfdiUuid:"u" }), "cortes");
});
t("etiquetaOrigen traduce, y no rompe con algo desconocido", () => {
  assert.equal(S.etiquetaOrigen("cortes"), "importado de Cortes");
  assert.equal(S.etiquetaOrigen("sin_marcar"), "origen no registrado");
  assert.equal(S.etiquetaOrigen("loquesea"), "loquesea");
});

t("desglosarPorOrigen separa lo importado de lo tecleado — el caso de julio", () => {
  const cortes = [
    ...Array.from({length:133}, (_, i) => ({ id:"i"+i, monto:430054/133, _folioCorte:"RCE-"+i })),
    { id:"g1", fecha:"2026-07-07", monto:74676 }, { id:"g2", fecha:"2026-07-10", monto:53066 },
    { id:"g3", fecha:"2026-07-14", monto:74379 }, { id:"g4", fecha:"2026-07-18", monto:46454 },
    { id:"g5", fecha:"2026-07-22", monto:63175 }, { id:"g6", fecha:"2026-07-24", monto:72792 },
  ];
  const d = S.desglosarPorOrigen(cortes, "monto");
  assert.equal(d.length, 2, "dos fuentes distintas, no una sola cifra");
  assert.equal(d[0].origen, "cortes");   // el mayor primero
  close(d[0].monto, 430054); assert.equal(d[0].n, 133);
  assert.equal(d[1].origen, "manual");
  close(d[1].monto, 384542); assert.equal(d[1].n, 6);
  close(d.reduce((t,x)=>t+x.monto,0), 814596, 0.01);   // el total sigue siendo el mismo
});
t("desglosarPorOrigen usa el campo que se le pida", () => {
  const d = S.desglosarPorOrigen([{ importe:500, _gmailMsgId:"a" }], "importe");
  assert.equal(d[0].origen, "gmail"); close(d[0].monto, 500);
});
t("con una sola fuente devuelve una sola linea (no se ensucia el reporte)", () => {
  const d = S.desglosarPorOrigen([{ monto:10, _folioCorte:"A" }, { monto:20, _folioCorte:"B" }], "monto");
  assert.equal(d.length, 1);
  close(d[0].monto, 30);
});
t("sin movimientos, nada que desglosar", () => {
  assert.deepEqual(S.desglosarPorOrigen([], "monto"), []);
  assert.deepEqual(S.desglosarPorOrigen(null, "monto"), []);
});

console.log("\n== guardrail: ninguna escritura falla en silencio ==");
// fetch() solo rechaza por fallo de red: un 403 llega como respuesta normal. fbUpdateDoc y
// fbDeleteDoc ni miraban r.ok, asi que toda escritura rechazada por Firestore "salia bien".
// Por eso los respaldos estuvieron meses sin guardarse sin que nadie se enterara.
t("registrarFallo acumula y respeta el tope", () => {
  let l = [];
  for(let i = 0; i < 60; i++) l = S.registrarFallo(l, "guardar", "err " + i, "2026-08-24T00:00:00Z");
  assert.equal(l.length, 50, "se guardan los ultimos 50, no crece sin fin");
  assert.equal(l[l.length-1].detalle, "err 59", "el mas reciente sobrevive");
});
t("registrarFallo no truena con lista invalida", () => {
  assert.equal(S.registrarFallo(null, "x", "y").length, 1);
  assert.equal(S.registrarFallo(undefined, "x", "y").length, 1);
});
t("resumenFallos: sin fallos, silencio total", () => {
  const r = S.resumenFallos([]);
  assert.equal(r.n, 0);
  assert.equal(r.texto, "", "no se pinta nada si no hay nada que decir");
  assert.deepEqual(S.resumenFallos(null).ops, []);
});
t("resumenFallos: singular y plural", () => {
  assert.ok(/^1 cambio no se guard/.test(S.resumenFallos([{op:"a",detalle:""}]).texto));
  assert.ok(/^3 cambios no se guard/.test(
    S.resumenFallos([{op:"a"},{op:"a"},{op:"b"}]).texto));
});
t("resumenFallos agrupa por operacion, la mas frecuente primero", () => {
  const r = S.resumenFallos([{op:"guardar en cfdis"},{op:"guardar estado"},{op:"guardar en cfdis"}]);
  assert.equal(r.n, 3);
  assert.equal(r.ops[0], "guardar en cfdis");
  assert.equal(r.porOp["guardar en cfdis"], 2);
});
t("pistaFallo nombra el 403 como lo que es, y no adivina de mas", () => {
  assert.ok(/regla/i.test(S.pistaFallo(403)), "un 403 casi siempre es una regla que falta");
  assert.ok(/regla/i.test(S.pistaFallo(401)));
  assert.ok(/minuto/i.test(S.pistaFallo(429)));
  assert.ok(S.pistaFallo(500).length > 0);
  assert.equal(S.pistaFallo(404), "", "sin pista inventada para lo que no se reconoce");
  assert.equal(S.pistaFallo(200), "");
});

// Prueba de fuego: un 403 de verdad, no un objeto inventado. Si fbUpdateDoc vuelve a dejar de
// mirar r.ok, esto falla.
// fbAuthHeader ya NO se stubea, por lo mismo que fbDeleteDoc: la declaracion del stub le ganaba
// a la funcion real extraida de index.html, asi que sus reintentos no se probaban. Con
// auth.currentUser del sandbox, la real devuelve un encabezado y es igual de inofensiva aqui.
vm.runInContext("let _fallosEscritura = []; const FB_BASE='x'; const FB_KEY='k';" +
  "function pintarAvisoFallos(){}", sandbox);
const _leerFallos = () => vm.runInContext("_fallosEscritura", sandbox);
const _resetFallos = () => vm.runInContext("_fallosEscritura = [];", sandbox);
const _conRespuesta = (resp) => { sandbox.fetch = async () => resp; };

tAsyncQ("un 403 en fbUpdateDoc se registra y devuelve false", async () => {
  _resetFallos(); _conRespuesta({ ok:false, status:403 });
  const ok = await S.fbUpdateDoc("gmail_revisados", "h1", { a:1 });
  assert.equal(ok, false, "el llamador tiene que poder enterarse");
  const f = _leerFallos();
  assert.equal(f.length, 1, "quedo registrado");
  assert.ok(/403/.test(f[0].detalle));
  assert.ok(/regla/i.test(f[0].detalle), "y dice donde se arregla");
  assert.ok(/gmail_revisados/.test(f[0].op), "y en que coleccion");
});
tAsyncQ("un 200 no registra nada", async () => {
  _resetFallos(); _conRespuesta({ ok:true, status:200 });
  assert.equal(await S.fbUpdateDoc("cfdis", "u1", {}), true);
  assert.equal(_leerFallos().length, 0, "no se molesta al usuario cuando todo va bien");
});
tAsyncQ("un fallo de red tambien se registra", async () => {
  _resetFallos();
  sandbox.fetch = async () => { throw new Error("Failed to fetch"); };
  assert.equal(await S.fbUpdateDoc("cfdis", "u1", {}), false);
  assert.equal(_leerFallos().length, 1);
});
tAsyncQ("un borrado rechazado no se da por hecho", async () => {
  _resetFallos(); _conRespuesta({ ok:false, status:403 });
  assert.equal(await S.fbDeleteDoc("cfdis", "u1"), false);
  assert.ok(/borrar/.test(_leerFallos()[0].op));
});

console.log("\n== guardrail: toda coleccion usada tiene regla en firestore.rules ==");
// Dos bugs reales de esta misma sesion: se agregaron gmail_revisados y respaldos al codigo y no
// a las reglas. El encabezado de firestore.rules ya advertia que hay que hacerlo — pero una
// advertencia escrita no la ejecuta nadie. Esta prueba si.
const RULES = fs.readFileSync(path.join(__dirname, "..", "firestore.rules"), "utf8");
function coleccionesUsadas(){
  const cols = new Set();
  // const XXX_COL = "nombre"
  for(const m of script.matchAll(/const\s+\w*_COL\w*\s*=\s*["'`]([a-z_]+)["'`]/g)) cols.add(m[1]);
  // rutas literales tipo 'estado/cicsa' o `datos/precios`
  for(const m of script.matchAll(/fb(?:Get|Set)\(\s*["'`]([a-z_]+)\//g)) cols.add(m[1]);
  // db.collection(ALGO) con constante conocida
  for(const m of script.matchAll(/db\.collection\((\w+)\)/g)){
    const c = script.match(new RegExp("const\\s+" + m[1] + "\\s*=\\s*[\"'`]([a-z_]+)[\"'`]"));
    if(c) cols.add(c[1]);
  }
  return [...cols].sort();
}
t("cada coleccion que usa index.html esta declarada en firestore.rules", () => {
  const usadas = coleccionesUsadas();
  assert.ok(usadas.length >= 5, "el detector debe encontrar algo, si no la prueba no prueba nada: " + usadas.join(","));
  const sinRegla = usadas.filter(c => !new RegExp("match\\s+/" + c + "/").test(RULES));
  assert.deepEqual(sinRegla, [],
    "sin regla, Firestore devuelve 403 y la pantalla se queda vacia. Agregalas a firestore.rules: " + sinRegla.join(", "));
});
t("el detector reconoce las colecciones que sabemos que existen", () => {
  const u = coleccionesUsadas();
  ["cfdis", "productos_comerciales", "proveedores", "gmail_revisados", "respaldos", "actividad"]
    .forEach(c => assert.ok(u.includes(c), "el detector deberia ver " + c + "; vio: " + u.join(",")));
});

console.log("\n== fixture real v3: importar, reimportar, idempotencia ==");
// Archivo real de Manejo de Cortes (133 cortes, 53 egresos, 4 jul - 2 ago 2026). Es el mismo que
// se rechazaba por version y el que destapo el doble conteo de ingresos.
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixture_cortes_v3.json"), "utf8"));
const _sum = (a, k) => a.reduce((t, x) => t + (parseFloat(x[k]) || 0), 0);
const _efectivoCorte = c => (parseFloat(c.boletos25)||0)+(parseFloat(c.contratistas)||0)+(parseFloat(c.otrosIngresos)||0);

t("el fixture v3 se acepta sin errores ni avisos", () => {
  const v = S.validarArchivoCortes(FIX);
  assert.equal(v.ok, true, v.errores.join(" | "));
  assert.deepEqual(S.avisosControlCortes(FIX), [], "sus totales cuadran solos");
});
t("cifras de control del fixture", () => {
  assert.equal(FIX.cortes.length, 133);
  assert.equal(new Set(FIX.cortes.map(c => c.folio)).size, 133, "sin folios repetidos");
  assert.equal(FIX.egresos.length, 53);
  assert.equal(new Set(FIX.egresos.map(e => e.folio)).size, 53);
  close(_sum(FIX.cortes, "total"), 430054);
  close(_sum(FIX.cortes, "terminal"), 8945);
  close(_sum(FIX.egresos, "monto"), 369415.97);
  close(430054 - 369415.97, FIX.totales.efectivoAEntregar);
});
t("el efectivo contable de cada corte NO incluye la terminal", () => {
  // total = boletos25 + contratistas + otrosIngresos; la terminal va aparte. Si algun dia el
  // contrato cambiara y 'total' incluyera la terminal, el ingreso se inflaria en silencio.
  const malos = FIX.cortes.filter(c => Math.abs(_efectivoCorte(c) - (parseFloat(c.total)||0)) > 0.001);
  assert.equal(malos.length, 0, "total debe ser exactamente la suma de los tres conceptos de efectivo");
  assert.ok(_sum(FIX.cortes, "terminal") > 0, "y si hay terminal, para que la prueba signifique algo");
});
t("los totales del archivo son control, no transacciones", () => {
  // Ninguna cifra global debe convertirse en movimiento: se comparan contra la suma de renglones.
  close(_sum(FIX.cortes, "total"), FIX.totales.efectivo);
  close(_sum(FIX.cortes, "terminal"), FIX.totales.terminal);
  close(_sum(FIX.egresos, "monto"), FIX.totales.egresos);
});
t("tocar totales.efectivo dispara alerta de integridad y NO crea ingreso", () => {
  const a = JSON.parse(JSON.stringify(FIX));
  a.totales.efectivo = a.totales.efectivo + 50000;
  const av = S.avisosControlCortes(a);
  assert.ok(av.some(x => /efectivo/i.test(x)), "debe avisar que no cuadra");
  assert.equal(S.validarArchivoCortes(a).ok, true, "pero no bloquea: es un aviso, no un rechazo");
  close(_sum(a.cortes, "total"), 430054, 0.01);   // los cortes no cambiaron
});

// ── idempotencia: la reimportacion se decide por folio ────────────────────────
// foliosCorteImportados/foliosEgresoImportados leen _folioCorte/_folioEgreso del estado. Se
// simula el estado que dejaria una importacion para comprobar que la segunda no crea nada.
t("primera importacion: 133 cortes nuevos, 53 egresos", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[] }], cortesIgnorados:[] };
  const yaC = S.foliosCorteImportados();
  const nuevos = FIX.cortes.filter(c => !yaC.has(String(c.folio).trim()));
  assert.equal(nuevos.length, 133);
  close(nuevos.reduce((t, c) => t + _efectivoCorte(c), 0), 430054);
});
t("segunda importacion identica: 0 nuevos, 0 duplicados", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", retiros:[], gastos:
      FIX.egresos.map((e, i) => ({ id:"g"+i, importe:e.monto, fecha:e.fecha, _folioEgreso:e.folio })),
    cortes: FIX.cortes.map((c, i) => ({ id:"c"+i, fecha:c.fecha, monto:_efectivoCorte(c), _folioCorte:c.folio })) }],
    cortesIgnorados:[] };
  const yaC = S.foliosCorteImportados(), yaE = S.foliosEgresoImportados();
  assert.equal(FIX.cortes.filter(c => !yaC.has(String(c.folio).trim())).length, 0, "cero cortes nuevos");
  assert.equal(FIX.egresos.filter(e => !yaE.has(String(e.folio).trim())).length, 0, "cero egresos nuevos");
  assert.equal(yaC.size, 133);
  assert.equal(yaE.size, 53);
  close(S.todosLosCortes().reduce((t, c) => t + c.monto, 0), 430054, 0.01);
});
t("el ingreso NO cambia al reimportar", () => {
  const antes = S.todosLosCortes().reduce((t, c) => t + c.monto, 0);
  const yaC = S.foliosCorteImportados();
  FIX.cortes.filter(c => !yaC.has(String(c.folio).trim()))
    .forEach(c => S.state.weeks[0].cortes.push({ id:"x", fecha:c.fecha, monto:_efectivoCorte(c), _folioCorte:c.folio }));
  close(S.todosLosCortes().reduce((t, c) => t + c.monto, 0), antes, 0.01);
});
t("un global tecleado sobre ese mismo estado se detecta, y explica los $384,542", () => {
  // Los seis cierres reales que inflaron el balance de julio.
  [["2026-07-07",74676],["2026-07-10",53066],["2026-07-14",74379],
   ["2026-07-18",46454],["2026-07-22",63175],["2026-07-24",72792]]
    .forEach(([f, m], i) => S.state.weeks[0].cortes.push({ id:"glob"+i, fecha:f, monto:m }));
  close(S.todosLosCortes().reduce((t, c) => t + c.monto, 0), 814596, 0.01);   // el numero que salio en pantalla
  const r = S.cortesManualesSospechosos(S.todosLosCortes(), "", "");
  assert.equal(r.hallazgos.length, 6, "los seis quedan señalados");
  close(r.montoManual, 384542);
  close(r.montoImportado, 430054);
  // Los del 7 y 10 de julio son ANTERIORES al primer corte importado (11 jul): quedan listados
  // pero fuera del tramo, que es justo la distincion que hay que poder hacer.
  assert.equal(r.hallazgos.filter(h => h.dentroDelTramo).length, 4);
});
// El septimo global aparecio en el PDF de balance de julio: 03/jul $62,105. Con el, los cortes
// tecleados a mano suman $446,647 y el ingreso correcto del periodo son los 133 importados.
// Manejo de Cortes empezo a operar el 11 de julio, asi que los tres anteriores a esa fecha no
// pueden ser ingreso de cortes; el codigo no puede saberlo, pero SI puede separarlos de los que
// caen dentro del tramo, para no acusarlos de duplicados sin prueba.
t("los siete globales se clasifican por su posicion respecto al tramo importado", () => {
  S.state.weeks[0].cortes.push({ id:"glob6", fecha:"2026-07-03", monto:62105 });
  const r = S.cortesManualesSospechosos(S.todosLosCortes(), "2026-07-01", "2026-08-02");
  assert.equal(r.tramo.desde, "2026-07-11", "el primer corte importado es del 11 de julio");
  assert.equal(r.tramo.hasta, "2026-08-02");
  close(r.montoManual, 446647);
  close(r.montoImportado, 430054);

  const antes = r.hallazgos.filter(h => h.posicion === "antes");
  assert.deepEqual(antes.map(h => h.fecha).sort(), ["2026-07-03","2026-07-07","2026-07-10"]);
  close(antes.reduce((t, h) => t + h.monto, 0), 189847);

  const dentro = r.hallazgos.filter(h => h.posicion === "dentro");
  assert.deepEqual(dentro.map(h => h.fecha).sort(), ["2026-07-14","2026-07-18","2026-07-22","2026-07-24"]);
  close(dentro.reduce((t, h) => t + h.monto, 0), 256800);

  assert.equal(r.hallazgos.filter(h => h.posicion === "despues").length, 0);
  // posicion y dentroDelTramo no pueden contradecirse: el panel usa las dos.
  assert.ok(r.hallazgos.every(h => h.dentroDelTramo === (h.posicion === "dentro")));
});
// Marcar NO borra: el movimiento se conserva, deja de sumar, y el total baja exactamente por el
// monto excluido. Sin esto, "excluir" seria indistinguible de perder un dato.
t("excluir los siete deja el ingreso en los $430,054 de los cortes importados", () => {
  const antes = S.todosLosCortes().reduce((t, c) => t + c.monto, 0);
  close(antes, 876701, 0.01);                       // 430,054 importados + 446,647 tecleados
  S.state.weeks[0].cortes.filter(c => !c._folioCorte)
    .forEach(c => { c._noContable = { motivo:"prueba", por:"", ts:"2026-08-27T00:00:00Z" }; });
  close(S.todosLosCortes().reduce((t, c) => t + c.monto, 0), 430054, 0.01);
  close(S.todosLosCortesNoContables().reduce((t, c) => t + c.monto, 0), 446647, 0.01);
  assert.equal(S.state.weeks[0].cortes.length, 140, "no se borro ni uno: 133 + 7");
});

console.log("\n== captura: el CFDI timbrado gana sobre lo que lee la IA ==");
// El XML es el dato fiscal exacto; la IA esta leyendo una imagen o un PDF y puede confundir un
// 6 con un 8 en el importe, o tomar la fecha de vencimiento en vez de la de emision. Cuando el
// correo trae las dos cosas, mandan los campos del comprobante.
const XML_TIMBRADO = { proveedor:"CARNES DEL NORTE SA DE CV", fecha:"2026-07-18", folio:"FCPF4010508626", total:36195.50 };
const LEIDO_IA     = { proveedor:"CARNES DEL NORT",           fecha:"2026-08-02", factura:"FCPF401050B626", importe:36195.80,
                       categoria:"Cárnicos" };

t("con CFDI y con lectura de IA, gana el CFDI en los cuatro campos", () => {
  const r = S.datosDeCaptura(XML_TIMBRADO, LEIDO_IA);
  assert.equal(r.proveedor, XML_TIMBRADO.proveedor);
  assert.equal(r.fecha,     "2026-07-18", "la fecha de emision del timbrado, no la que leyo la IA");
  assert.equal(r.factura,   "FCPF4010508626", "el folio del XML, no el que la IA leyo con una B");
  close(r.importe, 36195.50, 0.001);
  assert.equal(r.fechaAsumida, false);
  assert.equal(r.fechaDelCfdi, true);
});
t("sin CFDI, se usa lo que leyo la IA", () => {
  const r = S.datosDeCaptura(null, LEIDO_IA);
  assert.equal(r.proveedor, "CARNES DEL NORT");
  assert.equal(r.fecha,     "2026-08-02");
  assert.equal(r.factura,   "FCPF401050B626");
  close(r.importe, 36195.80, 0.001);
  assert.equal(r.fechaAsumida, false, "la IA si trajo fecha");
  assert.equal(r.fechaDelCfdi, false);
});
t("un CFDI incompleto solo gana en los campos que si trae", () => {
  const r = S.datosDeCaptura({ folio:"A-123" }, LEIDO_IA);
  assert.equal(r.factura,   "A-123",           "esto si lo trae el XML");
  assert.equal(r.proveedor, "CARNES DEL NORT", "esto no, cae a la IA");
  assert.equal(r.fecha,     "2026-08-02");
  close(r.importe, 36195.80, 0.001);
});
// Un complemento de pago va con Total 0: el monto que enseña el PDF es lo PAGADO de facturas ya
// registradas. Si el 0 ganara, se guardaria un gasto de cero; si ganara lo que leyo la IA del
// PDF, se duplicaria el egreso. Por eso total 0 NO gana y el importe queda para que lo decida
// una persona — el bloqueo de complementos vive aparte.
t("un total de cero NO gana: es el caso del complemento de pago", () => {
  const r = S.datosDeCaptura({ ...XML_TIMBRADO, total:0 }, LEIDO_IA);
  close(r.importe, 36195.80, 0.001, "cae al de la IA, no se guarda un gasto de cero");
  assert.equal(r.fecha, "2026-07-18", "los demas campos del XML_TIMBRADO siguen ganando");
});
t("sin fecha en ningun lado se avisa, y no se inventa una", () => {
  const r = S.datosDeCaptura(null, { proveedor:"X", importe:100 });
  assert.equal(r.fecha, null, "null, no la fecha de hoy: quien llama decide y avisa");
  assert.equal(r.fechaAsumida, true);
});
t("sin CFDI y sin lectura de IA no truena: devuelve vacios", () => {
  const r = S.datosDeCaptura(null, null);
  assert.deepEqual(
    { p:r.proveedor, f:r.fecha, x:r.factura, i:r.importe, a:r.fechaAsumida },
    { p:"", f:null, x:"", i:"", a:true });
});

console.log("\n== sincronizacion: no escribir lo que ya esta ==");
t("si la nube ya tiene exactamente esto, no se sube", () => {
  assert.equal(S.hayQueSubir('{"a":1}', '{"a":1}'), false);
});
t("si cambio algo, se sube", () => {
  assert.equal(S.hayQueSubir('{"a":1}', '{"a":2}'), true);
});
t("sin remoto SIEMPRE se sube: ante la duda, escribir", () => {
  // Primera vez, o el fbGet fallo. Perder una captura es peor que una escritura de mas.
  assert.equal(S.hayQueSubir(null, '{"a":1}'), true);
  assert.equal(S.hayQueSubir(undefined, '{"a":1}'), true);
});

console.log("\n== tamano del estado: el techo de 1 MiB ==");
// Todo el estado vive en UN documento y Firestore corta en 1 MiB. Nada se archiva, asi que
// crece siempre. El dia que se cruce, la app deja de poder guardar. Esto lo hace visible antes.
const TOPE = vm.runInContext("FIRESTORE_TOPE_DOC", sandbox);
t("el tope es el limite real de Firestore, no un numero inventado", () => {
  assert.equal(TOPE, 1048576, "1 MiB por documento");
});
t("mide BYTES utf-8, no caracteres: esta app escribe en espanol", () => {
  // "ñ" y los acentos ocupan dos bytes. Contar caracteres subestimaria el tamano real, que es
  // justo el error que hace que un medidor de espacio no sirva para nada.
  assert.equal(S.medirEstado("abc", 0).bytes, 3);
  assert.equal(S.medirEstado("ñ", 0).bytes, 2);
  assert.equal(S.medirEstado("Cárnicos", 0).bytes, 9, "8 caracteres, 9 bytes");
  assert.equal(S.medirEstado("€", 0).bytes, 3);
  assert.equal(S.medirEstado("🍽", 0).bytes, 4, "un emoji son 4 bytes, aunque JS lo vea como 2");
  // Contra la referencia del entorno, cuando existe.
  if (typeof TextEncoder !== "undefined") {
    for (const txt of ["Cárnicos", "ñ", "🍽 Comedores", "ACME S.A. de C.V.", ""]) {
      assert.equal(S.medirEstado(txt, 0).bytes, new TextEncoder().encode(txt).length, txt);
    }
  }
});
t("los tres niveles cambian donde deben", () => {
  const en = p => S.medirEstado("x".repeat(Math.round(TOPE * p / 100)), 0).nivel;
  assert.equal(en(10), "ok");
  assert.equal(en(59), "ok");
  assert.equal(en(60), "aviso",  "al 60% empieza a avisar");
  assert.equal(en(79), "aviso");
  assert.equal(en(80), "critico", "al 80% ya es urgente");
  assert.equal(en(95), "critico");
});
t("cuenta gastos, cortes y retiros de todas las semanas", () => {
  assert.equal(S.contarMovimientos({ weeks: [
    { gastos:[1,2,3], cortes:[1], retiros:[] },
    { gastos:[1],     cortes:[],  retiros:[1,2] },
  ]}), 7);
  assert.equal(S.contarMovimientos({}), 0, "estado vacio no truena");
  assert.equal(S.contarMovimientos(null), 0);
});
t("el peso por movimiento sale de los datos reales, no de una estimacion", () => {
  const m = S.medirEstado("x".repeat(1000), 10);
  assert.equal(m.porMovimiento, 100);
  assert.equal(m.movimientosQueCaben, Math.floor((TOPE - 1000) / 100));
});
t("sin movimientos no se inventa una proyeccion", () => {
  const m = S.medirEstado("x".repeat(1000), 0);
  assert.equal(m.porMovimiento, 0);
  assert.equal(m.movimientosQueCaben, null, "mejor no decir nada que decir un numero falso");
});

console.log("\n== librerias externas: nada se ejecuta sin verificar ==");
// Sin integrity el navegador ejecuta lo que devuelva el CDN, con la sesion de Firebase del
// usuario y acceso a todo el estado. Los hashes son de versiones EXACTAS: si alguien sube una
// version y no recalcula, el archivo deja de cargar — ruidoso, que es justo lo que se quiere.
t("todo <script src> externo lleva integrity y crossorigin", () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const sinSri = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc="(https?:[^"]+)"[^>]*>/g)) {
    if (!/\bintegrity="sha(256|384|512)-/.test(m[0]) || !/\bcrossorigin=/.test(m[0])) {
      sinSri.push(m[1]);
    }
  }
  assert.deepEqual(sinSri, [], "estos scripts entran sin verificar");
});

console.log("\n== mensajes de estado: texto, no HTML ==");
// setStatus escribia con innerHTML, y por ahi pasan el nombre del proveedor, el numero de
// factura y los mensajes de error del servidor. Ahora escribe con textContent. Las 7 llamadas
// que si llevan formato usan setStatusHTML y escapan lo suyo. Esta prueba es un guardia sobre
// el codigo fuente: no hay DOM en el sandbox, pero el error a evitar es textual.
t("setStatus escribe texto plano, nunca innerHTML", () => {
  const m = script.match(/function setStatus\(id,msg,type\)\{[\s\S]*?\n\}/);
  assert.ok(m, "no encontre setStatus");
  assert.ok(m[0].includes("textContent") || m[0].includes("createTextNode"),
            "setStatus tiene que escribir texto");
  assert.ok(!m[0].includes("innerHTML"),
            "setStatus volvio a innerHTML: cualquier proveedor o factura con etiquetas se ejecuta");
});
t("ninguna llamada a setStatus mete etiquetas HTML", () => {
  // Si alguien necesita formato tiene que usar setStatusHTML, que es la explicita.
  const malas = [];
  const re = /(?<![\w.])setStatus\s*\(/g;
  let m;
  while ((m = re.exec(script))) {
    let d = 1, i = re.lastIndex;
    while (i < script.length && d) {
      if (script[i] === "(") d++;
      else if (script[i] === ")") d--;
      i++;
    }
    const args = script.slice(re.lastIndex, i - 1);
    if (/<(br|strong|span|div|b|i|em|a|small|code)\b|<\/[a-z]+>/.test(args)) {
      malas.push(script.slice(0, m.index).split("\n").length);
    }
  }
  assert.deepEqual(malas, [], "esas llamadas necesitan setStatusHTML, no setStatus");
});

console.log("\n== acceso: tener sesion no es estar dado de alta ==");
// El alta por correo de Firebase es un endpoint PUBLICO de Google y la llave del proyecto va
// en index.html, que se sirve abierto: cualquiera puede crearse una cuenta sin invitacion.
// Antes, al entrar sin registro se le creaba uno como "operativo" — y con el, lectura y
// escritura de estado/cicsa, o sea de todo el dinero. Ahora sin registro no se entra.
t("una cuenta dada de alta entra", () => {
  assert.equal(S.puedeEntrar(true, "cualquierUid"), true);
});
t("una cuenta SIN registro no entra, aunque su contrasena sea valida", () => {
  assert.equal(S.puedeEntrar(false, "uidDeAlguienQueSeRegistroSolo"), false);
});
// ADMIN_UID se declara con const, y un const de vm.runInContext queda en el ambito lexico
// del contexto, NO como propiedad del sandbox: S.ADMIN_UID seria undefined. Las funciones si
// aparecen (function es var-scoped), por eso S.puedeEntrar si existe. Se lee desde dentro.
const ADMIN = vm.runInContext("ADMIN_UID", sandbox);
t("el dueno entra por UID aunque le falte su registro: si no, nadie podria dar de alta a nadie", () => {
  assert.ok(typeof ADMIN === "string" && ADMIN.length > 20, "ADMIN_UID salio de index.html");
  assert.equal(S.puedeEntrar(false, ADMIN), true);
});
t("un uid parecido al del dueno NO pasa: la comparacion es exacta", () => {
  assert.equal(S.puedeEntrar(false, ADMIN + "x"), false);
  assert.equal(S.puedeEntrar(false, ADMIN.slice(0, -1)), false);
  assert.equal(S.puedeEntrar(false, ADMIN.toLowerCase()), false);
});

console.log("\n== auditoría de caja: doble conteo de ingresos y egresos excluidos ==");
// Caso real: el balance mostro $814,596 de ingreso cuando los 133 cortes del archivo suman
// $430,054. Los $384,542 de diferencia eran 6 cortes GLOBALES tecleados a mano (cierres de
// semana) que conviven con los cortes individuales importados. No hay folio que comparar, asi
// que la importacion no puede verlo sola: hay que señalarlo.
t("un global tecleado dentro del tramo importado se señala como doble conteo", () => {
  const cortes = [
    { id:"i1", fecha:"2026-07-18", monto:10000, _folioCorte:"RCE-1" },
    { id:"i2", fecha:"2026-07-19", monto:12000, _folioCorte:"RCE-2" },
    { id:"i3", fecha:"2026-07-21", monto:9000,  _folioCorte:"RCE-3" },
    { id:"m1", fecha:"2026-07-18", monto:63175 },                      // cierre tecleado a mano
  ];
  const r = S.cortesManualesSospechosos(cortes, "2026-07-01", "2026-07-31");
  assert.equal(r.hallazgos.length, 1);
  assert.equal(r.hallazgos[0].id, "m1");
  assert.equal(r.hallazgos[0].dentroDelTramo, true);
  assert.equal(r.hallazgos[0].mismoDia, true, "ese dia YA tiene cortes importados");
  close(r.montoImportado, 31000);
  close(r.montoManual, 63175);
});
t("si no hay cortes importados no se acusa a nadie", () => {
  const r = S.cortesManualesSospechosos([{ id:"m1", fecha:"2026-07-18", monto:63175 }], "", "");
  assert.equal(r.hallazgos.length, 1, "se lista");
  assert.equal(r.hallazgos[0].dentroDelTramo, false, "pero NO como doble conteo: no hay tramo importado");
});
t("un global POSTERIOR al ultimo corte importado tambien queda fuera del tramo", () => {
  const r = S.cortesManualesSospechosos([
    { id:"i1", fecha:"2026-07-11", monto:10000, _folioCorte:"RCE-1" },
    { id:"i2", fecha:"2026-07-20", monto:12000, _folioCorte:"RCE-2" },
    { id:"m1", fecha:"2026-07-28", monto:50000 },
  ], "2026-07-01", "2026-07-31");
  assert.equal(r.hallazgos.length, 1);
  assert.equal(r.hallazgos[0].posicion, "despues");
  assert.equal(r.hallazgos[0].dentroDelTramo, false, "fuera del tramo no es doble conteo");
});
t("sin ningun corte importado, la posicion es sin_tramo: no hay contra que comparar", () => {
  const r = S.cortesManualesSospechosos([{ id:"m1", fecha:"2026-07-18", monto:63175 }], "", "");
  assert.equal(r.hallazgos[0].posicion, "sin_tramo");
  assert.equal(r.hallazgos[0].dentroDelTramo, false);
});
t("solo con cortes importados no hay hallazgos", () => {
  const r = S.cortesManualesSospechosos([{ id:"i1", fecha:"2026-07-18", monto:10000, _folioCorte:"RCE-1" }], "", "");
  assert.deepEqual(r.hallazgos, []);
});
t("el diagnostico respeta el periodo pedido", () => {
  const cortes = [
    { id:"i1", fecha:"2026-07-18", monto:10000, _folioCorte:"RCE-1" },
    { id:"m1", fecha:"2026-06-30", monto:5000 },                       // fuera del rango
  ];
  assert.deepEqual(S.cortesManualesSospechosos(cortes, "2026-07-01", "2026-07-31").hallazgos, []);
});

// Antes se guardaba SOLO el folio, asi que un egreso excluido desaparecia sin dejar importe ni
// concepto: el reporte no podia explicar su propio faltante.
t("un excluido con detalle dice cuanto y por que", () => {
  const st = { cortesIgnorados:[
    { folio:"EGR-a", fecha:"2026-07-22", concepto:"PAGO SEM ING FRANCISCO", monto:20000,
      motivo:"Mismo importe en fecha cercana", por:"Diana", ts:"2026-08-01T10:00:00Z" },
  ]};
  const r = S.egresosExcluidos(st);
  assert.equal(r.length, 1);
  close(r[0].monto, 20000);
  assert.equal(r[0]._sinDetalle, false);
});
t("los excluidos viejos (solo folio) se siguen leyendo, marcados como sin detalle", () => {
  const st = { cortesIgnorados:["EGR-viejo", { folio:"EGR-nuevo", monto:500 }] };
  const r = S.egresosExcluidos(st);
  assert.equal(r.length, 2);
  assert.equal(r[0]._sinDetalle, true, "del viejo no se sabe el monto");
  assert.equal(r[0].monto, null);
});
// REGRESIÓN REAL: mergeEstados hacía [...new Set(...map(String))] sobre esta lista. Con los
// renglones nuevos (objetos), String() da "[object Object]": el Set los colapsaba en UNO, se
// perdía el detalle de todos, y sus folios dejaban de coincidir — así que los egresos ya
// descartados volvían a ofrecerse como nuevos, listos para contarse dos veces.
t("fusionar excluidos NO los colapsa en [object Object]", () => {
  const a = [{ folio:"EGR-a", monto:20000, ts:"2026-08-01T10:00:00Z" }];
  const b = [{ folio:"EGR-b", monto:500,   ts:"2026-08-01T11:00:00Z" }];
  const r = S._unirIgnorados(a, b);
  assert.equal(r.length, 2, "dos folios distintos siguen siendo dos");
  assert.deepEqual(r.map(S.folioDeIgnorado).sort(), ["EGR-a", "EGR-b"]);
  assert.ok(r.every(x => typeof x !== "string"), "conservan el detalle");
});
t("el mismo folio en los dos dispositivos no se duplica", () => {
  const r = S._unirIgnorados([{ folio:"EGR-a", monto:100, ts:"2026-08-01T10:00:00Z" }],
                             [{ folio:"EGR-a", monto:100, ts:"2026-08-02T10:00:00Z" }]);
  assert.equal(r.length, 1);
  assert.equal(r[0].ts, "2026-08-02T10:00:00Z", "gana el más reciente");
});
t("un folio suelto viejo no pisa al renglón con detalle", () => {
  const r = S._unirIgnorados(["EGR-a"], [{ folio:"EGR-a", monto:33000, ts:"2026-08-02T10:00:00Z" }]);
  assert.equal(r.length, 1);
  assert.equal(typeof r[0], "object", "gana el que trae el importe");
  close(r[0].monto, 33000);
  // y en el otro orden
  const r2 = S._unirIgnorados([{ folio:"EGR-a", monto:33000 }], ["EGR-a"]);
  assert.equal(typeof r2[0], "object");
});
t("mergeEstados conserva el detalle de los excluidos", () => {
  const remote = { weeks:[], cortesIgnorados:[{ folio:"EGR-a", monto:20000, ts:"2026-08-01T10:00:00Z" }] };
  const local  = { weeks:[], cortesIgnorados:["EGR-b"] };
  const m = S.mergeEstados(remote, local);
  assert.equal(m.cortesIgnorados.length, 2);
  assert.ok(m.cortesIgnorados.some(x => typeof x === "object" && x.monto === 20000),
            "el renglón con importe sobrevive al sync");
});
t("foliosCorteIgnorados devuelve folios, no [object Object]", () => {
  S.state = { budget:{}, weeks:[], cortesIgnorados:["EGR-viejo", { folio:"EGR-nuevo", monto:500 }] };
  const f = S.foliosCorteIgnorados();
  assert.ok(f.has("EGR-viejo") && f.has("EGR-nuevo"), "los dos formatos se reconocen");
  assert.ok(!f.has("[object Object]"), "nunca la cadena basura");
});

t("folioDeIgnorado lee las dos formas", () => {
  assert.equal(S.folioDeIgnorado("EGR-a"), "EGR-a");
  assert.equal(S.folioDeIgnorado({ folio:"EGR-b" }), "EGR-b");
});
t("sin nada excluido, cero", () => {
  assert.deepEqual(S.egresosExcluidos({}), []);
});

console.log("\n== conciliación SAT: el folio se compara contra la FACTURA, no contra el UUID ==");
const UUID_A = "BC46CB99-12D7-E945-0000-000000002450";
t("un folio corto no se empareja con un UUID que lo contenga por casualidad", () => {
  // Bug real: "245" son dígitos hexadecimales, así que aparecía dentro de casi cualquier UUID y
  // el MISMO gasto de $36,195 salía emparejado con cuatro CFDI de proveedores distintos.
  S.state.weeks = [{ id: "1", gastos: [
    { id: "1", factura: "245", importe: 36195, fecha: "2026-07-09", proveedor: "OTRO" },
  ]}];
  const r = S.conciliarSAT([
    { uuid: UUID_A, folio: UUID_A, serie: "A", folioComp: "9001",
      proveedor: "GETNET", fecha: "2026-07-31", total: 1406.34, tipo: "I" },
  ], "", "", "");
  assert.equal(r.diferencias.length, 0, "no debe inventar una diferencia de monto");
  assert.equal(r.faltantes.length, 1, "el CFDI queda como faltante, que es la verdad");
});
t("el folio real de la factura sí empareja, con o sin guiones", () => {
  S.state.weeks = [{ id: "1", gastos: [
    { id: "1", factura: "PBAL-31832", importe: 5940, fecha: "2026-07-28", proveedor: "POLLO BAL" },
  ]}];
  const r = S.conciliarSAT([
    { uuid: "AAAAAAAA-1111-2222-3333-444444444444", folio: "AAAAAAAA-1111-2222-3333-444444444444",
      serie: "", folioComp: "PBAL31832", proveedor: "POLLO BAL", fecha: "2026-07-28", total: 5940, tipo: "I" },
  ], "", "", "");
  assert.equal(r.conciliadas.length, 1, "cuadra por folio pese al guion");
  assert.equal(r.faltantes.length, 0);
});
t("una diferencia de monto REAL sí se reporta, con el gasto que le toca", () => {
  S.state.weeks = [{ id: "1", gastos: [
    { id: "1", factura: "F6533", importe: 10943.85, fecha: "2026-07-11", proveedor: "ASAEL" },
  ]}];
  const r = S.conciliarSAT([
    { uuid: "BBBBBBBB-1111-2222-3333-444444444444", folio: "BBBBBBBB-1111-2222-3333-444444444444",
      serie: "", folioComp: "F6533", proveedor: "ASAEL", fecha: "2026-07-11", total: 12000, tipo: "I" },
  ], "", "", "");
  assert.equal(r.diferencias.length, 1);
  close(r.diferencias[0].gastoCICSA.importe, 10943.85, 0.01);
  close(r.diferencias[0].diferencia, 1056.15, 0.01);
});

console.log("\n== nómina timbrada: agrupar por corrida y registrar el BRUTO ==");
const NOM = (fecha, per, ded, otros, total) =>
  ({ tipo: "N", fecha, total, nomina: { percepciones: per, deducciones: ded, otrosPagos: otros } });
t("los recibos se agrupan por corrida, no uno por trabajador", () => {
  // Julio real: 58 recibos en 5 corridas. Registrar 58 gastos sería inservible.
  const r = S.corridasDeNomina([
    NOM("2026-07-04", 1000, 10, 0, 990), NOM("2026-07-04", 2000, 20, 0, 1980),
    NOM("2026-07-10", 1500, 15, 0, 1485),
  ]);
  assert.equal(r.length, 2, "dos corridas");
  assert.equal(r[0].recibos, 2);
  close(r[0].bruto, 3000, 0.01);
  close(r[0].neto, 2970, 0.01);
});
t("el importe es el BRUTO, no el neto: las retenciones también salen de la caja", () => {
  const r = S.corridasDeNomina([NOM("2026-07-04", 124365.74, 719.13, 2.59, 123649.20)]);
  close(r[0].bruto, 124365.74, 0.01);
  close(r[0].neto, 123649.20, 0.01);
  assert.ok(r[0].bruto > r[0].neto, "el bruto es mayor");
});
t("solo entran los CFDI de nómina, y no los descartados", () => {
  const r = S.corridasDeNomina([
    NOM("2026-07-04", 1000, 0, 0, 1000),
    { tipo: "I", fecha: "2026-07-04", total: 5000 },
    { ...NOM("2026-07-04", 9999, 0, 0, 9999), ignorado: true },
  ]);
  assert.equal(r.length, 1);
  close(r[0].bruto, 1000, 0.01);
});
t("un recibo sin complemento se cuenta aparte, para poder avisar", () => {
  const r = S.corridasDeNomina([
    NOM("2026-07-04", 1000, 0, 0, 1000),
    { tipo: "N", fecha: "2026-07-04", total: 500 },   // guardado antes de leer el complemento
  ]);
  assert.equal(r[0].recibos, 2);
  assert.equal(r[0].sinDesglose, 1, "se avisa que falta desglose");
  close(r[0].bruto, 1000, 0.01, "no se inventa el bruto que falta");
});
t("el rango de fechas se respeta", () => {
  const cfdis = [NOM("2026-06-30", 100, 0, 0, 100), NOM("2026-07-15", 200, 0, 0, 200)];
  assert.equal(S.corridasDeNomina(cfdis, "2026-07-01", "2026-07-31").length, 1);
});
t("las corridas salen en orden cronológico", () => {
  const r = S.corridasDeNomina([NOM("2026-07-30", 1, 0, 0, 1), NOM("2026-07-04", 1, 0, 0, 1)]);
  assert.deepEqual(r.map(c => c.fecha), ["2026-07-04", "2026-07-30"]);
});
t("una corrida ya registrada se reconoce: duplicar una nómina descuadra el mes", () => {
  const gastos = [{ id: "1", _nominaCorrida: "2026-07-04", importe: 124365.74 }];
  assert.ok(S.corridaNominaRegistrada("2026-07-04", gastos));
  assert.ok(!S.corridaNominaRegistrada("2026-07-10", gastos));
  assert.ok(!S.corridaNominaRegistrada("", gastos), "sin fecha no se da por registrada");
});
t("cada renglón sabe lo que pesa en el Total: descuento e impuestos, los suyos", () => {
  const c = S._cfdiConceptos(`<cfdi:Comprobante><cfdi:Conceptos>
    <cfdi:Concepto Descripcion="Queso > 1 kg" Importe="100.00" Descuento="10.00"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="90" Impuesto="002" TipoFactor="Tasa" Importe="14.40"/><cfdi:Traslado Impuesto="003" Importe="7.20"/></cfdi:Traslados><cfdi:Retenciones><cfdi:Retencion Importe="1.60"/></cfdi:Retenciones></cfdi:Impuestos><cfdi:ComplementoConcepto><t:Tercero><t:Impuestos><t:Traslado Importe="999"/></t:Impuestos></t:Tercero></cfdi:ComplementoConcepto></cfdi:Concepto>
    <cfdi:Concepto Descripcion='Exento' Importe='50'><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado TipoFactor="Exento"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto>
    <cfdi:Concepto Descripcion="Sin objeto" Importe="5"/>
    <cfdi:Concepto Descripcion="Queso > 1 kg" Importe="1"/>
  </cfdi:Conceptos><cfdi:Impuestos TotalImpuestosTrasladados="21.60"><cfdi:Traslados><cfdi:Traslado Importe="21.60"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Comprobante>`);
  assert.deepEqual([...c.map(x => x.neto)], [110, 50, 5, 1], "los impuestos globales del comprobante no se suman otra vez al último");
  const iva = '<Impuestos><Traslados><Traslado Importe="16"/></Traslados></Impuestos></Concepto>';
  assert.deepEqual([...S._cfdiConceptos('<Concepto Descripcion="a" Importe="100"></Concepto><Concepto Descripcion="a" Importe="100">' + iva).map(x => x.neto)], [100, 116],
    "dos renglones idénticos por fuera: cada uno con SUS impuestos");
  assert.equal(c[0].desc, "Queso > 1 kg", "un «>» dentro de las comillas no corta la etiqueta");
  assert.equal(c[0].importe, 100, "el importe comercial, del que sale el precio, no cambia");
});
t("los conceptos guardados topan en 300; para dividir se leen todos", () => {
  const xml = "<Conceptos>" + '<Concepto Descripcion="a" Importe="1"/>'.repeat(320) + "</Conceptos>";
  assert.equal(S._cfdiConceptos(xml).length, 300);
  assert.equal(S._cfdiConceptos(xml, Infinity).length, 320);
});
t("el complemento de nómina se lee del XML", () => {
  const xml = '<cfdi:Comprobante Total="123649.20"><nomina12:Nomina TotalPercepciones="124365.74" TotalDeducciones="719.13" TotalOtrosPagos="2.59"/></cfdi:Comprobante>';
  const n = S._cfdiNomina(xml);
  close(n.percepciones, 124365.74, 0.01);
  close(n.deducciones, 719.13, 0.01);
  close(n.otrosPagos, 2.59, 0.01);
  assert.equal(S._cfdiNomina('<cfdi:Comprobante Total="100"/>'), null, "una factura normal no trae nómina");
});

console.log("\n== Buscador de CFDI guardados ==");
const _xmlPago = '<cfdi:Comprobante TipoDeComprobante="P" Total="0" Fecha="2026-11-18T10:00:00">'+
  '<cfdi:Emisor Rfc="AFZ010101AAA" Nombre="AFIANZADORA DE PRUEBA COMPAÑIA DE GARANTIAS"/>'+
  '<cfdi:Complemento><pago20:Pagos Version="2.0"><pago20:Totales MontoTotalPagos="300.50"/>'+
  '<pago20:Pago FechaPago="2026-11-17T12:00:00" Monto="200.25"><pago20:DoctoRelacionado IdDocumento="aaaa1111-0000-0000-0000-000000000001" Serie="F" Folio="77" ImpPagado="200.25"/></pago20:Pago>'+
  '<pago20:Pago FechaPago="2026-11-17T12:00:00" Monto="100.25"><pago20:DoctoRelacionado IdDocumento="AAAA1111-0000-0000-0000-000000000002" Folio="78" ImpPagado="100.25"/></pago20:Pago>'+
  '</pago20:Pagos><tfd:TimbreFiscalDigital UUID="PPPP0000-0000-0000-0000-000000000001"/></cfdi:Complemento></cfdi:Comprobante>';
t("complemento de pago: se lee lo pagado y las facturas que salda (el Total del CFDI es 0)", () => {
  const p = S._cfdiPago(_xmlPago);
  assert.equal(p.monto, 300.5, "suma de los <Pago>, no el <Totales> ni el Total 0");
  assert.equal(p.fechaPago, "2026-11-17");
  assert.equal(p.doctos.length, 2);
  assert.equal(p.doctos[0].uuid, "AAAA1111-0000-0000-0000-000000000001", "el UUID se normaliza a mayúsculas");
  assert.equal(p.doctos[0].serie + p.doctos[0].folio, "F77");
  assert.equal(p.doctos[1].pagado, 100.25);
  assert.equal(S._cfdiPago('<cfdi:Comprobante Total="100" MetodoPago="PUE"/>'), null, "una factura no trae <Pago>");
  const c = S.parseCFDIXML(_xmlPago);
  assert.equal(c.tipo, "P"); assert.equal(c.total, 0, "el total sigue siendo el del CFDI: no se toca la conciliación");
  assert.equal(c.pago.monto, 300.5);
  const f = S.parseCFDIXML('<cfdi:Comprobante TipoDeComprobante="I" Total="50"><tfd:TimbreFiscalDigital UUID="X-1"/></cfdi:Comprobante>');
  assert.equal(f.pago, null, "solo los complementos llevan pago");
});
const _bCfdis = () => [
  { uuid:"I-1", tipo:"I", fecha:"2026-11-03", mes:"2026-11", proveedor:"ASEGURADORA UNO", rfc:"ASE010101AAA", total:10421.81, serie:"A", folioComp:"55", conceptos:[{desc:"Prima Neta póliza flotilla"}] },
  { uuid:"I-2", tipo:"I", fecha:"2026-10-20", mes:"2026-10", proveedor:"AFIANZADORA DE PRUEBA COMPAÑIA DE GARANTIAS", rfc:"AFZ010101AAA", total:200.25, serie:"F", folioComp:"77", conceptos:[{desc:"Fianza de cumplimiento"}] },
  { uuid:"I-3", tipo:"I", fecha:"2026-11-10", mes:"2026-11", proveedor:"ABARROTES DOS", rfc:"ABA010101AAA", total:957.40, conceptos:[{desc:"Huevo blanco 1 kg"}] },
  { uuid:"PPPP0000-0000-0000-0000-000000000001", tipo:"P", fecha:"2026-11-18", mes:"2026-11", proveedor:"AFIANZADORA DE PRUEBA COMPAÑIA DE GARANTIAS", rfc:"AFZ010101AAA", total:0,
    pago:{ monto:300.5, fechaPago:"2026-11-17", doctos:[{uuid:"I-2", serie:"F", folio:"77", pagado:200.25}, {uuid:"OTRO-MES", serie:"", folio:"78", pagado:100.25}] } },
  { uuid:"P-VIEJO", tipo:"P", fecha:"2026-11-20", mes:"2026-11", proveedor:"ASEGURADORA UNO", total:0 },
  { uuid:"N-1", tipo:"N", fecha:"2026-11-06", mes:"2026-11", proveedor:"CICSA", rfc:"CIC010101AAA", nombreReceptor:"LUIS DELGADO MARTÍNEZ", rfcReceptor:"DELM850102PP1", total:2205.40 },
  { uuid:"N-2", tipo:"N", fecha:"2026-11-13", mes:"2026-11", proveedor:"CICSA", rfc:"CIC010101AAA", nombreReceptor:"ANA PÉREZ", rfcReceptor:"PEAA900101AA1", total:1705.20 },
  { uuid:"N-3", tipo:"N", fecha:"2026-10-30", mes:"2026-10", proveedor:"CICSA", rfc:"CIC010101AAA", nombreReceptor:"ANA PÉREZ", total:1700 },
];
const _bIds = r => r.items.map(c => c.uuid);
t("buscador: «nóminas fiscales» + noviembre trae solo los recibos de nómina del mes", () => {
  const cf = _bCfdis();
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"nominas fiscales", mes:"2026-11" })), ["N-1","N-2"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"nóminas fiscales de noviembre" })), ["N-1","N-2"], "el mes escrito también filtra");
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { tipo:"N", mes:"2026-11" })), ["N-1","N-2"], "por tipo, sin texto");
  const r = S.buscarCfdis(cf, { tipo:"N", mes:"2026-11" });
  close(r.total, 3910.60, 0.001);
});
t("buscador: «fianzas pagadas» encuentra el complemento de la afianzadora con lo que pagó", () => {
  const r = S.buscarCfdis(_bCfdis(), { texto:"fianzas pagadas", mes:"2026-11" });
  assert.deepEqual(_bIds(r), ["PPPP0000-0000-0000-0000-000000000001"]);
  close(r.total, 300.5, 0.001);
  assert.deepEqual(_bIds(S.buscarCfdis(_bCfdis(), { texto:"fianza" })), ["I-2","PPPP0000-0000-0000-0000-000000000001"], "la factura de la fianza y su pago");
});
t("buscador: importes exactos, aproximados y por rango; también lo pagado en un complemento", () => {
  const cf = _bCfdis();
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"957" })), ["I-3"], "957 encuentra 957.40");
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"957.40" })), ["I-3"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"957.41" })), [], "con centavos es exacto");
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"950 - 1000" })), ["I-3"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"$1,700-$1,705.20" })), ["N-3","N-2"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"100.25" })), ["PPPP0000-0000-0000-0000-000000000001"], "lo pagado a una factura del complemento");
});
t("buscador: proveedor, RFC, folio, UUID, conceptos y trabajador, sin acentos ni mayúsculas", () => {
  const cf = _bCfdis();
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"abarrotes" })), ["I-3"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"aba010101aaa" })), ["I-3"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"A55" })), ["I-1"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"huevo" })), ["I-3"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"martinez" })), ["N-1"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"pppp0000" })), ["PPPP0000-0000-0000-0000-000000000001"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"06/11/2026" })), ["N-1"]);
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"F77" })), ["I-2","PPPP0000-0000-0000-0000-000000000001"], "el complemento hereda el folio que salda");
  assert.equal(S.buscarCfdis(cf, { texto:"" }).n, cf.length, "sin filtros trae todo (la pantalla no busca vacío)");
});
t("buscador: el complemento sin datos de pago no suma $0 escondido, se cuenta aparte", () => {
  const r = S.buscarCfdis(_bCfdis(), { tipo:"P" });
  assert.equal(r.n, 2); assert.equal(r.sinMonto, 1); close(r.total, 300.5, 0.001);
  assert.equal(S.montoCfdi({ tipo:"P", total:0 }), null);
  assert.equal(S.montoCfdi({ tipo:"I", total:"12.5" }), 12.5);
});
t("buscador: la categoría del gasto capturado también se busca, y la heredan los complementos", () => {
  const cf = _bCfdis();
  const gastos = [{ id:"g1", proveedor:"AFIANZADORA DE PRUEBA", factura:"F77", importe:200.25, categoria:"Fianzas" },
                  { id:"g2", proveedor:"X", factura:"otro-mes", cfdiUuid:"OTRO-MES", categoria:"Seguros Vehículos" }];
  const ligas = S.ligarCfdisConGastos(cf, gastos);
  assert.deepEqual(ligas.get("I-2").map(g => g.id), ["g1"], "por folio + proveedor, igual que la conciliación");
  assert.deepEqual(ligas.get("OTRO-MES").map(g => g.id), ["g2"], "una factura de otro mes, por UUID");
  assert.deepEqual(_bIds(S.buscarCfdis(cf, { texto:"vehiculos" }, ligas)), ["PPPP0000-0000-0000-0000-000000000001"]);
});
t("buscador: el estado en Egresos dice capturado, falta, corrida o qué pagó el complemento", () => {
  const cf = _bCfdis();
  const gastos = [{ id:"g1", proveedor:"AFIANZADORA DE PRUEBA", factura:"F77", importe:200.25, categoria:"Fianzas" },
                  { id:"c1", proveedor:"NÓMINA TIMBRADA", _nominaCorrida:"2026-11-13", importe:9999 }];
  const ligas = S.ligarCfdisConGastos(cf, gastos);
  const por = id => cf.find(c => c.uuid === id);
  assert.equal(S.estadoCfdiEnGastos(por("I-2"), ligas, gastos).clase, "capturado");
  assert.equal(S.estadoCfdiEnGastos(por("I-3"), ligas, gastos).clase, "falta");
  assert.equal(S.estadoCfdiEnGastos(por("N-2"), ligas, gastos).clase, "corrida");
  assert.equal(S.estadoCfdiEnGastos(por("N-1"), ligas, gastos).clase, "falta");
  const p = S.estadoCfdiEnGastos(por("PPPP0000-0000-0000-0000-000000000001"), ligas, gastos);
  assert.equal(p.clase, "complemento");
  assert.deepEqual(p.doctos.map(d => d.gastos.length), [1, 0], "la factura F77 ya está; la otra falta");
  assert.ok(S.estadoCfdiEnGastos(por("P-VIEJO"), ligas, gastos).sinDatos, "subido antes de leer el pago");
  assert.equal(S.estadoCfdiEnGastos({ ...por("I-3"), ignorado:true }, ligas, gastos).clase, "descartado");
  assert.equal(S.estadoCfdiEnGastos({ uuid:"V", tipo:"I", rfc:"CIC010101AAA", total:5 }, ligas, gastos, "CIC010101AAA").clase, "propio");
});
t("buscador: la factura que salda un complemento se reconoce por folio + proveedor aunque sea de otro mes", () => {
  const comp = _bCfdis().find(c => c.tipo === "P" && c.pago);
  const d = comp.pago.doctos[1];   // folio 78, no está en el almacén
  const g = { id:"g9", proveedor:"Afianzadora de Prueba", factura:"78", importe:100.25, categoria:"Fianzas" };
  assert.deepEqual(S.gastosDeDoctoPagado(d, comp, new Map(), [g]).map(x => x.id), ["g9"]);
  assert.deepEqual(S.gastosDeDoctoPagado(d, comp, new Map(), [{ ...g, proveedor:"OTRO PROVEEDOR" }]), [], "mismo folio de otro proveedor no es esa factura");
  assert.deepEqual(S.gastosDeDoctoPagado(d, comp, new Map(), [g, { ...g, id:"g10" }]), [], "dos candidatos: no se adivina");
});
t("buscador: los sinónimos del giro, el importe sin centavos y el pago solo en complementos", () => {
  const solo = [{ uuid:"P-G", tipo:"P", fecha:"2026-11-18", mes:"2026-11", proveedor:"COMPAÑIA DE GARANTIAS DEL NORTE", total:0, pago:{ monto:10, doctos:[] } }];
  assert.equal(S.buscarCfdis(solo, { texto:"fianza" }).n, 1, "una afianzadora no siempre dice «fianza» en su nombre");
  const f = [{ uuid:"I-9", tipo:"I", fecha:"2026-11-01", total:957.60 }];
  assert.equal(S.buscarCfdis(f, { texto:"957" }).n, 1, "957 incluye 957.60: se escribe lo que se ve antes del punto");
  assert.equal(S.buscarCfdis(f, { texto:"958" }).n, 0);
  const x = S.parseCFDIXML('<cfdi:Comprobante TipoDeComprobante="I" Total="50"><x:Pago Monto="5"/><tfd:TimbreFiscalDigital UUID="X-2"/></cfdi:Comprobante>');
  assert.equal(x.pago, null, "una factura nunca lleva datos de pago, aunque traiga una etiqueta parecida");
});
t("proveedores: el nombre del XML se lleva al oficial fusionado en Proveedores", () => {
  const al = { "ONUS COMERCIAL, SA DE CV": ["CARNE MART", "ONUS COMERCIAL"] };
  assert.equal(S.proveedorOficial("ONUS COMERCIAL", al), "ONUS COMERCIAL, SA DE CV");
  assert.equal(S.proveedorOficial("Carne Mart", al), "ONUS COMERCIAL, SA DE CV", "sin importar mayúsculas");
  assert.equal(S.proveedorOficial("ONUS COMERCIAL SA DE CV", al), "ONUS COMERCIAL, SA DE CV", "ni la puntuación");
  assert.equal(S.proveedorOficial("ONUS COMERCIALIZADORA", al), "ONUS COMERCIALIZADORA", "un nombre parecido no se fusiona solo");
  assert.equal(S.proveedorOficial("", al), "");
  assert.equal(S.proveedorOficial("X", {}), "X");
});
t("Gmail: «Hoy» busca desde la medianoche local, y N días desde la medianoche de hace N días", () => {
  const ahora = new Date(2026, 11, 9, 19, 30).getTime();     // 9 dic, 19:30 hora local
  assert.equal(S.inicioBusquedaGmail(0, ahora), Math.floor(new Date(2026, 11, 9, 0, 0).getTime() / 1000));
  assert.equal(S.inicioBusquedaGmail(1, ahora), Math.floor(new Date(2026, 11, 8, 0, 0).getTime() / 1000));
  assert.equal(S.inicioBusquedaGmail(7, ahora), Math.floor(new Date(2026, 11, 2, 0, 0).getTime() / 1000));
  assert.equal(S.inicioBusquedaGmail(3, new Date(2026, 0, 2, 8).getTime()), Math.floor(new Date(2025, 11, 30).getTime() / 1000), "cruza de año");
});
t("Gmail: la pantalla ofrece «Hoy» y manda el inicio del día al servidor", () => {
  assert.ok(/<option value="0">Hoy<\/option>/.test(html));
  assert.ok(/after_ts:inicioBusquedaGmail\(days\)/.test(html));
  assert.ok(!/parseInt\(document\.getElementById\("gmailDays"\)\.value,10\)\|\|30/.test(html), "«Hoy» vale 0 y `||30` lo convertía en 30 días");
});
t("semana de presupuesto: la factura conserva su fecha; Presupuesto usa la semana guardada elegida", () => {
  const g = { id:"1", fecha:"2026-12-04", proveedor:"ONUS", importe:100 };
  assert.equal(S.fechaPresupuestal(g), "2026-12-04", "sin asignar, la de la factura");
  assert.ok(S.asignarSemanaPresupuesto(g, "2026-11-16", "Francisco", "2026-11-22"));
  assert.equal(g.fecha, "2026-12-04", "la fecha fiscal NO se toca");
  assert.equal(S.fechaPresupuestal(g), "2026-11-16");
  assert.equal(g.semanaPresupPor, "Francisco"); assert.ok(g.semanaPresupTs);
  assert.ok(S.asignarSemanaPresupuesto(g, "2026-11-30", "x", "2026-12-06"), "elegir la semana que contiene su factura la quita");
  assert.equal(g.semanaPresup, undefined); assert.equal(g.semanaPresupPor, undefined);
  assert.ok(S.asignarSemanaPresupuesto(g, "2026-12-07", "x", "2026-12-13"), "una semana guardada POSTERIOR sí: una factura vieja pagada esta semana");
  assert.equal(S.fechaPresupuestal(g), "2026-12-07");
  assert.ok(S.asignarSemanaPresupuesto(g, ""), "«Su factura» la quita");
  assert.equal(g.semanaPresup, undefined);
  assert.ok(!S.asignarSemanaPresupuesto(g, "2026-03-02", "x", "2026-03-08"), "a más de 120 días no es la semana del pago");
  assert.ok(!S.asignarSemanaPresupuesto(g, "basura"));
  assert.equal(S.fechaPresupuestal({ fecha:"2026-12-04", semanaPresup:"2026-06-01" }), "2026-12-04", "un dato fuera de regla se ignora");
  assert.equal(S.fechaPresupuestal({ fecha:"2026-12-04", semanaPresup:"basura" }), "2026-12-04");
});
t("semana de presupuesto: lo de una mensual se cuenta en el mes de su semana de presupuesto", () => {
  const gastos = [{ id:"a", fecha:"2026-12-02", categoria:"Renta", importe:500, semanaPresup:"2026-11-23" },
                  { id:"b", fecha:"2026-12-03", categoria:"Renta", importe:70 }];
  assert.equal(S.gastoCatEnRango("Renta", "2026-11-01", "2026-11-30", gastos), 500);
  assert.equal(S.gastoCatEnRango("Renta", "2026-12-01", "2026-12-31", gastos), 70);
});
t("semana de presupuesto: el selector ofrece las últimas 8 semanas guardadas, más la ya elegida", () => {
  const sem = [];
  for (let i = 0; i < 12; i++) { const d = new Date(2026, 11, 7 - 7*i, 12); const w = S.semanaCalendario(d); sem.push({ id:"w"+i, ini:w.ini, fin:w.fin, label:"Semana "+i }); }
  sem.reverse();   // state.weeks se guarda de la más vieja a la más nueva
  sem.push({ id:"vieja", label:"Semana sin rango", gastos:[] });
  const g = { id:"1", fecha:"2026-12-04" };
  const ops = S.semanasGuardadasPresup(sem, g);
  assert.equal(ops.length, 8, "las últimas 8 que tienen rango");
  assert.equal(ops[0].ini, "2026-12-07", "de la más reciente a la más vieja");
  assert.ok(ops.find(w => w.ini === "2026-11-30").contieneFactura, "marca la de su factura");
  assert.ok(!ops.some(w => w.elegida));
  const vieja = { id:"2", fecha:"2026-12-04", semanaPresup: sem[1].ini };
  const ops2 = S.semanasGuardadasPresup(sem, vieja);
  assert.equal(ops2.length, 9, "la elegida, aunque ya no esté entre las 8, sigue a la vista");
  assert.ok(ops2[8].elegida);
});
t("semana de presupuesto: pagado con cotización y facturado después, se queda en la semana del pago", () => {
  const g = { id:"c", fecha:"2026-12-10", proveedor:"ONUS", factura:"0000277", importe:9533.73 };
  assert.ok(S.aplicarFechaDelXml(g, "2026-12-29", "UUID-1"));
  assert.equal(g.fecha, "2026-12-29", "la fecha fiscal es la del XML");
  assert.equal(S.fechaPresupuestal(g), "2026-12-10", "el presupuesto, el día en que se pagó (su semana)");
  assert.ok(g.semanaPresupAuto);
  assert.ok(S.regresarFechaAntesDelXml(g));
  assert.equal(g.fecha, "2026-12-10"); assert.equal(g.semanaPresup, undefined, "deshacer el XML quita lo que puso");
  const mismaSemana = { id:"d", fecha:"2026-12-08" };
  S.aplicarFechaDelXml(mismaSemana, "2026-12-11", "U2");
  assert.equal(mismaSemana.semanaPresup, undefined, "misma semana: nada que guardar");
  const haciaAtras = { id:"e", fecha:"2026-12-20" };
  S.aplicarFechaDelXml(haciaAtras, "2026-12-04", "U3");
  assert.equal(haciaAtras.semanaPresup, undefined, "si el XML es ANTERIOR, manda el XML también en presupuesto");
  const malLeida = { id:"m", fecha:"2026-03-10" };
  S.aplicarFechaDelXml(malLeida, "2026-12-10", "U5");
  assert.equal(malLeida.semanaPresup, undefined, "nueve meses antes no es un ticket: es una fecha mal leída");
  const aMano = { id:"f", fecha:"2026-12-10", semanaPresup:"2026-11-23", semanaPresupPor:"Francisco" };
  S.aplicarFechaDelXml(aMano, "2026-12-29", "U4");
  assert.equal(aMano.semanaPresup, "2026-11-23", "lo elegido a mano no se pisa");
  S.regresarFechaAntesDelXml(aMano);
  assert.equal(aMano.semanaPresup, "2026-11-23", "y deshacer el XML tampoco lo borra");
});
t("semana de presupuesto: Presupuesto, su detalle y la barra del Resumen la usan; Gastos y SAT no", () => {
  assert.ok(/const totals=totalesPorCatPresup\(\)/.test(_cuerpoDe("renderPresupuesto")), "las tarjetas");
  assert.ok(/gastos = gastosDelPeriodoPresup\(\)/.test(_cuerpoDe("renderDetallePresupuesto")));
  assert.ok(/totals = totalesPorCatPresup\(\)/.test(_cuerpoDe("renderDetallePresupuesto")));
  assert.ok(/partidasExpandidas\(gastosWkPresup\)/.test(_cuerpoDe("renderResumen")), "la barra de presupuesto del Resumen");
  assert.ok(!/fechaPresupuestal/.test(_cuerpoDe("gastosDelPeriodoSP")), "Gastos, Balance y Reportes siguen con la fecha fiscal");
  assert.ok(!/fechaPresupuestal/.test(_cuerpoDe("conciliarSAT")), "el SAT concilia por la fecha del XML");
});
t("semana de presupuesto: Auditoría la ofrece en la columna Fecha de cada gasto, con la fecha de factura intacta", () => {
  assert.ok(/<td>\$\{fmtDate\(g\.fecha\)\}\$\{selectorSemanaPresup\(g, true\)\}<\/td>/.test(_cuerpoDe("renderReportes")));
  const sel = _cuerpoDe("selectorSemanaPresup");
  assert.ok(/semanasGuardadasPresup\(state\.weeks, g\)/.test(sel), "las semanas son las GUARDADAS");
  assert.ok(/Su factura/.test(sel) && /Sem\. guardada/.test(sel));
  assert.ok(/split\("\|"\)/.test(_cuerpoDe("cambiarSemanaPresup")), "el valor trae inicio y fin de la semana");
});
t("facturas juntas: mismo proveedor y misma fecha, dos o más, dentro del periodo", () => {
  const g = (id, prov, fecha, imp, extra) => ({ id, proveedor:prov, fecha, importe:imp, factura:"F"+id, ...extra });
  const gastos = [g("3","ONUS COMERCIAL, SA DE CV","2026-12-04",300), g("1","Onus Comercial, SA de CV","2026-12-04",100),
                  g("2","ONUS COMERCIAL, SA DE CV","2026-12-04",200,{semanaPresup:"2026-11-23"}),
                  g("4","ONUS COMERCIAL, SA DE CV","2026-12-05",50), g("5","OTRO","2026-12-04",10),
                  g("6","NÓMINA","2026-12-04",1,{_nominaCorrida:"2026-12-04"}), g("7","NÓMINA","2026-12-04",1,{_nominaCorrida:"2026-12-04"}),
                  g("8","ONUS COMERCIAL, SA DE CV","2026-11-20",1), g("9","ONUS COMERCIAL, SA DE CV","2026-11-20",1)];
  const r = S.facturasJuntas(gastos, "2026-11-30", "2026-12-06");
  assert.equal(r.length, 1, "la corrida de nómina no es «facturas juntas»; las de otra semana tampoco");
  assert.deepEqual(r[0].gastos.map(x => x.id), ["1","2","3"], "ordenadas por folio");
  assert.equal(r[0].total, 600); assert.equal(r[0].repartidas, 1);
});
const _XML_CORREO = '<?xml version="1.0" encoding="UTF-8"?><cfdi:Comprobante TipoDeComprobante="I" Total="9876.00" SubTotal="10758.08" Fecha="2026-12-17T10:21:46">'+
  '<cfdi:Emisor Rfc="NWM9709244W4" Nombre="NUEVA WAL MART DE MEXICO"/><cfdi:Receptor Rfc="CIC190426SD4" Nombre="COMEDORES INDUSTRIALES DE CUAUHTÉMOC"/>'+
  '<cfdi:Conceptos><cfdi:Concepto Descripcion="HAMB ARRACH" Cantidad="16" ValorUnitario="285.42" Importe="4566.72" NoIdentificacion="000750627678159"/></cfdi:Conceptos>'+
  '<cfdi:Complemento><tfd:TimbreFiscalDigital UUID="F6E0FFCB-AA22-4BB8-81D8-FECAFDCBED63"/></cfdi:Complemento></cfdi:Comprobante>';
const _b64Utf8 = txt => Buffer.from(txt, "utf8").toString("base64");
t("Gmail: el XML completo del correo se recupera, con acentos, aunque el adjunto sea el PDF", () => {
  const xml = S.xmlDelCorreo({ mime_type:"application/pdf", data_b64:"JVBERi0=", xml_b64:_b64Utf8(_XML_CORREO) });
  assert.equal(xml, _XML_CORREO, "UTF-8 intacto: CUAUHTÉMOC no se vuelve basura");
  assert.equal(S.xmlDelCorreo({ mime_type:"application/xml", data_b64:_b64Utf8(_XML_CORREO) }), _XML_CORREO, "correo que solo trae el XML");
  assert.equal(S.xmlDelCorreo({ mime_type:"application/pdf", data_b64:"JVBERi0=" }), "", "sin XML no hay nada que guardar");
  assert.equal(S.xmlDelCorreo({ mime_type:"application/xml", data_b64:_b64Utf8("<html>no soy un CFDI</html>") }), "");
  assert.equal(S.xmlDelCorreo({ xml_b64:"%%%no-base64" }), "");
  assert.equal(S.xmlDelCorreo(null), "");
});
tAsyncQ("Gmail: al guardar, el CFDI del correo entra a SAT completo (con sus conceptos) por el mismo almacén", async () => {
  const guardados = [];
  const antes = sandbox.guardarCfdisEnStore;
  sandbox.guardarCfdisEnStore = async (l) => { guardados.push(...l); return { nuevos:l.length, existentes:0 }; };
  try {
    const c = await S.guardarCfdiDelCorreo(_XML_CORREO);
    assert.equal(guardados.length, 1);
    assert.equal(guardados[0].uuid, "F6E0FFCB-AA22-4BB8-81D8-FECAFDCBED63");
    assert.equal(guardados[0].rfcReceptor, "CIC190426SD4");
    assert.equal(guardados[0].conceptos[0].desc, "HAMB ARRACH", "los renglones van: de ahí sale Productos");
    assert.equal(guardados[0].conceptos[0].sku, "000750627678159");
    assert.equal(c.uuid, guardados[0].uuid);
    assert.equal(await S.guardarCfdiDelCorreo(""), null, "sin XML no se llama al almacén");
    assert.equal(guardados.length, 1);
    sandbox.guardarCfdisEnStore = async () => { throw new Error("sin red"); };
    assert.equal(await S.guardarCfdiDelCorreo(_XML_CORREO), null, "si la nube falla, el gasto no se detiene");
  } finally {
    sandbox.guardarCfdisEnStore = antes;
  }
});
t("Gmail: los dos caminos de guardado mandan el XML a SAT, y un XML solo ya no se sube a Storage", () => {
  assert.ok(/if\(_xmlGmail\) guardarCfdiDelCorreo\(_xmlGmail\);\s*registrarGmailRevisado\(_gmailPendienteCaptura, "capturado"\)/.test(script), "gasto normal");
  assert.ok(/if\(_xmlGmail\)guardarCfdiDelCorreo\(_xmlGmail\);registrarGmailRevisado\(_gmailPendienteCaptura,"capturado"\)/.test(script), "factura dividida");
  assert.ok(/_xmlGmail = xmlDelCorreo\(item\);/.test(_cuerpoDe("gmailProcessItem")), "se toma al abrir el correo, antes de soltar el adjunto");
  assert.ok(/_xmlGmail=""/.test(_cuerpoDe("limpiarCaptura")), "y no pasa a la siguiente captura");
  const sub = _cuerpoDe("subirRespaldoAStorage");
  assert.ok(/if\(\/xml\/i\.test\(String\(mimeType\|\|""\)\)\)\{[\s\S]*?gg\._respaldoXml = true;[\s\S]*?return \{ ok:true, xml:true \};/.test(sub), "Storage solo acepta PDF e imágenes");
  assert.ok(/if\(g\._respaldoXml\) return true;/.test(_cuerpoDe("tieneDocumento")));
  assert.ok(/delete item\.xml_b64;/.test(_cuerpoDe("_liberarAdjunto")));
});
t("buscador: guardar en la nube conserva lo pagado del complemento (y no lo pierde al resubir)", () => {
  const cuerpo = _cuerpoDe("guardarCfdisEnStore");
  assert.ok(/pago:\s*c\.pago\s*\|\|\s*prev\?\.pago\s*\|\|\s*null/.test(cuerpo));
});

console.log("\n== CFDI XML (conciliación SAT sin tokens) ==");
t("CFDI 4.0: extrae UUID, total (no SubTotal), fecha, RFC/nombre del EMISOR (no receptor)", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Serie="A" Folio="123" Fecha="2026-07-15T10:30:00" SubTotal="13967.33" Total="16201.10" Moneda="MXN">
  <cfdi:Emisor Rfc="CACX7605101P8" Nombre="ASAEL CRUZ"/>
  <cfdi:Receptor Rfc="XAXX010101000" Nombre="CICSA"/>
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" UUID="A1B2C3D4-1234-5678-9ABC-DEF012345678"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;
  const c = S.parseCFDIXML(xml);
  assert.ok(c, "debe parsear");
  close(c.total, 16201.10);                                  // Total, NO SubTotal
  assert.equal(c.fecha, "2026-07-15");                        // se recorta a YYYY-MM-DD
  assert.equal(c.rfc, "CACX7605101P8");                       // RFC del emisor, no del receptor
  assert.equal(c.proveedor, "ASAEL CRUZ");
  assert.equal(c.uuid, "A1B2C3D4-1234-5678-9ABC-DEF012345678");
  assert.equal(c.folio, c.uuid, "el folio de conciliación es el UUID");
});
t("CFDI 3.2 (atributos en minúscula) también se lee", () => {
  const xml = `<Comprobante total="500.00" fecha="2026-06-01T09:00:00" serie="B" folio="7"><Emisor rfc="AAA010101AAA" nombre="PROV UNO"/><Complemento><tfd:TimbreFiscalDigital UUID="U-2"/></Complemento></Comprobante>`;
  const c = S.parseCFDIXML(xml);
  assert.ok(c);
  close(c.total, 500.00);
  assert.equal(c.rfc, "AAA010101AAA");
  assert.equal(c.proveedor, "PROV UNO");
  assert.equal(c.uuid, "U-2");
});
// ── El ZIP del SAT se abre en el navegador ─────────────────────────────────────────
// Se arma un ZIP de verdad (cabeceras locales, directorio central y fin) con zlib de Node: lo que
// se prueba es el lector, no un ZIP de juguete. El CRC no se valida, así que va en cero.
function _zipDePrueba(entradas){
  const zlib = require("zlib"), locales = [], central = []; let off = 0;
  for(const e of entradas){
    const nombre = Buffer.from(e.nombre, "utf8"), crudo = Buffer.from(e.texto||"", "utf8");
    const metodo = e.carpeta ? 0 : (e.metodo == null ? 8 : e.metodo);
    const datos = metodo === 8 ? zlib.deflateRawSync(crudo) : crudo;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50,0); lh.writeUInt16LE(20,4); lh.writeUInt16LE(0x800,6); lh.writeUInt16LE(metodo,8);
    lh.writeUInt32LE(datos.length,18); lh.writeUInt32LE(crudo.length,22); lh.writeUInt16LE(nombre.length,26); lh.writeUInt16LE(0,28);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50,0); ch.writeUInt16LE(20,4); ch.writeUInt16LE(20,6); ch.writeUInt16LE(0x800,8); ch.writeUInt16LE(metodo,10);
    ch.writeUInt32LE(datos.length,20); ch.writeUInt32LE(crudo.length,24); ch.writeUInt16LE(nombre.length,28); ch.writeUInt32LE(off,42);
    locales.push(lh, nombre, datos); central.push(ch, nombre); off += 30 + nombre.length + datos.length;
  }
  const cd = Buffer.concat(central), fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50,0); fin.writeUInt16LE(entradas.length,8); fin.writeUInt16LE(entradas.length,10);
  fin.writeUInt32LE(cd.length,12); fin.writeUInt32LE(off,16);
  const b = Buffer.concat([...locales, cd, fin]);
  return new Uint8Array(b.buffer, b.byteOffset, b.length);
}
const _inflarNode = async (d) => new Uint8Array(require("zlib").inflateRawSync(Buffer.from(d)));
const _xmlZ = (uuid, extra) => `<cfdi:Comprobante Version="4.0" Fecha="2026-11-08T10:00:00" Total="100" SubTotal="86.21" TipoDeComprobante="I" ${extra||""}><cfdi:Emisor Rfc="AAA010101AAA" Nombre="PROV ÑANDÚ"/><cfdi:Receptor Rfc="CIC190426SD4"/><tfd:TimbreFiscalDigital UUID="${uuid}"/></cfdi:Comprobante>`;
tAsyncQ("ZIP del SAT: saca los XML (comprimidos o no, en subcarpetas) y nada más", async () => {
  const zip = _zipDePrueba([
    { nombre:"11 NOVIEMBRE 2026/", carpeta:true },
    { nombre:"11 NOVIEMBRE 2026/RECIBIDAS/U-1.xml", texto:_xmlZ("U-1") },
    { nombre:"11 NOVIEMBRE 2026/RECIBIDAS/U-2.XML", texto:_xmlZ("U-2"), metodo:0 },
    { nombre:"11 NOVIEMBRE 2026/RECIBIDAS/factura.pdf", texto:"%PDF-1.4" },
    { nombre:"__MACOSX/11 NOVIEMBRE 2026/._U-1.xml", texto:"basura" },
  ]);
  assert.ok(!S._zipEntradas(zip).some(e => e.nombre.endsWith("/")), "las carpetas no son archivos");
  const xs = await S._satXmlsDeZip(zip, _inflarNode);
  assert.deepEqual(xs.map(x => x.nombre), ["11 NOVIEMBRE 2026/RECIBIDAS/U-1.xml", "11 NOVIEMBRE 2026/RECIBIDAS/U-2.XML"]);
  const c = S.parseCFDIXML(xs[0].texto);
  assert.equal(c.uuid, "U-1");
  assert.equal(c.proveedor, "PROV ÑANDÚ", "los acentos sobreviven a la descompresión");
  assert.equal(S.parseCFDIXML(xs[1].texto).uuid, "U-2", "y el guardado sin comprimir también se lee");
});
t("un archivo que no es ZIP lo dice, en vez de fallar callado", () => {
  assert.throws(() => S._zipEntradas(new Uint8Array(100)), /no es un ZIP válido/);
});
t("el ZIP del SAT entra por la misma puerta que los XML: botón, arrastre y lectura", () => {
  assert.ok(/id="satXmlFiles" accept="[^"]*\.zip/.test(html), "el botón deja elegir el ZIP");
  const soltar = _cuerpoDe("_satSoltarArchivos");
  assert.ok(!/descomprímelo/.test(soltar), "soltar el ZIP ya no se rechaza");
  assert.ok(/\[\.\.\.c\.xml, \.\.\.c\.zip\]/.test(soltar), "va a la caja de los XML");
  assert.ok(/if\(\(f\.name\|\|""\)\.toLowerCase\(\)\.endsWith\("\.zip"\)\)\{[\s\S]{0,120}_satXmlsDeZip\(await f\.arrayBuffer\(\)\)/.test(_cuerpoDe("procesarSATXml")),
    "y procesarSATXml abre lo que termina en .zip");
});
t("detalle de la lectura: cada archivo dice si se leyó, si estaba, si se repite y qué es", () => {
  const c = (uuid, tipo, extra) => Object.assign({ uuid, folio:uuid, tipo, fecha:"2026-11-08", rfc:"AAA010101AAA", proveedor:"P", total:10 }, extra||{});
  const filas = [
    { archivo:"sat.zip › 11 NOV/RECIBIDAS/a.xml", cfdi:c("U-1","I") },
    { archivo:"a (1).xml", cfdi:c("u-1","I") },                                   // mismo UUID
    { archivo:"roto.xml", cfdi:null },
    { archivo:"n.xml", cfdi:c("U-N","N",{ rfc:"CIC190426SD4" }) },
    { archivo:"p.xml", cfdi:c("U-P","P") },
    { archivo:"e.xml", cfdi:c("U-E","E") },
    { archivo:"venta.xml", cfdi:c("U-V","I",{ rfc:"CIC190426SD4" }) },
    { archivo:"viejo.xml", cfdi:c("U-D","I") },
    { archivo:"oct.xml", cfdi:c("U-O","I",{ fecha:"2026-10-31" }) },
  ];
  const guardados = new Map([["U-D", { uuid:"U-D", ignorado:true }], ["U-P", { uuid:"U-P" }]]);
  const r = S.reporteLecturaSat(filas, "cic190426sd4", "2026-11-01", "2026-11-30", guardados);
  const de = n => r.filas.find(f => f.archivo === n || f.archivo.endsWith("/" + n));
  assert.equal(de("a.xml").lectura, "nuevo");
  assert.equal(de("a.xml").destino, "Gasto por conciliar");
  assert.equal(de("a (1).xml").lectura, "repetido");
  assert.equal(de("a (1).xml").destino, "Repetido: mismo UUID que a.xml", "dice con cuál se repite, sin la ruta del ZIP");
  assert.equal(de("roto.xml").lectura, "error");
  assert.match(de("n.xml").destino, /^Nómina/, "la nómina la emite la empresa, pero se dice que es nómina");
  assert.equal(de("p.xml").lectura, "ya_estaba");
  assert.match(de("p.xml").destino, /^Complemento de pago/);
  assert.equal(de("e.xml").destino, "Nota de crédito");
  assert.match(de("venta.xml").destino, /emitió tu empresa/);
  assert.match(de("viejo.xml").destino, /^Descartado antes/, "lo descartado a mano se respeta");
  assert.equal(de("oct.xml").enPeriodo, false);
  assert.equal(r.cuenta["Gasto por conciliar"], 2);
  assert.equal(r.cuenta.gastoFuera, 1);
  assert.equal(r.cuenta.repetido, 1);
  assert.equal(r.cuenta.error, 1);
  assert.equal(r.filas.length, filas.length, "ningún archivo se queda sin fila");
});
t("si ningún XML cae en el periodo, se concilia el mes que traen (y se dice)", () => {
  assert.equal(S.mesDominante([{ fecha:"2026-11-02" }, { fecha:"2026-11-30" }, { fecha:"2026-10-31" }]), "2026-11");
  assert.equal(S.mesDominante([]), "");
  const p = _cuerpoDe("procesarSATXml");
  assert.ok(/if\(!enRango\.length\)\{[\s\S]{0,400}mesDominante\(unicos\)[\s\S]{0,120}if\(mes && sel && \[\.\.\.sel\.options\]\.some\(o=>o\.value===mes\)\)\{[\s\S]{0,300}onMesGuardadoChange\(\)/.test(p),
    "sin esto: subir noviembre con septiembre puesto concilia una pantalla vacía");
  assert.ok(/periodoCambiado/.test(p.slice(p.indexOf('setStatus("satStatus",`✅'))), "y el aviso lo cuenta");
  assert.ok(/renderReporteLecturaSat\(reporteLecturaSat\(filas/.test(p), "el detalle se muestra");
});
t("el detalle de la lectura escapa lo que viene del XML", () => {
  const r = _cuerpoDe("renderReporteLecturaSat");
  ["esc(x.proveedor", "esc(f.destino)", "esc(String(f.archivo)"].forEach(s => assert.ok(r.includes(s), s));
});
t("un XML que no es CFDI regresa null", () => {
  assert.equal(S.parseCFDIXML(`<root><foo bar="1"/></root>`), null);
});
t("almacén CFDI: filtra por rango, agrupa por mes y saca YYYY-MM", () => {
  const store = [
    { uuid:"A", fecha:"2026-07-05", total:100 },
    { uuid:"B", fecha:"2026-07-12", total:200 },
    { uuid:"C", fecha:"2026-06-30", total:300 },
  ];
  assert.equal(S.cfdiMes("2026-07-12"), "2026-07");
  const rango = S.filtrarCfdisPorRango(store, "2026-07-07", "2026-07-14");
  assert.deepEqual(rango.map(c=>c.uuid), ["B"], "solo el que cae en el rango 7-14 jul");
  const g = S.agruparCfdisPorMes(store);
  assert.equal(g["2026-07"].length, 2);
  assert.equal(g["2026-06"].length, 1);
});

console.log("\n== migración de categorías ==");
t("renombra Limpieza/Plásticos → Artículos de limpieza (gastos, partidas, presupuesto) y blanco → Desechables (1 vez)", () => {
  S.CAT_RENAMES = { "Limpieza / Plásticos": "Artículos de limpieza" };
  let saves = 0; S.save = () => { saves++; };
  S.state = {
    budget: { "Limpieza / Plásticos": 5000, "Cárnicos": 80000 },
    weeks: [{ id: "w1", gastos: [
      { id: "g1", categoria: "Limpieza / Plásticos", importe: 100 },
      { id: "g2", categoria: "", importe: 16201.10 },          // el recuadro en blanco
      { id: "g3", categoria: "Cárnicos", importe: 200 },
      { id: "g4", _dividida: true, categoria: "Dividida", importe: 300,
        _partidas: [{ categoria: "Limpieza / Plásticos", importe: 120 }, { categoria: "", importe: 180 }] },
    ]}],
  };
  S.migrarCategorias();
  const g = S.state.weeks[0].gastos;
  assert.equal(g[0].categoria, "Artículos de limpieza");
  assert.equal(g[1].categoria, "Desechables");
  assert.equal(g[2].categoria, "Cárnicos");
  assert.equal(g[3]._partidas[0].categoria, "Artículos de limpieza");
  assert.equal(g[3]._partidas[1].categoria, "Desechables");
  assert.equal(S.state.budget["Artículos de limpieza"], 5000);
  assert.ok(!("Limpieza / Plásticos" in S.state.budget), "la llave vieja se elimina");
  assert.equal(S.state.migracionDesechables, true);
  // idempotente: correr de nuevo no reintroduce blancos ni cambia nada
  S.state.weeks[0].gastos.push({ id: "g5", categoria: "", importe: 9 });  // blanco NUEVO post-migración
  S.migrarCategorias();
  assert.equal(S.state.weeks[0].gastos[4].categoria, "", "un blanco nuevo NO se vuelve Desechables tras la migración única");
});

console.log("\n== mergeEstados (anti-sobrescritura multi-dispositivo) ==");
const wk = (id, obj) => ({ id, label: id, gastos: [], cortes: [], retiros: [], ...obj });
t("preserva capturas locales que el remoto (viejo) no tiene — el bug que perdió datos", () => {
  const remote = { weeks: [wk("w1", { gastos: [{ id: "g1", importe: 100 }] })] };
  const local  = { weeks: [wk("w1", { gastos: [{ id: "g1", importe: 100 }, { id: "g2", importe: 200 }],
                                       cortes: [{ id: "c1", monto: 50 }], retiros: [{ id: "r1", monto: 10 }] })] };
  const m = S.mergeEstados(remote, local);
  const w = m.weeks.find(x => x.id === "w1");
  assert.deepEqual(w.gastos.map(g => g.id).sort(), ["g1", "g2"]);
  assert.equal(w.cortes.length, 1);
  assert.equal(w.retiros.length, 1);
});
t("une adiciones de DOS dispositivos distintos (remoto tiene C, local tiene B)", () => {
  const remote = { weeks: [wk("w1", { gastos: [{ id: "A" }, { id: "C" }] })] };
  const local  = { weeks: [wk("w1", { gastos: [{ id: "A" }, { id: "B" }] })] };
  const m = S.mergeEstados(remote, local);
  assert.deepEqual(m.weeks[0].gastos.map(g => g.id).sort(), ["A", "B", "C"]);
});
t("tombstone: lo borrado localmente NO revive aunque el remoto aún lo tenga", () => {
  const remote = { weeks: [wk("w1", { gastos: [{ id: "A" }, { id: "B" }] })] };
  const local  = { weeks: [wk("w1", { gastos: [{ id: "A" }] })], tombstones: [{ id: "B", ts: Date.now() }] };
  const m = S.mergeEstados(remote, local);
  assert.deepEqual(m.weeks[0].gastos.map(g => g.id), ["A"]);
});
t("semana nueva en un dispositivo aparece tras fusionar", () => {
  const remote = { weeks: [wk("w1")] };
  const local  = { weeks: [wk("w1"), wk("w2", { gastos: [{ id: "g9" }] })] };
  const m = S.mergeEstados(remote, local);
  assert.deepEqual(m.weeks.map(w => w.id), ["w1", "w2"]);
});
t("en conflicto de mismo id, gana la versión local (edición más reciente de este equipo)", () => {
  const remote = { weeks: [wk("w1", { gastos: [{ id: "g1", importe: 100 }] })] };
  const local  = { weeks: [wk("w1", { gastos: [{ id: "g1", importe: 175 }] })] };
  const m = S.mergeEstados(remote, local);
  close(m.weeks[0].gastos[0].importe, 175);
});
t("budget y cajaSaldoInicial se unen por llave", () => {
  const remote = { weeks: [], budget: { "Cárnicos": 80000, "Hielo": 40000 }, cajaSaldoInicial: { "2026-07-01": { valor: 100 } } };
  const local  = { weeks: [], budget: { "Cárnicos": 90000, "Gas": 10000 }, cajaSaldoInicial: { "2026-07-08": { valor: 200 } } };
  const m = S.mergeEstados(remote, local);
  assert.equal(m.budget["Cárnicos"], 90000);      // local gana
  assert.equal(m.budget["Hielo"], 40000);          // remoto se conserva
  assert.equal(m.budget["Gas"], 10000);
  assert.equal(Object.keys(m.cajaSaldoInicial).length, 2);
});

console.log("\n== CFDI: qué es realmente un gasto ==");
// Caso real: la Consulta del SAT devolvía facturas emitidas por la propia CICSA
// (RFC CIC190426SD4) y complementos de pago, y la conciliación pedía capturarlos.
const RFC_CICSA = "CIC190426SD4";
const cfdisReales = [
  { folio: "B876F3AC", rfc: RFC_CICSA, proveedor: "COMEDORES INDUSTRIALES DE CUAUHTEMOC", fecha: "2026-07-04", total: 1837.80, tipo: "I" },
  { folio: "09B01E9A", rfc: RFC_CICSA, proveedor: "COMEDORES INDUSTRIALES DE CUAUHTEMOC", fecha: "2026-07-10", total: 970.20,  tipo: "P" },
  { folio: "A5909D50", rfc: RFC_CICSA, proveedor: "COMEDORES INDUSTRIALES DE CUAUHTEMOC", fecha: "2026-07-25", total: 2205.20, tipo: "P" },
  { folio: "WM-001",   rfc: "WMA991231AAA", proveedor: "NUEVA WAL MART DE MEXICO", fecha: "2026-07-06", total: 24946.02, tipo: "I" },
  { folio: "PB-315",   rfc: "PBA010101BBB", proveedor: "POLLO BAL", fecha: "2026-07-07", total: 26484, tipo: "I" },
  { folio: "PB-315P",  rfc: "PBA010101BBB", proveedor: "POLLO BAL", fecha: "2026-07-12", total: 26484, tipo: "P" },
];
t("las facturas que emite la propia empresa no son gastos", () => {
  const r = S.filtrarCfdisConciliables(cfdisReales, RFC_CICSA);
  assert.ok(!r.utiles.some(c => c.rfc === RFC_CICSA), "quedó un CFDI emitido por la empresa");
  // Solo la factura (tipo I) cuenta como "emitida por la empresa = ingreso". Sus dos
  // complementos de pago se reportan como complementos, que es lo que son.
  assert.equal(r.omitidos.PROPIO, 1);
});
t("un recibo de nómina propio NO se reporta como ingreso", () => {
  // La nómina la emite SIEMPRE la propia empresa: revisando primero el emisor, 58 recibos
  // salían como "facturas que emitió tu empresa (son ingresos)". No son ingresos.
  const r = S.filtrarCfdisConciliables([
    { folio: "N-1", rfc: RFC_CICSA, proveedor: "COMEDORES INDUSTRIALES DE CUAUHTEMOC",
      fecha: "2026-07-04", total: 2145.50, tipo: "N" },
  ], RFC_CICSA);
  assert.equal(r.omitidos.N, 1, "se cuenta como recibo de nómina");
  assert.ok(!r.omitidos.PROPIO, "y no como ingreso");
  assert.equal(r.utiles.length, 0, "sigue sin pedirse capturar");
});
t("el complemento de pago de un proveedor no se pide capturar", () => {
  const r = S.filtrarCfdisConciliables(cfdisReales, RFC_CICSA);
  assert.ok(!r.utiles.some(c => c.folio === "PB-315P"), "el complemento de pago pasó el filtro");
  // 3 en total: el de Pollo Bal y los dos que emitió la propia empresa — antes esos dos se
  // reportaban como "facturas que emitió tu empresa", escondiendo que eran complementos.
  assert.equal(r.omitidos.P, 3);
});
t("solo sobreviven las 2 facturas reales de proveedor (Walmart y Pollo Bal)", () => {
  const r = S.filtrarCfdisConciliables(cfdisReales, RFC_CICSA);
  assert.deepEqual(r.utiles.map(c => c.folio).sort(), ["PB-315", "WM-001"]);
});
t("sin RFC configurado se filtra por tipo, pero las propias siguen pasando", () => {
  const r = S.filtrarCfdisConciliables(cfdisReales, "");
  assert.equal(r.omitidos.P, 3);            // los 3 complementos de pago sí se van
  assert.equal(r.utiles.length, 3);         // quedan las 3 de tipo I
});
t("CFDIs viejos sin tipo (guardados antes del fix) no se descartan", () => {
  const r = S.filtrarCfdisConciliables([{ folio: "X", rfc: "OTRO010101XXX", total: 100 }], RFC_CICSA);
  assert.equal(r.utiles.length, 1);
});
t("nómina, traslado y nota de crédito quedan fuera", () => {
  const r = S.filtrarCfdisConciliables([
    { folio: "n", rfc: "A", total: 1, tipo: "N" },
    { folio: "t", rfc: "A", total: 1, tipo: "T" },
    { folio: "e", rfc: "A", total: 1, tipo: "E" },
    { folio: "i", rfc: "A", total: 1, tipo: "I" },
  ], "");
  assert.deepEqual(r.utiles.map(c => c.folio), ["i"]);
  assert.equal(r.omitidos.N, 1); assert.equal(r.omitidos.T, 1); assert.equal(r.omitidos.E, 1);
});
t("el tipo del Excel del SAT se lee como palabra o como letra", () => {
  assert.equal(S._cfdiTipoDesdeTexto("Pago"), "P");
  assert.equal(S._cfdiTipoDesdeTexto("Ingreso"), "I");
  assert.equal(S._cfdiTipoDesdeTexto("Egreso"), "E");
  assert.equal(S._cfdiTipoDesdeTexto("Nómina"), "N");
  assert.equal(S._cfdiTipoDesdeTexto("Traslado"), "T");
  assert.equal(S._cfdiTipoDesdeTexto("P"), "P");
  assert.equal(S._cfdiTipoDesdeTexto(""), "");
});
t("parseCFDIXML saca tipo y receptor del XML", () => {
  const xml = `<cfdi:Comprobante Version="4.0" Serie="A" Folio="12" Fecha="2026-07-10T10:00:00" SubTotal="0" Total="0" TipoDeComprobante="P">
    <cfdi:Emisor Rfc="${RFC_CICSA}" Nombre="COMEDORES INDUSTRIALES DE CUAUHTEMOC"/>
    <cfdi:Receptor Rfc="CLI010101AAA" Nombre="CLIENTE SA"/>
    <tfd:TimbreFiscalDigital UUID="09B01E9A-23DA-4AD0-0000-000000000000"/></cfdi:Comprobante>`;
  const c = S.parseCFDIXML(xml);
  assert.equal(c.tipo, "P");
  assert.equal(c.rfc, RFC_CICSA);
  assert.equal(c.rfcReceptor, "CLI010101AAA");
  assert.equal(S.filtrarCfdisConciliables([c], RFC_CICSA).utiles.length, 0);
});

t("el RFC propio se deduce: es el único que aparece en TODOS los comprobantes", () => {
  // Empate a propósito: 3 facturas emitidas a un cliente grande y 3 recibidas de proveedores.
  // Contar solo receptores daría empate y podía elegir al cliente; contar ambos papeles no falla.
  const mezcla = [
    { rfc: RFC_CICSA, rfcReceptor: "CLIENTE01AAA" }, { rfc: RFC_CICSA, rfcReceptor: "CLIENTE01AAA" },
    { rfc: RFC_CICSA, rfcReceptor: "CLIENTE01AAA" }, { rfc: "WMA991231AAA", rfcReceptor: RFC_CICSA },
    { rfc: "PBA010101BBB", rfcReceptor: RFC_CICSA }, { rfc: "EVA010101CCC", rfcReceptor: RFC_CICSA },
  ];
  S.localStorage.removeItem("cicsa_rfc_propio");
  assert.equal(S.autodetectarRfcPropio(mezcla), RFC_CICSA);
});
t("sin mayoría clara no adivina el RFC: lo deja en blanco", () => {
  S.localStorage.removeItem("cicsa_rfc_propio");
  assert.equal(S.autodetectarRfcPropio([{ rfc: "A", rfcReceptor: "B" }, { rfc: "C", rfcReceptor: "D" },
                                        { rfc: "E", rfcReceptor: "F" }, { rfc: "G", rfcReceptor: "H" }]), "");
});

t("un CFDI descartado a mano deja de pedirse (y se cuenta aparte)", () => {
  const r = S.filtrarCfdisConciliables([
    { folio: "a", rfc: "PROV1", total: 100, tipo: "I" },
    { folio: "b", rfc: "PROV1", total: 200, tipo: "I", ignorado: true },
  ], RFC_CICSA);
  assert.deepEqual(r.utiles.map(c => c.folio), ["a"]);
  assert.equal(r.omitidos.DESCARTADO, 1);
});
t("el gasto capturado desde un CFDI queda conciliado por UUID, aunque cambien folio y monto", () => {
  const UUID = "PB-315-UUID";
  S.state = { activeWeek: "w1", weeks: [{ id: "w1", cortes: [], retiros: [], gastos: [
    // El usuario tecleó el folio del proveedor y ajustó el importe: el UUID lo salva.
    { id: "g1", fecha: "2026-07-07", proveedor: "POLLO BAL", factura: "31598", importe: 26000, cfdiUuid: UUID },
  ] }] };
  const r = S.conciliarSAT([{ folio: UUID, uuid: UUID, rfc: "PBA010101BBB", proveedor: "POLLO BAL",
                              fecha: "2026-07-07", total: 26484, tipo: "I" }], "2026-07-01", "2026-07-31", RFC_CICSA);
  assert.equal(r.faltantes.length, 0, "quedó como faltante pese al UUID");
  assert.equal(r.diferencias.length, 1, "la diferencia de monto sí debe reportarse");
});
t("sin el UUID, un folio distinto y monto distinto sí sale como faltante", () => {
  S.state = { activeWeek: "w1", weeks: [{ id: "w1", cortes: [], retiros: [], gastos: [
    { id: "g1", fecha: "2026-07-07", proveedor: "POLLO BAL", factura: "31598", importe: 26000 },
  ] }] };
  const r = S.conciliarSAT([{ folio: "OTRO-UUID", uuid: "OTRO-UUID", rfc: "PBA010101BBB",
                              proveedor: "POLLO BAL", fecha: "2026-07-07", total: 26484, tipo: "I" }],
                            "2026-07-01", "2026-07-31", RFC_CICSA);
  assert.equal(r.faltantes.length, 1);
});

console.log("\n== Gmail: facturas ya revisadas ==");
const adj = (n, b64, msg) => ({ filename: n, data_b64: b64, msg_id: msg || ("m-" + n), sender: "prov@x.com", subject: "Factura" });
t("la huella distingue archivos y repite en el mismo contenido", () => {
  const a = S._gmailHuella("JVBERi0xLjQKJeLjz9MKMSAwIG9iago8PC9UeXBlL0NhdGFsb2c+Pg==");
  assert.equal(a, S._gmailHuella("JVBERi0xLjQKJeLjz9MKMSAwIG9iago8PC9UeXBlL0NhdGFsb2c+Pg=="));
  assert.notEqual(a, S._gmailHuella("JVBERi0xLjQKJeLjz9MKMSAwIG9iago8PC9UeXBlL0NhdGFsb2d+Pg=="));
  assert.equal(S._gmailHuella(""), "");
});
t("el mismo PDF reenviado en OTRO correo y con OTRO nombre se detecta", () => {
  // Es el caso que se colaba: msg_id distinto y filename distinto, mismo archivo.
  S.state = { activeWeek: "w1", weeks: [{ id: "w1", cortes: [], retiros: [], gastos: [] }] };
  S._gmailRevisados = [{ id: "h1", huella: S._gmailHuella("AAAA"), estado: "capturado", por: "Fernando" }];
  const r = S.filterGmailDuplicates([adj("factura_reenviada.pdf", "AAAA", "msg-nuevo")]);
  assert.equal(r[0]._isDup, true);
  assert.ok(/Ya revisada por Fernando/.test(r[0]._dupReason), r[0]._dupReason);
});
t("lo descartado por un compañero no le reaparece a nadie", () => {
  S._gmailRevisados = [{ id: "h1", huella: S._gmailHuella("BBBB"), estado: "descartado", por: "Ana" }];
  const r = S.filterGmailDuplicates([adj("promo.pdf", "BBBB")]);
  assert.ok(/Ya descartada por Ana/.test(r[0]._dupReason), r[0]._dupReason);
});
t("el mismo adjunto repetido dentro de una descarga se marca una sola vez", () => {
  S._gmailRevisados = [];
  const r = S.filterGmailDuplicates([adj("a.pdf", "CCCC", "m1"), adj("b.pdf", "CCCC", "m2")]);
  assert.equal(r[0]._isDup, false, "el primero debe pasar");
  assert.equal(r[1]._isDup, true, "el segundo es la repetición");
  assert.ok(/Repetida en esta descarga/.test(r[1]._dupReason), r[1]._dupReason);
});
t("una factura genuinamente nueva no se marca", () => {
  S._gmailRevisados = [{ id: "h1", huella: S._gmailHuella("AAAA"), estado: "capturado", por: "Fernando" }];
  const r = S.filterGmailDuplicates([adj("nueva.pdf", "ZZZZ", "m9")]);
  assert.equal(r[0]._isDup, false);
  assert.ok(r[0]._huella);
});
t("un correo con varias facturas: atender una no esconde a las demás", () => {
  const de = (uuid, b64) => ({ ...adj(uuid + ".pdf", b64, "m-5"), cfdi: { uuid, folio: "F" + uuid } });
  S._gmailRevisados = [{ id: "h1", huella: S._gmailHuella("AAAA"), uuid: "U-1", msgId: "m-5", estado: "capturado", por: "Ana" }];
  S.state = { activeWeek: "w1", weeks: [{ id: "w1", cortes: [], retiros: [], gastos: [
    { id: "g1", _gmailMsgId: "m-5", cfdiUuid: "U-1", factura: "FU-1", importe: 100, fecha: "2026-12-04" },
    { id: "g3", cfdiUuid: "u-3", factura: "FU-3", importe: 100, fecha: "2026-12-04" } ] }] };
  const r = S.filterGmailDuplicates([de("U-1", "AAAA"), de("U-2", "BBBB"), de("U-3", "CCCC"), adj("orden.pdf", "DDDD", "m-5")]);
  assert.deepEqual([...r.map(x => x._isDup)], [true, false, true, true]);
  assert.equal(r[2]._dupReason, "Ya capturada", "por su UUID, aunque se haya capturado desde SAT");
  S._gmailRevisados = [];
  assert.equal(S.filterGmailDuplicates([de("U-2", "BBBB")])[0]._isDup, false, "tampoco la tapa el gasto de su hermana");
});
t("se conserva la detección por msg_id contra los gastos ya capturados", () => {
  S._gmailRevisados = [];
  S.state = { activeWeek: "w1", weeks: [{ id: "w1", cortes: [], retiros: [], gastos: [
    { id: "g1", _gmailMsgId: "m-viejo", _gmailFile: "walmart.pdf", importe: 100, fecha: "2026-07-01" } ] }] };
  assert.equal(S.filterGmailDuplicates([adj("otro.pdf", "QQQQ", "m-viejo")])[0]._dupReason, "Ya capturada");
  assert.equal(S.filterGmailDuplicates([adj("walmart.pdf", "WWWW", "m-otro")])[0]._dupReason, "Archivo ya procesado");
});

console.log("\n== Categorías editables ==");
const CATS_FAB = ["Cárnicos","Lácteos / Cremería","Frutas y Verduras","Congelados","Tortilla","Abarrotes / Secos",
  "Refrescos / Pepsi","Hielo","Gas","Artículos de limpieza","Desechables","Mantenimiento y Equipo",
  "Transporte / Combustible","Servicios (Basura, Agua, Luz)","Nómina / Personal","Gastos Generales","Otro"];
t("sin lista propia se usan las categorías de fábrica", () => {
  S.state = { weeks: [], budget: {} };
  assert.deepEqual(S.catsActuales(), CATS_FAB);
});
t("con lista propia manda la del admin", () => {
  S.state = { weeks: [], budget: {}, categorias: ["Cárnicos", "Pescados y Mariscos"] };
  assert.deepEqual(S.catsActuales(), ["Cárnicos", "Pescados y Mariscos"]);
});
t("no deja duplicar una categoría aunque cambie mayúsculas o acentos", () => {
  S.state = { weeks: [], budget: {}, categorias: ["Cárnicos", "Tortilla"] };
  assert.equal(S._catExiste("CARNICOS"), true);
  assert.equal(S._catExiste("cárnicos"), true);
  assert.equal(S._catExiste("Pescados"), false);
});
t("renombrar arrastra gastos, partidas y presupuesto (el dinero no se pierde)", () => {
  S.state = {
    weeks: [{ id: "w1", cortes: [], retiros: [], gastos: [
      { id: "g1", categoria: "Hielo", importe: 500 },
      { id: "g2", categoria: "Tortilla", importe: 100 },
      { id: "g3", categoria: "Mixto", importe: 300, _partidas: [{ categoria: "Hielo", importe: 300 }] },
    ] }],
    budget: { "Hielo": 40000, "Tortilla": 60000 },
    categorias: ["Hielo", "Tortilla"],
  };
  const n = S.renombrarCategoriaEnEstado("Hielo", "Hielo y Agua");
  assert.equal(n, 2, "debe tocar el gasto y la partida");
  assert.equal(S.state.weeks[0].gastos[0].categoria, "Hielo y Agua");
  assert.equal(S.state.weeks[0].gastos[2]._partidas[0].categoria, "Hielo y Agua");
  assert.equal(S.state.budget["Hielo y Agua"], 40000);
  assert.equal(S.state.budget["Hielo"], undefined);
  assert.deepEqual(S.state.categorias, ["Hielo y Agua", "Tortilla"]);
});
t("renombrar hacia una categoría existente FUSIONA sin dejarla duplicada", () => {
  S.state = {
    weeks: [{ id: "w1", cortes: [], retiros: [], gastos: [{ id: "g1", categoria: "Refrescos", importe: 700 }] }],
    budget: { "Refrescos": 1000, "Refrescos / Pepsi": 100000 },
    categorias: ["Refrescos", "Refrescos / Pepsi"],
  };
  S.renombrarCategoriaEnEstado("Refrescos", "Refrescos / Pepsi");
  assert.deepEqual(S.state.categorias, ["Refrescos / Pepsi"], "no debe quedar duplicada");
  assert.equal(S.state.weeks[0].gastos[0].categoria, "Refrescos / Pepsi");
  assert.equal(S.state.budget["Refrescos / Pepsi"], 100000, "no debe pisar el presupuesto del destino");
});
t("reasignar una categoría suelta (la tarjeta sin nombre) la mete a una real", () => {
  // Caso real de la pantalla: gastos con categoria "" sumando $11,290.30.
  S.state = {
    weeks: [{ id: "w1", cortes: [], retiros: [], gastos: [{ id: "g1", categoria: "", importe: 11290.30 }] }],
    budget: {}, categorias: ["Gastos Generales"],
  };
  S.renombrarCategoriaEnEstado("", "Gastos Generales");
  assert.equal(S.state.weeks[0].gastos[0].categoria, "Gastos Generales");
  assert.deepEqual(S.state.categorias, ["Gastos Generales"], "no debe agregar la vacía a la lista");
});

console.log("\n== Presupuesto proporcional al rango ==");
const F = (ini, fin) => S.factorPresupuestoPeriodo({ modo: "rango", ini, fin });
t("una semana guardada vale 1, sin importar sus días", () => {
  const r = S.factorPresupuestoPeriodo({ modo: "semana", weekId: "w1" });
  assert.equal(r.factor, 1); assert.equal(r.esRango, false);
});
t("un rango de 7 días es exactamente una semana", () => {
  const r = F("2026-07-27", "2026-08-02");
  assert.equal(r.dias, 7); close(r.factor, 1);
});
t("julio completo (31 días) = 4.43 semanas", () => {
  const r = F("2026-07-01", "2026-07-31");
  assert.equal(r.dias, 31); close(r.factor, 31 / 7, 0.0001);
});
t("un solo día es un séptimo de la semana", () => {
  const r = F("2026-07-15", "2026-07-15");
  assert.equal(r.dias, 1); close(r.factor, 1 / 7, 0.0001);
});
t("una quincena escala la meta de Cárnicos de 80,000 a 171,428.57", () => {
  S.state = { weeks: [], budget: { "Cárnicos": 80000 } };
  const f = F("2026-07-01", "2026-07-15").factor;   // 15 días
  close(S.presupCatPeriodo("Cárnicos", f), 80000 * 15 / 7, 0.01);
});
t("en modo semana la meta no se toca (cifras reales de la pantalla)", () => {
  S.state = { weeks: [], budget: { "Cárnicos": 80000, "Tortilla": 60000 } };
  close(S.presupCatPeriodo("Cárnicos", 1), 80000);
  close(S.presupCatPeriodo("Tortilla", 1), 60000);
});
t("una categoría sin presupuesto sigue en cero por más largo que sea el rango", () => {
  S.state = { weeks: [], budget: {} };
  close(S.presupCatPeriodo("Hielo", F("2026-01-01", "2026-12-31").factor), 0);
});
t("fechas inválidas no rompen el cálculo: cae a factor 1", () => {
  assert.equal(S.factorPresupuestoPeriodo({ modo: "rango", ini: "", fin: "" }).factor, 1);
  assert.equal(S.factorPresupuestoPeriodo({ modo: "rango", ini: "no-es-fecha", fin: "tampoco" }).factor, 1);
});
t("el gasto de un mes deja de verse excedido contra la meta semanal", () => {
  // Caso reportado: $87,824.18 gastados en el mes contra $440,000 semanal se veía
  // bien, pero por categoría todo salía en rojo. Tortilla: 29,200 gastados en 31 días.
  S.state = { weeks: [], budget: { "Tortilla": 60000 } };
  const semanal = S.presupCatPeriodo("Tortilla", 1);
  const mensual = S.presupCatPeriodo("Tortilla", F("2026-07-01", "2026-07-31").factor);
  assert.ok(mensual > semanal * 4, "el mes debe valer más de 4 semanas");
  close(mensual, 60000 * 31 / 7, 0.01);
});

console.log("\n== Fecha de corte: ocultar histórico mal capturado ==");
const CORTE = "2026-06-28";
const semanaCon = (gastos, extra) => [{ id: "w1", label: "s", cortes: [], retiros: [], gastos, ...(extra || {}) }];
t("sin corte configurado no se filtra nada", () => {
  S.state = { weeks: semanaCon([{ id: "a", fecha: "2026-01-05", importe: 100 }]), budget: {} };
  assert.equal(S.fechaCorteDatos(), "");
  assert.equal(S.allGastosAllWeeks().length, 1);
});
t("una fecha inválida se ignora (no oculta nada por accidente)", () => {
  S.state = { weeks: semanaCon([{ id: "a", fecha: "2026-01-05", importe: 100 }]), budget: {}, fechaCorte: "28/06/2026" };
  assert.equal(S.fechaCorteDatos(), "");
  assert.equal(S.allGastosAllWeeks().length, 1, "no debe ocultar con una fecha mal escrita");
});
t("con corte, lo anterior desaparece y el propio día del corte se conserva", () => {
  S.state = { budget: {}, fechaCorte: CORTE, weeks: semanaCon([
    { id: "viejo",  fecha: "2026-06-27", importe: 500 },
    { id: "borde",  fecha: "2026-06-28", importe: 300 },   // el día del corte SÍ entra
    { id: "nuevo",  fecha: "2026-07-15", importe: 200 },
  ]) };
  assert.deepEqual(S.allGastosAllWeeks().map(g => g.id), ["borde", "nuevo"]);
});
t("un gasto SIN fecha se conserva: no hay forma de saber si es viejo", () => {
  S.state = { budget: {}, fechaCorte: CORTE, weeks: semanaCon([
    { id: "sinFecha", importe: 900 }, { id: "viejo", fecha: "2026-05-01", importe: 100 },
  ]) };
  assert.deepEqual(S.allGastosAllWeeks().map(g => g.id), ["sinFecha"]);
});
t("los cortes y retiros de caja también respetan el corte", () => {
  S.state = { budget: {}, fechaCorte: CORTE, weeks: [{ id: "w1", label: "s", gastos: [],
    cortes:  [{ fecha: "2026-06-01", monto: 1000 }, { fecha: "2026-07-01", monto: 2000 }],
    retiros: [{ fecha: "2026-06-10", monto: 300 },  { fecha: "2026-07-05", monto: 400 }] }] };
  assert.deepEqual(S.todosLosCortes().map(c => c.monto), [2000]);
  assert.deepEqual(S.todosLosRetiros().map(r => r.monto), [400]);
});
t("el corte se refleja en los totales por categoría del periodo", () => {
  S.state = { budget: {}, fechaCorte: CORTE, activeWeek: "w1",
    weeks: semanaCon([
      { id: "v", fecha: "2026-06-20", categoria: "Cárnicos", importe: 5000 },
      { id: "n", fecha: "2026-07-02", categoria: "Cárnicos", importe: 1500 },
    ], { ini: "2026-06-01", fin: "2026-07-31" }) };
  S.localStorage.setItem("cicsa_periodo_seg_pres", JSON.stringify({ modo: "rango", ini: "2026-06-01", fin: "2026-07-31" }));
  close(S.totalesPorCatPeriodo()["Cárnicos"], 1500, 0.01);
});
t("contarAntesDelCorte dice cuánto se va a ocultar antes de aplicarlo", () => {
  S.state = { budget: {}, weeks: semanaCon([
    { id: "a", fecha: "2026-06-01", importe: 1200.50 },
    { id: "b", fecha: "2026-06-27", importe: 800.25 },
    { id: "c", fecha: "2026-07-01", importe: 999 },
  ]) };
  const r = S.contarAntesDelCorte(CORTE);
  assert.equal(r.n, 2); close(r.monto, 2000.75, 0.01);
});
t("quitar el corte devuelve TODO el histórico (es reversible)", () => {
  const gastos = [{ id: "a", fecha: "2026-01-01", importe: 10 }, { id: "b", fecha: "2026-07-01", importe: 20 }];
  S.state = { budget: {}, fechaCorte: CORTE, weeks: semanaCon(gastos) };
  assert.equal(S.allGastosAllWeeks().length, 1);
  S.state.fechaCorte = "";
  assert.equal(S.allGastosAllWeeks().length, 2, "al quitar el corte deben volver todos");
});

t("la conciliación SAT no pide capturar comprobantes del periodo ya cerrado", () => {
  // Sin esto, los gastos quedaban ocultos por el corte pero los CFDIs no, así que TODO el
  // periodo cerrado reaparecía como "falta capturar" — el trabajo que el corte evita.
  S.state = { budget: {}, fechaCorte: "2026-07-01", weeks: semanaCon([
    { id: "n", fecha: "2026-07-08", proveedor: "POLLO BAL", factura: "31598", importe: 26484 },
  ]) };
  const r = S.conciliarSAT([
    { folio: "VIEJO-1", uuid: "VIEJO-1", rfc: "PBA010101BBB", proveedor: "POLLO BAL", fecha: "2026-05-10", total: 9000, tipo: "I" },
    { folio: "VIEJO-2", uuid: "VIEJO-2", rfc: "EVA010101CCC", proveedor: "EVA MOTA",  fecha: "2026-06-30", total: 4000, tipo: "I" },
    { folio: "NUEVO",   uuid: "NUEVO",   rfc: "PBA010101BBB", proveedor: "POLLO BAL", fecha: "2026-07-08", total: 26484, tipo: "I" },
  ], "2026-01-01", "2026-12-31", "CIC190426SD4");
  assert.equal(r.faltantes.length, 0, "no debe pedir capturar nada del periodo cerrado");
  assert.equal(r.conciliadas.length, 1);
  assert.equal(r.omitidos.CORTE, 2, "los 2 viejos se cuentan aparte, no se esconden en silencio");
});
t("sin corte, los CFDIs viejos siguen apareciendo (no cambia el comportamiento previo)", () => {
  S.state = { budget: {}, weeks: semanaCon([]) };
  const r = S.conciliarSAT([
    { folio: "V", uuid: "V", rfc: "X", proveedor: "P", fecha: "2026-05-10", total: 9000, tipo: "I" },
  ], "2026-01-01", "2026-12-31", "CIC190426SD4");
  assert.equal(r.faltantes.length, 1);
  assert.equal(r.omitidos.CORTE, undefined);
});

console.log("\n== Facturas divididas que no cuadran ==");
const dividida = (id, total, partidas) => ({ id, fecha: "2026-07-10", importe: total,
  _dividida: true, categoria: "Dividida", _partidas: partidas });
t("detecta la factura cuyo desglose no cubre el total", () => {
  const g = dividida("f1", 10000, [{ categoria: "Abarrotes", importe: 6000 }, { categoria: "Lácteos", importe: 3601.65 }]);
  const r = S.divididasDescuadradas([g]);
  assert.equal(r.length, 1);
  close(r[0].diff, 398.35, 0.01);   // el hueco real del reporte
});
t("una división que cuadra no se reporta, ni por centavos de redondeo", () => {
  assert.equal(S.divididasDescuadradas([
    dividida("ok", 10000, [{ categoria: "A", importe: 6000 }, { categoria: "B", importe: 4000 }]),
    dividida("centavo", 100, [{ categoria: "A", importe: 99.98 }]),
  ]).length, 0);
});
t("una factura normal (no dividida) nunca se reporta", () => {
  assert.equal(S.divididasDescuadradas([{ id: "n", importe: 500, categoria: "Cárnicos" }]).length, 0);
});
t("el prorrateo reparte la diferencia en proporción y suma EXACTO el total", () => {
  const ps = S.prorratearPartidas([{ categoria: "A", importe: 6000 }, { categoria: "B", importe: 3601.65 }], 10000);
  const suma = ps.reduce((s, p) => s + p.importe, 0);
  close(suma, 10000, 0.001);
  assert.ok(ps[0].importe > 6000 && ps[1].importe > 3601.65, "ambas deben subir");
  assert.ok(ps[0].importe > ps[1].importe, "la mayor se lleva más");
});
t("prorratear cuando SOBRA dinero baja las partidas y sigue cuadrando", () => {
  const ps = S.prorratearPartidas([{ categoria: "A", importe: 7000 }, { categoria: "B", importe: 4000 }], 10000);
  close(ps.reduce((s, p) => s + p.importe, 0), 10000, 0.001);
  assert.ok(ps[0].importe < 7000 && ps[1].importe < 4000);
});
t("el redondeo no deja centavos sueltos (tres partes iguales de $100)", () => {
  const ps = S.prorratearPartidas([{ categoria: "A", importe: 1 }, { categoria: "B", importe: 1 }, { categoria: "C", importe: 1 }], 100);
  close(ps.reduce((s, p) => s + p.importe, 0), 100, 0.001);
});
t("prorratear no rompe si las partidas suman cero", () => {
  const ps = S.prorratearPartidas([{ categoria: "A", importe: 0 }], 500);
  assert.equal(ps.length, 1);
});
t("tras prorratear, el detector ya no la marca", () => {
  const g = dividida("f1", 10000, [{ categoria: "A", importe: 6000 }, { categoria: "B", importe: 3601.65 }]);
  g._partidas = S.prorratearPartidas(g._partidas, g.importe);
  assert.equal(S.divididasDescuadradas([g]).length, 0);
});

console.log("\n== Nombres canónicos: evitar variantes antes de que existan ==");
t("una categoría que solo cambia en mayúsculas usa la grafía OFICIAL", () => {
  S.state = { weeks: [], budget: {}, categorias: ["Agua Purificada", "Cárnicos"] };
  assert.equal(S.canonizarCategoria("agua purificada"), "Agua Purificada");
  assert.equal(S.canonizarCategoria("AGUA PURIFICADA"), "Agua Purificada");
  assert.equal(S.canonizarCategoria("CARNICOS"), "Cárnicos", "también sin acentos");
});
t("si no está en la lista oficial, respeta la primera grafía ya usada", () => {
  S.state = { budget: {}, categorias: ["Cárnicos"], weeks: [{ id: "w1", cortes: [], retiros: [],
    gastos: [{ id: "a", categoria: "Mant Software", importe: 100 }] }] };
  assert.equal(S.canonizarCategoria("MANT SOFTWARE"), "Mant Software");
  assert.equal(S.canonizarCategoria("mant software"), "Mant Software");
});
t("una categoría genuinamente nueva pasa tal cual", () => {
  S.state = { weeks: [], budget: {}, categorias: ["Cárnicos"] };
  assert.equal(S.canonizarCategoria("  Fletes  "), "Fletes", "solo se recortan espacios");
  assert.equal(S.canonizarCategoria(""), "");
});
t("NO fusiona nombres que difieren en algo más que mayúsculas o acentos", () => {
  // Es la lección de los alias de productos: aproximar acaba juntando cosas distintas.
  S.state = { weeks: [], budget: {}, categorias: ["RENTA DEPTO CICSA"] };
  assert.equal(S.canonizarCategoria("renta depto"), "renta depto", "son categorías distintas");
});
t("el proveedor reusa el nombre que ya existe en los gastos", () => {
  S.state = { budget: {}, weeks: [{ id: "w1", cortes: [], retiros: [],
    gastos: [{ id: "a", proveedor: "GAS EXPRESS NIETO", importe: 100 }] }] };
  assert.equal(S.canonizarProveedor("Gas Express Nieto"), "GAS EXPRESS NIETO");
  assert.equal(S.canonizarProveedor("gas express nieto"), "GAS EXPRESS NIETO");
  assert.equal(S.canonizarProveedor("POLLO BAL"), "POLLO BAL", "uno nuevo pasa tal cual");
});
t("detecta los grupos de variantes y elige la oficial como canónica", () => {
  S.state = { budget: {}, categorias: ["Agua Purificada"], weeks: [{ id: "w1", cortes: [], retiros: [],
    gastos: [
      { id: "a", categoria: "Agua Purificada", importe: 35470.50 },
      { id: "b", categoria: "agua purificada", importe: 18190.00 },
      { id: "c", categoria: "Cárnicos", importe: 5000 },
    ] }] };
  const g = S.variantesDeCategoria();
  assert.equal(g.length, 1, "solo un grupo con variantes");
  assert.equal(g[0].canon, "Agua Purificada");
  assert.deepEqual(g[0].variantes, ["agua purificada"]);
  close(g[0].monto, 53660.50, 0.01);
});
t("sin lista oficial, gana la variante con más dinero", () => {
  S.state = { budget: {}, categorias: ["Cárnicos"], weeks: [{ id: "w1", cortes: [], retiros: [],
    gastos: [
      { id: "a", categoria: "mant software", importe: 500 },
      { id: "b", categoria: "MANT SOFTWARE", importe: 9940 },
    ] }] };
  assert.equal(S.variantesDeCategoria()[0].canon, "MANT SOFTWARE");
});
t("las variantes dentro de facturas divididas también se detectan", () => {
  S.state = { budget: {}, categorias: [], weeks: [{ id: "w1", cortes: [], retiros: [], gastos: [
    { id: "d", categoria: "Dividida", importe: 300, _dividida: true, _partidas: [
      { categoria: "Desechables", importe: 200 }, { categoria: "DESECHABLES", importe: 100 }] }] }] };
  const g = S.variantesDeCategoria();
  assert.equal(g.length, 1);
  close(g[0].monto, 300, 0.01);
});

console.log("\n== Variantes invisibles (mismo texto, distintos espacios) ==");
t("dos categorías que se ven IGUAL en pantalla se reconocen como la misma", () => {
  // El HTML colapsa los espacios: "MANT SOFTWARE" y "MANT  SOFTWARE" se pintan idénticas.
  assert.equal(S._normCat("MANT SOFTWARE"), S._normCat("MANT  SOFTWARE"));
  assert.equal(S._normCat("MANT SOFTWARE"), S._normCat("MANT SOFTWARE "));
  assert.equal(S._normCat("RENTA DEPTO CICSA"), S._normCat(" RENTA  DEPTO CICSA "));
  assert.equal(S._normCat("Mant Software"), S._normCat("MANT\u00a0SOFTWARE"), "espacio no separable");
});
t("las dos tarjetas repetidas se unifican en un solo grupo", () => {
  S.state = { budget: {}, categorias: ["MANT SOFTWARE", "RENTA DEPTO CICSA"], weeks: [{ id: "w1",
    cortes: [], retiros: [], gastos: [
      { id: "a", categoria: "MANT SOFTWARE",   importe: 10440 },
      { id: "b", categoria: "MANT  SOFTWARE",  importe: 8000 },
      { id: "c", categoria: "RENTA DEPTO CICSA",  importe: 4500 },
      { id: "d", categoria: "RENTA DEPTO CICSA ", importe: 15000 },
    ] }] };
  const g = S.variantesDeCategoria().sort((a, b) => a.canon.localeCompare(b.canon));
  assert.equal(g.length, 2, "los dos pares repetidos");
  assert.equal(g[0].canon, "MANT SOFTWARE");        close(g[0].monto, 18440, 0.01);
  assert.equal(g[1].canon, "RENTA DEPTO CICSA");    close(g[1].monto, 19500, 0.01);
  g.forEach(x => x.variantes.forEach(v => S.renombrarCategoriaEnEstado(v, x.canon)));
  assert.deepEqual(S._categoriasEnUso().sort(), ["MANT SOFTWARE", "RENTA DEPTO CICSA"]);
  assert.equal(S.variantesDeCategoria().length, 0, "ya no queda ninguna repetida");
});
t("al capturar, un nombre con espacios de más nace ya limpio", () => {
  S.state = { weeks: [], budget: {}, categorias: ["Cárnicos"] };
  assert.equal(S.canonizarCategoria("  Mant   Software  "), "Mant Software");
});
t("sigue sin fusionar categorías realmente distintas", () => {
  assert.notEqual(S._normCat("RENTA DEPTO CICSA"), S._normCat("renta depto"));
});

console.log("\n== Balance operativo del periodo ==");
const RFC_YO = "CIC190426SD4";
const semBal = (gastos, cortes, retiros) => [{ id: "w1", label: "s", ini: "2026-06-29", fin: "2026-07-26",
  gastos: gastos || [], cortes: cortes || [], retiros: retiros || [] }];
t("suma lo facturado (subtotal) más el efectivo, y resta los egresos", () => {
  S.state = { budget: {}, weeks: semBal(
    [{ id: "g1", fecha: "2026-07-05", importe: 300000 }, { id: "g2", fecha: "2026-07-10", importe: 200000 }],
    [{ fecha: "2026-07-06", monto: 80000 }, { fecha: "2026-07-13", monto: 70000 }]) };
  const r = S.balanceOperativo([
    { rfc: RFC_YO, fecha: "2026-07-08", subtotal: 500000, total: 580000, tipo: "I" },
  ], "2026-06-29", "2026-07-26", RFC_YO);
  close(r.facturado, 500000, 0.01);            // subtotal, NO el total con IVA
  close(r.efectivo, 150000, 0.01);
  close(r.entradas, 650000, 0.01);
  close(r.salidas, 500000, 0.01);
  close(r.resultado, 150000, 0.01);
  close(r.margen, 150000 / 650000 * 100, 0.01);
});
t("lo cobrado con terminal entra al balance como venta, aparte del efectivo", () => {
  // El JSON de Manejo de Efectivo trae `terminal` en cada corte. Caja no lo cuenta contra el dinero
  // físico, pero el balance mide la salud del periodo: sin esto las ventas con tarjeta no existían.
  S.state = { budget: {}, weeks: semBal([{ id: "g1", fecha: "2026-07-05", importe: 100000 }],
    [{ fecha: "2026-07-06", monto: 80000, terminal: 12000.5 }, { fecha: "2026-07-13", monto: 70000, terminal: 0 },
     { fecha: "2026-08-03", monto: 5000, terminal: 999 }]) };
  const r = S.balanceOperativo([], "2026-06-29", "2026-07-26", RFC_YO);
  close(r.efectivo, 150000, 0.01, "el efectivo no cambia");
  close(r.terminal, 12000.5, 0.001, "solo los cortes del periodo");
  close(r.entradas, 162000.5, 0.01);
  close(r.resultado, 62000.5, 0.01);
  S.state = { budget: {}, weeks: semBal([], [{ fecha: "2026-07-06", monto: 100 }]) };
  close(S.balanceOperativo([], "2026-06-29", "2026-07-26", RFC_YO).terminal, 0, 0.001, "cortes viejos sin terminal suman cero");
  const det = S.ingresosDetalle([], "2026-06-29", "2026-07-26", RFC_YO);
  assert.equal(det.cortes[0].terminal, 0);
  assert.ok(/b\.terminal>0\?fila\("<strong>Ventas con tarjeta<\/strong>"/.test(_cuerpoDe("renderBalance")), "se ve en pantalla");
  assert.ok(/Ventas con tarjeta/.test(_cuerpoDe("exportarBalancePDF")) && /Ventas con tarjeta/.test(_cuerpoDe("exportarBalanceExcel")), "y en lo que se exporta");
});
t("el IVA no cuenta como ingreso", () => {
  S.state = { budget: {}, weeks: semBal([], []) };
  const r = S.balanceOperativo([{ rfc: RFC_YO, fecha: "2026-07-08", subtotal: 100000, total: 116000, tipo: "I" }],
    "2026-06-29", "2026-07-26", RFC_YO);
  close(r.facturado, 100000, 0.01);
});
t("solo cuenta lo que EMITIÓ la empresa, no lo que le facturan", () => {
  S.state = { budget: {}, weeks: semBal([], []) };
  const r = S.balanceOperativo([
    { rfc: RFC_YO,          fecha: "2026-07-08", subtotal: 100000, tipo: "I" },
    { rfc: "PBA010101BBB",  fecha: "2026-07-09", subtotal: 26484,  tipo: "I" },   // proveedor: es egreso
  ], "2026-06-29", "2026-07-26", RFC_YO);
  close(r.facturado, 100000, 0.01);
  assert.equal(r.nFacturas, 1);
});
t("complementos de pago no son venta nueva; las notas de crédito restan", () => {
  S.state = { budget: {}, weeks: semBal([], []) };
  const r = S.balanceOperativo([
    { rfc: RFC_YO, fecha: "2026-07-08", subtotal: 100000, tipo: "I" },
    { rfc: RFC_YO, fecha: "2026-07-09", subtotal: 100000, tipo: "P" },   // complemento: no suma
    { rfc: RFC_YO, fecha: "2026-07-10", subtotal: 5000,   tipo: "E" },   // nota de crédito: resta
  ], "2026-06-29", "2026-07-26", RFC_YO);
  close(r.facturado, 100000, 0.01);
  close(r.notasCredito, 5000, 0.01);
  close(r.entradas, 95000, 0.01);
});
t("los retiros de caja NO son salida (se informan aparte)", () => {
  S.state = { budget: {}, weeks: semBal(
    [{ id: "g1", fecha: "2026-07-05", importe: 100000 }], [{ fecha: "2026-07-06", monto: 50000 }],
    [{ fecha: "2026-07-07", monto: 30000 }]) };
  const r = S.balanceOperativo([], "2026-06-29", "2026-07-26", RFC_YO);
  close(r.salidas, 100000, 0.01, "el retiro no debe sumarse a las salidas");
  close(r.retiros, 30000, 0.01);
});
t("un periodo con más salidas que entradas da resultado negativo", () => {
  S.state = { budget: {}, weeks: semBal([{ id: "g1", fecha: "2026-07-05", importe: 900000 }], []) };
  const r = S.balanceOperativo([{ rfc: RFC_YO, fecha: "2026-07-08", subtotal: 500000, tipo: "I" }],
    "2026-06-29", "2026-07-26", RFC_YO);
  close(r.resultado, -400000, 0.01);
  assert.ok(r.resultado < 0);
});
t("un CFDI descartado a mano no entra al balance", () => {
  S.state = { budget: {}, weeks: semBal([], []) };
  const r = S.balanceOperativo([{ rfc: RFC_YO, fecha: "2026-07-08", subtotal: 100000, tipo: "I", ignorado: true }],
    "2026-06-29", "2026-07-26", RFC_YO);
  close(r.facturado, 0, 0.01);
});
t("sin RFC configurado no inventa ingresos", () => {
  S.state = { budget: {}, weeks: semBal([], []) };
  const r = S.balanceOperativo([{ rfc: RFC_YO, fecha: "2026-07-08", subtotal: 100000, tipo: "I" }],
    "2026-06-29", "2026-07-26", "");
  close(r.facturado, 0, 0.01);
});
t("un CFDI viejo sin subtotal cae al total, en vez de contarse como cero", () => {
  S.state = { budget: {}, weeks: semBal([], []) };
  const r = S.balanceOperativo([{ rfc: RFC_YO, fecha: "2026-07-08", total: 58000, tipo: "I" }],
    "2026-06-29", "2026-07-26", RFC_YO);
  close(r.facturado, 58000, 0.01);
});
t("lo de fuera del periodo no entra", () => {
  S.state = { budget: {}, weeks: semBal(
    [{ id: "g1", fecha: "2026-05-01", importe: 999999 }], [{ fecha: "2026-05-02", monto: 999999 }]) };
  const r = S.balanceOperativo([{ rfc: RFC_YO, fecha: "2026-05-03", subtotal: 999999, tipo: "I" }],
    "2026-06-29", "2026-07-26", RFC_YO);
  close(r.entradas, 0, 0.01); close(r.salidas, 0, 0.01);
});

console.log("\n== Desglose de ingresos (para conciliar contra estimaciones) ==");
t("cada factura emitida sale con su folio legible y su cliente", () => {
  S.state = { budget: {}, weeks: [{ id: "w1", gastos: [], retiros: [],
    cortes: [{ fecha: "2026-07-06", label: "Lunes", monto: 80000 }] }] };
  const d = S.ingresosDetalle([
    { rfc: RFC_YO, fecha: "2026-07-08", subtotal: 500000, serie: "A", folioComp: "1024",
      nombreReceptor: "CLIENTE COMEDOR SA", tipo: "I", uuid: "UUID-1" },
  ], "2026-06-29", "2026-07-26", RFC_YO);
  assert.equal(d.facturas.length, 1);
  assert.equal(d.facturas[0].folio, "A1024", "serie + folio, no el UUID");
  assert.equal(d.facturas[0].cliente, "CLIENTE COMEDOR SA");
  close(d.facturas[0].monto, 500000, 0.01);
  assert.equal(d.cortes.length, 1);
  assert.equal(d.cortes[0].label, "Lunes");
});
t("una factura sin folio cae al UUID, no se queda en blanco", () => {
  S.state = { budget: {}, weeks: [{ id: "w1", gastos: [], cortes: [], retiros: [] }] };
  const d = S.ingresosDetalle([{ rfc: RFC_YO, fecha: "2026-07-08", subtotal: 1000, tipo: "I",
    uuid: "B876F3AC-8DD9-455D-0000-000000000001" }], "2026-06-29", "2026-07-26", RFC_YO);
  assert.equal(d.facturas[0].folio, "B876F3AC");
  assert.equal(d.facturas[0].cliente, "—", "sin receptor guardado");
});
t("la nota de crédito aparece en negativo y marcada", () => {
  S.state = { budget: {}, weeks: [{ id: "w1", gastos: [], cortes: [], retiros: [] }] };
  const d = S.ingresosDetalle([
    { rfc: RFC_YO, fecha: "2026-07-08", subtotal: 100000, tipo: "I", uuid: "u1" },
    { rfc: RFC_YO, fecha: "2026-07-20", subtotal: 5000,   tipo: "E", uuid: "u2" },
  ], "2026-06-29", "2026-07-26", RFC_YO);
  assert.equal(d.facturas.length, 2);
  const nc = d.facturas.find(f => f.tipo === "E");
  close(nc.monto, -5000, 0.01);
});
t("el detalle suma exactamente lo que reporta el balance", () => {
  S.state = { budget: {}, weeks: [{ id: "w1", gastos: [], retiros: [],
    cortes: [{ fecha: "2026-07-06", monto: 80000 }, { fecha: "2026-07-13", monto: 70000 }] }] };
  const cf = [
    { rfc: RFC_YO, fecha: "2026-07-08", subtotal: 500000, tipo: "I", uuid: "u1" },
    { rfc: RFC_YO, fecha: "2026-07-15", subtotal: 300000, tipo: "I", uuid: "u2" },
    { rfc: RFC_YO, fecha: "2026-07-16", subtotal: 300000, tipo: "P", uuid: "u3" },  // no es venta
    { rfc: "OTRO010101XXX", fecha: "2026-07-09", subtotal: 26484, tipo: "I", uuid: "u4" },
  ];
  const b = S.balanceOperativo(cf, "2026-06-29", "2026-07-26", RFC_YO);
  const d = S.ingresosDetalle(cf, "2026-06-29", "2026-07-26", RFC_YO);
  close(d.facturas.reduce((s, f) => s + f.monto, 0), b.facturado - b.notasCredito, 0.01);
  close(d.cortes.reduce((s, c) => s + c.monto, 0), b.efectivo, 0.01);
  assert.equal(d.facturas.length, 2, "el complemento de pago y el CFDI ajeno no entran");
});
t("el detalle sale ordenado por fecha", () => {
  S.state = { budget: {}, weeks: [{ id: "w1", gastos: [], cortes: [], retiros: [] }] };
  const d = S.ingresosDetalle([
    { rfc: RFC_YO, fecha: "2026-07-20", subtotal: 1, tipo: "I", uuid: "c" },
    { rfc: RFC_YO, fecha: "2026-07-01", subtotal: 1, tipo: "I", uuid: "a" },
    { rfc: RFC_YO, fecha: "2026-07-10", subtotal: 1, tipo: "I", uuid: "b" },
  ], "2026-06-29", "2026-07-26", RFC_YO);
  assert.deepEqual(d.facturas.map(f => f.fecha), ["2026-07-01", "2026-07-10", "2026-07-20"]);
});

// ── Autenticación contra Firebase Storage ───────────────────────────────
// El bug real: se mandaba «Bearer <idToken>», que Storage no reconoce — trataba la petición
// como anónima, las reglas devolvían 403, la subida fallaba en silencio y la factura no se
// podía abrir. El SDK oficial manda «Firebase <idToken>».
const setScheme = (v) => vm.runInContext("_storageAuthScheme = " + JSON.stringify(v) + ";", sandbox);
const getScheme = () => vm.runInContext("_storageAuthScheme", sandbox);
// Devuelve [fn, llamadas]: fn responde ok solo al esquema indicado.
function fetchQueAcepta(esquema) {
  const llamadas = [];
  return [async (url, o) => {
    const h = (o && o.headers && o.headers.Authorization) || "";
    llamadas.push(h);
    return h.startsWith(esquema + " ") ? { ok: true, status: 200 } : { ok: false, status: 403 };
  }, llamadas];
}
// ── Filtro de categoría en Auditoría ────────────────────────────────────
// El bug: "" ya significaba "todas", así que al saltar desde Presupuesto a las facturas SIN
// categoría el filtro llegaba vacío y la pantalla mostraba TODO. Ahora va un centinela.
// ── Respaldos ───────────────────────────────────────────────────────────
// Toda la contabilidad vive en un solo documento que se reescribe completo. Sin copias, un
// borrado o una fusión mala eran irreversibles.
// ── Escapado de texto del usuario ───────────────────────────────────────
// El nombre del proveedor lo escribe cualquiera del equipo (y a veces lo extrae la IA de una
// factura) y termina en innerHTML. Sin escapar, un nombre con comillas ejecuta código en la
// sesión de quien abra la pantalla — incluido el admin.
console.log("\n== Escapado de texto del usuario ==");
t("esc neutraliza los cinco caracteres que rompen el HTML", () => {
  assert.equal(S.esc('<img src=x>'), "&lt;img src=x&gt;");
  assert.equal(S.esc('a"b'), "a&quot;b");
  assert.equal(S.esc("a'b"), "a&#39;b");
  assert.equal(S.esc("a&b"), "a&amp;b");
  assert.equal(S.esc("<&>"), "&lt;&amp;&gt;");   // el & primero, si no se doblan las entidades
});
t("esc no inventa nada con null, undefined ni números", () => {
  assert.equal(S.esc(null), ""); assert.equal(S.esc(undefined), "");
  assert.equal(S.esc(0), "0"); assert.equal(S.esc("ACME"), "ACME");
});
t("escAttrJs escapa para JavaScript ANTES que para HTML", () => {
  // La comilla simple sale como \' (escape de JS) y luego como entidad (escape de HTML):
  // al decodificar el navegador queda \' dentro de la cadena de JS.
  assert.equal(S.escAttrJs("O'BRIEN"), "O\\&#39;BRIEN");
  // La comilla doble es la que cierra el atributo: tiene que salir como entidad.
  assert.ok(!S.escAttrJs('ACME" onfocus="x').includes('"'), "no puede quedar una comilla doble cruda");
  // La diagonal invertida se dobla, si no se comería el escape siguiente.
  assert.equal(S.escAttrJs("a\\b"), "a\\\\b");
});
// BUG REAL, cerrado el 2026-08-28: el panel de usuarios metia el nombre en un onclick con
// JSON.stringify(nombre).replace(/"/g,'&quot;'). Eso escapa la comilla doble, pero NO el &.
// Un nombre que contuviera el texto literal "&quot;" pasaba entero al atributo, el analizador
// de HTML lo decodificaba a una comilla de verdad, y el de JavaScript veia la cadena cerrada:
//   nombre  = a&quot;+alert(1)+&quot;b
//   atributo= editarNombreUsuario('uid', "a&quot;+alert(1)+&quot;b")
//   tras decodificar HTML -> editarNombreUsuario('uid', "a"+alert(1)+"b")   <- ejecuta
// escAttrJs escapa el & primero, asi que el &quot; se queda como texto y nunca vuelve a ser
// comilla. Solo lo podia disparar un usuario dado de alta, y contra el admin — que es quien
// abre ese panel.
t("un nombre con &quot; adentro no puede cerrar la cadena del onclick", () => {
  const r = S.escAttrJs('a&quot;+alert(1)+&quot;b');
  assert.ok(!/(^|[^&])&quot;/.test(r), "el &quot; del nombre tiene que quedar neutralizado");
  assert.ok(r.includes("&amp;quot;"), "el & se escapa primero, si no todo lo demas da igual");
  assert.ok(!r.includes('"'), "no puede quedar una comilla doble cruda");
});

t("escAttrJs deja inertes las cargas que se probaron en el navegador", () => {
  [`ACME" onfocus="window.x=1" autofocus q="`,
   `ACME' onmouseover='window.x=1' q='`,
   `<img src=x onerror="window.x=1">`].forEach(carga => {
    const r = S.escAttrJs(carga);
    assert.ok(!r.includes('"'), "sin comilla doble cruda: " + r);
    assert.ok(!r.includes("<"), "sin < crudo: " + r);
    // toda comilla simple que quede va precedida de su escape de JS
    assert.ok(!/(^|[^\\])&#39;/.test(r.replace(/\\&#39;/g, "")), "comilla simple sin escapar: " + r);
  });
});
t("los nombres normales sobreviven: el escape se deshace al mostrarse", () => {
  // El navegador decodifica las entidades, así que lo que ve el usuario es el texto original.
  const decodificar = (x) => x.replace(/&lt;/g,"<").replace(/&gt;/g,">")
    .replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,"&");
  [`MC DONALD'S`, `AGUA & HIELO`, `OFFICE DEPOT DE MÉXICO`, `CÍA "EL BUENO"`].forEach(n =>
    assert.equal(decodificar(S.esc(n)), n, n));
});

console.log("\n== Respaldos ==");
const estadoCon = (gastos, cortes) => ({ weeks: [
  { id: "w1", gastos: gastos.slice(0, Math.ceil(gastos.length / 2)), cortes: cortes || [], retiros: [] },
  { id: "w2", gastos: gastos.slice(Math.ceil(gastos.length / 2)), cortes: [], retiros: [] },
]});
t("el resumen cuenta gastos e importe de TODAS las semanas", () => {
  const r = S.resumenEstado(estadoCon(
    [{ importe: 100 }, { importe: 250.5 }, { importe: 49.5 }], [{ monto: 1 }, { monto: 2 }]));
  assert.equal(r.semanas, 2); assert.equal(r.gastos, 3);
  close(r.importe, 400); assert.equal(r.cortes, 2);
});
t("un estado vacío da cero, no explota", () => {
  assert.deepEqual(S.resumenEstado({ weeks: [] }), { semanas: 0, gastos: 0, cortes: 0, importe: 0 });
  assert.equal(S.resumenEstado(null).gastos, 0);
  assert.equal(S.resumenEstado({}).gastos, 0);
});
t("un importe corrupto no contamina el total", () => {
  const r = S.resumenEstado({ weeks: [{ gastos: [{ importe: 100 }, { importe: "x" }, { importe: null }] }] });
  assert.equal(r.gastos, 3); close(r.importe, 100);
});
t("solo pasa por respaldo válido lo que tiene semanas", () => {
  assert.equal(S._estadoValido({ weeks: [] }), true);
  ["", null, undefined, 42, "texto", {}, { weeks: "no" }, []].forEach(x =>
    assert.equal(S._estadoValido(x), false, JSON.stringify(x) + " no debería pasar"));
});
console.log("\n== Filtro de categoría en Auditoría ==");
const GASTOS_CAT = [
  { id: "a", fecha: "2026-07-05", proveedor: "POLLO", categoria: "Cárnicos", importe: 100 },
  { id: "b", fecha: "2026-07-06", proveedor: "MISTERIO 1", categoria: "", importe: 20000 },
  { id: "c", fecha: "2026-07-07", proveedor: "MISTERIO 2", importe: 3059.01 },          // ni la clave existe
  { id: "d", fecha: "2026-07-08", proveedor: "MIXTA", categoria: "Cárnicos", importe: 500,
    _dividida: true, _partidas: [{ categoria: "Cárnicos", importe: 300 }, { categoria: "", importe: 200 }] },
  { id: "e", fecha: "2026-08-01", proveedor: "FUERA DE RANGO", categoria: "", importe: 999 },
];
const conFiltro = (f) => {
  S.state = { budget: {}, weeks: [{ id: "w1", gastos: GASTOS_CAT, cortes: [], retiros: [] }] };
  S.__dom = { rFechaIni: "2026-07-01", rFechaFin: "2026-07-31", rCategoria: f, rProveedor: "" };
  return S.gastosFiltradosReporte().map(g => g.id);
};
t("sin filtro salen todas las del rango", () => {
  assert.deepEqual(conFiltro("").sort(), ["a", "b", "c", "d"]);
});
t("el centinela trae SOLO las facturas sin categoría", () => {
  assert.deepEqual(conFiltro("__SIN__").sort(), ["b", "c", "d"]);
});
t("una categoría normal no arrastra las que no tienen ninguna", () => {
  assert.deepEqual(conFiltro("Cárnicos").sort(), ["a", "d"]);
});
t("la factura dividida entra por su partida sin categoría, no por su encabezado", () => {
  const soloSin = conFiltro("__SIN__");
  assert.ok(soloSin.includes("d"), "tiene una partida sin categoría");
  S.__dom = { rFechaIni: "2026-07-01", rFechaFin: "2026-07-31", rCategoria: "__SIN__", rProveedor: "" };
  const g = S.gastosFiltradosReporte().find(x => x.id === "d");
  assert.equal(g.categoria, "Cárnicos", "el encabezado sí tiene categoría; entra por la partida");
});
t("el rango de fechas sigue mandando sobre el centinela", () => {
  assert.ok(!conFiltro("__SIN__").includes("e"), "agosto queda fuera del rango de julio");
});
t("el filtro de proveedor se combina con el centinela", () => {
  S.state = { budget: {}, weeks: [{ id: "w1", gastos: GASTOS_CAT, cortes: [], retiros: [] }] };
  S.__dom = { rFechaIni: "2026-07-01", rFechaFin: "2026-07-31", rCategoria: "__SIN__", rProveedor: "MISTERIO 1" };
  assert.deepEqual(S.gastosFiltradosReporte().map(g => g.id), ["b"]);
});

t("Auditoría usa el SPEI en filtros, partidas y Excel sin mover el XML ni la semana",()=>{
  const g={...GASTOS_CAT[3],fechaTransferenciaAudit:"2026-06-02",semanaPresup:"2026-07-06"};
  S.state={weeks:[{gastos:[g]}]};
  S.__dom={rFechaIni:"2026-07-01",rFechaFin:"2026-07-31",rCategoria:"Cárnicos",rProveedor:""};
  assert.equal(S.gastosFiltradosReporte().length,0);
  S.__dom.rFechaIni=S.__dom.rFechaFin="2026-06-02";
  const [r]=S.renglonesAuditoria(S.gastosFiltradosReporte(),"Cárnicos");
  assert.equal(r.importe,300);
  assert.equal(r._fechaFiscalReporte,"2026-07-08");
  assert.equal(S.filasDetalleGastos([r])[0][0],"2026-06-02");
  assert.equal(g.fecha,"2026-07-08");
  assert.equal(g.semanaPresup,"2026-07-06");
});
t("Fechas SPEI exige una coincidencia única, fecha válida y monto al centavo",()=>{
  const g={id:"a",factura:"A",importe:10.05,fecha:"2026-07-15"};
  const plan=(s,gs=[g])=>S.planFechasAuditoria(s,gs,"2026-08-01");
  const linea="A 10.05 2026-07-01";
  assert.equal(plan(linea)[0].nueva,"2026-07-01");
  assert.equal(plan("A 10.05 fiscal")[0].nueva,"");
  assert.throws(()=>plan(linea,[g,{...g,id:"b"}]));
  for(const s of ["",linea+"\n"+linea,"A 10.04 2026-07-01","B 10.05 2026-07-01","A 10.05 2026-02-30","A 10.05 2026-08-02"]) assert.throws(()=>plan(s));
  assert.equal(g.fechaTransferenciaAudit,undefined);
});

console.log("\n== Respaldos (asíncrono) ==");

async function pruebasStorage() {
  const T = tAsync;

  // Los espias PISABAN S.fbDeleteDoc / S.fbSet y no los devolvian nunca: cualquier prueba
  // posterior recibia el espia en vez de la funcion real y fallaba por un motivo que no tenia
  // nada que ver consigo misma. Se restauran al terminar.
  const _realDelete = S.fbDeleteDoc, _realSet = S.fbSet;
  const restaurarEspias = () => { S.fbDeleteDoc = _realDelete; S.fbSet = _realSet; };
  const espiarPoda = () => {
    const borrados = [], indices = [];
    S.fbDeleteDoc = async (col, id) => { borrados.push(col + "/" + id); };
    S.fbSet = async (path, data) => { indices.push({ path, data }); };
    return { borrados, indices };
  };
  const setRol = (r) => vm.runInContext(`currentRole = ${JSON.stringify(r)};`, sandbox);

  await T("la poda conserva los 30 más recientes y borra el resto", async () => {
    setRol("admin");
    const { borrados } = espiarPoda();
    // listarRespaldos ya entrega del más nuevo al más viejo
    const lista = Array.from({ length: 40 }, (_, i) =>
      ({ id: "respaldo-2026-06-" + String(40 - i).padStart(2, "0") }));
    const n = await S.podarRespaldos(lista);
    assert.equal(n, 10, "40 - 30 conservados");
    assert.equal(borrados.length, 10);
    assert.ok(borrados.every(b => b.startsWith("respaldos/respaldo-")));
    assert.ok(borrados.includes("respaldos/respaldo-2026-06-01"), "borra el más viejo");
    assert.ok(!borrados.includes("respaldos/respaldo-2026-06-40"), "conserva el más nuevo");
  });

  await T("la poda deja el índice sin lo que borró", async () => {
    setRol("admin");
    const { indices } = espiarPoda();
    const lista = Array.from({ length: 32 }, (_, i) =>
      ({ id: "respaldo-2026-06-" + String(32 - i).padStart(2, "0") }));
    await S.podarRespaldos(lista);
    assert.equal(indices.length, 1, "se reescribe el índice una vez");
    assert.equal(indices[0].path, "respaldos/_indice");
    assert.equal(indices[0].data.length, 30);
    assert.ok(!indices[0].data.some(x => x.id === "respaldo-2026-06-01"), "el borrado sale del índice");
  });

  await T("el _indice nunca se borra: no lleva el prefijo", async () => {
    setRol("admin");
    const { borrados } = espiarPoda();
    const lista = Array.from({ length: 35 }, (_, i) => ({ id: "respaldo-" + i }));
    lista.push({ id: "_indice" });                   // al final, en la zona de poda
    await S.podarRespaldos(lista);
    assert.ok(!borrados.some(b => b.endsWith("/_indice")), "el índice jamás se borra");
  });

  await T("un operativo no poda nada — borrar es solo del admin en las reglas", async () => {
    setRol("operativo");
    const { borrados } = espiarPoda();
    const n = await S.podarRespaldos(Array.from({ length: 40 }, (_, i) => ({ id: "respaldo-" + i })));
    assert.equal(n, 0); assert.equal(borrados.length, 0);
    setRol("admin");
  });

  await T("con 30 o menos no borra nada", async () => {
    setRol("admin");
    const { borrados } = espiarPoda();
    const n = await S.podarRespaldos(Array.from({ length: 30 }, (_, i) => ({ id: "respaldo-" + i })));
    assert.equal(n, 0); assert.equal(borrados.length, 0);
  });

  console.log("\n== Autenticación con Firebase Storage ==");

  await T("usa «Firebase <token>» — el esquema del SDK oficial, no «Bearer»", async () => {
    setScheme(null);
    const [f, llamadas] = fetchQueAcepta("Firebase");
    S.fetch = f;
    const r = await S.fetchStorage("https://storage/x");
    assert.ok(r.ok);
    assert.equal(llamadas.length, 1, "no debió reintentar: el primer esquema funcionó");
    assert.equal(llamadas[0], "Firebase TOKEN");
    assert.equal(getScheme(), "Firebase");
  });

  await T("si Storage rechaza «Firebase» con 403, reintenta con «Bearer»", async () => {
    setScheme(null);
    const [f, llamadas] = fetchQueAcepta("Bearer");
    S.fetch = f;
    const r = await S.fetchStorage("https://storage/x");
    assert.ok(r.ok, "el reintento debió funcionar");
    assert.deepEqual(llamadas, ["Firebase TOKEN", "Bearer TOKEN"]);
    assert.equal(getScheme(), "Bearer");
  });

  await T("una vez que sabe el esquema no vuelve a duplicar peticiones", async () => {
    setScheme("Bearer");
    const [f, llamadas] = fetchQueAcepta("Bearer");
    S.fetch = f;
    await S.fetchStorage("https://storage/x");
    await S.fetchStorage("https://storage/y");
    assert.equal(llamadas.length, 2, "una petición por factura, no dos");
  });

  await T("un 404 no dispara el reintento (no es problema de credencial)", async () => {
    setScheme(null);
    const llamadas = [];
    S.fetch = async (url, o) => { llamadas.push((o.headers||{}).Authorization); return { ok:false, status:404 }; };
    const r = await S.fetchStorage("https://storage/x");
    assert.equal(r.status, 404);
    assert.equal(llamadas.length, 1);
    assert.equal(getScheme(), null, "un 404 no confirma ningún esquema");
  });

  await T("si los dos esquemas fallan, devuelve el error original", async () => {
    setScheme(null);
    S.fetch = async () => ({ ok:false, status:403 });
    const r = await S.fetchStorage("https://storage/x");
    assert.equal(r.ok, false); assert.equal(r.status, 403);
    assert.equal(getScheme(), null, "no debe memorizar un esquema que no funcionó");
  });

  await T("sin sesión iniciada no manda cabecera de autorización", async () => {
    setScheme(null);
    const guardado = S.auth; S.auth = { currentUser: null };
    let vistas = null;
    S.fetch = async (url, o) => { vistas = (o && o.headers) || null; return { ok:true, status:200 }; };
    await S.fetchStorage("https://storage/x");
    assert.ok(!vistas || !vistas.Authorization, "sin usuario no hay token que mandar");
    S.auth = guardado;
  });

  await T("conserva método y cuerpo al reintentar la subida", async () => {
    setScheme(null);
    const vistas = [];
    S.fetch = async (url, o) => {
      vistas.push({ method:o.method, body:o.body, ct:(o.headers||{})["Content-Type"] });
      return { ok: ((o.headers||{}).Authorization||"").startsWith("Bearer "), status:403 };
    };
    await S.fetchStorage("https://storage/subir", { method:"POST", headers:{"Content-Type":"image/jpeg"}, body:"BLOB" });
    assert.equal(vistas.length, 2);
    vistas.forEach(v => { assert.equal(v.method, "POST"); assert.equal(v.body, "BLOB"); assert.equal(v.ct, "image/jpeg"); });
  });

  console.log("\n== Tipo de respaldo (imagen vs PDF) ==");

  await T("reconoce como imagen las URL de Storage con la ruta codificada", async () => {
    const u = (n) => "https://firebasestorage.googleapis.com/v0/b/b/o/" + encodeURIComponent("facturas/" + n);
    ["a.jpg", "a.jpeg", "a.PNG", "a.webp", "a.gif"].forEach(n =>
      assert.ok(S.esImagenRespaldo(u(n)), n + " debería contar como imagen"));
  });

  await T("un PDF (o un adjunto sin extensión conocida) no es imagen", async () => {
    const u = (n) => "https://firebasestorage.googleapis.com/v0/b/b/o/" + encodeURIComponent("facturas/" + n);
    ["a.pdf", "a.octet-stream", "a.xml", "sin_extension"].forEach(n =>
      assert.equal(S.esImagenRespaldo(u(n)), false, n + " no debería contar como imagen"));
    assert.equal(S.esImagenRespaldo(""), false);
    assert.equal(S.esImagenRespaldo(null), false);
  });

  restaurarEspias();   // que las pruebas de despues reciban las funciones reales
}

pruebasStorage().then(() => {
  // ── Importar cortes de Manejo de Cortes (contrato v2) ───────────────────
console.log("\n== Importar cortes de Manejo de Cortes ==");

// El ejemplo real del contrato v2 (recortado a lo esencial, mismos totales).
const archivoBase = () => ({
  version: 2, app: "cicsa-cortes-caja",
  periodo: { ini: "2026-08-01", fin: "2026-08-04" },
  emitido: "2026-08-05T18:24:00.000Z", saldoInicial: 9983.42,
  cortes: [
    { folio: "RCE-2026-00123", fecha: "2026-08-01", cajera: "JANE", turno: "1ERO",
      boletos25: 2725, contratistas: 960, otrosIngresos: 3065, terminal: 100, total: 6750 },
    { folio: "RCE-2026-00124", fecha: "2026-08-01", cajera: "KIKE", turno: "RUTA 1",
      boletos25: 925, contratistas: 240, otrosIngresos: 5, terminal: 0, total: 1170 },
  ],
  egresos: [
    { folio: "EGR-2026-00001", fecha: "2026-08-01", concepto: "RECARGA CELULAR", comprobante: "0001",
      autoriza: "DIANA IBARRA", monto: 100, clase: "gasto" },
    { folio: "EGR-2026-00005", fecha: "2026-08-03", concepto: "COMPRAS SAMS", comprobante: "ICAJG469779",
      autoriza: "XAVIER MINJAREZ", monto: 29487, clase: "gasto" },
    { folio: "EGR-2026-00003", fecha: "2026-08-01", concepto: "PAGO VUELO", comprobante: "0001",
      autoriza: "FRANCISCO GUAJARDO", monto: 10876, clase: "deposito" },
  ],
});

t("saldoInicial negativo del corte sirve para abrir el periodo siguiente en rojo", () => {
  // El importador escribe state.cajaSaldoInicial[periodo.ini] = { valor: saldoInicial }, y ese
  // valor puede ser negativo. La validación NO lo rechaza (es dato, no error).
  const a = archivoBase(); a.saldoInicial = -15563.83;
  assert.equal(S.validarArchivoCortes(a).ok, true);
  assert.ok(S._esNum(a.saldoInicial) && a.saldoInicial < 0, "un saldo negativo es un número válido");
});
t("un archivo bien formado pasa la validación", () => {
  assert.equal(S.validarArchivoCortes(archivoBase()).ok, true);
});
t("una aportacion con fecha invalida se rechaza", () => {
  const a = archivoBase();
  a.aportaciones = [{ folio:"APO-1", fecha:"no-es-fecha", monto:100 }];
  const v = S.validarArchivoCortes(a);
  assert.equal(v.ok, false);
  assert.ok(v.errores.some(e=>/Aportaci.*fecha/.test(e)));
});
t("una aportacion con monto invalido se rechaza", () => {
  // Entra al saldo como dinero, igual que un corte: un monto que no es numero lo envenena.
  const a = archivoBase();
  a.aportaciones = [{ folio:"APO-1", fecha:"2026-08-03", monto:"mucho" }];
  const v = S.validarArchivoCortes(a);
  assert.equal(v.ok, false);
  assert.ok(v.errores.some(e=>/Aportaci.*monto/.test(e)), "el error tiene que senialar el monto");
});
t("una aportacion sin folio se rechaza: sin folio no hay idempotencia", () => {
  const a = archivoBase();
  a.aportaciones = [{ fecha:"2026-08-03", monto:100 }];
  assert.ok(S.validarArchivoCortes(a).errores.some(e=>/Aportaci.*folio/.test(e)));
});
t("un folio de aportacion repetido dentro del archivo se caza", () => {
  const a = archivoBase();
  a.aportaciones = [{ folio:a.egresos[0].folio, fecha:"2026-08-03", monto:100 }];
  const v = S.validarArchivoCortes(a);
  assert.ok(v.errores.some(e=>/repetidos/i.test(e)));
});
t("sin aportaciones el archivo sigue siendo valido (v1 y v2 no las traen)", () => {
  const a = archivoBase(); delete a.aportaciones;
  assert.equal(S.validarArchivoCortes(a).ok, true);
});
t("rechaza versión desconocida", () => {
  const a = archivoBase(); a.version = 99;
  const r = S.validarArchivoCortes(a);
  assert.equal(r.ok, false); assert.ok(r.errores.some(e => /Versi/.test(e)));
});
t("rechaza un corte sin folio — es lo que evita duplicar", () => {
  const a = archivoBase(); delete a.cortes[0].folio;
  assert.equal(S.validarArchivoCortes(a).ok, false);
});
t("rechaza fecha en formato equivocado", () => {
  const a = archivoBase(); a.cortes[0].fecha = "01/08/2026";
  assert.equal(S.validarArchivoCortes(a).ok, false);
});
t("rechaza una columna de ingreso no numérica", () => {
  const a = archivoBase(); a.cortes[0].boletos25 = "$2,725.00";
  assert.equal(S.validarArchivoCortes(a).ok, false);
});
t("rechaza folios repetidos dentro del archivo", () => {
  const a = archivoBase(); a.egresos[1].folio = "EGR-2026-00001";
  const r = S.validarArchivoCortes(a);
  assert.equal(r.ok, false); assert.ok(r.errores.some(e => /repetid/i.test(e)));
});
t("un saldo inicial NEGATIVO es válido, no un error", () => {
  const a = archivoBase(); a.saldoInicial = -15563.83;
  assert.equal(S.validarArchivoCortes(a).ok, true);
});
t("acepta también la versión 1 del contrato", () => {
  const a = archivoBase(); a.version = 1;
  assert.equal(S.validarArchivoCortes(a).ok, true);
});

// La app de cortes pasó a la v3 y aquí no se actualizó la lista, así que el concentrado del mes
// se rechazaba de entrada con "Versión de archivo no reconocida (3)".
t("acepta la versión 3, que es la que exporta la app de cortes hoy", () => {
  const a = archivoBase(); a.version = 3;
  const r = S.validarArchivoCortes(a);
  assert.equal(r.ok, true, r.errores.join(" | "));
});
t("una versión que de verdad no se conoce se sigue rechazando", () => {
  const a = archivoBase(); a.version = 99;
  assert.equal(S.validarArchivoCortes(a).ok, false, "no se debe aceptar cualquier número");
});

// 'aportaciones' llegó con la v3 y esta pantalla no la importa. Tragárselo dejaría el saldo de
// caja corto sin explicación posible.
t("avisa que las aportaciones del archivo NO se importan", () => {
  const a = archivoBase();
  a.aportaciones = [{ folio: "APT-1", fecha: "2026-07-10", concepto: "Fondo", monto: 5000 }];
  const av = S.avisosControlCortes(a);
  assert.ok(av.some(x => /aportaci/i.test(x)), "debe mencionarlas");
  assert.ok(av.some(x => x.includes("5,000")), "debe decir cuánto dinero es");
});
t("sin aportaciones no inventa el aviso", () => {
  const a = archivoBase(); a.aportaciones = [];
  assert.ok(!S.avisosControlCortes(a).some(x => /aportaci/i.test(x)));
});

t("avisa si los totales no cuadran (archivo incompleto)", () => {
  const a = archivoBase();
  a.totales = { efectivo: 56067, egresos: 62121 };   // el archivo trae solo 2 cortes / 3 egresos
  const av = S.avisosControlCortes(a);
  assert.ok(av.length >= 1, "debe avisar que no cuadra");
});
t("sin totales no inventa avisos", () => {
  assert.deepEqual(S.avisosControlCortes(archivoBase()), []);
});

t("_pareceFolioFactura distingue folio de proveedor de vale interno", () => {
  assert.equal(S._pareceFolioFactura("ICAJG470108"), true);   // ticket de Sam's
  assert.equal(S._pareceFolioFactura("A-88213"), true);
  assert.equal(S._pareceFolioFactura("0005"), false);         // vale interno
  assert.equal(S._pareceFolioFactura("0007"), false);
  assert.equal(S._pareceFolioFactura("131862"), false);       // adelanto de nómina (numérico)
  assert.equal(S._pareceFolioFactura(""), false);
  assert.equal(S._pareceFolioFactura(null), false);
});
t("gastoMismoImporte caza por monto en fecha cercana AUNQUE el nombre difiera", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"g1", proveedor:"NUEVA WAL-MART DE MEXICO", factura:"A-88213", importe:5124, fecha:"2026-08-06" }
  ]}]};
  const m = S.gastoMismoImporte(5124, "2026-08-07");   // un día de diferencia
  assert.ok(m && m.id==="g1", "encuentra el gasto por importe, sin exigir el nombre");
});
t("gastoMismoImporte NO cruza contra otros renglones ya importados de un corte", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"c1", proveedor:"X", importe:5124, fecha:"2026-08-06", _folioEgreso:"EGR-1" }
  ]}]};
  assert.equal(S.gastoMismoImporte(5124, "2026-08-06"), null);
});
t("gastoMismoImporte ignora si la fecha está lejos", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"g1", proveedor:"X", importe:5124, fecha:"2026-07-01" }
  ]}]};
  assert.equal(S.gastoMismoImporte(5124, "2026-08-06"), null);
});
// El SAMS se SEÑALA, pero ya no se preselecciona "ignorar": la coincidencia es solo por importe
// y +-4 dias, sin mirar proveedor ni concepto. Con montos redondos engancha cualquier cosa (dos
// cargas de gas de $500, dos pagos de $20,000), y preseleccionar "ignorar" hacia que bastara con
// darle a Importar sin revisar para que el dinero desapareciera. Candidato, no veredicto.
t("el SAMS se SEÑALA por importe, pero entra como gasto — no se preselecciona ignorar", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"gmail", proveedor:"NUEVA WAL-MART DE MEXICO", factura:"A-88213", importe:5124, fecha:"2026-08-06" }
  ]}]};
  const c = S.clasificacionInicialEgreso({ concepto:"COMPRA SAMS", comprobante:"ICAJG470108", monto:5124, fecha:"2026-08-06", clase:"gasto" });
  assert.equal(c.clase, "gasto", "no se descuenta dinero sin que alguien lo confirme");
  assert.ok(c.dup, "pero se muestra el gasto parecido");
  assert.ok(c.aviso && /importe/i.test(c.aviso), "y se dice que la coincidencia es solo por importe");
});
// Una coincidencia FUERTE (mismo proveedor y misma factura) es literalmente el mismo documento.
// Antes eso arrancaba en "ignorar", y ahi se perdia el dinero: "ignorar" no crea gasto ni retiro
// y tampoco toca la factura que ya estaba. Si esa factura estaba como credito o transferencia, la
// salida de efectivo del concentrado no llegaba NUNCA a Caja, que solo suma esGastoEfectivo(). Lo
// correcto no es duplicar la factura ni descartar el movimiento: es vincularlos.
t("una coincidencia por proveedor+factura arranca en VINCULAR, no en ignorar", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"ya", proveedor:"COMPRA SAMS", factura:"ICAJG470108", importe:5124, fecha:"2026-08-06" }
  ]}]};
  const c = S.clasificacionInicialEgreso({ folio:"EGR-1", concepto:"COMPRA SAMS", comprobante:"ICAJG470108", monto:5124, fecha:"2026-08-06", clase:"gasto" });
  assert.equal(c.clase, "vincular_efectivo");
  assert.ok(c.dup && c.dup.gasto.id === "ya");
});
t("si la factura existente NO estaba en efectivo, el aviso lo dice", () => {
  // Es el caso que hacia desaparecer el dinero: la factura existe como credito, asi que la salida
  // de caja no contaba en ningun lado. Vincular es lo que la hace contar.
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"ya", proveedor:"COMPRA SAMS", factura:"ICAJG470108", importe:5124, fecha:"2026-08-06", formaPago:"credito" }
  ]}]};
  const c = S.clasificacionInicialEgreso({ folio:"EGR-1", concepto:"COMPRA SAMS", comprobante:"ICAJG470108", monto:5124, fecha:"2026-08-06" });
  assert.equal(c.clase, "vincular_efectivo");
  assert.ok(/NO esta registrada como pago de caja/.test(c.aviso.normalize("NFD").replace(/[\u0300-\u036f]/g, "")));
});
t("si la factura YA estaba en efectivo, se vincula sin duplicar el importe", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"ya", proveedor:"COMPRA SAMS", factura:"ICAJG470108", importe:5124, fecha:"2026-08-06", formaPago:"efectivo" }
  ]}]};
  const c = S.clasificacionInicialEgreso({ folio:"EGR-1", concepto:"COMPRA SAMS", comprobante:"ICAJG470108", monto:5124, fecha:"2026-08-06" });
  assert.equal(c.clase, "vincular_efectivo");
  assert.ok(/sin duplicar/.test(c.aviso));
});
t("una factura ya vinculada a otro folio NO se ofrece para vincular de nuevo", () => {
  // Vincularla dos veces seria decir que la misma factura se pago dos veces desde la caja.
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"ya", proveedor:"COMPRA SAMS", factura:"ICAJG470108", importe:5124, fecha:"2026-08-06", _folioEgreso:"EGR-OTRO" }
  ]}]};
  const c = S.clasificacionInicialEgreso({ folio:"EGR-1", concepto:"COMPRA SAMS", comprobante:"ICAJG470108", monto:5124, fecha:"2026-08-06" });
  assert.equal(c.clase, "ignorar");
  assert.ok(/EGR-OTRO/.test(c.aviso), "hay que decir con cual esta vinculada");
});
t("el aviso de comprobante-que-parece-factura NO se perdio al agregar vincular", () => {
  // Sobrevive de la version anterior: sin duplicado, un comprobante con letras puede ser una
  // factura que todavia no llega por Gmail/SAT, y hay que quedar pendiente de ella.
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[] }] };
  const c = S.clasificacionInicialEgreso({ folio:"EGR-1", concepto:"COMPRA SAMS", comprobante:"ICAJG470108", monto:5124, fecha:"2026-08-06" });
  assert.equal(c.clase, "gasto");
  assert.ok(/folio de factura/.test(c.aviso));
});
t("un egreso con comprobante de factura pero sin duplicado se avisa, no se ignora", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[] }] };
  const c = S.clasificacionInicialEgreso({ concepto:"COMPRA SAMS", comprobante:"ICAJG470108", monto:5124, fecha:"2026-08-06", clase:"gasto" });
  assert.equal(c.clase, "gasto");     // la factura quizá no ha llegado aún
  assert.ok(c.aviso, "avisa que el comprobante parece factura");
});
t("un vale interno normal no dispara ni ignore ni aviso", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[] }] };
  const c = S.clasificacionInicialEgreso({ concepto:"RECARGA CELULAR", comprobante:"0005", monto:100, fecha:"2026-08-05", clase:"gasto" });
  assert.equal(c.clase, "gasto");
  assert.ok(!c.aviso, "sin aviso para un vale interno");
});
t("clasificación inicial respeta la clase capturada", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", gastos:[], cortes:[], retiros:[] }] };
  const a = archivoBase();
  assert.equal(S.clasificacionInicialEgreso(a.egresos[0]).clase, "gasto");     // clase:gasto
  assert.equal(S.clasificacionInicialEgreso(a.egresos[2]).clase, "retiro");    // clase:deposito
});
t("clasificación inicial sugiere VINCULAR si ya existe un gasto igual", () => {
  // El SAMS ya está capturado (misma factura + proveedor): la factura entró por otro lado, pero el
  // efectivo sí salió del concentrado. Son el mismo hecho visto desde dos sistemas.
  S.state = { budget:{}, weeks:[{ id:"w1", cortes:[], retiros:[], gastos:[
    { id:"g1", proveedor:"COMPRAS SAMS", factura:"ICAJG469779", importe:29487, fecha:"2026-08-03" }
  ]}]};
  const a = archivoBase();
  const c = S.clasificacionInicialEgreso(a.egresos[1]);
  assert.equal(c.clase, "vincular_efectivo");
  assert.ok(c.dup, "trae el gasto que ya existía");
});
t("sin clase y sin duplicado, arranca como gasto", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", gastos:[], cortes:[], retiros:[] }] };
  const e = { folio:"EGR-9", fecha:"2026-08-01", concepto:"X", monto:50 };
  assert.equal(S.clasificacionInicialEgreso(e).clase, "gasto");
});

t("mergeEstados UNE los cortes ignorados de ambos dispositivos", () => {
  const r = S.mergeEstados(
    { weeks:[], cortesIgnorados:["EGR-1","EGR-2"] },
    { weeks:[], cortesIgnorados:["EGR-2","EGR-3"] });
  assert.deepEqual([...r.cortesIgnorados].sort(), ["EGR-1","EGR-2","EGR-3"]);
});
t("los folios ignorados se recuerdan, para que reimportar no los reofrezca", () => {
  S.state = { budget:{}, weeks:[{ id:"w1", gastos:[], cortes:[], retiros:[] }],
    cortesIgnorados:["EGR-2026-00005"] };
  assert.ok(S.foliosCorteIgnorados().has("EGR-2026-00005"));
  assert.ok(!S.foliosCorteIgnorados().has("EGR-2026-00001"));
});
t("sin nada ignorado, el set queda vacío (no truena con estado limpio)", () => {
  S.state = { budget:{}, weeks:[] };
  assert.equal(S.foliosCorteIgnorados().size, 0);
});
t("los folios ya importados se detectan para no repetir", () => {
  S.state = { budget:{}, weeks:[{ id:"w1",
    cortes:[{ id:"c1", _folioCorte:"RCE-2026-00123" }],
    gastos:[{ id:"g1", _folioEgreso:"EGR-2026-00001" }],
    retiros:[{ id:"r1", _folioEgreso:"EGR-2026-00003" }] }]};
  assert.ok(S.foliosCorteImportados().has("RCE-2026-00123"));
  assert.ok(S.foliosEgresoImportados().has("EGR-2026-00001"));
  assert.ok(S.foliosEgresoImportados().has("EGR-2026-00003"));
  assert.ok(!S.foliosCorteImportados().has("RCE-2026-99999"));
});

console.log("\n== cada ruta de Storage donde la app escribe tiene regla ==");
// Archivar 2026-09 devolvio 403 al subir: storage.rules declaraba facturas/ y cortes/, y la ruta
// archivo/ caia en el deny final. Nada en el repo lo decia — se descubrio apretando el boton en
// produccion, que es el peor lugar para enterarse. Estas pruebas parten de las subidas REALES del
// codigo, no de una lista escrita a mano: encuentran cada fetchStorage que sube algo, resuelven
// que prefijo usa y exigen que storage.rules traiga su bloque match.
// Lo que NO prueban, y hay que decirlo: que las reglas del repo sean las publicadas en la consola.
// Eso no se puede saber desde aqui.
const _reglasStorage = fs.readFileSync(path.join(__dirname, "..", "storage.rules"), "utf8");

function _prefijosDeStorageQueSeEscriben(){
  const subidas = [...script.matchAll(/uploadType=media&name=\$\{encodeURIComponent\((\w+)\)\}/g)];
  return subidas.map(m => {
    const v = m[1];
    // La ruta se arma justo antes de subirla: su declaracion es la ultima que quedo atras.
    const decl = [...script.slice(0, m.index)
      .matchAll(new RegExp("(?:const|let)\\s+" + v + "\\s*=\\s*`([^`]+)`", "g"))].pop();
    assert.ok(decl, `No encontre como se arma la ruta de Storage "${v}"`);
    let pref = decl[1].split("/")[0];
    const porConstante = pref.match(/^\$\{(\w+)\}$/);
    if (porConstante) {
      const val = script.match(new RegExp("const\\s+" + porConstante[1] + "\\s*=\\s*[\"']([^\"']+)[\"']"));
      assert.ok(val, `No encontre el valor de ${porConstante[1]}`);
      pref = val[1];
    }
    return pref;
  });
}

t("toda ruta de Storage donde la app escribe esta declarada en storage.rules", () => {
  const prefijos = _prefijosDeStorageQueSeEscriben();
  assert.ok(prefijos.length >= 3,
    `Solo encontre ${prefijos.length} subidas a Storage: el extractor se quedo ciego y la prueba ya no cubre nada`);
  [...new Set(prefijos)].forEach(p => {
    assert.ok(new RegExp("match\\s+/" + p + "/\\{").test(_reglasStorage),
      `storage.rules no declara /${p}/: subir ahi devuelve 403 y solo se descubre usando la app`);
  });
});

t("el archivo mensual no se puede borrar desde la app", () => {
  const i = _reglasStorage.indexOf("match /archivo/");
  assert.ok(i >= 0, "no encontre el bloque de archivo/ en storage.rules");
  const bloque = _reglasStorage.slice(i, _reglasStorage.indexOf("\n    }", i));
  assert.ok(/allow\s+delete:\s*if\s+false/.test(bloque),
    "cuando la fase 3 quite el mes del documento, este archivo sera la UNICA copia de esa contabilidad");
});

t("el archivo mensual solo lo escribe un admin, y solo como JSON", () => {
  const i = _reglasStorage.indexOf("match /archivo/");
  const bloque = _reglasStorage.slice(i, _reglasStorage.indexOf("\n    }", i));
  assert.ok(/allow\s+create,\s*update:\s*if\s+esAdmin\(\)/.test(bloque),
    "el gate de rol en el cliente no es una regla: archivarMes revisa currentRole, pero eso se cambia desde la consola del navegador");
  assert.ok(/contentType\s*==\s*'application\/json'/.test(bloque));
});

  // Las pruebas encoladas corren AQUI, en fila, antes del resumen y antes de salir. Ponerlas
  // sueltas dejaba promesas sin esperar: se entremezclaban, compartian estado y process.exit
  // mataba el proceso antes de que terminaran.
  (async () => {
    for (const [nombre, fn] of _colaAsync) await tAsync(nombre, fn);
    console.log(`\n${pass} pasaron, ${fail} fallaron`);
    process.exit(fail ? 1 : 0);
  })();
});
