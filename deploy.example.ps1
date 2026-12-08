# Déploiement de f12.suns.red vers le Raspberry Pi, piloté par projects.json.
#
# ┌─ À FAIRE UNE FOIS ─────────────────────────────────────────────────────────┐
# │ 1. Copier ce fichier en `deploy.ps1` (ignoré par git).                     │
# │ 2. Renseigner $PiHost.                                                     │
# │ 3. Préparer le Pi : DEPLOYMENT.md.                                         │
# └────────────────────────────────────────────────────────────────────────────┘
#
# Assemble l'arborescence du Pi (CONTRACT.md) puis l'envoie dans $RemotePath :
#   app/            serveur .NET self-contained (linux-arm64) + f12.service
#   home/           copie de ./home/
#   sites/<slug>/   sortie de chaque projet de projects.json (build.output filtré par build.include)
#   unlisted/<id>/  copie de ./unlisted/
#   projects.json
#
# Usage :
#   .\deploy.ps1                          # tout, puis restart du service
#   .\deploy.ps1 -ContentOnly             # tout sauf le serveur : pas de dotnet publish, pas de restart
#   .\deploy.ps1 -NoUnlisted              # n'envoie pas unlisted/ (~95 Mo de vidéos) : le Pi garde le sien
#   .\deploy.ps1 -SkipBuild               # réutilise les sorties existantes (projets et serveur)
#   .\deploy.ps1 -Stage                   # assemble dans out/ (sans unlisted/), n'envoie rien
#   .\deploy.ps1 -ContentOnly -NoUnlisted # le cas courant après une modif de l'accueil ou d'un projet

param(
    [string]$PiHost = "utilisateur@machine",
    [string]$RemotePath = "/srv/f12",
    [string]$ServiceName = "f12",
    [string]$Runtime = "linux-arm64",
    [switch]$Stage,
    [switch]$ContentOnly,
    [switch]$SkipBuild,
    [switch]$NoUnlisted
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not $Stage -and $PiHost -eq "utilisateur@machine") {
    throw "Renseigne `$PiHost en tête de ce fichier (voir l'en-tête)."
}

