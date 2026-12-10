# Sube el audio de "Imma, Cristi y Melchor" (01.mp3 en la carpeta). Pide la contraseña del admin (no se ve al escribirla).
# Primero enseña a qué frase va (sin subir) y pregunta antes de subir.
# Uso:  powershell -ExecutionPolicy Bypass -File intro\subir_imma.ps1
param(
  [string]$Carpeta = 'C:\Users\Yeray\Downloads\07_Audio\Tarraco Awards\Imma Cristi Melchor',
  [string]$Url = 'https://tarraco-awards.onrender.com'
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $env:ADMIN_PASSWORD) {
  $sec = Read-Host 'Contraseña del admin' -AsSecureString
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
try {
  node intro/subir_locutor.mjs $Carpeta $Url --lista intro/lista_imma.txt --prueba
  if ((Read-Host "`n¿Es correcto? Escribe s para subir") -eq 's') {
    node intro/subir_locutor.mjs $Carpeta $Url --lista intro/lista_imma.txt
  } else { Write-Host 'No se ha subido nada.' }
} finally {
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
