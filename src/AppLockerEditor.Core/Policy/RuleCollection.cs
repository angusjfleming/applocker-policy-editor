using System.Xml.Linq;

namespace AppLockerEditor.Core.Policy;

/// <summary>One AppLocker rule collection, such as Exe, Script, Msi, Dll or Appx.</summary>
public sealed class RuleCollection
{
    public const string NotConfigured = "NotConfigured";
    public const string AuditOnly = "AuditOnly";
    public const string Enabled = "Enabled";

    private static readonly HashSet<string> KnownRuleElements = new(StringComparer.Ordinal)
    {
        "FilePublisherRule",
        "FileHashRule",
        "FilePathRule",
    };

    internal RuleCollection(XElement element)
    {
        Element = element;
    }

    internal XElement Element { get; }

    public string Type => (string?)Element.Attribute("Type") ?? string.Empty;

    public string EnforcementMode
    {
        get => (string?)Element.Attribute("EnforcementMode") ?? NotConfigured;
        set => Element.SetAttributeValue("EnforcementMode", value);
    }

    /// <summary>Rules the app understands. Unrecognised rule elements are left in the XML untouched.</summary>
    public IEnumerable<Rule> Rules =>
        Element.Elements().Where(e => KnownRuleElements.Contains(e.Name.LocalName)).Select(e => new Rule(e));

    /// <summary>Elements the app does not model. They are kept on save but not shown for editing.</summary>
    public IEnumerable<XElement> UnrecognisedElements =>
        Element.Elements().Where(e => !KnownRuleElements.Contains(e.Name.LocalName));

    public Rule AddPathRule(string name, string path, string action, string userOrGroupSid)
    {
        var rule = new XElement(
            "FilePathRule",
            new XAttribute("Id", Guid.NewGuid().ToString()),
            new XAttribute("Name", name),
            new XAttribute("Description", string.Empty),
            new XAttribute("UserOrGroupSid", userOrGroupSid),
            new XAttribute("Action", action),
            new XElement("Conditions", new XElement("FilePathCondition", new XAttribute("Path", path))),
            new XElement("Exceptions"));

        Element.Add(rule);
        return new Rule(rule);
    }

    public void RemoveRule(Rule rule)
    {
        if (rule.Element.Parent != Element)
        {
            throw new ArgumentException("The rule does not belong to this collection.", nameof(rule));
        }

        rule.Element.Remove();
    }
}
