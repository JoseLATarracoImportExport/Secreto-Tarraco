# Sube las canciones de los premios (archivos 01-Nombre.mp3 + golpes.txt) con su segundo de «golpe». Primero enseña lo que haría y pregunta antes de subir.
# Uso:  powershell -ExecutionPolicy Bypass -File intro\subir_canciones.ps1 -Carpeta "C:\Users\Yeray\Music\YouTube-MP3"
param([Parameter(Mandatory = $true)][string]$Carpeta, [string]$Url = 'https://tarraco-awards.onrender.com', [int]$Dura = 30, [int]$Vol = 100)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $env:ADMIN_PASSWORD) {
  $sec = Read-Host 'Contraseña del admin' -AsSecureString
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
try {
  node intro/subir_canciones.mjs $Carpeta $Url "--dura=$Dura" "--vol=$Vol"
  if ((Read-Host "`n¿Subir las canciones a producción? Escribe s para subir") -eq 's') {
    node intro/subir_canciones.mjs $Carpeta $Url "--dura=$Dura" "--vol=$Vol" --aplicar
  } else { Write-Host 'No se ha subido nada.' }
} finally {
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
