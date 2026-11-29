# Ontwerp: wettelijke uittreding en uitsluiting (WVV art. 6:120-6:123)

|        |                                                                                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------- |
| Status | Ontwerp, ter bespreking. Geen code, geen schemawijziging, geen migratie. Open vraag 1 beslist op 29/11/2026 (§4.3). |
| Datum  | 29 november 2026 (Europe/Brussels)                                                                                  |
| Item   | Cooply-pariteit, item 4 ("Wettelijke uittreding en uitsluiting")                                                    |
| Basis  | `origin/main` `b7084b41`; register-ontwerp van branch `t3/register-holdings-as-of` (PR #292, open)                  |
| Vlag   | Alles achter per-coöp-vlaggen, standaard **uit**. Met de vlaggen uit verandert er niets.                            |

> Dit is een technisch ontwerp, geen juridisch advies. Waar de wet of de statuten een keuze
> laten, staat die keuze als **open vraag** in [§13](#13-open-vragen-voor-wouter-en-het-bestuur).
> Authentieke wettekst: Justel, WVV 23 maart 2019, nummer 2019A40586. Alle andere bronnen zijn
> leesbare kopieën of duiding.

Markeringen in dit document:

- **[WET]**: staat in de wettekst (Justel, gelezen 29/11/2026).
- **[STATUTEN]**: staat in publieke statuten van een Vlaamse energiecoöp (bron in [§14](#14-bronnen)).
- **[AANNAME]**: mijn lezing of keuze. Moet bevestigd worden.

---

## Inhoud

1. [Samenvatting](#1-samenvatting)
2. [Wat er nu bestaat](#2-wat-er-nu-bestaat)
3. [Wettelijk kader in het kort](#3-wettelijk-kader-in-het-kort)
4. [Typische REScoop-statuten en het configuratiemodel](#4-typische-rescoop-statuten-en-het-configuratiemodel)
5. [Uittreding: flow voor lid, admin en bestuur](#5-uittreding-flow-voor-lid-admin-en-bestuur)
6. [Netto-actief en waardering](#6-netto-actief-en-waardering)
7. [Uitkeringstest (art. 6:115-6:116) en uitbetaling](#7-uitkeringstest-art-6115-6116-en-uitbetaling)
8. [Uitsluiting stap voor stap](#8-uitsluiting-stap-voor-stap)
9. [Van rechtswege (art. 6:121, 6:122) en overlijden](#9-van-rechtswege-art-6121-6122-en-overlijden)
10. [Verslag aan de AV en boekjaar](#10-verslag-aan-de-av-en-boekjaar)
11. [Datamodel, API, UI](#11-datamodel-api-ui)
12. [Tenant-isolatie, PII, i18n, tests, bouwplan](#12-tenant-isolatie-pii-i18n-tests-bouwplan)
13. [Open vragen voor Wouter en het bestuur](#13-open-vragen-voor-wouter-en-het-bestuur)
14. [Bronnen](#14-bronnen)

---

## 1. Samenvatting

- Een nieuw record **`MemberExit`** draagt elk vertrek ten laste van het vennootschapsvermogen:
  vrijwillige uittreding (6:120), van rechtswege (6:121), verlies van hoedanigheid (6:122) en
  uitsluiting (6:123). Eén model, vier soorten, één tijdlijn.
- Een vertrek wordt **niet** een tweede pad naast de bestaande verkoop. Het exit-proces schrijft
  gewone `SELL`-registraties, gekoppeld aan de `MemberExit` (`PENDING` bij goedkeuring, `COMPLETED`
  bij uitwerking). Dat patroon bestaat al: `ShareTransfer` koppelt zijn SELL- en BUY-rijen op
  dezelfde manier. Beschikbare aandelen en status werken zo verder zonder speciale gevallen.
- De **uitbetaling** is een eigen rij (`ExitPayout`), geen `Payment` op de SELL. Het gestorte
  kapitaal dat vervalt en het bedrag dat uitbetaald wordt, kunnen verschillen (netto-actief,
  nominale waarde). Ze apart houden voorkomt fantoomkapitaal in de rapporten.
- Het formele register (branch `t3/register-holdings-as-of`) maakt van de SELL-rijen de
  registerinschrijvingen `WITHDRAWAL` of `EXCLUSION` (aandelen eruit) en van `ExitPayout` een
  `REPAYMENT`. Die drie types staan al in dat schema.
- Elke coöp krijgt een **`CoopExitPolicy`** met de statutaire keuzes: venster, alles of een deel,
  minimumtermijn, waarderingsmethode, betaaltermijn, bevoegd orgaan voor uitsluiting, behandeling
  van overlijden. Zonder policy is er geen nieuwe flow.
- **Bestuursgoedkeuring** (beslist 29/11/2026, [§4.3](#43-bestuursgoedkeuring-voor-uittreden-en-toetreden-beslist)):
  twee aparte toggles per coöp, `boardApprovalForExit` en `boardApprovalForJoin`, standaard uit.
  Aan: het verzoek gaat naar één bestuursgoedkeuringswachtrij en de registerinschrijving volgt pas
  na goedkeuring. Uit: het verzoek volgt de statuten automatisch.
- **Netto-actief** voert de admin in uit de goedgekeurde jaarrekening, met bron en datum. Een
  bestuursbesluit bevestigt het. De app rekent niets uit de boekhouding uit.
- **Uitkeringstest**: geen uitbetaling zonder een geregistreerde bevestiging van het bestuursorgaan
  (wie, wanneer, PV-referentie). Zonder bevestiging, of als de test negatief is, blijft de
  uitbetaling opgeschort. Opgeschorte bedragen gaan voor bij de volgende uitbetaling, zonder interest.
- **Van rechtswege**: geen automatische uitvoering. De app maakt een **signaal** (admin-taak) aan.
  De admin beslist en registreert.
- **Uitbetaling v1** is manueel: de admin markeert betaald met bankdatum en bewijsstuk. De
  uitbetalingsbatch is zo opgezet dat pain.001 (wave 2) of Ponto er later op aansluiten.
- Bouw na akkoord: **14,5 tot 20,5 ontwikkeldagen** in zeven fasen ([§12.5](#125-gefaseerd-bouwplan)),
  pas nadat het formele register gemerged is. Daarvan zijn 2,5 tot 3,5 dagen voor de
  bestuursgoedkeuringswachtrij en de toetredingstoggle.

---

## 2. Wat er nu bestaat

Feiten uit de code op `b7084b41`. Paden relatief aan de repo-root.

| Onderwerp             | Huidig gedrag                                                                                                                                                                                                         | Bron                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Verkoop door het lid  | `POST shareholders/:id/sell-request`. Vraagt een IBAN. Dit is de enige plek die `Coop.minimumHoldingPeriod` (maanden) afdwingt.                                                                                       | `apps/api/src/modules/shareholders/shareholder-actions.controller.ts:173-228` |
| Verkoop door de admin | `POST admin/coops/:coopId/shareholders/:id/sell`, `canManageTransactions`. Geen controle op de houdperiode.                                                                                                           | `apps/api/src/modules/admin/admin.controller.ts:834`                          |
| `createSell`          | Kiest één BUY. Prijs = `pricePerShare` van die BUY (aankoopkoers). SELL start altijd als `PENDING`. Geen auditlog, geen e-mail naar het lid.                                                                          | `apps/api/src/modules/registrations/registrations.service.ts:482-559`         |
| Terugbetaling         | `complete` zet SELL op `COMPLETED` en maakt een `Payment` voor het openstaande bedrag. Dat is de "terugbetaling". `Payment` heeft geen richting of status; de richting volgt uit `Registration.type`.                 | `registrations.service.ts:579-614`; `schema.prisma` model `Payment`           |
| Overdracht en erfenis | `ShareTransferService` (alleen via MCP): FIFO over BUY-rijen, COMPLETED SELL + BUY met synthetische betalingen, idempotent. Bij `INHERITANCE` kan de bron als overleden gemarkeerd worden (`Shareholder.deceasedAt`). | `apps/api/src/modules/registrations/share-transfer.service.ts`                |
| Status                | Afgeleid: BUY (ACTIVE/COMPLETED) min SELL (COMPLETED) > 0 → ACTIVE, anders INACTIVE. `deceasedAt` speelt geen rol. Nachtelijke herberekening om 02:30.                                                                | `apps/api/src/modules/shareholder-status/shareholder-status.ts`               |
| Rapporten             | Registerrapport op peildatum negeert SELL. Kapitaalstaat filtert bewegingen op `createdAt`. Jaaroverzicht rekent in kalenderjaren (UTC).                                                                              | `apps/api/src/modules/admin/reports.service.ts:499, :432, :303`               |
| Boekjaar              | Bestaat niet op `Coop`.                                                                                                                                                                                               | `schema.prisma` model `Coop`                                                  |
| Oprichter             | Geen vlag op `Shareholder`.                                                                                                                                                                                           | `schema.prisma` model `Shareholder`                                           |
| Taken                 | Geen taakmodel. `admin-notifications` stuurt alleen e-mails en digests.                                                                                                                                               | `apps/api/src/modules/admin-notifications/admin-notifications.service.ts`     |
| Vergaderingen         | `Meeting`, `AgendaItem` (INFORMATIONAL / RESOLUTION / ELECTION), `Resolution`, `MeetingDocument`. Geen koppeling met registraties.                                                                                    | `schema.prisma` vanaf model `Meeting`                                         |
| PII-scrubbing         | `scrubSentryEvent` met sleutel- en waardepatronen. Velden zoals reden, motivering of overlijden vallen er nu niet onder.                                                                                              | `packages/shared/src/sentry-scrub.ts:31-35`                                   |

**Register (werk in uitvoering, branch `t3/register-holdings-as-of`, nog niet gepusht).** Het
schema daar bevat `RegisterEntry` met `entryType` ∈ `ISSUE`, `PAYMENT`, `TRANSFER`,
`WITHDRAWAL`, `EXCLUSION`, `REPAYMENT`, `CORRECTION`; een volgnummer per coöp; `actorType` en
`actorUserId`; een hashketen; en `sourceType` ∈ `REGISTRATION`, `PAYMENT`, `SHARE_TRANSFER`,
`MANUAL`. `RegisterSyncService` is de **enige schrijver**: hij leidt inschrijvingen af uit de
operationele rijen. `HoldingsAsOfService.getMemberHoldingAsOf()` geeft per klasse `shares`,
`paidInAmount` en `memberSince` op een datum. Dit ontwerp bouwt daarop. Wat het van dat werk
vraagt, staat in [§11.1](#111-afhankelijkheid-van-het-register).

---

## 3. Wettelijk kader in het kort

Samenvatting van de Justel-tekst. Alleen wat de bouw raakt. De kolom "dwingend of aanvullend" is
letterlijk waar de tekst "tenzij de statuten anders bepalen" of "niettegenstaande andersluidende
statutaire bepaling" zegt. Elders is ze mijn lezing [AANNAME].

| Artikel            | Inhoud                                                                                                                                                                                                                                                                                              | Dwingend of aanvullend                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 6:115              | Geen uitkering als het netto-actief negatief is of erdoor negatief wordt. Basis: laatste goedgekeurde jaarrekening of een recentere staat van activa en passiva.                                                                                                                                    | Dwingend [WET]                         |
| 6:116              | Het besluit krijgt pas uitwerking als het **bestuursorgaan** vaststelt dat de vennootschap haar opeisbare schulden nog minstens twaalf maanden kan betalen. Verslag wordt niet neergelegd.                                                                                                          | Dwingend [WET]                         |
| 6:117              | Bestuurders zijn hoofdelijk aansprakelijk. De vennootschap kan een onrechtmatige uitkering terugvorderen van wie ze ontving.                                                                                                                                                                        | Dwingend [WET]                         |
| 6:120 §1 lid 1     | Recht om uit te treden ten laste van het vermogen, "niettegenstaande andersluidende statutaire bepaling". Statuten regelen de modaliteiten.                                                                                                                                                         | Dwingend [WET]                         |
| 6:120 §1 lid 2, 1° | Oprichters pas vanaf het derde boekjaar na oprichting.                                                                                                                                                                                                                                              | Dwingend [WET]                         |
| 6:120 §1 lid 2, 2° | Alleen in de eerste zes maanden van het boekjaar.                                                                                                                                                                                                                                                   | Tenzij statuten anders [WET]           |
| 6:120 §1 lid 2, 3° | Met alle aandelen, die vernietigd worden.                                                                                                                                                                                                                                                           | Tenzij statuten anders [WET]           |
| 6:120 §1 lid 2, 4° | Uitwerking op de laatste dag van de zesde maand; betaling ten laatste één maand later.                                                                                                                                                                                                              | Tenzij statuten anders [WET]           |
| 6:120 §1 lid 2, 5° | Waarde = werkelijk gestorte en nog niet terugbetaalde inbreng, begrensd door het netto-actief volgens de laatste goedgekeurde jaarrekening.                                                                                                                                                         | Tenzij statuten anders [WET]           |
| 6:120 §1 lid 2, 6° | Het bedrag is een uitkering onder 6:115 en 6:116.                                                                                                                                                                                                                                                   | Dwingend [WET]                         |
| 6:120 §1 lid 3     | Blokkeren de testen, dan wordt de betaling opgeschort tot uitkeringen weer mogen. Het saldo gaat voor op elke andere uitkering aan aandeelhouders. Geen interest.                                                                                                                                   | Dwingend [WET]                         |
| 6:120 §2           | Verslag aan de gewone AV over de verzoeken van het vorige boekjaar: aantal uitgetreden aandeelhouders, soort aandelen, betaald bedrag, andere modaliteiten, aantal weigeringen en de redenen. Namen alleen als de statuten dat vragen. Register bijwerken met datum en betaald bedrag.              | Dwingend [WET]                         |
| 6:121              | Van rechtswege bij overlijden, faillissement, kennelijk onvermogen, vereffening, onbekwaamverklaring. Erfgenamen, schuldeisers of vertegenwoordigers krijgen de waarde volgens 6:120. Termijnen 1° en 2° gelden niet.                                                                               | Tenzij statuten anders [WET]           |
| 6:122              | Verlies van een statutaire hoedanigheid geldt als uittreding van rechtswege, **alleen** als de statuten dat zeggen.                                                                                                                                                                                 | Statutair [WET]                        |
| 6:123 §1           | Uitsluiting om wettige reden kan altijd; statuten kunnen redenen toevoegen. Gemotiveerd voorstel via art. 2:32 of aangetekend. AV beslist, tenzij de statuten het bestuursorgaan bevoegd maken. Lid kan binnen één maand schriftelijk reageren en vragen gehoord te worden. Besluit is gemotiveerd. | Dwingend, bevoegdheid statutair [WET]  |
| 6:123 §2-§4        | Binnen 15 dagen kennisgeving van het besluit en inschrijving in het register. Waarde volgens 6:120 §1; betaling uiterlijk in de maand na de uitsluiting, tenzij statuten anders. Aandelen vernietigd. Register: uitsluiting, datum, betaald bedrag.                                                 | §2 en §4 dwingend; §3 aanvullend [WET] |

CBN-advies 2022/02 voegt toe: alleen de **uitbetaling** wordt opgeschort, niet de uittreding zelf;
het bedrag wordt een schuld (rekening 48) op het moment van uittreding; het bestuursorgaan kiest
op welke eigenvermogensbestanddelen het bedrag wordt aangerekend. De ontwerpversie van een
CBN-advies over de uitkeringstesten (6 november 2024) zegt dat alleen het bestuursorgaan "het
licht op groen" zet voor de uitkering. Dat is een ontwerp; ik heb niet nagegaan of het definitief is.

---

## 4. Typische REScoop-statuten en het configuratiemodel

### 4.1 Wat publieke statuten doen

Vijf Vlaamse energiecoöps, publieke statuten (links in [§14](#14-bronnen)). Ik vond geen publieke
modelstatuten van REScoop Vlaanderen of Febecoop.

| Keuze               | Ecopower (2021)                                                     | Bronsgroen (2023)                                                                                                                                               | Energent (2022)                                                                       | ECoOB (2024)                                                         | ECO2050 (2020)                                                            |
| ------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Venster             | Hele jaar; uitwerking bij goedkeuring jaarrekening van dat boekjaar | Eerste zes maanden (art. 12 en 13)                                                                                                                              | Eerste zes maanden                                                                    | Eerste zes maanden                                                   | Eerste elf maanden                                                        |
| Alles of deel       | Geheel of gedeeltelijk                                              | Deel: "terugneming" (art. 12); alles: "uittreding" (art. 13)                                                                                                    | Uittreding of gedeeltelijke terugneming                                               | Hele aandelen, ook gedeeltelijk                                      | Geheel of gedeeltelijk                                                    |
| Minimumtermijn      | Vanaf het derde boekjaar na intreden of aankoop                     | Terugneming: 5 jaar vanaf 1 januari na inschrijving. Uittreding: vanaf het zesde jaar na de laatste inschrijving. Minderjarigen: 5 jaar vanaf meerderjarigheid. | Vanaf het zesde jaar                                                                  | Ten vroegste in het vijfde jaar na volstorting                       | Oprichters vanaf het derde boekjaar                                       |
| Goedkeuring         | "kan niet geweigerd worden"                                         | Bestuur moet akkoord gaan; kan weigeren bij verplichtingen of risico voor het voortbestaan                                                                      | Bestuur beslist; kan opschorten (testen, < 3 leden, risico, vereffening; max. 3 jaar) | Kan weigeren (onbeschikbaar EV, < 3 leden)                           | Weigeren alleen als voorwaarden of WVV niet voldaan                       |
| Jaarlijks plafond   | Geen                                                                | Geen                                                                                                                                                            | Geen                                                                                  | Geen                                                                 | Max. 10 % van de aandelen per boekjaar, wie eerst komt                    |
| Waarde              | Gestort, begrensd door netto-actief van het jaar van het verzoek    | Uittreding: **nominale waarde**                                                                                                                                 | Wettelijk default                                                                     | Gestort volgens balans, max. uitgifteprijs                           | Eigen vermogen per aandeel; in het jaar van toetreding max. uitgifteprijs |
| Betaaltermijn       | 2 maanden na goedkeuring jaarrekening                               | Niet vermeld voor uittreding                                                                                                                                    | 1 maand na goedkeuring jaarrekening                                                   | 6 maanden na goedkeuring jaarrekening                                | 30 dagen na goedkeuring jaarrekening                                      |
| Uitsluiting: orgaan | Bestuur, 3/4-meerderheid                                            | Bestuur                                                                                                                                                         | Bestuur, gewone meerderheid                                                           | Bestuur, gewone meerderheid                                          | Bestuur                                                                   |
| Uitsluiting: waarde | Zoals uittreding                                                    | Jaarrekening van het boekjaar vóór de uitsluiting, zonder reserves, max. volgestort                                                                             | Zoals uittreding                                                                      | Zoals uittreding                                                     | Zoals uittreding                                                          |
| Van rechtswege      | Wettelijke lijst + niet meer voldoen aan art. 7.2                   | Art. 14bis: erfgenamen, schuldeisers of vertegenwoordigers krijgen de waarde                                                                                    | Wettelijke lijst + verlies hoedanigheid                                               | Overlijden, faillissement, kennelijk onvermogen, onbekwaamverklaring | Niet nagekeken                                                            |
| Boekjaar            | Kalenderjaar                                                        | Kalenderjaar (art. 26)                                                                                                                                          | Kalenderjaar                                                                          | Kalenderjaar                                                         | Kalenderjaar                                                              |

Conclusies voor het ontwerp:

1. Alle vijf geven de uitsluiting aan het **bestuur**. De wettelijke default (AV) moet toch kunnen.
2. Het **boekjaar** is overal het kalenderjaar. Een instelbaar boekjaar is toch nodig voor nieuwe
   coöps en voor een verlengd eerste boekjaar (oprichtersregel).
3. De waardering varieert sterk. Vier methodes dekken alle vijf gevallen ([§6.2](#62-waarderingsmethodes)).
4. Bronsgroen heeft twee verschillende regimes (terugneming en uittreding) in dezelfde statuten.
   Het model moet twee regels met elk een eigen minimumtermijn en waarde toelaten. Zie open vraag 2.
5. Een **goedkeuring door het bestuur** komt vaak voor, ondanks het dwingende recht in 6:120 §1
   lid 1. Open vraag 1 is beslist (§4.3): een per-coöp toggle. De juridische nuance blijft: een
   weigering kan alleen op statutaire gronden en vraagt altijd een reden, want 6:120 §2 vraagt de
   redenen in het AV-verslag.

### 4.2 Configuratiemodel per coöp

Twee vlaggen op `Coop`, beide standaard **uit**:

| Vlag                        | Wat ze aanzet                                                                                                                                                                    | Met de vlag uit                              |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `statutoryExitEnabled`      | Adminmodule "Uittreding & uitsluiting": dossiers, netto-actief, uitkeringstest, uitbetalingen, signalen, AV-verslag. De admin-actie "verkopen" wordt "uittreding registreren".   | Huidig gedrag, ongewijzigd.                  |
| `memberExitRequestsEnabled` | Knop "Uittreden" in het ledenportaal, met eligibility-check. Vereist `statutoryExitEnabled`. De bestaande `sell-request` geeft dan `409` met een verwijzing naar de nieuwe flow. | Bestaande `sell-request` blijft zoals ze is. |

Waarom de bestaande verkoop wijkt als de vlag aan staat: een terugname door de coöp ten laste van
het vermogen lijkt mij een uittreding in de zin van 6:120 [AANNAME, open vraag 21]. Twee paden
naast elkaar voor dezelfde rechtshandeling zouden elkaar tegenspreken (andere waarde, geen venster,
geen AV-verslag). Overdrachten tussen leden (`ShareTransfer`) blijven ongewijzigd: dat zijn geen
uittredingen.

Lopende verkopen (`PENDING` of `PENDING_PAYMENT` SELL zonder dossier) blijven bij het aanzetten van
de vlag in de bestaande flow tot ze afgerond of geannuleerd zijn. De instellingenpagina toont hoeveel
er nog open staan.

**Scope v1.** De policy-tabel hieronder toont wat de vijf statuten vragen. Velden met _(later)_
bouwen we niet in v1: geen coöp op het platform heeft ze nu nodig, of de juridische vraag staat
nog open. De API weigert die waarden in v1.

De statutaire keuzes staan in een aparte tabel `CoopExitPolicy` (1-op-1 met `Coop`). Elke keuze
heeft een default die de wet volgt. Zonder rij kan `statutoryExitEnabled` niet aan.

| Veld                         | Waarden                                                                                    | Default (wet)                                        | Voorbeeld                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------- |
| `requestWindow`              | `FIRST_N_MONTHS`, `WHOLE_YEAR`                                                             | `FIRST_N_MONTHS`                                     | Ecopower: `WHOLE_YEAR`                                  |
| `requestWindowMonths`        | 1-12                                                                                       | 6                                                    | ECO2050: 11                                             |
| `outsideWindowRequests`      | `REJECT`, `QUEUE_FOR_NEXT_WINDOW` _(later)_                                                | `REJECT`                                             | Open vraag 8                                            |
| `effectiveDateRule`          | `END_OF_WINDOW`, `ON_BOARD_DECISION`, `ON_ACCOUNTS_APPROVAL` _(later)_                     | `END_OF_WINDOW` (laatste dag van maand 6)            | Ecopower: `ON_ACCOUNTS_APPROVAL`                        |
| `paymentTermRule`            | `MONTHS_AFTER_EFFECTIVE`, `MONTHS_AFTER_ACCOUNTS_APPROVAL`, `DAYS_AFTER_ACCOUNTS_APPROVAL` | `MONTHS_AFTER_EFFECTIVE`                             | Ecopower: 2 maanden na goedkeuring                      |
| `paymentTermValue`           | getal                                                                                      | 1                                                    | ECO2050: 30 dagen                                       |
| `exitRefusalGrounds`         | lijst statutaire weigeringsgronden, tekst per taal                                         | leeg (weigeren kan dan niet)                         | Bronsgroen art. 13: verplichtingen, risico voortbestaan |
| `annualCapPercent` _(later)_ | leeg of 0-100                                                                              | leeg                                                 | ECO2050: 10 (open vraag 7)                              |
| `withdrawalRules`            | v1: 1 regel; _(later)_ 2 regels                                                            | 1 regel `ALL_SHARES`                                 | Bronsgroen: 2 regels (open vraag 2)                     |
| `exclusionBody`              | `GENERAL_MEETING`, `BOARD`                                                                 | `GENERAL_MEETING`                                    | Alle vijf: `BOARD`                                      |
| `exclusionValuation`         | als `valuationMethod`                                                                      | gelijk aan uittreding                                | Bronsgroen: `PRIOR_YEAR_NAV_NO_RESERVES_CAPPED_PAID_IN` |
| `exclusionPaymentTerm`       | `MONTH_AFTER_EXCLUSION`, of zoals uittreding                                               | `MONTH_AFTER_EXCLUSION`                              |                                                         |
| `exclusionExtraGrounds`      | vrije tekst per taal                                                                       | leeg                                                 | Bronsgroen art. 14                                      |
| `exclusionNoticeChannel`     | `EMAIL_ART_2_32`, `REGISTERED_LETTER`                                                      | `REGISTERED_LETTER`                                  | Bronsgroen: aangetekend (open vraag 14)                 |
| `ipsoJureEvents`             | subset van `DEATH`, `BANKRUPTCY`, `MANIFEST_INSOLVENCY`, `LIQUIDATION`, `INCAPACITY`       | alle vijf                                            |                                                         |
| `lossOfQualificationEnabled` | ja/nee + tekst                                                                             | nee                                                  | Ecopower, Energent: ja                                  |
| `deathHandling`              | `WITHDRAWAL_ONLY`, `WITHDRAWAL_OR_ADMITTED_HEIR`                                           | **geen default**: verplichte keuze bij het aanzetten | Open vraag 5                                            |
| `avReportIncludesNames`      | ja/nee                                                                                     | nee                                                  |                                                         |
| `statutesReference`          | tekst (datum, artikel)                                                                     | leeg                                                 | "Statuten 18/10/2023, art. 12-14bis"                    |

Een **withdrawal rule** beschrijft één regime:

| Veld               | Waarden                                                                              |
| ------------------ | ------------------------------------------------------------------------------------ |
| `scope`            | `ALL_SHARES`, `PARTIAL_ALLOWED`                                                      |
| `minHoldingMonths` | getal (0 = geen)                                                                     |
| `minHoldingStart`  | `SUBSCRIPTION_DATE`, `JAN_1_AFTER_SUBSCRIPTION`, `LAST_SUBSCRIPTION`, `FULL_PAYMENT` |
| `minorRule`        | `NONE`, `FROM_MAJORITY`                                                              |
| `valuationMethod`  | zie [§6.2](#62-waarderingsmethodes)                                                  |

De **oprichtersregel** (vanaf het derde boekjaar) is dwingend en dus geen instelling. Ze geldt voor
elk lid met `isFounder = true`.

Elke `MemberExit` bewaart een **kopie van de policy** (`policySnapshot`) op het moment van het
verzoek, inclusief de waarde van `boardApprovalForExit`. Als de statuten later wijzigen, blijft
duidelijk welke regels voor een dossier golden.

### 4.3 Bestuursgoedkeuring voor uittreden en toetreden (beslist)

**Besluit van Wouter, 29 november 2026** (open vraag 1): bestuursakkoord is een per-coöp optie,
met twee aparte toggles voor uittreden en toetreden.

| Toggle op `Coop`       | Standaard | Aan                                                                                                                                                                                                   | Uit                                                                                                                             |
| ---------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `boardApprovalForExit` | uit       | Een verzoek met groene controles gaat meteen naar `PENDING_BOARD` en de wachtrij; bij een rode controle legt de admin het voor (§5.3). Reservering en registerinschrijving volgen pas na goedkeuring. | Een verzoek met groene controles gaat meteen naar `APPROVED` en volgt de policy; bij een rode controle beslist de admin (§5.3). |
| `boardApprovalForJoin` | uit       | Een inschrijving van een kandidaat-lid gaat naar de wachtrij. Betaalgegevens en registerinschrijving (`ISSUE`) volgen pas na goedkeuring (§4.3.3).                                                    | De bestaande flow: `requiresApproval` beslist of een admin de inschrijving eerst goedkeurt, zoals vandaag.                      |

`boardApprovalForExit` vraagt `statutoryExitEnabled`: de wachtrij voor uittreding hoort bij de
exit-module. `boardApprovalForJoin` staat los van de exit-module en kan ook zonder die vlag aan.
Beide toggles staan op dezelfde instellingenkaart "Bestuursgoedkeuring" en vragen
`canManageSettings`.

Regels voor de toggles zelf:

- **Aanzetten** kan alleen als minstens één gebruiker van de coöp `canRecordBoardDecisions` heeft.
  Die permissie staat op elke rol standaard uit; anders zouden verzoeken stil blijven wachten.
- **Uitzetten** kan niet zolang er verzoeken van die soort in `PENDING` staan in de wachtrij. De
  instellingenpagina toont hoeveel en linkt naar de wachtrij. Zo blijft geen verzoek hangen.

#### 4.3.1 Eén wachtrij, één eigenaar

Er komt één tabel `BoardApprovalRequest` ([§11.2](#112-schema-voorstel-nog-niet-gebouwd)) voor
beide soorten verzoeken. Een rij heeft precies één onderwerp: een `MemberExit` (uittreding) of een
`Registration` (toetreding). Ze bewaart:

- het **verzoek**: soort, onderwerp, wie het voorlegde en wanneer;
- het **besluit**: `APPROVED` of `REFUSED`;
- de **reden**: verplicht bij weigering, als categorie plus vrije motivering;
- de **beslissingsdatum** (datum van het bestuursbesluit, kan in het verleden liggen) en de
  PV-referentie;
- de **beslisser**: de gebruiker met `canRecordBoardDecisions` die het besluit registreerde, en
  wanneer.

Elke stap (voorgelegd, beslist, ingetrokken) schrijft een auditlogregel, met in `changes` alleen
status, soort en datums (§12.2). Bij uittreding schrijft hij ook een `MemberExitEvent`.

**Eigenaarschap.** Zolang een verzoek in de wachtrij staat, beslist alleen de wachtrij. De
generieke acties `approve`, `reject` en `cancel` op zo'n `Registration` (REST en de MCP-tools
`approve_registration`, `reject_registration` en `cancel_registration`) geven `409` met een
verwijzing naar de wachtrij.
Dat is dezelfde eigenaarschapsregel als voor exit-SELL-rijen (§5.5), geen tweede pad.

#### 4.3.2 Juridische nuance bij uittreding (art. 6:120)

Het uittredingsrecht van 6:120 §1 lid 1 is dwingend: het geldt "niettegenstaande andersluidende
statutaire bepaling". De toggle maakt dus geen vrije veto van het bestuur [AANNAME, nog juridisch
te bevestigen]. De app dwingt af:

1. een weigering kiest minstens één grond uit `exitRefusalGrounds` (de statutaire gronden van de
   coöp, bv. Bronsgroen art. 13: openstaande verplichtingen, risico voor het voortbestaan);
2. een motivering is verplicht;
3. zonder ingestelde gronden kan het bestuur niet weigeren, alleen goedkeuren;
4. elke weigering telt mee in het AV-verslag met haar categorie (6:120 §2, §10.2).

Of de statutaire gronden zelf voor de rechter standhouden, blijft een vraag voor een jurist. De
app legt alleen vast wat het bestuur besliste en waarom.

#### 4.3.3 Toetreding met bestuursgoedkeuring (extra scope)

**Wanneer.** Alleen voor een **toetreding**: een inschrijving van een aandeelhouder die op dat
moment geen aandelen heeft (BUY in `ACTIVE` of `COMPLETED` min `COMPLETED` SELL is nul). Een
oud-lid dat opnieuw toetreedt, gaat dus ook naar de wachtrij. Een bijkomende aankoop door een bestaand
lid volgt `requiresApproval`, zoals vandaag [AANNAME, open vraag 26].

**Bouwt op de bestaande status.** De inschrijving krijgt status `PENDING`, de status die
`requiresApproval` vandaag al gebruikt (`registrations.service.ts:354`). In dezelfde transactie
ontstaat een `BoardApprovalRequest`. Met de toggle aan geldt dat ongeacht `requiresApproval`.

**Flow kandidaat-lid.**

1. Het kandidaat-lid schrijft in via de bestaande registratiepagina.
2. Met de toggle aan toont de pagina **geen** OGM en geen QR-code, maar "Je inschrijving wacht op
   goedkeuring van het bestuur. Je krijgt de betaalgegevens per e-mail na goedkeuring." De
   ontvangstmail bevat ook geen betaalgegevens, en de API geeft `ogmCode` en `paymentDetails` niet
   terug zolang de inschrijving in de wachtrij staat (ook niet in de respons van
   `shareholder-actions.controller.ts:465` of in het ledenportaal). Vandaag tonen pagina en mail
   die meteen (`coop-register-content.tsx`, `sendSharePurchaseConfirmation`).
3. **Goedkeuring**: de wachtrij gebruikt een interne methode
   (`RegistrationsService.approveFromBoard`) met dezelfde overgang als `approve`, die zelf `409`
   geeft voor rijen van de wachtrij. De inschrijving gaat naar `PENDING_PAYMENT`. De wachtrij
   stuurt de betaalmail met OGM; `approve` stuurt vandaag geen mail. De registerinschrijving `ISSUE`
   volgt bij de eerste betaling, zoals in het register van #292.
4. **Weigering**: de inschrijving gaat naar `CANCELLED` met `rejectionReason`. Er komt geen
   registerinschrijving. Het kandidaat-lid krijgt een e-mail met de reden, in de eigen taal.

**Flow bestuur.** Dezelfde lijst als bij uittreding (§11.5): per verzoek naam (gemaskeerd zonder
`canViewPII`), klasse, aantal, bedrag, datum. Goedkeuren of weigeren met reden,
beslissingsdatum en PV-referentie.

**Flow admin.** De admin ziet de toetredingen in de wachtrij in de transactielijst met het label
"wacht op bestuur", zonder knoppen goedkeuren, weigeren of annuleren. De tellers "in afwachting"
op het admin-dashboard (`admin.controller.ts:406`) en in de MCP-tool `get_coop_stats`
(`mcp-coop.tools.ts:118`) tellen die rijen apart als "wacht op bestuur".

**Reeds ontvangen betaling bij weigering.** Betalingen hangen vandaag alleen aan inschrijvingen in
`PENDING_PAYMENT` of `ACTIVE` (`payments.service.ts:36`, `bank-matching.service.ts:113`). Een
overschrijving voor een inschrijving in de wachtrij blijft dus `UNMATCHED` in de bankimport, en er
ontstaat geen `Payment` en geen `ISSUE`. Dat kan nog gebeuren als het kandidaat-lid de OGM al had
(inschrijving van vóór het aanzetten van de toggle) of zonder OGM betaalt. Bij een weigering:

- toont de app een waarschuwing als de bankimport een niet-gekoppelde transactie met de OGM van
  die inschrijving bevat: "betaling ontvangen, manueel terugbetalen";
- de terugbetaling gebeurt **manueel** door de coöp, buiten de app;
- de admin noteert de terugbetaling (datum, notitie) op de bankimporttransactie, zodat die niet
  open blijft staan. Daarvoor krijgt `BankTransaction` twee velden: `refundedAt` en `refundNote`
  (§11.2).

Of de app de terugbetaling verder moet opvolgen (eigen status, pain.001 in wave 2), is **open
vraag 27**.

**Juridisch.** Of een coöp een kandidaat-lid vrij mag weigeren, hangt af van de statuten en, bij
een erkende coöperatie, van het principe van vrijwillige toetreding [AANNAME]. De app vraagt
daarom ook hier een verplichte reden. Een lijst van statutaire toetredingsvoorwaarden is open
vraag 28.

**Extra werk:** 2 tot 3 ontwikkeldagen (fase 7 in §12.5). De wachtrij zelf zit in fase 1 en 2.

---

## 5. Uittreding: flow voor lid, admin en bestuur

### 5.1 Statussen

```
REQUESTED ──► PENDING_BOARD ──► APPROVED ──► EFFECTIVE ──► (uitbetaling, §7)
    │   │          │    │           ▲    │
    │   │          │    └──► REFUSED│    └──► CANCELLED (vóór uitwerking)
    │   └──────────┼────────────────┘  (toggle uit)
    └──────────────┴──► CANCELLED (door het lid, vóór een besluit)

Uitsluiting: OPEN ──► (stappen §8) ──► EFFECTIVE, of DROPPED (niet uitgesloten)
```

- `REFUSED` geldt alleen voor een uittredingsverzoek (telt mee in het AV-verslag als weigering).
  `DROPPED` geldt alleen voor een uitsluitingsdossier dat niet tot uitsluiting leidt.

- Een verzoek met alleen groene controles gaat automatisch verder: naar `PENDING_BOARD` met de
  toggle aan, naar `APPROVED` met de toggle uit. Bij een rode controle blijft het in `REQUESTED`
  tot de admin beslist (§5.3).
- `PENDING_BOARD` bestaat alleen als `boardApprovalForExit` aan staat (§4.3). Het dossier staat dan
  in de bestuursgoedkeuringswachtrij. Er is nog geen reservering en geen registerinschrijving.
  Met de toggle uit gaat een geldig verzoek meteen naar `APPROVED` met datum van uitwerking
  volgens de policy.
- `EFFECTIVE` zet de admin **handmatig**, op of na de datum van uitwerking. Er is geen cron die
  aandelen vernietigt. De dagelijkse admin-digest toont de dossiers die die datum bereikt hebben.
- De uitbetaling heeft een eigen status (`payoutStatus`), want ze loopt los van de uittreding
  (CBN 2022/02): `NOT_DUE`, `DUE`, `SUSPENDED`, `PARTIALLY_PAID`, `PAID`.

### 5.2 Het lid

1. Ledenportaal → Mijn aandelen → **Uittreden**. De pagina vraagt
   `GET shareholders/:id/exit/eligibility` en toont:
   - of het venster open is, of wanneer het opengaat;
   - per klasse hoeveel aandelen in aanmerking komen (minimumtermijn, oprichtersregel, minderjarige);
   - de waarderingsmethode in gewone taal en de datum van het laatst bevestigde netto-actief;
   - een indicatief bedrag, met de vermelding dat het definitieve bedrag pas vastligt bij uitwerking;
   - het IBAN voor de terugbetaling (gemaskeerd) en een link om het te wijzigen.
2. Het lid kiest alles of een deel (als de policy dat toelaat), bevestigt het IBAN en verstuurt het
   verzoek. Het verzoek draagt een `idempotencyKey`, zodat dubbel klikken één dossier geeft.
3. Het lid krijgt een ontvangstbevestiging per e-mail en ziet het dossier met zijn status in het
   portaal.
4. Tot het besluit kan het lid het verzoek intrekken.
5. Bij elke statuswijziging (goedgekeurd, geweigerd met reden, uitwerking, uitbetaald, opgeschort)
   krijgt het lid een e-mail in zijn taal.

Buiten het venster weigert de API het verzoek met de datum waarop het venster opengaat, tenzij
`outsideWindowRequests = QUEUE_FOR_NEXT_WINDOW`.

### 5.3 De admin

Een admin met `canManageMemberExits`:

1. ziet nieuwe verzoeken in **Uittreding & uitsluiting → Verzoeken**;
2. registreert verzoeken die per brief of e-mail binnenkwamen (kanaal + datum van ontvangst + scan);
3. ziet per dossier de automatische controles: venster, minimumtermijn, oprichter, open
   verplichtingen (niet volgestorte aandelen, openstaande laadpas-fee);
4. beslist over een dossier met een rode controle. Met `boardApprovalForExit` aan: voorleggen aan
   het bestuur (`PENDING_BOARD` en een `BoardApprovalRequest`, §4.3.1). Met de toggle uit:
   goedkeuren, of weigeren op een statutaire grond (§4.3.2). Een dossier met groene controles gaat
   automatisch verder (§5.1);
5. zet een goedgekeurd dossier op `EFFECTIVE` op of na de datum van uitwerking.

De automatische controles **adviseren**. Een admin kan een dossier met een rode controle toch
voorleggen of goedkeuren, met een verplichte toelichting. De beslissing ligt bij het bestuur, niet bij de app.

### 5.4 Het bestuur

Alleen met `boardApprovalForExit` aan. Een gebruiker met `canRecordBoardDecisions` registreert in de
bestuursgoedkeuringswachtrij (§4.3.1) het besluit van het bestuursorgaan: datum van het besluit,
uitkomst, bij weigering minstens één statutaire grond en een motivering (§4.3.2), en de referentie
van het PV (optioneel een upload). De app noteert **wie** het besluit registreerde en **wanneer**.
Ze stelt niet vast dat het bestuur werkelijk zo besliste; daarvoor is het PV.

- **Goedkeuring**: het dossier gaat naar `APPROVED`, in dezelfde transactie als de reservering
  (§5.5).
- **Weigering**: het dossier gaat naar `REFUSED`. Er komt geen SELL-rij en geen
  registerinschrijving. Het lid krijgt een e-mail met de grond en de motivering.

Open vraag 9 gaat over het vier-ogenprincipe (voorbereider ≠ registrerende bestuurder).

### 5.5 Reservering, uitwerking en registerinschrijving

**Eigenaarschap.** SELL-rijen met een `memberExitId` zijn van het exit-proces. Alleen
`MemberExitService` wijzigt ze. De generieke acties `approve`, `reject`, `cancel` en `complete`
geven op zulke rijen `409` met een verwijzing naar het dossier, en de transactiewachtrij toont ze
als "beheerd door uittredingsdossier". Dat is één eigenaarschapsregel, geen apart pad: het
exit-proces schrijft zijn rijen zelf, zoals `ShareTransferService` dat doet.

**Bij `APPROVED` (reservering).** In één transactie, met `SELECT … FOR UPDATE` op de
`Shareholder`-rij (zoals `share-transfer.service.ts:170`):

1. de aandelen per klasse FIFO toewijzen aan de oudste BUY-rijen die in aanmerking komen (zelfde
   regel als `ShareTransferService`), met `getAvailableShares` in dezelfde transactie;
2. per toegewezen BUY een `SELL`-registratie met status `PENDING`, `sellsRegistrationId` = de BUY
   en `memberExitId` = het dossier.

`getAvailableShares` en de EcoPower-drempel tellen `PENDING` SELL-rijen al mee. Het lid kan die
aandelen dus niet meer verkopen of overdragen tot het dossier afgesloten of geannuleerd is. Een
annulering zet de rijen op `CANCELLED`.

**Bij `EFFECTIVE` (uitwerking).** De admin zet het dossier op `EFFECTIVE`, op of na de datum van
uitwerking. In één transactie, met dezelfde rijvergrendeling en een voorwaardelijke update
(`where status = APPROVED`, anders `409`):

1. de SELL-rijen naar `COMPLETED`, met `registerDate` **en** `processedAt` = datum van uitwerking.
   Het dividend gebruikt `processedAt` (`dividends.service.ts:253-256`), dus een late klik geeft
   geen dividend op vernietigde aandelen;
2. op elke SELL: `pricePerShare` = prijs van de BUY, `totalAmount` = het gestorte bedrag dat
   vervalt. Die waarden wijzigen daarna nooit meer (de registersync zou anders een `CORRECTION`
   schrijven);
3. **geen** `Payment` op de SELL. Het bedrag voor het lid staat op het dossier (`amountDue`, met de
   waarde per aandeel en de bron, zie §6) en wordt uitbetaald via `ExitPayout` (§7);
4. `payoutStatus` op `DUE` met een vervaldatum volgens de policy;
5. een auditlogregel.

Na de commit: status herberekenen (`ShareholderStatusService.recompute`) en
`RegisterSyncService.syncShareholder` aanroepen. Valt het proces weg tussen commit en sync, dan
haalt de nachtelijke register-catch-up het in.

De registersync maakt van die SELL-rijen een inschrijving `WITHDRAWAL` (of `EXCLUSION`, volgens
`MemberExit.kind`), met het aantal aandelen, het gestorte bedrag dat vervalt (`paidInAmount`) en de
datum van uitwerking. Een `ExitPayout` wordt later een `REPAYMENT`. Zo staan beide gegevens die
6:120 §2 en 6:123 §4 vragen (datum en betaald bedrag) in het register.

Waarom `COMPLETED` zonder betaling: ik lees de wet en het CBN-advies zo dat de aandelen op de datum
van uitwerking vernietigd zijn, ook als de betaling opgeschort wordt, en dat het lid vanaf dan voor
die aandelen geen stemrecht of dividend meer heeft [AANNAME, open vraag 25]. De bestaande
statusafleiding telt `COMPLETED` SELL-rijen, dus het lid wordt `INACTIVE` zodra niets overblijft.

**Correctie.** Een foute uitwerking of een foute uitbetaling herstel je niet door te wijzigen. In
v1 is het een actie voor de system admin, met verplichte reden: de SELL-rijen gaan naar
`CANCELLED` en het dossier terug naar `APPROVED` of `CANCELLED`; een `ExitPayout` krijgt status
`REVERSED`. De registersync schrijft voor elk een `CORRECTION`. Alles staat in het auditlog.

**Gevolg voor rapporten.** De kapitaalstaat en het jaaroverzicht rekenen nu met betalingen
(BUY-betalingen min SELL-betalingen, `reports.service.ts:344-350, 477-480`). Zonder `Payment` op de
SELL zou een uitgetreden lid in die rapporten kapitaal blijven houden. Daarom lezen de
kapitaalrapporten het gestorte kapitaal uit het register voor elke coöp met een geïnitialiseerd
register (`Coop.registerInitialisedAt` niet null, nieuw veld uit #292), los van
`statutoryExitEnabled`. Een uittreding vermindert het kapitaal met `paidInAmount` van de
`WITHDRAWAL`/`EXCLUSION` op de datum van uitwerking. `ExitPayout` (in het register `REPAYMENT`)
trekt de rapporten **nooit** af van het kapitaal: dat telt het vervallen kapitaal dubbel, of trekt
kapitaal af dat al weg is. Uitbetalingen staan in een eigen lijn. Die aanpassing zit in fase 2 en
sluit aan op de kapitaalexport (item 7 van het programma). Boekhoudkundig daalt het eigen
vermogen bij de uitwerking (schuld op rekening 48, CBN 2022/02). Het verschil tussen vervallen
inbreng en uitbetaald bedrag (netto-actief onder de
inbreng, of nominale waarde) is een boekhoudkundige vraag: open vraag 13.

---

## 6. Netto-actief en waardering

### 6.1 Netto-actief: door de admin ingevoerd, door het bestuur bevestigd

De app berekent het netto-actief **niet** uit de boekhouding. Een `NetAssetValueStatement` per
coöp en per boekjaar bevat:

| Veld                                                   | Inhoud                                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `fiscalYearEnd`                                        | Laatste dag van het boekjaar waarop de cijfers slaan                                   |
| `sourceType`                                           | `APPROVED_ANNUAL_ACCOUNTS` of `INTERIM_STATEMENT` (6:115 laat een recentere staat toe) |
| `accountsApprovedAt`                                   | Datum van de AV die de jaarrekening goedkeurde (leeg bij een tussentijdse staat)       |
| `sourceReference`                                      | Vrije tekst, bv. neerlegging NBB met referentie                                        |
| `netAssets`                                            | Totaal netto-actief in euro                                                            |
| `unavailableEquity`                                    | Onbeschikbaar eigen vermogen (wettelijk of statutair), in euro                         |
| per klasse                                             | `valuePerShare` (netto-actiefwaarde per aandeel) en `sharesOutstanding`                |
| `documentId`                                           | Optioneel: de jaarrekening als bijlage                                                 |
| `enteredByUserId`, `enteredAt`                         | Wie het invoerde                                                                       |
| `confirmedByUserId`, `confirmedAt`, `boardDecisionRef` | Wie het bestuursbesluit registreerde, wanneer, met welk PV                             |
| `supersedesId`                                         | Een correctie is een nieuw record dat het vorige vervangt                              |

Regels:

- Een statement wordt pas gebruikt na bevestiging (`confirmedAt` gezet).
- Records worden nooit gewijzigd of verwijderd. Een fout herstel je met een nieuw record
  (`supersedesId`). De oude versie blijft zichtbaar in de historiek.
- De app mag een **voorstel** tonen (`netAssets / sharesOutstanding`, met het aantal uitstaande
  aandelen uit het register op `fiscalYearEnd`). De admin vult zelf de waarde per klasse in. Het
  CBN rekent per klasse; hoe de klassen onderling verdeeld worden, is aan de boekhouder (open
  vraag 11).
- Elk `MemberExit` bewaart welk statement en welke waarde per aandeel gebruikt werden.

### 6.2 Waarderingsmethodes

| Methode                                             | Waarde per aandeel                                                                                                                  | Wie                      |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `PAID_IN_CAPPED_BY_NAV` (wet)                       | min(gestort en niet terugbetaald, netto-actiefwaarde)                                                                               | Ecopower, Energent       |
| `NOMINAL`                                           | nominale waarde (`ShareClass.pricePerShare` bij uitgifte) [AANNAME: nominaal = uitgifteprijs]                                       | Bronsgroen (uittreding)  |
| `PRIOR_YEAR_NAV_NO_RESERVES_CAPPED_PAID_IN`         | netto-actiefwaarde van het vorige boekjaar zonder reserves, max. volgestort [AANNAME: lezing van Bronsgroen art. 14, open vraag 16] | Bronsgroen (uitsluiting) |
| `PAID_IN_CAPPED_BY_ISSUE_PRICE_AND_NAV` _(later)_   | min(gestort, uitgifteprijs, netto-actiefwaarde)                                                                                     | ECoOB                    |
| `NAV_CAPPED_BY_ISSUE_PRICE_IN_ENTRY_YEAR` _(later)_ | netto-actiefwaarde; in het jaar van toetreding max. uitgifteprijs                                                                   | ECO2050                  |

Plus een referentie: `navReference` ∈ `LAST_APPROVED` (wet), `PRIOR_YEAR` (Bronsgroen bij
uitsluiting), `YEAR_OF_REQUEST` _(later; Ecopower: de waarde is pas bekend na de AV van het
volgende jaar)_.

v1 bouwt de drie methodes die de wet en Bronsgroen nodig hebben. De andere staan hier zodat het
model ze later zonder schemawijziging kan opnemen.

"Gestort en niet terugbetaald" komt uit het register (`paidInAmount` per klasse in
`getMemberHoldingAsOf`), FIFO over de toegewezen BUY-rijen.

**Methodes die meer dan de inbreng kunnen uitkeren** (alleen `NAV_*`, _later_) roepen een
fiscale vraag op: het deel boven de gestorte inbreng kan roerende voorheffing dragen. Dat valt
buiten v1. De app toont een waarschuwing en berekent geen voorheffing (open vraag 12).

### 6.3 Afronding

Waarde per aandeel in euro met vier decimalen, bedrag per dossier afgerond op de cent. Elke stap
van de berekening (aantal × waarde per aandeel, gekozen minimum, bron) staat in het dossier en in
de e-mail aan het lid.

---

## 7. Uitkeringstest (art. 6:115-6:116) en uitbetaling

### 7.1 Principe

De app beslist niet of de testen geslaagd zijn. Ze vraagt een **geregistreerd besluit van het
bestuursorgaan** voor elke uitbetaling, en weigert uit te betalen zonder dat besluit.

### 7.2 Uitbetalingsbatch

De eenheid is een **`ExitPayoutBatch`**. Bij het samenstellen maakt de app per gekozen dossier
een **`ExitPayout`**-rij (status `PLANNED`, bedrag = openstaand saldo van het dossier, `batchId`).
Een dossier staat in hoogstens één open batch: een unieke partiële index op `memberExitId` waar
status `PLANNED` is.

1. De admin kiest dossiers met `payoutStatus` `DUE` of `SUSPENDED`. De app zet de **opgeschorte**
   dossiers bovenaan (oudste eerst). Zo gaat een opgeschort saldo binnen de uitbetalingen voor,
   zoals 6:120 §1 lid 3 vraagt.
2. De app toont het totaal, het aantal dossiers en de laatst bevestigde netto-actiefcijfers.
3. Een gebruiker met `canRecordBoardDecisions` registreert het bestuursbesluit over de batch:
   - netto-actieftest: geslaagd / niet geslaagd;
   - liquiditeitstest (12 maanden): geslaagd / niet geslaagd;
   - datum van het besluit, PV-referentie, optioneel het verslag (6:116) als bijlage.
4. Uitkomst:
   - **Beide geslaagd**: de batch gaat naar `APPROVED`. Uitbetalen mag.
   - **Een test niet geslaagd**: de batch gaat naar `BLOCKED`. De `ExitPayout`-rijen gaan naar
     `CANCELLED`, de dossiers naar `payoutStatus = SUSPENDED` met `suspendedSince`. Leden krijgen
     een e-mail dat de betaling wettelijk is opgeschort, zonder interest.
5. Een gedeeltelijke goedkeuring (maximumbedrag) en een geldigheidsduur van het besluit bouwen we
   niet in v1. In v1 maakt de admin dan een kleinere batch. Zie open vraag 10.

Zonder bestuursbesluit blijven alle betaalacties grijs. Dat is de enige "blokkering": de app kent
geen betaalactie buiten een goedgekeurde batch.

**Voorrang op dividend.** 6:120 §1 lid 3 laat een opgeschort saldo voorgaan op **elke** uitkering
aan aandeelhouders, ook dividend. Zolang een coöp met de vlag aan een dossier met
`payoutStatus = SUSPENDED` heeft, toont de dividendmodule bij het berekenen en uitbetalen van een
periode een waarschuwing met het openstaande saldo. Of dat een harde blokkering moet worden, is
open vraag 24.

### 7.3 Manuele uitbetaling (v1)

Per `ExitPayout` in een `APPROVED`-batch markeert de admin **betaald**: bankdatum, bedrag, en
optioneel een bewijsstuk (bankuittreksel). De actie draagt een `idempotencyKey`. De rij gaat naar
`PAID`; het dossier naar `PAID` of `PARTIALLY_PAID` (`amountPaid` = som van de betaalde rijen). Er
komt **geen** `Payment` op de SELL: zo blijft het vervallen gestorte kapitaal (op de SELL) los van
het uitbetaalde bedrag (op `ExitPayout`).

De batch biedt in v1 een CSV-export (naam, IBAN, BIC, bedrag, mededeling) zoals de bestaande
dividend-CSV. Een uitgaande transactie uit de bankimport blijft zoals nu ongematcht voor de admin.

### 7.4 Register en later

- Elke `ExitPayout` met status `PAID` wordt in het register een `REPAYMENT` met bedrag en
  bankdatum. Daarvoor is een nieuw `sourceType` `EXIT_PAYOUT` nodig (zie §11.1).
- **Wave 2 (pain.001)**: een `APPROVED`-batch wordt één pain.001-bestand. Geen nieuwe goedkeuring
  nodig; de bestaande batch is de eenheid.
- **Ponto**: een uitgaande transactie met het bedrag en de mededeling van de batch kan later
  automatisch een `ExitPayout` op `PAID` zetten. Dat raakt de Ponto-matching en valt buiten dit
  ontwerp.

---

## 8. Uitsluiting stap voor stap

Een uitsluiting is een `MemberExit` met `kind = EXCLUSION`. Elke stap is een **gebeurtenis** op de
tijdlijn van het dossier (`MemberExitEvent`, alleen toevoegen). De app berekent de termijnen en
toont ze. Ze dwingt ze niet af: een stap te laat zetten kan, maar vraagt een toelichting en staat
rood in het dossier.

| #   | Stap                             | Wie                                     | Wat de app vastlegt                                                                                                                                                                                   | Termijn                                                                                                                          |
| --- | -------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Dossier openen**               | Admin (`canManageMemberExits`)          | Lid, grond (wettige reden of statutaire grond uit `exclusionExtraGrounds`), feiten, bijlagen                                                                                                          | —                                                                                                                                |
| 2   | **Gemotiveerd voorstel**         | Admin                                   | Voorsteltekst. De app maakt een PDF-brief in de taal van het lid (template, zie §11.4).                                                                                                               | —                                                                                                                                |
| 3   | **Kennisgeving voorstel**        | Admin                                   | Datum van verzending, kanaal (e-mail volgens art. 2:32 of aangetekend), bewijs (afgiftebewijs, e-mail-ID)                                                                                             | Start van de termijn van één maand                                                                                               |
| 4   | **Schriftelijke opmerkingen**    | Admin (registreert wat binnenkomt)      | Datum ontvangst, bijlage                                                                                                                                                                              | Uiterlijk één maand na kennisgeving. De app toont de einddatum.                                                                  |
| 5   | **Verzoek om gehoord te worden** | Admin                                   | Of het lid erom vroeg; datum hoorzitting; verslag als bijlage                                                                                                                                         | De app laat geen besluit toe zolang een gevraagd verhoor geen datum en verslag heeft.                                            |
| 6   | **Besluit**                      | Bevoegd orgaan (policy `exclusionBody`) | Bestuur: geregistreerd door `canRecordBoardDecisions`, met datum, uitkomst, motivering, PV-referentie. AV: koppeling aan een `Resolution` op een `Meeting`; de uitkomst komt uit `Resolution.passed`. | Ten vroegste na afloop van de termijn uit stap 4, of na ontvangst van de opmerkingen en het verhoor als dat sneller is [AANNAME] |
| 7   | **Kennisgeving besluit**         | Admin                                   | Datum, kanaal, bewijs. De app maakt een eensluidend afschrift (PDF).                                                                                                                                  | Binnen 15 dagen na het besluit. De app toont de einddatum.                                                                       |
| 8   | **Registratie**                  | Admin (actie `EFFECTIVE`, zoals §5.5)   | SELL-rijen, inschrijving `EXCLUSION` in het register. Datum van uitwerking = datum van het besluit [AANNAME, open vraag 25].                                                                          | Binnen 15 dagen na het besluit (6:123 §2). De app toont de einddatum.                                                            |
| 9   | **Uitbetaling**                  | Zoals §7                                | Waarde volgens `exclusionValuation`; vervaldatum volgens `exclusionPaymentTerm`                                                                                                                       | Default: uiterlijk in de maand na de uitsluiting                                                                                 |

Regels:

- Bij het openen van het dossier reserveert de app de aandelen nog niet. Dat gebeurt bij een besluit
  tot uitsluiting, in dezelfde transactie als stap 8 (zoals §5.5).
- Een besluit "niet uitsluiten" sluit het dossier (`DROPPED`). Er verandert niets aan de aandelen.
- Het lid ziet in het portaal **niet** het interne dossier. Het ontvangt de brieven. Of het lid
  opmerkingen via het portaal kan indienen, is een productkeuze; v1 gebruikt de bestaande inbox
  (berichten) en de admin voegt ze toe aan het dossier.
- Is het orgaan de AV, dan moet het besluit op de agenda staan. De admin koppelt het dossier aan
  een agendapunt van het type `RESOLUTION`. De gemotiveerde tekst gaat niet automatisch naar alle
  leden: het voorstel bevat persoonsgegevens. Hoe dat op een AV gebeurt, is open vraag 15.

---

## 9. Van rechtswege (art. 6:121, 6:122) en overlijden

### 9.1 Geen automatische uitvoering in v1

De app voert **nooit** zelf een uittreding van rechtswege uit. Ze maakt een **signaal** aan: een
`ExitSignal` met type, bron en datum. Signalen staan in **Uittreding & uitsluiting → Signalen** en
in de dagelijkse admin-digest.

| Bron                                                                             | Signaal                                                                                            |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `Shareholder.deceasedAt` wordt gezet (via de lidpagina of via `transfer_shares`) | `DEATH`                                                                                            |
| Admin meldt het manueel (bericht van notaris, curator, familie)                  | `DEATH`, `BANKRUPTCY`, `MANIFEST_INSOLVENCY`, `LIQUIDATION`, `INCAPACITY`, `LOSS_OF_QUALIFICATION` |
| Later (niet v1): KBO-status van rechtspersonen                                   | `BANKRUPTCY`, `LIQUIDATION`                                                                        |

Alleen types die in `ipsoJureEvents` staan, of `LOSS_OF_QUALIFICATION` met
`lossOfQualificationEnabled`, kunnen een `MemberExit` worden. Een ander type kan de admin alleen
afsluiten met een notitie.

De admin sluit een signaal af met één van:

- **`EXIT_OPENED`**: de app opent een `MemberExit` met `kind = IPSO_JURE` (of
  `LOSS_OF_QUALIFICATION`), datum van uitwerking = datum van het feit, alle aandelen. Venster en
  oprichtersregel gelden niet (6:121). De begunstigde (erfgenamen, curator, wettelijke
  vertegenwoordiger) wordt in het dossier vastgelegd: naam, hoedanigheid, IBAN, bewijsstuk
  (bv. attest of akte van erfopvolging). Er is geen bestuursgoedkeuring: het dossier start in
  `APPROVED` (reservering zoals §5.5), en de admin zet het op `EFFECTIVE`. Verder zoals §5.5 en §7.
- **`TRANSFERRED_TO_HEIR`**: alleen als `deathHandling = WITHDRAWAL_OR_ADMITTED_HEIR`. Verwijst
  naar een `ShareTransfer` met reden `INHERITANCE`.
- **`DISMISSED`**: met verplichte reden (bv. foute melding).

### 9.2 Botsing met de bestaande erfenisflow

Vandaag gaat overlijden altijd als **overdracht**: `transfer_shares` met `INHERITANCE` zet de
aandelen op naam van een erfgenaam die al aandeelhouder is. De wettelijke default (6:121) is
anders: bij overlijden treedt het lid van rechtswege uit, en de erfgenamen krijgen de **waarde**,
niet de aandelen. Bronsgroen art. 14bis lijkt die default te volgen [AANNAME, open vraag 5].

Of een overdracht aan een erfgenaam kan, hangt af van de statuten en het huishoudelijk reglement
(bijvoorbeeld: de erfgenaam wordt als lid aanvaard). Dat is een juridische lezing per coöp, dus de
app **waarschuwt** en dwingt de admin tot een expliciete keuze. Ze blokkeert niet. Het ontwerp:

| Situatie                                           | Gedrag                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `statutoryExitEnabled` uit                         | Ongewijzigd. Erfenis blijft een overdracht.                                                                                                                                                                                                                                                                                  |
| Aan, `deathHandling = WITHDRAWAL_OR_ADMITTED_HEIR` | Beide mogelijk. Na een overdracht wordt het `DEATH`-signaal afgesloten als `TRANSFERRED_TO_HEIR`.                                                                                                                                                                                                                            |
| Aan, `deathHandling = WITHDRAWAL_ONLY`             | `preview_share_transfer` en `transfer_shares` met `INHERITANCE` tonen een waarschuwing dat de policy een uittreding voorziet. `transfer_shares` vraagt dan een verplichte toelichting (bv. "bestuursbesluit van … aanvaardt erfgenaam als lid"). Het signaal wordt afgesloten als `TRANSFERRED_TO_HEIR` met die toelichting. |

`deathHandling` heeft geen default: de admin kiest bij het aanzetten van de vlag. Of de waarschuwing
een harde blokkering moet worden, hangt af van open vraag 5.

Bestaande overdrachten wegens erfenis blijven staan. De app herschrijft niets met terugwerkende
kracht. Wat er met eerdere erfenissen bij Bronsgroen moet gebeuren, is open vraag 5.

### 9.3 Faillissement en onvermogen

Bij `BANKRUPTCY` of `MANIFEST_INSOLVENCY` gaat de waarde naar de curator of schuldeisers, niet naar
het lid. De begunstigde wordt daarom altijd apart vastgelegd en is nooit automatisch het IBAN van
het lid.

---

## 10. Verslag aan de AV en boekjaar

### 10.1 Boekjaar per coöp

Nieuw op `Coop`:

| Veld                   | Default     | Waarom                                                                                                                                |
| ---------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `fiscalYearStartMonth` | 1 (januari) | Venster, AV-verslag, oprichtersregel                                                                                                  |
| `firstFiscalYearEnd`   | leeg        | Een eerste boekjaar is vaak langer dan twaalf maanden. Nodig voor "derde boekjaar na oprichting".                                     |
| `incorporationDate`    | leeg        | Begin van het eerste boekjaar. `foundedDate` bestaat al, maar is vrije tekst ("29 maart 2012") en dus niet bruikbaar voor berekening. |

Een helper `fiscalYearOf(coop, date)` geeft begin, einde en volgnummer van het boekjaar terug, in
Europe/Brussels (zelfde dagsemantiek als `brusselsDay`). Rapporten die nu kalenderjaren gebruiken
(jaaroverzicht), blijven ongewijzigd. Ze omzetten is een aparte beslissing.

### 10.2 Het verslag

`GET admin/coops/:coopId/reports/exits?fiscalYear=2026` geeft het verslag over een boekjaar, voor
de gewone AV van het volgende boekjaar:

1. **Uittredingen (6:120 §2)**: aantal leden dat uittrad; per klasse het aantal aandelen; het
   betaalde bedrag; andere modaliteiten (waarderingsmethode, gebruikt netto-actief, opgeschorte
   bedragen); het aantal geweigerde verzoeken met de redenen, gegroepeerd per statutaire grond uit
   de `BoardApprovalRequest`-rijen (§4.3.2). Geweigerde toetredingen staan niet in dit verslag.
2. **Uitsluitingen**: aantal, per klasse, bedrag, orgaan. (Niet letterlijk gevraagd door 6:123,
   maar wel door het bouwverzoek.)
3. **Van rechtswege**: aantal per type, bedrag.
4. **Opgeschorte betalingen**: openstaand saldo aan het einde van het boekjaar (CBN raadt aan dit in
   de toelichting van de jaarrekening te vermelden).

Namen alleen als `avReportIncludesNames` aan staat. Weigeringsredenen worden in het anonieme
verslag gegroepeerd per categorie, niet letterlijk geciteerd [AANNAME].

Formaten: JSON (UI), CSV en PDF, in NL/FR/DE/EN. Een knop **"Toevoegen aan vergadering"** maakt
er een `MeetingDocument` van bij een gekozen AV, of een agendapunt `INFORMATIONAL` met de PDF als
bijlage.

Het rapport leest uit de `MemberExit`-dossiers, en controleert die tegen de registerinschrijvingen
van het boekjaar. Een verschil komt als waarschuwing bovenaan.

---

## 11. Datamodel, API, UI

### 11.1 Afhankelijkheid van het register

Dit ontwerp gaat ervan uit dat `t3/register-holdings-as-of` gemerged is, met:

- `RegisterEntryType` `WITHDRAWAL`, `EXCLUSION`, `REPAYMENT` (staan er al);
- `HoldingsAsOfService.getMemberHoldingAsOf()` met `paidInAmount` per klasse (staat er al);
- **nieuw te vragen** aan dat werk:
  1. `RegisterSyncService` vertaalt een `COMPLETED` SELL met `memberExitId` naar `WITHDRAWAL` of
     `EXCLUSION` volgens `MemberExit.kind`, met `paidInAmount` = `totalAmount` van de SELL.
     Dat `totalAmount` is het gestorte bedrag dat vervalt (§5.5, stap 2), **nooit** de
     uittredingswaarde. De uittredingswaarde staat alleen op `MemberExit.amountDue` en komt
     pas via `ExitPayout` als `REPAYMENT` in het register;
  2. een nieuw `RegisterSourceType` `EXIT_PAYOUT`: een `ExitPayout` met status `PAID` wordt
     `REPAYMENT`; status `REVERSED` geeft een `CORRECTION`;
  3. [AANNAME] een gewone SELL zonder `memberExitId` boekt het register ook als `WITHDRAWAL`, want
     de huidige verkoop is een terugname door de coöp;
  4. **geen registerinschrijving voor een verzoek in afwachting** (besluit Q1, §4.3): de sync
     schrijft alleen op goedkeuring. Concreet: een `Registration` in `PENDING` (wacht op bestuur
     of admin) of `CANCELLED` (geweigerd) geeft nooit een `ISSUE`, ook niet als er toch een
     `Payment` aan hangt (bv. uit een migratie of import). Een `MemberExit` in `PENDING_BOARD` of
     `REFUSED` heeft geen SELL-rijen en geeft dus niets. Een test op #292 bewaakt beide gevallen.

Punt 4 volgt vandaag al grotendeels uit de code: een `Payment` kan alleen op `PENDING_PAYMENT` of
`ACTIVE` (`payments.service.ts:36`), en `ISSUE` ontstaat bij de eerste betaling. De expliciete
regel maakt het onafhankelijk van die volgorde.

De `RegisterSyncService` op die branch is nog een stub. Deze afspraken moeten in
`docs/register/holdings-as-of.md` op die branch komen, vóór de bouw.

### 11.2 Schema (voorstel, nog niet gebouwd)

```prisma
// Coop: nieuwe velden
statutoryExitEnabled      Boolean   @default(false)
memberExitRequestsEnabled Boolean   @default(false)
fiscalYearStartMonth      Int       @default(1)
firstFiscalYearEnd        DateTime? @db.Date
incorporationDate         DateTime? @db.Date
boardApprovalForExit      Boolean   @default(false)   // §4.3; vraagt statutoryExitEnabled
boardApprovalForJoin      Boolean   @default(false)   // §4.3.3; los van de exit-module

// BankTransaction: nieuwe velden (terugbetaling na een geweigerde toetreding, §4.3.3)
refundedAt DateTime? @db.Date
refundNote String?

// Shareholder: nieuw veld
isFounder Boolean @default(false)

// Registration: nieuw veld
memberExitId String?   // alleen op SELL-rijen van een uittreding of uitsluiting

enum MemberExitKind   { WITHDRAWAL EXCLUSION IPSO_JURE LOSS_OF_QUALIFICATION }
enum MemberExitStatus { REQUESTED OPEN PENDING_BOARD APPROVED REFUSED DROPPED EFFECTIVE CANCELLED }
enum ExitPayoutStatus { NOT_DUE DUE SUSPENDED PARTIALLY_PAID PAID }   // op het dossier
enum ExitPayoutRowStatus { PLANNED PAID CANCELLED REVERSED }          // op één uitbetaling
enum ExitSignalType   { DEATH BANKRUPTCY MANIFEST_INSOLVENCY LIQUIDATION INCAPACITY LOSS_OF_QUALIFICATION }
enum ExitSignalStatus { OPEN EXIT_OPENED TRANSFERRED_TO_HEIR DISMISSED }
enum PayoutBatchStatus { DRAFT APPROVED BLOCKED CLOSED }
enum BoardApprovalKind   { EXIT JOIN }
enum BoardApprovalStatus { PENDING APPROVED REFUSED WITHDRAWN REVERSED }
// WITHDRAWN: lid trok in; REVERSED: besluit gecorrigeerd door de system admin

model CoopExitPolicy {       // 1-op-1 met Coop; velden zoals §4.2
  coopId            String  @id
  // ... venster, uitwerking, betaaltermijn, weigeringsgronden, plafond, uitsluiting,
  //     van rechtswege, overlijden, AV-verslag
  withdrawalRules   Json    // 1 of 2 regels, gevalideerd met een zod-schema
  statutesReference String?
  updatedAt         DateTime @updatedAt
  updatedByUserId   String?
}

model MemberExit {
  id               String           @id @default(cuid())
  coopId           String
  shareholderId    String
  kind             MemberExitKind
  status           MemberExitStatus
  requestChannel   String?          // PORTAL | ADMIN | LETTER | EMAIL
  requestedAt      DateTime
  scope            String           // ALL | PARTIAL
  lines            Json             // [{ shareClassId, quantity }]
  ruleIndex        Int?             // welke withdrawal rule
  fiscalYearStart  DateTime  @db.Date
  effectiveDate    DateTime? @db.Date
  decisionBody     String?          // BOARD | GENERAL_MEETING
  decisionDate     DateTime? @db.Date
  decisionOutcome  String?          // EXCLUDED | NOT_EXCLUDED; uittreding: zie BoardApprovalRequest
  reasonCategory   String?          // uitsluiting; gegroepeerd in het AV-verslag
  decisionDetail   Json?            // vrije reden, PV-referentie, resolutionId; PII
  navStatementId   String?
  valuationMethod  String?
  valuePerShare    Json?            // { [shareClassId]: "12.3400" }
  amountDue        Decimal?  @db.Decimal(12, 2)
  amountPaid       Decimal   @default(0) @db.Decimal(12, 2)
  payoutStatus     ExitPayoutStatus @default(NOT_DUE)
  payoutDueDate    DateTime? @db.Date
  suspendedSince   DateTime?
  beneficiary      Json?            // van rechtswege: naam, hoedanigheid, IBAN, BIC
  policySnapshot   Json
  idempotencyKey   String?
  createdByUserId  String?
  createdAt        DateTime  @default(now())
  updatedAt        DateTime  @updatedAt

  @@unique([coopId, idempotencyKey])
  @@index([coopId, status])
  @@index([coopId, fiscalYearStart])
  @@index([shareholderId])
}

model BoardApprovalRequest { // §4.3: bestuursgoedkeuringswachtrij voor uittreden en toetreden
  id                String              @id @default(cuid())
  coopId            String
  kind              BoardApprovalKind
  memberExitId      String?             // kind = EXIT
  registrationId    String?             // kind = JOIN
  status            BoardApprovalStatus @default(PENDING)
  submittedAt       DateTime  @default(now())
  submittedByUserId String?             // leeg als het lid zelf indiende (toetreding)
  decisionDate      DateTime? @db.Date  // datum van het bestuursbesluit
  decisionRef       String?             // PV-referentie
  minutesDocumentId String?             // optionele PV-upload
  reasonCategories  String[]            // EXIT + REFUSED: verplicht, uit exitRefusalGrounds;
                                        // JOIN: optioneel tot open vraag 28 beslist is
  refusalReason     String?             // bij REFUSED verplicht; vrije motivering; PII
  decidedByUserId   String?             // wie het besluit registreerde (canRecordBoardDecisions)
  decidedAt         DateTime?           // wanneer het geregistreerd werd

  @@index([coopId, status, kind])
  // plus in de migratie: UNIQUE (memberExitId) en UNIQUE (registrationId), elk
  // WHERE status = 'PENDING'; CHECK (precies één van memberExitId, registrationId is gevuld,
  // passend bij kind) en CHECK (status <> 'REFUSED' OR "refusalReason" IS NOT NULL)
}

model MemberExitEvent {      // alleen toevoegen; tijdlijn voor alle soorten
  id           String   @id @default(cuid())
  coopId       String
  memberExitId String
  type         String   // REQUESTED, SUBMITTED_TO_BOARD, DECIDED, PROPOSAL_SENT,
                        // COMMENTS_RECEIVED, HEARING_REQUESTED, HEARING_HELD,
                        // DECISION_NOTIFIED, EFFECTIVE, SUSPENDED, PAID, CANCELLED, NOTE
  occurredAt   DateTime // datum van het feit (kan in het verleden liggen)
  recordedAt   DateTime @default(now())
  actorUserId  String?
  channel      String?
  detail       Json?    // vrije tekst en bewijs-ID's; PII, zie §12.2
  documentId   String?

  @@index([coopId, memberExitId])
}

model MemberExitDocument {   // bijlagen; alleen voor admins zichtbaar, tenzij shared
  id           String   @id @default(cuid())
  coopId       String
  memberExitId String?
  navStatementId String?
  payoutBatchId  String?
  filePath     String
  kind         String   // PROPOSAL_LETTER, DECISION_LETTER, PROOF_OF_DELIVERY, COMMENTS,
                        // HEARING_MINUTES, BOARD_MINUTES, ANNUAL_ACCOUNTS, BANK_PROOF, OTHER
  sharedWithMember Boolean @default(false)
  uploadedByUserId String?
  createdAt    DateTime @default(now())
}

model NetAssetValueStatement { /* velden zoals §6.1; append-only via supersedesId */ }

model ExitPayout {           // één uitbetaling; register: REPAYMENT (sourceType EXIT_PAYOUT)
  id               String              @id @default(cuid())
  coopId           String
  memberExitId     String
  batchId          String
  status           ExitPayoutRowStatus @default(PLANNED)
  amount           Decimal             @db.Decimal(12, 2)
  bankDate         DateTime?           @db.Date
  proofDocumentId  String?
  idempotencyKey   String?
  paidByUserId     String?
  reversalReason   String?
  createdAt        DateTime            @default(now())

  @@unique([coopId, idempotencyKey])
  @@index([coopId, memberExitId])
  // plus in de migratie: UNIQUE (memberExitId) WHERE status = 'PLANNED'
}

model ExitPayoutBatch {
  id                   String   @id @default(cuid())
  coopId               String
  status               PayoutBatchStatus
  totalAmount          Decimal  @db.Decimal(12, 2)
  netAssetTestPassed   Boolean?
  liquidityTestPassed  Boolean?
  boardDecisionDate    DateTime? @db.Date
  boardDecisionRef     String?
  confirmedByUserId    String?
  confirmedAt          DateTime?
  createdByUserId      String
  createdAt            DateTime @default(now())
}

model ExitSignal {
  id              String           @id @default(cuid())
  coopId          String
  shareholderId   String
  type            ExitSignalType
  factDate        DateTime? @db.Date
  source          String           // DECEASED_AT | MANUAL
  status          ExitSignalStatus @default(OPEN)
  resolution      Json?            // { memberExitId? | shareTransferId? | reason? }
  createdByUserId String?
  resolvedByUserId String?
  createdAt       DateTime @default(now())
  resolvedAt      DateTime?

  @@index([coopId, status])
}
```

Alle nieuwe tabellen dragen `coopId` met `onDelete: Cascade` naar `Coop`, zoals de rest van het
schema. `MemberExitEvent` en `NetAssetValueStatement` krijgen dezelfde append-only triggers als
`register_entries`. Eén gewone Prisma-migratie voegt alles toe, zodat de migraties het schema
exact blijven opleveren (zie #283). Er is geen backfill: zonder vlag is er niets om te vullen.

Een besluit in `BoardApprovalRequest` wijzigt niet meer: de update naar `APPROVED` of `REFUSED` is
voorwaardelijk (`where status = PENDING`, anders `409`). Een fout besluit herstelt de system admin
met een verplichte reden, zoals de correctie in §5.5: de rij gaat naar `REVERSED`, het onderwerp
terug naar zijn wachtstatus (`PENDING_BOARD` of `PENDING`), en er komt een nieuwe rij in `PENDING`.
Een goedkeuring waarop al een reservering of betaling volgde, draai je eerst daar terug. Bij het aanzetten van `boardApprovalForJoin`
blijven bestaande inschrijvingen in `PENDING` bij de admin; alleen nieuwe gaan naar de wachtrij.

### 11.3 Rechten

Twee nieuwe permissies in `CoopPermissions`, standaard **uit** op elke rol (zoals
`canViewVolunteers` en `canManageChargeCards`):

| Permissie                 | Mag                                                                                                                                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `canManageMemberExits`    | Dossiers bekijken en voorbereiden, verzoeken registreren, uitsluitingsstappen vastleggen, netto-actief invoeren, batches samenstellen, betaald markeren, signalen afsluiten, AV-verslag                  |
| `canRecordBoardDecisions` | Bestuursbesluiten registreren: goedkeuring/weigering in de wachtrij (uittreden en toetreden), uitsluitingsbesluit (als het orgaan het bestuur is), bevestiging netto-actief, uitkeringstest op een batch |

Instellingen (`CoopExitPolicy`, vlaggen) vragen `canManageSettings`. Persoonsgegevens in dossiers
worden gemaskeerd zonder `canViewPII`, met de bestaande `mask-pii`-helpers. `SYSTEM_ADMIN` heeft
toegang zoals elders. `statutoryExitEnabled` mag de coop-admin zelf aanzetten (zoals
`volunteersEnabled`), niet alleen de system admin [AANNAME].

### 11.4 API

Lid (`JwtAuthGuard` + `canActForShareholder`, zoals `sell-request`):

| Methode en pad                                              | Doel                                                                                        |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `GET shareholders/:shareholderId/exit/eligibility`          | Venster, in aanmerking komende aandelen per klasse, indicatieve waarde, redenen waarom niet |
| `POST shareholders/:shareholderId/exit-requests`            | Verzoek indienen (`scope`, `lines`, `idempotencyKey`, bevestiging IBAN)                     |
| `GET shareholders/:shareholderId/exit-requests`             | Eigen dossiers met status en uitbetaling (geen interne notities)                            |
| `POST shareholders/:shareholderId/exit-requests/:id/cancel` | Intrekken vóór een besluit                                                                  |

Admin (`admin/coops/:coopId/...`, guards zoals `AdminController`, plus `SubscriptionGuard` voor
schrijfacties):

| Methode en pad                                                                       | Permissie                                                             |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `GET`/`PUT exit-policy`                                                              | `canManageSettings`                                                   |
| `GET exits`, `GET exits/:id`                                                         | `canManageMemberExits`                                                |
| `POST exits` (verzoek per brief/e-mail, of uitsluitingsdossier)                      | `canManageMemberExits`                                                |
| `POST exits/:id/events` (typed DTO per stap)                                         | `canManageMemberExits`                                                |
| `POST exits/:id/decision` (uitsluiting)                                              | `canRecordBoardDecisions` (of koppeling met `Resolution` bij AV)      |
| `GET board-approvals?kind=&status=`, `GET board-approvals/:id`                       | `canRecordBoardDecisions` of `canManageMemberExits`                   |
| `POST board-approvals/:id/decision` (uittreden en toetreden, §4.3)                   | `canRecordBoardDecisions`                                             |
| `POST board-approvals/:id/reverse` (correctie)                                       | alleen `SYSTEM_ADMIN`                                                 |
| `POST exits/:id/effective`, `POST exits/:id/cancel`                                  | `canManageMemberExits`                                                |
| `GET`/`POST nav-statements`, `POST nav-statements/:id/confirm`                       | invoer: `canManageMemberExits`; bevestigen: `canRecordBoardDecisions` |
| `POST payout-batches`, `GET payout-batches/:id`, `GET payout-batches/:id/export.csv` | `canManageMemberExits`                                                |
| `POST payout-batches/:id/board-decision`                                             | `canRecordBoardDecisions`                                             |
| `POST payout-batches/:id/payouts/:payoutId/paid` (met `idempotencyKey`)              | `canManageMemberExits`                                                |
| `POST exits/:id/reverse`, `POST payouts/:payoutId/reverse` (correctie, §5.5)         | alleen `SYSTEM_ADMIN`                                                 |
| `GET exit-signals`, `POST exit-signals`, `POST exit-signals/:id/resolve`             | `canManageMemberExits`                                                |
| `GET reports/exits?fiscalYear=&format=`                                              | `canManageMemberExits` of `canViewReports`                            |
| `GET exits/:id/letters/:kind.pdf`                                                    | `canManageMemberExits`                                                |

Alle routes geven `404` als de vlag uit staat, zoals de vrijwilligersmodule. De `board-approvals`-routes
geven `404` als `boardApprovalForExit` en `boardApprovalForJoin` allebei uit staan. Elke service-methode
neemt `coopId` als eerste parameter en zoekt met `{ id, coopId }`.

MCP: niet in v1. Later eerst leestools (`list_member_exits`, `get_member_exit`,
`list_exit_signals`, `get_exit_report`, met een `READ_ONLY`-sleutel). Schrijftools voor
rechtshandelingen zijn open vraag 20.

PDF-templates in `packages/pdf-templates/src/templates/`: voorstel tot uitsluiting, kennisgeving
van het besluit (eensluidend afschrift), bevestiging van uittreding met berekening, AV-verslag.
De wettelijke tekst in die templates moet juridisch nagelezen worden (open vraag 19).

### 11.5 UI-flows

**Lid** (portaal, alleen met `memberExitRequestsEnabled`):

- Mijn aandelen → knop "Uittreden" → eligibility → keuze alles/deel → bevestiging → dossier.
- Dossierpagina: tijdlijn (ingediend, besluit, uitwerking, uitbetaling of opschorting), bedrag
  met berekening, gedeelde documenten.

**Admin** (menu-item "Uittreding & uitsluiting", alleen met `statutoryExitEnabled` en
`canManageMemberExits`):

- **Verzoeken**: lijst met filters (status, soort, boekjaar), controles per dossier, acties.
- **Uitsluitingen**: dossiers met stappenbalk en termijnen (rood als te laat).
- **Signalen**: open signalen als takenlijst; afsluiten met één van drie uitkomsten.
- **Uitbetalingen**: batches, met opgeschorte bedragen bovenaan.
- **Netto-actief**: statements per boekjaar, historiek, bevestigingsstatus.
- **AV-verslag**: boekjaar kiezen, voorbeeld, export, toevoegen aan vergadering.
- **Instellingen → Statuten: uittreding & uitsluiting**: de policy uit §4.2, met per veld de
  wettelijke default en een uitleg.
- **Instellingen → Bestuursgoedkeuring**: de twee toggles uit §4.3 met een uitleg per toggle. Deze
  kaart staat er ook zonder `statutoryExitEnabled`; `boardApprovalForExit` is dan grijs.

**Bestuur** (gebruikers met `canRecordBoardDecisions`):

- **Bestuursgoedkeuringswachtrij** (§4.3): `BoardApprovalRequest`-rijen in `PENDING`, met een
  filter op soort (uittreden, toetreden). Per verzoek: lid of kandidaat-lid (gemaskeerd zonder
  `canViewPII`), klasse, aantal, bedrag, datum van indiening, controles. Knoppen goedkeuren en
  weigeren. Weigeren vraagt een grond en een motivering.
- Een lijst "Andere te registreren besluiten": uitsluitingen klaar voor besluit, onbevestigd
  netto-actief, batches zonder uitkeringstest.
- Elk besluit: datum, uitkomst, reden, PV-referentie, optioneel PV-upload.
- Het menu-item verschijnt als minstens één toggle of `statutoryExitEnabled` aan staat.

---

## 12. Tenant-isolatie, PII, i18n, tests, bouwplan

### 12.1 Tenant-isolatie

- Elke nieuwe tabel heeft `coopId`. Elke lees- en schrijfquery filtert erop. Relaties naar
  `Shareholder`, `ShareClass`, `Meeting`/`Resolution` en `ShareTransfer` worden gecontroleerd op
  dezelfde `coopId` voor ze gebruikt worden.
- `ExitPayout`-rijen dragen zelf `coopId`; een batch kan alleen dossiers van dezelfde coöp bevatten.
- `BoardApprovalRequest` draagt zelf `coopId`; het onderwerp (`MemberExit` of `Registration`) moet
  dezelfde `coopId` hebben. Elk besluit zoekt met `{ id, coopId }`.
- Lidroutes gaan via `canActForShareholder`; een lid kan geen dossier van een ander lid of een
  andere coöp lezen.

### 12.2 PII in logs, auditlog en GlitchTip

Nieuwe gegevens met persoonsgegevens: weigeringsredenen, uitsluitingsgronden en motivering,
opmerkingen, verslag van de hoorzitting, overlijdens- en faillissementsfeiten, begunstigde
(naam, IBAN).

- **GlitchTip**: `SENSITIVE_KEY` in `packages/shared/src/sentry-scrub.ts` uitbreiden met
  specifieke sleutels: `refusalReason`, `exclusionGrounds`, `motivation`, `memberComments`,
  `hearing`, `beneficiary`, `heir`, `deceased`, `bankruptcy`, `insolvency`, `incapacity`,
  `decisionDetail`. Brede woorden zoals `reason` of `detail` vermijden we: de regex matcht
  substrings, dus die zouden ook `rejectionReason`, foutredenen en elk `details`-veld in de hele
  app maskeren. De prijs: wie later een nieuw PII-veld toevoegt, moet de lijst bijwerken; een test
  op de DTO-velden van de exit-module bewaakt dat. Bestaande sleutels blijven. De scrubbing wordt
  niet verzwakt.
- **Applicatielogs**: alleen ID's, soort en status. Nooit vrije tekst of namen.
- **Auditlog**: elke statuswijziging, besluit, NAV-bevestiging, batchbesluit en betaling. In
  `changes` alleen veldnamen en niet-persoonlijke waarden (status, bedragen, datums); vrije tekst
  staat in de dossiertabellen, niet in het auditlog.
- **E-mails aan admins**: geen gronden of redenen, alleen "nieuw dossier" met link.
- **MCP**: dezelfde `canViewPII`-maskering als de REST-API.
- **Bewaartermijn**: dossiers blijven bestaan zolang het register bestaat (registerinschrijvingen
  verwijzen ernaar). Of interne stukken (hoorzitting, opmerkingen) na een termijn weg mogen, is
  open vraag 18.

### 12.3 i18n

- Nieuwe namespace `memberExit` in `apps/web/messages/{nl,fr,de,en}.json`.
- E-mails aan het lid (ontvangst, besluit, uitwerking, uitbetaald, opgeschort) en aan admins in de
  vier talen; voor de toetreding ook "wacht op goedkeuring", "goedgekeurd, hier zijn de
  betaalgegevens" en "geweigerd, met reden", met de bestaande taalfallback van de e-mailmodule.
- PDF-templates in de vier talen. Juridische termen volgen de officiële NL-, FR- en DE-versie van
  het WVV (bv. uittreding / démission / Austritt; uitsluiting / exclusion / Ausschluss)
  [AANNAME: termen nakijken in de Duitse vertaling op Justel].
- Bedragen en datums via `formatCurrency` en de locale van de gebruiker.

### 12.4 Tests

Unit (`*.spec.ts`, gemockte Prisma):

1. Eligibility: venster (default, custom, hele jaar), minimumtermijn per startregel, oprichter in
   boekjaar 1-2 geweigerd en in boekjaar 3 toegelaten (ook met een verlengd eerste boekjaar),
   minderjarige.
2. Waardering per v1-methode, met netto-actief boven en onder de inbreng, afronding.
3. Statusovergangen: elke toegelaten overgang en weigering van elke niet-toegelaten overgang.
4. Uitkeringstest: geen betaalactie zonder `APPROVED`-batch; `BLOCKED` zet alles op `SUSPENDED`;
   opgeschorte dossiers bovenaan; een dossier kan niet in twee open batches; dividendwaarschuwing
   bij een opgeschort saldo.
5. Eigenaarschap: `approve`, `reject`, `cancel`, `complete` op een SELL met `memberExitId` geven `409`.
6. Uitsluitingstermijnen: één maand, 15 dagen, verhoor verplicht als gevraagd.
7. Overlijden: `deathHandling` beide waarden; waarschuwing en verplichte toelichting bij
   `WITHDRAWAL_ONLY`.
8. Vlag uit: elke nieuwe route geeft `404`, `sell-request` werkt zoals vandaag.
9. PII-scrubbing van de nieuwe sleutels, en `rejectionReason` blijft leesbaar.
10. Bestuursgoedkeuring (§4.3): toggle uit geeft geen wachtrijrij (uittreding naar `APPROVED`,
    toetreding volgens `requiresApproval`); toggle aan geeft `PENDING_BOARD` of `PENDING` plus één
    `BoardApprovalRequest`; weigeren zonder reden of zonder statutaire grond (uittreding) geeft
    `400`; generieke `approve`/`reject` op een inschrijving in de wachtrij geeft `409`; een tweede
    besluit op dezelfde rij geeft `409`; de registratiepagina en ontvangstmail tonen geen OGM.

DB-tests (`*.db.spec.ts`, echte Postgres):

1. `APPROVED` reserveert (PENDING SELL); een verkoop of overdracht van dezelfde aandelen daarna
   faalt. `EFFECTIVE` zet ze op COMPLETED zonder Payment met `processedAt` = datum van uitwerking;
   het lid wordt `INACTIVE` bij nul aandelen; registersync maakt `WITHDRAWAL`; een betaalde
   `ExitPayout` maakt `REPAYMENT`; de kapitaalstaat telt het vervallen kapitaal op de datum van
   uitwerking.
2. Gelijktijdigheid en idempotentie: hetzelfde verzoek twee keer geeft één dossier; twee
   gelijktijdige `EFFECTIVE`-acties geven één uitwerking; betaald markeren twee keer geeft één
   betaling.
3. Correctie: een omgekeerde uitwerking zet de SELL-rijen op `CANCELLED` en geeft een `CORRECTION`.
4. Append-only: `UPDATE` en `DELETE` op `member_exit_events` en `net_asset_value_statements` falen.
5. **Tenant-isolatie**: coöp A kan geen dossier, signaal, statement of batch van coöp B lezen of
   wijzigen; een batch met een dossier-ID van coöp B wordt geweigerd en schrijft niets; een lid
   van coöp A ziet geen dossiers van coöp B; het AV-verslag van coöp A telt niets van coöp B.
6. AV-verslag over een boekjaar dat niet op 1 januari begint.
7. Wachtrij en register: een toetreding in de wachtrij met een (geïmporteerde) `Payment` geeft
   geen `ISSUE`; na goedkeuring en betaling wel. Een geweigerde toetreding geeft nooit een
   registerinschrijving en de bankimport toont de waarschuwing "manueel terugbetalen". Een
   uittreding in `PENDING_BOARD` heeft geen SELL-rij en geen `WITHDRAWAL`.
8. Tenant-isolatie van de wachtrij: een besluit op een `BoardApprovalRequest` van coöp B via de
   routes van coöp A geeft `404` en schrijft niets.

E2E (Playwright): lid dient een verzoek in (groene controles, toggle aan) → bestuur keurt goed → admin zet
`EFFECTIVE` → batch → uitkeringstest → betaald → lid ziet `PAID`. Tweede scenario: kandidaat-lid
schrijft in met `boardApprovalForJoin` aan → ziet geen OGM → bestuur keurt goed → lid krijgt de
betaalmail → betaling → lid is `ACTIVE`.

### 12.5 Gefaseerd bouwplan

Voorwaarde: het formele register is gemerged, met de afspraak uit §11.1. Dagen zijn
ontwikkeldagen (bouw, tests, i18n, PR), zonder wachttijd op juridische antwoorden of review.

| Fase | Inhoud                                                                                                                                                                                                                                                          | Dagen         |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1    | Schema en migratie, vlaggen, boekjaar, `isFounder`, `CoopExitPolicy` + instellingenpagina, permissies, scrub-sleutels, `BoardApprovalRequest` + toggles                                                                                                         | 2-3           |
| 2    | Uittreding: eligibility, lidportaal, admin-registratie, bestuursgoedkeuringswachtrij (service, routes, UI), reservering en `EFFECTIVE` met SELL-rijen, eigenaarschapsregel, correctie, registersync, reconciliatie, kapitaalrapporten uit het register, e-mails | 4,5-5,5       |
| 3    | Netto-actief, waardering, `ExitPayout` en batch, uitkeringstest, opschorting, dividendwaarschuwing, manueel betaald, CSV                                                                                                                                        | 2-3           |
| 4    | Uitsluiting: dossier, tijdlijn, termijnen, PDF-brieven, koppeling AV-resolutie                                                                                                                                                                                  | 2-3           |
| 5    | Signalen van rechtswege, takenlijst, begunstigde, samenspel met erfenisoverdracht                                                                                                                                                                               | 1-2           |
| 6    | AV-verslag (JSON/CSV/PDF), toevoegen aan vergadering, docs                                                                                                                                                                                                      | 1             |
| 7    | Toetreding met bestuursgoedkeuring (§4.3.3): inschrijving naar de wachtrij, `409` op generieke goedkeuring, registratiepagina en mails zonder OGM tot goedkeuring, weigering met reden, waarschuwing bij ontvangen betaling, tests en E2E                       | 2-3           |
|      | **Totaal**                                                                                                                                                                                                                                                      | **14,5-20,5** |

In fase 2 krijgt de reconciliatie (`countOperationalHoldings` in `register-derive.ts`) dezelfde
uittredingsregel als de registersync: voor een SELL met `memberExitId` telt `totalAmount` als
vervallen gestort bedrag, niet aantal × prijs van de BUY. Anders geeft een uittreding met niet
volgestorte aandelen een blijvende mismatch tussen register en app.

Fase 2 kreeg 0,5 dag extra voor de wachtrij. Het schema van de wachtrij in fase 1 past in de
bestaande marge. Fase 7 is de toetredingstoggle: **2 tot 3 extra dagen**. Ze hangt alleen af van
fase 1 en de wachtrij uit fase 2, niet van de uittredingsfasen 3 tot 6, en kan dus vroeg komen.
Samen is de extra scope van het Q1-besluit 2,5 tot 3,5 dagen. De vorige versie vermeldde 11-16
dagen, maar de fasen telden toen al op tot 12-17; het nieuwe totaal is 14,5-20,5.

Elke fase is een eigen PR, achter de vlaggen. Fasen 1 tot 3 samen leveren een bruikbare
uittreding voor een coöp als Bronsgroen, met manuele uitbetaling. Fasen 4 tot 6 kunnen in een
andere volgorde als het bestuur dat wil.

Buiten scope van v1: pain.001 (wave 2), Ponto-matching van uitgaande betalingen, KBO-signalen,
automatische uitwerking, roerende voorheffing op uitkeringen boven de inbreng, wijziging van de
bestaande rapporten naar boekjaren, en alles wat in §4.2 en §6.2 als _(later)_ staat (jaarlijks
plafond, wachtrij voor het volgende venster, tweede uittredingsregel, Ecopower- en ECoOB-/ECO2050-
waardering), gedeeltelijke goedkeuring van een batch, MCP-tools.

---

## 13. Open vragen voor Wouter en het bestuur

Juridisch en statutair (Wouter, bestuur Bronsgroen, eventueel notaris of Febecoop):

1. ~~**Goedkeuring door het bestuur.**~~ **Beslist (2026-11-29, Wouter).** Bestuursakkoord voor
   uittreden en toetreden is een per-coöp optie met twee toggles, `boardApprovalForExit` en
   `boardApprovalForJoin`, standaard uit. Aan: het verzoek gaat naar de
   bestuursgoedkeuringswachtrij en de registerinschrijving volgt pas na goedkeuring. Uit: het
   verzoek volgt de statuten automatisch. Uitwerking in §4.3. **Resterende juridische nuance:**
   6:120 §1 blijft dwingend. Een weigering van een uittreding kan dus alleen op statutaire gronden,
   met een verplichte reden (§4.3.2). Dat bevestigt best een jurist.
2. **Terugneming en uittreding bij Bronsgroen.** Art. 12 (terugneming van een deel, na 5 jaar vanaf
   1 januari na inschrijving, eerste semester, bestuur beslist) en art. 13 (uittreding, vanaf het
   zesde jaar na de laatste inschrijving). Zijn dat twee regimes van één 6:120-uittreding? Welke
   waarde geldt voor een terugneming (de statuten zeggen alleen "nominale waarde" bij uittreding)?
3. **Nominale waarde en het netto-actief.** Bronsgroen betaalt bij uittreding de nominale waarde.
   Geldt het plafond van het netto-actief (6:120 §1 lid 2, 5°, aanvullend) dan niet? De
   uitkeringstesten (6:115-6:116) blijven volgens ons ontwerp altijd gelden. Klopt dat?
4. **Minderjarigen en oprichters bij Bronsgroen.** Geldt "5 jaar vanaf meerderjarigheid" (art. 12)
   ook voor uittreding (art. 13)? Wie zijn de oprichters, en willen we `isFounder` voor hen zetten?
5. **Overlijden.** Bronsgroen art. 14bis zegt dat erfgenamen de waarde krijgen. OpenCoop doet erfenis
   nu als overdracht aan een erfgenaam-lid. Laat het huishoudelijk reglement of een bestuursbesluit
   toe dat een erfgenaam lid wordt (`WITHDRAWAL_OR_ADMITTED_HEIR`)? Wat doen we met erfenissen die
   al als overdracht geboekt werden?
6. **Termijn en bewijs bij van rechtswege.** 6:121 sluit alleen termijnen 1° en 2° uit. Welke
   betaaltermijn geldt voor erfgenamen of curator? Welk bewijsstuk vragen we (attest of akte van
   erfopvolging, vonnis)?
7. **Jaarlijks plafond.** Mag een plafond zoals ECO2050 (10 % per boekjaar) naast het dwingende recht
   van 6:120 §1? Bouwen we het in v1?
8. **Verzoeken buiten het venster.** Weigeren, of bewaren voor het volgende venster?
9. **Wie registreert bestuursbesluiten.** Welke gebruikers krijgen `canRecordBoardDecisions`? Vier
   ogen (voorbereider ≠ bestuurder) verplicht? Is een PV-upload verplicht of volstaat een referentie?
10. **Uitkeringstest per batch.** v1 vraagt een bestuursbesluit per batch. Volstaat ook één besluit
    per periode (bv. na de jaarrekening, twaalf maanden geldig)? Mag het bestuur een deel van een
    batch toelaten, en dan een gedeeltelijke betaling per lid? Speelt een commissaris een rol?
11. **Netto-actief per klasse.** Wie levert de waarde per aandeel per klasse (boekhouder)? Mag een
    tussentijdse staat als bron? Welk referentiejaar per soort vertrek (Ecopower: jaar van het
    verzoek; Bronsgroen bij uitsluiting: vorig boekjaar)?
12. **Fiscaliteit.** Een uitkering boven de gestorte inbreng kan roerende voorheffing dragen. Valt
    dat buiten v1, zolang Bronsgroen nominaal uitbetaalt? (Boekhouder.)
13. **Moment van de kapitaalvermindering.** Boeken we de daling van het kapitaal op de datum van
    uitwerking (schuld, CBN 2022/02) of op de betaaldatum? Wat moet de kapitaalexport tonen?
    (Boekhouder.)

Uitsluiting:

14. **Kanaal van kennisgeving.** Bronsgroen art. 14 schrijft een aangetekende brief voor. Mag e-mail
    volgens art. 2:32 voor leden die e-mail als communicatiemiddel aanvaardden? Welk bewijs bewaren we?
15. **Uitsluiting op de AV.** Als de AV beslist: hoe brengen we een gemotiveerd voorstel met
    persoonsgegevens op de agenda zonder het naar alle leden te mailen?
16. **Gronden en waarde bij Bronsgroen.** Exacte tekst van de gronden (art. 14 en huishoudelijk
    reglement) voor de templates. Klopt onze lezing van de waarde: jaarrekening van het vorige
    boekjaar, zonder reserves, max. volgestort? Betaaltermijn: de wettelijke "maand na de
    uitsluiting"?

Product en verslag:

17. **AV-verslag.** Namen erin (statuten van Bronsgroen zwijgen, dus default: nee)? Uitsluitingen en
    van rechtswege in hetzelfde verslag?
18. **Bewaartermijn.** Hoe lang bewaren we interne stukken (opmerkingen, verslag hoorzitting,
    weigeringsredenen) na afsluiting? Het register zelf blijft.
19. **Templates.** Wie leest de juridische tekst van de brieven en het verslag na (Febecoop, notaris,
    advocaat), in NL, FR en DE?
20. **MCP.** Blijven rechtshandelingen (besluit, uitwerking, betaald) buiten de MCP-schrijftools?
21. **Bestaande verkoop.** Akkoord dat de verkoop "tegen aankoopkoers" voor coöps met de vlag aan
    verdwijnt en opgaat in de uittreding? Voor coöps zonder vlag blijft ze ongewijzigd.
22. **Aansprakelijkheid na uittreding.** Bronsgroen art. 13 en 14: de aansprakelijkheid van een
    uitgetreden lid loopt tot het einde van het boekjaar. Moet de app dat tonen of opvolgen?
23. **6:122 bij Bronsgroen.** Gebruikt Bronsgroen verlies van hoedanigheid (art. 8,
    toetredingsvoorwaarden in het huishoudelijk reglement) als uittreding van rechtswege? De
    statuten noemen het alleen als grond voor uitsluiting.

24. **Voorrang op dividend.** Een opgeschort saldo gaat volgens 6:120 §1 lid 3 voor op elke andere
    uitkering. v1 toont een waarschuwing in de dividendmodule. Moet de app een dividenduitkering
    blokkeren zolang er een opgeschort saldo is?
25. **Moment van uitwerking.** Klopt onze lezing dat de aandelen vernietigd zijn (en stemrecht en
    dividend vervallen) op de datum van uitwerking, ook als de betaling opgeschort is? En geldt bij
    uitsluiting de datum van het besluit, of de datum van de kennisgeving?

Bestuursgoedkeuring (na het besluit over vraag 1):

26. **Bijkomende aankopen.** `boardApprovalForJoin` geldt in dit ontwerp alleen voor de eerste
    inschrijving (toetreding). Moeten bijkomende aandelen van een bestaand lid ook naar de
    wachtrij, of volstaat `requiresApproval` daarvoor?
27. **Terugbetaling na weigering.** Een betaling die toch binnenkwam voor een geweigerde
    toetreding betaalt de coöp manueel terug. Moet de app die terugbetaling verder opvolgen (eigen
    status, bewijsstuk, later pain.001), of volstaat een notitie op de bankimporttransactie?
28. **Toetredingsvoorwaarden.** Moet de weigering van een toetreding, net als bij uittreding, een
    grond uit een statutaire lijst kiezen (bv. Bronsgroen art. 8 en het huishoudelijk reglement)?
    Hoe vrij is het bestuur hier bij een erkende coöperatie?

---

## 14. Bronnen

Wettekst (authentiek):

- WVV, 23 maart 2019, Justel 2019A40586, art. 2:32, 6:115-6:117, 6:120-6:123:
  https://www.ejustice.just.fgov.be/eli/wet/2019/03/23/2019A40586/justel

Duiding (niet authentiek):

- CBN-advies 2022/02, "Uittreding en uitsluiting lastens het vennootschapsvermogen bij de BV en CV –
  Scheidingsaandeel":
  https://www.cbn-cnc.be/nl/adviezen/uittreding-en-uitsluiting-lastens-het-vennootschapsvermogen-bij-de-bv-en-cv
- CBN-ontwerpadvies "Winstuitkering: de uitkeringstesten voor de BV en CV" (6 november 2024, ontwerp):
  https://www.cnc-cbn.be/sites/default/files/2024/draft/ED_NL_Uitkeringstesten.pdf

Statuten (publiek, gelezen 29/11/2026; latere wijzigingen niet nagekeken):

- Bronsgroen cv, statuten 18 oktober 2023, art. 12, 13, 14, 14bis, 26:
  https://bronsgroen.be/documents/Bronsgroen-cv_Statuten-20231018.pdf
- Ecopower cv, statuten 2021, art. 12, 14, 15, 16, 34:
  https://cdn.nimbu.io/s/4tn7vz5/channelentries/1jm4zpf/files/Ecopower_Statuten_2021_1_.pdf
- Energent cv, statuten 2022, art. 13, 15, 16, 17, 40:
  https://energent.be/wp-content/uploads/2022/06/Energent-statuten-2022.05.21.pdf
- ECoOB, statuten gewijzigd 1 juni 2024, art. 11, 13, 14, 15, 32:
  https://cdn.nimbu.io/s/ej0xo1d/assets/1779343048136/20240621-statuten-ecoob.pdf
- ECO2050 cv, gecoördineerde statuten (BAV 30 juni 2020), art. 17, 18, 19, 44:
  https://eco2050.be/wp-content/uploads/2024/11/Gecoordineerde_staturen_ECO2050.pdf

Niet gevonden: publieke modelstatuten van REScoop Vlaanderen of Febecoop.

Intern: inschatting Emiel (29/11/2026), bouwverzoek Olaf (29/11/2026), register-ontwerp op branch
`t3/register-holdings-as-of` (`register.types.ts`, schema `RegisterEntry`).
