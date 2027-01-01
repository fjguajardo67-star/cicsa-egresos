/* Productos comprados: catálogo e historial de precio y cantidad, de los XML y de las lecturas.
   Egresos ya no publica a FORX; datos/precios queda congelado con sus últimos valores. */
(function(){
  'use strict';
  const C=window.CicsaIngredients;
  const store=window.CicsaIngredientStore({base:FB_BASE,key:FB_KEY,fetcher:(...args)=>fetch(...args),headers:fbAuthHeader,core:C,session:()=>auth.currentUser?.uid||''});
  const old={editor:abrirEditorProducto,cfdis:guardarCfdisEnStore};
  // La vista arranca en «Productos», no en «Por revisar»: sin la compuerta de validado esa
  // pestaña solo junta lo que no tiene compras o tiene una homologación sugerida, y casi
  // siempre está vacía. Abrir la pantalla en una lista vacía la hace parecer rota.
  let cached=new Map(),view='ingredientes',query='',busy=false,timer=null,lastStatus='',lastUid='',renderEpoch=0,analysisCache=null,manual=null;
  // Filtros de la pestaña Consulta. El texto lo comparte con el buscador de las otras vistas:
  // escribir «arroz» en Productos y cambiar a Consulta debe seguir hablando de arroz.
  let consulta={proveedor:'',desde:'',hasta:'',producto:''};
  // Qué nombre conserva cada racimo al fusionarse. Lo que no esté aquí usa el predeterminado:
  // el miembro con más compras, que es la grafía que más gente ha visto escrita así.
  let fusionDestino=new Map();
  const money=x=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(x);
  const MESES_CORTOS=['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  const fechaCorta=v=>{const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(v||''));return m?`${Number(m[3])} ${MESES_CORTOS[Number(m[2])-1]||m[2]} ${m[1]}`:String(v||'');};
  // Qué es cada pestaña, en una línea: los nombres solos («Omitidos», «Fusionar») no lo dicen.
  const VISTA_AYUDA={revision:'Productos nuevos o con algo pendiente. Revísalos, y vincúlalos si son el mismo ingrediente que otro.',ingredientes:'Todo lo comprado, agrupado por ingrediente, con su último precio. Abre uno para ver sus presentaciones y compras.',omitidos:'Lo que alguien sacó de la lista. No se borró nada: sus compras siguen ahí y se puede recuperar.',consulta:'Busca compras por proveedor, fechas o producto, con cantidades e importes.',fusion:'Productos que parecen el mismo con nombres distintos. Fusionar los junta sin perder historial.'};
  // Las claves son las que devuelve unidadDesdeClaveSAT a partir de ClaveUnidad del CFDI.
  // Faltaban cja y paq, y se pintaban crudas: «6 cja» en vez de «6 cajas».
  const unit=x=>({pz:'pieza',porcion:'porción',lt:'L',kg:'kg',cja:'caja',paq:'paquete'}[x]||x);
  const unitN=(x,n)=>n===1?unit(x):({pz:'piezas',porcion:'porciones',cja:'cajas',paq:'paquetes'}[x]||unit(x));
  const clean=p=>{const {id,...data}=p;return data;};
  const $=id=>document.getElementById(id);
  const e=s=>esc(String(s??''));
  function status(message,error=false){
    lastStatus=message;
    const el=$('ingStatus');
    if(el){el.textContent=message;el.classList.toggle('ing-error',error);}
  }
  function reset(){cached=new Map();analysisCache=null;manual=null;fusionDestino=new Map();consulta={proveedor:'',desde:'',hasta:'',producto:''};_catalogoProductos=[];_catalogoProveedores=[];_catalogoCargado=false;query='';lastStatus='';clearTimeout(timer);renderEpoch++;}
  async function load(force=false){
    const uid=auth.currentUser?.uid;
    if(!uid) throw new Error('Inicia sesión para abrir los ingredientes.');
    if(uid!==lastUid){reset();lastUid=uid;}
    if(_catalogoCargado&&!force)return;
    const [docs,suppliers]=await Promise.all([store.list(),fbListCollection(PROVEEDORES_COL)]);
    if(auth.currentUser?.uid!==uid)throw new Error('La sesión cambió.');
    cached=new Map(docs.filter(x=>!x.data._internal&&x.id!=='_forx_sync').map(x=>[x.id,structuredClone(x.data)]));
    _catalogoProductos=[...cached].map(([id,data])=>({id,...structuredClone(data)}));
    analysisCache=null;
    _catalogoProveedores=suppliers;_catalogoCargado=true;
    // El documento _forx_sync marcaba lo que faltaba publicar; ya no hay publicación que agendar.
    // Se deja donde está, sin leerlo: borrarlo sería una escritura a datos de producción por una
    // limpieza cosmética.
  }
  async function saveRows(rows){
    const expected=Object.fromEntries(rows.map(p=>[p.id,cached.get(p.id)??null]));
    await store.save(rows,expected);
    analysisCache=null;
    for(const p of rows){cached.set(p.id,structuredClone(clean(p)));const idx=_catalogoProductos.findIndex(x=>x.id===p.id);if(idx<0)_catalogoProductos.push(p);else _catalogoProductos[idx]=p;}
  }
  // Aquí vivían schedule() y publish(): cada guardado agendaba una escritura a datos/precios
  // para FORX. Egresos ya no publica. El documento se deja como está —congelado, no
  // borrado— para que lo que todavía lo lea no se quede sin nada.
  async function hash(text){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');}
  async function ingest(items,supplier,folio,context={}){
    if(context.recargar!==false)await load(true);
    const working=[..._catalogoProductos],changes=new Map();
    const result={nuevos:0,actualizados:0,ignorados:[],detalle:[]};
    for(let index=0;index<(items||[]).length;index++){
      const item=items[index];const name=String(item.nombre||'').trim();
      if(!name||!Number.isFinite(Number(item.precio))||Number(item.precio)<=0)continue;
      const input={nombre:name,proveedor:supplier||'',unidad:item.unidad||''};
      let p=C.findProduct(working,input),created=!p;
      const stableKey=[C.norm(supplier),C.norm(name),C.norm(item.unidad)].join('|');
      if(!p){
        const id='p_'+(await hash(stableKey)).slice(0,32);
        if(working.some(x=>x.id===id)){
          // Dos o más presentaciones del mismo proveedor responden a este nombre y la app no
          // adivina a cuál va la compra. Se dice cuáles son, para poder fusionarlas.
          const chocan=working.filter(x=>C.norm(x.proveedor_nombre||'')===C.norm(supplier)&&
            [x.nombre_comercial,x.nombre_normalizado,...(x.alias_factura||[])].map(C.norm).includes(C.norm(name)))
            .map(x=>'«'+(x.nombre_comercial||x.id)+'»');
          throw new Error('«'+name+'» de '+(supplier||'sin proveedor')+' coincide con '+(chocan.length>1?chocan.join(', '):'más de una presentación')+'. Fusiónalas en «Fusionar» y vuelve a traer las compras.');
        }
        p={id,nombre_comercial:name,nombre_normalizado:name,alias_factura:[name],proveedor_nombre:supplier||'',categoria:item.categoria||'',unidad_compra:item.unidad||'',unidad_factura:item.unidad||'',estado:'pendiente',sinonimos_menu:[]};
        created=!cached.has(id);
      }
      const receipt=context.uuid||folio||context.gastoId;
      if(!receipt)throw new Error('Falta el folio o identificador del gasto para registrar sus partidas sin duplicarlas.');
      const observationId=await hash([C.norm(supplier),receipt,C.norm(name),C.norm(item.unidad),context.evidencia==='xml'?index:Number(item.precio)].join('|'));
      // La cantidad y el SKU van en la OBSERVACIÓN, no solo en el producto: el producto guarda
      // el último valor, y lo que sirve para un histórico es cuánto se compró en cada factura y
      // con qué clave la facturó el proveedor ese día. Ausente = no se sabe, que no es cero.
      // El Importe viene en el renglón del CFDI y es el dato bueno: no hay que multiplicar
      // nada ni arrastrar redondeos. Hasta ahora se tiraba en el mapeo y por eso el gasto
      // por producto salía en cero para todo lo que no traía cantidad.
      const cantidad=Number(item.cantidad), sku=String(item.codigo_proveedor||'').trim(), importe=Number(item.importe);
      const observation={id:observationId,precio:Number(item.precio),fecha:C.date(context.fecha)||'',folio:receipt,proveedor:supplier||'',unidad:item.unidad||'',origen:'factura',evidencia:context.evidencia||'lectura',descripcion:name,
        ...(Number.isFinite(cantidad)&&cantidad>0?{cantidad}:{}),...(Number.isFinite(importe)&&importe>0?{importe}:{}),...(sku?{codigo_proveedor:sku}:{})};
      const updated=C.recordPurchase(p,observation);
      // Clasificación operativa separada del ingrediente y de su conversión.
      // Una compra antigua no reemplaza los metadatos de la presentación vigente.
      if(!p.fecha_precio||(C.date(context.fecha)&&C.date(context.fecha)>=p.fecha_precio)){
        if(item.tipo_alimento)updated.tipo_alimento=item.tipo_alimento;
        if(item.codigo_proveedor)updated.codigo_proveedor=item.codigo_proveedor;
        if(item.categoria)updated.categoria_operativa=item.categoria;
      }
      if(JSON.stringify(updated)!==JSON.stringify(p)||created){
        changes.set(updated.id,updated);const at=working.findIndex(x=>x.id===updated.id);if(at<0)working.push(updated);else working[at]=updated;
      }
      if(created)result.nuevos++;else result.actualizados++;
      if(!C.destination(updated).include)result.ignorados.push(name);
      result.detalle.push({nombre:name,destino:updated.nombre_comercial,viaAlias:C.norm(name)!==C.norm(updated.nombre_comercial)});
    }
    if(changes.size)await saveRows([...changes.values()]);
    return result;
  }
  // Una factura que falla ya NO detiene a las que siguen. Antes, un solo renglón ambiguo («Hay
  // más de una coincidencia») lanzaba y el resto de la subida nunca llegaba a Productos, aunque
  // sus XML sí se guardaban: una compra semanal dejaba de aparecer desde ese día. Ahora cada
  // factura va por su cuenta y se devuelve qué pasó con cada una.
  function esCompraPropia(c,own){
    const stored=(_cfdisStore||[]).find(x=>(x.uuid||'')===(c.uuid||''));
    return !(c.ignorado||stored?.ignorado||c.tipo!=='I'||String(c.rfcReceptor||'').toUpperCase()!==own||String(c.rfc||'').toUpperCase()===own);
  }
  function rfcEmpresa(){
    let own=String(rfcPropio()||'').toUpperCase();
    if(!own&&typeof rfcPropioEfectivo==='function'){try{own=String(rfcPropioEfectivo(_cfdisStore||[],'').rfc||'').toUpperCase();}catch(_){}}
    return own;
  }
  async function ingestXml(cfdis){
    const resumen={revisadas:0,procesadas:0,sinConceptos:0,errores:[]};
    const own=rfcEmpresa();
    if(!own){status('Configura el RFC de la empresa para identificar automáticamente los productos de XML.',true);resumen.sinRfc=true;return resumen;}
    await load(true);
    for(const c of cfdis||[]){
      if(!esCompraPropia(c,own))continue;
      resumen.revisadas++;
      if(!(c.conceptos||[]).length){resumen.sinConceptos++;continue;}
      try{
        // cantidad y sku venían en el concepto y se perdían aquí: el mapeo solo pasaba cuatro
        // campos. El XML es la fuente exacta de los dos — dato fiscal, no leído por IA.
        await ingest((c.conceptos||[]).map(k=>({nombre:k.desc,precio:k.precio,cantidad:k.cantidad,importe:k.importe,codigo_proveedor:k.sku||'',unidad:unidadDesdeClaveSAT(k.unidad),categoria:k.categoria||''})),c.proveedor,c.uuid||c.folio,{uuid:c.uuid,fecha:c.fecha_hora||c.fecha,evidencia:'xml',recargar:false});
        resumen.procesadas++;
      }catch(err){
        resumen.errores.push({uuid:String(c.uuid||c.folio||''),folio:((c.serie||'')+(c.folioComp||'')).trim(),proveedor:c.proveedor||'',fecha:String(c.fecha||'').slice(0,10),motivo:err.message||String(err)});
      }
    }
    return resumen;
  }
  // Las facturas recibidas que están guardadas en SAT y todavía no tienen NINGUNA compra en
  // Productos. Pura sobre lo que ya está en memoria.
  function cfdisSinProductos(cfdis,productos,own){
    const vistos=new Set();
    (productos||[]).forEach(p=>C.observations(p).forEach(o=>{if(o.folio)vistos.add(C.norm(o.folio));}));
    return (cfdis||[]).filter(c=>esCompraPropia(c,own)&&!vistos.has(C.norm(c.uuid||c.folio||'')));
  }
  let ultimoTraer=null;
  async function traerComprasXml(){
    if(typeof cargarCfdisStore==='function')await cargarCfdisStore();
    await load(true);
    const own=rfcEmpresa();
    if(!own)throw new Error('Configura el RFC de la empresa en la pantalla SAT para saber cuáles facturas son compras.');
    // Primero los XML que nunca llegaron a SAT: una factura capturada desde su PDF trae el suyo
    // en el mismo correo. Si Gmail falla, lo que sí está en SAT se procesa igual.
    let correo=null;
    if(typeof recuperarXmlDelCorreo==='function'){
      try{correo=await recuperarXmlDelCorreo(own,m=>status(m));}catch(err){correo={guardados:0,motivo:err.message||String(err)};}
      await load(true);
    }
    const pendientes=cfdisSinProductos(_cfdisStore||[],_catalogoProductos,own).sort((a,b)=>String(a.fecha||'').localeCompare(String(b.fecha||'')));
    const total={revisadas:0,procesadas:0,sinConceptos:0,errores:[],pendientes:pendientes.length,faltan:[]};
    const LOTE=25;
    for(let i=0;i<pendientes.length;i+=LOTE){
      status(`Trayendo compras de los XML guardados… ${Math.min(i+LOTE,pendientes.length)} de ${pendientes.length}`);
      const r=await ingestXml(pendientes.slice(i,i+LOTE));
      total.revisadas+=r.revisadas;total.procesadas+=r.procesadas;total.sinConceptos+=r.sinConceptos;total.errores.push(...r.errores);
    }
    if(typeof gastosSinSuXml==='function')total.faltan=porProveedor(gastosSinSuXml(allGastosAllWeeks(),_cfdisStore||[]));
    ultimoTraer=total;
    const sinXml=total.faltan.reduce((s,x)=>s+x.n,0);
    status((correo?.guardados?`Se recuperaron de Gmail ${correo.guardados} XML de facturas ya capturadas y sus compras entraron a Productos. `:'')
      +(!pendientes.length
      ? 'Todas las facturas recibidas que están guardadas en SAT ya tienen sus compras en Productos.'
      : `Se revisaron ${pendientes.length} factura(s) que faltaban: ${total.procesadas} entraron a Productos`
        +(total.sinConceptos?`, ${total.sinConceptos} no traen sus renglones guardados (vuelve a subir su XML en SAT)`:'')
        +(total.errores.length?`, ${total.errores.length} con problema (abajo dice cuál y por qué)`:'')+'.')
      +(sinXml?` ${plural(sinXml,'factura capturada sigue','facturas capturadas siguen')} sin su XML: abajo dice de qué proveedor.`:'')
      +(correo?.motivo?` No se pudo buscar en Gmail: ${correo.motivo}.`:'')
      +(correo?.fallidos?` ${plural(correo.fallidos,'correo no se pudo abrir','correos no se pudieron abrir')}; vuelve a intentarlo.`:''),
      total.errores.length>0||Boolean(correo?.motivo));
    await render(true);
  }
  const claveProv=n=>typeof _claveProveedor==='function'?_claveProveedor(oficial(n)):C.norm(oficial(n));
  // Gastos juntados por proveedor: cuántos son y de cuándo es el último.
  function porProveedor(gastos){
    const m=new Map();
    for(const g of gastos){
      const k=claveProv(g.proveedor||''),x=m.get(k)||{proveedor:oficial(g.proveedor||'')||'Sin proveedor',n:0,ultima:''};
      x.n++;if(String(g.fecha||'')>x.ultima)x.ultima=String(g.fecha||'').slice(0,10);m.set(k,x);
    }
    return [...m.values()].sort((a,b)=>b.n-a.n||a.proveedor.localeCompare(b.proveedor,'es'));
  }
  // Por qué un producto se quedó en una fecha vieja: si su proveedor tiene gastos después de la
  // última compra que entró a Productos (de CUALQUIER producto suyo), lo que falta son los XML.
  function atrasos(){
    const entraron=new Map(),claves=new Map(),clave=n=>{if(!claves.has(n))claves.set(n,claveProv(n));return claves.get(n);};
    for(const p of _catalogoProductos)for(const o of C.observations(p)){
      const k=clave(o.proveedor||p.proveedor_nombre||''),f=C.date(o.fecha).slice(0,10);
      if(k&&o.origen!=='web'&&f>(entraron.get(k)||''))entraron.set(k,f);
    }
    const out=new Map();
    for(const g of typeof allGastosAllWeeks==='function'?allGastosAllWeeks():[]){
      const k=clave(g.proveedor||''),desde=entraron.get(k),f=String(g.fecha||'').slice(0,10);
      if(!desde||f<=desde)continue;
      const x=out.get(k)||{desde,ultima:'',conFactura:0,sinFactura:0};
      if(f>x.ultima)x.ultima=f;
      if(g.factura||g.cfdiUuid||g._gmailMsgId)x.conFactura++;else x.sinFactura++;
      out.set(k,x);
    }
    return proveedor=>out.get(clave(proveedor||''));
  }
  function avisoAtraso(a,proveedor){
    if(!a)return '';
    const n=a.conFactura+a.sinFactura,porque=a.conFactura
      ? `${a.sinFactura?`${plural(a.conFactura,'es factura','son facturas')} cuyo XML no ha entrado y ${a.sinFactura} no ${a.sinFactura===1?'tiene':'tienen'} factura`:'falta que entre su XML'}. Usa «Traer compras de los XML».`
      : 'se capturaron sin factura, y sin XML no hay renglones que leer.';
    return `<p class="ing-reason">Después del ${e(fechaCorta(a.desde))} hay ${e(plural(n,'gasto','gastos'))} de ${e(oficial(proveedor))} (el último, del ${e(fechaCorta(a.ultima))}) sin sus productos aquí: ${e(porque)}</p>`;
  }
  async function saveEditor(id,data){
    const current=id?_catalogoProductos.find(p=>p.id===id):null;
    let p={...current,...data,id:id||'p_'+crypto.randomUUID()};
    if(current){
      p.compras_forx=C.observations(current);
      if(data.fecha_precio===current.fecha_precio?.slice(0,10))p.fecha_precio=current.fecha_precio;
    }
    // Aquí estaba la compuerta de «validado»: para dar por bueno un producto exigía su unidad de
    // costeo, su conversión, una fecha y el nombre del ingrediente de FORX. Es lo que producía los
    // «Por verificar». Un producto comprado no necesita que nadie lo apruebe para existir.
    // Una fecha de precio inválida sí seguía importando y se sigue exigiendo abajo, al registrar
    // la compra: sin fecha, el historial no se puede ordenar.
    const priceChanged=!current||Number(current.precio_actual)!==Number(p.precio_actual)||current.fecha_precio!==p.fecha_precio||current.precio_origen!==p.precio_origen;
    if(Number(p.precio_actual)>0&&priceChanged){
      const history=C.observations(p);
      const existing=history.find(o=>o.fecha===current?.fecha_precio&&Number(o.precio)===Number(current?.precio_actual));
      const observation={id:existing?.id||'manual:'+crypto.randomUUID(),precio:Number(p.precio_actual),fecha:p.fecha_precio||'',folio:p.factura_origen||'',proveedor:p.proveedor_nombre||'',origen:p.precio_origen||'factura',fuente:p.precio_fuente||'',evidencia:'manual',corregidoPor:auth.currentUser?.uid||''};
      observation.fecha_consulta=p.precio_fecha_consulta||'';observation.vigencia_hasta=p.precio_vigencia_hasta||'';
      if(existing)observation.correcciones=[...(existing.correcciones||[]),{precio:existing.precio,fecha:existing.fecha,conversion_forx:existing.conversion_forx||null,ts:new Date().toISOString()}];
      p=C.recordPurchase(p,observation);
    }
    p.compras_forx=C.observations(p);
    if(current?.ingrediente_id&&C.norm(C.ingredientName(current))!==C.norm(data.ingrediente_generico))throw new Error('Este producto está homologado. Conserva el nombre del grupo; para separarlo usa “Separar presentación”.');
    await saveRows([p]);
    closeProductoModal();await render();status('Producto guardado. La publicación se comprobará automáticamente.');
  }
  function labelState(result){return {excluido:'Omitido',pendiente:'Por verificar',conflicto:'Revisar conflicto',listo:'Verificado'}[result.state];}
  function quickActions(p){
    return `<div class="ing-actions ing-quick"><button type="button" data-action="manual-open" data-id="${e(p.id)}">Vincular con otro ingrediente</button><button type="button" data-action="omit" data-id="${e(p.id)}" title="Sacarlo de la lista sin borrar compras ni historial">Omitir</button></div>`;
  }
  function productDetails(p){
    const reason=C.destination(p);
    const ultimo=Number(p.precio_actual)>0?money(p.precio_actual)+' por presentación':'Sin precio registrado';
    return `<div class="ing-presentation"><div><strong>${e(p.nombre_comercial)}</strong><p>${e(p.proveedor_nombre||'Proveedor no registrado')} · ${e(p.presentacion||'Presentación sin definir')}</p><p>${e(ultimo)} · ${e(p.fecha_precio?fechaCorta(p.fecha_precio):'Sin fecha de factura')}</p></div><div class="ing-actions"><button type="button" data-action="edit" data-id="${e(p.id)}">Revisar</button>${reason.include?`<button type="button" data-action="omit" data-id="${e(p.id)}">Omitir</button>`:`<button type="button" data-action="include" data-id="${e(p.id)}">Recuperar para revisión</button>`}${p.ingrediente_id?`<button type="button" data-action="split" data-id="${e(p.id)}">Separar presentación</button>`:''}</div></div>`;
  }
  function manualResults(){
    const results=C.manualTargets(_catalogoProductos,manual.sourceId,manual.query);
    if(C.norm(manual.query).length<2)return '<p>Escribe al menos dos letras. La búsqueda incluye nombres de productos y proveedores.</p>';
    return results.length?`<p>${results.length} ingrediente(s) encontrados. Elige solo si representan el mismo alimento.</p><ul class="ing-targets">${results.slice(0,8).map(g=>`<li><div><strong>${e(g.name)}</strong><p>${e(g.products.map(p=>p.nombre_comercial).join(' · '))}</p></div><button type="button" data-action="manual-select" data-id="${e(manual.sourceId)}" data-other="${e(g.targetId)}">Elegir ${e(g.name)}</button></li>`).join('')}</ul>${results.length>8?'<p>Se muestran ocho resultados. Escribe más para acotar la búsqueda.</p>':''}`:'<p>No hay otros ingredientes con ese texto. Prueba otro nombre o recupera primero el producto desde Omitidos.</p>';
  }
  function manualPanel(){
    const source=_catalogoProductos.find(p=>p.id===manual.sourceId),target=_catalogoProductos.find(p=>p.id===manual.targetId);
    if(!source)return '';
    const cancel=`<button type="button" data-action="manual-cancel" data-id="${e(source.id)}">Cancelar</button>`;
    let body;
    if(!target){body=`<p>Vincula «${e(C.ingredientName(source))}» con un ingrediente existente aunque sus nombres sean diferentes.</p><label for="ingManualSearch">Buscar ingrediente de destino</label><input id="ingManualSearch" type="search" autocomplete="off" value="${e(manual.query)}"><div id="ingManualResults" aria-live="polite">${manualResults()}</div><div class="ing-actions">${cancel}</div>`;}
    else{
      const groups=C.groups(_catalogoProductos),a=groups.find(g=>g.id===C.groupId(source)),b=groups.find(g=>g.id===C.groupId(target));
      const previouslyDistinct=a.products.some(p=>(p.forx_distintos||[]).some(id=>b.products.some(o=>o.id===id)))||b.products.some(p=>(p.forx_distintos||[]).some(id=>a.products.some(o=>o.id===id)));
      const merged=C.homologate(_catalogoProductos,source.id,target.id),price=C.priceForGroup(C.groups(merged)[0]);
      body=`<p>El nombre principal será <strong>${e(C.ingredientName(target))}</strong>. Se vincularán ${merged.length} presentaciones, no solo las dos seleccionadas.</p><ul class="ing-merge-members">${[a,b].map(g=>`<li><strong>${e(g.name)}</strong><p>${e(g.products.map(p=>p.nombre_comercial).join(' · '))}</p></li>`).join('')}</ul><p>Se conservan las compras y los historiales de las dos. Ningún producto se elimina.</p><p>${price.state==='listo'?'Última compra del grupo: '+money(price.winner.precio)+' por presentación · '+e(price.winner.fecha)+'.':e(price.reason||'Sin compras registradas todavía')+'.'}</p>${previouslyDistinct?'<p class="ing-reason">Antes marcaste estos grupos como distintos. Confirma únicamente si revisaste esa decisión y son el mismo ingrediente.</p>':''}<div class="ing-actions"><button type="button" class="ing-primary" data-action="manual-confirm" data-id="${e(source.id)}" data-other="${e(target.id)}">Confirmar homologación</button><button type="button" data-action="manual-back" data-id="${e(source.id)}">Elegir otro ingrediente</button>${cancel}</div>`;
    }
    return `<section class="ing-manual" aria-labelledby="ingManualTitle"><h4 id="ingManualTitle" tabindex="-1">Homologar manualmente</h4>${body}<p id="ingManualError" class="ing-error" role="alert">${e(manual.error||'')}</p></section>`;
  }
  function suggestions(p,other){
    return `<div class="ing-match"><p>¿<strong>${e(p.nombre_comercial)}</strong> y <strong>${e(C.ingredientName(other))}</strong> corresponden al mismo ingrediente?</p><div class="ing-actions"><button type="button" class="ing-primary" data-action="merge" data-id="${e(p.id)}" data-other="${e(other.id)}">Sí, es el mismo</button><button type="button" data-action="different" data-id="${e(p.id)}" data-other="${e(other.id)}">No, son distintos</button></div><details><summary>Comparar detalles</summary>${productDetails(p)}${productDetails(other)}<p>Se conservan ambas presentaciones e historiales. El nombre principal será «${e(C.ingredientName(other))}».</p></details></div>`;
  }
  // ─── Consulta: filtros, gráfica y tabla del historial de compras ─────────────
  // Tres ranuras del palette categórico validado (azul, naranja, aqua). Se topa en tres a
  // propósito: con más, dos líneas que se cruzan dejan de distinguirse para quien no ve bien
  // el color, y la tabla de abajo ya carga todo lo que la gráfica no alcanza a dibujar.
  const SERIE_COLOR=['#2a78d6','#eb6834','#1baf7a'],SERIE_TOPE=3;
  const corto=v=>Number.isInteger(v)?new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN',maximumFractionDigits:0}).format(v):money(v);
  const plural=(n,uno,varios)=>n.toLocaleString('es-MX')+' '+(n===1?uno:varios);
  const fecha=d=>{const s=String(d||'').slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return s;const [a,m,x]=s.split('-');return x+'/'+m+'/'+a;};
  // Un día a número para poder colocarlo en el eje. Mediodía UTC evita que el huso lo corra un día.
  const dayNum=d=>Math.floor(Date.parse(d+'T12:00:00Z')/86400000);
  // Marcas del eje en números con los que se piensa ($50, $100, $250…), no en los extremos
  // crudos del rango, que salen en $513 y nadie lee.
  function ticks(min,max,tope=4){
    const rango=max-min;
    if(!(rango>0))return [min];
    const marcas=paso=>{const inicio=Math.ceil(min/paso)*paso,out=[];
      for(let i=0;;i++){const v=inicio+i*paso;if(v>max+paso/1e9)break;out.push(v===0?0:v);}
      return out;};
    // Se prueba la escalera 1·2·2.5·5 por década de menor a mayor y se toma el primer paso que
    // no pase del tope. Buscar un paso «parecido al rango/2» daba una sola marca y caía al
    // extremo crudo del eje: $905 y $513, que es justo lo que se quería evitar.
    for(let exp=Math.floor(Math.log10(rango))-1;exp<=Math.ceil(Math.log10(rango))+1;exp++)
      for(const m of [1,2,2.5,5]){
        const out=marcas(m*Math.pow(10,exp));
        if(out.length>=2&&out.length<=tope)return out;
      }
    return [min,max];
  }
  function chart(series){
    const dibujables=series.slice(0,SERIE_TOPE).map((s,i)=>({...s,color:SERIE_COLOR[i]}));
    const puntos=dibujables.flatMap(s=>s.puntos);
    if(puntos.length<2)return '';
    const W=680,H=260,L=64,R=120,T=18,B=34;
    const xs=puntos.map(p=>dayNum(p.dia)),ys=puntos.map(p=>p.precio);
    const x0=Math.min(...xs),x1=Math.max(...xs);
    let y0=Math.min(...ys),y1=Math.max(...ys);
    // El eje no arranca en cero: la pregunta es cuánto se movió el precio, y pegarlo al cero
    // aplana justo eso. A cambio, el eje va rotulado en los dos extremos para que nadie lea
    // una subida del 4% como si fuera del 400%.
    const margen=(y1-y0)||Math.abs(y1)||1;y0-=margen*0.12;y1+=margen*0.12;
    const px=v=>L+(x1===x0?(W-L-R)/2:((dayNum(v)-x0)/(x1-x0))*(W-L-R));
    const py=v=>T+(1-(v-y0)/(y1-y0))*(H-T-B);
    const rejilla=ticks(y0,y1).map(v=>{const y=py(v);
      return `<line x1="${L}" y1="${y.toFixed(1)}" x2="${W-R}" y2="${y.toFixed(1)}" stroke="#e3e9e5" stroke-width="1"></line>`
        +`<text x="${L-8}" y="${(y+4).toFixed(1)}" text-anchor="end" fill="#51665d" font-size="11">${e(corto(v))}</text>`;}).join('');
    const ejeX=[x0,x1].filter((v,i,a)=>i===0||v!==a[0]).map((v,i,a)=>{
      const d=new Date(v*86400000).toISOString().slice(0,10);
      return `<text x="${(i===0&&a.length>1?L:i===0?L+(W-L-R)/2:W-R).toFixed(1)}" y="${H-10}" text-anchor="${i===0&&a.length>1?'start':a.length>1?'end':'middle'}" fill="#51665d" font-size="11">${e(fecha(d))}</text>`;}).join('');
    const lineas=dibujables.map(s=>{
      const d=s.puntos.map((p,i)=>(i?'L':'M')+px(p.dia).toFixed(1)+' '+py(p.precio).toFixed(1)).join(' ');
      const marcas=s.puntos.map(p=>`<circle cx="${px(p.dia).toFixed(1)}" cy="${py(p.precio).toFixed(1)}" r="4" fill="${s.color}" stroke="#fff" stroke-width="2"><title>${e(fecha(p.dia)+' · '+money(p.precio)+' · '+s.presentacion)}</title></circle>`).join('');
      const fin=s.puntos[s.puntos.length-1];
      // Etiqueta al final de la línea: la identidad no puede depender solo del color.
      const etiqueta=`<text x="${(W-R+8).toFixed(1)}" y="${(py(fin.precio)+4).toFixed(1)}" fill="#1b3a2c" font-size="11" font-weight="600">${e(money(fin.precio))}</text>`;
      return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>${marcas}${etiqueta}`;
    }).join('');
    const leyenda=dibujables.map(s=>`<li><span class="ing-key" style="background:${s.color}"></span>${e(s.presentacion||'Sin nombre')}${s.proveedor?' · '+e(s.proveedor):''}</li>`).join('');
    const sobran=series.length>SERIE_TOPE?`<p>Se dibujan ${SERIE_TOPE} de ${series.length} presentaciones. Acota la búsqueda o el proveedor para ver las demás; la tabla de abajo las trae todas.</p>`:'';
    // Cada línea va en la unidad en que la factura el proveedor: una en pesos por caja y otra
    // en pesos por litro caben en el mismo eje pero no son comparables entre sí. Decirlo.
    const aviso=`<p>Cada línea usa la unidad con la que la factura su proveedor. Sirven para ver cómo se movió cada presentación, no para compararlas entre ellas.</p>`;
    return `<figure class="ing-chart"><figcaption>Precio unitario de cada presentación, en el tiempo</figcaption>`
      +`<svg viewBox="0 0 ${W} ${H}" role="img" width="100%" aria-label="Gráfica de precio por presentación. Los mismos datos están en la tabla de abajo.">`
      +`<line x1="${L}" y1="${T}" x2="${L}" y2="${H-B}" stroke="#cfd9d3" stroke-width="1"></line>${rejilla}${ejeX}${lineas}</svg>`
      +`<ul class="ing-legend">${leyenda}</ul>${aviso}${sobran}</figure>`;
  }
  // ─── Quién vende más barato ──────────────────────────────────────────────────
  // No convierte entre unidades: compara dentro de cada una y dice cuándo la comparación es
  // directa (kg, litro) y cuándo depende del tamaño del empaque (pieza, caja, paquete).
  function comparativa(rows){
    const bloques=C.supplierComparison(rows);
    if(!bloques.length)return '';
    const bloque=b=>{
      const titulo=b.unidad?`por ${e(unit(b.unidad))}`:'sin unidad en la factura';
      const aviso=b.comparable
        ? ''
        : `<p class="ing-aviso">El precio es <strong>por ${e(unit(b.unidad)||'unidad')}</strong>, o sea por empaque: esta columna solo se compara si el empaque es del mismo tamaño. Mira la presentación de cada uno antes de concluir.</p>`;
      // Dos «últimos precios» con meses de diferencia no se comparan en serio: uno puede verse
      // más barato solo por ser más viejo.
      const viejo=b.desfase>60?`<p class="ing-aviso">Entre el precio más reciente y el más viejo de esta tabla hay ${e(plural(b.desfase,'día','días'))}. Uno puede verse más barato solo por ser anterior.</p>`:'';
      return `<section class="ing-comparativa ${b.comparable?'ing-comp-directa':'ing-comp-empaque'}">`
        +`<h4>${titulo}${b.comparable?' <span>comparable directo</span>':' <span>depende del empaque</span>'}</h4>${aviso}${viejo}`
        +`<div class="ing-table-wrap"><table class="ing-table ing-table-comp"><thead><tr>`
        +['Proveedor','Presentación','Compras','Último precio','Promedio','Diferencia'].map(h=>`<th scope="col">${h}</th>`).join('')
        +`</tr></thead><tbody>`
        +b.proveedores.map(x=>`<tr${x.clave===b.barato?' class="ing-barato"':''}>`
          +`<td>${e(x.nombre)}</td>`
          +`<td>${e(x.presentaciones.join(' · ')||'—')}</td>`
          +`<td class="ing-num">${x.compras.toLocaleString('es-MX')}</td>`
          +`<td class="ing-num">${e(money(x.ultimo.precio))}<span class="ing-sub">${e(fecha(x.ultimo.dia))}</span></td>`
          +`<td class="ing-num">${e(money(x.promedio))}</td>`
          +`<td class="ing-num">${x.clave===b.barato?'<strong>el más barato</strong>'
            :`+${e(money(x.sobreprecio))}${x.sobreprecioPct==null?'':`<span class="ing-sub">+${x.sobreprecioPct.toFixed(1)}%</span>`}`}</td>`
          +`</tr>`).join('')
        +`</tbody></table></div></section>`;
    };
    return `<div class="ing-comparativas"><h3 class="ing-comp-titulo">Quién vende más barato</h3>`
      +`<p>Se compara dentro de cada unidad de factura, sin convertir entre ellas. La diferencia se mide contra el último precio del más barato.</p>`
      +bloques.map(bloque).join('')+`</div>`;
  }
  // El nombre oficial del proveedor según «Fusionar» en Proveedores (index.html). El XML trae el
  // nombre del emisor tal cual, y sin esto un proveedor fusionado salía dos veces en la consulta,
  // con sus compras partidas entre los dos nombres. Se conserva el de la factura aparte.
  const oficial=n=>{try{return typeof window.proveedorOficial==='function'?(window.proveedorOficial(n)||n):n;}catch(_){return n;}};
  const conOficial=rows=>rows.map(r=>{const o=oficial(r.proveedor);return o===r.proveedor?r:{...r,proveedor:o,proveedorFactura:r.proveedor};});
  // Por qué un proveedor elegido no trae nada: sin esto, «No hay compras» con uno de los
  // proveedores más grandes parecía que sus compras se habían perdido.
  function porQueVacio(todas){
    if(!consulta.proveedor)return '<p>Prueba otro rango de fechas, otro proveedor o limpia la búsqueda.</p>';
    const clave=C.norm(consulta.proveedor),nombre=e(consulta.proveedor);
    const suyas=todas.filter(r=>C.norm(r.proveedor)===clave);
    const omitidas=conOficial(C.purchaseRows(_catalogoProductos.filter(p=>!C.destination(p).include).map(p=>({...p,estado:''})))).filter(r=>C.norm(r.proveedor)===clave);
    const partes=[];
    if(suyas.length){
      const dias=suyas.map(r=>r.dia).sort();
      const enFechas=C.filterPurchases(suyas,{desde:consulta.desde,hasta:consulta.hasta});
      partes.push(enFechas.length
        ?`<p>${nombre} tiene ${e(plural(enFechas.length,'compra','compras'))} en estas fechas, pero ninguna coincide con la búsqueda o el producto elegido.</p>`
        :`<p>${nombre} tiene ${e(plural(suyas.length,'compra registrada','compras registradas'))}, del ${e(fecha(dias[0]))} al ${e(fecha(dias[dias.length-1]))}: ninguna cae en estas fechas.</p>`
          +`<div class="ing-actions"><button type="button" class="ing-primary" data-action="sin-fechas">Ver todas sus compras</button></div>`);
    }
    if(omitidas.length)partes.push(`<p>${e(plural(omitidas.length,'compra es','compras son'))} de productos omitidos; están en la pestaña Omitidos.</p>`);
    if(!partes.length)partes.push(`<p>No hay renglones de ${nombre} en Productos. Sus productos entran al subir sus XML en SAT o al leer sus facturas; un gasto capturado sin factura no trae renglones.</p>`);
    return partes.join('');
  }
  function consultaMarkup(){
    const todas=conOficial(C.purchaseRows(_catalogoProductos));
    // El desplegable se arma SIN el filtro de producto: si se armara con él, elegir uno dejaría
    // una sola opción en la lista y no habría forma de cambiar de producto sin limpiar todo.
    const base=C.filterPurchases(todas,{...consulta,producto:'',grupo:'',texto:query});
    const productos=C.productList(base);
    // Si el texto o las fechas cambiaron y el producto elegido ya no está entre las opciones,
    // se ignora en vez de dejar la pantalla vacía sin explicar por qué.
    const elegido=productos.some(x=>x.grupoId===consulta.producto)?consulta.producto:'';
    const rows=elegido?base.filter(r=>r.grupoId===elegido):base;
    const proveedores=C.supplierList(todas);
    const series=C.priceSeries(rows);
    const conImporte=rows.filter(r=>r.importe!=null),faltanImporte=rows.length-conImporte.length;
    const importe=conImporte.reduce((s,r)=>s+r.importe,0);
    const filtros=`<div class="ing-filters" role="group" aria-label="Filtros de la consulta">`
      +`<div><label for="ingDesde">Desde</label><input id="ingDesde" type="date" value="${e(consulta.desde)}"></div>`
      +`<div><label for="ingHasta">Hasta</label><input id="ingHasta" type="date" value="${e(consulta.hasta)}"></div>`
      +`<div><label for="ingProveedor">Proveedor</label><select id="ingProveedor"><option value="">Todos los proveedores</option>`
      +proveedores.map(p=>`<option value="${e(p)}"${C.norm(p)===C.norm(consulta.proveedor)?' selected':''}>${e(p)}</option>`).join('')+`</select></div>`
      +`<div class="ing-f-ancho"><label for="ingSearch">Buscar por nombre, SKU o folio</label><input id="ingSearch" type="search" value="${e(query)}" placeholder="Ej. papa, 7501..., A-1234" autocomplete="off"></div>`
      +`<div class="ing-f-ancho"><label for="ingProducto">Producto${productos.length>1?` (${productos.length})`:''}</label><select id="ingProducto"><option value="">Todos los productos</option>`
      +productos.map(g=>`<option value="${e(g.grupoId)}"${g.grupoId===elegido?' selected':''}>${e(g.nombre)} — ${e(plural(g.compras,'compra','compras'))}${g.presentaciones>1?', '+e(plural(g.presentaciones,'presentación','presentaciones')):''}</option>`).join('')
      +`</select></div>`
      +(elegido||consulta.proveedor||consulta.desde||consulta.hasta||query?`<button type="button" data-action="limpiar">Limpiar filtros</button>`:'')
      +`</div>`;
    const resumen=`<div class="ing-tiles">`
      +`<div><strong>${rows.length.toLocaleString('es-MX')}</strong><span>compras</span></div>`
      +`<div><strong>${new Set(rows.map(r=>r.productoId)).size.toLocaleString('es-MX')}</strong><span>presentaciones</span></div>`
      +`<div><strong>${new Set(rows.map(r=>r.proveedor).filter(Boolean)).size.toLocaleString('es-MX')}</strong><span>proveedores</span></div>`
      // Es la suma de precio × cantidad de los renglones que traen cantidad. No es el total del
      // gasto: va sin IVA y deja fuera lo que se capturó a mano sin cantidad. Se dice cuántos.
      +`<div><strong>${conImporte.length?e(money(importe)):'—'}</strong><span>${conImporte.length
        ?`gasto de ${e(plural(conImporte.length,'renglón','renglones'))}${conImporte.length<rows.length?' de '+rows.length.toLocaleString('es-MX'):''}, sin IVA`
        :'sin importe: ningún renglón trae con qué calcularlo'}</span></div>`
      +`</div>`
      +(faltanImporte?`<div class="ing-chart ing-chart-vacia"><p><strong>${e(plural(faltanImporte,'compra no trae importe','compras no traen importe'))} de ${rows.length.toLocaleString('es-MX')}.</strong> `
        +`El importe viene en el renglón del CFDI, y las facturas que se procesaron antes de que se guardara ese dato no lo tienen. `
        +`Los CFDI ya están guardados: no hace falta volver a subir archivos.</p>`
        +`<div class="ing-actions"><button type="button" class="ing-primary" data-action="rellenar-importes">Rellenar desde los CFDI guardados</button></div>`
        +`<p>Rellena en su sitio, sin duplicar compras. Lo que se capturó a mano, sin CFDI, se queda sin importe: ahí no hay de dónde sacarlo.</p></div>`:'');
    // La gráfica contesta «cómo se movió el precio de ESTO». Buscar «papa» trae Papa, Papaya,
    // Puré de papa y Papa Casera revueltos: ahí no hay un «esto», y tres líneas sueltas entre
    // trece son ruido con pinta de dato. Se pide elegir producto, que es para lo que está el
    // desplegable.
    const grupos=new Set(rows.map(r=>r.grupoId));
    const grafica=!series.length?''
      :(grupos.size===1||series.length<=SERIE_TOPE)?chart(series)
      :`<div class="ing-chart ing-chart-vacia"><p><strong>Elige un producto para ver la gráfica y la comparación de proveedores.</strong> `
        +`Esta consulta trae ${e(plural(grupos.size,'producto','productos'))} distintos con `
        +`${e(plural(series.length,'presentación','presentaciones'))}; dibujarlos juntos no diría nada. `
        +`Usa el desplegable de arriba.</p></div>`;
    // Gasto por producto y por proveedor del periodo que esté filtrado. Cada bloque dice
    // sobre cuántos renglones sumó: dar por completo un total al que le faltan renglones sería
    // justo el tipo de cifra que nadie puede auditar después.
    const gasto=(titulo,campo,vacio)=>{
      const filas=C.spendBy(rows,campo).filter(x=>x.importe>0);
      if(!filas.length)return '';
      const total=filas.reduce((n,x)=>n+x.importe,0),tope=10,arriba=filas.slice(0,tope);
      const faltan=filas.reduce((n,x)=>n+(x.compras-x.conImporte),0);
      return `<section class="ing-gasto"><h4>${e(titulo)}</h4>`
        +`<div class="ing-table-wrap"><table class="ing-table ing-table-chica"><thead><tr><th scope="col">${e(vacio)}</th><th scope="col" class="ing-num">Compras</th><th scope="col" class="ing-num">Gasto</th></tr></thead><tbody>`
        +arriba.map(x=>`<tr><td>${e(x.nombre)}</td><td class="ing-num">${x.compras.toLocaleString('es-MX')}${x.conImporte<x.compras?`<span class="ing-sub">${x.conImporte} con importe</span>`:''}</td><td class="ing-num">${e(money(x.importe))}</td></tr>`).join('')
        +`</tbody><tfoot><tr><td>Total${filas.length>tope?` (${e(plural(filas.length,'renglón','renglones'))})`:''}</td><td class="ing-num">${filas.reduce((n,x)=>n+x.compras,0).toLocaleString('es-MX')}</td><td class="ing-num">${e(money(total))}</td></tr></tfoot></table></div>`
        +(faltan?`<p>Sin contar ${e(plural(faltan,'compra','compras'))} que no ${faltan===1?'trae':'traen'} importe.</p>`:'')
        +`</section>`;
    };
    const gastos=conImporte.length?`<div class="ing-gastos">${gasto('Gasto por producto','producto','Producto')}${gasto('Gasto por proveedor','proveedor','Proveedor')}</div>`:'';
    const tope=300,visibles=rows.slice(0,tope);
    // Producto y Presentación traían el mismo texto en casi todos los renglones —solo difieren
    // si el producto está homologado— y dos columnas de nombres largos se desbordaban una
    // encima de otra. Va una sola: la presentación, con el nombre del grupo debajo si no coinciden.
    const tabla=visibles.length?`<div class="ing-table-wrap"><table class="ing-table"><thead><tr>`
      +['Fecha','Producto','Proveedor','SKU','Cantidad','Precio unitario','Importe','Folio'].map(h=>`<th scope="col">${h}</th>`).join('')
      +`</tr></thead><tbody>`+visibles.map(r=>`<tr><td class="ing-nw">${e(fecha(r.dia))}</td>`
      +`<td>${e(r.presentacion||r.producto)}${r.producto&&C.norm(r.producto)!==C.norm(r.presentacion)?`<span class="ing-sub">${e(r.producto)}</span>`:''}</td>`
      +`<td>${e(r.proveedor||'—')}</td><td>${e(r.sku||'—')}</td>`
      +`<td class="ing-num">${r.cantidad==null?'—':e(r.cantidad.toLocaleString('es-MX'))+(r.unidad?' '+e(unitN(r.unidad,r.cantidad)):'')}</td>`
      +`<td class="ing-num">${e(money(r.precio))}${r.unidad?`<span class="ing-sub">por ${e(unit(r.unidad))}</span>`:''}</td>`
      +`<td class="ing-num">${r.importe==null?'—':e(money(r.importe))}</td><td class="ing-folio" title="${e(r.folio||'')}">${e(r.folio||'—')}</td></tr>`).join('')
      +`</tbody></table></div>`+(rows.length>tope?`<p>Mostrando ${tope} de ${rows.length.toLocaleString('es-MX')} compras. Acota las fechas, el proveedor o el producto.</p>`:'')
      :`<div class="ing-empty"><h3>No hay compras con esos filtros</h3>${porQueVacio(todas)}</div>`;
    // La comparación contesta «a quién le compro esto más barato», así que vive bajo la
    // misma condición que la gráfica: tiene que haber UN producto, no 370 revueltos.
    const comparacion=(grupos.size===1&&series.length)?comparativa(rows):'';
    return filtros+resumen+gastos+grafica+comparacion+tabla;
  }
  // ─── Fusionar duplicados ─────────────────────────────────────────────────────
  // Racimos completos en vez de pares. Con cientos de duplicados, ir de dos en dos por la
  // pestaña «Por revisar» no se acaba nunca, y era la única forma que había.
  function fusionMarkup(){
    const racimos=C.duplicateClusters(_catalogoProductos);
    const exactos=racimos.filter(r=>r.nivel==='exacto');
    const guia=`<div class="ing-policy"><p>Cada tarjeta es un grupo de productos que parecen el mismo. Fusionar <strong>conserva todas las presentaciones y todo su historial de compras</strong>: solo quedan bajo un mismo nombre, y se deshace con «Separar presentación» desde Productos.</p>`
      +`<p>Lo que cambia de calificativo —«procesado», «(botana)», «de pollo»— no aparece aquí a propósito: pueden ser cosas distintas y esa decisión no es de la máquina. Ésos se unen a mano con «Homologar manualmente».</p></div>`;
    if(!racimos.length)return guia+`<div class="ing-empty"><h3>No hay duplicados que proponer</h3><p>Ningún grupo de productos comparte identidad con otro. Si ves dos que sí son el mismo, úne­los con «Homologar manualmente» desde Productos.</p></div>`;
    const tarjeta=r=>{
      const destino=r.miembros.some(g=>g.id===fusionDestino.get(r.identity))?fusionDestino.get(r.identity):r.miembros[0].id;
      const compras=r.miembros.reduce((n,g)=>n+g.compras,0);
      return `<article class="ing-fusion ing-fusion-${e(r.nivel)}">`
        +`<header><span class="ing-nivel">${r.nivel==='exacto'?'Solo cambian mayúsculas o acentos':'Misma identidad, distinta redacción'}</span>`
        +`<span class="ing-fusion-cuenta">${e(plural(r.miembros.length,'producto','productos'))} · ${e(plural(compras,'compra','compras'))}</span></header>`
        +`<ul>${r.miembros.map(g=>`<li><span>${e(g.nombre)}</span><span class="ing-sub">${e(plural(g.compras,'compra','compras'))}${g.presentaciones>1?' · '+e(plural(g.presentaciones,'presentación','presentaciones')):''}</span></li>`).join('')}</ul>`
        +`<div class="ing-fusion-pie"><label for="dest-${e(r.identity)}">Nombre que queda</label>`
        +`<select id="dest-${e(r.identity)}" data-destino="${e(r.identity)}">${r.miembros.map(g=>`<option value="${e(g.id)}"${g.id===destino?' selected':''}>${e(g.nombre)}</option>`).join('')}</select>`
        +`<button type="button" class="ing-primary" data-action="fusionar" data-identity="${e(r.identity)}">Fusionar ${e(plural(r.miembros.length,'producto','productos'))}</button></div>`
        +`</article>`;
    };
    const tope=60;
    return guia
      +(exactos.length>1?`<div class="ing-fusion-todos"><button type="button" class="ing-primary" data-action="fusionar-exactos">Fusionar ${e(plural(exactos.length,'grupo','grupos'))} que solo cambian en mayúsculas</button><p>Los que no tienen nada que juzgar, de un golpe. Cada uno conserva el nombre con más compras.</p></div>`:'')
      +`<div id="ingRows">${racimos.slice(0,tope).map(tarjeta).join('')}</div>`
      +(racimos.length>tope?`<p>Mostrando ${tope} de ${racimos.length.toLocaleString('es-MX')} grupos. Fusiona éstos y vuelve a entrar.</p>`:'');
  }
  // Casi todo lo omitido se marcó cuando el catálogo solo servía para alimentar recetas de
  // FORX: ahí tenía sentido sacar la gasolina, el detergente y los desechables. Esa regla se
  // retiró en la fase B —ahora se registra todo lo comprado— pero lo que ya estaba omitido a
  // mano se quedó fuera, y con él su historial de compras y su gasto.
  function omitidosBanner(total){
    return `<div class="ing-policy ing-recuperar"><p><strong>${e(plural(total,'producto omitido','productos omitidos'))}.</strong> `
      +`La mayoría se omitieron cuando el catálogo solo servía para las recetas de FORX, y ahí estorbaban cosas como la gasolina, el detergente o los desechables. `
      +`Esa regla ya no existe: hoy se registra todo lo comprado, y lo que siga omitido queda fuera del historial, del gasto y de la comparación de proveedores.</p>`
      +`<div class="ing-actions"><button type="button" class="ing-primary" data-action="recuperar-omitidos">Recuperar ${e(plural(total,'producto','productos'))}</button></div>`
      +`<p>No se borra ni se cambia nada más: vuelven con todas sus compras. Volver a omitir uno es un clic.</p></div>`;
  }
  function markup(){
    let grouped=analysisCache?.grouped,matches=analysisCache?.matches;
    if(!analysisCache){
    grouped=C.groups(_catalogoProductos).map(g=>({...g,result:C.priceForGroup(g)}));
    matches=new Map();const seenPairs=new Set(),suggest=C.createMatcher(_catalogoProductos);
    for(const g of grouped){
      for(const p of g.products){
        const other=suggest(p).find(o=>!seenPairs.has([g.id,C.groupId(o)].sort().join('|')));
        if(other){seenPairs.add([g.id,C.groupId(other)].sort().join('|'));matches.set(g.id,{p,other});break;}
      }
    }
    analysisCache={grouped,matches};
    }
    const needs=g=>g.result.state!=='excluido'&&(g.result.state!=='listo'||g.result.issues?.length||matches.has(g.id));
    // La vista «Solo Egresos» tenía dentro 391 productos excluidos por categoría o por nombre.
    // Ya no: lo único que sale de la lista es lo que alguien omitió a mano. La vista se queda
    // —ahora «Omitidos»— porque sin ella «Omitir» sería una puerta de un solo sentido: el
    // producto desaparecería sin forma de verlo ni de recuperarlo.
    const omitted=g=>g.products.filter(p=>!C.destination(p).include);
    const counts={revision:grouped.filter(needs).length,ingredientes:grouped.filter(g=>g.result.state!=='excluido').length,omitidos:grouped.filter(g=>omitted(g).length).length};
    const consultando=view==='consulta',fusionando=view==='fusion';
    const omitidosTotal=view==='omitidos'?grouped.reduce((n,g)=>n+omitted(g).length,0):0;
    const textoDe=g=>[g.name,...g.products.flatMap(p=>[p.nombre_comercial,p.proveedor_nombre,oficial(p.proveedor_nombre),p.codigo_proveedor,...(p.alias_factura||[]),...(p.sinonimos_menu||[])])].filter(Boolean).join(' ');
    const visible=consultando||fusionando?[]:grouped.filter(g=>view==='revision'?needs(g):view==='omitidos'?omitted(g).length:g.result.state!=='excluido')
      .map(g=>{if(view!=='omitidos')return g;const subset={...g,products:omitted(g)};return {...subset,result:C.priceForGroup(subset)};})
      .map(g=>({g,rank:C.searchRank(query,textoDe(g))})).filter(x=>x.rank).sort((a,b)=>b.rank-a.rank).map(x=>x.g);
    // Una compra nueva de algo omitido se guarda, pero no se ve aquí: si lo buscado está allá, se dice.
    const enOmitidos=view==='ingredientes'&&C.norm(query)?grouped.filter(g=>omitted(g).length&&C.searchRank(query,textoDe({...g,products:omitted(g)}))).length:0;
    const atraso=visible.length?atrasos():null;
    const rows=visible.slice(0,100).map(g=>{
      const r=g.result,w=r.winner;
      const match=matches.get(g.id),reviews=view==='revision'&&match?suggestions(match.p,match.other):'';
      const active=g.products.find(p=>C.destination(p).include),openManual=manual&&g.products.some(p=>p.id===manual.sourceId);
      const atajos=active?(g.products.length===1?quickActions(active):`<div class="ing-actions ing-quick"><button type="button" data-action="manual-open" data-id="${e(active.id)}">Vincular con otro ingrediente</button></div>`):'';
      // Los botones de la fila solo en «Por revisar», donde se decide algo; en las demás vistas
      // van dentro del detalle. 161 filas con dos botones cada una eran 20,000 px de lista.
      const shortcuts=view==='revision'?atajos:'',atajosDentro=view==='revision'?'':atajos;
      const proveedores=[...new Set(g.products.map(p=>oficial(p.proveedor_nombre)).filter(Boolean))];
      return `<article class="ing-row"><div class="ing-row-head"><div><h3>${e(g.name)}</h3><p>${proveedores.length?e(proveedores.slice(0,2).join(' · '))+(proveedores.length>2?` y ${proveedores.length-2} más`:'')+' · ':''}${g.products.length} presentación(es) vinculada(s)</p></div><div class="ing-price">${w?`<strong>${money(w.precio)} <span>por presentación</span></strong><p>Última factura: ${e(fechaCorta(w.fecha))}</p>`:'<strong>Sin compras</strong>'}</div><span class="ing-state ${r.state==='listo'?'ing-ready':''}">${labelState(r)}</span></div>${r.reason?`<p class="ing-reason">${e(r.reason)}</p>`:''}${w?avisoAtraso(atraso(w.proveedor),w.proveedor):''}${shortcuts}${openManual?manualPanel():''}<details ${r.state==='pendiente'?'open':''}><summary>Ver presentaciones, proveedor e historial</summary>${atajosDentro}${g.products.map(p=>productDetails(p)+`<details class="ing-history"><summary>Compras de esta presentación</summary>${C.observations(p).map(o=>`<p>${e(o.fecha?fechaCorta(o.fecha):'Sin fecha')}${o.cantidad?' · '+e(String(o.cantidad))+(o.unidad?' '+e(unit(o.unidad)):''):''} · ${money(o.precio)} por presentación${o.codigo_proveedor?' · SKU '+e(o.codigo_proveedor):''} · ${e(o.folio||'Sin folio')} · ${e(o.proveedor)}</p>`).join('')||'<p>Sin compras registradas.</p>'}</details>`).join('')}</details>${openManual?'':reviews}</article>`;
    }).join('');
    return `<section class="ing-workspace" aria-label="Productos comprados"><header class="ing-heading"><div><h2>Productos comprados</h2><p>Todo lo que entra por factura, con su historial de precio y cantidad.</p></div><div class="ing-actions"><button type="button" data-action="refresh">Actualizar</button><button type="button" data-action="traer-xml" title="Busca en Gmail los XML que falten de las facturas capturadas y trae sus compras">Traer compras de los XML</button><button type="button" data-action="exportar" title="Excel con dos hojas: cada compra y el catálogo de presentaciones">Exportar Excel</button><button type="button" data-action="exportar-csv" title="Las compras en CSV (UTF-8)">CSV</button><button type="button" data-action="new" class="ing-primary">Agregar producto</button></div></header><div class="ing-toolbar" role="group" aria-label="Vista del catálogo">${Object.entries({revision:'Por revisar',ingredientes:'Productos',omitidos:'Omitidos',consulta:'Consulta',fusion:'Fusionar'}).map(([key,label])=>`<button type="button" data-action="view" data-view="${key}" aria-pressed="${key===view}">${label}${counts[key]==null?'':` <span>${counts[key]}</span>`}</button>`).join('')}</div><p class="ing-vista-ayuda">${e(VISTA_AYUDA[view]||'')}</p>${consultando||fusionando?'':`<div class="ing-search"><label for="ingSearch">Buscar producto, SKU o proveedor</label><input id="ingSearch" type="search" value="${e(query)}" placeholder="Ej. aderezo ranch" autocomplete="off"></div>`}<div class="ing-publication"><p id="ingStatus" role="status" aria-live="polite">${e(lastStatus||'Se registra todo lo comprado, de los XML y de las facturas leídas.')}</p>${ultimoTraer&&ultimoTraer.errores.length?`<details class="ing-problemas" style="flex-basis:100%"><summary>${e(plural(ultimoTraer.errores.length,'factura no pudo entrar','facturas no pudieron entrar'))} a Productos</summary><ul>${ultimoTraer.errores.slice(0,50).map(x=>`<li><strong>${e(x.proveedor||'—')}</strong> · ${e(x.folio||x.uuid.slice(0,8))} · ${e(fecha(x.fecha))} — ${e(x.motivo)}</li>`).join('')}</ul></details>`:''}${ultimoTraer?.faltan?.length?`<details class="ing-problemas" style="flex-basis:100%"><summary>${e(plural(ultimoTraer.faltan.reduce((s,x)=>s+x.n,0),'factura capturada sin su XML','facturas capturadas sin su XML'))}</summary><p>Su XML no está en SAT ni llegó por Gmail. Súbelo en SAT (el ZIP del mes trae todos) y vuelve a usar «Traer compras de los XML».</p><ul>${ultimoTraer.faltan.slice(0,50).map(x=>`<li><strong>${e(x.proveedor)}</strong> · ${e(plural(x.n,'factura','facturas'))} · la última del ${e(fechaCorta(x.ultima))}</li>`).join('')}</ul></details>`:''}</div>${fusionando?fusionMarkup():consultando?consultaMarkup():`${view==='omitidos'&&omitidosTotal?omitidosBanner(omitidosTotal):''}<div id="ingRows">${rows||'<div class="ing-empty"><h3>No hay productos en esta vista</h3><p>Cambia de vista o limpia la búsqueda.</p></div>'}</div>${enOmitidos?`<p>${e(plural(enOmitidos,'producto omitido también coincide','productos omitidos también coinciden'))} con la búsqueda. <button type="button" data-action="view" data-view="omitidos">Ver en Omitidos</button></p>`:''}${visible.length>100?`<p>Mostrando 100 de ${visible.length}. Usa la búsqueda para acotar los resultados.</p>`:''}`}</section>`;
  }
  async function render(force=false){
    const epoch=++renderEpoch;
    const page=$('page-catalogo-productos');if(!page)return;
    try{await load(force);if(epoch!==renderEpoch)return;page.innerHTML=markup();}
    catch(err){page.innerHTML='<div class="ing-workspace"><h2>No se pudo abrir el catálogo</h2><p role="alert">'+e(err.message)+'</p><button type="button" data-action="refresh">Reintentar</button></div>';}
  }
  // ─── Exportar ────────────────────────────────────────────────────────────────
  // RFC, SKU, folio y UUID van como TEXTO: Excel convertiría «007501» en 7501 y un UUID
  // con E en notación científica. En el .xlsx la celda lleva tipo texto y formato «@».
  const EXPORT_COLS=[['rfc','RFC proveedor',1],['proveedor','Proveedor'],['proveedorFactura','Proveedor en la factura'],['sku','SKU',1],['descripcion','Descripción original'],['presentacion','Presentación'],['producto','Producto'],['unidad','Unidad'],['cantidad','Cantidad'],['precio','Precio unitario'],['importe','Importe'],['fecha','Fecha',1],['folio','Folio',1],['uuid','UUID',1],['evidencia','Origen'],['estado','Estado']];
  const CATALOG_COLS=[['rfc','RFC proveedor',1],['proveedor','Proveedor'],['sku','SKU (último)',1],['descripcion','Descripción original (última)'],['presentacion','Presentación'],['producto','Producto'],['unidad','Unidad'],['precio','Último precio'],['fecha','Última compra',1],['folio','Último folio',1],['uuid','Último UUID',1],['compras','Compras'],['estado','Estado']];
  function hoja(cols,filas){
    const ws=XLSX.utils.aoa_to_sheet([cols.map(c=>c[1]),...filas.map(r=>cols.map(([k])=>r[k]==null?'':r[k]))]);
    filas.forEach((r,i)=>cols.forEach(([k,,texto],j)=>{
      if(!texto)return;
      const ref=XLSX.utils.encode_cell({r:i+1,c:j});
      ws[ref]={t:'s',v:String(r[k]==null?'':r[k]),z:'@'};
    }));
    ws['!cols']=cols.map(([k,t])=>({wch:k==='uuid'?38:k==='descripcion'||k==='presentacion'?40:k.startsWith('proveedor')?30:Math.max(10,t.length+2)}));
    ws['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:filas.length,c:cols.length-1}})};
    return ws;
  }
  function csv(cols,filas){
    const q=v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"';
    return '﻿'+[cols.map(c=>q(c[1])).join(','),...filas.map(r=>cols.map(([k])=>q(r[k])).join(','))].join('\r\n');
  }
  async function exportar(comoCsv){
    try{if(typeof cargarCfdisStore==='function')await cargarCfdisStore();}catch(_){}
    const cfdis=(typeof _cfdisStore!=='undefined'&&Array.isArray(_cfdisStore))?_cfdisStore:[];
    const filas=C.exportRows(_catalogoProductos,cfdis,{oficial});
    if(!filas.length)throw new Error('No hay productos que exportar.');
    const hoy=new Date().toISOString().slice(0,10),sinRfc=filas.filter(r=>!r.rfc).length;
    if(comoCsv){
      const url=URL.createObjectURL(new Blob([csv(EXPORT_COLS,filas)],{type:'text/csv;charset=utf-8'}));
      const a=document.createElement('a');a.href=url;a.download=`productos_compras_${hoy}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }else{
      if(typeof XLSX==='undefined')throw new Error('No cargó la librería de Excel. Recarga la página o usa CSV.');
      const wb=XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb,hoja(EXPORT_COLS,filas),'Compras');
      XLSX.utils.book_append_sheet(wb,hoja(CATALOG_COLS,C.exportCatalog(filas)),'Presentaciones');
      XLSX.writeFile(wb,`productos_catalogo_${hoy}.xlsx`);
    }
    status(`Exportadas ${filas.length.toLocaleString('es-MX')} compras.`+(sinRfc?` ${sinRfc.toLocaleString('es-MX')} sin RFC: su CFDI no está entre los guardados (sube el XML en SAT y vuelve a exportar).`:''));
  }
  async function action(button){
    if(busy)return;
    const action=button.dataset.action,id=button.dataset.id;
    if(action==='view'){manual=null;view=button.dataset.view;await render();return;}
    if(action==='sin-fechas'){consulta={...consulta,desde:'',hasta:''};await render();return;}
    if(action==='limpiar'){consulta={proveedor:'',desde:'',hasta:'',producto:''};query='';await render();$('ingSearch')?.focus();return;}
    if(action==='edit'||action==='new'){abrirEditorProducto(id||null);return;}
    if(action==='manual-cancel'){manual=null;await render();$('ingSearch')?.focus();return;}
    busy=true;button.disabled=true;
    try{
      if(action==='refresh'){manual=null;await render(true);return;}
      if(action==='exportar'||action==='exportar-csv'){await exportar(action==='exportar-csv');return;}
      if(action==='traer-xml'){await traerComprasXml();return;}
      if(action==='rellenar-importes'){
        if(typeof cargarCfdisStore!=='function')throw new Error('No se pueden leer los CFDI guardados desde esta pantalla.');
        await cargarCfdisStore();
        const todos=(_cfdisStore||[]).filter(c=>c&&c.tipo==='I');
        if(!todos.length)throw new Error('No hay CFDI guardados que reprocesar. Sube los XML en la pestaña SAT.');
        // Se acota al periodo que el usuario está mirando: reprocesar cientos de CFDI de golpe
        // tarda minutos, y lo que le interesa son los números de ESTA pantalla.
        const desde=C.date(consulta.desde).slice(0,10),hasta=C.date(consulta.hasta).slice(0,10);
        const dia=c=>String(c.fecha||c.fecha_hora||'').slice(0,10);
        const lote=todos.filter(c=>(!desde||dia(c)>=desde)&&(!hasta||dia(c)<=hasta));
        const TOPE=150;
        if(lote.length>TOPE)throw new Error(`Hay ${lote.length} CFDI en este rango y reprocesarlos juntos tarda demasiado. Acota las fechas a un mes y vuelve a intentar.`);
        if(!lote.length)throw new Error('No hay CFDI guardados dentro de las fechas filtradas.');
        const antes=C.purchaseRows(_catalogoProductos).filter(r=>r.importe==null).length;
        await ingestXml(lote);
        const despues=C.purchaseRows(_catalogoProductos).filter(r=>r.importe==null).length;
        const llenadas=antes-despues;
        status(llenadas>0
          ? `Se rellenaron ${llenadas} compra(s) desde ${lote.length} CFDI. Quedan ${despues} sin importe: son capturas sin CFDI guardado.`
          : `Se revisaron ${lote.length} CFDI y no había nada que rellenar. Las ${despues} compras sin importe se capturaron a mano, sin CFDI.`);
        await render();return;
      }
      if(action==='recuperar-omitidos'){
        const omitidos=_catalogoProductos.filter(x=>!C.destination(x).include);
        if(!omitidos.length)throw new Error('Ya no hay productos omitidos.');
        // Mismo tope que la fusión: el store rechaza más de 400 por operación.
        const TOPE=300,lote=omitidos.slice(0,TOPE),restantes=omitidos.length-lote.length;
        await saveRows(lote.map(x=>({...x,estado:'pendiente'})));
        status(`Se ${lote.length===1?'recuperó 1 producto':'recuperaron '+lote.length+' productos'}. Sus compras vuelven al historial.`
          +(restantes?` Quedan ${restantes}: vuelve a dar clic.`:''));
        await render();return;
      }
      if(action==='fusionar'||action==='fusionar-exactos'){
        const racimos=C.duplicateClusters(_catalogoProductos);
        // El catálogo pudo cambiar entre que se pintó la pantalla y el clic (otro usuario, otra
        // pestaña). Se recalculan los racimos y se trabaja sobre lo que hay ahora, no sobre lo
        // que decía el botón.
        const elegidos=action==='fusionar'
          ? racimos.filter(r=>r.identity===button.dataset.identity)
          : racimos.filter(r=>r.nivel==='exacto');
        if(!elegidos.length)throw new Error('Ese grupo ya no existe. Actualiza el catálogo.');
        // El store rechaza más de 400 productos por operación, así que se corta antes y se dice
        // cuántos quedaron: media fusión guardada y media perdida sería peor que no empezar.
        const TOPE=300;
        const cambios=new Map();let hechos=0;
        for(const r of elegidos){
          const destino=r.miembros.some(g=>g.id===fusionDestino.get(r.identity))?fusionDestino.get(r.identity):r.miembros[0].id;
          const parciales=C.homologateMany(_catalogoProductos,r.miembros.map(g=>g.id),destino);
          if(cambios.size+parciales.length>TOPE&&cambios.size)break;
          for(const u of parciales)cambios.set(u.id,u);
          hechos++;
        }
        if(!cambios.size)throw new Error('No hubo nada que fusionar. Actualiza el catálogo.');
        await saveRows([...cambios.values()]);
        fusionDestino=new Map();
        const restantes=elegidos.length-hechos;
        status(`Se ${hechos===1?'fusionó 1 grupo':'fusionaron '+hechos+' grupos'} (${cambios.size} presentaciones). Se conservaron todas sus compras.`
          +(restantes?` Quedan ${restantes} por fusionar: vuelve a dar clic.`:''));
        // Sale por aquí en vez de envolver el resto en un else: lo de abajo busca un producto
        // por id y la fusión no trabaja con uno solo.
        await render();return;
      }
      const p=_catalogoProductos.find(x=>x.id===id);
      if(!p)throw new Error('Actualiza el catálogo para encontrar este producto.');
      if(action==='manual-open'){
        if(!C.destination(p).include)throw new Error('Recupera primero el producto desde Omitidos.');
        manual={sourceId:id,targetId:'',query:'',error:''};await render();$('ingManualSearch')?.focus();return;
      }else if(action==='manual-select'||action==='manual-back'){
        if(!manual||manual.sourceId!==id)throw new Error('Vuelve a abrir la homologación manual.');
        if(action==='manual-select'&&!C.manualTargets(_catalogoProductos,id,manual.query).some(g=>g.targetId===button.dataset.other))throw new Error('El destino cambió. Busca y selecciona de nuevo el ingrediente.');
        manual.targetId=action==='manual-back'?'':button.dataset.other;manual.error='';await render();$(manual.targetId?'ingManualTitle':'ingManualSearch')?.focus();return;
      }else if(action==='merge'||action==='manual-confirm'){
        if(action==='manual-confirm'&&(!manual||manual.sourceId!==id||manual.targetId!==button.dataset.other))throw new Error('Revisa el destino antes de confirmar.');
        const changes=C.homologate(_catalogoProductos,id,button.dataset.other);
        if(!changes.length)throw new Error('Estos productos ya pertenecen al mismo ingrediente.');
        await saveRows(changes);manual=null;status('Homologación guardada. Se conservaron presentaciones e historiales.');
      }else if(action==='different'){
        const other=_catalogoProductos.find(x=>x.id===button.dataset.other);
        await saveRows([{...p,forx_distintos:[...new Set([...(p.forx_distintos||[]),other.id])]},{...other,forx_distintos:[...new Set([...(other.forx_distintos||[]),p.id])]}]);
        status('Son distintos. Esta sugerencia no volverá a aparecer.');
      }else if(action==='omit'){
        await saveRows([{...p,estado:'ignorado'}]);manual=null;
        status('Producto omitido: '+p.nombre_comercial+'. Se conserva en Omitidos con todo su historial; puedes recuperarlo.');
      }else if(action==='include'||action==='exclude'){
        // Las dos acciones eran «autorizar la excepción para FORX» y «mandar a Solo Egresos».
        // Sin destino que elegir, lo único que queda de ellas es recuperar lo omitido.
        await saveRows([{...p,estado:p.estado==='ignorado'?'pendiente':p.estado}]);
        status('Producto recuperado: '+p.nombre_comercial+'. Sus compras nunca se tocaron.');
      }else if(action==='split'){
        await saveRows([{...p,ingrediente_id:'ing:'+crypto.randomUUID(),ingrediente_nombre:p.nombre_comercial,ingrediente_generico:p.nombre_comercial,sinonimos_menu:[],estado:'pendiente'}]);
        status('Presentación separada. Su historial de compras se conserva.');
      }
      // La acción 'choose' desempataba dos precios de la misma fecha para decidir cuál
      // publicar a FORX. Sin publicación no hay empate que romper: el historial muestra
      // las dos compras y ya.
      await render();
    }catch(err){status(err.message,true);if(manual){manual.error=err.message;$('ingManualError').textContent=err.message;}}
    finally{busy=false;button.disabled=false;}
  }
  // Lo que index.html llama de este módulo.
  window.cargarCatalogo=load;
  window.renderCatalogoProductos=render;
  abrirEditorProducto=function(id){
    old.editor(id);const p=_catalogoProductos.find(x=>x.id===id);
    $('pcFechaPrecio').value=p?.fecha_precio?.slice(0,10)||'';
    const modal=$('productoModal');
    modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-label','Verificar producto para FORX');
    $('pcDetalles').style.display='none';
    $('pcDetallesBtn').textContent='▸ Más detalles (proveedor, marca, categoría…)';
    if(!p)$('pcGenerico').value='';
    if(p?.ingrediente_id)$('pcGenerico').value=C.ingredientName(p);
    setTimeout(()=>$('pcNombre').focus(),0);
  };
  guardarCfdisEnStore=async function(cfdis){
    const result=await old.cfdis(cfdis);
    let r=null;
    try{r=await ingestXml(cfdis);}catch(err){status('Los CFDI se guardaron; hay productos pendientes de procesar. '+err.message,true);throw err;}
    // El aviso va en SAT, que es donde está la persona: el estado de Productos no se ve desde allá.
    if(r&&r.errores&&r.errores.length&&typeof setStatus==='function'){
      ultimoTraer={...r,pendientes:r.revisadas};
      setStatus('satStatus',`⚠ Los XML se guardaron, pero ${r.errores.length} factura(s) no pudieron entrar a Productos: `
        +r.errores.slice(0,3).map(x=>`${x.proveedor} ${x.folio||x.uuid.slice(0,8)} — ${x.motivo}`).join(' · ')
        +(r.errores.length>3?' · …':'')+' Revisa en Productos y usa «Traer compras de los XML».','warn');
    }
    return result;
  };
  const page=$('page-catalogo-productos');
  page.addEventListener('click',event=>{const b=event.target.closest('button[data-action]');if(b)return action(b);});
  page.addEventListener('change',event=>{
    const racimo=event.target.dataset?.destino;
    if(racimo){fusionDestino.set(racimo,event.target.value);return;}
    const campo=event.target.id;
    if(campo==='ingProducto')consulta={...consulta,producto:event.target.value};
    else if(campo==='ingProveedor')consulta={...consulta,proveedor:event.target.value};
    else if(campo==='ingDesde')consulta={...consulta,desde:event.target.value};
    else if(campo==='ingHasta')consulta={...consulta,hasta:event.target.value};
    else return;
    render().then(()=>$(campo)?.focus());
  });
  let searchTimer;
  page.addEventListener('input',event=>{
    if(event.target.id==='ingManualSearch'&&manual){manual.query=event.target.value;manual.targetId='';manual.error='';$('ingManualResults').innerHTML=manualResults();$('ingManualError').textContent='';return;}
    if(event.target.id!=='ingSearch')return;manual=null;query=event.target.value;clearTimeout(searchTimer);searchTimer=setTimeout(async()=>{const pos=event.target.selectionStart;await render();const input=$('ingSearch');input?.focus();try{input?.setSelectionRange(pos,pos);}catch(_){}},200);
  });
  document.addEventListener('keydown',event=>{
    const modal=$('productoModal');
    if(manual&&event.key==='Escape'&&!modal.classList.contains('open')){manual=null;render().then(()=>$('ingSearch')?.focus());return;}
    if(!modal.classList.contains('open'))return;
    if(event.key==='Escape'){closeProductoModal();$('ingSearch')?.focus();}
    if(event.key==='Tab'){const nodes=[...modal.querySelectorAll('input,select,button,[href]')].filter(x=>!x.disabled&&x.type!=='hidden'&&x.getClientRects().length);const first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}
  });
  auth.onAuthStateChanged(user=>{if(user?.uid!==lastUid){reset();lastUid=user?.uid||'';}if(user)timer=setTimeout(()=>load(true).catch(()=>{}),4000);});
  window.CicsaCatalog={ingest,ingestXml,cfdisSinProductos,traerComprasXml,saveEditor,load,store,render};
})();
