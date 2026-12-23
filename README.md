# AppLocker Policy Editor

A website for viewing and editing Windows AppLocker policies without touching XML. Open a policy file, change it, and save it. Files stay on your PC: the page blocks itself from sending anything.

**Status:** working. You can open, view, search, edit and save policies. You can also make rules from programs, DLLs, installers, scripts and Store apps, and check a policy against an exported AppLocker event log. Before each save, the site shows what changed and refuses to save a policy that could lock people out. On a Windows 11 Pro PC, the site's default policy was tested with programs, installers, scripts and Store apps set to Enabled, for a standard user and an administrator. It blocked and allowed what it should. DLL rules haven't been tested in Enabled.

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
