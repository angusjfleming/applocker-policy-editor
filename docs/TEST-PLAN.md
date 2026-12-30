# AppLocker Policy Editor: acceptance test plan

This plan defines how we judge that the app works. The web version comes first. The Windows app, which can read and apply a PC's live policy, comes later, and its tests are kept in section 6. The repository owner approves any change to the tests or thresholds.

---

## 1. Scope

**Web version**

- An ordinary website on GitHub Pages, for current versions of Edge, Chrome, and Firefox. Nothing to install, and no sign-in.
- Visual, no-code editing of AppLocker policy XML files. Everything happens in the browser, and nothing is uploaded.
- Rule creation from real files: `EXE`, `DLL`, `MSI`, scripts (`.ps1`, `.bat`, `.cmd`, `.js`, `.vbs`), and packaged apps (MSIX/Appx, also called Store apps).
- Rule types: publisher, file hash, and path. Rule scope (Everyone or specific users and groups), exceptions, and per-collection enforcement mode (Not configured, Audit only, Enabled).
- A review of changes, with lockout warnings, before saving.
- Checking a policy against an exported AppLocker event log, in XML.

**What a browser cannot do**

- Read or apply a PC's policy. The user exports from Windows and imports the result.
- List installed Store apps, look up most account names, know who is signed in, or check that Windows trusts a signature.

**Windows app, later**

- Reads the live policy, and applies it with backup and restore. Delivered as an MSI. Code signing comes after its tests pass.

**Out of scope**

- Editing domain Group Policy objects.
- App Control for Business (WDAC) policies.

**Windows versions.** Policies are for Windows 11 24H2 and later, including Pro. Microsoft's KB5024351 removed the edition checks for all Windows 11 versions. Windows 10 is not supported.

---

## 2. How we judge "working correctly"

Testing happens in gates. Each gate must pass before the next one starts.

| Gate | What is tested | Where |
|---|---|---|
| G0 Build | The site builds and opens | Linux CI |
| G1 Logic | Policy parsing, XML round-trip, rule generation, validation | Linux CI |
| G2 Screens | Every screen, in Edge, Chrome, and Firefox | Linux CI |
| G3 End-to-end | The site's exported policies on real Windows, compared with the AppLocker cmdlets | Windows 11 PC |
| G4 Usability | Timed tasks with people who did not build the app | Windows 11 PC |
| G5 Release | Repeatability | Windows 11 PC |

**Pass rule**

- Every test marked **MUST** passes. Any MUST failure blocks the next gate.
- Every test marked **SHOULD** passes, or has a written waiver from you.
- Every **Safety** test (group E) must pass with no waiver. An AppLocker mistake can stop a machine from booting or starting its apps, so these are the most important tests.

**Test PC.** Tests on real Windows run on a Windows 11 Pro PC. A virtual machine isn't needed, because AppLocker behaves the same on both. To make up for not having a snapshot:

- Each run starts with no AppLocker rules: all five rule types empty and Not configured.
- The policy to go back to is saved first, and putting it back is scheduled before a policy is applied, so that a lockout undoes itself.
- Each run ends by checking that all five rule types are empty and Not configured again, and that any test account has been removed.

**Reference PC** used for timing and resource targets: the test PC. Record its processor and memory with each timing.

---

## 3. Test cases

### A. Opening the site (G0)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| A6 | MUST | Open the published site in Edge, Chrome, and Firefox on a clean Windows 11 PC, as a standard user. | The start screen appears with nothing to install, no sign-in, and no admin prompt. |

### B. Policy import and export (G1/G2)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| B2 | MUST | Import an XML policy exported from the built-in Local Security Policy editor. | Every rule collection is listed. Per-collection rule counts match the file exactly. |
| B3 | MUST | Round-trip with no edits: import, then export. | Canonical XML comparison shows no differences, except that any of the five rule types missing from the file is added as an empty, Not configured collection. Rule IDs, names, and conditions are unchanged. Whitespace and attribute order are ignored. |
| B4 | MUST | Import a malformed file, a wrong root element, and an unknown schema version, one at a time. | Each gets a specific error message. The existing policy is unchanged. No partial load. |
| B5 | SHOULD | Import a file containing elements the app does not understand. | Unknown elements are preserved on export, or a warning lists them. They are never silently dropped. |
| B6 | SHOULD | Import an empty policy (no rule collections). | Loads without error. Export produces a valid empty policy. |
| B7 | SHOULD | Import a 5,000-rule policy. | Completes within 10 seconds on the reference PC. UI stays responsive during the load. |

