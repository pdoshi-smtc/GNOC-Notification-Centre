param([string]$OpenId)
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
$messages = New-Object 'Collections.Generic.List[object]'
$script:folders = 0
function Read-InboxFolder($folder, $path) {
    $script:folders++
    $table = $folder.GetTable('[Unread] = True')
    $table.Columns.RemoveAll()
    foreach ($field in 'EntryID','SenderName','Subject','ReceivedTime','Importance') {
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
