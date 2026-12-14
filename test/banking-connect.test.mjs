/**
 * Banking-Formular „Bank verbinden" (20.10.2026): beide Banken wählbar,
 * KSK-Anfrage unverändert gegenüber dem erfolgreichen Verbinden vom
 * 20.10.2026, 11:11. Ohne Browser und ohne Bankkontakt: die Datei wird in
 * einem leeren Kontext geladen, Alpine wird nur so weit nachgestellt, wie
 * die Registrierung es braucht.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function lade() {
  let komponente = null;
  const kontext = {
    ENDPOINT_MAP: {},
    console,
    approvalMutation: async () => ({}),
    document: { addEventListener: (_e, fn) => fn() },
    Alpine: { data: (_name, fabrik) => { komponente = fabrik(); }, store: () => ({}) },
    window: {}, setTimeout, clearTimeout,
  };
  vm.createContext(kontext);
  const code = readFileSync(new URL('../public/js/banking-connect.js', import.meta.url), 'utf8');
  vm.runInContext(code + '\n;globalThis.__f = { bankingConnectFormHtml, bankingVerbindenBody, BANKING_BANKEN, bankingFreigabeHinweis };', kontext);
  return { ...kontext.__f, komponente };
}

test('Formular bietet KSK und Volksbank an, nichts ist gesperrt', () => {
  const { bankingConnectFormHtml } = lade();
  const html = bankingConnectFormHtml();
  assert.match(html, /<option value="64350070">Kreissparkasse Tuttlingen \(64350070\)<\/option>/);
  assert.match(html, /<option value="64390130">Volksbank Schwarzwald-Donau-Neckar eG \(64390130\)<\/option>/);
  assert.doesNotMatch(html, /Weitere Banken werden später unterstützt/);
  assert.doesNotMatch(html, /x-model="blz" disabled/);
});

test('KSK-Anfrage ist Feld für Feld dieselbe wie vor der Änderung', () => {
  const { bankingVerbindenBody } = lade();
  assert.deepEqual(
    { ...bankingVerbindenBody('64350070', 'KENNUNG', 'GEHEIM', 'pushTAN1') },
    {
      blz: '64350070',
      bank_name: 'Kreissparkasse Tuttlingen',
      fints_url: 'https://banking-bw1.s-fints-pt-bw.de/fints30',
      user_id: 'KENNUNG',
      pin: 'GEHEIM',
      tan_medium: 'pushTAN1',
    });
});

test('Volksbank: Adresse hinterlegt, SecureGo plus, eigener Platzhalter', () => {
  const { bankingVerbindenBody, komponente } = lade();
  const body = bankingVerbindenBody('64390130', 'ALIAS', 'GEHEIM', 'SecureGo');
  assert.equal(body.fints_url, 'https://fints1.atruvia.de/cgi-bin/hbciservlet');
  assert.equal(body.bank_name, 'Volksbank Schwarzwald-Donau-Neckar eG');

  komponente.blz = '64390130';
  komponente.bankGewechselt();
  assert.equal(komponente.tanMedium, 'SecureGo');
  // Array aus dem vm-Kontext: über JSON vergleichen (anderes Realm)
  assert.equal(JSON.stringify(komponente.tanVerfahrenListe.map(v => v.label)), JSON.stringify(['SecureGo plus (App-Freigabe)']));
  assert.equal(komponente.anmeldePlatzhalter, 'VR-NetKey oder Alias');
  assert.match(komponente.freigabeHinweis, /SecureGo plus App/);
});

test('Zurück zur KSK stellt S-pushTAN wieder ein', () => {
  const { komponente } = lade();
  komponente.blz = '64390130';
  komponente.bankGewechselt();
  komponente.blz = '64350070';
  komponente.bankGewechselt();
  assert.equal(komponente.tanMedium, 'pushTAN1');
  assert.equal(komponente.anmeldePlatzhalter, 'Benutzerkennung');
  assert.match(komponente.freigabeHinweis, /S-pushTAN App/);
});

test('unbekannte BLZ fällt auf die KSK zurück, nie auf eine freie Adresse', () => {
  const { bankingVerbindenBody } = lade();
  assert.equal(bankingVerbindenBody('99999999', 'u', 'p', 'x').blz, '64350070');
});

/* Abruf nach dem Verbinden (23.10.2026): Statusabfrage mit nachgestellten
   Zeitgebern — jeder setTimeout-Aufruf wird gesammelt und von Hand ausgelöst. */
