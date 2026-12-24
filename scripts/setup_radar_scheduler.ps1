<#
.SYNOPSIS
    Configura ou atualiza as duas tarefas diárias do Radar de Ofertas V3 no Agendador de Tarefas do Windows.
.DESCRIPTION
    Agenda a execução exclusiva dos itens Favoritos nos 4 supermercados (Tauste, Carrefour, Nagumo, Pão de Açúcar Av. Independência):
      - RadarOfertas_Manha_07h -> 07:00 todos os dias
      - RadarOfertas_Tarde_16h -> 16:00 todos os dias
#>

$ErrorActionPreference = "Stop";
Write-Host "[Radar V3] Inativado: agendamento desativado permanentemente (código histórico preservado).";
exit 0;

$PythonExe = "C:\Users\shev\Documents\control4-hq\.venv\Scripts\python.exe";
$WorkerScript = "C:\Users\shev\Documents\control4-hq\scripts\radar_worker.py";
$WorkingDir = "C:\Users\shev\Documents\control4-hq";
$Arguments = "`"$WorkerScript`" --mode favorites";

if (-not (Test-Path $PythonExe)) {
    Write-Error "Python do ambiente virtual não encontrado em: $PythonExe";
    exit 1;
}

if (-not (Test-Path $WorkerScript)) {
    Write-Error "Script radar_worker.py não encontrado em: $WorkerScript";
    exit 1;
}

$Schedules = @(
    @{ Name = "RadarOfertas_Manha_07h"; Time = "07:00"; Description = "Radar Ofertas V3 - Atualizacao automatica dos Favoritos as 07:00" },
    @{ Name = "RadarOfertas_Tarde_16h"; Time = "16:00"; Description = "Radar Ofertas V3 - Atualizacao automatica dos Favoritos as 16:00" }
);

$Settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 30);

foreach ($Item in $Schedules) {
    $Action = New-ScheduledTaskAction `
        -Execute $PythonExe `
        -Argument $Arguments `
        -WorkingDirectory $WorkingDir;

    $Trigger = New-ScheduledTaskTrigger -Daily -At $Item.Time;

    Register-ScheduledTask `
        -TaskName $Item.Name `
        -Action $Action `
        -Trigger $Trigger `
        -Settings $Settings `
        -Description $Item.Description `
        -Force | Out-Null;

    Write-Host "[OK] Tarefa agendada: $($Item.Name) às $($Item.Time) -> $PythonExe $Arguments";
}

Write-Host "[Radar V3] Agendador Windows configurado com sucesso (07:00 e 16:00).";
