using F12.Unlisted;

namespace F12.Sites;

/// <summary>
/// Aiguillage de tout le domaine (voir CONTRACT.md) :
/// <code>
/// /unlisted…                 → UnlistedEndpoint (inchangé)
/// /api, /api/…               → contrôleurs ASP.NET (sinon 404 JSON)
/// /                          → home/index.html
/// /assets/…                  → home/assets/…
/// /&lt;fichier.ext&gt;             → home/&lt;fichier.ext&gt; (favicon.svg, robots.txt…)
/// /&lt;slug&gt;                    → 301 /&lt;slug&gt;/
/// /&lt;slug&gt;/…                  → sites/&lt;slug&gt;/… (fallback index.html si spa)
/// tout le reste              → 404
/// </code>
/// Les comparaisons de chemin sont sensibles à la casse, comme l'ancien Caddy.
/// </summary>
public sealed class SiteRouter(SitePaths paths, ProjectCatalog catalog, UnlistedEndpoint unlisted)
{
    const string ImmutablePrefix = "_app/immutable/";

    public Task Invoke(HttpContext ctx, RequestDelegate next)
    {
        var path = ctx.Request.Path.Value ?? "/";

        // Comme l'ancien `handle /unlisted*` de Caddy : /unlistedX arrive aussi là (et y fait 404).
        if (path.StartsWith(UnlistedEndpoint.BasePath, StringComparison.Ordinal))
            return unlisted.Handle(ctx);

        var res = ctx.Response;
        res.Headers.XContentTypeOptions = "nosniff";

        if (path == "/api" || path.StartsWith("/api/", StringComparison.Ordinal))
        {
            res.Headers.CacheControl = FileSender.Revalidate;
            return next(ctx);
        }

        var method = ctx.Request.Method;
        if (!HttpMethods.IsGet(method) && !HttpMethods.IsHead(method))
        {
            res.StatusCode = StatusCodes.Status405MethodNotAllowed;
            res.Headers.Allow = "GET, HEAD";
            return Task.CompletedTask;
        }

        if (path == "/") return Serve(ctx, paths.Home, "");

        var rest = path[1..];
        var slash = rest.IndexOf('/');
        var first = slash < 0 ? rest : rest[..slash];

        // Accueil : /assets/… et les fichiers racine. Un slug n'a jamais de point : pas de conflit.
        if (first == "assets") return slash < 0 ? NotFound(ctx) : Serve(ctx, paths.Home, rest);
        if (slash < 0 && first.Contains('.')) return Serve(ctx, paths.Home, first);

        if (!ProjectCatalog.SlugPattern().IsMatch(first) || catalog.Find(first) is not { } project)
            return NotFound(ctx);

        if (slash < 0) return Redirect(ctx, path + "/");
        return ServeSite(ctx, project, rest[(slash + 1)..]);
    }

    Task ServeSite(HttpContext ctx, Project project, string relative)
    {
        var root = paths.Site(project.Slug);
        if (SafePath.Resolve(root, relative) is { } file)
            return FileSender.Send(ctx, file, immutable: relative.StartsWith(ImmutablePrefix, StringComparison.Ordinal));

        // /<slug>/dossier → /<slug>/dossier/ : sinon ses URL relatives partiraient du parent.
        if (relative.Length > 0 && !relative.EndsWith('/') && SafePath.Resolve(root, relative + "/") is not null)
            return Redirect(ctx, ctx.Request.Path.Value + "/");

        if (project.Spa && SafePath.Resolve(root, "index.html") is { } index)
            return FileSender.Send(ctx, index, immutable: false);

        return NotFound(ctx);
    }

    static Task Serve(HttpContext ctx, string root, string relative) =>
        SafePath.Resolve(root, relative) is { } file ? FileSender.Send(ctx, file, immutable: false) : NotFound(ctx);

    static Task Redirect(HttpContext ctx, string path)
    {
        ctx.Response.StatusCode = StatusCodes.Status301MovedPermanently;
        ctx.Response.Headers.Location = new PathString(path).ToUriComponent() + ctx.Request.QueryString.Value;
        return Task.CompletedTask;
    }

    public static Task NotFound(HttpContext ctx)
    {
        ctx.Response.StatusCode = StatusCodes.Status404NotFound;
        ctx.Response.ContentType = "text/plain; charset=utf-8";
        return ctx.Response.WriteAsync("404");
    }
}
