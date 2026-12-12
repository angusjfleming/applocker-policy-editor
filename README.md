# AppLocker Policy Editor

A no-code, visual editor for Windows AppLocker policies. It imports the local policy, lets you build publisher, hash, and path rules from real files and packaged apps, previews changes, and applies them safely with backup and restore.

**Status:** Early build. The acceptance tests are in [`docs/TEST-PLAN.md`](docs/TEST-PLAN.md) (approved). The policy model and safety checks are built and tested on Linux. The Windows UI, the AppLocker cmdlet integration, and the MSI are not built yet.

## Layout

- `docs/TEST-PLAN.md`: acceptance tests and release gates.
- `src/AppLockerEditor.Core/`: policy model (XML round-trip) and pre-apply safety checks. No external packages.
- `tests/AppLockerEditor.Core.Tests/`: logic tests with a dependency-free runner.
- `nuget.config`: package sources are cleared while the project has no package references.

## Running the logic tests

```
dotnet run --project tests/AppLockerEditor.Core.Tests
```

Requires the .NET 8 SDK.
