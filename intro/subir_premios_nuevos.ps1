# Crea los 3 premios nuevos (si faltan) y sube sus 6 audios de los premios nuevos (01.mp3..06.mp3 de la carpeta) a su frase. Pide la contraseña del admin (no se ve al escribirla).
# Primero enseña a qué frase va cada archivo (sin subir) y pregunta antes de subir.
# Uso:  powershell -ExecutionPolicy Bypass -File intro\subir_premios_nuevos.ps1
param(
  [string]$Carpeta = 'C:\Users\Yeray\Downloads\07_Audio\Tarraco Awards\Premios nuevos',
  [string]$Url = 'https://tarraco-awards.onrender.com'
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $env:ADMIN_PASSWORD) {
  $sec = Read-Host 'Contraseña del admin' -AsSecureString
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
try {
  Write-Host "`n=== Crea los 3 premios si no existen ===" -ForegroundColor Cyan
  node intro/crear_premios_nuevos.mjs $Url
  Write-Host "`n=== Prueba (no sube nada) ===" -ForegroundColor Cyan
  node intro/subir_locutor.mjs $Carpeta $Url --lista intro/lista_premios_nuevos.txt --prueba
  if ((Read-Host "`n¿Es correcto? Escribe s para subir") -eq 's') {
    node intro/subir_locutor.mjs $Carpeta $Url --lista intro/lista_premios_nuevos.txt
  } else { Write-Host 'No se ha subido nada.' }
} finally {
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
