@echo off
rem Inicia o "Quem sou eu?": servidor do jogo + tunnel da Cloudflare.
rem Na primeira vez numa maquina, instala o que faltar e prepara o tunnel sozinho.
rem Abre duas janelas. Para desligar o jogo, feche as duas.
title Quem sou eu? - iniciar
cd /d "%~dp0"

rem ---- Node.js ----
where node >nul 2>&1
if errorlevel 1 if exist "C:\Program Files\nodejs\node.exe" set "PATH=C:\Program Files\nodejs;%PATH%"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js nao encontrado. Instalando com o winget...
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  set "PATH=C:\Program Files\nodejs;%PATH%"
)
where node >nul 2>&1
if errorlevel 1 (
  echo [ERRO] Nao consegui instalar o Node.js. Instale em https://nodejs.org e rode de novo.
  pause
  exit /b 1
)

rem ---- cloudflared ----
set "CLOUDFLARED=cloudflared"
where cloudflared >nul 2>&1
if errorlevel 1 set "CLOUDFLARED=C:\Program Files (x86)\cloudflared\cloudflared.exe"
if not "%CLOUDFLARED%"=="cloudflared" if not exist "%CLOUDFLARED%" (
  echo cloudflared nao encontrado. Instalando com o winget...
  winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
)
if not "%CLOUDFLARED%"=="cloudflared" if not exist "%CLOUDFLARED%" (
  echo [ERRO] Nao consegui instalar o cloudflared. Instale com: winget install Cloudflare.cloudflared
  pause
  exit /b 1
)

rem ---- Atualiza o codigo (git pull) ----
where git >nul 2>&1
if errorlevel 1 (
  echo [AVISO] Git nao encontrado: usando o codigo que ja esta nesta pasta.
) else if not exist ".git" (
  echo [AVISO] Esta pasta nao veio do git clone: usando o codigo que ja esta aqui.
) else (
  echo Buscando a versao mais recente no GitHub...
  git pull --ff-only
  if errorlevel 1 echo [AVISO] Nao consegui atualizar ^(sem internet ou arquivos alterados aqui^). Seguindo com a versao atual.
)

rem ---- Dependencias do jogo ----
echo Conferindo dependencias...
call npm install --omit=dev --no-audit --no-fund
if errorlevel 1 (
  echo [ERRO] Falha no npm install.
  pause
  exit /b 1
)

rem ---- Tunnel: cria, baixa as credenciais e gera o cloudflared.yml se precisar ----
node scripts\setup-tunnel.js "%CLOUDFLARED%"
if errorlevel 1 (
  pause
  exit /b 1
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
echo Pronto! Em alguns segundos o jogo estara no ar (endereco acima).
echo Rode o jogo em UMA maquina por vez: com duas ligadas, a Cloudflare divide
echo os jogadores entre elas e as salas somem.
echo.
echo Para desligar, feche as janelas "Quem sou eu - servidor" e "Quem sou eu - tunnel".
timeout /t 10 >nul
