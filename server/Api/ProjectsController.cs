using F12.Sites;
using Microsoft.AspNetCore.Mvc;

namespace F12.Api;

/// <summary>Élément de GET /api/projects (format fixé par CONTRACT.md : jamais spa ni build).</summary>
public sealed record ProjectSummary(string Slug, string Title, IReadOnlyDictionary<string, string> Description, string Date, string Url);

/// <summary>Liste publique des projets, dans l'ordre du manifeste, sans les projets « listed: false ». API du serveur, pas d'un projet.</summary>
[ApiController]
[Route("api/projects")]
public sealed class ProjectsController(ProjectCatalog catalog) : ControllerBase
{
    [HttpGet]
    public IEnumerable<ProjectSummary> Get() =>
        catalog.Projects.Where(p => p.Listed).Select(p => new ProjectSummary(p.Slug, p.Title, p.Description, p.Date, $"/{p.Slug}/"));
}
