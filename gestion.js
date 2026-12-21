{
const $ = id => document.getElementById(id);
const txt = (balise, texte, classe) => Object.assign(document.createElement(balise), { textContent: texte, className: classe || '' });
const JOURS = [[1, 'Lundi'], [2, 'Mardi'], [3, 'Mercredi'], [4, 'Jeudi'], [5, 'Vendredi'], [6, 'Samedi'], [0, 'Dimanche']];
const CLUBS = CONFIG.clubs, MAX_VIDEO = 35 * 1048576, ESPACE = 1073741824;
const VIDEOS = { 'video/mp4': 'mp4', 'video/webm': 'webm' };

/* Le brouillon : tout ce qui est modifié ici reste dans la page jusqu'à « Envoyer sur les TV ». */
let contenus = [];             // la playlist : { uid, clubs: [...], rangs: { club: place }, + ce qui est écrit dans ecran.json }
let biblio = new Map();        // tous les fichiers : chemin -> { clubs qui l'ont, origine (club où il est en ligne), nom, vignette... }
let ecrans = {};               // cle du club -> { horloge, dureePhrase, phrases }
let enLigne = {}, brut = {};   // cle du club -> version envoyée (comparable / texte exact)
const locaux = new Map();      // fichier -> { blob, url } ajouté depuis cette page

let club = CLUBS[0].cle, vue = 'liste', semaine = 0, envoiEnCours = false;
let courant = null, glisse = null, preparation = Promise.resolve();

/* ---------- Textes ---------- */
const enDate = iso => new Date(iso + 'T12:00:00Z');
const dateFr = (iso, o = { day: 'numeric', month: 'long', year: 'numeric' }) => enDate(iso).toLocaleDateString('fr-FR', { timeZone: 'UTC', ...o });
const COURT = { day: 'numeric', month: 'short' }, SANS_AN = { day: 'numeric', month: 'long' };
const liste = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' et ' + a[a.length - 1];
const heure = h => h.replace(':', ' h ').replace(' h 00', ' h');
const nomClub = cle => CLUBS.find(c => c.cle === cle).nom;
const secondes = s => s < 60 ? s + ' secondes' : Math.floor(s / 60) + ' min' + (s % 60 ? ' ' + s % 60 + ' s' : '');
const mo = o => (o / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo';

function periodeFr({ debut, fin }) {
  if (debut && debut === fin) return 'le ' + dateFr(debut);
  if (debut && fin) return 'du ' + dateFr(debut, debut.slice(0, 4) === fin.slice(0, 4) ? SANS_AN : undefined) + ' au ' + dateFr(fin);
  return debut ? 'à partir du ' + dateFr(debut) : 'jusqu’au ' + dateFr(fin);
}
function quand(c) {
  let t = c.periodes.length ? liste(c.periodes.map(periodeFr)) : 'tout le temps';
  if (c.jours.length) t += ', le ' + liste(JOURS.filter(j => c.jours.includes(j[0])).map(j => j[1].toLowerCase()));
  if (c.h1 && c.h2) t += ', de ' + heure(c.h1) + ' à ' + heure(c.h2);
  else if (c.h1) t += ', à partir de ' + heure(c.h1);
  else if (c.h2) t += ', jusqu’à ' + heure(c.h2);
  return t;
}
const ETATS = { avenir: 'Programmé', termine: 'Terminé', horaire: 'Pas à cette heure-ci', pause: 'En pause' };

let tMessage;
function dire(m, duree = 7000) {
  $('message').textContent = m; $('message').hidden = false;
  clearTimeout(tMessage); if (duree) tMessage = setTimeout(() => $('message').hidden = true, duree);
}

/* ---------- Lecture et brouillon ---------- */
const duClub = (cle = club) => contenus.filter(c => c.clubs.includes(cle)).sort((a, b) => a.rangs[cle] - b.rangs[cle]);
const CHAMPS = ['fichier', 'nom', 'type', 'duree', 'largeur', 'hauteur', 'vignette'];
const infosFichier = c => Object.fromEntries(CHAMPS.map(k => [k, c[k]]));
// contenus : la playlist lue par les TV. reserve : les fichiers gardés, mais hors de la playlist.
function donneesClub(cle) {
  const l = duClub(cle), pris = new Set(l.map(c => c.fichier));
  return { ...ecrans[cle], contenus: l.map(({ uid, clubs, rangs, ...c }, i) => ({ ...c, rang: i })),
    reserve: [...biblio.values()].filter(f => f.clubs.includes(cle) && !pris.has(f.fichier)).map(infosFichier) };
}
const comparable = cle => JSON.stringify(donneesClub(cle));
function ranger(c, cles, enLigneLa) {
  const f = biblio.get(c.fichier) || { ...infosFichier(c), clubs: [], origine: enLigneLa || null };
  f.clubs = [...new Set([...f.clubs, ...cles])];
  biblio.set(c.fichier, f);
}
const modifies = () => CLUBS.filter(c => comparable(c.cle) !== enLigne[c.cle]);
const cheminEcran = c => c.dossier + 'ecran.json';

async function charger() {
  const textes = await Promise.all(CLUBS.map(c => GitHub.texte(c.depot, cheminEcran(c))));
  contenus = []; biblio = new Map();
  CLUBS.forEach((c, i) => {
    const d = textes[i] ? JSON.parse(textes[i]) : { horloge: 20, dureePhrase: 20, phrases: Regles.PHRASES.map(p => ({ ...p })), contenus: [] };
    brut[c.cle] = textes[i];
    ecrans[c.cle] = { horloge: d.horloge, dureePhrase: d.dureePhrase, phrases: d.phrases };
    // Un même contenu réglé pareil dans plusieurs clubs n'apparaît qu'une fois, avec plusieurs clubs cochés.
    d.contenus.forEach(({ rang, ...x }, place) => {
      const meme = contenus.find(({ uid, clubs, rangs, ...reste }) => !clubs.includes(c.cle) && JSON.stringify(reste) === JSON.stringify(x));
      if (meme) { meme.clubs.push(c.cle); meme.rangs[c.cle] = place; }
      else contenus.push({ ...x, uid: x.id + '/' + c.cle, clubs: [c.cle], rangs: { [c.cle]: place } });
      ranger(x, [c.cle], c.cle);
    });
    (d.reserve || []).forEach(x => ranger(x, [c.cle], c.cle));
  });
  CLUBS.forEach(c => enLigne[c.cle] = comparable(c.cle));
  dessiner(); dessinerPhrases(); changerTv(); espace();
}

function modifier(c, plus) { contenus = contenus.map(x => x.uid === c.uid ? { ...x, ...plus } : x); change(); }
function change(listes = true) { dessiner(listes); $('apercu').contentWindow.postMessage({ change: 1 }, location.origin); }
const voir = uid => $('apercu').contentWindow.postMessage({ voir: uid }, location.origin);

// Utilisées par l'aperçu (index.html dans le cadre)
window.ecranBrouillon = cle => ({ ...ecrans[cle], contenus: duClub(cle).map(c => ({ ...c, id: c.uid })) });
window.adresseFichier = c => {
  const l = locaux.get(c.fichier), x = CLUBS.find(k => k.cle === biblio.get(c.fichier).origine);
  return l ? l.url : x.site + x.dossier + c.fichier;
};

/* ---------- Envoi ---------- */
async function envoyer() {
  const aFaire = modifies();
  if (!aFaire.length || envoiEnCours) return;
  envoiEnCours = true; dessiner();
  try {
    for (const c of aFaire) {
      const t = await GitHub.texte(c.depot, cheminEcran(c));
      if (t !== brut[c.cle] && !confirm('L’écran ' + c.nom + ' a aussi été modifié depuis un autre ordinateur.\n\nOK : envoyer ta version et remplacer l’autre.\nAnnuler : ne rien envoyer.')) throw new Error('envoi annulé');
    }
    // Un seul envoi par dépôt, même si plusieurs clubs ont changé.
    for (const depot of new Set(aFaire.map(c => c.depot))) {
      const clubs = aFaire.filter(c => c.depot === depot), nouveauBrut = {}, venus = new Map();
      await GitHub.envoyer(depot, 'Écrans : ' + clubs.map(c => c.nom).join(', '), async existants => {
        const f = {};
        for (const c of clubs) {
          const d = donneesClub(c.cle), gardes = [...d.contenus, ...d.reserve], utiles = new Set(gardes.map(x => c.dossier + x.fichier));
          f[cheminEcran(c)] = nouveauBrut[c.cle] = JSON.stringify(d, null, 1) + '\n';
          for (const x of gardes) {
            if (existants.includes(c.dossier + x.fichier)) continue;
            // Fichier ajouté ici, ou déjà en ligne dans un autre club.
            if (!venus.has(x.fichier)) venus.set(x.fichier, locaux.has(x.fichier) ? locaux.get(x.fichier).blob : await chercherAilleurs(x.fichier));
            f[c.dossier + x.fichier] = venus.get(x.fichier);
          }
          existants.filter(p => p.startsWith(c.dossier + 'medias/') && !utiles.has(p)).forEach(p => f[p] = null);
        }
        return f;
      }, (n, total) => dire('Envoi du fichier ' + n + ' sur ' + total + '…', 0));
      clubs.forEach(c => { brut[c.cle] = nouveauBrut[c.cle]; enLigne[c.cle] = JSON.stringify(JSON.parse(nouveauBrut[c.cle])); });
    }
    dire('C’est envoyé. Mise en ligne en cours…', 0);
    suivreMiseEnLigne(aFaire.map(c => [c, brut[c.cle]]));
  } catch (e) { dire('L’envoi n’est pas terminé, tes modifications sont toujours là : ' + e.message + '.', 15000); }
  envoiEnCours = false; dessiner(); espace();
}
async function chercherAilleurs(fichier) {
  for (const c of CLUBS) {
    try { return await GitHub.fichier(c.depot, c.dossier + fichier); } catch (e) { if (e.code !== 404) throw e; }
  }
  throw new Error('le fichier d’un contenu est introuvable, supprime ce contenu et ajoute-le de nouveau');
}

// GitHub met environ une minute à publier : on prévient quand les TV peuvent lire la nouvelle version.
async function suivreMiseEnLigne(attendus) {
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 8000));
    const ok = await Promise.all(attendus.map(([c, t]) => fetch(c.site + cheminEcran(c), { cache: 'no-cache' }).then(r => r.ok ? r.text() : '').then(x => x === t).catch(() => false)));
    if (attendus.some(([c, t]) => brut[c.cle] !== t)) return; // un envoi plus récent a pris le relais
    if (ok.every(Boolean)) { dire('C’est en ligne. Les TV affichent la nouvelle version d’ici 1 à 2 minutes.', 12000); return; }
  }
  dire('C’est bien envoyé, mais GitHub met plus de temps que d’habitude à publier. Les TV suivront toutes seules.', 15000);
}

