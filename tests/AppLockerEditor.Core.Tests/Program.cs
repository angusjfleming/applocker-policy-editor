using System.Xml.Linq;
using AppLockerEditor.Core.Policy;
using AppLockerEditor.Core.Safety;

// Dependency-free test runner. xUnit is not available offline in this environment.

var tests = new (string Name, Action Body)[]
{
    ("B3 round-trip with no edits is canonically identical", RoundTripIsIdentical),
    ("B5 unrecognised rule elements survive a save", UnknownElementsSurvive),
    ("B4 wrong root element is rejected with a clear message", WrongRootRejected),
    ("B4 malformed XML is rejected", MalformedXmlRejected),
    ("B4 unsupported policy version is rejected", UnsupportedVersionRejected),
    ("E1 enabled collection missing a default allow rule is blocked", MissingDefaultBlocks),
    ("E1 all default rules present produces no finding", CompleteDefaultsPass),
    ("E1 Audit only collections are not blocked", AuditOnlyNotBlocked),
    ("E2 enabled collection with no allow rule for the user is blocked", NoUserAllowBlocks),
    ("C3 user-writable paths are identified", UserWritablePathsFlagged),
    ("Added path rule has a GUID and survives a save", AddedRuleSurvivesSave),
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

static void MissingDefaultBlocks()
{
    // Fixture has WINDIR and PROGRAMFILES defaults but not PROGRAMFILES(X86).
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    var findings = SafetyChecks.Check(policy, new[] { "S-1-5-21-1-2-3-1001" });

    Expect(findings.Any(f => f.Severity == FindingSeverity.Block && f.Message.Contains("%PROGRAMFILES(X86)%")),
        "Expected a blocking finding for the missing PROGRAMFILES(X86) default.");
}

static void CompleteDefaultsPass()
{
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    policy.FindCollection("Exe")!.AddPathRule("(Default) Program Files (x86)", @"%PROGRAMFILES(X86)%\*", Rule.Allow, Rule.Everyone);

    var findings = SafetyChecks.Check(policy, new[] { "S-1-5-21-1-2-3-1001" });
    Expect(findings.Count == 0, $"Expected no findings, got {findings.Count}: {string.Join("; ", findings.Select(f => f.Message))}");
}

static void AuditOnlyNotBlocked()
{
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    policy.FindCollection("Exe")!.EnforcementMode = RuleCollection.AuditOnly;

    var findings = SafetyChecks.Check(policy, new[] { "S-1-5-21-1-2-3-500" });
    Expect(findings.Count == 0, "Audit only collections should not produce blocking findings.");
}

static void NoUserAllowBlocks()
{
    // Remove the Everyone defaults so only the Vendor X publisher rule (SID ...-1001) allows anything.
    // A user with a different SID is then covered by no allow rule and must be blocked.
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    var exe = policy.FindCollection("Exe")!;
    foreach (var rule in exe.Rules.Where(r => r.UserOrGroupSid == Rule.Everyone).ToList())
    {
        exe.RemoveRule(rule);
    }
    const string otherUser = "S-1-5-21-9-9-9-9999";
    exe.AddPathRule("(Default) Windows", @"%WINDIR%\*", Rule.Allow, "S-1-5-21-5-5-5-5");
    exe.AddPathRule("(Default) Program Files", @"%PROGRAMFILES%\*", Rule.Allow, "S-1-5-21-5-5-5-5");
    exe.AddPathRule("(Default) Program Files (x86)", @"%PROGRAMFILES(X86)%\*", Rule.Allow, "S-1-5-21-5-5-5-5");

    var findings = SafetyChecks.Check(policy, new[] { otherUser });
    Expect(findings.Any(f => f.Severity == FindingSeverity.Block && f.Message.Contains("no allow rule covers your account")),
        "Expected a blocking finding when no allow rule covers the current user.");

    // Positive case: the same policy passes for the user whose SID the Vendor X rule names.
    var passing = SafetyChecks.Check(policy, new[] { "S-1-5-21-1-2-3-1001" });
    Expect(!passing.Any(f => f.Message.Contains("no allow rule covers your account")),
        "The user covered by the Vendor X rule should not be blocked.");
}

static void UserWritablePathsFlagged()
{
    Expect(PathRisk.IsUserWritable(@"%USERPROFILE%\Downloads\*"), "%USERPROFILE% should be flagged.");
    Expect(PathRisk.IsUserWritable(@"%TEMP%\*"), "%TEMP% should be flagged.");
    Expect(PathRisk.IsUserWritable(@"%OSDRIVE%\Users\Public\*"), "Users folder should be flagged.");
    Expect(!PathRisk.IsUserWritable(@"%WINDIR%\*"), "%WINDIR% should not be flagged.");
    Expect(!PathRisk.IsUserWritable(@"%PROGRAMFILES%\*"), "%PROGRAMFILES% should not be flagged.");
}

static void AddedRuleSurvivesSave()
{
    var policy = PolicyDocument.Parse(Fixture("sample-policy.xml"));
    var added = policy.FindCollection("Msi")!.AddPathRule("Test path", @"%WINDIR%\*", Rule.Allow, Rule.Everyone);
    Expect(Guid.TryParse(added.Id, out _), $"Rule ID is not a GUID: '{added.Id}'.");

    var reloaded = PolicyDocument.Parse(policy.ToXml());
    var rule = reloaded.FindCollection("Msi")!.Rules.Single();
    Expect(rule.PathCondition == @"%WINDIR%\*", "Path condition was not preserved.");
    Expect(rule.Id == added.Id, "Rule ID changed on save.");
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
