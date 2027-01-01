# AppLocker Policy Editor

Use this website to view and edit Windows AppLocker policies without XML. Open a policy file, change it and save it. Your files stay on your PC. The page blocks itself from sending data.

**Status:** the web version works. You can do these tasks:

- Open, view, search, edit and save policies.
- Make rules from programs, installers, scripts, Store apps and DLLs.
- Check a policy against an exported AppLocker event log.

Before each save, the site shows what changed. It does not save a policy that can lock people out.

**Tested on Windows 11 Pro:** the default policy, with programs, installers, scripts and Store apps set to Enabled. It blocked and allowed the correct files for a standard user and an administrator. DLL rules in Enabled mode are not tested.

## Rule types

| Rule type | File types |
| --- | --- |
| Programs | `.exe`, `.com` |
| Installers | `.msi`, `.msp`, `.mst` |
| Scripts | `.ps1`, `.bat`, `.cmd`, `.vbs`, `.js` |
| Store apps | `.appx`, `.msix` |
| DLLs (advanced) | `.dll`, `.ocx` |

## Using it

1. In Windows, open PowerShell as an administrator and run `Get-AppLockerPolicy -Local -Xml | Out-File "$HOME\Downloads\applocker.xml"`.
2. Open that file in the site. Make your changes and save. The site saves a new file and keeps your original.
3. Test the new file in Audit only mode first. Use a PC or virtual machine that you can afford to be locked out of.

## Layout

- `src/policy/`: reading, checking, editing and writing policies. No user interface.
- `src/apps/`: reading programs, installers, scripts and app packages.
- `src/ui/`: the screens.
- `tests/unit/` and `tests/browser/`: tests, named after the entries in the test plan.
- `docs/TEST-PLAN.md`: the approved acceptance tests.
- `docs/REVIEWING.md`: how to review a change without reading all of the code.
