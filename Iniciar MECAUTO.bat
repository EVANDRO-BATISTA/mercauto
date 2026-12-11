@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao foi encontrado.
  echo Instale o Node.js 20 ou superior em https://nodejs.org/ e execute este arquivo novamente.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo npm nao foi encontrado. Reinstale o Node.js incluindo o npm.
  pause
  exit /b 1
)

node -e "const [major,minor]=process.versions.node.split('.').map(Number); process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1)"
if errorlevel 1 (
  echo O MECAUTO precisa do Node.js 22.13 ou superior.
  node --version
  pause
  exit /b 1
)

if not exist "node_modules\express" (
  echo Preparando o MECAUTO pela primeira vez...
  call npm install
  if errorlevel 1 (
    echo A instalacao das dependencias falhou.
    pause
    exit /b 1
  )
)

echo Iniciando o MECAUTO...
call npm start
if errorlevel 1 (
  echo O MECAUTO encerrou com erro.
  pause
  exit /b 1
)
