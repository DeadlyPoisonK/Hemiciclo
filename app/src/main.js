import './style.css';
import { hemicycle } from './hemiciclo.js';

const DATA = `${import.meta.env.BASE_URL}data/`;
const API = 'https://opendata.camara.cl/camaradiputados/WServices';
const DIETA_BRUTA = 8200000; // referencia: "$8,2 millones brutos mensuales" (ver sección Sueldos)

/* ---------- estado ---------- */
const S = {
  meta: null, diputados: [], dip: new Map(), votaciones: [], vot: new Map(), proyectos: {},
  votos: null, sesiones: null, liveVotos: new Map(), liveNuevas: 0, liveEstado: 'pendiente',
};

const OPC = {
  1: { key: 'si', label: 'A favor', short: 'Sí', cls: 'si' },
  0: { key: 'no', label: 'En contra', short: 'No', cls: 'no' },
  2: { key: 'abs', label: 'Abstención', short: 'Abst.', cls: 'abs' },
  4: { key: 'nv', label: 'No votó', short: 'No votó', cls: 'nv' },
  3: { key: 'disp', label: 'Dispensado', short: 'Disp.', cls: 'nv' },
};
const ORDEN_OPC = [1, 2, 0, 3, 4];
const COLOR_OPC = { 1: 'var(--si)', 0: 'var(--no)', 2: 'var(--abs)', 4: 'var(--nv)', 3: 'var(--nv)' };

const PALETA = ['#1f3a68', '#b5442e', '#2f7d6d', '#7a4fa0', '#c58b1b', '#3c7bbf', '#9c2f5b', '#5d7a2b', '#d0662a', '#46608f', '#8b5e3c', '#1d8a99', '#a0436f', '#6f7f8c', '#4d4ca8', '#7b8c27', '#b23a3a', '#2a6f4f'];
const colorPartido = (p) => {
  let h = 0;
  for (const c of p) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return p === 'IND' ? '#8a8f99' : PALETA[h % PALETA.length];
};

