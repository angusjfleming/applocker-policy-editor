using AppLockerEditor.Core.Policy;

namespace AppLockerEditor.Core.Editing;

/// <summary>Search over rule name, publisher, path, file name and account (test D9).</summary>
public static class RuleFilter
{
    /// <param name="accountName">Turns a SID into the name shown on screen.</param>
    public static IEnumerable<Rule> Apply(
        IEnumerable<Rule> rules, string? search, string? action, Func<string, string> accountName)
    {
        var words = (search ?? string.Empty).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return rules.Where(rule =>
        {
            if (action is not null && rule.Action != action)
            {
                return false;
            }

            if (words.Length == 0)
            {
                return true;
            }

            var text = string.Join('\n', Text(rule).Append(accountName(rule.UserOrGroupSid)));
            return words.All(w => text.Contains(w, StringComparison.CurrentCultureIgnoreCase));
        });
    }

    private static IEnumerable<string> Text(Rule rule)
    {
        yield return rule.Name;
        yield return rule.Description;
        yield return rule.UserOrGroupSid;
        switch (rule.Condition)
        {
            case PathCondition path:
                yield return path.Path;
                break;
            case PublisherCondition publisher:
                yield return publisher.Publisher;
                yield return publisher.Product;
                yield return publisher.Binary;
                break;
            case HashCondition hash:
                foreach (var file in hash.Hashes)
                {
                    yield return file.FileName;
                }
                break;
        }
    }
}