### C. Rule generation from artifacts (G1 with fixtures, G3 on Windows)

Fixtures to create: a signed EXE, an unsigned EXE, a signed MSI, an unsigned `.ps1`, a signed DLL, a packaged MSIX app, a file with no version resource, a file with a Unicode name, and two files with the same name from different publishers.

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| C1 | MUST | Generate a publisher rule from the signed EXE. | Publisher name, product name, binary name, and version range match `Get-AppLockerFileInformation` for that file on the test PC. The app says that it has not checked whether Windows trusts the signature. |
| C2 | MUST | Generate a file hash rule from the unsigned EXE. | The hash matches `Get-AppLockerFileInformation` for that file on the test PC. AppLocker uses an Authenticode hash, which differs from `Get-FileHash` for programs. File name and size are recorded. |
| C3 | MUST | Generate a path rule. Enter a path under a user-writable location, `%OSDRIVE%\Users\*`. Then enter `%USERPROFILE%\*` and `%TEMP%\*`, which AppLocker does not understand. | The first rule is created, but the app shows a clear risk warning and requires confirmation. The other two are refused, with the reason and a path AppLocker does understand. |
| C4 | MUST | Generate rules from the signed MSI, signed DLL, and `.ps1`. | Each produces the rule type that AppLocker supports for that collection. Unsupported types are not offered. |
| C5 | MUST | Generate a rule from a dropped MSIX or Appx package, and from pasted output of the PowerShell command the app supplies. | Rule is a publisher rule based on package identity, and matches `Get-AppLockerFileInformation`. |
| C6 | MUST | Offer a publisher rule for an unsigned file. | Publisher option is disabled, with a plain-language reason. |
| C7 | SHOULD | Scan a folder of 500 mixed files. | Completes within 60 seconds. Each file shows its type and signature status. |
| C8 | MUST | Scan a folder containing a locked or unreadable file. | That file appears as an error row. The scan continues and completes. |
| C9 | MUST | Validate every generated rule collection against the AppLocker XML schema. | Zero schema errors. |

### D. Visual editing (G2/G3)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| D1 | MUST | Create an allow publisher rule for a group using the wizard. | Completed in 3 steps or fewer. XML is hidden unless the user asks to see it. |
| D2 | MUST | Create a deny rule. Add an exception, then remove it. | Exception is saved and exported correctly. Removal is reflected in the export. |
| D3 | MUST | Change a rule's scope from Everyone to a specific group. | Accounts that are the same on every PC display by name. Any other account shows as its SID, with a note explaining why. It does not fail the edit. A typed SID is accepted if it is well formed. |
| D4 | MUST | Delete a rule, then undo. | Confirmation is requested. After undo, the rule is restored with the same rule ID. |
| D5 | SHOULD | Undo and redo across at least 50 actions. | Each step restores the exact prior state. A new edit clears the redo stack. |
| D6 | MUST | Set each collection to Not configured, Audit only, and Enabled. | Screen state matches the mode written to the exported XML. |
| D7 | SHOULD | Create two identical rules. | Duplicate is flagged. |
| D8 | SHOULD | Create an allow rule and a deny rule that cover the same target. | Conflict is flagged. The explanation states Microsoft's documented order: explicit deny is checked first and overrides any allow, then explicit allow, then implicit deny for everything else. The app also warns that deny rules are weaker than allow rules, since a deny can be circumvented. |
| D9 | SHOULD | Search and filter by name, publisher, path, and group. | Results match a fixed fixture set exactly. |
| D10 | MUST | Complete every editing task using the keyboard only. | Every function is reachable. Focus order is visible. |
| D11 | SHOULD | Open the app at 100%, 125%, 150%, and 200% display scaling, at 1280×720. | No clipped text in any dialog. |
| D12 | SHOULD | Use both Windows light and dark themes. | Text contrast is at least 4.5:1 against its background. |

