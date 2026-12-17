# Komitétilgang – utrulling

Komiteen har full tilgang når styret har opna arrangementet og fram til og med vald tilgangsfrist (norsk tid). Standard er arrangementsdato + 14 dagar. Utan arrangementsdato eller vald frist held tilgangen fram til styret lukkar han. Etter fristen kan komiteen logge på med same kode, sjå evalueringa og be om ny tilgang. Styret ser førespurnaden på startsida og kan gi full tilgang til vald dato.

## Firebase (må gjerast før ny frontend takast i bruk)

1. Bruk Firebase-prosjektet samnanger-skulemusikklag og eksisterande funksjonskodebase ssml-arrangement. Frå arrangement/backend: `npm install` deretter `firebase deploy --only functions:ssml-arrangement --project samnanger-skulemusikklag` (kontroller at eksisterande arrangement-funksjonar og andre kodebasar ikkje vert sletta).
2. Oppdater **Storage-reglane**, ikkje erstatt heile regelsettet. I eksisterande regel for arrangementFiles/{slot}/... må komitévilkåret også krevje frist:
   ```
   function committeeDeadlineValid(slot) {
     let grant = firestore.get(/databases/(default)/documents/arrangementFileAccess/$(slot)).data;
     return grant.open == true
       && ('accessUntil' in grant)
       && (grant.accessUntil == null || request.time < grant.accessUntil);
   }
   ```
   Legg `&& committeeDeadlineValid(slot)` til **alle komitévilkår** for lesing/listing/oppretting i dette filområdet. Behald eksisterande kontrollar av økt, rolle, slot, passordversjon, filstorleik og filtype, og styre-/administratortilgang. Fjern eventuelle overlappande reglar som gir komiteen tilgang utan frist. Ingen endring i andre filområde. Kontroller også at Firestore-klienten ikkje kan skrive direkte til arrangementFileAccess, arrangementData, arrangementHistory eller arrangementAccess.
3. Eldre tilgangsdokument manglar accessUntil: feltet blir oppdatert når komiteen loggar inn på nytt eller styret lagrar arrangement. Reglane over sperrar manglande felt (fail closed). Innlogga komitear kan måtte logge inn på nytt.
4. Test aktiv komité, utløpt komité, styre, anna komité og uinnlogga brukar. Test både ordinær og direkte Storage-tilgang. Deretter publiser frontend.

Ny funksjon: arrangementRequestAccess. Oppdaterte funksjonar: arrangementLogin, arrangementCommitteeRead, arrangementCommitteeUpdate, arrangementEvaluation, arrangementWriteAll og arrangementSetOpen. Filer brukar eksisterande Firebase Storage-klient.
