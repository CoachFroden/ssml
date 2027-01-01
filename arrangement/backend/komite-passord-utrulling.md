# Komitépassord: status og sikker visning

Frontend brukar dei nye callable-funksjonane `arrangementCommitteePasswordStatus` og `arrangementRevealCommitteePassword`. Begge krev ei gyldig styre-/administratorøkt på serveren, og godtek berre ID-ar for faktiske komitéarrangement. Styre- og administratorpassord kan ikkje visast.

## Før funksjonane kan publiserast

Krypteringsnøkkelen må finnast i Firebase Secret Manager. Opprett han **berre éin gong**, i prosjektet `samnanger-skulemusikklag`. Ikkje legg nøkkelen i GitHub, frontend, .env eller chatten. Dersom nøkkelen allereie finst, bruk han; ikkje generer ein ny.

Frå ein autentisert Firebase CLI, i mappa `arrangement/backend`:

```sh
firebase functions:secrets:get SSML_COMMITTEE_PASSWORD_KEY --project samnanger-skulemusikklag
```

Dersom (og berre dersom) Firebase stadfestar at nøkkelen ikkje finst:

```sh
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))" | firebase functions:secrets:set SSML_COMMITTEE_PASSWORD_KEY --project samnanger-skulemusikklag
```

Installer avhengnader og publiser berre dei aktuelle funksjonane frå kodebasen `ssml-arrangement`. Kontroller planlagde endringar; avbryt dersom CLI vil slette eller endre andre funksjonar.

```sh
npm install
firebase deploy --only functions:arrangementSetPassword,functions:arrangementCommitteePasswordStatus,functions:arrangementRevealCommitteePassword --project samnanger-skulemusikklag
```

Kontroller at Firestore-reglane framleis nektar direkte klienttilgang til `arrangementAccess`. Ikkje publiser andre reglar eller kodebasar som del av dette.

## Kva skjer med eksisterande passord?

- Statusfunksjonen viser om eit passord er registrert, også når det berre finst som hash.
- Hashar kan ikkje dekrypterast. Bruk «Endre passord» og registrer det same komitépassordet éin gong. Då blir den verifiserte koden kryptert utan å endre passordversjonen eller avslutte komitéøktene.
- Ved eit faktisk nytt passord blir passordversjonen auka og komiteen må logge inn på nytt.
- Styre-/administratorkodar har framleis berre ein hash, ikkje kryptert lesbar verdi.
- Nøkkelen må bevarast. Utskifting krev planlagd migrering; dersom nøkkelen går tapt, må kvart komitépassord registrerast på nytt.

## Kontroll etter publisering

Logg inn som styremedlem: eksisterande hash skal gi «Passord er sett» utan moglegheit for visning. Registrer same passord, sjekk «Vis passord» og «Skjul passord», og kontroller at ein allereie innlogga komité framleis har tilgang. Kontroller at komité, utløpt økt og uinnlogga klient ikkje får status eller passord, og at korkje styre- eller administratorkoden kan hentast. Verifiser også komitéinnlogging og filtilgang etter eit faktisk passordbyte.
