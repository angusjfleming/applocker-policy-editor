using System.Xml.Linq;

namespace AppLockerEditor.Core.Policy;

/// <summary>One AppLocker rule collection, such as Exe, Script, Msi, Dll or Appx.</summary>
public sealed class RuleCollection
{
    public const string NotConfigured = "NotConfigured";
    public const string AuditOnly = "AuditOnly";
    public const string Enabled = "Enabled";

    /// <summary>The five collections shown in the editor, in display order.</summary>
    public static readonly IReadOnlyList<string> KnownTypes = new[] { "Exe", "Msi", "Script", "Appx", "Dll" };

    private static readonly HashSet<string> KnownRuleElements = new(StringComparer.Ordinal)
    {
        Rule.PublisherKind,
        Rule.HashKind,
        Rule.PathKind,
    };

    internal RuleCollection(XElement element)
    {
        Element = element;
    }

    internal XElement Element { get; }

    public string Type => (string?)Element.Attribute("Type") ?? string.Empty;

    public string EnforcementMode => (string?)Element.Attribute("EnforcementMode") ?? NotConfigured;

    /// <summary>
    /// True if AppLocker will block files using this collection. Microsoft documents that a
    /// collection left as "not configured" is still enforced when it contains rules.
    /// </summary>
    public bool IsEnforced =>
        EnforcementMode != AuditOnly && (EnforcementMode == Enabled || Rules.Any());

    /// <summary>Rules the app understands. Unrecognised rule elements are left in the XML untouched.</summary>
    public IEnumerable<Rule> Rules =>
        Element.Elements().Where(e => KnownRuleElements.Contains(e.Name.LocalName)).Select(e => new Rule(e));

    /// <summary>Elements the app does not model. They are kept on save but not shown for editing.</summary>
    public IEnumerable<XElement> UnrecognisedElements =>
        Element.Elements().Where(e => !KnownRuleElements.Contains(e.Name.LocalName));
}
