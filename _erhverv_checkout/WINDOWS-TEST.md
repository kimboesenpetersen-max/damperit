# DamperIT på Windows · separat test

Kør i en ny, tom testmappe med adgang til de private GitHub-arkiver, Git og Node 22.13 eller nyere. Brug aldrig driftsmapperne. Der skal ikke ændres noget i Tailscale, firewall, Windows-opgaver eller på hjemmesiden. Undlad at udstille testserverne via Funnel. Brug en separat terminal uden logning af følsomme oplysninger.

## Klargøring

Kør følgende i PowerShell fra den tomme mappe. Stop, hvis en kommando fejler.

```powershell
git clone --branch apv-buyer-invitation --single-branch https://github.com/kimboesenpetersen-max/apv.git apv
git -C apv checkout --detach fcb7486f82b055928bc01e14797b5183d8d8d5ad
git clone --branch tidsreg-checkout-local-fixtures --single-branch https://github.com/kimboesenpetersen-max/time-registrering..git tidsreg
git -C tidsreg checkout --detach 98022bed0bd52c8ec4049dc8187020e36fca5bf3
git clone --branch erhverv-stripe-sandbox --single-branch https://github.com/kimboesenpetersen-max/damperit.git damperit
npm.cmd --prefix ./apv ci --ignore-scripts --no-audit --no-fund
npm.cmd --prefix ./damperit/_erhverv_checkout ci --ignore-scripts --no-audit --no-fund
node --test ./apv/test/buyer-invite.test.js
powershell.exe -NoProfile -File ./damperit/_erhverv_checkout/windows-test.ps1
```

Brug den lokale, interaktive terminal til at indtaste SMTP-server, port, din egen testmail, appkode og Stripe-nøgle til sandkassen. Indtast aldrig hemmeligheder i chat, Git, filer eller kommandolinjen. Brug en begrænset testnøgle med læseadgang til priser og læse- og skriveadgang til Checkout Sessions. Ingen live-nøgler. SMTP skal understøtte TLS og godkende afsenderens mailadresse som brugernavn. Kun denne adresse kan modtage testmailen. Ingen af værdierne skal sendes til support.

## Prøvekøb

1. Åbn http://127.0.0.1:3015/checkout på test-pc'en. Vælg pakken og brug et opdigtet firma og fx firma@example.test. Kontrollér, at Stripe viser sandkassen og 300 DKK om måneden.
2. Brug Stripes offentlige Visa-testkort 4242 4242 4242 4242 med fremtidig dato og tre vilkårlige cifre. Brug ingen rigtige kortoplysninger.
3. Hold terminalen åben. Tjenesten tjekker sine testordrer hos Stripe hvert 15. sekund. En lokal testmail i de automatiske tests beviser ikke ekstern levering. Bekræft, at præcis én mail kommer frem til den valgte indbakke.
4. Åbn mailens link på samme pc inden 30 minutter. Brug APV-koden og TidsReg-invitationen fra bekræftelsessiden. Brug opdigtede adgangskoder. Log ud og ind igen i begge programmer. Kontrollér, at et nyt forsøg med samme link afvises.
5. Annullér kun det nyoprettede abonnement i sandkassen. Afslut med Ctrl+C. Del kun testresultater og fejl uden koder, links, adresser eller nøgler.

Denne test bruger midlertidige firmaer og leverer ikke kundeadgang i drift. Den tester ikke adgang fra andre enheder. Ved genstart eller udløb skal der laves en ny testordre. Tjek abonnementer i sandkassen efter afbrudte forsøg. Stop ved fejl. Aktivér ikke livebetaling.

## Valgfri test af genstart og gendannelse

Den almindelige Windows-test er uændret. Til varige, isolerede testfirmaer skal sandkassens begrænsede nøgle desuden kunne læse abonnementer. Kør fra samme separate testmappe med den opdaterede checkout-gren. Brug kun opdigtede kundedata. Kopiér aldrig rigtige kundedatabaser ind i testmappen.

```powershell
powershell.exe -NoProfile -File ./damperit/_erhverv_checkout/windows-test.ps1 -Persistent
```

- Database, sessionsdata og testfirmaer ligger under %LOCALAPPDATA%\DamperIT-Checkout-Sandbox. Testprogrammerne lytter kun på 127.0.0.1. Hvert firma og produkt får en selvstændig database og en fast lokal port. En optaget port eller manglende database skal undersøges, før testen fortsættes. Slet ikke en eksisterende installation.
- Hold testabonnementet aktivt gennem begge genstarter. Efter modtagelse af mailen skal serveren afsluttes med Ctrl+C. Afvent beskeden om kontrolleret testbackup. Start på samme måde igen. Aktivér begge produkter. Gem kun de lokale loginadresser uden invitationsparametre. Efter anden genstart skal begge login virke. Annullér derefter kun det nye testabonnement. Afprøv begge login igen, og kontrollér at de bliver afvist.
- Hver forespørgsel til programmerne kræver et aktivt testabonnement hos Stripe. Ved manglende svar fra Stripe er testadgangen midlertidigt lukket. Det er en konservativ testregel. En eventuel betalingsfrist for rigtige kunder er endnu ikke besluttet.
- En udløbet, ubrugt aktiveringsmail kan genudstedes fra linket til samme testindbakke. Et indløst link kan ikke genudstedes her. Efter fem leveringsfejl standser automatiske mailforsøg. Terminalen viser fejlen. Der er ingen ekstern alarmering.
- En ren nedlukning laver en ny lokal sidemappe med tidsstempel og kontrollerer SQLite-integriteten. Den indeholder fortrolige testdata og skal blive på testmaskinen. Ved gendannelsestest standses alle testprocesser først. Bevar den eksisterende mappe, og brug en kopi af en kontrolleret backup som ny testmappe. Ingen automatisk oprydning. En maskinfejl kan ødelægge både original og kopi.

Lokale testporte må aldrig viderestilles med Funnel. Denne variant er fortsat kun til test. Den har ingen kobling til kundernes eksisterende installationer.

### Én indtastning ved en komplet genstartstest på Windows

Brug `pwsh -NoProfile -File ./damperit/_erhverv_checkout/windows-test.ps1 -Persistent -RestartTest` fra den separate testmappe med en helt ny sandkasse. Det første vindue holder oplysningerne i hukommelsen under fire starter. Hver start åbner sit eget Node-vindue. Brug Ctrl+C i Node-vinduet, når det pågældende trin er færdigt. Luk aldrig vinduet med krydset under backup.

1. Gennemfør ét testkøb og kontrollér, at mailen er modtaget. Stop Node.
2. Aktivér begge programmer med linket fra første trin. Log ud og ind. Stop Node.
3. Kontrollér begge login efter genstart. Annullér kun det nye testabonnement, og kontrollér begge afvisninger. Stop Node.
4. Nu bruges en separat gendannet kopi af tredje backup. Kontrollér at opsigelsen stadig blokerer adgangen. Stop Node for at afslutte.

Originalen og alle sikkerhedskopier bevares. Hvis en af de to centrale databaser mangler ved start, afbrydes testen. Kontrollér kun gendannelse i en ny sidemappe. Der er ingen automatisk sletning eller genaktivering.
