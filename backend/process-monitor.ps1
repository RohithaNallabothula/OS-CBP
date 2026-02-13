# PowerShell Process Monitor for AISK
# Captures real-time process metrics and outputs JSON

function Get-ProcessMetrics {
    $processes = Get-Process | Where-Object { $_.CPU -ne $null } | Sort-Object CPU -Descending | Select-Object -First 20
    
    $processData = @()
    
    foreach ($proc in $processes) {
        try {
            $processData += @{
                pid = $proc.Id
                name = $proc.ProcessName
                cpu = [math]::Round($proc.CPU, 2)
                memory = [math]::Round($proc.WorkingSet64 / 1MB, 2)
                threads = $proc.Threads.Count
                priority = $proc.BasePriority
                handles = $proc.HandleCount
            }
        } catch {
            # Skip processes we can't access
            continue
        }
    }
    
    # Calculate system-wide metrics
    $totalCpu = (Get-Counter '\Processor(_Total)\% Processor Time').CounterSamples.CookedValue
    $memInfo = Get-CimInstance Win32_OperatingSystem
    $totalMemGB = [math]::Round($memInfo.TotalVisibleMemorySize / 1MB, 2)
    $freeMemGB = [math]::Round($memInfo.FreePhysicalMemory / 1MB, 2)
    $usedMemGB = [math]::Round($totalMemGB - $freeMemGB, 2)
    
    $result = @{
        timestamp = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
        systemMetrics = @{
            cpuUtilization = [math]::Round($totalCpu, 1)
            memoryUsedGB = $usedMemGB
            memoryTotalGB = $totalMemGB
            processCount = (Get-Process).Count
        }
        processes = $processData
    }
    
    return $result | ConvertTo-Json -Depth 3
}

# Output single snapshot (for testing)
Get-ProcessMetrics
