using System.Text.RegularExpressions;
using F12.Sites;

namespace F12.Unlisted;

/// <summary>Pages non listées : un dossier par page sous UnlistedRoot, son nom est le mot de passe.</summary>
public sealed partial class UnlistedPages(SitePaths paths)
{
    // 16 caractères minimum : un dossier « test » ou « maison » ne sera jamais servi.
    [GeneratedRegex("^[A-Za-z0-9_-]{16,64}$")]
    public static partial Regex IdPattern();

    /// <summary>Nom réel du dossier de la page, ou null. Insensible à la casse (un GUID tapé en majuscules passe).</summary>
    public string? Find(string id)
    {
        if (!IdPattern().IsMatch(id) || !Directory.Exists(paths.Unlisted)) return null;
        foreach (var dir in Directory.EnumerateDirectories(paths.Unlisted))
        {
            var name = Path.GetFileName(dir);
            if (IdPattern().IsMatch(name) && string.Equals(name, id, StringComparison.OrdinalIgnoreCase)) return name;
        }
        return null;
    }

    /// <summary>Chemin physique d'un fichier de la page, ou null (inexistant, caché, ou hors du dossier).</summary>
    public string? Resolve(string page, string relative) => SafePath.Resolve(Path.Combine(paths.Unlisted, page), relative);
}
