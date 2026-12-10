# Devuelve el premio "Jekyll y Mr. Hyde" (nombre, texto y nominados) a como estaba en la copia 78 (la de justo ANTES del último aplicar_documento). No toca nada más.
# Primero enseña lo que haría y pregunta antes de aplicarlo. Hace otra copia antes de cambiar nada.
# Uso:  powershell -ExecutionPolicy Bypass -File intro\restaurar_jekyll.ps1
param([string]$Url = 'https://tarraco-awards.onrender.com', [int]$Copia = 78)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $env:ADMIN_PASSWORD) {
  $sec = Read-Host 'Contraseña del admin' -AsSecureString
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
try {
  node intro/restaurar_categoria.mjs $Copia "Mr. Hyde" $Url
  if ((Read-Host "`n¿Aplicar? Escribe s para aplicar") -eq 's') {
    node intro/restaurar_categoria.mjs $Copia "Mr. Hyde" $Url --aplicar
  } else { Write-Host 'No se ha cambiado nada.' }
} finally {
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