async function espace() {
  try {
    const tailles = await Promise.all([...new Set(CLUBS.map(c => c.depot))].map(d => GitHub.json('repos/' + d)));
    const total = Math.max(...tailles.map(t => t.size * 1024));
    $('jauge').style.width = Math.max(1, Math.min(100, total / ESPACE * 100)) + '%';
    $('espace').textContent = mo(total) + ' sur 1 Go';
  } catch (e) { $('espace').textContent = 'Information indisponible'; }
}

/* ---------- Affichage ---------- */
function dessiner(listes = true) {
  const mod = modifies();
  $('clubs').replaceChildren(...CLUBS.map(c => {
    const b = txt('button', c.nom, 'club');
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', c.cle === club);
    b.onclick = () => { club = c.cle; changerTv(); dessiner(); dessinerPhrases(); };
    return b;
  }));
  $('envoi').classList.toggle('calme', !mod.length && !envoiEnCours);
  $('envoi-texte').textContent = envoiEnCours ? 'Envoi en cours, garde cette page ouverte…' 
    : mod.length ? 'Pas encore sur les TV : ' + liste(mod.map(c => c.nom)) : 'Tout est envoyé.';
  $('envoyer').disabled = $('annuler-tout').disabled = envoiEnCours;
  const l = duClub();
  $('titre').textContent = 'Écran : ' + nomClub(club);
  for (const v of ['liste', 'planning', 'phrases']) {
    $('v-' + v).setAttribute('aria-pressed', vue === v);
    $('bloc-' + v).hidden = vue !== v;
  }
  const actifs = l.filter(c => Regles.etat(c, Date.now()) === 'ecran'), h = ecrans[club].horloge;
  $('tour').textContent = nombre(l.length, 'contenu') + (actifs.length ? ', ' + actifs.length + ' à l’écran en ce moment. Un tour complet dure ' + secondes(actifs.reduce((s, c) => s + c.duree + h + 4, 0)) + '.' : '. La TV affiche seulement l’horloge.');
  if (document.activeElement !== $('t-horloge')) $('t-horloge').value = h;
  if (listes && !glisse) {
    const cle = document.activeElement.dataset.cle; // garde le bouton actif au clavier
    $('playlist').replaceChildren(...(l.length ? l.map(rangee) : [txt('p', 'La playlist est vide. Clique sur + à côté d’un fichier, ou fais-le glisser ici.', 'vide')]));
    dessinerBiblio(l);
    if (cle) { const b = document.querySelector('[data-cle="' + cle + '"]'); if (b) b.focus({ preventScroll: true }); }
  }
  dessinerPlanning(l);
  montrerDuree('c-phrase', ecrans[club].dureePhrase);
}