/* ---------- utilidades ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const fmtPct = (x) => `${x.toLocaleString('es-CL', { maximumFractionDigits: 1 })}%`;
const fmtNum = (x) => x.toLocaleString('es-CL');
const fecha = (iso, opts = { day: 'numeric', month: 'long', year: 'numeric' }) => new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('es-CL', opts);
const hora = (iso) => iso.slice(11, 16); // hora de Chile tal como la publica la Cámara
const diaLargo = (iso) => {
  const s = new Date(iso.slice(0, 10) + 'T12:00:00').toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const edad = (nac) => {
  if (!nac) return null;
  const n = new Date(nac), h = new Date();
  let e = h.getFullYear() - n.getFullYear();
  if (h < new Date(h.getFullYear(), n.getMonth(), n.getDate())) e--;
  return e;
};
const iniciales = (d) => (d.nombre[0] || '') + (d.apellidos[0] || '');
const tratamiento = (d) => (d.sexo === 'F' ? 'Diputada' : 'Diputado');

/* ficha oficial de una resolución o acuerdo (importada de camara.cl) */
function fichaDe(v) {
  const m = v.desc.match(/(Resoluci|Acuerdo)\D*(\d+)\s*$/);
  if (!m || !S.fichas) return null;
  const f = S.fichas[m[1] === 'Acuerdo' ? 'acu' : 'res']?.[m[2]];
  return f ? { ...f, num: +m[2], esAcuerdo: m[1] === 'Acuerdo' } : null;
}
const materiaCorta = (t) => {
  const s = t.replace(/^La (H\. )?Cámara de Diputadas y Diputados (acuerda )?/i, '').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const nombreDoc = (v) => v.desc.replace(/^Proyecto de /, '');
function tituloLista(v) {
  const f = fichaDe(v);
  return f?.materia ? materiaCorta(f.materia) : tituloVot(v);
}
function tituloVot(v) {
  const p = v.boletin && S.proyectos[v.boletin];
  if (p?.nombre) return p.nombre;
  const d = v.desc.replace(/^\d+-/, '');
  return {
    Otros: 'Otra votación de Sala',
    'Acusacion Constitucional': 'Acusación constitucional',
    'Creacion Comision Investigadora': 'Creación de comisión investigadora',
    'Informe Comision Investigadora': 'Informe de comisión investigadora',
    'Cambio de Trámite': 'Cambio de trámite',
  }[d] || d;
}
const FORMA = { General: 'Votación en general', Particular: 'Votación en particular', 'Única': 'Votación única', Admisibilidad: 'Admisibilidad de una indicación' };
const TRAMITE = { 'Primer Trámite': 'primer trámite', 'Segundo Trámite': 'segundo trámite', 'Tercer Trámite': 'cambios del Senado', 'Comisión Mixta': 'comisión mixta', 'Observaciones P. De La R.': 'veto del Presidente' };
const claseVot = (v) => {
  if (v.tipo === 'Proyecto de Ley') return 'ley';
  if (/Resoluci/.test(v.tipo)) return 'res';
  if (/Acuerdo/.test(v.tipo)) return 'acu';
  return v.desc.replace(/^\d+-/, '');
};
function subVot(v) {
  const partes = [];
  const c = claseVot(v);
  if (c === 'ley') {
    if (v.forma) partes.push(FORMA[v.forma] || v.forma);
    if (v.tramite && TRAMITE[v.tramite]) partes.push(TRAMITE[v.tramite]);
    if (v.boletin) partes.push(`Boletín ${v.boletin}`);
  } else if (c === 'res' || c === 'acu') {
    if (fichaDe(v)) partes.push(nombreDoc(v));
    partes.push(c === 'res' ? 'Petición de la Cámara al Gobierno · no es ley' : 'Declaración de la Cámara · no es ley');
  }
  else if (EXPLICA[c]) partes.push(EXPLICA[c].corto);
  if (v.quorum && !/simple/i.test(v.quorum)) partes.push(/qu[oó]rum/i.test(v.quorum) ? v.quorum : `Quórum ${v.quorum}`);
  return partes.join(' · ');
}

/* ---------- explicaciones en palabras simples ---------- */
const EXPLICA = {
  res: { corto: 'Petición de la Cámara', que: 'Un <b>proyecto de resolución</b> es una petición o recomendación que la Cámara le hace al Presidente de la República o a un ministerio, por ejemplo que estudie una medida, envíe un proyecto de ley o atienda un problema de una zona. <b>No es una ley y no obliga a nadie</b>: si se aprueba, la Cámara envía la solicitud y el Gobierno decide qué hacer.' },
  acu: { corto: 'Declaración de la Cámara', que: 'Un <b>proyecto de acuerdo</b> es una declaración o solicitud de la Cámara sobre un tema. <b>No es una ley y no obliga a nadie</b>; expresa la opinión de la mayoría de la Sala.' },
  'Acusacion Constitucional': { corto: 'Acusación constitucional', que: 'En una <b>acusación constitucional</b> la Cámara decide si acusa a una autoridad (por ejemplo, un ministro o un juez) de haber infringido la Constitución o las leyes. Si se aprueba, la acusación pasa al Senado, que actúa como jurado y decide si la autoridad es culpable.' },
  'Creacion Comision Investigadora': { corto: 'Comisión investigadora', que: 'Aquí se vota si se crea una <b>comisión especial investigadora</b>: un grupo de diputados que revisa actos del Gobierno sobre un tema y puede citar a ministros y funcionarios. Se crea si la apoya al menos dos quintos de los diputados en ejercicio.' },
  'Informe Comision Investigadora': { corto: 'Conclusiones de una investigación', que: 'La Sala vota las <b>conclusiones y propuestas</b> a las que llegó una comisión especial investigadora al terminar su trabajo.' },
  'Cambio de Trámite': { corto: 'Cambio en cómo se tramita un proyecto', que: 'Es una votación de <b>procedimiento</b>: cambia cómo sigue un proyecto, por ejemplo a qué comisión se envía o cómo se discute. No se vota el contenido del proyecto.' },
  Otros: { corto: 'Votación de procedimiento', que: 'Es una votación de <b>procedimiento</b> de la Sala, por ejemplo autorizar a una comisión a sesionar al mismo tiempo que la Sala, extender un plazo o aplicar una regla del reglamento. No se vota una ley.' },
};
const EXPLICA_FORMA = {
  General: 'Se vota <b>la idea central</b> del proyecto, no cada detalle. Si se aprueba, el proyecto sigue adelante y después se revisan y votan sus artículos.',
  Particular: 'Se vota <b>una parte concreta</b> del proyecto (un artículo o un cambio), no el proyecto completo.',
  'Única': 'El proyecto, o la parte indicada, se vota <b>de una sola vez</b>, en general y en particular a la vez.',
  Admisibilidad: 'Alguien propuso un cambio (una <b>indicación</b>) y la mesa lo declaró fuera de reglas, por ejemplo porque no tiene relación con la idea del proyecto o es algo que solo puede proponer el Presidente. La Sala vota si ese cambio <b>se puede discutir</b>; no vota su contenido.',
};
const EXPLICA_TRAMITE = {
  'Primer Trámite': 'Está en su <b>primer trámite</b>: la Cámara es la primera en revisarlo. Después pasa al Senado.',
  'Segundo Trámite': 'Está en su <b>segundo trámite</b>: el Senado ya lo aprobó y ahora lo revisa la Cámara.',
  'Tercer Trámite': 'Está en su <b>tercer trámite</b>: el Senado le hizo cambios a lo que aprobó la Cámara y ahora la Cámara decide si los acepta. Si los rechaza, se forma una comisión mixta de diputados y senadores.',
  'Comisión Mixta': 'Diputados y senadores no estaban de acuerdo, así que una <b>comisión mixta</b> propuso un texto común. Aquí se vota esa propuesta.',
  'Observaciones P. De La R.': 'El Presidente de la República hizo <b>observaciones (veto)</b> al proyecto ya despachado. Aquí se vota si se aceptan sus cambios.',
};
function quienPresento(p) {
  if (!p) return '';
  if (/mensaje/i.test(p.iniciativa)) return `Lo presentó el <b>Presidente de la República</b> (mensaje)${p.ministerios?.length ? `, a través del ${esc(p.ministerios.join(' y del '))}` : ''}.`;
  if (/moci/i.test(p.iniciativa)) {
    const n = p.nAutores || p.autores?.length || 0;
    const quien = /senado/i.test(p.origen || '') ? (n === 1 ? 'un senador o senadora' : `${n} senadores`) : (n === 1 ? 'un diputado o diputada' : `${n} parlamentarios`);
    return `Lo presentaron ${n ? quien : 'parlamentarios'} (moción)${p.ingreso ? `, el ${fecha(p.ingreso)}` : ''}.`;
  }
  return '';
}
function cajaExplica(v) {
  const c = claseVot(v);
  const p = v.boletin && S.proyectos[v.boletin];
  if (c === 'ley') {
    const items = [];
    if (v.forma && EXPLICA_FORMA[v.forma]) items.push(EXPLICA_FORMA[v.forma]);
    if (v.tramite && EXPLICA_TRAMITE[v.tramite]) items.push(EXPLICA_TRAMITE[v.tramite]);
    const quien = quienPresento(p);
    if (quien) items.push(quien);
    return `<div class="card pad explica">
      <h2 class="h2s">De qué se trata</h2>
      ${p?.materias?.length ? `<p class="ex-name">Tema: <b>${esc(p.materias.map((m) => m.charAt(0) + m.slice(1).toLowerCase()).join(', '))}</b>.</p>` : ''}
      ${v.art ? `<div class="ex-art"><span class="ex-k">Qué se votó exactamente</span><p>${esc(v.art)}</p></div>` : ''}
      ${items.length ? `<ul class="ex-list">${items.map((t) => `<li>${t}</li>`).join('')}</ul>` : ''}
    </div>`;
  }
  const e = EXPLICA[c];
  if (!e) return '';
  const f = (c === 'res' || c === 'acu') && fichaDe(v);
  if (f) {
    const tipoTxt = f.esAcuerdo ? 'acuerdo' : 'resolución';
    const autor = (a) => (S.dip.has(a.id) ? `<a href="#/diputado/${a.id}">${esc(S.dip.get(a.id).corto)}</a>` : esc(a.nombre));
    const docs = (arr) => arr.map((d) => `<li><b>${esc(d.quien)}</b>${d.fecha ? ` · ${fecha(d.fecha)}` : ''}${d.doc ? ` · <a href="${esc(d.doc)}" target="_blank" rel="noopener">ver documento ↗</a>` : ''}</li>`).join('');
    const ficha = `https://www.camara.cl/${f.esAcuerdo ? 'fiscalizacion/acuerdos/acuerdo' : 'legislacion/resoluciones/resolucion'}_documentos.aspx?prmId=${f.prmId}`;
    const original = `https://www.camara.cl/verDoc.aspx?prmId=${f.prmId}&prmTipo=${f.esAcuerdo ? 'ACUERDO' : 'RESOLUCION'}`;
    return `<div class="card pad explica">
      <h2 class="h2s">De qué se trata</h2>
      <div class="ex-art"><span class="ex-k">Texto oficial · ${esc(nombreDoc(v))}</span><p class="ex-materia">${esc(f.materia)}</p></div>
      <dl class="ex-dl">
        ${f.autores.length ? `<div><dt>La presentaron</dt><dd>${f.autores.map(autor).join(', ')}</dd></div>` : ''}
        ${f.fecha ? `<div><dt>Presentada</dt><dd>${fecha(f.fecha)}${f.sesion ? `, sesión ${f.sesion}` : ''}</dd></div>` : ''}
        ${f.estado ? `<div><dt>Estado</dt><dd>${esc(f.estado)}${f.resuelto ? ` el ${fecha(f.resuelto)}` : ''}</dd></div>` : ''}
      </dl>
      ${f.enviados.length ? `<div class="ex-sec"><span class="ex-k">La Cámara la envió a</span><ul class="ex-docs">${docs(f.enviados)}</ul></div>` : ''}
      ${/aprob/i.test(f.estado) ? `<div class="ex-sec"><span class="ex-k">Respuestas recibidas</span>${f.respuestas.length ? `<ul class="ex-docs">${docs(f.respuestas)}</ul>` : `<p class="muted">Todavía no hay respuestas registradas.</p>`}</div>` : ''}
      <p class="ex-links"><a href="${original}" target="_blank" rel="noopener">Documento original ↗</a><a href="${ficha}" target="_blank" rel="noopener">Ficha en camara.cl ↗</a></p>
      <details class="ex-what"><summary>¿Qué es un proyecto de ${tipoTxt}?</summary><p>${e.que}</p></details>
    </div>`;
  }
  const busca = c === 'res' || c === 'acu'
    ? `<p class="ex-note">Todavía no tenemos el texto oficial de este ${c === 'res' ? 'proyecto de resolución' : 'proyecto de acuerdo'}: se agrega la próxima vez que se actualicen los datos. Mientras tanto puedes buscarlo en la <a href="https://www.camara.cl/${c === 'res' ? 'legislacion/resoluciones/proyectos_resolucion' : 'fiscalizacion/acuerdos/proyectos_acuerdo'}.aspx" target="_blank" rel="noopener">lista de la Cámara ↗</a>.</p>`
    : `<p class="ex-note">Los datos abiertos de la Cámara no indican sobre qué tema fue esta votación.</p>`;
  return `<div class="card pad explica"><h2 class="h2s">Qué significa esta votación</h2><p>${e.que}</p>${busca}</div>`;
}
const badgeRes = (r) => `<span class="badge ${norm(r).startsWith('aprob') ? 'ok' : 'bad'}">${esc(r)}</span>`;
function barra(v) {
  const t = v.si + v.no + v.abs || 1;
  return `<div class="tally" role="img" aria-label="${v.si} a favor, ${v.no} en contra, ${v.abs} abstenciones">
    <span class="t-si" style="width:${(v.si / t) * 100}%"></span><span class="t-abs" style="width:${(v.abs / t) * 100}%"></span><span class="t-no" style="width:${(v.no / t) * 100}%"></span>
  </div>`;
}
const cifras = (v) => `<span class="n si">${v.si}</span><span class="n abs">${v.abs}</span><span class="n no">${v.no}</span>`;

function avatar(d, size = '') {
  return `<span class="av ${size}" style="--pc:${colorPartido(d.partido)}" aria-hidden="true">${esc(iniciales(d))}</span>`;
}

async function getJSON(f) {
  const r = await fetch(DATA + f);
  if (!r.ok) throw new Error(f);
  return r.json();
}
const loadVotos = () => (S.votos ||= getJSON('votos.json'));
const loadSesiones = () => (S.sesiones ||= getJSON('sesiones.json'));

/* ---------- datos en vivo (la Cámara permite consultas desde el navegador) ---------- */
const xmlDoc = async (path) => {
  const r = await fetch(`${API}/${path}`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(r.status);
  return new DOMParser().parseFromString(await r.text(), 'text/xml');
};
const tx = (el, tag) => el.getElementsByTagName(tag)[0]?.textContent?.trim() ?? '';

async function actualizarEnVivo() {
  try {
    const max = S.votaciones[0]?.id ?? 0;
    const doc = await xmlDoc(`WSLegislativo.asmx/retornarVotacionesXAnno?prmAnno=${new Date().getFullYear()}`);
    const nuevas = [];
    for (const el of doc.getElementsByTagName('Votacion')) {
      const id = Number(tx(el, 'Id'));
      if (id <= max || S.vot.has(id)) continue;
      const desc = tx(el, 'Descripcion');
      const bol = desc.match(/Bolet[ií]n\s*N[°º]?\s*([\d]+-[\d]+)/i);
      nuevas.push({ id, desc, fecha: tx(el, 'Fecha'), si: +tx(el, 'TotalSi'), no: +tx(el, 'TotalNo'), abs: +tx(el, 'TotalAbstencion'), disp: +tx(el, 'TotalDispensado'), quorum: tx(el, 'Quorum'), resultado: tx(el, 'Resultado'), tipo: tx(el, 'Tipo'), boletin: bol ? bol[1] : null, vivo: true });
    }
    nuevas.sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id);
    for (const v of nuevas) S.vot.set(v.id, v);
    S.votaciones = [...nuevas, ...S.votaciones];
    S.liveNuevas = nuevas.length;
    S.liveEstado = 'ok';
    await Promise.all([...new Set(nuevas.map((v) => v.boletin).filter((b) => b && !S.proyectos[b]))].slice(0, 20).map(cargarProyectoVivo));
    if (nuevas.length && ['inicio', 'votaciones'].includes(rutaActual().vista)) render();
    else pintarEstadoVivo();
  } catch {
    S.liveEstado = 'error';
    pintarEstadoVivo();
  }
}
async function cargarProyectoVivo(b) {
  try {
    const doc = await xmlDoc(`WSLegislativo.asmx/retornarProyectoLey?prmNumeroBoletin=${b}`);
    const nombre = tx(doc.documentElement, 'Nombre');
    if (nombre) S.proyectos[b] = { id: Number(tx(doc.documentElement, 'Id')) || null, nombre, autores: [] };
  } catch { /* sin nombre: se muestra el boletín */ }
}
async function votosDe(id) {
  const todos = await loadVotos();
  if (todos[id]) return todos[id];
  if (S.liveVotos.has(id)) return S.liveVotos.get(id);
  const doc = await xmlDoc(`WSLegislativo.asmx/retornarVotacionDetalle?prmVotacionId=${id}`);
  const res = {};
  for (const el of doc.getElementsByTagName('Voto')) {
    const cod = el.getElementsByTagName('OpcionVoto')[0]?.getAttribute('Valor');
    const did = Number(tx(el.getElementsByTagName('Diputado')[0], 'Id'));
    (res[cod] ||= []).push(did);
  }
  S.liveVotos.set(id, res);
  return res;
}
function pintarEstadoVivo() {
  const el = $('#vivo');
  if (!el) return;
  const gen = S.meta ? fecha(S.meta.generado, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '';
  el.className = `vivo ${S.liveEstado}`;
  el.innerHTML = S.liveEstado === 'ok'
    ? `<span class="dot"></span>Conectado a la Cámara${S.liveNuevas ? ` · ${S.liveNuevas} votaci${S.liveNuevas === 1 ? 'ón nueva' : 'ones nuevas'} desde el ${gen}` : ' · al día'}`
    : S.liveEstado === 'error'
      ? `<span class="dot"></span>Datos guardados al ${gen} (la Cámara no respondió ahora)`
      : `<span class="dot"></span>Buscando votaciones nuevas…`;
}

/* ---------- rutas ---------- */
function rutaActual() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  const [vista = 'inicio', id] = path.split('/');
  return { vista: vista || 'inicio', id, q: new URLSearchParams(qs || '') };
}
const setQuery = (base, params) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const s = q.toString();
  history.replaceState(null, '', `#/${base}${s ? '?' + s : ''}`);
};

