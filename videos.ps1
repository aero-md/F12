# Index des pages vidéo : pour chaque unlisted/<id>/ qui contient un dossier videos/, génère
#   posters/<fichier>.jpg   une image extraite de chaque vidéo (vignette de la grille)
#   videos.json             la liste que lit la page (titre, durée, chemins)
#
# Usage :
#   .\videos.ps1              # toutes les pages qui ont un dossier videos/
#   .\videos.ps1 -Page <id>   # une seule page
#   .\videos.ps1 -Force       # régénère toutes les vignettes
#   .\videos.ps1 -Root <dir>  # autre dossier de pages que ./unlisted (pour essayer sur une copie)
#
# À relancer après chaque ajout, retrait ou renommage de vidéo, avant .\deploy.ps1 -ContentOnly.
#
# Ordre : tri naturel sur le nom de fichier. Préfixer « 01 - », « 02 - »… pour imposer un ordre :
# ce préfixe est retiré du titre affiché, et les « _ » deviennent des espaces.
# Vignettes : une image posée à la main dans posters/ et plus récente que la vidéo est conservée.
# Formats : .mp4, .m4v et .webm uniquement (les seuls lus par tous les navigateurs).
# Pré-requis : ffmpeg et ffprobe dans le PATH.

param(
    [string]$Page,
    [switch]$Force,
    [string]$Root = "unlisted"
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

foreach ($tool in "ffmpeg", "ffprobe") {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool introuvable dans le PATH" }
}

$playable = ".mp4", ".m4v", ".webm"
$videoCodecs = "h264", "vp8", "vp9"   # av1 : traité à part (Safari)
$audioCodecs = "aac", "mp3", "opus", "vorbis", "flac"
$inv = [Globalization.CultureInfo]::InvariantCulture
$utf8 = [Text.UTF8Encoding]::new($false)

function Warn([string]$msg) { Write-Host "    ! $msg" -ForegroundColor Yellow }

# Vrai si l'atome moov (l'index) précède mdat (les données) : la lecture démarre sans aller
# chercher la fin du fichier. Ne lit que les en-têtes des atomes de premier niveau.
function Test-FastStart([string]$path) {
    $fs = [IO.File]::OpenRead($path)
    try {
        $buf = [byte[]]::new(8)
        while ($fs.Position + 8 -le $fs.Length) {
            [void]$fs.Read($buf, 0, 8)
            $size = [uint64](([uint32]$buf[0] -shl 24) -bor ([uint32]$buf[1] -shl 16) -bor ([uint32]$buf[2] -shl 8) -bor $buf[3])
            $type = [Text.Encoding]::ASCII.GetString($buf, 4, 4)
            if ($type -eq "moov") { return $true }
            if ($type -eq "mdat") { return $false }
            $header = 8
            if ($size -eq 1) { [void]$fs.Read($buf, 0, 8); [Array]::Reverse($buf); $size = [BitConverter]::ToUInt64($buf, 0); $header = 16 }
            elseif ($size -eq 0) { return $false }
            $fs.Position += [int64]$size - $header
        }
        return $true
    }
    finally { $fs.Dispose() }
}

if (-not (Test-Path $Root -PathType Container)) { throw "$Root introuvable" }
if ($Page) {
    $dirs = @(Get-Item (Join-Path $Root $Page))
    if (-not (Test-Path (Join-Path $Root "$Page/videos") -PathType Container)) { throw "$Root/$Page/videos introuvable" }
}
else {
    $dirs = @(Get-ChildItem $Root -Directory | Where-Object { Test-Path (Join-Path $_.FullName "videos") -PathType Container })
}
if ($dirs.Count -eq 0) { Write-Host "Aucune page avec un dossier videos/." -ForegroundColor DarkGray; return }

foreach ($dir in $dirs) {
    Write-Host "==> $($dir.Name)" -ForegroundColor Cyan
    $videoDir = Join-Path $dir.FullName "videos"
    $posterDir = Join-Path $dir.FullName "posters"
    New-Item -ItemType Directory -Force $posterDir | Out-Null

    $files = Get-ChildItem $videoDir -File |
        Where-Object { -not $_.Name.StartsWith(".") } |
        Sort-Object { [regex]::Replace($_.BaseName.ToLowerInvariant(), '\d+', { $args[0].Value.PadLeft(12, '0') }) }, Name

    $kept = @{}
    $list = @(foreach ($f in $files) {
        if ($playable -notcontains $f.Extension.ToLowerInvariant()) {
            Warn "$($f.Name) ignoré : format non lu par tous les navigateurs. Remux : ffmpeg -i `"$($f.Name)`" -c copy `"$($f.BaseName).mp4`""
            continue
        }

        $out = ffprobe -v error -show_entries "format=duration:stream=codec_type,codec_name" -of json -i $f.FullName
        if ($LASTEXITCODE -ne 0) { Warn "$($f.Name) ignoré : ffprobe ne sait pas le lire"; continue }
        $probe = ($out -join "`n") | ConvertFrom-Json
        $video = $probe.streams | Where-Object codec_type -eq "video" | Select-Object -First 1
        $audio = $probe.streams | Where-Object codec_type -eq "audio" | Select-Object -First 1
        if (-not $video) { Warn "$($f.Name) ignoré : pas de piste vidéo"; continue }
        if ($video.codec_name -eq "av1") {
            Warn "$($f.Name) : AV1, illisible dans Safari sans décodeur matériel (iPhone avant 15 Pro, Mac avant M3). Réencoder en H.264"
        }
        elseif ($videoCodecs -notcontains $video.codec_name) {
            Warn "$($f.Name) : codec vidéo $($video.codec_name), risque de ne pas se lire (réencoder en H.264)"
        }
        if ($f.Extension -ne ".webm" -and -not (Test-FastStart $f.FullName)) {
            Warn "$($f.Name) : index en fin de fichier, démarrage plus lent. Remux sans perte : ffmpeg -i `"$($f.Name)`" -c copy -movflags +faststart sortie.mp4"
        }
        if ($audio -and $audioCodecs -notcontains $audio.codec_name) {
            Warn "$($f.Name) : codec audio $($audio.codec_name), risque d'être muet (réencoder en AAC)"
        }

        $duration = 0.0
        [void][double]::TryParse([string]$probe.format.duration, [Globalization.NumberStyles]::Float, $inv, [ref]$duration)

        # Vignette : une image à 10 % de la vidéo (60 s max), pour éviter un générique noir.
        $posterName = "$($f.Name).jpg"
        $poster = Join-Path $posterDir $posterName
        $kept[$posterName] = $true
        if ($Force -or -not (Test-Path $poster) -or (Get-Item $poster).LastWriteTimeUtc -lt $f.LastWriteTimeUtc) {
            $at = [math]::Min($duration * 0.1, 60).ToString("0.###", $inv)
            # Tient dans 960×540 sans agrandir : une vidéo verticale ne donne pas une image de 1700 px de haut.
            ffmpeg -v error -y -ss $at -i $f.FullName -frames:v 1 -q:v 3 `
                -vf "scale='min(960,iw)':'min(540,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2" $poster
            if ($LASTEXITCODE -eq 0 -and (Test-Path $poster)) { Write-Host "    + vignette $posterName" -ForegroundColor DarkGray }
            else { Warn "$($f.Name) : vignette non générée"; $posterName = $null }
        }

        $title = ($f.BaseName -replace '^\d{1,4}\s*[-–_.)]\s*', '') -replace '_', ' '
        if (-not $title.Trim()) { $title = $f.BaseName }

        [ordered]@{
            file     = "videos/$($f.Name)"
            title    = $title.Trim()
            duration = [math]::Round($duration, 2)
            poster   = if ($posterName) { "posters/$posterName" } else { $null }
        }
    })

    # Vignettes orphelines (vidéo supprimée ou renommée).
    foreach ($p in Get-ChildItem $posterDir -File) {
        if (-not $kept.ContainsKey($p.Name)) { Remove-Item $p.FullName; Write-Host "    - vignette $($p.Name)" -ForegroundColor DarkGray }
    }

    $json = [ordered]@{ videos = $list } | ConvertTo-Json -Depth 4
    [IO.File]::WriteAllText((Join-Path $dir.FullName "videos.json"), $json, $utf8)
    Write-Host "    -> videos.json : $($list.Count) vidéo(s)" -ForegroundColor Green
}
