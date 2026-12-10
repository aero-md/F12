using System.Text.Json;
using System.Text.RegularExpressions;

namespace F12.Sites;

/// <summary>Projet public, tel que le serveur le connaît (les champs build du manifeste sont ignorés).</summary>
public sealed record Project(string Slug, string Title, IReadOnlyDictionary<string, string> Description, string Date, bool Spa, bool Listed = true);

/// <summary>
/// Lit projects.json et le relit dès que le fichier change (date ou taille) : un déploiement de
/// contenu n'exige pas de redémarrage. Coût : un stat par requête de projet.
/// Un manifeste illisible laisse en place la dernière version valide.
/// </summary>
public sealed partial class ProjectCatalog(SitePaths paths, ILogger<ProjectCatalog> log)
{
    /// <summary>Premier segment d'URL qui n'est jamais un projet.</summary>
    public static readonly IReadOnlySet<string> Reserved = new HashSet<string>(StringComparer.Ordinal) { "api", "unlisted", "assets", "projects" };

    [GeneratedRegex("^[a-z0-9][a-z0-9-]{0,31}$")]
    public static partial Regex SlugPattern();

    static readonly JsonSerializerOptions Json = new()
    {
        PropertyNameCaseInsensitive = true,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
    };

    sealed record Snapshot((DateTime, long) Stamp, IReadOnlyList<Project> Projects, IReadOnlyDictionary<string, Project> BySlug);

    static readonly Snapshot Empty = new((DateTime.MinValue, -1), [], new Dictionary<string, Project>());

    readonly Lock _reload = new();
    volatile Snapshot? _current;

    /// <summary>Projets valides, dans l'ordre du manifeste.</summary>
    public IReadOnlyList<Project> Projects => Current().Projects;

    public Project? Find(string slug) => Current().BySlug.GetValueOrDefault(slug);

    Snapshot Current()
    {
        var stamp = Stamp();
        var snap = _current;
        if (snap is not null && snap.Stamp == stamp) return snap;

        lock (_reload)
        {
            snap = _current;
            if (snap is not null && snap.Stamp == stamp) return snap;
            _current = Load(stamp, snap);
            return _current;
        }
    }

    (DateTime, long) Stamp()
    {
        var fi = new FileInfo(paths.Manifest);
        return fi.Exists ? (fi.LastWriteTimeUtc, fi.Length) : (DateTime.MinValue, -1);
    }

    Snapshot Load((DateTime, long) stamp, Snapshot? previous)
    {
        if (stamp.Item2 < 0)
        {
            log.LogWarning("Manifeste introuvable : {Path} — aucun projet servi", paths.Manifest);
            return Empty with { Stamp = stamp };
        }

        ManifestDto? dto;
        try
        {
            using var stream = File.OpenRead(paths.Manifest);
            dto = JsonSerializer.Deserialize<ManifestDto>(stream, Json);
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
        {
            log.LogError("Manifeste illisible ({Error}) : on garde la version précédente", e.Message);
            return (previous ?? Empty) with { Stamp = stamp };
        }

        var list = new List<Project>();
        var bySlug = new Dictionary<string, Project>(StringComparer.Ordinal);
        foreach (var p in dto?.Projects ?? [])
        {
            var slug = p.Slug ?? "";
            if (!SlugPattern().IsMatch(slug) || Reserved.Contains(slug) || bySlug.ContainsKey(slug))
            {
                log.LogWarning("Projet ignoré : slug « {Slug} » invalide, réservé ou en double", slug);
                continue;
            }
            var project = new Project(slug, p.Title ?? slug, p.Description ?? new Dictionary<string, string>(), p.Date ?? "", p.Spa, p.Listed);
            if (!Directory.Exists(paths.Site(slug)))
                log.LogWarning("Projet {Slug} : dossier {Dir} absent, ses pages répondront 404", slug, paths.Site(slug));
            list.Add(project);
            bySlug[slug] = project;
        }

        log.LogInformation("Manifeste chargé : {Count} projet(s) [{Slugs}]", list.Count, string.Join(' ', bySlug.Keys));
        return new Snapshot(stamp, list, bySlug);
    }

    sealed class ManifestDto
    {
        public List<ProjectDto>? Projects { get; set; }
    }

    sealed class ProjectDto
    {
        public string? Slug { get; set; }
        public string? Title { get; set; }
        public Dictionary<string, string>? Description { get; set; }
        public string? Date { get; set; }
        public bool Spa { get; set; }
        public bool Listed { get; set; } = true;
    }
}