### E. Safety and lockout prevention (G2). Every test in this group is MUST, with no waiver.

In the web version, "apply" means saving the policy from the Review changes screen.

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| E1 | MUST | Apply a policy that is missing default allow rules in an enforced collection. The defaults are: `%WINDIR%\*` and `%PROGRAMFILES%\*` for executables, scripts, and DLLs; all signed files and `%WINDIR%\Installer\*` for Windows Installer; all signed packages for packaged apps. A collection counts as enforced when it is Enabled, or when it is Not configured and contains rules. | Apply is blocked. The app names the missing rules and offers to add the defaults. |
| E3 | MUST | Preview a change, then cancel. | Preview shows added, removed, and changed rules. After cancel, the hash of the effective policy is unchanged. |
| E5 | MUST | On the test PC, import a policy exported by the site in Audit only. Run a binary that the policy would block. | The binary runs. An audit event is written to the AppLocker operational log. Nothing is blocked. |
| E6 | MUST | On the test PC, import the site's default policy with programs set to Enabled. As a standard user, run a signed, allowed EXE, an unsigned EXE from Downloads, `cmd.exe`, `explorer.exe`, and `svchost.exe`. | Allowed EXE runs. Unsigned EXE is blocked and a block event is logged. Windows components still run. |
| E11 | MUST | Apply a policy that enforces executable rules but has no allow rule for packaged apps. | Apply is blocked. The app explains that every Store app would be blocked, and offers to add the default packaged app rule. |
| E12 | MUST | Apply a policy with a deny rule that cancels the default allow rules in an enforced collection. The deny rule applies to a group that includes ordinary users or administrators. It matches a file that Windows needs, such as `explorer.exe`, or everything that one of the default rules in E1 allows. | Apply is blocked. The app names the deny rule. A deny rule for one app, or for a folder such as Downloads, does not block apply. |

### F. Environment and persistence (G2)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| F1 | SHOULD | Reload the site. | The chosen theme is remembered. |
| F5 | MUST | Open, edit, and save a policy while recording network traffic. | Nothing is sent after the page has loaded. The page also blocks itself from sending anything. |
| F4 | SHOULD | Run with a non-English display language. | Dates, paths, and rule names display correctly. No locale-specific parsing errors. |

### G. Performance and reliability (G2/G3)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| G1 | SHOULD | Open the site to a usable screen on the reference PC. | Within 3 seconds. |
| G2 | SHOULD | Memory use with a 5,000-rule policy loaded. | Under 300 MB for the browser tab. |
| G3 | MUST | Feed 1,000 randomized file names and paths (including Unicode, very long, and invalid characters) to the rule generator. | No crash. Every failure produces a readable message. |
| G4 | SHOULD | Run a scripted 2-hour session of edits and saves. | No crash. Memory growth under 50 MB over the session. |

### H. Usability (G4, with people who did not build the app)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| H1 | MUST | Five testers create an allow publisher rule for a given signed app. | At least 4 of 5 finish within 5 minutes, without help. |
| H2 | SHOULD | Five testers build a given policy: allow a named vendor's signed apps, deny unsigned files in Downloads, and set the Script collection to Audit only. | At least 4 of 5 complete it. System Usability Scale score of 70 or higher. |
| H3 | SHOULD | Trigger each error message in the app. | Each message says what happened and what to do next, in plain language. |

### I. Repeatability on real Windows (G3/G5)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| I1 | MUST | Run the full scenario in E6 three times, going back to no AppLocker rules between runs. | Same result all three times. |

### J. Checking a policy against an event log (G1 to G3)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| J1 | MUST | On the test PC, check a log against a policy, then run `Test-AppLockerPolicy` for the same files and user. | Every "allowed" and "blocked" answer matches. |
| J2 | MUST | On the test PC, check a log against the same policy that was active when it was recorded. | Every "allowed" and "blocked" answer matches what Windows recorded. |
| J3 | MUST | Check events that depend on an unknown group or a missing hash. | Each says "can't tell" and gives the reason. None says "allowed". |
| J4 | MUST | Open a damaged file, an unrelated log, and an empty log. | Each gets a specific message. The open policy is unchanged. |
| J5 | SHOULD | Check a log of 10,000 events. | Completes within 10 seconds on the reference PC. The page stays responsive. |
| J6 | MUST | Record network traffic during a check. | Nothing is sent. |

