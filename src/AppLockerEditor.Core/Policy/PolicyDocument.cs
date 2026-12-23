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

    internal XElement Root => _document.Root!;

    /// <summary>A policy with every collection present and no rules.</summary>
    public static PolicyDocument CreateEmpty() => new(new XDocument(new XElement(
        "AppLockerPolicy",
        new XAttribute("Version", "1"),
        RuleCollection.KnownTypes.Select(type => new XElement(
            "RuleCollection",
            new XAttribute("Type", type),
            new XAttribute("EnforcementMode", RuleCollection.NotConfigured))))));

    public IEnumerable<RuleCollection> Collections =>
        _document.Root!.Elements("RuleCollection").Select(e => new RuleCollection(e));

    public static PolicyDocument Parse(string xml)
    {
        XDocument document;
        try
        {
            using var reader = XmlReader.Create(
                new StringReader(xml),
                new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
            document = XDocument.Load(reader, LoadOptions.None);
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
        using var stream = new MemoryStream();
        Write(stream);
        return System.Text.Encoding.UTF8.GetString(stream.ToArray());
    }

    /// <summary>Writes to a temporary file first, so a failed save never damages an existing file.</summary>
    public void Save(string path)
    {
        var fullPath = Path.GetFullPath(path);
        var temporary = $"{fullPath}.{Guid.NewGuid():N}.tmp";
        try
        {
            using (var stream = File.Create(temporary))
            {
                Write(stream);
            }
            File.Move(temporary, fullPath, overwrite: true);
        }
        finally
        {
            File.Delete(temporary);
        }
    }

    private void Write(Stream stream)
    {
        var settings = new XmlWriterSettings { Indent = true, Encoding = new System.Text.UTF8Encoding(false) };
        using var writer = XmlWriter.Create(stream, settings);
        _document.Save(writer);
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
