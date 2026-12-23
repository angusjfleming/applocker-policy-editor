using System.Xml.Linq;

namespace AppLockerEditor.Core.Policy;

/// <summary>What a rule (or an exception to a rule) matches.</summary>
public abstract record RuleCondition
{
    /// <summary>Returns null for a condition the app does not understand.</summary>
    public static RuleCondition? FromXml(XElement element)
    {
        switch (element.Name.LocalName)
        {
            case "FilePathCondition":
                return new PathCondition((string?)element.Attribute("Path") ?? string.Empty);

            case "FilePublisherCondition":
                var range = element.Element("BinaryVersionRange");
                return new PublisherCondition(
                    (string?)element.Attribute("PublisherName") ?? "*",
                    (string?)element.Attribute("ProductName") ?? "*",
                    (string?)element.Attribute("BinaryName") ?? "*",
                    (string?)range?.Attribute("LowSection") ?? "*",
                    (string?)range?.Attribute("HighSection") ?? "*");

            case "FileHashCondition":
                return new HashCondition(element.Elements("FileHash")
                    .Select(h => new FileHash(
                        (string?)h.Attribute("Type") ?? string.Empty,
                        (string?)h.Attribute("Data") ?? string.Empty,
                        (string?)h.Attribute("SourceFileName") ?? string.Empty,
                        (string?)h.Attribute("SourceFileLength") ?? string.Empty))
                    .ToList());

            default:
                return null;
        }
    }

    public abstract XElement ToXml();
}

public sealed record PathCondition(string Path) : RuleCondition
{
    public override XElement ToXml() => new("FilePathCondition", new XAttribute("Path", Path));
}

public sealed record PublisherCondition(
    string Publisher,
    string Product = "*",
    string Binary = "*",
    string LowVersion = "*",
    string HighVersion = "*") : RuleCondition
{
    public override XElement ToXml() => new(
        "FilePublisherCondition",
        new XAttribute("PublisherName", Publisher),
        new XAttribute("ProductName", Product),
        new XAttribute("BinaryName", Binary),
        new XElement(
            "BinaryVersionRange",
            new XAttribute("LowSection", LowVersion),
            new XAttribute("HighSection", HighVersion)));
}

public sealed record FileHash(string Type, string Data, string FileName, string FileLength);

public sealed record HashCondition(IReadOnlyList<FileHash> Hashes) : RuleCondition
{
    public override XElement ToXml() => new(
        "FileHashCondition",
        Hashes.Select(h => new XElement(
            "FileHash",
            new XAttribute("Type", h.Type),
            new XAttribute("Data", h.Data),
            new XAttribute("SourceFileName", h.FileName),
            new XAttribute("SourceFileLength", h.FileLength))));

    public bool Equals(HashCondition? other) => other is not null && Hashes.SequenceEqual(other.Hashes);

    public override int GetHashCode() => Hashes.Aggregate(0, (hash, h) => HashCode.Combine(hash, h));
}
