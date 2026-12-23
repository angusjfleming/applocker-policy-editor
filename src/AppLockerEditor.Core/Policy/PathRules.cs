using System.Text.RegularExpressions;

namespace AppLockerEditor.Core.Policy;

/// <summary>
/// Path checks. AppLocker understands only its own path variables, not Windows environment variables:
/// https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-the-path-rule-condition-in-applocker
/// </summary>
public static partial class PathRules
{
    private static readonly HashSet<string> SupportedVariables = new(StringComparer.OrdinalIgnoreCase)
    {
        "%WINDIR%", "%SYSTEM32%", "%OSDRIVE%", "%PROGRAMFILES%", "%REMOVABLE%", "%HOT%",
    };

    private static readonly Dictionary<string, string> Replacements = new(StringComparer.OrdinalIgnoreCase)
    {
        ["%PROGRAMFILES(X86)%"] = "%PROGRAMFILES%",
        ["%PROGRAMW6432%"] = "%PROGRAMFILES%",
        ["%SYSTEMROOT%"] = "%WINDIR%",
        ["%SYSTEMDRIVE%"] = "%OSDRIVE%",
        ["%PROGRAMDATA%"] = @"%OSDRIVE%\ProgramData",
        ["%ALLUSERSPROFILE%"] = @"%OSDRIVE%\ProgramData",
        ["%PUBLIC%"] = @"%OSDRIVE%\Users\Public",
    };

    private static readonly string[] PerUserVariables =
    {
        "%USERPROFILE%", "%TEMP%", "%TMP%", "%APPDATA%", "%LOCALAPPDATA%", "%HOMEPATH%",
    };

    // Folders an ordinary user can create files in, with variables already normalised.
    private static readonly string[] UserWritableFolders =
    {
        @"%OSDRIVE%\Users\",
        @"%OSDRIVE%\ProgramData\",
        @"%WINDIR%\Temp\",
        @"%REMOVABLE%\",
        @"%HOT%\",
    };

    [GeneratedRegex("%[A-Za-z0-9_()]+%")]
    private static partial Regex VariablePattern();

    /// <summary>Returns null if AppLocker will understand the path.</summary>
    public static PathProblem? FindProblem(string path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return new PathProblem("Enter a folder or file path.", null);
        }

        foreach (Match match in VariablePattern().Matches(path))
        {
            var variable = match.Value;
            if (SupportedVariables.Contains(variable))
            {
                continue;
            }

            if (PerUserVariables.Contains(variable, StringComparer.OrdinalIgnoreCase))
            {
                return new PathProblem(
                    $"AppLocker does not understand {variable}, so this rule would never match anything.",
                    @"%OSDRIVE%\Users\*");
            }

            var suggestion = Replacements.TryGetValue(variable, out var replacement)
                ? path.Replace(variable, replacement, StringComparison.OrdinalIgnoreCase)
                : null;
            return new PathProblem(
                $"AppLocker does not understand {variable}, so this rule would never match anything.", suggestion);
        }

        return null;
    }

    /// <summary>True if ordinary users can put files where this path matches, which makes an allow rule easy to bypass.</summary>
    public static bool IsUserWritable(string path)
    {
        var normalised = Normalise(path);
        if (normalised is "*" or "*.*" or @"%OSDRIVE%\*")
        {
            return true;
        }

        return UserWritableFolders.Any(folder =>
            normalised.StartsWith(folder, StringComparison.OrdinalIgnoreCase)
            || (normalised.EndsWith('*') && folder.StartsWith(normalised[..^1], StringComparison.OrdinalIgnoreCase)
                && !normalised.StartsWith("%WINDIR%", StringComparison.OrdinalIgnoreCase)));
    }

    /// <summary>Rewrites equivalent spellings to one form, so paths can be compared.</summary>
    internal static string Normalise(string path)
    {
        var result = path.Trim();
        result = ReplacePrefix(result, @"C:\", @"%OSDRIVE%\");
        result = ReplacePrefix(result, @"%SYSTEM32%\", @"%WINDIR%\System32\");
        result = ReplacePrefix(result, @"%OSDRIVE%\Windows\", @"%WINDIR%\");
        result = ReplacePrefix(result, @"%OSDRIVE%\Program Files\", @"%PROGRAMFILES%\");
        result = ReplacePrefix(result, @"%OSDRIVE%\Program Files (x86)\", @"%PROGRAMFILES%\");
        return result;
    }

    private static string ReplacePrefix(string text, string prefix, string replacement) =>
        text.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ? replacement + text[prefix.Length..] : text;
}

public sealed record PathProblem(string Message, string? Suggestion);
