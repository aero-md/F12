using System.Net.Http.Headers;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace F12.Tests;

/// <summary>Arborescence /srv/f12 jetable dans %TEMP%, avec une racine unlisted séparée (comme en local).</summary>
public sealed class TestSite : IDisposable
{
    public const string PageId = "0123456789abcdef-page";

    public const string Manifest = """
        {
          "projects": [
            { "slug": "win7", "title": "Win7", "description": { "fr": "Bureau", "en": "Desktop" },
              "date": "2026-03-04", "spa": true,
              "build": { "cwd": "projects/win7", "command": "bun run build", "output": "projects/win7/build" } },
            { "slug": "penguinjump", "title": "Banquise", "description": { "fr": "Pingouin, ×1,5 par saut", "en": "Penguin" },
              "date": "2026-12-06", "spa": false,
              "build": { "output": "projects/penguinjump", "include": ["index.html"] } },
            { "slug": "Bad_Slug", "title": "Invalide", "date": "2026-01-01" },
            { "slug": "assets", "title": "Réservé", "date": "2026-01-01" },
            { "slug": "api", "title": "Réservé", "date": "2026-01-01" },
            { "slug": "win7", "title": "Doublon", "date": "2026-01-01" }
          ]
        }
        """;

    public string Root { get; }
    public string Unlisted { get; }

    public TestSite(bool withManifest = true)
    {
        Root = Path.Combine(Path.GetTempPath(), "f12-tests-" + Guid.NewGuid().ToString("N"));
        Unlisted = Path.Combine(Root, "unlisted-src");

        Write("home/index.html", "HOME");
        Write("home/favicon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
        Write("home/robots.txt", "User-agent: *");
        Write("home/assets/home.css", "body{}");
        Write("home/.env", "SECRET");

        Write("sites/win7/index.html", "WIN7");
        Write("sites/win7/favicon.svg", "<svg/>");
        Write("sites/win7/_app/immutable/entry.abc.js", "export{}");
        Write("sites/win7/_app/version.json", "{}");

        Write("sites/penguinjump/index.html", "PENGUIN");
        Write("sites/penguinjump/js/game.js", "0123456789");
        Write("sites/penguinjump/levels/index.html", "LEVELS");
        Write("sites/penguinjump/.git/config", "SECRET");

        Write("sites/ghost/index.html", "GHOST"); // sur le disque mais pas dans le manifeste
        Write("sites/assets/index.html", "RESERVED");
        Write("secret.txt", "SECRET");
        if (withManifest) Write("projects.json", Manifest);

        Write($"unlisted-src/{PageId}/index.html", "PAGE");
        Write($"unlisted-src/{PageId}/clip.mp4", "0123456789");
        Write($"unlisted-src/{PageId}/.secret", "SECRET");
        Write("unlisted-src/short/index.html", "SHORT"); // nom trop court : jamais servi
    }

    public void Write(string relative, string content)
    {
        var path = Path.Combine(Root, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content);
    }

    public void Dispose()
    {
        try { Directory.Delete(Root, recursive: true); } catch (IOException) { }
    }
}

/// <summary>Serveur en mémoire sur un <see cref="TestSite"/>, sans pénalité de latence.</summary>
public sealed class F12Factory(TestSite site, TimeProvider? clock = null) : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("F12:Root", site.Root);
        builder.UseSetting("F12:UnlistedRoot", site.Unlisted);
        builder.UseSetting("F12:Lock:PenaltyMin", "00:00:00");
        builder.UseSetting("F12:Lock:PenaltyMax", "00:00:00");
        if (clock is not null)
            builder.ConfigureServices(s => s.AddSingleton(clock));
    }

    public HttpClient Client() => CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
}

public sealed class FakeClock : TimeProvider
{
    public DateTimeOffset Now { get; set; } = new(2026, 12, 6, 12, 0, 0, TimeSpan.Zero);
    public override DateTimeOffset GetUtcNow() => Now;
    public void Advance(TimeSpan by) => Now += by;
}

/// <summary>Un site + un serveur partagés par toutes les méthodes d'une classe de tests (lecture seule).</summary>
public sealed class SiteFixture : IDisposable
{
    public TestSite Site { get; } = new();
    public F12Factory Factory { get; }
    public SiteFixture() => Factory = new F12Factory(Site);

    public void Dispose()
    {
        Factory.Dispose();
        Site.Dispose();
    }
}

public static class HttpExtensions
{
    public static string? Header(this HttpResponseMessage r, string name) =>
        r.Headers.TryGetValues(name, out var v) || r.Content.Headers.TryGetValues(name, out v) ? string.Join(", ", v) : null;

    public static Task<string> Body(this HttpResponseMessage r) => r.Content.ReadAsStringAsync();

    public static string? MediaType(this HttpResponseMessage r) => r.Content.Headers.ContentType?.MediaType;

    public static HttpRequestMessage With(this HttpRequestMessage m, string name, string value)
    {
        m.Headers.TryAddWithoutValidation(name, value);
        return m;
    }

    public static HttpRequestMessage Range(this HttpRequestMessage m, long from, long to)
    {
        m.Headers.Range = new RangeHeaderValue(from, to);
        return m;
    }
}
