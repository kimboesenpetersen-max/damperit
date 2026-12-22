Med `-Persistent` kan den isolerede Windows-test bevare testfirmaer, kontrollere abonnement ved adgang og teste lokal backup. Se [Windows-testen](WINDOWS-TEST.md). Dette ændrer ingen installationer i drift.

Se [Windows-testen](WINDOWS-TEST.md) for den aktuelle APV-gren og frivillig levering til egen testindbakke. Den nye APV-gren er nødvendig for mail.test.mjs.

# DamperIT – kundeoprettelse i sandkassen

## Kontrol af betaling og genstart

Kør de lokale tests fra denne mappe med Node 22.13+ og de to isolerede projektkopier fra [Windows-testen](WINDOWS-TEST.md). Efter installation af afhængigheder kan du køre følgende i PowerShell uden Stripe-nøgle, ekstern mail eller adgang til driften.

```powershell
$env:APV_TEST_FIXTURE=(Resolve-Path ../../apv/test/checkout-fixture.js).Path
$env:TIDSREG_TEST_FIXTURE=(Resolve-Path ../../tidsreg/server/test/checkout-fixture.js).Path
node --test ../../apv/test/buyer-invite.test.js
node --test
```

- Alle køb kræver en kendt testordre med matchende mail, testpris, én vare, DKK-total, månedligt interval, kunde og abonnement. En abonnementsreference kan kun knyttes til én ordre.
- Ved produktvis oprettelse registrerer SQLite hvert afsluttet trin i `checkout_steps`. En pakke udløser først aktivering, når begge trin er gennemført. Hver adapter skal selv håndhæve `idempotencyKey` varigt sammen med firmaoprettelsen. Ved et nedbrud før kvittering kan samme kald komme igen efter to minutter.
- `activation_outbox` holder styr på uafsluttet levering uden at gemme aktiveringslinket. Efter en uklar SMTP-kvittering kan der komme en ekstra mail. Genforsøget erstatter det gamle link, og et indløst link kan aldrig indløses igen.
- `node --test recovery.test.mjs` afprøver en separat SQLite-fil med simulerede produktadaptere og Stripe. Ved genstart kontrolleres det aktuelle testabonnement før genoptagelse og igen ved indløsning. Der ændres ingen eksisterende adgange. Brug kun en ny testdatabase. Genoptagelse forudsætter de samme adaptere og samme prisopsætning.
- Den almindelige Windows-test uden -Persistent bruger fortsat midlertidige firmaer og en database i hukommelsen. Den har ingen varig genstartsfunktion og kræver ikke flere Stripe-rettigheder. Efter genstart kræves en ny testordre.

## Afgrænsning før drift

Der er ingen tilkobling til installerede kundesystemer. Før idriftsættelse mangler varige adaptere til APV og TidsReg, styring af adgang gennem hele abonnementets levetid, begrænsede genforsøg med driftsalarmer, sikker genudstedelse ved udløb, backup og en særskilt godkendt driftsopsætning. Ingen livebetaling er aktiveret.

## Testopsætning

Ikke klar til offentlig drift. Intet i mappen installerer, starter eller udgiver en tjeneste på den eksisterende server. Ingen Stripe-nøgler eller kundeoplysninger må gemmes i repoet. Brug kun opdigtede testdata.

**Testet flow:** forbered checkout ud fra serverens plan/pris-mapping, godkend kun Stripe-testevents med SDK'ets signaturkontrol, kræv faktisk bekræftet betaling og korrekt DKK-månedspris, og registrér købet varigt i en separat SQLite-fil. Kvitteringssiden udsteder aldrig loginadgang. Fejl ved en testadapter giver HTTP 503, så Stripe kan prøve igen; adapteren skal selv anvende ordre-id som varig idempotensnøgle. Eksekverbar startfil tilslutter aldrig en produktionsadapter.

