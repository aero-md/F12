using System.Net;
using F12.Unlisted;
using Microsoft.Extensions.DependencyInjection;

namespace F12.Tests;

/// <summary>Un serveur neuf par test : le verrou est un état en mémoire.</summary>
public sealed class UnlistedTests : IDisposable
{
    const string Id = TestSite.PageId;
    const string Ip = "203.0.113.10";
    const string Ua = "Mozilla/5.0 (test)";

    readonly TestSite _site = new();
    readonly FakeClock _clock = new();
    readonly F12Factory _factory;
    readonly HttpClient _http;

    public UnlistedTests()
    {
        _factory = new F12Factory(_site, _clock);
        _http = _factory.Client();
    }

    public void Dispose()
    {
        _factory.Dispose();
        _site.Dispose();
    }

    Task<HttpResponseMessage> Visit(string url, string ip = Ip, string ua = Ua) =>
        _http.SendAsync(new HttpRequestMessage(HttpMethod.Get, url).With("CF-Connecting-IP", ip).With("User-Agent", ua));

    Task<HttpResponseMessage> Submit(string id, string ip = Ip, string ua = Ua) =>
        _http.SendAsync(new HttpRequestMessage(HttpMethod.Post, "/unlisted/")
        {
            Content = new FormUrlEncodedContent([new("id", id)]),
        }.With("CF-Connecting-IP", ip).With("User-Agent", ua));

    async Task Fail(int times, string ip = Ip, string ua = Ua)
    {
        for (var i = 0; i < times; i++)
            Assert.Equal(HttpStatusCode.NotFound, (await Visit($"/unlisted/wrong-identifier-{i:D4}/", ip, ua)).StatusCode);
    }

    static void AssertUnlistedHeaders(HttpResponseMessage r)
    {
        Assert.True(r.Headers.CacheControl?.Private);
        Assert.True(r.Headers.CacheControl?.NoStore);
        Assert.Equal("noindex, nofollow, noarchive", r.Header("X-Robots-Tag"));
        Assert.Equal("no-referrer", r.Header("Referrer-Policy"));
        Assert.Equal("nosniff", r.Header("X-Content-Type-Options"));
        Assert.Equal("DENY", r.Header("X-Frame-Options"));
    }

    // ── Invite ──────────────────────────────────────────────────────────────

    [Fact]
    public async Task Prompt_is_unchanged()
    {
        foreach (var url in new[] { "/unlisted", "/unlisted/" })
        {
            var r = await Visit(url);
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            Assert.Equal("text/html; charset=utf-8", r.Header("Content-Type"));
            Assert.Contains("Identifiant de page", await r.Body());
            Assert.Contains("action=\"/unlisted/\"", await r.Body());
            Assert.StartsWith("default-src 'none'", r.Header("Content-Security-Policy"));
            AssertUnlistedHeaders(r);
        }

        var put = await _http.PutAsync("/unlisted/", new StringContent(""));
        Assert.Equal(HttpStatusCode.MethodNotAllowed, put.StatusCode);
    }

    [Fact]
    public async Task Unlisted_prefix_without_slash_is_404_and_not_a_failure()
    {
        for (var i = 0; i < 5; i++)
        {
            var r = await Visit("/unlistedfoo");
            Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
            AssertUnlistedHeaders(r);
        }
        Assert.Equal(HttpStatusCode.OK, (await Visit($"/unlisted/{Id}/")).StatusCode);
    }

    // ── Succès / échec ──────────────────────────────────────────────────────

    [Fact]
    public async Task Valid_id_serves_the_page()
    {
        var r = await Visit($"/unlisted/{Id}/");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("PAGE", await r.Body());
        AssertUnlistedHeaders(r);
    }