function ladeMitAbruf(phasen) {
  let komponente = null;
  const zeitgeber = [];
  const abfragen = [];
  const kontext = {
    ENDPOINT_MAP: {}, console, approvalMutation: async () => ({}),
    document: { addEventListener: (_e, fn) => fn() },
    Alpine: {
      data: (_name, fabrik) => { komponente = fabrik(); },
      store: () => ({ fetch: async (url) => { abfragen.push(url); return { ok: true, json: async () => ({ phase: phasen.shift() }) }; } }),
    },
    window: {}, setTimeout: (fn) => { zeitgeber.push(fn); return zeitgeber.length; }, clearTimeout: () => {},
  };
  vm.createContext(kontext);
  vm.runInContext(readFileSync(new URL('../public/js/banking-connect.js', import.meta.url), 'utf8'), kontext);
  return { komponente, zeitgeber, abfragen };
}

const warte = () => new Promise(r => setImmediate(r));

test('nach dem Verbinden: Hinweis zur zweiten Freigabe, solange die Bank wartet, danach Übersicht', async () => {
  const { komponente, zeitgeber, abfragen } = ladeMitAbruf(['laeuft', 'warte_auf_freigabe', 'warte_auf_freigabe', 'fertig']);
  let uebersicht = 0;
  komponente.loadOverview = () => { uebersicht++; };
  komponente.sessionId = 21;
  komponente.view = 'connect';
  komponente.beobachteAbruf();
  const gesehen = [];
  for (let i = 0; i < 4; i++) {
    await warte();
    gesehen.push(komponente.abrufPhase);
    if (i < 3) zeitgeber.shift()();
  }
  assert.deepEqual(gesehen, ['laeuft', 'warte_auf_freigabe', 'warte_auf_freigabe', 'fertig']);
  assert.equal(abfragen[0], '/api/banking/abruf-status/21');
  zeitgeber.shift()();   // Weiterleitung nach „fertig"
  assert.equal(komponente.view, 'overview');
  assert.equal(uebersicht, 1);
  assert.equal(komponente.abrufPhase, null);
});

test('Formular zeigt den Freigabe-Hinweis genau in der Phase „warte_auf_freigabe"', () => {
  const { bankingConnectFormHtml } = lade();
  const html = bankingConnectFormHtml();
  assert.match(html, /x-show="abrufPhase === 'warte_auf_freigabe'"[^>]*>\s*<div x-text="abrufHinweis"><\/div>/);
  assert.match(html, /x-show="abrufAbbrechbar"[\s\S]*@click="abrufAbbrechen\(\)"/);
});

test('Hinweistext: Freigabe n von m – Konto …xxxx', () => {
  const { bankingFreigabeHinweis } = lade();
  assert.equal(bankingFreigabeHinweis({ phase: 'warte_auf_freigabe', n: 2, m: 8, konto: '0133' }),
    'Freigabe 2 von 8 in der App bestätigen – Konto …0133');
  assert.equal(bankingFreigabeHinweis({ phase: 'laeuft', n: 2, m: 8, konto: '0133' }), '');
  assert.equal(bankingFreigabeHinweis({ phase: 'warte_auf_freigabe' }), 'Freigabe in der App bestätigen');
});

test('Kennung wird ohne Leerraum gesendet, PIN unverändert', () => {
  const { bankingVerbindenBody } = lade();
  const body = bankingVerbindenBody('64350070', ' KENNUNG\u00A0\t', ' GEHEIM ', 'pushTAN1');
  assert.equal(body.user_id, 'KENNUNG');
  assert.equal(body.pin, ' GEHEIM ');
});

test('Formulartext beschreibt die verschlüsselte Speicherung der PIN', () => {
  const { bankingConnectFormHtml } = lade();
  const html = bankingConnectFormHtml();
  assert.match(html, /PIN wird verschlüsselt übertragen und verschlüsselt gespeichert/);
  assert.doesNotMatch(html, /nicht gespeichert/);
});

