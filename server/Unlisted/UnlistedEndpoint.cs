using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.Options;

namespace F12.Unlisted;

/// <summary>
/// /unlisted (invite « Identifiant de page ») et /unlisted/&lt;id&gt;/… (fichiers de
/// &lt;UnlistedRoot&gt;/&lt;id&gt;/). Le nom du dossier EST le mot de passe : ajouter une page = déposer
/// un dossier, sans redémarrage.
///
/// Toute tentative avec un identifiant inconnu (formulaire OU URL directe) compte comme un
/// échec pour l'empreinte du client. Au-delà de FreeFailures échecs, verrou de BaseLock, doublé
/// à chaque nouvel échec jusqu'à MaxLock. Pendant un verrou, plus rien n'est évalué : même un
/// identifiant valide renvoie 404.
///
/// Repris tel quel de l'ancien serveur f12-unlisted : mêmes réponses, mêmes en-têtes.
/// </summary>
public sealed class UnlistedEndpoint(UnlistedPages pages, Guard guard, IOptions<F12Options> options)
{
    public const string BasePath = "/unlisted";

    /// <summary>Le seul corps attendu est un identifiant.</summary>
    const long MaxPromptBody = 4 * 1024;

    static readonly FileExtensionContentTypeProvider Types = new();

    LockOptions Lock => options.Value.Lock;

    public async Task Handle(HttpContext ctx)
    {
        var res = ctx.Response;
        res.Headers.CacheControl = "private, no-store";
        res.Headers["X-Robots-Tag"] = "noindex, nofollow, noarchive";
        res.Headers["Referrer-Policy"] = "no-referrer";
        res.Headers["X-Content-Type-Options"] = "nosniff";
        res.Headers["X-Frame-Options"] = "DENY";

        var path = ctx.Request.Path.Value ?? "/";
        var method = ctx.Request.Method;
        var read = HttpMethods.IsGet(method) || HttpMethods.IsHead(method);

        if (!path.StartsWith(BasePath, StringComparison.Ordinal)) { await NotFound(ctx); return; }
        var rest = path[BasePath.Length..];

        // ── Invite ────────────────────────────────────────────────────────────
        if (rest is "" or "/")
        {
            if (read) { await Prompt(ctx); return; }
            if (HttpMethods.IsPost(method)) { await Submit(ctx); return; }
            res.StatusCode = StatusCodes.Status405MethodNotAllowed;
            return;
        }
        if (rest[0] != '/' || !read) { await NotFound(ctx); return; }

        // ── Page : /unlisted/<id>[/<chemin>] ─────────────────────────────────
        var slash = rest.IndexOf('/', 1);
        var id = slash < 0 ? rest[1..] : rest[1..slash];
        var client = Client.From(ctx, Lock);

        if (guard.IsLocked(client)) { await Penalty(); await NotFound(ctx); return; }

        var page = pages.Find(id);
        if (page is null)
        {
            guard.Fail(client, "url");
            await Penalty();
            await NotFound(ctx);
            return;
        }
        guard.Success(client);

        // Sans slash final, les URL relatives de la page (vendor/…) partiraient de /unlisted/.
        if (slash < 0) { res.Redirect($"{BasePath}/{page}/"); return; }

        var file = pages.Resolve(page, rest[(slash + 1)..]);
        if (file is null) { await NotFound(ctx); return; }

        if (!Types.TryGetContentType(file, out var contentType)) contentType = "application/octet-stream";
        // Range obligatoire pour les vidéos : sans réponse 206, impossible de se déplacer dans la
        // vidéo (Chrome repart du début, Safari refuse de la lire).
        await Results.File(file, contentType, enableRangeProcessing: true).ExecuteAsync(ctx);
    }

    async Task Submit(HttpContext ctx)
    {
        // Le reste du serveur accepte des corps plus gros (F12:MaxRequestBodySize) : pas l'invite.
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
            limit.MaxRequestBodySize = Math.Min(limit.MaxRequestBodySize ?? MaxPromptBody, MaxPromptBody);

        var client = Client.From(ctx, Lock);
        var id = "";
        if (ctx.Request.HasFormContentType)
        {
            var form = await ctx.Request.ReadFormAsync();
            id = form["id"].ToString().Trim().Trim('/');
        }

        if (id.Length > 0 && !guard.IsLocked(client))
        {
            var page = pages.Find(id);
            if (page is not null)
            {
                guard.Success(client);
                SeeOther(ctx, $"{BasePath}/{page}/");
                return;
            }
            guard.Fail(client, "form");
        }

        // Échec, verrou ou champ vide : même réponse, on revient à l'invite vide.
        if (id.Length > 0) await Penalty();
        SeeOther(ctx, $"{BasePath}/");
    }

    static void SeeOther(HttpContext ctx, string location)
    {
        ctx.Response.StatusCode = StatusCodes.Status303SeeOther;
        ctx.Response.Headers.Location = location;
    }

    Task Penalty()
    {
        var min = (int)Lock.PenaltyMin.TotalMilliseconds;
        var max = (int)Lock.PenaltyMax.TotalMilliseconds;
        var ms = max > min ? Random.Shared.Next(min, max) : min;
        return ms > 0 ? Task.Delay(ms) : Task.CompletedTask;
    }

    static Task NotFound(HttpContext ctx)
    {
        ctx.Response.StatusCode = StatusCodes.Status404NotFound;
        ctx.Response.ContentType = "text/plain; charset=utf-8";
        return ctx.Response.WriteAsync("404");
    }

    static Task Prompt(HttpContext ctx)
    {
        ctx.Response.ContentType = "text/html; charset=utf-8";
        ctx.Response.Headers.ContentSecurityPolicy =
            "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
        if (HttpMethods.IsHead(ctx.Request.Method)) return Task.CompletedTask;
        return ctx.Response.WriteAsync($$"""
            <!doctype html>
            <html lang="fr">
            <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1">
            <meta name="robots" content="noindex,nofollow">
            <title>Unlisted</title>
            <style>
              :root { color-scheme: light dark; --bg:#eceef1; --card:#fff; --fg:#1d1d1f; --muted:#6b6f76; --line:#d5d8dd; }
              @media (prefers-color-scheme: dark) { :root { --bg:#17181b; --card:#222428; --fg:#f2f2f2; --muted:#9a9ea5; --line:#3a3d43; } }
              * { box-sizing: border-box; }
              body { margin:0; min-height:100vh; display:grid; place-items:center; padding:16px; background:var(--bg); color:var(--fg);
                     font:15px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
              form { width:100%; max-width:380px; display:grid; gap:10px; padding:20px; background:var(--card);
                     border:1px solid var(--line); border-radius:12px; }
              label { font-size:13px; color:var(--muted); }
              input { width:100%; padding:10px 12px; font:15px ui-monospace, Consolas, monospace; color:inherit;
                      background:transparent; border:1px solid var(--line); border-radius:8px; }
              button { padding:10px; font:inherit; color:var(--card); background:var(--fg); border:0; border-radius:8px; cursor:pointer; }
            </style>
            </head>
            <body>
            <form method="post" action="{{BasePath}}/" autocomplete="off">
              <label for="id">Identifiant de page</label>
              <input id="id" name="id" required autofocus spellcheck="false" autocapitalize="off" autocomplete="off">
              <button>Ouvrir</button>
            </form>
            </body>
            </html>
            """);
    }
}
