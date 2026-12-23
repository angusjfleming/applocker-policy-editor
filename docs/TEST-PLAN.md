# AppLocker Policy Editor: Draft Acceptance Test Plan (v0.1, for review)

This plan defines how we will judge that the app works. Nothing gets built until the tests are approved. Items marked **[DECIDE]** need an answer from you before the plan is final.

---

## 1. Scope (as I understand it)

**In scope for v1**

- A Windows desktop app delivered as an MSI installer, for Windows 11 24H2 and later, with the exe installed inside it.
- Visual, no-code editing of AppLocker policies for the local machine.
- Import from the effective local policy and from exported AppLocker XML files.
- Rule creation from real artifacts: `EXE`, `DLL`, `MSI`, scripts (`.ps1`, `.bat`, `.cmd`, `.js`, `.vbs`), and packaged apps (MSIX/Appx, which I'm reading as "store app").
- Rule types: publisher, file hash, and path. Rule scope (Everyone or specific users/groups), exceptions, and per-collection enforcement mode (Not configured, Audit only, Enabled).
- Preview, backup, and apply of the policy, plus restore from backup.

**Out of scope for v1**

- Editing domain Group Policy objects. Local policy only.
- Windows Defender Application Control (WDAC) policies.
- Code signing. Comes after the tests pass, but the tests below check that the MSI and exe are ready to be signed.

**Windows editions (resolved).** Pro is supported. Microsoft's KB5024351 removed the edition checks for all Windows 11 versions, so AppLocker can be enforced on Pro, Enterprise, and Education alike.

**Windows versions (resolved).** Windows 11 24H2 and later only. Windows 10 is out of support and is not tested.

**"Store app" (confirmed as MSIX/Appx packaged apps).** AppLocker handles these under its packaged-app rule collection.

**Development stack (decided: Avalonia on .NET 8).** The workspace is Linux and has no .NET SDK yet. Avalonia lets the UI and the core logic build and run here, and it publishes a `win-x64` exe that is then tested on a Windows VM. WPF and WinUI can't be built on Linux, so they would make every UI change slower to check. Still to verify: that the MSI can be built from Linux with WiX. If it can't, the MSI is built on the Windows VM and that step moves into the release gate.

---

## 2. How we judge "working correctly"

Testing happens in gates. Each gate must pass before the next one starts.

| Gate | What is tested | Where |
|---|---|---|
| G0 Build | Exe builds, runs, and has version metadata | Build machine |
| G1 Logic | Policy parsing, XML round-trip, rule generation, validation | Linux CI or Windows, no GUI |
| G2 Integration | Real AppLocker cmdlets, real files, safety checks | Windows VM, admin |
| G3 End-to-end | Full scenarios from a clean VM snapshot | Windows VM snapshot |
| G4 Usability | Timed tasks with people who did not build the app | Windows VM or laptop |
| G5 Release | Signature verification, malware scan, repeatability | Windows VM |

**Pass rule**

- Every test marked **MUST** passes. Any MUST failure blocks the next gate.
- Every test marked **SHOULD** passes, or has a written waiver from you.
- Every **Safety** test (group E) must pass with no waiver. An AppLocker mistake can stop a machine from booting or starting its apps, so these are the most important tests.

**Reference VM** used for timing and resource targets: Windows 11 x64, 2 vCPU, 4 GB RAM, clean snapshot.

---

## 3. Test cases

### A. Build and packaging (G0)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| A1 | MUST | Build a single-file, self-contained exe for `win-x64`. | Exe starts on a clean Windows VM with no .NET or other runtime installed. |
| A2 | MUST | Start without admin rights. | Read-only view of the current effective policy loads. No UAC prompt appears until an apply is attempted. |
| A3 | SHOULD | Inspect file properties. | File version, product name, company, and description are populated. Needed for signing later. |
| A4 | SHOULD | Build twice from the same commit. | Both exes behave identically in the A2 and E6 tests. Byte-identical output is not required. |
| A5 | MUST | Install the MSI on a clean Windows 11 24H2 VM, then launch the app from the Start menu. | Install completes with no errors. The app starts from the Start menu shortcut. |

### B. Policy import and export (G1/G2)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| B1 | MUST | Import the effective local policy (`Get-AppLockerPolicy -Effective -Xml`). | Every rule collection is listed. Per-collection rule counts match the cmdlet output exactly. |
| B2 | MUST | Import an XML policy exported from the built-in Local Security Policy editor. | Same as B1, compared against that file. |
| B3 | MUST | Round-trip with no edits: import, then export. | Canonical XML comparison shows no differences. Rule IDs, names, and conditions are unchanged. Whitespace and attribute order are ignored. |
| B4 | MUST | Import a malformed file, a wrong root element, and an unknown schema version, one at a time. | Each gets a specific error message. The existing policy is unchanged. No partial load. |
| B5 | SHOULD | Import a file containing elements the app does not understand. | Unknown elements are preserved on export, or a warning lists them. They are never silently dropped. |
| B6 | SHOULD | Import an empty policy (no rule collections). | Loads without error. Export produces a valid empty policy. |
| B7 | SHOULD | Import a 5,000-rule policy. | Completes within 10 seconds on the reference VM. UI stays responsive during the load. |

### C. Rule generation from artifacts (G1 with fixtures, G2 on VM)

Fixtures to create: a signed EXE, an unsigned EXE, a signed MSI, an unsigned `.ps1`, a signed DLL, a packaged MSIX app, a file with no version resource, a file with a Unicode name, and two files with the same name from different publishers.

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| C1 | MUST | Generate a publisher rule from the signed EXE. | Publisher name, product name, binary name, and version range match `Get-AppLockerFileInformation` for that file. |
| C2 | MUST | Generate a file hash rule from the unsigned EXE. | SHA256 matches `Get-FileHash -Algorithm SHA256`. File name and size are recorded. |
| C3 | MUST | Generate a path rule. Enter a path under a user-writable location, `%OSDRIVE%\Users\*`. Then enter `%USERPROFILE%\*` and `%TEMP%\*`, which AppLocker does not understand. | The first rule is created, but the app shows a clear risk warning and requires confirmation. The other two are refused, with the reason and a path AppLocker does understand. |
| C4 | MUST | Generate rules from the signed MSI, signed DLL, and `.ps1`. | Each produces the rule type that AppLocker supports for that collection. Unsupported types are not offered. |
| C5 | MUST | Generate a rule from a packaged MSIX app. | Installed packages are listed by display name. Rule is a publisher rule based on package identity. |
| C6 | MUST | Offer a publisher rule for an unsigned file. | Publisher option is disabled, with a plain-language reason. |
| C7 | SHOULD | Scan a folder of 500 mixed files. | Completes within 60 seconds. Each file shows its type and signature status. |
| C8 | MUST | Scan a folder containing a locked or unreadable file. | That file appears as an error row. The scan continues and completes. |
| C9 | MUST | Validate every generated rule collection against the AppLocker XML schema. | Zero schema errors. |

### D. Visual editing (G2/G3)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| D1 | MUST | Create an allow publisher rule for a group using the wizard. | Completed in 3 steps or fewer. XML is hidden unless the user asks to see it. |
| D2 | MUST | Create a deny rule. Add an exception, then remove it. | Exception is saved and exported correctly. Removal is reflected in the export. |
| D3 | MUST | Change a rule's scope from Everyone to a specific group. | Group SIDs display as account names. An unresolvable SID shows as the raw SID with a warning. It does not fail the edit. |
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

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| E1 | MUST | Apply a policy that is missing default allow rules in an enforced collection. The defaults are: `%WINDIR%\*` and `%PROGRAMFILES%\*` for executables, scripts, and DLLs; all signed files and `%WINDIR%\Installer\*` for Windows Installer; all signed packages for packaged apps. A collection counts as enforced when it is Enabled, or when it is Not configured and contains rules. | Apply is blocked. The app names the missing rules and offers to add the defaults. |
| E2 | MUST | Set a collection to Enabled, or leave a collection that contains rules as Not configured, when no allow rule covers the current user's identity. | Apply is blocked, or the user must type a confirmation phrase. |
| E3 | MUST | Preview a change, then cancel. | Preview shows added, removed, and changed rules. After cancel, the hash of the effective policy is unchanged. |
| E4 | MUST | Apply a change, then restore the backup. | Backup is saved with a timestamp before every apply. After restore, the effective policy matches the pre-apply policy under canonical XML comparison. |
| E5 | MUST | Apply in Audit only first. Run a binary that the policy would block. | The binary runs. An audit event is written to the AppLocker operational log. Nothing is blocked. |
| E6 | MUST | Apply in Enabled on the VM. Run a signed, allowed EXE, an unsigned EXE from Downloads, `cmd.exe`, `explorer.exe`, and `svchost.exe`. | Allowed EXE runs. Unsigned EXE is blocked and a block event is logged. Windows components still run. |
| E7 | MUST | Apply changes and inspect services and security settings before and after. | The app never stops or disables the Application Identity service (AppIDSvc). It changes nothing outside AppLocker policy. |
| E8 | MUST | Attempt apply as a standard user. | Elevation is requested, or a clear message explains the requirement. No partial write occurs. |
| E9 | MUST | Kill the app during an apply, using fault injection. | On next launch, the app detects the incomplete apply and offers to restore the backup. |
| E10 | SHOULD | Review the in-app action log after a series of changes. | Each apply, restore, and failure is recorded with a timestamp. No file contents are logged. |
| E11 | MUST | Apply a policy that enforces executable rules but has no allow rule for packaged apps. | Apply is blocked. The app explains that every Store app would be blocked, and offers to add the default packaged app rule. |

### F. Environment and persistence (G2)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| F1 | SHOULD | Restart the app. | Settings and last-opened policy file are remembered. |
| F2 | MUST | Run from a path containing spaces and non-ASCII characters. | Starts and works normally. |
| F3 | MUST | Run from a folder the user cannot write to. | Only `%LOCALAPPDATA%` is written to. |
| F4 | SHOULD | Run with a non-English display language. | Dates, paths, and rule names display correctly. No locale-specific parsing errors. |

### G. Performance and reliability (G2/G3)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| G1 | SHOULD | Cold start to usable screen on the reference VM. | Within 3 seconds. |
| G2 | SHOULD | Memory use with a 5,000-rule policy loaded. | Under 300 MB working set. |
| G3 | MUST | Feed 1,000 randomized file names and paths (including Unicode, very long, and invalid characters) to the rule generator. | No crash. Every failure produces a readable message. |
| G4 | SHOULD | Run a scripted 2-hour session of edits, previews, and applies. | No crash. Memory growth under 50 MB over the session. |

### H. Usability (G4, with people who did not build the app)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| H1 | MUST | Five testers create an allow publisher rule for a given signed app. | At least 4 of 5 finish within 5 minutes, without help. |
| H2 | SHOULD | Five testers build a given policy: allow a named vendor's signed apps, deny unsigned files in Downloads, and set the Script collection to Audit only. | At least 4 of 5 complete it. System Usability Scale score of 70 or higher. |
| H3 | SHOULD | Trigger each error message in the app. | Each message says what happened and what to do next, in plain language. |

### I. Virtual machine verification and release readiness (G3/G5)

| ID | Pri | Test | Pass criterion |
|---|---|---|---|
| I1 | MUST | Run the full scenario in E6 from a clean Windows 11 snapshot, three times, reverting the snapshot between runs. | Same result all three times. |
| I2 | MUST | Scan the exe and the MSI with Microsoft Defender, with automatic sample submission turned off. | No detections. No file is uploaded to any service. |
| I3 | Later | After signing, verify the signature with `signtool verify`. | Verification passes. |
| I4 | MUST | Uninstall the app through Settings. | Program files and shortcuts are removed. Policy backups and settings in `%LOCALAPPDATA%` are kept, and a checkbox offers to delete them too. |

---

## 4. Test harness (how these get run)

- **Logic tests (B3, C9, G3, D5, D8, D9):** automated unit tests in the core library. They run on Linux if the stack is Avalonia, otherwise on Windows.
- **AppLocker integration tests (B1, B2, C1, C2, E1 to E9, E11):** a PowerShell Pester suite that calls the real AppLocker cmdlets on a Windows VM. It is run as administrator.
- **UI tests (D1 to D4, D6, D10):** scripted UI automation on the VM (FlaUI or equivalent, depending on the stack).
- **Human tests (H1, H2, D11, D12, F4):** run by you or testers. I'll prepare the task scripts and the recording sheet.
- **VM tests (E6, I1, I2):** run from clean snapshots. Each run starts by reverting to the snapshot.

---

## 5. Release gate summary

| Gate | MUST items that block the gate | Notes |
|---|---|---|
| G0 | A1, A2 | Nothing else starts until this passes. |
| G1 | B3, B4, C9, G3 | |
| G2 | B1, B2, C1, C2, C3, C4, C5, C6, C8, D1, D2, D3, D4, D6, D10, E1 to E9, E11, F2, F3 | All E items are mandatory with no waiver. |
| G3 | E6, I1 | Clean snapshot run, three times. |
| G4 | H1 | |
| G5 | I2, I4, I3 (once signed) | |

---

## 6. Decisions I need from you

1. **Malware scanning (I2):** Defender only, with no uploads, for now. A VirusTotal scan is a stretch goal for after the app is finished.
2. **Thresholds:** are 3 seconds startup, 300 MB memory, 5 minutes per task, 4 of 5 testers, and SUS 70 acceptable?

Resolved in this revision: Pro is supported, Windows 11 24H2 and later only, MSI installer, "store app" means MSIX/Appx, Avalonia stack, and deny-rule precedence checked against Microsoft's documentation.

Once you've answered these and approved the tests, I'll start building.
