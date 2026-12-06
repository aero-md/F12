using System.Net;
using System.Text.Json;

namespace F12.Tests;

public sealed class RoutingTests(SiteFixture fx) : IClassFixture<SiteFixture>
{
    readonly HttpClient _http = fx.Factory.Client();

    Task<HttpResponseMessage> Get(string url) => _http.GetAsync(url);

    // ── Accueil ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task Root_serves_home_index()
    {
        var r = await Get("/");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("HOME", await r.Body());
        Assert.Equal("text/html; charset=utf-8", r.Header("Content-Type"));
        Assert.True(r.Headers.CacheControl?.NoCache);
        Assert.NotNull(r.Headers.ETag);
        Assert.NotNull(r.Content.Headers.LastModified);
        Assert.Equal("nosniff", r.Header("X-Content-Type-Options"));
        Assert.Null(r.Header("Content-Security-Policy"));
        Assert.Null(r.Header("Server"));
    }

    [Theory]
    [InlineData("/favicon.svg", "image/svg+xml")]
    [InlineData("/robots.txt", "text/plain")]
    [InlineData("/assets/home.css", "text/css")]
    public async Task Home_root_files_are_served(string url, string type)
    {
        var r = await Get(url);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(type, r.MediaType());
        Assert.True(r.Headers.CacheControl?.NoCache);
    }

    [Theory]
    [InlineData("/missing.txt")]
    [InlineData("/.env")]
    [InlineData("/assets")]
    [InlineData("/assets/")]
    [InlineData("/assets/missing.css")]
    public async Task Unknown_home_files_are_404(string url)
    {
        var r = await Get(url);
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        Assert.Equal("404", await r.Body());
    }

    // ── Projets ─────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("/win7", "/win7/")]
    [InlineData("/penguinjump", "/penguinjump/")]
    [InlineData("/penguinjump?x=1&y=2", "/penguinjump/?x=1&y=2")]
    public async Task Slug_without_slash_redirects_301(string url, string location)
    {
        var r = await Get(url);
        Assert.Equal(HttpStatusCode.MovedPermanently, r.StatusCode);
        Assert.Equal(location, r.Headers.Location?.OriginalString);
    }

    [Theory]
    [InlineData("/win7/", "WIN7")]
    [InlineData("/win7/index.html", "WIN7")]
    [InlineData("/penguinjump/", "PENGUIN")]
    [InlineData("/penguinjump/levels/", "LEVELS")]
    [InlineData("/penguinjump/js/game.js", "0123456789")]
    public async Task Project_files_are_served(string url, string body)
    {
        var r = await Get(url);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(body, await r.Body());
        Assert.Equal("nosniff", r.Header("X-Content-Type-Options"));
    }

    [Fact]
    public async Task Javascript_has_a_javascript_type()
    {
        var r = await Get("/penguinjump/js/game.js");
        Assert.Equal("text/javascript", r.MediaType());
    }

    [Fact]
    public async Task Project_directory_without_slash_redirects()
    {
        var r = await Get("/penguinjump/levels?a=b");
        Assert.Equal(HttpStatusCode.MovedPermanently, r.StatusCode);
        Assert.Equal("/penguinjump/levels/?a=b", r.Headers.Location?.OriginalString);
    }

    [Theory]
    [InlineData("/win7/some/deep/route")]
    [InlineData("/win7/missing.js")]
    [InlineData("/win7/_app/immutable/missing.js")]
    public async Task Spa_falls_back_to_index_without_immutable_cache(string url)
    {
        var r = await Get(url);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("WIN7", await r.Body());
        Assert.True(r.Headers.CacheControl?.NoCache);
        Assert.False(r.Headers.CacheControl?.Public);
    }

    [Theory]
    [InlineData("/penguinjump/missing")]
    [InlineData("/penguinjump/js/missing.js")]
    public async Task Non_spa_unknown_path_is_404(string url)
    {
        var r = await Get(url);
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
    }

    [Fact]
    public async Task Immutable_assets_are_cached_for_a_year()
    {
        var r = await Get("/win7/_app/immutable/entry.abc.js");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("public, max-age=31536000, immutable", r.Header("Cache-Control"));

        var other = await Get("/win7/_app/version.json");
        Assert.True(other.Headers.CacheControl?.NoCache);
    }