$warnings = [System.Collections.Generic.List[string]]::new()
function Write-Step([string]$msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Write-Warn([string]$msg) { $warnings.Add($msg); Write-Host "    ! $msg" -ForegroundColor Yellow }

$slugPattern = '^[a-z0-9][a-z0-9-]{0,31}$'          # CONTRACT.md
$reserved = @('api', 'unlisted', 'assets', 'projects')           # CONTRACT.md
$pagePattern = '^[A-Za-z0-9_-]{16,64}$'              # server/Unlisted/UnlistedPages.cs
$serverProject = "server/F12.Server.csproj"
$publishDir = "server/bin/publish/$Runtime"

# ── Manifeste ──────────────────────────────────────────────────────────────────
Write-Step "Manifeste projects.json"
if (-not (Test-Path "projects.json")) { throw "projects.json introuvable" }
$manifest = Get-Content "projects.json" -Raw -Encoding utf8 | ConvertFrom-Json
$seen = @{}
$projects = @(foreach ($p in @($manifest.projects)) {
    $slug = [string]$p.slug
    # -cmatch : sensible à la casse, comme le serveur.
    if ($slug -cnotmatch $slugPattern) { Write-Warn "slug '$slug' non conforme ($slugPattern) : projet ignoré"; continue }
    if ($reserved -ccontains $slug) { Write-Warn "slug '$slug' réservé : projet ignoré"; continue }
    if ($seen.ContainsKey($slug)) { Write-Warn "slug '$slug' en double : seul le premier est gardé"; continue }
    $seen[$slug] = $true
    if (-not $p.build -or -not $p.build.output) { Write-Warn "${slug} : build.output manquant : projet ignoré"; continue }
    if ($slug -ceq 'projects') { Write-Warn "slug 'projects' : /api/projects est déjà pris, ce projet ne pourra pas avoir d'API" }
    $p
})
Write-Host "    $($projects.Count) projet(s) : $(($projects | ForEach-Object slug) -join ', ')" -ForegroundColor DarkGray

# ── Projets dans leur propre repo ──────────────────────────────────────────────
# Un projet qui a un champ `repo` vit hors de F12, cloné à côté (build.cwd, ex. "../nightroad").
# Absent : on le clone et on installe ses dépendances. Présent : on build ce qui est sur le disque
# (pas de pull automatique, comme pour les projets internes).
if (-not $SkipBuild) {
    foreach ($p in $projects) {
        if (-not $p.repo) { continue }
        if (-not $p.build.cwd) { Write-Warn "$($p.slug) : repo sans build.cwd : clone impossible"; continue }
        $dir = Join-Path $PSScriptRoot ([string]$p.build.cwd)
        if (Test-Path $dir) { continue }
        Write-Step "$($p.slug) : clone de $($p.repo) dans $($p.build.cwd)"
        git clone $p.repo $dir
        if ($LASTEXITCODE -ne 0) { throw "Clone de $($p.slug) a échoué" }
        Push-Location $dir
        try {
            bun install --frozen-lockfile
            if ($LASTEXITCODE -ne 0) { throw "bun install de $($p.slug) a échoué" }
        }
        finally { Pop-Location }
    }
}

# ── Build des projets ──────────────────────────────────────────────────────────
if (-not $SkipBuild) {
    foreach ($p in $projects) {
        $b = $p.build
        if (-not $b.command) { continue }
        $cwd = if ($b.cwd) { [string]$b.cwd } else { "." }
        Write-Step "$($p.slug) : $($b.command)  (dans $cwd)"
        Push-Location (Join-Path $PSScriptRoot $cwd)
        try {
            $global:LASTEXITCODE = 0
            Invoke-Expression $b.command
            if ($LASTEXITCODE -ne 0) { throw "Build de $($p.slug) a échoué (code $LASTEXITCODE)" }
        }
        finally { Pop-Location }
    }
}

# ── Serveur ────────────────────────────────────────────────────────────────────
if (-not $ContentOnly) {
    if (-not $SkipBuild) {
        Write-Step "dotnet publish ($Runtime, self-contained)"
        if (Test-Path $publishDir) { Remove-Item $publishDir -Recurse -Force }
        dotnet publish $serverProject -c Release -r $Runtime --self-contained true -p:UseAppHost=true `
            -p:IsTransformWebConfigDisabled=true -o $publishDir
        if ($LASTEXITCODE -ne 0) { throw "dotnet publish a échoué" }
    }
    if (-not (Test-Path "$publishDir/f12")) {
        throw "Binaire publié introuvable ($publishDir/f12) - retire -SkipBuild"
    }
}

# ── Assemblage ─────────────────────────────────────────────────────────────────
if ($Stage) {
    $staging = Join-Path $PSScriptRoot "out"
    if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
}
else {
    $staging = Join-Path ([System.IO.Path]::GetTempPath()) "f12-deploy-$([guid]::NewGuid().ToString('N'))"
}
$tarPath = "$staging.tar.gz"

try {
    New-Item -ItemType Directory -Path "$staging/sites" -Force | Out-Null

    Write-Step "Projets -> sites/"
    foreach ($p in $projects) {
        $slug = [string]$p.slug
        $output = Join-Path $PSScriptRoot $p.build.output
        if (-not (Test-Path $output -PathType Container)) {
            Write-Warn "${slug} : sortie '$($p.build.output)' introuvable : projet non copié"
            continue
        }
        $dest = New-Item -ItemType Directory -Path "$staging/sites/$slug" -Force
        $entries = if ($p.build.include) {
            foreach ($i in @($p.build.include)) {
                $src = Join-Path $output $i
                if (Test-Path $src) { Get-Item $src -Force }
                else { Write-Warn "${slug} : '$i' (build.include) introuvable dans $($p.build.output)" }
            }
        }
        else { Get-ChildItem $output -Force }
        foreach ($e in $entries) { Copy-Item $e.FullName $dest -Recurse -Force }

        if (-not (Test-Path "$dest/favicon.svg")) { Write-Warn "${slug} : pas de favicon.svg à la racine de la sortie" }
        if (-not (Test-Path "$dest/index.html")) { Write-Warn "${slug} : pas d'index.html à la racine de la sortie" }
        $count = @(Get-ChildItem $dest -Recurse -File).Count
        Write-Host "    $slug : $count fichier(s)" -ForegroundColor DarkGray
    }

    Write-Step "Accueil -> home/"
    if (Test-Path "home" -PathType Container) {
        Copy-Item "home" "$staging/home" -Recurse -Force
        foreach ($f in "index.html", "favicon.svg") {
            if (-not (Test-Path "$staging/home/$f")) { Write-Warn "home/$f manquant" }
        }
    }
    else { Write-Warn "home/ introuvable : l'accueil répondra 404" }

    Copy-Item "projects.json" "$staging/projects.json"

    if (-not $ContentOnly) {
        New-Item -ItemType Directory -Path "$staging/app" -Force | Out-Null
        Copy-Item "$publishDir/*" "$staging/app" -Recurse -Force
        Copy-Item "server/f12.service" "$staging/app" -Force
    }

    # Pages non listées : jamais dans out/ (-Stage), et seulement si on en a vraiment.
    if (-not $Stage -and -not $NoUnlisted) {
        Write-Step "Pages non listées -> unlisted/"
        $pages = @(Get-ChildItem "unlisted" -Directory -ErrorAction SilentlyContinue)
        foreach ($page in $pages) {
            # Même règle que le serveur : sinon la page ne sera jamais servie.
            if ($page.Name -cnotmatch $pagePattern) { Write-Warn "unlisted/$($page.Name) ne sera pas servi (16 à 64 caractères A-Z a-z 0-9 _ -)" }
        }
        if ($pages.Count -eq 0) {
            # Un clone neuf n'a pas les pages (gitignorées) : ne pas vider celles du Pi par accident.
            Write-Warn "unlisted/ vide : non envoyé, le Pi garde ses pages"
        }
        else {
            New-Item -ItemType Directory -Path "$staging/unlisted" -Force | Out-Null
            foreach ($page in $pages) { Copy-Item $page.FullName "$staging/unlisted" -Recurse -Force }
            Write-Host "    $($pages.Count) page(s)" -ForegroundColor DarkGray
        }
    }

    if ($Stage) {
        Write-Host ""
        Write-Host "==> out/ assemblé. Serveur local :" -ForegroundColor Green
        Write-Host "    dotnet run --project server -- --F12:Root=`"$staging`" --F12:UnlistedRoot=`"$PSScriptRoot\unlisted`""
        Write-Host "    http://127.0.0.1:5310/"
        return
    }

    # ── Envoi ──────────────────────────────────────────────────────────────────
    tar -czf $tarPath -C $staging .
    if ($LASTEXITCODE -ne 0) { throw "tar a échoué" }
    $size = [math]::Round((Get-Item $tarPath).Length / 1MB, 1)
    Write-Step "Upload vers ${PiHost}:${RemotePath} ($size Mo compressés)"
    scp $tarPath "${PiHost}:/tmp/f12-deploy.tar.gz"
    if ($LASTEXITCODE -ne 0) { throw "scp a échoué" }

    # Extraction dans un dossier temporaire du même disque, puis bascule entrée par entrée :
    # chaque mv est atomique, jamais de dossier à moitié copié. Une entrée absente de l'archive
    # (app/ avec -ContentOnly, unlisted/ avec -NoUnlisted) reste telle quelle sur le Pi.
    # En cas d'échec, $T reste sur place (old/ = versions remplacées) pour inspection.
    # Here-string en quotes simples : les $ appartiennent à bash, pas à PowerShell.
    $remote = @'
set -e
R='__REMOTE__'
A=/tmp/f12-deploy.tar.gz
T=$(mktemp -d "$R/.deploy.XXXXXX")
mkdir "$T/new" "$T/old"
tar -xzf "$A" -C "$T/new"
rm -f "$A"
chmod -R a+rX "$T/new"
for e in app sites home unlisted projects.json; do
  [ -e "$T/new/$e" ] || continue
  if [ -e "$R/$e" ]; then mv "$R/$e" "$T/old/$e"; fi
  mv "$T/new/$e" "$R/$e"
done
if [ -f "$R/app/f12" ]; then chmod +x "$R/app/f12"; fi
# Le serveur relit projects.json quand sa date change ; tar a gardé celle du PC : on la force.
touch "$R/projects.json"
rm -rf "$T"
'@.Replace('__REMOTE__', $RemotePath).Replace("`r", "")

    Write-Step "Extraction distante"
    ssh $PiHost $remote
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Hint: si 'Permission denied', côté Pi : sudo chown -R $($PiHost.Split('@')[0]): $RemotePath" -ForegroundColor Yellow
        Write-Host "      Restes éventuels : $RemotePath/.deploy.* (old/ = versions remplacées)" -ForegroundColor Yellow
        throw "Extraction distante a échoué"
    }

    if (-not $ContentOnly) {
        Write-Step "Restart du service '$ServiceName'"
        ssh $PiHost "if systemctl cat $ServiceName >/dev/null 2>&1; then sudo systemctl restart $ServiceName && systemctl is-active $ServiceName; else echo 'Service $ServiceName pas encore installé : voir DEPLOYMENT.md (bascule).'; fi"
        if ($LASTEXITCODE -ne 0) { throw "Restart du service a échoué" }
    }

    Write-Host "==> Done. https://f12.suns.red/" -ForegroundColor Green
}
finally {
    if (-not $Stage) {
        Remove-Item $tarPath -ErrorAction SilentlyContinue
        Remove-Item $staging -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($warnings.Count -gt 0) {
        Write-Host "$($warnings.Count) avertissement(s) :" -ForegroundColor Yellow
        $warnings | ForEach-Object { Write-Host "    ! $_" -ForegroundColor Yellow }
    }
}
