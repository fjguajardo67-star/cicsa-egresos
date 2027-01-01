/* Dominio de ingredientes. Sin DOM, red ni fechas de carga como fechas de precio. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CicsaIngredients = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const norm = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const unique = values => [...new Set(values.filter(Boolean))];
  const number = x => x === '' || x == null ? NaN : Number(x);
  const positive = x => Number.isFinite(number(x)) && number(x) > 0;
  function date(value) {
    const s = String(value || '');
    if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/.test(s)) return '';
    if (s.length > 10 && (Number(s.slice(11,13)) > 23 || Number(s.slice(14,16)) > 59 || Number(s.slice(17,19)) > 59)) return '';
    const day = s.slice(0, 10), d = new Date(day + 'T12:00:00Z');
    return Number.isFinite(+d) && d.toISOString().slice(0, 10) === day ? s : '';
  }
  // Todo lo comprado se registra. Antes esto decidía si un producto servía como ingrediente de
  // FORX: dejaba fuera categorías enteras (limpieza, refrescos, desechables, combustible…) y
  // nombres sueltos (detergente, cloro, pepsi, unicel), y mandaba 391 de 736 productos a una
  // pestaña aparte llamada «Solo Egresos». Para un historial de compras esa regla no solo sobra,
  // estorba: el precio del detergente sube igual que el del aceite y hay que poder verlo.
  // Queda una sola exclusión, y no es una regla sino una decisión: lo que alguien omitió a mano.
  function destination(p) {
    if (p.estado === 'ignorado') return { include:false, reason:'Omitido a mano' };
    return { include:true, reason:'Registrado' };
  }
  function ingredientName(p) { return String(p.ingrediente_nombre || p.ingrediente_generico || p.nombre_comercial || '').trim(); }
  function groupId(p) { return p.ingrediente_id || (p.ingrediente_generico ? 'legacy:' + norm(p.ingrediente_generico) : 'producto:' + p.id); }
  const aliases = p => unique([p.nombre_comercial, p.nombre_normalizado, ...(p.alias_factura || [])].map(norm));
  function findProduct(products, input) {
    const name = norm(input.nombre), supplier = norm(input.proveedor);
    const candidates = products.filter(p => aliases(p).includes(name) && (!p.proveedor_nombre || norm(p.proveedor_nombre) === supplier));
    // Ambigüedad y cambios de unidad no se resuelven por posición en el arreglo.
    const fits = candidates.filter(p => !p.unidad_compra || !input.unidad || norm(p.unidad_compra) === norm(input.unidad));
    return fits.length === 1 ? fits[0] : null;
  }
  // conversion() vivía aquí: convertía el precio de la presentación a precio por kilo, litro,
  // pieza o porción, descontando la merma, para que FORX costeara recetas. Un historial de
  // compras no necesita nada de eso: el precio que importa es el que dice la factura.
  function observations(p) {
    const result = [...(p.compras_forx || [])];
    if (!result.length && positive(p.precio_actual)) result.push({
      id:'legacy:' + p.id, precio:number(p.precio_actual), fecha:p.fecha_precio || '',
      folio:p.factura_origen || '', proveedor:p.proveedor_nombre || '', origen:p.precio_origen || 'factura',
      fuente:p.precio_fuente || '', unidad:p.unidad_compra || '',
      fecha_consulta:p.precio_fecha_consulta || '', vigencia_hasta:p.precio_vigencia_hasta || '',
    });
    // Las compras ya guardadas conservan su campo conversion_forx: es dato histórico y borrarlo
    // sería reescribir 736 documentos por una limpieza. Simplemente ya no se calcula ninguno nuevo.
    return result;
  }
  function recordPurchase(p, obs) {
    if (!positive(obs.precio) || !obs.id) throw new Error('La partida necesita identificador y precio válido');
    const purchases = observations(p), at = purchases.findIndex(x => x.id === obs.id);
    const previous = at >= 0 ? purchases[at] : null;
    // Un XML puede completar la misma evidencia, no una compra adicional.
    if (previous && previous.evidencia === 'xml' && obs.evidencia !== 'xml' && !obs.correcciones?.length) return p;
    const recorded={...obs};
    if (at >= 0) purchases[at] = { ...previous, ...recorded }; else purchases.push(recorded);
    const updated = { ...p, compras_forx:purchases };
    const valid = purchases.filter(x => date(x.fecha) && positive(x.precio));
    const xmlReceipts=new Set(valid.filter(x=>x.evidencia==='xml'&&x.folio).map(x=>norm(x.folio)));
    const evidence=valid.filter(x=>x.evidencia==='xml'||x.correcciones?.length||!xmlReceipts.has(norm(x.folio)));
    const invoices = evidence.filter(x => x.origen !== 'web');
    const best = (invoices.length ? invoices : evidence).sort((a,b) => date(b.fecha).localeCompare(date(a.fecha)) || a.id.localeCompare(b.id))[0];
    if (best) Object.assign(updated, { precio_actual:best.precio, fecha_precio:best.fecha, factura_origen:best.folio || '', precio_origen:best.origen || 'factura' });
    return updated;
  }
  function keys(p) {
    const names = [ingredientName(p), ...(p.sinonimos_menu || [])];
    return unique(names.flatMap(name => {
      const s = String(name || '').trim(), lower = s.toLowerCase();
      return [s, lower, lower.charAt(0).toUpperCase() + lower.slice(1)].flatMap(x => [x, x.normalize('NFD').replace(/[\u0300-\u036f]/g, '')]);
    }));
  }
  function groups(products) {
    const map = new Map();
    products.filter(p => !p._internal).forEach(p => {
      const id = groupId(p);
      if (!map.has(id)) map.set(id, { id, name:ingredientName(p), products:[] });
      map.get(id).products.push(p);
    });
    return [...map.values()].sort((a,b) => a.name.localeCompare(b.name, 'es'));
  }
  // La compra más reciente del grupo, tal como la facturaron. Antes esto exigía que cada
  // presentación estuviera «validada» con su unidad de costeo y su nombre de ingrediente de FORX,
  // y convertía el precio a por-kilo descontando merma. Nada de eso aplica a un historial: el
  // precio que importa es el de la factura, por la presentación que se compró.
  function priceForGroup(group) {
    const included = group.products.filter(p => destination(p).include);
    if (!included.length) return { state:'excluido', reason:destination(group.products[0]).reason };
    const compras = [];
    for (const p of included)
      for (const o of observations(p))
        if (date(o.fecha) && positive(o.precio)) compras.push({ ...o, productId:p.id });
    if (!compras.length) return { state:'pendiente', reason:'Sin compras registradas todavía' };
    // El XML gana sobre la lectura de IA de la MISMA factura: es el dato fiscal, no una
    // interpretación de una imagen. Las dos describen una sola compra, no dos.
    const xmlReceipts = new Set(compras.filter(x=>x.evidencia==='xml'&&x.folio).map(x=>x.productId+'|'+norm(x.folio)));
    const evidencia = compras.filter(x=>x.evidencia==='xml'||x.correcciones?.length||!xmlReceipts.has(x.productId+'|'+norm(x.folio)));
    // Un precio consultado en internet (origen 'web') es provisional, no una compra: mientras
    // haya facturas, mandan ellas. Si no hay ninguna, se muestra el provisional en vez de nada.
    const facturas = evidencia.filter(x => x.origen !== 'web');
    const elegibles = facturas.length ? facturas : evidencia;
    // Si de una factura solo se conoce el día, no se inventa un orden por la hora de carga.
    const day = elegibles.map(x => x.fecha.slice(0,10)).sort().at(-1);
    let latest = elegibles.filter(x => x.fecha.slice(0,10) === day);
    if (latest.every(x => x.fecha.length > 10)) {
      const timestamp = latest.map(x => x.fecha).sort().at(-1);
      latest = latest.filter(x => x.fecha === timestamp);
    }
    latest.sort((a,b) => a.id.localeCompare(b.id));
    return { state:'listo', winner:latest[0], compras:evidencia, candidates:latest };
  }
  function homologate(products, sourceId, targetId) {
    const source = products.find(p => p.id === sourceId), target = products.find(p => p.id === targetId);
    if (!source || !target || sourceId === targetId) throw new Error('Selecciona dos productos distintos');
    if (!destination(source).include || !destination(target).include) throw new Error('Recupera primero el producto omitido');
    const sourceGroup = groupId(source), targetGroup = groupId(target);
    if (sourceGroup === targetGroup) return [];
    const members = products.filter(p => [sourceGroup,targetGroup].includes(groupId(p)));
    const name = ingredientName(target), id = target.ingrediente_id || 'ing:' + target.id;
    const synonyms = unique(members.flatMap(p => [ingredientName(p), ...(p.sinonimos_menu || [])])).filter(x => norm(x) !== norm(name));
    return members.map(p => ({ ...p, compras_forx:observations(p), ingrediente_id:id, ingrediente_nombre:name, ingrediente_generico:name, sinonimos_menu:synonyms }));
  }
  const presentationWords=new Set(('de del el la los las en un una por x ' +
    'kg kgs kilogramo kilogramos kilo kilos g gr grs gramo gramos mg miligramo miligramos ' +
    'l lt lts litro litros ml mililitro mililitros cc oz onza onzas lb libra libras ' +
    'pz pza pzas pieza piezas unidad unidades bote botes caja cajas bolsa bolsas lata latas ' +
    'frasco frascos botella botellas cubeta cubetas envase envases empaque empaques ' +
    'paquete paquetes paq pq pqt pack packs costal costales saco sacos presentacion presentaciones').split(' '));
  // Equivalencias gramaticales acotadas: no hay stemming ni equivalencias entre alimentos.
  const ingredientPlurals=Object.fromEntries([
    ['aceitunas','aceituna'],['aderezos','aderezo'],['aceites','aceite'],['salsas','salsa'],['pastas','pasta'],
    ['chiles','chile'],['jalapenos','jalapeno'],['papas','papa'],['tomates','tomate'],['jitomates','jitomate'],
    ['cebollas','cebolla'],['zanahorias','zanahoria'],['huevos','huevo'],['tortillas','tortilla'],
    ['frijoles','frijol'],['limones','limon'],['nopales','nopal'],['quesos','queso'],['lechugas','lechuga'],
    ['pimientos','pimiento'],['pepinos','pepino'],['manzanas','manzana'],['naranjas','naranja'],
    ['verdes','verde'],['negras','negra'],['blancas','blanca'],['rojas','roja'],['enteras','entera'],
    ['negros','negro'],['blancos','blanco'],['rojos','rojo'],['enteros','entero'],['integrales','integral'],
    ['huesos','hueso'],['rebanadas','rebanada'],['rebanados','rebanado'],['molidos','molido'],['molidas','molida']
  ]);
  const ambiguousIngredients=new Set(['producto','alimento','insumo','salsa','aderezo','pasta','aceite','carne','queso','bebida','condimento','mezcla']);
  const presentationQuantity=/\b(?:\d+(?:[.,]\d+)?\s*[x×]\s*)*\d+(?:[.,]\d+)?\s*(?:kilogramos?|kilos?|kgs?|gramos?|grs?|mg|miligramos?|g|litros?|lts?|mililitros?|ml|cc|l|onzas?|oz|libras?|lb|pzas?|pz|piezas?|unidades?|botes?|cajas?|bolsas?|latas?|frascos?|botellas?|cubetas?|paquetes?|packs?)(?=$|[\s,.;:/()])/gi;
  // Un número de ticket o folio identifica la COMPRA, no el producto. La gasolinera factura
  // «87 Octanos (Ticket: 757265)» y cada carga trae el suyo, así que cada una se volvía un
  // producto distinto: decenas de «87 Octanos» que no se juntaban nunca ni se proponían como
  // duplicados, porque sus identidades sí eran diferentes.
  // Se exige al menos un dígito en el código: «ticket» suelto, sin número, no es una referencia.
  // El código puede traer letras y guiones («A-4471»), así que se pide que haya ALGÚN dígito
  // en vez de exigir que empiece por uno. Sin eso, «Referencia: A-4471» se quedaba entera.
  const transactionRef = /[([{]?\s*\b(?:tickets?|folios?|referencias?|remisi[oó]n)\b\s*[:#-]?\s*(?:n[oº°]?\.?\s*)?(?=[A-Za-z0-9-]*\d)[A-Za-z0-9][A-Za-z0-9-]*\s*[)\]}]?/gi;
  function ingredientIdentity(p) {
    // El nombre comercial es la evidencia; un nombre genérico amplio no borra sus calificativos.
    const name=String(p.nombre_comercial||p.ingrediente_nombre||p.ingrediente_generico||'');
    // Un porcentaje puede definir el alimento (p. ej., grasa), no el tamaño del empaque.
    const percentages=unique((name.match(/\d+(?:[.,]\d+)?\s*%/g)||[]).map(x=>String(Number(x.replace('%','').replace(',','.').trim())))).sort();
    let text=norm(name.replace(transactionRef,' ').replace(/\d+(?:[.,]\d+)?\s*%/g,' ').replace(presentationQuantity,' '));
    for(const metadata of [p.marca,p.proveedor_nombre]){
      const phrase=norm(metadata);if(phrase)text=(' '+text+' ').split(' '+phrase+' ').join(' ').trim();
    }
    const tokens=text.split(' ').filter(w=>w&&!presentationWords.has(w)).map(w=>ingredientPlurals[w]||w);
    if(!tokens.some(w=>/[a-z]/.test(w)) || (tokens.length===1&&ambiguousIngredients.has(tokens[0])))return '';
    // Códigos o números sin unidad conocida se conservan: no suponemos que sean peso.
    // Se conservan orden, tipo, preparación y «con/sin». Peso, unidad o proveedor nunca bastan.
    return tokens.join(' ')+(percentages.length?' '+percentages.map(x=>x+'%').join(' '):'');
  }
  function createMatcher(products) {
    const byId=new Map(products.map(p=>[p.id,{p,group:groupId(p),include:destination(p).include,identity:ingredientIdentity(p)}]));
    const index=new Map(),rejected=new Map();
    for(const m of byId.values()){
      if(m.include&&m.identity){if(!index.has(m.identity))index.set(m.identity,[]);index.get(m.identity).push(m);}
      for(const id of m.p.forx_distintos||[]){
        const other=byId.get(id);if(!other)continue;
        for(const [a,b] of [[m.group,other.group],[other.group,m.group]]){if(!rejected.has(a))rejected.set(a,new Set());rejected.get(a).add(b);}
      }
    }
    return function(source,limit=3){
      if(!destination(source).include)return [];
      const own=byId.get(source.id)||{group:groupId(source),identity:ingredientIdentity(source)};
      if(!own.identity)return [];
      const seen=new Set();
      return (index.get(own.identity)||[]).filter(m=>m.group!==own.group&&!rejected.get(own.group)?.has(m.group))
        .sort((a,b)=>a.p.id.localeCompare(b.p.id))
        .filter(m=>{if(seen.has(m.group))return false;seen.add(m.group);return true;}).slice(0,limit).map(m=>m.p);
    };
  }
  const suggest=(products,source,limit=3)=>createMatcher(products)(source,limit);
  // Los proveedores abrevian: Walmart factura «HAMB ARRACH». Cada palabra buscada vale si está en
  // el texto (2), o si empieza con una palabra del texto de cuatro letras o más (1): «arrachera»
  // encuentra «ARRACH». Devuelve 0 si alguna no aparece, para poder poner primero lo exacto.
  function searchRank(query, text) {
    const hay=norm(text), terms=norm(query).split(' ').filter(Boolean), words=hay.split(' ').filter(w=>w.length>=4&&/^[a-z]+$/.test(w));
    let rank=2;
    for(const t of terms){
      if(hay.includes(t))continue;
      if(!words.some(w=>t.startsWith(w)))return 0;
      rank=1;
    }
    return rank;
  }
  // Búsqueda explícita del usuario; nunca se usa para sugerir ni fusionar automáticamente.
  function manualTargets(products, sourceId, query) {
    const source=products.find(p=>p.id===sourceId),text=norm(query);
    if(!source||!destination(source).include||text.length<2)return [];
    return groups(products).filter(g=>g.id!==groupId(source)&&g.products.some(p=>destination(p).include))
      .filter(g=>{const names=norm([g.name,...g.products.flatMap(p=>[p.nombre_comercial,p.proveedor_nombre,...(p.sinonimos_menu||[])])].join(' '));return searchRank(text,names)>0;})
      .map(g=>({...g,targetId:g.products.find(p=>destination(p).include).id}))
      .sort((a,b)=>a.name.localeCompare(b.name,'es')||a.id.localeCompare(b.id));
  }
  // publication() vivía aquí: armaba el mapa de precios por ingrediente que se escribía en
  // datos/precios para que FORX costeara recetas. Egresos ya no publica: el documento queda
  // congelado con sus últimos valores, así que lo que todavía lo lea sigue leyendo algo.
  // Con ella se va el único consumidor de priceForGroup fuera de la pantalla.

  // ─── Consulta del historial de compras ───────────────────────────────────────
  // Aplana las observaciones de todos los productos en renglones de compra. Un renglón es
  // «esta presentación, esta factura, este día»: lo que el XML del proveedor dice que se
  // compró. No inventa nada que la factura no traiga — cantidad y SKU ausentes quedan en
  // null y '', que no es lo mismo que cero ni que vacío.
  //
  // Qué significa `precio`: en un CFDI es el ValorUnitario del renglón, o sea lo que cuesta
  // UNA presentación (una caja, un bulto, una pieza), y `cantidad` es cuántas se compraron.
  // Por eso precio × cantidad es el importe del renglón, y por eso el precio sí se puede
  // comparar contra el mismo producto en otra fecha: es el precio de la misma cosa.
  function purchaseRows(products) {
    const rows = [];
    for (const p of products || []) {
      if (!destination(p).include) continue;
      const todas = observations(p);
      // La misma factura leída por IA y luego ingerida por XML deja DOS partidas: el
      // identificador se calcula distinto en cada vía (posición del renglón contra precio), así
      // que no se encuentran. El historial las enseñaba como dos compras —la del XML completa y
      // la de la lectura sin cantidad ni importe— y al sumar el gasto habría contado el doble.
      // Es UNA compra: manda el XML, que es el dato fiscal. La lectura no se borra, solo deja de
      // contarse aparte. Es la misma regla con la que recordPurchase ya elige el precio vigente,
      // y como allá, una partida corregida a mano sobrevive: alguien la revisó.
      const conXml = new Set(todas.filter(o => o.evidencia === 'xml' && o.folio).map(o => norm(o.folio)));
      for (const o of todas) {
        if (o.evidencia !== 'xml' && !o.correcciones?.length && conXml.has(norm(o.folio))) continue;
        const fecha = date(o.fecha);
        if (!fecha || !positive(o.precio)) continue;
        const cantidad = positive(o.cantidad) ? number(o.cantidad) : null;
        const precio = number(o.precio);
        rows.push({
          id: o.id, productoId: p.id, grupoId: groupId(p),
          producto: ingredientName(p), presentacion: p.nombre_comercial || '',
          proveedor: o.proveedor || p.proveedor_nombre || '',
          // El SKU del renglón es el que traía ESA factura. El del producto es el último
          // conocido: sirve para buscar, nunca para rellenar un renglón que no lo traía.
          sku: String(o.codigo_proveedor || '').trim(),
          skuProducto: String(p.codigo_proveedor || '').trim(),
          fecha, dia: fecha.slice(0, 10),
          cantidad, unidad: o.unidad || p.unidad_compra || '',
          precio,
          // El Importe del renglón del CFDI manda: es lo que se pagó por esa partida, tal
          // cual. Solo si no viene se calcula precio × cantidad, y se dice cuál de los dos
          // es para que nadie confunda un dato de la factura con una cuenta nuestra.
          importe: positive(o.importe) ? number(o.importe) : (cantidad == null ? null : precio * cantidad),
          importeOrigen: positive(o.importe) ? 'factura' : (cantidad == null ? '' : 'calculado'),
          folio: o.folio || '', origen: o.origen || 'factura', evidencia: o.evidencia || '',
        });
      }
    }
    return rows.sort((a, b) => b.fecha.localeCompare(a.fecha) || a.producto.localeCompare(b.producto, 'es') || a.id.localeCompare(b.id));
  }
  // Racimos de productos que parecen el mismo. Usa la MISMA identidad que ya alimenta las
  // sugerencias de «Por revisar», pero junta el racimo completo en vez de pares, que es lo
  // que hace inviable limpiar cientos de duplicados de uno en uno.
  //
  // Dos niveles, y la diferencia importa:
  //   'exacto'   — los nombres solo difieren en mayúsculas o acentos. No hay nada que juzgar.
  //   'probable' — misma identidad, nombre distinto («…2.5 kg (HOP)» y «…2.5kg HOP»).
  // Lo que cambia de calificativo —«procesado», «(botana)», «de pollo»— NO cae aquí: su
  // identidad es distinta, así que ni se propone. Eso lo decide una persona a mano.
  function duplicateClusters(products) {
    const all = groups(products || []);
    const byIdentity = new Map(), identityOf = new Map();
    for (const g of all) {
      const activos = g.products.filter(p => destination(p).include);
      if (!activos.length) continue;
      // Una identidad por grupo, la del producto de id menor: así un grupo nunca aparece en
      // dos racimos y «fusionar» no se vuelve ambiguo.
      const identity = ingredientIdentity([...activos].sort((a, b) => a.id.localeCompare(b.id))[0]);
      if (!identity) continue;
      identityOf.set(g.id, identity);
      if (!byIdentity.has(identity)) byIdentity.set(identity, []);
      byIdentity.get(identity).push({ ...g, activos });
    }
    const out = [];
    for (const [identity, miembros] of byIdentity) {
      if (miembros.length < 2) continue;
      // Un «no, son distintos» de antes es una decisión tomada: se respeta. Se caen los dos
      // lados del par, no solo uno, para no volver a proponer la mitad de lo rechazado.
      const rechazados = new Set();
      for (const a of miembros) for (const b of miembros) {
        if (a.id === b.id) continue;
        const corte = a.products.some(p => (p.forx_distintos || []).some(id => b.products.some(o => o.id === id)));
        if (corte) { rechazados.add(a.id); rechazados.add(b.id); }
      }
      const limpios = miembros.filter(g => !rechazados.has(g.id))
        .map(g => ({ id:g.id, nombre:g.name, presentaciones:g.activos.length,
          compras:g.activos.reduce((n, p) => n + observations(p).filter(o => date(o.fecha) && positive(o.precio)).length, 0) }))
        .sort((a, b) => b.compras - a.compras || a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id));
      if (limpios.length < 2) continue;
      const nivel = new Set(limpios.map(g => norm(g.nombre))).size === 1 ? 'exacto' : 'probable';
      out.push({ identity, nivel, miembros:limpios, compras:limpios.reduce((n, g) => n + g.compras, 0) });
    }
    // Primero los seguros, y dentro de cada nivel los que más compras arrastran.
    return out.sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'exacto' ? -1 : 1)
      || b.miembros.length - a.miembros.length || b.compras - a.compras
      || a.identity.localeCompare(b.identity));
  }
  // Fusiona varios grupos en uno. El nombre que queda es el del destino; todas las
  // presentaciones y todo su historial se conservan, y se deshace con «Separar presentación».
  function homologateMany(products, groupIds, targetGroupId) {
    const ids = unique(groupIds || []);
    if (ids.length < 2) throw new Error('Se necesitan al menos dos productos para fusionar');
    if (!ids.includes(targetGroupId)) throw new Error('El nombre que se conserva tiene que ser uno de los que se fusionan');
    const working = (products || []).slice();
    const pick = gid => working.find(p => groupId(p) === gid && destination(p).include);
    const target = pick(targetGroupId);
    if (!target) throw new Error('El producto que conserva el nombre ya no está disponible. Actualiza el catálogo.');
    const targetProductId = target.id, changed = new Map();
    for (const gid of ids) {
      if (gid === targetGroupId) continue;
      const source = pick(gid);
      if (!source) continue;
      // El destino cambia de grupo en la primera vuelta, así que se vuelve a buscar por su id
      // de producto, que sí es estable.
      const destino = working.find(p => p.id === targetProductId);
      for (const u of homologate(working, source.id, destino.id)) {
        changed.set(u.id, u);
        const at = working.findIndex(p => p.id === u.id);
        if (at >= 0) working[at] = u; else working.push(u);
      }
    }
    return [...changed.values()];
  }
  // Gasto agrupado por producto o por proveedor, para el periodo que esté filtrado.
  // Siempre viaja con su cobertura: sumar 12 de 15 renglones y presentarlo como «el gasto»
  // sería dar por completo algo que no lo está.
  function spendBy(rows, campo) {
    const porProveedor = campo === 'proveedor', by = new Map();
    for (const r of rows || []) {
      const clave = porProveedor ? norm(r.proveedor) : r.grupoId;
      if (!clave) continue;
      if (!by.has(clave)) by.set(clave, { clave, nombre:(porProveedor ? r.proveedor : r.producto) || 'Sin nombre', importe:0, compras:0, conImporte:0 });
      const a = by.get(clave);
      a.compras++;
      if (r.importe != null) { a.importe += r.importe; a.conImporte++; }
    }
    return [...by.values()].sort((a, b) => b.importe - a.importe || b.compras - a.compras
      || a.nombre.localeCompare(b.nombre, 'es') || a.clave.localeCompare(b.clave));
  }
  // Comparar precio entre proveedores.
  //
  // Lo que hace honesta esta comparación es NO convertir. Un precio por kilo de un proveedor
  // contra el de otro es directamente comparable venga en el empaque que venga. Un precio por
  // pieza NO lo es: es el precio del empaque, y una caja de 20 L y otra de 24 L cuestan
  // distinto por razones legítimas. Convertir de pieza a litro exigiría saber cuánto trae cada
  // empaque —los campos de contenido que se retiraron en la fase C, a propósito, porque eran
  // de FORX—. Así que no se convierte: se compara dentro de cada unidad y se dice cuándo esa
  // comparación es directa y cuándo depende de que el empaque sea del mismo tamaño.
  const UNIDAD_MEDIDA = new Set(['kg', 'lt']);
  const diasEntre = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
  function supplierComparison(rows) {
    const porUnidad = new Map();
    for (const r of rows || []) {
      const proveedor = norm(r.proveedor);
      if (!proveedor) continue;
      const unidad = r.unidad || '';
      if (!porUnidad.has(unidad)) porUnidad.set(unidad, new Map());
      const sup = porUnidad.get(unidad);
      if (!sup.has(proveedor)) sup.set(proveedor, { clave:proveedor, nombre:r.proveedor, compras:0, suma:0, peso:0, importe:0, presentaciones:new Set(), ultimo:null });
      const a = sup.get(proveedor);
      a.compras++;
      // Promedio ponderado por cantidad, como en la gráfica: 40 cajas a $90 pesan más que 1 a $120.
      const peso = r.cantidad == null ? 1 : r.cantidad;
      a.suma += r.precio * peso; a.peso += peso;
      if (r.importe != null) a.importe += r.importe;
      if (r.presentacion) a.presentaciones.add(r.presentacion);
      if (!a.ultimo || r.fecha > a.ultimo.fecha) a.ultimo = { precio:r.precio, fecha:r.fecha, dia:r.dia, presentacion:r.presentacion || '' };
    }
    const out = [];
    for (const [unidad, sup] of porUnidad) {
      const proveedores = [...sup.values()].map(a => ({
        clave:a.clave, nombre:a.nombre, compras:a.compras, importe:a.importe,
        promedio:a.suma / a.peso, ultimo:a.ultimo,
        presentaciones:[...a.presentaciones].sort((x, y) => x.localeCompare(y, 'es')),
      })).sort((a, b) => a.ultimo.precio - b.ultimo.precio || a.nombre.localeCompare(b.nombre, 'es') || a.clave.localeCompare(b.clave));
      // Un solo proveedor no es una comparación.
      if (proveedores.length < 2) continue;
      const barato = proveedores[0];
      for (const p of proveedores) {
        p.sobreprecio = p.ultimo.precio - barato.ultimo.precio;
        p.sobreprecioPct = barato.ultimo.precio > 0 ? (p.ultimo.precio / barato.ultimo.precio - 1) * 100 : null;
      }
      // Dos «últimos precios» con meses de diferencia no se comparan en serio: uno puede ser
      // más barato solo por ser más viejo. Se mide el desfase para poder advertirlo.
      const dias = proveedores.map(p => p.ultimo.dia).sort();
      out.push({ unidad, comparable:UNIDAD_MEDIDA.has(unidad), proveedores, barato:barato.clave,
        desfase:diasEntre(dias[0], dias[dias.length - 1]) });
    }
    return out.sort((a, b) => (b.comparable ? 1 : 0) - (a.comparable ? 1 : 0)
      || b.proveedores.length - a.proveedores.length || a.unidad.localeCompare(b.unidad));
  }
  function productList(rows) {
    const byGroup = new Map();
    for (const r of rows || []) {
      if (!byGroup.has(r.grupoId)) byGroup.set(r.grupoId, { grupoId:r.grupoId, nombre:r.producto || r.presentacion, compras:0, presentaciones:new Set() });
      const g = byGroup.get(r.grupoId); g.compras++; g.presentaciones.add(r.productoId);
    }
    return [...byGroup.values()].map(g => ({ ...g, presentaciones:g.presentaciones.size }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.grupoId.localeCompare(b.grupoId));
  }
  function supplierList(rows) {
    const byKey = new Map();
    for (const r of rows || []) {
      const key = norm(r.proveedor);
      if (!key) continue;
      // Se queda la grafía más frecuente; a igualdad, la primera alfabéticamente, para que
      // la lista no cambie de forma entre dos cargas con los mismos datos.
      const seen = byKey.get(key) || new Map();
      seen.set(r.proveedor, (seen.get(r.proveedor) || 0) + 1);
      byKey.set(key, seen);
    }
    return [...byKey.values()]
      .map(seen => [...seen.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))[0][0])
      .sort((a, b) => a.localeCompare(b, 'es'));
  }
  function filterPurchases(rows, filter) {
    const f = filter || {}, text = norm(f.texto), supplier = norm(f.proveedor);
    // Una fecha inválida no filtra: vale más enseñar de más que esconder compras en silencio.
    const from = date(f.desde).slice(0, 10), to = date(f.hasta).slice(0, 10);
    const terms = text ? text.split(' ') : [];
    return (rows || []).filter(r => {
      if (f.grupo && r.grupoId !== f.grupo) return false;
      if (supplier && norm(r.proveedor) !== supplier) return false;
      if (from && r.dia < from) return false;
      if (to && r.dia > to) return false;
      if (!terms.length) return true;
      const haystack = norm([r.producto, r.presentacion, r.proveedor, r.sku, r.skuProducto, r.folio].join(' '));
      return terms.every(t => haystack.includes(t));
    });
  }
  // Una línea por presentación, no por producto: la caja de 3 kg y el frasco de 1 kg del mismo
  // arroz cuestan distinto porque son cosas distintas, y juntarlas en una línea dibujaría
  // saltos de precio que nunca ocurrieron. Varias compras el mismo día se promedian pesando
  // por cantidad —comprar 40 cajas a $90 pesa más que 1 a $120—, y se conserva el rango del
  // día para no esconder que hubo dos precios.
  function priceSeries(rows) {
    const byProduct = new Map();
    for (const r of rows || []) {
      if (!byProduct.has(r.productoId)) byProduct.set(r.productoId, { productoId: r.productoId, presentacion: r.presentacion, proveedor: r.proveedor, unidad: r.unidad, dias: new Map(), compras: 0 });
      const s = byProduct.get(r.productoId);
      s.compras++;
      const acc = s.dias.get(r.dia) || { dia: r.dia, suma: 0, peso: 0, compras: 0, min: Infinity, max: -Infinity };
      const peso = r.cantidad == null ? 1 : r.cantidad;
      acc.suma += r.precio * peso; acc.peso += peso; acc.compras++;
      acc.min = Math.min(acc.min, r.precio); acc.max = Math.max(acc.max, r.precio);
      s.dias.set(r.dia, acc);
    }
    return [...byProduct.values()]
      .map(s => ({ productoId: s.productoId, presentacion: s.presentacion, proveedor: s.proveedor, unidad: s.unidad, compras: s.compras,
        puntos: [...s.dias.values()].map(a => ({ dia: a.dia, precio: a.suma / a.peso, compras: a.compras, min: a.min, max: a.max })).sort((a, b) => a.dia.localeCompare(b.dia)) }))
      // Orden estable por id, no por cuántas compras tiene: así acotar las fechas no le cambia
      // el color a las líneas que sobreviven al filtro.
      .sort((a, b) => a.productoId.localeCompare(b.productoId));
  }
  // ─── Exportación del catálogo ────────────────────────────────────────────────
  // Un renglón por compra, con lo que el CFDI dice de ella: RFC del emisor, folio legible y
  // UUID. La compra guarda como folio el UUID (XML) o el folio que se leyó (factura con IA); se
  // cruza contra los CFDI guardados para completar lo que falte. El SKU es el de ESA factura:
  // si la compra no lo guardó, se toma del concepto del mismo CFDI con la misma descripción,
  // nunca del último SKU conocido del producto. Todo va como texto: un SKU «007501» es un
  // código, no el número 7501.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function exportRows(products, cfdis, opts) {
    const oficial = (opts && typeof opts.oficial === 'function') ? opts.oficial : (x => x);
    const porUuid = new Map(), porFolio = new Map();
    for (const c of cfdis || []) {
      if (!c) continue;
      const u = String(c.uuid || '').trim().toUpperCase();
      if (u) porUuid.set(u, c);
      const f = norm(String(c.serie || '') + String(c.folioComp || ''));
      if (!f) continue;
      const k = f + '|' + norm(c.proveedor);
      porFolio.set(k, porFolio.has(k) ? null : c);      // dos CFDI con el mismo folio: no se adivina
    }
    const out = [];
    for (const p of products || []) {
      if (!p || p._internal) continue;
      const estado = destination(p).include ? 'Activo' : 'Omitido';
      const todas = observations(p);
      const conXml = new Set(todas.filter(o => o.evidencia === 'xml' && o.folio).map(o => norm(o.folio)));
      const base = {
        presentacion: String(p.nombre_comercial || ''), producto: ingredientName(p), estado,
      };
      if (!todas.length) {
        out.push({ ...base, rfc:'', proveedor: oficial(p.proveedor_nombre || '') || '', proveedorFactura: p.proveedor_nombre || '',
          sku: String(p.codigo_proveedor || '').trim(), descripcion: String((p.alias_factura || [])[0] || p.nombre_comercial || ''),
          unidad: p.unidad_compra || '', cantidad: null, precio: null, importe: null, fecha: '', folio: '', uuid: '', evidencia: '' });
        continue;
      }
      for (const o of todas) {
        // La misma regla que el historial: la lectura de una factura que también entró por XML
        // es la misma compra, no otra.
        if (o.evidencia !== 'xml' && !o.correcciones?.length && conXml.has(norm(o.folio))) continue;
        const folioRaw = String(o.folio || '').trim();
        const proveedorFactura = String(o.proveedor || p.proveedor_nombre || '');
        const cfdi = porUuid.get(folioRaw.toUpperCase()) || porFolio.get(norm(folioRaw) + '|' + norm(proveedorFactura)) || null;
        const descripcion = String(o.descripcion || (p.alias_factura || [])[0] || p.nombre_comercial || '');
        let sku = String(o.codigo_proveedor || '').trim();
        if (!sku && cfdi) {
          const iguales = (cfdi.conceptos || []).filter(k => norm(k.desc) === norm(descripcion) && String(k.sku || '').trim());
          if (iguales.length && iguales.every(k => String(k.sku).trim() === String(iguales[0].sku).trim())) sku = String(iguales[0].sku).trim();
        }
        const cantidad = positive(o.cantidad) ? number(o.cantidad) : null;
        const precio = positive(o.precio) ? number(o.precio) : null;
        out.push({ ...base,
          rfc: String(cfdi && cfdi.rfc || '').toUpperCase(),
          proveedor: oficial(proveedorFactura) || proveedorFactura, proveedorFactura,
          sku, descripcion, unidad: o.unidad || p.unidad_compra || '',
          cantidad, precio,
          importe: positive(o.importe) ? number(o.importe) : null,
          fecha: date(o.fecha).slice(0, 10),
          folio: cfdi ? (String(cfdi.serie || '') + String(cfdi.folioComp || '')).trim() : (UUID_RE.test(folioRaw) ? '' : folioRaw),
          uuid: cfdi && cfdi.uuid ? String(cfdi.uuid).toUpperCase() : (UUID_RE.test(folioRaw) ? folioRaw.toUpperCase() : ''),
          evidencia: o.evidencia === 'xml' ? 'XML' : (o.correcciones?.length ? 'Corregida a mano' : 'Lectura de factura'),
        });
      }
    }
    return out.sort((a, b) => a.proveedor.localeCompare(b.proveedor, 'es') || a.presentacion.localeCompare(b.presentacion, 'es')
      || b.fecha.localeCompare(a.fecha) || a.uuid.localeCompare(b.uuid));
  }
  // Una fila por presentación (el catálogo): la compra más reciente manda en RFC, SKU, precio,
  // folio y UUID, y se dice cuántas compras hay detrás.
  function exportCatalog(rows) {
    const byKey = new Map();
    for (const r of rows || []) {
      const k = r.presentacion + '\u0000' + r.proveedor + '\u0000' + r.unidad;
      const prev = byKey.get(k);
      if (!prev) { byKey.set(k, { ...r, compras: r.fecha || r.precio != null ? 1 : 0, rfc: r.rfc, sku: r.sku }); continue; }
      prev.compras += (r.fecha || r.precio != null) ? 1 : 0;
      if (!prev.rfc && r.rfc) prev.rfc = r.rfc;
      if (!prev.sku && r.sku) prev.sku = r.sku;
      if (r.fecha > prev.fecha) Object.assign(prev, { fecha:r.fecha, precio:r.precio, folio:r.folio, uuid:r.uuid, descripcion:r.descripcion,
        rfc: r.rfc || prev.rfc, sku: r.sku || prev.sku });
    }
    return [...byKey.values()].sort((a, b) => a.proveedor.localeCompare(b.proveedor, 'es') || a.presentacion.localeCompare(b.presentacion, 'es'));
  }
  return { norm, date, destination, ingredientName, groupId, findProduct, observations, recordPurchase, keys, groups, priceForGroup, homologate, ingredientIdentity, createMatcher, suggest, searchRank, manualTargets, purchaseRows, supplierList, productList, filterPurchases, priceSeries, spendBy, supplierComparison, duplicateClusters, homologateMany, exportRows, exportCatalog };
});
