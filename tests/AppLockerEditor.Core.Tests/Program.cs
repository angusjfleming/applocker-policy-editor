using System.Diagnostics;
using System.Xml.Linq;
using AppLockerEditor.Core.Editing;
using AppLockerEditor.Core.Policy;
using AppLockerEditor.Core.Safety;

// Dependency-free test runner.

var tests = new (string Name, Action Body)[]
{
    ("B3 round-trip with no edits is canonically identical", RoundTripIsIdentical),
    ("B5 unrecognised rule elements survive a save", UnknownElementsSurvive),
    ("B4 wrong root element is rejected with a clear message", WrongRootRejected),
    ("B4 malformed XML is rejected", MalformedXmlRejected),
    ("B4 unsupported policy version is rejected", UnsupportedVersionRejected),
    ("B6 an empty policy loads and saves", EmptyPolicyWorks),
    ("B7 a 5,000-rule policy loads, reviews and edits quickly", LargePolicyIsFast),
    ("A saved file declares the encoding it is written in", SavedFileReloads),
    ("A failed save leaves the existing file alone", FailedSaveKeepsFile),
    ("E1 enabled collection missing a default allow rule is blocked", MissingDefaultBlocks),
    ("E1 all default rules present produces no finding", CompleteDefaultsPass),
    ("E1 each collection is checked against its own defaults", DefaultsArePerCollection),
    ("E1 Not configured with rules is checked like Enabled", NotConfiguredWithRulesIsChecked),
    ("E1 Audit only collections are not blocked", AuditOnlyNotBlocked),
    ("E1 a default rule limited to one person does not count", NarrowDefaultDoesNotCount),
    ("E2 enforced collection with no allow rule for the user is blocked", NoUserAllowBlocks),
    ("E11 enforced programs with no Store app rule is blocked", StoreAppsBlockedIsFound),
    ("C3 user-writable paths are identified", UserWritablePathsFlagged),
    ("C3 variables AppLocker does not understand are refused with a suggestion", UnsupportedVariablesRefused),
    ("D2 an exception is added, saved and removed", ExceptionsRoundTrip),
    ("D2 file hash rules refuse exceptions", HashRulesRefuseExceptions),
    ("D3 changing who a rule applies to keeps everything else", ScopeChangeKeepsRest),
    ("D4 undo restores a deleted rule with the same ID and position", DeleteThenUndo),
    ("D5 undo and redo restore the exact state across 60 edits", UndoRedoSixty),
    ("D5 a new edit clears redo", NewEditClearsRedo),
    ("D6 each mode is written to the XML", ModesAreWritten),
    ("D7 duplicate rules are flagged", DuplicatesFlagged),
    ("D8 allow and deny on the same target are flagged with the order", ConflictsFlagged),
    ("D9 search and filter return exactly the expected rules", SearchAndFilter),
    ("Unsaved changes are tracked through save and undo", UnsavedChangesTracked),
};

int failures = 0;
foreach (var (name, body) in tests)
{
    try
    {
        body();
        Console.WriteLine($"PASS  {name}");
    }
    catch (Exception ex)
    {
        failures++;
        Console.WriteLine($"FAIL  {name}\n      {ex.Message}");
    }
}

Console.WriteLine();
Console.WriteLine($"{tests.Length - failures} passed, {failures} failed.");
return failures == 0 ? 0 : 1;

static string Fixture(string name) =>
    File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", name));

static void Expect(bool condition, string message)
{
    if (!condition)
    {
        throw new InvalidOperationException(message);
    }
}

// Canonical form: whitespace-only text nodes removed. Attribute order is ignored by XNode.DeepEquals.
static XElement Canonical(XElement element) =>
    new XElement(
        element.Name,
        element.Attributes(),
        element.Nodes()
            .Where(n => n is not XText text || !string.IsNullOrWhiteSpace(text.Value))
            .Select(n => n is XElement child ? (object)Canonical(child) : n));

static void RoundTripIsIdentical()
{
    var original = PolicyDocument.Parse(Fixture("sample-policy.xml")).ToXml();
    var reloaded = PolicyDocument.Parse(original).ToXml();

    var a = XDocument.Parse(Fixture("sample-policy.xml")).Root!;
    var b = XDocument.Parse(reloaded).Root!;
    Expect(XNode.DeepEquals(Canonical(a), Canonical(b)), "Export after import changed the policy.");
}

