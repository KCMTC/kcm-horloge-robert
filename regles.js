/* Règles communes à l'écran TV et à la gestion. Code simple exprès : lu par les vieux navigateurs de TV. */
var Regles = (function () {
  'use strict';

  // Phrases de la charte Keepcool 2026 : a = début léger, b = fin en gras.
  var PHRASES = [
    { a: 'Le bon chrono, c’est', b: 'ton chrono.' },
    { a: 'Ici, tu bouges', b: 'à ton rythme.' },
    { a: 'Venir, c’est', b: 'déjà gagner.' },
    { a: 'Chaque séance compte,', b: 'même la plus courte.' },
    { a: 'Ici, ton objectif', b: 'suffit.' },
    { a: 'Commencer, c’est', b: 'déjà progresser.' }
  ];

  // Moment en heure de Martinique (UTC-4 toute l'année) : { jour: '2026-12-21', semaine: 1, heure: '09:30' }
  function moment(ms) {
    var iso = new Date(ms - 4 * 3600000).toISOString();
    return { jour: iso.slice(0, 10), semaine: new Date(iso).getUTCDay(), heure: iso.slice(11, 16) };
  }

  // periodes : [{ debut, fin }], bornes comprises, vides = sans limite. Aucune période = tout le temps.
  function dansPeriode(c, jour) {
    if (!c.periodes.length) return true;
    return c.periodes.some(function (p) { return !(p.debut && jour < p.debut) && !(p.fin && jour > p.fin); });
  }
  function bonJour(c, jour, semaine) {
    return dansPeriode(c, jour) && (!c.jours.length || c.jours.indexOf(semaine) >= 0);
  }

  // 'pause', 'avenir', 'termine', 'horaire' (dans la période, mais pas à cet instant) ou 'ecran'
  function etat(c, ms) {
    var m = moment(ms);
    if (c.pause) return 'pause';
    if (!dansPeriode(c, m.jour)) {
      return c.periodes.some(function (p) { return p.debut && p.debut > m.jour; }) ? 'avenir' : 'termine';
    }
    if (!bonJour(c, m.jour, m.semaine)) return 'horaire';
    if (c.h1 && m.heure < c.h1 || c.h2 && m.heure >= c.h2) return 'horaire';
    return 'ecran';
  }

  return { PHRASES: PHRASES, moment: moment, bonJour: bonJour, etat: etat };
})();
