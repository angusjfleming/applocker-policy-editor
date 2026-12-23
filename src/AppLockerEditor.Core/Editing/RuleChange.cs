using System.Xml.Linq;
using AppLockerEditor.Core.Policy;

namespace AppLockerEditor.Core.Editing;

/// <summary>Changes to make to a rule. Anything left null stays as it is.</summary>
public sealed record RuleChange
{
    public string? Name { get; init; }

    public string? Description { get; init; }

    public string? Action { get; init; }

    public string? UserOrGroupSid { get; init; }

    /// <summary>Replaces the rule's condition. Must be the same kind the rule already uses.</summary>
    public RuleCondition? Condition { get; init; }

    public RuleCondition? AddException { get; init; }

    public RuleCondition? RemoveException { get; init; }

    internal void ApplyTo(XElement rule)
    {
        Set(rule, "Name", Name);
        Set(rule, "Description", Description);
        Set(rule, "UserOrGroupSid", UserOrGroupSid);
        Set(rule, "Action", Action);

        if (Condition is not null)
        {
            var updated = Condition.ToXml();
            var current = rule.Element("Conditions")?.Element(updated.Name)
                ?? throw new InvalidOperationException("A rule's condition can only be changed to the same kind.");
            if (!Equals(RuleCondition.FromXml(current), Condition))
            {
                current.ReplaceWith(updated);
            }
        }

        if (AddException is not null)
        {
            if (!new Rule(rule).SupportsExceptions)
            {
                throw new InvalidOperationException("AppLocker does not allow exceptions on file hash rules.");
            }

            var exceptions = rule.Element("Exceptions");
            if (exceptions is null)
            {
                exceptions = new XElement("Exceptions");
                rule.Add(exceptions);
            }
            exceptions.Add(AddException.ToXml());
        }

        if (RemoveException is not null)
        {
            rule.Element("Exceptions")?.Elements()
                .FirstOrDefault(e => Equals(RuleCondition.FromXml(e), RemoveException))?
                .Remove();
        }
    }

    private static void Set(XElement rule, string attribute, string? value)
    {
        if (value is not null)
        {
            rule.SetAttributeValue(attribute, value);
        }
    }
}