test('Abbrechen während der Freigaben schickt DELETE an die Sitzung, einmal', async () => {
  const aufrufe = [];
  let komponente = null;
  const kontext = {
    ENDPOINT_MAP: {}, console, approvalMutation: async () => ({}),
    document: { addEventListener: (_e, fn) => fn() },
    Alpine: { data: (_n, f) => { komponente = f(); }, store: () => ({ fetch: async (url, opt) => { aufrufe.push([url, opt && opt.method]); return { ok: true }; } }) },
    window: {}, setTimeout, clearTimeout,
  };
  vm.createContext(kontext);
  vm.runInContext(readFileSync(new URL('../public/js/banking-connect.js', import.meta.url), 'utf8'), kontext);
  komponente.sessionId = 25;
  komponente.abrufAbbrechbar = true;
  await komponente.abrufAbbrechen();
  await komponente.abrufAbbrechen();
  assert.deepEqual(aufrufe, [['/api/banking/session/25', 'DELETE']]);
  assert.equal(komponente.abrufAbbrechbar, false);
  assert.equal(komponente.abrufAbbruchGesendet, true);
});

test('Ansicht inzwischen gewechselt: keine Weiterleitung', async () => {
  const { komponente, zeitgeber } = ladeMitAbruf(['fertig']);
  komponente.loadOverview = () => { throw new Error('darf nicht laufen'); };
  komponente.sessionId = 22;
  komponente.view = 'connect';
  komponente.beobachteAbruf();
  await warte();
  komponente.view = 'accounts';
  zeitgeber.shift()();
  assert.equal(komponente.view, 'accounts');
});

/* Paket Abend 23.10.2026: Darlehen getrennt, neu gemeldete Konten getrennt. */
function kontenKomponente() {
  const { komponente } = lade();
  komponente.accounts = [
    { id: 1, status: 'active', accountType: 'giro', currency: 'EUR', currentBalance: 1000 },
    { id: 2, status: 'active', accountType: 'darlehen', currency: 'EUR', currentBalance: -638625.53 },
    { id: 3, status: 'archived', accountType: 'kaution', currency: 'EUR', currentBalance: 3580 },
    { id: 4, status: 'neu', accountType: null, currency: 'EUR', currentBalance: 50 },
  ];
  return komponente;
}

test('Darlehen zählt nicht zur Kontensumme, steht getrennt als Verbindlichkeit', () => {
  const k = kontenKomponente();
  assert.equal(k.summenZeilen().length, 1);
  assert.match(k.summenZeilen()[0].text, /^Summe der aktiven Konten: 1\.000,00/);
  assert.match(k.summeHinweis(), /^1 aktives Konto/);
  assert.match(k.verbindlichkeitZeilen()[0].text, /^Verbindlichkeiten \(Darlehen\): -638\.625,53/);
  assert.match(k.kontoZusatz(k.accounts[1]), /Darlehen, nicht in der Summe/);
});

test('neu gemeldete Konten: nicht in Summe, nicht im Archiv, eigener Block', () => {
  const k = kontenKomponente();
  assert.deepEqual(k.neueKonten().map(a => a.id), [4]);
  assert.deepEqual(k.archivierteKonten().map(a => a.id), [3]);
  assert.equal(k.neuTitel(), '1 neu gemeldetes Konto – Zuordnung offen');
  assert.match(k.kontoZusatz(k.accounts[3]), /^Neu – Zuordnung offen/);
});

test('ohne Darlehen keine Zeile Verbindlichkeiten', () => {
  const k = kontenKomponente();
  k.accounts = k.accounts.filter(a => a.accountType !== 'darlehen');
  assert.equal(k.verbindlichkeitZeilen().length, 0);
});

/* Kontoinhaber je Bank (Owner-Auftrag 29.11.2026 19:36) */
function ladeInhaber() {
  const kontext = { ENDPOINT_MAP: {}, console, approvalMutation: async () => ({}), document: { addEventListener: () => {} },
    Alpine: { data: () => {}, store: () => ({}) }, window: {}, setTimeout, clearTimeout };
  vm.createContext(kontext);
  const code = readFileSync(new URL('../public/js/banking-connect.js', import.meta.url), 'utf8');
  vm.runInContext(code + '\n;globalThis.__f = { bankingNachInhaber, bankingInhaberGruppe };', kontext);
  return kontext.__f;
}