static void UnknownElementsSurvive()
{
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    var exe = policy.FindCollection("Exe")!;
    Expect(exe.UnrecognisedElements.Count() == 1, "Expected one unrecognised element in the Exe collection.");

    var saved = XDocument.Parse(policy.ToXml());
    Expect(saved.Descendants("FutureRuleType").Count() == 1, "The unrecognised FutureRuleType element was dropped on save.");
}

static void WrongRootRejected()
{
    var ex = Assert.Throws<PolicyFormatException>(() => PolicyDocument.Parse("<Something Version=\"1\" />"));
    Expect(ex.Message.Contains("AppLockerPolicy"), $"Message should name the expected root. Got: {ex.Message}");
}

static void MalformedXmlRejected()
{
    Assert.Throws<PolicyFormatException>(() => PolicyDocument.Parse("<AppLockerPolicy Version=\"1\">"));
}

static void UnsupportedVersionRejected()
{
    var ex = Assert.Throws<PolicyFormatException>(() => PolicyDocument.Parse("<AppLockerPolicy Version=\"9\" />"));
    Expect(ex.Message.Contains("'9'"), $"Message should name the bad version. Got: {ex.Message}");
}

static PolicyDocument SafePolicy()
{
    var editor = new PolicyEditor(PolicyDocument.CreateEmpty());
    foreach (var type in RuleCollection.KnownTypes)
    {
        editor.AddMissingDefaultRules(type);
        editor.SetMode(type, RuleCollection.Enabled);
    }
    return editor.Document;
}

static Rule RuleNamed(PolicyDocument policy, string name) =>
    policy.Collections.SelectMany(c => c.Rules).Single(r => r.Name.Contains(name));

static void ExpectNoFindings(PolicyDocument policy, string sid)
{
    var findings = SafetyChecks.Check(policy, new[] { sid });
    Expect(findings.Count == 0, $"Expected no findings, got: {string.Join("; ", findings.Select(f => f.Message))}");
}

static void EmptyPolicyWorks()
{
    var policy = PolicyDocument.Parse("<AppLockerPolicy Version=\"1\" />");
    Expect(!policy.Collections.Any(), "Expected no collections.");
    PolicyDocument.Parse(policy.ToXml());
    var editor = new PolicyEditor(policy);
    editor.SetMode("Exe", RuleCollection.AuditOnly);
    Expect(policy.FindCollection("Exe")!.EnforcementMode == RuleCollection.AuditOnly, "The missing collection was not created.");
    editor.Undo();
    Expect(!policy.Collections.Any(), "Undo should remove the created collection.");
}

static void LargePolicyIsFast()
{
    var rules = Enumerable.Range(0, 5000).Select(i =>
        $"<FilePathRule Id=\"{Guid.NewGuid()}\" Name=\"Rule {i}\" Description=\"\" UserOrGroupSid=\"S-1-1-0\" Action=\"{(i % 2 == 0 ? "Allow" : "Deny")}\">" +
        $"<Conditions><FilePathCondition Path=\"%PROGRAMFILES%\\App{i}\\*\" /></Conditions></FilePathRule>");
    var xml = $"<AppLockerPolicy Version=\"1\"><RuleCollection Type=\"Exe\" EnforcementMode=\"Enabled\">{string.Concat(rules)}</RuleCollection></AppLockerPolicy>";

    var timer = Stopwatch.StartNew();
    var policy = PolicyDocument.Parse(xml);
    var exe = policy.FindCollection("Exe")!;
    RuleReview.Find(exe.Rules);
    var editor = new PolicyEditor(policy);
    editor.DeleteRule(exe.Rules.Last());
    editor.Undo();
    Expect(exe.Rules.Count() == 5000, "Rule count is wrong.");
    Expect(timer.Elapsed < TimeSpan.FromSeconds(5), $"Took {timer.Elapsed.TotalSeconds:0.0} seconds.");
}

