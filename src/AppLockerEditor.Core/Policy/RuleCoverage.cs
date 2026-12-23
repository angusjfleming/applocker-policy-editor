namespace AppLockerEditor.Core.Policy;

/// <summary>Works out when two conditions match the same files. Different kinds of condition are not compared.</summary>
public static class RuleCoverage
{
    /// <summary>True if everything matched by <paramref name="narrow"/> is also matched by <paramref name="wide"/>.</summary>
    public static bool Covers(RuleCondition wide, RuleCondition narrow) => (wide, narrow) switch
    {
        (PathCondition w, PathCondition n) => PathCovers(PathRules.Normalise(w.Path), PathRules.Normalise(n.Path)),
        (PublisherCondition w, PublisherCondition n) =>
            FieldCovers(w.Publisher, n.Publisher)
            && FieldCovers(w.Product, n.Product)
            && FieldCovers(w.Binary, n.Binary)
            && Low(w) <= Low(n)
            && High(w) >= High(n),
        (HashCondition w, HashCondition n) => n.Hashes.Count > 0 && n.Hashes.All(h => w.Hashes.Any(o => SameHash(o, h))),
        _ => false,
    };

    /// <summary>True if at least one file could match both conditions.</summary>
    public static bool Overlaps(RuleCondition a, RuleCondition b) => (a, b) switch
    {
        (PathCondition, PathCondition) => Covers(a, b) || Covers(b, a),
        (PublisherCondition x, PublisherCondition y) =>
            FieldOverlaps(x.Publisher, y.Publisher)
            && FieldOverlaps(x.Product, y.Product)
            && FieldOverlaps(x.Binary, y.Binary)
            && Low(x) <= High(y)
            && Low(y) <= High(x),
        (HashCondition x, HashCondition y) => x.Hashes.Any(h => y.Hashes.Any(o => SameHash(o, h))),
        _ => false,
    };

    public static bool AccountsOverlap(string sidA, string sidB) =>
        sidA == Rule.Everyone || sidB == Rule.Everyone || string.Equals(sidA, sidB, StringComparison.OrdinalIgnoreCase);

    private static bool PathCovers(string wide, string narrow)
    {
        if (wide is "*" or "*.*" || string.Equals(wide, narrow, StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        // Only a single trailing wildcard is compared. Anything more complex is left alone
        // rather than reported wrongly.
        return wide.EndsWith('*')
            && wide.IndexOf('*') == wide.Length - 1
            && narrow.StartsWith(wide[..^1], StringComparison.OrdinalIgnoreCase);
    }

    private static bool FieldCovers(string wide, string narrow) =>
        wide == "*" || string.Equals(wide, narrow, StringComparison.OrdinalIgnoreCase);

    private static bool FieldOverlaps(string a, string b) => FieldCovers(a, b) || FieldCovers(b, a);

    private static bool SameHash(FileHash a, FileHash b) =>
        string.Equals(a.Type, b.Type, StringComparison.OrdinalIgnoreCase)
        && string.Equals(a.Data, b.Data, StringComparison.OrdinalIgnoreCase);

    private static Version Low(PublisherCondition c) => ParseVersion(c.LowVersion, new Version(0, 0, 0, 0));

    private static Version High(PublisherCondition c) =>
        ParseVersion(c.HighVersion, new Version(int.MaxValue, int.MaxValue, int.MaxValue, int.MaxValue));

    private static Version ParseVersion(string text, Version open) =>
        Version.TryParse(text, out var v)
            ? new Version(v.Major, v.Minor, Math.Max(v.Build, 0), Math.Max(v.Revision, 0))
            : open;
}
