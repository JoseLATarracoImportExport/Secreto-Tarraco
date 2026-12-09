# Repara las locuciones del locutor en un solo paso. Pide la contraseña del admin (no se ve al escribirla).
#   Paso 1: pone los 21 audios de la carpeta 07_Audio en su frase correcta (por texto, con intro/frases_locutor.txt).
#   Paso 2: si existe la subcarpeta Reparar con los 9 audios rehechos (36, 40, 43, 50, 53, 57, 61, 67, 71), los sube a su frase (intro/lista_reparar.txt).
# Uso:  powershell -ExecutionPolicy Bypass -File intro\reparar_locutor.ps1
param(
  [string]$Carpeta = 'C:\Users\Yeray\Downloads\07_Audio',
  [string]$Url = 'https://tarraco-awards.onrender.com'
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $env:ADMIN_PASSWORD) {
  $sec = Read-Host 'Contraseña del admin' -AsSecureString
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
try {
  Write-Host "`n=== Paso 1: audios de $Carpeta a su frase correcta ===" -ForegroundColor Cyan
  node intro/subir_locutor.mjs $Carpeta $Url --lista intro/frases_locutor.txt
  $rep = Join-Path $Carpeta 'Reparar'
  if (Test-Path $rep) {
    Write-Host "`n=== Paso 2: audios rehechos de $rep ===" -ForegroundColor Cyan
    node intro/subir_locutor.mjs $rep $Url --lista intro/lista_reparar.txt
  } else {
    Write-Host "`nPaso 2 pendiente: crea la carpeta $rep con los 9 audios rehechos (ver intro/frases_reparar.txt) y vuelve a ejecutar esto." -ForegroundColor Yellow
  }
} finally {
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
