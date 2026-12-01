@echo off
rem Inicia o "Quem sou eu?": servidor do jogo + tunnel da Cloudflare (quemsoueu.iagofreire.dev).
rem Abre duas janelas. Para desligar o jogo, feche as duas.
title Quem sou eu? - iniciar
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo [ERRO] Node.js nao encontrado. Instale em https://nodejs.org e rode de novo.
  pause
  exit /b 1
)

set "CLOUDFLARED=cloudflared"
where cloudflared >nul 2>&1
if errorlevel 1 set "CLOUDFLARED=C:\Program Files (x86)\cloudflared\cloudflared.exe"
if not "%CLOUDFLARED%"=="cloudflared" if not exist "%CLOUDFLARED%" (
  echo [ERRO] cloudflared nao encontrado. Instale com: winget install Cloudflare.cloudflared
  pause
  exit /b 1
)

if not exist "cloudflared.yml" (
  echo [ERRO] cloudflared.yml nao esta nesta pasta.
  echo Copie cloudflared.example.yml para cloudflared.yml e preencha os dados ^(veja o README^).
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Instalando dependencias...
  call npm install --omit=dev
  if errorlevel 1 (
    echo [ERRO] Falha no npm install.
    pause
    exit /b 1
  )
)

netstat -ano | findstr /r /c:":3000 .*LISTENING" >nul
if not errorlevel 1 (
  echo [AVISO] Ja tem algo rodando na porta 3000 ^(talvez o jogo ja esteja aberto^).
  echo Feche a janela antiga do servidor e rode este arquivo de novo.
  pause
  exit /b 1
)

echo Iniciando o servidor do jogo...
start "Quem sou eu - servidor" cmd /k node server.js

rem Espera o servidor subir antes de abrir o tunnel.
timeout /t 2 /nobreak >nul

echo Iniciando o tunnel da Cloudflare...
start "Quem sou eu - tunnel" cmd /k ""%CLOUDFLARED%" tunnel --config cloudflared.yml run"

echo.
echo Pronto! Em alguns segundos o jogo estara em:
echo   https://quemsoueu.iagofreire.dev
echo.
echo Para desligar, feche as janelas "Quem sou eu - servidor" e "Quem sou eu - tunnel".
timeout /t 8 >nul
