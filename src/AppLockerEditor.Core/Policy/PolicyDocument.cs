using System.Xml;
using System.Xml.Linq;

namespace AppLockerEditor.Core.Policy;

/// <summary>
/// An AppLocker policy held as XML. The XML is the source of truth, so anything the
/// app does not model (unknown rule types, future attributes) survives a load and save.
/// </summary>
public sealed class PolicyDocument
{
    private readonly XDocument _document;

    private PolicyDocument(XDocument document)
    {
        _document = document;
    }

    public IEnumerable<RuleCollection> Collections =>
        _document.Root!.Elements("RuleCollection").Select(e => new RuleCollection(e));

    public static PolicyDocument Parse(string xml)
    {
        XDocument document;
        try
        {
            document = XDocument.Parse(xml, LoadOptions.None);
        }
        catch (XmlException ex)
        {
            throw new PolicyFormatException($"The file is not valid XML: {ex.Message}", ex);
        }

        if (document.Root is null || document.Root.Name.LocalName != "AppLockerPolicy")
        {
            throw new PolicyFormatException(
                "This file is not an AppLocker policy. The root element must be AppLockerPolicy.");
        }

        var version = (string?)document.Root.Attribute("Version");
        if (version != "1")
        {
            throw new PolicyFormatException(
                $"Unsupported AppLocker policy version '{version ?? "(missing)"}'. Expected '1'.");
        }

        return new PolicyDocument(document);
    }

    public static PolicyDocument Load(string path)
    {
        return Parse(File.ReadAllText(path));
    }

    public string ToXml()
    {
        var settings = new XmlWriterSettings { Indent = true, Encoding = new System.Text.UTF8Encoding(false) };
        using var stream = new StringWriter();
        using (var writer = XmlWriter.Create(stream, settings))
        {
            _document.Save(writer);
        }
        return stream.ToString();
    }

    public RuleCollection? FindCollection(string type)
    {
        return Collections.FirstOrDefault(c => string.Equals(c.Type, type, StringComparison.OrdinalIgnoreCase));
    }
}

public sealed class PolicyFormatException : Exception
{
    public PolicyFormatException(string message) : base(message)
    {
    }

    public PolicyFormatException(string message, Exception inner) : base(message, inner)
    {
    }
}
