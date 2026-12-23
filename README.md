# AppLocker Policy Editor

A website for viewing and editing Windows AppLocker policies without touching XML. Open a policy file, change it, and save it. Files stay on your PC: the page blocks itself from sending anything.

**Status:** preview. Testing on a clean Windows virtual machine isn't finished, so try each policy on a test PC, in Audit only, before you rely on it. You can open, view, search, edit and save policies. You can also make rules from programs, DLLs, installers, scripts and Store apps, and check a policy against an exported AppLocker event log. Before each save, the site shows what changed and refuses to save a policy that could lock people out. Windows 11 Pro has accepted policies saved by the site in Audit only. Enabled has only been tried with narrow test policies, not with the default rules.

## Using it

1. In Windows, open PowerShell as an administrator and run `Get-AppLockerPolicy -Local -Xml | Out-File "$HOME\Downloads\applocker.xml"`.
2. Open that file in the site, make your changes and save. Your original file is kept, because the changes are saved as a new file.
3. Test the result on a PC or virtual machine you can afford to lock yourself out of, in Audit only mode first.

## Layout

- `src/policy/`: reading, checking, editing and writing policies. No user interface.
- `src/apps/`: reading programs, installers, scripts and app packages.
- `src/ui/`: the screens.
- `tests/unit/` and `tests/browser/`: tests, named after the entries in the test plan.
- `docs/TEST-PLAN.md`: the approved acceptance tests.

## Working on it

Needs Node.js 22 or later.

```
npm ci
npm run dev                 # run it locally
npm test                    # logic tests
npx playwright install chromium
npm run test:browser        # browser tests
npm run build               # the site, in dist/
npm run build:single-file   # the whole site as one HTML file, in dist-single-file/
```

Changes merged to `main` are tested and then published to GitHub Pages.
