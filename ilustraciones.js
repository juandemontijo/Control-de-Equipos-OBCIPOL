'use strict';
const norm=t=>String(t||'').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^A-Z0-9]/g,'');

const FL_ILUS=[['excavadora','Excavadora'],['retrocargador','Retrocargador'],['buldozer','Buldócer'],['motoniveladora','Motoniveladora'],['cargador','Cargador'],['vibrocompactador','Vibrocompactador'],['autohormigonera','Autohormigonera'],['camioneta','Camioneta'],['camion','Camión'],['carrotaller','Carro taller'],['suv','Camperos y SUV'],['automovil','Automóvil'],['tractocamion','Tractocamión'],['volqueta','Volqueta'],['camabaja','Camabaja'],['carrotanque','Carrotanque'],['tanque','Tanque'],['volco','Volco'],['generico','Otro equipo']];
const FL_ILUS_COL={camioneta:'#D0D7DF',camion:'#E8571F',carrotaller:'#E8571F',suv:'#C5CBD2',automovil:'#DDE2E8',tractocamion:'#D33A1C',volqueta:'#E8571F',camabaja:'#4B535C',carrotanque:'#D33A1C',tanque:'#D33A1C',volco:'#E8571F',generico:'#9AA3AD'};
// el tipo del libro (sin tildes ni espacios) → dibujo; el orden importa (CARROTANQUE antes que TANQUE, TRACTOCAMION y CAMIONETA antes que CAMION)
const FL_ILUS_TIPO=[['EXCAVAD','excavadora'],['RETRO','retrocargador'],['BULL','buldozer'],['BULDOC','buldozer'],['BULDOZ','buldozer'],['MOTONIVEL','motoniveladora'],['CARGADOR','cargador'],['PALACARG','cargador'],['VIBRO','vibrocompactador'],['COMPACTAD','vibrocompactador'],['RODILLO','vibrocompactador'],['HORMIGON','autohormigonera'],['MEZCLADORA','autohormigonera'],['MIXER','autohormigonera'],['CARROTALLER','carrotaller'],['CAMIONETA','camioneta'],['PICKUP','camioneta'],['TRACTOCAMION','tractocamion'],['TRACTOMULA','tractocamion'],['CABEZOTE','tractocamion'],['VOLQUETA','volqueta'],['CAMABAJA','camabaja'],['CARROTANQUE','carrotanque'],['TANQUE','tanque'],['VOLCO','volco'],['CAMION','camion'],['CAMPERO','suv'],['SUV','suv'],['AUTOMOVIL','automovil'],['SEDAN','automovil'],['HATCHBACK','automovil']];
// si el tipo no dice qué es, se mira el modelo (familias de Caterpillar, Komatsu, Volvo, Hyundai…)
const FL_ILUS_MODELO=[[/^D\d{1,2}[A-Z]{0,2}$/,'buldozer'],[/^1[2-6]0?[A-Z]$/,'motoniveladora'],[/^4[1-4]\d[A-F]?$/,'retrocargador'],[/^(3\d{2}[A-Z]{0,2}|PC\d.*|EC\d.*|DX\d.*|ZX\d.*|SK\d.*)$/,'excavadora'],[/^(CS|CP|CB|CC)\d+[A-Z]*$/,'vibrocompactador'],[/^(9\d{2}[A-Z]?|WA\d.*|HL\d.*)$/,'cargador']];
// los carros de uso personal se dibujan como camperos si el modelo lo es
const FL_SUV=/CRV|KONA|YUAN|TUCSON|SPORTAGE|RAV4|DUSTER|CAPTUR|CRETA|SANTAFE|SORENTO|SELTOS|EXPLORER|FORTUNER|PRADO|XTRAIL|QASHQAI|KICKS|TIGUAN|TERRITORY|ESCAPE|CAMPERO|WAGON|SUV|HRV|BRV|TRACKER/;
const FL_FOTO=/^foto:([a-f0-9]{16}\.jpg)$/;
const nombreIlus=id=>(FL_ILUS.find(x=>x[0]===id)||['','Otro equipo'])[1];
function flIlusAuto(e){
  const t=norm(e.tipo), mm=norm((e.marca||'')+(e.modelo||'')), mo=norm(e.modelo);
  for(const [k,v] of FL_ILUS_TIPO) if(t.indexOf(k)>=0) return v;
  if(/PERSONAL|PARTICULAR|VEHICULO|LIVIANO/.test(t)) return FL_SUV.test(mm)?'suv':'automovil';
  for(const [re,v] of FL_ILUS_MODELO) if(re.test(mo)) return v;
  return 'generico';
}
function flIlusId(e){
  const im=e.imagen||'';
  if(/^ilus:[a-z0-9_]+$/.test(im)&&FL_ILUS.some(x=>x[0]===im.slice(5))) return im.slice(5);
  return flIlusAuto(e);
}
function flImgIlus(id){ return '<svg viewBox="0 0 160 100" style="--c1:'+(FL_ILUS_COL[id]||'#F6B400')+'" aria-hidden="true" focusable="false"><use href="#ilus-'+id+'"/></svg>'; }