static void SavedFileReloads()
{
    var path = Path.Combine(Path.GetTempPath(), $"applocker-{Guid.NewGuid():N}.xml");
    try
    {
        var policy = PolicyDocument.CreateEmpty();
        var editor = new PolicyEditor(policy);
        editor.AddMissingDefaultRules("Exe");
        editor.UpdateRule(RuleNamed(policy, "Windows"), new RuleChange { Name = "Prüfung 日本" });
        policy.Save(path);

        // A strict XML reader fails if the declared encoding is not the real one.
        using var stream = File.OpenRead(path);
        var saved = XDocument.Load(stream);
        Expect(saved.Declaration?.Encoding == "utf-8", $"Declared encoding is {saved.Declaration?.Encoding}.");
        Expect(saved.ToString().Contains("Prüfung 日本"), "The Unicode name was damaged.");
        PolicyDocument.Load(path);
    }
    finally
    {
        File.Delete(path);
    }
}

static void FailedSaveKeepsFile()
{
    var folder = Directory.CreateTempSubdirectory("applocker");
    try
    {
        // The target is a folder, so the final step of the save must fail.
        var target = Path.Combine(folder.FullName, "target");
        Directory.CreateDirectory(target);
        File.WriteAllText(Path.Combine(target, "keep.txt"), "keep");
        try
        {
            PolicyDocument.CreateEmpty().Save(target);
            throw new InvalidOperationException("The save should have failed.");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
        }
        Expect(File.Exists(Path.Combine(target, "keep.txt")), "The existing item was damaged.");
        Expect(folder.GetFileSystemInfos().Length == 1, "A temporary file was left behind.");
    }
    finally
    {
        folder.Delete(recursive: true);
    }
}

static void MissingDefaultBlocks()
{
    var policy = SafePolicy();
    new PolicyEditor(policy).DeleteRule(RuleNamed(policy, "programs in the Program Files folder"));

    var findings = SafetyChecks.Check(policy, new[] { "S-1-5-21-1-2-3-1001" });
    Expect(findings.Count == 1 && findings[0].Severity == FindingSeverity.Block && findings[0].Message.Contains("Program Files"),
        "Expected one blocking finding for the missing Program Files default.");
}

static void CompleteDefaultsPass() => ExpectNoFindings(SafePolicy(), "S-1-5-21-1-2-3-1001");

static void DefaultsArePerCollection()
{
    var policy = SafePolicy();
    Expect(policy.FindCollection("Msi")!.Rules.Any(r => r.PathCondition == @"%WINDIR%\Installer\*"), "Installer default is missing.");
    Expect(policy.FindCollection("Appx")!.Rules.Single().Kind == Rule.PublisherKind, "Store apps only support publisher rules.");
    Expect(!policy.ToXml().Contains("(X86)", StringComparison.OrdinalIgnoreCase), "%PROGRAMFILES(X86)% is not an AppLocker variable.");
}

static void NotConfiguredWithRulesIsChecked()
{
    var policy = PolicyDocument.CreateEmpty();
    var editor = new PolicyEditor(policy);
    ExpectNoFindings(policy, "S-1-5-21-1-2-3-1001");

    editor.AddMissingDefaultRules("Script");
    editor.DeleteRule(RuleNamed(policy, "Windows folder"));
    Expect(policy.FindCollection("Script")!.EnforcementMode == RuleCollection.NotConfigured, "Test setup is wrong.");
    var findings = SafetyChecks.Check(policy, new[] { "S-1-5-21-1-2-3-1001" });
    Expect(findings.Any(f => f.CollectionType == "Script"), "Not configured with rules is enforced, so it must be checked.");
}

static void AuditOnlyNotBlocked()
{
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    new PolicyEditor(policy).SetMode("Exe", RuleCollection.AuditOnly);
    ExpectNoFindings(policy, "S-1-5-21-1-2-3-500");
}

static void NarrowDefaultDoesNotCount()
{
    var policy = SafePolicy();
    new PolicyEditor(policy).UpdateRule(
        RuleNamed(policy, "programs in the Windows folder"), new RuleChange { UserOrGroupSid = "S-1-5-21-1-2-3-1001" });
    var findings = SafetyChecks.Check(policy, new[] { "S-1-5-21-1-2-3-1001" });
    Expect(findings.Any(f => f.Message.Contains("Windows folder")), "A default for one account does not protect Windows.");
}

