# Solo lee: enseña qué frases de la gala aún no tienen audio en producción. Pide la contraseña del admin (no se ve al escribirla).
# Uso:  powershell -ExecutionPolicy Bypass -File intro\audios_faltan.ps1
param([string]$Url = 'https://tarraco-awards.onrender.com')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $env:ADMIN_PASSWORD) {
  $sec = Read-Host 'Contraseña del admin' -AsSecureString
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
try { node intro/audios_faltan.mjs $Url } finally { Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue }
