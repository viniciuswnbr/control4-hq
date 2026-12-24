<#
.SYNOPSIS
    Executa o bloco do Radar de Ofertas V2 para um supermercado específico.
.DESCRIPTION
    Pronto para o Agendador de Tarefas do Windows nos horários recomendados:
      - 08:30 -> .\run_radar_bloco.ps1 -Store Tauste
      - 12:15 -> .\run_radar_bloco.ps1 -Store Carrefour
      - 17:30 -> .\run_radar_bloco.ps1 -Store Nagumo
#>
param(
    [ValidateSet("Tauste", "Carrefour", "Nagumo", "Pão de Açúcar", "all")]
    [string]$Store = "Tauste"
)

$ErrorActionPreference = "Stop"
Write-Host "[Radar V2] Inativado: coletor desligado permanentemente (código histórico preservado)."
exit 0

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoDir = Split-Path -Parent $ScriptDir
$WorkerPath = Join-Path $ScriptDir "radar_worker.py"

Set-Location $RepoDir;
Write-Host "[Radar V2] Iniciando bloco: $Store";
python $WorkerPath --mode store --store $Store;
$ExitCode = $LASTEXITCODE;

if ($ExitCode -ne 0) {
    Write-Error "[Radar V2] Falha ao executar bloco $Store (exit code $ExitCode).";
    exit $ExitCode;
}

Write-Host "[Radar V2] Bloco $Store finalizado com sucesso.";
