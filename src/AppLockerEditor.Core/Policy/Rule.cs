using System.Xml.Linq;

namespace AppLockerEditor.Core.Policy;

/// <summary>A single AppLocker rule. Reads its fields from the underlying XML element.</summary>
public sealed class Rule
{
    public const string Allow = "Allow";
    public const string Deny = "Deny";
    public const string Everyone = "S-1-1-0";

    internal Rule(XElement element)
    {
        Element = element;
    }

    internal XElement Element { get; }

    /// <summary>FilePublisherRule, FileHashRule or FilePathRule.</summary>
    public string Kind => Element.Name.LocalName;

    public string Id => (string?)Element.Attribute("Id") ?? string.Empty;

    public string Name => (string?)Element.Attribute("Name") ?? string.Empty;

    public string Action => (string?)Element.Attribute("Action") ?? string.Empty;

    public string UserOrGroupSid => (string?)Element.Attribute("UserOrGroupSid") ?? string.Empty;

    /// <summary>The path for a path rule, or null for other rule kinds.</summary>
    public string? PathCondition =>
        (string?)Element.Element("Conditions")?.Element("FilePathCondition")?.Attribute("Path");
}