const VISTAS = { inicio: vInicio, votaciones: vVotaciones, votacion: vVotacion, diputados: vDiputados, diputado: vDiputado, sueldos: vSueldos, datos: vDatos };

let renderToken = 0;
async function render() {
  const r = rutaActual();
  const fn = VISTAS[r.vista] || vNoEncontrado;
  const main = $('#contenido');
  const nav = { votacion: 'votaciones', diputado: 'diputados' }[r.vista] || r.vista;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === nav));
  const tok = ++renderToken;
  await fn(main, r, () => tok === renderToken);
}
let ultimaVista = '';
window.addEventListener('hashchange', () => {
  const v = rutaActual().vista + '/' + (rutaActual().id || '');
  render().then(() => {
    if (v !== ultimaVista) window.scrollTo(0, 0);
    ultimaVista = v;
  });
});

/* ---------- buscador global ---------- */
function buscador(placeholder = 'Busca a tu diputado o un proyecto de ley…') {
  return `<div class="search" role="search">
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
    <input type="search" id="gsearch" placeholder="${placeholder}" autocomplete="off" aria-label="Buscar" />
    <div class="sres" id="gres" hidden></div>
  </div>`;
}
function activarBuscador(root) {
  const inp = $('#gsearch', root), res = $('#gres', root);
  if (!inp) return;
  const run = () => {
    const q = norm(inp.value.trim());
    if (q.length < 2) { res.hidden = true; return; }
    const ds = S.diputados.filter((d) => norm(`${d.nombre} ${d.apellidos} ${d.partido}`).includes(q)).slice(0, 6);
    const vs = S.votaciones.filter((v) => norm(`${tituloVot(v)} ${fichaDe(v)?.materia || ""} ${v.boletin || ''}`).includes(q));
    const vistos = new Set();
    const vsu = vs.filter((v) => { const k = v.boletin || v.id; if (vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 5);
    res.innerHTML = (ds.length ? `<div class="sgroup">Diputados</div>` + ds.map((d) => `<a href="#/diputado/${d.id}" class="sitem">${avatar(d, 'sm')}<span><b>${esc(d.nombre.split(' ')[0])} ${esc(d.apellidos)}</b><small>${esc(S.meta.partidos[d.partido] || d.partido)}</small></span></a>`).join('') : '')
      + (vsu.length ? `<div class="sgroup">Votaciones</div>` + vsu.map((v) => `<a href="#/votacion/${v.id}" class="sitem"><span class="sicon">⚖</span><span><b>${esc(tituloLista(v))}</b><small>${fecha(v.fecha)} · ${esc(v.resultado)}</small></span></a>`).join('') : '')
      + (!ds.length && !vsu.length ? `<div class="sempty">Sin resultados para “${esc(inp.value)}”</div>` : '');
    res.hidden = false;
  };
  inp.addEventListener('input', run);
  inp.addEventListener('focus', run);
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const a = res.querySelector('a'); if (a) location.hash = a.getAttribute('href'); }
    if (e.key === 'Escape') { res.hidden = true; inp.blur(); }
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search')) res.hidden = true; });
}

/* ---------- filas de votación ---------- */
function filaVot(v, extra = '') {
  return `<a class="vrow" href="#/votacion/${v.id}">
    <span class="vtime">${hora(v.fecha)}</span>
    <span class="vmain">
      <span class="vtitle">${esc(tituloLista(v))}${v.vivo ? ' <span class="badge new">Nuevo</span>' : ''}</span>
      <span class="vsub">${esc(subVot(v))}</span>
    </span>
    <span class="vside">${extra}${badgeRes(v.resultado)}<span class="vnums">${cifras(v)}</span>${barra(v)}</span>
  </a>`;
}
function agrupadasPorDia(list, maxDias = Infinity) {
  const grupos = [];
  for (const v of list) {
    const d = v.fecha.slice(0, 10);
    if (!grupos.length || grupos[grupos.length - 1].dia !== d) {
      if (grupos.length >= maxDias) break;
      grupos.push({ dia: d, items: [] });
    }
    grupos[grupos.length - 1].items.push(v);
  }
  return grupos;
}

/* ---------- hemiciclo de una votación ---------- */
function asientosVotacion(det) {
  const items = [];
  for (const cod of ORDEN_OPC) {
    const ids = [...(det[cod] || [])].sort((a, b) => {
      const da = S.dip.get(a), db = S.dip.get(b);
      return (da?.partido || '').localeCompare(db?.partido || '') || (da?.apellidos || '').localeCompare(db?.apellidos || '');
    });
    for (const id of ids) {
      const d = S.dip.get(id);
      items.push({ id, color: COLOR_OPC[cod], label: `${d ? d.corto + ' (' + d.partido + ')' : 'Diputado ' + id}: ${OPC[cod]?.label || cod}`, href: `#/diputado/${id}` });
    }
  }
  return items;
}
function asientosPartido() {
  const ds = [...S.diputados].sort((a, b) => a.partido.localeCompare(b.partido) || a.apellidos.localeCompare(b.apellidos));
  return ds.map((d) => ({ id: d.id, color: colorPartido(d.partido), label: `${d.corto} (${d.partido})`, href: `#/diputado/${d.id}` }));
}

/* ================= VISTAS ================= */

async function vInicio(main, r, vigente) {
  const vs = S.votaciones;
  const ultima = vs[0];
  const dias = agrupadasPorDia(vs, 4);
  const ds = S.diputados;
  const asisProm = ds.reduce((a, d) => a + pct(d.st.asiste, d.st.ses), 0) / ds.length;
  const leyes = vs.filter((v) => v.tipo === 'Proyecto de Ley').length;
  main.innerHTML = `
    <section class="hero">
      <div class="wrap hero-in">
        <div class="hero-text">
          <p class="eyebrow">Cámara de Diputadas y Diputados de Chile</p>
          <h1>¿Quién votó qué?</h1>
          <p class="lead">Cada votación de la Sala, diputado por diputado. También su asistencia y lo que gana. Todo sale de los datos públicos oficiales de la Cámara.</p>
          ${buscador()}
          <div id="vivo" class="vivo"></div>
        </div>
        <a class="hero-card card" href="#/votacion/${ultima.id}" aria-label="Ver la última votación">
          <div class="hc-head"><span class="eyebrow">Última votación · ${fecha(ultima.fecha, { day: 'numeric', month: 'short' })}, ${hora(ultima.fecha)}</span>${badgeRes(ultima.resultado)}</div>
          <div id="hemi-ultima" class="hemi-wrap">${hemicycle(asientosPartido())}</div>
          <p class="hc-title">${esc(tituloLista(ultima))}</p>
          <div class="legend">
            <span><i class="si"></i>A favor <b>${ultima.si}</b></span>
            <span><i class="no"></i>En contra <b>${ultima.no}</b></span>
            <span><i class="abs"></i>Abstención <b>${ultima.abs}</b></span>
            <span><i class="nv"></i>No votó <b>${Math.max(0, ds.length - ultima.si - ultima.no - ultima.abs)}</b></span>
          </div>
        </a>
      </div>
    </section>

    <section class="wrap stats">
      <a class="stat" href="#/diputados"><b>${ds.length}</b><span>diputadas y diputados en ejercicio</span></a>
      <a class="stat" href="#/votaciones"><b>${fmtNum(vs.length)}</b><span>votaciones en Sala desde el ${fecha(S.meta.periodoInicio, { day: 'numeric', month: 'long' })}</span></a>
      <a class="stat" href="#/votaciones?tipo=ley"><b>${fmtNum(leyes)}</b><span>de ellas, sobre proyectos de ley</span></a>
      <a class="stat" href="#/diputados?orden=asis"><b>${fmtPct(Math.round(asisProm * 10) / 10)}</b><span>asistencia promedio a sesiones de Sala</span></a>
    </section>

    <section class="wrap block">
      <div class="block-head"><h2>Votado día a día</h2><a href="#/votaciones" class="more">📅 Ver en el calendario →</a></div>
      ${dias.map((g) => `<div class="day"><h3 class="dayh"><a href="#/votaciones?dia=${g.dia}">${diaLargo(g.dia)}</a> <span>${g.items.length} votaci${g.items.length === 1 ? 'ón' : 'ones'}</span></h3><div class="vlist card">${g.items.slice(0, 8).map((v) => filaVot(v)).join('')}${g.items.length > 8 ? `<a class="vmore" href="#/votaciones?dia=${g.dia}">Ver las ${g.items.length} votaciones de este día →</a>` : ''}</div></div>`).join('')}
    </section>

    <section class="wrap block three">
      <a class="feature card" href="#/diputados"><span class="fi">👤</span><h3>Ficha de cada diputado</h3><p>Cómo votó en cada proyecto, cuántas veces faltó y por qué, y cuánto vota junto a su partido.</p></a>
      <a class="feature card" href="#/sueldos"><span class="fi">$</span><h3>Cuánto ganan</h3><p>La dieta parlamentaria es la misma para todos. Aquí está el monto y qué más reciben aparte.</p></a>
      <a class="feature card" href="#/datos"><span class="fi">✓</span><h3>De dónde salen los datos</h3><p>De los datos abiertos de la Cámara. Te explicamos qué cubren, qué falta y cómo se calcula cada número.</p></a>
    </section>`;
  activarBuscador(main);
  pintarEstadoVivo();
  try {
    const det = await votosDe(ultima.id);
    if (vigente() && $('#hemi-ultima')) $('#hemi-ultima').innerHTML = hemicycle(asientosVotacion(det), { center: ultima.si, sub: 'a favor' });
  } catch { /* queda el dibujo por partido */ }
}

/* ---------- calendario ---------- */
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function conteoPorDia(list) {
  const m = new Map();
  for (const v of list) {
    const d = v.fecha.slice(0, 10);
    const c = m.get(d) || { n: 0, ley: 0 };
    c.n++;
    if (v.tipo === 'Proyecto de Ley') c.ley++;
    m.set(d, c);
  }
  return m;
}
function calendario(mes, dia, cuenta, min, max) {
  const [y, mo] = mes.split('-').map(Number);
  const primero = new Date(y, mo - 1, 1);
  const offset = (primero.getDay() + 6) % 7; // lunes primero
  const dias = new Date(y, mo, 0).getDate();
  const hoy = new Date().toISOString().slice(0, 10);
  let maxN = 1;
  for (const [d, c] of cuenta) if (d.startsWith(mes)) maxN = Math.max(maxN, c.n);
  const celdas = [];
  for (let i = 0; i < offset; i++) celdas.push('<span class="cd empty"></span>');
  for (let d = 1; d <= dias; d++) {
    const iso = `${mes}-${String(d).padStart(2, '0')}`;
    const c = cuenta.get(iso);
    const cls = ['cd', c ? 'has' : '', iso === dia ? 'sel' : '', iso === hoy ? 'today' : ''].filter(Boolean).join(' ');
    celdas.push(c
      ? `<button class="${cls}" data-dia="${iso}" style="--lvl:${(0.25 + 0.75 * c.n / maxN).toFixed(2)}" aria-label="${d} de ${MESES[mo - 1]}: ${c.n} votaci${c.n === 1 ? 'ón' : 'ones'}" aria-pressed="${iso === dia}"><span class="cdn">${d}</span><span class="cdc">${c.n}</span></button>`
      : `<span class="${cls}" aria-hidden="true"><span class="cdn">${d}</span></span>`);
  }
  const prev = mes > min, next = mes < max;
  const totalMes = [...cuenta].filter(([d]) => d.startsWith(mes)).reduce((a, [, c]) => a + c.n, 0);
  const diasMes = [...cuenta.keys()].filter((d) => d.startsWith(mes)).length;
  return `<div class="cal card">
    <div class="cal-head">
      <button class="cal-nav" data-mes="-1" ${prev ? '' : 'disabled'} aria-label="Mes anterior">‹</button>
      <div class="cal-title"><b>${MESES[mo - 1].charAt(0).toUpperCase() + MESES[mo - 1].slice(1)} ${y}</b><small>${totalMes ? `${fmtNum(totalMes)} votaciones en ${diasMes} día${diasMes === 1 ? '' : 's'}` : 'Sin votaciones'}</small></div>
      <button class="cal-nav" data-mes="1" ${next ? '' : 'disabled'} aria-label="Mes siguiente">›</button>
    </div>
    <div class="cal-grid" role="grid">
      ${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((x) => `<span class="cw">${x}</span>`).join('')}
      ${celdas.join('')}
    </div>
    <p class="cal-help">Los días marcados tuvieron votaciones en Sala; más oscuro, más votaciones. Toca uno para verlas.</p>
  </div>`;
}
const sumaMes = (mes, k) => {
  const [y, m] = mes.split('-').map(Number);
  const d = new Date(y, m - 1 + k, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

async function vVotaciones(main, r) {
  const st = { q: r.q.get('q') || '', res: r.q.get('res') || '', tipo: r.q.get('tipo') || '', dia: r.q.get('dia') || '', n: 60 };
  const minMes = S.meta.periodoInicio.slice(0, 7);
  const maxMes = (S.votaciones[0]?.fecha || S.meta.periodoInicio).slice(0, 7);
  st.mes = (st.dia || maxMes).slice(0, 7);
  main.innerHTML = `
    <section class="wrap page-head">
      <h1>Votaciones en Sala</h1>
      <p class="lead">Todas las votaciones del periodo legislativo que empezó el ${fecha(S.meta.periodoInicio)}. Elige un día en el calendario o busca un tema, y toca una votación para ver quién votó qué.</p>
      <div class="filters">
        <label class="f-q"><span class="sr">Buscar</span><input type="search" id="fq" placeholder="Busca por tema o número de boletín" value="${esc(st.q)}" /></label>
        <label><span class="sr">Resultado</span><select id="fres"><option value="">Todos los resultados</option><option value="aprob">Aprobadas</option><option value="rech">Rechazadas</option></select></label>
        <label><span class="sr">Tipo</span><select id="ftipo"><option value="">Todos los tipos</option><option value="ley">Proyectos de ley</option><option value="res">Resoluciones y acuerdos</option><option value="otros">Otras (acusaciones, comisiones…)</option></select></label>
      </div>
    </section>
    <section class="wrap vcal-layout">
      <aside class="vcal-side" id="vcal"></aside>
      <div class="vcal-main">
        <div class="vday-head" id="vdayhead"></div>
        <div id="vlist"></div>
      </div>
    </section>`;
  $('#fres').value = st.res; $('#ftipo').value = st.tipo;
  const filtra = (conDia) => {
    const q = norm(st.q);
    return S.votaciones.filter((v) => {
      if (conDia && st.dia && !v.fecha.startsWith(st.dia)) return false;
      if (st.res && !norm(v.resultado).startsWith(st.res)) return false;
      if (st.tipo === 'ley' && v.tipo !== 'Proyecto de Ley') return false;
      if (st.tipo === 'res' && !/Resoluci|Acuerdo/.test(v.tipo)) return false;
      if (st.tipo === 'otros' && v.tipo !== 'Otros') return false;
      if (q && !norm(`${tituloVot(v)} ${v.desc} ${v.boletin || ''} ${v.art || ''} ${fichaDe(v)?.materia || ''}`).includes(q)) return false;
      return true;
    });
  };
  const pintaCal = () => {
    $('#vcal').innerHTML = calendario(st.mes, st.dia, conteoPorDia(filtra(false)), minMes, maxMes);
    $('#vcal').querySelectorAll('[data-dia]').forEach((b) => b.addEventListener('click', () => {
      st.dia = st.dia === b.dataset.dia ? '' : b.dataset.dia;
      st.n = 60;
      pintaCal(); pinta();
      if (st.dia && window.innerWidth <= 900) $('#vdayhead').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    $('#vcal').querySelectorAll('[data-mes]').forEach((b) => b.addEventListener('click', () => { st.mes = sumaMes(st.mes, Number(b.dataset.mes)); pintaCal(); }));
  };
  const pinta = () => {
    const list = filtra(true);
    const n = `${fmtNum(list.length)} votaci${list.length === 1 ? 'ón' : 'ones'}`;
    if (st.dia) {
      const ley = list.filter((v) => v.tipo === 'Proyecto de Ley');
      const aprob = list.filter((v) => norm(v.resultado).startsWith('aprob')).length;
      const proys = new Set(ley.map((v) => v.boletin)).size;
      $('#vdayhead').innerHTML = `<div class="dsel">
        <div><p class="eyebrow">Día elegido</p><h2>${diaLargo(st.dia)}</h2>
        <p class="muted">${list.length ? `${n}: ${aprob} aprobada${aprob === 1 ? '' : 's'} y ${list.length - aprob} rechazada${list.length - aprob === 1 ? '' : 's'}${proys ? ` · ${proys} proyecto${proys === 1 ? '' : 's'} de ley` : ''}.` : 'Ese día no hubo votaciones con estos filtros.'}</p></div>
        <button class="chip" id="fdia">Ver todos los días ✕</button></div>`;
      $('#fdia').addEventListener('click', () => { st.dia = ''; st.n = 60; pintaCal(); pinta(); });
    } else {
      $('#vdayhead').innerHTML = `<p class="count">${n}, de la más reciente a la más antigua</p>`;
    }
    const vis = list.slice(0, st.n);
    $('#vlist').innerHTML = (vis.length ? agrupadasPorDia(vis).map((g) => `<div class="day">${st.dia ? '' : `<h3 class="dayh">${diaLargo(g.dia)}</h3>`}<div class="vlist card">${g.items.map((v) => filaVot(v)).join('')}</div></div>`).join('') : `<p class="empty card">No hay votaciones con esos filtros.</p>`)
      + (list.length > st.n ? `<button class="btn ghost wide" id="vmas">Mostrar más (${fmtNum(list.length - st.n)} restantes)</button>` : '');
    $('#vmas')?.addEventListener('click', () => { st.n += 60; pinta(); });
    setQuery('votaciones', { q: st.q, res: st.res, tipo: st.tipo, dia: st.dia });
  };
  const refiltra = () => { st.n = 60; pintaCal(); pinta(); };
  let t;
  $('#fq').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; refiltra(); }, 150); });
  $('#fres').addEventListener('change', (e) => { st.res = e.target.value; refiltra(); });
  $('#ftipo').addEventListener('change', (e) => { st.tipo = e.target.value; refiltra(); });
  pintaCal();
  pinta();
}

async function vVotacion(main, r, vigente) {
  const v = S.vot.get(Number(r.id));
  if (!v) return vNoEncontrado(main);
  const p = v.boletin && S.proyectos[v.boletin];
  const linkCamara = p?.id ? `https://www.camara.cl/legislacion/ProyectosDeLey/tramitacion.aspx?prmID=${p.id}&prmBOLETIN=${v.boletin}` : null;
  const otras = v.boletin ? S.votaciones.filter((x) => x.boletin === v.boletin && x.id !== v.id) : [];
  main.innerHTML = `
    <section class="wrap page-head">
      <p class="crumbs"><a href="#/votaciones">Votaciones</a> › ${fecha(v.fecha)}</p>
      <div class="vh">
        <div>
          <p class="eyebrow">${esc(subVot(v))}</p>
          <h1 class="vh-title">${esc(tituloVot(v))}</h1>
          <p class="muted">${diaLargo(v.fecha)}, ${hora(v.fecha)}${p?.iniciativa ? ` · ${esc(p.iniciativa)}${p.ingreso ? ' ingresada el ' + fecha(p.ingreso) : ''}` : ''}</p>
        </div>
        <div class="vh-res">${badgeRes(v.resultado)}</div>
      </div>
    </section>
    <section class="wrap block-sm">${cajaExplica(v)}</section>
    <section class="wrap vgrid">
      <div class="card pad">
        <div id="vhemi" class="hemi-wrap big">${hemicycle(asientosPartido().map((x) => ({ ...x, color: '#d9d6cf' })))}</div>
        <div class="legend center">
          <span><i class="si"></i>A favor <b>${v.si}</b></span>
          <span><i class="abs"></i>Abstención <b>${v.abs}</b></span>
          <span><i class="no"></i>En contra <b>${v.no}</b></span>
          <span><i class="nv"></i>No votó <b id="nvc">…</b></span>
        </div>
        <p class="hint">Cada punto es un diputado. Tócalo para ver su ficha.</p>
      </div>
      <div class="card pad" id="vpart"><h2 class="h2s">Por partido</h2><p class="muted">Cargando votos…</p></div>
    </section>
    <section class="wrap block" id="vnames"></section>
    <section class="wrap block">
      ${linkCamara ? `<a class="btn" href="${linkCamara}" target="_blank" rel="noopener">Ver la tramitación en camara.cl ↗</a>` : ''}
      ${otras.length ? `<h2 class="h2s" style="margin-top:28px">Otras votaciones de este proyecto</h2><div class="vlist card">${otras.slice(0, 12).map((x) => filaVot(x)).join('')}</div>` : ''}
    </section>`;
  let det;
  try { det = await votosDe(v.id); } catch {
    if (vigente()) $('#vpart').innerHTML = `<p class="muted">No se pudo cargar el detalle de esta votación. Prueba de nuevo en un momento.</p>`;
    return;
  }
  if (!vigente()) return;
  $('#vhemi').innerHTML = hemicycle(asientosVotacion(det), { center: v.si, sub: 'a favor' });
  $('#nvc').textContent = (det[4] || []).length + (det[3] || []).length;
  // por partido
  const porP = {};
  for (const [cod, ids] of Object.entries(det)) for (const id of ids) {
    const pp = S.dip.get(id)?.partido || '?';
    (porP[pp] ||= { 1: 0, 0: 0, 2: 0, 4: 0, 3: 0, n: 0 })[cod]++;
    porP[pp].n++;
  }
  const filas = Object.entries(porP).sort((a, b) => b[1].n - a[1].n);
  $('#vpart').innerHTML = `<h2 class="h2s">Por partido</h2>
    <table class="ptable"><thead><tr><th>Partido</th><th class="si">Sí</th><th class="no">No</th><th class="abs">Abst.</th><th class="nv">No votó</th></tr></thead><tbody>
    ${filas.map(([pp, c]) => `<tr><td><span class="pdot" style="--pc:${colorPartido(pp)}"></span><a href="#/diputados?partido=${encodeURIComponent(pp)}" title="${esc(S.meta.partidos[pp] || pp)}">${esc(pp)}</a></td><td>${c[1] || ''}</td><td>${c[0] || ''}</td><td>${c[2] || ''}</td><td>${c[4] + c[3] || ''}</td></tr>`).join('')}
    </tbody></table>`;
  // nombres
  const tabs = ORDEN_OPC.filter((c) => det[c]?.length);
  let activo = tabs[0];
  const pintaNombres = () => {
    const ids = [...(det[activo] || [])].map((id) => S.dip.get(id) || { id, nombre: 'Diputado', apellidos: String(id), partido: '?', corto: String(id) })
      .sort((a, b) => a.apellidos.localeCompare(b.apellidos, 'es'));
    $('#vnames').innerHTML = `<h2>Quién votó qué</h2>
      <div class="tabs" role="tablist">${tabs.map((c) => `<button role="tab" class="tab ${OPC[c].cls} ${c === activo ? 'on' : ''}" data-c="${c}" aria-selected="${c === activo}">${OPC[c].label} <b>${det[c].length}</b></button>`).join('')}</div>
      <div class="names">${ids.map((d) => `<a class="name" href="#/diputado/${d.id}">${avatar(d, 'sm')}<span>${esc(d.nombre.split(' ')[0])} ${esc(d.apellidos)}<small>${esc(d.partido)}</small></span></a>`).join('')}</div>`;
    $('#vnames').querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => { activo = Number(b.dataset.c); pintaNombres(); }));
  };
  pintaNombres();
}

