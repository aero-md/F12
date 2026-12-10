using System.Net;
using System.Text.Json;
using F12;
using Microsoft.Extensions.Options;

namespace F12.Tests;

public sealed class ManifestTests
{
    [Fact]
    public async Task Manifest_is_reloaded_when_the_file_changes()
    {
        using var site = new TestSite();
        using var factory = new F12Factory(site);
        var http = factory.Client();

        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync("/fresh/")).StatusCode);

        site.Write("sites/fresh/index.html", "FRESH");
        site.Write("projects.json", """
            { "projects": [
              { "slug": "fresh", "title": "Fresh", "description": { "fr": "f", "en": "f" }, "date": "2026-12-07", "spa": false }
            ] }
            """);
        Touch(site);

        Assert.Equal("FRESH", await (await http.GetAsync("/fresh/")).Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync("/win7/")).StatusCode);
        Assert.Equal(["fresh"], await Slugs(http));

        // Fichier cassé (déploiement à moitié écrit) : on garde la dernière version valide.
        site.Write("projects.json", "{ \"projects\": [ ");
        Touch(site, minutes: 2);
        Assert.Equal(["fresh"], await Slugs(http));
        Assert.Equal(HttpStatusCode.OK, (await http.GetAsync("/fresh/")).StatusCode);
    }

    [Fact]
    public async Task Unlisted_project_is_served_but_absent_from_the_list()
    {
        using var site = new TestSite();
        using var factory = new F12Factory(site);
        var http = factory.Client();
        site.Write("sites/quiet/index.html", "QUIET");
        site.Write("projects.json", """
            { "projects": [
              { "slug": "win7", "title": "Win7", "date": "2026-03-04" },
              { "slug": "quiet", "title": "Quiet", "date": "2026-12-10", "listed": false }
            ] }
            """);
        Touch(site);

        Assert.Equal(["win7"], await Slugs(http));
        Assert.Equal("QUIET", await (await http.GetAsync("/quiet/")).Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Missing_manifest_means_no_project()
    {
        using var site = new TestSite(withManifest: false);
        using var factory = new F12Factory(site);
        var http = factory.Client();

        Assert.Empty(await Slugs(http));
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync("/win7/")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await http.GetAsync("/")).StatusCode);
    }

    [Fact]
    public void Unlisted_root_defaults_to_root_slash_unlisted()
    {
        var paths = new SitePaths(Options.Create(new F12Options { Root = Path.Combine(Path.GetTempPath(), "f12-root") + Path.DirectorySeparatorChar }));
        Assert.Equal(Path.Combine(Path.GetTempPath(), "f12-root", "unlisted"), paths.Unlisted);
        Assert.Equal(Path.Combine(Path.GetTempPath(), "f12-root", "home"), paths.Home);
        Assert.Equal(Path.Combine(Path.GetTempPath(), "f12-root", "projects.json"), paths.Manifest);
    }

    // Les tests écrivent plus vite que la résolution d'horodatage : on avance la date à la main.
    static void Touch(TestSite site, int minutes = 1) =>
        File.SetLastWriteTimeUtc(Path.Combine(site.Root, "projects.json"), DateTime.UtcNow.AddMinutes(minutes));

    static async Task<string[]> Slugs(HttpClient http)
    {
        using var doc = JsonDocument.Parse(await http.GetStringAsync("/api/projects"));
        return [.. doc.RootElement.EnumerateArray().Select(p => p.GetProperty("slug").GetString()!)];
    }
}