static void NoUserAllowBlocks()
{
    foreach (var mode in new[] { RuleCollection.Enabled, RuleCollection.NotConfigured })
    {
        // Leave only the Vendor X rule, which names one account.
        var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
        var editor = new PolicyEditor(policy);
        editor.SetMode("Exe", mode);
        foreach (var rule in policy.FindCollection("Exe")!.Rules.Where(r => r.UserOrGroupSid == Rule.Everyone).ToList())
        {
            editor.DeleteRule(rule);
        }

        bool Blocked(string sid) => SafetyChecks.Check(policy, new[] { sid })
            .Any(f => f.Severity == FindingSeverity.Block && f.Message.Contains("No allow rule covers your account"));
        Expect(Blocked("S-1-5-21-9-9-9-9999"), $"Expected a blocking finding in mode {mode}.");
        Expect(!Blocked("S-1-5-21-1-2-3-1001"), "The account named in the Vendor X rule is covered.");
    }
}

static void StoreAppsBlockedIsFound()
{
    foreach (var mode in new[] { RuleCollection.Enabled, RuleCollection.NotConfigured })
    {
        var policy = PolicyDocument.CreateEmpty();
        var editor = new PolicyEditor(policy);
        editor.AddMissingDefaultRules("Exe");
        editor.SetMode("Exe", mode);
        var findings = SafetyChecks.Check(policy, new[] { "S-1-5-21-1-2-3-1001" });
        Expect(findings.Count == 1 && findings[0].Message.Contains("Every Store app would be blocked"), $"Not found in mode {mode}.");

        editor.AddMissingDefaultRules("Appx");
        ExpectNoFindings(policy, "S-1-5-21-1-2-3-1001");
    }
}

static void UserWritablePathsFlagged()
{
    foreach (var risky in new[]
    {
        @"%OSDRIVE%\Users\*", @"%OSDRIVE%\Users\Public\*", @"C:\Users\sam\Downloads\*", @"%OSDRIVE%\*", "*",
        @"%WINDIR%\Temp\*", @"%HOT%\*", @"%OSDRIVE%\ProgramData\Vendor\*",
    })
    {
        Expect(PathRules.IsUserWritable(risky), $"{risky} should be flagged.");
    }
    foreach (var safe in new[] { @"%WINDIR%\*", @"%PROGRAMFILES%\*", @"%SYSTEM32%\cmd.exe" })
    {
        Expect(!PathRules.IsUserWritable(safe), $"{safe} should not be flagged.");
    }
}

static void UnsupportedVariablesRefused()
{
    Expect(PathRules.FindProblem(@"%USERPROFILE%\*")?.Suggestion == @"%OSDRIVE%\Users\*", "%USERPROFILE% should be refused.");
    Expect(PathRules.FindProblem(@"%TEMP%\*")?.Suggestion == @"%OSDRIVE%\Users\*", "%TEMP% should be refused.");
    Expect(PathRules.FindProblem(@"%ProgramFiles(x86)%\App\*")?.Suggestion == @"%PROGRAMFILES%\App\*", "The (x86) variable should be refused.");
    Expect(PathRules.FindProblem(" ") is not null, "An empty path should be refused.");
    foreach (var ok in new[] { @"%OSDRIVE%\Users\*", @"%ProgramFiles%\App\*", @"C:\Tools\100% done\a.exe", "*" })
    {
        Expect(PathRules.FindProblem(ok) is null, $"{ok} should be accepted.");
    }
}

static void ExceptionsRoundTrip()
{
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    var before = policy.ToXml();
    var editor = new PolicyEditor(policy);
    var exception = new PathCondition(@"%WINDIR%\regedit.exe");

    var rule = editor.UpdateRule(RuleNamed(policy, "Windows folder"), new RuleChange { AddException = exception });
    var saved = RuleNamed(PolicyDocument.Parse(policy.ToXml()), "Windows folder");
    Expect(saved.Exceptions.Single().Equals(exception), "The exception was not saved.");

    editor.UpdateRule(rule, new RuleChange { RemoveException = exception });
    Expect(policy.ToXml() == before, "Removing the exception should give back the original policy.");
}

