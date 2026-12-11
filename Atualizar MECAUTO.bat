@echo off
setlocal

set "INSTALL_DIR=C:\MECAUTO"
set "REPO_URL=https://github.com/EVANDRO-BATISTA/mercauto.git"
set "REPO_URL_ALT=https://github.com/EVANDRO-BATISTA/mercauto"
set "BRANCH=main"

where git >nul 2>nul
if errorlevel 1 (
  echo Git nao foi encontrado. Instale o Git for Windows e tente novamente.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao foi encontrado.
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

if not exist "%INSTALL_DIR%\.git\" (
  echo A instalacao Git nao foi encontrada em %INSTALL_DIR%.
  echo Clone o repositorio primeiro conforme as instrucoes do README.
  pause
  exit /b 1
)

pushd "%INSTALL_DIR%"
if errorlevel 1 (
  echo Nao foi possivel acessar %INSTALL_DIR%.
  pause
  exit /b 1
)

for /f "delims=" %%R in ('git remote get-url origin 2^>nul') do set "CURRENT_REMOTE=%%R"
if /I not "%CURRENT_REMOTE%"=="%REPO_URL%" if /I not "%CURRENT_REMOTE%"=="%REPO_URL_ALT%" (
  echo O repositorio origin nao corresponde ao repositorio esperado:
  echo %REPO_URL%
  popd
  pause
  exit /b 1
)

for /f "delims=" %%B in ('git branch --show-current 2^>nul') do set "CURRENT_BRANCH=%%B"
if /I not "%CURRENT_BRANCH%"=="%BRANCH%" (
  echo A branch atual e "%CURRENT_BRANCH%", mas a atualizacao esperada e "%BRANCH%".
  popd
  pause
  exit /b 1
)

choice /C SN /N /M "O servico do MECAUTO esta PARADO? [S/N] "
if errorlevel 2 (
  echo Pare o servico antes de atualizar.
  popd
  pause
  exit /b 1
)

echo Buscando atualizacoes de %REPO_URL%...
git fetch origin "%BRANCH%"
if errorlevel 1 (
  echo Falha ao buscar atualizacoes. Nenhuma atualizacao foi aplicada.
  popd
  pause
  exit /b 1
)

echo.
echo Arquivos versionados com alteracoes locais, se houver:
git status --short --untracked-files=no
echo.
echo A sincronizacao substituira alteracoes e commits locais pelos arquivos da branch %BRANCH%.
echo O arquivo server\data\mecauto.sqlite, server\.env e server\uploads nao serao removidos.
choice /C SN /N /M "Continuar com a sincronizacao? [S/N] "
if errorlevel 2 (
  echo Atualizacao cancelada. Nenhum arquivo foi substituido.
  popd
  pause
  exit /b 1
)

git reset --hard FETCH_HEAD
if errorlevel 1 (
  echo Falha ao substituir os arquivos locais pela versao remota.
  popd
  pause
  exit /b 1
)

echo Instalando dependencias...
call npm ci
if errorlevel 1 (
  echo A atualizacao dos arquivos foi aplicada, mas a instalacao das dependencias falhou.
  echo Corrija o problema antes de iniciar o MECAUTO.
  popd
  pause
  exit /b 1
)

echo.
echo Atualizacao concluida.
echo Inicie novamente o servico do MECAUTO.
popd
pause
exit /b 0
