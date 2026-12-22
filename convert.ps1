$bytes = [System.IO.File]::ReadAllBytes('src/components/Modals.tsx')
$text = [System.Text.Encoding]::Default.GetString($bytes)
[System.IO.File]::WriteAllText('src/components/Modals.tsx', $text, [System.Text.Encoding]::UTF8)
Write-Host 'Converted to UTF-8'