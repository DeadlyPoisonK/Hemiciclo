// Descarga los datos abiertos de la Cámara de Diputadas y Diputados de Chile
// (opendata.camara.cl) y los deja como JSON compacto en public/data/.
// Uso: npm run data   (incremental: lo ya descargado queda en .cache/)
import { XMLParser } from 'fast-xml-parser';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache');
const OUT = join(ROOT, 'public', 'data');
const API = 'https://opendata.camara.cl/camaradiputados/WServices';
const PERIODO_INICIO = '2026-03-11';
const CONCURRENCY = 8;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#t',
  isArray: (name) => ['Votacion', 'Voto', 'Sesion', 'Asistencia', 'DiputadoPeriodo', 'Militancia', 'ParlamentarioAutor', 'VotacionProyectoLey', 'Materia', 'Ministerio'].includes(name),
  parseTagValue: false,
});

const txt = (v) => (v == null ? '' : typeof v === 'object' ? String(v['#t'] ?? '') : String(v)).trim();
const val = (v) => (v && typeof v === 'object' ? Number(v['@Valor']) : null);

async function get(path, { cacheKey, tries = 4 } = {}) {
  const file = cacheKey ? join(CACHE, cacheKey) : null;
  if (file && existsSync(file)) return readFile(file, 'utf8');
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${API}/${path}`, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${path}`);
      const body = await res.text();
      if (file) {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, body);
      }
      return body;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr;
}

async function pool(items, fn, label) {
  const out = new Array(items.length);
  let next = 0, done = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i]); } catch (e) { out[i] = null; console.warn(`  ! ${label} ${items[i]}: ${e.message}`); }
      done++;
      if (done % 50 === 0 || done === items.length) process.stdout.write(`  ${label}: ${done}/${items.length}\n`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return out;
}

