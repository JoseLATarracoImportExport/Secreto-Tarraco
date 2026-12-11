# Marca los ganadores previstos (ver la lista en intro\fijar_ganadores.mjs). Primero enseña lo que haría y pregunta antes de aplicar.
# Uso:  powershell -ExecutionPolicy Bypass -File intro\fijar_ganadores.ps1            (para quitarlos todos: añade -Quitar)
param([string]$Url = 'https://tarraco-awards.onrender.com', [switch]$Quitar)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$extra = @(); if ($Quitar) { $extra += '--quitar' }
if (-not $env:ADMIN_PASSWORD) {
  $sec = Read-Host 'Contraseña del admin' -AsSecureString
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
try {
  node intro/fijar_ganadores.mjs $Url @extra
  if ((Read-Host "`n¿Aplicar en producción? Escribe s para aplicar") -eq 's') {
    node intro/fijar_ganadores.mjs $Url @extra --aplicar
  } else { Write-Host 'No se ha cambiado nada.' }
} finally {
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
