using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Net.Http.Headers;

namespace F12.Sites;

public static class SafePath
{
    /// <summary>
    /// Chemin physique d'un fichier sous <paramref name="root"/>, ou null : inexistant, segment
    /// vide ou caché (« . » en tête, donc « .. » aussi), antislash, ou sortie du dossier.
    /// Un chemin vide ou finissant par « / » désigne l'index.html du dossier.
    /// Même logique que l'ancien Pages.Resolve de f12-unlisted.
    /// </summary>
    public static string? Resolve(string root, string relative)
    {
        if (relative.Length == 0 || relative.EndsWith('/')) relative += "index.html";
        foreach (var seg in relative.Split('/'))
            if (seg.Length == 0 || seg[0] == '.' || seg.Contains('\\') || seg.Contains('\0')) return null;

        root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root)) + Path.DirectorySeparatorChar;
        var full = Path.GetFullPath(Path.Combine(root, relative));
        if (!full.StartsWith(root, StringComparison.Ordinal)) return null;
        return File.Exists(full) ? full : null;
    }
}

/// <summary>Envoi d'un fichier de l'accueil ou d'un projet public.</summary>
public static class FileSender
{
    public const string Immutable = "public, max-age=31536000, immutable";
    public const string Revalidate = "no-cache";

    static readonly FileExtensionContentTypeProvider Types = CreateTypes();

    static FileExtensionContentTypeProvider CreateTypes()
    {
        var t = new FileExtensionContentTypeProvider();
        t.Mappings[".mjs"] = "text/javascript";
        t.Mappings[".webmanifest"] = "application/manifest+json";
        return t;
    }

    /// <summary>Type MIME, avec charset=utf-8 pour les types texte (comme le faisait Caddy).</summary>
    public static string ContentType(string file)
    {
        if (!Types.TryGetContentType(file, out var type)) return "application/octet-stream";
        var text = type.StartsWith("text/", StringComparison.Ordinal)
                   || type is "application/json" or "application/manifest+json" or "application/javascript";
        return text ? type + "; charset=utf-8" : type;
    }

    /// <summary>
    /// 200/206/304 avec ETag et Last-Modified. <paramref name="immutable"/> : cache d'un an
    /// (fichiers à hash de SvelteKit), sinon revalidation à chaque usage.
    /// </summary>
    public static Task Send(HttpContext ctx, string file, bool immutable)
    {
        var info = new FileInfo(file);
        // À la seconde près, comme les en-têtes HTTP : sinon If-Modified-Since ne matche jamais.
        var lastModified = DateTimeOffset.FromUnixTimeSeconds(new DateTimeOffset(info.LastWriteTimeUtc).ToUnixTimeSeconds());
        var etag = new EntityTagHeaderValue($"\"{info.Length:x}-{lastModified.ToUnixTimeSeconds():x}\"");

        ctx.Response.Headers.CacheControl = immutable ? Immutable : Revalidate;
        return TypedResults.PhysicalFile(file, ContentType(file), lastModified: lastModified, entityTag: etag,
            enableRangeProcessing: true).ExecuteAsync(ctx);
    }
}
