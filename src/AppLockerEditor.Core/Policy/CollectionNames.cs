namespace AppLockerEditor.Core.Policy;

/// <summary>Plain-language names for AppLocker's collection types.</summary>
public static class CollectionNames
{
    public static string Display(string type) => type.ToUpperInvariant() switch
    {
        "EXE" => "Programs",
        "MSI" => "Installers",
        "SCRIPT" => "Scripts",
        "APPX" => "Store apps",
        "DLL" => "DLLs",
        _ => type,
    };

    public static string Plural(string type) => type.ToUpperInvariant() switch
    {
        "EXE" => "programs",
        "MSI" => "installers",
        "SCRIPT" => "scripts",
        "APPX" => "Store apps",
        "DLL" => "DLLs",
        _ => $"{type} files",
    };
}
