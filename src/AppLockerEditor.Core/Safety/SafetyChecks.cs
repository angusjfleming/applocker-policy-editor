using AppLockerEditor.Core.Policy;

namespace AppLockerEditor.Core.Safety;

public enum FindingSeverity
{
    /// <summary>Apply must not proceed until this is resolved.</summary>
    Block,

    /// <summary>Shown to the user; apply may proceed after confirmation.</summary>
    Warning,
}

public sealed record SafetyFinding(string CollectionType, FindingSeverity Severity, string Message);

/// <summary>
/// Checks run before a policy is applied, to prevent changes that would stop Windows or the
/// user's own apps from starting. Based on the acceptance tests E1 and E2.
/// </summary>
public static class SafetyChecks
{
    /// <summary>Default allow paths that every enforced collection needs (test E1).</summary>
    public static readonly IReadOnlyList<string> RequiredDefaultPaths = new[]
    {
        @"%WINDIR%\*",
        @"%PROGRAMFILES%\*",
        @"%PROGRAMFILES(X86)%\*",
    };

    /// <summary>
    /// Returns findings for every collection that is set to Enabled.
    /// Collections in Audit only mode do not block anything, so they are not checked here.
    /// </summary>
    /// <param name="policy">The policy about to be applied.</param>
    /// <param name="currentIdentitySids">SIDs for the signed-in user and their groups.</param>
    public static IReadOnlyList<SafetyFinding> Check(PolicyDocument policy, IEnumerable<string> currentIdentitySids)
    {
        var identities = new HashSet<string>(currentIdentitySids, StringComparer.OrdinalIgnoreCase)
        {
            Rule.Everyone,
        };

        var findings = new List<SafetyFinding>();

        foreach (var collection in policy.Collections)
        {
            if (!string.Equals(collection.EnforcementMode, RuleCollection.Enabled, StringComparison.Ordinal))
            {
                continue;
            }

            var allowPaths = collection.Rules
                .Where(r => r.Kind == "FilePathRule" && r.Action == Rule.Allow && r.PathCondition is not null)
                .Select(r => r.PathCondition!)
                .ToList();

            foreach (var required in RequiredDefaultPaths)
            {
                if (!allowPaths.Any(p => string.Equals(p, required, StringComparison.OrdinalIgnoreCase)))
                {
                    findings.Add(new SafetyFinding(
                        collection.Type,
                        FindingSeverity.Block,
                        $"The {collection.Type} collection is Enabled but has no allow rule for {required}. " +
                        "Without it, Windows components in this folder would be blocked. Add the default rule to continue."));
                }
            }

            var coversUser = collection.Rules.Any(r =>
                r.Action == Rule.Allow && identities.Contains(r.UserOrGroupSid));

            if (!coversUser)
            {
                findings.Add(new SafetyFinding(
                    collection.Type,
                    FindingSeverity.Block,
                    $"The {collection.Type} collection is Enabled but no allow rule covers your account. " +
                    "You would be blocked from running programs after apply."));
            }
        }

        return findings;
    }
}

/// <summary>Flags paths a standard user can write to, which makes path rules easy to bypass (test C3).</summary>
public static class PathRisk
{
    private static readonly string[] UserWritableTokens =
    {
        "%USERPROFILE%",
        "%TEMP%",
        "%TMP%",
        "%APPDATA%",
        "%LOCALAPPDATA%",
        @"%OSDRIVE%\Users",
    };

    public static bool IsUserWritable(string path)
    {
        return UserWritableTokens.Any(t => path.Contains(t, StringComparison.OrdinalIgnoreCase));
    }
}