    [Theory]
    [InlineData("/nope")]
    [InlineData("/nope/")]
    [InlineData("/nope/x.js")]
    [InlineData("/ghost/")]        // dossier présent dans sites/ mais absent du manifeste
    [InlineData("/Win7/")]         // sensible à la casse
    [InlineData("/Bad_Slug/")]     // slug invalide dans le manifeste
    public async Task Unknown_slug_is_404(string url)
    {
        var r = await Get(url);
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
    }

    [Fact]
    public async Task Reserved_slug_in_manifest_is_never_a_project()
    {
        // sites/assets/index.html existe, mais /assets/ reste l'espace de l'accueil.
        var r = await Get("/assets/");
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
    }

    [Fact]
    public async Task Static_methods_other_than_get_and_head_are_405()
    {
        var r = await _http.PostAsync("/win7/", new StringContent("x"));
        Assert.Equal(HttpStatusCode.MethodNotAllowed, r.StatusCode);
        Assert.Equal("GET, HEAD", r.Header("Allow"));

        var head = await _http.SendAsync(new HttpRequestMessage(HttpMethod.Head, "/win7/"));
        Assert.Equal(HttpStatusCode.OK, head.StatusCode);
    }

    // ── Cache et Range ──────────────────────────────────────────────────────

    [Fact]
    public async Task Etag_and_last_modified_give_304()
    {
        var first = await Get("/penguinjump/js/game.js");
        var etag = first.Headers.ETag!;

        var byEtag = new HttpRequestMessage(HttpMethod.Get, "/penguinjump/js/game.js");
        byEtag.Headers.IfNoneMatch.Add(etag);
        var r1 = await _http.SendAsync(byEtag);
        Assert.Equal(HttpStatusCode.NotModified, r1.StatusCode);
        Assert.True(r1.Headers.CacheControl?.NoCache);

        var byDate = new HttpRequestMessage(HttpMethod.Get, "/penguinjump/js/game.js");
        byDate.Headers.IfModifiedSince = first.Content.Headers.LastModified;
        var r2 = await _http.SendAsync(byDate);
        Assert.Equal(HttpStatusCode.NotModified, r2.StatusCode);

        var stale = new HttpRequestMessage(HttpMethod.Get, "/penguinjump/js/game.js");
        stale.Headers.IfNoneMatch.Add(new System.Net.Http.Headers.EntityTagHeaderValue("\"autre\""));
        Assert.Equal(HttpStatusCode.OK, (await _http.SendAsync(stale)).StatusCode);
    }

    [Fact]
    public async Task Range_is_supported()
    {
        var r = await _http.SendAsync(new HttpRequestMessage(HttpMethod.Get, "/penguinjump/js/game.js").Range(2, 5));
        Assert.Equal(HttpStatusCode.PartialContent, r.StatusCode);
        Assert.Equal("2345", await r.Body());
    }

    // ── API ─────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Api_projects_has_the_contract_format()
    {
        var r = await Get("/api/projects");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("application/json", r.MediaType());

        const string expected = """
            [{"slug":"win7","title":"Win7","description":{"fr":"Bureau","en":"Desktop"},"date":"2026-03-04","url":"/win7/"},
             {"slug":"penguinjump","title":"Banquise","description":{"fr":"Pingouin, ×1,5 par saut","en":"Penguin"},"date":"2026-12-06","url":"/penguinjump/"}]
            """;
        Assert.Equal(Normalize(expected), Normalize(await r.Body()));
        Assert.DoesNotContain("spa", await r.Body());
        Assert.DoesNotContain("build", await r.Body());
    }

    static string Normalize(string json) => JsonSerializer.Serialize(JsonDocument.Parse(json).RootElement);

    [Theory]
    [InlineData("/api")]
    [InlineData("/api/")]
    [InlineData("/api/nope")]
    [InlineData("/api/win7")]
    [InlineData("/api/win7/scores")]
    [InlineData("/api/projects/win7")]
    public async Task Unknown_api_is_json_404(string url)
    {
        var r = await Get(url);
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        Assert.Contains("json", r.MediaType());
        using var doc = JsonDocument.Parse(await r.Body());
        Assert.Equal(404, doc.RootElement.GetProperty("status").GetInt32());
    }

    [Fact]
    public async Task Api_is_case_sensitive_like_the_rest()
    {
        var r = await Get("/API/projects");
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        Assert.Equal("text/plain", r.MediaType());
    }
}
