# Commandes locales de F12. `just` tout seul les liste.

set shell := ["pwsh", "-NoLogo", "-NoProfile", "-Command"]

root := justfile_directory()
url := "http://127.0.0.1:5310/"

_default:
    @just --list

# Ouvre F12 en local. home/ et projects.json sont lus sur place : recharger la page suffit.
serve: _sites _browser
    dotnet run --project server -- "--F12:Root={{ root }}" "--F12:SitesRoot={{ root }}/out/sites"

# Reconstruit tous les projets dans out/sites (à relancer quand l'un d'eux a changé).
stage:
    ./deploy.example.ps1 -Stage -ContentOnly

# Premier lancement, ou projet ajouté au manifeste : il manque un dossier dans out/sites.
_sites:
    @$missing = (Get-Content projects.json -Raw | ConvertFrom-Json).projects.slug | Where-Object { -not (Test-Path "out/sites/$_") }; if ($missing) { Write-Host "Pas encore construit : $($missing -join ', ')"; just stage }

# Attend le serveur en arrière-plan, puis ouvre le navigateur.
_browser:
    @Start-Process pwsh -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command', 'foreach ($i in 1..120) { try { Invoke-WebRequest {{ url }} -Method Head -TimeoutSec 2 | Out-Null; Start-Process {{ url }}; break } catch { Start-Sleep -Milliseconds 500 } }'
