# Sube los audios nuevos del documento (carpeta "Documento jefa": 01.mp3 … 58.mp3, numerados como en intro\lista_audios_documento.txt).
# Si en la carpeta hay INTRO.mp3 lo copia a intro\voz\06.mp3 (voz del vídeo de intro). Primero enseña a qué frase va cada archivo y pregunta antes de subir.
# Ejecútalo DESPUÉS de aplicar_documento.ps1 (el servidor tiene que tener ya esas frases).
# Uso:  powershell -ExecutionPolicy Bypass -File intro\subir_audios_documento.ps1
param(
  [string]$Carpeta = 'C:\Users\Yeray\Downloads\07_Audio\Tarraco Awards\Documento jefa',
  [string]$Url = 'https://tarraco-awards.onrender.com'
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$intro = Join-Path $Carpeta 'INTRO.mp3'
if (Test-Path $intro) { Copy-Item $intro 'intro\voz\06.mp3' -Force; Write-Host 'INTRO.mp3 copiado a intro\voz\06.mp3' }
if (-not $env:ADMIN_PASSWORD) {
  $sec = Read-Host 'Contraseña del admin' -AsSecureString
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
try {
  node intro/subir_locutor.mjs $Carpeta $Url --lista intro/lista_audios_documento.txt --prueba
  if ((Read-Host "`n¿Es correcto? Escribe s para subir") -eq 's') {
    node intro/subir_locutor.mjs $Carpeta $Url --lista intro/lista_audios_documento.txt
  } else { Write-Host 'No se ha subido nada.' }
} finally {
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
