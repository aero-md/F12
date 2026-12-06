using F12.Sites;
using Microsoft.AspNetCore.TestHost;

namespace F12.Tests;

public sealed class PathSafetyTests(SiteFixture fx) : IClassFixture<SiteFixture>
{
    string Sites(string slug) => Path.Combine(fx.Site.Root, "sites", slug);

    [Theory]
    [InlineData("")]
    [InlineData("index.html")]
    [InlineData("js/game.js")]
    [InlineData("levels/")]
    public void Resolve_accepts_files_inside_the_root(string relative)
    {
        var file = SafePath.Resolve(Sites("penguinjump"), relative);
        Assert.NotNull(file);
        Assert.StartsWith(Sites("penguinjump"), file);
    }

    [Theory]
    [InlineData("..")]
    [InlineData("../win7/index.html")]
    [InlineData("js/../../win7/index.html")]
    [InlineData("../../secret.txt")]
    [InlineData(".git/config")]
    [InlineData("js/.hidden")]
    [InlineData("/etc/passwd")]
    [InlineData("js//game.js")]
    [InlineData("js\\game.js")]
    [InlineData("..\\..\\secret.txt")]
    [InlineData("js/game.js\0.png")]
    [InlineData("levels")]           // dossier : pas un fichier
    [InlineData("missing.html")]
    public void Resolve_rejects_hidden_traversal_and_missing(string relative)
    {
        Assert.Null(SafePath.Resolve(Sites("penguinjump"), relative));
    }

    /// <summary>Chemins bruts, sans la normalisation de HttpClient (qui retirerait les « .. »).</summary>
    async Task<(int Status, string Body)> Raw(string path)
    {
        var ctx = await fx.Factory.Server.SendAsync(c =>
        {
            c.Request.Method = "GET";
            c.Request.Path = path;
        });
        using var reader = new StreamReader(ctx.Response.Body);
        return (ctx.Response.StatusCode, await reader.ReadToEndAsync());
    }

    [Theory]
    [InlineData("/penguinjump/../secret.txt")]
    [InlineData("/penguinjump/js/../../../secret.txt")]
    [InlineData("/penguinjump/..%2F..%2Fsecret.txt")]
    [InlineData("/penguinjump/js\\..\\..\\..\\secret.txt")]
    [InlineData("/penguinjump/.git/config")]
    [InlineData("/assets/../../secret.txt")]
    [InlineData("/assets/../projects.json")]
    [InlineData("/../secret.txt")]
    [InlineData("/..")]
    [InlineData("/.env")]
    [InlineData("//win7/")]
    [InlineData("//secret.txt")]
    public async Task Raw_traversal_never_leaves_the_root(string path)
    {
        var (status, body) = await Raw(path);
        Assert.Equal(404, status);
        Assert.DoesNotContain("SECRET", body);
    }

    [Fact]
    public async Task Spa_traversal_falls_back_to_index_not_to_the_target()
    {
        var (status, body) = await Raw("/win7/../../secret.txt");
        Assert.Equal(200, status);
        Assert.Equal("WIN7", body);
    }
}
