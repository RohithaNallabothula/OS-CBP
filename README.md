# AISK Real-Time System Integration — Setup Guide

## Overview

This enhanced version of AISK connects to your actual Windows Task Manager to analyze real process data and demonstrate how AI-driven scheduling could improve performance.

## Architecture

```
Windows Task Manager → PowerShell → Node.js Backend → WebSocket → AISK Frontend
```

## Prerequisites

- **Node.js 18+** (check with `node --version`)
- **Windows 10/11** with PowerShell 5.1+
- **Modern browser** (Chrome, Firefox, or Edge)

## Installation

### 1. Install Backend Dependencies

```powershell
cd d:\AASOS\backend
npm install
```

This installs:
- `express` — REST API server
- `ws` — WebSocket support
- `cors` — Cross-origin resource sharing

### 2. Start the Backend Server

```powershell
cd d:\AASOS\backend
node server.js
```

You should see:
```
AISK Backend Server running on http://localhost:3000
REST API: http://localhost:3000/api/processes
WebSocket: ws://localhost:3000

=== AISK Backend Ready ===
Monitoring Windows processes in real-time...
```

**Keep this terminal window open** — the server must be running for real-time data.

### 3. Open the Frontend

Open `d:\AASOS\aisk-realtime.html` in your browser.

## Usage

### Simulated Mode (Default)

The simulator starts in **simulated mode** with synthetic process data.

### Real-Time Mode

1. **Ensure backend is running** (see step 2 above)
2. Click the **"Real-Time Data" toggle** in the header
3. Connection status should change to **"CONNECTED"** (green)
4. Process table will now show **actual Windows processes**
5. Metrics will reflect **real system CPU/memory usage**

### What You'll See

**Process Table**:
- Top 8 processes by CPU usage from your actual system
- Real PIDs, process names, CPU%, memory, thread counts
- Auto-classified into workload types (interactive, batch, real-time, ML)

**Live Metrics**:
- **CPU Utilization**: Real system CPU% from Task Manager
- **Memory Used**: Actual physical memory consumption
- **Latency**: Estimated based on CPU load and process count
- **Throughput**: Derived from system responsiveness

**AI Decisions**:
- AI analyzes **real workload patterns**
- Detects inefficiencies (priority inversions, context-switching overhead)
- Suggests parameter adjustments specific to your workload
- Shows **projected improvements** vs current Windows scheduler

**Performance Comparison**:
- **Baseline**: Current Windows Scheduler performance
- **AI-Optimized**: Projected performance with AI recommendations applied
- Chart shows divergence as AI learns your workload

## Example Scenarios

### Scenario 1: Browser-Heavy Workload
1. Open 15-20 Chrome tabs
2. Enable real-time mode
3. Watch AI detect high interactive workload
4. See recommendations to increase `time_slice_ms` and boost interactive priority

### Scenario 2: Background Tasks
1. Start Windows Update or file indexing
2. Enable real-time mode
3. Watch AI detect background CPU consumption
4. See recommendations to limit `bg_cpu_share` during interactive use

### Scenario 3: Mixed Workload
1. Run video call (Zoom/Teams) + coding (VS Code) + compilation
2. Enable real-time mode
3. Watch AI balance real-time, interactive, and batch workloads
4. See multi-parameter optimization recommendations

## Troubleshooting

### "DISCONNECTED" Status

**Problem**: Toggle is ON but status shows DISCONNECTED

**Solutions**:
1. Check backend is running: `http://localhost:3000/health`
2. Restart backend server
3. Check browser console for WebSocket errors (F12 → Console)

### No Process Data

**Problem**: Connected but process table shows old data

**Solutions**:
1. Check PowerShell execution policy: `Get-ExecutionPolicy`
2. If restricted, run: `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`
3. Restart backend server

### High CPU Usage

**Problem**: Backend consuming excessive CPU

**Solutions**:
1. Reduce polling frequency in `server.js` (change `1000` to `2000` for 2-second intervals)
2. Limit process count (change `Select-Object -First 20` to `-First 10` in PowerShell script)

## API Reference

### REST Endpoint

```
GET http://localhost:3000/api/processes
```

Returns:
```json
{
  "timestamp": "2026-02-13T12:53:00.000Z",
  "systemMetrics": {
    "cpuUtilization": 45.2,
    "memoryUsedGB": 8.4,
    "memoryTotalGB": 16.0,
    "processCount": 142
  },
  "processes": [
    {
      "pid": 1234,
      "name": "chrome",
      "cpu": 45.2,
      "memory": 1024.5,
      "threads": 32,
      "priority": 8,
      "class": "interactive",
      "state": "R"
    }
  ]
}
```

### WebSocket Messages

**Client → Server**:
```json
{ "type": "pause" }   // Pause data streaming
{ "type": "resume" }  // Resume data streaming
```

**Server → Client**:
```json
{
  "type": "snapshot",  // Initial data
  "data": { /* same as REST response */ }
}

{
  "type": "update",    // Periodic update
  "data": { /* same as REST response */ }
}

{
  "type": "error",
  "message": "Error description"
}
```

## Files

- `backend/process-monitor.ps1` — PowerShell script to query Windows processes
- `backend/server.js` — Node.js WebSocket server
- `backend/package.json` — Node.js dependencies
- `aisk-realtime.html` — Enhanced frontend with real-time toggle
- `aisk-realtime.js` — WebSocket client and data integration logic

## Performance Notes

- Backend queries processes every **1 second**
- Frontend updates UI every **800ms**
- WebSocket sends ~1 KB per update
- Minimal system impact (<1% CPU, <50 MB RAM)

## Next Steps

After validating real-time integration:
1. Implement advanced pattern detection (priority inversions, CPU-bound vs I/O-bound)
2. Add disk I/O and network metrics
3. Create workload profiles for different scenarios
4. Export AI recommendations as Windows scheduler config

---

**Status**: ✅ Real-time integration complete and ready for testing
