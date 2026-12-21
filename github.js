/* Lecture et écriture dans les dépôts GitHub, et protection de la clé par mot de passe.
   La clé GitHub n'est jamais enregistrée en clair : acces.json ne contient que sa version chiffrée. */
const GitHub = (() => {
  const API = 'https://api.github.com/', TOURS = 600000;
  let cle = '';

  async function appel(chemin, { method = 'GET', corps, brut, jeton = cle } = {}) {
    const r = await fetch(API + chemin, {
      method, cache: 'no-store',
      headers: { Accept: brut ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', ...(jeton ? { Authorization: 'Bearer ' + jeton } : {}) },
      body: corps ? JSON.stringify(corps) : undefined
    }).catch(() => { throw new Error('pas de connexion à GitHub'); });
    if (r.ok) return r;
    const e = new Error(r.status === 401 ? 'la clé GitHub a expiré ou a été supprimée'
      : r.status === 403 ? 'GitHub refuse l’accès (clé sans autorisation sur ce dépôt, ou trop de demandes)'
      : r.status === 404 ? 'dépôt ou fichier introuvable' : 'GitHub répond « erreur ' + r.status + ' »');
    e.code = r.status;
    throw e;
  }
  const json = async (chemin, o) => (await appel(chemin, o)).json();

  // Contenu texte d'un fichier, ou null s'il n'existe pas.
  async function texte(depot, chemin) {
    try { return await (await appel(`repos/${depot}/contents/${chemin}`, { brut: true })).text(); }
    catch (e) { if (e.code === 404) return null; throw e; }
  }
  const fichier = async (depot, chemin) => (await appel(`repos/${depot}/contents/${chemin}`, { brut: true })).blob();

  const base64 = blob => new Promise((ok, non) => {
    const l = new FileReader();
    l.onload = () => ok(l.result.slice(l.result.indexOf(',') + 1));
    l.onerror = () => non(new Error('fichier illisible'));
    l.readAsDataURL(blob);
  });

  /* Un seul envoi groupé. preparer(chemins existants) renvoie { chemin: texte | Blob | null (supprimer) }. */
  async function envoyer(depot, message, preparer, progres = () => {}) {
    const deja = new Map(); // fichiers déjà montés si l'envoi doit être refait
    for (let essai = 1; ; essai++) {
      const tete = (await json(`repos/${depot}/git/ref/heads/main`)).object.sha;
      const arbre = (await json(`repos/${depot}/git/commits/${tete}`)).tree.sha;
      const existants = (await json(`repos/${depot}/git/trees/${arbre}?recursive=1`)).tree.filter(f => f.type === 'blob').map(f => f.path);
      const fichiers = Object.entries(await preparer(existants)), tree = [];
      const lourds = new Set(fichiers.filter(f => f[1] instanceof Blob).map(f => f[1])).size;
      for (const [path, v] of fichiers) {
        const f = { path, mode: '100644', type: 'blob' };
        if (v === null) f.sha = null;
        else if (typeof v === 'string') f.content = v;
        else {
          if (!deja.has(v)) {
            progres(deja.size + 1, lourds);
            deja.set(v, (await json(`repos/${depot}/git/blobs`, { method: 'POST', corps: { content: await base64(v), encoding: 'base64' } })).sha);
          }
          f.sha = deja.get(v);
        }
        tree.push(f);
      }
      const nouvel = await json(`repos/${depot}/git/trees`, { method: 'POST', corps: { base_tree: arbre, tree } });
      const commit = await json(`repos/${depot}/git/commits`, { method: 'POST', corps: { message, tree: nouvel.sha, parents: [tete] } });
      try {
        await appel(`repos/${depot}/git/refs/heads/main`, { method: 'PATCH', corps: { sha: commit.sha } });
        return;
      } catch (e) { if (essai === 3 || ![409, 422].includes(e.code)) throw e; } // un autre envoi est passé avant
    }
  }

  /* ---------- Mot de passe ---------- */
  const enTexte = o => btoa(String.fromCharCode(...new Uint8Array(o)));
  const enOctets = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
  async function deriver(mdp, sel, tours) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(mdp), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: sel, iterations: tours }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function chiffrer(mdp, jeton) {
    const sel = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriver(mdp, sel, TOURS), new TextEncoder().encode(jeton));
    return { sel: enTexte(sel), iv: enTexte(iv), tours: TOURS, cle: enTexte(c) };
  }
  async function dechiffrer(mdp, a) {
    try {
      const d = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: enOctets(a.iv) }, await deriver(mdp, enOctets(a.sel), a.tours), enOctets(a.cle));
      return new TextDecoder().decode(d);
    } catch (e) { throw new Error('mot de passe incorrect'); }
  }

  return { json, texte, fichier, envoyer, chiffrer, dechiffrer, utiliser: j => { cle = j; } };
})();
