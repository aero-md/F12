using Microsoft.Extensions.Options;

namespace F12;

/// <summary>Section « F12 » de la configuration.</summary>
public sealed class F12Options
{
    public const string Section = "F12";

    /// <summary>Racine du site : contient home/, sites/&lt;slug&gt;/ et projects.json.</summary>
    public string Root { get; set; } = "/srv/f12";

    /// <summary>Racine des projets publics. Vide : &lt;Root&gt;/sites.</summary>
    public string? SitesRoot { get; set; }

    /// <summary>Racine des pages non listées. Vide : &lt;Root&gt;/unlisted.</summary>
    public string? UnlistedRoot { get; set; }

    /// <summary>
    /// Corps de requête maximal, en octets, pour tout le serveur (les futures API).
    /// Le formulaire de /unlisted garde sa propre limite de 4 Kio.
    /// </summary>
    public long MaxRequestBodySize { get; set; } = 64 * 1024;

    /// <summary>Verrou anti-bruteforce de /unlisted.</summary>
    public LockOptions Lock { get; set; } = new();
}

/// <summary>Réglages du verrou de /unlisted (voir server/README.md, « Verrouillage »).</summary>
public sealed class LockOptions
{
    /// <summary>Échecs tolérés avant le premier verrou.</summary>
    public int FreeFailures { get; set; } = 2;
    public TimeSpan BaseLock { get; set; } = TimeSpan.FromMinutes(15);
    public TimeSpan MaxLock { get; set; } = TimeSpan.FromHours(48);
    /// <summary>Silence (après le dernier échec ou la fin du verrou) au bout duquel le compteur repart à zéro.</summary>
    public TimeSpan Forget { get; set; } = TimeSpan.FromHours(24);
    public int Ipv4NetPrefix { get; set; } = 24;
    public int Ipv6NetPrefix { get; set; } = 48;
    /// <summary>Ajoute une clé « navigateur » (UA, langue, client hints, pays). Large : peut verrouiller des inconnus au même profil.</summary>
    public bool HeaderFingerprint { get; set; } = true;
    public int MaxEntries { get; set; } = 50_000;
    /// <summary>Latence ajoutée à chaque échec, tirée entre PenaltyMin (inclus) et PenaltyMax (exclu).</summary>
    public TimeSpan PenaltyMin { get; set; } = TimeSpan.FromMilliseconds(400);
    public TimeSpan PenaltyMax { get; set; } = TimeSpan.FromMilliseconds(900);
}

/// <summary>Chemins physiques absolus, calculés une fois au démarrage.</summary>
public sealed class SitePaths
{
    public string Root { get; }
    public string Home { get; }
    public string Sites { get; }
    public string Manifest { get; }
    public string Unlisted { get; }

    public SitePaths(IOptions<F12Options> options)
    {
        var o = options.Value;
        Root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(o.Root));
        Home = Path.Combine(Root, "home");
        Sites = string.IsNullOrWhiteSpace(o.SitesRoot)
            ? Path.Combine(Root, "sites")
            : Path.TrimEndingDirectorySeparator(Path.GetFullPath(o.SitesRoot));
        Manifest = Path.Combine(Root, "projects.json");
        Unlisted = string.IsNullOrWhiteSpace(o.UnlistedRoot)
            ? Path.Combine(Root, "unlisted")
            : Path.TrimEndingDirectorySeparator(Path.GetFullPath(o.UnlistedRoot));
    }

    public string Site(string slug) => Path.Combine(Sites, slug);
}
