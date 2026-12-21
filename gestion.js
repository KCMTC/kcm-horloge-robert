{
const $ = id => document.getElementById(id);
const txt = (balise, texte, classe) => Object.assign(document.createElement(balise), { textContent: texte, className: classe || '' });
const JOURS = [[1, 'Lundi'], [2, 'Mardi'], [3, 'Mercredi'], [4, 'Jeudi'], [5, 'Vendredi'], [6, 'Samedi'], [0, 'Dimanche']];
const CLUBS = CONFIG.clubs, MAX_VIDEO = 35 * 1048576, ESPACE = 1073741824;
const VIDEOS = { 'video/mp4': 'mp4', 'video/webm': 'webm' };

/* Le brouillon : tout ce qui est modifié ici reste dans la page jusqu'à « Envoyer sur les TV ». */
let contenus = [];             // { uid, clubs: [...], + ce qui est écrit dans ecran.json }
let ecrans = {};               // cle du club -> { horloge, dureePhrase, phrases }
let enLigne = {}, brut = {};   // cle du club -> version envoyée (comparable / texte exact)
const locaux = new Map();      // fichier -> { blob, url } ajouté depuis cette page

let club = CLUBS[0].cle, vue = 'liste', semaine = 0, envoiEnCours = false;
let courant = null, blobCourant = null, attente = [], refus = [];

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
const ETATS = { ecran: 'Diffusé en ce moment', avenir: 'Programmé', termine: 'Terminé', horaire: 'Pas à cette heure-ci', pause: 'En pause' };

let tMessage;
function dire(m, duree = 7000) {
  $('message').textContent = m; $('message').hidden = false;
  clearTimeout(tMessage); if (duree) tMessage = setTimeout(() => $('message').hidden = true, duree);
}

/* ---------- Lecture et brouillon ---------- */
const duClub = (cle = club) => contenus.filter(c => c.clubs.includes(cle)).sort((a, b) => a.rang - b.rang);
const donneesClub = cle => ({ ...ecrans[cle], contenus: duClub(cle).map(({ uid, clubs, ...c }) => c) });
const comparable = cle => JSON.stringify(donneesClub(cle));
const modifies = () => CLUBS.filter(c => comparable(c.cle) !== enLigne[c.cle]);
const cheminEcran = c => c.dossier + 'ecran.json';

async function charger() {
  const textes = await Promise.all(CLUBS.map(c => GitHub.texte(c.depot, cheminEcran(c))));
  contenus = [];
  CLUBS.forEach((c, i) => {
    const d = textes[i] ? JSON.parse(textes[i]) : { horloge: 20, dureePhrase: 20, phrases: Regles.PHRASES.map(p => ({ ...p })), contenus: [] };
    brut[c.cle] = textes[i];
    ecrans[c.cle] = { horloge: d.horloge, dureePhrase: d.dureePhrase, phrases: d.phrases };
    // Un même contenu réglé pareil dans plusieurs clubs n'apparaît qu'une fois, avec plusieurs clubs cochés.
    for (const x of d.contenus) {
      const meme = contenus.find(({ uid, clubs, ...reste }) => JSON.stringify(reste) === JSON.stringify(x));
      if (meme) meme.clubs.push(c.cle);
      else contenus.push({ ...x, uid: x.id + '/' + c.cle, clubs: [c.cle] });
    }
  });
  CLUBS.forEach(c => enLigne[c.cle] = comparable(c.cle));
  dessiner(); dessinerPhrases(); changerTv(); espace();
}

function modifier(c, plus) { contenus = contenus.map(x => x.uid === c.uid ? { ...x, ...plus } : x); change(); }
function change() { dessiner(); $('apercu').contentWindow.postMessage({ change: 1 }, location.origin); }

// Utilisées par l'aperçu (index.html dans le cadre)
window.ecranBrouillon = cle => ({ ...ecrans[cle], contenus: duClub(cle).map(c => ({ ...c, id: c.uid })) });
window.adresseFichier = c => {
  const l = locaux.get(c.fichier), x = CLUBS.find(k => c.clubs.includes(k.cle));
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
          const d = donneesClub(c.cle), utiles = new Set(d.contenus.map(x => c.dossier + x.fichier));
          f[cheminEcran(c)] = nouveauBrut[c.cle] = JSON.stringify(d, null, 1) + '\n';
          for (const x of d.contenus) {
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
function dessiner() {
  const mod = modifies();
  $('clubs').replaceChildren(...CLUBS.map(c => {
    const b = txt('button', c.nom, 'club');
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', c.cle === club);
    b.onclick = () => { club = c.cle; changerTv(); dessiner(); dessinerPhrases(); };
    return b;
  }));
  $('envoi').hidden = !mod.length;
  $('envoi-texte').textContent = envoiEnCours ? 'Envoi en cours, garde cette page ouverte…' : 'Pas encore sur les TV : ' + liste(mod.map(c => c.nom));
  $('envoyer').disabled = $('annuler-tout').disabled = envoiEnCours;
  const l = duClub();
  $('titre').textContent = 'Écran : ' + nomClub(club);
  for (const v of ['liste', 'planning', 'phrases']) {
    $('v-' + v).setAttribute('aria-pressed', vue === v);
    $('bloc-' + v).hidden = vue !== v;
  }
  $('bloc-liste').replaceChildren(...(l.length ? l.map(carte) : [txt('p', 'Aucun contenu pour ce club : la TV affiche seulement l’horloge.', 'vide')]));
  dessinerPlanning(l);
  montrerDuree('c-horloge', ecrans[club].horloge);
  montrerDuree('c-phrase', ecrans[club].dureePhrase);
}

function carte(c, i, l) {
  const e = Regles.etat(c, Date.now());
  const d = txt('div', '', 'carte' + (e === 'pause' || e === 'termine' ? ' dort' : ''));
  const v = txt('div', '', 'vignette');
  v.append(Object.assign(new Image(), { src: c.vignette, alt: '' }), txt('span', (c.type === 'video' ? 'Vidéo ' : '') + secondes(c.duree).replace(' secondes', ' s')));
  const m = txt('div', ''), a = txt('div', '', 'actions');
  const action = (t, f) => { const b = txt('button', t, 'lien'); b.onclick = f; a.append(b); };
  action('Modifier', () => ouvrirReglage(c));
  action('Voir sur l’aperçu', () => { $('apercu').contentWindow.postMessage({ voir: c.uid }, location.origin); $('apercu').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
  action(c.pause ? 'Remettre à l’écran' : 'Mettre en pause', () => modifier(c, { pause: !c.pause }));
  const q = quand(c);
  m.append(txt('span', ETATS[e], 'etat ' + e), txt('h3', c.nom), txt('p', q[0].toUpperCase() + q.slice(1), 'discret'), a);
  const o = txt('div', '', 'ordre');
  [['↑', 'Passer avant', -1], ['↓', 'Passer après', 1]].forEach(([s, t, sens]) => {
    const b = txt('button', s), autre = l[i + sens];
    b.title = t; b.setAttribute('aria-label', t + ' : ' + c.nom); b.disabled = !autre;
    b.onclick = () => { modifier(c, { rang: autre.rang }); modifier(autre, { rang: c.rang }); };
    o.append(b);
  });
  d.append(v, m, o);
  return d;
}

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
const vignette = (s, l, h) => reduire(s, l, h, 320).toDataURL('image/jpeg', .7);
function nouveau(nom, type, ext) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return { uid: id, id, nom: nom.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 60), type, fichier: 'medias/' + id + '.' + ext,
    duree: 10, clubs: [club], periodes: [], jours: [], h1: '', h2: '', pause: false, rang: Date.now() };
}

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

function ajouter(fichiers) { refus = []; attente.push(...fichiers); suivant(); }
async function suivant() {
  if ($('reglage').open || !attente.length) return;
  const f = attente.shift();
  if (!refus.length) dire('Préparation de ' + f.name + '…');
  try { const [c, blob] = await preparer(f); if (!refus.length) $('message').hidden = true; ouvrirReglage(c, blob); }
  catch (e) { refus.push(f.name + ' : ' + e.message + '.'); dire(refus.join('\n')); suivant(); }
}

/* ---------- Fenêtre de réglage ---------- */
function pastille(boite, valeur, texte) {
  const l = document.createElement('label'), i = Object.assign(document.createElement('input'), { type: 'checkbox', value: valeur });
  l.append(i, txt('span', texte)); boite.append(l);
}
CLUBS.forEach(c => pastille($('r-clubs'), c.cle, c.nom));
JOURS.forEach(j => pastille($('r-jours'), j[0], j[1]));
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

function ouvrirReglage(c, blob) {
  courant = { ...c }; blobCourant = blob || null;
  $('r-image').src = c.vignette; $('r-nom').value = c.nom;
  $('r-clubs').querySelectorAll('input').forEach(i => i.checked = c.clubs.includes(i.value));
  $('r-jours').querySelectorAll('input').forEach(i => i.checked = c.jours.includes(+i.value));
  $('r-toujours').checked = !c.periodes.length; $('r-dates').checked = !!c.periodes.length;
  $('r-periodes').replaceChildren(); c.periodes.forEach(lignePeriode);
  $('r-h1').value = c.h1; $('r-h2').value = c.h2;
  $('r-precis').checked = !!(c.jours.length || c.h1 || c.h2);
  $('c-duree').hidden = c.type === 'video'; $('r-video').hidden = c.type !== 'video';
  $('r-video').textContent = 'La vidéo est lue en entier, sans le son : ' + secondes(c.duree) + '.';
  $('r-supprimer').hidden = !!blob; $('r-supprimer').textContent = 'Supprimer';
  $('r-ok').textContent = blob ? 'Ajouter' : 'Valider';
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
  if (blobCourant) { locaux.set(courant.fichier, { blob: blobCourant, url: URL.createObjectURL(blobCourant) }); contenus.push(courant); change(); }
  else modifier(courant, courant);
});
$('reglage').addEventListener('close', () => setTimeout(suivant, 300));
$('r-annuler').onclick = () => $('reglage').close();
$('r-supprimer').onclick = e => {
  if (e.target.textContent === 'Supprimer') { e.target.textContent = e.target.dataset.question; return; }
  contenus = contenus.filter(c => c.uid !== courant.uid); change(); $('reglage').close();
};
/* Durées en secondes : à écrire dans la case, ou avec − et +. */
const DUREE_MIN = 5, DUREE_MAX = 3600;
function montrerDuree(id, v, force) {
  const i = $(id).querySelector('input');
  if (force || document.activeElement !== i) i.value = v; // ne pas gêner la frappe
  $(id).querySelector('span').textContent = 'secondes' + (v >= 60 ? ' (' + secondes(v) + ')' : '');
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
compteur('c-horloge', () => ecrans[club].horloge, v => { ecrans[club].horloge = v; change(); });
compteur('c-phrase', () => ecrans[club].dureePhrase, v => { ecrans[club].dureePhrase = v; change(); });

/* ---------- Boutons ---------- */
$('depot').onclick = () => $('fichier').click();
$('fichier').onchange = e => { ajouter([...e.target.files]); e.target.value = ''; };
addEventListener('dragover', e => { e.preventDefault(); $('depot').classList.add('survol'); });
addEventListener('dragleave', () => $('depot').classList.remove('survol'));
addEventListener('drop', e => { e.preventDefault(); $('depot').classList.remove('survol'); if (!$('app').hidden) ajouter([...e.dataTransfer.files]); });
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
$('clubs').hidden = $('choix-clubs').hidden = $('phrase-partout').hidden = CLUBS.length < 2;
$('r-supprimer').dataset.question = CLUBS.length > 1 ? 'Supprimer de tous les clubs ?' : 'Confirmer la suppression';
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
setInterval(() => { if (!$('app').hidden && !$('reglage').open) dessiner(); }, 60000);
}