const nombre = (n, mot) => n + ' ' + mot + (n > 1 ? 's' : '');
function vignetteDe(c, action, nom) {
  const v = txt('button', '', 'vignette'), i = Object.assign(new Image(), { src: c.vignette, alt: '', draggable: false });
  v.append(i); if (c.type === 'video') v.append(txt('span', 'Vidéo ' + secondes(c.duree).replace(' secondes', ' s')));
  v.title = nom; v.setAttribute('aria-label', nom + ' : ' + c.nom); v.onclick = action;
  return v;
}
function glissable(d, quoi) {
  d.draggable = true;
  d.ondragstart = e => { glisse = quoi; e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/plain', ''); d.classList.add('glisse'); };
  d.ondragend = () => { glisse = null; reperer(-1); dessiner(); };
}

/* Bibliothèque */
const simple = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function dessinerBiblio(l) {
  const pris = new Set(l.map(c => c.fichier)), mots = simple($('cherche').value).split(/\s+/), f = $('filtre').value, tous = $('origine').value === 'tous';
  const a = [...biblio.values()].reverse().filter(x => (tous || x.clubs.includes(club)) && mots.every(m => simple(x.nom).includes(m))
    && (!f || (f === 'libre' ? !pris.has(x.fichier) : x.type === f)));
  $('biblio').replaceChildren(...a.map(x => {
    const d = txt('div', '', 'fichier'), p = txt('button', '+', 'plus');
    p.title = 'Ajouter à la playlist'; p.setAttribute('aria-label', 'Ajouter à la playlist : ' + x.nom); p.dataset.cle = '+' + x.fichier;
    p.onclick = () => { inserer(x); $('playlist').lastChild.scrollIntoView({ block: 'nearest' }); };
    d.append(vignetteDe(x, () => ouvrirFiche(x), 'Voir en grand'), p, txt('h4', x.nom));
    if (pris.has(x.fichier)) d.append(txt('span', 'Dans la playlist', 'pris'));
    else if (!x.clubs.includes(club)) d.append(txt('span', liste(x.clubs.map(nomClub)), 'discret'));
    glissable(d, { fichier: x });
    return d;
  }));
  if (!a.length) $('biblio').append(txt('p', biblio.size && ($('cherche').value || f) ? 'Aucun fichier ne correspond.' : 'Aucun fichier. Clique sur « Ajouter des fichiers », ou fais-les glisser ici.', 'vide'));
}

/* Playlist */
function rangee(c, i, l) {
  const e = Regles.etat(c, Date.now()), q = quand(c);
  const d = txt('div', '', 'rang' + (e === 'pause' || e === 'termine' ? ' dort' : ''));
  const m = txt('div', ''), p = txt('p', '', 'discret'), b = txt('button', 'Régler', 'lien');
  if (ETATS[e]) p.append(txt('span', ETATS[e], 'etat ' + e));
  p.append(q[0].toUpperCase() + q.slice(1)); p.title = q; b.onclick = () => ouvrirReglage(c); b.setAttribute('aria-label', 'Régler : ' + c.nom);
  const h = txt('h4', c.nom); h.title = c.nom; m.append(h, p, b);
  const t = txt('label', '', 'temps');
  if (c.type === 'video') t.append(secondes(c.duree).replace(' secondes', ' s'));
  else {
    const n = Object.assign(document.createElement('input'), { type: 'number', value: c.duree, min: DUREE_MIN, max: DUREE_MAX, inputMode: 'numeric' });
    n.setAttribute('aria-label', 'Secondes à l’écran : ' + c.nom);
    // Sans redessiner la liste : un clic juste après la frappe doit tomber sur le bon bouton.
    saisieDuree(n, () => contenus.find(x => x.uid === c.uid).duree, v => { contenus = contenus.map(x => x.uid === c.uid ? { ...x, duree: v } : x); change(false); });
    t.append(n, ' s');
  }
  const o = txt('div', '', 'outils');
  const outil = (s, nom, f, classe) => { const x = txt('button', s, classe); x.title = nom; x.setAttribute('aria-label', nom + ' : ' + c.nom); x.dataset.cle = s + c.uid; x.disabled = !f; x.onclick = f; o.append(x); };
  outil('↑', 'Monter', i > 0 && (() => deplacer(c, i - 1)));
  outil('×', 'Retirer de la playlist', () => retirer(c), 'retirer');
  outil('↓', 'Descendre', i < l.length - 1 && (() => deplacer(c, i + 2)));
  d.append(txt('span', String(i + 1), 'n'), vignetteDe(c, () => voir(c.uid), 'Voir sur l’aperçu'), m, t, o);
  glissable(d, { contenu: c });
  return d;
}
// Place le contenu avant celui qui occupe la position « ou », pour ce club seulement.
function deplacer(c, ou) {
  const l = duClub(), de = l.findIndex(x => x.uid === c.uid);
  if (de >= 0) { l.splice(de, 1); if (de < ou) ou--; }
  l.splice(ou, 0, c);
  l.forEach((x, i) => { contenus.find(y => y.uid === x.uid).rangs[club] = i; });
  change();
}
function inserer(f, ou) {
  const l = duClub(), id = nouvelId(), dernier = l[l.length - 1];
  const c = { ...infosFichier(f), id, periodes: [], jours: [], h1: '', h2: '', pause: false, heure: dernier && dernier.heure || 'hd', uid: id, clubs: [club], rangs: {} };
  ranger(f, [club]); contenus.push(c); deplacer(c, ou === undefined ? l.length : ou);
}
function retirer(c) {
  const clubs = c.clubs.filter(k => k !== club);
  contenus = clubs.length ? contenus.map(x => x.uid === c.uid ? { ...x, clubs } : x) : contenus.filter(x => x.uid !== c.uid);
  change();
}
// Montre où tombera ce qu'on fait glisser ; renvoie la position.
function reperer(y) {
  const r = [...$('playlist').querySelectorAll('.rang')];
  let i = y < 0 ? -1 : r.findIndex(d => { const b = d.getBoundingClientRect(); return y < b.top + b.height / 2; });
  if (y >= 0 && i < 0) i = r.length;
  r.forEach((d, k) => { d.classList.toggle('avant', k === i); d.classList.toggle('apres', i === r.length && k === i - 1); });
  $('volet-playlist').classList.toggle('survol', y >= 0);
  return i;
}
$('volet-playlist').ondragover = e => { if (!glisse && !avecFichiers(e)) return; e.preventDefault(); reperer(e.clientY); };
$('volet-playlist').ondragleave = e => { if (!$('volet-playlist').contains(e.relatedTarget)) reperer(-1); };
$('volet-playlist').ondrop = e => {
  if (!glisse) return;
  e.preventDefault();
  const i = reperer(e.clientY), g = glisse;
  glisse = null; reperer(-1);
  if (g.contenu) deplacer(g.contenu, i); else inserer(g.fichier, i);
};

function dessinerPlanning(l) {
  const auj = Regles.moment(Date.now());
  const lundi = enDate(auj.jour);
  lundi.setUTCDate(lundi.getUTCDate() - (auj.semaine + 6) % 7 + semaine * 7);
  const jours = Array.from({ length: 28 }, (_, i) => { const d = new Date(lundi); d.setUTCDate(d.getUTCDate() + i); return { iso: d.toISOString().slice(0, 10), s: d.getUTCDay(), n: d.getUTCDate() }; });
  $('periode').textContent = 'Du ' + dateFr(jours[0].iso, COURT) + ' au ' + dateFr(jours[27].iso, COURT);
  const t = document.createElement('table'), g = document.createElement('colgroup'), h = t.createTHead().insertRow();
  const col = document.createElement('col'); col.style.width = '170px'; g.append(col); t.prepend(g);
  h.append(txt('th', ''));
  jours.forEach(j => { const c = txt('th', '', j.iso === auj.jour ? 'auj' : ''); c.append('DLMMJVS'[j.s], document.createElement('br'), String(j.n)); h.append(c); });
  const corps = t.createTBody();
  l.forEach(c => {
    const r = corps.insertRow(), th = txt('th', ''), b = txt('button', c.nom);
    b.onclick = () => ouvrirReglage(c); th.append(b); r.append(th);
    jours.forEach(j => {
      const oui = Regles.bonJour(c, j.iso, j.s), td = txt('td', '', (oui ? 'oui ' : '') + (c.pause ? 'pause ' : '') + (j.s === 1 ? 'lundi' : ''));
      td.append(document.createElement('i')); if (oui) td.title = c.nom + ', ' + quand(c); r.append(td);
    });
  });
  $('planning').replaceChildren(l.length ? t : txt('p', 'Aucun contenu pour ce club.', 'vide'));
}

const adresseTv = () => CLUBS.find(x => x.cle === club).site;
function changerTv() { $('apercu').src = 'index.html?club=' + club + '&apercu=1'; $('adresse').textContent = adresseTv(); }

/* ---------- Phrases du panneau vert ---------- */
function dessinerPhrases() {
  const p = ecrans[club].phrases;
  $('phrases').replaceChildren(...p.map((x, i) => {
    const d = txt('div', '', 'phrase');
    [['a', 'Début, en écriture fine', 60], ['b', 'Fin, en gras', 45]].forEach(([k, nom, max]) => {
      const n = Object.assign(document.createElement('input'), { type: 'text', value: x[k], maxLength: max, placeholder: nom, className: k });
      n.setAttribute('aria-label', nom + ', phrase ' + (i + 1));
      n.oninput = () => { x[k] = n.value; change(); };
      d.append(n);
    });
    const b = txt('button', 'Retirer', 'lien');
    b.setAttribute('aria-label', 'Retirer la phrase ' + (i + 1));
    b.onclick = () => { p.splice(i, 1); change(); dessinerPhrases(); };
    d.append(b);
    return d;
  }));
  if (!p.length) $('phrases').append(txt('p', 'Aucune phrase : le panneau vert montre seulement le symbole.', 'vide'));
}
$('phrase-ajouter').onclick = () => { ecrans[club].phrases.push({ a: '', b: '' }); change(); dessinerPhrases(); $('phrases').lastChild.querySelector('input').focus(); };
$('phrase-partout').onclick = () => {
  const e = ecrans[club];
  CLUBS.forEach(c => ecrans[c.cle] = { ...ecrans[c.cle], dureePhrase: e.dureePhrase, phrases: e.phrases.map(p => ({ ...p })) });
  change(); dessinerPhrases(); dire('Les mêmes phrases sont prêtes pour tous les clubs.');
};

/* ---------- Ajout d'un fichier ---------- */
function reduire(source, l, h, max) {
  const k = Math.min(1, max / Math.max(l, h)), c = document.createElement('canvas');
  c.width = Math.round(l * k); c.height = Math.round(h * k);
  const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); x.drawImage(source, 0, 0, c.width, c.height);
  return c;
}
const nouvelId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const vignette = (s, l, h) => reduire(s, l, h, 320).toDataURL('image/jpeg', .7);
const nouveau = (nom, type, ext) => ({ nom: nom.replace(/\.[^.]+$/, '').replace(/[-_\s]+/g, ' ').trim().slice(0, 60) || 'Sans nom', type, fichier: 'medias/' + nouvelId() + '.' + ext, duree: 10 });

