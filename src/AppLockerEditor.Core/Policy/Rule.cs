using System.Xml.Linq;

namespace AppLockerEditor.Core.Policy;

/// <summary>A single AppLocker rule. Reads its fields from the underlying XML element.</summary>
public sealed class Rule
{
    public const string Allow = "Allow";
    public const string Deny = "Deny";
    public const string Everyone = "S-1-1-0";

    public const string PathKind = "FilePathRule";
    public const string PublisherKind = "FilePublisherRule";
    public const string HashKind = "FileHashRule";

    internal Rule(XElement element)
    {
        Element = element;
    }

    internal XElement Element { get; }

    /// <summary>FilePublisherRule, FileHashRule or FilePathRule.</summary>
    public string Kind => Element.Name.LocalName;

    public string Id => (string?)Element.Attribute("Id") ?? string.Empty;

    public string Name => (string?)Element.Attribute("Name") ?? string.Empty;

    public string Description => (string?)Element.Attribute("Description") ?? string.Empty;

    public string Action => (string?)Element.Attribute("Action") ?? string.Empty;

    public string UserOrGroupSid => (string?)Element.Attribute("UserOrGroupSid") ?? string.Empty;

    /// <summary>The path for a path rule, or null for other rule kinds.</summary>
    public string? PathCondition => (Condition as PathCondition)?.Path;

    /// <summary>What the rule matches, or null if the app does not understand it.</summary>
    public RuleCondition? Condition =>
        Element.Element("Conditions")?.Elements().Select(RuleCondition.FromXml).FirstOrDefault(c => c is not null);

    /// <summary>Exceptions the app understands. Others stay in the XML untouched.</summary>
    public IReadOnlyList<RuleCondition> Exceptions =>
        Element.Element("Exceptions")?.Elements().Select(RuleCondition.FromXml).OfType<RuleCondition>().ToList()
        ?? new List<RuleCondition>();

    /// <summary>AppLocker allows exceptions on publisher and path rules, but not on file hash rules.</summary>
    public bool SupportsExceptions => Kind is PathKind or PublisherKind;

    public string ToXml() => Element.ToString();

    /// <summary>True if both wrap the same XML element.</summary>
    public bool IsSameAs(Rule? other) => other is not null && ReferenceEquals(Element, other.Element);
}
