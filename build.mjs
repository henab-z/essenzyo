// Essenzyo : génère le site complet dans _site/
// - copie l'app (index.html, manifest, icônes…)
// - crée une page par ville, une par département, un index, sitemap.xml et robots.txt
// Lancé automatiquement par GitHub Actions toutes les 3 heures. Aucune dépendance à installer.
//
// Test local sans internet : DATA_FILE=donnees.json OSM_FILE=osm.json node scripts/build.mjs

import { mkdir, writeFile, readFile, copyFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const SITE_URL = (process.env.SITE_URL || 'https://henab-z.github.io/essenzyo').replace(/\/$/, '');
const OUT = process.env.OUT_DIR || '_site';
const SECTION = 'prix-carburant';
const MAX_AGE_DAYS = 8; // un prix plus vieux est ignoré (station probablement fermée ou non mise à jour)

const FUELS = [
  { k: 'gazole', n: 'Gazole' }, { k: 'e10', n: 'SP95-E10' }, { k: 'sp98', n: 'SP98' },
  { k: 'sp95', n: 'SP95' }, { k: 'e85', n: 'E85' }, { k: 'gplc', n: 'GPL' },
];
const APP_FILES = ['index.html', 'manifest.json', 'sw.js', 'icon-192.png', 'icon-512.png', 'icon-maskable.png', 'apple-touch-icon.png'];

const DEPTS = {
  '01':'Ain','02':'Aisne','03':'Allier','04':'Alpes-de-Haute-Provence','05':'Hautes-Alpes','06':'Alpes-Maritimes','07':'Ardèche','08':'Ardennes','09':'Ariège','10':'Aube',
  '11':'Aude','12':'Aveyron','13':'Bouches-du-Rhône','14':'Calvados','15':'Cantal','16':'Charente','17':'Charente-Maritime','18':'Cher','19':'Corrèze','2A':'Corse-du-Sud',
  '2B':'Haute-Corse','21':'Côte-d’Or','22':'Côtes-d’Armor','23':'Creuse','24':'Dordogne','25':'Doubs','26':'Drôme','27':'Eure','28':'Eure-et-Loir','29':'Finistère',
  '30':'Gard','31':'Haute-Garonne','32':'Gers','33':'Gironde','34':'Hérault','35':'Ille-et-Vilaine','36':'Indre','37':'Indre-et-Loire','38':'Isère','39':'Jura',
  '40':'Landes','41':'Loir-et-Cher','42':'Loire','43':'Haute-Loire','44':'Loire-Atlantique','45':'Loiret','46':'Lot','47':'Lot-et-Garonne','48':'Lozère','49':'Maine-et-Loire',
  '50':'Manche','51':'Marne','52':'Haute-Marne','53':'Mayenne','54':'Meurthe-et-Moselle','55':'Meuse','56':'Morbihan','57':'Moselle','58':'Nièvre','59':'Nord',
  '60':'Oise','61':'Orne','62':'Pas-de-Calais','63':'Puy-de-Dôme','64':'Pyrénées-Atlantiques','65':'Hautes-Pyrénées','66':'Pyrénées-Orientales','67':'Bas-Rhin','68':'Haut-Rhin','69':'Rhône',
  '70':'Haute-Saône','71':'Saône-et-Loire','72':'Sarthe','73':'Savoie','74':'Haute-Savoie','75':'Paris','76':'Seine-Maritime','77':'Seine-et-Marne','78':'Yvelines','79':'Deux-Sèvres',
  '80':'Somme','81':'Tarn','82':'Tarn-et-Garonne','83':'Var','84':'Vaucluse','85':'Vendée','86':'Vienne','87':'Haute-Vienne','88':'Vosges','89':'Yonne',
  '90':'Territoire de Belfort','91':'Essonne','92':'Hauts-de-Seine','93':'Seine-Saint-Denis','94':'Val-de-Marne','95':'Val-d’Oise',
  '971':'Guadeloupe','972':'Martinique','973':'Guyane','974':'La Réunion','976':'Mayotte',
};

// ---------- utilitaires ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const price = p => p.toFixed(3).replace('.', ',') + ' €';
const euros = p => p.toFixed(2).replace('.', ',') + ' €';
const plain = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const tz = { timeZone: 'Europe/Paris' };
const fmtDate = d => d.toLocaleDateString('fr-FR', { ...tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fmtTime = d => d.toLocaleTimeString('fr-FR', { ...tz, hour: '2-digit', minute: '2-digit' });
const fmtShort = d => d.toLocaleDateString('fr-FR', { ...tz, day: '2-digit', month: '2-digit' }) + ' ' + fmtTime(d);

function deptOf(cp) {
  cp = String(cp || '').padStart(5, '0');
  if (cp.startsWith('97')) return cp.slice(0, 3);
  if (cp.startsWith('20')) return Number(cp) < 20200 ? '2A' : '2B';
  return cp.slice(0, 2);
}

function cleanCity(v) {
  return String(v || '')
    .replace(/\bcedex\b.*$/i, '').replace(/\d+/g, ' ')
    .replace(/[_/]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function cityKey(v) {
  return plain(cleanCity(v)).toLowerCase()
    .replace(/['’]/g, ' ')
    .replace(/\bste\b/g, 'sainte').replace(/\bst\b/g, 'saint')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
const SMALL = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'en', 'sur', 'sous', 'et', 'aux', 'au', 'lès', 'les']);
function niceCity(v) {
  const s = cleanCity(v).toLowerCase()
    .replace(/\bste\b/g, 'sainte').replace(/\bst\b/g, 'saint');
  let first = true;
  return s.replace(/[a-zà-ÿ]+(?:['’][a-zà-ÿ]+)?/g, w => {
    const out = (!first && SMALL.has(w)) ? w
      : /^[ld]['’]/.test(w) ? (first ? w.charAt(0).toUpperCase() : w.charAt(0)) + w.charAt(1) + w.charAt(2).toUpperCase() + w.slice(3)
      : w.charAt(0).toUpperCase() + w.slice(1);
    first = false;
    return out;
  })
    // usage français : « Saint-Aubin-en-Bray », « Aix-en-Provence », mais « Le Mans », « La Roche-sur-Yon »
    .replace(/^(Le|La|Les) /, '$1\u0000').replace(/ /g, '-').replace('\u0000', ' ');
}
const niceAddr = a => String(a || '').toLowerCase().replace(/(^|[\s\-'’(])\S/g, m => m.toUpperCase());

function distKm(a, b) {
  const R = 6371, r = x => x * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

async function getJSON(url, opts = {}, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(240000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      if (i >= tries) throw e;
      console.warn(`Échec (${e.message}), nouvel essai dans ${10 * i} s…`);
      await new Promise(r => setTimeout(r, 10000 * i));
    }
  }
}

// ---------- 1. données ----------
async function loadPrices() {
  if (process.env.DATA_FILE) return JSON.parse(await readFile(process.env.DATA_FILE, 'utf8'));
  const select = ['id', 'cp', 'ville', 'adresse', 'geom', ...FUELS.flatMap(f => [`${f.k}_prix`, `${f.k}_maj`])].join(',');
  const url = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/json?select=' + encodeURIComponent(select);
  return getJSON(url);
}

// Noms des stations : OpenStreetMap, interrogé par petits carrés (une seule grosse demande pour
// toute la France est refusée ou trop lente), puis gardé 7 jours dans osm-cache/ (cache GitHub Actions).
const OSM_CACHE = 'osm-cache/fuel.json';
const OSM_MAX_AGE = 7 * 864e5;
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

function osmTiles() {
  const t = [];
  for (let s = 41; s < 51.5; s += 1.5) for (let w = -5.5; w < 10; w += 1.5) t.push([s, w, s + 1.5, w + 1.5]);
  t.push([15.8, -61.9, 16.6, -61], [14.3, -61.3, 14.95, -60.75], [2, -54.7, 5.9, -51.5], [-21.5, 55.1, -20.8, 55.9], [-13.1, 44.9, -12.6, 45.4]);
  return t;
}

async function overpassTile([s, w, n, e], deadline) {
  const q = `[out:json][timeout:60];nwr["amenity"="fuel"](${s},${w},${n},${e});out center tags;`;
  for (const url of OVERPASS) {
    const left = deadline - Date.now();
    if (left < 5000) break;
    try {
      const res = await fetch(url, {
        method: 'POST', body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(Math.min(75000, left)),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Essenzyo/1.0 (site de prix des carburants)' },
      });
      if (res.ok) return (await res.json()).elements || [];
      console.warn(`  ${url} : HTTP ${res.status}`);
    } catch (err) { console.warn(`  ${url} : ${err.message}`); }
    await new Promise(r => setTimeout(r, 2000));
  }
  return null;
}

// Le cache garde chaque zone séparément : à chaque passage, le robot ne retélécharge que les zones
// absentes ou vieilles de plus de 7 jours, et s'arrête au bout de 6 minutes pour ne jamais bloquer le site.
// Les zones restantes seront faites aux passages suivants (toutes les 3 heures).
async function loadNames() {
  if (process.env.OSM_FILE) return (JSON.parse(await readFile(process.env.OSM_FILE, 'utf8')).elements) || [];
  let cache = { tiles: {} };
  try { const c = JSON.parse(await readFile(OSM_CACHE, 'utf8')); if (c.tiles) cache = c; } catch (e) {}
  const deadline = Date.now() + Number(process.env.OSM_BUDGET_MS || 6 * 60000);
  const tiles = osmTiles().map(t => ({ t, k: t.join(',') }))
    .sort((a, b) => (cache.tiles[a.k]?.t || 0) - (cache.tiles[b.k]?.t || 0)); // les plus anciennes d'abord
  let fetched = 0, failed = 0, skipped = 0;
  for (const { t, k } of tiles) {
    if (cache.tiles[k] && Date.now() - cache.tiles[k].t < OSM_MAX_AGE) continue;
    if (Date.now() > deadline - 5000) { skipped++; continue; }
    const els = await overpassTile(t, deadline);
    if (!els) { failed++; continue; }
    cache.tiles[k] = { t: Date.now(), elements: els.map(e => {
      const g = e.tags || {};
      return { lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon,
        tags: { brand: g.brand, name: g.name, operator: g.operator, 'ref:FR:prix-carburants': g['ref:FR:prix-carburants'] } };
    }) };
    fetched++;
    await new Promise(r => setTimeout(r, 1000));
  }
  await mkdir('osm-cache', { recursive: true });
  await writeFile(OSM_CACHE, JSON.stringify(cache));
  const all = Object.values(cache.tiles).flatMap(x => x.elements);
  console.log(`OpenStreetMap : ${fetched} zone(s) téléchargée(s), ${failed} en échec, ${skipped} remise(s) à plus tard ; ${Object.keys(cache.tiles).length}/${tiles.length} zones en mémoire, ${all.length} stations.`);
  // une station à cheval sur deux zones peut apparaître deux fois : sans gravité pour la correspondance
  return all;
}

function attachNames(stations, elements) {
  const els = elements.map(e => ({
    lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon, t: e.tags || {},
  })).filter(e => e.lat != null);
  const byRef = new Map(), grid = new Map();
  const cell = (lat, lon) => `${Math.floor(lat * 100)}:${Math.floor(lon * 100)}`;
  for (const e of els) {
    const ref = e.t['ref:FR:prix-carburants'];
    if (ref) String(ref).split(';').forEach(r => byRef.set(r.trim(), e));
    const k = cell(e.lat, e.lon);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(e);
  }
  // 1) identifiant officiel ; 2) paires les plus proches d'abord (≤ 400 m), chaque point OSM servant une fois
  const got = new Map(), used = new Set(), pairs = [];
  for (const s of stations) { const e = byRef.get(String(s.id)); if (e) { got.set(s, e); used.add(e); } }
  for (const s of stations) {
    if (got.has(s) || isNaN(s.lat)) continue;
    const la = Math.floor(s.lat * 100), lo = Math.floor(s.lon * 100);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const e of grid.get(`${la + i}:${lo + j}`) || []) {
        if (used.has(e)) continue;
        const d = distKm(s, e);
        if (d <= 0.4) pairs.push({ s, e, d });
      }
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  for (const { s, e } of pairs) { if (!got.has(s) && !used.has(e)) { got.set(s, e); used.add(e); } }
  let found = 0;
  for (const s of stations) {
    const m = got.get(s);
    s.nom = m ? String(m.t.brand || m.t.name || m.t.operator || '').trim().slice(0, 60) : '';
    if (s.nom) found++;
  }
  return found;
}

// ---------- 2. mise en forme HTML ----------
const CSS = `:root{color-scheme:light dark;--bg:light-dark(#f4f5f1,#0c1512);--card:light-dark(#fff,#15221d);--ink:light-dark(#10201a,#e8efe9);--mute:light-dark(#5b6b63,#9fb1a7);--line:light-dark(#dde3dd,#24352e);--brand:#0f3d2e;--sig:#ffd400;--good:light-dark(#0a7f4f,#3ccf8e)}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Barlow,system-ui,sans-serif;overflow-x:clip}
a{color:var(--good)}
header{background:var(--brand);color:#fff;padding:14px max(5vw,16px)}
header .in{max-width:980px;margin:0 auto;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.logo{font:700 26px "Barlow Condensed",sans-serif;color:#fff;text-decoration:none}.logo span{color:var(--sig)}
.cta{background:var(--sig);color:#10201a;font-weight:600;text-decoration:none;padding:10px 16px;border-radius:10px;display:inline-block}
main{max-width:980px;margin:0 auto;padding:22px max(5vw,16px) 40px}
.crumbs{font-size:14px;color:var(--mute);margin-bottom:6px}.crumbs a{color:inherit}
h1{font:700 clamp(30px,5vw,44px)/1.08 "Barlow Condensed",sans-serif;margin:0 0 6px;text-wrap:balance}
h2{font:700 26px/1.15 "Barlow Condensed",sans-serif;margin:34px 0 12px}
.upd{color:var(--mute);margin:0 0 20px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,150px),1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.card small{display:block;color:var(--mute);font-weight:600}
.card b{display:block;font:700 34px/1.1 "Barlow Condensed",sans-serif;color:var(--good);white-space:nowrap}
.card span{font-size:14px;color:var(--mute)}
.scroll{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:14px}
table{border-collapse:collapse;width:100%;font-size:15px}
th,td{padding:10px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-size:13px;color:var(--mute);font-weight:600;white-space:nowrap}
td.n,th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
td.best{color:var(--good);font-weight:700}
tr:last-child td{border-bottom:0}
.st{min-width:170px}.st b{display:block}.st span{color:var(--mute);font-size:14px}
.box{background:var(--brand);color:#fff;border-radius:16px;padding:20px 22px;margin-top:30px}
.box p{margin:0 0 12px}
.links{display:flex;flex-wrap:wrap;gap:8px 18px;padding:0;list-style:none}
.cols{columns:3 220px;column-gap:24px;padding:0;list-style:none}.cols li{break-inside:avoid;padding:3px 0}
footer{color:var(--mute);font-size:13px;text-align:center;padding:0 16px 30px}footer a{color:inherit}
@media(max-width:600px){table{font-size:14px}th,td{padding:8px}.card b{font-size:28px}}`;

function page({ path, title, desc, body, depth }) {
  const up = '../'.repeat(depth);
  return `<!DOCTYPE html>
<html lang="fr"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE_URL}/${path}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website"><meta property="og:url" content="${SITE_URL}/${path}">
<meta name="theme-color" content="#0f3d2e">
<link rel="icon" href="${up}icon-192.png"><link rel="apple-touch-icon" href="${up}apple-touch-icon.png">
<link rel="manifest" href="${up}manifest.json">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700&family=Barlow:wght@400;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${up}${SECTION}/style.css">
</head><body>
<header><div class="in"><a class="logo" href="${up}">Essen<span>zyo</span></a><a class="cta" href="${up}">📍 Prix autour de moi</a></div></header>
<main>${body}</main>
<footer>Données officielles : <a href="https://www.prix-carburants.gouv.fr/" rel="noopener">prix-carburants.gouv.fr</a> (Licence Ouverte) · Noms des stations : © contributeurs <a href="https://www.openstreetmap.org/copyright" rel="noopener">OpenStreetMap</a>.<br>Les prix sont déclarés par les stations ; vérifiez sur place.</footer>
</body></html>`;
}

const fresh = (s, k, now) => {
  const p = s[`${k}_prix`], m = s[`${k}_maj`];
  if (!(p > 0)) return null;
  const d = m ? new Date(m) : null;
  if (!d || isNaN(d) || (now - d) / 864e5 > MAX_AGE_DAYS) return null;
  return { p: Number(p), d };
};

function minOf(list, k, now) {
  let best = null;
  for (const s of list) { const f = fresh(s, k, now); if (f && (!best || f.p < best.p)) best = { ...f, s }; }
  return best;
}
function avgOf(list, k, now) {
  const v = list.map(s => fresh(s, k, now)).filter(Boolean).map(f => f.p);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
const label = s => s.nom || niceAddr(s.adresse);

// ---------- 3. construction ----------
async function main() {
  const now = new Date();
  const raw = await loadPrices();
  const stations = raw.map(r => ({
    ...r,
    lat: Number(r.geom?.lat ?? (r.latitude ? r.latitude / 100000 : NaN)),
    lon: Number(r.geom?.lon ?? (r.longitude ? r.longitude / 100000 : NaN)),
    dept: deptOf(r.cp),
  })).filter(s => FUELS.some(f => fresh(s, f.k, now)));
  console.log(`${stations.length} stations avec des prix récents`);

  const named = attachNames(stations, await loadNames());
  console.log(`${named} stations avec un nom (OpenStreetMap)`);

  // regroupement par ville
  const cities = new Map();
  for (const s of stations) {
    const key = cityKey(s.ville);
    if (!key || !DEPTS[s.dept]) continue;
    const slug = `${key}-${s.dept.toLowerCase()}`;
    if (!cities.has(slug)) cities.set(slug, { slug, dept: s.dept, list: [], names: new Map(), cps: new Map() });
    const c = cities.get(slug);
    c.list.push(s);
    const n = niceCity(s.ville); c.names.set(n, (c.names.get(n) || 0) + 1);
    c.cps.set(s.cp, (c.cps.get(s.cp) || 0) + 1);
  }
  for (const c of cities.values()) {
    const top = m => [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
    c.name = top(c.names);
    c.cp = top(c.cps);
    const pts = c.list.filter(s => !isNaN(s.lat));
    c.lat = pts.reduce((a, s) => a + s.lat, 0) / (pts.length || 1);
    c.lon = pts.reduce((a, s) => a + s.lon, 0) / (pts.length || 1);
  }
  const byDept = new Map();
  for (const c of cities.values()) {
    if (!byDept.has(c.dept)) byDept.set(c.dept, []);
    byDept.get(c.dept).push(c);
  }
  for (const l of byDept.values()) l.sort((a, b) => a.name.localeCompare(b.name, 'fr'));

  await rm(OUT, { recursive: true, force: true });
  await mkdir(join(OUT, SECTION), { recursive: true });
  for (const f of APP_FILES) if (existsSync(f)) await copyFile(f, join(OUT, f));
  await writeFile(join(OUT, SECTION, 'style.css'), CSS);

  const when = `Prix relevés le ${fmtDate(now)} à ${fmtTime(now)} (heure de Paris), mis à jour toutes les 3 heures.`;
  const urls = [`${SITE_URL}/`, `${SITE_URL}/${SECTION}/`];
  const deptSlug = d => `departement-${d.toLowerCase()}`;
  const deptName = d => DEPTS[d];
  const inDept = d => ['75'].includes(d) ? 'à Paris' : `dans le département ${deptName(d)} (${d})`;

  // pages villes
  for (const c of cities.values()) {
    const path = `${SECTION}/${c.slug}/`;
    const mins = FUELS.map(f => ({ f, m: minOf(c.list, f.k, now), a: avgOf(c.list, f.k, now) })).filter(x => x.m);
    if (!mins.length) continue;
    const g = mins.find(x => x.f.k === 'gazole'), e = mins.find(x => x.f.k === 'e10');
    const shown = FUELS.filter(f => mins.some(x => x.f.k === f.k));
    const rows = [...c.list].sort((a, b) => (fresh(a, 'gazole', now)?.p ?? 9) - (fresh(b, 'gazole', now)?.p ?? 9));
    const near = (byDept.get(c.dept) || []).filter(o => o !== c)
      .map(o => ({ o, d: distKm(c, o) })).filter(x => !isNaN(x.d)).sort((a, b) => a.d - b.d).slice(0, 8);
    const n = c.list.length;
    const save = g && g.a ? (g.a - g.m.p) * 50 : 0;

    const body = `
<div class="crumbs"><a href="../">Prix des carburants</a> › <a href="../${deptSlug(c.dept)}/">${esc(deptName(c.dept))}</a> › ${esc(c.name)}</div>
<h1>Prix des carburants à ${esc(c.name)} (${esc(c.cp)})</h1>
<p class="upd">${esc(when)} ${n} station${n > 1 ? 's' : ''} à ${esc(c.name)}.</p>
<div class="cards">${mins.map(x => `<div class="card"><small>${esc(x.f.n)} le moins cher</small><b>${price(x.m.p)}</b><span>${esc(label(x.m.s))}${x.a && x.a - x.m.p >= 0.001 ? ` · moyenne ${price(x.a)}` : ''}</span></div>`).join('')}</div>
${g ? `<p>À ${esc(c.name)}, le gazole le moins cher est à <b>${price(g.m.p)}</b> chez ${esc(label(g.m.s))}${save >= 0.5 ? `, soit environ <b>${euros(save)} d’économie</b> sur un plein de 50 litres par rapport au prix moyen de la ville` : ''}.${e ? ` Pour le SP95-E10, le meilleur prix est de <b>${price(e.m.p)}</b> chez ${esc(label(e.m.s))}.` : ''}</p>` : ''}
<h2>Toutes les stations-service de ${esc(c.name)}</h2>
<div class="scroll"><table>
<thead><tr><th>Station</th>${shown.map(f => `<th class="n">${esc(f.n)}</th>`).join('')}</tr></thead>
<tbody>${rows.map(s => `<tr><td class="st"><b>${esc(label(s))}</b><span>${s.nom ? esc(niceAddr(s.adresse)) + ', ' : ''}${esc(s.cp)} ${esc(niceCity(s.ville))}</span></td>${shown.map(f => {
      const v = fresh(s, f.k, now); const best = v && mins.find(x => x.f.k === f.k).m.p === v.p;
      return `<td class="n${best ? ' best' : ''}"${v ? ` title="Prix du ${fmtShort(v.d)}"` : ''}>${v ? price(v.p) : '–'}</td>`;
    }).join('')}</tr>`).join('')}</tbody>
</table></div>
<div class="box"><p><b>Vous êtes sur la route ?</b> Essenzyo trouve en direct la station la moins chère autour de vous, avec l’itinéraire en un clic.</p>
<a class="cta" href="../../?q=${encodeURIComponent(c.cp + ' ' + c.name)}">Voir les prix en direct autour de ${esc(c.name)}</a></div>
${near.length ? `<h2>Prix des carburants près de ${esc(c.name)}</h2>
<ul class="links">${near.map(x => `<li><a href="../${x.o.slug}/">${esc(x.o.name)}</a> <span style="color:var(--mute)">(${x.d.toFixed(0)} km)</span></li>`).join('')}</ul>` : ''}
<p><a href="../${deptSlug(c.dept)}/">Toutes les villes ${esc(inDept(c.dept))}</a></p>`;

    const desc = `${g ? `Gazole dès ${price(g.m.p)}` : `${mins[0].f.n} dès ${price(mins[0].m.p)}`}${e ? `, SP95-E10 dès ${price(e.m.p)}` : ''} à ${c.name}. Comparez les prix des ${n} station${n > 1 ? 's' : ''}-service, prix officiels mis à jour toutes les 3 heures.`;
    await mkdir(join(OUT, path), { recursive: true });
    await writeFile(join(OUT, path, 'index.html'), page({
      path, depth: 2, desc, body,
      title: `Prix carburant ${c.name} (${c.cp}) : gazole, SP95-E10, SP98 | Essenzyo`,
    }));
    urls.push(`${SITE_URL}/${path}`);
  }

  // pages départements
  const deptStats = [];
  for (const [d, list] of [...byDept.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const all = list.flatMap(c => c.list);
    const path = `${SECTION}/${deptSlug(d)}/`;
    const cheapest = k => [...all].map(s => ({ s, v: fresh(s, k, now) })).filter(x => x.v).sort((a, b) => a.v.p - b.v.p).slice(0, 5);
    const city = s => list.find(c => c.list.includes(s));
    const g = cheapest('gazole'), e = cheapest('e10');
    const ga = avgOf(all, 'gazole', now), ea = avgOf(all, 'e10', now);
    deptStats.push({ d, n: all.length, cities: list.length, ga, ea });
    const top = (arr, name) => arr.length ? `<h2>${esc(name)} le moins cher ${esc(inDept(d))}</h2>
<div class="scroll"><table><thead><tr><th>Station</th><th>Ville</th><th class="n">Prix</th></tr></thead><tbody>
${arr.map(x => `<tr><td class="st"><b>${esc(label(x.s))}</b>${x.s.nom ? `<span>${esc(niceAddr(x.s.adresse))}</span>` : ''}</td><td><a href="../${city(x.s).slug}/">${esc(city(x.s).name)}</a></td><td class="n best">${price(x.v.p)}</td></tr>`).join('')}
</tbody></table></div>` : '';
    const body = `
<div class="crumbs"><a href="../">Prix des carburants</a> › ${esc(deptName(d))}</div>
<h1>Prix des carburants ${esc(inDept(d))}</h1>
<p class="upd">${esc(when)} ${all.length} stations dans ${list.length} ville${list.length > 1 ? 's' : ''}.</p>
<div class="cards">
${g[0] ? `<div class="card"><small>Gazole le moins cher</small><b>${price(g[0].v.p)}</b><span>${esc(city(g[0].s).name)}${ga ? ` · moyenne ${price(ga)}` : ''}</span></div>` : ''}
${e[0] ? `<div class="card"><small>SP95-E10 le moins cher</small><b>${price(e[0].v.p)}</b><span>${esc(city(e[0].s).name)}${ea ? ` · moyenne ${price(ea)}` : ''}</span></div>` : ''}
</div>
${top(g, 'Gazole')}${top(e, 'SP95-E10')}
<h2>Prix par ville</h2>
<div class="scroll"><table><thead><tr><th>Ville</th><th class="n">Stations</th><th class="n">Gazole dès</th><th class="n">SP95-E10 dès</th></tr></thead><tbody>
${list.map(c => { const a = minOf(c.list, 'gazole', now), b = minOf(c.list, 'e10', now);
      return `<tr><td><a href="../${c.slug}/">${esc(c.name)}</a></td><td class="n">${c.list.length}</td><td class="n">${a ? price(a.p) : '–'}</td><td class="n">${b ? price(b.p) : '–'}</td></tr>`; }).join('')}
</tbody></table></div>`;
    await mkdir(join(OUT, path), { recursive: true });
    await writeFile(join(OUT, path, 'index.html'), page({
      path, depth: 2, body,
      title: `Prix carburant ${deptName(d)} (${d}) : stations les moins chères | Essenzyo`,
      desc: `Gazole${g[0] ? ` dès ${price(g[0].v.p)}` : ''} et SP95-E10${e[0] ? ` dès ${price(e[0].v.p)}` : ''} ${inDept(d)} : les stations-service les moins chères de ${list.length} villes, prix officiels mis à jour toutes les 3 heures.`,
    }));
    urls.push(`${SITE_URL}/${path}`);
  }

  // index national
  const natG = avgOf(stations, 'gazole', now), natE = avgOf(stations, 'e10', now);
  const ranked = deptStats.filter(x => x.ga).sort((a, b) => a.ga - b.ga);
  const body = `
<h1>Prix des carburants en France, ville par ville</h1>
<p class="upd">${esc(when)} ${stations.length} stations-service dans ${cities.size} villes.</p>
<div class="cards">
${natG ? `<div class="card"><small>Gazole, prix moyen en France</small><b>${price(natG)}</b></div>` : ''}
${natE ? `<div class="card"><small>SP95-E10, prix moyen en France</small><b>${price(natE)}</b></div>` : ''}
${ranked[0] ? `<div class="card"><small>Département le moins cher (gazole)</small><b>${price(ranked[0].ga)}</b><span>${esc(deptName(ranked[0].d))}</span></div>` : ''}
</div>
<h2>Choisissez votre département</h2>
<ul class="cols">${deptStats.map(x => `<li><a href="${deptSlug(x.d)}/">${esc(x.d)} · ${esc(deptName(x.d))}</a></li>`).join('')}</ul>
<div class="box"><p><b>Envie du prix le plus bas autour de vous, maintenant ?</b> Essenzyo vous localise et trie les stations par prix, en direct.</p><a class="cta" href="../">Ouvrir Essenzyo</a></div>`;
  await writeFile(join(OUT, SECTION, 'index.html'), page({
    path: `${SECTION}/`, depth: 1, body,
    title: 'Prix des carburants par ville et par département | Essenzyo',
    desc: `Gazole${natG ? ` à ${price(natG)} en moyenne` : ''}, SP95-E10, SP98, E85, GPL : comparez les prix des carburants dans ${cities.size} villes de France, mis à jour toutes les 3 heures.`,
  }));

  // sitemap + robots
  const lastmod = now.toISOString();
  await writeFile(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `<url><loc>${esc(u)}</loc><lastmod>${lastmod}</lastmod></url>`).join('\n')}
</urlset>`);
  await writeFile(join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`);
  // Google Search Console : si tu ajoutes un fichier googleXXXX.html à la racine du dépôt, il est copié aussi
  for (const f of (await import('node:fs')).readdirSync('.').filter(f => /^google[a-z0-9]+\.html$/.test(f))) await copyFile(f, join(OUT, f));

  console.log(`Site généré : ${cities.size} villes, ${byDept.size} départements, ${urls.length} pages dans le sitemap.`);
}

main().catch(e => { console.error(e); process.exit(1); });