async function preparer(f) {
  const url = URL.createObjectURL(f);
  try {
    if (f.type.startsWith('image/')) {
      const i = new Image(); i.src = url;
      await i.decode().catch(() => { throw new Error('cette image est illisible'); });
      const c = reduire(i, i.naturalWidth, i.naturalHeight, 1920);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .88));
      return [{ ...nouveau(f.name, 'image', 'jpg'), largeur: c.width, hauteur: c.height, vignette: vignette(c, c.width, c.height) }, blob];
    }
    if (!f.type.startsWith('video/')) throw new Error('choisis une image ou une vidéo');
    if (!VIDEOS[f.type]) throw new Error('la vidéo doit être au format MP4');
    if (f.size > MAX_VIDEO) throw new Error('la vidéo fait ' + mo(f.size) + ', le maximum est ' + mo(MAX_VIDEO));
    const v = document.createElement('video'); v.muted = true; v.preload = 'auto';
    const evenement = n => new Promise((ok, non) => { v.addEventListener(n, ok, { once: true }); v.onerror = () => non(new Error('cette vidéo est illisible')); setTimeout(() => non(new Error('cette vidéo est illisible')), 15000); });
    let p = evenement('loadeddata'); v.src = url; await p;
    if (!isFinite(v.duration)) { p = evenement('durationchange'); v.currentTime = 1e9; await p; }
    p = evenement('seeked'); v.currentTime = Math.min(1.5, v.duration / 2); await p;
    return [{ ...nouveau(f.name, 'video', VIDEOS[f.type]), duree: Math.max(1, Math.round(v.duration)), largeur: v.videoWidth, hauteur: v.videoHeight, vignette: vignette(v, v.videoWidth, v.videoHeight) }, f];
  } finally { URL.revokeObjectURL(url); }
}