    [Fact]
    public async Task Id_without_slash_redirects_to_the_real_folder_name()
    {
        var r = await Visit($"/unlisted/{Id.ToUpperInvariant()}");
        Assert.Equal(HttpStatusCode.Redirect, r.StatusCode);
        Assert.Equal($"/unlisted/{Id}/", r.Headers.Location?.OriginalString);
    }

    [Fact]
    public async Task Form_success_and_failure()
    {
        var ok = await Submit(Id);
        Assert.Equal(HttpStatusCode.SeeOther, ok.StatusCode);
        Assert.Equal($"/unlisted/{Id}/", ok.Headers.Location?.OriginalString);

        var ko = await Submit("not-the-right-identifier");
        Assert.Equal(HttpStatusCode.SeeOther, ko.StatusCode);
        Assert.Equal("/unlisted/", ko.Headers.Location?.OriginalString);
    }

    [Theory]
    [InlineData("/unlisted/short/")]                 // dossier présent, nom trop court
    [InlineData("/unlisted/wrong-identifier-0000/")]
    public async Task Unknown_or_invalid_id_is_404(string url)
    {
        var r = await Visit(url);
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        AssertUnlistedHeaders(r);
    }

    [Fact]
    public async Task Hidden_and_missing_files_of_a_page_are_404()
    {
        Assert.Equal(HttpStatusCode.NotFound, (await Visit($"/unlisted/{Id}/.secret")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Visit($"/unlisted/{Id}/missing.js")).StatusCode);
    }

    [Fact]
    public async Task Range_is_supported_for_videos()
    {
        var req = new HttpRequestMessage(HttpMethod.Get, $"/unlisted/{Id}/clip.mp4").With("CF-Connecting-IP", Ip).Range(2, 5);
        var r = await _http.SendAsync(req);
        Assert.Equal(HttpStatusCode.PartialContent, r.StatusCode);
        Assert.Equal("video/mp4", r.MediaType());
        Assert.Equal("2345", await r.Body());
    }

    // ── Verrou ──────────────────────────────────────────────────────────────

    [Fact]
    public async Task Two_failures_are_free_and_a_success_resets_them()
    {
        await Fail(2);
        Assert.Equal(HttpStatusCode.OK, (await Visit($"/unlisted/{Id}/")).StatusCode);
        await Fail(2);
        Assert.Equal(HttpStatusCode.OK, (await Visit($"/unlisted/{Id}/")).StatusCode);
    }

    [Fact]
    public async Task Third_failure_locks_and_valid_id_is_refused_during_the_lock()
    {
        await Fail(2);
        var third = await Submit("still-not-the-right-one");     // le formulaire compte aussi
        Assert.Equal("/unlisted/", third.Headers.Location?.OriginalString);

        Assert.Equal(HttpStatusCode.NotFound, (await Visit($"/unlisted/{Id}/")).StatusCode);
        var form = await Submit(Id);
        Assert.Equal(HttpStatusCode.SeeOther, form.StatusCode);
        Assert.Equal("/unlisted/", form.Headers.Location?.OriginalString);

        _clock.Advance(TimeSpan.FromMinutes(14));
        Assert.Equal(HttpStatusCode.NotFound, (await Visit($"/unlisted/{Id}/")).StatusCode);
        _clock.Advance(TimeSpan.FromMinutes(1) + TimeSpan.FromSeconds(1));
        Assert.Equal(HttpStatusCode.OK, (await Visit($"/unlisted/{Id}/")).StatusCode);
    }

    [Fact]
    public async Task Lock_doubles_after_it_expires()
    {
        await Fail(3);                                            // 15 min
        _clock.Advance(TimeSpan.FromMinutes(15) + TimeSpan.FromSeconds(1));
        await Fail(1);                                            // 4e échec : 30 min
        _clock.Advance(TimeSpan.FromMinutes(29));
        Assert.Equal(HttpStatusCode.NotFound, (await Visit($"/unlisted/{Id}/")).StatusCode);
        _clock.Advance(TimeSpan.FromMinutes(1) + TimeSpan.FromSeconds(1));
        Assert.Equal(HttpStatusCode.OK, (await Visit($"/unlisted/{Id}/")).StatusCode);
    }

