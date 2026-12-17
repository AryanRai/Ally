# Install the optional Freefall runtime for an Ally Windows checkout.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Push-Location -LiteralPath $root
try {
    if (!(Test-Path -LiteralPath 'freefall\src\freefall\ally.py')) {
        git submodule update --init -- freefall
        if ($LASTEXITCODE -ne 0) { throw 'Could not initialize the Freefall submodule.' }
    }
    if (!(Get-Command uv -ErrorAction SilentlyContinue)) { throw 'Install uv to prepare the Freefall Python environment.' }
    $python = '.local\freefall-venv\Scripts\python.exe'
    if (!(Test-Path -LiteralPath $python)) {
        uv venv --python 3.12 .local/freefall-venv
        if ($LASTEXITCODE -ne 0) { throw 'Could not create the Freefall environment.' }
    }
    uv pip install --python $python --require-hashes -r freefall/scripts/brain-lock-windows.txt
    if ($LASTEXITCODE -ne 0) { throw 'Freefall dependency installation failed.' }
    & $python -I -B -c "import sys; sys.path.insert(0, 'freefall/src'); from freefall.ally import MODELS; from freefall.capture import backends; print('Freefall ready:', ', '.join(MODELS))"
    if ($LASTEXITCODE -ne 0) { throw 'Freefall import check failed.' }
    if (!$env:GEMINI_API_KEY -and !$env:GOOGLE_API_KEY) { Write-Warning 'Set GEMINI_API_KEY or GOOGLE_API_KEY for Ally, then restart the app.' }
} finally { Pop-Location }