// Les fichiers vont dans la bibliothèque, et aussi dans la playlist s'ils ont été déposés dessus.
function ajouter(fichiers, ou) {
  const cible = club;
  preparation = preparation.then(async () => {
    const refus = []; let n = 0;
    for (const f of fichiers) {
      dire('Préparation du fichier ' + (n + refus.length + 1) + ' sur ' + fichiers.length + '…', 0);
      try {
        const [c, blob] = await preparer(f);
        locaux.set(c.fichier, { blob, url: URL.createObjectURL(blob) });
        ranger(c, [cible]);
        if (ou !== undefined && cible === club) inserer(biblio.get(c.fichier), ou + n); else change();
        n++;
      } catch (e) { refus.push(f.name + ' : ' + e.message + '.'); }
    }
    dire([n ? nombre(n, 'fichier') + (n > 1 ? ' ajoutés' : ' ajouté') + (ou === undefined ? '. Clique sur + pour mettre dans la playlist.' : ' dans la playlist.') : ''].concat(refus).filter(Boolean).join('\n'), refus.length ? 15000 : 7000);
  });
}

/* ---------- Fiche d'un fichier ---------- */
let ficheDe = null;
function ouvrirFiche(f) {
  ficheDe = f;
  const v = document.createElement(f.type === 'video' ? 'video' : 'img');
  v.className = 'grand'; v.src = adresseFichier(f);
  if (f.type === 'video') { v.controls = v.muted = v.autoplay = v.loop = true; v.poster = f.vignette; }
  else { v.alt = f.nom; v.onerror = () => { v.onerror = null; v.src = f.vignette; }; }
  $('x-apercu').replaceChildren(v); $('x-nom').value = f.nom;
  const ou = CLUBS.filter(c => duClub(c.cle).some(x => x.fichier === f.fichier)).map(c => c.nom);
  $('x-infos').textContent = (f.type === 'video' ? 'Vidéo de ' + secondes(f.duree) : 'Image') + ', ' + f.largeur + ' × ' + f.hauteur + '. '
    + (!ou.length ? 'Dans aucune playlist.' : CLUBS.length > 1 ? 'Dans la playlist : ' + liste(ou) + '.' : 'Dans la playlist.');
  $('x-supprimer').textContent = 'Supprimer'; $('fiche').showModal();
}
function renommer(fichier, nom) {
  if (!nom || biblio.get(fichier).nom === nom) return;
  biblio.get(fichier).nom = nom;
  contenus = contenus.map(c => c.fichier === fichier ? { ...c, nom } : c);
}
$('fiche').addEventListener('close', () => {
  $('x-apercu').replaceChildren(); // arrête la vidéo
  if (biblio.has(ficheDe.fichier)) renommer(ficheDe.fichier, $('x-nom').value.trim());
  change();
});
$('x-ajouter').onclick = () => { inserer(ficheDe); $('fiche').close(); };
$('x-supprimer').onclick = e => {
  if (e.target.textContent === 'Supprimer') { e.target.textContent = e.target.dataset.question; return; }
  biblio.delete(ficheDe.fichier); contenus = contenus.filter(c => c.fichier !== ficheDe.fichier); $('fiche').close();
};

