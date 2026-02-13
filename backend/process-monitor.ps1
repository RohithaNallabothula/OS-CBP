# PowerShell Process Monitor for AISK - Continuous Mode
# Captures real-time process metrics using deltas for accurate CPU %

$INTERVAL_SEC = 1
$filter = "* chrome *", "* code *", "* node *", "* powershell *", "* spotify *", "* discord *" 

# Initialize state
$prevProcs = @{}
$cpuCores = (Get-WmiObject Win32_Processor).NumberOfLogicalProcessors

# Force strict mode for JSON
$ProgressPreference = 'SilentlyContinue'

while ($true) {
    $startParams = Get-Date
    
    # Fetch current state of all interesting processes
    # We fetch ID, Name, CPU (Total Seconds), WorkingSet (Memory), Threads, Priority, MainWindowTitle
    $rawProcs = Get-Process | Select-Object Id, ProcessName, CPU, WorkingSet64, Threads, BasePriority, HandleCount, MainWindowTitle
    
    $procData = @()
    $currentAcc = @{}
    
    # Calculate time delta
    if ($lastRun) {
        $timeDelta = ($startParams - $lastRun).TotalSeconds
    } else {
        $timeDelta = $INTERVAL_SEC
    }
    
    foreach ($p in $rawProcs) {
        $id = $p.Id
        $name = $p.ProcessName
        $cpuTotal = $p.CPU
        
        # Store for next run
        $currentAcc[$id] = $cpuTotal
        
        # Calculate Delta CPU %
        # Formula: (CurrentTotal - PrevTotal) / TimeDelta / Cores * 100
        $cpuPercent = 0
        
        if ($prevProcs.ContainsKey($id) -and $cpuTotal -ne $null) {
            $prevCpu = $prevProcs[$id]
            
            # Handle restart/new process with same PID (rare but possible) or valid delta
            if ($cpuTotal -ge $prevCpu) {
                $cpuUsedSecs = $cpuTotal - $prevCpu
                $cpuPercent = ($cpuUsedSecs / $timeDelta / $cpuCores) * 100
            }
        } elseif ($cpuTotal -ne $null) {
             # First time seeing process, approximate or wait for next tick
             $cpuPercent = 0 
        }

        # Determine if it's a user app (has a window title)
        $isUserApp = [bool]$p.MainWindowTitle

        $procData += [PSCustomObject]@{
            pid = $id
            name = $name
            cpu = [math]::Round($cpuPercent, 2)
            memory = [math]::Round($p.WorkingSet64 / 1MB, 2)
            threads = $p.Threads.Count
            priority = $p.BasePriority
            handles = $p.HandleCount
            isApp = $isUserApp
            windowTitle = $p.MainWindowTitle
        }
    }
    
    # Sorting and Limiting
    # Priority: User Apps > CPU Usage > Memory Usage
    $sortedProcs = $procData | Sort-Object -Property @{Expression="isApp"; Descending=$true}, @{Expression="cpu"; Descending=$true}, @{Expression="memory"; Descending=$true} | Select-Object -First 100
    
    # System Metrics
    $memInfo = Get-CimInstance Win32_OperatingSystem
    $totalMemGB = [math]::Round($memInfo.TotalVisibleMemorySize / 1MB, 2)
    $freeMemGB = [math]::Round($memInfo.FreePhysicalMemory / 1MB, 2)
    $usedMemGB = [math]::Round($totalMemGB - $freeMemGB, 2)
    
    # Total CPU (Sum of our top processes is a proxy, or use Counter)
    $totalCpu = ($sortedProcs | Measure-Object -Property cpu -Sum).Sum
    
    $result = [PSCustomObject]@{
        timestamp = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
        systemMetrics = @{
            cpuUtilization = [math]::Round($totalCpu, 1)
            memoryUsedGB = $usedMemGB
            memoryTotalGB = $totalMemGB
            processCount = $rawProcs.Count
        }
        processes = $sortedProcs
    }
    
    # Output COMPACT JSON single line per snapshot
    $json = $result | ConvertTo-Json -Depth 2 -Compress
    Write-Output $json
    
    # Update State
    $prevProcs = $currentAcc
    $lastRun = $startParams
    
    # Sleep remaining time to maintain approx interval
    $elapsed = (Get-Date) - $startParams
    $sleepMs = [math]::Max(0, ($INTERVAL_SEC * 1000) - $elapsed.TotalMilliseconds)
    Start-Sleep -Milliseconds $sleepMs
}