const titleCase = (s) => s.toLowerCase().replace(/(^|[\s\-'’(])([\p{L}])/gu, (m, a, b) => a + b.toUpperCase())
  .replace(/\b(De|Del|La|Las|Los|Y|Von|Van|Da|Di)\b/g, (w) => w.toLowerCase());

function nombreDiputado(d) {
  const nombre = titleCase(txt(d.Nombre));
  const ap = titleCase(txt(d.ApellidoPaterno));
  const am = titleCase(txt(d.ApellidoMaterno));
  return { nombre, apellidos: `${ap} ${am}`.trim(), corto: `${nombre.split(' ')[0]} ${ap}` };
}

async function main() {
  const hoy = new Date();
  const anioActual = hoy.getFullYear();
  const anios = [];
  for (let a = Number(PERIODO_INICIO.slice(0, 4)); a <= anioActual; a++) anios.push(a);

  // 1. Diputados en ejercicio
  console.log('Diputados…');
  const dipXml = await get('WSDiputado.asmx/retornarDiputadosPeriodoActual');
  const dipDoc = parser.parse(dipXml).DiputadosPeriodoColeccion.DiputadoPeriodo;
  const hoyIso = hoy.toISOString().slice(0, 10);
  const partidos = {};
  const diputados = dipDoc.map((p) => {
    const d = p.Diputado;
    const mil = (d.Militancias?.Militancia || [])
      .map((m) => ({ ini: txt(m.FechaInicio).slice(0, 10), fin: txt(m.FechaTermino).slice(0, 10), id: txt(m.Partido?.Id), nombre: txt(m.Partido?.Nombre), alias: txt(m.Partido?.Alias) }))
      .sort((a, b) => b.ini.localeCompare(a.ini));
    const actual = mil.find((m) => m.ini <= hoyIso && (!m.fin || m.fin >= hoyIso)) || mil[0] || { id: 'IND', nombre: 'Independiente', alias: 'IND' };
    const pid = actual.alias || actual.id || 'IND';
    partidos[pid] = actual.nombre || pid;
    const n = nombreDiputado(d);
    const periodos = new Set(mil.map((m) => m.ini.slice(0, 4)));
    return {
      id: Number(txt(d.Id)), ...n,
      sexo: val(d.Sexo) === 0 ? 'F' : 'M',
      nacimiento: txt(d.FechaNacimiento).slice(0, 10) || null,
      partido: pid,
      periodos: periodos.size,
    };
  });
  const dipIds = new Set(diputados.map((d) => d.id));
  console.log(`  ${diputados.length} diputados, ${Object.keys(partidos).length} partidos`);

  // 2. Votaciones del periodo
  console.log('Votaciones…');
  let votaciones = [];
  for (const a of anios) {
    const xml = await get(`WSLegislativo.asmx/retornarVotacionesXAnno?prmAnno=${a}`);
    const list = parser.parse(xml).VotacionesColeccion?.Votacion || [];
    for (const v of list) {
      const fecha = txt(v.Fecha);
      if (fecha.slice(0, 10) < PERIODO_INICIO) continue;
      const desc = txt(v.Descripcion);
      const bol = desc.match(/Bolet[ií]n\s*N[°º]?\s*([\d]+-[\d]+)/i);
      votaciones.push({
        id: Number(txt(v.Id)), desc, fecha,
        si: Number(txt(v.TotalSi)), no: Number(txt(v.TotalNo)), abs: Number(txt(v.TotalAbstencion)), disp: Number(txt(v.TotalDispensado)),
        quorum: txt(v.Quorum), resultado: txt(v.Resultado), tipo: txt(v.Tipo),
        boletin: bol ? bol[1] : null,
      });
    }
  }
  votaciones.sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id);
  console.log(`  ${votaciones.length} votaciones desde ${PERIODO_INICIO}`);

  // 3. Detalle de cada votación (quién votó qué)
  console.log('Votos por diputado…');
  const opciones = {};
  const detalles = await pool(votaciones.map((v) => v.id), async (id) => {
    const xml = await get(`WSLegislativo.asmx/retornarVotacionDetalle?prmVotacionId=${id}`, { cacheKey: `votos/${id}.xml` });
    const doc = [].concat(parser.parse(xml).Votacion)[0];
    const res = {};
    for (const vo of doc?.Votos?.Voto || []) {
      const cod = val(vo.OpcionVoto);
      opciones[cod] = txt(vo.OpcionVoto);
      const did = Number(txt(vo.Diputado?.Id));
      (res[cod] ||= []).push(did);
    }
    return res;
  }, 'votaciones');
  const votos = {};
  votaciones.forEach((v, i) => { if (detalles[i]) votos[v.id] = detalles[i]; });

  // 4. Proyectos de ley (nombre del boletín)
  console.log('Proyectos…');
  const boletines = [...new Set(votaciones.map((v) => v.boletin).filter(Boolean))];
  const proyList = await pool(boletines, async (b) => {
    const xml = await get(`WSLegislativo.asmx/retornarProyectoLey?prmNumeroBoletin=${b}`, { cacheKey: `proyectos/${b}.xml` });
    const p = parser.parse(xml).ProyectoLey;
    if (!p) return null;
    return {
      id: Number(txt(p.Id)) || null,
      nombre: txt(p.Nombre),
      ingreso: txt(p.FechaIngreso).slice(0, 10),
      iniciativa: txt(p.TipoIniciativa),
      origen: txt(p.CamaraOrigen),
      autores: (p.Autores?.ParlamentarioAutor || []).map((a) => Number(txt(a.Diputado?.Id))).filter((x) => dipIds.has(x)),
      nAutores: (p.Autores?.ParlamentarioAutor || []).length,
      ministerios: (p.MinisteriosPatrocinantes?.Ministerio || []).map((m) => txt(m.Nombre)).filter(Boolean),
      materias: (p.Materias?.Materia || []).map((m) => txt(m.Nombre)).filter(Boolean),
      // detalle de cada votación del proyecto, para unirlo con la votación de Sala por fecha
      _vot: (p.Votaciones?.VotacionProyectoLey || []).map((x) => ({
        fecha: txt(x.Fecha),
        forma: txt(x.TipoVotacionProyectoLey),
        art: txt(x.Articulo).replace(/\s+/g, ' '),
        tramite: txt(x.TramiteConstitucional),
        reg: txt(x.TramiteReglamentario),
      })),
    };
  }, 'proyectos');
  const proyectos = {};
  boletines.forEach((b, i) => { if (proyList[i]) proyectos[b] = proyList[i]; });
  for (const v of votaciones) {
    const pv = v.boletin && proyectos[v.boletin]?._vot.find((x) => x.fecha === v.fecha);
    if (!pv) continue;
    if (pv.forma) v.forma = pv.forma;
    if (pv.art) v.art = pv.art;
    if (pv.tramite) v.tramite = pv.tramite;
    if (pv.reg) v.reg = pv.reg;
  }
  for (const p of Object.values(proyectos)) delete p._vot;

  // 5. Sesiones de Sala y asistencia
  console.log('Sesiones…');
  let sesiones = [];
  for (const a of anios) {
    const xml = await get(`WSSala.asmx/retornarSesionesXAnno?prmAnno=${a}`);
    for (const s of parser.parse(xml).SesionesSalaColeccion?.Sesion || []) {
      const ini = txt(s.FechaInicio);
      if (ini.slice(0, 10) < PERIODO_INICIO || ini.slice(0, 10) > hoyIso) continue;
      if (val(s.Estado) !== 1) continue; // solo celebradas
      sesiones.push({ id: Number(txt(s.Id)), numero: Number(txt(s.Numero)), fecha: ini, tipo: txt(s.Tipo) });
    }
  }
  sesiones.sort((a, b) => a.fecha.localeCompare(b.fecha));
  const justificaciones = {};
  const asis = await pool(sesiones.map((s) => s.id), async (id) => {
    const fresh = sesiones.find((s) => s.id === id).fecha.slice(0, 10) >= new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
    const xml = await get(`WSSala.asmx/retornarSesionAsistencia?prmSesionId=${id}`, { cacheKey: fresh ? undefined : `sesiones/${id}.xml` });
    const doc = parser.parse(xml).SesionSala;
    const presentes = [], ausentes = [];
    for (const a of doc?.ListadoAsistencia?.Asistencia || []) {
      const did = Number(txt(a.Diputado?.Id));
      if (val(a.TipoAsistencia) === 1) presentes.push(did);
      else {
        const j = a.Justificacion;
        const jc = j ? Number(j['@Valor']) : null;
        if (j) justificaciones[jc] = { nombre: txt(j.Nombre), rebaja: txt(j.RebajaAsistencia) === 'true' };
        ausentes.push(jc == null ? did : [did, jc]);
      }
    }
    return { presentes, ausentes };
  }, 'sesiones');
  sesiones = sesiones.map((s, i) => (asis[i] ? { ...s, p: asis[i].presentes, a: asis[i].ausentes } : null)).filter((s) => s && (s.p.length || s.a.length));

  // 6. Estadísticas por diputado
  const stats = Object.fromEntries(diputados.map((d) => [d.id, { ses: 0, asiste: 0, justif: 0, falta: 0, v: { 1: 0, 0: 0, 2: 0, 4: 0, 5: 0 }, emitidos: 0, total: 0, bancada: 0, bancadaN: 0 }]));
  for (const s of sesiones) {
    for (const id of s.p) if (stats[id]) { stats[id].ses++; stats[id].asiste++; }
    for (const a of s.a) {
      const [id, jc] = Array.isArray(a) ? a : [a, null];
      if (!stats[id]) continue;
      stats[id].ses++;
      if (jc != null) stats[id].justif++;
      else stats[id].falta++;
    }
  }
  const partidoDe = Object.fromEntries(diputados.map((d) => [d.id, d.partido]));
  for (const v of votaciones) {
    const det = votos[v.id];
    if (!det) continue;
    const porPartido = {};
    for (const [cod, ids] of Object.entries(det)) {
      for (const id of ids) {
        const st = stats[id];
        if (!st) continue;
        st.total++;
        st.v[cod] = (st.v[cod] || 0) + 1;
        if (cod === '0' || cod === '1' || cod === '2') {
          st.emitidos++;
          const p = partidoDe[id];
          ((porPartido[p] ||= {})[cod] = (porPartido[p][cod] || 0) + 1);
        }
      }
    }
    // coincidencia con la mayoría de su partido (partidos con 3+ votos emitidos en esa votación)
    const mayoria = {};
    for (const [p, c] of Object.entries(porPartido)) {
      const n = Object.values(c).reduce((a, b) => a + b, 0);
      if (n < 3 || p === 'IND') continue;
      const [top, topN] = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
      if (topN / n > 0.5) mayoria[p] = top;
    }
    for (const cod of ['0', '1', '2']) for (const id of det[cod] || []) {
      const st = stats[id]; const m = mayoria[partidoDe[id]];
      if (!st || m == null) continue;
      st.bancadaN++;
      if (m === cod) st.bancada++;
    }
  }
  const diputadosOut = diputados.map((d) => ({ ...d, st: stats[d.id] })).sort((a, b) => a.apellidos.localeCompare(b.apellidos, 'es'));

  // 7. Guardar
  await mkdir(OUT, { recursive: true });
  const meta = {
    generado: new Date().toISOString(),
    periodoInicio: PERIODO_INICIO,
    fuente: 'opendata.camara.cl',
    totales: { diputados: diputados.length, votaciones: votaciones.length, sesiones: sesiones.length, proyectos: Object.keys(proyectos).length },
    partidos, opciones, justificaciones,
  };
  const w = (f, d) => writeFile(join(OUT, f), JSON.stringify(d));
  await w('meta.json', meta);
  await w('diputados.json', diputadosOut);
  await w('votaciones.json', votaciones);
  await w('votos.json', votos);
  await w('proyectos.json', proyectos);
  await w('sesiones.json', sesiones);
  console.log('Listo:', meta.totales);
}

main().catch((e) => { console.error(e); process.exit(1); });