static void HashRulesRefuseExceptions()
{
    var policy = PolicyDocument.Parse(
        "<AppLockerPolicy Version=\"1\"><RuleCollection Type=\"Exe\" EnforcementMode=\"AuditOnly\">" +
        "<FileHashRule Id=\"1\" Name=\"tool\" Description=\"\" UserOrGroupSid=\"S-1-1-0\" Action=\"Deny\"><Conditions><FileHashCondition>" +
        "<FileHash Type=\"SHA256\" Data=\"0xAB\" SourceFileName=\"tool.exe\" SourceFileLength=\"10\" /></FileHashCondition></Conditions></FileHashRule>" +
        "</RuleCollection></AppLockerPolicy>");
    var rule = RuleNamed(policy, "tool");
    Expect(rule.Condition is HashCondition { Hashes: [{ FileName: "tool.exe" }] }, "The hash condition was not read.");
    Assert.Throws<InvalidOperationException>(() =>
        new PolicyEditor(policy).UpdateRule(rule, new RuleChange { AddException = new PathCondition("*") }));
}

static void ScopeChangeKeepsRest()
{
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    var expected = XDocument.Parse(policy.ToXml());
    expected.Descendants("FilePublisherRule").Single().SetAttributeValue("UserOrGroupSid", "S-1-5-32-545");
    new PolicyEditor(policy).UpdateRule(RuleNamed(policy, "Vendor X"), new RuleChange { UserOrGroupSid = "S-1-5-32-545" });
    Expect(XNode.DeepEquals(expected.Root, XDocument.Parse(policy.ToXml()).Root), "Something other than the account changed.");
}

static void DeleteThenUndo()
{
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    var before = policy.ToXml();
    var editor = new PolicyEditor(policy);
    editor.DeleteRule(RuleNamed(policy, "Program Files"));
    Expect(policy.FindCollection("Exe")!.Rules.Count() == 2, "The rule was not deleted.");
    editor.Undo();
    Expect(policy.ToXml() == before, "Undo did not restore the exact policy.");
}

static void UndoRedoSixty()
{
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    var editor = new PolicyEditor(policy);
    var states = new List<string> { policy.ToXml() };
    for (var i = 0; i < 60; i++)
    {
        switch (i % 4)
        {
            case 0:
                editor.UpdateRule(policy.FindCollection("Exe")!.Rules.First(), new RuleChange { Name = $"Name {i}" });
                break;
            case 1:
                editor.SetMode("Msi", i % 8 == 1 ? RuleCollection.Enabled : RuleCollection.AuditOnly);
                break;
            case 2:
                editor.AddMissingDefaultRules("Script");
                break;
            default:
                editor.DeleteRule(policy.FindCollection("Script")!.Rules.First());
                break;
        }
        states.Add(policy.ToXml());
    }

    for (var i = 59; i >= 0; i--)
    {
        editor.Undo();
        Expect(policy.ToXml() == states[i], $"Undo to step {i} did not match.");
    }
    Expect(!editor.CanUndo, "There should be nothing left to undo.");
    for (var i = 1; i <= 60; i++)
    {
        editor.Redo();
        Expect(policy.ToXml() == states[i], $"Redo to step {i} did not match.");
    }
}

static void NewEditClearsRedo()
{
    var editor = new PolicyEditor(PolicyDocument.CreateEmpty());
    editor.SetMode("Exe", RuleCollection.AuditOnly);
    editor.Undo();
    Expect(editor.CanRedo, "Redo should be available.");
    editor.SetMode("Msi", RuleCollection.AuditOnly);
    Expect(!editor.CanRedo, "A new edit should clear redo.");
}

static void ModesAreWritten()
{
    var editor = new PolicyEditor(PolicyDocument.CreateEmpty());
    foreach (var type in RuleCollection.KnownTypes)
    {
        foreach (var mode in new[] { RuleCollection.AuditOnly, RuleCollection.Enabled, RuleCollection.NotConfigured })
        {
            editor.SetMode(type, mode);
            var written = XDocument.Parse(editor.Document.ToXml()).Root!.Elements().Single(e => (string?)e.Attribute("Type") == type);
            Expect((string?)written.Attribute("EnforcementMode") == mode, $"{type} should be {mode}.");
        }
    }
}

