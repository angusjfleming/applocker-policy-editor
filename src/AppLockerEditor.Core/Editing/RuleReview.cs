using AppLockerEditor.Core.Policy;

namespace AppLockerEditor.Core.Editing;

/// <summary>Something about one or two rules the user should look at.</summary>
public sealed record RuleNote(string Message, Rule Rule, Rule? Other);

/// <summary>Finds duplicate and conflicting rules in a collection (tests D7 and D8).</summary>
public static class RuleReview
{
    /// <summary>One broad deny rule can clash with thousands of others, so the list is capped.</summary>
    public const int MaximumNotes = 200;

    public static IReadOnlyList<RuleNote> Find(IEnumerable<Rule> rules)
    {
        var parsed = rules
            .Select(r => new Parsed(r, r.Action, r.UserOrGroupSid, r.Condition, r.Exceptions))
            .Where(r => r.Condition is not null)
            .ToList();

        return Duplicates(parsed).Concat(Conflicts(parsed)).Take(MaximumNotes).ToList();
    }

    private static IEnumerable<RuleNote> Duplicates(List<Parsed> rules)
    {
        foreach (var group in rules.GroupBy(r => (r.Action, r.Sid.ToUpperInvariant(), r.Condition)))
        {
            var seen = new List<Parsed>();
            foreach (var rule in group)
            {
                var original = seen.FirstOrDefault(s => s.Exceptions.SequenceEqual(rule.Exceptions));
                if (original is null)
                {
                    seen.Add(rule);
                    continue;
                }

                yield return new RuleNote(
                    $"“{rule.Rule.Name}” does the same thing as “{original.Rule.Name}”. You can delete one of them.",
                    rule.Rule,
                    original.Rule);
            }
        }
    }

    private static IEnumerable<RuleNote> Conflicts(List<Parsed> rules)
    {
        var allows = rules.Where(r => r.Action == Rule.Allow).ToList();
        foreach (var deny in rules.Where(r => r.Action == Rule.Deny))
        {
            foreach (var allow in allows)
            {
                if (RuleCoverage.AccountsOverlap(deny.Sid, allow.Sid)
                    && RuleCoverage.Overlaps(deny.Condition!, allow.Condition!))
                {
                    yield return new RuleNote(
                        $"“{deny.Rule.Name}” (deny) and “{allow.Rule.Name}” (allow) cover some of the same files. " +
                        "AppLocker checks deny rules first, then allow rules, and blocks everything else, so the deny rule wins. " +
                        "Deny rules are weaker than allow rules, because people can often get around them.",
                        deny.Rule,
                        allow.Rule);
                }
            }
        }
    }

    private sealed record Parsed(
        Rule Rule, string Action, string Sid, RuleCondition? Condition, IReadOnlyList<RuleCondition> Exceptions);
}
