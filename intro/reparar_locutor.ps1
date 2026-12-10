# Repara las locuciones del locutor en un solo paso. Pide la contraseña del admin (no se ve al escribirla).
#   Paso 1: pone los 21 audios de la carpeta 'Frases nominados' en su frase correcta (por texto, con intro/frases_locutor.txt).
#   Paso 2: sube los audios de la subcarpeta Reparar (36, 40, 43, 50, 53, 57, 61, 67: nombres sueltos recuperados de 'Nombres i frases') a su frase (intro/lista_reparar.txt).
# Uso:  powershell -ExecutionPolicy Bypass -File intro\reparar_locutor.ps1
param(
  [string]$Carpeta = 'C:\Users\Yeray\Downloads\07_Audio\Tarraco Awards\Frases nominados',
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
  $rep = Join-Path (Split-Path $Carpeta -Parent) 'Reparar'
  if (Test-Path $rep) {
    Write-Host "`n=== Paso 2: audios rehechos de $rep ===" -ForegroundColor Cyan
    node intro/subir_locutor.mjs $rep $Url --lista intro/lista_reparar.txt
  } else {
    Write-Host "`nPaso 2 pendiente: no existe la carpeta $rep (con los audios de nombres recuperados)." -ForegroundColor Yellow
  }
} finally {
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