- Node.js 22.13+; installer biblioteket med `npm ci`.
- Kør `npm test` (ingen netværk, ingen Stripe-nøgle; svar fra Stripe Checkout og adapter simuleres, webhook-signaturer kontrolleres med Stripe SDK).
- Konfigurér en separat Stripe-sandkasse, opret kun APV i første test (200 DKK månedligt), og brug en hemmelig testnøgle og særskilt webhook-hemmelighed via miljøvariabler. For denne isolerede test er prisen et teknisk fixture, **ikke en beslutning om moms**.
- `CHECKOUT_ORIGIN`: checkout-serverens offentlige HTTPS-origin eller loopback med port til lokal test. `CHECKOUT_DB`: særskilt skrivbar sti uden for webroden. `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_APV`; lad `STRIPE_PRICE_TIDSREG` og `STRIPE_PRICE_BOTH` være tomme, indtil TidsReg er testet. Start med `npm start` (lytter kun på loopback).
- Website formular: `POST /checkout` med `application/x-www-form-urlencoded` og felterne `plan` (`apv`, `tidsreg`, `both`), `company`, `email`. Hold endpoint frakoblet i produktion. Ved manuel test kan en lokal HTML-formular sende til loopback.
- Webhook: `POST /stripe/webhook`, Stripe CLI eller en særskilt HTTPS-testadresse. Abonnér kun på `checkout.session.completed` og `checkout.session.async_payment_succeeded` her. Forsøg et gennemført køb, annullering, en gentaget event og checkout efter en kort serversvigt. Test aldrig med et rigtigt kort eller på escape-shoppen.
- Før lancering: e-mail- og engangsaktivering bundet til det købte firmarum, sikker integration til APV/TidsReg, idempotent oprettelse på tværs af processer, vedvarende genforsøg og driftsalarmer, afklaring af moms og opsigelse, håndtering af fornyelse/mislykket betaling/annullering, adgangsstyring og backup-gendannelse uden at ændre eksisterende kundemiljøer. Opret ikke offentlige betalingssider, før det er verificeret.


## Engangslink i lokal test

Den valgfrie integrationstest simulerer en mail kun til den købte ordres e-mail, efter Stripe-bekræftelse og oprettelse af testfirma. Testen bruger en falsk indbakke i hukommelsen, og `npm start` tilslutter hverken en mailudbyder eller kundeadgang. At hente linket godkender ikke noget; bekræftelse kræver en separat handling. Linket udløber efter 30 minutter og kan ikke genbruges. Ingen virkelig mail bliver sendt. Produktion kræver en varig mailkø med genforsøg og en aktiveringshandling, der tildeler adgang til den rigtige administrator.

Tilføj `TIDSREG_TEST_FIXTURE=/absolut/sti/til/tidsreg/server/test/checkout-fixture.js` til samme testkommando for også at prøve APV + TidsReg. Fixturen findes i [TidsReg #5](https://github.com/kimboesenpetersen-max/time-registrering./pull/5). Testen indløser TidsRegs eksisterende administratorinvitation; den indløser ikke aktiveringslinks for rigtige kunder.

## Lokal test af de tre planer med SMTP

Kør npm ci og angiv APV_TEST_FIXTURE samt TIDSREG_TEST_FIXTURE som absolutte stier til de to lokale checkout-fixture.js-filer fra APV #6 og TidsReg #5. Installer applikationernes egne afhængigheder først. Med begge stier kører npm test også mail.test.mjs. Testen simulerer Stripe, starter en separat lokal SMTP-modtager, læser mailen, indløser engangslinket og logger ind i de valgte programmer. Kun adresser på example.test accepteres i denne tilstand.

Til interaktiv sandkassetest kan npm start nu tilslutte disse samme midlertidige firmaer. Sæt LOCAL_SMTP_PORT til porten på en isoleret lokal SMTP-indbakke uden videresendelse, CHECKOUT_DB til :memory: og CHECKOUT_ORIGIN til http://127.0.0.1:3015. Angiv begge fixturestier, Stripe-testnøgle, alle tre månedlige testpris-id'er og Stripe CLI-lytterens webhook-hemmelighed via miljøet. Videresend kun testevents til http://127.0.0.1:3015/stripe/webhook og åbn http://127.0.0.1:3015/checkout. Kør alt på samme isolerede testmaskine. Eksponér aldrig testserverne offentligt. Genstart fjerner sammenhængen mellem ordre og testfirma. Uden LOCAL_SMTP_PORT fungerer npm start fortsat uden aktivering.

Testfirmaerne er kun egnede til lokale testdata. Produktionsadgang kræver særskilt installation og sikker administratoroprettelse. SMTP-testen beviser hverken ekstern levering eller betaling hos Stripe.

Når den lokale SMTP-test kører, genkontrollerer serveren også sine egne uafsluttede ordrer hos Stripe hvert 15. sekund. Den kræver en betalt testsession med matchende ordre, session, mail, pris, total, valuta og månedsinterval. Kunden behøver ikke at vende tilbage til siden. En manglende webhook forhindrer dermed ikke testen i denne proces. Funktionen stopper med processen og må kun bruges med loopback, midlertidige firmaer og en database i hukommelsen. Brug stadig webhook ved test af leveringen fra Stripe.