function vDiputados(main, r) {
  const st = { q: r.q.get('q') || '', partido: r.q.get('partido') || '', orden: r.q.get('orden') || 'nombre' };
  const partidos = Object.entries(S.diputados.reduce((a, d) => ((a[d.partido] = (a[d.partido] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1]);
  main.innerHTML = `
    <section class="wrap page-head">
      <h1>Diputadas y diputados</h1>
      <p class="lead">Los ${S.diputados.length} integrantes de la Cámara en ejercicio. Toca a cualquiera para ver cómo ha votado, su asistencia y su dieta.</p>
      <div class="filters">
        <label class="f-q"><span class="sr">Buscar</span><input type="search" id="dq" placeholder="Busca por nombre" value="${esc(st.q)}" /></label>
        <label><span class="sr">Partido</span><select id="dp"><option value="">Todos los partidos</option>${partidos.map(([p, n]) => `<option value="${esc(p)}">${esc(S.meta.partidos[p] || p)} (${n})</option>`).join('')}</select></label>
        <label><span class="sr">Ordenar</span><select id="do"><option value="nombre">Ordenar por apellido</option><option value="asis">Menor asistencia primero</option><option value="asis-desc">Mayor asistencia primero</option><option value="part">Menos votos emitidos primero</option><option value="banc">Menos votos con su partido primero</option></select></label>
      </div>
      <p class="count" id="dcount"></p>
    </section>
    <section class="wrap"><div class="dgrid" id="dgrid"></div>
    <p class="note">La asistencia es a sesiones de Sala desde el ${fecha(S.meta.periodoInicio)}. Una falta puede tener justificación oficial (licencia médica, misión oficial, permiso). Revisa la ficha antes de sacar conclusiones.</p></section>`;
  $('#dp').value = st.partido; $('#do').value = st.orden;
  const pinta = () => {
    const q = norm(st.q);
    let list = S.diputados.filter((d) => (!st.partido || d.partido === st.partido) && (!q || norm(`${d.nombre} ${d.apellidos}`).includes(q)));
    const asis = (d) => d.st.asiste / (d.st.ses || 1);
    const part = (d) => d.st.emitidos / (d.st.total || 1);
    const banc = (d) => (d.st.bancadaN ? d.st.bancada / d.st.bancadaN : 2);
    const cmp = { nombre: (a, b) => a.apellidos.localeCompare(b.apellidos, 'es'), asis: (a, b) => asis(a) - asis(b), 'asis-desc': (a, b) => asis(b) - asis(a), part: (a, b) => part(a) - part(b), banc: (a, b) => banc(a) - banc(b) }[st.orden];
    list = [...list].sort(cmp);
    $('#dcount').textContent = `${list.length} ${list.length === 1 ? 'persona' : 'personas'}`;
    $('#dgrid').innerHTML = list.map((d) => {
      const a = pct(d.st.asiste, d.st.ses);
      const extra = st.orden === 'part' ? `${fmtPct(pct(d.st.emitidos, d.st.total))} votos emitidos` : st.orden === 'banc' ? (d.st.bancadaN ? `${fmtPct(pct(d.st.bancada, d.st.bancadaN))} con su partido` : 'Sin partido de referencia') : `${fmtPct(a)} asistencia`;
      const val = st.orden === 'part' ? pct(d.st.emitidos, d.st.total) : st.orden === 'banc' ? pct(d.st.bancada, d.st.bancadaN) : a;
      return `<a class="dcard card" href="#/diputado/${d.id}">
        ${avatar(d)}
        <span class="dinfo"><b>${esc(d.nombre.split(' ')[0])} ${esc(d.apellidos)}</b><small><span class="pdot" style="--pc:${colorPartido(d.partido)}"></span>${esc(S.meta.partidos[d.partido] || d.partido)}</small>
        <span class="mini"><span style="width:${val}%"></span></span><small class="muted">${extra}</small></span>
      </a>`;
    }).join('') || `<p class="empty card">Nadie coincide con esa búsqueda.</p>`;
    setQuery('diputados', { q: st.q, partido: st.partido, orden: st.orden === 'nombre' ? '' : st.orden });
  };
  $('#dq').addEventListener('input', (e) => { st.q = e.target.value; pinta(); });
  $('#dp').addEventListener('change', (e) => { st.partido = e.target.value; pinta(); });
  $('#do').addEventListener('change', (e) => { st.orden = e.target.value; pinta(); });
  pinta();
}

async function vDiputado(main, r, vigente) {
  const d = S.dip.get(Number(r.id));
  if (!d) return vNoEncontrado(main);
  const s = d.st;
  const asis = pct(s.asiste, s.ses);
  const e = edad(d.nacimiento);
  const total = s.total || 1;
  const firmados = Object.entries(S.proyectos).filter(([, p]) => p.autores?.includes(d.id));
  main.innerHTML = `
    <section class="wrap page-head">
      <p class="crumbs"><a href="#/diputados">Diputados</a> › ${esc(d.corto)}</p>
      <div class="phead">
        ${avatar(d, 'xl')}
        <div>
          <p class="eyebrow">${tratamiento(d)}</p>
          <h1>${esc(d.nombre)} ${esc(d.apellidos)}</h1>
          <p class="muted"><span class="pdot" style="--pc:${colorPartido(d.partido)}"></span><a href="#/diputados?partido=${encodeURIComponent(d.partido)}">${esc(S.meta.partidos[d.partido] || d.partido)}</a>${e ? ` · ${e} años` : ''}${d.periodos > 1 ? ` · ${d.periodos} periodos con militancia registrada` : ''}</p>
        </div>
      </div>
    </section>
    <section class="wrap kpis">
      <div class="kpi card"><span class="kl">Asistencia a Sala</span><b>${fmtPct(asis)}</b><span class="mini"><span style="width:${asis}%"></span></span><small>Fue a ${s.asiste} de ${s.ses} sesiones. Faltó a ${s.justif + s.falta}: ${s.justif} con justificación oficial y ${s.falta} sin justificación.</small></div>
      <div class="kpi card"><span class="kl">Votos emitidos</span><b>${fmtPct(pct(s.emitidos, s.total))}</b><span class="mini"><span style="width:${pct(s.emitidos, s.total)}%"></span></span><small>Votó en ${fmtNum(s.emitidos)} de ${fmtNum(s.total)} votaciones (a favor, en contra o abstención).</small></div>
      <div class="kpi card"><span class="kl">Vota con su partido</span><b>${s.bancadaN ? fmtPct(pct(s.bancada, s.bancadaN)) : '—'}</b><span class="mini"><span style="width:${pct(s.bancada, s.bancadaN)}%"></span></span><small>${s.bancadaN ? `Votó igual que la mayoría de su partido en ${fmtNum(s.bancada)} de ${fmtNum(s.bancadaN)} votaciones.` : 'No aplica: es independiente o su partido tiene menos de 3 integrantes.'}</small></div>
      <a class="kpi card" href="#/sueldos"><span class="kl">Dieta mensual</span><b>$${(DIETA_BRUTA / 1e6).toLocaleString('es-CL')} M</b><small>Bruta, igual para todos los parlamentarios. Las asignaciones (asesores, oficina) van aparte. Ver detalle →</small></a>
    </section>
    <section class="wrap block">
      <h2>Cómo votó</h2>
      <div class="vsplit" role="img" aria-label="Reparto de sus votos">
        ${ORDEN_OPC.filter((c) => s.v[c]).map((c) => `<span class="${OPC[c].cls}" style="width:${(s.v[c] / total) * 100}%"></span>`).join('')}
      </div>
      <div class="legend">${ORDEN_OPC.filter((c) => s.v[c]).map((c) => `<span><i class="${OPC[c].cls}"></i>${OPC[c].label} <b>${fmtNum(s.v[c])}</b></span>`).join('')}</div>
      <div class="filters mt">
        <label class="f-q"><span class="sr">Buscar</span><input type="search" id="pq" placeholder="Busca un tema en sus votaciones" /></label>
        <div class="chips" id="pchips">
          <button class="chip on" data-c="">Todas</button>
          ${[1, 0, 2, 4].map((c) => `<button class="chip ${OPC[c].cls}" data-c="${c}">${OPC[c].label}</button>`).join('')}
        </div>
      </div>
      <div id="pvotos"><p class="muted">Cargando sus votos…</p></div>
    </section>
    <section class="wrap block two">
      <div><h2>Inasistencias a Sala</h2><div id="pfaltas" class="card"><p class="muted pad">Cargando…</p></div></div>
      <div><h2>Proyectos votados que firmó</h2><div class="card">${firmados.length ? `<ul class="plist">${firmados.map(([b, p]) => { const v = S.votaciones.find((x) => x.boletin === b); return `<li><a href="#/votacion/${v?.id}">${esc(p.nombre)}</a><small>Boletín ${b}</small></li>`; }).join('')}</ul>` : `<p class="muted pad">Ninguno de los proyectos votados en Sala en este periodo lo tiene como autor.</p>`}</div></div>
    </section>`;

  // votos
  let todos;
  try { todos = await loadVotos(); } catch { if (vigente()) $('#pvotos').innerHTML = '<p class="muted">No se pudieron cargar los votos.</p>'; return; }
  if (!vigente()) return;
  const suyos = [];
  for (const v of S.votaciones) {
    const det = todos[v.id] || S.liveVotos.get(v.id);
    if (!det) continue;
    for (const [cod, ids] of Object.entries(det)) if (ids.includes(d.id)) { suyos.push({ v, cod: Number(cod) }); break; }
  }
  const st = { c: '', q: '', n: 40 };
  const pinta = () => {
    const q = norm(st.q);
    const list = suyos.filter((x) => (st.c === '' || x.cod === Number(st.c) || (st.c === '4' && x.cod === 3)) && (!q || norm(`${tituloVot(x.v)} ${fichaDe(x.v)?.materia || ""} ${x.v.boletin || ''}`).includes(q)));
    $('#pvotos').innerHTML = `<p class="count">${fmtNum(list.length)} votaciones</p>` + (list.length ? `<div class="vlist card">${list.slice(0, st.n).map((x) => filaVot(x.v, `<span class="vote ${OPC[x.cod]?.cls}">${OPC[x.cod]?.short || x.cod}</span>`)).join('')}</div>` : `<p class="empty card">Sin votaciones con ese filtro.</p>`)
      + (list.length > st.n ? `<button class="btn ghost wide" id="pmas">Mostrar más (${fmtNum(list.length - st.n)} restantes)</button>` : '');
    $('#pmas')?.addEventListener('click', () => { st.n += 40; pinta(); });
  };
  $('#pchips').querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
    st.c = b.dataset.c; st.n = 40;
    $('#pchips').querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === b));
    pinta();
  }));
  let t;
  $('#pq').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; st.n = 40; pinta(); }, 150); });
  pinta();

  // faltas
  try {
    const ses = await loadSesiones();
    if (!vigente()) return;
    const faltas = [];
    for (const x of ses) for (const a of x.a) {
      const [id, jc] = Array.isArray(a) ? a : [a, null];
      if (id === d.id) faltas.push({ x, jc });
    }
    faltas.reverse();
    const motivos = {};
    for (const f of faltas) { const k = f.jc == null ? 'Sin justificación' : S.meta.justificaciones[f.jc]?.nombre || 'Otra justificación'; motivos[k] = (motivos[k] || 0) + 1; }
    $('#pfaltas').innerHTML = faltas.length ? `
      <div class="motivos">${Object.entries(motivos).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="chip static ${k === 'Sin justificación' ? 'no' : ''}">${esc(k)} <b>${n}</b></span>`).join('')}</div>
      <ul class="flist">${faltas.slice(0, 30).map((f) => `<li><span>${diaLargo(f.x.fecha)}</span><small>Sesión ${f.x.numero} · ${f.jc == null ? '<b class="tno">Sin justificación</b>' : esc(S.meta.justificaciones[f.jc]?.nombre || 'Justificada')}</small></li>`).join('')}</ul>
      ${faltas.length > 30 ? `<p class="muted pad">…y ${faltas.length - 30} más.</p>` : ''}` : `<p class="pad"><b>No ha faltado</b> a ninguna de las ${s.ses} sesiones de Sala registradas.</p>`;
  } catch { if (vigente()) $('#pfaltas').innerHTML = '<p class="muted pad">No se pudo cargar la asistencia.</p>'; }
}

function vSueldos(main) {
  const anual = DIETA_BRUTA * 12;
  const costoTotal = DIETA_BRUTA * 155 * 12;
  main.innerHTML = `
    <section class="wrap page-head">
      <h1>¿Cuánto gana un diputado?</h1>
      <p class="lead">Todos reciben la misma dieta parlamentaria, sin importar el partido, la antigüedad o cuánto asistan. Aparte reciben asignaciones para su trabajo, que varían de una persona a otra.</p>
    </section>
    <section class="wrap kpis">
      <div class="kpi card big"><span class="kl">Dieta mensual bruta</span><b>$${(DIETA_BRUTA / 1e6).toLocaleString('es-CL')} millones</b><small>Lo mismo para diputados y senadores.</small></div>
      <div class="kpi card"><span class="kl">Al año, por persona</span><b>$${(anual / 1e6).toLocaleString('es-CL', { maximumFractionDigits: 1 })} M</b><small>12 meses de dieta bruta.</small></div>
      <div class="kpi card"><span class="kl">Las 155 dietas, al año</span><b>$${(costoTotal / 1e9).toLocaleString('es-CL', { maximumFractionDigits: 1 })} mil M</b><small>Solo la dieta, sin asignaciones.</small></div>
    </section>
    <section class="wrap block prose card pad">
      <h2>Qué incluye y qué no</h2>
      <p><b>La dieta</b> es el sueldo del parlamentario. Hoy llega a unos $8,2 millones brutos mensuales, según reportes de prensa y la transparencia activa de la Cámara. Es igual para todos.</p>
      <p><b>Las asignaciones</b> son fondos aparte para pagar asesores, personal de apoyo, oficinas en el distrito y traslados. No son sueldo, pero cada diputado las administra y los montos cambian de una persona a otra. Se publican en la transparencia activa de cada cámara.</p>
      <p><b>Los descuentos</b>: un permiso por motivos particulares se toma <i>sin goce de dieta</i>. En la ficha de cada diputado ves cada inasistencia y su justificación.</p>
      <p class="note">Este monto es una referencia y todavía no se carga desde una fuente oficial automática. La Cámara no ofrece las remuneraciones en sus datos abiertos, así que se revisan a mano en <a href="https://www.camara.cl/transparencia/transparencia.aspx" target="_blank" rel="noopener">camara.cl/transparencia ↗</a>.</p>
    </section>`;
}

function vDatos(main) {
  const m = S.meta;
  main.innerHTML = `
    <section class="wrap page-head">
      <h1>De dónde salen los datos</h1>
      <p class="lead">Hemiciclo no inventa ni edita nada: muestra lo que la Cámara publica en sus datos abiertos y explica cómo se calcula cada número.</p>
    </section>
    <section class="wrap block two">
      <div class="card pad prose">
        <h2>Qué tenemos</h2>
        <ul>
          <li><b>${m.totales.diputados} diputados</b> en ejercicio, con su partido actual.</li>
          <li><b>${fmtNum(m.totales.votaciones)} votaciones en Sala</b> desde el ${fecha(m.periodoInicio)}, con el voto de cada diputado.</li>
          <li><b>${m.totales.sesiones} sesiones de Sala</b> con la asistencia de cada diputado y la justificación de cada falta.</li>
          <li><b>${m.totales.proyectos} proyectos de ley</b> votados, con su nombre, sus autores y qué parte exacta se votó en cada votación.</li>
          <li><b>${fmtNum(Object.keys(S.fichas?.res || {}).length)} proyectos de resolución y ${fmtNum(Object.keys(S.fichas?.acu || {}).length)} de acuerdo</b> con su texto oficial, autores, estado, a quién se enviaron y las respuestas recibidas. Estos no están en los datos abiertos: se copiaron de las fichas públicas de <a href="https://www.camara.cl/legislacion/resoluciones/proyectos_resolucion.aspx" target="_blank" rel="noopener">camara.cl ↗</a>${S.fichas?.generado ? ` el ${fecha(S.fichas.generado)}` : ''}.</li>
        </ul>
        <p>Copia guardada el ${fecha(m.generado, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}. Además, cada vez que abres Hemiciclo se consulta a la Cámara en vivo para sumar las votaciones nuevas.</p>
        <p>Fuente: <a href="https://opendata.camara.cl" target="_blank" rel="noopener">opendata.camara.cl ↗</a></p>
      </div>
      <div class="card pad prose">
        <h2>Cómo se calcula</h2>
        <ul>
          <li><b>Asistencia:</b> sesiones de Sala a las que asistió, divididas por las sesiones en que aparece en la lista. Las faltas se separan en “con justificación oficial” y “sin justificación”.</li>
          <li><b>Votos emitidos:</b> votaciones en que votó a favor, en contra o se abstuvo, sobre el total. “No votó” incluye estar ausente o presente sin votar.</li>
          <li><b>Vota con su partido:</b> veces que votó igual que la mayoría de su partido, cuando el partido tiene al menos 3 votos y una mayoría clara. Los independientes no tienen este número.</li>
        </ul>
      </div>
    </section>
    <section class="wrap block card pad prose">
      <h2>Lo que todavía falta</h2>
      <ul>
        <li><b>Senado:</b> su portal no publica bien el voto de cada senador, así que por ahora Hemiciclo cubre solo la Cámara.</li>
        <li><b>Sueldos y asignaciones por persona:</b> no están en los datos abiertos; están en la transparencia activa y habría que leerlos aparte.</li>
        <li><b>Patrimonio e intereses:</b> están en InfoProbidad, otra fuente que aún no se cruza.</li>
        <li><b>Calidad de los datos:</b> la asistencia oficial usa reglas propias (algunas justificaciones cuentan y otras no) y a veces aparecen valores raros. Por eso mostramos las faltas una por una en vez de un ranking cerrado.</li>
        <li><b>Votaciones en comisiones:</b> aquí solo están las votaciones de la Sala.</li>
      </ul>
    </section>`;
}

function vNoEncontrado(main) {
  main.innerHTML = `<section class="wrap page-head"><h1>No encontramos esa página</h1><p class="lead">Puede que el enlace esté incompleto.</p><a class="btn" href="#/">Volver al inicio</a></section>`;
}

/* ---------- arranque ---------- */
async function start() {
  try {
    const [meta, diputados, votaciones, proyectos, fichas] = await Promise.all([getJSON('meta.json'), getJSON('diputados.json'), getJSON('votaciones.json'), getJSON('proyectos.json'), getJSON('resoluciones.json').catch(() => ({ res: {}, acu: {} }))]);
    Object.assign(S, { meta, diputados, votaciones, proyectos, fichas });
    S.dip = new Map(diputados.map((d) => [d.id, d]));
    S.vot = new Map(votaciones.map((v) => [v.id, v]));
    $('#foot-meta').textContent = `Fuente: opendata.camara.cl · Datos guardados el ${fecha(meta.generado, { day: 'numeric', month: 'long', year: 'numeric' })}, más consultas en vivo.`;
  } catch {
    $('#contenido').innerHTML = `<section class="wrap page-head"><h1>No se pudieron cargar los datos</h1><p class="lead">Revisa tu conexión y vuelve a intentar.</p></section>`;
    return;
  }
  ultimaVista = rutaActual().vista + '/' + (rutaActual().id || '');
  await render();
  actualizarEnVivo();
}
start();
