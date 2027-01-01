/* Clasificación operativa por producto/proveedor. No cambia precios ni gastos históricos. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.CicsaExpenseClassification=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  // Se conservan números, presentación y puntuación: sin coincidencias difusas.
  const norm=x=>String(x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
  const amount=x=>x==null||x===''?NaN:Number(x);
  function categories(list){
    const out=[];
    for(const c of [...(list||[]),'Congelados'])if(c&&!out.some(x=>norm(x)===norm(c)))out.push(c);
    return out;
  }
  function identity(supplier,p){
    const s=norm(supplier),code=norm(p.codigo_proveedor),name=norm(p.nombre);
    if(!s||!name)return '';
    return encodeURIComponent(JSON.stringify([s,code?'codigo':'nombre',code||name]));
  }
  function frozen(name){
    const n=norm(name);
    if(/\b(?:no|sin)\s+(?:ultra)?congelad[oa]s?\b|\b(?:no|not)\s+frozen\b/.test(n))return false;
    return /\b(?:ultra)?congelad[oa]s?\b|\biqf\b|\bfrozen\b/.test(n);
  }
  // ClaveProdServ del SAT → a qué categoría de gasto se parece. Es la clasificación oficial de
  // cada renglón del XML, así que sugiere sin IA. Cada fila: claves, y cómo se reconoce la
  // categoría EN LA LISTA DEL USUARIO (las renombra y agrega); si no tiene una así, no se sugiere.
  // Va de lo particular a lo general: gana la primera que case. Los huevos se dejan fuera a
  // propósito: hay quien los lleva en lácteos y quien en abarrotes.
  const SAT=[
    [/^50202302/,[/hielo/]],
    [/^50202301/,[/agua (?:purificada|embotellada|de garrafon)/,/refresco|bebida/]],
    [/^50(?:34|35|44|45)/,[/congelad/]],
    [/^50(?:11|12)/,[/carnic|carne/]],
    [/^5013(?!16)/,[/lacteo|cremeria/]],
    [/^50(?:30|31|40|41)/,[/fruta|verdura/]],
    [/^502022/,[]],
    [/^5020(?!17)/,[/refresco|bebida/]],
    [/^50(?:1017|15|16|17|18|19|2017|22|32|33|36|37|42|43|46|47)/,[/abarrote/]],
    [/^151115/,[/^gas\b/]],
    [/^151015/,[/gasolina|combustible/]],
    [/^4713/,[/limpieza/]],
    [/^(?:5215150|141117)/,[/desechable/]],
    [/^831018/,[/^cfe\b|electric/,/servicios.*luz|\bluz\b/]],
    [/^7612/,[/basura/]],
    [/^721021/,[/fumiga|plaga/]],
  ];
  function satCategory(clave,nombre,cats){
    const options=categories(cats),busca=re=>options.find(c=>re.test(norm(c)))||'',n=norm(nombre);
    // La tortilla no tiene clave propia y aquí sí tiene categoría.
    if(/^tortillas?\b|\btortillas? de (?:maiz|harina)\b/.test(n)&&busca(/^tortilla/))return busca(/^tortilla/);
    const fila=SAT.find(([re])=>re.test(String(clave||'')));
    for(const re of fila?fila[1]:[]){const c=busca(re);if(c)return c;}
    return '';
  }
  // Importes exactos (con sus decimales) a centavos, sin perder ni inventar ninguno.
  // Redondear cada renglón por su lado deja la suma a unos centavos del total timbrado; esos
  // centavos son del redondeo, y se dan a los renglones que más perdieron con él. Solo hasta lo
  // que el redondeo puede explicar: si falta más (un impuesto local, un cargo global), NO se
  // reparte; queda como diferencia a la vista.
  function toCents(netos,total){
    const exactos=netos.map(x=>Number(x)*100),cent=exactos.map(x=>Math.round(x));
    const suma=exactos.reduce((s,x)=>s+x,0),meta=Math.round(Number(total)*100);
    if(!(Math.abs(suma-meta)<=netos.length*0.5+1))return {importes:cent.map(c=>c/100),ajuste:0};
    let falta=meta-cent.reduce((s,x)=>s+x,0);const ajuste=falta,paso=Math.sign(falta);
    const orden=exactos.map((x,i)=>[i,(x-cent[i])*paso]).sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
    for(let k=0;falta!==0&&k<orden.length*3;k++){
      const i=orden[k%orden.length][0];
      if(cent[i]+paso>=0){cent[i]+=paso;falta-=paso;}
    }
    return {importes:cent.map(c=>c/100),ajuste:(ajuste-falta)/100};
  }
  // La categoría con la que se guardó cada producto de este proveedor la última vez, y la del
  // proveedor si siempre es la misma. `gastos` son los ya capturados de ESE proveedor.
  function history(gastos,supplier){
    const productos=new Map(),usadas=new Set();let n=0;
    for(const g of [...(gastos||[])].sort((a,b)=>String(b.fecha||'').localeCompare(String(a.fecha||'')))){
      for(const p of g._clasificacionProductos||[]){
        const id=identity(supplier,p);
        if(id&&p.categoria&&!productos.has(id))productos.set(id,p.categoria);
      }
      if(n++<10)for(const c of g._dividida?(g._partidas||[]).map(p=>p.categoria):[g.categoria])usadas.add(norm(c));
    }
    const unica=usadas.size===1?[...usadas][0]:'';
    return {productos,categoria:unica&&unica!=='otro'&&unica!=='dividida'?unica:''};
  }
  // Renglones del CFDI → productos listos para revisar, cada uno con su categoría y de dónde
  // salió: lo último que guardaste > la clave del SAT > el proveedor > sin sugerencia (vacía: se
  // pide, no se rellena con «Otro»). Las reglas guardadas mandan sobre todo esto en classify().
  function fromCfdi(conceptos,total,supplier,cats,gastos){
    const h=history(gastos,supplier),options=categories(cats),existe=c=>options.find(x=>norm(x)===norm(c))||'';
    const {importes,ajuste}=toCents(conceptos.map(c=>c.neto),total);
    const productos=conceptos.map((c,i)=>{
      const p={nombre:c.desc,codigo_proveedor:c.sku||'',cantidad:c.cantidad,precio_unitario:c.precio,importe:c.importe,importe_clasificacion:importes[i]};
      for(const [fuente,cat] of [['historial',existe(h.productos.get(identity(supplier,p)))],
        ['sat',satCategory(c.clave,c.desc,cats)],['proveedor',existe(h.categoria)]])if(cat)return {...p,categoria:cat,fuente};
      return {...p,categoria:'',fuente:'sin'};
    });
    return {productos,ajuste};
  }
  function classify(p,supplier,rules={},cats=[]){
    const id=identity(supplier,p),rule=id&&rules[id];
    const options=categories(cats);
    const canonical=x=>options.find(c=>norm(c)===norm(x))||x||'Otro';
    if(rule?.activa&&norm(rule.proveedor)===norm(supplier)){
      return {categoria:canonical(rule.categoria),fuente:'regla',regla:id,
        tipo_alimento:rule.tipo_alimento||p.tipo_alimento||p.categoria||''};
    }
    if(frozen(p.nombre))return {categoria:canonical('Congelados'),fuente:'descripcion',regla:'',tipo_alimento:p.tipo_alimento||p.categoria||''};
    if(p.fuente==='sin')return {categoria:'',fuente:'sin',regla:'',tipo_alimento:p.tipo_alimento||''};
    return {categoria:canonical(p.categoria),fuente:p.fuente||'ia',regla:'',tipo_alimento:p.tipo_alimento||(p.fuente?'':p.categoria)||''};
  }
  function rows(products,supplier,rules,cats){
    return (products||[]).map(p=>{
      const r=classify(p,supplier,rules,cats);
      return {...p,...r,nombre:String(p.nombre||'').trim(),codigo_proveedor:String(p.codigo_proveedor||'').trim(),
        importe:amount(p.importe_clasificacion??p.importe),_producto:true,_recordar:!!r.regla};
    });
  }
  function valid(rows){
    return Array.isArray(rows)&&rows.length>0&&rows.every(p=>String(p.categoria||'').trim()&&Number.isFinite(amount(p.importe))&&amount(p.importe)>=0);
  }
  function group(rows){
    if(!valid(rows))throw new Error('Revisa las categorías y los importes: no pueden estar vacíos, ser negativos ni inválidos.');
    const grouped=new Map();
    for(const p of rows){
      if(Number(p.importe)===0)continue;
      const k=norm(p.categoria),g=grouped.get(k)||{categoria:p.categoria,centavos:0,nombres:[]};
      g.centavos+=Math.round(Number(p.importe)*100);
      g.nombres.push(p.nombre||p.descripcion||'');grouped.set(k,g);
    }
    return [...grouped.values()].map(g=>({categoria:g.categoria,importe:g.centavos/100,descripcion:g.nombres.filter(Boolean).join('; ')}));
  }
  function updateRules(previous,products,supplier,stamp,uid){
    const result={...(previous||{})},decisions=new Map();
    for(const p of products||[]){
      if(!p._producto)continue; // Nunca aprender de un grupo «papa, zanahoria, ajo».
      const id=identity(supplier,p);
      if(p._recordar&&!id)throw new Error('Para recordar una clasificación se necesitan producto y proveedor.');
      if(!id||(!p._recordar&&!p.regla))continue;
      const decision=p._recordar?norm(p.categoria):'__inactiva__';
      if(decisions.has(id)&&decisions.get(id)!==decision)throw new Error('El mismo producto tiene dos decisiones distintas. Unifica su categoría y la opción Recordar.');
      decisions.set(id,decision);
      result[id]={proveedor:supplier,nombre:p.nombre,codigo_proveedor:p.codigo_proveedor||'',
        categoria:p.categoria,tipo_alimento:p.tipo_alimento||'',activa:!!p._recordar,
        actualizada:stamp,usuario:uid||''};
    }
    return result;
  }
  return {norm,amount,categories,identity,frozen,satCategory,toCents,fromCfdi,classify,rows,valid,group,updateRules};
});