/* ---------- Fenêtre de réglage ---------- */
function pastille(boite, valeur, texte) {
  const l = document.createElement('label'), i = Object.assign(document.createElement('input'), { type: 'checkbox', value: valeur });
  l.append(i, txt('span', texte)); boite.append(l);
}
CLUBS.forEach(c => pastille($('r-clubs'), c.cle, c.nom));
JOURS.forEach(j => pastille($('r-jours'), j[0], j[1]));
const PLACES = [['hd', 'En haut à droite'], ['hg', 'En haut à gauche'], ['bd', 'En bas à droite'], ['bg', 'En bas à gauche'], ['bandeau', 'Bandeau vert'], ['noir', 'Bandeau noir'], ['aucune', 'Pas d’heure']];
const classePlace = p => p === 'noir' ? 'bandeau noir' : p;
PLACES.forEach(([cle, nom]) => {
  const l = document.createElement('label');
  l.append(Object.assign(document.createElement('input'), { type: 'radio', name: 'place', value: cle }), txt('span', '', 'mini ' + classePlace(cle)), nom);
  $('r-places').append(l);
});
const coches = boite => [...boite.querySelectorAll('input:checked')].map(i => i.value);

function lignePeriode(p) {
  const d = txt('div', '', 'ligne periode'), n = $('r-periodes').children.length + 1;
  [['Du', p.debut, 'début'], ['au', p.fin, 'fin']].forEach(([t, v, quoi]) => {
    const i = Object.assign(document.createElement('input'), { type: 'date', value: v });
    i.setAttribute('aria-label', 'Date de ' + quoi + ', période ' + n);
    d.append(txt('span', t), i);
  });
  const b = txt('button', 'Retirer', 'lien'); b.type = 'button';
  b.onclick = () => { d.remove(); suivreReglage(); };
  d.append(b); $('r-periodes').append(d);
  return d;
}
$('r-ajouter').onclick = () => { lignePeriode({ debut: '', fin: '' }).querySelector('input').focus(); suivreReglage(); };

function ouvrirReglage(c) {
  courant = { ...c };
  $('r-places').querySelector('[value=' + (c.heure || 'hd') + ']').checked = true; $('r-partout').checked = false;
  $('r-pause').textContent = c.pause ? 'Remettre à l’écran' : 'Mettre en pause';
  $('r-image').src = c.vignette; $('r-nom').value = c.nom;
  $('r-clubs').querySelectorAll('input').forEach(i => i.checked = c.clubs.includes(i.value));
  $('r-jours').querySelectorAll('input').forEach(i => i.checked = c.jours.includes(+i.value));
  $('r-toujours').checked = !c.periodes.length; $('r-dates').checked = !!c.periodes.length;
  $('r-periodes').replaceChildren(); c.periodes.forEach(lignePeriode);
  $('r-h1').value = c.h1; $('r-h2').value = c.h2;
  $('r-precis').checked = !!(c.jours.length || c.h1 || c.h2);
  $('c-duree').hidden = c.type === 'video'; $('r-video').hidden = c.type !== 'video';
  $('r-video').textContent = 'La vidéo est lue en entier, sans le son : ' + secondes(c.duree) + '.';
  suivreReglage(); $('reglage').showModal();
}

