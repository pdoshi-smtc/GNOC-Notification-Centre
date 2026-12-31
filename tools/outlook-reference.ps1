# Read-only Outlook helper for the CAB reference set.
#  -MsgRoot <dir>        : convert every *.msg under <dir> to <name>.txt (From/Subject/Date + body)
#  -SearchFile <json>    : [{key,terms[],created,domain?,subjectOnly?}] -> finds the closest matching mail per key, saves it as <dir>\<key>\outlook-match.msg + .txt
param([string]$MsgRoot,[string]$SearchFile,[string]$OutRoot)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$utf8 = New-Object System.Text.UTF8Encoding($false)
$app = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application')
$ns = $app.Session

function Get-Sender($m) {
    try { if ($m.SenderEmailType -eq 'EX') { $x = $m.Sender.GetExchangeUser(); if ($x) { return $m.SenderName + ' <' + $x.PrimarySmtpAddress + '>' } } } catch {}
    return $m.SenderName + ' <' + $m.SenderEmailAddress + '>'
}
function Write-MailText($m, $path) {
    $sent = try { ([datetimeoffset]$m.SentOn).ToString('o') } catch { '' }
    $txt = "From: " + (Get-Sender $m) + "`nSubject: " + $m.Subject + "`nDate: " + $sent + "`n`n" + $m.Body
    [IO.File]::WriteAllText($path, $txt, $utf8)
    # HTML body too: some partners (e.g. Skylo) put the details in tables that the plain body drops
    try { if ($m.HTMLBody) { [IO.File]::WriteAllText(($path -replace '\.txt$', '.html'), $m.HTMLBody, $utf8) } } catch {}
}

if ($MsgRoot) {
    $n = 0
    foreach ($f in Get-ChildItem -Path $MsgRoot -Recurse -Filter *.msg) {
        try { $m = $ns.OpenSharedItem($f.FullName); Write-MailText $m ($f.FullName -replace '\.msg$', '.txt'); $m.Close(1); $n++ }
        catch { Write-Output ("FAIL " + $f.FullName + " " + $_.Exception.Message) }
    }
    Write-Output "Converted $n .msg files"
}

if ($SearchFile) {
    $folders = New-Object 'Collections.Generic.List[object]'
    function Add-Folder($f) { if ($f.DefaultItemType -eq 0) { $folders.Add($f) }; foreach ($c in $f.Folders) { Add-Folder $c } }
    Add-Folder $ns.GetDefaultFolder(6)   # Inbox tree
    Add-Folder $ns.GetDefaultFolder(5)   # Sent Items
    Add-Folder $ns.GetDefaultFolder(3)   # Deleted Items
    $jobs = Get-Content $SearchFile -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($j in $jobs) {
        $created = [datetime]$j.created
        $best = $null; $bestScore = [double]::MaxValue
        # Only mail from the partner's domain, received in the 60 days before the ticket was created
        $since = $created.AddDays(-60).ToString('yyyy-MM-dd'); $until = $created.AddDays(2).ToString('yyyy-MM-dd')
        $scope = '"urn:schemas:httpmail:datereceived" >= ''' + $since + ''' AND "urn:schemas:httpmail:datereceived" <= ''' + $until + ''''
        if ($j.domain) { $scope += ' AND "urn:schemas:httpmail:fromemail" LIKE ''%' + $j.domain + '%''' }
        foreach ($term in $j.terms) {
            $t = $term -replace "'", "''"
            $subj = '"urn:schemas:httpmail:subject" LIKE ''%' + $t + '%'''
            $body = '"urn:schemas:httpmail:textdescription" LIKE ''%' + $t + '%'''
            $match = if ($j.subjectOnly) { $subj } else { '(' + $subj + ' OR ' + $body + ')' }
            $filter = '@SQL=' + $scope + ' AND ' + $match
            foreach ($f in $folders) {
                try { $items = $f.Items.Restrict($filter) } catch { continue }
                foreach ($m in $items) {
                    if ($m.Class -ne 43) { continue }
                    $d = [math]::Abs(($m.ReceivedTime - $created).TotalHours)
                    if ($m.Subject -match '^(RE|FW|TR|AW|WG)\s*:') { $d += 10000 }   # prefer the original notice
                    if ($d -lt $bestScore) { $bestScore = $d; $best = $m }
                }
            }
            if ($best) { break }
        }
        if ($best) {
            $dir = Join-Path $OutRoot $j.key
            $best.SaveAs((Join-Path $dir 'outlook-match.msg'), 3)
            Write-MailText $best (Join-Path $dir 'outlook-match.txt')
            Write-Output ("FOUND " + $j.key + " | " + $best.Subject + " | " + $best.ReceivedTime)
        } else { Write-Output ("MISSING " + $j.key) }
    }
}
