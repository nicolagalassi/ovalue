# Changelog

Tutte le modifiche degne di nota a questo progetto sono documentate qui.
Il formato segue [Keep a Changelog](https://keepachangelog.com/it/1.1.0/).

## OValue Exporter — [5.0.0]

### Aggiunto
- **Stato della produzione in cima al pannello**: produzione reale di OGame, stima piena di
  OValue, differenza al giorno e ora della lettura.
- **Da sistemare**: le stesse cause del Production Core, in ordine di metallo perso, con
  certezza e link alla pagina di OGame in cui intervenire.
- **Cosa manca**: dati non letti o vecchi, perché servono e dove leggerli. Se il confronto con
  OGame è possibile non viene chiesto di aprire i pianeti uno per uno.
- Produzione per pianeta, stimata e confrontata con quella reale.
- Logo di OValue e pulsante facoltativo per una donazione su Ko-fi.
- Pannello spostabile anche con tocco e tastiera (frecce, Home per rimetterlo a posto, Esc
  per chiuderlo).

### Modificato
- **Nuova grafica**, con colori, pulsanti ed etichette di OValue. Il pannello è largo 320 px e
  si apre dove copre meno menu, pubblicità e barra dei pianeti.
- **Formule, confronto e testi copiati dal sito da uno script** (`npm run exporter:sync`)
  invece che a mano: un test fallisce se le due versioni si separano.
- I dati letti stanno in riquadri richiudibili; il simulatore di classe resta disponibile.

### Corretto
- **Limite dei crawler del Collezionista con Geologo e bonus LF**: ora è quello del sito
  (in un caso 1.240 invece di 1.274).
- Una colonia nuova nella stessa posizione di un'altra risultava già letta.
- Il pulsante "Aggiorna dati" ora dice se OGame non ha risposto.

Nessuna chiamata in più e formato dei dati invariato: i dati della 4.x restano leggibili.

## OValue Exporter — [4.9.1]

### Aggiunto
- **Conversione del metallo in litio** (Scanner di anomalie): livello dello scanner di ogni
  pianeta da accountInfo e metallo convertito all'ora dalla pagina Impostazioni risorse.
- **Bonus LF davvero attivo**, dalla stessa pagina: è più basso di quello calcolato quando
  alcune ricerche selezionate non sono ancora attive.

Nessuna chiamata in più; i dati della 4.9.0 restano leggibili.

## OValue Exporter — [4.9.0]

### Aggiunto
- **Dati per spiegare le differenze di produzione** (nessuna chiamata in più):
  - produzione reale anche quando è zero, con il momento della lettura e la specie
    dichiarata da accountInfo (`realMetal`, `realAt`, `realLifeforms`);
  - saldo e rendimento energetico del pianeta attivo, dalla barra risorse delle pagine
    aperte dal giocatore (`pageCheck`);
  - percentuale della miniera di metallo e fattore di produzione, dalla pagina
    Impostazioni risorse.

Le formule e i valori già esportati non cambiano: OValue legge anche i dati della 4.8.1.

## OValue Exporter — [4.8.1]

### Corretto
- **Nomi di pianeti e giocatori sempre mostrati come testo** nel pannello: un nome che
  contiene HTML non viene più interpretato.
- **Memoria del sito piena su ovalue.net**: i dati arrivano comunque alla scheda aperta,
  invece di interrompere la sincronizzazione.
- **Universi a velocità 1**: `serverData.xml` viene letto una volta sola per universo.
  Prima la richiesta ripartiva a ogni pagina.
- **Elenco universi illeggibile** nella memoria di Tampermonkey: viene ricreato invece di
  bloccare lo script.
- Il pulsante "↻ Aggiorna Dati" torna sempre attivo, anche dopo un errore.

Formato dei dati invariato: OValue legge anche quelli della 4.8.0.

## OValue Exporter — [4.8.0]

### Corretto
- **Valori diversi fra pagina Impero e "↻ Aggiorna Dati".** Dalla 4.7.2, entro 3 minuti
  dall'ultima chiamata accountInfo la pagina Impero ricostruiva i pianeti dal DOM, mentre ↻
  li riscriveva da accountInfo: due fonti per lo stesso dato, e il valore cambiava a
  seconda dell'ultima pagina aperta. Ora, se i dati vengono già da accountInfo, l'Impero li
  tiene; il DOM resta la fonte solo per la % di un amplificatore di risorse che accountInfo
  non dice (`ampUnknown`) e per i server senza accountInfo. Nessuna chiamata in più.
- **Amplificatori non riconosciuti.** La tabella uuid copriva solo una parte delle varianti:
  aggiunti dal catalogo Shop gli amplificatori di metallo (1/7/30/90 giorni, buddy) e tutti
  gli amplificatori di risorse da 7 giorni. Prima, uno di risorse da 7 giorni arrivava senza
  percentuale e restava il valore vecchio. Riconosciuti anche i nomi inglesi "Resource
  Booster" e i tagli 50/60% di metallo del server di test. Grazie a **yssarile.cz** per il
  catalogo aggiornato degli oggetti dello Shop, da cui vengono gli uuid nuovi.

### Aggiunto
- **Confronto accountInfo ↔ pagina Impero** (`empireDomCheck`): aprendo l'Impero, le
  differenze per pianeta (miniere, crawler, amplificatori) vengono annotate senza cambiare
  alcun valore, per la diagnostica.
- **`planetsFrom`**: quale percorso ha scritto i pianeti (Panoramica, ↻ o Impero) e da quale
  fonte.
- **Link "⚑ Segnala un problema"** nel pannello, che apre il modulo di segnalazione su
  OValue (nessun dato parte dall'exporter).

## OValue Exporter — [4.7.2]

### Modificato
- **accountInfo parte subito al caricamento della Panoramica**, senza il ritardo di 2 s:
  nessuna chiamata al server passa più da un timer (AGENTS.md §1.3/§4).
- **Un solo throttle di 3 minuti per tutte le chiamate accountInfo/empire.** Anche la
  pagina Impero lo rispetta: entro 3 minuti dall'ultima chiamata legge solo il DOM, che
  contiene già tutti i livelli. Il pulsante "↻ Aggiorna Dati" continua a forzarla.
  Il momento dell'ultima chiamata viene salvato anche se la risposta fallisce o è vuota.

### Corretto
- **Attesa della tabella Impero limitata a 10 secondi** invece di ricontrollare il DOM
  all'infinito.

## OValue Exporter — [4.7.1]

### Corretto
- **Amplificatore di risorse 30% da 7 giorni non riconosciuto.** accountInfo lo chiama
  "Amplificatore di risorse (#amount# %) Bronzo", senza percentuale, e il suo uuid non era
  in tabella: il pianeta finiva con `itemCustom: 0` e il Pacchetto Metallo risultava più
  basso del gioco (su un account reale 971.696.345 invece di 988.904.273). Ora l'uuid è
  noto e il valore coincide con quello in gioco; anche il sovraccarico crawler di quei
  pianeti torna deducibile (prima `nomatch`).
- Aggiunto l'uuid dell'Amplificatore di metallo Oro visto in accountInfo (prima
  riconosciuto solo dal nome).

## OValue Exporter — [4.7.0]

### Aggiunto
- **Sovraccarico crawler senza aprire le Impostazioni risorse.** Per i Collezionisti lo
  script confronta la produzione reale di ogni pianeta, già presente in accountInfo, con
  quella calcolata con i crawler al 100% e al 150%, e tiene il valore che coincide (⚡ nel
  pannello). Se i crawler sono già al tetto del +50% il sovraccarico non cambia nulla e
  non va letto. Solo se nessuno dei due calcoli coincide (energia insufficiente, miniere
  sotto il 100%…) resta da aprire la pagina di quel pianeta. Nessuna chiamata in più.
- **Diagnostica `overloadCheck` nell'export:** per pianeta, produzione reale, i due
  calcoli e l'esito.

## OValue Exporter — [4.6.0]

### Aggiunto
- **Link diretto a OValue nel pannello.** Il titolo "⬡ OValue ↗" in cima al pannello e
  il nuovo pulsante "↗ Apri OValue" in fondo aprono ovalue.net in una nuova scheda.

### Rimosso
- **Lettura degli ufficiali dalla Panoramica.** Il pannello non mostra più ufficiali e
  scadenze. Lo stato attivo/non attivo arriva solo da accountInfo e serve ancora a
  OValue per il Geologo e lo staff completo, che incidono sulla produzione.

## OValue Exporter — [4.5.4]

### Corretto
- **Amplificatori riconosciuti in tutte le lingue.** Amplificatore di metallo e
  amplificatore di risorse si riconoscono dall'uuid dell'item, che è lo stesso su tutti
  i server, invece che dal nome tradotto (prima funzionava in pratica solo in italiano
  e inglese). Il nome resta come ripiego per gli item che non sono ancora in tabella.
- **Amplificatore di risorse non più a 0.** accountInfo scrive il nome dell'item senza
  percentuale (`Amplificatore di risorse (#amount# %)`), quindi la percentuale non si
  poteva leggere e con la 4.5.3 l'amplificatore risultava sempre 0. Ora la percentuale
  si ricava dall'uuid. Se l'uuid è sconosciuto, in Panoramica resta il valore già noto
  e sulla pagina Impero si legge il tooltip.

## OValue Exporter — [4.5.3]

### Corretto
- **Amplificatori scaduti azzerati.** Quando un amplificatore scade, il pianeta torna a
  "nessun item" già aprendo la Panoramica; prima restava contato finché non si apriva
  la pagina Impero.
- **Panoramica e Impero non si contraddicono più.** Le due pagine leggevano gli
  amplificatori da fonti diverse (dati di accountInfo e tooltip della pagina) e il
  valore dipendeva dall'ultima pagina aperta. Ora usano entrambe accountInfo; i
  tooltip restano solo se accountInfo non risponde.

### Aggiunto
- **Diagnostica `buffNames` nell'export:** per ogni pianeta, nome, uuid e rarità degli
  item attivi così come li dà il gioco. Serve nelle segnalazioni per vedere se un item
  non viene riconosciuto e aggiungere l'uuid mancante.

## OValue Exporter — [4.5.2]

### Aggiunto
- **Eliminare i dati dei server bloccati.** Dalla sezione Diagnostica delle Impostazioni
  di OValue si possono cancellare i dati salvati dall'exporter per gli universi che non
  si giocano più (uno per uno o "Elimina tutti"). L'exporter riceve la richiesta su
  ovalue.net, cancella i dati di quel server dallo storage di Tampermonkey e conferma
  all'app; accetta solo nomi di server OGame.

## OValue Exporter — [4.5.1]

### Aggiunto
- **Segnale di presenza su ovalue.net.** L'exporter avvisa OValue di essere attivo
  (versione e universi salvati) anche quando non ha ancora dati da inviare. Così la
  Diagnostica distingue "script assente o disattivato" da "script attivo ma senza dati
  raccolti" (per esempio Panoramica mai aperta).

## OValue Exporter — [4.5.0]

### Aggiunto
- **Dati per la diagnostica della sincronizzazione.** L'exporter invia a OValue la
  propria versione e il momento in cui ha raccolto i dati nel gioco, usati dal nuovo
  registro delle sincronizzazioni nelle Impostazioni.

## OValue Exporter — [4.4.0]

### Aggiunto
- **Aggiornamento immediato di OValue.** Con la scheda di OValue già aperta, i dati
  nuovi raccolti nel gioco (es. dopo "↻ Aggiorna Dati") arrivano subito, senza
  ricaricare la pagina: miniere e ricerche fatte si spuntano da sole nel planner.
  È solo comunicazione locale tra le schede del browser (`GM_addValueChangeListener`),
  nessuna chiamata in più a OGame. Richiede il nuovo permesso
  `GM_addValueChangeListener`, che Tampermonkey chiede di approvare all'aggiornamento.

## OValue Exporter — [4.3.0]

### Rimosso
- **Item globali** (slot flotta, spedizioni, amplificatori energia/cristallo/deuterio…):
  non vengono più letti né mostrati nel pannello. Servivano solo al tracker scadenze
  di OValue, che non esiste più; vengono rimossi anche dai dati già salvati.
  Restano gli amplificatori di metallo e di risorse per pianeta, che incidono sulla
  produzione.

## OValue Exporter — [4.2.2]

### Corretto
- **Produzione al metallo identica a OGame.** Nel Production Core dello script il
  bonus (base miniera × %) non viene più arrotondato pianeta per pianeta: OGame
  arrotonda solo produzione naturale e base miniera, poi il totale giornaliero.
  Verificato sul valore del "Pacchetto Metallo" di un account reale (scarto 0;
  prima −256 al giorno).

## OValue Exporter — [4.2.1]

### Modificato
- **Un solo script.** La v4 è confluita in `util/OValue_Exporter_v3.user.js` (stesso
  script su Greasy Fork, versione 4.2.1) e il file `OValue_Exporter_v4.user.js` è stato
  rimosso.

### Corretto
- **Bonus ricerche LF nel Production Core** allineato all'app: contano solo gli edifici
  amplificatori della specie attiva, e il totale della pagina Bonus LF non viene più
  sommato al bonus calcolato dalle ricerche.
- Rimosse 2109 (Concentratore astrale) e 2113 (Moduli cristalli ionici) dalla tabella
  bonus metallo: non danno metallo diretto.

## OValue Exporter — [4.0.0]

### Aggiunto
- **Production Core dentro lo script** (ora in `util/OValue_Exporter_v3.user.js`). Un riquadro
  riassuntivo in **cima al pannello** (sotto nick e classe) mostra la **produzione di
  metallo su 24h** calcolata dai pianeti già raccolti, **senza aprire l'app**.
- **Simulatore di classe con un solo toggle.** Due pulsanti — Collezionista ⟷
  Generale/Esploratore — per vedere la produzione «what-if» al variare della classe
  (es. da Esploratore a Collezionista), con **delta assoluto e percentuale** rispetto
  alla classe attuale. Generale ed Esploratore sono accorpati in un unico tasto perché
  danno lo stesso metallo (solo Collezionista modifica la produzione mineraria),
  coerentemente con il modello di OValue.
- **Pannello più leggibile:** la produzione è in evidenza in alto; nick e classe
  vivono nell'hero e non sono più duplicati nella sezione Panoramica.
  - I numeri usano **le stesse formule** del production core dell'app
    (`calcDailyProduction` / `calcLFResearchBonus`): la simulazione non modifica **alcun**
    dato di gioco ed è pura visualizzazione (nessuna nuova chiamata al server, nessun
    timer/loop, nessuna azione di gioco).
- Il nuovo script è il **successore dell'exporter**: tutte le funzioni di raccolta ed
  **esportazione** dati verso OValue restano invariate.

## OValue Exporter — [3.9.0]

### Aggiunto
- **Ricerche LF attive e livelli letti dall'API.** Le ricerche LF attive per pianeta
  (`selectedSpeciesTechnologyIds`, filtrate alle sole ricerche) e tutti i livelli
  (`speciesResearches`, incluse le non attive) arrivano da `accountInfo`: le sezioni
  «Bonus LF» e «Ricerche LF» del pannello si completano **da sole** al caricamento
  della Panoramica, **senza aprire la pagina Bonus LF né i singoli pianeti**.
  - Il **bonus metallo** non è un valore inviato dallo script: è una **percentuale
    calcolata da OValue** dai livelli delle ricerche LF **attive** di ogni pianeta
    (più edifici amplificatori e livello LF). Lo script fornisce le ricerche attive e
    i livelli; il calcolatore produce la %.
  - La pagina Bonus LF resta solo un fallback per l'aggregato %, che il calcolatore
    ignora quando ha le ricerche per pianeta.

### Cambiato
- Il pannello non mostra più un fuorviante «0%» nella sezione LifeForm quando i dati
  arrivano dall'API; indica invece che bonus e ricerche sono letti dall'API.

## OValue Exporter — [3.8.0]

### Aggiunto
- **Classe alleanza** (Guerriero / Commerciante / Ricercatore), prima non catturata,
  ora esportata verso OValue. La classe **Commerciante** applica il **+5%** alla
  produzione mineraria nel calcolatore.
  - Fonte primaria: `accountInfo.allianceClassId` (mappa ufficiale
    **1 = Guerriero, 2 = Commerciante, 3 = Ricercatore**).
  - Fallback: lettura dal DOM della pagina Alleanza (classi CSS neutre rispetto alla
    lingua, con fallback sui tooltip IT/EN/DE/FR).
  - Mostrata nel pannello, sezione Panoramica (etichette IT/EN/DE/FR).
- `util/accountinfo-sample.json` — esempio anonimizzato della risposta `accountInfo`
  di OGame v13, come documentazione dello schema letto dallo script.

### Cambiato
- **Fonte dati dell'impero → `accountInfo` (OGame v13 External Data Export)** come
  sorgente primaria per miniere, crawler, edifici/ricerche Forme di Vita, livelli LF,
  plasma e classi. Una sola risposta contiene tutti i pianeti.
  - Letta **una volta** al caricamento pagina, mai in polling, senza `cp=`
    (conforme ad `AGENTS.md` §4.1/§4.2).
  - Nuovi helper: `callAccountInfo()`, `accToFlatPlanet()`, `applyAccountInfoMeta()`,
    `fetchApiPlanets()`.
  - Livelli LF per specie (`701–704` → 1–4), classe giocatore e classe alleanza
    arrivano direttamente da `accountInfo`.
- Helper condiviso `parseLfFromApi()` che elimina la logica duplicata di decodifica
  delle chiavi LF tra i percorsi di raccolta.

### Corretto
- **Endpoint impero non più funzionante su v13**: il vecchio
  `page=ajax&component=empire` restituiva `405 Method Not Allowed` su OGame 13.0.0,
  rompendo l'idratazione miniere/LF cross-pianeta al caricamento pagina. Sostituito
  da `accountInfo`; l'endpoint legacy resta solo come fallback per server pre-v13.

### Conformità
- Tutte le nuove chiamate partono solo al caricamento pagina, mai su
  timer/loop/auto-refresh, mai con `cp=`. Ogni scelta rilevante è commentata con
  riferimento ad `AGENTS.md`.

## App OValue

### Confronto con OGame
- **Production Core: avviso quando la produzione differisce da quella di OGame**, con la
  causa (energia, percentuale della miniera, produzione ferma, amplificatori, crawler,
  classe, ufficiali, Plasma, bonus e specie LF, modifiche fatte in OValue), quanto metallo
  vale al giorno e il grado di certezza. Se più cause danno lo stesso numero, sono elencate
  tutte. L'avviso non modifica i dati.
- **Conversione in litio riconosciuta**: OGame mostra la produzione al netto del metallo
  convertito, OValue al lordo. Prima lo scarto veniva attribuito al bonus LF. L'avviso ricorda di
  togliere la conversione dal metallo prima di aprire i pacchetti, che seguono la netta.
- Un account con un solo pianeta senza miniera di metallo e la conversione attiva non viene più
  scambiato per un account in modalità vacanza.
- **Production Core aperto durante una sincronizzazione**: la pagina mostra subito i dati
  nuovi. Prima teneva i vecchi e poteva risalvarli sopra a quelli appena arrivati.

### Cashback
- **Shopping List: evento Cashback al 30%**, oltre a 15, 20 e 25%.

### Bonus MO
- **Nuovi bonus evento MO: +70%, +140% e +150%**, in Pack Exchange, Production Planner e
  Shopping List.
- Tagli in euro e formula della MO sono ora in un solo punto (`src/data/ogame_db.js`), prima
  erano ripetuti in tre strumenti.
- **Corretto 1 MO in meno** sui tagli da 100 e 200 € con bonus +40% o +130% e bonus pagamento.
- **Pack Exchange**: le MO acquistate erano indicate con «€» invece che con «MO».

### Prestazioni, SEO e qualità
- **Caricamento più leggero**: si scarica solo la lingua in uso, le immagini sono in WebP e
  le statistiche partono dopo il caricamento. Tolto lo script del widget Ko-fi, che non mostrava nulla: i link restano.
- **Ogni pagina ha il proprio HTML pronto**, con titolo, descrizione, indirizzo canonico,
  anteprima per i social e contenuto leggibile senza JavaScript.
- **Sitemap e robots.txt generati dalla build** su `ovalue.net`; prima la sitemap indicava un
  dominio inesistente. Gli indirizzi sbagliati rispondono con un vero 404.
- **Telefono**: controlli da almeno 44 px, nessuno scorrimento orizzontale.
- **Tedesco e francese completi**, con i nomi ufficiali del gioco.
- **Profili illeggibili**: l'app parte comunque e conserva una copia dei dati originali.
- Le immagini dello Shop sono disponibili offline dopo averle viste una volta.
- Rimossi codice, testi e dipendenze inutilizzati. Nuovi test su exporter, traduzioni, peso
  e SEO della build.

### Aggiunto
- **Shopping List: categoria "Anomalie e Orion"** con i 16 item del Project Orion presi dallo
  Shop live, ognuno in tre durate (7/30/90 giorni) e con la propria immagine:
  - Potenziatore risorse Orion, dal +10% al +40%;
  - Potenziatore navi Orion, dal +10% al +40%;
  - Computer delle anomalie (100–140%);
  - Produzione di litio x2.

  Per gli eventi Sconto Item e Item Platino si comportano come gli item spedizione
  corrispondenti, che hanno gli stessi prezzi. È un'ipotesi da confermare al primo evento.
- **Shopping List: le categorie filtrano il catalogo.** Cliccando una categoria (barra laterale
  o chip su mobile) si vede solo quella; la nuova voce "Tutte" riporta il catalogo completo.
  Prima la categoria faceva solo scorrere la pagina alla sezione. Se la categoria filtrata
  sparisce (es. Costruzioni quando si cambia evento), il filtro torna su "Tutte".
- **Foto dei dati dell'exporter**: per ogni server si tengono le ultime 2 versioni distinte
  dei dati ricevuti (deduplicate per contenuto), senza nome giocatore, nomi o coordinate dei
  pianeti. Il report diagnostico le include: per pianeta livelli, item (nome e uuid),
  produzione OValue accanto a quella reale di OGame con lo scarto, sovraccarico dedotto e
  differenze con la pagina Impero.
- **"Allega diagnostica"** nel modulo Segnalazioni: casella da spuntare, con anteprima di
  ciò che viene inviato.
- **Link "Segnala un problema"** nell'header (desktop e menu mobile) e nel footer, verso
  Impostazioni → Segnalazioni (`/settings#support`).
- **Production Planner: filtro per pianeta nella roadmap.** Controllo segmentato sotto i filtri
  per tipo: mostra solo i blocchi che includono il pianeta scelto, evidenziato nei chip dei blocchi
  raggruppati (la riga resta il blocco intero, perché spunta e pacchetti sono per blocco). Si
  combina con il filtro per tipo, si salva per profilo e torna a "Tutti" a ogni nuovo calcolo; un
  valore salvato che non corrisponde a nessun pianeta del piano vale "Tutti".

### Rimosso
- **Piano Fusioni** tolto dalla home insieme al proxy `/fusion/` (regole in `netlify.toml`,
  Worker `worker/index.js` ora eliminato, `run_worker_first` in `wrangler.jsonc`, denylist del
  service worker): il repo `nicolagalassi/ogame-exodus` è archiviato. Cloudflare torna a servire
  solo asset statici.

### Corretto
- **Planner apertura: sempre il miglior sconto.** I pacchetti sono calcolati con lo sconto
  pacchetti del 30% (42.000 MO invece di 48.000) e gli amplificatori con lo sconto item del 20%.
  Rimossi i menu per scegliere l'evento e il cashback, che era contato come sconto immediato
  mentre le MO tornano qualche giorno dopo l'acquisto a prezzo pieno.
- **Shopping List: nomi degli item non più troncati.** Il badge dell'evento attivo occupava la
  riga del titolo e la percentuale in coda al nome spariva (es. "Amplif. risorse spedizioni
  (40%)"). Ora il badge sta sotto il nome, il titolo arriva a 3 righe (i nomi tedeschi vanno a
  capo solo sul trattino) e nelle righe delle fasce il suffisso (+9, 60min) sta sotto il nome
  della fascia. Verificato in IT/EN/DE/FR, da 390 a 1920 px.
- **Nuova versione caricata al primo refresh**: `src/main.js` registra il service worker con
  `registerSW({ immediate: true })`, che ricarica la pagina quando il nuovo SW prende il controllo.
  Prima la pagina restava sulla grafica vecchia fino a un secondo refresh.

### Aggiunto
- **Piano Fusioni** in home, riquadro evidenziato sotto i quattro strumenti, largo come due (tradotto in IT/EN/DE/FR): apre `/fusion/`, le classifiche unite
  delle fusioni 2026 (Exodus). Il sito resta nel suo repo (`nicolagalassi/ogame-exodus`) su
  GitHub Pages e Netlify lo mostra sotto `/fusion/` con un proxy (`public/_redirects`), così gli
  aggiornamenti dei dati non costano build. Il service worker non intercetta `/fusion/`
  (`navigateFallbackDenylist` in `vite.config.js`).

### Cambiato
- `src/composables/useProfiles.js`: entrambi i percorsi di import mappano
  `allianceClass` → `production.settings.allyClass` (`trader` → `trader`, altrimenti
  `none`).

## Documentazione

### Aggiunto
- `AGENTS.md` — regole di conformità del team OGame Origin per i tool di terze parti.
- `API-NOTES.md` — mappa delle API OGame usabili dal tool, con i vincoli di conformità
  al punto d'uso; annotato il 405 dell'endpoint `empire` su v13.
- Callout in `CLAUDE.md` che rimandano ad `AGENTS.md` e `API-NOTES.md`.

---

### Riferimento — ID ufficiali (verificati su `alaingilbert/ogame`)

| Campo | Mappatura |
|---|---|
| `characterClassId` | 1 = Collezionista · 2 = Generale · 3 = Esploratore |
| `allianceClassId` | 1 = Guerriero · 2 = Commerciante · 3 = Ricercatore |
| specie `701–704` | Humans · Rocktal · Mechas · Kaelesh |

[3.8.0]: https://github.com/nicolagalassi/ovalue