function suivreReglage() {
  const c = courant, dates = $('r-dates').checked, precis = $('r-precis').checked;
  if (dates && !$('r-periodes').children.length) lignePeriode({ debut: Regles.moment(Date.now()).jour, fin: '' });
  $('l-dates').hidden = !dates; $('l-precis').hidden = !precis;
  c.clubs = coches($('r-clubs')); c.nom = $('r-nom').value.trim();
  const lignes = [...$('r-periodes').children].map(d => { const [a, b] = d.querySelectorAll('input'); return { debut: a.value, fin: b.value }; });
  $('r-periodes').classList.toggle('seule', lignes.length < 2);
  c.periodes = dates ? lignes.filter(p => p.debut || p.fin).sort((a, b) => a.debut < b.debut ? -1 : a.debut > b.debut ? 1 : 0) : [];
  c.jours = precis ? coches($('r-jours')).map(Number) : []; if (c.jours.length === 7) c.jours = [];
  c.h1 = precis ? $('r-h1').value : ''; c.h2 = precis ? $('r-h2').value : '';
  c.heure = $('r-places').querySelector(':checked').value; $('r-vignette').className = 'vignette ' + classePlace(c.heure);
  montrerDuree('c-duree', c.duree);
  const erreur = !c.nom ? 'Donne un nom à ce contenu.' : !c.clubs.length ? 'Choisis au moins un club.'
    : dates && c.periodes.length < lignes.length ? 'Choisis les dates, ou retire la ligne vide.'
    : c.periodes.some(p => p.debut && p.fin && p.fin < p.debut) ? 'Une date de fin est avant sa date de début.'
    : c.h1 && c.h2 && c.h2 <= c.h1 ? 'L’heure de fin doit être après l’heure de début.' : '';
  $('r-resume').className = 'resume' + (erreur ? ' erreur' : '');
  $('r-resume').textContent = erreur || 'S’affichera sur ' + (c.clubs.length > 1 ? 'les écrans ' : 'l’écran ') + liste(c.clubs.map(nomClub)) + ' : ' + quand(c) + '.';
  $('r-ok').disabled = !!erreur;
}
$('f-reglage').addEventListener('input', suivreReglage);
$('f-reglage').addEventListener('submit', e => {
  suivreReglage();
  if ($('r-ok').disabled) { e.preventDefault(); return; }
  validerReglage();
});
function validerReglage() {
  const { nom, clubs, heure, uid } = courant, partout = $('r-partout').checked, l = duClub().map(c => c.uid);
  // Dans un club ajouté, le contenu se place à la fin.
  courant.rangs = Object.fromEntries(clubs.map(k => [k, contenus.find(c => c.uid === uid).clubs.includes(k) ? courant.rangs[k] : duClub(k).length]));
  contenus = contenus.map(c => c.uid === uid ? courant : partout && l.includes(c.uid) ? { ...c, heure } : c);
  ranger(courant, clubs); renommer(courant.fichier, nom); change(); voir(uid);
}
$('r-annuler').onclick = () => $('reglage').close();
$('r-retirer').onclick = () => { retirer(contenus.find(c => c.uid === courant.uid)); $('reglage').close(); };
$('r-pause').onclick = () => { modifier(contenus.find(c => c.uid === courant.uid), { pause: !courant.pause }); $('reglage').close(); };
/* Durées en secondes : à écrire dans la case, ou avec − et +. */
const DUREE_MIN = 5, DUREE_MAX = 3600;
function montrerDuree(id, v, force) {
  const i = $(id).querySelector('input');
  if (force || document.activeElement !== i) i.value = v; // ne pas gêner la frappe
  $(id).querySelector('span').textContent = 'secondes' + (v >= 60 ? ' (' + secondes(v) + ')' : '');
}
function saisieDuree(i, lire, ecrire) {
  i.onfocus = () => i.select();
  i.onchange = () => { const v = Math.round(i.valueAsNumber); if (v) ecrire(Math.min(DUREE_MAX, Math.max(DUREE_MIN, v))); i.value = lire(); };
}
function compteur(id, lire, ecrire) {
  const [moins, plus] = $(id).querySelectorAll('button'), i = $(id).querySelector('input');
  const regler = v => { ecrire(Math.min(DUREE_MAX, Math.max(DUREE_MIN, Math.round(v)))); montrerDuree(id, lire(), true); };
  moins.onclick = () => regler(lire() - 5); plus.onclick = () => regler(lire() + 5);
  i.oninput = () => { const v = Math.round(i.valueAsNumber); if (v >= DUREE_MIN && v <= DUREE_MAX) ecrire(v); };
  i.onchange = () => regler(i.value === '' ? lire() : i.valueAsNumber);
  i.onfocus = () => i.select();
}
compteur('c-duree', () => courant.duree, v => { courant.duree = v; suivreReglage(); });
saisieDuree($('t-horloge'), () => ecrans[club].horloge, v => { ecrans[club].horloge = v; change(false); });
compteur('c-phrase', () => ecrans[club].dureePhrase, v => { ecrans[club].dureePhrase = v; change(); });

