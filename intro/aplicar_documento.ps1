# Deja la gala de producción igual que el documento (intro\documento_gala.json). Primero enseña los cambios sin tocar nada y pregunta antes de aplicarlos.
# Al aplicar hace antes una copia de seguridad. No borra premios (los oculta) y no quita nominados con votos.
# Uso:  powershell -ExecutionPolicy Bypass -File intro\aplicar_documento.ps1
param([string]$Url = 'https://tarraco-awards.onrender.com')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $env:ADMIN_PASSWORD) {
  $sec = Read-Host 'Contraseña del admin' -AsSecureString
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
try {
  node intro/aplicar_documento.mjs $Url
  if ((Read-Host "`n¿Aplicar estos cambios en producción? Escribe s para aplicar") -eq 's') {
    node intro/aplicar_documento.mjs $Url --aplicar
  } else { Write-Host 'No se ha cambiado nada.' }
} finally {
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
