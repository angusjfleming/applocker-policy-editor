using System.Xml.Linq;

namespace AppLockerEditor.Core.Policy;

/// <summary>
/// The default rules Microsoft documents for each collection:
/// https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/working-with-applocker-rules
/// </summary>
public static class DefaultRules
{
    private const string Administrators = "S-1-5-32-544";

    /// <param name="Required">
    /// True if ordinary users and Windows rely on the rule, so a policy must not be enforced
    /// without it. The Administrators defaults are helpful but not required.
    /// </param>
    public sealed record DefaultRule(string Name, string Sid, RuleCondition Condition, bool Required)
    {
        internal XElement ToXml()
        {
            var kind = Condition is PathCondition ? Rule.PathKind : Rule.PublisherKind;
            return new XElement(
                kind,
                new XAttribute("Id", Guid.NewGuid().ToString()),
                new XAttribute("Name", $"(Default Rule) {Name}"),
                new XAttribute("Description", string.Empty),
                new XAttribute("UserOrGroupSid", Sid),
                new XAttribute("Action", Rule.Allow),
                new XElement("Conditions", Condition.ToXml()));
        }
    }

    public static IReadOnlyList<DefaultRule> For(string collectionType)
    {
        var anySigned = new PublisherCondition("*");
        switch (collectionType.ToUpperInvariant())
        {
            case "EXE":
            case "SCRIPT":
            case "DLL":
                var files = collectionType.ToUpperInvariant() switch
                {
                    "EXE" => "programs",
                    "SCRIPT" => "scripts",
                    _ => "DLLs",
                };
                return new[]
                {
                    new DefaultRule($"All {files} in the Windows folder", Rule.Everyone, new PathCondition(@"%WINDIR%\*"), true),
                    new DefaultRule($"All {files} in the Program Files folder", Rule.Everyone, new PathCondition(@"%PROGRAMFILES%\*"), true),
                    new DefaultRule($"All {files}, for administrators", Administrators, new PathCondition("*"), false),
                };

            case "MSI":
                return new[]
                {
                    new DefaultRule("All signed installers", Rule.Everyone, anySigned, true),
                    new DefaultRule(@"All installers in the Windows\Installer folder", Rule.Everyone, new PathCondition(@"%WINDIR%\Installer\*"), true),
                    new DefaultRule("All installers, for administrators", Administrators, new PathCondition("*.*"), false),
                };

            case "APPX":
                return new[] { new DefaultRule("All signed Store apps", Rule.Everyone, anySigned, true) };

            default:
                return Array.Empty<DefaultRule>();
        }
    }

    /// <summary>Defaults that no existing allow rule already provides.</summary>
    public static IReadOnlyList<DefaultRule> MissingFrom(string collectionType, RuleCollection? collection)
    {
        var allowRules = (collection?.Rules ?? Enumerable.Empty<Rule>())
            .Where(r => r.Action == Rule.Allow)
            .Select(r => (r.UserOrGroupSid, r.Condition))
            .ToList();

        return For(collectionType)
            .Where(d => !allowRules.Any(r =>
                r.Condition is not null
                && AccountCovers(r.UserOrGroupSid, d.Sid)
                && RuleCoverage.Covers(r.Condition, d.Condition)))
            .ToList();
    }

    // Everyone, Authenticated Users and Users all include ordinary signed-in users.
    private static bool AccountCovers(string ruleSid, string defaultSid) =>
        ruleSid is Rule.Everyone or "S-1-5-11" or "S-1-5-32-545"
        || string.Equals(ruleSid, defaultSid, StringComparison.OrdinalIgnoreCase);
}
