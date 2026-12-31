param([string]$OpenId,[string]$BodyId,[string]$SaveTo,[string]$Search,[int]$Days=30,[switch]$InBody,[string]$MsgFile,[string]$ImgDir)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
    $app = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application')
    $session = $app.Session
    $root = $session.GetDefaultFolder(6)
} catch { exit 3 }
if ($OpenId) {
    $session.GetItemFromID($OpenId, $root.StoreID).Display()
    exit
}
function Get-Smtp($m) {
    $from = $m.SenderEmailAddress
    try { if ($m.SenderEmailType -eq 'EX') { $x = $m.Sender.GetExchangeUser(); if ($x) { $from = $x.PrimarySmtpAddress } } } catch {}
    return [string]$from
}
function Get-Ms($date) { if ($date -is [datetime]) { ([datetimeoffset]$date).ToUnixTimeMilliseconds() } else { 0 } }
# Images shown inside the mail body (inline attachments with a Content-ID), saved to $dir for the CAB page and Claude.
function Save-Images($m, $dir) {
    $list = New-Object 'Collections.Generic.List[object]'
    if (-not $dir) { return $list.ToArray() }
    $null = New-Item -ItemType Directory -Force -Path $dir
    $n = 0
    foreach ($a in $m.Attachments) {
        $name = [string]$a.FileName
        if ($name -notmatch '\.(png|jpe?g|gif|bmp|webp)$') { continue }
        $cid = ''
        try { $cid = [string]$a.PropertyAccessor.GetProperty('http://schemas.microsoft.com/mapi/proptag/0x3712001F') } catch {}
        if (-not $cid) { continue }
        $n++
        $path = Join-Path $dir ("$n-" + ($name -replace '[^\w.-]', '_'))
        try { $a.SaveAsFile($path); $list.Add(@{ path = $path; name = $name; cid = $cid; size = (Get-Item $path).Length }) } catch {}
    }
    return $list.ToArray()
}
if ($MsgFile) {
    # A .msg file dropped on the CAB page: read it without adding it to the mailbox.
    $m = $session.OpenSharedItem($MsgFile)
    @{ from = [string]($m.SenderName + ' <' + (Get-Smtp $m) + '>'); subject = [string]$m.Subject; text = [string]$m.Body
       time = (Get-Ms $m.ReceivedTime); images = @(Save-Images $m $ImgDir) } | ConvertTo-Json -Compress -Depth 4
    $m.Close(1)
    exit
}
if ($Search) {
    # Mail (read or unread) in Inbox and subfolders, Sent Items and Deleted Items from the last $Days days,
    # whose subject or sender (and, with -InBody, body: much slower) contains the text. At most 50 results.
    $since = (Get-Date).AddDays(-$Days).ToString('yyyy-MM-dd')
    $t = $Search -replace "'", "''"
    $props = @('subject', 'fromemail', 'sendername')
    if ($InBody) { $props += 'textdescription' }
    $likes = foreach ($p in $props) { '"urn:schemas:httpmail:' + $p + '" LIKE ''%' + $t + '%''' }
    $filter = '@SQL="urn:schemas:httpmail:datereceived" >= ''' + $since + ''' AND (' + ($likes -join ' OR ') + ')'
    $found = New-Object 'Collections.Generic.List[object]'
    function Search-Folder($folder, $path) {
        if ($found.Count -ge 50) { return }
        if ($folder.DefaultItemType -eq 0) {
            $items = $null
            try { $items = $folder.Items.Restrict($filter) } catch {}
            if ($items) { foreach ($m in $items) {
                if ($found.Count -ge 50) { break }
                if ($m.Class -ne 43) { continue }
                $found.Add(@{ id = [string]$m.EntryID; sender = [string]$m.SenderName; email = (Get-Smtp $m); subject = [string]$m.Subject
                    folder = $path; time = (Get-Ms $m.ReceivedTime) })
            } }
        }
        foreach ($c in $folder.Folders) { Search-Folder $c ($path + ' / ' + $c.Name) }
    }
    Search-Folder $root 'Inbox'
    Search-Folder $session.GetDefaultFolder(5) 'Sent Items'
    Search-Folder $session.GetDefaultFolder(3) 'Deleted Items'
    @{ results = $found.ToArray() } | ConvertTo-Json -Compress -Depth 4
    exit
}
if ($BodyId) {
    # One message's sender address, subject and body (for CAB drafts); optionally saved as .msg for the Jira attachment.
    $m = $session.GetItemFromID($BodyId, $root.StoreID)
    $from = Get-Smtp $m
    if ($SaveTo) { $m.SaveAs($SaveTo, 3) }
    @{ from = [string]($m.SenderName + ' <' + $from + '>'); subject = [string]$m.Subject; text = [string]$m.Body
       time = (Get-Ms $m.ReceivedTime); images = @(Save-Images $m $ImgDir) } | ConvertTo-Json -Compress -Depth 4
    exit
}
$messages = New-Object 'Collections.Generic.List[object]'
$script:folders = 0
function Read-InboxFolder($folder, $path) {
    $script:folders++
    $table = $folder.GetTable('[Unread] = True')
    $table.Columns.RemoveAll()
    foreach ($field in 'EntryID','SenderName','SenderEmailAddress','Subject','ReceivedTime','Importance') {
        $null = $table.Columns.Add($field)
    }
    while (!$table.EndOfTable) {
        $row = $table.GetNextRow()
        if ($row.Item('EntryID')) {
            $date = $row.Item('ReceivedTime')
            $messages.Add(@{
                id = [string]$row.Item('EntryID')
                subject = [string]$row.Item('Subject')
                sender = [string]$row.Item('SenderName')
                email = [string]$row.Item('SenderEmailAddress')
                high = $row.Item('Importance') -eq 2
                folder = $path
                time = if ($date -is [datetime]) { ([datetimeoffset]$date).ToUnixTimeMilliseconds() } else { 0 }
            })
        }
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($row)
    }
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($table)
    foreach ($child in $folder.Folders) {
        Read-InboxFolder $child ($path + ' / ' + $child.Name)
    }
}
Read-InboxFolder $root 'Inbox'
@{messages=$messages.ToArray(); folders=$script:folders; offline=$session.Offline} | ConvertTo-Json -Compress -Depth 4