test('Inhaber: Gesellschaften alphabetisch, dann privat, Immobilien, offen; Darlehen am Ende, nicht in der Zwischensumme', () => {
  const { bankingNachInhaber } = ladeInhaber();
  const k = (id, ownerName, displayName, bal, accountType) => ({ id, ownerName, displayName, currentBalance: bal, currency: 'EUR', accountType, status: 'active' });
  const g = bankingNachInhaber([
    k(1, 'La Perla GmbH', 'Darlehen …4413', -620444.85, 'darlehen'),
    k(7, 'Jürgen Bickel', 'KSK · JB · Miete & Privat · 9268', 83122.19),
    k(3, 'La Perla GmbH', 'La Perla GmbH — Geschäftsgiro', 11213.34),
    k(41, null, 'KSK · JB · Mieterstrom MG24 · 8621', 1612.61),
    k(5, 'Sängerheim Holding GmbH', 'Sängerheim', 17173.71),
    k(6, 'bikolino GmbH', 'bikolino', 3944.49),
    k(137, 'Jürgen Bickel (zahlt)', 'VOBA · Claudia · Visa · 6411', -705.74),
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(g.map(x => x.inhaber))), ['bikolino GmbH', 'La Perla GmbH', 'Sängerheim Holding GmbH', 'Jürgen Bickel privat', 'Jürgen Bickel – Immobilien', 'Zuordnung offen']);
  const lp = g.find(x => x.inhaber === 'La Perla GmbH');
  assert.deepEqual(JSON.parse(JSON.stringify(lp.konten.map(a => a.id))), [3, 1]);
  assert.match(lp.summeText, /11\.213,34/);
  assert.doesNotMatch(lp.summeText, /620/);
  assert.match(lp.darlehenText, /-620\.444,85/);
  assert.deepEqual(JSON.parse(JSON.stringify(g.find(x => x.inhaber === 'Jürgen Bickel privat').konten.map(a => a.id))), [137]);
});

test('Inhaber wird nie aus der Bezeichnung geraten: leerer Inhaber = Zuordnung offen', () => {
  const { bankingInhaberGruppe } = ladeInhaber();
  assert.equal(bankingInhaberGruppe({ ownerName: '', displayName: 'Immobilien Bickel — Mietkonto' }), 'Zuordnung offen');
  assert.equal(bankingInhaberGruppe({ ownerName: null, displayName: 'bikolino GmbH (…4305)' }), 'Zuordnung offen');
});

test('Inhaber in Bank-Schreibweise: Jürgen-Varianten → privat, Firmen ohne Groß-/Kleinschreibung zusammen', () => {
  const { bankingNachInhaber, bankingInhaberGruppe } = ladeInhaber();
  assert.equal(bankingInhaberGruppe({ ownerName: 'BICKEL, JUERGEN', displayName: 'Giro' }), 'Jürgen Bickel privat');
  assert.equal(bankingInhaberGruppe({ id: 6, ownerName: 'Herrn Jürgen Bickel', displayName: 'KSK · JB · Mieterstrom MG24 · 8621' }), 'Jürgen Bickel – Immobilien');
  // Immobilien nach Konto-ID, nie nach Bezeichnung (Owner 14.12.2026: Konten umbenannt)
  assert.equal(bankingInhaberGruppe({ id: 107, ownerName: 'Jürgen Bickel', displayName: 'Mietkonto' }), 'Jürgen Bickel privat');
  assert.equal(bankingInhaberGruppe({ ownerName: 'Claudia Link / Jürgen Bickel', displayName: 'Karte' }), 'Claudia Link / Jürgen Bickel');
  const g = bankingNachInhaber([
    { id: 1, ownerName: 'La Perla GmbH', currentBalance: 1, currency: 'EUR' },
    { id: 2, ownerName: 'LA PERLA GMBH', currentBalance: 2, currency: 'EUR' },
  ]);
  assert.equal(g.length, 1);
  assert.equal(g[0].inhaber, 'La Perla GmbH');
  assert.match(g[0].summeText, /3,00/);
});

test('KSK-Schreibweise „Bickel / Jürgen“ ist Jürgen Bickel (Stromkonto → Immobilien)', () => {
  const { bankingInhaberGruppe } = ladeInhaber();
  assert.equal(bankingInhaberGruppe({ id: 6, ownerName: 'Bickel / Jürgen', displayName: 'KSK · JB · Mieterstrom MG24 · 8621' }), 'Jürgen Bickel – Immobilien');
  assert.equal(bankingInhaberGruppe({ ownerName: 'Bickel / Jürgen', displayName: 'Giro' }), 'Jürgen Bickel privat');
});
