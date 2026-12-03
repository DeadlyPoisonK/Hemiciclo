// Importa las fichas de Resoluciones y Acuerdos de camara.cl.
// camara.cl bloquea las descargas automáticas, así que las páginas se abren en un
// navegador (Craft Anything: web_walkthrough_record con captura "dom") y este script
//   1) extrae el HTML de cada paso de esos registros a .cache/camara/<tipo>-<prmId>.html
//   2) lee todas las fichas guardadas y escribe public/data/resoluciones.json
// Uso: node scripts/import-camara.mjs [registro1.json registro2.json ...]
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache', 'camara');
const OUT = join(ROOT, 'public', 'data', 'resoluciones.json');

const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', uuml: 'ü', ordm: 'º', ordf: 'ª', deg: '°' };
const limpia = (s) => String(s ?? '')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&([a-zA-Z]+);/g, (m, n) => ENT[n] ?? m)
  .replace(/[ \t\r\f\v]+/g, ' ')
  .replace(/ *\n */g, '\n')
  .trim();
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
function fechaIso(t) {
  const m = t.match(/(\d{1,2})\s+([A-Za-zé]+)\s+(\d{4})/);
  if (!m || !MESES[m[2].toLowerCase()]) return null;
  return `${m[3]}-${String(MESES[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}
const MES3 = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, sept: 9, oct: 10, nov: 11, dic: 12 };
function fechaCorta(t) {
  const m = String(t).match(/(\d{1,2})\s+([A-Za-z]{3,4})\w*\s+(\d{4})/);
  if (!m || !MES3[m[2].toLowerCase()]) return fechaIso(t);
  return `${m[3]}-${String(MES3[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}
const MINUS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'el', 'en', 'a', 'al', 'para', 'por']);
const SIGLAS = new Set(['S.', 'E.', 'S.E.', 'H.']);
const titulo = (s) => s.toLowerCase().split(/\s+/).map((w, i) => {
  if (SIGLAS.has(w.toUpperCase())) return w.toUpperCase();
  if (i > 0 && MINUS.has(w)) return w;
  return w.charAt(0).toUpperCase() + w.slice(1);
}).join(' ');
const dato = (html, etiqueta) => {
  const re = new RegExp(`<div class="dato">\\s*${etiqueta}[^<]*</div>\\s*<div class="info">([\\s\\S]*?)</div>\\s*<div class="separa">`, 'i');
  const m = html.match(re);
  return m ? m[1] : null;
};
function filasTabla(html, titulo) {
  const i = html.indexOf(`<h4>${titulo}`);
  if (i < 0) return [];
  const resto = html.slice(i);
  const fin = resto.indexOf('top-tabs-sesiones', 20);
  const bloque = fin > 0 ? resto.slice(0, fin) : resto.slice(0, 20000);
  const filas = [];
  for (const tr of bloque.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    if (/<th/i.test(tr)) continue;
    const celdas = (tr.match(/<td[\s\S]*?<\/td>/gi) || []).map(limpia).filter((x) => x !== '');
    const doc = tr.match(/href="([^"]*verDoc[^"]*)"/i);
    if (celdas.length) filas.push({ c: celdas, doc: doc ? new URL(doc[1].replace(/&amp;/g, '&'), 'https://www.camara.cl/').href : null });
  }
  return filas;
}

function parsea(html, tipo, prmId) {
  const h = html.match(/<h2 class="rotulo">([\s\S]*?)<\/h2>/i);
  if (!h) return null;
  const [cab, ...resto] = limpia(h[1]).split('\n');
  const num = cab.match(/N\D{0,3}\s*(\d+)/);
  if (!num) return null;
  const materia = resto.join(' ').replace(/\s+/g, ' ').replace(/\s*\(Ac[.\-\d]*\)\s*$/, '').trim();
  const ingreso = limpia(dato(html, 'Fecha de ingreso') || '');
  const ses = ingreso.match(/Sesi\S*\s*(\d+)/i);
  const autores = [...(dato(html, 'Autores') || '').matchAll(/<a[^>]*prmI[dD]=(\d+)[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({ id: +m[1], nombre: limpia(m[2]) }));
  // tablas: [n°, fecha, fecha de envío o recepción, destinatario o remitente, "Ver"]
  const fila = (f) => ({ n: f.c[0], fecha: fechaCorta(f.c[2] || f.c[1]), quien: titulo(f.c[3] || ''), doc: f.doc });
  const enviados = filasTabla(html, 'Documentos enviados').map(fila);
  const respuestas = filasTabla(html, 'Respuestas Recibidas').map(fila);
  const [estado, cuando = ''] = limpia(dato(html, 'Estado') || '').split('\n');
  return {
    tipo, num: +num[1], prmId, materia,
    fecha: fechaIso(ingreso), sesion: ses ? +ses[1] : null,
    estado: estado.trim(), resuelto: fechaIso(cuando),
    autores, enviados, respuestas,
  };
}

async function main() {
  await mkdir(CACHE, { recursive: true });
  // 1) registros de navegación → HTML
  let nuevos = 0;
  for (const f of process.argv.slice(2)) {
    const rec = JSON.parse(await readFile(f, 'utf8'));
    for (const st of rec.result?.steps || []) {
      const html = st.artifacts?.dom?.text;
      const m = st.url?.match(/(resolucion|acuerdo)_documentos\.aspx\?prmId=(\d+)/i);
      if (!html || !m) continue;
      await writeFile(join(CACHE, `${m[1].toLowerCase()}-${m[2]}.html`), html);
      nuevos++;
    }
  }
  if (nuevos) console.log(`HTML guardado: ${nuevos} páginas`);
  // 2) HTML → JSON
  const out = { res: {}, acu: {}, generado: new Date().toISOString(), fuente: 'camara.cl (fichas de Resoluciones y Acuerdos)' };
  const vacios = [];
  for (const f of (await readdir(CACHE)).filter((x) => x.endsWith('.html')).sort()) {
    const [, tipo, id] = f.match(/^(resolucion|acuerdo)-(\d+)\.html$/) || [];
    if (!tipo) continue;
    const r = parsea(await readFile(join(CACHE, f), 'utf8'), tipo, +id);
    if (!r) { vacios.push(f); continue; }
    const k = tipo === 'resolucion' ? 'res' : 'acu';
    const { tipo: _t, num, ...datos } = r;
    out[k][num] = datos;
  }
  await writeFile(OUT, JSON.stringify(out));
  console.log(`Resoluciones: ${Object.keys(out.res).length} · Acuerdos: ${Object.keys(out.acu).length} · sin ficha: ${vacios.length}`);
  if (vacios.length) console.log('  sin ficha:', vacios.map((x) => x.replace(/\D/g, '')).join(' '));
}
main().catch((e) => { console.error(e); process.exit(1); });
