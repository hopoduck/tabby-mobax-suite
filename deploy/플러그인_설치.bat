@echo off
rem ---------------------------------------------------------------------------
rem  Tabby 플러그인 설치 / 업데이트 배치
rem
rem  원본은 tabby-mobax-sidebar 저장소의 deploy/ 폴더입니다.
rem  공유폴더에 있는 파일을 직접 고치지 말고, 저장소에서 고친 뒤 /pack 으로
rem  다시 배포하세요. 공유폴더 사본은 배포할 때마다 덮어써집니다.
rem ---------------------------------------------------------------------------
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
pushd "%~dp0"

set "SRC=%~dp0"
set "DEST=%APPDATA%\tabby\plugins\node_modules"
set "PLUGINS=tabby-mobax-suite tabby-quickconnect-tacs"
set "FAILED=0"

echo.
echo  Tabby 플러그인 설치 / 업데이트
echo  ==============================
echo.

set "TABBYEXE="
if exist "%LOCALAPPDATA%\Programs\Tabby\Tabby.exe" set "TABBYEXE=%LOCALAPPDATA%\Programs\Tabby\Tabby.exe"
if not defined TABBYEXE if exist "%ProgramFiles%\Tabby\Tabby.exe" set "TABBYEXE=%ProgramFiles%\Tabby\Tabby.exe"
if not defined TABBYEXE (
    echo  [실패] Tabby가 설치되어 있지 않습니다.
    echo         찾아본 경로:
    echo           %LOCALAPPDATA%\Programs\Tabby\Tabby.exe
    echo           %ProgramFiles%\Tabby\Tabby.exe
    echo         같은 폴더의 Tabby 설치 파일로 먼저 설치하세요.
    goto :fail
)

if not exist "%APPDATA%\tabby" (
    echo  [실패] Tabby 설정 폴더가 없습니다.
    echo         %APPDATA%\tabby
    echo         Tabby를 한 번 실행했다가 종료한 뒤 다시 시도하세요.
    goto :fail
)

echo  Tabby     : %TABBYEXE%
echo  설치 위치 : %DEST%
echo.

if not exist "%DEST%" (
    mkdir "%DEST%" 2>nul
    if not exist "%DEST%" (
        echo  [실패] 폴더를 만들 수 없습니다.
        echo         %DEST%
        goto :fail
    )
)

set "LINKS= "
for /f "delims=" %%A in ('dir /AL /B "%DEST%" 2^>nul') do set "LINKS=!LINKS!%%A "

for %%P in (%PLUGINS%) do call :install "%%P"

echo.
if "%FAILED%"=="1" (
    echo  일부 항목이 처리되지 않았습니다. 위 메시지를 확인하세요.
) else (
    echo  완료. Tabby를 완전히 종료했다가 다시 실행하면 적용됩니다.
)
echo.
popd
pause
exit /b %FAILED%


:install
set "NAME=%~1"
set "S=%SRC%%NAME%"
set "D=%DEST%\%NAME%"

if not exist "%S%\package.json" (
    echo  [건너뜀] %NAME% : 공유폴더에 파일이 없습니다.
    set "FAILED=1"
    goto :eof
)

echo !LINKS!| findstr /I /C:" %NAME% " >nul
if not errorlevel 1 (
    echo  [건너뜀] %NAME% : 설치 위치가 링크^(정션^)입니다. 개발용 연결로 보고 건드리지 않습니다.
    goto :eof
)

rem 덮어쓰기 전에 지금 깔려 있는 버전을 기억해 둔다. 변경 이력을 어디까지
rem 보여줄지 정하는 기준이며, 처음 설치하는 사람은 비어 있게 둔다.
set "OLDVER="
if exist "%D%\package.json" (
    call :readver "%D%\package.json"
    if not "!VER!"=="?" set "OLDVER=!VER!"
)

call :readver "%S%\package.json"

robocopy "%S%" "%D%" /MIR /NFL /NDL /NJH /NJS /NP /R:1 /W:1 >nul
if errorlevel 8 (
    echo  [실패] %NAME% : 복사 실패 ^(robocopy !errorlevel!^)
    set "FAILED=1"
    goto :eof
)
echo  [완료] %NAME% v%VER%
call :changelog
set "OLDVER="
goto :eof


rem 방금 설치한 CHANGELOG.md에서 OLDVER 이후의 항목만 출력한다.
rem 최신 항목이 위에 오는 문서라, 맨 위부터 읽다가 OLDVER 제목 줄을 만나면 멈춘다.
rem 그래서 버전 대소 비교가 필요 없고, 여러 버전을 건너뛴 사람도 그동안의 항목을
rem 모두 보게 된다. OLDVER가 없으면(첫 설치) 가장 최근 항목 하나만 보여준다.
rem 마크다운을 배치로 파싱하면 괄호/느낌표에서 깨지므로 PowerShell에 맡긴다.
:changelog
if not exist "%D%\CHANGELOG.md" goto :eof
where powershell >nul 2>&1
if errorlevel 1 goto :eof
set "CLFILE=%D%\CHANGELOG.md"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$o=@(); $st=$false; $s=$false; $n=0; foreach($l in (Get-Content -LiteralPath $env:CLFILE -Encoding UTF8)){ if($l -match '^##\s+([0-9][^\s]*)'){ $n++; $st=$true; if($env:OLDVER){ if($Matches[1] -eq $env:OLDVER){$s=$true} } elseif($n -gt 1){$s=$true} }; if($st -and -not $s){ $o+=($l -replace '^##\s+','v') } }; $t=($o -join [char]10).TrimEnd(); if($t){ ''; foreach($x in ($t -split [char]10)){ if($x){ '       '+$x } else { '' } } }"
set "CLFILE="
goto :eof


:readver
set "VER=?"
for /f "tokens=2 delims=:," %%V in ('findstr /I /C:"\"version\"" "%~1"') do (
    set T=%%V
    set T=!T:"=!
    set "T=!T: =!"
    set "VER=!T!"
    goto :eof
)
goto :eof


:fail
echo.
popd
pause
exit /b 1
