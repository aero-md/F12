// F12 — serveur unique de f12.suns.red : accueil, projets publics, /api, /unlisted.
// Architecture et conventions : server/README.md. Règles d'URL : CONTRACT.md.

using System.Text.Encodings.Web;
using System.Text.Unicode;
using F12;
using F12.Projects.Monopepsi;
using F12.Sites;
using F12.Unlisted;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Options;

var builder = WebApplication.CreateBuilder(args);

builder.Services.Configure<F12Options>(builder.Configuration.GetSection(F12Options.Section));
builder.Services.AddOptions<KestrelServerOptions>().Configure<IOptions<F12Options>>((k, o) =>
{
    k.AddServerHeader = false;
    k.Limits.MaxRequestBodySize = o.Value.MaxRequestBodySize;
});

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<SitePaths>();
builder.Services.AddSingleton<ProjectCatalog>();
builder.Services.AddSingleton<Guard>();
builder.Services.AddSingleton<UnlistedPages>();
builder.Services.AddSingleton<UnlistedEndpoint>();
builder.Services.AddSingleton<SiteRouter>();
// Contrôleurs d'API : Api/ (serveur) et Projects/<Slug>/ (un dossier par projet).
builder.Services.AddControllers().AddJsonOptions(j =>
    // Accents et « × » en clair (lisible au curl) ; < > & ' restent échappés.
    j.JsonSerializerOptions.Encoder = JavaScriptEncoder.Create(UnicodeRanges.All));

builder.Services.AddMonopepsi();

var app = builder.Build();

var paths = app.Services.GetRequiredService<SitePaths>();
var log = app.Logger;
foreach (var (name, dir) in new[] { ("Root", paths.Root), ("home", paths.Home), ("sites", paths.Sites), ("UnlistedRoot", paths.Unlisted) })
{
    if (Directory.Exists(dir)) log.LogInformation("{Name} : {Dir}", name, dir);
    else log.LogWarning("{Name} introuvable : {Dir}", name, dir);
}
_ = app.Services.GetRequiredService<ProjectCatalog>().Projects; // charge et journalise le manifeste

// Tout passe d'abord par l'aiguillage ; seul /api/… continue vers le routage ASP.NET.
var router = app.Services.GetRequiredService<SiteRouter>();
app.Use((ctx, next) => router.Invoke(ctx, next));

app.UseRouting();
app.MapControllers();
app.MapMonopepsi();
app.MapFallback("/api/{**rest}", () => TypedResults.Problem(statusCode: StatusCodes.Status404NotFound));

app.Run();

/// <summary>Point d'entrée, public pour les tests (WebApplicationFactory).</summary>
public partial class Program;