static PolicyDocument ReviewPolicy() => PolicyDocument.Parse("""
    <AppLockerPolicy Version="1"><RuleCollection Type="Exe" EnforcementMode="AuditOnly">
      <FilePathRule Id="1" Name="Tools" Description="" UserOrGroupSid="S-1-1-0" Action="Allow"><Conditions><FilePathCondition Path="%PROGRAMFILES%\Tools\*" /></Conditions></FilePathRule>
      <FilePathRule Id="2" Name="Tools copy" Description="" UserOrGroupSid="S-1-1-0" Action="Allow"><Conditions><FilePathCondition Path="%PROGRAMFILES%\Tools\*" /></Conditions></FilePathRule>
      <FilePathRule Id="3" Name="Block one tool" Description="" UserOrGroupSid="S-1-5-32-545" Action="Deny"><Conditions><FilePathCondition Path="C:\Program Files\Tools\bad.exe" /></Conditions></FilePathRule>
      <FilePublisherRule Id="4" Name="Contoso" Description="" UserOrGroupSid="S-1-5-32-544" Action="Allow"><Conditions><FilePublisherCondition PublisherName="O=CONTOSO, C=GB" ProductName="*" BinaryName="*"><BinaryVersionRange LowSection="2.0.0.0" HighSection="*" /></FilePublisherCondition></Conditions></FilePublisherRule>
      <FilePublisherRule Id="5" Name="Old Contoso" Description="" UserOrGroupSid="S-1-1-0" Action="Deny"><Conditions><FilePublisherCondition PublisherName="O=CONTOSO, C=GB" ProductName="*" BinaryName="*"><BinaryVersionRange LowSection="*" HighSection="1.9.0.0" /></FilePublisherCondition></Conditions></FilePublisherRule>
    </RuleCollection></AppLockerPolicy>
    """);

static void DuplicatesFlagged()
{
    var notes = RuleReview.Find(ReviewPolicy().FindCollection("Exe")!.Rules).Where(n => n.Message.Contains("same thing")).ToList();
    Expect(notes.Count == 1 && notes[0].Rule.Id == "2" && notes[0].Other!.Id == "1", "Expected exactly the Tools copy to be flagged.");
}

static void ConflictsFlagged()
{
    // Rules 4 and 5 name the same publisher but their version ranges do not meet, so they do not conflict.
    var notes = RuleReview.Find(ReviewPolicy().FindCollection("Exe")!.Rules).Where(n => n.Message.Contains("deny rule wins")).ToList();
    Expect(notes.Count == 2 && notes.All(n => n.Rule.Id == "3"), $"Expected rule 3 to conflict with rules 1 and 2, got {notes.Count}.");
    Expect(notes[0].Message.Contains("deny rules first, then allow rules, and blocks everything else"), "The order is not explained.");
    Expect(notes[0].Message.Contains("weaker"), "The deny weakness is not explained.");
}

static void SearchAndFilter()
{
    var rules = ReviewPolicy().FindCollection("Exe")!.Rules.ToList();
    string Ids(string? search, string? action) =>
        string.Join(',', RuleFilter.Apply(rules, search, action, sid => sid == "S-1-5-32-544" ? "Administrators" : sid).Select(r => r.Id));
    Expect(Ids(null, null) == "1,2,3,4,5", "No filter should return everything.");
    Expect(Ids(null, Rule.Deny) == "3,5", "Deny filter is wrong.");
    Expect(Ids("tools", null) == "1,2,3", "Path and name search is wrong.");
    Expect(Ids("contoso", Rule.Allow) == "4", "Publisher search is wrong.");
    Expect(Ids("administrators", null) == "4", "Account search is wrong.");
    Expect(Ids("tools copy", null) == "2", "Every word should have to match.");
}

static void UnsavedChangesTracked()
{
    var editor = new PolicyEditor(PolicyDocument.CreateEmpty());
    Expect(!editor.HasUnsavedChanges, "A new editor has no changes.");
    editor.SetMode("Exe", RuleCollection.AuditOnly);
    Expect(editor.HasUnsavedChanges, "An edit should count.");
    editor.MarkSaved();
    Expect(!editor.HasUnsavedChanges, "Saving should clear it.");
    editor.Undo();
    Expect(editor.HasUnsavedChanges, "Undoing past a save is a change.");
    editor.Redo();
    Expect(!editor.HasUnsavedChanges, "Redoing back to the save is not.");
}

// Tiny assertion helpers so the test file has no external dependencies.
static class Assert
{
    public static T Throws<T>(Action action) where T : Exception
    {
        try
        {
            action();
        }
        catch (T ex)
        {
            return ex;
        }
        throw new InvalidOperationException($"Expected {typeof(T).Name} but no exception was thrown.");
    }
}