---

## 4. Test harness (how these get run)

- **Logic tests:** `npm test`. B3 to B6, C3, D2 to D9, E1, E11, E12, J3, J4.
- **Browser tests:** `npm run test:browser`, in Edge, Chrome, and Firefox on every pull request. B4, B7, C3, D2, D4, D7 to D12, E1, E11, E12, F1, F5, J4 to J6.
- **Windows tests:** C1, C2, C5, E5, E6, I1, J1, J2, on the test PC, starting and ending as section 2 describes. The policy is exported from the site and imported by hand.
- **Human tests:** A6, H1, H2, F4, and a visual check of D11 and D12.

Tests for screens that do not exist yet are written with the screen.

---

## 5. Release gate summary

| Gate | MUST items that block the gate | Notes |
|---|---|---|
| G0 | A6 | |
| G1 | B3, B4, C9, G3, J3 | |
| G2 | B2, C3, C4, C6, C8, D1, D2, D3, D4, D6, D10, E1, E3, E11, E12, F5, J4, J6 | All E items are mandatory with no waiver. |
| G3 | C1, C2, C5, E5, E6, I1, J1, J2 | On the test PC. I1 is three times. |
| G4 | H1 | |

---

## 6. Windows app, later

These tests were approved for the Windows app and still apply to it. **Every Safety test (group E) must pass with no waiver.**

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| A1 | MUST | Build a single-file, self-contained exe for `win-x64`. | Exe starts on a clean Windows VM with no .NET or other runtime installed. |
| A2 | MUST | Start without admin rights. | Read-only view of the current effective policy loads. No UAC prompt appears until an apply is attempted. |
| A3 | SHOULD | Inspect file properties. | File version, product name, company, and description are populated. Needed for signing later. |
| A4 | SHOULD | Build twice from the same commit. | Both exes behave identically in the A2 and E6 tests. Byte-identical output is not required. |
| A5 | MUST | Install the MSI on a clean Windows 11 24H2 VM, then launch the app from the Start menu. | Install completes with no errors. The app starts from the Start menu shortcut. |
| B1 | MUST | Import the effective local policy (`Get-AppLockerPolicy -Effective -Xml`). | Every rule collection is listed. Per-collection rule counts match the cmdlet output exactly. |
| E2 | MUST | Set a collection to Enabled, or leave a collection that contains rules as Not configured, when no allow rule covers the current user's identity. | Apply is blocked, or the user must type a confirmation phrase. |
| E4 | MUST | Apply a change, then restore the backup. | Backup is saved with a timestamp before every apply. After restore, the effective policy matches the pre-apply policy under canonical XML comparison, ignoring empty, Not configured collections. Windows has also dropped the rules that the restore removed: the files in `C:\Windows\System32\AppLocker` no longer hold them, and new events show they are no longer applied. This is checked for every rule type, including when the backup has no rules. |
| E7 | MUST | Apply changes and inspect services and security settings before and after. | The app never stops or disables the Application Identity service (AppIDSvc). It changes nothing outside AppLocker policy. |
| E8 | MUST | Attempt apply as a standard user. | Elevation is requested, or a clear message explains the requirement. No partial write occurs. |
| E9 | MUST | Kill the app during an apply, using fault injection. | On next launch, the app detects the incomplete apply and offers to restore the backup. |
| E10 | SHOULD | Review the in-app action log after a series of changes. | Each apply, restore, and failure is recorded with a timestamp. No file contents are logged. |
| F2 | MUST | Run from a path containing spaces and non-ASCII characters. | Starts and works normally. |
| F3 | MUST | Run from a folder the user cannot write to. | Only `%LOCALAPPDATA%` is written to. |
| I2 | MUST | Scan the exe and the MSI with Microsoft Defender, with automatic sample submission turned off. | No detections. No file is uploaded to any service. |
| I3 | Later | After signing, verify the signature with `signtool verify`. | Verification passes. |
| I4 | MUST | Uninstall the app through Settings. | Program files and shortcuts are removed. Policy backups and settings in `%LOCALAPPDATA%` are kept, and a checkbox offers to delete them too. |