/* ---------- Boutons ---------- */
$('depot').onclick = () => $('fichier').click();
$('fichier').onchange = e => { ajouter([...e.target.files]); e.target.value = ''; };
const avecFichiers = e => [...e.dataTransfer.types].includes('Files');
const survol = oui => $('volet-biblio').classList.toggle('survol', oui);
addEventListener('dragover', e => { if (avecFichiers(e)) { e.preventDefault(); survol(!$('volet-playlist').contains(e.target)); } });
addEventListener('dragleave', e => { if (!e.relatedTarget) { survol(false); reperer(-1); } });
addEventListener('drop', e => {
  if (!avecFichiers(e)) return;
  e.preventDefault(); survol(false);
  const ou = $('volet-playlist').contains(e.target) ? reperer(e.clientY) : undefined;
  reperer(-1);
  if (!$('app').hidden && !document.querySelector('dialog[open]')) ajouter([...e.dataTransfer.files], ou);
});
$('cherche').oninput = $('filtre').onchange = $('origine').onchange = () => dessinerBiblio(duClub());
for (const v of ['liste', 'planning', 'phrases']) $('v-' + v).onclick = () => { vue = v; dessiner(); };
$('avant').onclick = () => { semaine--; dessiner(); };
$('apres').onclick = () => { semaine++; dessiner(); };
$('aujourdhui').onclick = () => { semaine = 0; dessiner(); };
$('ouvrir').onclick = () => open(adresseTv());
$('envoyer').onclick = envoyer;
$('annuler-tout').onclick = () => { if (confirm('Annuler toutes les modifications pas encore envoyées ?')) charger().catch(e => dire('Échec : ' + e.message + '.')); };
addEventListener('beforeunload', e => { if (!$('app').hidden && (envoiEnCours || modifies().length)) e.preventDefault(); });

/* ---------- Connexion ---------- */
const MEMOIRE = 'kcm-ecrans:' + CONFIG.depot; // tous nos sites partagent la même adresse kcmtc.github.io
const depotsUtiles = [...new Set([CONFIG.depot, ...CLUBS.map(c => c.depot)])].map(d => d.split('/')[1]);
$('i-depots').textContent = liste(depotsUtiles);
$('nom-site').textContent = CLUBS.length > 1 ? 'Tous les clubs' : CLUBS[0].nom;
// Sur le site d'un seul club, pas de choix de club.
$('clubs').hidden = $('origine').hidden = $('choix-clubs').hidden = $('phrase-partout').hidden = CLUBS.length < 2;
$('origine').append(new Option('De ce club', 'club'), new Option('De tous les clubs', 'tous'));
$('x-supprimer').dataset.question = CLUBS.length > 1 ? 'Supprimer de tous les clubs ?' : 'Confirmer la suppression';
let acces = null;
const montrerInstallation = oui => { $('f-installation').hidden = !oui; $('f-connexion').hidden = oui; $('i-retour').hidden = !acces; };
const erreurConnexion = m => { $('c-erreur').textContent = m; $('c-erreur').hidden = !m; };

async function entrer(jeton) {
  GitHub.utiliser(jeton);
  await charger();
  sessionStorage.setItem(MEMOIRE, jeton); // oublié à la fermeture de l'onglet
  $('connexion').hidden = true; $('app').hidden = false;
}
async function occuper(form, f) {
  const b = form.querySelector('.btn'), t = b.textContent;
  b.disabled = true; b.textContent = 'Un instant…'; erreurConnexion('');
  try { await f(); } catch (e) { GitHub.utiliser(''); erreurConnexion(e.message[0].toUpperCase() + e.message.slice(1) + '.'); }
  b.disabled = false; b.textContent = t;
}
$('f-connexion').onsubmit = e => {
  e.preventDefault();
  occuper(e.target, async () => { await entrer(await GitHub.dechiffrer($('mdp').value, acces)); $('mdp').value = ''; });
};
$('f-installation').onsubmit = e => {
  e.preventDefault();
  occuper(e.target, async () => {
    const jeton = $('i-cle').value.trim(), mdp = $('i-mdp').value;
    // Une clé « classique » ouvrirait tout le compte : on n'accepte que les clés limitées à certains dépôts.
    if (!jeton.startsWith('github_pat_')) throw new Error('cette clé n’est pas du bon type, elle doit commencer par « github_pat_ »');
    if (mdp.length < 14) throw new Error('le mot de passe doit faire au moins 14 caractères');
    if (mdp !== $('i-mdp2').value) throw new Error('les deux mots de passe sont différents');
    GitHub.utiliser(jeton);
    const a = await GitHub.chiffrer(mdp, jeton);
    await GitHub.envoyer(CONFIG.depot, 'Accès à la gestion', async () => ({ 'acces.json': JSON.stringify(a) + '\n' }));
    acces = a;
    await entrer(jeton);
    $('i-cle').value = $('i-mdp').value = $('i-mdp2').value = '';
  });
};
$('vers-installation').onclick = () => montrerInstallation(true);
$('i-retour').onclick = () => montrerInstallation(false);
$('sortir').onclick = () => { sessionStorage.removeItem(MEMOIRE); location.reload(); };

(async () => {
  const jeton = sessionStorage.getItem(MEMOIRE);
  try {
    if (jeton) { try { return await entrer(jeton); } catch (e) { sessionStorage.removeItem(MEMOIRE); GitHub.utiliser(''); } }
    const r = await fetch('acces.json', { cache: 'no-cache' });
    const t = r.ok ? await r.text() : await GitHub.texte(CONFIG.depot, 'acces.json');
    acces = t ? JSON.parse(t) : null;
    montrerInstallation(!acces);
  } catch (e) { erreurConnexion('Connexion impossible : ' + e.message + '. Recharge la page.'); }
})();
setInterval(() => { if (!$('app').hidden && !document.querySelector('dialog[open]') && !$('playlist').contains(document.activeElement)) dessiner(); }, 60000);
}