    [Fact]
    public async Task Lock_uses_ip_network_and_fingerprint_keys()
    {
        await Fail(3);

        // Même /24 (clé net), autre navigateur.
        Assert.Equal(HttpStatusCode.NotFound, (await Visit($"/unlisted/{Id}/", "203.0.113.99", "Autre/1.0")).StatusCode);
        // Autre réseau, même navigateur (clé fp).
        Assert.Equal(HttpStatusCode.NotFound, (await Visit($"/unlisted/{Id}/", "198.51.100.7", Ua)).StatusCode);
        // Autre réseau, autre navigateur : un inconnu, pas verrouillé.
        Assert.Equal(HttpStatusCode.OK, (await Visit($"/unlisted/{Id}/", "198.51.100.7", "Autre/1.0")).StatusCode);
    }

    [Fact]
    public void Lock_durations_double_up_to_the_cap()
    {
        var guard = _factory.Services.GetRequiredService<Guard>();
        Assert.Equal(TimeSpan.Zero, guard.LockFor(1));
        Assert.Equal(TimeSpan.Zero, guard.LockFor(2));
        Assert.Equal(TimeSpan.FromMinutes(15), guard.LockFor(3));
        Assert.Equal(TimeSpan.FromMinutes(30), guard.LockFor(4));
        Assert.Equal(TimeSpan.FromHours(1), guard.LockFor(5));
        Assert.Equal(TimeSpan.FromHours(32), guard.LockFor(10));
        Assert.Equal(TimeSpan.FromHours(48), guard.LockFor(11));
        Assert.Equal(TimeSpan.FromHours(48), guard.LockFor(33));
        Assert.Equal(TimeSpan.FromHours(48), guard.LockFor(100));
        Assert.Equal(TimeSpan.FromHours(48), guard.LockFor(int.MaxValue));
    }

    [Fact]
    public async Task Lock_still_applies_after_many_failures()
    {
        // Régression : au 33e échec, l'ancien calcul débordait et la clé n'était plus verrouillée.
        // Chaque échec tombe juste après la fin du verrou précédent (bien avant Forget = 24 h).
        var guard = _factory.Services.GetRequiredService<Guard>();
        for (var n = 1; n <= 40; n++)
        {
            await Fail(1);
            _clock.Advance(guard.LockFor(n) + TimeSpan.FromSeconds(1));
        }
        await Fail(1);                                            // 41e échec : 48 h
        Assert.Equal(HttpStatusCode.NotFound, (await Visit($"/unlisted/{Id}/")).StatusCode);
        _clock.Advance(TimeSpan.FromHours(47));
        Assert.Equal(HttpStatusCode.NotFound, (await Visit($"/unlisted/{Id}/")).StatusCode);
    }

    [Fact]
    public async Task Default_penalty_still_slows_failures_down()
    {
        // Les autres tests coupent la latence ; ici on garde les réglages par défaut.
        using var factory = new DefaultPenaltyFactory(_site);
        var http = factory.Client();
        var watch = System.Diagnostics.Stopwatch.StartNew();
        var r = await http.SendAsync(new HttpRequestMessage(HttpMethod.Get, "/unlisted/wrong-identifier-9999/").With("CF-Connecting-IP", Ip));
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        Assert.True(watch.Elapsed >= TimeSpan.FromMilliseconds(380), $"pénalité trop courte : {watch.Elapsed}");
    }

    sealed class DefaultPenaltyFactory(TestSite site) : Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b)
        {
            b.UseSetting("F12:Root", site.Root);
            b.UseSetting("F12:UnlistedRoot", site.Unlisted);
        }

        public HttpClient Client() => CreateClient(new() { AllowAutoRedirect = false });
    }
}
