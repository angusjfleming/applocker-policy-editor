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
/// user's own apps from starting. Based on the acceptance tests E1, E2 and E11.
/// </summary>
public static class SafetyChecks
{
    /// <summary>
    /// Returns findings for every collection AppLocker would enforce, including collections left
    /// as Not configured that contain rules. Audit only collections do not block anything.
    /// </summary>
    /// <param name="policy">The policy about to be applied.</param>
    /// <param name="currentIdentitySids">SIDs for the signed-in user and their groups.</param>
    public static IReadOnlyList<SafetyFinding> Check(PolicyDocument policy, IEnumerable<string> currentIdentitySids)
    {
        var identities = new HashSet<string>(currentIdentitySids, StringComparer.OrdinalIgnoreCase)
        {
            Rule.Everyone,
        };

        var findings = CheckWindowsAndStoreApps(policy).ToList();

        foreach (var collection in policy.Collections.Where(c => c.IsEnforced))
        {
            if (!collection.Rules.Any(r => r.Action == Rule.Allow && identities.Contains(r.UserOrGroupSid)))
            {
                findings.Add(new SafetyFinding(
                    collection.Type,
                    FindingSeverity.Block,
                    $"No allow rule covers your account, so all {CollectionNames.Plural(collection.Type)} would be blocked for you."));
            }
        }

        return findings;
    }

    /// <summary>The checks that do not depend on who is signed in (E1 and E11).</summary>
    public static IReadOnlyList<SafetyFinding> CheckWindowsAndStoreApps(PolicyDocument policy)
    {
        var findings = new List<SafetyFinding>();

        foreach (var collection in policy.Collections.Where(c => c.IsEnforced))
        {
            var missing = DefaultRules.MissingFrom(collection.Type, collection).Where(d => d.Required);
            findings.AddRange(missing.Select(d => new SafetyFinding(
                collection.Type,
                FindingSeverity.Block,
                $"Missing default rule: {d.Name}. Without it, things Windows and your apps need could be blocked.")));
        }

        var exe = policy.FindCollection("Exe");
        var appx = policy.FindCollection("Appx");
        var storeAppsHaveAllowRule = appx?.Rules.Any(r => r.Action == Rule.Allow) ?? false;
        if (exe is not null && exe.IsEnforced && exe.Rules.Any() && !storeAppsHaveAllowRule
            && !findings.Any(f => f.CollectionType == "Appx"))
        {
            findings.Add(new SafetyFinding(
                "Appx",
                FindingSeverity.Block,
                "Every Store app would be blocked, because program rules are enforced and there is no rule allowing Store apps."));
        }

        return findings;
    }
}
